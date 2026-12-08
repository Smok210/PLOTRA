// Legenden der Kartenebenen (Nutzer 17.11.2026: „Generell überall Legenden für die Kartenebenen anzeigen“).
// Der Server holt die Legende aus dem Dienst der Ebene – WMS GetLegendGraphic je Layername bzw. ArcGIS REST /legend?f=json – und
// speichert sie zwischen (Arbeitsspeicher und filesDir/layer-legends). Der Browser lädt nie direkt von fremden Diensten: die
// Antwort trägt die Bilder als data:-URL.
//
// Schutz gegen beliebige Ziel-URLs wie beim Kartenbild (layerImages.ts): Es gibt keine URL aus der Anfrage. Die Legenden-Adresse
// entsteht allein aus der Dienst-URL des Katalogeintrags (gleicher Host, gleicher Pfad; nur die WMS-Anfrageparameter bzw. das letzte
// Pfadstück /export → /legend sind andere); die Route nimmt nur Ebenen-Ids und sucht sie im Katalog. Umleitungen werden nicht
// verfolgt. Antworten werden geprüft: PNG, begrenzte Dateigröße und Bildgröße, nicht leer.
//
// Liefert der Dienst keine brauchbare Legende (Fehler, leeres Bild, riesiges Bild), gilt die im Katalog hinterlegte Legende
// (LegendSpec.classes) oder der klare Hinweis „keine Legende vom Dienst“.
import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config.js';
import { layerCatalog, resolveUpstream, type CatalogLayer, type LegendClass } from './layerCatalog.js';
import { isBlankPng, mapLimit, pngSize } from './layerImages.js';

/** Version des Verfahrens: Teil der Zwischenspeicherung (andere Regeln → neu abrufen) */
export const LEGEND_REVISION = 2;

/** Browser-UA wie beim Kartenbild (einige Anbieter weisen andere Clients ab) */
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

/** Grenzen einer brauchbaren Legende aus dem Dienst */
export const LEGEND_LIMITS = Object.freeze({
  /** Dateigröße je Bild (Bytes) und Antwortgröße ArcGIS-JSON */
  maxBytes: 200 * 1024,
  maxJsonBytes: 512 * 1024,
  /** Bildgröße (px): darüber ist die Legende für Panel und Ansicht zu groß („riesiges Bild“) */
  maxWidth: 800,
  maxHeight: 1200,
  /** Symbol ohne Beschriftung: höchstens so groß (px) – der Text kommt dann aus dem Katalog (LegendSpec.labels) */
  swatchMax: 40,
  /** höchstens so viele Layernamen bzw. Einträge je Ebene */
  maxParts: 12,
  maxEntries: 40,
  timeoutMs: 15_000,
});
/** Gültigkeit im Zwischenspeicher: Legende aus dem Dienst bzw. Katalog 30 Tage, Ersatz nach einem Fehler des Dienstes 6 Stunden */
const TTL_OK_MS = 30 * 24 * 3600 * 1000;
const TTL_FAIL_MS = 6 * 3600 * 1000;

/** Eine Zeile der Legende: Farbe (Kataloglegende) oder Symbolbild des Dienstes (data:-URL), dazu der Text */
export interface LegendEntry {
  label: string;
  color?: string;
  shape?: 'fill' | 'line' | 'dash' | 'hatch' | 'point';
  outline?: string;
  opacity?: number;
  image?: string;
}
/** Legendenbild des Dienstes mit eigener Beschriftung (data:-URL) */
export interface LegendImage {
  src: string;
  width: number;
  height: number;
}
/**
 * Legende einer Ebene. `origin`: 'service' aus dem Dienst (Bilder und/oder Symbol-Zeilen), 'catalog' im Katalog hinterlegt,
 * 'none' ohne Legende (`note` nennt den Grund). `serviceIssue`: warum der Dienst keine brauchbare Legende geliefert hat.
 */
export interface LayerLegend {
  layerId: string;
  origin: 'service' | 'catalog' | 'none';
  title?: string;
  entries: LegendEntry[];
  images: LegendImage[];
  note?: string;
  serviceIssue?: string;
}

export type LegendRequest = { kind: 'wms'; name: string; url: string } | { kind: 'arcgis'; url: string; show: string[] };

