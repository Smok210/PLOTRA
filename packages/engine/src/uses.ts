import { blockOutline, footprintOutline, roofVolumeOutline, stackOps, stackParts, type StackOp } from './stack.js';
import type { Building } from './types.js';
import type { V } from './geometry.js';
import { polygonArea } from './geometry.js';
/**
 * Nutzungskatalog (Dok. 121 §4, §14.1): Nutzung je Geschoss als Profil mit Farbe, Geschosshöhen, NUF/BGF, Leitgröße und
 * Stellplatz-Richtwert. IDs englisch wie die vorhandenen Nutzungen des Projekts ('apartments', 'commercial', 'other');
 * eigene Nutzungen der Projekte (ProjectInfoDialog) haben kein Profil (useOf → null) und behalten das heutige Verhalten.
 *
 * Tiefe: 'plans' = Wohnungen/Grundrisse (heute nur Wohnen), 'massing' = Baukörper mit Kennzahlen. Hotel, Wohnheim und Büro
 * bekommen Grundrisse in N1–N3 und stehen bis dahin auf 'massing'.
 *
 * Leitgrößen und Stellplatzwerte sind Richtwerte (Dok. 121 §2, §14.1) – Vorgaben, die der Nutzer ändern kann.
 */

export type UseId =
  | 'apartments'
  | 'hotel'
  | 'student'
  | 'office'
  | 'retail'
  | 'gastro'
  | 'datacenter'
  | 'logistics'
  | 'production'
  | 'parking'
  | 'civic'
  | 'house'
  | 'technical'
  | 'commercial';

export type UseFamily = 'wohnen' | 'beherbergung' | 'buero' | 'handel' | 'halle' | 'sonstige';

/** Kennzahl, die aus der Nutzfläche (NUF) einer Nutzung folgt */
export interface LeadMetric {
  id: string;
  /** Anzeigename (englisch, übersetzt im Web) */
  label: string;
  unit: 'COUNT' | 'M2' | 'MW';
  decimals: number;
}

export interface UseProfile {
  id: UseId;
  /** Anzeigename (englisch, i18n-Schlüssel im Web) */
  name: string;
  family: UseFamily;
  depth: 'plans' | 'massing';
  /** Farbschlüssel aus packages/marke (palette.gen.ts) */
  colorToken: string;
  floorHeight: { regular: number; ground: number };
  niaToGfa: number;
  /** Parameter der Leitgrößen (änderbar je Szenario) */
  params: Record<string, number>;
  leads: LeadMetric[];
  /** Leitgrößen aus NUF und BGF */
  compute: (nia: number, gfa: number, p: Record<string, number>, buildings: number) => Record<string, number>;
  /** Stellplatz-Richtwert (Bund, ohne Satzung): Plätze je Bezugsgröße */
  parking: { per: string; value: number } | null;
  /** BauNVO-Gebiete, in denen die Nutzung ungewöhnlich ist (Befund, keine Sperre) */
  unusualIn: string[];
}

const L = (id: string, label: string, unit: LeadMetric['unit'] = 'COUNT', decimals = 0): LeadMetric => ({ id, label, unit, decimals });

