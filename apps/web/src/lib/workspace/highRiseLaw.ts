// Hochhaus (Dok. 77, Stufe 1): Höhenstufen und Anforderungen je Land als reine Funktionen für Hinweis und Berichtsblatt.
// Werte und Fundstellen am Wortlaut gelesen am 23.11.2026 (Referenzarchiv): Sächsische Hochhausbaurichtlinie vom 9. Mai 2019
// (Anlage 9 VwVSächsBO), bayerische HHR Fassung März 2015 (Erläuterungsfassung), Muster-Hochhaus-Richtlinie April 2008.
// Dieselben Werte stehen in @plotra/floorplan state-profiles.json (`hochhaus`); highRiseLaw.test.ts prüft die Gleichheit.
//
// Sachsen und Bayern weichen von der Muster-Richtlinie ab: ohne Sprinkler liegt der Sicherheitstreppenraum außen (Nr. 4.2.1
// Satz 2), bis 30 m genügen zwei Treppenräume (Nr. 4.2.3 Satz 2), bis 60 m sind ein gemeinsamer Vorraum (Nr. 8.3) und mit
// Sprinkler zwei Wohnungen direkt am Vorraum (Nr. 8.4) zulässig. Für Länder ohne ausgewertete Richtlinie gilt die MHHR als
// Näherung (exact: false).
//
// Die Texte sind englische Schlüssel für t() mit Platzhaltern; übersetzt wird in der Oberfläche.

import { HIGH_RISE_LEVEL, topFloorLevel } from '@plotra/engine';
import type { BuildingObject, Point2 } from '../types';
import { blockPolygon } from '../util/geo';

export interface HighRiseLaw {
  /** Land (Kürzel) oder 'MBO' */
  id: string;
  /** Kurzname der Richtlinie für Fundstellen */
  short: string;
  /** Richtlinie des Landes belegt (sonst Muster-Richtlinie als Näherung) */
  exact: boolean;
  /** Stufe „zwei Treppenräume“ (m, oberster Fußboden) oder null, wenn die Richtlinie sie nicht kennt */
  twoStairsUpTo: number | null;
  /** bis hier genügt ein Sicherheitstreppenraum (m) */
  oneSafetyStairUpTo: number;
  /** ohne Sprinkler muss der Sicherheitstreppenraum außen am offenen Gang liegen */
  exteriorIfNoSprinkler: boolean;
  /** gemeinsamer Vorraum von Treppenraum und Feuerwehraufzug bis 60 m */
  sharedLobby: boolean;
  /** Wohnungen direkt am Vorraum (mit Sprinkler, bis 60 m); 0 = immer über den notwendigen Flur */
  unitsAtLobby: number;
  escapeRouteWidth: number;
  unitDoor: number;
  maxDistance: number;
  deadEnd: number;
  doorDistance: number;
  fireLiftCoverage: number;
  fireLiftLobby: number;
  fireLiftCar: [number, number];
  lifts: number;
  /** Zellenbauweise ohne Sprinkler: größte Wohnung (m² Brutto-Grundfläche), Brüstung oder Kragplatte (m) */
  cellMaxUnit: number;
  cellParapet: number;
  /** Nummer der Erleichterung „ohne Sprinkler“ */
  cellRef: string;
}

const COMMON = {
  oneSafetyStairUpTo: 60,
  escapeRouteWidth: 1.2,
  unitDoor: 0.9,
  maxDistance: 35,
  deadEnd: 15,
  doorDistance: 3,
  fireLiftCoverage: 50,
  fireLiftLobby: 6,
  fireLiftCar: [1.1, 2.1] as [number, number],
  lifts: 2,
  cellMaxUnit: 200,
  cellParapet: 1,
};

const SN: HighRiseLaw = { ...COMMON, id: 'SN', short: 'SächsHHBauR', exact: true, twoStairsUpTo: 30, exteriorIfNoSprinkler: true, sharedLobby: true, unitsAtLobby: 2, cellRef: '8.1' };
const BY: HighRiseLaw = { ...COMMON, id: 'BY', short: 'HHR Bayern', exact: true, twoStairsUpTo: 30, exteriorIfNoSprinkler: true, sharedLobby: true, unitsAtLobby: 2, cellRef: '8.1' };
const MBO: HighRiseLaw = { ...COMMON, id: 'MBO', short: 'MHHR', exact: true, twoStairsUpTo: null, exteriorIfNoSprinkler: false, sharedLobby: false, unitsAtLobby: 0, cellRef: '8' };

