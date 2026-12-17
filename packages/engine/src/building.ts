/**
 * Assembly of Building objects (blocks + meshDatas) from centrelines.
 */
import { applyRelief, mergeRelief, planRelief, plasticityOf, type Relief } from './relief.js';
import { MITRE_TRANSITION_M } from './mitre.js';
import { FUGE_ID, KEIL_ID, keilCoreDepth, keilGeom, keilNeighbour, planKnotBlock } from './knot.js';
import { pushPrism } from './adoptFloorplan.js';
import { coreContact, isPointBlock, planBlock, type PlanBlockResult, type Teilung } from './floorplan.js';
import { bbox, dist, insetPolygon, norm, perp, polylineLength, rotate, round, roundPt, signedArea, sub, type V } from './geometry.js';
import { innerCoreRect } from './coreRect.js';
import { CORE_LOBBY_UNIT, officeSpec } from './office.js';
import type { SegBlock } from './segmentation.js';
import { teilungInfeasibleFields } from './teilungCheck.js';
import {
  CORNER_IDS,
  GENERIC_ID,
  chooseTypologyForMix,
  chooseVariant,
  rankVariants,
  emptyCounter,
  estimateFloorNia,
  FAMILIES,
  customFamiliesOf,
  familyFits,
  familyNia,
  feasibleFamilies,
  getFamily,
  getVariant,
  isLaubengangId,
  targetShares,
  THROUGH_MIN_DEPTH,
  UNIT_SIZES,
  type UnitCounter,
  type UnitType,
} from './typologies.js';
import type { Block, BlockPlanConfig, Building, LineData, MeshData, Roof, TargetUnitDistribution } from './types.js';
import { blockNoisePlan, mergeSideNoise, type SideNoiseMap } from './noiseDivision.js';
import { blockSunPlan, orientationSunSides, type SunSides } from './sunDivision.js';

import { lodgingAxisOf, lodgingBfAxisOf, lodgingSpec as lodgingSpecOf } from './lodging.js';
/** Zimmerachse des Gebäudes für die Grundrissblöcke (Hotel/Wohnheim, Raumprogramm) */
// Nebenteil eines zerlegten Hauses (id „…~k“, unabhängige Prüfung 16.12.2026): kein zweites Hotel-Erdgeschoss mit Lobby/Frühstück,
// das EG hat dort Gästezimmer – Lobby und Frühstück liegen im ersten Teil
const lodgingAxisIn = (spec: { properties?: unknown; id?: string }): { lodgingAxis?: number; lodgingBfAxis?: number; lodgingNoLobby?: boolean; officeCells?: boolean } => { const a = lodgingAxisOf(spec.properties), b = lodgingBfAxisOf(spec.properties); return { ...(a ? { lodgingAxis: a } : {}), ...(b ? { lodgingBfAxis: b } : {}), ...((spec.properties as { officeCells?: unknown } | undefined)?.officeCells === true ? { officeCells: true } : {}), ...(String(spec.id ?? '').includes('~') ? { lodgingNoLobby: true } : {}) }; };

export interface BlockSpec {
  /** world (evaluation-frame) centreline */
  centerline: V[];
  /** Tiefe je Segment der Mittellinie (Tiefe je Schenkel); fehlt = BuildingSpec.width */
  widths?: number[];
  typologyId: string;
  /** keep this variant (regenerate with unchanged mix); otherwise chosen */
  variantId?: string;
  startGable: boolean;
  endGable: boolean;
  corner: boolean;
  numberOfFloors: number;
  floorFunctionIds?: string[];
  isFlipped?: boolean | null;
  isMirrored?: boolean | null;
  zOffset?: number;
  floorsBelowLevelZero?: number;
  roof?: Roof;
  /** allow switching to another family of the same depth/length when choosing the variant */
  allowFamilyChange?: boolean;
  /** Gelenk an einem flachen Knick (Dok. 68 §5.2, segmentation.ts SegBlock.mitre) */
  mitre?: { start?: number; end?: number };
  /** Laubengang unter 11 m: Galerie an der Hofseite (true) oder Straßenseite (false), aus der Segmentierung (Regel LG-7) */
  courtGallery?: boolean;
  /** Laubengang-Eckabschnitt: Galerie des zweiten Arms an der Außenseite der Drehung (Regel LG-7a, segmentation.ts); wird als
   * `isFlipped` des Blocks gespeichert */
  lgArmBOuter?: boolean;
  /** Sides covered by abutting parts up to a storey count (point tower next to a lower wing) */
  covered?: { side: 'x0' | 'x1' | 'y0' | 'y1'; floors: number }[];
  /** Verbund (Dok. 69 §8): Kern an die verdeckte Strecke – Mitte längs der Mittellinie (m) und Seite (left = +y, Kernseite `isFlipped`) */
  coreAt?: { x: number; left: boolean };
  /** Verbund: alle verdeckten Strecken des Abschnitts (Seite +1 = links, längs u0…u1) – keine Sprünge der plastischen Fassade dort */
  coveredRuns?: { side: 1 | -1; u0: number; u1: number }[];
  /** Verbund: Enden, die Fugen zu einem anderen Teil sind (Abstand der Sprünge wie am Giebel) */
  jointEnds?: { start?: boolean; end?: boolean };
  /** gezeichnete Vor-/Rücksprünge des Abschnitts (aus Footprint.facadeRuns, relief.ts reliefFromRuns) – gelten auch ohne Plastizität */
  ownRelief?: Relief[];
  /** Lärmwerte je Seite, eigene Angabe am Block (Block.sideNoise, wird gespeichert; Regel UMW-L12) */
  sideNoise?: SideNoiseMap;
  /** Lärmwerte des Umweltdienstes je Seite (nur für die Teilung, nicht gespeichert; eigene Angaben haben Vorrang) */
  serviceNoise?: SideNoiseMap;
  /** Sonnenstunden je Seite (Block.sunSides, wird gespeichert; Regel BES-T1, sunDivision.ts) */
  sunSides?: SunSides;
}

export interface BuildingSpec {
  id: string;
  /** world centreline (closed rings repeat the first point) */
  points: V[];
  width: number;
  /** Tiefe je Seite der Mittellinie (Footprint.widths, Tiefe je Schenkel); fehlt = `width` überall */
  widths?: number[];
  blocks: BlockSpec[];
  firstFloorHeight: number;
  floorHeight: number;
  targetUnitDistribution: TargetUnitDistribution;
  cfg: BlockPlanConfig;
  /** shared counter steering the unit mix across buildings */
  counter?: UnitCounter;
  /** keep given transformation position instead of the bbox centre */
  position?: V & { z?: number };
  properties?: Building['properties'];
  facadeAlignment?: 'left' | 'center' | 'right';
  /** building rotation in degrees (local → world), for the orientation of the plans */
  rotation?: number;
  /** world point inside the courtyard / plot (e.g. zone centroid) – courtyard side for straight bars */
  courtyardHint?: V;
}

/**
 * Core side per block (writes the field `isFlipped`).
 * Rule: cores sit on the shaded
 * (north) facade and – for east/west facades – on the courtyard side; the sunny / street side gets the
 * living rooms and the small unit in front of the core. Score per side: north component of the facade normal
 * + 0.5 if it faces the courtyard. Northern hemisphere assumed (no latitude in the engine).
 */
export function chooseCoreSide(centerline: V[], buildingPoints: V[], rotationDeg = 0, courtyardHint?: V, opts: { gallery?: boolean; courtGallery?: boolean } = {}): boolean {
  // Eckabschnitt (Nutzer 12.12.2026, „Treppenkern außenliegend statt an der Innenecke“): der Kern gehört in die Innenecke – die
  // Außenecke ist die Fassade mit zwei Richtungen und bleibt den Wohnungen. Vorher überstimmte die Nordlage (Gewicht 1) am offenen,
  // geknickten Baukörper die Innenseite (Gewicht 0,5), der Eckkern lag dann je nach Himmelsrichtung außen. Laubengang-Ecken haben
  // ihre eigene Regel (LG-7a); Lärm kann den Kern danach weiter an die laute Seite legen (UMW-L12).
  if (!opts.gallery && centerline.length === 3) {
    const dA = norm(sub(centerline[1], centerline[0]));
    const dB = norm(sub(centerline[2], centerline[1]));
    const turn = dA.x * dB.y - dA.y * dB.x;
    if (Math.abs(turn) > 0.2) return turn > 0;
  }
  // longest segment defines the block orientation
  let dir: V = { x: 1, y: 0 };
  let mid: V = centerline[0] ?? { x: 0, y: 0 };
  let best = -1;
  for (let i = 1; i < centerline.length; i++) {
    const l = dist(centerline[i - 1], centerline[i]);
    if (l > best) {
      best = l;
      dir = norm(sub(centerline[i], centerline[i - 1]));
      mid = { x: (centerline[i - 1].x + centerline[i].x) / 2, y: (centerline[i - 1].y + centerline[i].y) / 2 };
    }
  }
  const leftLocal = perp(dir);
  const leftWorld = rotate(leftLocal, rotationDeg);
  // courtyard side: interior of a bent / closed building, else towards the hint
  let courtLeft = 0;
  let courtW = 0.5;
  const pts = buildingPoints.length > 2 ? buildingPoints : [];
  const area = pts.length ? signedArea(pts) : 0;
  const len = polylineLength(buildingPoints);
  if (pts.length && Math.abs(area) > 0.02 * len * len) {
    courtLeft = area > 0 ? 1 : -1;
    // geschlossener Blockrand (Nutzer 14.11.2026, Lärm): die Außenseite liegt an der Straße – Kern und Schlafräume zum
    // ruhigen Hof, Wohnräume zur Straße; der Hof wiegt dann schwerer als die Nordlage
    if (isClosed(buildingPoints)) courtW = 1.5;
    // Laubengang im Blockrand und im Winkel (Regel LG-1): die Galerie liegt in JEDEM Flügel auf derselben Seite – sonst wechselt
    // sie an den Ecken die Seite und die Galerien zweier Flügel treffen sich nie. Nordlage zählt hier nicht.
    //  - ab 11 m Tiefe (Ecken als Spänner-Eckmodul): an der Straßenseite (A-08, Nutzer 14.11.2026 „Schlafräume an den
    //    straßenabgewandten Seiten“) – Wohnen und Schlafen ruhig zum Hof; Abwägung am Südflügel: Lärm vor Besonnung, die
    //    Wohnräume liegen dort nach Norden zum Hof, die Küchen an der Galerie nach Süden.
    //  - unter 11 m (Laubengang-Ecken als Stoß, Regel LG-2): je Arm aus der Segmentierung (opts.courtGallery, Regel LG-7
    //    segmentation.ts assignGalleries): Lärm und Besonnung je Arm abgewogen, der an einer Stoß-Ecke durchlaufende Arm hat die
    //    Galerie zum Hof (seine Eckwohnung braucht Straße und Giebel als Fensterseiten); im Rechteck-Blockrand liegen damit die
    //    Galerien des Nord- und Südflügels an der Straße. Laubengang-Eckabschnitte binden ebenso (Regel LG-7a, Galerie des zweiten
    //    Arms über `lgArmBOuter`). Ohne Angabe aus der Segmentierung (Baukörper von Hand): zum Hof.
    if (opts.gallery) return opts.courtGallery ? courtLeft > 0 : courtLeft < 0;
  } else if (courtyardHint) {
    const h = sub(courtyardHint, mid);
    const side = leftLocal.x * h.x + leftLocal.y * h.y;
    if (Math.abs(side) > 1e-6) courtLeft = side > 0 ? 1 : -1;
  }
  // Laubengang am freien Riegel (Regel LG-1, A-08): Galerie zur Nordseite und weg vom Grundstücksinneren (Wohnen zum Garten)
  if (opts.gallery) courtLeft = -courtLeft;
  const scoreLeft = leftWorld.y + courtW * (courtLeft > 0 ? 1 : 0);
  const scoreRight = -leftWorld.y + courtW * (courtLeft < 0 ? 1 : 0);
  return scoreLeft > scoreRight + 1e-9; // true → core on the left (+y) facade = flipped
}

