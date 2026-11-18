// Planungsgrundlagen am Grundstück (Dok. 56 §4.1): welche Pläne und Schutzgebiete das Grundstück berühren – Bebauungsplan,
// Flächennutzungsplan, Regionalplan, Sanierungsgebiet (aus BORIS), Denkmal, Natur- und Wasserschutz, Überschwemmungsgebiet,
// Störfallbetrieb. Abgefragt werden die Ebenen des Kartenkatalogs am Ort per GetFeatureInfo (WMS) bzw. identify (ArcGIS).
//
// Daraus ein Hinweis auf die planungsrechtliche Einordnung (§ 30 / § 34 / § 35 BauGB) – ausdrücklich nur ein Hinweis: Er beruht
// auf dem Treffer eines festgesetzten Bebauungsplans bzw., wo es keine landesweiten B-Pläne gibt, auf der Bebauungsdichte der
// Umgebung. Verbindlich ist allein die Auskunft der Gemeinde.
import { arcgisIdentify } from '../environment/wmsQuery.js';
import { layersAt, type CatalogLayer } from '../layerCatalog.js';
import type { AppConfig } from '../../config.js';
import { getFeatureInfoAny, wmsPartsOf, type InfoFeature } from './featureInfo.js';
import { haversine } from './geo.js';
import type { LonLat, Planning, PlanningHit, SiteDeps } from './types.js';

/** Umweltebenen, die für die Bebaubarkeit rechtlich zählen (die übrigen Umweltdaten stehen in Dok. 49) */
const ENV_LAYERS = new Set(['saxony-flood-zones', 'by-ueg', 'germany-flood-hazard-bfg', 'saxony-seveso-sites']);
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

export function planningHint(hits: PlanningHit[], noBplanData: boolean, buildings100: number): Planning['hint'] {
  const bplan = hits.filter((h) => BPLAN_LAYERS.has(h.layerId));
  const fixed = bplan.find((h) => !/verfahren|iv\b|a_bp_iv|imverfahren/i.test(`${h.sublayer ?? ''} ${h.label} ${h.details.map((d) => d.value).join(' ')}`));
  if (fixed) return { paragraph: '30', reason: `Das Grundstück liegt im Geltungsbereich eines festgesetzten Bebauungsplans (${fixed.label}).` };
  const pre = bplan.length ? ' Ein Bebauungsplan im Verfahren berührt das Grundstück (§ 33 BauGB möglich).' : '';
  const basis = noBplanData ? 'Für dieses Land gibt es keine landesweiten Bebauungspläne; die Einordnung beruht nur auf der Bebauung der Umgebung.' : 'Kein festgesetzter Bebauungsplan gefunden.';
  if (buildings100 >= 8) return { paragraph: '34', reason: `${basis} Im Umkreis von 100 m stehen ${buildings100} Gebäude – vermutlich Innenbereich.${pre}` };
  if (buildings100 <= 2) return { paragraph: '35', reason: `${basis} Im Umkreis von 100 m stehen nur ${buildings100} Gebäude – möglicherweise Außenbereich.${pre}` };
  return { paragraph: 'unknown', reason: `${basis} Im Umkreis von 100 m stehen ${buildings100} Gebäude – Innen- oder Außenbereich ist so nicht zu entscheiden.${pre}` };
}

export async function planningAt(deps: SiteDeps, cfg: AppConfig, at: LonLat, context: unknown[]): Promise<Planning> {
  const layers = layersAt(cfg, at[0], at[1]).filter((l) => !l.isLive && (l.metadata.group === 'planning' || l.metadata.group === 'protection' || ENV_LAYERS.has(l.layerId) || l.layerId.endsWith('-brw')));
  const results = await Promise.all(layers.map(async (l) => ({ l, res: await query(deps, l, at) })));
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
  const noBplanData = !layers.some((l) => BPLAN_LAYERS.has(l.layerId));
  return { hits, checked, hint: planningHint(hits, noBplanData, buildingsWithin(context, at, 100)), noBplanData };
}