export const HIGH_RISE_LAWS = { SN, BY, MBO } as const;

/** Richtlinie des Landes; ohne Land die MHHR, für ein Land ohne ausgewertete Richtlinie die MHHR als Näherung */
/**
 * Übrige Länder (Landesprofile 29.11.2026, state-profiles.json `hochhaus`): eingeführte Richtlinie mit MHHR-Werten (BE, BB, HB,
 * HH, SH: MHHR über die VV TB; HE: H-HHR; MV: HHRL M-V; SL: HochhVO), NW mit eigener Sonderbauverordnung (30-m-Stufe,
 * gemeinsamer Vorraum, zwei Wohnungen am Vorraum). BW, NI, RP, ST, TH haben keine Hochhausrichtlinie eingeführt: MHHR als Näherung.
 */
const LAND: Record<string, HighRiseLaw> = {
  BE: { ...MBO, id: 'BE', short: 'MHHR (VV TB Bln)' },
  BB: { ...MBO, id: 'BB', short: 'MHHR (VV TB Bbg)' },
  HB: { ...MBO, id: 'HB', short: 'MHHR (MVV TB)' },
  HH: { ...MBO, id: 'HH', short: 'MHHR (VV TB HH)' },
  SH: { ...MBO, id: 'SH', short: 'MHHR (VV TB SH)' },
  HE: { ...MBO, id: 'HE', short: 'H-HHR' },
  MV: { ...MBO, id: 'MV', short: 'HHRL M-V' },
  SL: { ...MBO, id: 'SL', short: 'HochhVO' },
  NW: { ...MBO, id: 'NW', short: 'SBauVO NRW', twoStairsUpTo: 30, sharedLobby: true, unitsAtLobby: 2 },
};

export function highRiseLawOf(land: string | null | undefined): HighRiseLaw {
  if (!land || land === 'MBO') return MBO;
  if (land === 'SN') return SN;
  if (land === 'BY') return BY;
  return LAND[land] ?? { ...MBO, id: land, exact: false };
}

/** Höhenstufe: zwei Treppenräume möglich · ein Sicherheitstreppenraum genügt · darüber */
export type HighRiseTier = 'twoStairs' | 'oneSafetyStair' | 'above';

/** Stufe für den Fußboden des obersten Geschosses (m über Gelände); null = kein Hochhaus */
export function highRiseTier(level: number, law: HighRiseLaw): HighRiseTier | null {
  const eps = 1e-6;
  if (level <= HIGH_RISE_LEVEL + eps) return null;
  if (law.twoStairsUpTo !== null && level <= law.twoStairsUpTo + eps) return 'twoStairs';
  return level <= law.oneSafetyStairUpTo + eps ? 'oneSafetyStair' : 'above';
}

/** obere Grenze der Stufe in m (null = offen) */
export const tierLimit = (tier: HighRiseTier, law: HighRiseLaw): number | null => (tier === 'twoStairs' ? law.twoStairsUpTo : tier === 'oneSafetyStair' ? law.oneSafetyStairUpTo : null);

/** meiste Geschosse, deren oberster Fußboden höchstens `limit` m über Gelände liegt */
export const maxStoreysUpTo = (limit: number, first: number, fh: number): number => Math.max(1, Math.floor((limit - first) / Math.max(fh, 0.1) + 1e-9) + 2);

/** Geschosszahlen an den Grenzen: kein Hochhaus · zwei Treppenräume (falls vorgesehen) · ein Sicherheitstreppenraum */
export function storeyMarks(first: number, fh: number, law: HighRiseLaw): { below: number; twoStairs: number | null; oneSafetyStair: number } {
  return {
    below: maxStoreysUpTo(HIGH_RISE_LEVEL, first, fh),
    twoStairs: law.twoStairsUpTo === null ? null : maxStoreysUpTo(law.twoStairsUpTo, first, fh),
    oneSafetyStair: maxStoreysUpTo(law.oneSafetyStairUpTo, first, fh),
  };
}

