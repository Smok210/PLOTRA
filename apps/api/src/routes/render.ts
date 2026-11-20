import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS, fromJson, toJson } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { chargeCredits, getCredits } from '../lib/credits.js';
import { getEvaluation } from '../lib/domain.js';
import { HttpError } from '../lib/errors.js';
import { nowIso, objectId, randomToken } from '../lib/ids.js';
import { isPng } from '../lib/png.js';
import { buildRenderPrompt, generateRenderImage } from '../lib/renderImage.js';
import { RENDER_SIZES, applyWatermark, freeRenderQuota, netHash, reserveFreeRender } from '../lib/renderGuard.js';
import { requireProject } from '../lib/permissions.js';
import { objectIdSchema, parse } from '../lib/validate.js';

const renderSchema = z
  .object({
    evaluationId: objectIdSchema,
    style: z.enum(['photorealistic', 'lineAndWash', 'physicalModel', 'collage']).optional(),
    weather: z.enum(['clear', 'partlyCloudy', 'overcast', 'rain', 'snow']).optional(),
    timeOfDayMinutes: z.number().int().min(0).max(1439).optional(),
    dayOfYear: z.number().int().min(0).max(365).optional(),
    showPeopleAndCars: z.boolean().optional(),
    backdrop: z.enum(['studio', 'room']).optional(),
    facadeMaterial: z
      .enum(['mixed', 'redBrick', 'lightBrick', 'whiteRender', 'woodCladding', 'glassAndSteel', 'zinc', 'concrete'])
      .optional(),
    notes: z.string().max(300).optional(),
    /** Bildgröße; Gratis-Tarif nur 1K, sonst Standard 2K */
    outputSize: z.enum(RENDER_SIZES).optional(),
    colorCoded: z.string().min(1, 'colorCoded should not be empty'),
    /** optionale echte Ansicht (Google-3D-Umgebung + geplante Gebäude als Massenmodell), base64-PNG */
    contextPhoto: z.string().max(20_000_000).optional(),
    floorCounts: z.array(z.number().int().min(1)).optional(),
    buildingFunctions: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
    cameraHeadingDeg: z.number().min(0).max(360).optional(),
    cameraPitchDeg: z.number().min(0).max(90).optional(),
    cameraHeightM: z.number().min(0).optional(),
  })
  .passthrough();

interface RenderRow {
  id: string;
  evaluation_id: string;
  project_id: string;
  user_id: string;
  image_path: string;
  thumbnail_path: string;
  params: string;
  created_at: string;
}