export const USES: Record<UseId, UseProfile> = {
  apartments: {
    id: 'apartments',
    name: 'Residential',
    family: 'wohnen',
    depth: 'plans',
    colorToken: 'useResidential',
    floorHeight: { regular: 3.0, ground: 3.0 },
    niaToGfa: 0.8,
    params: {},
    leads: [],
    compute: () => ({}),
    parking: null, // Wohnen: Stellplatzsatzung je Gemeinde (parkingDemand.ts)
    unusualIn: ['GI'],
  },
  hotel: {
    id: 'hotel',
    name: 'Hotel',
    family: 'beherbergung',
    depth: 'massing',
    colorToken: 'useHotel',
    floorHeight: { regular: 3.1, ground: 4.5 },
    niaToGfa: 0.78,
    params: { roomShare: 0.78, roomArea: 22, bedsPerRoom: 1.6 },
    leads: [L('rooms', 'Rooms'), L('beds', 'Beds')],
    compute: (nia, _g, p) => {
      const rooms = Math.floor((nia * p.roomShare!) / p.roomArea!);
      return { rooms, beds: Math.round(rooms * p.bedsPerRoom!) };
    },
    parking: { per: 'rooms', value: 0.3 },
    unusualIn: ['WR', 'GI'],
  },
  student: {
    id: 'student',
    name: 'Student housing / micro-apartments',
    family: 'beherbergung',
    depth: 'massing',
    colorToken: 'useStudent',
    floorHeight: { regular: 3.0, ground: 3.5 },
    niaToGfa: 0.78,
    params: { unitShare: 0.9, unitArea: 22 },
    leads: [L('apartments', 'Apartments')],
    compute: (nia, _g, p) => ({ apartments: Math.floor((nia * p.unitShare!) / p.unitArea!) }),
    parking: { per: 'apartments', value: 0.2 },
    unusualIn: ['GI'],
  },
  office: {
    id: 'office',
    name: 'Office',
    family: 'buero',
    depth: 'massing',
    colorToken: 'useOffice',
    floorHeight: { regular: 3.75, ground: 4.5 },
    niaToGfa: 0.75,
    params: { m2PerWorkplace: 12 },
    leads: [L('workplaces', 'Workplaces')],
    compute: (nia, _g, p) => ({ workplaces: Math.floor(nia / p.m2PerWorkplace!) }),
    parking: { per: 'm2NIA', value: 1 / 35 },
    unusualIn: ['WR'],
  },
  retail: {
    id: 'retail',
    name: 'Retail',
    family: 'handel',
    depth: 'massing',
    colorToken: 'useRetail',
    floorHeight: { regular: 4.5, ground: 4.5 },
    niaToGfa: 0.85,
    params: { salesShare: 0.75 },
    leads: [L('salesArea', 'Sales area', 'M2')],
    compute: (nia, _g, p) => ({ salesArea: nia * p.salesShare! }),
    parking: { per: 'salesArea', value: 1 / 40 },
    unusualIn: ['WR'],
  },
  gastro: {
    id: 'gastro',
    name: 'Restaurant',
    family: 'handel',
    depth: 'massing',
    colorToken: 'useGastro',
    floorHeight: { regular: 4.0, ground: 4.5 },
    niaToGfa: 0.85,
    params: { guestShare: 0.6, m2PerSeat: 1.5 },
    leads: [L('seats', 'Seats')],
    compute: (nia, _g, p) => ({ seats: Math.floor((nia * p.guestShare!) / p.m2PerSeat!) }),
    parking: { per: 'seats', value: 1 / 8 },
    unusualIn: ['WR'],
  },
  datacenter: {
    id: 'datacenter',
    name: 'Data center',
    family: 'halle',
    depth: 'massing',
    colorToken: 'useDatacenter',
    floorHeight: { regular: 6.0, ground: 6.0 },
    niaToGfa: 0.9,
    params: { whitespaceShare: 0.4, m2PerRack: 2.7, kwPerRack: 15 },
    leads: [L('racks', 'Racks'), L('itPower', 'IT power', 'MW', 1)],
    compute: (nia, _g, p) => {
      const racks = Math.floor((nia * p.whitespaceShare!) / p.m2PerRack!);
      return { racks, itPower: (racks * p.kwPerRack!) / 1000 };
    },
    parking: { per: 'm2NIA', value: 1 / 500 },
    unusualIn: ['WR', 'WA', 'MU', 'MI'],
  },
  logistics: {
    id: 'logistics',
    name: 'Logistics / warehouse',
    family: 'halle',
    depth: 'massing',
    colorToken: 'useLogistics',
    floorHeight: { regular: 12, ground: 12 },
    niaToGfa: 0.95,
    params: { m2PerDock: 750 },
    leads: [L('hallArea', 'Hall area', 'M2'), L('docks', 'Dock doors')],
    compute: (nia, _g, p) => ({ hallArea: nia, docks: Math.max(1, Math.round(nia / p.m2PerDock!)) }),
    parking: { per: 'm2NIA', value: 1 / 200 },
    unusualIn: ['WR', 'WA', 'MU', 'MI'],
  },
  production: {
    id: 'production',
    name: 'Production',
    family: 'halle',
    depth: 'massing',
    colorToken: 'useProduction',
    floorHeight: { regular: 8, ground: 8 },
    niaToGfa: 0.9,
    params: {},
    leads: [L('hallArea', 'Hall area', 'M2')],
    compute: (nia) => ({ hallArea: nia }),
    parking: { per: 'm2NIA', value: 1 / 100 },
    unusualIn: ['WR', 'WA', 'MU'],
  },
  parking: {
    id: 'parking',
    name: 'Parking garage',
    family: 'sonstige',
    depth: 'massing',
    colorToken: 'useParking',
    floorHeight: { regular: 2.9, ground: 3.2 },
    niaToGfa: 0.95,
    params: { m2PerSpot: 25 },
    leads: [L('spots', 'Parking spots')],
    compute: (_n, gfa, p) => ({ spots: Math.floor(gfa / p.m2PerSpot!) }),
    parking: null,
    unusualIn: ['WR'],
  },
  civic: {
    id: 'civic',
    name: 'Civic (daycare, school, care)',
    family: 'sonstige',
    depth: 'massing',
    colorToken: 'useCivic',
    floorHeight: { regular: 3.5, ground: 3.5 },
    niaToGfa: 0.75,
    params: { m2PerPlace: 8 },
    leads: [L('places', 'Places')],
    compute: (nia, _g, p) => ({ places: Math.floor(nia / p.m2PerPlace!) }),
    parking: { per: 'places', value: 1 / 10 },
    unusualIn: ['GI'],
  },
  house: {
    id: 'house',
    name: 'Single-family / terraced house',
    family: 'wohnen',
    depth: 'massing',
    colorToken: 'useHouse',
    floorHeight: { regular: 2.9, ground: 2.9 },
    niaToGfa: 0.8,
    params: {},
    leads: [L('houses', 'Houses')],
    compute: (_n, _g, _p, buildings) => ({ houses: buildings }),
    parking: { per: 'houses', value: 1 },
    unusualIn: ['GE', 'GI'],
  },
  technical: {
    id: 'technical',
    name: 'Technical',
    family: 'sonstige',
    depth: 'massing',
    colorToken: 'useTechnical',
    floorHeight: { regular: 3.5, ground: 3.5 },
    niaToGfa: 0.9,
    params: {},
    leads: [],
    compute: () => ({}),
    parking: null,
    unusualIn: [],
  },
  commercial: {
    id: 'commercial',
    name: 'Commercial',
    family: 'handel',
    depth: 'massing',
    colorToken: 'useRetail',
    floorHeight: { regular: 4.0, ground: 4.0 },
    niaToGfa: 0.85,
    params: { salesShare: 0.75 },
    leads: [L('salesArea', 'Sales area', 'M2')],
    compute: (nia, _g, p) => ({ salesArea: nia * p.salesShare! }),
    parking: { per: 'salesArea', value: 1 / 40 },
    unusualIn: ['WR'],
  },
};

