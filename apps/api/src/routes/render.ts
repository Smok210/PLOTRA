import crypto from 'node:crypto';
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
import { PART_KINDS, analysePartMap, materialFidelity, materialInfo, numberBuildings, type MaterialFidelity, type PartLegendEntry, type PartRegion } from '../lib/renderParts.js';
import {
  composeBase,
  composeSprites,
  coverage,
  cutLayer,
  dilate,
  entryAt,
  entryMask,
  fitImage,
  fitSprite,
  growBox,
  labelBoxes,
  layerMasks,
  markedImage,
  maskPng,
  movedBox,
  occluderMask,
  ownerRegions,
  readMask,
  shadowEllipse,
  spriteMask,
  treeLabels,
  treeRegion,
  type PlacedSprite,
  type RenderTree,
  type TreeLayer,
} from '../lib/renderLayers.js';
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
  buildFixPrompt,
  buildPlatePrompt,
  buildFurnitureRemovalPrompt,
  buildPlantPrompt,
  buildShadowPrompt,
  buildSpriteCutPrompt,
  buildTreeRemovalPrompt,
  objectWord,
  TREE_SPECIES,
  treeSpeciesWord,
  INTERIOR_FLOORS,
  INTERIOR_LIGHTS,
  INTERIOR_WALLS,
  buildRenderPrompt,
  referenceText,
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
    /**
     * Rendering in Ebenen (Dok. 115 Stufe B, Nano Banana 3): erst die Umgebung ohne Neubauten neu, dann die Neubauten per Maske hinein.
     * `environment` = dieselbe Ansicht ohne Neubauten (wie das Capture, ggf. mit Google 3D), `environmentModel` = ohne Google 3D mit den
     * LoD2-Nachbarn (nur wenn Google 3D an war: dann ist das Modell die Grundlage der Platte und die Google-Ansicht nur Vorlage).
     */
    layered: z.boolean().optional(),
    /** verschiebbare Bäume (Stufe C): Baumkarte, Ansicht ohne Bäume, Bäume mit Bildposition und die Projektion der Aufnahme */
    treeMap: png64.optional(),
    withoutTrees: png64.optional(),
    trees: z
      .array(
        z.object({
          key: z.number().int().min(1).max(65535),
          id: z.string().max(64).nullable(),
          kind: z.enum(['scenario', 'context', 'furniture', 'street']),
          type: z.string().max(40).optional(),
          foot: z.object({ x: z.number(), y: z.number() }),
          top: z.object({ x: z.number(), y: z.number() }),
          world: z.object({ x: z.number(), y: z.number(), z: z.number() }),
          height: z.number().min(0).max(200),
        }),
      )
      .max(600)
      .optional(),
    viewProj: z.array(z.number()).length(16).optional(),
    /** Fußgänger (Stufe D §6.1): Erdgeschoss je Gebäude mit Bildposition, Stadtmöbel im Bild */
    groundFloors: z
      .array(z.object({ x: z.number().min(-1.5).max(1.5), y: z.number().min(-1.5).max(1.5), use: z.enum(['shops', 'homes', 'offices']) }))
      .max(30)
      .optional(),
    streetFurniture: z.boolean().optional(),
    /** Innenansicht (Dok. 115 Stufe D): Raum aus dem Grundriss; Eingabe = Lehmmodell mit echtem Ausblick, Möbel als „trees“ */
    interior: z
      .object({
        roomType: z.string().max(20),
        roomLabel: z.string().max(60).optional(),
        areaM2: z.number().min(0).max(1000).optional(),
        clearHeightM: z.number().min(1).max(10).optional(),
        floorIndex: z.number().int().min(-5).max(200).optional(),
        viewDirection: z.string().max(20).optional(),
        windowFacings: z.array(z.string().max(20)).max(8).optional(),
        furniture: z.array(z.string().max(40)).max(200).optional(),
        hasView: z.boolean().optional(),
        floor: z.enum(INTERIOR_FLOORS).optional(),
        walls: z.enum(INTERIOR_WALLS).optional(),
        light: z.enum(INTERIOR_LIGHTS).optional(),
      })
      .optional(),
    environment: png64.optional(),
    environmentModel: png64.optional(),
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
    const { prompt, platePrompt, model, attempts, elapsedMs, fidelity, materialFidelity: matFid, partLegend: _pl, partPositions: _pp, partRegions, layerFiles, layerFixes, trees: _trees, treeLayers, clearedFile, viewProj, ...params } = fromJson<Record<string, unknown>>(row.params, {});
    const dir = path.posix.dirname(row.image_path);
    const lf = layerFiles as { environment?: string; building?: string } | undefined;
    return {
      _id: row.id,
      evaluationId: row.evaluation_id,
      projectId: row.project_id,
      createdAt: row.created_at,
      imageUrl: `/api/files/${row.image_path}`,
      thumbnailUrl: `/api/files/${row.thumbnail_path}`,
      isPlaceholder: false,
      ...params,
      // Ebenen (Dok. 115 Stufe B): Umgebung und Gebäude einzeln; Flächen anklickbar, wenn eine Bauteilkarte da ist
      ...(lf?.environment && lf.building ? { layers: { environmentUrl: `/api/files/${dir}/${lf.environment}`, buildingUrl: `/api/files/${dir}/${lf.building}` } } : {}),
      ...(_pl ? { editableParts: true } : {}),
      // Bäume (Stufe C): vor dem Freistellen nur „möglich“, danach Ebenen mit Rahmen, Fuß und Projektion fürs Verschieben
      ...(Array.isArray(_trees) && _trees.length && !treeLayers ? { movableTrees: true } : {}),
      ...(Array.isArray(treeLayers) && clearedFile
        ? {
            trees: {
              clearedUrl: `/api/files/${dir}/${clearedFile}`,
              viewProj,
              layers: (treeLayers as TreeLayer[]).map(({ file, area: _area, ...t }) => ({ ...t, url: `/api/files/${dir}/${file}` })),
            },
          }
        : {}),
      ...(admin ? { prompt, platePrompt, model, attempts, elapsedMs, fidelity, materialFidelity: matFid, partRegions, layerFixes } : {}),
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
    /** Ebenen (Stufe B): Umgebungsplatte, Gebäudeebene (RGBA), Bearbeitungsmaske, Nachbesserungen */
    layers?: LayerResult;
  }

  interface LayerResult {
    plate: { data: Buffer; mimeType: string };
    plateCached: boolean;
    building: Buffer;
    mask: Buffer;
    fixes: { building: number; part: string; material: string; kept: boolean }[];
  }

  const extOf = (mime: string) => (mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png');
  const nb3Opts = () => ({ apiKey: ctx.cfg.geminiApiKey!, model: ctx.cfg.geminiLayerModel, timeoutMs: 400_000 });

  /** Fehlende Flächen gezielt nachbessern (Dok. 115 §4.4): je Fläche ein Maskenschritt, höchstens `max`; behalten nur, wenn die Treue nicht sinkt */
  async function fixMisses(o: {
    image: { data: Buffer; mimeType: string };
    fidelity: MaterialFidelity;
    parts: PartInputs;
    max: number;
    size: RenderSize;
    aspectRatio: string;
  }): Promise<{ image: { data: Buffer; mimeType: string }; fidelity: MaterialFidelity; calls: number; fixes: LayerResult['fixes'] }> {
    let { image, fidelity } = o;
    let calls = 0;
    const fixes: LayerResult['fixes'] = [];
    const numbers = numberBuildings(
      o.parts.legend.map((e) => e.building),
      o.parts.positions,
    );
    for (const miss of fidelity.misses.slice(0, o.max)) {
      const entries = o.parts.legend.filter((e) => numbers.get(e.building) === miss.building && e.part === miss.part && e.material === miss.material);
      const info = materialInfo(miss.material);
      if (!entries.length || !info) continue;
      const img = await loadImage(image.data);
      const w = img.width;
      const h = img.height;
      const m = await entryMask(o.parts.map, entries.map((e) => e.colour), w, h, 2);
      if (coverage(m) < 0.001) continue;
      const out = await generateRenderImage(nb3Opts(), {
        images: [image.data, await maskPng(m, w, h)],
        roles: ['BASE_IMAGE', 'MASK'],
        thinking: 'HIGH',
        prompt: buildFixPrompt(miss.part, info.text),
        imageSize: o.size === '4K' ? '2K' : o.size,
        aspectRatio: o.aspectRatio,
      }).catch((e) => {
        console.warn('[render] Nachbesserung fehlgeschlagen:', (e as Error).message);
        return null;
      });
      if (!out) continue;
      calls += out.attempts;
      const f2 = await materialFidelity(out.data, o.parts.map, o.parts.legend, o.parts.positions);
      const kept = !!f2 && f2.score >= fidelity.score;
      console.log(`[render] Nachbesserung Gebäude ${miss.building}/${miss.part}: Treue ${fidelity.score} → ${f2?.score ?? '-'}${kept ? '' : ' (verworfen)'}`);
      fixes.push({ ...miss, kept });
      if (kept) {
        image = out;
        fidelity = f2!;
      }
    }
    return { image, fidelity, calls, fixes };
  }

  /**
   * Ebenen (Dok. 115 Stufe B): 1. Umgebungsplatte aus dem Modell ohne Neubauten (Google 3D nur als Vorlage), je Ansicht und
   * Einstellungen zwischengespeichert; 2. Grundbild = Platte + Neubauten aus dem Capture, Maske = Silhouette + Schatten → Nano Banana 3
   * setzt die Gebäude ein; 3. Materialtreue nur auf den Neubauten, bis zu zwei Nachbesserungen; 4. Gebäudeebene ausschneiden.
   */
  async function runLayered(o: {
    projectId: string;
    capture: Buffer;
    environment: Buffer;
    environmentModel?: Buffer;
    parts: PartInputs;
    lines?: Buffer;
    promptInput: RenderPromptInput;
    size: '1K' | '2K';
    aspectRatio: string;
    references: Buffer[];
    referencePurposes: NonNullable<RenderPromptInput['references']>;
    allowFix: boolean;
    /** Umgebungsansicht ist ein Google-3D-Scan (ohne Modellansicht daneben) */
    googleBackdrop: boolean;
  }): Promise<ModelResult & { prompt: string; platePrompt: string }> {
    const started = Date.now();
    const unitUsd = ctx.cfg.renderCostUsd[o.size];
    let calls = 0;
    // 1) Platte: Grundlage = Modell ohne Google (falls Google an war), sonst die Umgebungsansicht; Nutzer-Referenzbilder dahinter
    const base = o.environmentModel ?? o.environment;
    const scanRef = o.environmentModel ? o.environment : undefined;
    const refText = referenceText(o.referencePurposes);
    const platePrompt = [
      buildPlatePrompt({ ...o.promptInput, withScanReference: !!scanRef, baseIsScan: !o.environmentModel && o.googleBackdrop }),
      ...(refText ? [refText] : []),
    ].join('\n');
    const images = [base, ...(scanRef ? [scanRef] : []), ...o.references];
    const key = crypto.createHash('sha256').update(ctx.cfg.geminiLayerModel).update(o.size).update(o.aspectRatio).update(platePrompt);
    for (const b of images) key.update(b);
    const cacheDir = path.join(ctx.cfg.filesDir, o.projectId, 'render-plates');
    const stem = key.digest('hex').slice(0, 40);
    const hit = ['jpg', 'png', 'webp'].map((e) => path.join(cacheDir, `${stem}.${e}`)).find((f) => fs.existsSync(f));
    let plate: { data: Buffer; mimeType: string };
    if (hit) plate = { data: fs.readFileSync(hit), mimeType: hit.endsWith('.jpg') ? 'image/jpeg' : hit.endsWith('.webp') ? 'image/webp' : 'image/png' };
    else {
      const out = await generateRenderImage(nb3Opts(), { images, prompt: platePrompt, imageSize: o.size, aspectRatio: o.aspectRatio, thinking: 'MEDIUM' });
      calls += out.attempts;
      plate = out;
      fs.mkdirSync(cacheDir, { recursive: true });
      fs.writeFileSync(path.join(cacheDir, `${stem}.${extOf(out.mimeType)}`), out.data);
    }
    // 2) Grundbild und Maske in der Größe der Platte
    const plateImg = await loadImage(plate.data);
    const w = plateImg.width;
    const h = plateImg.height;
    const masks = await layerMasks({ capture: o.capture, environment: o.environment, partMap: o.parts.map, width: w, height: h });
    if (coverage(masks.silhouette) < 0.0005) throw new HttpError(422, 'No new building is visible in this view.');
    const baseImage = await composeBase({ plate: plate.data, capture: o.capture, environment: o.environment, masks });
    const mask = await maskPng(masks.edit, w, h);
    const prompt = buildRenderPrompt({ ...o.promptInput, layerStep: 'insert', withPhoto: false, withMaterialMap: false, reference: undefined, references: [] });
    const inserted = await generateRenderImage(nb3Opts(), {
      images: [baseImage, mask],
      roles: ['BASE_IMAGE', 'MASK'],
      thinking: 'HIGH',
      prompt,
      imageSize: o.size,
      aspectRatio: o.aspectRatio,
    });
    calls += inserted.attempts;
    let image: { data: Buffer; mimeType: string } = inserted;
    // 3) Treue: Kanten wie bisher, Material nur auf den Neubauten; Nachbesserung für zahlende Konten
    let matFid = await materialFidelity(image.data, o.parts.map, o.parts.legend, o.parts.positions);
    let fixes: LayerResult['fixes'] = [];
    if (o.allowFix && matFid?.misses.length) {
      // Probe 10.12.: ein Maskenschritt dauert 2–3 min – automatisch nur die erste verfehlte Fläche, den Rest per Klick
      const fixed = await fixMisses({ image, fidelity: matFid, parts: o.parts, max: 1, size: o.size, aspectRatio: o.aspectRatio });
      image = fixed.image;
      matFid = fixed.fidelity;
      calls += fixed.calls;
      fixes = fixed.fixes;
    }
    const fidelity = o.lines ? await edgeFidelity(image.data, o.lines) : null;
    // 4) Gebäudeebene
    const building = await cutLayer(image.data, masks.edit, w, h);
    return {
      image,
      attempts: calls,
      fidelity,
      materialFidelity: matFid,
      model: ctx.cfg.geminiLayerModel,
      costUsd: unitUsd * calls,
      elapsedMs: Date.now() - started,
      layers: { plate, plateCached: !!hit, building, mask, fixes },
      prompt,
      platePrompt,
    };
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
    /** Innenansicht (Stufe D): Nano Banana 3 hält Raum, Fenster und Möbel genauer als das Standardmodell (echter Lauf 11.12.) */
    interior?: boolean;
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
    } else if (o.interior) {
      const images = [o.image, ...(o.references ?? [])];
      call = () => generateRenderImage(nb3Opts(), { images, prompt: o.prompt, imageSize: o.size, aspectRatio: o.aspectRatio, thinking: 'HIGH' });
      model = ctx.cfg.geminiLayerModel;
      unitUsd = ctx.cfg.renderCostUsd[o.size];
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
    inputs: { png: Buffer; photo?: Buffer; lines?: Buffer; mask?: Buffer; partMap?: Buffer; references?: Buffer[]; environment?: Buffer; environmentModel?: Buffer; treeMap?: Buffer; withoutTrees?: Buffer; extra?: Record<string, Buffer> };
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
    if (o.inputs.environment) fs.writeFileSync(path.join(abs, 'environment.png'), o.inputs.environment);
    if (o.inputs.treeMap) fs.writeFileSync(path.join(abs, 'tree-map.png'), o.inputs.treeMap);
    if (o.inputs.withoutTrees) fs.writeFileSync(path.join(abs, 'without-trees.png'), o.inputs.withoutTrees);
    for (const [f, b] of Object.entries(o.inputs.extra ?? {})) fs.writeFileSync(path.join(abs, f), b);
    if (o.inputs.environmentModel) fs.writeFileSync(path.join(abs, 'environment-model.png'), o.inputs.environmentModel);
    const layers = o.result.layers;
    let layerFiles: { environment: string; building: string } | undefined;
    if (layers) {
      layerFiles = { environment: `layer-environment.${extOf(layers.plate.mimeType)}`, building: 'layer-building.png' };
      fs.writeFileSync(path.join(abs, layerFiles.environment), layers.plate.data);
      fs.writeFileSync(path.join(abs, layerFiles.building), layers.building);
      fs.writeFileSync(path.join(abs, 'layer-mask.png'), layers.mask);
    }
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
        ...(layers ? { layered: true, layerFiles, plateCached: layers.plateCached, layerFixes: layers.fixes } : {}),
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
    // Ebenen (Dok. 115 Stufe B): nur zahlende Konten, fotorealistisch, Gemini, bis 2K, mit Bauteilkarte und Umgebungsansicht
    const environment = body.environment ? decode(body.environment) : undefined;
    const environmentModel = body.environmentModel ? decode(body.environmentModel) : undefined;
    if ((environment && !isPng(environment)) || (environmentModel && !isPng(environmentModel))) throw new HttpError(400, 'environment must be a base64 encoded PNG image');
    const treeMap = body.treeMap ? decode(body.treeMap) : undefined;
    const withoutTrees = body.withoutTrees ? decode(body.withoutTrees) : undefined;
    if ((treeMap && !isPng(treeMap)) || (withoutTrees && !isPng(withoutTrees))) throw new HttpError(400, 'treeMap must be a base64 encoded PNG image');
    const withTrees = !!treeMap && !!withoutTrees && !!body.trees?.length && !!body.viewProj;
    const layered =
      body.layered === true && !free && provider === 'gemini' && size !== '4K' && !!parts && !!environment && (body.style ?? 'photorealistic') === 'photorealistic';
    if (body.layered && !layered) console.log(`[render] Ebenen nicht möglich (free=${free} provider=${provider} size=${size} parts=${!!parts} env=${!!environment} style=${body.style})`);
    // Platte kostet wie ein Bild, aber nur, wenn sie nicht schon zwischengespeichert ist – vorab mit vollem Preis geprüft
    const cost = creditsFor(provider, size) * (layered ? 2 : 1);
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
      const layeredResult = layered
        ? await runLayered({
            projectId: ev.project_id,
            capture: png,
            environment: environment!,
            environmentModel,
            parts: parts!,
            lines,
            promptInput: { ...body, references: undefined, partRegions: parts!.regions },
            googleBackdrop: body.googleBackdrop === true,
            size: size as '1K' | '2K',
            aspectRatio,
            references,
            referencePurposes,
            allowFix: true,
          })
        : null;
      const result = layeredResult ?? await runModel({
        provider,
        image: photo ?? png,
        lines,
        mask: useMask ? mask : undefined,
        prompt,
        size,
        aspectRatio,
        allowRetry: !free && !body.interior,
        photoStyle: (body.style ?? 'photorealistic') === 'photorealistic',
        references,
        parts,
        interior: !!body.interior,
      });
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { colorCoded, capture, lineDrawing, materialMask, partMap: _pm, environment: _env, environmentModel: _envm, treeMap: _tm, withoutTrees: _wt, trees: _tr, viewProj: _vp, contextPhoto, referenceImage, referencePurpose: _rp, references: _refs, referencePurposes: _rps, evaluationId, ...params } = body;
      const row = await storeRender({
        ev,
        userId: user.id,
        result,
        watermark: free,
        inputs: {
          png,
          photo,
          lines,
          mask,
          partMap: parts?.map,
          references,
          environment: layered ? environment : undefined,
          environmentModel: layered ? environmentModel : undefined,
          ...(withTrees ? { treeMap, withoutTrees } : {}),
        },
        params: {
          ...params,
          ...(withTrees ? { trees: body.trees, viewProj: body.viewProj } : {}),
          layered,
          ...(parts ? { partRegions: parts.regions } : {}),
          ...(reference ? { referencePurpose: referencePurposes[0], referencePurposes } : {}),
          provider,
          ...(requested !== provider ? { requestedProvider: requested } : {}),
          outputSize: size,
          aspectRatio,
          prompt: layeredResult?.prompt ?? prompt,
          ...(layeredResult ? { platePrompt: layeredResult.platePrompt } : {}),
          ...(mask ? { materialMap: useMask && !layered } : {}),
        },
        // Ebenen: zweites Bild nur, wenn die Platte neu gerechnet wurde
        charge: { credits: layered && result.layers?.plateCached ? cost / 2 : cost, free },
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

  /** Rendering mit Bauteilkarte laden (Fläche anklicken / nachbessern) */
  const partSource = (renderId: string, userId: string) => {
    const src = ctx.db.prepare('SELECT * FROM renders WHERE id = ?').get(renderId) as RenderRow | undefined;
    if (!src) throw new HttpError(404, 'Render not found');
    const ev = getEvaluation(ctx, src.evaluation_id);
    if (!ev) throw new HttpError(404, 'Scenario not found');
    requireProject(ctx, userId, ev.project_id);
    const old = fromJson<Record<string, unknown>>(src.params, {});
    const dir = path.join(ctx.cfg.filesDir, path.posix.dirname(src.image_path));
    const partsFile = path.join(dir, 'parts.png');
    const legend = old.partLegend as PartLegendEntry[] | undefined;
    if (!fs.existsSync(partsFile) || !legend?.length) throw new HttpError(409, 'This render has no part map.');
    const positions = (old.partPositions as Record<string, { x: number; y: number }> | undefined) ?? {};
    return { src, ev, old, dir, map: fs.readFileSync(partsFile), legend, positions };
  };
  const pointSchema = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });

  /** Welche Fläche liegt an dieser Bildstelle? (x, y in 0…1) → Gebäudenummer, Bauteil, Material; null außerhalb der Neubauten */
  r.post('/render/:renderId/part', async (req, res) => {
    const { user } = authOf(req);
    const { x, y } = parse(pointSchema, req.body ?? {});
    const s = partSource(req.params.renderId, user.id);
    const e = await entryAt(s.map, s.legend, x, y);
    if (!e) return res.json({ part: null });
    const n = numberBuildings(s.legend.map((l) => l.building), s.positions).get(e.building) ?? null;
    res.json({ part: { building: n, part: e.part, material: e.material } });
  });

  /**
   * Eine Fläche nachbessern (Dok. 115 §4.4): Klick ins Ergebnis → Eintrag der Bauteilkarte → Maske genau dieser Fläche (alle Pixel
   * desselben Gebäudes, Bauteils und Materials) → Nano Banana 3 ändert nur dort das Material. Ergebnis als neues Rendering mit Verweis
   * `fixedFrom`; die Legende trägt danach das neue Material, so dass Tabelle, Treue und weitere Klicks stimmen.
   */
  r.post('/render/:renderId/fix', async (req, res) => {
    const { user } = authOf(req);
    const body = parse(pointSchema.extend({ material: z.string().max(40) }), req.body ?? {});
    const info = materialInfo(body.material);
    if (!info) throw new HttpError(400, 'Unknown material.');
    const s = partSource(req.params.renderId, user.id);
    requireProject(ctx, user.id, s.ev.project_id, PERMISSIONS.CREATE_EVALUATION);
    if (user.plan_type === 'FREE') throw new HttpError(403, 'Changing single surfaces is available in paid plans.');
    if (!ctx.cfg.geminiApiKey) throw new HttpError(503, 'AI rendering is not set up on this server yet.');
    const hit = await entryAt(s.map, s.legend, body.x, body.y);
    if (!hit) throw new HttpError(404, 'There is no surface of a new building at this point.');
    const cost = ctx.cfg.renderFixCredits;
    const credits = getCredits(ctx, user.id);
    if (credits.license < cost) chargeCredits(ctx, user.id, cost, 'render', s.ev.id); // throws 461

    const started = Date.now();
    const resultFile = path.join(ctx.cfg.filesDir, s.src.image_path);
    let base = fs.readFileSync(resultFile);
    let img = await loadImage(base);
    // Grundbild höchstens 2K (Nano Banana 3)
    if (Math.max(img.width, img.height) > 2048) {
      const k = 2048 / Math.max(img.width, img.height);
      const c = createCanvas(Math.round(img.width * k), Math.round(img.height * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      base = await c.encode('png');
      img = await loadImage(base);
    }
    const w = img.width;
    const h = img.height;
    const same = s.legend.filter((e) => e.building === hit.building && e.part === hit.part && e.material === hit.material);
    const m = await entryMask(s.map, same.map((e) => e.colour), w, h, 2);
    const prompt = buildFixPrompt(hit.part, info.text);
    const aspectRatio = typeof s.old.aspectRatio === 'string' ? s.old.aspectRatio : '4:3';
    const size: RenderSize = Math.max(w, h) > 1100 ? '2K' : '1K';
    const out = await generateRenderImage(nb3Opts(), { images: [base, await maskPng(m, w, h)], roles: ['BASE_IMAGE', 'MASK'], thinking: 'HIGH', prompt, imageSize: size, aspectRatio });
    // neue Legende: getroffene Einträge tragen das neue Material
    const legend = s.legend.map((e) => (same.includes(e) ? { ...e, material: body.material } : e));
    const regions = await analysePartMap(s.map, legend, s.positions).catch(() => [] as PartRegion[]);
    const matFid = await materialFidelity(out.data, s.map, legend, s.positions);
    const read = (f: string) => (fs.existsSync(path.join(s.dir, f)) ? fs.readFileSync(path.join(s.dir, f)) : undefined);
    const lines = read('lines.png');
    // Ebenen: Platte bleibt, Gebäudeebene aus dem neuen Ergebnis mit der alten Maske
    let layers: LayerResult | undefined;
    const lf = s.old.layerFiles as { environment?: string } | undefined;
    const plateFile = lf?.environment ? read(lf.environment) : undefined;
    const layerMask = read('layer-mask.png');
    if (plateFile && layerMask) {
      const mm = await loadImage(layerMask);
      const raw = createCanvas(w, h);
      const g = raw.getContext('2d');
      g.drawImage(mm, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data;
      const bits = new Uint8Array(w * h);
      for (let p = 0; p < bits.length; p++) bits[p] = d[p * 4]! > 127 ? 1 : 0;
      layers = {
        plate: { data: plateFile, mimeType: lf!.environment!.endsWith('.jpg') ? 'image/jpeg' : 'image/png' },
        plateCached: true,
        building: await cutLayer(out.data, bits, w, h),
        mask: layerMask,
        fixes: [],
      };
    }
    const row = await storeRender({
      ev: s.ev,
      userId: user.id,
      result: {
        image: out,
        attempts: out.attempts,
        fidelity: lines ? await edgeFidelity(out.data, lines) : null,
        materialFidelity: matFid,
        model: ctx.cfg.geminiLayerModel,
        costUsd: ctx.cfg.renderCostUsd[size] * out.attempts,
        elapsedMs: Date.now() - started,
        layers,
      },
      watermark: false,
      inputs: {
        png: read('input.png') ?? base,
        lines,
        partMap: s.map,
        environment: read('environment.png'),
        environmentModel: read('environment-model.png'),
        treeMap: read('tree-map.png'),
        withoutTrees: read('without-trees.png'),
      },
      params: {
        ...s.old,
        // freigestellte Bäume gehören zum alten Bild; neu freistellen geht mit den mitgenommenen Karten
        treeLayers: undefined,
        clearedFile: undefined,
        partLegend: legend,
        partRegions: regions,
        prompt,
        fixedFrom: s.src.id,
        fix: { building: hit.building, part: hit.part, from: hit.material, to: body.material },
      },
      charge: { credits: cost, free: false },
      size,
      net: netHash(ctx, req.ip),
    });
    res.json(toJsonRender(row, isLearningAdmin(ctx, user)));
  });

  /** Rendering mit Baumkarte laden (Stufe C) */
  const treeSource = (renderId: string, userId: string) => {
    const src = ctx.db.prepare('SELECT * FROM renders WHERE id = ?').get(renderId) as RenderRow | undefined;
    if (!src) throw new HttpError(404, 'Render not found');
    const ev = getEvaluation(ctx, src.evaluation_id);
    if (!ev) throw new HttpError(404, 'Scenario not found');
    requireProject(ctx, userId, ev.project_id, PERMISSIONS.CREATE_EVALUATION);
    const old = fromJson<Record<string, unknown>>(src.params, {});
    const dir = path.join(ctx.cfg.filesDir, path.posix.dirname(src.image_path));
    const read = (f: string) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f)) : undefined);
    return { src, ev, old, dir, read };
  };

  /** Ergebnis eines Renderings auf Arbeitsgröße (≤ 2048 px lange Seite) */
  const workingImage = async (file: string) => {
    let result = fs.readFileSync(path.join(ctx.cfg.filesDir, file));
    let img = await loadImage(result);
    if (Math.max(img.width, img.height) > 2048) {
      const k = 2048 / Math.max(img.width, img.height);
      result = await fitImage(result, Math.round(img.width * k), Math.round(img.height * k));
      img = await loadImage(result);
    }
    return { result, w: img.width, h: img.height };
  };
  /** höchstens so viele Objekte je Rendering werden vollständig erzeugt (je ein Bild, parallel) */
  const MAX_SPRITES = 10;
  const sizeFor = (w: number, h: number): RenderSize => (Math.max(w, h) > 1100 ? '2K' : '1K');

  /**
   * Bäume verschiebbar machen (Dok. 115 Stufe C, seit Dok. 117 E2 mit vollständigen Objekten): parallel
   *  - entfernt Nano Banana 3 alle Bäume samt Schatten (Maske aus Baumkarte und Schattenvergleich) → baumfreie Platte,
   *  - erzeugt Nano Banana 3 je Baum (bzw. Stadtmöbel, Möbel) ein vollständiges RGBA-Bild an seiner Stelle („red box“, Verdecktes ergänzt).
   * Je Objekt merken wir die Fläche, die es samt Schatten im Bild belegt (zum Freiräumen beim Verschieben). Kostet wie eine Nachbesserung.
   */
  r.post('/render/:renderId/trees', async (req, res) => {
    const { user } = authOf(req);
    const t = treeSource(req.params.renderId, user.id);
    if (user.plan_type === 'FREE') throw new HttpError(403, 'Movable trees are available in paid plans.');
    if (!ctx.cfg.geminiApiKey) throw new HttpError(503, 'AI rendering is not set up on this server yet.');
    const trees = t.old.trees as RenderTree[] | undefined;
    const treeMap = t.read('tree-map.png');
    const withoutTrees = t.read('without-trees.png');
    const capture = t.read('input.png');
    if (!trees?.length || !treeMap || !withoutTrees || !capture) throw new HttpError(409, 'This render has no tree map.');
    if (Array.isArray(t.old.treeLayers)) return res.json(toJsonRender(t.src, isLearningAdmin(ctx, user)));
    const cost = ctx.cfg.renderFixCredits;
    if (getCredits(ctx, user.id).license < cost) chargeCredits(ctx, user.id, cost, 'render', t.ev.id); // throws 461

    const { result, w, h } = await workingImage(t.src.image_path);
    const labels = await treeLabels(treeMap, w, h);
    const region = await treeRegion({ labels, capture, withoutTrees, width: w, height: h });
    if (coverage(region) < 0.0005) throw new HttpError(422, 'No tree is visible in this render.');
    const aspectRatio = typeof t.old.aspectRatio === 'string' ? t.old.aspectRatio : '4:3';
    const size = sizeFor(w, h);
    const boxes = labelBoxes(labels, w);
    // die größten sichtbaren Objekte; sehr kleine (unter 3 % der Bildhöhe) bleiben fest im Bild
    const pick = trees
      .filter((tr) => {
        const b = boxes.get(tr.key);
        return !!b && b.n >= 30 && b.y1 - b.y0 + 1 >= h * 0.03;
      })
      .sort((a, b) => boxes.get(b.key)!.n - boxes.get(a.key)!.n)
      .slice(0, MAX_SPRITES);
    const started = Date.now();
    const [cleared, sprites] = await Promise.all([
      generateRenderImage(nb3Opts(), {
        images: [result, await maskPng(region, w, h)],
        roles: ['BASE_IMAGE', 'MASK'],
        thinking: 'HIGH',
        prompt: trees.every((x) => x.kind === 'furniture') ? buildFurnitureRemovalPrompt() : buildTreeRemovalPrompt(trees.some((x) => x.kind === 'street')),
        imageSize: size,
        aspectRatio,
      }),
      Promise.all(
        pick.map(async (tree) => {
          const b = boxes.get(tree.key)!;
          try {
            const out = await generateRenderImage(nb3Opts(), {
              images: [result, await markedImage(result, growBox(b, 0.08, w, h), w, h)],
              thinking: 'HIGH',
              background: 'TRANSPARENT',
              prompt: buildSpriteCutPrompt(objectWord(tree)),
              imageSize: size,
              aspectRatio,
            });
            const fit = await fitSprite({ sprite: out.data, width: w, height: h, keep: growBox(b, 0.35, w, h) });
            return { tree, fit, attempts: out.attempts };
          } catch (e) {
            console.warn(`[render] Objekt ${tree.key} nicht erzeugt:`, (e as Error).message);
            return { tree, fit: null, attempts: 1 };
          }
        }),
      ),
    ]);
    const clearedFile = `trees-cleared.${extOf(cleared.mimeType)}`;
    fs.writeFileSync(path.join(t.dir, clearedFile), cleared.data);
    const owner = ownerRegions(labels, region, w);
    const layers: TreeLayer[] = [];
    for (const s of sprites) {
      if (!s.fit) continue;
      const k = s.tree.key;
      const file = `tree-${k}.png`;
      fs.writeFileSync(path.join(t.dir, file), s.fit.png);
      // belegte Fläche im Ausgangsbild: Krone/Stamm der Karte samt zugeordnetem Schatten ∪ das erzeugte Objekt
      const area = await spriteMask(s.fit.png, s.fit.bbox, w, h);
      for (let p = 0; p < area.length; p++) if (owner[p] === k) area[p] = 1;
      const areaFile = `tree-area-${k}.png`;
      fs.writeFileSync(path.join(t.dir, areaFile), await maskPng(dilate(area, w, h, 3), w, h));
      layers.push({ ...s.tree, file, bbox: s.fit.bbox, area: areaFile, placed: true });
    }
    const attempts = cleared.attempts + sprites.reduce((a, s) => a + s.attempts, 0);
    console.log(`[render] Objekte erzeugt: ${layers.length} von ${pick.length} (${trees.length} in der Karte), ${attempts} Bilder, ${((Date.now() - started) / 1000).toFixed(0)} s`);
    ctx.db.transaction(() => {
      chargeCredits(ctx, user.id, cost, 'render', t.src.id);
      ctx.db.prepare('UPDATE renders SET params = ?, cost_usd = cost_usd + ? WHERE id = ?').run(
        toJson({ ...t.old, treeLayers: layers, clearedFile }),
        ctx.cfg.renderCostUsd[size] * attempts,
        t.src.id,
      );
    })();
    const row = ctx.db.prepare('SELECT * FROM renders WHERE id = ?').get(t.src.id) as RenderRow;
    res.json(toJsonRender(row, isLearningAdmin(ctx, user)));
  });

  /**
   * Neues Objekt pflanzen (Dok. 117 E4): Fuß (0…1) und Bildhöhe (Anteil der Bildhöhe) kommen aus der Lightbox, die sie über die
   * Projektion der Aufnahme aus Weltfuß und Höhe in m berechnet. Nano Banana 3 erzeugt das Objekt vollständig im Licht des Bilds; es wird
   * auf Fuß und Höhe gesetzt und als noch nicht eingefügte Ebene (`placed: false`) gespeichert – erst „Speichern“ setzt es ins Bild.
   */
  r.post('/render/:renderId/plant', async (req, res) => {
    const { user } = authOf(req);
    const body = parse(
      z.object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        heightFrac: z.number().min(0.01).max(1.5),
        world: z.object({ x: z.number(), y: z.number(), z: z.number() }),
        height: z.number().min(0.5).max(60),
        species: z.enum(TREE_SPECIES).optional(),
      }),
      req.body ?? {},
    );
    const t = treeSource(req.params.renderId, user.id);
    if (user.plan_type === 'FREE') throw new HttpError(403, 'Movable trees are available in paid plans.');
    if (!ctx.cfg.geminiApiKey) throw new HttpError(503, 'AI rendering is not set up on this server yet.');
    const layers = (t.old.treeLayers as TreeLayer[] | undefined) ?? [];
    if (!t.old.clearedFile) throw new HttpError(409, 'The trees of this render are not movable yet.');
    const cost = Math.max(1, Math.ceil(ctx.cfg.renderFixCredits / 2));
    if (getCredits(ctx, user.id).license < cost) chargeCredits(ctx, user.id, cost, 'render', t.ev.id); // throws 461
    const { result, w, h } = await workingImage(t.src.image_path);
    const fx = body.x * w;
    const fy = body.y * h;
    const hp = body.heightFrac * h;
    const box = { x0: Math.max(0, Math.round(fx - hp * 0.38)), y0: Math.max(0, Math.round(fy - hp)), x1: Math.min(w - 1, Math.round(fx + hp * 0.38)), y1: Math.min(h - 1, Math.round(fy)) };
    const aspectRatio = typeof t.old.aspectRatio === 'string' ? t.old.aspectRatio : '4:3';
    const size = sizeFor(w, h);
    const season = typeof t.old.season === 'string' && t.old.season !== 'auto' ? String(t.old.season) : undefined;
    const word = body.species ? treeSpeciesWord(body.species) : 'a mature deciduous street tree';
    const out = await generateRenderImage(nb3Opts(), {
      images: [result, await markedImage(result, box, w, h)],
      thinking: 'HIGH',
      background: 'TRANSPARENT',
      prompt: buildPlantPrompt(word, season),
      imageSize: size,
      aspectRatio,
    });
    const fit = await fitSprite({ sprite: out.data, width: w, height: h, keep: growBox(box, 0.4, w, h), target: { footX: fx, footY: fy, heightPx: hp } });
    if (!fit) throw new HttpError(422, 'The tree could not be created here. Please try another spot.');
    const key = Math.max(0, ...layers.map((l) => l.key), ...((t.old.trees as RenderTree[] | undefined) ?? []).map((x) => x.key)) + 1;
    const file = `tree-${key}.png`;
    fs.writeFileSync(path.join(t.dir, file), fit.png);
    const top = { x: body.x, y: body.y - body.heightFrac };
    const layer: TreeLayer = {
      key,
      id: null,
      kind: 'scenario',
      type: body.species ?? 'tree',
      foot: { x: body.x, y: body.y },
      top,
      world: body.world,
      height: body.height,
      file,
      bbox: fit.bbox,
      placed: false,
    };
    ctx.db.transaction(() => {
      chargeCredits(ctx, user.id, cost, 'render', t.src.id);
      ctx.db.prepare('UPDATE renders SET params = ?, cost_usd = cost_usd + ? WHERE id = ?').run(
        toJson({ ...t.old, treeLayers: [...layers, layer] }),
        ctx.cfg.renderCostUsd[size] * out.attempts,
        t.src.id,
      );
    })();
    const row = ctx.db.prepare('SELECT * FROM renders WHERE id = ?').get(t.src.id) as RenderRow;
    res.json(toJsonRender(row, isLearningAdmin(ctx, user)));
  });

  /**
   * Objekte neu anordnen (Dok. 117 E3): Ausgangsbild bleibt, nur die alten Plätze verschobener/gelöschter Objekte werden mit der
   * baumfreien Platte freigeräumt; die vollständigen Objekte kommen an die neuen Stellen (nach Tiefe, hinter Neubauten abgeschnitten).
   * Objekte, die dabei angeschnitten würden, werden mitgezeichnet. `blend`: Schattenschritt – Nano Banana 3 malt nur die Bodenflächen um
   * die neuen Füße und die alten Plätze, die Objekte selbst werden danach wieder exakt darübergelegt. Ohne `blend` frei.
   */
  r.post('/render/:renderId/arrange', async (req, res) => {
    const { user } = authOf(req);
    const body = parse(
      z.object({
        moves: z
          .array(z.object({ key: z.number().int(), x: z.number().min(-0.5).max(1.5), y: z.number().min(-0.5).max(1.5), scale: z.number().min(0.1).max(10), remove: z.boolean().optional() }))
          .max(600),
        blend: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    const t = treeSource(req.params.renderId, user.id);
    const layers = t.old.treeLayers as TreeLayer[] | undefined;
    const clearedFile = t.old.clearedFile as string | undefined;
    const cleared = clearedFile ? t.read(clearedFile) : undefined;
    if (!layers?.length || !cleared) throw new HttpError(409, 'The trees of this render are not movable yet.');
    const moveOf = new Map(body.moves.map((m) => [m.key, m]));
    const changed = layers.filter((l) => moveOf.has(l.key) || l.placed === false);
    if (!changed.length) throw new HttpError(400, 'Nothing was moved.');
    const blend = body.blend === true;
    const furnitureOnly = layers.every((l) => l.kind === 'furniture');
    if (blend && user.plan_type === 'FREE') throw new HttpError(403, 'Movable trees are available in paid plans.');
    const cost = blend ? ctx.cfg.renderFixCredits : 0;
    if (cost && getCredits(ctx, user.id).license < cost) chargeCredits(ctx, user.id, cost, 'render', t.ev.id); // throws 461
    const started = Date.now();
    const { result: source, w, h } = await workingImage(t.src.image_path);
    const partMap = t.read('parts.png');
    const occluder = partMap ? await occluderMask(partMap, w, h) : undefined;
    const pngs = new Map(await Promise.all(layers.map(async (l) => [l.key, await fs.promises.readFile(path.join(t.dir, l.file))] as const)));

    // neue Lage je Objekt; gelöschte fallen weg
    const next = layers
      .filter((l) => !moveOf.get(l.key)?.remove)
      .map((l) => {
        const m = moveOf.get(l.key);
        if (!m) return { ...l, changed: l.placed === false };
        return {
          ...l,
          bbox: movedBox(l, m, m.scale),
          foot: { x: m.x, y: m.y },
          top: { x: m.x + (l.top.x - l.foot.x) * m.scale, y: m.y + (l.top.y - l.foot.y) * m.scale },
          changed: true,
        };
      });
    // alte Plätze freiräumen (nur, was schon im Bild war)
    const clear = new Uint8Array(w * h);
    for (const l of changed) {
      if (l.placed === false) continue;
      const area = l.area && t.read(l.area) ? await readMask(t.read(l.area)!, w, h) : await spriteMask(pngs.get(l.key)!, l.bbox, w, h);
      for (let p = 0; p < area.length; p++) if (area[p]) clear[p] = 1;
    }
    const inside = (b: { x: number; y: number; w: number; h: number }, q: { x0: number; y0: number; x1: number; y1: number }) =>
      b.x * w < q.x1 && (b.x + b.w) * w > q.x0 && b.y * h < q.y1 && (b.y + b.h) * h > q.y0;
    const clearBox = (() => {
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let p = 0; p < clear.length; p++) if (clear[p]) { const x = p % w; const y = (p - x) / w; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      return x1 < 0 ? null : { x0, y0, x1, y1 };
    })();
    const newBoxes = next.filter((l) => l.changed).map((l) => ({ x0: l.bbox.x * w, y0: l.bbox.y * h, x1: (l.bbox.x + l.bbox.w) * w, y1: (l.bbox.y + l.bbox.h) * h }));
    const footBehind = (f: { x: number; y: number }) => {
      if (!occluder) return false;
      const x = Math.round(f.x * w);
      const y = Math.round(f.y * h);
      return x >= 0 && x < w && y >= 0 && y < h && !!occluder[y * w + x];
    };
    // gezeichnet werden: alle versetzten/neuen Objekte und unveränderte, die die freigeräumte Fläche oder ein versetztes Objekt berühren
    const draw: (PlacedSprite & { key: number })[] = next
      .filter((l) => l.changed || (clearBox && inside(l.bbox, clearBox)) || newBoxes.some((q) => inside(l.bbox, q)))
      .map((l) => ({ key: l.key, png: pngs.get(l.key)!, bbox: l.bbox, footY: l.foot.y, behind: footBehind(l.foot) }));
    let composed = await composeSprites({ source, cleared, clear, sprites: draw, occluder, width: w, height: h });
    let attempts = 0;
    if (blend) {
      // Schattenschritt: Boden um die neuen Füße und die alten Plätze, ohne die Objekte selbst und ohne Neubauten
      const m = dilate(clear, w, h, 3);
      for (const l of next) if (l.changed) shadowEllipse(m, l.foot, l.bbox, w, h);
      for (const s of draw) {
        const sm = await spriteMask(s.png, s.bbox, w, h);
        for (let p = 0; p < m.length; p++) if (sm[p] || occluder?.[p]) m[p] = 0;
      }
      const aspectRatio = typeof t.old.aspectRatio === 'string' ? t.old.aspectRatio : '4:3';
      const out = await generateRenderImage(nb3Opts(), {
        images: [composed, await maskPng(m, w, h)],
        roles: ['BASE_IMAGE', 'MASK'],
        thinking: 'HIGH',
        prompt: buildShadowPrompt(furnitureOnly),
        imageSize: sizeFor(w, h),
        aspectRatio,
      });
      attempts = out.attempts;
      // Objekte exakt wieder darüber: das Modell malt nur Schatten, die Form bleibt die des Sprites
      composed = await composeSprites({ source: out.data, cleared, clear: new Uint8Array(w * h), sprites: draw, occluder, width: w, height: h });
    }
    // belegte Flächen der versetzten Objekte für das nächste Verschieben: Objekt ∪ Schattenfläche
    const extra: Record<string, Buffer> = { [clearedFile!]: cleared };
    const stored: TreeLayer[] = [];
    for (const l of next) {
      const { changed: isChanged, ...layer } = l;
      extra[layer.file] = pngs.get(layer.key)!;
      if (isChanged) {
        const area = await spriteMask(extra[layer.file]!, layer.bbox, w, h);
        shadowEllipse(area, layer.foot, layer.bbox, w, h);
        const areaFile = `tree-area-${layer.key}.png`;
        extra[areaFile] = await maskPng(dilate(area, w, h, 3), w, h);
        stored.push({ ...layer, area: areaFile, placed: true });
      } else {
        if (layer.area) {
          const b = t.read(layer.area);
          if (b) extra[layer.area] = b;
        }
        stored.push({ ...layer, placed: true });
      }
    }
    for (const f of ['parts.png', 'layer-mask.png', ...(t.old.layerFiles ? Object.values(t.old.layerFiles as Record<string, string>) : [])]) {
      const b = t.read(f);
      if (b) extra[f] = b;
    }
    const size = sizeFor(w, h);
    const row = await storeRender({
      ev: t.ev,
      userId: user.id,
      result: {
        image: { data: composed, mimeType: 'image/png' },
        attempts,
        fidelity: null,
        materialFidelity: null,
        model: ctx.cfg.geminiLayerModel,
        costUsd: ctx.cfg.renderCostUsd[size] * attempts,
        elapsedMs: Date.now() - started,
      },
      watermark: false,
      inputs: { png: t.read('input.png') ?? composed, lines: t.read('lines.png'), treeMap: t.read('tree-map.png'), withoutTrees: t.read('without-trees.png'), extra },
      params: {
        ...t.old,
        treeLayers: stored,
        clearedFile,
        arrangedFrom: t.src.id,
        treeBlend: blend,
        ...(blend ? { prompt: buildShadowPrompt(furnitureOnly) } : {}),
      },
      charge: cost ? { credits: cost, free: false } : null,
      size,
      net: netHash(ctx, req.ip),
    });
    res.json(toJsonRender(row, isLearningAdmin(ctx, user)));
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
      /** Ebenen (Dok. 115 Stufe B): Umgebung + Gebäude, je ein Bild; Nachbessern einer Fläche */
      layers: !free && !!ctx.cfg.geminiApiKey,
      fixCredits: ctx.cfg.renderFixCredits,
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
