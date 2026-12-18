// Planungsgrundlagen am Grundstück (Dok. 56 §4.1): welche Pläne und Schutzgebiete das Grundstück berühren – Bebauungsplan,
// Flächennutzungsplan, Regionalplan, Sanierungsgebiet (aus BORIS), Denkmal, Natur- und Wasserschutz, Überschwemmungsgebiet,
// Störfallbetrieb. Abgefragt werden die Ebenen des Kartenkatalogs am Ort per GetFeatureInfo (WMS) bzw. identify (ArcGIS).
//
// Daraus ein Hinweis auf die planungsrechtliche Einordnung (§ 30 / § 34 / § 35 BauGB) – ausdrücklich nur ein Hinweis: Er beruht
// auf dem Treffer eines festgesetzten Bebauungsplans bzw., wo es keine landesweiten B-Pläne gibt, auf der Bebauungsdichte der
// Umgebung. Verbindlich ist allein die Auskunft der Gemeinde.
import { statesNear } from '../germanStates.js';
import { arcgisIdentify } from '../environment/wmsQuery.js';
import { layersAt, type CatalogLayer } from '../layerCatalog.js';
import type { AppConfig } from '../../config.js';
import { getFeatureInfoAny, wmsPartsOf, type InfoFeature } from './featureInfo.js';
import { haversine } from './geo.js';
import { planFeaturesAround } from './planDb.js';
import { BPLAN_SOURCES, bplansAt } from './bplanSources.js';
import type { LonLat, Planning, PlanningHit, SiteDeps } from './types.js';

/** Umweltebenen, die für die Bebaubarkeit rechtlich zählen (die übrigen Umweltdaten stehen in Dok. 49) */
/**
 * Überschwemmungsgebiete der Länder und der BfG-Bund (Dok. 128 §C2, geprüft 17.12.2026 mit Treffern in NI, NW, BB, HB, SL, TH, HE,
 * RP, BE, HH, BfG). Sie stehen im Katalog nur als Kartenebene (mapOnly), werden für die Hochwasserbewertung aber trotzdem abgefragt.
 */
export const FLOOD_ZONE_LAYERS = ['be-uesg', 'bb-uesg', 'hb-uesg', 'hh-uesg', 'he-uesg', 'ni-uesg', 'nw-uesg', 'rp-uesg', 'sl-uesg', 'th-uesg', 'de-uesg-bfg'] as const;
const ENV_LAYERS = new Set<string>(['saxony-flood-zones', 'by-ueg', 'germany-flood-hazard-bfg', 'saxony-seveso-sites', ...FLOOD_ZONE_LAYERS]);
/** Ebenen mit landesweiten Bebauungsplänen */
const BPLAN_LAYERS = new Set(['be-bplan', 'hh-bplan']);

const SKIP_KEY = /^(objectid|fid|gid|id|shape|shape_.*|geom|the_geom|ogc_fid|globalid|st_area.*|st_length.*|flaeche|area|length|x|y|rechtswert|hochwert|bezug)$|url|link|www|email|telefon|fax|adresse/i;
const LABEL_KEY = /name|bezeich|titel|plan|nummer|^nr|kategorie|typ|^art|gebiet|schutz|status|festsetz|zustand/i;

/** lesbare Eigenschaften eines Merkmals: technische Felder und leere Werte weg, höchstens 5 */
export function readableDetails(p: Record<string, string>): { key: string; value: string }[] {
  return Object.entries(p)
    .filter(([k, v]) => !SKIP_KEY.test(k) && v && v.trim() && v.trim() !== 'Null' && v.trim() !== ' ' && v.length < 200)
    .slice(0, 12)
    .sort(([a], [b]) => Number(LABEL_KEY.test(b)) - Number(LABEL_KEY.test(a)))
    .slice(0, 5)
    .map(([key, value]) => ({ key: key.replace(/_/g, ' '), value: value.trim() }));
}