/** Reihenfolge in Auswahllisten: Grundriss-Nutzungen zuerst, dann Baukörper-Nutzungen ('commercial' bleibt Bestand, nicht in der Liste) */
export const USE_ORDER: UseId[] = ['apartments', 'hotel', 'student', 'office', 'retail', 'gastro', 'datacenter', 'logistics', 'production', 'parking', 'civic', 'house', 'technical'];

/** Profil einer Nutzung; eigene Nutzungen des Projekts und 'other' → null */
export function useOf(id: string | undefined | null): UseProfile | null {
  return id && Object.prototype.hasOwnProperty.call(USES, id) ? USES[id as UseId] : null;
}

/**
 * Reifegrad der Grundrisse je Nutzung (Dok. 132 §7): 'plans' = fertige Grundrisse, 'partial' = Grundrisse vorhanden, aber noch nicht
 * vollständig (Ecken, EG, Staffel), 'massing' = Baukörper mit Kennzahlen und Nutzflächenschema. Eigene Nutzungen ohne Profil: null.
 */
export type UseMaturity = 'plans' | 'partial' | 'massing';
const MATURITY: Partial<Record<UseId, UseMaturity>> = { apartments: 'plans', office: 'partial', hotel: 'partial', student: 'partial' };
export function useMaturity(id: string | undefined | null): UseMaturity | null {
  const p = useOf(id);
  return p ? (MATURITY[p.id] ?? 'massing') : null;
}

/**
 * Gebäudetiefen, die eine Nutzung trägt (Dok. 132 §4, §6.2): Büro Zweibund 13,5 bis Open Space 18,9 m (± halbe Achse), Beherbergung
 * Mittelflurband 14–19 m; Wohnen und Kubatur-Nutzungen ohne Grenze (null)
 */
export function useDepthRange(id: string | undefined | null): [number, number] | null {
  const p = useOf(id);
  if (!p) return null;
  if (p.family === 'buero') return [12.8, 19.6];
  if (p.family === 'beherbergung') return [14, 19];
  return null;
}

/** typische Gebäudetiefe einer Nutzung für neue Häuser im Ensemble (Dok. 132 §6.2) */
export function useHouseDepth(id: string | undefined | null): number | null {
  const p = useOf(id);
  if (!p) return null;
  if (p.family === 'buero') return 18.9;
  if (p.family === 'beherbergung') return 15.5;
  if (p.family === 'handel' || p.id === 'civic') return 15;
  return null;
}

/**
 * Bekommt ein Geschoss dieser Nutzung Wohnungen (Teilung, Wohnungsmix, Grundrisse)? Heute nur Wohnen – und, wie bisher, jede
 * Nutzung ohne Profil (eigene Nutzungen, 'other'), damit Bestandsprojekte unverändert bleiben.
 */
export function hasDwellings(id: string | undefined | null): boolean {
  const u = useOf(id);
  return !u || u.id === 'apartments';
}

/** Leitgrößen einer Nutzung aus NUF/BGF (Parameter: Profil, überschrieben durch `override`) */
export function leadMetrics(id: string, nia: number, gfa: number, buildings = 1, override?: Record<string, number>): Record<string, number> {
  const u = useOf(id);
  if (!u) return {};
  return u.compute(nia, gfa, { ...u.params, ...(override ?? {}) }, buildings);
}

/** Stellplatz-Richtwert einer Nutzung aus ihren Leitgrößen (ohne Satzung; Wohnen → null, Satzung über parkingDemand) */
export function useParkingDemand(id: string, nia: number, leads: Record<string, number>): number | null {
  const u = useOf(id);
  if (!u?.parking) return null;
  const base = u.parking.per === 'm2NIA' ? nia : (leads[u.parking.per] ?? 0);
  return base * u.parking.value;
}

