// Zeichnerische Festsetzungen aus XPlanung (Dok. 121 §3.1): wo eine Gemeinde ihre Bebauungspläne als XPlanGML veröffentlicht,
// liefert der vereinfachte Dienst („XPlanSyn“, WFS 2.0, GeoJSON) Baugrenzen, Baulinien, überbaubare Flächen und Baugebiete samt
// GRZ/GFZ/Vollgeschossen als Geometrie – amtlich, lagerichtig, ohne Einpassen und ohne KI. Geprüft am 14.12.2026: Sachsen-Anhalt
// (landesweit), Schleswig-Holstein, Bremen, Hamburg (DiPlanung), Freiburg; dazu die DiPlanung-Plattform je Land (heute wenige
// Pläne in Bayern, Brandenburg/Potsdam, Niedersachsen/Salzgitter – wächst mit den Gemeinden). Gesendet wird nur ein Rechteck um
// das Grundstück.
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

/** DiPlanung-Plattform (Bund/Länder): je Land ein eigener Dienst unter <kürzel>.xplan.diplanung.de, gleiche Schnittstelle */
const diplan = (id: string, land: string, bounds: Bounds, exclude?: Bounds[]): XplanService => ({
  id: `dp-${id}`,
  name: `DiPlanung ${land}`,
  url: `https://${id}.xplan.diplanung.de/xplansyn-wfs/services/xplansynwfs`,
  bounds,
  ...(exclude ? { exclude } : {}),
});
const HH: Bounds = [9.7, 53.38, 10.35, 53.75];
const HB: Bounds = [8.48, 53.01, 8.99, 53.23];
const BE: Bounds = [13.08, 52.33, 13.77, 52.68];

/**
 * An einem Ort können mehrere Dienste zuständig sein (Rechtecke der Länder überlappen, Land und Stadt); gefragt werden alle,
 * Dienste ohne Plan im Rechteck kosten nur eine Abfrage. Für Sachsen-Anhalt, Schleswig-Holstein und Bremen führt DiPlanung
 * (Stand 14.12.2026) nichts – dort gilt der eigene Landesdienst.
 */