function hitOf(l: CatalogLayer, f: InfoFeature): PlanningHit {
  const details = readableDetails(f.properties);
  const label = details.find((d) => LABEL_KEY.test(d.key))?.value ?? details[0]?.value ?? l.layerName;
  return {
    layerId: l.layerId,
    layerName: l.layerName,
    group: (ENV_LAYERS.has(l.layerId) ? 'environment' : l.metadata.group) as PlanningHit['group'],
    label,
    details,
    ...(f.layer ? { sublayer: f.layer } : {}),
  };
}

/** ArcGIS-export-Vorlage → MapServer-URL und Ebenen-Nummern */
function arcgisPartsOf(url: string): { url: string; layers: string[] } | null {
  const m = /^(.*\/MapServer)\/export\?/.exec(url);
  if (!m) return null;
  const show = /layers=show:([\d,]+)/.exec(url)?.[1];
  return show ? { url: m[1]!, layers: show.split(',') } : null;
}

async function query(deps: SiteDeps, l: CatalogLayer, at: LonLat): Promise<InfoFeature[] | null> {
  const ag = arcgisPartsOf(l.serviceUrl);
  if (ag) {
    try {
      const fs = await arcgisIdentify(deps, { url: ag.url, layers: ag.layers, geometry: { point: at } }, { retries: 1 });
      return fs.map((f) => ({ layer: f.layer, properties: Object.fromEntries(Object.entries(f.properties).map(([k, v]) => [k, String(v ?? '')])) }));
    } catch {
      return null;
    }
  }
  const w = wmsPartsOf(l.serviceUrl);
  if (!w) return null;
  return getFeatureInfoAny(deps, { base: w.base, layers: w.layers, at, version: w.version, halfM: 3 });
}

/** Gebäude der Umgebung im Umkreis (Mittelpunkt der ersten Grundfläche) */
export function buildingsWithin(context: unknown[], at: LonLat, radius: number): number {
  let n = 0;
  for (const b of context) {
    const ring = (b as { parts?: { footprints?: number[][][][] }[] })?.parts?.[0]?.footprints?.[0]?.[0];
    if (!Array.isArray(ring) || !ring.length) continue;
    const c: LonLat = [ring.reduce((s, p) => s + (p[0] ?? 0), 0) / ring.length, ring.reduce((s, p) => s + (p[1] ?? 0), 0) / ring.length];
    if (haversine(at, c) <= radius) n++;
  }
  return n;
}

/** Abstand (m) eines Punkts zum Grundstück: 0 innerhalb, sonst zur nächsten Kante; ohne Ring zum Bezugspunkt */
function distanceToPlot(p: LonLat, at: LonLat, plot: LonLat[] | undefined): number {
  if (!plot || plot.length < 3) return haversine(at, p);
  const kx = 111_195 * Math.cos((at[1] * Math.PI) / 180), ky = 111_195;
  const x = (p[0] - at[0]) * kx, y = (p[1] - at[1]) * ky;
  let inside = false, best = Infinity;
  for (let i = 0, j = plot.length - 1; i < plot.length; j = i++) {
    const ax = (plot[i]![0] - at[0]) * kx, ay = (plot[i]![1] - at[1]) * ky;
    const bx = (plot[j]![0] - at[0]) * kx, by = (plot[j]![1] - at[1]) * ky;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    const u = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - ax - u * dx, y - ay - u * dy));
  }
  return inside ? 0 : best;
}

const centroid = (ring: number[][]): LonLat => [ring.reduce((s, q) => s + (q[0] ?? 0), 0) / ring.length, ring.reduce((s, q) => s + (q[1] ?? 0), 0) / ring.length];

/**
 * Gebäude im Umkreis von `radius` m um das Grundstück (Mittelpunkt der Grundfläche; Abstand zum Grundstücksrand, ohne Ring zum
 * Bezugspunkt). Quelle: die Plan-Datei (eigener OSM-Auszug, unabhängig vom Projekt), sonst die Umgebungsgebäude des Projekts.
 * null, wenn keins von beiden vorliegt – die Umgebungsgebäude werden erst einige Sekunden nach dem Anlegen des Projekts gespeichert;
 * „0 Gebäude“ hieß dann fälschlich Außenbereich (Staging 19./20.11.2026, Dresden-Neustadt und Leipzig).
 */