/**
 * Ersatzteilungen einer Laubengang-Ecke mit anderer Wohnungsfolge (Regel LG-6a). Mit der Teilung selbst und der freien Suche am Ende
 * bleibt die Kette im Rahmen des Servers (apps/api MAX_ALT = 4 Ersatzstufen).
 */
export const LG_CORNER_ALTS = 3;

/**
 * Laubengang-Teilung ohne Kerne und Felder (Regel LG-6): nur die Galerien. Der Adapter markiert damit die Galerieseite, verankert
 * aber nichts – der Generator sucht frei mit Kernen im Umriss. Letzte Rückfallebene einer Laubengang-Teilung (Teilung.alt).
 */
export function galleryOnly(t: Teilung): Teilung {
  return { schema: t.schema, revision: t.revision, cores: [], fields: [], typologyId: t.typologyId, variantId: t.variantId, access: 'laubengang', galleries: t.galleries };
}

function isClosed(pts: V[]): boolean {
  return pts.length >= 4 && dist(pts[0], pts[pts.length - 1]) <= 0.5;
}

export function defaultFloorFunctions(floors: number): string[] {
  return Array.from({ length: Math.max(1, floors) }, (_, i) => (i === 0 ? 'commercial' : 'apartments'));
}

export function adjustFloorFunctions(ids: string[] | undefined, floors: number): string[] {
  if (!ids || !ids.length) return defaultFloorFunctions(floors);
  const out = ids.slice(0, Math.max(1, floors));
  while (out.length < Math.max(1, floors)) out.push(ids[ids.length - 1] === 'commercial' && out.length > 0 ? 'apartments' : ids[ids.length - 1]);
  return out;
}

/** längste Kette von Ersatzteilungen (Teilung.alt → alt.alt …) der Tiefe je Schenkel; der Server versucht bis zu MAX_ALT = 4 (apps/api floorplans.ts, Laubengang-Ecke) */
const MAX_ALT_CHAIN = 3;
/** Σ Mindestflächen der Feldtypen über diesem Anteil der Feldfläche: Ersatzteilung mit einer Wohnung weniger (D-11 mit Spielraum) */
const TIGHT_FIELDS_RATIO = 0.93;

export interface AssembledBuilding {
  building: Building;
  plans: PlanBlockResult[];
}

/** Wohnungen je Typ einer Teilung je Block (Wohnungen je Wohngeschoss mal Wohngeschosse) */
function blockUnitCounts(bl: Block, types?: readonly string[]): Record<string, number> {
  const t = bl.teilung?.fields.length ? bl.teilung : bl.teilung?.alt;
  const floors = bl.floorFunctionIds.filter((f) => f === 'apartments').length;
  const out: Record<string, number> = {};
  for (const u of types ?? (t?.fields ?? []).map((f) => f.unitType)) out[u] = (out[u] ?? 0) + floors;
  return out;
}

/** größte Abweichung des Wohnungsmix (Prozentpunkte, je Typ) vom Ziel */
function mixDeviationOf(counts: readonly Record<string, number>[], shares: Record<UnitType, number>): number {
  const n: Record<string, number> = {};
  let total = 0;
  for (const c of counts) for (const [k, v] of Object.entries(c)) {
    n[k] = (n[k] ?? 0) + v;
    total += v;
  }
  if (!total) return 0;
  let worst = 0;
  for (const k of Object.keys(UNIT_SIZES) as UnitType[]) worst = Math.max(worst, Math.abs((100 * (n[k] ?? 0)) / total - 100 * (shares[k] ?? 0)));
  return worst;
}

/** größte Abweichung des Wohnungsmix der Teilung eines Gebäudes vom Ziel (Prozentpunkte je Typ) */
export function mixDeviation(blocks: readonly Block[], shares: Record<UnitType, number>): number {
  return mixDeviationOf(blocks.map((bl) => blockUnitCounts(bl)), shares);
}

/** Wohnungsmix der Teilung: zulässige Abweichung je Typ vom Ziel (Prozentpunkte, Nutzervorgabe ±10 %) */
export const MIX_TOLERANCE_PP = 10;

/**
 * Gebäude aus Abschnitten. Mit Lärmwerten (Regel UMW-L12) darf die Eckteilung die Wohnungstypen eines Eckmoduls ändern (z. B. 4 Zi an
 * der lauten Außenecke → 2 Zi). Verlässt der Wohnungsmix dadurch ±10 % (bzw. die Abweichung der Teilung ohne Lärm, wenn diese schon
 * größer ist), behalten so wenige Eckmodule wie nötig die Wohnungstypen der Teilung ohne Lärm (dort folgt nur die Lage der Felder dem
 * Lärm): gewählt wird die Auswahl, die am wenigsten der gewonnenen Schlafräume an der ruhigen Seite aufgibt. Ein Ausgleich über die
 * geraden Abschnitte (sie nähmen die abgegebenen Typen als durchgesteckte Wohnungen auf) ist geprüft und nicht eingebaut: in Leipziger 1
 * nimmt kein gerader Zweispänner (16,3 × 12 m) eine 4-Zi-Wohnung auf (Variante 4 Zi + 3 Zi mit einem Feld außerhalb der gemessenen
 * Spanne), in den Ringen der Tests tritt die Zurücknahme nicht auf (Prüfung 16.11.2026).
 * Danach (Nutzerentscheid 16.11.2026 „Mix kann verlassen werden“): Eckmodule mit sehr hohem Lärm nehmen eine Wohnung mehr bzw. weniger,
 * wenn das weniger Wohnungen mit Schlafraum nur an der lauten Seite ergibt (layoutCorner, Teilung.noise.mixLeft); die Abweichung des Mix
 * steht im Befund (reportMixLeft). Ohne solche Module bleibt die Teilung mit gehaltenem Mix.
 */
export function assembleBuilding(spec: BuildingSpec): AssembledBuilding {
  const counter0 = spec.counter ? { ...spec.counter } : null;
  const first = assembleOnce(spec);
  const held = holdMix(spec, first, counter0);
  // Nutzerentscheid 16.11.2026 („Mix kann verlassen werden“): Eckmodule mit sehr hohem Lärm, deren Teilung mit einer Wohnung mehr bzw.
  // weniger weniger Wohnungen mit Schlafraum nur an der lauten Seite hat, nehmen diese – auf der Teilung mit gehaltenem Mix (gleiche
  // Auswahl keepNoiseTypes); nur dann wird ein weiteres Mal gerechnet
  if (!held.res.plans.some((p) => mixLeaveCandidate(p.teilung))) return held.res;
  if (counter0 && spec.counter) Object.assign(spec.counter, counter0);
  return reportMixLeft(assembleOnce(spec, held.keep ?? undefined, true), targetShares(spec.targetUnitDistribution));
}

/** Eckmodul mit sehr hohem Lärm, dessen Teilung mit einer Wohnung mehr bzw. weniger weniger Wohnungen mit Schlafraum nur an der lauten Seite hat */
function mixLeaveCandidate(t: Teilung | undefined): boolean {
  const n = t?.noise;
  if (!n?.veryHigh || !n.unitsAlt) return false;
  const lob = n.loudOnlyBedroomUnits ?? 0;
  return [n.unitsAlt.more, n.unitsAlt.fewer].some((v) => v !== null && v < lob);
}

/** Teilung mit gehaltenem Wohnungsmix (Eckmodule nach Lärm, so wenige wie nötig mit den Typen ohne Lärm; siehe assembleBuilding) */
function holdMix(spec: BuildingSpec, first: AssembledBuilding, counter0: UnitCounter | null): { res: AssembledBuilding; keep: Set<number> | null } {
  const changed = first.plans.map((p, i) => (p.noiseTypesChanged && p.noiseBlind ? i : -1)).filter((i) => i >= 0);
  if (!changed.length) return { res: first, keep: null };
  const shares = targetShares(spec.targetUnitDistribution);
  const blocks = (first.building.detailing as { blocks: Block[] }).blocks;
  const own = blocks.map((bl) => blockUnitCounts(bl));
  const blindCounts = blocks.map((bl, i) => (changed.includes(i) ? blockUnitCounts(bl, first.plans[i]!.noiseBlind!.types) : own[i]!));
  const gain = changed.map((i) => Math.max(0, first.plans[i]!.noiseBlind!.loudBedrooms - (first.plans[i]!.teilung?.noise?.loudBedrooms ?? 0)));
  const keep = keepNoiseTypes(changed, own, blindCounts, gain, shares);
  if (!keep) return { res: first, keep: null };
  if (counter0 && spec.counter) Object.assign(spec.counter, counter0);
  return { res: assembleOnce(spec, keep), keep };
}

