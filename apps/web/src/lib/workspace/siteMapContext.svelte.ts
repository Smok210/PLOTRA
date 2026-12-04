// Standort-Tool (Dok. 59), Ansicht „Schichten“: lädt und hält die Inhalte, die der Plan nicht mitbringt – Höhenlinien
// (Ebene „Gelände und Wasser“) und die Kartenbilder der Planungsebenen (Ebene „Planungsrecht“). Rechnung in siteMapTerrain.ts.
// Gestartet von LocationMap, sobald die Ansicht „Schichten“ eine der beiden Ebenen zeigt; danach im Speicher, damit der
// A3-Export (synchron, sheetExport.renderPlan) dieselben Inhalte zeichnet. Ohne Netz oder Daten bleibt der Eintrag null –
// die Ebenen zeigen dann wie bisher ihren Hinweis.
import { loadDem } from '../scene/terrain';
import { miscApi } from '../api/endpoints';
import type { LonLat } from './siteAnalysis.svelte';
import { demBounds, demContours, lonLatToMercator, rasterToMask, rectFromMercator, type TerrainContours } from './siteMapTerrain';

export interface PlanningRaster {
  id: string;
  name: string;
  attribution: string;
  /** Rechteck in lokalen Metern */
  rect: { x0: number; y0: number; x1: number; y1: number };
  /** Kartenbild in den Farben des Dienstes (weißer Grund entfernt) als data:-URL – auch im heruntergeladenen SVG gültig */
  href: string;
  /** Kennung der Ebene im Kartenkatalog (z. B. dd-bplan) – für die Abfrage der Pläne am Klickpunkt */
  layerId?: string;
  /** Zeichen der Ebene aus dem Kartenkatalog (z. B. rot „in Kraft“, blau „im Verfahren“) */
  legend?: { color: string; label: string }[];
}

/** halbe Kantenlänge des Höhenmodells (m): deckt die 10-Minuten-Fläche zu Fuß (≈ 800–1000 m) mit Rand */
const DEM_HALF = 1300;
/** längste Kante der Maske (px): reicht für die Ebene (≈ 500 px breit), hält das A3-SVG klein */
const MASK_MAX = 1024;

export const terrainKey = (o: LonLat) => `${o[0].toFixed(5)},${o[1].toFixed(5)}`;
/** Quellenvermerk der nachgeladenen Höhenlinien (Plan, Blatt, Quellenliste) */
export const TERRAIN_CREDIT = 'AWS Terrain Tiles (Mapzen, SRTM)';
/** leeres Ergebnis der Planungsebenen frühestens nach dieser Zeit (ms) erneut abfragen – die Ebenen lädt der Server nach */
const PLANNING_RETRY_MS = 60_000;

/**
 * Stand der Höhenlinien je Ursprung: `idle` (nie angefordert), `loading`, `none` (kein Höhenmodell – Hinweis auf der Ebene),
 * `flat` (Höhenmodell da, aber kaum Relief: keine Linien, kein Fehlerhinweis), `ready` (Linien vorhanden).
 */
export type TerrainState = 'idle' | 'loading' | 'none' | 'flat' | 'ready';
export function terrainStateOf(t: TerrainContours | null | undefined, loading: boolean): TerrainState {
  if (t === undefined) return loading ? 'loading' : 'idle';
  if (t === null) return 'none';
  return t.contours.length ? 'ready' : 'flat';
}

class SiteMapContext {
  /** Höhenlinien je Ursprung; undefined = noch nicht geladen, null = keine Daten */
  terrain = $state.raw<Record<string, TerrainContours | null>>({});
  /** Kartenbilder der Planungsebenen je Projekt und Ursprung */
  planning = $state.raw<Record<string, PlanningRaster[]>>({});
  /** laufende Höhenmodell-Anfragen (reaktiv: die Ebene zeigt währenddessen keinen Fehlerhinweis) */
  loading = $state.raw<Record<string, true>>({});
  #pending = new Set<string>();
  /** Zeitpunkt leerer Ergebnisse der Planungsebenen (erneuter Versuch nach PLANNING_RETRY_MS) */
  #emptyAt = new Map<string, number>();
  /** laufende Ladevorgänge (für settle) */
  #promises = new Map<string, Promise<unknown>>();

  terrainFor(origin: LonLat | undefined): TerrainContours | null | undefined {
    return origin ? this.terrain[terrainKey(origin)] : undefined;
  }
  terrainState(origin: LonLat | undefined): TerrainState {
    return origin ? terrainStateOf(this.terrain[terrainKey(origin)], !!this.loading[terrainKey(origin)]) : 'idle';
  }
  planningFor(projectId: string | null | undefined, origin: LonLat | undefined): PlanningRaster[] {
    return projectId && origin ? (this.planning[`${projectId}|${terrainKey(origin)}`] ?? []) : [];
  }