export function surroundingBuildings(at: LonLat, context: unknown[], opts: { plot?: LonLat[]; planFile?: string } = {}, radius = 100): number | null {
  const reach = opts.plot?.length ? Math.max(...opts.plot.map((q) => haversine(at, q))) : 0;
  const plan = opts.planFile ? planFeaturesAround(opts.planFile, at, radius + reach + 20) : null;
  if (plan) return plan.buildings.filter((b) => b.ring.length >= 3 && distanceToPlot(centroid(b.ring), at, opts.plot) <= radius).length;
  if (!context.length) return null;
  let n = 0;
  for (const b of context) {
    const ring = (b as { parts?: { footprints?: number[][][][] }[] })?.parts?.[0]?.footprints?.[0]?.[0];
    if (Array.isArray(ring) && ring.length && distanceToPlot(centroid(ring), at, opts.plot) <= radius) n++;
  }
  return n;
}

const IN_PROGRESS = /verfahren|iv\b|a_bp_iv|imverfahren|aufstellung/i;
/** Bebauungsplan-Treffer: aus bplanSources (Stand in `status`) oder aus den Katalogebenen Berlin/Hamburg (Stand aus Ebene/Text) */
const isBplan = (h: PlanningHit) => !!h.status || BPLAN_LAYERS.has(h.layerId);
const bplanFixed = (h: PlanningHit) => (h.status ? h.status === 'in-force' : !IN_PROGRESS.test(`${h.sublayer ?? ''} ${h.label} ${h.details.map((d) => d.value).join(' ')}`));

/**
 * `buildings100`: Gebäude im Umkreis von 100 m um das Grundstück; null = Bebauung der Umgebung liegt (noch) nicht vor.
 * `coverage`: Abdeckung der Bebauungsplan-Dienste – nur bei „complete“ heißt kein Treffer „kein Bebauungsplan“.
 */
export function planningHint(hits: PlanningHit[], noBplanData: boolean, buildings100: number | null, coverage: Planning['bplanCoverage'] = noBplanData ? 'none' : 'complete'): Planning['hint'] {
  const bplan = hits.filter(isBplan);
  const fixed = bplan.find((h) => bplanFixed(h) && h.share !== 'part');
  if (fixed) return { paragraph: '30', reason: `Im Geltungsbereich eines Bebauungsplans in Kraft (${fixed.label}).` };
  const part = bplan.find((h) => bplanFixed(h));
  const pending = bplan.find((h) => !bplanFixed(h));
  const pre = part ? ` Ein Bebauungsplan in Kraft erfasst einen Teil des Grundstücks (${part.label}).` : '';
  // ein Plan im Verfahren steht vorn: er ist für das Grundstück die wichtigste Auskunft (vorher am Ende des Satzes, in der Spalte abgeschnitten)
  const lead = pending ? `Bebauungsplan im Verfahren ${pending.share === 'part' ? 'auf einem Teil des Grundstücks' : 'am Grundstück'}${pending.status ? `: ${pending.label}` : ''} (§ 33 BauGB möglich). ` : '';
  const basis0 = coverage === 'complete' ? 'Kein Bebauungsplan in Kraft am Grundstück.' : coverage === 'partial' ? 'Kein Bebauungsplan in den erfassten Plänen gefunden (nicht vollständig).' : 'Bebauungspläne sind hier nicht abrufbar.';
  const basis = lead + (pending && coverage === 'complete' ? 'Noch kein Bebauungsplan in Kraft.' : basis0);
  if (buildings100 === null) return { paragraph: 'unknown', reason: `${basis} Die Bebauung der Umgebung liegt noch nicht vor.${pre}`, noBuildingData: true };
  if (buildings100 >= 8) return { paragraph: '34', reason: `${basis} ${buildings100} Gebäude im Umkreis von 100 m – vermutlich Innenbereich.${pre}` };
  if (buildings100 <= 2) return { paragraph: '35', reason: `${basis} Nur ${buildings100} Gebäude im Umkreis von 100 m – möglicherweise Außenbereich.${pre}` };
  return { paragraph: 'unknown', reason: `${basis} ${buildings100} Gebäude im Umkreis von 100 m – Innen- oder Außenbereich ist so nicht zu entscheiden.${pre}` };
}

