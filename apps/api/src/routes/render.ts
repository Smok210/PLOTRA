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
import { generateRenderImage } from '../lib/renderImage.js';
import { edgeFidelity } from '../lib/renderFidelity.js';
import {
  ASPECT_RATIOS,
  BACKGROUNDS,
  FACADE_MATERIALS,
  GROUND_FLOORS,
  LIGHTS,
  RENDER_STYLES,
  ROOFS,
  VEGETATIONS,
  WEATHERS,
  WINDOW_FRAMES,
  buildRenderPrompt,
} from '../lib/renderPrompts.js';
import { isLearningAdmin } from '../lib/learning.js';
import { RENDER_SIZES, applyWatermark, freeRenderQuota, netHash, reserveFreeRender } from '../lib/renderGuard.js';
import { requireProject } from '../lib/permissions.js';
import { objectIdSchema, parse } from '../lib/validate.js';

const png64 = z.string().max(40_000_000);

const renderFields = z
  .object({
    evaluationId: objectIdSchema,
    style: z.enum(RENDER_STYLES).optional(),
    weather: z.enum(WEATHERS).optional(),
    light: z.enum(LIGHTS).optional(),
    timeOfDayMinutes: z.number().int().min(0).max(1439).optional(),
    dayOfYear: z.number().int().min(0).max(365).optional(),
    showPeopleAndCars: z.boolean().optional(),
    backdrop: z.enum(['studio', 'room']).optional(),
    facadeMaterial: z.enum(FACADE_MATERIALS).optional(),
    roof: z.enum(ROOFS).optional(),
    windowFrames: z.enum(WINDOW_FRAMES).optional(),
    groundFloor: z.enum(GROUND_FLOORS).optional(),
    background: z.enum(BACKGROUNDS).optional(),
    vegetation: z.enum(VEGETATIONS).optional(),
    notes: z.string().max(300).optional(),
    /** Bildgröße; Gratis-Tarif nur 1K, sonst Standard 2K */
    outputSize: z.enum(RENDER_SIZES).optional(),
    /** Seitenverhältnis des Ergebnisses (aus dem Viewport) */
    aspectRatio: z.enum(ASPECT_RATIOS).optional(),
    /** Render-Capture: schattierte 3D-Ansicht mit Materialien und Kanten (base64-PNG) – das Eingabebild fürs Modell */
    capture: png64.optional(),
    /** älterer Client: farbcodiertes Segmentierungsbild statt Capture */
    colorCoded: png64.optional(),
    /** Linienzeichnung derselben Ansicht (dunkle Kanten auf weiß) für die Treueprüfung; geht nicht ans Modell */
    lineDrawing: png64.optional(),
    /** optionale echte Ansicht (Google-3D-Umgebung + geplante Gebäude als Massenmodell), base64-PNG – ersetzt dann das Capture */
    contextPhoto: z.string().max(20_000_000).optional(),
    /** Capture enthält die Google-3D-Umgebung (Photogrammetrie) – eigener Baustein für den Hintergrund */
    googleBackdrop: z.boolean().optional(),
    /** Fassade aus dem Grundriss im Bild (Fenster, Türen, Balkone) */
    hasFacades: z.boolean().optional(),
    locationName: z.string().max(80).optional(),
    floorCounts: z.array(z.number().int().min(1)).optional(),
    buildingFunctions: z.array(z.record(z.string(), z.unknown())).max(30).optional(),
    cameraHeadingDeg: z.number().min(0).max(360).optional(),
    cameraPitchDeg: z.number().min(0).max(90).optional(),
    cameraHeightM: z.number().min(0).optional(),
  })
  .passthrough();