export interface HighRiseBuilding {
  /** höchster Abschnitt */
  blockIndex: number;
  floors: number;
  /** Fußboden des obersten Geschosses über Gelände (m) */
  level: number;
  tier: HighRiseTier;
  /** Zahl der Abschnitte über der Grenze / aller Abschnitte */
  sectionsAbove: number;
  sections: number;
  marks: ReturnType<typeof storeyMarks>;
  /** Dok. 81 Phase F: Brandwände am Stoß eines Abschnitts über der Grenze an einen darunter (Dok. 77 §7 Nr. 8) */
  fireWalls: FireWallJoint[];
}

/**
 * Stoß eines Hochhausabschnitts an einen niedrigen Abschnitt desselben Gebäudes. PLOTRA trennt hier durch eine Brandwand (Entscheidung
 * 25.11.2026): der niedrige Teil bleibt ein eigenes Gebäude unter der Hochhausgrenze. Die Wand ist feuerbeständig (HHR Nr. 3.2.4) und
 * reicht bis unter das Dach des niedrigen Teils; darüber ist sie Außenwand des Hochhauses.
 */
export interface FireWallJoint {
  high: number;
  low: number;
  /** Länge der Brandwand (m), Endpunkte in Gebäudekoordinaten */
  lengthM: number;
  a: Point2;
  b: Point2;
  /** Oberkante Dach des niedrigen Abschnitts über Gelände (m) */
  lowRoofM: number;
  floorsHigh: number;
  floorsLow: number;
  /** Stoß über Eck (ein Abschnitt läuft an der Wand vorbei): innere Ecke an der Brandwand */
  innerCorner: boolean;
}

const JOINT_TOL = 0.3;

/** Gemeinsame Kante zweier Umrisse (parallel, auf einer Linie, Überlappung ≥ 1 m) und ob eine Kante über sie hinausläuft */
function sharedEdge(P: Point2[], Q: Point2[]): { a: Point2; b: Point2; len: number; corner: boolean } | null {
  let best: { a: Point2; b: Point2; len: number; corner: boolean } | null = null;
  for (let i = 0; i < P.length; i++) {
    const p0 = P[i]!, p1 = P[(i + 1) % P.length]!;
    const dx = p1.x - p0.x, dy = p1.y - p0.y, L = Math.hypot(dx, dy);
    if (L < 1e-6) continue;
    const ux = dx / L, uy = dy / L;
    const off = (q: Point2) => Math.abs((q.x - p0.x) * uy - (q.y - p0.y) * ux);
    const at = (q: Point2) => (q.x - p0.x) * ux + (q.y - p0.y) * uy;
    for (let j = 0; j < Q.length; j++) {
      const q0 = Q[j]!, q1 = Q[(j + 1) % Q.length]!;
      if (off(q0) > JOINT_TOL || off(q1) > JOINT_TOL) continue;
      const t0 = Math.min(at(q0), at(q1)), t1 = Math.max(at(q0), at(q1));
      const lo = Math.max(0, t0), hi = Math.min(L, t1);
      if (hi - lo < 1) continue;
      const corner = lo > JOINT_TOL + 0.5 || hi < L - JOINT_TOL - 0.5 || t0 < lo - JOINT_TOL - 0.5 || t1 > hi + JOINT_TOL + 0.5;
      if (!best || hi - lo > best.len) best = { a: { x: p0.x + ux * lo, y: p0.y + uy * lo }, b: { x: p0.x + ux * hi, y: p0.y + uy * hi }, len: hi - lo, corner };
    }
  }
  return best;
}

/** Brandwände zwischen Abschnitten über und unter der Hochhausgrenze (Abschnitte ohne Mittellinie bleiben außen vor) */
export function fireWallJoints(b: BuildingObject): FireWallJoint[] {
  if (b.detailing.type !== 'detailed') return [];
  const blocks = b.detailing.blocks ?? [];
  const width = (b as { footprint?: { width?: number } }).footprint?.width ?? 12;
  const polys = blocks.map((bl) => ((bl as { centerline?: Point2[] }).centerline?.length ?? 0) >= 2 ? blockPolygon(bl as never, width) : null);
  const above = blocks.map((bl) => topFloorLevel(bl.numberOfFloors, bl.firstFloorHeight, bl.floorHeight) > HIGH_RISE_LEVEL + 1e-6);
  const out: FireWallJoint[] = [];
  blocks.forEach((hi, i) => {
    if (!above[i] || !polys[i]) return;
    blocks.forEach((lo, j) => {
      if (above[j] || !polys[j]) return;
      const e = sharedEdge(polys[i]!, polys[j]!);
      if (!e) return;
      const r1 = (x: number) => Math.round(x * 10) / 10;
      out.push({
        high: i, low: j, lengthM: r1(e.len), a: e.a, b: e.b,
        lowRoofM: r1(lo.firstFloorHeight + Math.max(0, lo.numberOfFloors - 1) * lo.floorHeight),
        floorsHigh: hi.numberOfFloors, floorsLow: lo.numberOfFloors, innerCorner: e.corner,
      });
    });
  });
  return out;
}