export function renderRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/render', requireAuth(ctx));

  const toJsonRender = (row: RenderRow) => ({
    _id: row.id,
    evaluationId: row.evaluation_id,
    projectId: row.project_id,
    createdAt: row.created_at,
    imageUrl: `/api/files/${row.image_path}`,
    thumbnailUrl: `/api/files/${row.thumbnail_path}`,
    isPlaceholder: false,
    ...fromJson<Record<string, unknown>>(row.params, {}),
  });

  /** KI-Rendering: farbcodiertes PNG + Prompt → Gemini-Bildmodell. Credits je Bildgröße (1K/2K 3, 4K 6), nur bei Erfolg abgebucht. */
  r.post('/render/image', async (req, res) => {
    const { user } = authOf(req);
    const body = parse(renderSchema, req.body);
    const ev = getEvaluation(ctx, body.evaluationId);
    if (!ev) throw new HttpError(404, 'Scenario not found');
    requireProject(ctx, user.id, ev.project_id, PERMISSIONS.CREATE_EVALUATION);

    const b64 = body.colorCoded.replace(/^data:image\/[a-z+]+;base64,/i, '');
    const png = Buffer.from(b64, 'base64');
    if (!isPng(png)) throw new HttpError(400, 'colorCoded must be a base64 encoded PNG image');
    let photo: Buffer | undefined;
    if (body.contextPhoto) {
      photo = Buffer.from(body.contextPhoto.replace(/^data:image\/[a-z+]+;base64,/i, ''), 'base64');
      if (!isPng(photo)) throw new HttpError(400, 'contextPhoto must be a base64 encoded PNG image');
    }
    if (!ctx.cfg.geminiApiKey) throw new HttpError(503, 'AI rendering is not set up on this server yet.');

    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const recent = (ctx.db.prepare('SELECT COUNT(*) AS n FROM renders WHERE user_id = ? AND created_at > ?').get(user.id, hourAgo) as { n: number }).n;
    if (recent >= ctx.cfg.renderLimitPerHour) throw new HttpError(429, 'The render limit has been reached.');

    const free = user.plan_type === 'FREE';
    const size = body.outputSize ?? (free ? '1K' : '2K');
    const cost = ctx.cfg.renderCosts[size];
    // Vorab-Prüfung: ohne genug Credits kein (kostenpflichtiger) Aufruf beim Bilddienst
    const credits = getCredits(ctx, user.id);
    if ((free ? credits.free : credits.license) < cost) {
      chargeCredits(ctx, user.id, cost, 'render', ev.id); // throws 461
    }
    // Gratis-Tarif: Monatsdeckel, nur 1K, Limit je Netz, gemeinsames Tagesbudget (Dok. 64) – reserviert bis zum Ende des Aufrufs
    const net = netHash(ctx, req.ip);
    const guard = free ? reserveFreeRender(ctx, { userId: user.id, net, size }) : null;

    try {
      let image = await generateRenderImage(
        { apiKey: ctx.cfg.geminiApiKey, model: ctx.cfg.geminiImageModel },
        { png, photo, prompt: buildRenderPrompt({ ...body, withPhoto: !!photo }), imageSize: size },
      );
      if (free) image = await applyWatermark(image.data, image.mimeType);
      const ext = image.mimeType === 'image/jpeg' ? 'jpg' : image.mimeType === 'image/webp' ? 'webp' : 'png';
      let thumb: Buffer = image.data;
      try {
        const img = await loadImage(image.data);
        const w = 480;
        const h = Math.max(1, Math.round((img.height / img.width) * w));
        const c = createCanvas(w, h);
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        thumb = await c.encode('jpeg', 85);
      } catch {
        /* Vorschau = Originalbild */
      }
      const thumbExt = thumb === image.data ? ext : 'jpg';

      const id = objectId();
      const dir = path.posix.join(ev.project_id, 'renders', ev.id, `${id}-${randomToken(18)}`); // nicht erratbar (Abruf ohne Anmeldung)
      const abs = path.join(ctx.cfg.filesDir, dir);
      fs.mkdirSync(abs, { recursive: true });
      fs.writeFileSync(path.join(abs, `render.${ext}`), image.data);
      fs.writeFileSync(path.join(abs, `thumbnail.${thumbExt}`), thumb);
      fs.writeFileSync(path.join(abs, 'input.png'), png);
      if (photo) fs.writeFileSync(path.join(abs, 'context.png'), photo);

      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { colorCoded, contextPhoto, evaluationId, ...params } = body;
      const row: RenderRow = {
        id,
        evaluation_id: ev.id,
        project_id: ev.project_id,
        user_id: user.id,
        image_path: `${dir}/render.${ext}`,
        thumbnail_path: `${dir}/thumbnail.${thumbExt}`,
        params: toJson({ ...params, outputSize: size, watermark: free }),
        created_at: nowIso(),
      };
      try {
        ctx.db.transaction(() => {
          chargeCredits(ctx, user.id, cost, 'render', id);
          ctx.db
            .prepare(
              `INSERT INTO renders (id, evaluation_id, project_id, user_id, image_path, thumbnail_path, params, free, output_size, cost_usd, net, created_at)
             VALUES (@id, @evaluation_id, @project_id, @user_id, @image_path, @thumbnail_path, @params, @free, @output_size, @cost_usd, @net, @created_at)`,
            )
            .run({
              ...row,
              free: free ? 1 : 0,
              output_size: size,
              cost_usd: ctx.cfg.renderCostUsd[size],
              net,
            });
        })();
      } catch (e) {
        fs.rmSync(abs, { recursive: true, force: true });
        throw e;
      }
      res.json(toJsonRender(row));
    } finally {
      guard?.release();
    }
  });

  /** Bildgrößen mit Credits und – im Gratis-Tarif – verbleibende Renders des Monats */
  r.get('/render/quota', (req, res) => {
    const { user } = authOf(req);
    const free = user.plan_type === 'FREE';
    res.json({
      plan: user.plan_type,
      sizes: RENDER_SIZES.map((s) => ({
        size: s,
        credits: ctx.cfg.renderCosts[s],
        allowed: !free || s === '1K',
      })),
      defaultSize: free ? '1K' : '2K',
      free: free ? freeRenderQuota(ctx, user.id) : null,
      watermark: free,
    });
  });

  r.get('/render/evaluation/:evaluationId', (req, res) => {
    const { user } = authOf(req);
    const ev = getEvaluation(ctx, req.params.evaluationId);
    if (!ev) throw new HttpError(404, 'Scenario not found');
    requireProject(ctx, user.id, ev.project_id);
    const rows = ctx.db.prepare('SELECT * FROM renders WHERE evaluation_id = ? ORDER BY created_at DESC').all(ev.id) as RenderRow[];
    res.json(rows.map(toJsonRender));
  });

  r.delete('/render/evaluation/:evaluationId', (req, res) => {
    const { user } = authOf(req);
    const ev = getEvaluation(ctx, req.params.evaluationId);
    if (!ev) throw new HttpError(404, 'Scenario not found');
    requireProject(ctx, user.id, ev.project_id, PERMISSIONS.CREATE_EVALUATION);
    const renderId = typeof req.query.renderId === 'string' ? req.query.renderId : undefined;
    const rows = (
      renderId
        ? ctx.db.prepare('SELECT * FROM renders WHERE evaluation_id = ? AND id = ?').all(ev.id, renderId)
        : ctx.db.prepare('SELECT * FROM renders WHERE evaluation_id = ?').all(ev.id)
    ) as RenderRow[];
    if (renderId && rows.length === 0) throw new HttpError(404, 'Render not found');
    for (const row of rows) {
      fs.rmSync(path.join(ctx.cfg.filesDir, path.posix.dirname(row.image_path)), { recursive: true, force: true });
      ctx.db.prepare('DELETE FROM renders WHERE id = ?').run(row.id);
    }
    res.json({ success: true, deletedCount: rows.length });
  });

  return r;
}
