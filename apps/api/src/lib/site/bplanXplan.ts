// Zeichnerische Festsetzungen aus XPlanung (Dok. 121 §3.1): wo eine Gemeinde ihre Bebauungspläne als XPlanGML veröffentlicht,
// liefert der vereinfachte Dienst („XPlanSyn“, WFS 2.0, GeoJSON) Baugrenzen, Baulinien, überbaubare Flächen und Baugebiete samt
// GRZ/GFZ/Vollgeschossen als Geometrie – amtlich, lagerichtig, ohne Einpassen und ohne KI. Geprüft am 14.12.2026: Sachsen-Anhalt
// (landesweit), Schleswig-Holstein und Bremen. Gesendet wird nur ein Rechteck um das Grundstück.
import { BPLAN_LAND_USES, type BplanBuildingMode, type BplanLandUse, type BplanZone } from './bplanTypes.js';
import type { LonLat } from './types.js';

type Fetch = typeof globalThis.fetch;
type Props = Record<string, unknown>;
type Bounds = readonly [number, number, number, number];

export interface XplanService {
  id: string;
  name: string;
  url: string;
  bounds: Bounds;
  /** Teilflächen der Rechteckgrenze, die ein anderes Land sind */
  exclude?: Bounds[];
}

export const XPLAN_SERVICES: readonly XplanService[] = [
  { id: 'st', name: 'XPlanung Sachsen-Anhalt', url: 'https://xplan2.geodatenportal.sachsen-anhalt.de/xplansyn-wfs/services/xplansynwfs', bounds: [10.56, 50.93, 13.19, 53.05] },
  { id: 'sh', name: 'XPlanungsplattform Schleswig-Holstein', url: 'https://sh.xplanboxcloud.dataport.de/xplansyn-wfs/services/xplansynwfs', bounds: [7.87, 53.36, 11.32, 55.06], exclude: [[9.7, 53.38, 10.35, 53.75]] },
  { id: 'hb', name: 'XPlanungsplattform Bremen', url: 'https://hb.xplanboxcloud.dataport.de/xplansyn-wfs/services/xplansynwfs', bounds: [8.48, 53.01, 8.99, 53.23] },
];

/**
 * scope = Geltungsbereich, zone = Baugebiet (Teilfläche), buildable = überbaubare Grundstücksfläche,
 * boundary = Baugrenze, line = Baulinie, street = Straßenbegrenzungslinie
 */
export const XPLAN_KINDS = ['scope', 'zone', 'buildable', 'boundary', 'line', 'street'] as const;
export type XplanKind = (typeof XPLAN_KINDS)[number];

const TYPES: Record<XplanKind, string> = {
  scope: 'xplan:BP_Plan',
  zone: 'xplan:BP_BaugebietsTeilFlaeche',
  buildable: 'xplan:BP_UeberbaubareGrundstuecksFlaeche',
  boundary: 'xplan:BP_BauGrenze',
  line: 'xplan:BP_BauLinie',
  street: 'xplan:BP_StrassenbegrenzungsLinie',
};

export type XplanZoneValues = Omit<BplanZone, 'id' | 'origin' | 'confirmed'>;

export interface XplanGeometry {
  type: 'Polygon' | 'MultiPolygon' | 'LineString' | 'MultiLineString';
  coordinates: unknown;
}

export interface XplanFeature {
  kind: XplanKind;
  /** Plan, zu dem das Objekt gehört (Name laut Dienst) */
  plan: string;
  geometry: XplanGeometry;
  /** nur bei zone: Festsetzungen der Nutzungsschablone */
  zone?: XplanZoneValues;
}

export interface XplanResult {
  service: { id: string; name: string } | null;
  /** Pläne im Umkreis, die in Kraft sind */
  plans: string[];
  features: XplanFeature[];
}