/**
 * Flächen von Bebauungsplänen am Punkt, nur aus den genannten Kartenebenen (Klick auf eine eingeblendete Ebene, Dok. 75 §22).
 * Ebenen der Stadt- und Landesdienste (bplanSources) werden mit ihrer Lesefunktion gelesen, die übrigen Planebenen des
 * Katalogs über die allgemeine Punktabfrage. Leere Liste: an dieser Stelle zeigt keine der Ebenen einen Plan.
 */
export async function bplanAreasAt(deps: SiteDeps, cfg: AppConfig, at: LonLat, layerIds: string[]): Promise<PlanningHit[]> {
  const wanted = new Set(layerIds);
  const own = new Set(BPLAN_SOURCES.map((s) => s.id));
  const others = layersAt(cfg, at[0], at[1]).filter((l) => wanted.has(l.layerId) && !own.has(l.layerId) && !l.isLive && l.metadata.group === 'planning' && /bplan/.test(l.layerId));
  const [fromSources, fromCatalog] = await Promise.all([
    layerIds.some((id) => own.has(id)) ? bplansAt(deps, at).then((r) => r.hits.filter((h) => wanted.has(h.layerId))) : Promise.resolve([] as PlanningHit[]),
    Promise.all(others.map(async (l) => ((await query(deps, l, at)) ?? []).slice(0, 4).map((f) => hitOf(l, f)))),
  ]);
  return [...fromSources, ...fromCatalog.flat()];
}

export async function planningAt(deps: SiteDeps, cfg: AppConfig, at: LonLat, context: unknown[], opts: { plot?: LonLat[]; planFile?: string } = {}): Promise<Planning> {
  // der BfG-Bund enthält Baden-Württemberg nicht: dort wäre „kein Treffer“ keine Auskunft
  const noBfg = statesNear(at, 300).near.includes('BW');
  const layers = layersAt(cfg, at[0], at[1]).filter((l) => !l.isLive && !(noBfg && l.layerId === 'de-uesg-bfg') && (!l.mapOnly || ENV_LAYERS.has(l.layerId)) && (l.metadata.group === 'planning' || l.metadata.group === 'protection' || ENV_LAYERS.has(l.layerId) || l.layerId.endsWith('-brw')));
  const [results, bplans] = await Promise.all([Promise.all(layers.map(async (l) => ({ l, res: await query(deps, l, at) }))), bplansAt(deps, at, opts.plot)]);
  const hits: PlanningHit[] = [];
  for (const { l, res } of results) {
    if (!res) continue;
    if (l.layerId.endsWith('-brw')) {
      // aus den Bodenrichtwerten nur Sanierungs- und Maßnahmegebiete (Sachsen: brw_massnahme_<Jahr>)
      for (const f of res.filter((f) => /massnahme/.test(f.layer))) hits.push({ ...hitOf(l, f), group: 'planning', layerName: 'Städtebauliches Maßnahmegebiet (BORIS)', label: f.properties.VERFAHRENSZUSTAND_TEXT || 'Sanierungs- oder Entwicklungsgebiet' });
      continue;
    }
    for (const f of res.slice(0, 3)) hits.push(hitOf(l, f));
  }
  const checked = results.filter(({ l }) => !l.layerId.endsWith('-brw')).map(({ l, res }) => ({ layerId: l.layerId, layerName: l.layerName, ok: !!res }));
  // Bebauungspläne der Stadt- und Landesdienste voran (bplanSources); Berlin und Hamburg kommen aus dem Kartenkatalog
  hits.unshift(...bplans.hits);
  checked.push(...bplans.checked);
  const catalog = layers.some((l) => BPLAN_LAYERS.has(l.layerId));
  const bplanCoverage: Planning['bplanCoverage'] = catalog ? 'complete' : bplans.coverage;
  const noBplanData = bplanCoverage === 'none';
  return { hits, checked, hint: planningHint(hits, noBplanData, surroundingBuildings(at, context, opts), bplanCoverage), noBplanData, bplanCoverage, ...(bplans.sources.length ? { bplanSources: bplans.sources } : {}) };
}
