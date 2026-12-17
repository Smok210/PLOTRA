// Kartenebenen am Projektort: Datenprüfung (Vorschaubilder) und Vorladen im Hintergrund (Dok. 56 §3).
//
// Ablauf (Nutzer 18.11.2026, Variante B „gestuft“): Das Projekt geht mit Gelände, 3D, Umgebungsgebäuden und Bäumen auf. Danach holt
// der Server für jede Ebene mit Daten am Ort das Kartenbild und legt es unsichtbar im Projekt ab (is_visible = 0). Beim Einschalten
// ist die Karte dann sofort da. Gestartet wird nach dem Anlegen (finalizeProjectContext) und beim Öffnen eines Projekts (Abruf der
// Vorschauen), je Projekt höchstens ein Lauf gleichzeitig, 3 Dienste parallel. Nutzer mit der Einstellung
// `preloadLayers: 'onDemand'` laden wie bisher erst beim Einschalten.
import fs from 'node:fs';
import path from 'node:path';
import type { Ctx } from '../context.js';
import { fromJson, toJson } from '../db.js';
import { nowIso, objectId, sha256 } from './ids.js';
import { isMapLayer, layerCatalog, layersAt, type CatalogLayer, type LayerGroup } from './layerCatalog.js';
import { renderMinimalBackdrop } from './layerBackdrop.js';
import { fetchLayerImage, imageSizeFor, isFullyTransparent, layerImageSize, mapLimit, pngSize, toMercator, writeLayerFile } from './layerImages.js';

export type LayerStatus = 'data' | 'noData' | 'unknown';

/** Zeichenreihenfolge unten → oben wie im Browser (sceneLayers STACK_RANK) */
const STACK_RANK: Record<LayerGroup, number> = { base: 0, demography: 1, environment: 1, protection: 2, value: 3, planning: 4, cadastre: 5 };

/** gleichzeitige Abrufe beim Vorladen (die Dienste sind öffentlich – nicht überlasten) */
const PRELOAD_PARALLEL = 3;

export interface ProjectLayerFrame {
  bbox: number[];
  width: number;
  height: number;
  /** Mitte (WGS84) */
  center: [number, number];
  bounds: number[];
}

/** bbox (EPSG:3857) und Bildgröße des Geländes – identisch zur Rechnung im Browser (sceneLayers computeStaticRequest) */
export function projectLayerFrame(contextBounds: number[]): ProjectLayerFrame | null {
  const b = contextBounds;
  if (b.length !== 4 || b.some((v) => !Number.isFinite(v))) return null;
  const [x0, y0] = toMercator(b[0]!, b[1]!);
  const [x1, y1] = toMercator(b[2]!, b[3]!);
  const size = imageSizeFor((x1 - x0) / (y1 - y0));
  return { bbox: [x0, y0, x1, y1], ...size, center: [(b[0]! + b[2]!) / 2, (b[1]! + b[3]!) / 2], bounds: b };
}

const contextBoundsOf = (ctx: Ctx, projectId: string) =>
  fromJson<number[]>((ctx.db.prepare('SELECT context_bounds FROM projects WHERE id = ?').get(projectId) as { context_bounds: string } | undefined)?.context_bounds, []);

/* ---------------- Datenprüfung ---------------- */

const statusJobs = new Map<string, Promise<Record<string, LayerStatus>>>();

/**
 * Status jeder statischen Katalogebene am Projektort (data | noData | unknown) mit 256-px-Vorschaubild, je Projekt und Gelände
 * zwischengespeichert. 'unknown' (Dienst antwortet nicht) wird beim nächsten Abruf erneut geprüft.
 */