/**
 * Legenden-Abfragen einer Ebene, allein aus der Dienst-URL des Katalogs: WMS → je Layername ein GetLegendGraphic an denselben
 * Host und Pfad; ArcGIS-Export → /legend?f=json desselben MapServers. Leer für Ebenen ohne solchen Dienst (Mapbox-Kacheln).
 */
export function legendRequests(layer: CatalogLayer, cfg: Pick<AppConfig, 'publicBaseUrl'>): LegendRequest[] {
  if (layer.isLive) return [];
  let u: URL;
  try {
    u = new URL(resolveUpstream(layer.serviceUrl.replace('{bbox-epsg-3857}', '0,0,1,1').replace('{bbox-crs84}', '0,0,1,1'), cfg as AppConfig));
  } catch {
    return [];
  }
  if (u.protocol !== 'https:') return [];
  if (/\/MapServer\/export$/i.test(u.pathname)) {
    const show = (u.searchParams.get('layers') ?? '').replace(/^show:/, '').split(',').map((x) => x.trim()).filter((x) => /^\d+$/.test(x));
    return [{ kind: 'arcgis', url: `${u.origin}${u.pathname.replace(/\/export$/i, '/legend')}?f=json`, show }];
  }
  if ((u.searchParams.get('request') ?? '').toLowerCase() !== 'getmap') return [];
  const version = u.searchParams.get('version') === '1.1.1' ? '1.1.1' : '1.3.0';
  const names = (u.searchParams.get('layers') ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, LEGEND_LIMITS.maxParts);
  return names.map((name) => {
    const p = new URLSearchParams({ service: 'WMS', request: 'GetLegendGraphic', version, format: 'image/png', layer: name });
    if (version === '1.3.0') p.set('sld_version', '1.1.0');
    return { kind: 'wms', name, url: `${u.origin}${u.pathname}?${p.toString()}` };
  });
}

export interface LegendDeps {
  /** nur Prüflauf/Tests: Legende beim Dienst holen statt allein aus dem Katalog */
  allowServiceImages?: boolean;
  fetch: (url: string, init: { headers: Record<string, string>; signal: AbortSignal; redirect: 'error' }) => Promise<{ ok: boolean; status: number; headers: { get(name: string): string | null }; arrayBuffer(): Promise<ArrayBuffer> }>;
}
const DEFAULT_DEPS: LegendDeps = { fetch: (url, init) => fetch(url, init) };

async function getBytes(deps: LegendDeps, url: string, accept: string, maxBytes: number): Promise<{ buf: Buffer; contentType: string } | { issue: string }> {
  try {
    const r = await deps.fetch(url, { headers: { 'User-Agent': UA, Accept: accept }, signal: AbortSignal.timeout(LEGEND_LIMITS.timeoutMs), redirect: 'error' });
    if (!r.ok) return { issue: `HTTP ${r.status}` };
    const declared = Number(r.headers.get('content-length') ?? '0');
    if (declared > maxBytes) return { issue: `Antwort zu groß (${Math.round(declared / 1024)} KB)` };
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > maxBytes) return { issue: `Antwort zu groß (${Math.round(buf.length / 1024)} KB)` };
    return { buf, contentType: r.headers.get('content-type') ?? '' };
  } catch (e) {
    const name = (e as Error)?.name;
    return { issue: name === 'TimeoutError' || name === 'AbortError' ? 'Zeitüberschreitung' : 'Dienst nicht erreichbar' };
  }
}

const dataUrl = (buf: Buffer) => `data:image/png;base64,${buf.toString('base64')}`;

/** Ein GetLegendGraphic-Bild prüfen: PNG, nicht leer, nicht riesig. */
export function checkLegendPng(buf: Buffer, contentType: string): { ok: true; width: number; height: number } | { ok: false; issue: string } {
  const size = pngSize(buf);
  if (!size) return { ok: false, issue: /xml|html|text/i.test(contentType) ? 'Dienst bietet keine Legende an (Fehlermeldung statt Bild)' : 'kein PNG-Bild' };
  if (size.width > LEGEND_LIMITS.maxWidth || size.height > LEGEND_LIMITS.maxHeight) return { ok: false, issue: `Legendenbild zu groß (${size.width} × ${size.height} px)` };
  if (size.width < 4 || size.height < 4 || isBlankPng(buf)) return { ok: false, issue: 'leeres Legendenbild' };
  return { ok: true, ...size };
}