/** Geschoss eines Gebäudes mit Nutzung und Gewicht (Grundfläche des Abschnitts bzw. Stapelteils) */
export interface FloorUse {
  use: string;
  weight: number;
  blockIndex: number | null;
  floor: number;
}

type BuildingLike = {
  id: string;
  footprint: { type: string; polygon?: { x: number; y: number }[]; points?: { x: number; y: number }[]; width?: number };
  detailing: { type: string; blocks?: { centerline: { x: number; y: number }[]; widths?: number[]; numberOfFloors: number; floorFunctionIds?: string[] }[]; floors?: { functionId?: string }[]; height?: number; functionId?: string };
};

const len = (pts: { x: number; y: number }[]) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y) : 0), 0);

/**
 * Geschosse mit Nutzung (Dok. 121): detaillierte Gebäude je Abschnitt (Gewicht Mittellinie × Tiefe), einfache je Geschoss
 * (gleiches Gewicht), Volumen als ein Stapel. Ohne Angabe: EG Gewerbe, darüber Wohnen wie in der Engine.
 */
export function floorUsesOf(b: BuildingLike): FloorUse[] {
  const out = floorUsesFlat(b);
  // gestapelte Geschosse (aufgesetzte Volumen, Staffel, Rücksprung): Gewicht = Fläche des Stapelteils statt des Grundumrisses
  let st: ReturnType<typeof stackParts> = null;
  try {
    st = (b as { properties?: { stack?: unknown } }).properties?.stack ? stackParts(b as never) : null;
  } catch {
    st = null;
  }
  if (!st) return out;
  const areaAt = new Map<string, number>();
  for (const p of st.parts) for (let k = p.floorFrom; k <= p.floorTo; k++) areaAt.set(`${p.blockIndex}:${k}`, polygonArea(p.polygon));
  const base = new Map<string, number>();
  for (const p of st.parts) if (!p.modified) base.set(String(p.blockIndex), polygonArea(p.polygon));
  return out.map((f) => {
    const a = areaAt.get(`${f.blockIndex}:${f.floor}`);
    if (a === undefined) return f;
    // detailliert: Gewicht ist schon eine Fläche; einfach: Gewicht 1 je Regelgeschoss → Anteil an der Grundfläche
    if (f.blockIndex !== null) return { ...f, weight: a };
    const b0 = base.get('null') ?? a;
    return { ...f, weight: b0 > 0 ? a / b0 : 1 };
  });
}

function floorUsesFlat(b: BuildingLike): FloorUse[] {
  const d = b.detailing;
  const out: FloorUse[] = [];
  if (d.type === 'detailed' && d.blocks) {
    d.blocks.forEach((bl, i) => {
      const w = (bl.widths?.[0] ?? b.footprint.width ?? 13) * Math.max(1, len(bl.centerline));
      const ids = bl.floorFunctionIds ?? [];
      const last = ids[ids.length - 1];
      // wie adjustFloorFunctions: fehlende Geschosse wiederholen das letzte, über Gewerbe Wohnen
      const fill = (k: number) => (!last ? (k === 0 ? 'commercial' : 'apartments') : last === 'commercial' ? 'apartments' : last);
      for (let k = 0; k < bl.numberOfFloors; k++) out.push({ use: ids[k] ?? fill(k), weight: w, blockIndex: i, floor: k });
    });
    return out;
  }
  if (d.type === 'basic' && d.floors) {
    d.floors.forEach((f, k) => out.push({ use: f.functionId ?? 'apartments', weight: 1, blockIndex: null, floor: k }));
    return out;
  }
  const n = Math.max(1, Math.round((d.height ?? 3) / 3));
  for (let k = 0; k < n; k++) out.push({ use: d.functionId ?? 'apartments', weight: 1, blockIndex: null, floor: k });
  return out;
}

export interface UseRow {
  use: string;
  gfa: number;
  nia: number;
  floors: number;
  buildings: number;
  /** Leitgrößen der Nutzung (Zimmer, Arbeitsplätze, Racks …); Wohnen: units */
  leads: Record<string, number>;
  /** Stellplatz-Richtwert ohne Satzung; null = keine Angabe bzw. Wohnen (Satzung) */
  parking: number | null;
}

/**
 * Flächen und Leitgrößen je Nutzung: BGF/NUF eines Gebäudes werden nach dem Gewicht seiner Geschosse auf deren Nutzungen
 * verteilt (Summe = Gebäudewerte). Wohnungen (units) gehen an Wohnen.
 */
/**
 * Hochhaus über 60 m (MHHR 4.2.1): jedes Geschoss braucht zwei Sicherheitstreppenräume – bis 60 m genügt einer. Wert = Höhe der
 * obersten Fußbodenoberkante über dem Erdgeschoss, wenn ein Geschoss mit Nutzflächen weniger als zwei Treppenräume hat; sonst null.
 */