export async function projectLayerStatuses(
  ctx: Ctx,
  projectId: string,
): Promise<{ layers: CatalogLayer[]; status: Record<string, LayerStatus>; dir: string; backdrop: string | null } | null> {
  const frame = projectLayerFrame(contextBoundsOf(ctx, projectId));
  if (!frame) return null;
  const { bbox, bounds: b } = frame;
  const [x0, y0, x1, y1] = bbox as [number, number, number, number];
  const layers = layersAt(ctx.cfg, frame.center[0], frame.center[1]).filter((l) => !l.isLive && isMapLayer(l.layerId));
  const tw = Math.round((frame.width / 4096) * 256);
  const th = Math.round((frame.height / 4096) * 256);
  const dir = `project-layers/${projectId}/thumbnails`;
  const statusFile = path.join(ctx.cfg.filesDir, dir, `status-${sha256(bbox.join(',')).slice(0, 12)}.json`);
  const read = () => fromJson<Record<string, LayerStatus>>(fs.existsSync(statusFile) ? fs.readFileSync(statusFile, 'utf8') : null, {});
  let status = read();
  // doppelte Auflösung: die große Vorschau beim Überfahren bleibt scharf
  const backdropJob = projectLayerBackdrop(ctx, `${dir}/grund2-${sha256(bbox.join(',')).slice(0, 12)}.png`, frame.center, bbox, tw * 2, th * 2);
  const missing = layers.filter((l) => !status[l.layerId]);
  if (missing.length) {
    let job = statusJobs.get(statusFile);
    if (!job) {
      job = mapLimit(missing, 8, async (l) => {
        const img = await fetchLayerImage(l, bbox, tw, th, ctx.cfg, 15_000);
        if (!img) return [l.layerId, 'unknown'] as const;
        if (!isFullyTransparent(img.buffer)) {
          writeLayerFile(ctx.cfg, `${dir}/${l.layerId}.png`, img.buffer);
          return [l.layerId, 'data'] as const;
        }
        // Viele Dienste (ALKIS-Flurstücke, Bodenrichtwerte) zeichnen nur in großem Maßstab → ein leeres Übersichtsbild
        // heißt nicht „keine Daten“. Zweiter Blick: 400 × 400 m um die Mitte mit 512 px (≈ 0,8 m/px).
        const [mx, my] = [(x0 + x1) / 2, (y0 + y1) / 2];
        const k = 200 / Math.cos((((b[1]! + b[3]!) / 2) * Math.PI) / 180); // 200 m Halbbreite in Mercator-Metern
        const near = await fetchLayerImage(l, [mx - k, my - k, mx + k, my + k], 512, 512, ctx.cfg, 15_000);
        if (!near) return [l.layerId, 'unknown'] as const;
        if (isFullyTransparent(near.buffer)) return [l.layerId, 'noData'] as const;
        writeLayerFile(ctx.cfg, `${dir}/${l.layerId}.png`, near.buffer);
        return [l.layerId, 'data'] as const;
      })
        .then((pairs) => {
          const merged = { ...read(), ...Object.fromEntries(pairs) } as Record<string, LayerStatus>;
          // nur eindeutige Antworten speichern; 'unknown' wird beim nächsten Abruf erneut geprüft
          const definitive = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== 'unknown'));
          fs.mkdirSync(path.dirname(statusFile), { recursive: true });
          fs.writeFileSync(statusFile, JSON.stringify(definitive));
          return merged;
        })
        .finally(() => statusJobs.delete(statusFile));
      statusJobs.set(statusFile, job);
    }
    status = await job;
  }
  return { layers, status, dir, backdrop: await backdropJob };
}

/** laufende Abrufe der Grundkarte je Datei */
const backdropJobs = new Map<string, Promise<string | null>>();

/**
 * Schlichte Grundkarte im selben Ausschnitt wie die Vorschaubilder: Die Fachkarten sind transparent und dünn besetzt; erst
 * auf einer Karte darunter erkennt man in der Ebenenliste, was sie am Ort zeigen. 17.12.2026: selbst gezeichnet aus Mapbox
 * Streets (Gebäude, Straßen, Wasser, ohne Schrift; layerBackdrop.ts); ohne Mapbox die hellgraue TopPlusOpen-Variante.
 */
function projectLayerBackdrop(ctx: Ctx, rel: string, center: [number, number], bbox: number[], w: number, h: number): Promise<string | null> {
  const file = path.join(ctx.cfg.filesDir, rel);
  if (fs.existsSync(file)) return Promise.resolve(rel);
  let job = backdropJobs.get(rel);
  if (!job) {
    job = (async () => {
      let png = await renderMinimalBackdrop(bbox, w, h, ctx.cfg).catch(() => null);
      if (!png) {
        const topo = layersAt(ctx.cfg, center[0], center[1]).find((l) => l.layerId === 'de-topplus');
        const light = topo && { ...topo, serviceUrl: topo.serviceUrl.replace(/([?&]LAYERS=)web\b/i, '$1web_light_grau') };
        const img = light ? await fetchLayerImage(light, bbox, w, h, ctx.cfg, 15_000) : null;
        png = img && !isFullyTransparent(img.buffer) ? img.buffer : null;
      }
      if (!png) return null;
      writeLayerFile(ctx.cfg, rel, png);
      return rel;
    })()
      .catch(() => null)
      .finally(() => backdropJobs.delete(rel));
    backdropJobs.set(rel, job);
  }
  return job;
}

/* ---------------- Kartenbild holen ---------------- */