/** ArcGIS-Legende lesen: je gezeigtem Layer die Symbole mit Text (ohne Text: Name des Layers). */
export function parseArcgisLegend(text: string, show: readonly string[]): LegendEntry[] | null {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  const layers = (doc as { layers?: unknown })?.layers;
  if (!Array.isArray(layers)) return null;
  const out: LegendEntry[] = [];
  for (const l of layers as { layerId?: unknown; layerName?: unknown; legend?: unknown }[]) {
    if (show.length && !show.includes(String(l?.layerId))) continue;
    if (!Array.isArray(l?.legend)) continue;
    const name = typeof l.layerName === 'string' ? l.layerName.replace(/_/g, ' ') : '';
    for (const e of l.legend as { label?: unknown; imageData?: unknown; contentType?: unknown }[]) {
      if (out.length >= LEGEND_LIMITS.maxEntries) return out;
      if (typeof e?.imageData !== 'string' || e.contentType !== 'image/png' || e.imageData.length > 40_000 || !/^[A-Za-z0-9+/=]+$/.test(e.imageData)) continue;
      const buf = Buffer.from(e.imageData, 'base64');
      if (!pngSize(buf)) continue;
      const label = (typeof e.label === 'string' && e.label.trim() ? e.label.trim() : name).slice(0, 160);
      if (!label) continue;
      out.push({ label, image: dataUrl(buf) });
    }
  }
  return out;
}

const catalogEntries = (classes: readonly LegendClass[] | undefined): LegendEntry[] =>
  (classes ?? []).map((c) => ({ label: c.label, color: c.color, shape: c.shape ?? 'fill', ...(c.outline ? { outline: c.outline } : {}), ...(c.opacity !== undefined ? { opacity: c.opacity } : {}) }));

/**
 * Legende einer Katalogebene ermitteln (ein echter Abruf je Layername). Reihenfolge: bewusst ohne Legende → Katalog →
 * Dienst; liefert der Dienst nichts Brauchbares, die Ersatzklassen des Katalogs, sonst „keine Legende vom Dienst“.
 */
export async function fetchLayerLegend(layer: CatalogLayer, cfg: AppConfig, deps: LegendDeps = DEFAULT_DEPS): Promise<LayerLegend> {
  const spec = layer.legend ?? {};
  const base = { layerId: layer.layerId, ...(spec.title ? { title: spec.title } : {}) };
  const fromCatalog = (serviceIssue?: string): LayerLegend => {
    const entries = catalogEntries(spec.classes);
    return {
      ...base,
      origin: entries.length ? 'catalog' : 'none',
      entries,
      images: [],
      ...(spec.note || !entries.length ? { note: spec.note ?? 'Keine Legende vom Dienst.' } : {}),
      ...(serviceIssue ? { serviceIssue } : {}),
    };
  };
  if (spec.from === 'none' || spec.from === 'catalog') return fromCatalog();
  // Seit 18.11.2026 (Dok. 56 §2) zeigt die App nur noch Legenden als Vektordaten aus dem Katalog (layerLegendClasses.ts), keine
  // Legendenbilder der Dienste mehr. Der Abruf beim Dienst bleibt für den Änderungs-Prüflauf (scripts/check-legends.ts).
  if (!deps.allowServiceImages) return fromCatalog();
  const reqs = legendRequests(layer, cfg);
  if (!reqs.length) return fromCatalog('kein Legendendienst');
  if (cfg.offlineLayers) return fromCatalog('Kartendienste abgeschaltet');

  const entries: LegendEntry[] = [];
  const images: LegendImage[] = [];
  const issues: string[] = [];
  const seen = new Set<string>();
  for (const r of reqs) {
    if (r.kind === 'arcgis') {
      const got = await getBytes(deps, r.url, 'application/json', LEGEND_LIMITS.maxJsonBytes);
      if ('issue' in got) {
        issues.push(got.issue);
        continue;
      }
      const list = parseArcgisLegend(got.buf.toString('utf8'), r.show);
      if (!list?.length) issues.push('Legende des Dienstes ohne Einträge');
      else entries.push(...list);
      continue;
    }
    const got = await getBytes(deps, r.url, 'image/png,image/*;q=0.9', LEGEND_LIMITS.maxBytes);
    if ('issue' in got) {
      issues.push(`${r.name}: ${got.issue}`);
      continue;
    }
    const chk = checkLegendPng(got.buf, got.contentType);
    if (!chk.ok) {
      issues.push(`${r.name}: ${chk.issue}`);
      continue;
    }
    const src = dataUrl(got.buf);
    // mehrere Layer mit derselben Legende (z. B. Lärm Ballungsraum und Hauptverkehrsstraßen): nur einmal zeigen
    if (seen.has(src)) continue;
    seen.add(src);
    if (chk.width <= LEGEND_LIMITS.swatchMax && chk.height <= LEGEND_LIMITS.swatchMax) {
      // Symbol ohne Beschriftung: Text aus dem Katalog; ohne hinterlegten Text taugt das Symbol allein nicht als Legende
      const label = spec.labels?.[r.name];
      if (label) entries.push({ label, image: src });
      else issues.push(`${r.name}: Symbol ohne Beschriftung`);
    } else images.push({ src, width: chk.width, height: chk.height });
  }
  if (!entries.length && !images.length) return fromCatalog(issues.join('; ') || 'keine Legende vom Dienst');
  return {
    ...base,
    origin: 'service',
    entries: entries.slice(0, LEGEND_LIMITS.maxEntries),
    images,
    ...(spec.note ? { note: spec.note } : {}),
    ...(issues.length ? { serviceIssue: issues.join('; ') } : {}),
  };
}