export function hochhaus60Gap(b: BuildingLike): number | null {
  const ms = (b.detailing as { meshDatas?: { properties?: { type?: string; floorIndex?: number }; mesh?: { positions: ArrayLike<number> } }[] }).meshDatas ?? [];
  const lvl = new Map<number, number>();
  for (const m of ms) {
    if (m.properties?.type !== 'GFA' || (m.properties.floorIndex ?? -1) < 0 || !m.mesh) continue;
    const p = m.mesh.positions;
    let z = Infinity;
    for (let i = 2; i < p.length; i += 3) z = Math.min(z, p[i]!);
    if (Number.isFinite(z)) lvl.set(m.properties.floorIndex!, Math.min(lvl.get(m.properties.floorIndex!) ?? Infinity, z));
  }
  if (lvl.size < 2) return null;
  const top = Math.max(...lvl.values()) - (lvl.get(0) ?? Math.min(...lvl.values()));
  if (top <= 60 + 1e-6) return null;
  const per = new Map<number, number>();
  for (const m of ms) if (m.properties?.type === 'staircase') per.set(m.properties.floorIndex ?? -1, (per.get(m.properties.floorIndex ?? -1) ?? 0) + 1);
  // Treppenräume als durchgehende Körper (floorIndex −1) gelten für alle Geschosse
  const all = per.get(-1) ?? 0;
  const upper = [...lvl.keys()].filter((f) => f > 0);
  return upper.some((f) => all + (per.get(f) ?? 0) < 2) ? top : null;
}

/** Treppenräume je Zimmergeschoss (kleinste Zahl über die Geschosse mit Gastzimmern; Kern-Meshes 'staircase' je Geschoss) */
function stairsPerRoomFloor(b: BuildingLike): number {
  const ms = (b.detailing as { meshDatas?: { properties?: { type?: string; unitTypeName?: string | null; floorIndex?: number } }[] }).meshDatas ?? [];
  const roomFloors = new Set(ms.filter((m) => m.properties?.type === 'room' && (m.properties.unitTypeName === 'Room' || m.properties.unitTypeName === 'Room-BF')).map((m) => m.properties!.floorIndex ?? -1));
  const per = new Map<number, number>();
  for (const m of ms) if (m.properties?.type === 'staircase') per.set(m.properties.floorIndex ?? -1, (per.get(m.properties.floorIndex ?? -1) ?? 0) + 1);
  if (!per.size) return 0;
  if (per.size === 1 && per.has(-1)) return per.get(-1)!;
  const counts = [...roomFloors].filter((f) => per.has(f)).map((f) => per.get(f)!);
  return counts.length ? Math.min(...counts) : Math.max(...per.values());
}

/** geplante Zimmer je Beherbergungsnutzung aus den Flächen des Grundrissgenerators (type 'room', Dok. 121 N1) */
export function plannedRooms(b: BuildingLike): Map<string, { rooms: number; bf: number; routeMax: number; stichMax: number }> {
  const out = new Map<string, { rooms: number; bf: number; routeMax: number; stichMax: number }>();
  const ms = (b.detailing as { meshDatas?: { properties?: { type?: string; unitTypeName?: string | null; useId?: string; escapeRoute?: number; deadEnd?: number } }[] }).meshDatas;
  for (const m of ms ?? []) {
    const p = m.properties;
    if (p?.type !== 'room' || !p.useId || (p.unitTypeName !== 'Room' && p.unitTypeName !== 'Room-BF')) continue;
    const r = out.get(p.useId) ?? { rooms: 0, bf: 0, routeMax: 0, stichMax: 0 };
    r.rooms += 1;
    if (p.unitTypeName === 'Room-BF') r.bf += 1;
    r.routeMax = Math.max(r.routeMax, p.escapeRoute ?? 0);
    r.stichMax = Math.max(r.stichMax, p.deadEnd ?? 0);
    out.set(p.useId, r);
  }
  return out;
}

export interface PlannedOffice {
  workplaces: number;
  /** Mieteinheiten (je Geschoss gezählt) und die größte (m² NUF) */
  units: number;
  unitMax: number;
  routeMax: number;
  /** Mieteinheiten ohne direkten Treppenraum (notwendiger Flur) */
  noCore: number;
  forms: string[];
  /** NUF der geplanten Büroräume (alle Geschosse) */
  nia: number;
}