const str = (p: Props, k: string): string => (typeof p[k] === 'string' ? (p[k] as string).trim() : typeof p[k] === 'number' ? String(p[k]) : '');
const num = (p: Props, k: string): number | undefined => {
  const v = Number(str(p, k).replace(',', '.'));
  return str(p, k) !== '' && Number.isFinite(v) && v >= 0 ? v : undefined;
};
const within = (at: LonLat, b: Bounds): boolean => at[0] >= b[0] && at[0] <= b[2] && at[1] >= b[1] && at[1] <= b[3];

export const serviceAt = (at: LonLat, services: readonly XplanService[] = XPLAN_SERVICES): XplanService | null =>
  services.find((s) => within(at, s.bounds) && !s.exclude?.some((b) => within(at, b))) ?? null;

/** besondereArtDerBaulNutzung (XPlanung-Codeliste) → Kürzel der BauNVO */
const LAND_USE: Record<string, BplanLandUse> = {
  '1000': 'WS', '1100': 'WR', '1200': 'WA', '1300': 'WB', '1400': 'MD', '1450': 'MDW', '1500': 'MI', '1550': 'MU', '1600': 'MK',
  '1700': 'GE', '1800': 'GI', '2000': 'SO', '2100': 'SO', '3000': 'SO', '4000': 'SO',
};
/** allgemeine Art, wenn die besondere fehlt: nur Sondergebiet ist eindeutig */
const BUILDING_MODE: Record<string, BplanBuildingMode> = { '1000': 'open', '2000': 'closed', '3000': 'deviating' };

/** Festsetzungen einer Baugebietsteilfläche (nur Felder, die der Plan belegt) */
export function zoneValues(p: Props): XplanZoneValues {
  const lu = LAND_USE[str(p, 'besondereArtDerBaulNutzung')] ?? (str(p, 'allgArtDerBaulNutzung') === '4000' ? 'SO' : undefined);
  const z: XplanZoneValues = { name: '' };
  if (lu && (BPLAN_LAND_USES as readonly string[]).includes(lu)) z.landUse = lu;
  const grz = num(p, 'GRZ') ?? num(p, 'GRZmax');
  const gfz = num(p, 'GFZ') ?? num(p, 'GFZmax');
  if (grz !== undefined && grz <= 1) z.grz = grz;
  if (gfz !== undefined && gfz <= 10) z.gfz = gfz;
  const gr = num(p, 'GR') ?? num(p, 'GRmax');
  const gf = num(p, 'GF') ?? num(p, 'GFmax');
  if (gr !== undefined) z.gr = gr;
  if (gf !== undefined) z.gf = gf;
  const bmz = num(p, 'BMZ') ?? num(p, 'BMZmax');
  if (bmz !== undefined && bmz <= 20) z.bmz = bmz;
  const zz = num(p, 'ZZ');
  const zmax = num(p, 'Z') ?? num(p, 'Zmax');
  const zmin = num(p, 'Zmin');
  if (zz !== undefined) Object.assign(z, { storeys: zz, storeysKind: 'mandatory' });
  else if (zmax !== undefined && zmin !== undefined && zmin < zmax) Object.assign(z, { storeys: zmax, storeysMin: zmin, storeysKind: 'range' });
  else if (zmax !== undefined) Object.assign(z, { storeys: zmax, storeysKind: 'max' });
  const bw = BUILDING_MODE[str(p, 'bauweise')];
  if (bw) z.buildingMode = bw;
  const label = str(p, 'aufschrift') || str(p, 'gliederung1');
  z.name = (label && z.landUse && label.startsWith(z.landUse) ? label : [z.landUse, label].filter(Boolean).join(' ')).slice(0, 40) || 'Baugebiet';
  return z;
}

/** Planname lesbar: Sachsen-Anhalt schreibt „Titel_<Gemeindeschlüssel>_<Nummer>“ mit Unterstrichen */
export function planLabel(raw: string): string {
  const m = /^(.*?)_(\d{12})_(.+)$/.exec(raw);
  const out = m ? `${m[1]!.replace(/_/g, ' ')} (${m[3]!.replace(/_/g, ' ')})` : raw.includes(' ') ? raw : raw.replace(/_/g, ' ');
  return out.replace(/\s+/g, ' ').trim();
}