const renderSchema = renderFields.refine((b) => !!(b.capture || b.colorCoded), { message: 'capture should not be empty', path: ['capture'] });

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

  /** Prompt und Modell nur für Admins (Nachjustieren der Bausteine); alle anderen sehen ihre Einstellungen */
  const toJsonRender = (row: RenderRow, admin = false) => {
    const { prompt, model, attempts, elapsedMs, fidelity, ...params } = fromJson<Record<string, unknown>>(row.params, {});
    return {
      _id: row.id,
      evaluationId: row.evaluation_id,
      projectId: row.project_id,
      createdAt: row.created_at,
      imageUrl: `/api/files/${row.image_path}`,
      thumbnailUrl: `/api/files/${row.thumbnail_path}`,
      isPlaceholder: false,
      ...params,
      ...(admin ? { prompt, model, attempts, elapsedMs, fidelity } : {}),
    };
  };

  /** KI-Rendering: farbcodiertes PNG + Prompt → Gemini-Bildmodell. Credits je Bildgröße (1K/2K 3, 4K 6), nur bei Erfolg abgebucht. */
  r.post('/render/image', async (req, res) => {
    const { user } = authOf(req);
    const body = parse(renderSchema, req.body);
    const ev = getEvaluation(ctx, body.evaluationId);
    if (!ev) throw new HttpError(404, 'Scenario not found');
    requireProject(ctx, user.id, ev.project_id, PERMISSIONS.CREATE_EVALUATION);

    const decode = (v: string) => Buffer.from(v.replace(/^data:image\/[a-z+]+;base64,/i, ''), 'base64');
    const png = decode((body.capture ?? body.colorCoded)!);
    if (!isPng(png))
      throw new HttpError(400, body.capture ? 'capture must be a base64 encoded PNG image' : 'colorCoded must be a base64 encoded PNG image');
    const lines = body.lineDrawing ? decode(body.lineDrawing) : undefined;
    if (lines && !isPng(lines)) throw new HttpError(400, 'lineDrawing must be a base64 encoded PNG image');
    let photo: Buffer | undefined;
    if (body.contextPhoto) {
      photo = Buffer.from(body.contextPhoto.replace(/^data:image\/[a-z+]+;base64,/i, ''), 'base64');
      if (!isPng(photo)) throw new HttpError(400, 'contextPhoto must be a base64 encoded PNG image');
    }
    if (!ctx.cfg.geminiApiKey) throw new HttpError(503, 'AI rendering is not set up on this server yet.');

    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const recent = (ctx.db.prepare('SELECT COUNT(*) AS n FROM renders WHERE user_id = ? AND created_at > ?').get(user.id, hourAgo) as { n: number })
      .n;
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
      const started = Date.now();
      const prompt = buildRenderPrompt({ ...body, withPhoto: !!photo || body.googleBackdrop === true });
      const aspectRatio = body.aspectRatio ?? '4:3';
      const model = {
        apiKey: ctx.cfg.geminiApiKey,
        model: ctx.cfg.geminiImageModel,
        temperature: ctx.cfg.renderTemperature,
        topP: ctx.cfg.renderTopP,
      };
      const seed = Math.floor(Math.random() * 1e9);
      const input = { images: [photo ?? png], prompt, imageSize: size, aspectRatio, seed };
      let image = await generateRenderImage(model, input);
      let attempts = image.attempts;
      // Treueprüfung gegen die Linienzeichnung; bei schwachem Wert (falls eingestellt, nur zahlende Konten) ein zweiter Lauf
      let fidelity = lines ? await edgeFidelity(image.data, lines) : null;
      const retryBelow = ctx.cfg.renderFidelityRetryBelow;
      if (!free && lines && fidelity !== null && retryBelow > 0 && fidelity < retryBelow) {
        const second = await generateRenderImage(model, { ...input, seed: seed + 1000 }).catch(() => null);
        if (second) {
          attempts += second.attempts;
          const f2 = await edgeFidelity(second.data, lines);
          console.log(`[render] Treueprüfung ${fidelity} < ${retryBelow} → zweiter Lauf ${f2}`);
          if (f2 !== null && f2 > fidelity) {
            image = second;
            fidelity = f2;
          }
        }
      }
      if (free) image = { ...(await applyWatermark(image.data, image.mimeType)), attempts };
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
      if (lines) fs.writeFileSync(path.join(abs, 'lines.png'), lines);

      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { colorCoded, capture, lineDrawing, contextPhoto, evaluationId, ...params } = body;
      const row: RenderRow = {
        id,
        evaluation_id: ev.id,
        project_id: ev.project_id,
        user_id: user.id,
        image_path: `${dir}/render.${ext}`,
        thumbnail_path: `${dir}/thumbnail.${thumbExt}`,
        // Protokoll (Dok. 64 §4.4): vollständiger Prompt, Modell, Laufzeit, Versuche und Treuewert – Grundlage zum Nachjustieren der Bausteine
        params: toJson({
          ...params,
          outputSize: size,
          aspectRatio,
          watermark: free,
          prompt,
          model: ctx.cfg.geminiImageModel,
          attempts,
          elapsedMs: Date.now() - started,
          fidelity,
        }),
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
              cost_usd: ctx.cfg.renderCostUsd[size] * attempts,
              net,
            });
        })();
      } catch (e) {
        fs.rmSync(abs, { recursive: true, force: true });
        throw e;
      }
      res.json(toJsonRender(row, isLearningAdmin(ctx, user)));
    } finally {
      guard?.release();
    }
  });

  /** Admin: Prompt zu den Einstellungen ansehen, ohne das Modell aufzurufen (Test-Capture im Panel, Dok. 64 §4.4) */
  r.post('/render/preview', (req, res) => {
    const { user } = authOf(req);
    if (!isLearningAdmin(ctx, user)) throw new HttpError(403, 'Only administrators can preview render prompts.');
    const body = parse(
      renderFields.omit({ evaluationId: true, capture: true, colorCoded: true, lineDrawing: true, contextPhoto: true }).partial(),
      req.body,
    );
    res.json({
      prompt: buildRenderPrompt({ ...body, withPhoto: !!body.contextPhoto || body.googleBackdrop === true }),
      model: ctx.cfg.geminiImageModel,
    });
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
      /** Admins sehen Prompt, Modell und Treuewert der Renderings */
      admin: isLearningAdmin(ctx, user),
    });
  });

  r.get('/render/evaluation/:evaluationId', (req, res) => {
    const { user } = authOf(req);
    const ev = getEvaluation(ctx, req.params.evaluationId);
    if (!ev) throw new HttpError(404, 'Scenario not found');
    requireProject(ctx, user.id, ev.project_id);
    const rows = ctx.db.prepare('SELECT * FROM renders WHERE evaluation_id = ? ORDER BY created_at DESC').all(ev.id) as RenderRow[];
    const admin = isLearningAdmin(ctx, user);
    res.json(rows.map((row) => toJsonRender(row, admin)));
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