/**
 * Einstufung eines detaillierten Gebäudes nach seinem höchsten Abschnitt. Die Hochhausgrenze gilt für das Gebäude: ein niedriger
 * Abschnitt, der ohne Brandwand an einem hohen hängt, gehört mit dazu (Dok. 77 §3.2). PLOTRA trennt am Stoß durch eine Brandwand
 * (`fireWalls`, Dok. 81 Phase F); `sectionsAbove` < `sections` zeigt den Fall.
 */
export function highRiseBuilding(b: BuildingObject, law: HighRiseLaw): HighRiseBuilding | null {
  if (b.detailing.type !== 'detailed') return null;
  const blocks = b.detailing.blocks ?? [];
  let best: { blockIndex: number; floors: number; level: number; first: number; fh: number } | null = null;
  let above = 0;
  blocks.forEach((bl, blockIndex) => {
    const level = topFloorLevel(bl.numberOfFloors, bl.firstFloorHeight, bl.floorHeight);
    if (level > HIGH_RISE_LEVEL + 1e-6) above++;
    if (!best || level > best.level) best = { blockIndex, floors: bl.numberOfFloors, level, first: bl.firstFloorHeight, fh: bl.floorHeight };
  });
  const top = best as { blockIndex: number; floors: number; level: number; first: number; fh: number } | null;
  if (!top) return null;
  const tier = highRiseTier(top.level, law);
  if (!tier) return null;
  return { blockIndex: top.blockIndex, floors: top.floors, level: top.level, tier, sectionsAbove: above, sections: blocks.length, marks: storeyMarks(top.first, top.fh, law), fireWalls: fireWallJoints(b) };
}

/** Text mit Platzhaltern für t() */
export interface LawText {
  text: string;
  params?: Record<string, string | number>;
}

export interface HighRiseRequirement {
  /** Kennung der Prüfregel (Dok. 77 §4.1) */
  id: string;
  title: string;
  titleParams?: Record<string, string | number>;
  /** Weg ohne Sprinkler (Zellenbauweise); null = dieser Weg ist in der Stufe nicht zulässig */
  structural: LawText | null;
  /** Weg mit Sprinkler; fehlt = gleich wie ohne Sprinkler */
  sprinkler?: LawText;
  /** Fundstelle: Nummern der Richtlinie */
  ref: string;
}

const fmt = (v: number, digits = 2): string => v.toFixed(digits).replace('.', ',');

/**
 * Anforderungen der Stufe mit Folgen für den Entwurf, getrennt nach den beiden Wegen „ohne Sprinkler“ und „mit Sprinkler“.
 * Über 60 m gibt es nur den Weg mit Sprinkler.
 */