/** in Kraft (4000) oder teilweise untergegangen (4500); ohne Angabe gilt der Plan als in Kraft */
const inForce = (p: Props): boolean => {
  const v = str(p, 'xpRechtsstand') || str(p, 'rechtsstand');
  return !v || v === '4000' || v === '4500' || /^InKraft|TeilweiseUntergegangen/i.test(v);
};

const roundCoords = (c: unknown): unknown => (Array.isArray(c) ? (typeof c[0] === 'number' ? c.slice(0, 2).map((v) => Math.round((v as number) * 1e7) / 1e7) : c.map(roundCoords)) : c);

const GEOMS = new Set(['Polygon', 'MultiPolygon', 'LineString', 'MultiLineString']);

/* Zwischenspeicher: Pläne ändern sich selten; je Dienst und Rechteck einen Tag */
const CACHE_TTL_MS = 24 * 3600 * 1000;
const CACHE_MAX = 500;
const cache = new Map<string, { at: number; v: XplanResult }>();
export const clearXplanCache = (): void => cache.clear();

/**
 * Festsetzungen im Umkreis (Rechteck ± radiusM) des Punkts. Ohne Dienst an dieser Stelle: leeres Ergebnis mit service null.
 * Einzelne Objektarten, die der Dienst nicht beantwortet, fehlen; scheitern alle, wirft die Funktion.
 */
export async function xplanFeaturesNear(at: LonLat, opts: { radiusM?: number; fetch?: Fetch; timeoutMs?: number; services?: readonly XplanService[] } = {}): Promise<XplanResult> {
  const svc = serviceAt(at, opts.services);
  if (!svc) return { service: null, plans: [], features: [] };
  const r = opts.radiusM ?? 250;
  const dLat = r / 110_574;
  const dLon = r / (111_320 * Math.cos((at[1] * Math.PI) / 180));
  const key = `${svc.id}:${at[0].toFixed(4)},${at[1].toFixed(4)}:${r}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.v;
  const fetch = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const bbox = `${at[1] - dLat},${at[0] - dLon},${at[1] + dLat},${at[0] + dLon},urn:ogc:def:crs:EPSG::4326`;
  const answers = await Promise.allSettled(
    XPLAN_KINDS.map(async (kind) => {
      const url = `${svc.url}?service=WFS&version=2.0.0&request=GetFeature&typeNames=${TYPES[kind]}&count=${kind === 'scope' ? 40 : 600}&srsName=EPSG:4326&outputFormat=${encodeURIComponent('application/geo+json')}&bbox=${bbox}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`xplan service answered ${res.status}`);
      const j = (await res.json()) as { features?: { properties?: Props; geometry?: { type?: string; coordinates?: unknown } | null }[] };
      return { kind, features: j.features ?? [] };
    }),
  );
  if (answers.every((a) => a.status === 'rejected')) throw (answers[0] as PromiseRejectedResult).reason;
  const out: XplanFeature[] = [];
  const plans = new Set<string>();
  for (const a of answers) {
    if (a.status !== 'fulfilled') continue;
    for (const f of a.value.features) {
      const p = f.properties ?? {};
      const g = f.geometry;
      if (!g || !GEOMS.has(g.type ?? '') || !inForce(p)) continue;
      const plan = planLabel(str(p, 'xpPlanName') || str(p, 'name')).slice(0, 120);
      if (a.value.kind === 'scope') plans.add(plan);
      out.push({ kind: a.value.kind, plan, geometry: { type: g.type as XplanGeometry['type'], coordinates: roundCoords(g.coordinates) }, ...(a.value.kind === 'zone' ? { zone: zoneValues(p) } : {}) });
    }
  }
  const v: XplanResult = { service: { id: svc.id, name: svc.name }, plans: [...plans], features: out };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: Date.now(), v });
  return v;
}