/** Wohnungstyp der Engine als Zimmerzahl (Befund) */
const ZI: Record<string, string> = { Studio: '1 Zi', '1-bed': '2 Zi', '2-bed': '3 Zi', '3-bed': '4 Zi', '4-bed': '5 Zi' };
const ppTxt = (v: number): string => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(1).replace('.', ',')}`;
/** Wohnungstypen als „2× 2 Zi, 1× 3 Zi“ */
function typesTxt(types: readonly string[]): string {
  const n = new Map<string, number>();
  for (const t of [...types].sort((a, b) => (UNIT_SIZES[a as UnitType]?.nominal ?? 0) - (UNIT_SIZES[b as UnitType]?.nominal ?? 0))) n.set(t, (n.get(t) ?? 0) + 1);
  return [...n].map(([t, k]) => `${k}× ${ZI[t] ?? t}`).join(', ');
}

/**
 * Regel UMW-L12, Eckmodule mit Teilung.noise.mixLeft: Abweichung des Wohnungsmix des Gebäudes je Typ (Prozentpunkte) – mit dem Wechsel
 * und wie sie wäre, wenn alle diese Module den Mix hielten – in Teilung.noise.mixLeft und als Satz im Befund (App, Grundrissbericht)
 */
function reportMixLeft(res: AssembledBuilding, shares: Record<UnitType, number>): AssembledBuilding {
  mixLeftReport((res.building.detailing as { blocks?: Block[] }).blocks ?? [], shares);
  return res;
}

const MIX_LEFT_DE = 'Mix zugunsten des Schallschutzes verlassen:';

/** Befund ohne den Satz zum verlassenen Mix (für eine neue Berechnung der Abweichung) */
function withoutMixLeftSentence(befund: string | undefined): string | undefined {
  if (!befund) return befund;
  const i = befund.indexOf(MIX_LEFT_DE);
  if (i < 0) return befund;
  let pre = befund.slice(0, i);
  if (pre === 'Regel UMW-L12: ') pre = '';
  pre = pre.trimEnd();
  return pre || undefined;
}

function mixLeftReport(blocks: Block[], shares: Record<UnitType, number>): void {
  const left = blocks.map((bl, i) => (bl.teilung?.noise?.mixLeft ? i : -1)).filter((i) => i >= 0);
  if (!left.length) return;
  const counts = blocks.map((bl) => blockUnitCounts(bl));
  const held = blocks.map((bl, i) => (left.includes(i) ? blockUnitCounts(bl, bl.teilung!.noise!.mixLeft!.typesHeld) : counts[i]!));
  const n: Record<string, number> = {};
  let total = 0;
  for (const c of counts) for (const [k, v] of Object.entries(c)) {
    n[k] = (n[k] ?? 0) + v;
    total += v;
  }
  const dev: Record<string, number> = {};
  for (const k of Object.keys(UNIT_SIZES) as UnitType[]) {
    if (!(n[k] ?? 0) && !(shares[k] ?? 0)) continue;
    dev[k] = Math.round((total ? (100 * (n[k] ?? 0)) / total : 0) * 10 - 1000 * (shares[k] ?? 0)) / 10;
  }
  const maxPp = Math.round(mixDeviationOf(counts, shares) * 10) / 10;
  const maxHeldPp = Math.round(mixDeviationOf(held, shares) * 10) / 10;
  const devTxt = Object.entries(dev).map(([k, v]) => `${ZI[k] ?? k} ${ppTxt(v)}`).join(', ');
  for (const i of left) {
    const nz = blocks[i]!.teilung!.noise!;
    const ml = nz.mixLeft!;
    ml.deviationPp = dev;
    ml.maxPp = maxPp;
    ml.maxHeldPp = maxHeldPp;
    const plus: string[] = [...ml.types];
    const minus: string[] = [];
    for (const t of ml.typesHeld) {
      const j = plus.indexOf(t);
      if (j >= 0) plus.splice(j, 1);
      else minus.push(t);
    }
    const sentence =
      `Mix zugunsten des Schallschutzes verlassen: Eckmodul mit ${ml.types.length} statt ${ml.typesHeld.length} Wohnungen je Geschoss (${typesTxt(plus)} statt ${typesTxt(minus)}), ` +
      `damit ${nz.loudOnlyBedroomUnits ?? 0} statt ${ml.loudOnlyBedroomUnitsHeld} Wohnung(en) mit Schlafraum nur an der lauten Seite. ` +
      `Wohnungsmix des Gebäudes gegenüber dem Ziel: ${devTxt} Prozentpunkte; größte Abweichung ${String(maxPp).replace('.', ',')} Pp ` +
      `(mit gehaltenem Mix ${String(maxHeldPp).replace('.', ',')} Pp, Vorgabe ±${MIX_TOLERANCE_PP} %).`;
    const pre = withoutMixLeftSentence(nz.befund_de);
    nz.befund_de = pre ? `${pre} ${sentence}` : `Regel UMW-L12: ${sentence}`;
  }
}

/** Block, dessen Grundriss aus einer Ersatzteilung stammt (Grundriss-Dienst): Stufe der Kette Teilung.alt (1 = erste Ersatzteilung) */
export interface TeilungAltPick {
  blockIndex: number;
  depth: number;
}

/**
 * Grundriss aus einer Ersatzteilung → Teilung des Gebäudes (Prüfung 17.11.2026: Befund, Kennzahlen, Teilung.noise und Wohnungsgrenzen
 * dürfen keine Teilung zeigen, die keinen Grundriss bekommen hat). Der Grundriss-Dienst rechnet je Block die Kette Teilung → Teilung.alt
 * → …; plant erst eine Ersatzteilung, wird sie hier die Teilung des Blocks (mit dem Rest der Kette als Ersatz). Dazu ein Satz im Befund
 * (UMW-L12), und die Mixangaben der übrigen Eckmodule, die den Mix verlassen (Teilung.noise.mixLeft), werden mit dem neuen Mix neu
 * gerechnet. Nicht übernommen: gesperrte Gebäude (properties.isLocked), Blöcke mit übernommenem Grundriss (floorplanKey) und Stufen
 * ohne Felder (freie Suche an der Galerie, Regel LG-6 – die Felder ergeben sich dort erst aus dem Grundriss). Volumen und Kennzahlen
 * folgen dem Grundriss ohnehin (adoptFloorplan in der App). `changed`: Blöcke mit übernommener Ersatzteilung; leer = Gebäude unverändert.
 */
export function adoptTeilungAlternatives(building: Building, picks: readonly TeilungAltPick[]): { building: Building; changed: number[] } {
  const det = building.detailing as { type?: string; blocks?: Block[] } | undefined;
  if ((building.properties as { isLocked?: boolean } | undefined)?.isLocked || det?.type !== 'detailed' || !det.blocks) return { building, changed: [] };
  const blocks = det.blocks.map((bl) => bl);
  const changed: number[] = [];
  for (const p of picks) {
    const bl = blocks[p.blockIndex];
    // Vorgabe des Nutzers (Grundriss-Editor, Dok. 52 E5) nie still durch eine Ersatzteilung ersetzen (Review 18.11.)
    if (!bl?.teilung || p.depth < 1 || (bl as { floorplanKey?: string }).floorplanKey || bl.teilung.user) continue;
    const before = bl.teilung;
    let t: Teilung | undefined = bl.teilung;
    for (let k = 0; k < p.depth && t; k++) t = t.alt;
    if (!t || !Array.isArray(t.fields) || !t.fields.length || !Array.isArray(before.fields)) continue;
    const next: Teilung = JSON.parse(JSON.stringify(t)) as Teilung;
    if (next.noise) {
      const note = `Grundriss aus der Ersatzteilung: die Teilung mit ${before.fields.length} Wohnungen je Geschoss (${typesTxt(before.fields.map((f) => f.unitType))}) bekam keinen Grundriss; es gilt die Teilung mit ${next.fields.length} Wohnungen (${typesTxt(next.fields.map((f) => f.unitType))}).`;
      next.noise.befund_de = next.noise.befund_de ? `${next.noise.befund_de} ${note}` : `Regel UMW-L12: ${note}`;
    }
    blocks[p.blockIndex] = { ...bl, teilung: next };
    changed.push(p.blockIndex);
  }
  if (!changed.length) return { building, changed };
  const out: Building = { ...building, detailing: { ...(building.detailing as object), blocks } as Building['detailing'] };
  // Mixangaben der Eckmodule, die den Mix verlassen, mit dem Mix nach der Übernahme (Kopien, das Gebäude der Anfrage bleibt unverändert)
  for (let i = 0; i < blocks.length; i++) if (!changed.includes(i) && blocks[i]!.teilung?.noise?.mixLeft) blocks[i] = { ...blocks[i]!, teilung: JSON.parse(JSON.stringify(blocks[i]!.teilung!)) as Teilung };
  const dist = (building as { targets?: { targetUnitDistribution?: TargetUnitDistribution } }).targets?.targetUnitDistribution;
  if (dist) mixLeftReport(blocks, targetShares(dist));
  return { building: out, changed };
}

/**
 * Welche Eckmodule behalten die Wohnungstypen der Teilung ohne Lärm (Regel UMW-L12, Mix ±10 %)? `changed`: Blöcke, deren Eckteilung
 * mit Lärm andere Typen hat; `own`/`blindCounts`: Wohnungen je Typ und Block mit bzw. ohne die Typen nach Lärm; `gain`: gewonnene
 * Schlafräume zur ruhigen Seite je geändertem Block. null, wenn der Mix mit allen Änderungen hält (Grenze: ±10 % bzw. die Abweichung
 * ohne Lärm, wenn diese größer ist); sonst die Auswahl mit der kleinsten Einbuße, die den Mix hält (höchstens 2^10 Auswahlen; ab dem
 * elften geänderten Block behalten alle weiteren ihre Typen), bzw. alle, wenn keine Auswahl reicht.
 */
export function keepNoiseTypes(
  changed: readonly number[],
  own: readonly Record<string, number>[],
  blindCounts: readonly Record<string, number>[],
  gain: readonly number[],
  shares: Record<UnitType, number>,
): Set<number> | null {
  const limit = Math.max(MIX_TOLERANCE_PP, mixDeviationOf(blindCounts, shares)) + 1e-9;
  if (mixDeviationOf(own, shares) <= limit) return null;
  const k = Math.min(changed.length, 10);
  let best: { mask: number; loss: number } | null = null;
  for (let mask = 1; mask < 1 << k; mask++) {
    const counts = own.map((c, i) => {
      const j = changed.indexOf(i);
      return j >= 0 && (j >= k || mask & (1 << j)) ? blindCounts[i]! : c;
    });
    if (mixDeviationOf(counts, shares) > limit) continue;
    let loss = 0;
    for (let j = 0; j < k; j++) if (mask & (1 << j)) loss += gain[j]! + 1e-3;
    if (!best || loss < best.loss - 1e-9) best = { mask, loss };
  }
  return new Set(changed.filter((_, j) => j >= k || !best || best.mask & (1 << j)));
}

/**
 * Zentralkern K8 (Dok. 121 Kernmuster, Hochhaus ab 22 m, Platte etwa 40 × 40 m): Innenrechteck eines geschlossenen rechteckigen Rings
 * mit `properties.centralCore` (Weltkoordinaten), sonst null.
 */
function centralCoreRing(spec: BuildingSpec): V[] | null {
  if (!(spec.properties as { centralCore?: boolean } | undefined)?.centralCore) return null;
  const pts = spec.points;
  // kompaktes Vieleck (generate.compactCoreFootprint): Kern = größtes Rechteck im inneren Vieleck, mindestens 7 m
  const skewQuad = pts.length === 5 && [0, 1, 2, 3].some((i) => { const a = sub(pts[(i + 1) % 4]!, pts[i]!), b = sub(pts[(i + 3) % 4]!, pts[i]!); return Math.abs(a.x * b.x + a.y * b.y) > 0.2 * Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y); });
  if ((pts.length > 5 || skewQuad) && dist(pts[0]!, pts[pts.length - 1]!) < 1e-3 && !spec.widths?.some((x) => Math.abs(x - spec.width) > 1e-6)) {
    const inner = insetPolygon(pts.slice(0, -1), spec.width / 2);
    // kleines Hotel/Wohnheim-Punkthaus (Ring 6,6 m auf 20–23 m, 16.12.2026): Kern wie das Wohn-Punkthaus ab 6 m (Treppe + Aufzug)
    return inner ? innerCoreRect(inner.polygon, 7) ?? innerCoreRect(inner.polygon, 6) : null;
  }
  if (pts.length !== 5 || dist(pts[0]!, pts[4]!) > 1e-3 || spec.widths?.some((x) => Math.abs(x - spec.width) > 1e-6)) return null;
  const q = pts.slice(0, 4);
  for (let i = 0; i < 4; i++) {
    const a = sub(q[(i + 1) % 4]!, q[i]!), b = sub(q[(i + 3) % 4]!, q[i]!);
    if (Math.abs(a.x * b.x + a.y * b.y) > 0.02 * Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)) return null;
  }
  const h = spec.width / 2;
  const inner = q.map((p, i) => {
    const a = norm(sub(q[(i + 1) % 4]!, p)), b = norm(sub(q[(i + 3) % 4]!, p));
    return { x: p.x + h * (a.x + b.x), y: p.y + h * (a.y + b.y) };
  });
  return Math.min(dist(inner[0]!, inner[1]!), dist(inner[1]!, inner[2]!)) >= 12 ? inner : null;
}

/**
 * Körper des Zentralkerns: zwei Hochhauskerne (Sicherheitstreppenraum, Vorraum, Feuerwehraufzug, Aufzug, WC, Schacht –
 * officeCore.hochhausCoreFit) als Hälften quer zur kürzeren Seite, Türen zum Ringflur; dazu die Bruttofläche je Geschoss.
 */
function centralCoreMeshes(c: V[], spec: BuildingSpec, floors: number, innerRing: V[] | null = null): MeshData[] {
  const e0 = sub(c[1]!, c[0]!), e1 = sub(c[2]!, c[1]!);
  const mid = (a: V, b: V): V => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  // teilen über die kürzere Seite: jede Hälfte ist halb so tief und so lang wie die längere Seite
  // kleiner Kern (Vieleck-Solitär, kürzere Seite unter 10 m): ein Kern, nicht geteilt – die Hälften trügen keinen Treppenraum
  const halves: V[][] = Math.min(Math.hypot(e0.x, e0.y), Math.hypot(e1.x, e1.y)) < 10 ? [c] : Math.hypot(e0.x, e0.y) <= Math.hypot(e1.x, e1.y)
    ? [[c[0]!, mid(c[0]!, c[1]!), mid(c[3]!, c[2]!), c[3]!], [mid(c[0]!, c[1]!), c[1]!, c[2]!, mid(c[3]!, c[2]!)]]
    : [[c[0]!, c[1]!, mid(c[1]!, c[2]!), mid(c[0]!, c[3]!)], [mid(c[0]!, c[3]!), mid(c[1]!, c[2]!), c[2]!, c[3]!]];
  const top = spec.firstFloorHeight + Math.max(0, floors - 1) * spec.floorHeight;
  const area = (r: V[]) => Math.abs(signedArea(r));
  const box = (r: V[], z0: number, z1: number) => ({
    positions: [...r.flatMap((p) => [round(p.x, 3), round(p.y, 3), z0]), ...r.flatMap((p) => [round(p.x, 3), round(p.y, 3), z1])],
    indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7],
  });
  const base = { grossInternalArea: 0, netInternalArea: 0, footprintArea: 0, facadeArea: 0, numberOfFloors: floors, unitIndex: -1, unitTypeName: null, buildingId: spec.id, blockIndex: 0 };
  // Aufzugsgruppe (Dok. 121 K8: 4–8 Aufzüge): Büro ein Aufzug je ≈ 3500 m² BGF der Obergeschosse, Hotel/Wohnheim je ≈ 90 Zimmer
  // (≈ 35 m² BGF je Zimmer); je Hälfte die Hälfte, mindestens Feuerwehraufzug + Aufzug
  const w = spec.width;
  const plate = (dist(c[0]!, c[1]!) + 2 * w) * (dist(c[1]!, c[2]!) + 2 * w) - area(c);
  const upper = plate * Math.max(0, floors - 1);
  const office = !lodgingSpecOf(spec.blocks[0]?.floorFunctionIds?.[1] ?? null);
  const need = Math.max(4, Math.min(8, Math.ceil(office ? upper / 3500 : upper / 35 / 90)));
  const lifts = Math.ceil(need / 2);
  const out: MeshData[] = halves.map((r) => ({
    properties: { ...base, type: 'staircase', grossFloorArea: 0, grossInternalArea: round(area(r) * floors, 2), footprintArea: round(area(r), 3), floorIndex: -1, centralCore: true, lifts },
    mesh: box(r, 0, top),
  }) as unknown as MeshData);
  for (let f = 0; f < floors; f++) {
    const z = f === 0 ? 0 : spec.firstFloorHeight + (f - 1) * spec.floorHeight;
    out.push({ properties: { ...base, type: 'GFA', grossFloorArea: round(area(c), 2), floorIndex: f, centralCore: true }, mesh: box(c, z, z + 0.05) } as unknown as MeshData);
  }
  // Vieleck (kompakter Büro-Solitär, Dok. 121 §17.12): Flurstücke zwischen Ring-Innenseite und Kern, je Kante ein Viereck (Strahl vom
  // Kernmittelpunkt; Kernecken als Zwischenpunkte, damit jedes Stück an genau einer Kernseite liegt)
  if (innerRing) {
    const gap = coreGapQuads(innerRing, c);
    for (let f = 0; f < floors; f++) {
      const fn = spec.blocks[0]?.floorFunctionIds?.[f] ?? null;
      const of = !!officeSpec(fn);
      // Hotel/Wohnheim: Flurstücke ohne Bürozonenform (lodgingRooms liest Corridor-Räume ohne officeForm)
      if (!of && !lodgingSpecOf(fn)) continue;
      const z = f === 0 ? 0 : spec.firstFloorHeight + (f - 1) * spec.floorHeight;
      gap.forEach((q) => {
        const a = area(q);
        if (a < 0.5) return;
        // Vorraum ist gebaute Geschossfläche (BGF) wie der Kern
        out.push({ properties: { ...base, type: 'GFA', grossFloorArea: round(a, 2), floorIndex: f, centralCore: true }, mesh: box(q, z, z + 0.05) } as unknown as MeshData);
        out.push({ properties: { ...base, type: 'room', grossInternalArea: round(a, 2), netInternalArea: round(a, 2), floorIndex: f, unitIndex: CORE_LOBBY_UNIT, unitTypeName: 'Corridor', useId: fn, ...(of ? { officeForm: '2B' } : {}), centralCore: true }, mesh: box(q, z, z + spec.floorHeight) } as unknown as MeshData);
      });
    }
  }
  return out;
}

/** Zwischenraum zwischen konvexem Vieleck P und dem Rechteck R darin als Vierecke (Strahlen vom Mittelpunkt von R) */
function coreGapQuads(P0: V[], R: V[]): V[][] {
  const P = signedArea(P0) < 0 ? [...P0].reverse() : P0;
  const Rc = signedArea(R) < 0 ? [...R].reverse() : R;
  const m = { x: Rc.reduce((s, p) => s + p.x, 0) / 4, y: Rc.reduce((s, p) => s + p.y, 0) / 4 };
  const ang = (p: V) => Math.atan2(p.y - m.y, p.x - m.x);
  // Strahl m → Richtung d schneidet konvexes Vieleck Q: weitester Schnittpunkt
  const hit = (Q: V[], d: V): V => {
    let best = 0;
    for (let i = 0; i < Q.length; i++) {
      const a = Q[i]!, b = Q[(i + 1) % Q.length]!;
      const e = sub(b, a), w = sub(a, m);
      const den = d.x * e.y - d.y * e.x;
      if (Math.abs(den) < 1e-12) continue;
      const t = (w.x * e.y - w.y * e.x) / den, u = (w.x * d.y - w.y * d.x) / den;
      if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.max(best, t);
    }
    return { x: m.x + d.x * best, y: m.y + d.y * best };
  };
  const dirs = [...P.map((p) => ang(p)), ...Rc.map((p) => ang(p))].sort((a, b) => a - b).filter((a, i, arr) => i === 0 || a - arr[i - 1]! > 1e-6);
  const outer = dirs.map((a) => hit(P, { x: Math.cos(a), y: Math.sin(a) }));
  const inner = dirs.map((a) => hit(Rc, { x: Math.cos(a), y: Math.sin(a) }));
  return dirs.map((_, i) => { const j = (i + 1) % dirs.length; return [inner[i]!, outer[i]!, outer[j]!, inner[j]!].map((p) => roundPt(p, 3)); });
}

function assembleOnce(spec: BuildingSpec, keepNoiseTypes?: ReadonlySet<number>, mixLeave = false): AssembledBuilding {
  // Hochhaus-Zentralkern K8 (Dok. 121): geschlossener rechteckiger Ring um den Kern – Abschnitte ohne eigene Kerne (floorplan.ts)
  const k8 = centralCoreRing(spec);
  if (k8) spec = { ...spec, cfg: { ...spec.cfg, centralCore: true } };
  const center: V = spec.position
    ? { x: spec.position.x, y: spec.position.y }
    : (() => {
        const bb = bbox(spec.points);
        return { x: round((bb.minX + bb.maxX) / 2, 3), y: round((bb.minY + bb.maxY) / 2, 3) };
      })();
  const rel = (p: V) => roundPt(sub(p, center), 3);
  const shares = targetShares(spec.targetUnitDistribution);
  const counter = spec.counter ?? emptyCounter();
  const blocks: Block[] = [];
  const meshDatas: MeshData[] = [];
  const lineDatas: LineData[] = [];
  const plans: PlanBlockResult[] = [];
  spec.blocks.forEach((bs, index) => {
    const centerline = bs.centerline.map(rel);
    // Tiefe je Schenkel: die Tiefe des ersten Segments steuert Typologie/Variante (bei Ecken der Schenkel mit dem Kern)
    const widths = bs.widths?.length ? bs.widths.slice(0, Math.max(1, centerline.length - 1)) : undefined;
    const bw = widths?.[0] ?? spec.width;
    const ownWidths = !!widths && widths.some((x) => Math.abs(x - spec.width) > 1e-6);
    // Flächenschätzung einer Ecke mit verschieden tiefen Schenkeln: Tiefe nach Schenkellänge gewichtet
    const wEff = widths && widths.length > 1 && centerline.length === widths.length + 1
      ? (() => {
          let sl = 0;
          let sw = 0;
          for (let i = 0; i < widths.length; i++) {
            const l = dist(centerline[i], centerline[i + 1]);
            sl += l;
            sw += l * widths[i];
          }
          return sl > 0 ? sw / sl : bw;
        })()
      : bw;
    const floors = Math.max(1, Math.round(bs.numberOfFloors));
    // Knotenmodul (Dok. 70): Keil und Fugenabschnitte einer stumpfen Ecke – eigene Teilung (knot.ts), keine Variantenwahl
    if (bs.typologyId === KEIL_ID || bs.typologyId === FUGE_ID) {
      const coreD = keilCoreDepth(floors, spec.firstFloorHeight, spec.floorHeight);
      const nb = bs.typologyId === FUGE_ID ? keilNeighbour(spec.blocks, index) : null;
      const g = bs.typologyId === KEIL_ID ? keilGeom(centerline, bw, coreD) : nb ? keilGeom(spec.blocks[nb.index]!.centerline.map(rel), bw, coreD) : null;
      if (g) {
        const ffIds = adjustFloorFunctions(bs.floorFunctionIds, floors);
        const plan = planKnotBlock({
          role: bs.typologyId === KEIL_ID ? 'keil' : 'fuge', centerline, width: bw, keil: g, ...(nb ? { side: nb.side, keilIndex: nb.index } : {}),
          numberOfFloors: floors, firstFloorHeight: spec.firstFloorHeight, ...lodgingAxisIn(spec), floorHeight: spec.floorHeight, floorFunctionIds: ffIds,
          buildingId: spec.id, blockIndex: index, cfg: spec.cfg, zOffset: bs.zOffset ?? 0,
        });
        // Keil am stumpfen Knick (Nutzer 11.12.2026, Freiformen: Winkel 135°, „Eckwohnung im Keil: kein Grundriss hält nach dem Setzen
        // auf die Schräge“): Ersatz mit derselben Feldaufteilung, jede Wohnung eine Stufe kleiner
        if (plan.teilung?.fields.length && !plan.teilung.alt && bs.typologyId === KEIL_ID) {
          const ORDER: UnitType[] = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
          const fields = plan.teilung.fields.map((f) => {
            const k = ORDER.indexOf(f.unitType as UnitType);
            return k > 0 ? { ...f, unitType: ORDER[k - 1]! } : f;
          });
          if (fields.some((f, i) => f.unitType !== plan.teilung!.fields[i]!.unitType)) plan.teilung.alt = { ...plan.teilung, fields } as Teilung;
        }
        for (const u of plan.units) if (u.floor > 0) counter[u.type] += 1;
        plans.push(plan);
        meshDatas.push(...plan.meshDatas);
        lineDatas.push(...plan.lineDatas);
        blocks.push({
          centerline,
          ...(ownWidths ? { widths } : {}),
          typologyId: bs.typologyId,
          variantId: '1',
          numberOfFloors: floors,
          floorsBelowLevelZero: bs.floorsBelowLevelZero ?? 0,
          firstFloorHeight: spec.firstFloorHeight,
          floorHeight: spec.floorHeight,
          isFlipped: false,
          isMirrored: false,
          zOffset: bs.zOffset ?? 0,
          floorFunctionIds: ffIds,
          roof: bs.roof ?? { type: 'flat' },
          ...(plan.teilung ? { teilung: plan.teilung } : {}),
          ...(bs.sideNoise ? { sideNoise: bs.sideNoise } : {}),
          ...(bs.sunSides ? { sunSides: bs.sunSides } : {}),
        });
        return;
      }
    }
    const fam = getFamily(bs.typologyId);
    let typologyId = bs.typologyId;
    let variantId = '1';
    let units = getVariant(bs.typologyId, '1').units;
    const floorFunctionIds = adjustFloorFunctions(bs.floorFunctionIds, floors);
    let altPick: (() => { typologyId: string; variantId: string; units: UnitType[] }) | null = null;
    let altFallback: ((primary: Teilung, primarySig?: string) => Teilung[]) | null = null;
    let lgAltPick: (() => { typologyId: string; variantId: string; units: UnitType[] }[]) | null = null;
    // Gebäude mit Tiefe je Schenkel: auch gerade Abschnitte bekommen eine Ersatzteilung (Ring 80 × 62 m, 96°: ein 13-m-Abschnitt
    // mit der Teilung 2 Zi/1 Zi/1 Zi blieb ohne Grundriss, die nächste Variante des Mix plant)
    const altStraight = !bs.corner && !!spec.widths?.some((x) => Math.abs(x - spec.width) > 1e-6);
    // Laubengang-Eckabschnitt: `flipped` legt die Galerie des zweiten Arms an die Außenseite der Drehung (Regel LG-7a; der erste Arm
    // hat sie immer an der Innenseite, floorplan.ts); ohne Angabe beide an der Innenseite. Galerieseite ohne Angabe der Segmentierung
    // nach der Tiefe des Abschnitts (Tiefe je Schenkel: bw, nicht die Gebäudetiefe)
    const lgCornerBlock = !!bs.corner && isLaubengangId(bs.typologyId);
    // Regel UMW-L12: Lärmwerte je Seite (eigene Angabe vor Umweltdienst) für die Teilung. Die Kernseite gerader Abschnitte bleibt (Kern
    // zum Hof im Blockrand): mit dem Kern an der lauten Seite legte der Generator in Leipziger 1 die Wohnküche an den Hof und ebenso
    // viele Schlafräume an die Straße wie vorher (Messung 16.11.2026, B2/B3/B6/B7)
    const sideNoise = mergeSideNoise(bs.sideNoise, bs.serviceNoise);
    // (mit der Kernvorgabe des Verbunds, Dok. 69 §8 – sie gilt für jede Probeteilung wie die Lärmwerte)
    // Regel BES-T1: dunkle Längsseite wie die laute Seite (planBlock: nur ohne Lärmlage)
    // gerechnete Sonnenstunden (Besonnung verbessern) vor der reinen Himmelsrichtung (Nutzer 17.12.2026)
    const sunSides = bs.sunSides ?? orientationSunSides(centerline, spec.rotation ?? 0);
    const sunRule = !!sunSides && !(sideNoise && blockNoisePlan(sideNoise)) && !!blockSunPlan(sunSides);
    // Hotel/Wohnheim (Dok. 121, Nutzer 16.12.2026): kein Kern an der verdeckten Strecke – dort läuft der Flur des anstoßenden Flügels
    // als Querflur in den Mittelflur (floorplan.ts, Beherbergung); der Kern an der Stoßstelle hatte Türen ohne Flur dahinter
    const lodgingBs = (bs.floorFunctionIds ?? []).some((fn) => !!lodgingSpecOf(fn)) && (bs.floorFunctionIds ?? []).every((fn) => fn === 'commercial' || !!lodgingSpecOf(fn));
    const coreAtIn = bs.coreAt && !lodgingBs ? bs.coreAt : undefined;
    const noiseIn = { ...(sideNoise ? { sideNoise } : {}), ...(sunSides ? { sunSides } : {}), ...((sideNoise || sunRule) && keepNoiseTypes?.has(index) ? { noiseKeepTypes: true } : {}), ...(coreAtIn ? { coreAt: coreAtIn.x } : {}), ...(bs.jointEnds ? { jointEnds: bs.jointEnds } : {}), ...(lodgingBs && bs.coveredRuns?.length ? { coveredRuns: bs.coveredRuns } : {}) };
    let flipped = coreAtIn && !lgCornerBlock ? coreAtIn.left : lgCornerBlock ? (bs.lgArmBOuter ?? bs.isFlipped ?? false) : bs.isFlipped ?? chooseCoreSide(centerline, spec.points.map(rel), spec.rotation ?? 0, spec.courtyardHint ? rel(spec.courtyardHint) : undefined, { gallery: isLaubengangId(bs.typologyId), courtGallery: bs.courtGallery ?? bw < THROUGH_MIN_DEPTH - 1e-6 });
    const flipped0 = flipped;
    if (bs.typologyId !== GENERIC_ID && fam) {
      if (bs.variantId) {
        const v = getVariant(bs.typologyId, bs.variantId);
        variantId = v.variantId;
        units = v.units;
      } else {
        const length = polylineLength(centerline);
        const joint =
          bs.allowFamilyChange && !bs.corner
            ? chooseTypologyForMix({ width: bw, length, startGable: bs.startGable, endGable: bs.endGable, corner: false, laubengang: !!fam.laubengang, mittelgang: !!fam.mittelgang, ...(fam.hochhausC ? { hochhausC: true } : {}) }, spec.cfg, floors - 1, counter, shares)
            : null;
        const v =
          joint ??
          chooseVariant(bs.typologyId, estimateFloorNia(length, wEff, spec.cfg, fam.spans, bs.startGable, bs.endGable, bs.corner, !!fam.laubengang), floors - 1, counter, shares, {
            length,
            width: bw,
            cfg: spec.cfg,
          });
        // Dok. 41 Schritt 1e: die besten Varianten wirklich auslegen und die erste nehmen, deren durchgesteckte Felder in
        // der gemessenen Spanne des Grundrissgenerators liegen (sonst die mit den wenigsten Feldern außerhalb)
        const vFam = getFamily(v.typologyId) ?? fam;
        const avail = estimateFloorNia(length, wEff, spec.cfg, vFam.spans, bs.startGable, bs.endGable, bs.corner, !!vFam.laubengang);
        const ranked = rankVariants(v.typologyId, avail, floors - 1, counter, shares, { length, width: bw, cfg: spec.cfg });
        // Eckmodule: alle Varianten prüfen (die Teilung ist zwischengespeichert; die Eckteilung entscheidet, ob eine Variante geht)
        // Eckmodule: auch die Varianten der anderen Eck-Typologie (AF3_c_corner / AF3_cm_corner werden beim Segmentieren nur abwechselnd
        // vergeben; AF3_cm_corner hat drei Varianten – Staging-Ring 14.11.2026: keine davon teilte die Ecke regelkonform, viele der anderen)
        const otherCorner = bs.corner && !fam.laubengang
          ? CORNER_IDS.filter((id) => id !== v.typologyId && getFamily(id)).flatMap((id) => rankVariants(id, avail, floors - 1, counter, shares, { length, width: bw, cfg: spec.cfg }))
          : [];
        // Laubengang: alle Varianten aller Laubengang-Familien (die Ampel je Feld entscheidet – die Mix-Reihung allein wählt sonst
        // 3-Zi-Wohnungen, die an der Galerie nicht planbar sind), auch außerhalb der gemessenen Abschnittslänge: ein 30-m-Riegel bei
        // 11 m Tiefe ist mitunter nur mit drei Wohnungen planbar, LG3 ist aber auf 19–28 m gemessen
        // (Laubengang-Ecke: nur die Laubengang-Eckfamilien)
        const lgCtx = { width: bw, length, startGable: bs.startGable, endGable: bs.endGable, corner: !!bs.corner, laubengang: true };
        // (Eckkern mit Laubengängen: die Familie folgt der Länge des Winkels – keine Ersatzfamilien)
        const otherLg = fam.laubengang && !fam.eckkern
          // Weg C am Laubengang (Dok. 81 §18): nur die Familien mit zwei Treppenräumen untereinander, sonst nur die übrigen
          ? [...FAMILIES, ...customFamiliesOf(spec.cfg)].filter((f) => f.laubengang && !!f.corner === !!bs.corner && !!f.hochhausC === !!fam.hochhausC && !!f.eckkern === !!fam.eckkern && f.id !== v.typologyId
            // Dok. 81 §24: Weg C mit drei Kernen (über 44 m) nur in der Länge der Familie – breitere Wohnungen überschreiten die 50 m zum
            // Feuerwehraufzug; bis 44 m (zwei Kerne) nur die Familien mit zwei Kernen (LGC6_a/LGC7_a). §25: Abschnitte an einer
            // Haustrennwand (70–88 m) dürfen auf die Familien nur mit 1 und 2 Zi ausweichen – sonst bleibt am Kern K1-G ein zu
            // langes Feld ohne Grundriss
            && (!fam.hochhausC || (lgCtx.length <= 44.5
              ? f.ranges.some((r) => r.L[0] <= 44.5) || !(bs.startGable && bs.endGable)
              : familyFits(f, lgCtx))))
              // gemessene Abschnittslänge zuerst, die übrigen erst danach
              .sort((a, b) => Number(!familyFits(a, lgCtx)) - Number(!familyFits(b, lgCtx))).flatMap((f) => rankVariants(f.id, familyNia(f, lgCtx, spec.cfg), floors - 1, counter, shares, { length, width: bw, cfg: spec.cfg }))
          : [];
        // gerade Abschnitte: bis 40 Varianten in der Reihenfolge des Mix (vorher 12). Die erste ohne nicht planbares Feld gewinnt –
        // dieselbe wie bisher, wenn eine der ersten zwölf planbar ist; sonst blieb ein rot markiertes Feld stehen, obwohl eine planbare
        // Variante existiert (Ring 72 × 58 m mit 14 m tiefem Südschenkel: Abschnitt 24,9 m mit 4-Zi-Feld 10,3 m ohne Grundriss)
        // Gebäude mit Tiefe je Schenkel: gerade Abschnitte auch mit den anderen Spänner-Familien dieser Länge und Tiefe (nach der eigenen
        // Familie). Die Abschnittslängen ergeben sich an Ecken zwischen verschieden tiefen Schenkeln anders als bei einheitlicher Tiefe
        // (Leipziger 1 mit 12/14 m: Abschnitt 17,0 m × 14 m als Zweispänner mit zwei 4-Zi-Feldern 9,5 × 13,3 m ohne Grundriss, der
        // Dreispänner plant)
        const spCtx = { width: bw, length, startGable: bs.startGable, endGable: bs.endGable, corner: false, laubengang: false };
        const otherSp = altStraight && !fam.laubengang
          ? feasibleFamilies(spCtx, spec.cfg).filter((f) => f.id !== v.typologyId && !f.laubengang).flatMap((f) => rankVariants(f.id, familyNia(f, spCtx, spec.cfg), floors - 1, counter, shares, { length, width: bw, cfg: spec.cfg }).slice(0, 12))
          : [];
        // Mittelgang (Dok. 63): auch die anderen Mittelgang-Familien dieser Länge (mehr oder weniger Wohnungen am Flur)
        const mgCtx = { width: bw, length, startGable: bs.startGable, endGable: bs.endGable, corner: false, mittelgang: true };
        const otherMg = fam.mittelgang
          ? [...FAMILIES, ...customFamiliesOf(spec.cfg)].filter((f) => f.mittelgang && f.id !== v.typologyId && familyFits(f, mgCtx)).flatMap((f) => rankVariants(f.id, familyNia(f, mgCtx, spec.cfg), floors - 1, counter, shares, { length, width: bw, cfg: spec.cfg }).slice(0, 16))
          : [];
        const own = [v, ...ranked.filter((c) => c.variantId !== v.variantId)];
        // Laubengang: bis 120 Kandidaten (Zweig Laubengang), Eckmodule 80, gerade Spänner-Abschnitte 40 (Zweig Tiefe je Schenkel)
        const candidates = [...own.slice(0, otherSp.length ? 28 : own.length), ...otherCorner, ...otherLg, ...otherMg, ...otherSp].slice(0, fam.laubengang ? 120 : bs.corner ? 80 : 40);
        // Probeläufe zwischengespeichert: die Ersatzteilung (unten) und die Wahl ohne 4-Zi-Eckmuster prüfen dieselben Kandidaten
        const trials = new Map<string, ReturnType<typeof planBlock>>();
        const evalTrial = (c: (typeof candidates)[number], noL4Skew: boolean, excludeCorner?: string[], flip = flipped) => {
          // Schlüssel nach der Kernseite relativ zur ersten Wahl (`flipped` kann danach wechseln: Kern als Puffer, Regel UMW-L12)
          const tk = `${c.typologyId}|${c.variantId}|${noL4Skew ? 1 : 0}${flip === flipped0 ? '' : '|f'}${excludeCorner?.length ? '|' + excludeCorner.join('/') : ''}`;
          const trial = trials.get(tk) ?? planBlock({
            centerline, width: bw, widths, typologyId: c.typologyId, variantId: c.variantId, units: c.units, numberOfFloors: floors,
            firstFloorHeight: spec.firstFloorHeight, ...lodgingAxisIn(spec), floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
            blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped: flip, covered: bs.covered, noL4Skew, ...noiseIn,
            ...(excludeCorner?.length ? { excludeCorner } : {}),
          });
          trials.set(tk, trial);
          // übergroße oder zu kleine Wohnungen (z. B. am Eckkern) zählen wie nicht planbare Felder
          // Wohnungen ohne Kernkontakt (z. B. vier Wohnungen in einer zu kurzen Ecke) zählen ebenso
          // Laubengang: jede Wohnung liegt an der Galerie (Eingang dort), nicht am Kern
          const noAccess = trial.teilung?.access === 'laubengang' || trial.teilung?.access === 'mittelgang' ? 0 : trial.layout.tiles.filter((t) => t.length && coreContact(t, trial.layout.cores) < 0.99).length;
          const floor0 = trial.units[0]?.floor;
          const offBand = trial.units.filter((u) => u.floor === floor0).filter((u) => { const r = UNIT_SIZES[u.type]; return !!r && (u.area < r.min * 0.93 || u.area > r.max * 1.07); }).length;
          // hart: nicht planbare Felder, Wohnungen ohne Kern, verletzte Eckregeln; dazu Wohnungen außerhalb des Flächenbands
          const hard = (trial.teilung
            ? teilungInfeasibleFields({ teilung: trial.teilung, centerline, width: bw, outerWallThickness: spec.cfg.outerWallThickness, startGable: !!bs.startGable, endGable: !!bs.endGable })
            : 0) + noAccess + trial.cornerViolations;
          return { trial, bad: hard + offBand, hard, offBand };
        };
        const choose = (noL4Skew: boolean, list = candidates, flip = flipped, skip?: (c: (typeof candidates)[number]) => boolean) => {
        let pick = v;
        let pickBad = Infinity;
        for (const c of list) {
          if (skip?.(c)) continue;
          const { bad } = evalTrial(c, noL4Skew, undefined, flip);
          if (bad < pickBad) {
            pick = c;
            pickBad = bad;
          }
          if (bad === 0) break;
        }
        return { pick, bad: pickBad };
        };
        const { pick } = choose(false);
        // Laubengang bleibt Laubengang (Regel LG-5, Prüfung 15.11.2026): kein Wechsel auf den Spänner, wenn keine Variante lauter
        // planbare Felder hat – die Rückfallebenen der Teilung (andere Wohnungsfolge, dann freie Suche an derselben Galerie, siehe
        // unten) sichern den Grundriss, und 3D, Kennzahlen und Grundriss zeigen dieselbe Erschließung
        altPick = bs.corner && !fam.laubengang ? () => choose(true).pick : null;
        // Laubengang: Ersatzteilung mit einer anderen planbaren Wohnungsfolge an derselben Galerie (Rückfallebene des Servers,
        // wenn der Generator die erste Teilung nicht plant – z. B. je nach Himmelsrichtung andere Muster)
        // Laubengang-Ecken (Regel LG-6a, Prüfung 15.11.2026: schiefe Ecken bei 10 m): bis zu LG_CORNER_ALTS Ersatzteilungen mit je
        // anderer Wohnungsfolge und lauter planbaren Feldern – die Ampel misst gerade Felder; an der schiefen Ecke scheiterte der
        // Generator mitunter an einem grünen Eckfeld (3-Zi-Feld 9,8 × 7,8 m mit Schräge, Diele über die letzte Tür hinaus), und mit nur
        // einer Ersatzteilung fiel die Ecke auf die freie Suche mit fast nur 1-Zi-Wohnungen
        if (isLaubengangId(pick.typologyId)) {
          const seen = new Set([pick.units.join(',')]);
          const lgList = candidates.filter((c) => isLaubengangId(c.typologyId));
          lgAltPick = () => {
            const out: { typologyId: string; variantId: string; units: UnitType[] }[] = [];
            for (let i = 0; i < (bs.corner ? LG_CORNER_ALTS : 1); i++) {
              const r = choose(false, lgList, flipped, (c) => seen.has(c.units.join(',')));
              if (r.bad !== 0) break;
              seen.add(r.pick.units.join(','));
              out.push(r.pick);
            }
            return out;
          };
        }
        // Ecke zwischen verschieden tiefen Schenkeln: für ihre Teilung gibt es keine Messung (Eckprüfstand nur gleich tief). Ersatz
        // für den Server, falls die gewählte Teilung keinen Grundriss bekommt: die regelkonforme Teilung mit anderen Feldern und den
        // wenigsten mehrteiligen (L-)Feldern, danach den wenigsten Wohnungen außerhalb des Flächenbands (Ring 80 × 62 m, 84°-Ecke
        // 13/14 m: drei L-Felder ohne Grundriss, die Teilung 1 Zi/Studio/1 Zi/1 Zi mit einem L-Feld plant). Gerade Abschnitte eines
        // Gebäudes mit Tiefe je Schenkel: die nächste planbare Variante des Mix mit anderen Feldern. Laubengang hat seine eigene Kette
        // (lgAltPick, Regel LG-6/6a: andere Wohnungsfolge an derselben Galerie, zuletzt die Galerie ohne Kerne und Felder).
        // Auch gleich tiefe Ecken (Nutzer 13.12.2026, Leipziger 1: „ein Ecktreppenhaus erschließt vier Wohnungen in beiden Schenkeln“ –
        // Darmstadt 13,5 m: drei Felder, zwei davon L um die Ecke ohne Grundriss; die Kette bietet die Teilung mit den wenigsten L-Feldern an)
        if ((bs.corner || altStraight) && !fam.laubengang) {
          altFallback = (primary: Teilung, primarySig?: string) => {
            const primaryKey = JSON.stringify(primary.fields);
            const found: { t: Teilung; score: number; order: number }[] = [];
            const keys = new Set<string>([primaryKey]);
            const score = (t: Teilung, offBand: number): number => (bs.corner ? t.fields.filter((f) => f.rects.length > 1).length * 10 : 0) + offBand;
            const consider = (trial: ReturnType<typeof planBlock>, hard: number, offBand: number) => {
              if (hard !== 0 || !trial.teilung) return;
              const k = JSON.stringify(trial.teilung.fields);
              if (keys.has(k)) return;
              keys.add(k);
              found.push({ t: trial.teilung, score: score(trial.teilung, offBand), order: found.length });
            };
            // Laufzeit: nach einem Fund höchstens noch einige neue Probeläufe (die Kandidaten stehen in der Reihenfolge des Mix)
            let fresh = 0;
            for (const c of candidates) {
              if (found.length && fresh >= (bs.corner ? 16 : 8)) break;
              if (!trials.has(`${c.typologyId}|${c.variantId}|0`)) fresh++;
              const { trial, hard, offBand } = evalTrial(c, false);
              consider(trial, hard, offBand);
              // ohne L-Feld und ohne Wohnung außerhalb des Flächenbands gibt es keine bessere (spart Probeläufe)
              if (!bs.corner && found.some((f) => f.score === 0)) break;
            }
            // Ecke: die anderen Feldaufteilungen derselben Ecke (die Eckteilung leitet die Typen aus den Flächen ab – oft ergeben alle
            // Varianten dieselbe Aufteilung). Bis zu drei Runden; jede schließt die schon gefundenen aus (Leipziger 1 mit 12/14 m, 84°-Ecke:
            // die gewählte Teilung und die ohne L-Feld planen nicht, die beiden mit einem 2-Zi-L-Feld schon)
            if (bs.corner && primarySig && found.length < MAX_ALT_CHAIN) {
              const seenShares = new Set<string>();
              const distinct = candidates.filter((c) => {
                const k = c.units.map((u) => UNIT_SIZES[u].nominal).sort((a, b) => a - b).join(',');
                if (seenShares.has(k)) return false;
                seenShares.add(k);
                return true;
              }).slice(0, 4);
              const excl = [primarySig];
              for (let round = 0; round < 3 && found.length < MAX_ALT_CHAIN; round++) {
                const sigs: string[] = [];
                for (const c of distinct) {
                  const { trial, hard, offBand } = evalTrial(c, false, excl.slice());
                  if (!trial.cornerSig) continue;
                  if (!excl.includes(trial.cornerSig) && !sigs.includes(trial.cornerSig)) sigs.push(trial.cornerSig);
                  consider(trial, hard, offBand);
                }
                if (!sigs.length) break;
                excl.push(...sigs);
              }
            }
            // Kette für den Server: die besten (wenigsten L-Felder, dann Wohnungen außerhalb des Flächenbands, dann Mix-Reihenfolge)
            return found.sort((a, b) => a.score - b.score || a.order - b.order).slice(0, MAX_ALT_CHAIN).map((f) => f.t);
          };
        }
        typologyId = pick.typologyId;
        variantId = pick.variantId;
        units = pick.units;
      }
      for (const u of units) counter[u] += Math.max(0, floors - 1);
    } else if (!fam) {
      units = [];
    }
    // Regel UMW-L12, Kern als Puffer: gerade Spänner-Abschnitte mit drei und mehr Wohnungen haben vor dem Kern eine Wohnung nur an
    // einer Längsseite – mit dem Kern an der lauten Seite liegt sie zur ruhigen Seite. Die andere Kernseite gilt, wenn sie weniger
    // Wohnungen mit Schlafraum ohne ruhige Fassade hat (bei Gleichstand weniger Wohnungen nur an der lauten Seite, auch 1 Zi) und nicht
    // mehr Felder außerhalb der gemessenen Spannen oder ohne Kernzugang.
    // Zweispänner behalten die Kernseite (beide Wohnungen durchgesteckt; mit dem Kern an der lauten Seite legte der Generator in
    // Leipziger 1 die Wohnküche an den Hof, Messung 16.11.2026)
    if ((sunRule || (sideNoise && blockNoisePlan(sideNoise))) && !bs.coreAt && !bs.corner && fam && !fam.laubengang && typologyId !== GENERIC_ID && units.length >= 3) {
      const trialOf = (flip: boolean) => {
        const t = planBlock({
          centerline, width: bw, widths, typologyId, variantId, units, numberOfFloors: floors, firstFloorHeight: spec.firstFloorHeight, ...lodgingAxisIn(spec), floorHeight: spec.floorHeight,
          floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable, blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0,
          flipped: flip, covered: bs.covered, ...noiseIn,
        });
        const hard = (t.teilung ? teilungInfeasibleFields({ teilung: t.teilung, centerline, width: bw, outerWallThickness: spec.cfg.outerWallThickness, startGable: !!bs.startGable, endGable: !!bs.endGable }) : 0) +
          t.layout.tiles.filter((x) => x.length && coreContact(x, t.layout.cores) < 0.99).length;
        // Besonnung: jede Wohnung nur an der dunklen Seite zählt (auch 1 Zi)
        const so = t.teilung?.sun?.darkOnly;
        return { lob: so ?? t.teilung?.noise?.loudOnlyBedroomUnits ?? 0, lo: so ?? t.teilung?.noise?.loudOnly ?? 0, hard };
      };
      const cur = trialOf(flipped);
      if (cur.lo > 0) {
        const other = trialOf(!flipped);
        if ((other.lob < cur.lob || (other.lob === cur.lob && other.lo < cur.lo)) && other.hard <= cur.hard) flipped = !flipped;
      }
    }
    const plan = planBlock({
      centerline,
      width: bw,
      widths,
      typologyId,
      variantId,
      units,
      numberOfFloors: floors,
      firstFloorHeight: spec.firstFloorHeight, ...lodgingAxisIn(spec),
      floorHeight: spec.floorHeight,
      floorFunctionIds,
      startGable: bs.startGable,
      endGable: bs.endGable,
      blockIndex: index,
      buildingId: spec.id,
      cfg: spec.cfg,
      zOffset: bs.zOffset ?? 0,
      flipped,
      covered: bs.covered,
      ...noiseIn,
      ...(sideNoise || sunRule ? { noiseReport: true, ...(mixLeave ? {} : { noiseHoldMix: true }) } : {}),
      ...(bs.mitre ? { mitre: bs.mitre } : {}),
    });
    // schiefe Ecke mit 4-Zi-Eckmuster (Nutzer 14.11.2026): die Teilung, die ohne das Muster gewählt würde, als Ersatz – der Server
    // rechnet sie, wenn die Ecke mit dem 4-Zi-Muster keinen Grundriss bekommt (Eck-Matrix: 88°/92° plant, 96° nicht immer)
    if (plan.skewL4 && plan.teilung) {
      const a = altPick ? altPick() : { typologyId, variantId, units };
      const alt = planBlock({
        centerline, width: bw, widths, typologyId: a.typologyId, variantId: a.variantId, units: a.units, numberOfFloors: floors,
        firstFloorHeight: spec.firstFloorHeight, ...lodgingAxisIn(spec), floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
        blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped, covered: bs.covered, noL4Skew: true, ...noiseIn,
      }).teilung;
      if (alt && JSON.stringify(alt.fields) !== JSON.stringify(plan.teilung.fields)) plan.teilung.alt = alt;
    }
    // Ersatzteilungen der Tiefe je Schenkel an die Kette hängen (hinter die des 4-Zi-Eckmusters), höchstens MAX_ALT_CHAIN insgesamt
    if (altFallback && plan.teilung && (plan.cornerViolations === 0 || bs.corner)) {
      let tail: Teilung = plan.teilung;
      let n = 0;
      const have = new Set<string>([JSON.stringify(plan.teilung.fields)]);
      while (tail.alt && n < MAX_ALT_CHAIN) {
        tail = tail.alt;
        have.add(JSON.stringify(tail.fields));
        n++;
      }
      for (const a of altFallback(plan.teilung, plan.cornerSig)) {
        if (n >= MAX_ALT_CHAIN) break;
        if (have.has(JSON.stringify(a.fields))) continue;
        const copy: Teilung = { ...a };
        delete copy.alt;
        tail.alt = copy;
        tail = copy;
        n++;
      }
    }
    // knapp gefüllte gerade Abschnitte (Nutzer 11.12.2026, Freiformen: 30 × 12-m-Riegel, Zeilenpaare): die Typen der Felder ergeben
    // sich aus ihrer Fläche, ihre Mindestflächen liegen dann oft über 0,95 · NUF (Generatorregel D-11) – der Abschnitt bekam keinen
    // Grundriss. Ersatz am Ende der Kette: dieselbe Länge mit einer Wohnung weniger
    if (plan.teilung?.fields.length && !bs.corner && plan.teilung.access !== 'laubengang' && centerline.length === 2) {
      const fs = plan.teilung.fields;
      const area = fs.reduce((s0, f) => s0 + f.rects.reduce((s1, r) => s1 + Math.abs(signedArea(r)), 0), 0);
      const minSum = fs.reduce((s0, f) => s0 + (UNIT_SIZES[f.unitType as UnitType]?.min ?? 0), 0);
      // ohne andere Ersatzteilung immer (Z: AF3 20,4 m 1/2/2 Zi ohne Grundriss), Zweispänner mit der kleinsten Folge zweier Wohnungen
      const target = fs.length >= 3 ? fs.length - 1 : 2;
      if (fs.length >= 2 && (minSum > TIGHT_FIELDS_RATIO * area || !plan.teilung.alt)) {
        const length = polylineLength(centerline);
        const ctx = { width: bw, length, startGable: bs.startGable, endGable: bs.endGable, corner: false };
        let pick: { typologyId: string; variantId: string; units: UnitType[] } | null = null;
        // Familien mit einer Spanne weniger, die zur Tiefe passen (die Länge liegt oft über ihrem Fenster: 26 m für drei Wohnungen),
        // je Familie die Folge mit der kleinsten Summe der Mindestflächen
        const minOf = (us: readonly UnitType[]) => us.reduce((s0, u) => s0 + UNIT_SIZES[u].min, 0);
        let pickMin = Infinity;
        for (const f of [...feasibleFamilies(ctx, spec.cfg), ...FAMILIES]) {
          if (f.spans !== target || f.laubengang || f.mittelgang || f.corner) continue;
          if (!f.ranges.some((r) => bw >= r.w[0] - 1e-6 && bw <= r.w[1] + 1e-6)) continue;
          for (const v of rankVariants(f.id, familyNia(f, ctx, spec.cfg), floors - 1, counter, shares, { length, width: bw, cfg: spec.cfg })) {
            const m = minOf(v.units);
            if (m < pickMin - 1e-9) {
              pickMin = m;
              pick = { typologyId: v.typologyId, variantId: v.variantId, units: [...v.units] };
            }
          }
          if (pick) break;
        }
        const alt = pick
          ? planBlock({
              centerline, width: bw, widths, typologyId: pick.typologyId, variantId: pick.variantId, units: pick.units, numberOfFloors: floors,
              firstFloorHeight: spec.firstFloorHeight, ...lodgingAxisIn(spec), floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
              blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped, covered: bs.covered, ...noiseIn,
            }).teilung
          : undefined;
        if (alt?.fields.length && (alt.fields.length < fs.length || alt.fields.map((f) => f.unitType).join() !== fs.map((f) => f.unitType).join())) {
          let tail: Teilung = plan.teilung;
          let n = 0;
          while (tail.alt) {
            tail = tail.alt;
            n++;
          }
          if (n < MAX_ALT_CHAIN + 1) {
            const copy: Teilung = { ...alt };
            delete copy.alt;
            tail.alt = copy;
          }
        }
      }
    }
    // Punkthaus (Windrad um den Kern): Ersatz mit höchstens 2 Zi in schmalen Feldern (Nutzer 11.12.2026, Freiformen: tiefes Punkthaus
    // 16 × 22 m – das 3-Zi-Feld 7,3 × 10,3 m plant nicht; ein gerader Dreispänner bei 16 m Tiefe auch nicht)
    if (plan.teilung?.fields.length && !bs.corner && bs.startGable && bs.endGable && centerline.length === 2 && plan.teilung.access !== 'laubengang' && isPointBlock(1, polylineLength(centerline), bw, true, true)) {
      const alt = planBlock({
        centerline, width: bw, widths, typologyId, variantId, units, numberOfFloors: floors,
        firstFloorHeight: spec.firstFloorHeight, ...lodgingAxisIn(spec), floorHeight: spec.floorHeight, floorFunctionIds, startGable: true, endGable: true,
        blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped, covered: bs.covered, pointNarrowCap: true, ...noiseIn,
      }).teilung;
      if (alt?.fields.length && JSON.stringify(alt.fields) !== JSON.stringify(plan.teilung.fields)) {
        const copy: Teilung = { ...alt, ...(plan.teilung.alt ? { alt: plan.teilung.alt } : {}) };
        if (!plan.teilung.alt) delete copy.alt;
        plan.teilung.alt = copy;
      }
    }
    // 5 Zi in einem Feld (Nutzer 11.12.2026, Freiformen: Parallelogramm, 5 Zi 7,90 × 13,30 m am schrägen Giebel; Z, Ersatz mit zwei
    // Wohnungen auf 20 m, 5 Zi 10,9 × 12,8 m – ohne Grundriss): hinter jede Teilung der Kette mit 5 Zi dieselben Felder, 5 Zi als 4 Zi
    if (plan.teilung && !bs.corner && plan.teilung.access !== 'laubengang') {
      const chain: Teilung[] = [];
      for (let t: Teilung | undefined = plan.teilung; t; t = t.alt) chain.push(t);
      for (const t of chain) {
        if (!t.fields.some((f) => f.unitType === '4-bed')) continue;
        const { alt: rest, ...base } = t;
        const down = { ...base, fields: t.fields.map((f) => (f.unitType === '4-bed' ? { ...f, unitType: '3-bed' as UnitType } : f)) } as Teilung;
        if (rest) down.alt = rest;
        t.alt = down;
      }
    }
    // Abschnitt ganz ohne Ersatz (U: Zweispänner 13,8 m mit 2 × 3 Zi ohne Grundriss): dieselben Felder je eine Stufe kleiner. Auch
    // am Eckabschnitt (Nutzer 13.12.2026, gezeichnete Linien: Dresden Haus 1 mit zwei Knicken, Ecken mit 2 × 3 Zi auf 107 m² NUF –
    // „Wohnungen passen nicht“, die Ecke blieb ohne Grundriss, weil die Eckteilung keinen Ersatz hatte)
    // Ebenso am Ende einer kurzen Ersatzkette (U 40/25/40, Giebelabschnitt 14,3 m: 3 + 2 Zi, Ersatz 2 + 2 Zi – beide „Wohnungen passen
    // nicht“ auf 134 m² NUF; der Server probiert bis zu vier Ersatzteilungen)
    if (plan.teilung?.fields.length && plan.teilung.access !== 'laubengang') {
      let last: Teilung = plan.teilung;
      let depth = 0;
      while (last.alt) {
        last = last.alt;
        depth++;
      }
      if (depth < 2) {
        const ORDER: UnitType[] = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
        const fields = last.fields.map((f) => {
          const k = ORDER.indexOf(f.unitType as UnitType);
          return k > 1 ? { ...f, unitType: ORDER[k - 1]! } : f;
        });
        if (fields.some((f, i) => f.unitType !== last.fields[i]!.unitType)) {
          const { alt: _a, ...base } = last;
          void _a;
          last.alt = { ...base, fields } as Teilung;
        }
      }
    }
    if (lgAltPick && plan.teilung?.access === 'laubengang' && !plan.teilung.alt) {
      let last = plan.teilung;
      const seenFields = new Set([JSON.stringify(plan.teilung.fields)]);
      for (const a of lgAltPick()) {
        const alt = planBlock({
          centerline, width: bw, widths, typologyId: a.typologyId, variantId: a.variantId, units: a.units, numberOfFloors: floors,
          firstFloorHeight: spec.firstFloorHeight, ...lodgingAxisIn(spec), floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
          blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped, covered: bs.covered, ...noiseIn,
        }).teilung;
        if (!alt || seenFields.has(JSON.stringify(alt.fields))) continue;
        seenFields.add(JSON.stringify(alt.fields));
        last.alt = alt;
        last = alt;
      }
    }
    // Regel UMW-L12, Eckmodul mit einer Wohnung mehr bzw. weniger bei sehr hohem Lärm (Teilung.noise.mixLeft): die Teilung nach Lärm mit
    // gehaltenem Mix als erster Ersatz – der Server fällt auf sie zurück, wenn die neue Wohnungszahl keinen Grundriss bekommt
    if (bs.corner && plan.teilung?.noise?.mixLeft) {
      const held = planBlock({
        centerline, width: bw, widths, typologyId, variantId, units, numberOfFloors: floors,
        firstFloorHeight: spec.firstFloorHeight, ...lodgingAxisIn(spec), floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
        blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped, covered: bs.covered, ...noiseIn, noiseReport: true, noiseHoldMix: true,
      }).teilung;
      if (held && JSON.stringify(held.fields) !== JSON.stringify(plan.teilung.fields)) {
        const copy: Teilung = { ...held, alt: plan.teilung.alt };
        if (!copy.alt) delete copy.alt;
        plan.teilung.alt = copy;
      }
    }
    // Regel UMW-L12: Eckteilung nach Lärm – die Teilung ohne Lärm als Ersatz direkt dahinter (hinter einer Ersatzteilung ohne
    // 4-Zi-Eckmuster mit Lärm), damit der Server auf sie zurückfällt, wenn die neue Feldaufteilung keinen Grundriss bekommt (Nutzervorgabe:
    // kein Block ohne Plan); Laubengang-Ecken haben ihre eigene Kette
    const ruled = plan.teilung?.noise ?? plan.teilung?.sun;
    if (bs.corner && (sideNoise || sunRule) && plan.teilung && ruled && ruled.stage !== 'none' && plan.teilung.access !== 'laubengang') {
      const blind = planBlock({
        centerline, width: bw, widths, typologyId, variantId, units, numberOfFloors: floors,
        firstFloorHeight: spec.firstFloorHeight, ...lodgingAxisIn(spec), floorHeight: spec.floorHeight, floorFunctionIds, startGable: bs.startGable, endGable: bs.endGable,
        blockIndex: index, buildingId: spec.id, cfg: spec.cfg, zOffset: bs.zOffset ?? 0, flipped, covered: bs.covered,
        // Teilung ohne Lärm, Lärmregel nur gemessen (Befund bleibt, wenn der Grundriss-Dienst sie übernimmt: adoptTeilungAlternatives)
        ...(sideNoise ? { sideNoise } : {}), ...(sunSides ? { sunSides } : {}), noiseMeasureOnly: true,
      }).teilung;
      const known = new Set<string>();
      for (let t: Teilung | undefined = plan.teilung; t; t = t.alt) known.add(JSON.stringify(t.fields));
      if (blind && !known.has(JSON.stringify(blind.fields))) {
        const after = plan.teilung.alt?.noise || plan.teilung.alt?.sun ? plan.teilung.alt! : plan.teilung;
        const copy: Teilung = { ...blind, alt: after.alt };
        if (!copy.alt) delete copy.alt;
        after.alt = copy;
      }
    }
    // letzte Rückfallebene jeder Laubengang-Teilung (Regel LG-6): dieselbe Galerie ohne Kerne und Felder – der Generator sucht dann
    // frei an der markierten Galerieseite (Kerne im Umriss); so bleibt kein Laubengang-Abschnitt ohne Grundriss (Prüfung 15.11.2026:
    // Riegel 30 × 11 m mit 6 Geschossen, L-Winkel 11,5 m, schiefer Blockrand – die verankerten Teilungen planten dort nicht)
    // (Eckkern mit Laubengängen: die Teilung ist Vorschau, der Generator plant den Winkel ohnehin frei mit seinen Eckkern-Skeletten)
    if (plan.teilung?.access === 'laubengang' && plan.teilung.galleries?.length && !plan.teilung.eckkern) {
      // hat keine Laubengang-Teilung lauter planbare Felder (Ampel), rechnet der Server zuerst die freie Suche an der Galerie und
      // erst danach die verankerte Teilung: deren aussichtsloser Versuch kostete 4–6 min je Block (Prüfung 15.11.2026, kurze Riegel
      // 15–17 m). 3D und Kennzahlen bleiben bei der Teilung der Engine, die Galerie ist dieselbe.
      // Laubengang-Eckabschnitte (schiefe und zur Straße drehende Ecken, Regel LG-2) wie gerade Abschnitte: der Host-Adapter plant die
      // verankerte Eckteilung als Stoß zweier gerader Teilstücke (Regel LG-2c, packages/floorplan host/adapter.ts
      // laubengangCornerParts) in Sekunden mit dem Mix der Teilung – die freie Suche über Eck brauchte 96–111 s und lieferte fast nur
      // 1-Zi-Wohnungen (Prüfung 15.11.2026). Eine Ersatzteilung gibt es nur mit lauter planbaren Feldern, sie kommt vor der freien Suche.
      const red = teilungInfeasibleFields({ teilung: plan.teilung, centerline, width: bw, outerWallThickness: spec.cfg.outerWallThickness, startGable: !!bs.startGable, endGable: !!bs.endGable }) > 0;
      // Weg C (Dok. 81 §18): die Teilung reserviert die beiden Treppenräume – sie bleibt vorn, die freie Suche plante nur Weg A
      if (red && !plan.teilung.alt && plan.teilung.hochhausRoute !== 'C') plan.teilung = { ...galleryOnly(plan.teilung), alt: plan.teilung };
      else {
        let last = plan.teilung;
        while (last.alt) last = last.alt;
        last.alt = galleryOnly(plan.teilung);
      }
    }
    // Eckmodule: die Typen ergeben sich aus den Feldflächen (Regel B) – der Zähler der Wohnungsverteilung folgt dem Plan
    // (Laubengang mit der freien Suche zuerst: die Felder stehen in der Ersatzteilung dahinter)
    const fieldsOf = plan.teilung?.fields.length ? plan.teilung : plan.teilung?.alt;
    if (bs.corner && fieldsOf && bs.typologyId !== GENERIC_ID && fam) {
      for (const u of units) counter[u] -= Math.max(0, floors - 1);
      for (const f of fieldsOf.fields) counter[f.unitType as UnitType] += Math.max(0, floors - 1);
    }
    // Plastische Fassade (Dok. 68 §5.4): Kern und Mittelwohnung gerader Spänner-Abschnitte rücken aus (Nutzer 21.11.2026)
    const level = plasticityOf((spec.properties as { plasticity?: unknown } | undefined)?.plasticity);
    let relief: Relief[] = [];
    const ownRelief = centerline.length === 2 && !bs.corner ? (bs.ownRelief ?? []) : [];
    if ((level !== 'off' || ownRelief.length) && centerline.length === 2 && !bs.corner && plan.teilung?.fields.length && !plan.teilung.access) {
      const Lb = dist(centerline[0]!, centerline[1]!);
      const T = Math.min(MITRE_TRANSITION_M, Lb / 3) + 0.5;
      const planned = level === 'off' ? [] : planRelief({
        centerline,
        width: widths?.[0] ?? bw,
        fields: plan.teilung.fields.map((f) => ({ rects: f.rects })),
        cores: plan.teilung.cores.map((c) => c.rect),
        level,
        blockIndex: index,
        keepOff: { start: bs.mitre?.start ? T : bs.startGable ? 1.5 : bs.jointEnds?.start ? 3 : 0, end: bs.mitre?.end ? T : bs.endGable ? 1.5 : bs.jointEnds?.end ? 3 : 0 },
        ...(bs.coveredRuns?.length ? { blocked: bs.coveredRuns } : {}),
      });
      // gezeichnete Sprünge (Zerlegung, Dok. 69) haben Vorrang vor den geplanten
      relief = mergeRelief(ownRelief, planned);
      if (relief.length) {
        const rr = applyRelief(plan.meshDatas, plan.lineDatas, centerline[0]!, centerline[1]!, widths?.[0] ?? bw, relief, (outline, z0, z1) => {
          const m = { positions: [] as number[], indices: [] as number[] };
          pushPrism(m, outline, z0, z1);
          return m;
        }, floorFunctionIds?.[0] === 'commercial' ? spec.firstFloorHeight : 0);
        plan.meshDatas = rr.meshDatas;
        plan.lineDatas = rr.lineDatas;
      }
    }
    plans.push(plan);
    meshDatas.push(...plan.meshDatas);
    lineDatas.push(...plan.lineDatas);
    blocks.push({
      centerline,
      ...(ownWidths ? { widths } : {}),
      typologyId,
      variantId,
      numberOfFloors: floors,
      floorsBelowLevelZero: bs.floorsBelowLevelZero ?? 0,
      firstFloorHeight: spec.firstFloorHeight,
      floorHeight: spec.floorHeight,
      isFlipped: flipped,
      isMirrored: bs.isMirrored ?? false,
      zOffset: bs.zOffset ?? 0,
      floorFunctionIds,
      roof: bs.roof ?? { type: 'flat' },
      ...(bs.mitre ? { mitre: { ...bs.mitre } } : {}),
      ...(relief.length ? { relief } : {}),
      ...(bs.covered?.length ? { coveredSides: bs.covered } : {}),
      ...(plan.teilung ? { teilung: plan.teilung } : {}),
      ...(bs.sideNoise ? { sideNoise: bs.sideNoise } : {}),
      ...(bs.sunSides ? { sunSides: bs.sunSides } : {}),
    });
  });
  if (k8 && blocks.length) {
    // Vieleck-Zentralkern: der Zwischenraum zwischen Kern und Ring-Innenseite ist Flur (Vorraum am Kern)
    const skewQuad = spec.points.length === 5 && [0, 1, 2, 3].some((i) => { const a = sub(spec.points[(i + 1) % 4]!, spec.points[i]!), b = sub(spec.points[(i + 3) % 4]!, spec.points[i]!); return Math.abs(a.x * b.x + a.y * b.y) > 0.2 * Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y); });
    const innerRing = spec.points.length > 5 || skewQuad ? insetPolygon(spec.points.slice(0, -1), spec.width / 2)?.polygon.map(rel) ?? null : null;
    meshDatas.push(...centralCoreMeshes(k8.map(rel), spec, blocks[0]!.numberOfFloors, innerRing));
  }
  const building: Building = {
    id: spec.id,
    type: 'building',
    footprint: {
      type: 'polyline',
      points: spec.points.map(rel),
      width: spec.width,
      alignment: 'center',
      ...(spec.widths?.some((x) => Math.abs(x - spec.width) > 1e-6) ? { widths: spec.widths.slice() } : {}),
    },
    detailing: { type: 'detailed', facadeAlignment: spec.facadeAlignment ?? 'left', blocks, meshDatas, lineDatas },
    transformation: { position: { x: center.x, y: center.y, z: spec.position?.z ?? 0 }, rotation: 0 },
    targets: { targetUnitDistribution: spec.targetUnitDistribution },
    properties: spec.properties ?? { isLocked: false, isVisible: true },
  };
  return { building, plans };
}

/** Convert segmentation output into block specs. */
export function segBlocksToSpecs(blocks: SegBlock[], floors: number, toWorld: (p: V) => V, allowFamilyChange = true): BlockSpec[] {
  return blocks.map((b) => ({
    centerline: b.centerline.map(toWorld),
    widths: b.widths.slice(),
    typologyId: b.typologyId,
    startGable: b.startGable,
    endGable: b.endGable,
    corner: b.corner,
    numberOfFloors: floors,
    isMirrored: b.typologyId === 'AF3_cm_corner',
    allowFamilyChange,
    ...(b.courtGallery !== undefined ? { courtGallery: b.courtGallery } : {}),
    ...(b.lgArmBOuter !== undefined ? { lgArmBOuter: b.lgArmBOuter } : {}),
    ...(b.mitre ? { mitre: { ...b.mitre } } : {}),
  }));
}