export function highRiseRequirements(law: HighRiseLaw, tier: HighRiseTier): HighRiseRequirement[] {
  const above = tier === 'above';
  const ref = (nums: string) => `${law.short} Nr. ${nums}`;
  const both = (text: string, params?: Record<string, string | number>): LawText => ({ text, ...(params ? { params } : {}) });
  const out: HighRiseRequirement[] = [];

  out.push({
    id: 'HH-2RW-BAULICH',
    title: 'Escape routes',
    structural: above ? null : both('Two built escape routes or one safety stairwell. Rescue by fire-brigade ladder does not count.'),
    sprinkler: above ? both('Two built escape routes. Rescue by fire-brigade ladder does not count.') : undefined,
    ref: ref('4.1.1, 4.2.1'),
  });
  if (above) {
    out.push({ id: 'HH-STR-ZAHL', title: 'Stairwells', structural: null, sprinkler: both('At least two safety stairwells, each with its own lobby.'), ref: ref('4.2.2, 4.2.8') });
  } else {
    out.push({
      id: 'HH-STR-LAGE',
      title: 'Stairwell',
      structural: both(law.exteriorIfNoSprinkler ? 'One safety stairwell on the outside, reached over an open walkway.' : 'One safety stairwell; inside only with a pressurised lobby.'),
      sprinkler: both('One safety stairwell, also inside the building with a pressurised lobby.'),
      ref: ref(law.exteriorIfNoSprinkler ? '4.2.1, 4.2.7, 4.2.8' : '4.2.1, 4.2.3, 4.2.8'),
    });
    if (tier === 'twoStairs') out.push({ id: 'HH-TR-30', title: 'Alternative up to {h} m', titleParams: { h: law.twoStairsUpTo ?? 0 }, structural: both('Two ordinary stairwells on one shared corridor replace the safety stairwell.'), ref: ref('4.2.3') });
  }
  out.push({
    id: 'HH-FLUR-PFLICHT',
    title: 'Corridor',
    structural: above ? null : both('Every apartment door opens onto a necessary corridor, not onto the stair landing.'),
    sprinkler: !above && law.unitsAtLobby > 0 ? both('Up to {n} apartments may open directly onto the lobby; all others onto a necessary corridor.', { n: law.unitsAtLobby }) : both('Every apartment door opens onto a necessary corridor, not onto the stair landing.'),
    ref: ref(!above && law.unitsAtLobby > 0 ? '4.3.1, 8.4' : '4.3.1'),
  });
  out.push({
    id: 'HH-FLUR-STICH',
    title: 'Corridor length',
    structural: above ? null : both('A corridor with one escape direction is at most {n} m long; at most {d} m from any room to the stairwell or its lobby.', { n: law.deadEnd, d: law.maxDistance }),
    sprinkler: above ? both('A corridor with one escape direction is at most {n} m long; at most {d} m from any room to the stairwell or its lobby.', { n: law.deadEnd, d: law.maxDistance }) : undefined,
    ref: ref('4.3.2, 4.3.3'),
  });
  out.push({
    id: 'HH-RW-BREITE',
    title: 'Widths',
    structural: above ? null : both('Escape routes at least {w} m clear, apartment doors at least {d} m.', { w: fmt(law.escapeRouteWidth), d: fmt(law.unitDoor) }),
    sprinkler: above ? both('Escape routes at least {w} m clear, apartment doors at least {d} m.', { w: fmt(law.escapeRouteWidth), d: fmt(law.unitDoor) }) : undefined,
    ref: ref('4.1.2'),
  });
  const lift = both('A firefighters’ lift in its own shaft with a stop on every floor (car {a} × {b} m), at most {n} m from any point of the floor. At least {k} lifts per floor.', { a: fmt(law.fireLiftCar[0]), b: fmt(law.fireLiftCar[1]), n: law.fireLiftCoverage, k: law.lifts });
  out.push({ id: 'HH-FWA', title: 'Lifts', structural: above ? null : lift, sprinkler: above ? lift : undefined, ref: ref('6.1.1, 7.1.1') });
  const lobbyShared = both('Lobby of at least {a} m² in front of the lifts, next to the stairwell; stairwell and firefighters’ lift may share it. Doors at least {d} m apart.', { a: law.fireLiftLobby, d: law.doorDistance });
  const lobbyOwn = both('Lobby of at least {a} m² in front of the firefighters’ lift, next to the stairwell and separate from the stairwell lobby. Doors at least {d} m apart.', { a: law.fireLiftLobby, d: law.doorDistance });
  const lobby = !above && law.sharedLobby ? lobbyShared : lobbyOwn;
  out.push({ id: 'HH-FWA-VORRAUM', title: 'Lobby', structural: above ? null : lobby, sprinkler: above ? lobby : undefined, ref: ref(!above && law.sharedLobby ? '6.1.1.4, 6.1.3.1, 8.3' : '6.1.1.4, 6.1.3.1') });
  out.push({
    id: 'HH-ZELLE-NE',
    title: 'Apartments',
    structural: above ? null : both('Apartments of at most {a} m² gross floor area with fire-resistant party walls.', { a: law.cellMaxUnit }),
    sprinkler: both('No size limit for apartments.'),
    ref: ref(law.cellRef),
  });
  out.push({
    id: 'HH-ZELLE-BRUESTUNG',
    title: 'Facade',
    structural: above ? null : both('On every floor a fire-resistant parapet of {h} m or a slab projecting {h} m; floor-to-ceiling windows only below such a slab.', { h: fmt(law.cellParapet) }),
    sprinkler: both('Floor-to-ceiling windows possible.'),
    ref: ref(law.cellRef),
  });
  out.push({
    id: 'HH-SPRINKLER',
    title: 'Building services',
    structural: above ? null : both('No sprinkler and no building-wide fire alarm system; smoke alarms in the apartments.'),
    sprinkler: both('Sprinkler system; pressurisation for an inside stairwell and the lift lobbies.'),
    ref: ref(`6.2.1, 6.3.1.1, 6.4.1, ${law.cellRef}`),
  });
  const material = both(above ? 'Structure with 120 minutes fire resistance; outer walls, balconies and roof non-combustible. No timber construction.' : 'Structure fire-resistant; outer walls, balconies and roof non-combustible. No timber construction.');
  out.push({ id: 'HH-FASSADE-NB', title: 'Materials', structural: above ? null : material, sprinkler: above ? material : undefined, ref: ref(above ? '3.1.2, 3.4, 3.5' : '3.1.1, 3.4, 3.5') });
  const basement = both('Basement stairs separate from the stairs of the upper floors, with their own exit to the outside.');
  out.push({ id: 'HH-KELLER-TREPPE', title: 'Basement', structural: above ? null : basement, sprinkler: above ? basement : undefined, ref: ref('4.1.1, 4.2.4') });
  const site = both('Access road and set-up area for the fire brigade on the site; entrances, stairwell and firefighters’ lift directly reachable.');
  out.push({ id: 'HH-FEUERWEHR-FLAECHE', title: 'Site', structural: above ? null : site, sprinkler: above ? site : undefined, ref: ref('2.1, 2.2') });
  return out;
}