export interface StaticRequest {
  bbox: number[];
  width: number;
  height: number;
}

/** Kartenbild holen und speichern; `warning`, wenn der Dienst kein (oder ein kleineres) Bild lieferte */
export async function renderStaticLayer(ctx: Ctx, layer: CatalogLayer, projectId: string, rowId: string, req: StaticRequest) {
  // beschriftete Ebenen maßstabsgerecht statt pauschal 4096 px (Dok. 56 §1)
  const size = layerImageSize(layer, req.bbox, req.width, req.height);
  const img = await fetchLayerImage(layer, req.bbox, size.width, size.height, ctx.cfg);
  if (!img) return { rel: null as string | null, warning: 'The data provider did not return an image for this area. Try refreshing the layer later.' };
  const ext = img.contentType.includes('jpeg') ? 'jpg' : 'png';
  const rel = `project-layers/${projectId}/${rowId}-${Date.now()}.${ext}`;
  writeLayerFile(ctx.cfg, rel, img.buffer);
  const warning = img.width < size.width ? `The provider limits image size; loaded at ${img.width}×${img.height} px.` : undefined;
  return { rel, warning };
}

/** nächster freier Stapelplatz (gemeinsamer Stapel mit hochgeladenen Plänen) */
export function nextStackIndex(ctx: Ctx, projectId: string): number {
  const max = (
    ctx.db
      .prepare(
        `SELECT MAX(m) AS m FROM (SELECT COALESCE(MAX(sort_order), -1) AS m FROM project_layers WHERE project_id = ?
           UNION ALL SELECT COALESCE(MAX(stack_index), -1) FROM project_references WHERE project_id = ?)`,
      )
      .get(projectId, projectId) as { m: number }
  ).m;
  return max + 1;
}

/* ---------------- Vorladen ---------------- */

export type PreloadMode = 'all' | 'onDemand';

/** Einstellung des Nutzers (Standard: alle vorladen) */
export function preloadModeOf(ctx: Ctx, userId: string): PreloadMode {
  const row = ctx.db.prepare('SELECT settings FROM users WHERE id = ?').get(userId) as { settings: string | null } | undefined;
  return fromJson<{ preloadLayers?: PreloadMode }>(row?.settings, {}).preloadLayers === 'onDemand' ? 'onDemand' : 'all';
}

export interface PreloadState {
  running: boolean;
  /** Ebenen mit Daten, die vorgeladen werden sollen */
  total: number;
  done: number;
}

const preloadJobs = new Map<string, { promise: Promise<void>; state: PreloadState }>();

/** Stand des Vorladens eines Projekts (für die Oberfläche: Ladering am Schalter) */
export function preloadState(projectId: string): PreloadState | null {
  return preloadJobs.get(projectId)?.state ?? null;
}

/**
 * Alle Ebenen mit Daten am Projektort unsichtbar ins Projekt holen. Bereits vorhandene Ebenen bleiben unberührt. Läuft im
 * Hintergrund; Fehler einzelner Dienste sind kein Fehler des Laufs (die Ebene wird dann wie bisher beim Einschalten geholt).
 */