  /** Höhenlinien um origin laden (einmal je Ursprung) */
  ensureTerrain(origin: LonLat) {
    const key = terrainKey(origin);
    if (key in this.terrain || this.#pending.has('t' + key) || typeof document === 'undefined') return;
    this.#pending.add('t' + key);
    this.loading = { ...this.loading, [key]: true };
    const p = loadDem(demBounds(origin, DEM_HALF))
      .then((dem) => (dem ? demContours(dem, origin) : null))
      .catch(() => null)
      .then((r) => {
        this.terrain = { ...this.terrain, [key]: r };
        const { [key]: _done, ...rest } = this.loading;
        this.loading = rest;
        this.#pending.delete('t' + key);
        this.#promises.delete('t' + key);
      });
    this.#promises.set('t' + key, p);
  }

  /** Kartenbilder der Gruppe „planning“ des Projekts als Masken laden (einmal je Projekt und Ursprung) */
  ensurePlanning(projectId: string, origin: LonLat) {
    const key = `${projectId}|${terrainKey(origin)}`;
    if (this.#pending.has('p' + key) || typeof document === 'undefined') return;
    // vorhandenes Ergebnis behalten; ein leeres nur, solange es frisch ist (Planungsebenen kommen oft erst nach dem Vorladen)
    if (key in this.planning && (this.planning[key].length || Date.now() - (this.#emptyAt.get(key) ?? 0) < PLANNING_RETRY_MS)) return;
    this.#pending.add('p' + key);
    const p = planningRasters(projectId, origin)
      .catch(() => [] as PlanningRaster[])
      .then((r) => {
        if (r.length) this.#emptyAt.delete(key);
        else this.#emptyAt.set(key, Date.now());
        // gleiches leeres Ergebnis nicht neu zuweisen (sonst zeichnen Plan und Blätter grundlos neu)
        if (!r.length && this.planning[key]?.length === 0) {
          this.#pending.delete('p' + key);
          this.#promises.delete('p' + key);
          return;
        }
        this.planning = { ...this.planning, [key]: r };
        this.#pending.delete('p' + key);
        this.#promises.delete('p' + key);
      });
    this.#promises.set('p' + key, p);
  }

  /**
   * Inhalte für die Ebenen der Ansicht „Schichten“ laden und abwarten (höchstens timeoutMs) – vor dem Export,
   * damit ein Blatt auch dann Höhenlinien und Planungsbilder zeigt, wenn die Ansicht vorher nie offen war.
   */
  async settle(projectId: string | null | undefined, origin: LonLat, sheets: readonly string[], withContours: boolean, timeoutMs = 8000) {
    // das Relief der Ebenen braucht das Höhenmodell immer (Höhenlinien nur, wenn der Plan keine hat)
    void withContours;
    this.ensureTerrain(origin);
    if (sheets.includes('planning') && projectId) this.ensurePlanning(projectId, origin);
    const open = [...this.#promises.values()];
    if (!open.length) return;
    await Promise.race([Promise.allSettled(open), new Promise((r) => setTimeout(r, timeoutMs))]);
  }
}

async function planningRasters(projectId: string, origin: LonLat): Promise<PlanningRaster[]> {
  const layers = await miscApi.projectLayers(projectId);
  // das ganze Gebiet des Plans (wie das Höhenmodell), nicht nur der Ausschnitt der 3D-Szene
  const b = demBounds(origin, DEM_HALF);
  const wide = [...lonLatToMercator(b[0], b[1]), ...lonLatToMercator(b[2], b[3])];
  const out: PlanningRaster[] = [];
  const isPlanning = (l: (typeof layers)[number]) => l.type !== 'live' && !!l.imageUrl && Array.isArray(l.bbox) && ((l.metadata?.group ?? l.metadata?.category) === 'planning' || /bplan/.test(String(l.layerId ?? '')));
  // eingeblendete Planebenen haben Vorrang (wie in der 3D-Ansicht); ist keine eingeblendet, zeigt die Schicht alle vorgeladenen
  const candidates = layers.filter(isPlanning);
  const shown = candidates.some((l) => l.isVisible) ? candidates.filter((l) => l.isVisible) : candidates;
  for (const l of shown) {
    // erst das Bild für das ganze Gebiet vom Server; gelingt das nicht, das gespeicherte Bild der Ebene (kleinerer Ausschnitt)
    let bbox = wide;
    let href = await miscApi
      .layerArea(String(l._id), wide)
      .then((blob) => maskOfBlob(blob))
      .catch(() => null);
    if (!href) {
      bbox = l.bbox as number[];
      href = await maskOf(String(l.imageUrl)).catch(() => null);
    }
    const rect = rectFromMercator(bbox, origin);
    if (!href || !rect) continue;
    out.push({ id: String(l._id ?? l.layerId), name: String(l.layerName ?? l.layerId), attribution: String(l.metadata?.attribution ?? l.layerDataSource ?? ''), rect, href, layerId: String(l.layerId ?? ''), legend: Array.isArray(l.legendClasses) ? (l.legendClasses as { color: string; label: string }[]).filter((c) => /^#[0-9a-f]{6}$/i.test(String(c?.color)) && typeof c?.label === 'string').slice(0, 4) : [] });
  }
  return out;
}

/** Kartenbild → verkleinertes Bild ohne weißen Grund als PNG-data:-URL; null, wenn das Bild hier nichts zeigt */
async function maskOf(url: string): Promise<string | null> {
  const r = await fetch(url, { credentials: 'include' });
  if (!r.ok) return null;
  return maskOfBlob(await r.blob());
}

async function maskOfBlob(blob: Blob): Promise<string | null> {
  const bmp = await createImageBitmap(blob);
  const s = Math.min(1, MASK_MAX / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * s));
  const h = Math.max(1, Math.round(bmp.height * s));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const img = ctx.getImageData(0, 0, w, h);
  // weniger als 0,2 % gedeckt: an diesem Ort keine Festsetzung (nur Kantenrauschen oder Beschriftungsreste)
  // Farben des Dienstes bleiben (23.11.2026): der Plan soll in der Schicht so aussehen wie die Ebene in der 3D-Ansicht
  if (rasterToMask(img.data, 24, true) < 0.002) return null;
  ctx.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

export const siteMapContext = new SiteMapContext();
