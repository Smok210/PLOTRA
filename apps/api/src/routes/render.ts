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
import { QWEN_LINES_NOTE, QWEN_NEGATIVE, QWEN_PHOTO_PREFIX, generateQwenImage, qwenCostUsd, qwenSize } from '../lib/renderQwen.js';
import type { RenderSize } from '../config.js';
import { edgeFidelity } from '../lib/renderFidelity.js';
import { PART_KINDS, analysePartMap, materialFidelity, type MaterialFidelity, type PartLegendEntry, type PartRegion } from '../lib/renderParts.js';
import {
  ASPECT_RATIOS,
  BACKGROUNDS,
  ADHERENCES,
  CROWDS,
  FACADE_MATERIALS,
  GREENINGS,
  MASK_MATERIAL_IDS,
  MATERIAL_MAP_KINDS,
  PAVINGS,
  REFERENCE_PURPOSES,
  MAX_REFERENCES,
  GROUND_FLOORS,
  LIGHTS,
  MOODS,
  SEASONS,
  RENDER_STYLES,
  ROOFS,
  VEGETATIONS,
  WEATHERS,
  WINDOW_FRAMES,
  buildRenderPrompt,
  type RenderPromptInput,
} from '../lib/renderPrompts.js';
import { isLearningAdmin } from '../lib/learning.js';
import { RENDER_SIZES, applyWatermark, freeRenderQuota, netHash, reserveFreeRender } from '../lib/renderGuard.js';
import { requireProject } from '../lib/permissions.js';
import { objectIdSchema, parse } from '../lib/validate.js';

const png64 = z.string().max(40_000_000);
/** JPEG an der SOI-Markierung erkennen (Referenzbild; der Client schickt es als JPEG) */
const isJpeg = (b: Buffer) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
/** Modelle: Gemini 3 Pro Image („Premium“) und Qwen-Image-Edit-2511 über fal.ai („Standard“, Dok. 64 Stufe 2) */
export const RENDER_PROVIDERS = ['gemini', 'qwen'] as const;
type RenderProvider = (typeof RENDER_PROVIDERS)[number];