export const XPLAN_SERVICES: readonly XplanService[] = [
  { id: 'st', name: 'XPlanung Sachsen-Anhalt', url: 'https://xplan2.geodatenportal.sachsen-anhalt.de/xplansyn-wfs/services/xplansynwfs', bounds: [10.56, 50.93, 13.19, 53.05] },
  { id: 'sh', name: 'XPlanungsplattform Schleswig-Holstein', url: 'https://sh.xplanboxcloud.dataport.de/xplansyn-wfs/services/xplansynwfs', bounds: [7.87, 53.36, 11.32, 55.06], exclude: [HH] },
  { id: 'hb', name: 'XPlanungsplattform Bremen', url: 'https://hb.xplanboxcloud.dataport.de/xplansyn-wfs/services/xplansynwfs', bounds: HB },
  // Hamburg: rund 3.000 Pläne, 41.000 Baugrenzen (der frühere Dienst hh.xplanungsplattform.de antwortet nicht mehr)
  { id: 'hh', name: 'XPlanung Hamburg (DiPlanung)', url: 'https://hh.xplan.diplanung.de/xplansyn-wfs/services/xplansynwfs', bounds: HH },
  // Freiburg: 667 Pläne; der Pfad heißt hier xplan-services-wfs-syn
  { id: 'fr', name: 'XPlanung Freiburg', url: 'https://xplanung.freiburg.de/xplan-services-wfs-syn/services/xplansynwfs', bounds: [7.66, 47.9, 7.93, 48.07] },
  diplan('by', 'Bayern', [8.97, 47.27, 13.84, 50.57]),
  diplan('bb', 'Brandenburg', [11.26, 51.36, 14.77, 53.56], [BE]),
  diplan('ni', 'Niedersachsen', [6.65, 51.29, 11.6, 53.9], [HB, HH]),
  diplan('be', 'Berlin', BE),
  diplan('sn', 'Sachsen', [11.87, 50.17, 15.04, 51.69]),
  diplan('th', 'Thüringen', [9.87, 50.2, 12.66, 51.65]),
  diplan('mv', 'Mecklenburg-Vorpommern', [10.59, 53.11, 14.42, 54.69]),
  diplan('he', 'Hessen', [7.77, 49.39, 10.24, 51.66]),
  diplan('rp', 'Rheinland-Pfalz', [6.11, 48.97, 8.51, 50.94]),
  diplan('sl', 'Saarland', [6.35, 49.11, 7.41, 49.64]),
  diplan('nw', 'Nordrhein-Westfalen', [5.86, 50.32, 9.46, 52.53]),
  diplan('bw', 'Baden-Württemberg', [7.51, 47.53, 10.5, 49.79]),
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

export const servicesAt = (at: LonLat, services: readonly XplanService[] = XPLAN_SERVICES): XplanService[] =>
  services.filter((s) => within(at, s.bounds) && !s.exclude?.some((b) => within(at, b)));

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

/**
 * gültig: Satzung beschlossen (3000 – so führt Hamburg seine festgestellten Pläne), in Kraft (4000) oder teilweise untergegangen
 * (4500); ohne Angabe gilt der Plan als gültig. Entwürfe, untergegangene und aufgehobene Pläne bleiben weg.
 */
const inForce = (p: Props): boolean => {
  const v = str(p, 'rechtsstand') || str(p, 'xpRechtsstand');
  // Klartext je Dienst verschieden geschrieben („InKraftGetreten“, „In Kraft getreten“)
  return !v || v === '3000' || v === '4000' || v === '4500' || /^(satzung|inkraft|teilweiseuntergegangen)/i.test(v.replace(/[\s-]/g, ''));
};

const roundCoords = (c: unknown): unknown => (Array.isArray(c) ? (typeof c[0] === 'number' ? c.slice(0, 2).map((v) => Math.round((v as number) * 1e7) / 1e7) : c.map(roundCoords)) : c);

const GEOMS = new Set(['Polygon', 'MultiPolygon', 'LineString', 'MultiLineString']);

/* Zwischenspeicher: Pläne ändern sich selten; je Dienst und Rechteck einen Tag */
const CACHE_TTL_MS = 24 * 3600 * 1000;
const CACHE_MAX = 500;
const cache = new Map<string, { at: number; v: XplanResult }>();
export const clearXplanCache = (): void => cache.clear();

/** GeoJSON tolerant lesen: einzelne Dienste schreiben Steuerzeichen in Texte */
const parseGeoJson = (t: string): { features?: { properties?: Props; geometry?: { type?: string; coordinates?: unknown } | null }[] } => {
  try {
    return JSON.parse(t);
  } catch {
    return JSON.parse(t.replace(/[\u0000-\u001f]/g, ' '));
  }
};

/**
 * Festsetzungen im Umkreis (Rechteck ± radiusM) des Punkts. Je zuständigem Dienst zuerst die Geltungsbereiche; nur wo ein Plan
 * im Rechteck liegt, folgen die übrigen Objektarten. Ohne Dienst an dieser Stelle: leeres Ergebnis mit service null.
 * Antwortet keiner der Dienste, wirft die Funktion.
 */
export async function xplanFeaturesNear(at: LonLat, opts: { radiusM?: number; fetch?: Fetch; timeoutMs?: number; services?: readonly XplanService[] } = {}): Promise<XplanResult> {
  const list = servicesAt(at, opts.services);
  if (!list.length) return { service: null, plans: [], features: [] };
  const r = opts.radiusM ?? 250;
  const dLat = r / 110_574;
  const dLon = r / (111_320 * Math.cos((at[1] * Math.PI) / 180));
  const key = `${list.map((s) => s.id).join('+')}:${at[0].toFixed(4)},${at[1].toFixed(4)}:${r}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.v;
  const fetch = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const bbox = `${at[1] - dLat},${at[0] - dLon},${at[1] + dLat},${at[0] + dLon},urn:ogc:def:crs:EPSG::4326`;
  const get = async (svc: XplanService, kind: XplanKind) => {
    const url = `${svc.url}?service=WFS&version=2.0.0&request=GetFeature&typeNames=${TYPES[kind]}&count=${kind === 'scope' ? 40 : 600}&srsName=EPSG:4326&outputFormat=${encodeURIComponent('application/geo+json')}&bbox=${bbox}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`xplan service answered ${res.status}`);
    return { kind, features: parseGeoJson(await res.text()).features ?? [] };
  };
  const perService = await Promise.allSettled(
    list.map(async (svc) => {
      const scope = await get(svc, 'scope');
      if (!scope.features.length) return { svc, answers: [] as PromiseSettledResult<Awaited<ReturnType<typeof get>>>[] };
      const rest = await Promise.allSettled(XPLAN_KINDS.filter((k) => k !== 'scope').map((k) => get(svc, k)));
      return { svc, answers: [{ status: 'fulfilled' as const, value: scope }, ...rest] };
    }),
  );
  if (perService.every((a) => a.status === 'rejected')) throw (perService[0] as PromiseRejectedResult).reason;
  const out: XplanFeature[] = [];
  const plans = new Set<string>();
  const used: XplanService[] = [];
  for (const ps of perService) {
    if (ps.status !== 'fulfilled') continue;
    const before = out.length;
    for (const a of ps.value.answers) {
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
    if (out.length > before) used.push(ps.value.svc);
  }
  const v: XplanResult = { service: used.length ? { id: used.map((s) => s.id).join('+'), name: used.map((s) => s.name).join(', ') } : null, plans: [...plans], features: out };
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, { at: Date.now(), v });
  return v;
}