/** geplante Büroflächen je Nutzung aus dem Zonenplan des Generators (type 'room', Dok. 121 N2) */
export function plannedOffice(b: BuildingLike): Map<string, PlannedOffice> {
  const out = new Map<string, PlannedOffice>();
  type P = { type?: string; unitTypeName?: string | null; useId?: string; escapeRoute?: number; workplaces?: number; officeForm?: string; noCore?: boolean; unitIndex?: number; floorIndex?: number; blockIndex?: number; netInternalArea?: number };
  const ms = (b.detailing as { meshDatas?: { properties?: P }[] }).meshDatas;
  const unitArea = new Map<string, number>();
  const unitNoCore = new Set<string>();
  for (const m of ms ?? []) {
    const p = m.properties;
    if (p?.type !== 'room' || !p.useId || (p.unitTypeName !== 'Work' && p.unitTypeName !== 'Middle' && p.unitTypeName !== 'Corridor')) continue;
    // nur Büro: Gemeinbedarf nutzt den Zonenplan nur als Schema (N6), ohne Mieteinheiten und Arbeitsplätze
    if (useOf(p.useId)?.family !== 'buero') continue;
    const r = out.get(p.useId) ?? { workplaces: 0, units: 0, unitMax: 0, routeMax: 0, noCore: 0, forms: [], nia: 0 };
    r.workplaces += p.workplaces ?? 0;
    r.nia += p.netInternalArea ?? 0;
    r.routeMax = Math.max(r.routeMax, p.escapeRoute ?? 0);
    if (p.officeForm && !r.forms.includes(p.officeForm)) r.forms.push(p.officeForm);
    const key = `${p.useId}|${p.blockIndex}|${p.floorIndex}|${p.unitIndex}`;
    unitArea.set(key, (unitArea.get(key) ?? 0) + (p.netInternalArea ?? 0));
    if (p.noCore) unitNoCore.add(key);
    out.set(p.useId, r);
  }
  for (const [key, a] of unitArea) {
    const r = out.get(key.split('|')[0]!)!;
    r.units += 1;
    r.unitMax = Math.max(r.unitMax, a);
    if (unitNoCore.has(key)) r.noCore += 1;
  }
  for (const r of out.values()) r.workplaces = Math.floor(r.workplaces + 1e-6);
  return out;
}

/** Leitgrößen einer Beherbergungsnutzung aus geplanten Zimmern statt aus der Fläche */
function lodgingLeads(use: string, rooms: number, params?: Record<string, number>): Record<string, number> | null {
  const p = useOf(use);
  if (!p || p.family !== 'beherbergung' || rooms <= 0) return null;
  const q = { ...p.params, ...(params ?? {}) };
  if (p.id === 'hotel') return { rooms, beds: Math.round(rooms * (q.bedsPerRoom ?? 1.6)) };
  return { apartments: rooms };
}

export function useRows(list: { building: BuildingLike; gfa: number; nia: number; units?: number }[], params?: Record<string, Record<string, number>>): UseRow[] {
  const rows = new Map<string, UseRow & { ids: Set<string> }>();
  const planned = new Map<string, number>();
  const plannedWp = new Map<string, number>();
  for (const { building: b, gfa, nia, units } of list) {
    for (const [u, r] of plannedRooms(b)) planned.set(u, (planned.get(u) ?? 0) + r.rooms);
    for (const [u, r] of plannedOffice(b)) plannedWp.set(u, (plannedWp.get(u) ?? 0) + r.workplaces);
    const fl = floorUsesOf(b);
    const sum = fl.reduce((a, f) => a + f.weight, 0);
    if (sum <= 0 || gfa <= 0) continue;
    for (const f of fl) {
      let r = rows.get(f.use);
      if (!r) rows.set(f.use, (r = { use: f.use, gfa: 0, nia: 0, floors: 0, buildings: 0, leads: {}, parking: null, ids: new Set() }));
      r.gfa += (gfa * f.weight) / sum;
      r.nia += (nia * f.weight) / sum;
      r.floors += 1;
      if (!r.ids.has(b.id)) {
        r.ids.add(b.id);
        r.buildings += 1;
      }
    }
    if (units) {
      const r = rows.get('apartments');
      if (r) r.leads.units = (r.leads.units ?? 0) + units;
    }
  }
  const out: UseRow[] = [];
  for (const r of rows.values()) {
    let leads =
      lodgingLeads(r.use, planned.get(r.use) ?? 0, params?.[r.use]) ?? (useOf(r.use) && r.use !== 'apartments' ? leadMetrics(r.use, r.nia, r.gfa, r.buildings, params?.[r.use]) : r.leads);
    // Büro (N2): Arbeitsplätze aus den Arbeitszonen des Zonenplans
    if (plannedWp.get(r.use)) leads = { ...leads, workplaces: plannedWp.get(r.use)! };
    out.push({ use: r.use, gfa: r.gfa, nia: r.nia, floors: r.floors, buildings: r.buildings, leads, parking: useParkingDemand(r.use, r.nia, leads) });
  }
  return out.sort((a, b) => b.gfa - a.gfa);
}

/**
 * Stellplatz-Richtwert der Nicht-Wohnnutzungen eines Plans (Dok. 121 §14.1): Geschossfläche je Nutzung aus den Abschnitten
 * (Mittellinie × Tiefe), NUF nach dem Profil, Leitgröße und Richtwert der Nutzung. Wohnen und das Laden-EG der Wohnhäuser
 * bleiben bei der Satzung bzw. Quote (wie vor Dok. 121); nur detaillierte Gebäude (einfache haben keine Fläche je Geschoss).
 */