const renderFields = z
  .object({
    evaluationId: objectIdSchema,
    style: z.enum(RENDER_STYLES).optional(),
    weather: z.enum(WEATHERS).optional(),
    light: z.enum(LIGHTS).optional(),
    season: z.enum(SEASONS).optional(),
    mood: z.enum(MOODS).optional(),
    timeOfDayMinutes: z.number().int().min(0).max(1439).optional(),
    dayOfYear: z.number().int().min(0).max(365).optional(),
    showPeopleAndCars: z.boolean().optional(),
    backdrop: z.enum(['studio', 'room']).optional(),
    facadeMaterial: z.enum(FACADE_MATERIALS).optional(),
    /** Material je Gebäude mit Bildposition (−1…1) aus dem Capture */
    buildingMaterials: z
      .array(z.object({ material: z.enum(FACADE_MATERIALS), x: z.number().min(-2).max(2), y: z.number().min(-2).max(2) }))
      .max(30)
      .optional(),
    roof: z.enum(ROOFS).optional(),
    windowFrames: z.enum(WINDOW_FRAMES).optional(),
    groundFloor: z.enum(GROUND_FLOORS).optional(),
    background: z.enum(BACKGROUNDS).optional(),
    vegetation: z.enum(VEGETATIONS).optional(),
    notes: z.string().max(300).optional(),
    /** Bildgröße; Gratis-Tarif nur 1K, sonst Standard 2K */
    outputSize: z.enum(RENDER_SIZES).optional(),
    /** Modell; Gratis-Tarif immer Gemini */
    provider: z.enum(RENDER_PROVIDERS).optional(),
    /** Seitenverhältnis des Ergebnisses (aus dem Viewport) */
    aspectRatio: z.enum(ASPECT_RATIOS).optional(),
    /** Render-Capture: schattierte 3D-Ansicht mit Materialien und Kanten (base64-PNG) – das Eingabebild fürs Modell */
    capture: png64.optional(),
    /** älterer Client: farbcodiertes Segmentierungsbild statt Capture */
    colorCoded: png64.optional(),
    /** Linienzeichnung derselben Ansicht (dunkle Kanten auf weiß) für die Treueprüfung; geht nicht ans Modell */
    lineDrawing: png64.optional(),
    /** Materialkarte derselben Ansicht (Dok. 76 §15): reine Farben je Material der gestalteten Gebäude, sonst schwarz */
    materialMask: png64.optional(),
    /** Materialien der Karte in der Reihenfolge der Kartenfarben */
    materialLegend: z.array(z.enum(MASK_MATERIAL_IDS)).max(8).optional(),
    /** Art der Karte: Grenzlinien (Standard des Clients), keine Karte oder – ältere Clients – reine Farben */
    materialMapKind: z.enum(MATERIAL_MAP_KINDS).optional(),
    /**
     * Bauteilkarte (Dok. 115 Stufe A): jede Fläche der geplanten Gebäude in einer exakten Kennfarbe je Gebäude × Bauteil × Material.
     * Geht nie ans Modell – der Server macht daraus die Bauteiltabelle im Prompt und misst die Materialtreue.
     */
    partMap: png64.optional(),
    partLegend: z
      .array(
        z.object({
          colour: z.string().regex(/^#[0-9a-f]{6}$/),
          building: z.string().max(64),
          part: z.enum(PART_KINDS),
          material: z.string().max(40),
        }),
      )
      .max(400)
      .optional(),
    /** Bildposition je Gebäude (−1…1, Mitte der Hülle) für die Nummerierung von links nach rechts */
    partPositions: z.record(z.string().max(64), z.object({ x: z.number().min(-2).max(2), y: z.number().min(-2).max(2) })).optional(),
    adherence: z.enum(ADHERENCES).optional(),
    crowd: z.enum(CROWDS).optional(),
    paving: z.enum(PAVINGS).optional(),
    greening: z.enum(GREENINGS).optional(),
    /** optionale echte Ansicht (Google-3D-Umgebung + geplante Gebäude als Massenmodell), base64-PNG – ersetzt dann das Capture */
    contextPhoto: z.string().max(20_000_000).optional(),
    /** Capture enthält die Google-3D-Umgebung (Photogrammetrie) – eigener Baustein für den Hintergrund */
    googleBackdrop: z.boolean().optional(),
    /**
     * Referenzbild des Nutzers (JPEG/PNG, base64, Nutzer 29.11.2026): geht als letztes Bild an Gemini, nur als Vorlage.
     * Rechte am Bild regeln die Nutzungsbedingungen (§ 6), kein Hinweis in der App.
     */
    referenceImage: z.string().max(14_000_000).optional(),
    referencePurpose: z.enum(REFERENCE_PURPOSES).optional(),
    /** mehrere Referenzbilder (Nutzer 03.12.2026), je mit Zweck; gehen in dieser Reihenfolge als letzte Bilder an Gemini */
    references: z.array(z.object({ image: z.string().max(14_000_000), purpose: z.enum(REFERENCE_PURPOSES) })).max(MAX_REFERENCES).optional(),
    /** nur Prompt-Vorschau: Zwecke der Referenzbilder ohne die Bilder */
    referencePurposes: z.array(z.enum(REFERENCE_PURPOSES)).max(MAX_REFERENCES).optional(),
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

interface PartInputs {
  map: Buffer;
  legend: PartLegendEntry[];
  positions: Record<string, { x: number; y: number }>;
  regions: PartRegion[];
}

/** Bauteilkarte prüfen und auswerten (Dok. 115 Stufe A); ohne Karte, Legende oder lesbare Bereiche undefined */
async function partInputs(
  map: Buffer | undefined,
  legend: PartLegendEntry[] | undefined,
  positions: Record<string, { x: number; y: number }> | undefined,
): Promise<PartInputs | undefined> {
  if (!map || !legend?.length) return undefined;
  if (!isPng(map)) throw new HttpError(400, 'partMap must be a base64 encoded PNG image');
  const pos = positions ?? {};
  const regions = await analysePartMap(map, legend, pos).catch(() => []);
  return regions.length ? { map, legend, positions: pos, regions } : undefined;
}

export function renderRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/render', requireAuth(ctx));

  /** Prompt und Modell nur für Admins (Nachjustieren der Bausteine); alle anderen sehen ihre Einstellungen */
  const toJsonRender = (row: RenderRow, admin = false) => {
    // Bauteilkarte: Legende und Bildbereiche nur intern (Prompt, Treue), nicht in der Liste
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { prompt, model, attempts, elapsedMs, fidelity, materialFidelity: matFid, partLegend: _pl, partPositions: _pp, partRegions, ...params } = fromJson<Record<string, unknown>>(row.params, {});
    return {
      _id: row.id,
      evaluationId: row.evaluation_id,
      projectId: row.project_id,
      createdAt: row.created_at,
      imageUrl: `/api/files/${row.image_path}`,
      thumbnailUrl: `/api/files/${row.thumbnail_path}`,
      isPlaceholder: false,
      ...params,
      ...(admin ? { prompt, model, attempts, elapsedMs, fidelity, materialFidelity: matFid, partRegions } : {}),
    };
  };

  const qwenReady = () => !!ctx.cfg.falKey;
  /** Modell verfügbar? Gemini braucht GEMINI_API_KEY, Qwen (fal.ai) FAL_KEY */
  const requireProvider = (p: RenderProvider) => {
    if (p === 'gemini' && !ctx.cfg.geminiApiKey) throw new HttpError(503, 'AI rendering is not set up on this server yet.');
    if (p === 'qwen' && !qwenReady()) throw new HttpError(503, 'The standard render model is not set up on this server yet.');
  };
  const creditsFor = (p: RenderProvider, size: RenderSize) =>
    p === 'qwen' ? ctx.cfg.renderCostsQwen[size === '4K' ? '2K' : size] : ctx.cfg.renderCosts[size];

  interface ModelResult {
    image: { data: Buffer; mimeType: string };
    attempts: number;
    fidelity: number | null;
    /** Materialtreue (Dok. 115 §3.2), nur mit Bauteilkarte */
    materialFidelity: MaterialFidelity | null;
    model: string;
    costUsd: number;
    elapsedMs: number;
  }

  /** Modellaufruf mit Treueprüfung (und, falls eingestellt, Zweitlauf bei schwachem Treuewert) */
  async function runModel(o: {
    provider: RenderProvider;
    image: Buffer;
    lines?: Buffer;
    /** Materialkarte: geht bei Gemini als zweites Bild mit (der Prompt muss sie dann erklären) */
    mask?: Buffer;
    prompt: string;
    size: RenderSize;
    aspectRatio: string;
    allowRetry: boolean;
    /** fotorealistischer Stil (Qwen bekommt dann Foto-Vorsatz und Negativ-Prompt) */
    photoStyle?: boolean;
    /** Referenzbilder des Nutzers: nur Gemini, immer als letzte Bilder (der Prompt nennt sie „the last image(s)“) */
    references?: Buffer[];
    /** Bauteilkarte für die Materialtreue (geht nicht ans Modell) */
    parts?: PartInputs;
  }): Promise<ModelResult> {
    const started = Date.now();
    const seed = Math.floor(Math.random() * 1e9);
    let call: (seed: number) => Promise<{ data: Buffer; mimeType: string; attempts: number }>;
    let model: string;
    let unitUsd: number;
    if (o.provider === 'qwen') {
      const { width, height } = qwenSize(o.aspectRatio, o.size === '4K' ? '2K' : o.size);
      const opts = { falKey: ctx.cfg.falKey!, model: ctx.cfg.qwenModel, steps: ctx.cfg.qwenSteps, guidance: ctx.cfg.qwenGuidance };
      const images = o.lines ? [o.image, o.lines] : [o.image];
      // nur bei photorealistischen Stilen auf „Foto“ drängen; Arbeitsmodell/Collage/Laviert sollen ihren Look behalten
      const photo = o.photoStyle !== false;
      const prompt = [photo ? QWEN_PHOTO_PREFIX : '', o.prompt, o.lines ? QWEN_LINES_NOTE : ''].filter(Boolean).join('\n');
      call = (s) => generateQwenImage(opts, { images, prompt, width, height, seed: s, negativePrompt: photo ? QWEN_NEGATIVE : undefined });
      model = ctx.cfg.qwenModel;
      unitUsd = qwenCostUsd(width, height);
    } else {
      const opts = {
        apiKey: ctx.cfg.geminiApiKey!,
        model: ctx.cfg.geminiImageModel,
        temperature: ctx.cfg.renderTemperature,
        topP: ctx.cfg.renderTopP,
      };
      const images = [o.image, ...(o.mask ? [o.mask] : []), ...(o.references ?? [])];
      call = (s) => generateRenderImage(opts, { images, prompt: o.prompt, imageSize: o.size, aspectRatio: o.aspectRatio, seed: s });
      model = ctx.cfg.geminiImageModel;
      unitUsd = ctx.cfg.renderCostUsd[o.size];
    }
    let image = await call(seed);
    let attempts = image.attempts;
    // Treueprüfung gegen die Linienzeichnung; bei schwachem Wert (falls eingestellt, nur zahlende Konten) ein zweiter Lauf
    let fidelity = o.lines ? await edgeFidelity(image.data, o.lines) : null;
    const retryBelow = ctx.cfg.renderFidelityRetryBelow;
    if (o.allowRetry && o.lines && fidelity !== null && retryBelow > 0 && fidelity < retryBelow) {
      const second = await call(seed + 1000).catch(() => null);
      if (second) {
        attempts += second.attempts;
        const f2 = await edgeFidelity(second.data, o.lines);
        console.log(`[render] Treueprüfung ${fidelity} < ${retryBelow} → zweiter Lauf ${f2}`);
        if (f2 !== null && f2 > fidelity) {
          image = second;
          fidelity = f2;
        }
      }
    }
    const matFidelity = o.parts ? await materialFidelity(image.data, o.parts.map, o.parts.legend, o.parts.positions) : null;
    if (matFidelity?.misses.length) console.log(`[render] Materialtreue ${matFidelity.score}, abweichend: ${matFidelity.misses.map((m) => `${m.building}/${m.part}`).join(', ')}`);
    return { image, attempts, fidelity, materialFidelity: matFidelity, model, costUsd: unitUsd * attempts, elapsedMs: Date.now() - started };
  }

  /** Bild (ggf. mit Wasserzeichen), Vorschau und Eingaben ablegen, Credits abbuchen und die Zeile schreiben */
  async function storeRender(o: {
    ev: { id: string; project_id: string };
    userId: string;
    result: ModelResult;
    watermark: boolean;
    inputs: { png: Buffer; photo?: Buffer; lines?: Buffer; mask?: Buffer; partMap?: Buffer; references?: Buffer[] };
    params: Record<string, unknown>;
    charge: { credits: number; free: boolean } | null;
    size: RenderSize;
    net: string;
  }): Promise<RenderRow> {
    const image = o.watermark ? await applyWatermark(o.result.image.data, o.result.image.mimeType) : o.result.image;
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
    const dir = path.posix.join(o.ev.project_id, 'renders', o.ev.id, `${id}-${randomToken(18)}`); // nicht erratbar (Abruf ohne Anmeldung)
    const abs = path.join(ctx.cfg.filesDir, dir);
    fs.mkdirSync(abs, { recursive: true });
    fs.writeFileSync(path.join(abs, `render.${ext}`), image.data);
    fs.writeFileSync(path.join(abs, `thumbnail.${thumbExt}`), thumb);
    fs.writeFileSync(path.join(abs, 'input.png'), o.inputs.png);
    if (o.inputs.photo) fs.writeFileSync(path.join(abs, 'context.png'), o.inputs.photo);
    if (o.inputs.lines) fs.writeFileSync(path.join(abs, 'lines.png'), o.inputs.lines);
    if (o.inputs.mask) fs.writeFileSync(path.join(abs, 'mask.png'), o.inputs.mask);
    if (o.inputs.partMap) fs.writeFileSync(path.join(abs, 'parts.png'), o.inputs.partMap);
    // Referenzbilder: reference.jpg (wie bisher), weitere reference-2.jpg …
    (o.inputs.references ?? []).forEach((ref, i) => {
      const base = i ? `reference-${i + 1}` : 'reference';
      fs.writeFileSync(path.join(abs, `${base}.${isPng(ref) ? 'png' : 'jpg'}`), ref);
    });
    const row: RenderRow = {
      id,
      evaluation_id: o.ev.id,
      project_id: o.ev.project_id,
      user_id: o.userId,
      image_path: `${dir}/render.${ext}`,
      thumbnail_path: `${dir}/thumbnail.${thumbExt}`,
      // Protokoll (Dok. 64 §4.4): vollständiger Prompt, Modell, Laufzeit, Versuche und Treuewert – Grundlage zum Nachjustieren der Bausteine
      params: toJson({
        ...o.params,
        watermark: o.watermark,
        model: o.result.model,
        attempts: o.result.attempts,
        elapsedMs: o.result.elapsedMs,
        fidelity: o.result.fidelity,
        ...(o.result.materialFidelity ? { materialFidelity: o.result.materialFidelity } : {}),
      }),
      created_at: nowIso(),
    };
    try {
      ctx.db.transaction(() => {
        if (o.charge) chargeCredits(ctx, o.userId, o.charge.credits, 'render', id);
        ctx.db
          .prepare(
            `INSERT INTO renders (id, evaluation_id, project_id, user_id, image_path, thumbnail_path, params, free, output_size, cost_usd, net, created_at)
             VALUES (@id, @evaluation_id, @project_id, @user_id, @image_path, @thumbnail_path, @params, @free, @output_size, @cost_usd, @net, @created_at)`,
          )
          .run({ ...row, free: o.charge?.free ? 1 : 0, output_size: o.size, cost_usd: o.result.costUsd, net: o.net });
      })();
    } catch (e) {
      fs.rmSync(abs, { recursive: true, force: true });
      throw e;
    }
    return row;
  }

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
    const mask = body.materialMask && (body.materialLegend?.length || body.partLegend?.length) ? decode(body.materialMask) : undefined;
    if (mask && !isPng(mask)) throw new HttpError(400, 'materialMask must be a base64 encoded PNG image');
    const parts = await partInputs(body.partMap ? decode(body.partMap) : undefined, body.partLegend, body.partPositions);
    let photo: Buffer | undefined;
    if (body.contextPhoto) {
      photo = Buffer.from(body.contextPhoto.replace(/^data:image\/[a-z+]+;base64,/i, ''), 'base64');
      if (!isPng(photo)) throw new HttpError(400, 'contextPhoto must be a base64 encoded PNG image');
    }
    // Referenzbilder: neue Liste, sonst das einzelne Bild der früheren Schnittstelle
    const refInputs = body.references?.length ? body.references : body.referenceImage ? [{ image: body.referenceImage, purpose: body.referencePurpose ?? 'surroundings' }] : [];
    const references = refInputs.map((r) => decode(r.image));
    if (references.some((x) => !isPng(x) && !isJpeg(x))) throw new HttpError(400, 'The reference image must be a JPEG or PNG image.');
    const referencePurposes = refInputs.map((r) => r.purpose);
    const reference = references.length > 0;
    // Gratis-Tarif immer Gemini; mit Google-3D-Umgebung ebenfalls: Qwen gibt dort das Eingabebild fast unverändert zurück (Vergleich 20.11.).
    // Referenzbild nur mit Gemini (Nutzer 29.11.2026)
    const googleScene = !!photo || body.googleBackdrop === true;
    const requested: RenderProvider = body.provider ?? 'gemini';
    const provider: RenderProvider = user.plan_type === 'FREE' || googleScene || !!reference ? 'gemini' : requested;
    requireProvider(provider);

    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const recent = (ctx.db.prepare('SELECT COUNT(*) AS n FROM renders WHERE user_id = ? AND created_at > ?').get(user.id, hourAgo) as { n: number })
      .n;
    if (recent >= ctx.cfg.renderLimitPerHour) throw new HttpError(429, 'The render limit has been reached.');

    const free = user.plan_type === 'FREE';
    const size = body.outputSize ?? (free ? '1K' : '2K');
    if (provider === 'qwen' && size === '4K') throw new HttpError(400, 'The standard model renders up to 2K.');
    const cost = creditsFor(provider, size);
    // Vorab-Prüfung: ohne genug Credits kein (kostenpflichtiger) Aufruf beim Bilddienst
    const credits = getCredits(ctx, user.id);
    if ((free ? credits.free : credits.license) < cost) {
      chargeCredits(ctx, user.id, cost, 'render', ev.id); // throws 461
    }
    // Gratis-Tarif: Monatsdeckel, nur 1K, Limit je Netz, gemeinsames Tagesbudget (Dok. 64) – reserviert bis zum Ende des Aufrufs
    const net = netHash(ctx, req.ip);
    const guard = free ? reserveFreeRender(ctx, { userId: user.id, net, size }) : null;

    try {
      // Materialkarte nur an Gemini (Qwen bekommt als zweites Bild die Linienzeichnung) und nur, wenn eingeschaltet
      const useMask = !!mask && body.materialMapKind !== 'off' && provider === 'gemini' && ctx.cfg.renderMaterialMask;
      const prompt = buildRenderPrompt({
        ...body,
        reference: undefined,
        withPhoto: !!photo || body.googleBackdrop === true,
        withMaterialMap: useMask,
        references: referencePurposes,
        partRegions: parts?.regions,
      });
      const aspectRatio = body.aspectRatio ?? '4:3';
      const result = await runModel({
        provider,
        image: photo ?? png,
        lines,
        mask: useMask ? mask : undefined,
        prompt,
        size,
        aspectRatio,
        allowRetry: !free,
        photoStyle: (body.style ?? 'photorealistic') === 'photorealistic',
        references,
        parts,
      });
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { colorCoded, capture, lineDrawing, materialMask, partMap: _pm, contextPhoto, referenceImage, referencePurpose: _rp, references: _refs, referencePurposes: _rps, evaluationId, ...params } = body;
      const row = await storeRender({
        ev,
        userId: user.id,
        result,
        watermark: free,
        inputs: { png, photo, lines, mask, partMap: parts?.map, references },
        params: { ...params, ...(parts ? { partRegions: parts.regions } : {}), ...(reference ? { referencePurpose: referencePurposes[0], referencePurposes } : {}), provider, ...(requested !== provider ? { requestedProvider: requested } : {}), outputSize: size, aspectRatio, prompt, ...(mask ? { materialMap: useMask } : {}) },
        charge: { credits: cost, free },
        size,
        net,
      });
      res.json(toJsonRender(row, isLearningAdmin(ctx, user)));
    } finally {
      guard?.release();
    }
  });

  /**
   * Admin: dasselbe Eingabebild mit dem anderen (oder gewählten) Modell neu rechnen – für den Vergleich Gemini ↔ Qwen auf echten
   * Szenen (Dok. 64 §7). Gleicher Prompt, Ergebnis als eigenes Rendering mit Verweis `comparedTo`; keine Credits, Kosten im Protokoll.
   */
  r.post('/render/:renderId/compare', async (req, res) => {
    const { user } = authOf(req);
    if (!isLearningAdmin(ctx, user)) throw new HttpError(403, 'Only administrators can compare render models.');
    const src = ctx.db.prepare('SELECT * FROM renders WHERE id = ?').get(req.params.renderId) as RenderRow | undefined;
    if (!src) throw new HttpError(404, 'Render not found');
    const ev = getEvaluation(ctx, src.evaluation_id);
    if (!ev) throw new HttpError(404, 'Scenario not found');
    requireProject(ctx, user.id, ev.project_id);
    const old = fromJson<Record<string, unknown>>(src.params, {});
    // `materialMap`: dasselbe Modell mit bzw. ohne Materialkarte neu rechnen (Vergleich der Kantentreue, Dok. 76 §15)
    const { provider: wanted, materialMap } = parse(z.object({ provider: z.enum(RENDER_PROVIDERS).optional(), materialMap: z.boolean().optional() }), req.body ?? {});
    const provider: RenderProvider = wanted ?? (materialMap !== undefined ? (old.provider === 'qwen' ? 'qwen' : 'gemini') : old.provider === 'qwen' ? 'gemini' : 'qwen');
    requireProvider(provider);
    const dir = path.join(ctx.cfg.filesDir, path.posix.dirname(src.image_path));
    const read = (f: string) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f)) : undefined);
    const png = read('input.png');
    if (!png || typeof old.prompt !== 'string') throw new HttpError(409, 'This render has no stored input to compare with.');
    const photo = read('context.png');
    const lines = read('lines.png');
    const mask = read('mask.png');
    const parts = await partInputs(read('parts.png'), old.partLegend as PartLegendEntry[] | undefined, old.partPositions as Record<string, { x: number; y: number }> | undefined);
    const references: Buffer[] = [];
    for (let i = 0; i < MAX_REFERENCES; i++) {
      const base = i ? `reference-${i + 1}` : 'reference';
      const r = read(`${base}.jpg`) ?? read(`${base}.png`);
      if (!r) break;
      references.push(r);
    }
    if (references.length && provider !== 'gemini') throw new HttpError(409, 'Renders with a reference image use Premium (Gemini) only.');
    const oldPurposes = (Array.isArray(old.referencePurposes) ? old.referencePurposes : old.referencePurpose ? [old.referencePurpose] : []) as NonNullable<RenderPromptInput['references']>;
    if (materialMap !== undefined && (!mask || provider !== 'gemini')) throw new HttpError(409, 'This render has no material map to compare with.');
    // mit Karte: wie gespeichert bzw. gewünscht; der Prompt wird dann aus den gespeicherten Einstellungen neu gebaut
    const useMask = !!mask && provider === 'gemini' && (materialMap ?? old.materialMap === true);
    const prompt =
      materialMap === undefined && (old.materialMap === true) === useMask
        ? (old.prompt as string)
        : buildRenderPrompt({
            ...(old as RenderPromptInput),
            withPhoto: !!photo || old.googleBackdrop === true,
            withMaterialMap: useMask,
            reference: undefined,
            references: references.map((_, i) => oldPurposes[i] ?? 'surroundings'),
          });
    const size = (old.outputSize === '4K' && provider === 'qwen' ? '2K' : (old.outputSize as RenderSize | undefined)) ?? '2K';
    const aspectRatio = typeof old.aspectRatio === 'string' ? old.aspectRatio : '4:3';
    const result = await runModel({
      provider,
      image: photo ?? png,
      lines,
      mask: useMask ? mask : undefined,
      prompt,
      size,
      aspectRatio,
      allowRetry: false,
      photoStyle: (old.style ?? 'photorealistic') === 'photorealistic',
      references,
      parts,
    });
    const row = await storeRender({
      ev,
      userId: user.id,
      result,
      watermark: false,
      inputs: { png, photo, lines, mask, partMap: parts?.map, references },
      params: { ...old, provider, outputSize: size, prompt, comparedTo: src.id, ...(mask ? { materialMap: useMask } : {}) },
      charge: null,
      size,
      net: netHash(ctx, req.ip),
    });
    res.json(toJsonRender(row, true));
  });

  /** Admin: Prompt zu den Einstellungen ansehen, ohne das Modell aufzurufen (Test-Capture im Panel, Dok. 64 §4.4) */
  r.post('/render/preview', async (req, res) => {
    const { user } = authOf(req);
    if (!isLearningAdmin(ctx, user)) throw new HttpError(403, 'Only administrators can preview render prompts.');
    const body = parse(
      renderFields.omit({ evaluationId: true, capture: true, colorCoded: true, lineDrawing: true, materialMask: true, contextPhoto: true, referenceImage: true, references: true }).partial(),
      req.body,
    );
    const decode = (v: string) => Buffer.from(v.replace(/^data:image\/[a-z+]+;base64,/i, ''), 'base64');
    const parts = await partInputs(body.partMap ? decode(body.partMap) : undefined, body.partLegend, body.partPositions);
    res.json({
      partRegions: parts?.regions ?? [],
      prompt: buildRenderPrompt({
        ...body,
        partRegions: parts?.regions,
        withPhoto: !!body.contextPhoto || body.googleBackdrop === true,
        withMaterialMap: !!body.materialLegend?.length && body.materialMapKind !== 'off' && ctx.cfg.renderMaterialMask,
        reference: undefined,
        references: body.referencePurposes ?? (body.referencePurpose ? [body.referencePurpose] : []),
      }),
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
      /** Modelle mit Credits je Größe; Qwen nur für zahlende Tarife und mit FAL_KEY */
      providers: [
        { id: 'gemini', available: !!ctx.cfg.geminiApiKey, sizes: RENDER_SIZES.map((s) => ({ size: s, credits: ctx.cfg.renderCosts[s] })) },
        {
          id: 'qwen',
          available: !free && qwenReady(),
          sizes: (['1K', '2K'] as const).map((s) => ({ size: s, credits: ctx.cfg.renderCostsQwen[s] })),
        },
      ],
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