/* ---------------- Zwischenspeicher ---------------- */

interface Cached {
  rev: number;
  at: number;
  legend: LayerLegend;
}
const memory = new Map<string, Cached>();
const pending = new Map<string, Promise<LayerLegend>>();

const fileOf = (cfg: AppConfig, layerId: string) => path.join(cfg.filesDir, 'layer-legends', `${layerId.replace(/[^a-z0-9-]/gi, '_')}.json`);
/** Ersatz nach einem Fehler des Dienstes gilt kürzer – beim nächsten Mal wird der Dienst neu gefragt */
const fresh = (c: Cached, now: number) => c.rev === LEGEND_REVISION && now - c.at < (c.legend.serviceIssue && c.legend.origin !== 'service' ? TTL_FAIL_MS : TTL_OK_MS);

function readCached(cfg: AppConfig, layerId: string, now: number): LayerLegend | null {
  const m = memory.get(layerId);
  if (m && fresh(m, now)) return m.legend;
  try {
    const c = JSON.parse(fs.readFileSync(fileOf(cfg, layerId), 'utf8')) as Cached;
    if (c && c.legend?.layerId === layerId && fresh(c, now)) {
      memory.set(layerId, c);
      return c.legend;
    }
  } catch {
    /* nicht gespeichert */
  }
  return null;
}

/** Legenden der Ebenen mit diesen Ids (nur Katalogebenen; unbekannte Ids entfallen), zwischengespeichert. */
export async function layerLegends(cfg: AppConfig, layerIds: readonly string[], deps: LegendDeps = DEFAULT_DEPS, now = Date.now()): Promise<LayerLegend[]> {
  const catalog = layerCatalog(cfg);
  const layers = [...new Set(layerIds)].map((id) => catalog.find((l) => l.layerId === id)).filter((l): l is CatalogLayer => !!l);
  return mapLimit(layers, 4, async (layer) => {
    const hit = readCached(cfg, layer.layerId, now);
    if (hit) return hit;
    let job = pending.get(layer.layerId);
    if (!job) {
      job = fetchLayerLegend(layer, cfg, deps)
        .then((legend) => {
          const c: Cached = { rev: LEGEND_REVISION, at: now, legend };
          memory.set(layer.layerId, c);
          // abgeschaltete Dienste (Tests, Offline-Betrieb) nicht auf die Platte: dort soll später der echte Abruf laufen
          if (!cfg.offlineLayers) {
            try {
              fs.mkdirSync(path.dirname(fileOf(cfg, layer.layerId)), { recursive: true });
              fs.writeFileSync(fileOf(cfg, layer.layerId), JSON.stringify(c));
            } catch {
              /* Speichern ist ein Zusatz */
            }
          }
          return legend;
        })
        .finally(() => pending.delete(layer.layerId));
      pending.set(layer.layerId, job);
    }
    return job;
  });
}

/** Nur für Tests: Zwischenspeicher im Arbeitsspeicher leeren */
export function clearLegendCache(): void {
  memory.clear();
  pending.clear();
}