/** Stufe in Worten: „über 22 bis 30 m“ · „bis 60 m“ · „über 60 m“ */
export function tierLabel(tier: HighRiseTier, law: HighRiseLaw): LawText {
  if (tier === 'twoStairs') return { text: 'above {a} m up to {b} m', params: { a: HIGH_RISE_LEVEL, b: law.twoStairsUpTo ?? law.oneSafetyStairUpTo } };
  if (tier === 'oneSafetyStair') return { text: 'above {a} m up to {b} m', params: { a: law.twoStairsUpTo ?? HIGH_RISE_LEVEL, b: law.oneSafetyStairUpTo } };
  return { text: 'above {a} m', params: { a: law.oneSafetyStairUpTo } };
}

/** Aussage als Überschrift des Berichtsblatts */
export function highRiseHeadline(tier: HighRiseTier, law: HighRiseLaw): LawText {
  if (tier === 'above') return { text: 'High-rise above {h} m: two safety stairwells, firefighters’ lift and sprinkler', params: { h: law.oneSafetyStairUpTo } };
  if (tier === 'twoStairs') return { text: 'High-rise up to {h} m: a safety stairwell or two stairwells, plus a firefighters’ lift', params: { h: law.twoStairsUpTo ?? 0 } };
  return { text: 'High-rise up to {h} m: one safety stairwell and a firefighters’ lift', params: { h: law.oneSafetyStairUpTo } };
}

const TIER_RANK: Record<HighRiseTier, number> = { twoStairs: 0, oneSafetyStair: 1, above: 2 };
/** strengste Stufe einer Liste (für die Tabelle des Blatts) */
export const strictestTier = (tiers: readonly HighRiseTier[]): HighRiseTier | null => tiers.reduce<HighRiseTier | null>((m, x) => (m === null || TIER_RANK[x] > TIER_RANK[m] ? x : m), null);

/** ein Satz für den Hinweis am Gebäude: was die Stufe verlangt */
export function tierHint(tier: HighRiseTier, law: HighRiseLaw): LawText {
  if (tier === 'above') return { text: 'Above {h} m it needs two safety stairwells, a firefighters’ lift and a sprinkler system.', params: { h: law.oneSafetyStairUpTo } };
  if (tier === 'twoStairs') return { text: 'Up to {h} m it needs a safety stairwell or two stairwells, plus a firefighters’ lift.', params: { h: law.twoStairsUpTo ?? 0 } };
  return { text: 'Up to {h} m it needs a safety stairwell and a firefighters’ lift.', params: { h: law.oneSafetyStairUpTo } };
}