export function nonResidentialParking(buildings: BuildingLike[], params?: Record<string, Record<string, number>>): { spots: number; byUse: Record<string, number> } {
  const area = new Map<string, { gfa: number; ids: Set<string> }>();
  const planned = new Map<string, number>();
  for (const b of buildings) for (const [u, r] of plannedRooms(b)) planned.set(u, (planned.get(u) ?? 0) + r.rooms);
  // Büro (unabhängige Prüfung 15.12.2026): NUF aus dem geplanten Zonenplan statt der Schätzung über das Profil
  const plannedNia = new Map<string, number>();
  for (const b of buildings) for (const [u, r] of plannedOffice(b)) plannedNia.set(u, (plannedNia.get(u) ?? 0) + r.nia);
  for (const b of buildings)
    for (const f of floorUsesOf(b)) {
      // Wohnen: Satzung bzw. Quote; Laden-EG der Wohnhäuser ('commercial') war schon immer im Wohnungsbedarf enthalten
      if (f.use === 'apartments' || f.use === 'commercial' || f.blockIndex === null) continue;
      const r = area.get(f.use) ?? { gfa: 0, ids: new Set<string>() };
      r.gfa += f.weight;
      r.ids.add(b.id);
      area.set(f.use, r);
    }
  const byUse: Record<string, number> = {};
  let spots = 0;
  for (const [use, r] of area) {
    const prof = useOf(use);
    if (!prof?.parking) continue;
    const nia = plannedNia.get(use) || r.gfa * prof.niaToGfa;
    const leads = lodgingLeads(use, planned.get(use) ?? 0, params?.[use]) ?? leadMetrics(use, nia, r.gfa, r.ids.size, params?.[use]);
    const n = useParkingDemand(use, nia, leads) ?? 0;
    if (n > 0) {
      byUse[use] = n;
      spots += n;
    }
  }
  return { spots: Math.ceil(spots), byUse };
}

/** alle Geschoss-Nutzungen eines Abschnitts (fehlende wie adjustFloorFunctions: letztes wiederholen, über Gewerbe Wohnen) */
export function fullUseIds(ids: readonly string[] | undefined, n: number): string[] {
  const out: string[] = [];
  const last = ids?.length ? ids[ids.length - 1]! : undefined;
  for (let k = 0; k < Math.max(1, n); k++) out.push(ids?.[k] ?? (!last ? (k === 0 ? 'commercial' : 'apartments') : last === 'commercial' ? 'apartments' : last));
  return out;
}

/** Dachumriss eines Abschnitts (bzw. des Gebäudes) in lokalen Koordinaten und Höhe seiner Oberkante */
export function roofOf(b: Building, blockIndex: number | null): { polygon: V[]; z: number } | null {
  const st = stackParts(b);
  const d = b.detailing;
  const bi = d.type === 'detailed' ? (blockIndex ?? 0) : null;
  if (st) {
    const ps = st.parts.filter((p) => p.blockIndex === bi);
    const top = ps.reduce((m, p) => (p.floorTo > (m?.floorTo ?? -1) ? p : m), undefined as (typeof ps)[number] | undefined);
    if (top) return { polygon: top.polygon, z: top.z1 };
  }
  if (d.type === 'detailed') {
    const bl = d.blocks[bi ?? 0];
    if (!bl) return null;
    const width = b.footprint.type === 'polyline' ? b.footprint.width : 13;
    const top = (bl.zOffset ?? 0) + bl.firstFloorHeight + Math.max(0, bl.numberOfFloors - 1) * bl.floorHeight;
    return { polygon: blockOutline(bl, width), z: top };
  }
  const poly = footprintOutline(b.footprint);
  if (poly.length < 3) return null;
  const z = d.type === 'basic' ? d.floors.reduce((s2, f) => s2 + f.height, 0) : d.height;
  return { polygon: poly, z };
}

export type RoofVolumeResult = { ok: true; floorFrom: number; floorTo: number } | { ok: false; reason: 'outside' | 'volume' | 'tooHigh' };

/**
 * Aufgesetztes Volumen (Dok. 121 §14.4): `floors` neue Geschosse mit Nutzung `use` und dem gezeichneten Umriss (lokale Koordinaten,
 * auf das Dach zugeschnitten) auf den Abschnitt `blockIndex`. Gespeichert als Stapel-Operation `polygon` (mit Abschnittsbezug)
 * plus Geschosse mit Nutzung; ein vorhandenes Staffelgeschoss bleibt, wo es war. Ändert `b`.
 */