export function preloadProjectLayers(ctx: Ctx, projectId: string, userId: string, onChange?: () => void): Promise<void> {
  const running = preloadJobs.get(projectId);
  if (running) return running.promise;
  if (ctx.cfg.offlineLayers || preloadModeOf(ctx, userId) === 'onDemand') return Promise.resolve();
  const state: PreloadState = { running: true, total: 0, done: 0 };
  const promise = (async () => {
    const res = await projectLayerStatuses(ctx, projectId);
    const frame = projectLayerFrame(contextBoundsOf(ctx, projectId));
    if (!res || !frame) return;
    const have = new Set((ctx.db.prepare('SELECT layer_id FROM project_layers WHERE project_id = ?').all(projectId) as { layer_id: string }[]).map((r) => r.layer_id));
    const todo = res.layers.filter((l) => res.status[l.layerId] === 'data' && !have.has(l.layerId)).sort((a, b) => STACK_RANK[a.metadata.group] - STACK_RANK[b.metadata.group]);
    state.total = todo.length;
    const req = { bbox: frame.bbox, width: frame.width, height: frame.height };
    await mapLimit(todo, PRELOAD_PARALLEL, async (l) => {
      const id = objectId();
      try {
        const { rel } = await renderStaticLayer(ctx, l, projectId, id, req);
        if (!rel) return;
        // Projekt inzwischen gelöscht oder Ebene in der Zwischenzeit vom Nutzer eingeschaltet → nichts anlegen
        const exists = ctx.db.prepare('SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId);
        const dup = ctx.db.prepare('SELECT 1 FROM project_layers WHERE project_id = ? AND layer_id = ?').get(projectId, l.layerId);
        if (!exists || dup) {
          fs.rmSync(path.join(ctx.cfg.filesDir, rel), { force: true });
          return;
        }
        const now = nowIso();
        ctx.db
          .prepare(
            `INSERT INTO project_layers (id, project_id, layer_id, mode, bbox, width, height, is_visible, opacity, sort_order, image_path, imported_at, created_by, created_at, updated_at)
             VALUES (?, ?, ?, 'static', ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(id, projectId, l.layerId, toJson(req.bbox), req.width, req.height, l.defaultOpacity ?? 1, nextStackIndex(ctx, projectId), rel, now, userId, now, now);
        onChange?.();
      } catch (e) {
        console.warn('[api] preload layer failed', l.layerId, (e as Error).message);
      } finally {
        state.done++;
      }
    });
  })()
    .catch((e) => console.warn('[api] preload failed', (e as Error).message))
    .finally(() => {
      state.running = false;
      preloadJobs.delete(projectId);
      onChange?.();
    });
  preloadJobs.set(projectId, { promise, state });
  return promise;
}

/* ---------------- alte, zu große Bilder ersetzen ---------------- */

const repaired = new Set<string>();

/**
 * Einmal je Projekt und Serverlauf (Dok. 56 §1): Ebenen, die vor dem 18.11.2026 mit pauschal 4096 px gespeichert wurden, obwohl
 * der Katalog sie heute maßstabsgerecht holt (Bodenrichtwerte, Flurstücke, Zensus …), neu holen – sonst bliebe in bestehenden
 * Projekten die unlesbare bzw. leere Karte stehen. Ersetzt wird nur, wenn das gespeicherte Bild deutlich größer ist als die
 * heutige Zielgröße; Sichtbarkeit und Deckkraft bleiben.
 */
export function repairLayerImages(ctx: Ctx, projectId: string, onChange?: () => void): Promise<number> {
  if (repaired.has(projectId) || ctx.cfg.offlineLayers) return Promise.resolve(0);
  repaired.add(projectId);
  const rows = ctx.db.prepare("SELECT id, layer_id, bbox, width, height, image_path, imported_at FROM project_layers WHERE project_id = ? AND mode = 'static' AND image_path IS NOT NULL").all(projectId) as {
    id: string;
    imported_at: string | null;
    layer_id: string;
    bbox: string | null;
    width: number | null;
    height: number | null;
    image_path: string;
  }[];
  const catalog = layerCatalog(ctx.cfg);
  const todo = rows.filter((r) => {
    const cat = catalog.find((l) => l.layerId === r.layer_id);
    const bbox = fromJson<number[]>(r.bbox, []);
    if (cat?.refreshBefore && bbox.length === 4 && r.width && r.height && (!r.imported_at || r.imported_at < cat.refreshBefore)) return true;
    if (!cat || (!cat.pxPerMeter && !cat.minScale) || bbox.length !== 4 || !r.width || !r.height) return false;
    const want = layerImageSize(cat, bbox, r.width, r.height);
    let have: { width: number } | null = null;
    try {
      have = pngSize(fs.readFileSync(path.join(ctx.cfg.filesDir, r.image_path)));
    } catch {
      return false;
    }
    return !!have && have.width > want.width * 1.5;
  });
  return mapLimit(todo, PRELOAD_PARALLEL, async (r) => {
    const cat = catalog.find((l) => l.layerId === r.layer_id)!;
    const { rel } = await renderStaticLayer(ctx, cat, projectId, r.id, { bbox: fromJson<number[]>(r.bbox, []), width: r.width!, height: r.height! });
    if (!rel) return 0;
    const now = nowIso();
    ctx.db.prepare('UPDATE project_layers SET image_path = ?, imported_at = ?, updated_at = ? WHERE id = ?').run(rel, now, now, r.id);
    fs.rmSync(path.join(ctx.cfg.filesDir, r.image_path), { force: true });
    return 1 as number;
  })
    .then((n) => {
      const sum = n.reduce((a, b) => a + b, 0);
      if (sum) onChange?.();
      return sum;
    })
    .catch((e) => {
      console.warn('[api] repair layer images failed', (e as Error).message);
      return 0;
    });
}

/** Katalogeintrag zu einer Id (für die Route) */
export const catalogLayer = (ctx: Ctx, id: string) => layerCatalog(ctx.cfg).find((l) => l.layerId === id);