export function applyRoofVolume(b: Building, blockIndex: number | null, drawn: readonly V[], floors: number, use: string): RoofVolumeResult {
  const d = b.detailing;
  if (d.type === 'volume') return { ok: false, reason: 'volume' };
  const roof = roofOf(b, blockIndex);
  const outline = roof ? roofVolumeOutline(drawn, roof.polygon) : null;
  if (!outline) return { ok: false, reason: 'outside' };
  const n = Math.max(1, Math.min(20, Math.round(floors)));
  const ops: StackOp[] = stackOps(b).map((o) => (o.type === 'staffel' ? { ...o, floors: o.floors + n } : o));
  let from: number;
  if (d.type === 'detailed') {
    const bi = blockIndex ?? 0;
    const bl = d.blocks[bi];
    if (!bl) return { ok: false, reason: 'outside' };
    if (bl.numberOfFloors + n > 40) return { ok: false, reason: 'tooHigh' };
    from = bl.numberOfFloors;
    bl.floorFunctionIds = [...fullUseIds(bl.floorFunctionIds, bl.numberOfFloors), ...Array.from({ length: n }, () => use)];
    bl.numberOfFloors += n;
    ops.push({ type: 'polygon', fromFloor: from, toFloor: from + n - 1, polygon: outline, block: bi });
  } else {
    if (d.floors.length + n > 40) return { ok: false, reason: 'tooHigh' };
    from = d.floors.length;
    const h = useOf(use)?.floorHeight.regular ?? d.floors[d.floors.length - 1]?.height ?? 3;
    d.floors = [...d.floors, ...Array.from({ length: n }, () => ({ height: h, functionId: use }))];
    ops.push({ type: 'polygon', fromFloor: from, toFloor: from + n - 1, polygon: outline });
  }
  (b.properties as unknown as Record<string, unknown>).stack = ops;
  return { ok: true, floorFrom: from, floorTo: from + n - 1 };
}

export interface LodgingFinding {
  buildingId: string;
  use: string;
  kind: 'bf' | 'stich' | 'route' | 'stairs' | 'hh60';
  /** Ist-Wert (Anteil bzw. Meter bzw. Gastbetten) und Grenze */
  value: number;
  limit: number;
}

/**
 * Befunde Beherbergung (Dok. 121 §2.1, §15 N1): BF-Anteil ≥ 10 %, Stichflur ≤ 15 m, Rettungsweg ≤ 35 m (MBeVO § 6),
 * Hotel über 60 Gastbetten mit nur einem Treppenraum je Abschnitt (zweiter baulicher Rettungsweg nötig).
 */
export function lodgingFindings(buildings: BuildingLike[]): LodgingFinding[] {
  const out: LodgingFinding[] = [];
  for (const b of buildings) {
    for (const [use, r] of plannedRooms(b)) {
      if (r.rooms > 0 && r.bf / r.rooms < LODGING_BF_SHARE - 1e-9) out.push({ buildingId: b.id, use, kind: 'bf', value: r.bf / r.rooms, limit: LODGING_BF_SHARE });
      if (r.stichMax > 15 + 1e-6) out.push({ buildingId: b.id, use, kind: 'stich', value: r.stichMax, limit: 15 });
      if (r.routeMax > 35 + 1e-6) out.push({ buildingId: b.id, use, kind: 'route', value: r.routeMax, limit: 35 });
      if (use === 'hotel') {
        const beds = lodgingLeads(use, r.rooms)?.beds ?? 0;
        // über 60 Gastbetten zwei bauliche Rettungswege (MBeVO § 6 i. V. m. MBO § 33): je Zimmergeschoss mindestens zwei Treppenräume
        // (Stichflure ≤ 15 m prüft 'stich'); bisher schlug schon jeder Stichflur an, auch bei Ring und Riegel mit mehreren Kernen
        if (beds > 60 && stairsPerRoomFloor(b) < 2) out.push({ buildingId: b.id, use, kind: 'stairs', value: beds, limit: 60 });
      }
      const h60 = hochhaus60Gap(b);
      if (h60 !== null) out.push({ buildingId: b.id, use, kind: 'hh60', value: h60, limit: 60 });
    }
  }
  return out;
}

const LODGING_BF_SHARE = 0.1;

export interface OfficeFinding {
  buildingId: string;
  use: string;
  kind: 'route' | 'corridor' | 'hh60';
  value: number;
  limit: number;
}

/** Befunde Büro (Dok. 121 §2.3, §15 N2): Rettungsweg ≤ 35 m; Mieteinheiten ohne Treppenraum brauchen einen notwendigen Flur */
export function officeFindings(buildings: BuildingLike[]): OfficeFinding[] {
  const out: OfficeFinding[] = [];
  for (const b of buildings)
    for (const [use, r] of plannedOffice(b)) {
      if (r.routeMax > 35 + 1e-6) out.push({ buildingId: b.id, use, kind: 'route', value: r.routeMax, limit: 35 });
      if (r.noCore > 0) out.push({ buildingId: b.id, use, kind: 'corridor', value: r.noCore, limit: 0 });
      const h60 = hochhaus60Gap(b);
      if (h60 !== null) out.push({ buildingId: b.id, use, kind: 'hh60', value: h60, limit: 60 });
    }
  return out;
}
