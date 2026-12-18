/**
 * Public compute functions: generateOnParcel, regenerateBuilding, generateOnBlock,
 * createDetailedBuilding, createStreetNetwork.
 */
import { isBigPointBlock, isDeepPointBlock, isEckkernLgId, UNIT_SIZES, type UnitType } from './typologies.js';
import { signedArea } from './geometry.js';
import { compactBars, outerWing, pieceWings, rectPieces, courtyardBars, courtyardL, courtyardRing, courtyardU, mitreSplit, taperPieces, triangleCut } from './courtyard.js';
import { lineOutline, polygonToLine } from './polygonLine.js';
import { clipBuildingToCuts } from './cornerCut.js';
import { HOCHHAUS_ABOVE_M, HOCHHAUS_C_MAX_M } from './coreDepth.js';
import { isPointBlock } from './floorplan.js';
import { fanDivision, isCompactOutline, type FanDivision } from './fan.js';
import { officeFanLayouts } from './officeFan.js';
import { withOfficeOpen } from './floorplan.js';
import { trapezFrame, trapezSplit, trapezWarp, warpDetailing } from './officeTrapez.js';
/** Punkthaus aus dem Umriss bis zu dieser Kantenlänge (m): Kreuzteilung statt vier Feldern um den Kern */
const SMALL_POINT_MAX = 17.5;
/** so weit darf das Ende eines Hof-Flügels vor der Fuge zum Nachbarteil aufhören und wird bis dorthin verlängert */
const ATTACH_REACH = 8;
/** steilste Gehrung, an der eine geknickte Linie ersatzweise in zwei Linien geteilt wird (halber Knickwinkel) */
const KNICK_SPLIT_MAX_DEG = 30;
/** Eckabschnitt mit kleinerer Drehung (Grad) plant die Grundrissplanung nicht (host/skew.ts: 90° − MAX_OBTUSE_SKEW_DEG) */
const FLAT_CORNER_MAX_TURN_DEG = 78;
/** spitze Ecken bis 30° Abweichung (Innenwinkel ab 60°) plant die Grundrissplanung mit Ecktreppenhaus (Nutzer 13.12.2026), erst darüber Stoß */
const ACUTE_CORNER_MAX_DEV_DEG = 30.01;
/** steilste Gehrung für diese Teilung (halbe Drehung; bis 39° = Drehung 78°) */
const FLAT_CORNER_MITRE_MAX_DEG = 39;
/** Hotel, Wohnheim, Büro: Gehrung statt Stoß bis 40° (Innenwinkel ≥ 100°); rechte und spitze Winkel bleiben Stoß mit Querflur */
const OPEN_USE_MITRE_MAX_DEG = 40;
/** größter Knick eines Beherbergungs-Gliederrings (Fünfeck 72°; rechte Winkel plant der Spänner-Ring) */
const LODGING_JOINT_MAX_DEG = 75;
/** tiefster Riegel mit Wohnungsschnitt (Spänner und Mittelgang, typologies.usesGeneric) */
const DEEP_LINE_MAX = 18.5;
/** Punkthaus bis Länge ≤ 1,8 × Tiefe (wie floorplan.isPointBlock) */
const POINT_MAX_RATIO = 1.8;
import { decomposePolygon } from './decompose.js';
import { type SiteBuilding, DOMINANT_RADIUS, siteContext, siteSpace, siteTerms, spaceBound, withSite, type SiteContext } from './siteRules.js';
import { ensembleSearch, scoreBuildings, type Ensemble, type EnsembleHouse, type EnsembleResult, barAxes } from './ensemble.js';
import { protectedRadius, solitaireCompositions, type SolitaireComposition, type SolitaireTree } from './solitaer.js';
import { buildingTotals, staffelUnitAreas } from './statistics.js';
import { DEFAULT_INPUTS, DEFAULT_UNIT_DISTRIBUTION } from './defaults.js';
import { FUGE_ID, KEIL_ID, keilCoreDepth } from './knot.js';
/** Geschosszahl, für die die Segmentierung den Keil auslegt (Kern mit Krankentragen-Aufzug; höchstens Hochhausgrenze) */
const KNOT_SEG_FLOORS = 8;
import { plasticityOf, reliefFromRuns, type Plasticity } from './relief.js';
import polygonClipping from 'polygon-clipping';
import { hasDwellings, lodgingFindings, nonResidentialParking, officeFindings, useHouseDepth, useOf } from './uses.js';
import { lodgingSpec } from './lodging.js';
import { structurePlannable } from './officeStructure.js';
import { lodgingBlockLayouts } from './lodgingRooms.js';
import { officeSpec, zoneNufByFloor } from './office.js';

/** Gebäudetiefe für Beherbergung mit Mittelflur (Dok. 121 §2.1: Zweibund ≈ 15–19 m) */
const LODGING_DEPTH = [14, 19] as const;
import { convexHull } from './adoptFloorplan.js';
import { adjustFloorFunctions, assembleBuilding, segBlocksToSpecs, type AssembledBuilding, type BlockSpec, type BuildingSpec } from './building.js';
import { PLAN, resolveGlobalInputs, resolveInputs } from './defaults.js';
import { hallKind, hallObjects, planHallSite } from './halls.js';
import { groundFloorHeightFor } from './groundFloorHeight.js';
import {
  add,
  bbox,
  centroid,
  cleanPolygon,
  polylineLength,
  dot,
  norm,
  clipPolygon,
  dist,
  distToPolygonBoundary,
  distPointSegment,
  dominantAngle,
  ensureCCW,
  insetPolygon,
  mul,
  offsetPolyline,
  pointInPolygon,
  polygonArea,
  polygonDistance,
  polygonInside,
  rotate,
  round,
  roundPt,
  removeEars,
  simplifyInside,
  sub,
  v,
  type V,
  interiorAngle,
} from './geometry.js';
import { planGarageNet, NET_ARRANGEMENT, planGarageSized, garageSizeProps, planSurfaceParking, RAMP_SLOPE, type GaragePlan } from './garage.js';
import { garageLevels } from './basement.js';
import { sectionToTower } from './tower.js';
import { innerCoreRect } from './coreRect.js';
import { activeMix, assignUses, isResidentialUse, mixMinDepth, type MixHouse } from './useMix.js';
import { floorUsesOf } from './uses.js';
import { coverageTerm, dropStraightCorners, floorBounds, formKey, generateCandidates, mitredParts, maxStories, OFFICE_POINT, officeCompactTerm, pickDiverse, pickVariant, pointHouseSpec, rankLayouts, scoreLayouts, type Gaps, type Layout, type LayoutBuilding, type ScoredLayout, type Shape, type StaffelCut, clipHalfPlane, makeBuilding } from './layout.js';
import { blockOutline, edgeCompass, offsetEdges, stackOps, stackParts, staffelFixedSides, type Compass, type StackOp } from './stack.js';
import { STAFFEL_MIN_DEPTH } from './staffel.js';
import { buildingSolid, contextSolids, mergeComplexes, roofAdditionParts } from './abstandScenario.js';
import { areaOfBoundaryWall, checkSetbacks, edgeListed, firewallEdges, insetPolygonVar, insetPolygonClip, partRoof, setbackAreas, resolveSetbackRules, setbackDepth, storeyHeight, streetHalfFor, type SetbackArea, type SetbackBuilding, type SetbackRules } from './abstand.js';
import { createRng, hashString, type Rng } from './random.js';
import { OFFICE_JOINT_MAX_DEG, segmentRun, skeletonRun, type SegBlock } from './segmentation.js';
import { carryUserTeilung } from './userTeilung.js';
import { applyTeilungVolumes } from './handTeilung.js';
import { LG_CORNER_ARM_SIDE_REVISION } from './floorplan.js';
import type { SideNoiseMap } from './noiseDivision.js';
import { laubengangNoiseAlternative } from './noiseAlternative.js';
import { GENERIC_ID, MG_W, chooseFamily, emptyCounter, type UnitCounter, isLaubengangCId, isLaubengangId, isMittelgangId, laubengangFor, mittelgangFor } from './typologies.js';
/** Mittelflur ohne passende Riegeltiefe: 16 m (passt für kurze und lange Mittelgang-Riegel) */
const MG_DEFAULT_DEPTH = 16;
/** Längen mit Mittelgang-Teilung (typologies.ts MG-Familien, segmentMittelgang): kurz 24–28 m, lang 46–56 m bei höchstens 16 m Tiefe */
const MG_SHORT: [number, number] = [24, 28];
const MG_LONG: [number, number] = [46, 56];
const MG_LONG_MAX_DEPTH = 16;
import { parkingDemand } from './parkingDemand.js';
import { parkingRuleById } from './parkingRules.js';
import { checkGarage, garageRuleOf, GARAGE_RULES } from './garageRules.js';

/** Gebäudetiefe, wenn der Laubengang gewählt ist und die eingestellte Tiefe außerhalb seines Bands liegt (Bench 14.11.2026 konform) */
const LG_DEFAULT_DEPTH = 10.5;
import type {
  BasicDetailing,
  Block,
  Building,
  ComputeMessage,
  ComputeResult,
  CreateDetailedBuildingRequest,
  DetailedDetailing,
  GenerateOnBlockRequest,
  GenerateOnParcelInputs,
  GenerateOnParcelRequest,
  GenTrace,
  GenTraceEntry,
  GlobalInputs,
  PlotraObject,
  Parking,
  ParkingType,
  PolylineFootprint,
  Footprint,
  RegenerateBuildingRequest,
  StreetNetworkRequest,
  StreetNetworkResult,
  Tree,
  Zone,
  BlockPlanConfig,
} from './types.js';

/** in Browser, Worker und Node vorhanden; die Engine baut ohne DOM- und Node-Typen (tsconfig lib ES2022, types []) */
declare function structuredClone<T>(value: T): T;

/** Raumprogramm Hotel/Wohnheim: Zimmerachsen und Zimmermix als Gebäudeeigenschaften (bleiben beim Neuberechnen) */
const lodgingProps = (inputs: { lodgingAxis?: number; lodgingBfAxis?: number; lodgingMix?: number; officeCells?: boolean }): Record<string, number | boolean> => ({
  ...(inputs.officeCells ? { officeCells: true } : {}),
  ...(inputs.lodgingAxis ? { lodgingAxis: inputs.lodgingAxis } : {}),
  ...(inputs.lodgingBfAxis ? { lodgingBfAxis: inputs.lodgingBfAxis } : {}),
  ...(inputs.lodgingMix ? { lodgingMix: inputs.lodgingMix } : {}),
});

export const TOO_SMALL_MESSAGE = 'This zone is too small for automatic generation.';

interface ZoneFrame {
  position: V;
  rotation: number;
}

const toWorldFn = (f: ZoneFrame) => (p: V): V => add(f.position, rotate(p, f.rotation));

/**
 * zone minus polygons (polygon-clipping); the largest remaining piece without holes. Obstacles lying fully inside the
 * zone (holes) are not cut out – they stay obstacles for the layout check.
 */
function subtractPolygons(zone: V[], cut: V[][]): V[] {
  const ring = (p: V[]): [number, number][] => [...p.map((q) => [q.x, q.y] as [number, number]), [p[0].x, p[0].y]];
  try {
    const res = polygonClipping.difference([ring(ensureCCW(zone))], ...cut.map((c) => [ring(ensureCCW(c))]));
    let best: V[] = [];
    let bestA = 0;
    for (const poly of res) {
      const outer = poly[0].slice(0, -1).map(([x, y]) => ({ x, y }));
      const a = polygonArea(outer);
      if (a > bestA) {
        bestA = a;
        best = outer;
      }
    }
    return best.length >= 3 ? cleanPolygon(ensureCCW(best)) : [];
  } catch {
    return zone;
  }
}

/**
 * Height staggering after the surroundings: every building section gets a reference storey count
 * from the neighbouring buildings within 60 m (inverse-distance weighted wall heights). The sections of a building
 * follow that profile around the building's own storey count (which comes from the target FAR), at most ±3 storeys,
 * within 1 … the max. storeys. Returns true when any section changed.
 */
function staggerHeights(l: ScoredLayout, blockFloors: number[][], refs: { polygon: V[]; height: number }[], inputs: GenerateOnParcelInputs): boolean {
  // staggering varies section heights after the neighbours but stays inside the hard band [lo,hi] (it must not push a
  // section above the requested maximum – that was one of the over-band paths)
  const { lo, hi } = floorBounds(inputs);
  const maxF = Math.max(1, hi);
  const fh = Math.max(2, inputs.floorHeight);
  let any = false;
  l.buildings.forEach((b, i) => {
    if (b.blocks.length < 2) return;
    const ref = b.blocks.map((bl) => {
      const cl = bl.centerline;
      const c = mul(cl.reduce((s, p) => add(s, p), { x: 0, y: 0 }), 1 / cl.length);
      let sw = 0;
      let sh = 0;
      for (const r of refs) {
        if (r.height < 2.5) continue; // sheds, garages
        const dd = pointInPolygon(c, r.polygon) ? 0 : distToPolygonBoundary(c, r.polygon);
        if (dd > 60) continue;
        const w = 1 / Math.max(dd, 8) ** 2;
        sw += w;
        sh += w * r.height;
      }
      if (sw <= 0) return null;
      const h = sh / sw;
      return Math.max(1, Math.round((h - inputs.firstFloorHeight) / fh) + 1);
    });
    const known = ref.map((f, k) => ({ f, w: polylineLength(b.blocks[k].centerline) })).filter((x): x is { f: number; w: number } => x.f !== null);
    if (known.length < 2) return;
    const mean = known.reduce((s, x) => s + x.f * x.w, 0) / known.reduce((s, x) => s + x.w, 0);
    b.blocks.forEach((_, k) => {
      const f = ref[k];
      if (f === null) return;
      // around the section's own storeys (they may already differ per section after the Abstandsflächen fit)
      const F = l.blockFloors?.[i]?.[k] ?? l.floors[i];
      const delta = Math.max(-3, Math.min(3, Math.round(f - mean)));
      // within the requested storey band (an explicit 4–5 must not become 3 next to low neighbours, nor 7 next to tall)
      const next = Math.max(Math.max(1, lo), Math.min(maxF, F + delta));
      if (next !== blockFloors[i][k]) {
        blockFloors[i][k] = next;
        any = true;
      }
    });
  });
  return any;
}

/** § 2 Abs. 4 Nr. 1 MBO (gleichlautend SächsBO, BayBO Art. 2 Abs. 4 Nr. 1): high-rise above 22 m floor level of the top storey (above ground) */
export const HIGH_RISE_LEVEL = 22;
/** floor level of the top storey of n storeys */
export const topFloorLevel = (n: number, first: number, fh: number) => (n <= 1 ? 0 : first + (n - 2) * fh);
/** most storeys whose top floor level stays at or below the high-rise limit */
export const maxStoreysBelowHighRise = (first: number, fh: number) => Math.max(1, Math.floor((HIGH_RISE_LEVEL - first) / Math.max(fh, 0.1) + 1e-9) + 2);

/**
 * Höhenverlauf (Dok. 66 P4, nach Spacio, Dok. 65 §3.2 Punkt 6): Wahrscheinlichkeit, mit der eine Generierung mit
 * Variation (Klick auf „Generieren“) ohne gesetztes `heightGradient` von sich aus einen schwachen Verlauf wählt.
 * 0,35 ≈ jede dritte Variante: der Verlauf soll beim Durchklicken sichtbar vorkommen, aber nicht die Regel werden –
 * gleichmäßige Höhen bleiben für die meisten Grundstücke der bessere Vorschlag, und Staffel zu den Nachbarn und
 * Hochpunkt bringen schon eigene Höhenunterschiede. Spacio legt den Verlauf auf jeden Seed, weil es dort die einzige
 * Höhenvielfalt ist.
 */
export const AUTO_GRADIENT_PROBABILITY = 0.35;
/** Stärke des automatischen Verlaufs: ±0,75 Geschosse um die Basis, also 1–2 Geschosse Anstieg über die Zone */
export const AUTO_GRADIENT_STRENGTH = 0.5;
/** Höhenverlauf, ab dem der Solitär Flügel statt Vieleck bevorzugt (das Vieleck hat eine Höhe) */
const SOLITAIRE_WINGS_GRADIENT = 0.5;
/** größter Anstieg (Geschosse) über die Zone bei Stärke 1 */
const GRADIENT_MAX_SPAN = 3;

/** Stärke und Richtung (Grad im Uhrzeigersinn ab Nord, Weltkoordinaten) des Höhenverlaufs oder null (aus). */
function resolveGradient(inputs: GenerateOnParcelInputs, variation: number, gradRng: Rng | undefined): { strength: number; deg: number } | null {
  let strength = inputs.heightGradient;
  if (strength == null) {
    // eigener Zufallsstrom (abgeleiteter Seed): der Haupt-rng bleibt unberührt, Ergebnisse ohne Verlauf bleiben gleich
    if (!(variation > 0) || !gradRng || gradRng.next() >= AUTO_GRADIENT_PROBABILITY) return null;
    strength = AUTO_GRADIENT_STRENGTH;
  }
  strength = Math.max(0, Math.min(1, Number(strength) || 0));
  if (strength <= 0) return null;
  let deg = inputs.gradientDirection;
  if (deg == null || !Number.isFinite(deg)) deg = variation > 0 && gradRng ? gradRng.next() * 360 : 0;
  return { strength, deg };
}

/**
 * Linearer Höhenverlauf über die Zone: jeder Abschnitt bekommt nach der Lage seines Mittelpunkts entlang `dirLocal`
 * (t ∈ [0,1]) Basis + Stärke · Spanne · (t − ½) Geschosse (Spanne ≤ 3, im Band [lo,hi]); benachbarte Abschnitte eines
 * Gebäudes danach höchstens 1 Geschoss auseinander. Der ganze Verlauf wird gemeinsam verschoben, bis die BGF das Ziel T
 * trifft (bevorzugt T … 1,05 T), so bleibt seine Form beim GFZ-Ausgleich erhalten. null = kein Verlauf möglich.
 */
function gradientHeights(l: ScoredLayout, base: number[][], strength: number, dirLocal: V, inputs: GenerateOnParcelInputs, T: number): number[][] | null {
  const { lo, hi } = floorBounds(inputs);
  const span = strength * Math.min(GRADIENT_MAX_SPAN, hi - lo);
  if (span < 0.5 || !l.buildings.length) return null;
  const proj = l.buildings.map((b) =>
    b.blocks.map((bl) => {
      const c = mul(bl.centerline.reduce((s, p) => add(s, p), { x: 0, y: 0 }), 1 / Math.max(1, bl.centerline.length));
      return dot(c, dirLocal);
    }),
  );
  const all = proj.flat();
  if (!all.length) return null;
  const pMin = Math.min(...all);
  const pMax = Math.max(...all);
  if (pMax - pMin < 1) return null; // alle Abschnitte auf einer Linie quer zur Richtung: kein Verlauf
  const area = l.buildings.map((b, i) => b.blocks.map((_, k) => sectionAreaOf(b, k)));
  const profile = (shift: number): number[][] => {
    const fl = base.map((row, i) => row.map((f, k) => Math.max(lo, Math.min(hi, Math.round(f + span * ((proj[i][k] - pMin) / (pMax - pMin) - 0.5) + shift)))));
    // Glättung: benachbarte Abschnitte (ringförmig bei geschlossenen Gebäuden) höchstens 1 Geschoss Unterschied – der
    // höhere gibt nach (lo bleibt gewahrt, der niedrigere ist ≥ lo)
    fl.forEach((row, i) => {
      const n = row.length;
      if (n < 2) return;
      const pairs: [number, number][] = [];
      for (let k = 0; k + 1 < n; k++) pairs.push([k, k + 1]);
      if (l.buildings[i].closed && n > 2) pairs.push([n - 1, 0]);
      for (let guard = 0; guard < 4 * n * (hi + 1); guard++) {
        let changed = false;
        for (const [a, b] of pairs) {
          if (row[a] - row[b] > 1) (row[a] = row[b] + 1), (changed = true);
          else if (row[b] - row[a] > 1) (row[b] = row[a] + 1), (changed = true);
        }
        if (!changed) break;
      }
    });
    return fl;
  };
  const gfaOf = (fl: number[][]) => fl.reduce((s, row, i) => s + row.reduce((t, f, k) => t + f * area[i][k], 0), 0);
  let best: { fl: number[][]; gfa: number } | null = null;
  const score = (g: number) => (g >= T - 1e-6 && g <= 1.05 * T ? g - T : Math.abs(g - T) + 1e9);
  const reach = hi - lo + GRADIENT_MAX_SPAN + 1;
  for (let s = -reach; s <= reach + 1e-9; s += 0.1) {
    const fl = profile(s);
    const g = gfaOf(fl);
    if (!best || score(g) < score(best.gfa) - 1e-6) best = { fl, gfa: g };
  }
  return best ? best.fl : null;
}

/**
 * Height accent („Hochpunkt“): one section is raised towards the max. storeys, the other sections
 * are lowered afterwards so the floor area stays (see the caller). The section is chosen by urban-design rules:
 * corner sections and building heads on a street, street corners, tall neighbours nearby – not at a neighbour plot
 * boundary, where its deeper Abstandsfläche would fall. Returns the raised sections (building, section).
 */
function accentHeights(
  l: ScoredLayout,
  blockFloors: number[][],
  inputs: GenerateOnParcelInputs,
  zone: V[],
  streets: { a: V; b: V; half: number }[] | undefined,
  refs: { polygon: V[]; height: number }[],
  frameRot = 0,
  /** Zielpunkt des Hochpunkts im Rahmen der Zone (accentPoint): der nächste Abschnitt gewinnt, vor allen übrigen Gründen */
  aim?: V,
): { i: number; k: number; s: number; to: number }[] {
  const strength = Math.max(0, Math.min(1, inputs.heightAccent ?? 0));
  const { hi } = floorBounds(inputs);
  // an explicit storey count (agent / request) may exceed the average max., but not the max. height
  const maxF = inputs.accentFloors ? Math.max(1, Math.min(Math.round(inputs.accentFloors), maxStories(inputs))) : Math.max(1, Math.min(hi, maxStories(inputs)));
  // compass direction (x = east, y = north in the scenario) → weight towards the sections lying that way from the zone centre
  const COMPASS: Record<string, number> = { E: 0, NE: 45, N: 90, NW: 135, W: 180, SW: 225, S: 270, SE: 315 };
  const dirDeg = inputs.accentDirection ? COMPASS[inputs.accentDirection] : undefined;
  const zc = centroid(zone);
  const zr = Math.max(1, ...zone.map((p) => dist(p, zc)));
  const cands: { i: number; k: number; s: number; to: number }[] = [];
  const n = zone.length;
  const edgeDist = (p: V) =>
    zone.map((a, e) => {
      const b = zone[(e + 1) % n];
      const ab = sub(b, a);
      const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(dot(ab, ab), 1e-9)));
      const half = streets ? streetHalfFor(a, b, streets) : 0;
      return { e, d: dist(p, add(a, mul(ab, t))), street: half > 0, half };
    });
  l.buildings.forEach((b, i) => {
    if (b.shape === 'point') return;
    const F = Math.max(...blockFloors[i]);
    const to = inputs.accentFloors ? maxF : Math.max(F + 2, Math.round(F + (maxF - F) * (0.5 + 0.5 * strength)));
    if (Math.min(to, maxF) <= F) return;
    b.blocks.forEach((bl, k) => {
      const cl = bl.centerline;
      const c = mul(cl.reduce((s, p) => add(s, p), { x: 0, y: 0 }), 1 / cl.length);
      const near = edgeDist(c).filter((x) => x.d <= b.width / 2 + 4);
      let s = 0;
      if (cl.length >= 3) s += 2; // corner section
      if (!b.closed && (k === 0 || k === b.blocks.length - 1)) s += 1; // head of a row
      const streetsNear = near.filter((x) => x.street).length;
      s += streetsNear >= 2 ? 2.5 : streetsNear === 1 ? 1.5 : 0;
      // Nutzer 28.11.2026 (Leipziger 1: „Der Hochpunkt könnte im Südosten liegen, da hier eine große Straße ist“): ein
      // Hochpunkt gehört an die breite Straße – Zuschlag nach halber Straßenbreite über einer Wohnstraße (8 m):
      // +0,5 je Meter, bis +2 (eine 24 m breite Straße zählt so viel wie eine Ecklage)
      // gemessen an der ganzen Mittellinie (bei Eckabschnitten liegt die Mitte zu weit von der Kante)
      const nahAmZug = cl.flatMap((q) => edgeDist(q).filter((x) => x.street && x.d <= b.width / 2 + 8));
      const breit = Math.max(0, ...nahAmZug.map((x) => x.half));
      s += Math.min(2, Math.max(0, (breit - 8) / 2));
      if (near.some((x) => !x.street)) s -= 3; // neighbour plot boundary
      let tall = 0;
      for (const r of refs) {
        if (r.height < 10) continue;
        const dd = pointInPolygon(c, r.polygon) ? 0 : distToPolygonBoundary(c, r.polygon);
        if (dd < 40) tall = Math.max(tall, r.height / 20);
      }
      s += Math.min(1.5, tall);
      if (aim) {
        // the requested point dominates everything: 100 for the section on it, falling with the distance (zone radius → 0)
        s += 100 * (1 - Math.min(1, dist(c, aim) / zr));
      } else if (dirDeg !== undefined) {
        // the requested direction dominates: projection of the section centre (world direction) onto it, 0 … ±10
        const w = rotate(sub(c, zc), frameRot);
        const u = { x: Math.cos((dirDeg * Math.PI) / 180), y: Math.sin((dirDeg * Math.PI) / 180) };
        s += (10 * dot(w, u)) / zr;
      }
      cands.push({ i, k, s, to: Math.min(to, maxF) });
    });
  });
  return cands.sort((a, b) => b.s - a.s);
}

/**
 * Building line (Flucht) of the neighbours along a street edge a→b of a CCW zone. Per neighbouring building only its
 * front facade counts: the street-facing facade (parallel ≤ ~10°, outward normal towards the street) closest to the
 * street, at most 12 m behind (3 m in front of) the street edge and within 60 m beyond the edge ends. Returns the
 * length-weighted median distance (≥ 0), or null if there are fewer than 12 m of such front facades. Distances below
 * 0.5 m count as "on the street line" (0).
 */
export function buildingLineOffset(a: V, b: V, context: V[][]): number | null {
  const L = dist(a, b);
  if (L < 1e-6) return null;
  const d = norm(sub(b, a));
  const nIn = { x: -d.y, y: d.x };
  const samples: { o: number; w: number }[] = [];
  for (const raw of context) {
    const P = ensureCCW(raw);
    let front: { o: number; w: number } | null = null;
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      const q = P[(i + 1) % P.length];
      const len = dist(p, q);
      if (len < 4) continue;
      const ed = norm(sub(q, p));
      if (Math.abs(dot(ed, d)) < 0.985) continue;
      const outN = { x: ed.y, y: -ed.x };
      if (dot(outN, nIn) > -0.9) continue; // must face the street
      const m = mul(add(p, q), 0.5);
      const t = dot(sub(m, a), d);
      const o = dot(sub(m, a), nIn);
      if (t < -60 || t > L + 60 || o < -3 || o > 12) continue;
      if (!front || o < front.o) front = { o, w: len };
    }
    if (front) samples.push(front);
  }
  const total = samples.reduce((s, x) => s + x.w, 0);
  if (total < 12) return null;
  samples.sort((x, y) => x.o - y.o);
  let acc = 0;
  let med = samples[0].o;
  for (const s of samples) {
    acc += s.w;
    if (acc >= total / 2) {
      med = s.o;
      break;
    }
  }
  return med < 0.5 ? 0 : Math.round(med * 10) / 10;
}

/**
 * Street fronts of a polygon: maximal runs of consecutive street edges that bend by at most `maxBendDeg`. Returns for
 * each edge (by key) the chord of its run (first vertex → last vertex).
 */
export function streetFronts(poly: V[], isStreet: (a: V, b: V) => boolean, key: (a: V, b: V) => string, maxBendDeg = 10): Map<string, [V, V]> {
  const n = poly.length;
  const out = new Map<string, [V, V]>();
  if (n < 3) return out;
  const street = poly.map((a, i) => isStreet(a, poly[(i + 1) % n]));
  const dir = poly.map((a, i) => norm(sub(poly[(i + 1) % n], a)));
  const cosMax = Math.cos((maxBendDeg * Math.PI) / 180);
  const joins = (i: number) => street[i] && street[(i + 1) % n] && dot(dir[i], dir[(i + 1) % n]) >= cosMax; // edge i continues into i+1
  // start at an edge that does not continue its predecessor (if every edge joins, the whole ring is one front)
  let start = poly.findIndex((_, i) => !joins((i - 1 + n) % n));
  if (start < 0) start = 0;
  for (let k = 0; k < n; ) {
    const i0 = (start + k) % n;
    let len = 1;
    while (len < n && joins((i0 + len - 1) % n)) len++;
    if (street[i0]) {
      const chord: [V, V] = [poly[i0], poly[(i0 + len) % n]];
      for (let j = 0; j < len; j++) {
        const e = (i0 + j) % n;
        out.set(key(poly[e], poly[(e + 1) % n]), chord);
      }
    }
    k += len;
  }
  return out;
}

/**
 * Straighten reentrant (reflex) corners left by cut-out neighbour areas: the perimeter layouts need a zone without
 * notches. Each reflex corner is cut off by a line along one of its two edges; the cut keeping more area wins. Stops
 * when no reflex corner (> 190°) is left or the total loss would exceed `maxLoss` of the area.
 */
function removeNotches(polyIn: V[], maxLoss = 0.15): V[] {
  let poly = ensureCCW(polyIn);
  const area0 = polygonArea(poly);
  const ring = (p: V[]): [number, number][] => [...p.map((q) => [q.x, q.y] as [number, number]), [p[0].x, p[0].y]];
  const halfPlane = (o: V, d: V, side: 1 | -1, R: number): V[] => {
    const n = { x: -d.y * side, y: d.x * side };
    return [add(o, mul(d, -R)), add(o, mul(d, R)), add(add(o, mul(d, R)), mul(n, R)), add(add(o, mul(d, -R)), mul(n, R))];
  };
  for (let iter = 0; iter < 8; iter++) {
    const n = poly.length;
    const R = 10 * Math.sqrt(polygonArea(poly)) + 100;
    let best: V[] | null = null;
    let bestA = 0;
    for (let i = 0; i < n; i++) {
      const a = poly[(i - 1 + n) % n];
      const v = poly[i];
      const b = poly[(i + 1) % n];
      const d1 = norm(sub(v, a));
      const d2 = norm(sub(b, v));
      const turn = d1.x * d2.y - d1.y * d2.x; // < 0: reflex for CCW
      if (turn > -Math.sin((10 * Math.PI) / 180)) continue;
      for (const d of [d1, d2]) {
        for (const side of [1, -1] as const) {
          try {
            const res = polygonClipping.intersection([ring(poly)], [ring(halfPlane(v, d, side, R))]);
            for (const pp of res) {
              const outer = pp[0].slice(0, -1).map(([x, y]) => ({ x, y }));
              const ar = polygonArea(outer);
              if (ar > bestA) {
                bestA = ar;
                best = outer;
              }
            }
          } catch {
            /* ignore degenerate cut */
          }
        }
      }
    }
    if (!best || bestA < (1 - maxLoss) * area0) break;
    poly = cleanPolygon(ensureCCW(best));
  }
  return poly;
}

/** area of `poly` inside `zone` (zone may be concave → clip the convex part by the zone… use the quad as clip) */
const insideOverlap = (zone: V[], quad: V[]): number => {
  const c = clipPolygon(ensureCCW(zone), ensureCCW(quad));
  return c.length >= 3 ? polygonArea(c) : 0;
};

// ---------------------------------------------------------------------------
// Site division / street network

export function subdividePolygon(polyIn: V[], bot: number, top: number, street: number): V[][] {
  const poly = ensureCCW(polyIn);
  const ang = dominantAngle(poly);
  const local = poly.map((p) => rotate(p, -ang));
  const bb = bbox(local);
  const W = bb.maxX - bb.minX;
  const H = bb.maxY - bb.minY;
  const lo = Math.max(10, Math.min(bot, top));
  const hi = Math.max(lo, Math.max(bot, top));
  const target = (lo + hi) / 2;
  const count = (L: number) => {
    let n = Math.max(1, Math.round((L + street) / (target + street)));
    const size = (k: number) => (L - (k - 1) * street) / k;
    while (size(n) > hi && size(n + 1) >= lo * 0.75) n++;
    while (n > 1 && size(n) < lo) n--;
    return n;
  };
  const nx = count(W);
  const ny = count(H);
  const cw = (W - (nx - 1) * street) / nx;
  const ch = (H - (ny - 1) * street) / ny;
  const out: V[][] = [];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x0 = bb.minX + i * (cw + street);
      const y0 = bb.minY + j * (ch + street);
      const rect = [v(x0, y0), v(x0 + cw, y0), v(x0 + cw, y0 + ch), v(x0, y0 + ch)];
      const clipped = cleanPolygon(clipPolygon(local, rect));
      if (clipped.length < 3) continue;
      const a = polygonArea(clipped);
      if (a < 400 || a < 0.25 * cw * ch) continue;
      out.push(clipped.map((p) => roundPt(rotate(p, ang), 3)));
    }
  }
  return out.length ? out : [poly];
}

/** /compute/street-network */
export function createStreetNetwork(req: StreetNetworkRequest): StreetNetworkResult {
  const zones: Zone[] = [];
  const messages: ComputeMessage[] = [];
  let counter = 1;
  for (const area of req.areas ?? []) {
    const gz = area.generativeZone;
    const rng = createRng(hashString(gz.id ?? 'zone'));
    const parts = subdividePolygon(gz.footprint.polygon, area.typicalBlockSideLengthBot ?? 70, area.typicalBlockSideLengthTop ?? 120, area.streetWidth ?? 14);
    for (const p of parts) {
      zones.push({
        id: rng.uuid(),
        type: 'zone',
        footprint: { type: 'polygon', polygon: p },
        transformation: { position: { ...gz.transformation.position }, rotation: gz.transformation.rotation ?? 0 },
        properties: { isLocked: false, isVisible: true, type: 'generative-zone', name: `Generative zone ${counter++}` },
      });
    }
  }
  messages.push({ message: `Subdivided into ${zones.length} zones` });
  return { zones, messages, success: true };
}

// ---------------------------------------------------------------------------
// Parking & trees

function chooseParkingType(inputs: GenerateOnParcelInputs, zoneArea: number, rotation: number): ParkingType | null {
  if (!(inputs.targetParkingRatio > 0) && !inputs.parkingDemand) return null;
  const sol = inputs.parkingSolution ?? [];
  const rotated = Math.abs(((rotation % 90) + 90) % 90) > 1e-6;
  const courtyard = sol.includes('underCourtyardParking');
  const underground = sol.includes('undergroundParking') || sol.includes('parkingGarage');
  if (courtyard && (zoneArea >= 20000 || rotated || !underground)) return 'elevated-courtyard-parking';
  if (underground) return 'underground-parking';
  return null; // groundParking alone: no object is created (fixture J2)
}

function rectAround(c: V, ang: number, w: number, h: number): V[] {
  return [v(-w / 2, -h / 2), v(w / 2, -h / 2), v(w / 2, h / 2), v(-w / 2, h / 2)].map((p) => add(c, rotate(p, ang)));
}

function placeParking(
  zone: V[],
  quads: V[][],
  type: ParkingType,
  area: number,
): { polygon: V[]; storeys: number } | null {
  if (area <= 0) return null;
  const ang = dominantAngle(zone);
  const local = zone.map((p) => rotate(p, -ang));
  const bb = bbox(local);
  const aspect = (bb.maxX - bb.minX) / Math.max(1, bb.maxY - bb.minY);
  const c = centroid(zone);
  const avoidBuildings = type === 'elevated-courtyard-parking';
  const fits = (poly: V[]) =>
    polygonInside(poly, zone, 0.01) &&
    (!avoidBuildings || quads.every((q) => polygonDistance(q, poly) >= 0.5));
  // candidate centres: centroid first, then grid points inside the zone by distance to the centroid
  const centers: V[] = [c];
  const stepX = Math.max(5, (bb.maxX - bb.minX) / 8);
  const stepY = Math.max(5, (bb.maxY - bb.minY) / 8);
  const grid: V[] = [];
  for (let x = bb.minX + stepX / 2; x < bb.maxX; x += stepX) {
    for (let y = bb.minY + stepY / 2; y < bb.maxY; y += stepY) {
      const p = rotate(v(x, y), ang);
      if (pointInPolygon(p, zone)) grid.push(p);
    }
  }
  grid.sort((a, b) => dist(a, c) - dist(b, c));
  centers.push(...grid);
  for (let storeys = 1; storeys <= 4; storeys++) {
    const a = area / storeys;
    for (const cc of centers) {
      for (let s = 1; s >= 0.3; s -= 0.1) {
        const w = Math.sqrt(a * aspect) * s;
        const h = Math.sqrt(a / aspect) / s;
        for (const [ww, hh] of [
          [w, h],
          [h, w],
        ]) {
          const poly = rectAround(cc, ang, ww, hh);
          if (fits(poly)) return { polygon: poly, storeys };
        }
      }
    }
  }
  // fallback: shrink centred rectangle until it fits
  for (let s = 0.9; s > 0.1; s -= 0.1) {
    const w = Math.sqrt(area * aspect) * s;
    const h = Math.sqrt(area / aspect) * s;
    const poly = rectAround(c, ang, w, h);
    if (fits(poly)) return { polygon: poly, storeys: Math.ceil(area / (w * h)) };
  }
  return null;
}

function placeTrees(zone: V[], buildings: LayoutBuilding[], blocked: V[][], count: number, rng: Rng): V[] {
  const bb = bbox(zone);
  const out: V[] = [];
  let attempts = 0;
  while (out.length < count && attempts < count * 80 + 200) {
    attempts++;
    const p = v(bb.minX + rng.next() * (bb.maxX - bb.minX), bb.minY + rng.next() * (bb.maxY - bb.minY));
    if (!pointInPolygon(p, zone) || distToPolygonBoundary(p, zone) < 2) continue;
    let ok = true;
    for (const b of buildings) {
      for (const part of b.parts) {
        if (pointInPolygon(p, part.quad) || distToPolygonBoundary(p, part.quad) < 3) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
    }
    if (!ok) continue;
    if (blocked.some((poly) => pointInPolygon(p, poly) || distToPolygonBoundary(p, poly) < 1.5)) continue;
    if (out.some((q) => dist(p, q) < PLAN.treeSpacing)) continue;
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Abstandsflächen (see abstand.ts)

const heightOf = (floors: number, inputs: GenerateOnParcelInputs) => storeyHeight(floors, inputs.firstFloorHeight, inputs.floorHeight);

/** Layout buildings as solids for the setback check. */
/** The generated buildings stand on one underground garage → with the overlap switch they count as one building */
const joinedByGarage = (inputs: GenerateOnParcelInputs) =>
  !!inputs.setbackRules?.overlapSameBuilding && (inputs.parkingSolution ?? []).some((p) => p === 'undergroundParking' || p === 'underCourtyardParking');

/** Gebäudekomplexe der gewählten Ensemble-Variante (Kennung bzw. Index → Komplex), nur während einer Zone gesetzt */
const ensembleComplex = new Map<string, string>();
/** Gruppe für die Abstandsflächen (Tiefgarage verbindet alle) und Komplex eines Ensembles (aneinanderstoßende Häuser) */
const withGroup = <T extends { id: string }>(inputs: GenerateOnParcelInputs, x: T): T & { group?: string; complex?: string } => {
  const c = ensembleComplex.get(x.id);
  const y = c ? { ...x, complex: c } : x;
  return joinedByGarage(inputs) ? { ...y, group: 'garage' } : y;
};

/** floor area of one section (block) per storey */
// Tiefe je Seite des Abschnitts (Schenkel verschiedener Tiefe, 15.12.2026), sonst die Gebäudetiefe
const sectionAreaOf = (b: LayoutBuilding, k: number) => {
  const bl = b.blocks[k];
  const cl = bl.centerline;
  if (!bl.widths?.length || bl.widths.every((x) => x === b.width)) return polylineLength(cl) * b.width;
  let a = 0;
  for (let j = 1; j < cl.length; j++) a += dist(cl[j - 1], cl[j]) * (bl.widths[Math.min(j - 1, bl.widths.length - 1)] ?? b.width);
  return a;
};

// ---------------------------------------------------------------------------
// Staffelgeschosse im Generator (Dok. 126)

/** kleinster Rücksprung einer Staffel, die der Generator setzt (m): darunter keine nutzbare Dachterrasse */
const STAFFEL_GEN_MIN_DEPTH = 1.5;
/** Rücksprung je Staffelstufe: f · Geschosshöhe (die Staffelwand steht um so viel weiter von der Grenze, wie ihre Fläche tiefer
 *  ist als die der Fassade darunter), mindestens STAFFEL_GEN_MIN_DEPTH, auf 0,25 m aufgerundet */
function staffelStep(inputs: GenerateOnParcelInputs, rules: SetbackRules): number {
  const need = (rules.factor > 0 ? rules.factor : 0.4) * inputs.floorHeight;
  return Math.ceil(Math.max(STAFFEL_GEN_MIN_DEPTH, need) * 4 - 1e-9) / 4;
}
const autoStaffelOn = (inputs: GenerateOnParcelInputs) => inputs.autoStaffel !== false;
/** Wohnflächen aller Wohnungen eines zusammengesetzten Gebäudes; mit Staffel (Dok. 126) die Wohnungen der Staffel-Teilung statt der
 *  vollen Regelgeschosse */
function unitAreasOf(a: AssembledBuilding): number[] {
  const all = a.plans.flatMap((p) => p.units.map((u) => u.area));
  const st = stackParts(a.building);
  if (!st || !st.firstModified.size || st.rotation) return all;
  const keep = a.plans.flatMap((p, bi) => {
    const fm = st.firstModified.get(bi);
    return p.units.filter((u) => fm === undefined || u.floor < fm).map((u) => u.area);
  });
  const d = a.building.detailing;
  return [...keep, ...staffelUnitAreas(a.building, d.type === 'detailed' ? d.meshDatas ?? [] : [])];
}

/** Abschnitte eines gestapelten Gebäudes, zu denen die angegebenen Wände gehören (buildingSolid nennt den Abschnitt je Teil) */
function sectionsOfWalls(b: Building, walls: { polygon: V[] }[]): number[] {
  const solid = buildingSolid(b);
  const hit = new Set<number>();
  if (!solid) return [];
  for (const a of walls) {
    const m = mul(add(a.polygon[0], a.polygon[1]), 0.5);
    for (const p of solid.parts) {
      const q = p.quad;
      if (p.block !== undefined && q.some((v, e) => distToSeg(m, v, q[(e + 1) % q.length]) < 0.1)) hit.add(p.block);
    }
  }
  return [...hit];
}
/** Zähler für den Prüfstand (test/staffelPruefstand.mts): Rückfall-Läufe, Kernseiten-Nachläufe, Abstandsprüfungen in enforceSetbacks */
export const STAFFEL_STATS = { street: 0, fallback: 0, corePass: 0, checks: 0 };

/** Kante a–b liegt auf dem Rand eines anderen Teils (Fuge zwischen Abschnitten bzw. Gehrung): springt nicht zurück */
function onOtherPart(a: V, b: V, quads: V[][], self: number): boolean {
  const m = mul(add(a, b), 0.5);
  return quads.some((q, qi) => qi !== self && q.some((v, e) => distToSeg(m, v, q[(e + 1) % q.length]) < 0.05));
}

/**
 * Teile eines Abschnitts mit Staffel: je Teilstück der volle Quader bis unter das oberste Geschoss und darüber der eingerückte Umriss
 * (Seiten in `cut.sides`, Fugen zu anderen Teilen bleiben stehen). null, wenn die Staffel nicht planbar ist (Umriss kollabiert oder
 * schmaler als STAFFEL_MIN_DEPTH).
 */
type StaffelPieces = { lowers: V[][]; uppers: V[][] };
function staffelPieces(quads: V[][], own: number[], all: V[][], cut: StaffelCut, rot: number, real?: V[][] | null): StaffelPieces | null {
  const lowers = own.map((pi) => ensureCCW(all[pi]));
  // echte Form aus der Kernprobe: das ganze Staffelgeschoss des Abschnitts (Kern bündig, Eckregeln)
  if (real !== undefined) {
    if (!real?.length) return null;
    return { lowers, uppers: real };
  }
  const uppers: V[][] = [];
  for (const q of lowers) {
    const pi = own[lowers.indexOf(q)];
    const up = offsetEdges(q, (_i, a, b) => (onOtherPart(a, b, all, pi) || !cut.sides.includes(edgeCompass(a, b, rot)) ? 0 : cut.depth));
    if (!up) return null;
    // schmalste Abmessung des Staffelstücks ≈ Fläche / längste Kante
    const longest = Math.max(...up.map((v, e) => dist(v, up[(e + 1) % up.length])));
    if (longest <= 0 || polygonArea(up) / longest < STAFFEL_MIN_DEPTH - 1e-6) return null;
    uppers.push(up);
  }
  void quads;
  return { lowers, uppers };
}

/** BGF, die die Staffel im obersten Geschoss kostet (m²) */
function staffelLoss(p: StaffelPieces): number {
  return Math.max(0, p.lowers.reduce((s0, q) => s0 + polygonArea(q), 0) - p.uppers.reduce((s0, q) => s0 + polygonArea(q), 0));
}

/** Staffel des Abschnitts, wenn sie zur Geschosszahl passt */
const activeCut = (l: ScoredLayout, i: number, k: number, f: number): StaffelCut | null => {
  const c = l.blockStaffel?.[i]?.[k];
  return c && c.f === f && f >= 2 ? c : null;
};

/** Stapel-Operationen eines generierten Gebäudes aus seinen Staffeln (je Abschnitt eine, `blocks`) */
function staffelOps(cuts: (StaffelCut | null)[] | undefined, floors: number[]): StackOp[] {
  const ops: StackOp[] = [];
  (cuts ?? []).forEach((c, k) => {
    if (c && c.f === floors[k] && c.f >= 2) ops.push({ type: 'staffel', floors: 1, depth: c.depth, sides: [...c.sides], blocks: [k] });
  });
  return ops;
}

/**
 * The layout as solids, one part per section piece with the section's own height. Exact outline pieces (mitred at the
 * corners), as in the scenario check (abstandScenario.ts `buildingSolid`): the plain rectangles of `parts` overshoot
 * oblique corners and threw Abstandsflächen from wall pieces that do not exist. `owner[i][p]` = section of part p.
 */
function setbackSolids(l: ScoredLayout, inputs: GenerateOnParcelInputs, sections?: number[][]): { solids: SetbackBuilding[]; owner: number[][] } {
  const group = joinedByGarage(inputs) ? 'garage' : undefined;
  const owner: number[][] = [];
  const solids = l.buildings.map((b, i) => {
    const parts: SetbackBuilding['parts'] = [];
    const own: number[] = [];
    // Abschnitte, die an einem Knick der Mittellinie aneinanderstoßen (stumpfer Knick, Jury 15.12.2026): gemeinsam auf Gehrung
    // schneiden wie das Gebäude selbst – rechtwinklige Enden je Abschnitt ließen außen einen Keil mit Wänden, die sich gegenüberstehen
    const chain: { pts: V[]; ws: number[]; own: number[] } | null = (() => {
      if (b.blocks.length < 2) return null;
      const pts: V[] = [], ws: number[] = [], own: number[] = [];
      let bent = false;
      for (const [k, bl] of b.blocks.entries()) {
        const c = bl.centerline;
        if (c.length < 2) return null;
        if (pts.length) {
          if (dist(pts[pts.length - 1], c[0]) > 0.05) return null;
          const a0 = pts[pts.length - 2], a1 = pts[pts.length - 1], c1 = c[1];
          const u = norm(sub(a1, a0)), v = norm(sub(c1, c[0]));
          if (Math.abs(u.x * v.y - u.y * v.x) > 0.05) bent = true;
        } else pts.push(c[0]);
        for (let j = 1; j < c.length; j++) {
          if (dist(pts[pts.length - 1], c[j]) < 1e-6) continue;
          const wl = bl.widths?.length ? bl.widths[Math.min(j - 1, bl.widths.length - 1)] : b.width;
          pts.push(c[j]);
          ws.push(wl);
          own.push(k);
        }
      }
      return bent && pts.length === ws.length + 1 ? { pts, ws, own } : null;
    })();
    // alle Teilstücke des Gebäudes je Abschnitt (für die Fugen der Staffel); am Knick aus der gemeinsamen Gehrung
    const pieces: V[][][] = b.blocks.map(() => []);
    if (chain) mitredParts(chain.pts, false, chain.ws).forEach((p, j) => pieces[chain.own[j]].push(p.quad));
    else b.blocks.forEach((bl, k) => { pieces[k] = mitredParts(bl.centerline, false, bl.widths?.length ? bl.widths : b.width).map((p) => p.quad); });
    const all = pieces.flat();
    let base0 = 0;
    b.blocks.forEach((bl, k) => {
      const f = sections?.[i]?.[k] ?? l.floors[i];
      const h = heightOf(f, inputs);
      const idx = pieces[k].map((_, j) => base0 + j);
      base0 += pieces[k].length;
      const cut = activeCut(l, i, k, f);
      const st = cut ? staffelPieces(pieces[k], idx, all, cut, inputs.frameRotation ?? 0, l.staffelShape ? l.staffelShape(i, k, cut) : undefined) : null;
      if (st) {
        const hLow = heightOf(f - 1, inputs);
        for (const q of st.lowers) {
          parts.push({ quad: q, height: hLow });
          own.push(k);
        }
        for (const q of st.uppers) {
          parts.push({ quad: q, height: h, base: hLow, roof: partRoof(inputs.roof, q) });
          own.push(k);
        }
        return;
      }
      for (const q of pieces[k]) {
        parts.push({ quad: q, height: h, roof: partRoof(inputs.roof, q) });
        own.push(k);
      }
    });
    owner.push(own);
    const c = ensembleComplex.get(String(i));
    return { id: String(i), ...(group ? { group } : {}), ...(c ? { complex: c } : {}), parts };
  });
  return { solids, owner };
}

const distToSeg = (p: V, a: V, b: V): number => {
  const ab = sub(b, a);
  const L2 = ab.x * ab.x + ab.y * ab.y;
  const t = L2 > 1e-12 ? Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / L2)) : 0;
  return dist(p, add(a, mul(ab, t)));
};

/**
 * Try several height caps: for a cap of f storeys the buildings keep the setback depth d(f) from the zone boundary
 * (zone = plot) and 2·d(f) from each other; floors are capped at f. The layout closest to the target wins.
 */
/**
 * Spur der Suche (Nutzer 28.11.2026: „so viele Varianten wie möglich durchspielen und im 3D sichtbar machen“): je Aufruf von
 * `choose` die geprüften Anordnungen (`pool`) und die engere Wahl in Rangfolge (`ranked`). `pickForm` wählt statt der besten die
 * Anordnung mit diesem Form-Schlüssel („Alternative übernehmen“). Nur während generateOnParcel mit `trace`/`pickForm` gesetzt.
 */
let traceSink: { pool: { l: ScoredLayout; rem: number; score: number }[]; ranked: ScoredLayout[]; skipped?: ScoredLayout[] } | null = null;
let traceOut: GenTrace[] | null = null;
let pickFormSink: string | null = null;
/** wurde die Anordnung mit `pickFormSink` gefunden (sonst gilt die beste – die App übernimmt das Ergebnis dann nicht) */
let pickHit = false;

function chooseWithSetbacks(
  genZone: V[],
  zoneArea: number,
  T: number,
  inputs: GenerateOnParcelInputs,
  rules: SetbackRules,
  rng: Rng,
  noneFlag: boolean,
  candidates: (zone: V[], gaps: Gaps) => Layout[],
  align: (a: V, b: V) => number = () => 0,
  variation = 0,
  existing: SetbackBuilding[] = [],
  coreSides?: (l: ScoredLayout) => { blocked: Map<string, Set<Compass>>; shape: NonNullable<ScoredLayout['staffelShape']> },
): ScoredLayout | null | 'empty' {
  type PoolEntry = { l: ScoredLayout; score: number; rem: number; rescore?: (x: ScoredLayout, rem: number) => number; probed?: boolean };
  const pool: PoolEntry[] = [];
  // per height cap: stop after this many layouts that keep their Abstandsflächen / after this many checked ones
  const ENOUGH_FEASIBLE = 6;
  const MAX_CHECKED = 40;
  const { lo, hi } = floorBounds(inputs);
  if (hi <= 0) return null;
  // Lageglieder (Dok. 121 S1/S2) nur für Wohnen (Dok. 125 Stufe 1)
  const dwellings = hasDwellings(inputs.use);
  // Height caps are searched only within the band: a cap = the setback depth for that storey count. A deeper cap insets
  // the zone more (smaller footprint), a shallower cap less (bigger footprint, fewer legal storeys). The best cap toward
  // the target wins; the band is hard, so no cap above `hi` is tried (that used to yield 7/8 storeys on a 4–6 band).
  let anyLayout = false;
  const tryCaps = (caps: number[]): { best: ScoredLayout | null; score: number } => {
    let best: ScoredLayout | null = null;
    let bestScore = Infinity;
    for (const f of caps) {
      // roof of the generated buildings (deepest typology as bound): eaves walls + ⅓ D (< 70°), gable walls + D
      const roofAdd = roofAdditionParts(inputs.roof, Math.max(inputs.slabDepth, inputs.lDepth, inputs.uDepth, inputs.oDepth, 18));
      const d = setbackDepth(heightOf(f, inputs) + roofAdd.eaves, rules);
      const dGable = setbackDepth(heightOf(f, inputs) + roofAdd.full, rules);
      // along streets the facade may stand on the street line: an area reaching past the street middle (§ 6 Abs. 2) is
      // only a note since 20.11.2026 (user), not a reason to step back. Building lines (Fluchten) of the neighbours:
      // street facades step back to them.
      // Grenzbebauung: neighbour edges need no distance either
      // Anbau an Brandwände (Dok. 121 K1, Vorgabe): an Nachbarkanten mit einem Nachbarhaus auf der Grenze rückt die Zone nicht ein
      const onFirewall = (a: V, b: V) => !!rules.boundaryEdges?.length && edgeListed(a, b, rules.boundaryEdges);
      const varInset =
        rules.streets?.length || rules.boundaryBuilding || rules.boundaryEdges?.length
          ? insetPolygonVar(genZone, (a, b) => (streetHalfFor(a, b, rules.streets) > 0 ? align(a, b) : rules.boundaryBuilding || onFirewall(a, b) ? 0 : Math.max(d, align(a, b))))
          : null;
      const uni = varInset ? null : insetPolygon(genZone, d);
      const insetPoly = varInset ?? uni?.polygon ?? null;
      if (!insetPoly || polygonArea(insetPoly) < PLAN.minBlock * PLAN.minBlock) continue;
      // with the overlap switch: courtyards of one building only need the planning minimum; buildings on a shared
      // underground garage count as one building, so their facing/gable distances drop to the planning minimum too
      const overlap = !!rules.overlapSameBuilding;
      const joined = joinedByGarage(inputs);
      const gaps: Gaps = {
        facing: joined ? PLAN.minFacing : Math.max(PLAN.minFacing, 2 * d),
        gable: joined ? PLAN.minGap : 2 * dGable,
        point: joined ? PLAN.minPointGap : Math.max(PLAN.minPointGap, 2 * dGable),
        courtyard: overlap ? PLAN.minFacing : Math.max(PLAN.minFacing, 2 * d),
      };
      const ls = candidates(insetPoly, gaps);
      if (!ls.length) continue;
      anyLayout = true;
      const capped: GenerateOnParcelInputs = {
        ...inputs,
        averageNumberOfFloorsMin: Math.min(inputs.averageNumberOfFloorsMin, f),
        averageNumberOfFloorsMax: Math.min(inputs.averageNumberOfFloorsMax, f),
        maxHeight: Math.min(inputs.maxHeight, heightOf(f, inputs) + 0.01),
      };
      // Layouts of this cap in the order of their score. Each is scored by its FEASIBLE gfa: the real setback check
      // runs and lowers the offending buildings (never below the band minimum). A layout that still violates at `lo`
      // is penalised, so a feasible one always beats it. Only looking at the single best-scored layout per cap blocked
      // the generator: when that layout could not keep its Abstandsflächen (courtyard areas overlapping, areas off
      // the plot) the result was this broken layout, although the next ones would have fitted. So the search goes on
      // down the list until enough feasible layouts are known.
      const ranked0 = spaceRerank(rankLayouts(ls, zoneArea, capped, noneFlag));
      // mit Variation (Klick auf „Generieren“): je Form zuerst ihr bestes Layout prüfen (Dok. 66) – sonst füllen
      // Abwandlungen der bestbewerteten Form die wenigen Prüfplätze, und der Pool kennt nur eine Form
      const ranked = variation > 0 ? diversityFirst(ranked0) : ranked0;
      const scoreOf = (x: ScoredLayout, rem: number) => {
        const penalty = rem > 0 ? 1 + 0.01 * rem : 0;
        const S = x.buildings.reduce((a, b) => a + b.perFloor, 0);
        // mittlere Geschosszahl: mit Staffel (Dok. 126) aus den Abschnitten, nicht aus der BGF – eine Staffel ist kein Geschoss weniger
        const stacked = x.blockStaffel && x.blockFloors ? x.buildings.reduce((a, b, i) => a + b.blocks.reduce((t, _, k) => t + (x.blockFloors![i]?.[k] ?? x.floors[i]) * sectionAreaOf(b, k), 0), 0) : x.gfa;
        const avgF = S > 0 ? stacked / S : 0;
        // a miss that the user is told about (more than 5 % below the target) counts double: otherwise the preference
        // for few storeys (coverage term) picked a layout 10 % short over one that reaches the target a storey higher
        const shortfall = Math.max(0, 0.95 * T - x.gfa) / Math.max(T, 1);
        // Lageglieder (Dok. 121 S1) mit den Geschossen nach der Abstandsprüfung (höchster Abschnitt je Gebäude); geeicht nur für
        // Wohnen – andere Nutzungen wie auf wt/nutzungen ohne sie (Dok. 125 Stufe 1, nutzungsgewichtet erst in Stufe 2)
        const fl = x.blockFloors ? x.blockFloors.map((b, i) => (b.length ? Math.max(...b) : x.floors[i])) : x.floors;
        return Math.abs(x.gfa - T) / Math.max(T, 1) + shortfall + 0.004 * x.buildings.length + coverageTerm(inputs, avgF, S / zoneArea, lo, hi) + officeCompactTerm(x, x.floors, inputs) + penalty + (dwellings ? siteTerms(x.buildings, fl) + siteSpace(x.buildings, fl, undefined, true) : 0);
      };
      let feasibleCount = 0;
      const ofCap: PoolEntry[] = [];
      let k = 0;
      for (; k < ranked.length && k < MAX_CHECKED && feasibleCount < ENOUGH_FEASIBLE; k++) {
        const sc = ranked[k];
        const feasible: ScoredLayout = { ...sc, floors: [...sc.floors] };
        const rem = enforceSetbacks(feasible, genZone, inputs, rules, existing, { target: T, hi: f }).remaining;
        if (rem === 0) feasibleCount++;
        ofCap.push({ l: feasible, score: scoreOf(feasible, rem), rem, rescore: scoreOf });
      }
      // Spur: die nach der Bewertung aussortierten Anordnungen dieser Höhe (ohne Abstandsflächen-Prüfung)
      if (traceSink) (traceSink.skipped ??= []).push(...ranked.slice(k, k + 40));
      // The cap sets the distance to the plot boundary and the start storeys. Single sections may rise above it up to
      // the band maximum where their areas stay free (street sides, the wide part of a courtyard), so a wide layout is
      // credited with what it can really hold. That costs many checks, so only the layouts that matter get it: the
      // best-scored one and the one with the largest footprint of this cap, if they miss the target.
      if (f < hi) {
        const clean = ofCap.filter((p) => p.rem === 0 && p.l.gfa < 0.98 * T);
        const fp = (p: { l: ScoredLayout }) => p.l.buildings.reduce((a, b) => a + b.perFloor, 0);
        const chosen = new Set([...[...clean].sort((x, y) => x.score - y.score).slice(0, 1), ...[...clean].sort((x, y) => fp(y) - fp(x)).slice(0, 1)]);
        for (const p of chosen) {
          const up: ScoredLayout = { ...p.l, floors: [...p.l.floors], blockFloors: p.l.blockFloors?.map((x) => [...x]) };
          if (enforceSetbacks(up, genZone, inputs, rules, existing, { target: T }).remaining === 0 && up.gfa > p.l.gfa + 1) {
            p.l = up;
            p.score = scoreOf(up, 0);
          }
        }
      }
      for (const p of ofCap) {
        pool.push(p);
        if (p.score < bestScore - 1e-9) {
          bestScore = p.score;
          best = p.l;
        }
      }
    }
    return { best, score: bestScore };
  };
  // caps from the band maximum down to the band minimum (shallower caps = bigger footprint but fewer legal storeys).
  // Caps below `lo` are not tried: the band is hard, so a section never has fewer than `lo` storeys.
  const spread = (top: number) => {
    const caps = new Set<number>();
    for (let k = 0; k < 6; k++) caps.add(Math.max(lo, Math.round(top - ((top - lo) * k) / 5)));
    caps.add(lo);
    return [...caps].filter((c) => c >= lo && c <= top).sort((a, b) => b - a);
  };
  const { best } = tryCaps(spread(hi));
  if (!anyLayout) return 'empty';
  if (!pool.length) return best;
  if (pickFormSink || !coreSides) return select(rng)?.l ?? best;
  // Dok. 126: Kernseite der gewählten Anordnung. Erst die zusammengesetzten Gebäude kennen ihre Teilung und damit die Seiten, die im
  // Staffelgeschoss bündig bleiben. Setzt die Gewinnerin dort Staffeln, wird sie mit diesem Wissen neu angepasst und bewertet; fällt
  // sie zurück, kommt die nächste dran (höchstens vier Proben – billiger als die ganze Zone ein zweites Mal zu rechnen).
  // jede Runde zieht mit denselben Zufallszahlen (Kopie des Stroms); die letzte Wahl verbraucht sie wie ohne Probe
  const snap = rng.fork?.();
  const finish = <L,>(l: L): L => {
    if (snap) select(rng);
    return l;
  };
  for (let round = 0; ; round++) {
    const e = select(snap?.fork?.() ?? rng);
    if (!e) return finish(best);
    const l = e.l;
    const live = (i: number, k: number) => {
      const c = l.blockStaffel?.[i]?.[k];
      return !!c && c.f === (l.blockFloors?.[i]?.[k] ?? l.floors[i]);
    };
    if (round >= 4 || e.probed || !l.blockStaffel?.some((r, i) => r.some((_, k) => live(i, k)))) return finish(l);
    e.probed = true;
    // Probe: echte Staffelgeschosse (Kern bündig usw.); die Anordnung wird damit neu angepasst und bewertet
    const { blocked, shape } = coreSides(l);
    const off = (i: number, k: number) => live(i, k) && l.blockStaffel![i]![k]!.sides.every((x) => blocked.get(`${i}:${k}`)?.has(x));
    const trial: ScoredLayout = {
      ...l,
      floors: [...l.floors],
      blockFloors: l.blockFloors?.map((r) => [...r]),
      blockStaffel: l.blockStaffel.map((r, i) => r.map((c, k) => (!c || off(i, k) ? null : { ...c, sides: c.sides.filter((x) => !blocked.get(`${i}:${k}`)?.has(x)) }))),
      staffelBlocked: blocked,
      staffelShape: shape,
    };
    const rem = enforceSetbacks(trial, genZone, inputs, rules, existing, { target: T, blockedSides: blocked }).remaining;
    e.l = trial;
    e.rem = rem;
    e.score = e.rescore ? e.rescore(trial, rem) : e.score;
  }

  function select(rng: Rng): PoolEntry | null {
  // never a layout that breaks the Abstandsflächen while one exists that keeps them
  const clean = pool.filter((p) => p.rem === 0);
  let cands = clean.length ? clean : pool;
  const c = Math.max(0, Math.min(1, inputs.coverage ?? 0.5));
  // The target comes first (user, 20.11.2026): if layouts get within 5 % of it, only those are candidates; if none
  // does, only those about as close as the best one (3 % of the target). „Überbauung“ then decides among them how
  // the floor area is reached – it never trades floor area for footprint.
  const reach = cands.filter((p) => p.l.gfa >= 0.95 * T);
  if (reach.length) cands = reach;
  else {
    const bestErr = Math.min(...cands.map((p) => Math.abs(p.l.gfa - T)));
    cands = cands.filter((p) => Math.abs(p.l.gfa - T) <= bestErr + 0.03 * T);
  }
  // „Überbauung“ (20.11.2026). Before, a click drew the variant by its distance to the target alone – the slider took
  // no part in the draw – and its footprint term (0.4·(0.5 − c)·GRZ) moved the score by a few hundredths at most: at
  // the app defaults it changed nothing. Now the footprint share is ranked within the candidates (0 = smallest,
  // 1 = largest) and weighs up to ±0.25, far more than the few percent the candidates differ in the target: at 0 the
  // small footprint with the storeys used up wins, at 1 the large footprint with few storeys. At 0.5 the term is zero.
  const share = (p: { l: ScoredLayout }) => p.l.buildings.reduce((a, b) => a + b.perFloor, 0) / zoneArea;
  const gMin = Math.min(...cands.map(share));
  const gMax = Math.max(...cands.map(share));
  const ranked = cands
    .map((p, i) => ({ p, i, score: p.score - (gMax - gMin > 0.02 ? 0.5 * (2 * c - 1) * ((share(p) - gMin) / (gMax - gMin) - 0.5) : 0) }))
    .sort((x, y) => x.score - y.score || x.i - y.i);
  if (traceSink) {
    traceSink.pool = pool;
    traceSink.ranked = ranked.map((x) => x.p.l);
  }
  if (pickFormSink) {
    const hit = ranked.find((x) => formKey(x.p.l) === pickFormSink);
    if (hit) {
      pickHit = true;
      return hit.p;
    }
  }
  if (variation > 0 && ranked.length > 1) {
    // a click draws among the layouts that score almost like the best one (the pool holds many per height cap)
    // nach Form ziehen (Dok. 66): sonst stellen die Höhenstufen derselben Form fast den ganzen Pool
    const pick = pickDiverse(ranked, ranked[0].score, 0.07, rng, (x) => formKey(x.p.l));
    if (pick) return pick.p;
  }
  return ranked[0]?.p ?? null;
  }
}

/**
 * Reihenfolge: je Form (formKey) zuerst die zwei bestbewerteten Layouts (scheitert das beste an den Abstandsflächen, kommt
 * ein Geschwister derselben Form noch dran, Review 21.11.2026), danach der Rest in der alten Reihenfolge.
 */
/** so viele der bestbewerteten Layouts je Höhenstufe bekommen Freiraum und Licht (S2) vor der Abstandsprüfung (Dok. 121 §11.5) */
const SPACE_TOP = 6;

/**
 * Spitzengruppe umsortieren (Dok. 121 §11.5): die besten SPACE_TOP bekommen Freiraum- und Lichtglieder (S2) zum Score und werden
 * unter sich neu geordnet; der Rest bleibt dahinter. Die Zahl der Abstandsprüfungen ändert sich nicht, sie treffen bessere Kandidaten.
 */
function spaceRerank(ranked: ScoredLayout[]): ScoredLayout[] {
  if (ranked.length < 2) return ranked;
  // Schranke: wer schon ohne S2 um mehr als dessen Gewichtssumme hinter dem besten liegt, kann ihn nicht überholen
  const W = spaceBound();
  if (W <= 0) return ranked;
  const n = Math.min(SPACE_TOP, ranked.findIndex((l) => l.score > ranked[0].score + W) >>> 0 || 1);
  const head = ranked.slice(0, Math.max(1, Math.min(SPACE_TOP, n))).map((l, i) => ({ l, i, s: l.score + siteSpace(l.buildings, l.floors) }));
  if (head.every((x) => x.s === x.l.score)) return ranked;
  head.sort((a, b) => a.s - b.s || a.i - b.i);
  return [...head.map((x) => x.l), ...ranked.slice(head.length)];
}

function diversityFirst(ranked: ScoredLayout[], perForm = 2): ScoredLayout[] {
  const count = new Map<string, number>();
  const rounds: ScoredLayout[][] = Array.from({ length: perForm }, () => []);
  const rest: ScoredLayout[] = [];
  for (const l of ranked) {
    const k = formKey(l);
    const c = count.get(k) ?? 0;
    count.set(k, c + 1);
    if (c < perForm) rounds[c].push(l);
    else rest.push(l);
  }
  return [...rounds.flat(), ...rest];
}

/**
 * Fit the storeys to the Abstandsflächen, section by section (19.11./20.11.2026).
 *
 * Lowering: the section whose wall throws a violating area loses a storey (tallest first), never below the requested
 * minimum `lo`. Before, the whole building was lowered: 4 m² of overlap at the narrow end of a courtyard cost every
 * section a storey (−17 % floor area) and the target was missed although the rest of the building had room.
 *
 * Topping up (`target`): while the floor area is below the target, sections are raised by one storey (lowest first, up
 * to `hi`) wherever the areas stay free – that takes back what the lowering cost elsewhere.
 *
 * `fixed` sections (a high point) are neither lowered nor raised: the sections around them give way.
 *
 * A section that still violates at `lo` keeps `lo` and is reported (`remaining`). Writes `blockFloors`, `floors`
 * (lowest section per building) and `gfa`.
 */
function enforceSetbacks(
  l: ScoredLayout,
  zone: V[],
  inputs: GenerateOnParcelInputs,
  rules: SetbackRules,
  existing: SetbackBuilding[] = [],
  opts: { target?: number; hi?: number; fixed?: [number, number][]; blockedSides?: Map<string, Set<Compass>> } = {},
): { remaining: number } {
  const band = floorBounds(inputs);
  const floor = Math.max(1, band.lo);
  const hi = Math.max(floor, opts.hi ?? band.hi);
  const bf = l.buildings.map((b, i) => b.blocks.map((_, k) => l.blockFloors?.[i]?.[k] ?? l.floors[i]));
  const plot = { polygon: zone, streets: rules.streets };
  // sections that keep their storeys (a high point): the others give way
  const fixed = new Set((opts.fixed ?? []).map(([i, k]) => `${i}:${k}`));
  // Dok. 126: Staffel je Abschnitt. Statt einem Abschnitt ein Geschoss zu nehmen, springt sein oberstes Geschoss auf der Seite zurück,
  // deren Fläche verletzt; erst wenn Seiten und doppelte Tiefe nicht reichen, fällt das Geschoss weg (wie bisher).
  const useStaffel = autoStaffelOn(inputs);
  const rot = inputs.frameRotation ?? 0;
  const step = staffelStep(inputs, rules);
  const cuts: (StaffelCut | null)[][] = l.buildings.map((b, i) => b.blocks.map((_, k) => (useStaffel ? l.blockStaffel?.[i]?.[k] ?? null : null)));
  const geo = l.buildings.map((b) => {
    const pieces = b.blocks.map((bl) => mitredParts(bl.centerline, false, bl.widths?.length ? bl.widths : b.width).map((p) => p.quad));
    let o = 0;
    const idx = pieces.map((p) => p.map(() => o++));
    return { pieces, all: pieces.flat(), idx };
  });
  const piecesFor = (i: number, k: number, c: StaffelCut) => staffelPieces(geo[i].pieces[k], geo[i].idx[k], geo[i].all, c, rot, l.staffelShape ? l.staffelShape(i, k, c) : undefined);
  const cutOf = (i: number, k: number): StaffelCut | null => {
    const c = cuts[i][k];
    return c && c.f === bf[i][k] && bf[i][k] >= 2 ? c : null;
  };
  const lossOf = (i: number, k: number): number => {
    const c = cutOf(i, k);
    const p = c ? piecesFor(i, k, c) : null;
    return p ? staffelLoss(p) : 0;
  };
  const secGfa = (i: number, k: number) => bf[i][k] * sectionAreaOf(l.buildings[i], k) - lossOf(i, k);
  /** nächste Staffelstufe eines Abschnitts für die verletzten Seiten `want`, oder null (ausgeschöpft bzw. nicht planbar) */
  const nextCut = (i: number, k: number, wantIn: Compass[]): StaffelCut | null => {
    let want = wantIn;
    // Kernseite (Dok. 126): bleibt im Staffelgeschoss bündig – eine Staffel dort bewirkt nichts
    const blocked = (opts.blockedSides ?? l.staffelBlocked)?.get(`${i}:${k}`);
    if (blocked) want = want.filter((x) => !blocked.has(x));
    if (!useStaffel || bf[i][k] < 2 || !want.length) return null;
    const cur = cutOf(i, k);
    const cand: StaffelCut | null = !cur
      ? { depth: step, sides: [...want], f: bf[i][k] }
      : want.some((x) => !cur.sides.includes(x))
        ? { ...cur, sides: [...new Set([...cur.sides, ...want])] }
        : cur.depth < 2 * step - 1e-6
          ? { ...cur, depth: 2 * step }
          : null;
    return cand && piecesFor(i, k, cand) ? cand : null;
  };
  /** violations and the sections (i:k) whose walls throw a violating area, with the sides (compass) of those walls */
  type StreetHit = { sides: Set<Compass>; excess: number };
  const check = (): { count: number; bad: [number, number][]; sides: Map<string, Set<Compass>>; street: Map<string, StreetHit> } => {
    STAFFEL_STATS.checks++;
    const { solids, owner } = setbackSolids({ ...l, blockStaffel: cuts }, inputs, bf);
    const c = checkSetbacks(solids, plot, rules, 0.5, existing);
    const sides = new Map<string, Set<Compass>>();
    const street = new Map<string, StreetHit>();
    const bad = new Map<string, [number, number]>();
    // Abschnitt (i:k) und Himmelsrichtung der Wand einer Fläche
    const sectionOf = (a: (typeof c.areas)[number], visit: (key: string, i: number, k: number, side: Compass) => void) => {
      const i = Number(a.buildingId);
      const m = mul(add(a.polygon[0], a.polygon[1]), 0.5);
      const side = edgeCompass(a.polygon[0], a.polygon[1], rot);
      const seen = new Set<string>();
      solids[i]?.parts.forEach((p, pi) => {
        const q = p.quad;
        const key = `${i}:${owner[i][pi]}`;
        if (!seen.has(key) && q.some((v, e) => distToSeg(m, v, q[(e + 1) % q.length]) < 0.1)) {
          seen.add(key);
          visit(key, i, owner[i][pi], side);
        }
      });
    };
    for (const a of c.areas) {
      if (!a.ok)
        sectionOf(a, (key, i, k, side) => {
          bad.set(key, [i, k]);
          (sides.get(key) ?? sides.set(key, new Set()).get(key)!).add(side);
        });
      if ((a.streetExcess ?? 0) > 0.5)
        sectionOf(a, (key, _i, _k, side) => {
          const h = street.get(key) ?? street.set(key, { sides: new Set(), excess: 0 }).get(key)!;
          h.sides.add(side);
          h.excess += a.streetExcess ?? 0;
        });
    }
    return { count: c.violations, bad: [...bad.values()], sides, street };
  };
  let remaining = 0;
  for (let iter = 0; iter < 400; iter++) {
    const c = check();
    remaining = c.count;
    if (!c.count) break;
    // tallest violating section first; it either steps back (Staffel) or loses a storey
    let pick: { i: number; k: number; cut: StaffelCut | null } | null = null;
    for (const [i, k] of c.bad) {
      if (fixed.has(`${i}:${k}`)) continue;
      const cut = nextCut(i, k, [...(c.sides.get(`${i}:${k}`) ?? [])]);
      if (!cut && bf[i][k] <= floor) continue;
      if (!pick || bf[i][k] > bf[pick.i][pick.k]) pick = { i, k, cut };
    }
    if (!pick) break;
    if (pick.cut) cuts[pick.i][pick.k] = pick.cut;
    else {
      cuts[pick.i][pick.k] = null;
      bf[pick.i][pick.k] -= 1;
    }
  }
  const gfaOf = () => l.buildings.reduce((s, b, i) => s + b.blocks.reduce((t, _, k) => t + secGfa(i, k), 0), 0);
  // Aufräumen: eine Staffel, die nach späteren Absenkungen nicht mehr nötig ist, kostet Fläche und sperrt das Aufstocken – zuerst
  // ganz weg, sonst die einfache statt der doppelten Tiefe, sonst ohne die Seiten, die nichts mehr bewirken
  if (useStaffel) {
    const base = remaining;
    l.buildings.forEach((b, i) => b.blocks.forEach((_, k) => {
      const c = cutOf(i, k);
      if (!c) return;
      const tries: (StaffelCut | null)[] = [null];
      if (c.depth > step + 1e-6) tries.push({ ...c, depth: step });
      if (c.sides.length > 1) for (const x of c.sides) tries.push({ ...c, sides: c.sides.filter((y) => y !== x) });
      for (const t of tries) {
        if (t && !piecesFor(i, k, t)) continue;
        cuts[i][k] = t;
        if (check().count <= base) return;
      }
      cuts[i][k] = c;
    }));
  }
  if (remaining === 0 && opts.target && opts.target > 0) {
    const T = opts.target;
    let gfa = gfaOf();
    // a section that could not take one more storey never can later (the others only grow)
    const blocked = new Set<string>();
    for (let guard = 0; guard < 400 && gfa < T; guard++) {
      const cands: { i: number; k: number; a: number }[] = [];
      l.buildings.forEach((b, i) => b.blocks.forEach((_, k) => {
        // a section with a Staffel is at its limit: one more storey would need a second Staffel below the first
        if (bf[i][k] < hi && !blocked.has(`${i}:${k}`) && !fixed.has(`${i}:${k}`) && !cutOf(i, k)) cands.push({ i, k, a: sectionAreaOf(b, k) });
      }));
      cands.sort((x, y) => bf[x.i][x.k] - bf[y.i][y.k] || y.a - x.a || x.i - y.i || x.k - y.k);
      let raised = false;
      for (const c of cands) {
        const before = secGfa(c.i, c.k);
        const closer = (g: number) => Math.abs(gfa + g - T) < Math.abs(gfa - T);
        bf[c.i][c.k] += 1;
        cuts[c.i][c.k] = null;
        let r: ReturnType<typeof check> | null = null;
        if (closer(c.a)) {
          r = check();
          if (r.count === 0) {
            gfa += c.a;
            raised = true;
            break;
          }
        }
        // Dok. 126 Stufe 2: das Geschoss kommt als Staffel, wenn es voll an den Abstandsflächen scheitert
        if (r && useStaffel) {
          let want = [...(r.sides.get(`${c.i}:${c.k}`) ?? [])];
          for (let tries = 0; tries < 6; tries++) {
            const cut = nextCut(c.i, c.k, want);
            if (!cut) break;
            cuts[c.i][c.k] = cut;
            const g = secGfa(c.i, c.k) - before;
            if (g <= 0 || !closer(g)) break;
            const r2 = check();
            if (r2.count === 0) {
              gfa += g;
              raised = true;
              break;
            }
            want = [...(r2.sides.get(`${c.i}:${c.k}`) ?? [])];
            if (!want.length) break; // the violation lies elsewhere: the Staffel cannot help
          }
          if (raised) break;
        }
        bf[c.i][c.k] -= 1;
        cuts[c.i][c.k] = null;
        blocked.add(`${c.i}:${c.k}`);
      }
      if (!raised) break;
    }
  }
  if (remaining === 0 && opts.target && opts.target > 0) {
    // … and the other way round: the staggering after the neighbours cannot go below `lo`, so next to tall
    // neighbours it only adds. The profile stays, but a surplus of more than 5 % over the target comes down again,
    // tallest sections first, as long as that brings the floor area closer.
    const T = opts.target;
    let gfa = gfaOf();
    for (let guard = 0; guard < 400 && gfa > 1.05 * T; guard++) {
      let pick: { i: number; k: number; a: number } | null = null;
      l.buildings.forEach((b, i) => b.blocks.forEach((_, k) => {
        // floor area the section gives back when it loses its top storey (with a Staffel: the Staffel)
        const a = secGfa(i, k) - (bf[i][k] - 1) * sectionAreaOf(b, k);
        if (bf[i][k] <= floor || fixed.has(`${i}:${k}`) || Math.abs(gfa - a - T) >= Math.abs(gfa - T)) return;
        if (!pick || bf[i][k] > bf[pick.i][pick.k] || (bf[i][k] === bf[pick.i][pick.k] && a < pick.a)) pick = { i, k, a };
      }));
      if (!pick) break;
      const p: { i: number; k: number; a: number } = pick;
      bf[p.i][p.k] -= 1;
      cuts[p.i][p.k] = null;
      gfa -= p.a;
    }
  }
  // Straßenmitte (Nutzer 17.12.2026): eine Fläche über die Straßenmitte hinaus bleibt zulässig (Hinweis, Nutzerentscheid 20.11.), aber
  // wo ein Staffelgeschoss sie hinter die Mitte holt, springt das oberste Geschoss dort zurück – die Geschosszahl bleibt. Nur wenn
  // die Überschreitung damit verschwindet oder sich wenigstens halbiert; die Kernseite bleibt bündig (wie überall), dort bleibt es beim
  // Hinweis.
  const streetKeys = new Set<string>();
  if (useStaffel && remaining === 0 && rules.streets?.length) {
    const done = new Set<string>();
    for (let guard = 0; guard < 60; guard++) {
      const c = check();
      if (c.count) break;
      const next = [...c.street.entries()].filter(([key]) => !done.has(key)).sort((a, b) => b[1].excess - a[1].excess)[0];
      if (!next) break;
      const [key, hit0] = next;
      done.add(key);
      const [i, k] = key.split(':').map(Number);
      const save = cuts[i][k];
      let hit: StreetHit | undefined = hit0;
      // letzte Staffel, die die Überschreitung ganz behebt oder wenigstens halbiert (dann so weit zurück, wie es ohne Geschossverlust geht)
      let good: StaffelCut | null | undefined;
      for (let t = 0; t < 4 && hit; t++) {
        const cand = nextCut(i, k, [...hit.sides]);
        if (!cand) break;
        cuts[i][k] = cand;
        const r = check();
        if (r.count) break;
        hit = r.street.get(key);
        if (!hit || hit.excess <= 0.5 * hit0.excess) good = cand;
      }
      // sonst kostet die Staffel Fläche und lässt den Hinweis stehen
      cuts[i][k] = good ?? save;
      if (good) {
        streetKeys.add(key);
        STAFFEL_STATS.street++;
      }
    }
  }
  l.blockFloors = bf;
  l.floors = bf.map((fl, i) => (fl.length ? Math.min(...fl) : l.floors[i]));
  l.gfa = gfaOf();
  const active = cuts.map((r, i) => r.map((_, k) => cutOf(i, k)));
  if (streetKeys.size) l.staffelStreet = streetKeys;
  else delete l.staffelStreet;
  if (active.some((r) => r.some(Boolean))) l.blockStaffel = active;
  else delete l.blockStaffel;
  return { remaining };
}

// ---------------------------------------------------------------------------
// generate-on-parcel

interface ZoneResult {
  objects: PlotraObject[];
  messages: ComputeMessage[];
  ok: boolean;
  /** nur beim Kopf der Zone (K2, solitaireZone bare): Wohnungsflächen und Grundriss (Zonenkoordinaten) für Stellplätze des Rests */
  head?: { unitAreas: number[]; quads: V[][] };
}

/** Kopf der Zone (K2), den der Rest bei Stellplätzen mitzählt: eine gemeinsame Tiefgarage bzw. ein Stellplatzbedarf je Zone */
interface HeadExtra {
  buildings: Building[];
  unitAreas: number[];
  quads: V[][];
}

function allowedShapes(inputs: GenerateOnParcelInputs): { allowed: Set<Shape>; noneSelected: boolean } {
  const allowed = new Set<Shape>();
  if (inputs.pointHouseBuildings) allowed.add('point');
  if (inputs.slabBuildings) allowed.add('slab');
  if (inputs.lShapedBuildings) allowed.add('L');
  if (inputs.uShapedBuildings) allowed.add('U');
  if (inputs.oShapedBuildings) allowed.add('O');
  const noneSelected = allowed.size === 0;
  if (noneSelected) for (const s of ['point', 'slab', 'L', 'U', 'O'] as Shape[]) allowed.add(s);
  return { allowed, noneSelected };
}

/** Spur einer Zone in Szenariokoordinaten: höchstens ~120 Anordnungen (alle der engeren Wahl, der Rest gleichmäßig verteilt) */
/** Suchspur eines Ensemble-Angebots: die geprüften Ensembles (Körper als Grundflächen), zuletzt das übernommene */
function ensembleTrace(r: EnsembleResult, chosen: Ensemble, failed: Set<Ensemble>, frame: ZoneFrame, inputs: GenerateOnParcelInputs, zoneArea: number): GenTrace {
  const toWorld = toWorldFn(frame);
  const r1 = (n: number) => Math.round(n * 10) / 10 + 0;
  const entry = (e: Ensemble, violations: number, isChosen: boolean, i: number): GenTraceEntry => ({
    buildings: e.houses.map((h) => ({ quads: h.bars.map((q) => q.map((pt) => { const w = toWorld(pt); return { x: r1(w.x), y: r1(w.y) }; })), height: r1(heightOf(h.floors, inputs)), floors: h.floors })),
    gfa: Math.round(e.gfa) + 0,
    footprint: Math.round(e.houses.reduce((a, h) => a + h.area, 0)) + 0,
    violations,
    score: Math.round(e.score * 1000) / 1000 + 0,
    form: `ensemble-${i}`,
    shapes: [...new Set(e.houses.map((h) => h.kind))],
    ...(isChosen ? { chosen: true } : {}),
  });
  const tried = (r.tried ?? r.ensembles.map((e) => ({ e, cut: false }))).filter((x) => x.e !== chosen);
  // schlechtere zuerst, die besten zuletzt (die Suche „läuft auf das Ergebnis zu“)
  const entries = tried.slice(0, 119).reverse().map((x, i) => entry(x.e, failed.has(x.e) ? 1 : x.cut ? -1 : 0, false, i));
  entries.push(entry(chosen, 0, true, entries.length));
  return { zoneArea: Math.round(zoneArea), tested: Math.max(entries.length, r.stats.states), entries };
}

function traceOf(sink: NonNullable<typeof traceSink>, chosen: ScoredLayout, frame: ZoneFrame, inputs: GenerateOnParcelInputs, zoneArea: number): GenTrace {
  const toWorld = toWorldFn(frame);
  // + 0: kein −0 (JSON macht daraus 0)
  const r1 = (n: number) => Math.round(n * 10) / 10 + 0;
  // Rang je Form in der engeren Wahl
  // Rang: die besten 4 der engeren Wahl mit verschiedener Bauform-Kombination (Formen und Zahl der Gebäude)
  const rankOf = new Map<ScoredLayout, number>();
  const seen = new Set<string>();
  const kind = (l: ScoredLayout) => `${[...l.buildings.map((b) => b.shape)].sort().join('+')}`;
  for (const l of [chosen, ...sink.ranked]) {
    const k = kind(l);
    if (seen.has(k) || seen.size >= 4) continue;
    seen.add(k);
    rankOf.set(l, seen.size - 1);
  }
  const checked = sink.pool.length ? sink.pool : sink.ranked.map((l) => ({ l, rem: 0, score: l.score }));
  // geprüfte zuerst, dann die nach der Bewertung aussortierten (violations −1: nicht geprüft)
  const all = [...checked, ...(sink.skipped ?? []).map((l) => ({ l, rem: -1, score: l.score }))];
  const MAX = 120;
  const keep = new Set<number>();
  all.forEach((p, i) => {
    if (p.l === chosen || rankOf.has(p.l)) keep.add(i);
  });
  const step = all.length > MAX ? all.length / (MAX - keep.size || 1) : 1;
  for (let x = 0; x < all.length && keep.size < MAX; x += step) keep.add(Math.floor(x));
  const entries: GenTraceEntry[] = [...keep]
    .sort((a, b) => a - b)
    .map((i) => {
      const p = all[i];
      const l = p.l;
      return {
        buildings: l.buildings.map((b, bi) => {
          const f = Math.max(l.floors[bi] ?? 0, ...(l.blockFloors?.[bi] ?? []));
          return { quads: b.parts.map((q) => q.quad.map((pt) => { const w = toWorld(pt); return { x: r1(w.x), y: r1(w.y) }; })), height: r1(heightOf(f, inputs)), floors: f };
        }),
        gfa: Math.round(l.gfa) + 0,
        footprint: Math.round(l.buildings.reduce((a, b) => a + b.perFloor, 0)) + 0,
        violations: p.rem,
        score: Math.round(p.score * 1000) / 1000 + 0,
        form: formKey(l),
        shapes: [...new Set(l.buildings.map((b) => b.shape))],
        ...(l === chosen ? { chosen: true } : {}),
        ...(rankOf.has(l) ? { rank: rankOf.get(l)! } : {}),
      };
    });
  return { zoneArea: Math.round(zoneArea), tested: all.length, entries };
}

/**
 * Zone planen. Bei der Bauform L-Winkel zusätzlich der frei stehende Winkelbau (solitaireZone 'wings'): er gilt, wenn die Winkel an
 * den Zonenkanten keine Bebauung ergeben, mehr Abstandsflächen-Verstöße haben oder das Ziel deutlich schlechter treffen.
 */
/**
 * Geschossnutzungen [EG, Obergeschosse] mit der Hauptnutzung des Szenarios (Dok. 121): Wohnen wird zur Hauptnutzung, Gewerbe im EG
 * bleibt. Ohne Hauptnutzung (oder Wohnen) wie bisher nur das EG – adjustFloorFunctions ergänzt Wohnen darüber.
 */
/** Nutzung als ein Baukörper ohne Teilung: Hallen, Parkhaus, Technik */
const VOLUME_USE = (id: string | undefined): boolean => { const p = useOf(id ?? ''); return !!p && (p.family === 'halle' || p.id === 'parking' || p.id === 'technical'); };
/**
 * Nutzungsmix auf fertige Häuser (Pfade am Generatorkern vorbei, etwa die Winkelbauten hinter einem Kopf): je Abschnitt eine
 * Nutzung nach Mix und Straßenlage, betroffene Häuser mit der neuen Geschossnutzung neu geplant (wie die Zuordnung im 3D)
 */
function mixFinished(objects: PlotraObject[], inputs: GenerateOnParcelInputs, rules: { streets?: { a: V; b: V; half: number }[] }, frame: ZoneFrame, global: GlobalInputs): PlotraObject[] {
  const mix = activeMix(inputs);
  if (!mix) return objects;
  const toLocal = (p: V): V => rotate(sub(p, frame.position), -frame.rotation);
  type Det = { blocks?: { centerline: V[]; numberOfFloors: number; floorFunctionIds: string[]; widths?: number[] }[] };
  const bs = objects.filter((o): o is Building => o.type === 'building' && o.footprint.type === 'polyline' && o.detailing.type === 'detailed' && !!(o.detailing as Det).blocks?.length);
  const units: { b: Building; k: number }[] = bs.flatMap((b) => (b.detailing as Det).blocks!.map((_, k) => ({ b, k })));
  if (units.length < 2) return objects;
  const links: [number, number][] = [];
  units.forEach((u, j) => { if (j > 0 && units[j - 1]!.b === u.b) links.push([j - 1, j]); });
  const world = (b: Building, p: V): V => add(rotate(p, b.transformation.rotation ?? 0), b.transformation.position);
  const houses = units.map(({ b, k }): MixHouse => {
    const bl = (b.detailing as Det).blocks![k]!;
    const w = bl.widths?.[0] ?? (b.footprint as PolylineFootprint).width;
    return { gfa: bl.numberOfFloors * polylineLength(bl.centerline) * w, exposure: streetExposure({ points: bl.centerline.map((p) => toLocal(world(b, p))), width: w }, rules.streets ?? []), point: false };
  });
  const uses = assignUses(houses, mix, links);
  const changed = new Map<Building, Building>();
  units.forEach(({ b, k }, j) => {
    const bl = (b.detailing as Det).blocks![k]!;
    const next = mainUseFloors(bl.floorFunctionIds[0] === 'commercial' ? 'commercial' : 'apartments', uses[j]);
    if (JSON.stringify(adjustFloorFunctions(bl.floorFunctionIds, 2).slice(0, 2)) === JSON.stringify(adjustFloorFunctions(next, 2).slice(0, 2))) return;
    const nb = changed.get(b) ?? structuredClone(b);
    (nb.detailing as Det).blocks![k]!.floorFunctionIds = next;
    changed.set(b, nb);
  });
  if (!changed.size) return objects;
  return objects.map((o) => {
    const nb = o.type === 'building' ? changed.get(o as Building) : undefined;
    if (!nb) return o;
    try {
      const r = regenerateBuilding({ building: nb, userProjectDefaults: global, options: { changedParameter: "building_function", keepLength: false } });
      const out = r.plotraObjects?.find((x) => x.type === 'building' && x.id === nb.id);
      return out ?? o;
    } catch {
      return o;
    }
  });
}

/**
 * Teilung nach der Nutzung, die das Haus am Ende trägt (Nutzer 18.12.2026: Büro 60 / Wohnen 40 → das Wohnhaus stand als Büroplatte
 * „Generic_straight“ da, ohne Wohnungsgrundriss, 0 Wohnungen): Die Suche teilt alle Häuser nach der Hauptnutzung, die Nutzungen
 * vergibt sie danach. Ein Haus mit Wohnungen in einer Büroplatte wird in Spänner-Abschnitte neu geteilt, ein reines Bürohaus in
 * Abschnitten (Mix „gemischt“) zur durchgehenden Platte – wie beim Ändern der Nutzung im Gebäude-Panel (regenerateBuilding).
 */
function useSegmentation(r: ZoneResult, inputs: GenerateOnParcelInputs, global: GlobalInputs): ZoneResult {
  if (!activeMix(inputs) && !inputs.podiumUse) return r;
  type Det = { blocks?: { typologyId: string; floorFunctionIds: string[] }[] };
  const wrong = (b: Building): boolean => {
    if (b.footprint.type !== 'polyline' || b.detailing.type !== 'detailed') return false;
    const bl = (b.detailing as Det).blocks ?? [];
    if (!bl.length) return false;
    // nur Häuser mit einer Nutzung (die Neuteilung nimmt die Geschossnutzungen des ersten Abschnitts für alle)
    const upper = (x: { floorFunctionIds: string[] }) => [...new Set(x.floorFunctionIds.slice(1).length ? x.floorFunctionIds.slice(1) : x.floorFunctionIds)].sort().join();
    if (bl.some((x) => upper(x) !== upper(bl[0]!))) return false;
    const fns = bl.flatMap((x) => x.floorFunctionIds);
    const officeOnly = fns.every((f) => f === 'commercial' || !!officeSpec(f)) && fns.some((f) => !!officeSpec(f));
    if (officeOnly) return bl.some((x) => x.typologyId !== GENERIC_ID);
    const res = (x: { floorFunctionIds: string[] }) => x.floorFunctionIds.some((f) => isResidentialUse(f) && !lodgingSpec(f));
    // Wohnhaus tiefer als 14 m (Zeilen-Vorgabe 16,5 m): Spänner zu tief, Grundriss ohne Wohnungen oder mit 9,8 m tiefen Räumen
    if (b.footprint.width > RES_DEPTH_MAX + 0.01 && bl.every(res)) return true;
    return bl.some((x) => x.typologyId === GENERIC_ID && res(x));
  };
  if (!r.objects.some((o) => o.type === 'building' && wrong(o as Building))) return r;
  return {
    ...r,
    objects: r.objects.map((o) => {
      if (o.type !== 'building' || !wrong(o as Building)) return o;
      try {
        const b = structuredClone(o as Building);
        if (b.footprint.type !== 'polyline') return o;
        const out = regenerateBuilding({ building: b, userProjectDefaults: global, options: { changedParameter: 'reference_line', editedFootprint: b.footprint, keepLength: true } });
        const nb = out.plotraObjects?.find((x) => x.type === 'building' && x.id === o.id) as Building | undefined;
        // Wohnungen in Bürotiefe (16,2/18,9 m) finden keine Spänner-Familie: dann in der Wohntiefe (Vorgabe im Band 10–16,5 m, sonst
        // 13 m) – schmaler auf derselben Mittellinie, die Abstandsflächen bleiben eingehalten
        const deepRes = (z: Building) => z.footprint.type === 'polyline' && z.footprint.width > RES_DEPTH_MAX + 0.01 && ((z.detailing as Det).blocks ?? []).some((x) => x.floorFunctionIds.some((f) => isResidentialUse(f) && !lodgingSpec(f)));
        if (nb && (((nb.detailing as Det).blocks ?? []).some((x) => x.typologyId === GENERIC_ID) || deepRes(nb)) && nb.footprint.type === 'polyline') {
          const d = deepRes(nb) ? RES_DEPTH : inputs.slabDepth >= 10 && inputs.slabDepth <= RES_DEPTH_MAX && inputs.slabDepth < nb.footprint.width ? inputs.slabDepth : 13;
          if (d < nb.footprint.width - 0.1) {
            const fp = { ...nb.footprint, width: d, widths: undefined };
            const r2 = regenerateBuilding({ building: { ...structuredClone(nb), footprint: fp }, userProjectDefaults: global, options: { changedParameter: 'width', editedFootprint: fp, keepLength: true } });
            const nb2 = r2.plotraObjects?.find((x) => x.type === 'building' && x.id === o.id) as Building | undefined;
            if (nb2 && !((nb2.detailing as Det).blocks ?? []).some((x) => x.typologyId === GENERIC_ID)) return nb2;
            if (deepRes(nb)) return o;
          }
        }
        return nb ?? o;
      } catch {
        return o;
      }
    }),
  };
}

/** Anteil der Mittellinie eines Hauses, der an einer Straße liegt (Fassade höchstens 8 m von der Straßenkante; Nutzungsmix L1) */
function streetExposure(b: { points: V[]; width: number }, streets: { a: V; b: V; half: number }[]): number {
  const st = streets.filter((x) => x.half > 0);
  if (!st.length) return 0.5;
  const pts = b.points;
  let on = 0, all = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const L = dist(pts[i], pts[i + 1]);
    const n = Math.max(1, Math.ceil(L / 3));
    for (let k = 0; k < n; k++) {
      const p = add(pts[i], mul(sub(pts[i + 1], pts[i]), (k + 0.5) / n));
      all += L / n;
      if (st.some((x) => distPointSegment(p, x.a, x.b) <= b.width / 2 + 8)) on += L / n;
    }
  }
  return all > 0 ? on / all : 0;
}

/** Anordnung des Nutzungsprogramms (Dok. 132 §5); ohne Angabe wie bisher gemischt (gespeicherte Szenarien rechnen gleich) */
export function useLayoutOf(inputs: Pick<GenerateOnParcelInputs, 'useLayout' | 'podiumUse'>): 'ensemble' | 'podium' | 'mixed' {
  if (inputs.useLayout === 'podium') return inputs.podiumUse ? 'podium' : 'mixed';
  return inputs.useLayout ?? 'mixed';
}

export function mainUseFloors(eg: string, use: string | undefined): string[] {
  if (!use || use === 'apartments') return [eg];
  // Hallen, Parkhaus, Einfamilienhaus, Technik: kein Laden im Erdgeschoss
  const p = useOf(use);
  if (p && (p.family === 'halle' || p.id === 'parking' || p.id === 'house' || p.id === 'technical')) return [use, use];
  // Hotel: Erdgeschoss ist Lobby/Frühstück des Hotels (Fläche), kein Laden
  if (p?.id === 'hotel') return [use, use];
  return [eg === 'apartments' ? use : eg, use];
}

/** Abstand bis zu dem ein Abschnitt als „an der Straße“ gilt: halbe Gebäudetiefe + Vorzone (Baulinie, Vorgarten) */
const STREET_FRONT_REACH = 12;

/**
 * Erdgeschossnutzung eines Abschnitts (GenerateOnParcelInputs.groundFloorUse): 'street' gibt Gewerbe nur, wenn die Mittellinie
 * höchstens halbe Tiefe + 12 m von einer Straßenkante entfernt ist; ohne Straßenkanten Gewerbe wie bisher.
 */
export function groundFloorFunctionFor(
  use: GenerateOnParcelInputs['groundFloorUse'],
  centerline: readonly V[],
  width: number,
  streets: readonly { a: V; b: V; half: number }[] | undefined,
): 'commercial' | 'apartments' {
  if (use === 'commercial') return 'commercial';
  if (use === 'apartments') return 'apartments';
  if (!streets?.length) return 'commercial';
  const reach = width / 2 + STREET_FRONT_REACH;
  const pts: V[] = [];
  for (let i = 0; i < centerline.length; i++) {
    pts.push(centerline[i]!);
    if (i + 1 < centerline.length) {
      const a = centerline[i]!;
      const b = centerline[i + 1]!;
      const n = Math.max(1, Math.ceil(dist(a, b) / 2));
      for (let k = 1; k < n; k++) pts.push(add(a, mul(sub(b, a), k / n)));
    }
  }
  return pts.some((p) => streets.some((s) => s.half > 0 && distPointSegment(p, s.a, s.b) <= reach)) ? 'commercial' : 'apartments';
}

/** Bürotiefen, die der Generator gegeneinander erprobt (Dok. 121 §2.3; Nutzer 14.12.2026: „ganz andere Gebäudeabmessungen erproben“):
 *  Zweibund 13,5 m, Kombi 16,2 m (2 × 8,10-m-Feld), Dreibund / Open Space 18,9 m */
const OFFICE_DEPTHS = [13.5, 16.2, 18.9];
/** Wohnen: größte Spännertiefe ohne Mittelzone (Grundrissgenerator Regel A-14) und die Tiefe, die dagegen antritt */
const RES_DEPTH_MAX = 14;
const RES_DEPTH = 13.5;

/**
 * Programm verfehlt (eine Nutzung fehlt oder weicht um mehr als 10 Punkte ab; Nutzer 18.12.2026: „alle Einstellungen sollen zu den
 * gewünschten Ergebnissen führen“): die andere Anordnung als Rückfall, mit Hinweis – getrennte Gebäude für „gemischt“ (ein Punkthaus
 * lässt sich nicht teilen), Hausabschnitte mit eigenem Kern für „Ensemble“ (U/Hof füllt das Grundstück). Für jedes Ergebnis der Zone,
 * auch eine übernommene Komposition (L-Form Büro 60/Wohnen 40: Ensemble mit 27 % Wohnen, Abschnitte mit 44 % und mehr BGF)
 */
function mixRescue(res: ZoneResult, args: Parameters<typeof generateZoneBase>): ZoneResult {
  const inputs = args[1];
  const progEnsemble = useLayoutOf(inputs) === 'ensemble' && !!activeMix(inputs) && !inputs.solitaireBuildings && !inputs.targetNia && !inputs.targetGfa && !inputs.keepFloors && allowedShapes(inputs).noneSelected;
  const lay = useLayoutOf(inputs);
  if (activeMix(inputs) && !mixFallback && !inputs.solitaireBuildings && !inputs.targetNia && !inputs.targetGfa && !inputs.keepFloors && lay !== 'podium') {
    const miss = mixMiss(res, inputs);
    if (miss > 0.1) {
      const gfaOf = (z: ZoneResult) => z.objects.reduce((t, o) => t + (o.type === 'building' ? (buildingTotals(o as Building).gfa ?? 0) : 0), 0);
      const bad = (z: ZoneResult) => z.messages.some((m) => /still violate the setback rules/.test(m.message)) || !z.objects.some((o) => o.type === 'building');
      const again = (inp: GenerateOnParcelInputs, forced: boolean): ZoneResult => {
        mixFallback = true;
        ensembleForced = forced;
        try {
          return generateZoneBase(...(Object.assign([...args], { 1: inp }) as Parameters<typeof generateZoneBase>));
        } finally {
          mixFallback = false;
          ensembleForced = false;
        }
      };
      const variant = Math.max(1, Math.floor(inputs.ensembleVariant ?? 0));
      // besser: trifft das Programm (≤ 10 Punkte) und ist um 5 Punkte näher, oder um mehr als 10 Punkte näher (L-Form Büro 60/Wohnen 40:
      // Ensemble 27 % Wohnen bei 8.517 m², Abschnitte 44 % bei 10.545 m² – vorher verworfen, 9 Punkte < 10)
      const better = (z: ZoneResult) => { const m = mixMiss(z, inputs); return m < miss - 0.1 || (m <= 0.1 && m < miss - 0.05); };
      // beide Anordnungen erproben, die bessere gilt (L-Form Büro 60/Wohnen 40: getrennte Häuser 27 % Wohnen bei 8.517 m², Abschnitte
      // 44 % bei 10.545 m² – vorher kehrte der erste Rückfall zurück, ohne die Abschnitte zu prüfen)
      const cands: { z: ZoneResult; note: string | null }[] = [];
      // 1. getrennte Gebäude (Ensemble-Suche, mit gewählter Bauform nur mit ihr)
      if (!progEnsemble) {
        const alt = again({ ...inputs, useLayout: 'ensemble', ensembleVariant: variant }, true);
        if (!bad(alt) && better(alt) && gfaOf(alt) >= 0.75 * gfaOf(res)) cands.push({ z: alt, note: lay === 'ensemble' ? null : 'Use mix: the buildings could not be split by section – the uses were given separate buildings.' });
      }
      // 2. Hausabschnitte mit eigenem Kern
      // (nur mit gewählter Bauform: das freie Ensemble bleibt bei getrennten Häusern und meldet die Abweichung, Dok. 132 §6)
      if (lay === 'ensemble' && !progEnsemble && !cands.some((c) => mixMiss(c.z, inputs) <= 0.05)) {
        const sec = again({ ...inputs, useLayout: 'mixed' }, false);
        if (!bad(sec) && better(sec) && gfaOf(sec) >= 0.8 * gfaOf(res)) cands.push({ z: sec, note: 'Use programme: separate buildings do not fit with the selected typology – the uses were split by building section (own core each).' });
      }
      // die bessere: im Programm (≤ 10 Punkte) vor außerhalb, dann mehr BGF
      const score = (z: ZoneResult) => (mixMiss(z, inputs) <= 0.1 ? 1e9 : -mixMiss(z, inputs) * 1e9) + gfaOf(z);
      const pick = cands.sort((a, b) => score(b.z) - score(a.z))[0];
      if (pick) return pick.note ? { ...pick.z, messages: [{ message: pick.note }, ...pick.z.messages.filter((m) => !/^Use (mix|programme):/.test(m.message))] } : pick.z;
    }
  }
  return res;
}

/** Zone erzeugen; mit Nutzungsmix ein Hinweis, wenn eine Nutzung ihren Anteil um mehr als 10 Punkte verfehlt (Dok. 125 Stufe 4) */
function generateZone(...args0: Parameters<typeof generateZoneBase>): ZoneResult {
  // Ensemble mit Wohnen (Nutzer 18.12.2026): Wohnhäuser von Anfang an in Spännertiefe (≤ 14 m) suchen – nachträglich verschmälert
  // verloren sie Fläche (Zeile Büro/Wohnen 8.915 → 8.198 m²); Büro- und Hotelhäuser behalten ihre eigenen Tiefen
  const in0 = args0[1];
  const mx0 = activeMix(in0);
  const args = (mx0 && useLayoutOf(in0) === 'ensemble' && in0.slabDepth > RES_DEPTH_MAX && mx0.some((m) => isResidentialUse(m.use) && !lodgingSpec(m.use) && !officeSpec(m.use))
    ? Object.assign([...args0], { 1: { ...in0, slabDepth: RES_DEPTH, lDepth: Math.min(in0.lDepth || RES_DEPTH, RES_DEPTH), uDepth: Math.min(in0.uDepth || RES_DEPTH, RES_DEPTH), oDepth: Math.min(in0.oDepth || RES_DEPTH, RES_DEPTH) } })
    : args0) as Parameters<typeof generateZoneBase>;
  const r = useSegmentation(mixRescue(generateZoneBase(...args), args), args[1], args[2]);
  const mix = activeMix(args[1]);
  if (!mix) return r;
  const w = new Map<string, number>();
  for (const o of r.objects) if (o.type === 'building') for (const u of floorUsesOf(o as never)) if (u.floor > 0) w.set(u.use, (w.get(u.use) ?? 0) + u.weight);
  const tot = [...w.values()].reduce((a, x) => a + x, 0);
  if (!tot) return r;
  const miss = mix.filter((m) => Math.abs((w.get(m.use) ?? 0) / tot - m.share) > 0.1 + 1e-9);
  if (!miss.length) return r;
  const m = miss.sort((a, b) => Math.abs((w.get(b.use) ?? 0) / tot - b.share) - Math.abs((w.get(a.use) ?? 0) / tot - a.share))[0]!;
  const a = Math.round(((w.get(m.use) ?? 0) / tot) * 100), b = Math.round(m.share * 100);
  // Dok. 132 §6.3: bei „Ensemble“ nicht still mischen, sondern Sockel oder gemischt vorschlagen
  if (useLayoutOf(args[1]) === 'ensemble') return { ...r, messages: [...r.messages, { message: `Use programme: one use reaches ${a} % instead of ${b} % – the programme does not fit into separate buildings. Choose podium or mixed.` }] };
  return { ...r, messages: [...r.messages, { message: `Use mix: one use reaches ${a} % instead of ${b} % – too few building sections to split.` }] };
}

function generateZoneBase(
  polyLocal: V[],
  inputs: GenerateOnParcelInputs,
  global: GlobalInputs,
  frame: ZoneFrame,
  rng: Rng,
  existing: SetbackBuilding[] = [],
  alignPolys: V[][] = [],
  heightRefs: { polygon: V[]; height: number }[] = [],
  variation = 0,
  gradRng?: Rng,
  trees: SolitaireTree[] = [],
  farMaxHeight = 0,
): ZoneResult {
  // Nutzungsmix mit Beherbergung (Dok. 125 Stufe 4): alle Häuser mindestens im Mittelflurband (14 m), damit jedes Haus jede Nutzung
  // des Mix tragen kann und die Abstandsflächen der Vergabe nicht nachträglich wachsen
  // Dok. 132 §6.2: bei „Ensemble“ hat jede Nutzung ihre eigene Tiefe – die gemeinsame Mindesttiefe nur für „gemischt“
  const mixD = useLayoutOf(inputs) === 'mixed' ? mixMinDepth(activeMix(inputs)) : null;
  if (mixD) inputs = { ...inputs, slabDepth: Math.max(inputs.slabDepth || 0, mixD), lDepth: Math.max(inputs.lDepth || 0, mixD), uDepth: Math.max(inputs.uDepth || 0, mixD), oDepth: Math.max(inputs.oDepth || 0, mixD) };
  // Grundstückskontext (Dok. 121 §11 S0, Schritt R1): einmal je Zone gebaut und gemerkt; noch ohne Wirkung auf die Wahl
  const site = siteContext({
    zone: polyLocal,
    streets: inputs.setbackRules?.enabled ? inputs.setbackRules.streets : inputs.accessStreets,
    boundaryEdges: inputs.setbackRules?.boundaryEdges,
    neighbours: heightRefs,
    farMaxHeight,
    trees,
    reserved: inputs.reservedAreas,
    north: rotate({ x: 0, y: 1 }, -frame.rotation),
    far: inputs.targetFloorAreaRatio,
    floorHeight: inputs.floorHeight,
    firstFloorHeight: inputs.firstFloorHeight,
  });
  siteContextSink?.(site);
  const fh = { first: inputs.firstFloorHeight, floor: inputs.floorHeight };
  // Bewertung mit den Gewichten der Nutzung (Dok. 125 Stufe 2: Büro/Handel ohne besonnte Mitte, mit Adresse an der Straße)
  const sited = <R>(fn: () => R): R => withSite(site, inputs.volumePriority, fh, fn, useOf(inputs.use)?.family);
  // Angebot (Dok. 125 Stufe 3): ohne Typologiewahl ist `ensembleVariant` die Nummer der Lösung, die der Klick zeigt – Reihenfolge
  // Ensemble 1, Einzeltypologie (bisherige Suche), Ensemble 2, Ensemble 3, dann von vorn. Mit gewählter Typologie, Solitär oder
  // Raumprogramm (NUF-/BGF-Ziel, Geschosse halten) die bisherige Suche: Die Wahl des Nutzers gilt.
  // Nutzungsprogramm als Ensemble (Dok. 132 §6.2): jede Nutzung braucht eigene Häuser – nur Ensemble-Plätze, kein Einzelbaukörper
  // mit gewählter Bauform (Nutzer 18.12.2026: L-Form, Büro 60 / Wohnen 40 → ein L-Bürohaus, Wohnen fehlte) ebenso, sobald die eigene Suche
  // das Programm nicht auf getrennte Gebäude verteilt: dann rechnet die Zone ein zweites Mal mit `ensembleForced` (unten)
  const wantEnsemble = useLayoutOf(inputs) === 'ensemble' && !!activeMix(inputs) && !inputs.solitaireBuildings && !inputs.targetNia && !inputs.targetGfa && !inputs.keepFloors;
  const progEnsemble = wantEnsemble && (allowedShapes(inputs).noneSelected || ensembleForced);
  const offerNo = progEnsemble ? Math.max(1, Math.floor(inputs.ensembleVariant ?? 0)) : ensembleOffer(inputs);
  let variantNo = 0;
  let offerNote: string | null = null;
  // vier feste Plätze; der Platz der Einzeltypologie rechnet keine Ensemble-Suche
  const SLOTS: readonly (number | 'mono')[] = progEnsemble ? [0, 1, 2] : [0, 'mono', 1, 2];
  const slot = offerNo > 0 ? SLOTS[(offerNo - 1) % SLOTS.length]! : 'mono';
  const ensembleRes = offerNo > 0 && slot !== 'mono' ? sited(() => ensembleOf(polyLocal, inputs, site, alignPolys, trees, existing)) : null;
  if (offerNo > 0) {
    const k = ((offerNo - 1) % SLOTS.length) + 1;
    offerNote = `Composition ${k} of ${SLOTS.length}: ${slot === 'mono' ? 'single typology' : 'urban ensemble'}.`;
    // Ensemble-Platz ohne eigene Komposition (weniger übernehmbare als Plätze): die Einzeltypologie, so benannt
    if (slot !== 'mono' && slot < ensembleRes!.ensembles.filter(usableEnsemble).length) variantNo = slot + 1;
    else if (slot !== 'mono') offerNote = MONO_NOTE(offerNote);
  }
  // Spuren der verworfenen Ensemble-Übernahmen gehören nicht in die Suchspur der Einzeltypologie
  const traceAt = traceOut?.length ?? 0;
  const dropTraces = () => traceOut?.splice(traceAt);
  if (variantNo > 0) {
    const r = ensembleRes!;
    // höchstens ein Vieleck (Kopf, 15.12.2026): es entsteht wie im Kopfpfad als Solitär, der Rest des Ensembles dahinter
    const usable = r.ensembles.filter(usableEnsemble);
    // die gewählte Variante, sonst die nächste, deren Übernahme die Abstandsflächen einhält (höchstens drei Versuche)
    const violates = (z: ZoneResult) => z.messages.some((m) => /still violate the setback rules/.test(m.message));
    const mixNonRes = (activeMix(inputs) ?? []).some((m) => !isResidentialUse(m.use));
    const nonRes = !!officeSpec(inputs.use) || !!lodgingSpec(inputs.use) || mixNonRes;
    const unplanned = (z: ZoneResult) => {
      if (!nonRes) return false;
      const bs = z.objects.filter((o): o is Building => o.type === 'building');
      if (bs.some((b) => b.detailing.type !== 'detailed')) return true;
      // je Haus nach seiner Nutzung (Mix): Büro- und Beherbergungsbefunde nur für die Häuser dieser Nutzung
      const fnOf = (b: Building) => floorUsesOf(b as never).map((u) => u.use);
      const offices = bs.filter((b) => (mixNonRes ? fnOf(b).some((fn) => !!officeSpec(fn)) : !!officeSpec(inputs.use)));
      const lodgings = bs.filter((b) => (mixNonRes ? fnOf(b).some((fn) => !!lodgingSpec(fn)) : !!lodgingSpec(inputs.use)));
      const f = [...(offices.length ? officeFindings(offices as never) : []), ...(lodgings.length ? lodgingFindings(lodgings as never) : [])];
      return f.some((x) => x.kind === 'route' || x.kind === 'stairs');
    };
    // Ersatz zuerst aus den nicht angebotenen Ensembles (4., 5.), damit keine Variante die einer anderen wiederholt
    const shown = Math.max(1, Math.min(ENSEMBLE_SHOWN, usable.length));
    const first = (variantNo - 1) % shown;
    const order = [first, ...usable.map((_, i) => i).filter((i) => i >= shown), ...Array.from({ length: shown - 1 }, (_, k) => (first + 1 + k) % shown)];
    // Maß der Übernahme: das Ziel, höchstens aber die größte BGF, die eine Komposition dieser Suche verspricht – liegt das Ziel über
    // dem Erreichbaren (Nutzer 18.12.2026: GFZ 3,9, erreichbar ~2,7), verfehlte sonst jede Komposition die 5 % und jeder Klick fiel
    // auf dieselbe Rückfalllösung
    const T = Math.min(inputs.targetFloorAreaRatio * polygonArea(polyLocal), Math.max(0, ...usable.map((e) => e.gfa)));
    const gfaOf = (z: ZoneResult) => z.objects.reduce((s, o) => s + (o.type === 'building' ? (buildingTotals(o as Building).gfa ?? 0) : 0), 0);
    let fallback: ZoneResult | null = null;
    let fallbackPick: Ensemble | null = null;
    let fbGap = Infinity;
    // Suchspur (Nutzer 16.12.2026): die geprüften Ensembles werden wie die Anordnungen der Einzeltypologie vor dem Ergebnis gezeigt –
    // übernommen grün, beim Übernehmen verworfen orange, nach der Bewertung aussortiert grau
    const failed = new Set<Ensemble>();
    const withTrace = (out: ZoneResult, chosen: Ensemble): ZoneResult => {
      if (traceOut) traceOut.splice(traceAt, traceOut.length - traceAt, ensembleTrace(r, chosen, failed, frame, inputs, polygonArea(polyLocal)));
      return out;
    };
    for (let j = 0; j < Math.min(3, order.length); j++) {
      const pick = usable[order[j]];
      let out: ZoneResult | null = null;
      try {
        if (pick.houses.some((h) => h.kind === 'polygon')) out = sited(() => ensembleWithHead(pick, polyLocal, inputs, global, frame, rng, existing, alignPolys, heightRefs, variation, gradRng, trees));
        else {
          ensembleVariantPick = pick;
          out = sited(() => generateZoneCore(polyLocal, inputs, global, frame, rng, existing, alignPolys, heightRefs, variation, gradRng, trees));
        }
      } finally {
        ensembleVariantPick = null;
        ensembleHead = null;
        ensembleComplex.clear();
      }
      if (!out) continue;
      // übernommen, wenn rechtmäßig und höchstens 5 % unter dem Ziel (der Generator senkt nach der eigenen Teilung manchmal
      // zwei Geschosse, die die übrigen Häuser nicht auffangen: trapez-tief V3 1,40); sonst das nächste, am Ende das beste
      // Büro, Hotel, Wohnheim (Dok. 125 Stufe 2): auch jedes Haus mit Grundriss der Nutzung und ohne Befund zu Rettungsweg/Treppe
      // Ziel unerreichbar: die Komposition gilt, wenn sie ihre eigene BGF zu 90 % hält und höchstens 15 % unter der besten verspricht
      const unreachable = T < inputs.targetFloorAreaRatio * polygonArea(polyLocal) - 1;
      const own = unreachable && pick.gfa >= 0.85 * T ? Math.min(T, (pick.gfa / 0.95) * 0.9) : T;
      const gap = violates(out) || unplanned(out) ? Infinity : own > 0 ? Math.max(0, 1 - gfaOf(out) / own) : 0;
      if (gap <= 0.05) return noted(withTrace(out, pick), offerNote);
      failed.add(pick);
      if (!fallback || gap < fbGap) { fallback = out; fbGap = gap; fallbackPick = pick; }
    }
    // keine Komposition auf 5 % am Ziel: die beste übernehmbare gegen die bisherige Suche (halbrund Hotel V3: 1,40 gegen 1,57);
    // nie eine mit Verstoß (baulücke Büro: GFZ 1,79 mit Verstoß)
    if (fallback && fbGap < Infinity) {
      dropTraces();
      const res = sited(() => generateZoneDepths(polyLocal, inputs, global, frame, rng, existing, alignPolys, heightRefs, variation, gradRng, trees, site));
      const resGap = violates(res) || !res.objects.some((o) => o.type === 'building') ? Infinity : T > 0 ? Math.max(0, 1 - gfaOf(res) / T) : 0;
      // Programm als Ensemble: der Einzelbaukörper nur, wenn er genug getrennte Gebäude hat
      const resHouses = res.objects.filter((o) => o.type === 'building').length;
      if (resGap < fbGap && (!progEnsemble || resHouses >= (activeMix(inputs)?.length ?? 1))) return noted(res, offerNote && MONO_NOTE(offerNote));
      failed.delete(fallbackPick!);
      return noted(withTrace(fallback, fallbackPick!), offerNote);
    }
  }
  dropTraces();
  const ens = ensembleSink ? (ensembleRes ?? sited(() => ensembleOf(polyLocal, inputs, site, alignPolys, trees, existing))) : null;
  const res = sited(() => generateZoneDepths(polyLocal, inputs, global, frame, rng, existing, alignPolys, heightRefs, variation, gradRng, trees, site));
  // Prüflauf: die Wahl der bisherigen Suche mit derselben Bewertung wie die Ensembles (Eichung, Dok. 121 §11.15)
  if (ensembleSink && ens) ensembleSink(polyLocal, ens, sited(() => scoreZoneResult(res, frame, inputs, inputs.targetFloorAreaRatio * polygonArea(cleanPolygon(ensureCCW(polyLocal))))));
  // Programm als Ensemble mit gewählter Bauform: verteilt die eigene Suche das Programm nicht (eine Nutzung fehlt oder verfehlt ihren
  // Anteil um mehr als 10 Punkte), die Ensemble-Suche mit denselben Bauformen; sie gilt, wenn sie das Programm um mindestens 10 Punkte
  // besser trifft und höchstens 25 % weniger BGF hat (ein Haus einer Nutzung statt zweier getrennter kostet Fläche: Abstandsflächen)
  // Programm verfehlt (eine Nutzung fehlt oder weicht um mehr als 10 Punkte ab; Nutzer 18.12.2026: „alle Einstellungen sollen zu den
  // gewünschten Ergebnissen führen“): die andere Anordnung als Rückfall, mit Hinweis – getrennte Gebäude für „gemischt“ (ein Punkthaus
  // lässt sich nicht teilen), Hausabschnitte mit eigenem Kern für „Ensemble“ (U/Hof füllt das Grundstück)
  // im Ensemble-Platz ohne übernehmbare Komposition: die bisherige Suche, so benannt
  return noted(res, offerNote && (variantNo > 0 ? MONO_NOTE(offerNote) : offerNote));
}

/** zweiter Lauf einer Zone als Ensemble trotz gewählter Bauform (generateZoneBase) */
let ensembleForced = false;
/** Rückfalllauf des Nutzungsprogramms (generateZoneBase): kein weiterer Rückfall darin */
let mixFallback = false;

/** größte Abweichung einer Nutzung des Mix von ihrem Anteil (0…1) in einem Ergebnis; ohne Mix 0 */
function mixMiss(r: ZoneResult, inputs: GenerateOnParcelInputs): number {
  const mix = activeMix(inputs);
  if (!mix) return 0;
  const w = new Map<string, number>();
  for (const o of r.objects) if (o.type === 'building') for (const u of floorUsesOf(o as never)) if (u.floor > 0) w.set(u.use, (w.get(u.use) ?? 0) + u.weight);
  const tot = [...w.values()].reduce((a, x) => a + x, 0);
  if (!tot) return 1;
  return Math.max(...mix.map((m) => Math.abs((w.get(m.use) ?? 0) / tot - m.share)));
}

/** Meldung des Angebots vor die Meldungen der Zone */
function noted(z: ZoneResult, note: string | null): ZoneResult {
  return note ? { ...z, messages: [{ message: note }, ...z.messages] } : z;
}
/** Ensemble-Platz, aber keine Komposition übernehmbar: die Lösung ist die Einzeltypologie */
const MONO_NOTE = (note: string) => note.replace('urban ensemble', 'single typology (no ensemble fits here)');

/**
 * Nummer der angebotenen Lösung (Dok. 125 Stufe 3), 0 = bisherige Suche: nur ohne Typologiewahl (keine der fünf Bauformen, kein
 * Solitär) und ohne Raumprogramm-Ziel
 */
function ensembleOffer(inputs: GenerateOnParcelInputs): number {
  const n = Math.max(0, Math.floor(inputs.ensembleVariant ?? 0));
  if (!n || inputs.solitaireBuildings || inputs.targetNia || inputs.targetGfa || inputs.keepFloors) return 0;
  return allowedShapes(inputs).noneSelected ? n : 0;
}

/** übernehmbar: höchstens ein Vieleck (Kopf, als Solitär gebaut), alle übrigen Häuser mit Mittellinie */
function usableEnsemble(e: Ensemble): boolean {
  return e.houses.filter((h) => h.kind === 'polygon').length <= 1 && e.houses.every((h) => h.kind === 'polygon' || h.kind === 'point' || h.points.length >= 2);
}

/** Büro (wt/nutzungen): dieselbe Zone in mehreren Bürotiefen; sonst eine Rechnung (Dok. 125 Stufe 1: unter dem Grundstückskontext) */
function generateZoneDepths(
  polyLocal: V[],
  inputs: GenerateOnParcelInputs,
  global: GlobalInputs,
  frame: ZoneFrame,
  rng: Rng,
  existing: SetbackBuilding[],
  alignPolys: V[][],
  heightRefs: { polygon: V[]; height: number }[],
  variation: number,
  gradRng: Rng | undefined,
  trees: SolitaireTree[],
  site: SiteContext,
): ZoneResult {
  if (!officeSpec(inputs.use) || inputs.solitaireBuildings) return generateZoneSited(polyLocal, inputs, global, frame, rng, existing, alignPolys, heightRefs, variation, gradRng, trees, site);
  // Büro: dieselbe Zone in mehreren Bürotiefen planen; gewählt wird nach Abstandsflächen, dann Flächenziel (BGF) – gleichwertige
  // Tiefen (≤ 3 % schlechter) wechseln beim Durchklicken der Varianten
  // Vorgabe (Programm: Zellen 13,5 / Kombi 16,2 / Open Space 18,9; ohne Programm Kombi) auf die nächste Bürotiefe gerundet; sie gewinnt bei
  // Gleichstand, die anderen Tiefen treten gegen sie an
  const raw = inputs.slabDepth > 0 ? inputs.slabDepth : 16.2;
  const given = OFFICE_DEPTHS.reduce((m, d) => (Math.abs(d - raw) < Math.abs(m - raw) ? d : m));
  // „gemischt“ mit Wohnen (Dok. 132 §5): Büro und Wohnungen teilen die Abschnitte eines Hauses – nur die Zweibundtiefe 13,5 m trägt
  // beide (in 16,2/18,9 m findet die Wohnung keine Spänner-Familie und bleibt ohne Grundriss); mit Beherbergung deren Mindesttiefe
  const mix = activeMix(inputs);
  const sharedDepth = useLayoutOf(inputs) === 'mixed' && mix?.some((m) => isResidentialUse(m.use)) ? Math.max(OFFICE_DEPTHS[0]!, mixMinDepth(mix) ?? 0) : null;
  const depths = sharedDepth ? [sharedDepth] : [given, ...OFFICE_DEPTHS.filter((d) => d !== given)];
  const T = inputs.targetFloorAreaRatio * polygonArea(cleanPolygon(ensureCCW(polyLocal)));
  const gfa = (r: ZoneResult) => r.objects.reduce((s2, o) => s2 + (o.type === 'building' ? (buildingTotals(o as Building).gfa ?? 0) : 0), 0);
  const viol = (r: ZoneResult) => (r.messages.some((m) => /still violate the setback rules/.test(m.message)) ? 1 : 0);
  const runs = depths.map((d) => {
    const r = generateZoneSited(polyLocal, { ...inputs, slabDepth: d, lDepth: d, uDepth: d, oDepth: d }, global, frame, rng, existing, alignPolys, heightRefs, variation, gradRng, trees, site);
    const ok = r.ok && r.objects.some((o) => o.type === 'building');
    return { r, ok, v: viol(r), e: T > 0 ? Math.abs(gfa(r) - T) / T : 0 };
  });
  const good = runs.filter((x) => x.ok);
  if (!good.length) return runs[0]!.r;
  const best = good.reduce((m, x) => (x.v < m.v || (x.v === m.v && x.e < m.e) ? x : m));
  // beim Durchklicken der Varianten zufällig unter den gleichwertigen (≤ 3 % schlechter)
  const near = good.filter((x) => x.v === best.v && x.e <= best.e + 0.03);
  if (variation > 0 && near.length > 1) return near[Math.floor(rng.next() * near.length)]!.r;
  return (near.includes(runs[0]!) ? runs[0]! : best).r;
}

function generateZoneSited(
  polyLocal: V[],
  inputs: GenerateOnParcelInputs,
  global: GlobalInputs,
  frame: ZoneFrame,
  rng: Rng,
  existing: SetbackBuilding[],
  alignPolys: V[][],
  heightRefs: { polygon: V[]; height: number }[],
  variation: number,
  gradRng: Rng | undefined,
  trees: SolitaireTree[],
  site: SiteContext,
): ZoneResult {
  // Kopf-Komposition (Dok. 121 K2): Punkthaus in der Spitze, dahinter die übrigen Bauformen. Zuerst gerechnet: trifft sie das Ziel
  // auf HEAD_TARGET_SLACK ohne Verstöße, entfällt die Rechnung ohne Kopf (ersetzen statt hinzufügen, Laufzeit §7); sonst gewinnt sie,
  // wenn sie das Ziel höchstens HEAD_TARGET_SLACK schlechter trifft als die beste ohne Kopf
  // Kopf nur, wo ein Hochpunkt passt (Dok. 121 A4: nicht im Einzelhausgebiet), und vorerst nur für Wohnen (Dok. 125 Stufe 1)
  const head = inputs.solitaireBuildings || headExcluded(inputs) || !site.density.highPoint || !hasDwellings(inputs.use) ? null : headComposition(polyLocal, inputs, global, frame, rng, existing, alignPolys, heightRefs, variation, gradRng, trees);
  const T0 = inputs.targetFloorAreaRatio * polygonArea(ensureCCW(polyLocal));
  const errOf = (r: ZoneResult) => Math.abs(zoneGfa(r) - T0) / Math.max(1, T0);
  let base: ZoneResult;
  if (head && !zoneViolations(head) && errOf(head) <= HEAD_TARGET_SLACK) base = head;
  else {
    const info: ZoneSide = {};
    // Zustand der Zufallsströme vor dem Lauf: ein Vergleichslauf ohne Staffel zieht dieselben Zahlen wie ein Lauf mit Schalter aus
    const rng0 = autoStaffelOn(inputs) ? rng.fork?.() : undefined;
    const grad0 = autoStaffelOn(inputs) ? gradRng?.fork?.() : undefined;
    base = generateZoneCore(polyLocal, inputs, global, frame, rng, existing, alignPolys, heightRefs, variation, gradRng, trees, info);
    if (info.staffelReverted && info.staffelT) {
      STAFFEL_STATS.fallback++;
      // Dok. 126: die Schlussprüfung musste Staffeln zurücknehmen (Kernseite bündig) und hat dabei ihre Geschosse gestrichen – die Zone
      // noch einmal ohne Staffel rechnen und das Ergebnis nehmen, das dem Ziel näher kommt (die Staffel darf nie schlechter sein)
      const plain = generateZoneCore(polyLocal, { ...inputs, autoStaffel: false }, global, frame, rng0 ?? rng, existing, alignPolys, heightRefs, variation, grad0 ?? gradRng, trees);
      const TS = info.staffelT;
      if (plain.ok && (zoneViolations(plain) < zoneViolations(base) || (zoneViolations(plain) === zoneViolations(base) && Math.abs(zoneGfa(plain) - TS) < Math.abs(zoneGfa(base) - TS) - 1))) base = plain;
    }
    if (head) {
      const nb = zoneViolations(base), nh = zoneViolations(head);
      if (!base.ok || !base.objects.some((o) => o.type === 'building') || nh < nb || (nh === nb && errOf(head) <= errOf(base) + HEAD_TARGET_SLACK)) base = head;
    }
  }
  if (!inputs.lShapedBuildings) return base;
  // erst nach der Planung an den Zonenkanten (ihr Zufallsstrom bleibt unverändert): der frei stehende Winkelbau
  const side: ZoneSide = { mode: 'wings' };
  generateZoneCore(polyLocal, inputs, global, frame, rng, existing, alignPolys, heightRefs, variation, gradRng, trees, side);
  const alt = side.wings;
  if (!alt || !side.T) return base;
  const gfa = (r: ZoneResult) => r.objects.reduce((s, o) => s + (o.type === 'building' ? (buildingTotals(o as Building).gfa ?? 0) : 0), 0);
  const viol = (r: ZoneResult) => (r.messages.some((m) => /still violate the setback rules/.test(m.message)) ? 1 : 0);
  if (!base.ok || !base.objects.some((o) => o.type === 'building')) return alt;
  const eb = Math.abs(gfa(base) - side.T) / side.T, ea = Math.abs(gfa(alt) - side.T) / side.T;
  if (viol(alt) < viol(base) || (viol(alt) === viol(base) && ea < eb - 0.03)) return alt;
  // gleichwertig (Ziel bis 3 % schlechter, nicht mehr Verstöße): beim Durchklicken der Varianten jede zweite frei stehend
  if (variation > 0 && viol(alt) === viol(base) && ea <= eb + 0.03 && rng.next() < 0.5) return alt;
  return base;
}
const zoneGfa = (r: ZoneResult) => r.objects.reduce((s, o) => s + (o.type === 'building' ? (buildingTotals(o as Building).gfa ?? 0) : 0), 0);
const zoneViolations = (r: ZoneResult) => (r.messages.some((m) => /still violate the setback rules/.test(m.message)) ? 1 : 0);

/** gewählte Komposition der laufenden Zone (inputs.ensembleVariant), nur während generateZone gesetzt */
let ensembleVariantPick: Ensemble | null = null;
/** Kopf der gewählten Variante (Kennung) und die Häuser des Rests, die an ihn stoßen (Index) – sie bilden mit ihm einen Komplex */
let ensembleHead: { id: string; touch: Set<number> } | null = null;

/**
 * Ensemble mit Vieleck-Kopf (E4, 15.12.2026): der Kopf entsteht wie im Kopfpfad (solitaireZone mit festem Umriss, Fächerteilung),
 * der Rest des Ensembles als Anordnung dahinter mit dem Kopf als stehendem Gebäude; Arme, die an den Kopf stoßen, bilden mit ihm
 * einen Komplex (Brandwand statt Abstandsfläche).
 */
function ensembleWithHead(
  e: Ensemble,
  polyLocal: V[],
  inputs: GenerateOnParcelInputs,
  global: GlobalInputs,
  frame: ZoneFrame,
  rng: Rng,
  existing: SetbackBuilding[],
  alignPolys: V[][],
  heightRefs: { polygon: V[]; height: number }[],
  variation: number,
  gradRng: Rng | undefined,
  trees: SolitaireTree[],
): ZoneResult | null {
  const hi = e.houses.findIndex((h) => h.kind === 'polygon');
  const headH = e.houses[hi];
  const zone = cleanPolygon(ensureCCW(polyLocal));
  const zoneArea = polygonArea(zone);
  const T = inputs.targetFloorAreaRatio * zoneArea;
  const rules = resolveSetbackRules(inputs.setbackRules);
  const headInputs = { ...inputs, averageNumberOfFloorsMin: headH.floors, averageNumberOfFloorsMax: headH.floors, solitaireBuildings: true };
  const hrng = createRng((hashString(headH.bars[0].map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(';')) ^ 0x4b6f7066) >>> 0);
  const rest = { ...e, houses: e.houses.filter((_, i) => i !== hi) };
  const touch = new Set(rest.houses.map((h, i) => (h.bars.some((q) => polygonDistance(q, headH.bars[0]) < 0.3) ? i : -1)).filter((i) => i >= 0));
  // Der Generator baut die Arme als Rechtecke um ihre Mittellinie; eine schräge Stirn ragt dann in den Kopf. Umrisse in dieser
  // Reihenfolge (der erste, den die Fächerteilung annimmt): (1) konvexer Kopf über den Keil zwischen den Armen bis dorthin, wo ihre
  // Innenseiten zwei Abstandstiefen auseinanderstehen, die Arme gekürzt, ihre Stirnen auf seinem Rand; (2) Kopf bis an die Stirnen
  // gefüllt, ohne die Arme; (3) wie gesucht
  const headPoly = ensureCCW(headH.bars[0]);
  const options: { poly: V[]; rest: Ensemble }[] = [];
  {
    const ring = (pp: V[]) => [...pp.map((v) => [v.x, v.y] as [number, number]), [pp[0].x, pp[0].y] as [number, number]];
    const A0 = polygonArea(headPoly);
    const inZone = (g: V[]) => g.every((v: V) => pointInPolygon(v, zone) || distToPolygonBoundary(v, zone) < 0.5);
    // Arme am Kopf: Scheibe mit zwei Punkten, Kopfende k, Richtung u vom Kopf weg, Breite w
    const arms = rest.houses
      .map((h, i) => ({ h, i }))
      .filter(({ h, i }) => touch.has(i) && h.kind === 'slab' && h.points.length === 2)
      .map(({ h, i }) => {
        const k = polygonDistance([h.points[0]], headPoly) <= polygonDistance([h.points[1]], headPoly) ? 0 : 1;
        const p0 = h.points[k], p1 = h.points[1 - k];
        const L = dist(p0, p1);
        const u = mul(sub(p1, p0), 1 / L), n = { x: -u.y, y: u.x };
        const w = h.widths?.[0] ?? 12;
        const rect = (s0: number): V[] => {
          const a = add(p0, mul(u, s0));
          return [add(a, mul(n, -w / 2)), add(p1, mul(n, -w / 2)), add(p1, mul(n, w / 2)), add(a, mul(n, w / 2))];
        };
        return { i, k, p0, p1, L, u, n, w, rect };
      });
    if (arms.length && arms.length === touch.size) {
      const rects = arms.map((m) => m.rect(0));
      const dSet = Math.max(rules.minDepth ?? 3, (rules.factor ?? 0.4) * Math.max(...arms.map((m) => heightOf(rest.houses[m.i].floors, inputs))));
      // Keil: je Arm der Punkt seiner Innenseite, ab dem der andere Arm 2 Abstandstiefen entfernt ist
      const wedge: V[] = [];
      for (const m of arms)
        for (const o of arms) {
          if (m === o) continue;
          const oq = o.rect(0);
          const side = [-1, 1].map((sg) => (t: number) => add(add(m.p0, mul(m.u, t)), mul(m.n, (sg * m.w) / 2)));
          const inner = polygonDistance([side[0](m.L)], oq) < polygonDistance([side[1](m.L)], oq) ? side[0] : side[1];
          if (polygonDistance([inner(0)], oq) >= 2 * dSet) continue;
          for (let t = 0.5; t <= m.L; t += 0.5)
            if (polygonDistance([inner(t)], oq) >= 2 * dSet) {
              wedge.push(inner(t));
              break;
            }
        }
      // (1) konvexer Kopf, Arme gekürzt: Kopfende jedes Arms so weit vor, dass er die Hülle nicht mehr überdeckt
      if (wedge.length) {
        const s0 = arms.map(() => 0);
        let H: V[] = [];
        for (let it = 0; it < 4; it++) {
          H = convexHull([...headPoly, ...wedge, ...arms.flatMap((m, j) => [m.rect(s0[j])[0], m.rect(s0[j])[3]])]);
          let moved = false;
          arms.forEach((m, j) => {
            while (s0[j] < m.L - 6 && polygonArea(clipPolygon(ensureCCW(m.rect(s0[j])), ensureCCW(H))) > 0.3) {
              s0[j] += 0.25;
              moved = true;
            }
          });
          if (!moved) break;
        }
        const ok = arms.every((m, j) => m.L - s0[j] >= 6 && polygonArea(clipPolygon(ensureCCW(m.rect(s0[j])), ensureCCW(H))) <= 0.3);
        if (ok && polygonArea(H) <= 1.8 * A0 && inZone(H)) {
          const houses = rest.houses.map((h, i) => {
            const j = arms.findIndex((m) => m.i === i);
            if (j < 0) return h;
            const m = arms[j];
            const q = m.rect(s0[j]);
            const pts = [...h.points];
            pts[m.k] = add(m.p0, mul(m.u, s0[j]));
            return { ...h, points: pts, bars: [q], area: polygonArea(q) };
          });
          options.push({ poly: ensureCCW(H), rest: { ...rest, houses } });
        }
      }
      // (2) bis an die Stirnen gefüllt, die Arme abgezogen
      const near = rects.flatMap((r) => r.filter((v) => polygonDistance([v], headPoly) < 4));
      const res = polygonClipping.difference([ring(ensureCCW(convexHull([...headPoly, ...near])))], ...rects.map((r) => [ring(ensureCCW(r))]));
      const g = res.map((pg) => pg[0].slice(0, -1).map(([x, y]) => ({ x, y }))).sort((u, v) => polygonArea(v) - polygonArea(u))[0];
      if (g && g.length >= 3 && polygonArea(g) >= 0.7 * A0 && polygonArea(g) <= 1.6 * A0 && inZone(g)) options.push({ poly: ensureCCW(g), rest });
    }
    options.push({ poly: headPoly, rest });
  }
  // der Kopf ohne die Abstandsflächen seiner Arme: sie stehen noch nicht, er wird allein gesetzt
  let headRes: ZoneResult | null = null;
  let restPick = rest;
  for (const o of options) {
    headRes = solitaireZone({ zone, genZone: zone, inputs: headInputs, global, frame, rng: hrng, variation: 0, rules, existing, alignPolys, obstacles: [], trees, T: polygonArea(o.poly) * headH.floors, gradRng, forms: 'polygon', maxBuilds: 1, bare: true, polygons: [o.poly] });
    if (headRes) {
      restPick = o.rest;
      break;
    }
  }
  if (!headRes) return null;
  const heads = headRes.objects.filter((o): o is Building => o.type === 'building');
  if (heads.length !== 1) return null;
  const gHead = zoneGfa(headRes);
  const solid = buildingSolid(heads[0]);
  if (!solid) return null;
  const toLocal = (p: V): V => rotate(sub(p, frame.position), -frame.rotation);
  const hid = heads[0].id;
  const headLocal: SetbackBuilding = { id: hid, ...(touch.size ? { complex: hid } : {}), parts: solid.parts.map((q) => ({ ...q, quad: q.quad.map(toLocal) })) };
  if (touch.size) heads[0].properties = { ...heads[0].properties, complexId: hid } as Building['properties'];
  const headExtra: HeadExtra = { buildings: heads, unitAreas: headRes.head?.unitAreas ?? [], quads: headRes.head?.quads ?? [] };
  const restInputs = { ...inputs, targetFloorAreaRatio: Math.max(0.2, (T - gHead) / zoneArea) };
  ensembleVariantPick = restPick;
  ensembleHead = { id: hid, touch };
  const rows = generateZoneCore(polyLocal, restInputs, global, frame, rng, [...existing, headLocal], alignPolys, heightRefs, variation, gradRng, trees, undefined, headExtra);
  if (!rows.objects.some((o) => o.type === 'building')) return null;
  return {
    objects: [...headRes.objects, ...rows.objects],
    messages: [
      { message: `Urban design variant: a polygonal head building with ${headH.floors} storeys and ${rest.houses.length} building(s) of the ensemble.` },
      ...rows.messages.filter((m) => !/target FAR/.test(m.message)),
      ...(Math.abs(gHead + zoneGfa(rows) - T) / Math.max(1, T) > 0.03 ? [{ message: `With the head building the zone reaches a FAR of ${((gHead + zoneGfa(rows)) / zoneArea).toFixed(2)} (target ${inputs.targetFloorAreaRatio.toFixed(2)}).` }] : []),
    ],
    ok: true,
  };
}

/** Prüflauf der Ensemble-Suche (Dok. 121 §9 E1–E3, R4): erhält je Zone die Rollen und die besten Ensembles als Umrisse */
type EnsembleSink = (zone: V[], r: EnsembleResult, generator: { score: number; detail: Record<string, number>; buildings: SiteBuilding[] }) => void;
let ensembleSink: EnsembleSink | null = null;
export function setEnsembleSink(fn: EnsembleSink | null): void {
  ensembleSink = fn;
}

/** Gebäude eines Zonenergebnisses als Lagegebäude (Zonenrahmen) mit `scoreBuildings` bewertet */
function scoreZoneResult(r: ZoneResult, frame: ZoneFrame, inputs: GenerateOnParcelInputs, target: number): { score: number; detail: Record<string, number>; buildings: SiteBuilding[] } {
  const toLocal = (p: V): V => rotate(sub(p, frame.position), -frame.rotation);
  const sb: SiteBuilding[] = [];
  const fl: number[] = [];
  let gfa = 0;
  for (const o of r.objects) {
    if (o.type !== 'building') continue;
    const b = o as Building;
    const solid = buildingSolid(b);
    if (!solid) continue;
    const quads = solid.parts.filter((x) => (x.base ?? 0) < 0.5).map((x) => x.quad.map(toLocal));
    if (!quads.length) continue;
    const H = Math.max(...solid.parts.map((x) => x.height));
    fl.push(Math.max(1, Math.round((H - inputs.firstFloorHeight) / inputs.floorHeight) + 1));
    gfa += buildingTotals(b).gfa ?? 0;
    const w = toWorldFn({ position: b.transformation.position, rotation: b.transformation.rotation ?? 0 } as ZoneFrame);
    const f = b.footprint;
    const pts = f.type === 'polyline' ? f.points.map((p) => toLocal(w(p))) : [];
    const closed = f.type === 'polyline' && pts.length > 3 && dist(pts[0], pts[pts.length - 1]) < 0.5;
    const shape = f.type === 'polygon' ? 'polygon' : closed ? 'O' : pts.length === 2 ? 'slab' : pts.length === 3 ? 'L' : 'U';
    sb.push({ shape, points: pts, closed, parts: quads.map((q) => ({ quad: q, dir: norm(sub(q[1], q[0])) })) });
  }
  return { ...scoreBuildings({ target }, sb, fl, gfa), buildings: sb };
}

/**
 * Ensemble als gewählte Anordnung des Generators (Mittellinien → Abschnitte); null, wenn ein Haus nicht segmentierbar ist.
 * Häuser, die im Ensemble aneinanderstoßen (Anbau, Blockrand), bilden einen Gebäudekomplex (`groups`, sonst -1).
 */
function ensembleLayout(e: Ensemble, cfg: GlobalInputs['blockPlanConfig'], inputs: GenerateOnParcelInputs, north: V, depth: number): { layout: ScoredLayout; groups: number[] } | null {
  type Run = { pts: V[]; width: number; floors: number; point: boolean; widths?: number[]; use?: string };
  const runs: Run[] = [];
  const TOL = 0.6;
  for (const h of e.houses) {
    if (h.kind === 'point') {
      // Punkthaus: Mittellinie längs der längeren Seite des Körpers
      const q = h.bars[0];
      if (!q || q.length < 4) return null;
      const a = dist(q[0], q[1]) >= dist(q[1], q[2]);
      const m0 = a ? mul(add(q[0], q[3]), 0.5) : mul(add(q[0], q[1]), 0.5);
      const m1 = a ? mul(add(q[1], q[2]), 0.5) : mul(add(q[3], q[2]), 0.5);
      runs.push({ pts: [m0, m1], width: Math.min(dist(q[0], q[1]), dist(q[1], q[2])), floors: h.floors, point: true });
    } else {
      // Schenkel verschiedener Tiefe (Fahne, 15.12.2026): Tiefen je Seite an die Teilung, sonst baut der Generator alle Schenkel mit
      // der ersten Tiefe, der breitere ragt über die Abstandsfläche und verliert Geschosse
      const ws = h.widths && h.widths.length === h.points.length - 1 && h.bars.length === h.widths.length && h.widths.some((x) => Math.abs(x - h.widths![0]) > 0.05) ? [...h.widths] : undefined;
      const axes = ws ? barAxes(h.bars) : null;
      runs.push(axes ? { pts: axes, width: ws![0], floors: h.floors, point: false, widths: ws, ...(h.use ? { use: h.use } : {}) } : { pts: [...h.points], width: h.widths?.[0] ?? depth, floors: h.floors, point: false, ...(h.use ? { use: h.use } : {}) });
    }
  }
  // aneinanderstoßende Häuser (Anbau, Blockrand) bilden einen Gebäudekomplex: bei den Abstandsflächen ein Baukörper
  const root = e.houses.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])));
  for (let i = 0; i < e.houses.length; i++)
    for (let j = i + 1; j < e.houses.length; j++)
      if (e.houses[i].bars.some((p) => e.houses[j].bars.some((q) => polygonDistance(p, q) < 0.3))) root[find(i)] = find(j);
  const size = new Map<number, number>();
  e.houses.forEach((_, i) => size.set(find(i), (size.get(find(i)) ?? 0) + 1));
  const groups = e.houses.map((_, i) => ((size.get(find(i)) ?? 0) > 1 ? find(i) : -1));
  const buildings: LayoutBuilding[] = [];
  const floors: number[] = [];
  for (const r of runs) {
    const closed = r.pts.length > 3 && dist(r.pts[0], r.pts[r.pts.length - 1]) < TOL;
    const pts = closed ? [...r.pts.slice(0, -1), r.pts[0]] : r.pts;
    const opts = { laubengang: laubengangFor(r.width, inputs.laubengang), north, ...(r.widths && !closed ? { widths: r.widths } : {}) };
    // Länge des Ensembles behalten (Schenkel nicht aufs Abschnittsraster kürzen) – nur ohne gedehnte Abschnitte: die gehaltene
    // Länge darf Abschnitte höchstens um 40 % dehnen (ein Eckabschnitt über den ganzen 41-m-Winkel gab Wohnungen von 180 m²)
    const run = closed ? pts.slice(0, -1) : pts;
    const longest = (bs: SegBlock[]) => Math.max(...bs.map((bl) => polylineLength(bl.centerline)));
    const total = (bs: SegBlock[] | null | undefined) => (bs ?? []).reduce((t, bl) => t + polylineLength(bl.centerline), 0);
    const split = (o: typeof opts & { openPlan?: boolean; lodging?: boolean }) => {
      const plain = segmentRun(run, closed, r.width, cfg, undefined, o);
      const kept = segmentRun(run, closed, r.width, cfg, undefined, { ...o, keepEnds: true });
      return kept && (!plain || (kept.length >= plain.length && longest(kept) <= longest(plain) * 1.4 + 0.5)) ? kept : plain;
    };
    // Bürohaus des Ensembles (eigene Tiefe): Skelettbau wie ein reines Bürohaus – eine durchgehende Geschossplatte je Lauf, Kerne
    // innen nach dem Konstruktionsraster (floorplan.ts), statt Spänner-Abschnitten mit Kernen an der Fassade (Nutzer 16.12.2026)
    // reines Büro-Ensemble ebenso (17.12.2026: sonst ein Kern je Spänner-Abschnitt, sechs Kerne in Reihe im 75-m-Flügel)
    const ru = r.use ?? inputs.use;
    // Hotel/Wohnheim mit Knick (17.12.2026): eine Platte je offenem Lauf, Struktur zuerst (floorplan.ts restructureLodging)
    const lodgingKnick = !!ru && !!lodgingSpec(ru) && !closed && pts.length >= 3 && !opts.laubengang && !r.widths?.some((x) => Math.abs(x - r.width) > 1e-6) && structurePlannable(pts, r.width);
    let blocks = ru && (officeSpec(ru) || lodgingKnick) ? skeletonRun(pts, closed, r.width) : split(ru && lodgingSpec(ru) ? { ...opts, openPlan: true, lodging: true } : opts);
    // mit Tiefen je Seite kürzer geteilt (Baulücke: 47 → 40 m): dann wie bisher mit einer Tiefe
    if ('widths' in opts && (!blocks?.length || total(blocks) < 0.92 * polylineLength(run))) {
      const { widths: _w, ...one } = opts as typeof opts & { widths?: number[] };
      const b1 = split(one as typeof opts);
      if (b1?.length && total(b1) > total(blocks)) blocks = b1;
    }
    if (!blocks?.length) return null;
    // kürzt die Teilung das Haus um mehr als 8 % (Schenkel an freien Enden, Winkel 21 + 18 m → Eckabschnitt 14 + 12,5 m), baut der
    // Generator die Variante nicht verstümmelt, sondern fällt auf die eigene Suche zurück (Ensemble: segmentable, 15.12.2026)
    if (!closed && blocks.reduce((t, bl) => t + polylineLength(bl.centerline), 0) < 0.92 * polylineLength(run)) return null;
    const shape: Shape = r.point ? 'point' : closed ? 'O' : pts.length === 2 ? 'slab' : pts.length === 3 ? 'L' : 'U';
    buildings.push(makeBuilding(shape, pts, closed, r.width, blocks));
    floors.push(r.floors);
  }
  return { layout: { buildings, floors, gfa: e.gfa, score: e.score }, groups };
}

/**
 * Suchen derselben Zone in mehreren Tiefen (Büro) zusammenführen: nach Bewertung, dieselbe Figur (Rollen, Bauformen, Geschosse) nur
 * in ihrer besten Tiefe – sonst belegte ein Ensemble in drei Tiefen die angebotenen Plätze
 */
function mergeEnsembleRuns(runs: EnsembleResult[]): EnsembleResult {
  const sig = (e: Ensemble) => e.houses.map((h) => `${h.role.id}:${h.kind}:${h.floors}`).sort().join('|');
  const seen = new Set<string>();
  const ensembles = runs.flatMap((r) => r.ensembles).sort((a, b) => a.score - b.score).filter((e) => (seen.has(sig(e)) ? false : (seen.add(sig(e)), true)));
  // Bürohaus mit eigener Tiefe (Nutzer 16.12.2026): das beste solche Ensemble ist unter den angebotenen, wenn es eines gibt
  const withOffice = ensembles.findIndex((e) => e.houses.some((h) => h.use));
  if (withOffice >= ENSEMBLE_SHOWN) ensembles.splice(ENSEMBLE_SHOWN - 1, 0, ...ensembles.splice(withOffice, 1));
  return {
    roles: runs[0]!.roles,
    ensembles: ensembles.slice(0, ENSEMBLE_KEEP),
    stats: runs.reduce((t, r) => ({ states: t.states + r.stats.states, candidates: t.candidates + r.stats.candidates, ms: t.ms + r.stats.ms, levels: t.levels }), { states: 0, candidates: 0, ms: 0, levels: runs[0]!.stats.levels }),
  };
}

/**
 * gemerkte Ensemble-Suchen je Grundstückskontext (der Kontext ist selbst je Eingabe gemerkt und kommt als flache Kopie zurück –
 * daher an seinen Kanten festgemacht, die alle Kopien teilen): Die Suche hängt nicht vom Seed ab –
 * die Plätze 1, 3 und 4 des Angebots (Dok. 125 Stufe 3) rechnen dieselbe Suche, nur einmal (höchstens 8 je Kontext)
 */
const ENSEMBLE_CACHE = new WeakMap<object, Map<string, EnsembleResult>>();
const ENSEMBLE_CACHE_MAX = 8;

/** Ensemble-Suche für eine Zone mit den Eingaben des Generators (noch ohne Grundrisse, E4) */
function ensembleOf(polyLocal: V[], inputs: GenerateOnParcelInputs, site: SiteContext, alignPolys: V[][], trees: SolitaireTree[], existing: SetbackBuilding[] = []): EnsembleResult {
  const { ensembleVariant: _v, ...rest } = inputs;
  const key = JSON.stringify([polyLocal, rest, alignPolys, trees, existing]);
  let m = ENSEMBLE_CACHE.get(site.edges);
  if (!m) ENSEMBLE_CACHE.set(site.edges, (m = new Map()));
  const hit = m.get(key);
  if (hit) return hit;
  const r = ensembleSearchFor(polyLocal, inputs, site, alignPolys, trees, existing);
  if (m.size >= ENSEMBLE_CACHE_MAX) m.delete(m.keys().next().value!);
  m.set(key, r);
  return r;
}

function ensembleSearchFor(polyLocal: V[], inputs: GenerateOnParcelInputs, site: SiteContext, alignPolys: V[][], trees: SolitaireTree[], existing: SetbackBuilding[]): EnsembleResult {
  const zone = cleanPolygon(ensureCCW(polyLocal));
  const rules = resolveSetbackRules(inputs.setbackRules);
  const { lo, hi } = floorBounds(inputs);
  // Ziel der Suche höchstens, was die Höchstgeschosse bei einer Grundflächenzahl von 0,55 tragen (Nutzer 18.12.2026: GFZ 3,9 auf
  // 3.566 m² mit 4–7 Geschossen – jede Geschosszahl hätte über 60 % überbaut, die Suche verwarf alle und lieferte kein Ensemble;
  // jeder Klick zeigte dann dieselbe Einzeltypologie). Die Häuser wachsen so bis an die Abstandsflächen.
  const ensTarget = Math.min(inputs.targetFloorAreaRatio * polygonArea(zone), Math.min(0.55, (inputs.coverage ?? 0) > 0 ? inputs.coverage! : 0.55) * hi * polygonArea(zone));
  const fwEdges = rules.boundaryEdges ?? [];
  const near = (a: V, b: V, e: { a: V; b: V }) => Math.min(dist(a, e.a) + dist(b, e.b), dist(a, e.b) + dist(b, e.a)) < 2;
  // Tiefe nach Nutzung (Dok. 125 §4.4): Wohnen wie bisher (± 1 m nach Ausrichtung); Beherbergung Mittelflur 16,5 / 15,5 m (Vorgabe
  // im Band 14–19 m gilt); Büro die drei Bürotiefen, jede eine eigene Suche, dann zusammen nach Bewertung – ohne Ausrichtungszuschlag,
  // weil die Tiefe aus dem Ausbau folgt, nicht aus dem Licht der durchgesteckten Wohnung
  const lodgingS = lodgingSpec(inputs.use);
  const office = !!officeSpec(inputs.use);
  const depths = office
    ? (() => { const raw = inputs.slabDepth > 0 ? inputs.slabDepth : 16.2; const given = OFFICE_DEPTHS.reduce((m, d) => (Math.abs(d - raw) < Math.abs(m - raw) ? d : m)); return [given, ...OFFICE_DEPTHS.filter((d) => d !== given)]; })()
    : lodgingS
      ? [inputs.slabDepth >= LODGING_DEPTH[0] && inputs.slabDepth <= LODGING_DEPTH[1] ? inputs.slabDepth : lodgingS.use === 'hotel' ? 16.5 : 15.5]
      : [inputs.slabDepth > 0 ? inputs.slabDepth : 13];
  // im Mix eine Tiefe für alle Häuser (ohne Zuschlag nach Ausrichtung): die Nutzung wird erst nach der Suche je Haus vergeben
  const runs = depths.map((depth) => ensembleSearchAt(depth, office || !!lodgingS || !!activeMix(inputs) ? 0 : undefined));
  runs.push(...officeHouseRuns(depths[0]!));
  // Büro/Hotel (17.12.2026: 16-m-Riegel mit 7 Arbeitsplätzen je Geschoss – ein ganzer Kern samt WC für eine Handvoll Plätze): Abzug je
  // Haus, dessen längste Seite unter dem Büro-Mindestmaß bleibt; Punkthäuser und Vielecke ausgenommen
  if (office || lodgingS)
    for (const r of runs) {
      for (const en of r.ensembles) {
        const small = en.houses.filter((h) => h.kind === 'slab' && h.bars.length === 1 && Math.max(...h.bars[0]!.map((p, k, q) => dist(p, q[(k + 1) % q.length]!))) < SLAB_MIN_OFFICE + 4 - 1e-6).length;
        if (!small) continue;
        en.score += 0.06 * small;
        en.detail.klein = 0.06 * small;
      }
      r.ensembles.sort((a, b) => a.score - b.score);
    }
  if (runs.length === 1) return runs[0]!;
  return mergeEnsembleRuns(runs);
  /**
   * Bürohaus mit eigener Tiefe im Nutzungsmix (Nutzer 16.12.2026: „Bürogebäude … mit innenliegendem Kern und 1–2 Wohnriegel“): je
   * Kante der Baufläche an einer Straße (sonst die längste) eine Suche, die mit einem Büroriegel dieser Tiefe beginnt; die Wohnhäuser
   * wachsen in der Wohntiefe um ihn. Tiefe aus dem Ausbauraster: zwei Fassadenzonen à 5 Achsen (Open Space, Kombizone) und eine
   * Mittelzone à 4 Achsen (Kern, WC, Teeküche). Der Lärm zählt nur als kleiner Bonus (breitere Straße), die Bewertung entscheidet.
   */
  function officeHouseRuns(resDepth: number): EnsembleResult[] {
    const mix = activeMix(inputs);
    if (!mix) return [];
    const ensembleLayout = useLayoutOf(inputs) === 'ensemble';
    // vorgesetzte Häuser: bisher nur das Bürohaus neben Wohnen; bei „Ensemble“ (Dok. 132 §6.2) jede weitere Nutzung des Programms
    // (alle außer der Hauptnutzung) mit ihrer eigenen Tiefe – die Hauptnutzung füllt den Rest in der Suchtiefe
    const main = inputs.use || 'apartments';
    const extra = ensembleLayout
      ? mix.filter((m) => m.use !== main)
      : (() => {
          const off = mix.find((m) => !!officeSpec(m.use));
          return off && mix.some((m) => isResidentialUse(m.use)) && !office && !lodgingS ? [off] : [];
        })();
    if (!extra.length) return [];
    const depthOf = (use: string): number => (officeSpec(use)?.workplaces ? 14 * officeSpec(use)!.grid : (useHouseDepth(use) ?? (isResidentialUse(use) ? 12.5 : 15)));
    const T = ensTarget;
    const streets = (rules.streets ?? []).filter((x) => x.half > 0);
    const maxHalf = Math.max(1, ...streets.map((x) => x.half));
    // Kanten der Zone mit Straße (Lärm: halbe Straßenbreite), sonst die längste Kante
    const edges = zone.map((a, i) => ({ a, b: zone[(i + 1) % zone.length]!, i }))
      .map((e) => ({ ...e, len: dist(e.a, e.b), half: Math.max(0, ...streets.filter((st) => distPointSegment(mul(add(e.a, e.b), 0.5), st.a, st.b) < st.half + 3).map((st) => st.half)) }))
      .filter((e) => e.len >= 30);
    const ranked = [...edges].sort((x, y) => y.half - x.half || y.len - x.len);
    const pick = (streets.length ? ranked.filter((e) => e.half > 0) : ranked.slice(0, 1)).slice(0, 3);
    // Wohnen und Gemeinbedarf lieber abseits der Straße: ihre Häuser an die ruhigste Kante
    const quiet = (use: string) => isResidentialUse(use) || useOf(use)?.id === 'civic';
    /** ein Riegel der Nutzung an Kante e; null = passt nicht */
    const houseAt = (e: { a: V; b: V; i: number }, use: string, share: number, f: number, placed: V[][]): EnsembleHouse | null => {
      const D = depthOf(use);
      const u = norm(sub(e.b, e.a));
      const nIn = { x: -u.y, y: u.x };
      const d = rules.enabled ? setbackDepth(heightOf(f, inputs), rules) : 3;
      const area = insetPolygonVar(zone, (a, b) => (rules.enabled ? Math.max(1, d - streetHalfFor(a, b, rules.streets)) : 3)) ?? null;
      if (!area) return null;
      // Bauflächenkante parallel zur Zonenkante, ihr am nächsten
      let best: { a: V; b: V } | null = null, bd = Infinity;
      for (let i = 0; i < area.length; i++) {
        const a = area[i]!, b = area[(i + 1) % area.length]!;
        const v = norm(sub(b, a));
        if (Math.abs(v.x * u.x + v.y * u.y) < 0.98 || dist(a, b) < SLAB_MIN_OFFICE) continue;
        const dd = distPointSegment(mul(add(a, b), 0.5), e.a, e.b);
        if (dd < bd) { bd = dd; best = { a, b }; }
      }
      if (!best) return null;
      const el = dist(best.a, best.b);
      const L = Math.max(SLAB_MIN_OFFICE, Math.min(el - 0.2, (share * T) / (f * D)));
      if (L > el) return null;
      const mid = mul(add(best.a, best.b), 0.5), ub = norm(sub(best.b, best.a));
      const p0 = sub(mid, mul(ub, L / 2)), p1 = add(mid, mul(ub, L / 2));
      const q = [p0, p1, add(p1, mul(nIn, D)), add(p0, mul(nIn, D))];
      const probe = q.map((p) => add(p, mul(sub(mul(add(add(p0, p1), mul(nIn, D)), 0.5), p), 0.002)));
      if (!probe.every((p) => pointInPolygon(p, area))) return null;
      // nicht auf ein schon gesetztes Haus (mit Gebäudeabstand)
      const gap = Math.max(6, 2 * d);
      const cq = centroid(q);
      for (const o of placed) {
        if (probe.some((p) => pointInPolygon(p, o)) || o.some((p) => pointInPolygon(p, q))) return null;
        if (q.some((p) => o.some((r, k) => distPointSegment(p, r, o[(k + 1) % o.length]!) < gap)) || pointInPolygon(cq, o)) return null;
      }
      return { role: { kind: 'street', id: `${use}@${e.i}` }, kind: 'slab', bars: [q], points: [add(p0, mul(nIn, D / 2)), add(p1, mul(nIn, D / 2))], widths: [D], area: L * D, floors: f, use };
    };
    const out: EnsembleResult[] = [];
    for (const e of pick) {
      const fixed = (f: number): EnsembleHouse[] | null => {
        const hs: EnsembleHouse[] = [];
        // die erste weitere Nutzung (laut: Büro, Hotel) an diese Kante, die übrigen an die nächsten freien Kanten
        const order = [...extra].sort((x, y) => Number(quiet(x.use)) - Number(quiet(y.use)) || y.share - x.share);
        for (const [j, m] of order.entries()) {
          const cands = j === 0 && !quiet(m.use) ? [e] : quiet(m.use) ? [...ranked].reverse() : [e, ...ranked.filter((x) => x.i !== e.i)];
          let h: EnsembleHouse | null = null;
          for (const c of cands) if ((h = houseAt(c, m.use, m.share, f, hs.flatMap((x) => x.bars)))) break;
          if (!h) return null;
          hs.push(h);
        }
        return hs;
      };
      const r = ensembleSearchAt(resDepth, 0, fixed);
      // Lärm als ein Faktor (Nutzer 16.12.2026): Bonus bis 0,02 für das Bürohaus an der breitesten Straße
      const bonus = 0.02 * (e.half / maxHalf);
      for (const en of r.ensembles) { en.score -= bonus; en.detail.buero = -bonus; }
      out.push(r);
    }
    return out;
  }
  function ensembleSearchAt(depth: number, depthSpread: number | undefined, fixed?: (f: number) => EnsembleHouse[] | null): EnsembleResult {
  return ensembleSearch({
    ...(fixed ? { fixed } : {}),
    zone,
    site,
    depth,
    ...(depthSpread !== undefined ? { depthSpread } : {}),
    target: ensTarget,
    lo,
    hi,
    fh: { first: inputs.firstFloorHeight, floor: inputs.floorHeight },
    setback: (Hm) => (rules.enabled ? setbackDepth(Hm, rules) : 3),
    streets: rules.streets ?? [],
    neighbours: alignPolys,
    // Abstandsflächen der Nachbarhäuser, die in die Zone reichen (trapez-tief V3, 15.12.2026: ohne sie stellte die Suche einen
    // Riegel an die Nachbarfläche, der Generator senkte ihn danach um zwei Geschosse); Wände auf einer Brandwandkante zählen nicht
    blocked: rules.enabled && existing.length
      ? setbackAreas(existing, rules)
          .filter((a) => !fwEdges.some((e) => distPointSegment(mul(add(a.polygon[0], a.polygon[1]), 0.5), e.a, e.b) < 0.6))
          .map((a) => a.polygon)
          .filter((q) => q.some((p) => pointInPolygon(p, zone)) || zone.some((p) => pointInPolygon(p, q)))
      : [],
    trees,
    allowed: { point: !!inputs.pointHouseBuildings, slab: !!inputs.slabBuildings, L: !!inputs.lShapedBuildings, U: !!inputs.uShapedBuildings },
    minKnotDeg: rules.enabled ? rules.exemptAngleDeg : 75,
    areaFor: (d, flush) => {
      const depthOf = (a: V, b: V) => (flush && fwEdges.some((e) => near(a, b, e)) ? 0.05 : rules.enabled ? Math.max(1, d - streetHalfFor(a, b, rules.streets)) : 3);
      return insetPolygonVar(zone, depthOf) ?? insetPolygonClip(zone, depthOf);
    },
    headShapes: (() => {
      // Kopfumriss in den Fluchten der Spitze wie im Kopfpfad (headOutlines), Rand der Höchstzahl an Geschossen
      const dHead = rules.enabled ? setbackDepth(inputs.firstFloorHeight + (hi - 1) * inputs.floorHeight, rules) : 3;
      const { tips, side } = zoneTips(zone, rules, dHead);
      if (!tips.length) return [];
      const t = tips[0];
      return headOutlines(t.lines, norm(add(t.uA, t.uB)), side);
    })(),
  }, { keep: ENSEMBLE_KEEP });
  }
}
/** Ensembles für die Varianten: drei werden angeboten, zwei weitere sind Ersatz, wenn die Übernahme scheitert (Verstoß, Fehlbetrag) */
const ENSEMBLE_KEEP = 5;
/** kürzestes Bürohaus im Ensemble (m) */
const SLAB_MIN_OFFICE = 20;
const ENSEMBLE_SHOWN = 3;

/** Prüflauf (Dok. 121 §11.9): erhält den Grundstückskontext jeder Zone */
let siteContextSink: ((c: SiteContext) => void) | null = null;
export function setSiteContextSink(fn: ((c: SiteContext) => void) | null): void {
  siteContextSink = fn;
}

/** Spitzen unter diesem Innenwinkel (Grad) bekommen ein Punkthaus als Kopf (Dok. 121 K2; Darmstadt 54°) */
const HEAD_MAX_DEG = 65;
/** gekappte Spitze: Kappkante höchstens so lang (m) */
const HEAD_TRUNC_MAX = 25;
/** Halbmesser des Kopfs (m): Vieleck mit ≈ 22 m Durchmesser */
const HEAD_RADIUS = 11;
/** gemerkte Köpfe je Zone (höchstens 16, älteste zuerst verworfen) */
const HEAD_CACHE = new Map<string, ZoneResult | null>();
/**
 * so viel darf die Kopf-Komposition das Ziel schlechter treffen als die beste ohne Kopf (Dok. 121 §6): der Hochpunkt braucht
 * ringsum seine Abstandsfläche und kostet Dichte (Darmstadt: GFZ 1,86 statt 2,0); trifft sie das Ziel so genau, wird die
 * Rechnung ohne Kopf gespart
 */
const HEAD_TARGET_SLACK = 0.08;

/**
 * Kopf-Komposition (Dok. 121 K2, Nutzer 14.12.2026: „polygonales Punkthaus an der Spitze und zwei Zeilen oder Winkelbauten“): die
 * spitzeste Ecke der Zone (< HEAD_MAX_DEG) wird quer zur Winkelhalbierenden abgetrennt. In die Spitze kommt ein Vieleck mit
 * Fächerteilung (solitaireZone, nur Vielecke) als Hochpunkt mit der Höchstzahl an Geschossen, im Rest die gewählten Bauformen wie
 * sonst (generateZoneCore) mit der übrigen Ziel-BGF. Der Schnitt ist für beide Teile eine Grundstückskante: jeder rückt um seine
 * Abstandsfläche ein, die Flächen beider bleiben getrennt. Einmal je Zone und nur bei einer Spitze (Laufzeit, Dok. 121 §7).
 */
function headComposition(
  polyLocal: V[],
  inputs: GenerateOnParcelInputs,
  global: GlobalInputs,
  frame: ZoneFrame,
  rng: Rng,
  existing: SetbackBuilding[],
  alignPolys: V[][],
  heightRefs: { polygon: V[]; height: number }[],
  variation: number,
  gradRng: Rng | undefined,
  trees: SolitaireTree[],
): ZoneResult | null {
  const zone = cleanPolygon(ensureCCW(polyLocal));
  const n = zone.length;
  if (n < 3) return null;
  const zoneArea = polygonArea(zone);
  const { hi } = floorBounds(inputs);
  if (hi < 2) return null;
  const rules = resolveSetbackRules(inputs.setbackRules);
  const H = inputs.firstFloorHeight + (hi - 1) * inputs.floorHeight;
  const d = rules.enabled ? setbackDepth(H, rules) : 3;
  const { tips, side } = zoneTips(zone, rules, d);
  if (!tips.length) return null;
  // Hochpunkt gehört an die Straße: die Spitze mit den meisten Straßenkanten, dann die spitzere (sortiert in zoneTips)
  const { apex: V0, uA, uB, ang, c0, lines } = tips[0];
  const bis = norm(add(uA, uB));
  // Schnitt hinter dem Kopf mit seiner eigenen Fläche
  const sCut = c0 + HEAD_RADIUS + d;
  const headZone = clipHalfPlane(zone, V0, mul(bis, -1), -sCut);
  if (!headZone || polygonArea(headZone) > 0.6 * zoneArea) return null;
  // eigener Zufallsstrom: der Hauptstrom der Zone bleibt unverändert (gleiche Ergebnisse ohne Kopf)
  const hrng = createRng((hashString(zone.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(';')) ^ 0x4b6f7066) >>> 0);
  const headInputs = { ...inputs, averageNumberOfFloorsMin: hi, averageNumberOfFloorsMax: hi, solitaireBuildings: true };
  const T = inputs.targetFloorAreaRatio * zoneArea;
  // der Kopf hängt nicht vom Zufall ab (Variation 0, eigener Strom): je Zone gemerkt, weitere Klicks rechnen nur den Rest (§7)
  const key = JSON.stringify([headZone.map((p) => [Math.round(p.x * 10), Math.round(p.y * 10)]), frame, hi, inputs.firstFloorHeight, inputs.floorHeight, inputs.targetFloorAreaRatio, inputs.targetUnitDistribution, inputs.roof, inputs.plasticity, inputs.groundFloorUse, rules, global.blockPlanConfig, existing.map((e) => e.id), trees.length]);
  let headRes = HEAD_CACHE.get(key);
  if (headRes === undefined) {
    // zuerst der Umriss nach den Fluchten der Spitze (Nutzer 14.12.2026: das Vieleck reagiert im Winkel auf Straßenfluchten und
    // Grenzen), sonst das beste regelmäßige Vieleck
    const fitted = headOutlines(lines, bis, side);
    const ok = (r: ZoneResult | null) => !!r && !zoneViolations(r);
    headRes = fitted.length
      ? solitaireZone({ zone: headZone, genZone: headZone, inputs: headInputs, global, frame, rng: hrng, variation: 0, rules, existing, alignPolys, obstacles: [], trees, T: polygonArea(fitted[0]) * hi, gradRng, forms: 'polygon', maxBuilds: fitted.length, bare: true, polygons: fitted })
      : null;
    if (!ok(headRes))
      headRes = solitaireZone({ zone: headZone, genZone: headZone, inputs: headInputs, global, frame, rng: hrng, variation: 0, rules, existing, alignPolys, obstacles: [], trees, T: 2 * T * (polygonArea(headZone) / zoneArea), gradRng, forms: 'polygon', maxBuilds: 1, bare: true });
    if (HEAD_CACHE.size >= 16) HEAD_CACHE.delete(HEAD_CACHE.keys().next().value!);
    HEAD_CACHE.set(key, headRes);
  }
  if (!headRes || zoneViolations(headRes)) return null;
  headRes = structuredClone(headRes);
  const heads = headRes.objects.filter((o): o is Building => o.type === 'building');
  if (heads.length !== 1) return null;
  const gHead = zoneGfa(headRes);
  // Rest auf der ganzen Zone, der Kopf als stehendes Gebäude: sein Körper und seine Abstandsflächen bleiben frei (wie bei Nachbarn),
  // der Rest nutzt auch die Fläche neben dem Kopf
  const solid = buildingSolid(heads[0]);
  if (!solid) return null;
  const toLocal = (p: V): V => rotate(sub(p, frame.position), -frame.rotation);
  const headLocal: SetbackBuilding = { id: `kopf-${heads[0].id}`, parts: solid.parts.map((q) => ({ ...q, quad: q.quad.map(toLocal) })) };
  const restFar = Math.max(0.2, (T - gHead) / zoneArea);
  // Rest mit eigenem Strom (unabhängig davon, ob der Kopf gemerkt war); mit Variation je Klick aus dem Strom der Zone
  const restRng = createRng(variation > 0 ? Math.floor(rng.next() * 2 ** 31) : hashString(key));
  // der Rest bleibt unter dem Kopf (Hochpunkt): höchstens ein Geschoss weniger
  const { lo } = floorBounds(inputs);
  const restMax = Math.max(lo, hi - 1);
  const restInputs = { ...inputs, targetFloorAreaRatio: restFar, averageNumberOfFloorsMax: restMax, averageNumberOfFloorsMin: Math.min(inputs.averageNumberOfFloorsMin ?? lo, restMax) };
  const headExtra: HeadExtra = { buildings: heads, unitAreas: headRes.head?.unitAreas ?? [], quads: headRes.head?.quads ?? [] };
  const errOf = (g: number) => Math.abs(g - T) / Math.max(1, T);
  // zuerst zwei frei stehende Winkelbauten (Referenz Nutzer 14.12.2026 Darmstadt: ein Schenkel in der Straßenflucht, Knick frei);
  // treffen sie das Ziel ohne Verstoß, entfällt die Rechnung mit den übrigen Bauformen (ersetzen statt hinzufügen, §7)
  let rest = wingRest(zone, restInputs, global, frame, restRng, rules, [...existing, headLocal], alignPolys, trees, T - gHead, gradRng, headExtra);
  let wings = !!rest;
  if (!rest || zoneViolations(rest) || errOf(gHead + zoneGfa(rest)) > HEAD_TARGET_SLACK) {
    const rows = generateZoneCore(polyLocal, restInputs, global, frame, restRng, [...existing, headLocal], alignPolys, heightRefs, variation, gradRng, trees, undefined, headExtra);
    const okRows = rows.ok && rows.objects.some((o) => o.type === 'building');
    if (okRows && (!rest || zoneViolations(rest) > zoneViolations(rows) || errOf(gHead + zoneGfa(rows)) < errOf(gHead + zoneGfa(rest)))) {
      rest = rows;
      wings = false;
    }
  }
  if (!rest || !rest.objects.some((o) => o.type === 'building')) return null;
  // Nutzungsmix (Dok. 125 Stufe 4): die Winkelbauten entstehen am Generatorkern vorbei – Mix nachträglich je Abschnitt
  if (wings && activeMix(inputs)) rest = { ...rest, objects: mixFinished(rest.objects, inputs, rules, frame, global) };
  const floors = (heads[0].detailing as { floors?: unknown[] }).floors?.length ?? hi;
  return {
    objects: [...headRes.objects, ...rest.objects],
    // Meldungen des Rests zum Ziel beziehen sich auf seinen Anteil – ersetzt durch eine zur ganzen Zone
    messages: [
      { message: `Head building: a polygonal point house with ${floors} storeys marks the ${Math.round(ang)}° tip of the plot.` },
      ...(wings ? [{ message: 'Behind it, free-standing corner buildings follow the street lines.' }] : []),
      // Beschreibung des einzelnen Winkels und Ziel des Rests ersetzt; Stellplätze, Bäume, Höhen bleiben
      ...rest.messages.filter((m) => !/target FAR|^Free-standing corner building|^One wing follows|^The corner building reaches a FAR/.test(m.message)),
      ...(Math.abs(gHead + zoneGfa(rest) - T) / Math.max(1, T) > 0.03
        ? [{ message: `With the head building the zone reaches a FAR of ${((gHead + zoneGfa(rest)) / zoneArea).toFixed(2)} (target ${inputs.targetFloorAreaRatio.toFixed(2)}).` }]
        : []),
    ],
    ok: true,
  };
}

/** Spitze einer Zone (Kopf, Dok. 121 K2): Scheitel, Schenkelrichtungen, Winkel, Mindestabstand der Kopfmitte, Straßen, Fluchten */
interface Tip { apex: V; uA: V; uB: V; ang: number; c0: number; streets: number; lines: [V, V][] }

/**
 * Spitzen der Zone (< HEAD_MAX_DEG), spitz oder gekappt, und der Rand je Kante (Abstandsfläche der Tiefe d, an Straßen bis zur
 * Straßenmitte). Für den Kopfpfad und die Rolle „Kopf“ der Ensemble-Suche.
 */
function zoneTips(zone: V[], rules: SetbackRules, d: number): { tips: Tip[]; side: (p: V, q: V) => number } {
  const n = zone.length;
  const P = (i: number) => zone[((i % n) + n) % n];
  const angle = (i: number) => interiorAngle(P(i - 1), P(i), P(i + 1));
  const onStreet = (p: V, q: V) => rules.enabled && streetHalfFor(p, q, rules.streets) > 0;
  // Rand je Kante: Abstandsfläche des Kopfs, an Straßen nur bis zur Straßenmitte
  const side = (p: V, q: V) => (rules.enabled ? Math.max(1, d - streetHalfFor(p, q, rules.streets)) : 3);
  // Spitzen (Nutzer 14.12.2026: Darmstadt „Nordspitze“): eine spitze Ecke oder eine gekappte Spitze – kurze Kante, deren
  // Nachbarkanten unter weniger als HEAD_MAX_DEG zusammenlaufen. Je Spitze: Scheitel (bei der gekappten der Schnittpunkt der
  // Nachbarkanten), Richtungen der Schenkel, Mindestabstand der Kopfmitte vom Scheitel und Zahl der Straßenkanten.
  /** `lines`: die Zonenkanten der Spitze in Umlaufrichtung (Schenkel, ggf. Kappe, Schenkel) – Fluchten für den Umriss des Kopfs */
  const tips: Tip[] = [];
  const centre = (ang: number, sA: number, sB: number) => (HEAD_RADIUS + Math.max(sA, sB)) / Math.sin((ang * Math.PI) / 360);
  for (let i = 0; i < n; i++) {
    const a = angle(i);
    if (a > 1 && a < HEAD_MAX_DEG) {
      const V0 = P(i);
      tips.push({ apex: V0, uA: norm(sub(P(i - 1), V0)), uB: norm(sub(P(i + 1), V0)), ang: a, c0: centre(a, side(P(i - 1), V0), side(V0, P(i + 1))), streets: +onStreet(P(i - 1), V0) + +onStreet(V0, P(i + 1)), lines: [[P(i - 1), V0], [V0, P(i + 1)]] });
    }
    // gekappt: Kante i → i+1 kurz, beide Ecken stumpf, Nachbarkanten laufen zusammen
    const a2 = angle(i + 1);
    const conv = a + a2 - 180;
    if (dist(P(i), P(i + 1)) <= HEAD_TRUNC_MAX && a > 90 && a2 > 90 && conv > 1 && conv < HEAD_MAX_DEG) {
      const dA = norm(sub(P(i), P(i - 1))), dB = norm(sub(P(i + 2), P(i + 1)));
      const den = dA.x * dB.y - dA.y * dB.x;
      if (Math.abs(den) < 1e-6) continue;
      const w = sub(P(i + 1), P(i - 1));
      const apex = add(P(i - 1), mul(dA, (w.x * dB.y - w.y * dB.x) / den));
      const uA = norm(sub(P(i - 1), apex)), uB = norm(sub(P(i + 2), apex));
      const bis = norm(add(uA, uB));
      const dTrunc = dot(sub(mul(add(P(i), P(i + 1)), 0.5), apex), bis);
      if (dTrunc <= 0) continue;
      const c0 = Math.max(centre(conv, side(P(i - 1), P(i)), side(P(i + 1), P(i + 2))), dTrunc + HEAD_RADIUS + side(P(i), P(i + 1)));
      tips.push({ apex, uA, uB, ang: conv, c0, streets: +onStreet(P(i - 1), P(i)) + +onStreet(P(i), P(i + 1)) + +onStreet(P(i + 1), P(i + 2)), lines: [[P(i - 1), P(i)], [P(i), P(i + 1)], [P(i + 1), P(i + 2)]] });
    }
  }
  tips.sort((x, y) => y.streets - x.streets || x.ang - y.ang);
  return { tips, side };
}

/**
 * Kein Kopf (Punkthaus), wenn Zeilen oder L-Winkel ausdrücklich gewählt sind, Punkthäuser aber nicht: die Wahl gilt. Ohne Wahl
 * bzw. nur mit Bauformen, die eine Spitze nicht fassen (U, O – Darmstadt), entsteht der Kopf.
 */
function headExcluded(inputs: GenerateOnParcelInputs): boolean {
  return !inputs.pointHouseBuildings && !!(inputs.slabBuildings || inputs.lShapedBuildings);
}

/** Zug der Winkel hinter dem Kopf zum Rand (Score-Gewicht, vgl. 3 × Zielabweichung) */
const WING_EDGE_BIAS = 0.6;
/** Anteil des ersten Winkels am Rest (Referenz: Eckwinkel 60 m Schenkel, Straßenwinkel 69 m) – der zweite braucht Platz */
const WING_FIRST_SHARE = 0.42;
/** so viele Grundrisse für den ersten Winkel (nur Kandidaten, neben denen der zweite Platz hat) */
const WING_FIRST_TRIES = 3;
/** der zweite Winkel muss den Rest so genau treffen können (Vorprüfung des ersten) */
const WING_PAIR_ERR = 0.12;
/** Zuschlag auf die Abstände zu den stehenden Häusern (m): der Knotenkeil und die Fassadenlage weichen vom Riegel der Auswahl ab */
const WING_MARGIN = 0.5;

/**
 * Rest hinter dem Kopf als frei stehende Winkelbauten (Dok. 121 K2, Referenz Nutzer 14.12.2026): nacheinander zwei Winkel
 * (solitaireZone 'wings': Schenkel an den Bezugsrichtungen – Straßen, Zonenkanten, Nachbarn), die schon gesetzten Häuser als
 * stehende Gebäude mit ihren Abstandsflächen. Ziel des ersten: gut zwei Fünftel, des zweiten: der Rest. Der letzte plant
 * Stellplätze und Bäume für alle. null, wenn kein Winkel ohne Verstoß passt.
 */
function wingRest(
  zone: V[],
  inputs: GenerateOnParcelInputs,
  global: GlobalInputs,
  frame: ZoneFrame,
  rng: Rng,
  rules: SetbackRules,
  standing: SetbackBuilding[],
  alignPolys: V[][],
  trees: SolitaireTree[],
  target: number,
  gradRng: Rng | undefined,
  head: HeadExtra,
): ZoneResult | null {
  const toLocal = (p: V): V => rotate(sub(p, frame.position), -frame.rotation);
  // Abstandstiefe des Winkels bei den wenigsten Geschossen: höher geht nur, wenn die Prüfung danach frei bleibt (solitaireZone senkt sonst)
  const { lo } = floorBounds(inputs);
  const grow = rules.enabled ? setbackDepth(inputs.firstFloorHeight + (lo - 1) * inputs.floorHeight, rules) : 3;
  // ein Winkel zu den stehenden Häusern: Hindernisse sind ihre Körper und Abstandsflächen, geweitet um die eigene Abstandsfläche des
  // Winkels (die Flächen dürfen sich nicht überdecken)
  // Körper und Abstandsflächen der stehenden Häuser: der Winkel hält mit seinem Körper und seinen Abstandsflächen (Tiefe grow) Abstand
  const softOf = (polys: V[][]) => polys.filter((q) => insideOverlap(zone, q) > 0.5).map((q) => ({ q, g: grow + WING_MARGIN }));
  const obstaclesOf = (stand: SetbackBuilding[]) =>
    softOf([...stand.flatMap((e) => e.parts.map((q) => q.quad)), ...(rules.enabled ? setbackAreas(stand, rules).map((x) => x.polygon) : [])]);
  const place = (stand: SetbackBuilding[], T: number, last: boolean, extra: HeadExtra | undefined, skip: number, builds: number, anchorDeg?: number, accept?: (comp: SolitaireComposition) => boolean) => {
    const soft = obstaclesOf(stand);
    const r = solitaireZone({ zone, genZone: zone, inputs, global, frame, rng, variation: 0, rules, existing: stand, alignPolys: [], obstacles: [], soft, trees, T, gradRng, forms: 'wings', maxBuilds: builds, skip, bare: !last, extra, edgeBias: WING_EDGE_BIAS, anchorDeg, accept });
    if (!r || zoneViolations(r)) return null;
    const bs = r.objects.filter((o): o is Building => o.type === 'building');
    return bs.length ? { r, bs } : null;
  };
  const asStanding = (bs: Building[], tag: string): SetbackBuilding[] =>
    bs.map((b) => buildingSolid(b)).filter((x): x is SetbackBuilding => !!x).map((so, i) => ({ id: `kopf-${tag}-${i}`, parts: so.parts.map((q) => ({ ...q, quad: q.quad.map(toLocal) })) }));
  // Platz für den zweiten neben einem ersten (vor dessen Grundriss): Körper des ersten um seine eigene und die Abstandstiefe des
  // zweiten geweitet; es muss ein Winkel bleiben, der den Rest bis auf WING_PAIR_ERR trifft
  const depth = inputs.slabDepth > 0 ? inputs.slabDepth : 13;
  const H = (n: number) => inputs.firstFloorHeight + Math.max(0, n - 1) * inputs.floorHeight;
  const { hi } = floorBounds(inputs);
  const baseObstacles = obstaclesOf(standing);
  const roomFor = (comp: SolitaireComposition): boolean => {
    const T2 = target - comp.floors * comp.area;
    if (T2 <= 0) return false;
    const d1 = rules.enabled ? setbackDepth(H(comp.floors), rules) : 3;
    // Körper des ersten und die Abstandsflächen vor seinen Wänden (Tiefe d1, je Kante des Riegels nach außen)
    const own = comp.bars.flatMap((q) => [q, ...wallRects(q, d1)]);
    const soft = [...baseObstacles, ...softOf(own)];
    // nur bei den wenigsten Geschossen (kleinster Rand, die meiste Fläche frei); die Geschosszahl bleibt beim Ziel offen – der Bau prüft
    const second = solitaireComps({ genZone: zone, inputs, rules, alignPolys: [], obstacles: [], soft, trees, rng, variation: 0, forms: 'wings', edgeBias: WING_EDGE_BIAS, T: T2 }, lo, lo, depth);
    return second.some((x) => Math.abs(Math.max(lo, Math.min(hi, Math.round(T2 / x.area))) * x.area - T2) / T2 <= WING_PAIR_ERR);
  };
  // Reihenfolge: zuerst der Winkel an der längsten Straße (Referenz: Schenkel in der Nordweststraße, Querschenkel nach innen), dann der
  // Eckwinkel im verbleibenden Platz; passt das nicht, der beste Winkel zuerst
  const longest = (rules.streets ?? []).filter((x) => x.half > 0).sort((p, q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) - Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y))[0];
  const anchor = longest ? (((Math.atan2(longest.b.y - longest.a.y, longest.b.x - longest.a.x) * 180) / Math.PI) % 180 + 180) % 180 : undefined;
  for (const [share, anchorDeg] of [...(anchor !== undefined ? [[0.5, anchor] as const] : []), [WING_FIRST_SHARE, undefined] as const]) {
    const first = place(standing, target * share, false, undefined, 0, WING_FIRST_TRIES, anchorDeg, roomFor);
    if (!first) continue;
    const g1 = zoneGfa({ ...first.r, objects: first.bs });
    const extra: HeadExtra = { buildings: [...head.buildings, ...first.bs], unitAreas: [...head.unitAreas, ...(first.r.head?.unitAreas ?? [])], quads: [...head.quads, ...(first.r.head?.quads ?? [])] };
    const second = place([...standing, ...asStanding(first.bs, 'winkel')], target - g1, true, extra, 0, 4);
    if (second) return { objects: [...first.r.objects, ...second.r.objects], messages: second.r.messages, ok: true };
  }
  return null;
}

/** Kompositionen des Solitärs je Geschosszahl lo…hi (Rand = Abstandsflächen-Tiefe dieser Geschosse, an Straßen bis zur Straßenmitte) */
function solitaireComps(
  c: Pick<Parameters<typeof solitaireZone>[0], 'genZone' | 'inputs' | 'rules' | 'alignPolys' | 'obstacles' | 'soft' | 'trees' | 'rng' | 'variation' | 'forms' | 'edgeBias' | 'anchorDeg' | 'T'>,
  lo: number,
  hi: number,
  depth: number,
  lichthof?: (f: number) => Parameters<typeof solitaireCompositions>[0]['lichthof'],
): SolitaireComposition[] {
  const { inputs, rules } = c;
  const H = (n: number) => inputs.firstFloorHeight + Math.max(0, n - 1) * inputs.floorHeight;
  const out: SolitaireComposition[] = [];
  for (let f = lo; f <= hi; f++) {
    const d0 = rules.enabled ? setbackDepth(H(f), rules) : 3;
    const area = insetPolygonVar(c.genZone, (a, b) => Math.max(1, d0 - (rules.enabled ? streetHalfFor(a, b, rules.streets) : 0)));
    if (!area || area.length < 3) continue;
    out.push(
      ...solitaireCompositions({
        zone: c.genZone,
        area,
        depth,
        target: c.T,
        lo: f,
        hi: f,
        streets: (rules.streets ?? []).map((s) => ({ a: s.a, b: s.b })),
        neighbours: c.alignPolys,
        obstacles: c.obstacles,
        soft: c.soft,
        trees: c.trees,
        rng: c.rng,
        variation: c.variation,
        minKnotDeg: rules.enabled ? rules.exemptAngleDeg : 75,
        forms: c.forms,
        edgeBias: c.edgeBias,
        anchorDeg: c.anchorDeg,
        ...(lichthof ? { lichthof: lichthof(f) } : {}),
      }),
    );
  }
  return out;
}

/** Rechtecke der Tiefe d vor den Kanten eines Vierecks (nach außen) – Abstandsflächen eines Riegels der Auswahl */
function wallRects(q: V[], d: number): V[][] {
  const ccw = signedArea(q) > 0 ? q : [...q].reverse();
  return ccw.map((a, i) => {
    const b = ccw[(i + 1) % ccw.length];
    const e = sub(b, a);
    const L = Math.hypot(e.x, e.y) || 1;
    const o = { x: (e.y / L) * d, y: (-e.x / L) * d };
    return [a, b, add(b, o), add(a, o)];
  });
}

/** Grundfläche des Kopfs (m², je Geschoss), Faktoren in dieser Reihenfolge versucht – Darmstadt-Referenz: Fünfeck ≈ 430 m² */
const HEAD_AREA = 430;
const HEAD_SCALES = [1, 0.9, 1.1];

/**
 * Umriss des Kopfs nach den Fluchten der Spitze (Dok. 121 K2, Referenz Nutzer 14.12.2026 Darmstadt: Fünfeck, drei Kanten in den
 * Fluchten der drei Straßen, Kanten 14–17 m, Innenwinkel 100–113°). Die vorderen Kanten laufen parallel zu den Zonenkanten der
 * Spitze (`lines`, Umlaufrichtung); an einer spitzen Ecke ohne Kappe kommt eine Front quer zur Winkelhalbierenden dazu. Der übrige
 * Umlauf verteilt sich gleichmäßig auf die hinteren Kanten (so viele, dass jede Drehung der mittleren vorderen gleicht), alle Kanten
 * gleich lang bis auf die letzten zwei, die den Umriss schließen. Lage: an den um die Abstandsfläche eingerückten Schenkeln,
 * hinter der eingerückten Kappe.
 */
function headOutlines(lines: [V, V][], bis: V, side: (a: V, b: V) => number): V[][] {
  const dir = (l: [V, V]) => norm(sub(l[1], l[0]));
  const angOf = (d: V) => Math.atan2(d.y, d.x);
  const dirs = lines.map(dir);
  if (dirs.length === 2) dirs.splice(1, 0, norm(add(dirs[0], dirs[1])));
  const turn = (a: V, b: V) => {
    let t = angOf(b) - angOf(a);
    while (t <= 0) t += 2 * Math.PI;
    while (t > 2 * Math.PI) t -= 2 * Math.PI;
    return t;
  };
  const t1 = turn(dirs[0], dirs[1]), t2 = turn(dirs[1], dirs[2]);
  const rest = 2 * Math.PI - t1 - t2;
  if (rest <= 0) return [];
  const turns = Math.max(3, Math.round(rest / ((t1 + t2) / 2)));
  const step = rest / turns;
  const all = [...dirs];
  for (let k = 1; k < turns; k++) {
    const a = angOf(dirs[2]) + k * step;
    all.push({ x: Math.cos(a), y: Math.sin(a) });
  }
  // Längen: alle 1 bis auf die letzten zwei, die den Umriss schließen
  const m = all.length;
  let sx = 0, sy = 0;
  for (let k = 0; k < m - 2; k++) { sx += all[k].x; sy += all[k].y; }
  const u = all[m - 2], w = all[m - 1];
  const det = u.x * w.y - u.y * w.x;
  if (Math.abs(det) < 1e-9) return [];
  const lu = (-sx * w.y + sy * w.x) / det, lw = (-u.x * sy + u.y * sx) / det;
  if (!(lu > 0.5 && lu < 1.7 && lw > 0.5 && lw < 1.7)) return [];
  const lens = [...new Array(m - 2).fill(1), lu, lw];
  const unit: V[] = [{ x: 0, y: 0 }];
  for (let k = 0; k < m - 1; k++) unit.push(add(unit[k], mul(all[k], lens[k])));
  const a1 = polygonArea(unit);
  // eingerückte Fluchten: Punkt auf der Linie und Innennormale (links der Umlaufrichtung)
  const inset = lines.map((l) => {
    const d = dir(l);
    const nrm = { x: -d.y, y: d.x };
    return { q: add(l[0], mul(nrm, side(l[0], l[1]))), nrm };
  });
  const out: V[][] = [];
  for (const f of HEAD_SCALES) {
    const L = Math.sqrt((HEAD_AREA * f) / a1);
    const poly = unit.map((p) => mul(p, L));
    // Kante 0 auf dem ersten Schenkel, Kante 2 auf dem letzten: zwei Gleichungen für die Verschiebung t
    const A = inset[0], B = inset[inset.length - 1];
    const pa = poly[0], pb = poly[2];
    const ra = dot(sub(A.q, pa), A.nrm), rb = dot(sub(B.q, pb), B.nrm);
    const dd = A.nrm.x * B.nrm.y - A.nrm.y * B.nrm.x;
    if (Math.abs(dd) < 1e-9) continue;
    let t = { x: (ra * B.nrm.y - rb * A.nrm.y) / dd, y: (A.nrm.x * rb - B.nrm.x * ra) / dd };
    // hinter der eingerückten Kappe bleiben (sonst längs der Winkelhalbierenden zurück, die Schenkel weiten sich dorthin)
    if (inset.length === 3) {
      const C = inset[1];
      const pen = Math.min(...poly.map((p) => dot(sub(add(p, t), C.q), C.nrm)));
      const k = dot(bis, C.nrm);
      if (pen < 0 && k > 1e-6) t = add(t, mul(bis, -pen / k));
    }
    const placed = ensureCCW(poly.map((p) => roundPt(add(p, t), 3)));
    if (isCompactOutline(placed)) out.push(placed);
  }
  return out;
}

interface ZoneSide {
  /** 'wings': nur den frei stehenden Winkelbau rechnen (nach `wings`) und abbrechen */
  mode?: 'wings';
  wings?: ZoneResult | null;
  T?: number;
  /** Dok. 126: die Schlussprüfung hat Staffeln samt Geschoss zurückgenommen; Ziel-BGF der Zone */
  staffelReverted?: boolean;
  staffelT?: number;
}

function generateZoneCore(
  polyLocal: V[],
  inputs: GenerateOnParcelInputs,
  global: GlobalInputs,
  frame: ZoneFrame,
  rng: Rng,
  existing: SetbackBuilding[] = [],
  alignPolys: V[][] = [],
  heightRefs: { polygon: V[]; height: number }[] = [],
  variation = 0,
  gradRng?: Rng,
  /** geschützte Bestandsbäume (Zonenkoordinaten, Radius = Krone + 1,5 m) */
  trees: SolitaireTree[] = [],
  side?: ZoneSide,
  headExtra?: HeadExtra,
): ZoneResult {
  const messages: ComputeMessage[] = [];
  const zone = cleanPolygon(ensureCCW(polyLocal));
  const zoneArea = polygonArea(zone);
  const tooSmall = (): ZoneResult => ({ objects: [], messages: [{ message: TOO_SMALL_MESSAGE }], ok: false });
  if (zone.length < 3 || zoneArea < PLAN.minBlock * PLAN.minBlock) return tooSmall();
  const cfg = global.blockPlanConfig;
  const { allowed, noneSelected } = allowedShapes(inputs);
  const depth = { slab: inputs.slabDepth, L: inputs.lDepth, U: inputs.uDepth, O: inputs.oDepth };
  for (const k of Object.keys(depth) as (keyof typeof depth)[]) if (!(depth[k] > 0)) depth[k] = 13;
  // Laubengang gewählt (14.11.2026): die Gebäudetiefe muss in seinem Band liegen (9,5–12 m), sonst wirkte der Schalter bei
  // der Standardtiefe 13 m gar nicht – außerhalb des Bands die geprüfte Laubengangtiefe 10,5 m
  if (inputs.laubengang === true) for (const k of Object.keys(depth) as (keyof typeof depth)[]) if (!laubengangFor(depth[k], true)) depth[k] = LG_DEFAULT_DEPTH;
  // Mittelflur gewählt: Riegeltiefe ins Mittelgangband (15–18,5 m), sonst bliebe der Schalter wirkungslos
  if (inputs.mittelgang === true && !mittelgangFor(depth.slab, true)) depth.slab = MG_DEFAULT_DEPTH;
  // Beherbergung (Dok. 121 §2.1/§2.2, N1): Zweibund mit Mittelflur braucht 2 × Zimmertiefe + Flur – Tiefen außerhalb 14–19 m werden
  // auf Hotel 16,5 m / Wohnheim 15,5 m gesetzt (Laubengang behält sein Band: Zimmer über die ganze Tiefe)
  const lodging = lodgingSpec(inputs.use);
  const zoneMix = activeMix(inputs);
  // Büro (§2.3): Zweibund 12–14 m, Kombi 14–18 m, Open Space bis 20 m – außerhalb 12–20 m Kombi mit 15 m
  if (officeSpec(inputs.use))
    for (const k of Object.keys(depth) as (keyof typeof depth)[]) if (depth[k] < 12 || depth[k] > 20) depth[k] = 15;
  if (lodging && inputs.laubengang !== true)
    for (const k of Object.keys(depth) as (keyof typeof depth)[]) if (depth[k] < LODGING_DEPTH[0] || depth[k] > LODGING_DEPTH[1]) depth[k] = lodging.use === 'hotel' ? 16.5 : 15.5;
  // Dok. 78 G3: wird schon die kleinste Geschosszahl ein Hochhaus (oberster Fußboden über 22 m), ist das Punkthaus 24 m groß – nur dort
  // haben Hochhauskern, U-Flur und Wohnungen Platz (18 × 19 m trägt den Hochhauskern nicht)
  const minFloors = Math.max(1, Math.floor(inputs.averageNumberOfFloorsMin));
  const hhAlways = minFloors > 1 && inputs.firstFloorHeight + (minFloors - 2) * inputs.floorHeight > HOCHHAUS_ABOVE_M + 1e-9;
  // Büro: großes Rechteck mit innenliegendem Kern statt Wohn-Punkthaus (Nutzer 15.12.2026)
  const point = officeSpec(inputs.use)?.workplaces && !inputs.keepFloors ? OFFICE_POINT : pointHouseSpec(hhAlways ? 'pointHouse24m' : inputs.pointHouseVariant);
  const rules = resolveSetbackRules(inputs.setbackRules);
  const T = inputs.targetFloorAreaRatio * zoneArea;
  // building line of the neighbours per street front (cached by edge). A front is a run of street edges of the
  // generation zone that continue each other (≤ 10° bend): one street gets one building line, otherwise nearly
  // collinear edges get different insets and the inset zone a step or spike.
  const alignCache = new Map<string, number>();
  const edgeKey = (a: V, b: V) => `${a.x.toFixed(2)},${a.y.toFixed(2)},${b.x.toFixed(2)},${b.y.toFixed(2)}`;
  let fronts = new Map<string, [V, V]>();
  const align = (a: V, b: V): number => {
    if (inputs.alignToContext === false || !alignPolys.length || streetHalfFor(a, b, rules.streets) <= 0) return 0;
    const key = edgeKey(a, b);
    if (!alignCache.has(key)) {
      const [fa, fb] = fronts.get(key) ?? [a, b];
      alignCache.set(key, buildingLineOffset(fa, fb, alignPolys) ?? 0);
    }
    return alignCache.get(key)!;
  };
  // existing neighbours: their footprints and (with setback rules) their Abstandsflächen reaching into the zone stay free
  const touches = (poly: V[]) => {
    const c = clipPolygon(ensureCCW(zone), ensureCCW(poly));
    return c.length >= 3 && polygonArea(c) > 0.5;
  };
  // (Brandwände auf einer Kante, an der angebaut wird – Grenzbebauung bzw. Anbaukante, Dok. 121 K1 –, werfen keine Fläche)
  const zonePlotL = { polygon: ensureCCW(zone) };
  const fromBoundary = (a: SetbackArea) => (rules.boundaryBuilding ? areaOfBoundaryWall(a, zonePlotL) : !!rules.boundaryEdges?.length && areaOfBoundaryWall(a, zonePlotL, rules.boundaryEdges));
  const areaObstacles = rules.enabled && existing.length ? setbackAreas(existing, rules).filter((a) => !fromBoundary(a)).map((a) => a.polygon).filter(touches) : [];
  // Bestandsbäume (DIN 18920) als Hindernisse: Schutzkreis als 12-Eck
  const treeObstacles = trees.map((t) => Array.from({ length: 12 }, (_, k) => ({ x: t.x + t.r * Math.cos((k * Math.PI) / 6), y: t.y + t.r * Math.sin((k * Math.PI) / 6) })));
  const reserved = inputs.reservedAreas ?? [];
  const obstacles: V[][] = [...existing.flatMap((e) => e.parts.map((p) => p.quad)).filter((q) => insideOverlap(zone, q) > 0.5), ...areaObstacles, ...treeObstacles.filter((q) => insideOverlap(zone, q) > 0.5), ...reserved];
  // the neighbours' areas are cut out of the zone: their edge then acts like a plot boundary, the usual inset by the own
  // setback depth keeps the areas apart, and the building shapes adapt to the remaining land (instead of dropping every
  // building that touches an area)
  const freeZone = areaObstacles.length ? subtractPolygons(zone, areaObstacles) : zone;
  if (freeZone.length < 3 || polygonArea(freeZone) < PLAN.minBlock * PLAN.minBlock) return tooSmall();
  // many-sided zones (e.g. curved parcels) are simplified to ≤ 8 sides, staying inside the zone; after cutting out
  // neighbour areas, narrow leftovers beside the cut (slivers) are removed by simplifying back towards the zone's own
  // vertex count (≤ 8 % area loss), larger cuts stay
  // narrow protrusions (access strip of a flag lot, a small added parcel) take no building, but they let the zone
  // inset collapse and split every building line along that side: they are cut off the generation zone (the plot of
  // the Abstandsflächen check stays the whole zone). The two corners left on the cut are straightened.
  const earless = removeEars(freeZone, PLAN.minBlock);
  const baseZone = earless.length < freeZone.length ? dropStraightCorners(earless) : freeZone;
  const genZone = areaObstacles.length
    ? simplifyInside(removeNotches(baseZone), Math.min(8, Math.max(4, zone.length)), 0.08)
    : baseZone.length > 8
      ? simplifyInside(baseZone, 8)
      : baseZone;
  fronts = streetFronts(genZone, (a, b) => streetHalfFor(a, b, rules.streets) > 0, edgeKey);
  // Nordrichtung im Zonenrahmen (Galerieseite des Laubengangs je Arm, Regel LG-7)
  const north = rotate({ x: 0, y: 1 }, -frame.rotation);
  // Solitär (Dok. 69 Schritt 2): gewählt hat er Vorrang
  if (inputs.solitaireBuildings && side?.mode !== 'wings') {
    const sol = solitaireZone({ zone, genZone, inputs, global, frame, rng, variation, rules, existing, alignPolys, obstacles: obstacles.filter((q) => !treeObstacles.includes(q)), trees, T, gradRng, forms: 'polygon' });
    if (sol) return sol;
    messages.push({ message: 'No solitaire fits this zone (directions, trees, Abstandsflächen); other typologies were used.' });
  }
  // L-Winkel (Nutzer 30.11.2026): die frei stehenden Winkelbauten (L, Knick, stumpfe Ecke, T, Kreuz – früher beim Solitär) treten
  // gegen die Winkel an den Zonenkanten an; generateZone vergleicht beide
  if (side?.mode === 'wings') {
    side.wings = solitaireZone({ zone, genZone, inputs, global, frame, rng, variation, rules, existing, alignPolys, obstacles: obstacles.filter((q) => !treeObstacles.includes(q)), trees, T, gradRng, forms: 'wings' });
    side.T = T;
    return { objects: [], messages: [], ok: false };
  }
  /** Bauangaben eines Gebäudes der Anordnung – dieselben für die Kernprobe und den Zusammenbau, damit die Teilungen (Eckmodule mit
   *  dem Wohnungszähler im Schlüssel) aus dem Zwischenspeicher kommen */
  const specOf = (l: ScoredLayout, i: number, floorsOf: number[], counter: UnitCounter, level: Plasticity, id: string, tw: (v: V) => V, hint: V, useAt?: (k: number) => string | undefined): BuildingSpec => {
    const b = l.buildings[i];
    // Nutzung je Abschnitt (Dok. 125 Stufe 4) und Komplex des Ensembles (Brandwand zum Kopf)
    const extra = { ...lodgingProps(inputs), ...(ensembleComplex.has(id) ? { complexId: ensembleComplex.get(id) } : {}) };
    return {
      ...(level !== 'off'
        ? { properties: { isLocked: false, isVisible: true, plasticity: level, ...extra } as Building['properties'] }
        : Object.keys(extra).length
          ? { properties: { isLocked: false, isVisible: true, ...extra } as Building['properties'] }
          : {}),
      id,
      points: b.points.map(tw),
      width: b.width,
      blocks: segBlocksToSpecs(b.blocks, l.floors[i], tw, b.shape !== 'point').map((bs, k) => {
        const eg = groundFloorFunctionFor(inputs.groundFloorUse, b.blocks[k]?.centerline ?? [], b.width, inputs.accessStreets);
        const withFloors = { ...bs, numberOfFloors: floorsOf[k] ?? bs.numberOfFloors, floorFunctionIds: inputs.podiumUse && useLayoutOf(inputs) === 'podium' ? [inputs.podiumUse, useAt?.(k) ?? inputs.use ?? 'apartments'] : mainUseFloors(eg, useAt?.(k) ?? inputs.use) };
        return inputs.roof && inputs.roof.type !== 'flat' ? { ...withFloors, roof: inputs.roof } : withFloors;
      }),
      firstFloorHeight: inputs.firstFloorHeight,
      floorHeight: inputs.floorHeight,
      targetUnitDistribution: inputs.targetUnitDistribution,
      cfg,
      counter,
      courtyardHint: hint,
    };
  };
  // Dok. 126: echte Staffelgeschosse der Anordnung. Dafür wird sie probeweise zusammengesetzt, alle Gebäude in derselben Reihenfolge wie
  // beim Zusammenbau (gemeinsamer Wohnungszähler). Ergebnis: je Abschnitt die Form des Staffelgeschosses zu einer Staffel (Kern an der
  // Fassade bündig, Giebel neben dem Kern, Ecken, Knoten – dieselben Regeln wie in 3D und im Grundriss) und die Seiten, an denen
  // nichts zurückspringt.
  const probeCoreSides =
    rules.enabled && autoStaffelOn(inputs) && !inputs.accentFloors
      ? (l: ScoredLayout): { blocked: Map<string, Set<Compass>>; shape: NonNullable<ScoredLayout['staffelShape']> } => {
          const tw = toWorldFn(frame);
          const toLocal = (p: V): V => rotate(sub(p, frame.position), -frame.rotation);
          const step = staffelStep(inputs, rules);
          const rot = inputs.frameRotation ?? 0;
          const hint = tw(centroid(genZone));
          const counter = emptyCounter();
          const level = plasticityOf(inputs.plasticity);
          const asm = l.buildings.map((_, i) => assembleBuilding(specOf(l, i, l.blockFloors?.[i] ?? l.buildings[i].blocks.map(() => l.floors[i]), counter, level, `kernprobe-${i}`, tw, hint)).building);
          const memo = new Map<string, V[][] | null>();
          const shape = (i: number, k: number, cut: StaffelCut): V[][] | null => {
            const key = `${i}:${k}:${cut.depth}:${[...cut.sides].sort().join('')}`;
            if (memo.has(key)) return memo.get(key)!;
            const b = asm[i];
            let out: V[][] | null = null;
            if (b && b.detailing.type === 'detailed' && b.detailing.blocks[k] && b.detailing.blocks[k].numberOfFloors >= 2) {
              const probe = { ...b, properties: { ...(b.properties ?? {}), stack: [{ type: 'staffel', floors: 1, depth: cut.depth, sides: [...cut.sides], blocks: [k] }] } } as Building;
              const sp = stackParts(probe);
              const w = (p: V) => add(b.transformation.position, rotate(p, b.transformation.rotation ?? 0));
              const ups = (sp?.parts ?? []).filter((p) => p.blockIndex === k && p.modified).map((p) => ensureCCW(p.polygon.map((v) => toLocal(w(v)))));
              const area = ups.reduce((a0, q) => a0 + polygonArea(q), 0);
              const longest = Math.max(0, ...ups.flatMap((q) => q.map((v, e) => dist(v, q[(e + 1) % q.length]))));
              out = ups.length && longest > 0 && area / longest >= STAFFEL_MIN_DEPTH - 1e-6 ? ups : null;
            }
            memo.set(key, out);
            return out;
          };
          // Seiten, an denen eine Staffel nichts zurücknimmt (ganz bündig: Knoten, kurzer Giebel am Kern)
          const blocked = new Map<string, Set<Compass>>();
          l.buildings.forEach((bl, i) => bl.blocks.forEach((seg, k) => {
            const b = asm[i];
            if (b.detailing.type !== 'detailed') return;
            const full = polygonArea(blockOutline(b.detailing.blocks[k]!, b.footprint.type === 'polyline' ? b.footprint.width : bl.width));
            const sides = new Set<Compass>(mitredParts(seg.centerline, false, seg.widths?.length ? seg.widths : bl.width).flatMap((p) => p.quad.map((a, e) => edgeCompass(a, p.quad[(e + 1) % p.quad.length], rot))));
            for (const x of sides) {
              const up = shape(i, k, { depth: step, sides: [x], f: 2 });
              const kept = up ? up.reduce((a0, q) => a0 + polygonArea(q), 0) : full;
              if (full - kept < 1) (blocked.get(`${i}:${k}`) ?? blocked.set(`${i}:${k}`, new Set()).get(`${i}:${k}`)!).add(x);
            }
          }));
          return { blocked, shape };
        }
      : undefined;
  const choose = (shapes: Set<Shape>, noneFlag: boolean): ScoredLayout | null | 'empty' => {
    if (traceSink) traceSink = { pool: [], ranked: [] };
    if (!rules.enabled) {
      const ls = generateCandidates(genZone, { inputs, cfg, allowed: shapes, depth, point, obstacles, north, variants: variation > 0 && inputs.openings !== false, rowSchemes: !noneFlag || variation > 0 });
      if (!ls.length) return 'empty';
      if (traceSink || pickFormSink) {
        const all = rankLayouts(ls, zoneArea, inputs, noneFlag);
        if (traceSink) traceSink = { pool: all.map((l) => ({ l, rem: 0, score: l.score })), ranked: all };
        const hit = pickFormSink ? all.find((l) => formKey(l) === pickFormSink) : undefined;
        if (hit) {
          pickHit = true;
          return hit;
        }
      }
      const sc = scoreLayouts(ls, zoneArea, inputs, rng, noneFlag, variation);
      // dieselbe Anordnung aus der Spur als „gewählt“ markieren (scoreLayouts legt neue Objekte an)
      if (sc && traceSink) {
        const twin = traceSink.ranked.find((l) => formKey(l) === formKey(sc) && Math.abs(l.gfa - sc.gfa) < 1);
        if (twin) traceSink.ranked = [twin, ...traceSink.ranked.filter((l) => l !== twin)];
        if (twin) chosenTwin = twin;
      }
      return sc;
    }
    return chooseWithSetbacks(genZone, zoneArea, T, inputs, rules, rng, noneFlag, (zoneIn, gaps) =>
      // own setback depth of this height cap (gable gap = 2 · depth incl. the full roof) as distance to the neighbours
      generateCandidates(zoneIn, { inputs, cfg, allowed: shapes, depth, point, gaps, obstacles, north, variants: variation > 0 && inputs.openings !== false, rowSchemes: !noneFlag || variation > 0 }),
      align,
      variation,
      existing,
      probeCoreSides,
    );
  };
  let chosenTwin: ScoredLayout | null = null;
  let none = noneSelected;
  const fromEnsemble = ensembleVariantPick ? ensembleLayout(ensembleVariantPick, cfg, inputs, north, depth.slab) : null;
  ensembleComplex.clear();
  fromEnsemble?.groups.forEach((g, i) => g >= 0 && ensembleComplex.set(String(i), `ensemble-${g}`));
  // an den Kopf stoßende Häuser (und ihre Gruppe) gehören zum Komplex des Kopfs
  const headGroups = new Set(ensembleHead ? [...ensembleHead.touch].map((i) => fromEnsemble?.groups[i] ?? -1).filter((g) => g >= 0) : []);
  const toHead = (i: number) => !!ensembleHead && (ensembleHead.touch.has(i) || headGroups.has(fromEnsemble?.groups[i] ?? -1));
  if (ensembleHead && fromEnsemble) fromEnsemble.layout.buildings.forEach((_, i) => toHead(i) && ensembleComplex.set(String(i), ensembleHead!.id));
  let picked = fromEnsemble ? fromEnsemble.layout : choose(allowed, noneSelected);
  if (picked === 'empty' && !noneSelected) {
    const all = new Set<Shape>(['point', 'slab', 'L', 'U', 'O']);
    picked = choose(all, true);
    none = true;
    if (picked !== 'empty') messages.push({ message: 'The selected typologies do not fit this zone; other typologies were used.' });
  }
  if (picked === 'empty') return tooSmall();
  const best = picked;
  if (!best) return { objects: [], messages: [{ message: 'The max. building height does not allow any floor.' }], ok: false };
  if (traceSink && traceOut) traceOut.push(traceOf(traceSink, chosenTwin ?? best, frame, inputs, zoneArea));
  // per-section storeys: the storeys found per section, staggered after the neighbouring buildings' heights
  let blockFloors: number[][] = best.buildings.map((b, i) => b.blocks.map((_, k) => best.blockFloors?.[i]?.[k] ?? best.floors[i]));
  const preStagger = blockFloors.map((r) => [...r]);
  const staggered = inputs.contextHeights !== false && heightRefs.length > 0 && staggerHeights(best, blockFloors, heightRefs, inputs);
  // Staffel ohne Mehrfläche (Staging-Test 28.11.2026, Leipziger Str. 1: GFZ 3,08 verlangt, 3,56 erzeugt): die Staffel hebt Abschnitte neben
  // hohen Nachbarn an, die neben niedrigen bleiben aber an der Mindestgeschosszahl hängen – netto kamen 13 % BGF dazu. Die angehobenen
  // Abschnitte geben deshalb so viele Geschosse zurück, bis die BGF höchstens 3 % über dem Ziel (oder dem Stand vor der Staffel) liegt.
  if (staggered) {
    const fl = (f: number[][]) => f.reduce((s0, r, i) => s0 + r.reduce((t, x, k) => t + x * sectionAreaOf(best.buildings[i], k), 0), 0);
    const cap = Math.max(1.03 * T, fl(preStagger));
    for (let guard = 0; guard < 200 && fl(blockFloors) > cap + 1e-6; guard++) {
      let pick: [number, number] | null = null;
      let rise = 0;
      blockFloors.forEach((r, i) =>
        r.forEach((f, k) => {
          const up = f - preStagger[i][k];
          if (up > rise || (up === rise && up > 0 && pick && f > blockFloors[pick[0]][pick[1]])) {
            rise = up;
            pick = [i, k];
          }
        }),
      );
      if (!pick) break;
      blockFloors[pick[0]][pick[1]]--;
    }
  }
  // gemeldet wird die Staffel nur, wenn nach der Rücknahme noch Abschnitte anders hoch sind als gesucht
  const staggerKept = staggered && blockFloors.some((r, i) => r.some((f, k) => f !== preStagger[i][k]));
  // Höhenverlauf (Dok. 66 P4): nach der Staffel zu den Nachbarn, vor dem Hochpunkt
  const gradient = resolveGradient(inputs, variation, gradRng);
  const gradFloors = gradient
    ? gradientHeights(best, blockFloors, gradient.strength, rotate({ x: Math.sin((gradient.deg * Math.PI) / 180), y: Math.cos((gradient.deg * Math.PI) / 180) }, -frame.rotation), inputs, T)
    : null;
  let gradientApplied = false;
  let enforcedRemaining = 0;
  // ohne Abstandsflächen gilt dieselbe Regel wie mit ihnen: der Verlauf darf das Ziel nicht schlechter treffen (Ziel-GFZ hat
  // Vorrang, 20.11.2026; Review 21.11.2026: Rechteck 45 × 30 lag mit Verlauf 8 % über dem Ziel)
  const gfaOf = (fls: number[][]) => fls.reduce((s0, fl, i) => s0 + fl.reduce((t, f, k) => t + f * sectionAreaOf(best.buildings[i], k), 0), 0);
  const gradOk = (g: number, p0: number) => (g >= 0.95 * T && g <= 1.05 * T) || Math.abs(g - T) <= Math.abs(p0 - T) + 1e-6;
  if (!rules.enabled && gradFloors && gradOk(gfaOf(gradFloors), gfaOf(blockFloors))) {
    blockFloors = gradFloors;
    best.blockFloors = gradFloors.map((fl) => [...fl]);
    best.floors = gradFloors.map((fl, i) => (fl.length ? Math.min(...fl) : best.floors[i]));
    best.gfa = gradFloors.reduce((s, fl, i) => s + fl.reduce((t, f, k) => t + f * sectionAreaOf(best.buildings[i], k), 0), 0);
    gradientApplied = true;
  }
  if (rules.enabled) {
    // plot = the whole zone (the cut-out neighbour areas belong to it; overlaps with them are checked via `existing`).
    // The staggered section storeys are fitted to the Abstandsflächen and topped up towards the target.
    best.blockFloors = blockFloors;
    let fixed: { remaining: number };
    if (gradFloors) {
      // Verlauf und Stand ohne Verlauf beide an die Abstandsflächen anpassen; der Verlauf bleibt nur, wenn er keine
      // zusätzlichen Verstöße erzeugt und das Ziel nicht verfehlt, wo es ohne ihn erreicht wird
      const plain: ScoredLayout = { ...best, floors: [...best.floors], blockFloors: blockFloors.map((r) => [...r]) };
      const fPlain = enforceSetbacks(plain, zone, inputs, rules, existing, { target: T });
      const trial: ScoredLayout = { ...best, floors: [...best.floors], blockFloors: gradFloors.map((r) => [...r]) };
      const fTrial = enforceSetbacks(trial, zone, inputs, rules, existing, { target: T });
      gradientApplied = fTrial.remaining <= fPlain.remaining && !(trial.gfa < 0.95 * T && plain.gfa >= 0.95 * T);
      const win = gradientApplied ? trial : plain;
      fixed = gradientApplied ? fTrial : fPlain;
      best.blockFloors = win.blockFloors;
      best.blockStaffel = win.blockStaffel;
      best.floors = win.floors;
      best.gfa = win.gfa;
    } else fixed = enforceSetbacks(best, zone, inputs, rules, existing, { target: T });
    blockFloors = (best.blockFloors ?? blockFloors).map((fl) => [...fl]);
    enforcedRemaining = fixed.remaining;
    if (fixed.remaining > 0) messages.push({ message: `Abstandsflächen: ${fixed.remaining} wall(s) still violate the setback rules.` });
    if (best.gfa < T * 0.95) {
      // name the real cause: the same typologies and storeys without the Abstandsflächen. If they miss the target as
      // well (e.g. point houses with a fixed storey count), the setback rules are not what blocks the zone.
      const shapes = none ? new Set<Shape>(['point', 'slab', 'L', 'U', 'O']) : allowed;
      const freeLs = generateCandidates(genZone, { inputs, cfg, allowed: shapes, depth, point, obstacles, north, rowSchemes: !none || variation > 0 });
      const free = freeLs.length ? scoreLayouts(freeLs, zoneArea, inputs, rng, none, 0) : null;
      if (free && free.gfa < T * 0.95)
        messages.push({
          message: `The target FAR cannot be reached with the selected typologies and storeys on this zone: about ${(Math.max(free.gfa, best.gfa) / zoneArea).toFixed(2)} without Abstandsflächen, ${(best.gfa / zoneArea).toFixed(2)} with them.`,
        });
      else messages.push({ message: `Abstandsflächen (${rules.factor} H, min. ${rules.minDepth} m) limit position and height of the buildings; the target FAR is not reached.` });
    }
  }

  const toWorld = toWorldFn(frame);
  const courtyardHint = toWorld(centroid(genZone));
  const ids = best.buildings.map(() => rng.uuid());
  if (fromEnsemble) {
    // Komplex = Kennung des ersten Hauses der Gruppe (wie die Teile einer Zerlegung, complexId)
    const firstOf = new Map<number, string>();
    fromEnsemble.groups.forEach((g, i) => { if (g >= 0 && !firstOf.has(g)) firstOf.set(g, ids[i]); });
    fromEnsemble.groups.forEach((g, i) => g >= 0 && ensembleComplex.set(ids[i], firstOf.get(g)!));
    fromEnsemble.groups.forEach((g, i) => g >= 0 && ensembleComplex.set(String(i), firstOf.get(g)!));
    fromEnsemble.layout.buildings.forEach((_, i) => {
      if (!toHead(i)) return;
      ensembleComplex.set(ids[i], ensembleHead!.id);
      ensembleComplex.set(String(i), ensembleHead!.id);
    });
  }
  // height accent (Hochpunkt): per click with probability = strength; without variation only from strength 0.5 on
  const strength = Math.max(0, Math.min(1, inputs.heightAccent ?? 0));
  const explicitAccent = !!(inputs.accentFloors || inputs.accentDirection || inputs.accentPoint);
  /** Lage des Hochpunkts vorgegeben (Richtung bzw. Zielpunkt): nur die bestplatzierten Abschnitte, ohne Zufall */
  const aimed = !!(inputs.accentDirection || inputs.accentPoint);
  const aimLocal = inputs.accentPoint ? rotate(sub(inputs.accentPoint, frame.position), -frame.rotation) : undefined;
  const wantAccent = explicitAccent || (strength > 0 && (variation > 0 ? rng.next() < strength : strength >= 0.5));
  const accents: { i: number; k: number }[] = [];
  const plotW = { polygon: zone.map(toWorld), streets: rules.streets?.map((s) => ({ a: toWorld(s.a), b: toWorld(s.b), half: s.half })) };
  const existingW = existing.map((e) => ({ id: e.id, parts: e.parts.map((p) => ({ ...p, quad: p.quad.map(toWorld) })) }));
  // quick Abstandsflächen check of the current section storeys (volumes only, no floor plans)
  const quickViolations = () =>
    checkSetbacks(
      best.buildings
        .map((b, i) =>
          buildingSolid({
            id: String(i),
            type: 'building',
            footprint: { type: 'polyline', points: b.points.map(toWorld), width: b.width, alignment: 'center' },
            detailing: {
              type: 'detailed',
              facadeAlignment: 'left',
              blocks: b.blocks.map((bl, k) => ({
                centerline: bl.centerline.map(toWorld),
                typologyId: 'x',
                variantId: '1',
                numberOfFloors: blockFloors[i][k],
                floorsBelowLevelZero: 0,
                firstFloorHeight: inputs.firstFloorHeight,
                floorHeight: inputs.floorHeight,
                isFlipped: false,
                isMirrored: false,
                zOffset: 0,
                floorFunctionIds: [],
                roof: inputs.roof ?? { type: 'flat' },
              })),
            },
            transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
            properties: { isLocked: false, isVisible: true },
          } as Building),
        )
        .filter((x): x is SetbackBuilding => !!x)
        .map((x) => (withGroup(inputs, x))),
      plotW,
      rules,
      0.5,
      existingW,
    ).violations;
  if (wantAccent) {
    // try the best-ranked places (in random order among the top ones per click); per place the highest storey count
    // whose Abstandsflächen still fit – the highest feasible high point wins
    const cands = accentHeights(best, blockFloors, inputs, genZone, rules.streets, heightRefs, frame.rotation, aimLocal);
    const top = aimed ? cands.slice(0, 3) : cands.filter((c) => c.s >= (cands[0]?.s ?? 0) - 1.5).slice(0, 5);
    if (variation > 0 && !aimed) for (let a = top.length - 1; a > 0; a--) {
      const b = rng.int(a + 1);
      [top[a], top[b]] = [top[b], top[a]];
    }
    const base0 = rules.enabled ? quickViolations() : 0;
    let found: { i: number; k: number; f: number; floors?: number[][]; staffel?: ScoredLayout['blockStaffel'] } | null = null;
    // explicit storey count (user/agent): the Abstandsflächen are no exclusion criterion – the best-placed section gets
    // exactly these storeys (only the max. height limits it); violations are reported afterwards (deviation possible)
    if (inputs.accentFloors && top.length) found = { i: top[0].i, k: top[0].k, f: top[0].to };
    // With Abstandsflächen the high point may make the sections around it give way (20.11.2026): it is set, the
    // sections whose areas now collide (the wing across the courtyard) come down, and the lost floor area is put back
    // on the sections that still have room. Before, the high point was only taken where nothing else had to change –
    // in dense layouts practically never, so the slider did nothing. It may cost 2 % (weak) to 6 % (strong) of the
    // floor area.
    const gfa0 = blockFloors.reduce((s0, fl, i) => s0 + fl.reduce((t, f, k) => t + f * sectionAreaOf(best.buildings[i], k), 0), 0);
    const redistribute = (c: { i: number; k: number }, f: number): { floors: number[][]; staffel: ScoredLayout["blockStaffel"] } | null => {
      const trial: ScoredLayout = { ...best, floors: [...best.floors], blockFloors: blockFloors.map((r) => [...r]) };
      trial.blockFloors![c.i][c.k] = f;
      const res = enforceSetbacks(trial, zone, inputs, rules, existing, { target: gfa0, fixed: [[c.i, c.k]] });
      if (res.remaining > enforcedRemaining || trial.gfa < (1 - (0.02 + 0.04 * strength)) * gfa0) return null;
      return { floors: trial.blockFloors!, staffel: trial.blockStaffel };
    };
    // the best-placed sections first; with Abstandsflächen then the remaining ones in the order of their rank, until
    // one can take the high point (on narrow streets half the street width caps the wall height – the well-placed
    // corner often cannot rise, a section on the wider street can)
    const order = rules.enabled && !aimed ? [...top, ...cands.filter((c) => !top.includes(c)).slice(0, 10)] : top;
    for (const c of found ? [] : order) {
      const keep = blockFloors[c.i][c.k];
      let f = c.to;
      let floors: number[][] | undefined;
      let staffel: ScoredLayout['blockStaffel'];
      for (; f > keep + 1; f--) {
        if (!rules.enabled) break;
        blockFloors[c.i][c.k] = f;
        const plain = quickViolations() <= base0;
        blockFloors[c.i][c.k] = keep;
        if (plain) break;
        const r = redistribute(c, f);
        if (r) {
          floors = r.floors;
          staffel = r.staffel;
          break;
        }
      }
      if (f > keep + 1 && (!found || f > found.f)) found = { i: c.i, k: c.k, f, floors, staffel };
      if (found && found.f >= c.to && variation > 0) break;
      if (found && aimed) break; // the requested direction: the best-placed feasible section
      if (found && !top.includes(c)) break; // beyond the best-placed ones: the first that works
    }
    if (found) {
      if (found.floors) {
        found.floors.forEach((fl, i) => fl.forEach((f, k) => (blockFloors[i][k] = f)));
        // die Staffeln, mit denen die Abschnitte um den Hochpunkt ihre Geschosse behalten (Dok. 126)
        best.blockStaffel = found.staffel;
        best.floors = blockFloors.map((fl, i) => (fl.length ? Math.min(...fl) : best.floors[i]));
      }
      blockFloors[found.i][found.k] = found.f;
      accents.push({ i: found.i, k: found.k });
    }
    else if (explicitAccent) messages.push({ message: 'No section could take the high point without breaking the Abstandsflächen; the buildings keep their storeys.' });
  }
  const sectionArea = (i: number, k: number) => polylineLength(best.buildings[i].blocks[k].centerline) * best.buildings[i].width;
  const gfaNow = () => blockFloors.reduce((s, fl, i) => s + fl.reduce((t, f, k) => t + f * sectionArea(i, k), 0), 0);
  // floor area before the high point: with Abstandsflächen the fitted section storeys, else the building storeys
  const gfaBefore = rules.enabled || gradientApplied ? best.gfa : best.buildings.reduce((s, b, i) => s + b.blocks.reduce((t, _, k) => t + best.floors[i] * sectionArea(i, k), 0), 0);
  const plast = plasticityOf(inputs.plasticity);
  /** Dok. 126: Staffeln des Generators als Stapel-Operationen (je Abschnitt), solange der Abschnitt ihre Geschosszahl hat */
  const withStaffel = (i: number, a: AssembledBuilding): AssembledBuilding => {
    const ops = autoStaffelOn(inputs) ? staffelOps(best.blockStaffel?.[i], blockFloors[i]) : [];
    if (!ops.length) return a;
    a.building.properties = { ...(a.building.properties ?? {}), stack: ops } as typeof a.building.properties;
    return a;
  };
  const assembleAll = (level: Plasticity = plast, only?: ReadonlySet<number>): AssembledBuilding[] => {
    const counter = emptyCounter();
    // Nutzungsmix (Dok. 125 Stufe 4): je Haus eine Nutzung nach Mix und Straßenlage, aus den Geschossen dieses Stands
    // je Abschnitt (eigener Kern): ein großer Block allein träfe den Mix sonst nur ganz oder gar nicht; Wechsel zwischen Nachbarn kosten
    const units: { i: number; k: number }[] = best.buildings.flatMap((b, i) => b.blocks.map((_, k) => ({ i, k })));
    const links: [number, number][] = [];
    units.forEach((u, j) => { if (j > 0 && units[j - 1]!.i === u.i) links.push([j - 1, j]); });
    best.buildings.forEach((b, i) => { if (b.closed && b.blocks.length > 2) links.push([units.findIndex((u) => u.i === i), units.findIndex((u) => u.i === i && u.k === b.blocks.length - 1)]); });
    // Bürohaus des Ensembles (eigene Tiefe): seine Abschnitte behalten die Büronutzung
    const fixedOf = (i: number, k: number): string | undefined => {
      const cl = best.buildings[i]!.blocks[k]!.centerline;
      const m = mul(add(cl[0]!, cl[cl.length - 1]!), 0.5);
      return ensembleVariantPick?.houses.find((h) => h.use && h.bars.some((q) => pointInPolygon(m, q)))?.use;
    };
    const unitHouse = ({ i, k }: { i: number; k: number }): MixHouse => ({ fixed: fixedOf(i, k), gfa: (blockFloors[i][k] ?? best.floors[i]) * sectionArea(i, k), exposure: streetExposure({ points: best.buildings[i].blocks[k].centerline, width: best.buildings[i].width }, rules.streets ?? []), point: best.buildings[i].shape === 'point' });
    // Anordnung „Ensemble“ (Dok. 132 §6.1): je Gebäude eine Nutzung – alle Abschnitte erben sie; vorgesetzte Häuser (Büro, Hotel …) behalten ihre
    const perBuilding = !!zoneMix && useLayoutOf(inputs) === 'ensemble';
    const buildingUse = perBuilding
      ? assignUses(
          best.buildings.map((b, i): MixHouse => {
            const hs = b.blocks.map((_, k) => unitHouse({ i, k }));
            return { fixed: hs.find((h) => h.fixed)?.fixed, gfa: hs.reduce((a, h) => a + h.gfa, 0), exposure: Math.max(0, ...hs.map((h) => h.exposure)), point: b.shape === 'point' };
          }),
          zoneMix!,
        )
      : null;
    const unitUse = zoneMix && !perBuilding ? assignUses(units.map(unitHouse), zoneMix, links) : null;
    const useAt = (i: number, k: number) => (buildingUse ? buildingUse[i] : unitUse ? unitUse[units.findIndex((u) => u.i === i && u.k === k)] : undefined);
    return best.buildings.map((_, i) => withStaffel(i, assembleBuilding(specOf(best, i, blockFloors[i], counter, (only ? only.has(i) : true) ? level : 'off', ids[i], toWorld, courtyardHint, (k) => useAt(i, k)))));
  };
  let assembled = assembleAll();
  if (plast !== 'off' && rules.enabled) {
    // Sprünge dürfen keine neuen Abstandsflächen-Verstöße erzeugen: Gebäude, die mit Sprüngen schlechter dastehen, bleiben glatt
    const violations = (as: AssembledBuilding[]) => {
      const r = checkSetbacks(as.map((a) => buildingSolid(a.building)!).filter(Boolean), plotW, rules, 0.5, existingW);
      const m = new Map<string, number>();
      for (const a of r.areas) if (!a.ok) m.set(a.buildingId, (m.get(a.buildingId) ?? 0) + 1);
      return m;
    };
    const withRelief = violations(assembled);
    const plain = assembleAll('off');
    const without = violations(plain);
    const keep = new Set(best.buildings.map((_, i) => i).filter((i) => (withRelief.get(ids[i]!) ?? 0) <= (without.get(ids[i]!) ?? 0)));
    if (keep.size < best.buildings.length) assembled = keep.size ? assembleAll(plast, keep) : plain;
  }
  if (rules.enabled && autoStaffelOn(inputs) && best.blockStaffel && !inputs.accentFloors) {
    // Dok. 126: echte Gebäude. Erst die zusammengesetzten Gebäude kennen ihre Teilung und damit die Seiten, die im Staffelgeschoss
    // bündig bleiben (Kern an der Fassade, Giebel am Kern, Ecken und Knoten). Halten sie die Abstandsflächen nicht, werden die Staffeln
    // auf solchen Seiten und die Staffeln der Abschnitte mit verletzten Wänden gesperrt und die Abschnitte mit diesem Wissen noch
    // einmal angepasst – andere Seite, ein Geschoss weniger oder Aufstocken anderswo –, statt samt Geschoss gestrichen und die Zone
    // ein zweites Mal gerechnet zu werden. Eine Staffel neben der bündigen Kernseite reicht oft trotzdem: dann bleibt sie.
    const step = staffelStep(inputs, rules);
    const blocked = new Map<string, Set<Compass>>(best.staffelBlocked ? [...best.staffelBlocked].map(([k, v]) => [k, new Set(v)]) : []);
    const block = (i: number, k: number, xs: Iterable<Compass>) => {
      const key = `${i}:${k}`;
      const set = blocked.get(key) ?? new Set<Compass>();
      for (const x of xs) set.add(x);
      blocked.set(key, set);
    };
    const live = (i: number, k: number) => {
      const c = best.blockStaffel?.[i]?.[k];
      return !!c && c.f === blockFloors[i][k];
    };
    let adjusted = false;
    for (let round = 0; round < 3; round++) {
      const r = checkSetbacks(
        assembled.map((a) => buildingSolid(a.building)!).filter(Boolean).map((x) => (joinedByGarage(inputs) ? { ...x, group: 'garage' } : x)),
        plotW,
        rules,
        0.5,
        existingW,
      );
      if (r.violations <= enforcedRemaining) break;
      // Seiten, die bündig bleiben
      assembled.forEach((a, i) => {
        const d = a.building.detailing;
        if (d.type !== 'detailed') return;
        d.blocks.forEach((_, k) => {
          const fs = staffelFixedSides(a.building, k, step);
          if (fs.length) block(i, k, fs);
        });
      });
      // Abschnitte mit Staffel, deren echte Wände verletzen: ihre Staffelseiten tragen nicht
      const bad = r.areas.filter((a) => !a.ok);
      best.buildings.forEach((_, i) => {
        const mine = bad.filter((a) => a.buildingId === ids[i]);
        if (!mine.length) return;
        // eine verletzte Wand ohne eigene Staffel (z. B. am Knoten) sieht die Staffel der Nachbarabschnitte
        for (const k of sectionsOfWalls(assembled[i].building, mine))
          for (const j of live(i, k) ? [k] : [k - 1, k + 1]) if (j >= 0 && live(i, j)) block(i, j, best.blockStaffel![i][j]!.sides);
      });
      const drop = (i: number, k: number) => live(i, k) && best.blockStaffel![i][k]!.sides.some((x) => blocked.get(`${i}:${k}`)?.has(x));
      if (!best.blockStaffel!.some((row, i) => row.some((_, k) => drop(i, k)))) break;
      const trial: ScoredLayout = {
        ...best,
        floors: [...best.floors],
        blockFloors: blockFloors.map((row) => [...row]),
        blockStaffel: best.blockStaffel!.map((row, i) => row.map((c, k) => (drop(i, k) ? null : c))),
      };
      STAFFEL_STATS.corePass++;
      const res = enforceSetbacks(trial, zone, inputs, rules, existing, { target: T, blockedSides: blocked, fixed: accents.map((a) => [a.i, a.k] as [number, number]) });
      adjusted = true;
      if (res.remaining > enforcedRemaining) break;
      blockFloors = trial.blockFloors!.map((row) => [...row]);
      best.blockFloors = trial.blockFloors;
      best.floors = trial.floors;
      best.blockStaffel = trial.blockStaffel;
      best.gfa = trial.gfa;
      assembled = assembleAll();
    }
    // die Anordnung wurde mit Staffeln gewählt, die so nicht tragen: ohne Staffel gerechnet kann eine andere besser sein (Vergleich in
    // generateZone) – nicht nötig, wenn das Ziel trotzdem auf 5 % erreicht ist
    if (side && adjusted && best.gfa < 0.95 * T) {
      side.staffelReverted = true;
      side.staffelT = T;
    }
  }
  if ((staggered || accents.length || gradientApplied) && rules.enabled) {
    // staggered sections may be taller than the checked layout: re-check the Abstandsflächen with the real section
    // heights and lower the raised sections of violating buildings until the result is not worse than before
    const check = () =>
      checkSetbacks(
        assembled
          .map((a) => buildingSolid(a.building)!)
          .filter(Boolean)
          .map((x) => (withGroup(inputs, x))),
        plotW,
        rules,
        0.5,
        existingW,
      );
    const base = enforcedRemaining;
    for (let iter = 0; iter < 40; iter++) {
      const c = check();
      if (c.violations <= base) break;
      const bad = new Set(c.areas.filter((a) => !a.ok).map((a) => a.buildingId));
      let changed = false;
      best.buildings.forEach((_, i) => {
        if (!bad.has(ids[i])) return;
        const fl = blockFloors[i];
        let k = -1;
        for (let j = 0; j < fl.length; j++) {
          if (inputs.accentFloors && accents.some((a) => a.i === i && a.k === j)) continue; // explicit high point stays
          if (fl[j] > best.floors[i] && (k < 0 || fl[j] > fl[k])) k = j;
        }
        if (k >= 0) {
          fl[k]--;
          changed = true;
        }
      });
      if (!changed) break;
      assembled = assembleAll();
    }
  }
  if (accents.length && inputs.accentFloors) {
    // explicit high point: the other sections keep their storeys
    if (accents.some((a) => blockFloors[a.i][a.k] !== Math.round(inputs.accentFloors!)))
      messages.push({ message: `High point with ${Math.max(...accents.map((a) => blockFloors[a.i][a.k]))} storeys instead of ${Math.round(inputs.accentFloors)} – limited by the max. height.` });
    else messages.push({ message: `High point with ${Math.round(inputs.accentFloors)} storeys.` });
    assembled = assembleAll();
    if (rules.enabled) {
      const over = checkSetbacks(
        assembled
          .map((a) => buildingSolid(a.building)!)
          .filter(Boolean)
          .map((x) => (withGroup(inputs, x))),
        plotW,
        rules,
        0.5,
        existingW,
      ).violations - enforcedRemaining;
      if (over > 0)
        messages.push({
          message: `The high point exceeds the Abstandsflächen (${over} violation${over === 1 ? '' : 's'}) – not an exclusion criterion: a deviation (Abweichung, § 67 BauO) can be applied for; check_setbacks shows the details.`,
        });
    }
  } else if (accents.length) {
    // keep the floor area: lower the other sections (tallest first, not below the min. storeys) by the surplus over
    // the previous floor area – or over the target, if the high point helps to reach it
    const { lo } = floorBounds(inputs);
    const allowed = Math.max(gfaBefore, Math.min(T, gfaNow()));
    const isAccent = (i: number, k: number) => accents.some((a) => a.i === i && a.k === k);
    for (let guard = 0; guard < 400 && gfaNow() > allowed + 1; guard++) {
      let bi = -1;
      let bk = -1;
      blockFloors.forEach((fl, i) =>
        fl.forEach((f, k) => {
          if (isAccent(i, k) || f <= lo) return;
          if (bi < 0 || f > blockFloors[bi][bk] || (f === blockFloors[bi][bk] && sectionArea(i, k) < sectionArea(bi, bk))) {
            bi = i;
            bk = k;
          }
        }),
      );
      if (bi < 0) break;
      // stop before overshooting below the target by more than half a section storey
      if (gfaNow() - sectionArea(bi, bk) < allowed - sectionArea(bi, bk) / 2) break;
      blockFloors[bi][bk]--;
    }
    // the others are already at the min. storeys: lower the high point itself until the surplus is ≤ 8 %
    for (const a of accents) {
      const others0 = blockFloors.flatMap((fl, i) => fl.filter((_, k) => !isAccent(i, k)));
      while (gfaNow() > allowed * 1.08 && blockFloors[a.i][a.k] > Math.max(0, ...others0) + 1) blockFloors[a.i][a.k]--;
    }
    const top = accents.map((a) => blockFloors[a.i][a.k]);
    const others = blockFloors.flatMap((fl, i) => fl.filter((_, k) => !isAccent(i, k)));
    if (top.some((t) => t > Math.max(0, ...others))) {
      assembled = assembleAll();
      messages.push({ message: `High point with ${Math.max(...top)} storeys; the other sections were lowered to keep the floor area.` });
    }
  }
  if (accents.length && inputs.accentShape === 'point') {
    // high point as a point house: the raised section becomes a free-standing rectangular tower with an inner
    // core, deepened towards the courtyard where the Abstandsflächen allow it; the rest of the block keeps its sections
    const violations = () =>
      rules.enabled
        ? checkSetbacks(
            mergeComplexes(assembled.map((a) => buildingSolid(a.building)!).filter(Boolean)).map((x) => (withGroup(inputs, x))),
            plotW,
            rules,
            0.5,
            existingW,
          ).violations
        : 0;
    for (const a of [...accents].sort((x, y) => y.i - x.i)) {
      const before = assembled;
      const v0 = violations();
      let done = false;
      // Hochhaus (oberstes Geschoss über 22 m): der Turm wird bis 24 m tief – das Hochhaus-Punkthaus braucht um den Kern Bänder von
      // 5,5 m und Wohnungsfelder von 4,9 m, 20 m tief findet der Grundrissgenerator keinen Hochhauskern (Nutzer 28.11.2026)
      const blk = (before[a.i].building.detailing as { blocks?: { numberOfFloors?: number; firstFloorHeight?: number; floorHeight?: number }[] }).blocks?.[a.k];
      const fl = blk?.numberOfFloors ?? 0;
      const highRise = fl > 1 && (blk?.firstFloorHeight ?? 3) + (fl - 2) * (blk?.floorHeight ?? 3) > 22;
      for (const extend of [undefined, 4, 0] as (number | undefined)[]) {
        try {
          const r = sectionToTower(before[a.i].building, a.k, { newId: () => rng.uuid(), extend, ...(highRise ? { maxDepth: 24 } : {}) });
          assembled = [...before.slice(0, a.i), ...r.buildings, ...before.slice(a.i + 1)];
          if (violations() <= v0) {
            messages.push({ message: `High point as a point house (${r.tower.building.detailing.type === 'detailed' ? (r.tower.building.footprint as { width: number }).width.toFixed(0) : '–'} m deep, inner core).` });
            done = true;
            break;
          }
        } catch {
          /* keep the section */
        }
      }
      if (!done) {
        assembled = before;
        messages.push({ message: 'The high point could not become a point house without breaking the Abstandsflächen; it stays a section of the block.' });
      }
    }
  }
  if (rules.enabled && autoStaffelOn(inputs) && best.blockStaffel && !inputs.accentFloors) {
    // Dok. 126: Prüfung mit den echten Gebäuden – dort bleibt die Seite mit dem Treppenkern bündig (Nutzerregel 13.12.2026) und am
    // kurzen Giebel bleibt die Endwohnung stehen. Hält eine Staffel deshalb nicht, was der Prüfkörper versprach, fällt ihr Geschoss
    // weg wie ohne Staffel.
    const real = () =>
      checkSetbacks(
        assembled.map((a) => buildingSolid(a.building)!).filter(Boolean).map((x) => (joinedByGarage(inputs) ? { ...x, group: 'garage' } : x)),
        plotW,
        rules,
        0.5,
        existingW,
      );
    for (let iter = 0; iter < 20; iter++) {
      const r = real();
      if (r.violations <= enforcedRemaining) break;
      const badAreas = r.areas.filter((a) => !a.ok);
      let changed = false;
      best.buildings.forEach((_, i) => {
        const mine = badAreas.filter((a) => a.buildingId === ids[i]);
        if (!mine.length) return;
        const live = (k: number) => { const c = best.blockStaffel?.[i]?.[k]; return !!c && c.f === blockFloors[i][k]; };
        let ks = sectionsOfWalls(assembled[i].building, mine).filter(live);
        // keine Staffel unter den verletzenden Abschnitten erkannt: alle Staffeln des Gebäudes zurücknehmen
        if (!ks.length) ks = (best.blockStaffel?.[i] ?? []).map((_, k) => k).filter(live);
        for (const k of ks) {
          best.blockStaffel![i][k] = null;
          blockFloors[i][k] = Math.max(1, blockFloors[i][k] - 1);
          changed = true;
          if (side) {
            side.staffelReverted = true;
            side.staffelT = T;
          }
        }
      });
      if (!changed) break;
      assembled = assembleAll();
    }
  }
  if (autoStaffelOn(inputs) && assembled.some((a) => stackOps(a.building).some((o) => o.type === 'staffel' && !!o.blocks)))
    messages.push({ message: 'Some sections step back on their top storey (Staffelgeschoss) instead of losing it to the Abstandsflächen.' });
  if (autoStaffelOn(inputs) && best.staffelStreet?.size && best.blockStaffel?.some((r, i) => r.some((c, k) => !!c && best.staffelStreet!.has(`${i}:${k}`))))
    messages.push({ message: 'Where a setback area reached past the street middle, the top storey steps back there (Staffelgeschoss).' });
  if (staggerKept) messages.push({ message: 'Section heights were staggered after the neighbouring buildings.' });
  // Anbau an Brandwände (Dok. 121 K1): melden, wenn ein Gebäude wirklich an einer Anbaukante steht (Wand eines Teils darauf)
  if (rules.boundaryEdges?.length && best.buildings.some((b) => b.parts.some((pt) => pt.quad.some((u, k) => edgeListed(u, pt.quad[(k + 1) % pt.quad.length], rules.boundaryEdges!, 0.35)))))
    messages.push({ message: "Buildings join the neighbours' fire walls on the plot boundary." });
  {
    // high-rise limit (SächsBO § 2 (4) Nr. 1): flag sections whose top floor level exceeds 22 m
    const maxN = Math.max(0, ...blockFloors.flat());
    if (topFloorLevel(maxN, inputs.firstFloorHeight, inputs.floorHeight) > HIGH_RISE_LEVEL)
      messages.push({
        message: `High-rise: sections with ${maxN} storeys have their top floor level above 22 m – high-rise rules apply (e.g. a second structural escape route).`,
      });
  }
  const objects: PlotraObject[] = assembled.map((a) => a.building);

  // parking: demand = units × parking ratio (planZoneParking)
  const blocked = planZoneParking({
    zone, zoneArea, frame, toWorld, inputs, global, rules, rng, objects, messages,
    buildings: [...assembled.map((a) => a.building), ...(headExtra?.buildings ?? [])],
    partQuads: [...best.buildings.flatMap((b) => b.parts.map((p) => p.quad)), ...(headExtra?.quads ?? [])],
    unitAreas: [...assembled.flatMap((a) => unitAreasOf(a)), ...(headExtra?.unitAreas ?? [])],
    keepFree: treeObstacles,
    // der Kopf ist schon in partQuads (wie ein geplantes Gebäude), nicht noch einmal als Bestand
    standing: existing.filter((e) => !headExtra || !e.id.startsWith('kopf-')).flatMap((e) => e.parts.map((p) => p.quad)).filter((q) => insideOverlap(zone, q) > 0),
  });
  // trees
  const footprint = best.buildings.reduce((s, b) => s + b.perFloor, 0) + (headExtra?.quads ?? []).reduce((s, q) => s + polygonArea(q), 0);
  const free = zoneArea - footprint;
  const count = Math.max(0, Math.floor(free / PLAN.treeAreaPerTree));
  for (const p of placeTrees(zone, best.buildings, [...blocked, ...(headExtra?.quads ?? [])], count, rng)) {
    const t: Tree = {
      id: rng.uuid(),
      type: 'tree',
      transformation: { position: roundPt(toWorld(p), 3), rotation: 0 },
      properties: { isLocked: false, isVisible: true },
    };
    objects.push(t);
  }
  return { objects, messages, ok: true };
}

/** Auftrag „Tiefgarage planen“ – reine Daten (Zonenrahmen, Umriss, Bedarf); gebaut in planZoneParking, ausgeführt in finishGarage */
export interface GarageJob {
  /** Zone im Zonenrahmen (ohne Schutzbereiche von Bäumen am Rand) */
  zone: V[];
  frame: ZoneFrame;
  /** Grundrisse der Gebäudeteile (Zonenrahmen) */
  partQuads: V[][];
  streets: [V, V, number][];
  required: number;
  /** davon Richtwert der Nicht-Wohnnutzungen (Dok. 121) */
  usesSpots?: number;
  /** schon gedeckt (Oberflächenstellplätze) */
  provided: number;
  maxLevels: number;
  layout: { spotAngle: number; spotWidth: number; spotDepth: number; aisleWidth: number; maxSpotsPerRow?: number | null };
  land: string | null;
  /** die Garage ist das erste Stellplatzobjekt der Zone (trägt Bedarf und Satzung) */
  first: boolean;
  demand?: ReturnType<typeof parkingDemand>;
  rootsInside: number;
  /** Gebäude der Zone (ihre Treppenhäuser werden Garagenkerne, ihre Keller verdrängen Plätze im 1. UG) */
  buildingIds: string[];
  seed: number;
  /** Konzept 114: Umriss und Rampe aus dem Gassennetz (planGarageNet); ohne Ergebnis die bisherige Planung */
  net?: boolean;
}

/** sammelt Garagenaufträge, solange generateOnParcel mit `deferGarage` läuft (die Engine rechnet synchron) */
let garageJobSink: GarageJob[] | null = null;

/** Tiefgarage nach dem Auftrag planen: Objekt in `objects`, Hinweise in `messages` (auch die Bilanz „x von y Plätzen“) */
function finishGarage(job: GarageJob, buildings: Building[], rng: Rng, objects: PlotraObject[], messages: ComputeMessage[], context: PlotraObject[] = buildings): void {
  const { zone, frame, required, maxLevels, demand } = job;
  const usesSpots = job.usesSpots ?? 0;
  const lp = job.layout;
  const streets = job.streets;
  const toWorld = toWorldFn(frame);
  const toLocal = (p: V): V => rotate(sub(p, frame.position), -frame.rotation);
  let provided = job.provided;
  let firstObj = job.first;
  const push = (polyLocal: V[], props: Record<string, unknown>, extra?: (rel: (p: V) => V) => Record<string, unknown>) => {
    const world = polyLocal.map(toWorld);
    const center = roundPt(centroid(world), 3);
    const rel = (p: V) => roundPt(sub(toWorld(p), center), 3);
    objects.push({
      id: rng.uuid(),
      type: 'parking',
      footprint: { type: 'polygon', polygon: world.map((p) => roundPt(sub(p, center), 3)) },
      transformation: { position: center, rotation: 0 },
      properties: { isLocked: false, isVisible: true, ...props, ...(extra ? extra(rel) : {}), ...(firstObj ? { requiredSpots: required, ...(usesSpots > 0 ? { usesSpots } : {}), ...(demand ? { demand } : {}) } : {}) } as Parking['properties'],
    } as Parking);
    firstObj = false;
  };
  const inputs = { garageLand: job.land ?? undefined };
  const c = { buildings, partQuads: job.partQuads };
  // cores of the planned buildings (staircase meshes, ground floor) in the zone frame
  const cores: V[][] = [];
  for (const b of c.buildings) {
    const d = b.detailing;
    const pos = b.transformation.position;
    // Vieleck mit Fächerteilung (basic mit fan): Mittelkern aus der Teilung (Gebäudekoordinaten relativ zur Lage)
    const fan = (d as { fan?: { core?: V[] } }).fan;
    if (d.type !== 'detailed' && fan?.core && fan.core.length >= 3) {
      cores.push(fan.core.map((p) => toLocal({ x: p.x + pos.x, y: p.y + pos.y })));
      continue;
    }
    if (d.type !== 'detailed') continue;
    for (const m of d.meshDatas ?? []) {
      if (m.properties?.type !== 'staircase') continue;
      const q = m.mesh.positions;
      if (q.length < 12) continue;
      const quad = [0, 1, 2, 3].map((k) => toLocal({ x: q[k * 3] + pos.x, y: q[k * 3 + 1] + pos.y }));
      const c = centroid(quad);
      if (!cores.some((k) => dist(centroid(k), c) < 0.5)) cores.push(quad);
    }
  }
  // sized to the demand: under the buildings, cut back if they give more than needed, beyond them (within the zone) if less
  const partQuads = c.partQuads;
  const need0 = required - provided;
  // Tiefgarage: Winkel automatisch je Abschnitt (garage.angle leer, Nutzer 02.12.2026) – der Winkel des ebenerdigen Parkens gilt hier nicht
  const sizeProps = { ...lp, ...garageSizeProps({ ...lp, garage: { land: inputs.garageLand ?? null } }), spotAngle: null, land: inputs.garageLand ?? null };
  let g: GaragePlan | null = (job.net ? planGarageNet(zone, partQuads, cores, streets, need0, maxLevels, sizeProps) : null) ?? planGarageSized(zone, partQuads, cores, streets, need0, maxLevels, sizeProps);
  const place = (g: GaragePlan) => {
    const area = polygonArea(g.polygon);
    push(
      g.polygon,
      {
        type: 'underground-parking',
        name: 'Underground garage',
        numberOfStoreys: g.levels,
        // area per spot from the planned layout → the area rule of the statistics gives the planned spots
        areaPerParkingSpot: Math.round((area / g.spotsPerLevel) * 1000) / 1000,
        ...lp,
      },
      (rel) => ({ garage: { ramp: g.ramp ? g.ramp.map(rel) : null, ...(g.bend && g.ramp ? { rampBend: g.bend.map(rel) } : {}), cores: g.cores.map((k) => k.map(rel)), spotsPerLevel: g.spotsPerLevel, maxLevels, limited: g.limited, land: inputs.garageLand ?? null, ...(g.hint ? { hint: g.hint } : {}), ...(g.hint === NET_ARRANGEMENT ? { arrangement: NET_ARRANGEMENT } : {}) } }),
    );
  };
  // Vorrang Stellplätze: verdrängt die Nebenraumzone im 1. UG so viele Plätze, dass der Bedarf auch mit allen Ebenen
  // nicht gedeckt ist, wird die Garage größer geplant (um den Fehlbetrag), solange die Zone Platz hat
  for (let tries = 0; g && tries < 3; tries++) {
    const wasFirst: boolean = firstObj;
    place(g);
    const probe = garageLevels(objects[objects.length - 1] as Parking, [...context, ...objects]);
    // mit den geplanten Ebenen gerechnet: lieber eine etwas größere Garage als ein weiteres Untergeschoss
    const got: number = probe ? probe.first.spots.length + probe.rest.spots.length * (g.levels - 1) : g.spots;
    if (got >= need0) break;
    // eine Netz-Garage (Konzept 114) wird wieder aus dem Netz größer geplant: so viele Plätze je Ebene mehr, wie nach den Nebenräumen
    // fehlen, und einer dazu (die Nebenräume verdrängen im größeren Zuschnitt meist einen Platz mehr); sonst wie bisher
    const bigger: GaragePlan | null = (g.hint === NET_ARRANGEMENT ? planGarageNet(zone, partQuads, cores, streets, g.spotsPerLevel + (need0 - got) + 1, maxLevels, sizeProps) : null) ?? planGarageSized(zone, partQuads, cores, streets, need0 + (need0 - got) + 2, maxLevels, { ...lp, ...garageSizeProps({ ...lp, garage: { land: inputs.garageLand ?? null } }), spotAngle: null, land: inputs.garageLand ?? null });
    // nur ein größerer Zuschnitt zählt: erst das ganze Grundstück im 1. UG, dann weitere Ebenen (Nutzer 20.11.2026)
    if (!bigger || polygonArea(bigger.polygon) <= polygonArea(g.polygon) + 1 || tries === 2) break;
    objects.pop();
    firstObj = wasFirst;
    g = bigger;
  }
  if (g) {
    const area = polygonArea(g.polygon);
    // the 1st basement loses the spots under the cellar zone of the buildings above (basement.ts) – counted like
    // the statistics and the UG plan; levels are added for it up to the limit, a remaining shortfall shows below
    const garageObj = objects[objects.length - 1] as Parking;
    const gl = garageLevels(garageObj, [...context, ...objects]);
    let spots = g.spots;
    if (gl) {
      const need = required - provided;
      const perLevel = gl.rest.spots.length;
      let levels = g.levels;
      while (levels < maxLevels && perLevel > 0 && gl.first.spots.length + perLevel * (levels - 1) < need) levels++;
      spots = gl.first.spots.length + perLevel * (levels - 1);
      garageObj.properties.numberOfStoreys = levels;
      if (garageObj.properties.garage) garageObj.properties.garage.limited = spots < need;
      if (gl.displaced > 0) messages.push({ message: `Parking: ${gl.displaced} spot(s) of the 1st basement give way to the cellar zone.` });
      g.limited = spots < need;
    }
    provided += spots;
    if (g.limited) messages.push({ message: `Parking: the underground garage is limited to ${maxLevels} level(s).` });
    if (!g.ramp) messages.push({ message: 'Parking: no place for the garage ramp was found; please add it manually.' });
    // dimensions against the garage regulation of the state (model regulation without one of its own)
    const gr = garageRuleOf(inputs.garageLand);
    for (const f of checkGarage(gr.geometry, { spotWidth: lp.spotWidth, spotDepth: lp.spotDepth, aisleWidth: lp.aisleWidth, spotAngle: lp.spotAngle, rampSlopePct: 100 / RAMP_SLOPE, levelAreaM2: area }, gr.rule.refs)) {
      const law = `${gr.fallback ? GARAGE_RULES.MBO!.short : gr.rule.short}${f.ref ? ` ${f.ref}` : ''}`;
      if (f.id === 'section') messages.push({ message: `Garage: a level has ${Math.round(f.value)} m², more than one fire or smoke section of ${f.required} m² (${law}).` });
      else if (f.id === 'rampSlope') messages.push({ message: `Garage: ramp slope ${Math.round(f.value * 10) / 10} % exceeds the maximum ${f.required} % (${law}).` });
      else messages.push({ message: `Garage: ${{ spotLength: 'spot length', spotWidth: 'spot width', aisleWidth: 'aisle width' }[f.id]} ${Math.round(f.value * 100) / 100} m is below the minimum ${f.required} m (${law}).` });
    }
  }
  if (job.rootsInside > 0) messages.push({ message: `Parking: the underground garage may reach under the root zone of ${job.rootsInside} protected tree(s); please check.` });
  messages.push({ message: `Parking: ${provided} of ${required} required spots provided.` });
}

/** Garagenaufträge aus generateOnParcel(`deferGarage`) ausführen; `plotraObjects`: die Objekte der Zone (Gebäude, Stellplätze) */
export function planDeferredGarage(req: { garageJobs: GarageJob[]; plotraObjects: PlotraObject[] }): ComputeResult {
  const objects: PlotraObject[] = [];
  const messages: ComputeMessage[] = [];
  for (const job of req.garageJobs ?? []) {
    const ids = new Set(job.buildingIds);
    const buildings = (req.plotraObjects ?? []).filter((o): o is Building => o.type === 'building' && ids.has(o.id));
    finishGarage(job, buildings, createRng(job.seed), objects, messages, req.plotraObjects ?? []);
  }
  return { plotraObjects: objects, messages, success: true };
}

/**
 * Stellplätze einer Zone (für alle Bauformen, auch den Solitär): Bedarf nach Ortsrecht bzw. Wohnungen × Schlüssel; geplante
 * Oberflächenstellplätze und/oder Tiefgarage nach Bedarf, sonst die Fläche nach dem Stellplatztyp. Schreibt in `objects` und
 * `messages`; gibt die Flächen zurück, auf denen keine Bäume stehen sollen.
 */
function planZoneParking(c: {
  zone: V[];
  zoneArea: number;
  frame: ZoneFrame;
  toWorld: (p: V) => V;
  inputs: GenerateOnParcelInputs;
  global: GlobalInputs;
  rules: SetbackRules;
  rng: Rng;
  objects: PlotraObject[];
  messages: ComputeMessage[];
  /** geplante Gebäude (Weltkoordinaten): Treppenhäuser für die Garagenkerne, Keller für das 1. UG */
  buildings: Building[];
  /** Grundrisse der Gebäudeteile (Zonenkoordinaten) */
  partQuads: V[][];
  /** Wohnungsflächen (je Wohnung und Geschoss) */
  unitAreas: number[];
  /** Schutzbereiche von Bestandsbäumen (Zonenkoordinaten): keine Stellplätze, keine Tiefgarage darin */
  keepFree?: V[][];
  /** stehen bleibende Bestandsgebäude (Zonenkoordinaten): oberirdische Stellplätze halten Abstand wie zu geplanten Gebäuden */
  standing?: V[][];
}): V[][] {
  const { zone: zone0, zoneArea, frame, toWorld, inputs, global, rules, rng, objects, messages } = c;
  const keepFree = c.keepFree ?? [];
  // gezeichnete Parkplätze: keine weiteren Stellplätze darauf, keine Bäume (die Tiefgarage darf darunter liegen)
  const reserved = inputs.reservedAreas ?? [];
  // Tiefgarage: Schutzbereiche am Rand werden aus der Garagenfläche geschnitten; liegt einer innen (ein Loch), bleibt die Fläche und es
  // gibt einen Hinweis (die Garage kennt nur Umrisse ohne Löcher)
  let zone = zone0;
  let rootsInside = 0;
  if (keepFree.length) {
    const ring = (q: V[]) => [...q, q[0]].map((p) => [p.x, p.y] as [number, number]);
    try {
      const [first, ...rest] = keepFree.map((q) => [ring(ensureCCW(q))]);
      const diff = polygonClipping.difference([ring(ensureCCW(zone0))], first, ...rest);
      const biggest = diff.map((pg) => pg[0].slice(0, -1).map(([x, y]) => ({ x, y }))).sort((a, b) => polygonArea(b) - polygonArea(a))[0];
      if (biggest && biggest.length >= 3) zone = ensureCCW(biggest);
      rootsInside = diff.reduce((n, pg) => n + Math.max(0, pg.length - 1), 0);
    } catch {
      /* Rundungsfall: Zone unverändert */
    }
  }
  const units = c.unitAreas.length;
  // parking: demand = units × parking ratio; surface parking on the free land and/or an underground garage
  // (layout as the ground parking, cores and ramp, limited levels); target vs. provided as a message
  const blocked: V[][] = [];
  const sol = inputs.parkingSolution ?? [];
  const planned = !!inputs.plannedParking;
  const wantSurface = planned && sol.includes('groundParking');
  const wantGarage = planned && (sol.includes('undergroundParking') || sol.includes('parkingGarage'));
  // demand: by the local parking rule (statute of the municipality / state law, with zone and reductions) if one is set,
  // else units × parking ratio
  const demandRule = inputs.parkingDemand ? parkingRuleById(inputs.parkingDemand.ruleId) : undefined;
  const demand = demandRule && units > 0 ? parkingDemand(c.unitAreas.map((area) => ({ area })), demandRule, inputs.parkingDemand?.choices) : null;
  // car-sharing spots replace required spots but are built too
  const requiredHomes = demand ? demand.required + (demand.carSharingSpots ?? 0) : units > 0 && inputs.targetParkingRatio > 0 ? Math.ceil(units * inputs.targetParkingRatio) : 0;
  // Nicht-Wohnnutzungen (Dok. 121): Richtwert je Nutzung (Arbeitsplätze, Zimmer, Verkaufsfläche …) kommt dazu
  const usesSpots = nonResidentialParking(c.buildings as never).spots;
  const required = requiredHomes + usesSpots;
  if (usesSpots > 0) messages.push({ message: `Parking: ${usesSpots} spot(s) for non-residential uses (guide values of the use profiles).` });
  messages.push(...lodgingMessages(c.buildings as never));
  if (demand) messages.push({ message: `Parking: demand ${demand.required} spot(s) by ${demand.ruleName} (${demand.source.title}; base ${Math.round(demand.base * 10) / 10}, reduction ${Math.round(demand.reductionPct)} %).` });
  const ptype = wantSurface || wantGarage ? null : chooseParkingType(inputs, zoneArea, frame.rotation);
  if (required > 0 && (wantSurface || wantGarage)) {
    const lp = { spotAngle: 90, spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5, ...(inputs.parkingLayout ?? {}) };
    const toLocal = (p: V): V => rotate(sub(p, frame.position), -frame.rotation);
    let provided = 0;
    let firstObj = true;
    const push = (polyLocal: V[], props: Record<string, unknown>, extra?: (rel: (p: V) => V) => Record<string, unknown>) => {
      const world = polyLocal.map(toWorld);
      const center = roundPt(centroid(world), 3);
      const rel = (p: V) => roundPt(sub(toWorld(p), center), 3);
      objects.push({
        id: rng.uuid(),
        type: 'parking',
        footprint: { type: 'polygon', polygon: world.map((p) => roundPt(sub(p, center), 3)) },
        transformation: { position: center, rotation: 0 },
        properties: { isLocked: false, isVisible: true, ...props, ...(extra ? extra(rel) : {}), ...(firstObj ? { requiredSpots: required, ...(usesSpots > 0 ? { usesSpots } : {}), ...(demand ? { demand } : {}) } : {}) } as Parking['properties'],
      } as Parking);
      firstObj = false;
    };
    if (wantSurface) {
      const sp = planSurfaceParking(zone0, c.partQuads, required, lp, 3, [...keepFree, ...reserved], c.standing ?? []);
      for (const poly of sp.polygons)
        push(poly, { type: 'ground-parking', name: 'Surface parking', areaPerParkingSpot: global.parkingConfig.parkingSizeGround, ...lp });
      provided += sp.spots;
      blocked.push(...sp.polygons); // no trees on the parking
    }
    if (wantGarage && provided < required) {
      // Tiefgarage (22.11.2026): als eigener Schritt nach den Gebäuden – mit `deferGarage` als Auftrag im Ergebnis (die App zeigt die
      // Gebäude sofort und plant die Garage danach, planDeferredGarage), sonst gleich hier
      const job: GarageJob = {
        zone,
        frame: { position: { ...frame.position }, rotation: frame.rotation },
        partQuads: c.partQuads,
        streets: (inputs.accessStreets ?? rules.streets ?? []).map((s) => [s.a, s.b, s.half] as [V, V, number]),
        required,
        ...(usesSpots > 0 ? { usesSpots } : {}),
        provided,
        maxLevels: Math.max(1, Math.min(6, Math.round(inputs.maxUndergroundLevels ?? 2))),
        layout: lp,
        land: inputs.garageLand ?? null,
        first: firstObj,
        ...(demand ? { demand } : {}),
        rootsInside,
        buildingIds: c.buildings.map((b) => b.id),
        seed: garageJobSink ? Math.floor(rng.next() * 2 ** 31) : 0,
      };
      if (garageJobSink) garageJobSink.push(job);
      else finishGarage(job, c.buildings, rng, objects, messages);
      return [...blocked, ...reserved];
    }
    if (wantGarage && rootsInside > 0) messages.push({ message: `Parking: the underground garage may reach under the root zone of ${rootsInside} protected tree(s); please check.` });
    messages.push({ message: `Parking: ${provided} of ${required} required spots provided.` });
  } else if (ptype && units > 0) {
    const spots = demand ? required : units * inputs.targetParkingRatio;
    const spotSize = global.parkingConfig.parkingSizeUnderGround;
    const placed = placeParking(zone, c.partQuads, ptype, spots * spotSize);
    if (placed) {
      if (ptype === 'elevated-courtyard-parking') blocked.push(placed.polygon);
      const world = placed.polygon.map(toWorld);
      const c = centroid(world);
      const center = roundPt(c, 3);
      const parking: Parking = {
        id: rng.uuid(),
        type: 'parking',
        footprint: { type: 'polygon', polygon: world.map((p) => roundPt(sub(p, center), 3)) },
        transformation: { position: center, rotation: 0 },
        properties: {
          isLocked: false,
          isVisible: true,
          type: ptype,
          name: ptype === 'underground-parking' ? 'Underground parking' : 'Elevated courtyard parking',
          areaPerParkingSpot: spotSize,
          numberOfStoreys: placed.storeys,
        },
      };
      objects.push(parking);
    }
  }

  return [...blocked, ...reserved];
}

/**
 * Höhen der Flügel eines Solitärs (Dok. 69 §9): Hochpunkt auf einem Flügel (Richtung, ausdrückliche Geschosse oder Stärke) und
 * Höhenverlauf über die Flügel. Die übrigen Flügel geben die BGF ab (nicht unter das Minimum); ausdrückliche Geschosse bleiben.
 * Erzeugt die Stufung neue Abstandsflächen-Verstöße, wird der Hochpunkt gesenkt bzw. der Verlauf verworfen. null = keine Änderung.
 */
function solitaireHeights(c: {
  parts: Building[];
  base: number;
  inputs: GenerateOnParcelInputs;
  T: number;
  rng: Rng;
  gradRng?: Rng;
  variation: number;
  lo: number;
  maxF: number;
  violations: (bs: Building[]) => number;
  global: GlobalInputs;
}): { parts: Building[]; messages: ComputeMessage[] } | null {
  const { inputs, parts, base } = c;
  // Einheiten der Stufung: die Abschnitte aller Teile (Weltkoordinaten der Mittellinienmitte, Fläche je Geschoss)
  const items: { i: number; k: number; c: V; a: number }[] = [];
  parts.forEach((b, i) => {
    if (b.detailing.type !== 'detailed') return;
    const w2 = toWorldFn({ position: { x: b.transformation.position.x, y: b.transformation.position.y }, rotation: b.transformation.rotation ?? 0 });
    const width = (b.footprint as { width?: number }).width ?? 13;
    b.detailing.blocks.forEach((bl, k) => {
      const cl = bl.centerline.map(w2);
      items.push({ i, k, c: centroid(cl), a: polylineLength(cl) * (bl.widths?.[0] ?? width) });
    });
  });
  if (items.length < 2) return null;
  const mid = centroid(items.map((x) => x.c));
  const gfa = (fl: number[]) => fl.reduce((s0, f, j) => s0 + f * items[j].a, 0);
  const T = gfa(items.map(() => base)); // Bezug: BGF der gewählten Komposition (die Stufung verschiebt nur)
  const apply = (fl: number[]): Building[] | null => {
    const out: Building[] = [];
    for (let i = 0; i < parts.length; i++) {
      const mine = items.map((x, j) => ({ x, f: fl[j] })).filter((y) => y.x.i === i);
      if (mine.every((y) => y.f === base)) {
        out.push(parts[i]);
        continue;
      }
      const nb = JSON.parse(JSON.stringify(parts[i])) as Building;
      const d = nb.detailing as DetailedDetailing;
      for (const y of mine) {
        d.blocks[y.x.k].numberOfFloors = y.f;
        d.blocks[y.x.k].floorFunctionIds = adjustFloorFunctions(d.blocks[y.x.k].floorFunctionIds, y.f);
      }
      try {
        const r = regenerateBuilding({
          building: nb,
          blockPlanGenerationParamsList: d.blocks.map((_, k) => ({ buildingId: nb.id, blockIndex: k, isStartGable: k === 0, isEndGable: k === d.blocks.length - 1 })),
          options: { changedParameter: 'floors', targetUnitDistribution: nb.targets?.targetUnitDistribution },
          globalInputs: c.global,
        } as RegenerateBuildingRequest);
        const o = r.plotraObjects.find((x): x is Building => x.type === 'building');
        if (!r.success || !o) return null;
        out.push({ ...o, id: parts[i].id });
      } catch {
        return null;
      }
    }
    return out;
  };
  const v0 = c.violations(parts);
  const strength = Math.max(0, Math.min(1, inputs.heightAccent ?? 0));
  const explicit = !!(inputs.accentFloors || inputs.accentDirection || inputs.accentPoint);
  const wantAccent = explicit || (strength > 0 && (c.variation > 0 ? c.rng.next() < strength : strength >= 0.5));
  if (wantAccent) {
    const COMPASS: Record<string, number> = { E: 0, NE: 45, N: 90, NW: 135, W: 180, SW: 225, S: 270, SE: 315 };
    const deg = inputs.accentDirection ? COMPASS[inputs.accentDirection] : undefined;
    // Abschnitt in der gewünschten Richtung, sonst der am weitesten außen liegende (Kopf eines Flügels)
    const aimW = inputs.accentPoint;
    const score = (j: number) => (aimW ? -dist(items[j].c, aimW) : deg !== undefined ? dot(sub(items[j].c, mid), { x: Math.cos((deg * Math.PI) / 180), y: Math.sin((deg * Math.PI) / 180) }) : dist(items[j].c, mid));
    const k = items.map((_, j) => j).reduce((a2, b2) => (score(b2) > score(a2) ? b2 : a2), 0);
    let top = Math.min(c.maxF, inputs.accentFloors ? Math.round(inputs.accentFloors) : base + Math.max(2, Math.round(3 * Math.max(strength, 0.5))));
    for (; top > base; top--) {
      const fl = items.map((_, j) => (j === k ? top : base));
      if (!inputs.accentFloors) {
        for (let guard = 0; guard < 80 && gfa(fl) > T * 1.03; guard++) {
          let j = -1;
          fl.forEach((f, jj) => {
            if (jj !== k && f > c.lo && (j < 0 || f > fl[j])) j = jj;
          });
          if (j < 0 || gfa(fl) - items[j].a < T * 0.97) break;
          fl[j]--;
        }
      }
      const bs = apply(fl);
      if (bs && c.violations(bs) <= v0) return { parts: bs, messages: [{ message: `Corner building: high point with ${top} storeys on one wing.` }] };
    }
    if (explicit) return { parts, messages: [{ message: 'No section could take the high point without breaking the Abstandsflächen; the buildings keep their storeys.' }] };
    return null;
  }
  const grad = resolveGradient(inputs, c.variation, c.gradRng);
  if (!grad) return null;
  const span = grad.strength * Math.min(GRADIENT_MAX_SPAN, c.maxF - c.lo);
  if (span < 0.5) return null;
  const dir = { x: Math.sin((grad.deg * Math.PI) / 180), y: Math.cos((grad.deg * Math.PI) / 180) };
  const proj = items.map((x) => dot(x.c, dir));
  const p0 = Math.min(...proj);
  const p1 = Math.max(...proj);
  if (p1 - p0 < 1) return null;
  let fl = proj.map((p) => base + Math.round(span * ((p - p0) / (p1 - p0) - 0.5)));
  for (let guard = 0; guard < 10; guard++) {
    const g = gfa(fl);
    if (g > T * 1.05 && fl.every((f) => f - 1 >= c.lo)) fl = fl.map((f) => f - 1);
    else if (g < T * 0.95 && fl.every((f) => f + 1 <= c.maxF)) fl = fl.map((f) => f + 1);
    else break;
  }
  fl = fl.map((f) => Math.max(c.lo, Math.min(c.maxF, f)));
  if (fl.every((f) => f === fl[0])) return null;
  const bs = apply(fl);
  if (!bs || c.violations(bs) > v0) return null;
  return { parts: bs, messages: [{ message: `Corner building: storeys rise from ${Math.min(...fl)} to ${Math.max(...fl)} across the wings.` }] };
}

/**
 * Solitär einer Zone (Dok. 69 Schritt 2): ein allseitig frei stehender Einzelbaukörper beliebiger Form. Kompositionen aus solitaer.ts,
 * je Komposition ein Gebäude (Vieleck mit Fächerteilung, Kreuz und T als Verbund aus Schritt 1, L/Knick als Liniengebäude), Geschosse aus der Ziel-BGF und so weit gesenkt, bis die Abstandsflächen eingehalten sind. Gewählt wird die
 * Komposition mit den wenigsten Verstößen, dann der kleinsten Abweichung vom Ziel. null = keine passt.
 */
function solitaireZone(c: {
  zone: V[];
  genZone: V[];
  inputs: GenerateOnParcelInputs;
  global: GlobalInputs;
  frame: ZoneFrame;
  rng: Rng;
  variation: number;
  rules: SetbackRules;
  existing: SetbackBuilding[];
  alignPolys: V[][];
  obstacles: V[][];
  trees: SolitaireTree[];
  T: number;
  gradRng?: Rng;
  /** 'polygon' = Bauform Solitär (nur Vielecke), 'wings' = frei stehender Winkelbau der Bauform L-Winkel (Nutzer 30.11.2026) */
  forms: 'polygon' | 'wings';
  /** höchstens so viele Kompositionen durchrechnen (Grundriss je Komposition); Vorgabe 10, Kopf der Zone (K2) 1 */
  maxBuilds?: number;
  /** nur das Gebäude (Kopf der Zone, K2): ohne Stellplätze und Bäume, Wohnungen und Grundriss in `head` für den Rest */
  bare?: boolean;
  /** feste Vieleck-Umrisse (Zonenkoordinaten, in dieser Reihenfolge versucht) statt der regelmäßigen Vielecke – Kopf nach den Fluchten */
  polygons?: V[][];
  /** schon gesetzte Gebäude der Zone (Kopf, erster Winkel; K2), die Stellplätze und Bäume mitzählen */
  extra?: HeadExtra;
  /** Zug der Winkel zum Rand (solitaer.ts edgeBias) */
  edgeBias?: number;
  /** die besten so vielen Kompositionen überspringen (zweite Wahl, Winkel hinter dem Kopf) */
  skip?: number;
  /** nur Winkel mit einem Schenkel an dieser Flucht (solitaer.ts anchorDeg) */
  anchorDeg?: number;
  /** Flächen, von denen Körper und Abstandsflächen frei bleiben (solitaer.ts soft) */
  soft?: { q: V[]; g: number }[];
  /** Vorprüfung je Komposition vor dem Grundriss (zählt nicht zu maxBuilds) */
  accept?: (comp: SolitaireComposition) => boolean;
}): ZoneResult | null {
  const { inputs, rules, frame } = c;
  const { lo, hi } = floorBounds(inputs);
  if (hi < 1) return null;
  const H = (n: number) => inputs.firstFloorHeight + Math.max(0, n - 1) * inputs.floorHeight;
  // je Geschosszahl: Rand = Abstandsflächen-Tiefe dieser Geschosse (an Straßen bis zur Straßenmitte), sonst 3 m; Arme auf die
  // Ziel-Grundfläche gekürzt. Alle Kompositionen gemeinsam bewertet.
  // Büro, Hotel, Wohnheim (Nutzer 15.12.2026): Solitär als Würfel mit Lichthof, Tiefe der Nutzung (Büro 12–20 m, sonst 13,5;
  // Hotel 16,5 / Wohnheim 15,5); Grundrisse aus der Nutzung (Skelettbau bzw. Zimmermodule), nicht aus der Wohn-Fächerteilung
  const lodgingS = lodgingSpec(inputs.use);
  const nonRes = c.forms === 'polygon' && (!!officeSpec(inputs.use) || !!lodgingS);
  const depth = nonRes
    ? lodgingS ? (inputs.slabDepth >= LODGING_DEPTH[0] && inputs.slabDepth <= LODGING_DEPTH[1] ? inputs.slabDepth : lodgingS.use === 'hotel' ? 16.5 : 15.5) : inputs.slabDepth >= 12 && inputs.slabDepth <= 20 ? inputs.slabDepth : 13.5
    : inputs.slabDepth > 0 ? inputs.slabDepth : 13;
  const comps: ReturnType<typeof solitaireCompositions> = (c.polygons ?? []).map((polygon, i) => ({
    kind: 'vieleck' as const,
    corners: polygon.length,
    fan4: true,
    footprint: { type: 'polygon' as const, polygon },
    bars: [polygon],
    area: polygonArea(polygon),
    floors: hi,
    dirs: [0, 0] as [number, number],
    sources: ['zone', 'zone'] as [string, string],
    score: i,
  }));
  // Lichthof je Geschosszahl (wt/nutzungen): gegenüberliegende Hofwände zweimal die Abstandsflächentiefe dieser Höhe, mindestens 12 m;
  // Hochhaus (oberster Fußboden > 22 m) auch der massive Turm mit Zentralkern K8
  if (!c.polygons) comps.push(...solitaireComps(c, lo, hi, depth, nonRes ? (f) => ({ courtMin: Math.max(12, rules.enabled ? 2 * setbackDepth(H(f), rules) : 0.8 * H(f)),
            // Hochhaus (oberster Fußboden > 22 m): auch der massive Turm mit Zentralkern K8 (Büro: Ring 8,10–12,15 m, Kern ≤ 32,4 m;
            // Hotel/Wohnheim: Zimmer + Flur, Kern 12,1–26 m)
            ...(f >= 2 && H(f - 1) > 22 ? { tower: lodgingS ? { min: 2 * (lodgingS.use === 'hotel' ? 9.15 : 8.75) + 12.1, max: 16, ring: lodgingS.use === 'hotel' ? 9.15 : 8.75 } : { min: 32.4, max: 32.4, ring: 12.15 } } : {}) }) : undefined));
  comps.sort((x, y) => x.score - y.score);
  if (!comps.length) return null;
  // ausdrücklich gewünschter Hochpunkt bzw. deutlicher Höhenverlauf braucht Flügel (das Vieleck hat eine Höhe): Flügel-Kompositionen
  // zuerst, das Vieleck bleibt Rückfall. Der schwache Verlauf des Höhenbilds „gemischt“ (0,2, Vorgabe in der Zone) zählt nicht – sonst
  // entstanden mit der Vorgabe nur Winkelbauten (Nutzer 30.11.2026); ab „ansteigend“ (0,7) bzw. 0,5 schon
  if (inputs.accentFloors || inputs.accentDirection || inputs.accentPoint || (inputs.heightGradient ?? 0) >= SOLITAIRE_WINGS_GRADIENT) {
    const wings = comps.filter((x) => x.kind !== 'vieleck');
    if (wings.length) comps.splice(0, comps.length, ...wings, ...comps.filter((x) => x.kind === 'vieleck'));
  }
  const toWorld = toWorldFn(frame);
  const plotW = { polygon: c.zone.map(toWorld), streets: rules.streets?.map((s) => ({ a: toWorld(s.a), b: toWorld(s.b), half: s.half })) };
  const existingW = c.existing.map((e) => ({ id: e.id, parts: e.parts.map((p) => ({ ...p, quad: p.quad.map(toWorld) })) }));
  const build = (comp: (typeof comps)[number], floors: number, id: string, plain = false): Building[] | null => {
    const fp = comp.footprint;
    const ptsW = (fp.type === 'polygon' ? fp.polygon : fp.points).map(toWorld);
    const center = roundPt(centroid(fp.type === 'polygon' ? ptsW : ptsW), 3);
    const rel = ptsW.map((p) => roundPt(sub(p, center), 3));
    // Solitär: Erdgeschoss wie die übrigen Bauformen (Vorgabe nur an der Straße); bisher immer Wohnen
    const egPts = fp.type === 'polygon' ? [...fp.polygon, fp.polygon[0]!] : fp.points;
    const eg = groundFloorFunctionFor(inputs.groundFloorUse, egPts, fp.type === 'polygon' ? 0 : fp.width, inputs.accessStreets);
    const basic: Building = {
      id,
      type: 'building',
      footprint: fp.type === 'polygon' ? { type: 'polygon', polygon: rel } : { type: 'polyline', points: rel, width: fp.width, alignment: 'center' },
      detailing: {
        type: 'basic',
        floors: Array.from({ length: floors }, (_, i) => ({ height: i === 0 ? inputs.firstFloorHeight : inputs.floorHeight, functionId: mainUseFloors(eg, inputs.use)[Math.min(i, 1)] ?? 'apartments' })),
        niaToGfaRatio: 0.8,
        ...(inputs.roof && inputs.roof.type !== 'flat' ? { roof: inputs.roof } : {}),
      },
      transformation: { position: center, rotation: 0 },
      targets: { targetUnitDistribution: JSON.parse(JSON.stringify(inputs.targetUnitDistribution)) },
      properties: { isLocked: false, isVisible: true, ...(!plain && inputs.plasticity && inputs.plasticity !== 'off' ? { plasticity: inputs.plasticity } : {}), ...lodgingProps(inputs) },
    } as unknown as Building;
    try {
      // Büro/Hotel/Wohnheim: Umriss wie gezeichnet zerlegen (Blockrand mit Hof, Skelettbau bzw. Zimmermodule)
      const opts = comp.kind === 'hof' || comp.kind === 'turm' ? { changedParameter: 'reference_line', editedFootprint: basic.footprint } : { changedParameter: 'unit_mix', keepLength: false };
      const r = regenerateBuilding({ building: basic, blockPlanGenerationParamsList: comp.kind === 'hof' || comp.kind === 'turm' ? [] : [{ buildingId: id, blockIndex: 0, isStartGable: true, isEndGable: true }], options: opts, globalInputs: c.global,
        // Weg C (Dok. 81 Phase G): regenerateBuilding liest userProjectDefaults – nur den Schalter des Landes weitergeben (die übrigen Maße
        // bleiben wie bisher die Voreinstellung)
        ...(c.global.blockPlanConfig.hochhausWegC ? { userProjectDefaults: { blockPlanConfig: { hochhausWegC: true } } } : {}) } as RegenerateBuildingRequest);
      const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
      // Vieleck: Fächerteilung um den Mittelkern (Gebäude bleibt 'basic' mit fan); sonst nur ganz geteilte Gebäude
      // (Nutzer 30.11.2026: nur Windmühle bzw. Kreuz mit vier Wohnungen – nur sie haben Grundrisse)
      const fourFan = (b: Building) => {
        const fan = (b.detailing as { fan?: { layout?: string; units: unknown[] } }).fan;
        return !!fan && (fan.layout === 'pinwheel' || fan.layout === 'cross');
      };
      const planned = (b: Building) => b.detailing.type === 'detailed' || (comp.kind === 'vieleck' && b.detailing.type === 'basic' && fourFan(b));
      return r.success && bs.length && bs.every(planned) ? bs : null;
    } catch {
      return null;
    }
  };
  const violations = (bs: Building[]) =>
    rules.enabled ? checkSetbacks(mergeComplexes(bs.map((b) => buildingSolid(b)!).filter(Boolean)), plotW, rules, 0.5, existingW).violations : 0;
  const gfaOf = (bs: Building[]) => bs.reduce((s, b) => s + (buildingTotals(b).gfa ?? 0), 0);
  let best: { bs: Building[]; comp: (typeof comps)[number]; viol: number; err: number; floors: number } | null = null;
  let tried = 0;
  for (const comp of comps.slice(c.skip ?? 0)) {
    if (tried >= (c.maxBuilds ?? 10)) break;
    // vorab (ohne Grundriss) verworfen: z. B. der erste Winkel, neben dem der zweite keinen Platz mehr fände
    if (c.accept && !c.accept(comp)) continue;
    tried++;
    const id = c.rng.uuid();
    let f = comp.floors;
    // plastische Fassade nur, wenn ihre Sprünge keine zusätzlichen Abstandsflächen-Verstöße erzeugen (wie bei den übrigen Bauformen)
    let plain = !inputs.plasticity || inputs.plasticity === 'off';
    let bs = build(comp, f, id, plain);
    if (!bs) continue;
    let v = violations(bs);
    if (!plain && v > 0) {
      const smooth = build(comp, f, id, true);
      if (smooth && violations(smooth) < v) {
        plain = true;
        bs = smooth;
        v = violations(smooth);
      }
    }
    while (v > 0 && f > lo) {
      const next = build(comp, f - 1, id, plain);
      if (!next) break;
      f -= 1;
      bs = next;
      v = violations(bs);
    }
    const err = Math.abs(gfaOf(bs) - c.T) / Math.max(1, c.T);
    if (!best || v < best.viol || (v === best.viol && err < best.err - 1e-9)) best = { bs, comp, viol: v, err, floors: f };
    if (best.viol === 0 && best.err < 0.08) break;
  }
  if (!best) return null;
  const messages: ComputeMessage[] = [];
  // Höhen je Flügel (Hochpunkt, Höhenverlauf) – wie bei den übrigen Bauformen, mit BGF-Ausgleich und ohne neue Abstandsflächen-Verstöße;
  // das Vieleck hat keine Flügel und behält eine Höhe
  const heights = best.comp.kind === 'vieleck' || best.comp.kind === 'hof' || best.comp.kind === 'turm' ? null : solitaireHeights({ parts: best.bs, base: best.floors, inputs, T: c.T, rng: c.rng, gradRng: c.gradRng, variation: c.variation, lo, maxF: maxStories(inputs), violations, global: c.global });
  if (heights) {
    best.bs = heights.parts;
    messages.push(...heights.messages);
  }
  const deg = Math.round(Math.min(Math.abs(best.comp.dirs[0] - best.comp.dirs[1]), 180 - Math.abs(best.comp.dirs[0] - best.comp.dirs[1])));
  if (best.comp.kind === 'hof') {
    messages.push({ message: `Solitaire as a cube with a light court, ${best.floors} storeys.` });
  } else if (best.comp.kind === 'turm') {
    messages.push({ message: `Solitaire as a high-rise with a central core, ${best.floors} storeys.` });
  } else if (best.comp.kind === 'vieleck') {
    const n = best.comp.corners ?? 0;
    messages.push({ message: n >= 12 ? `Solitaire as a round building, ${best.floors} storeys, units around a central core.` : `Solitaire as a polygon with ${n} corners, ${best.floors} storeys, units around a central core.` });
    if (best.comp.sources.includes('neighbour')) messages.push({ message: 'One edge follows the line of a neighbouring building.' });
  } else if (best.comp.kind === 'stumpf') {
    // Knotenmodul (Dok. 70): Innenwinkel der stumpfen Ecke, Kern im Keil
    messages.push({ message: `Free-standing corner building as an obtuse corner of two wings at ${180 - deg}°, ${best.floors} storeys, core in the wedge.` });
  } else {
    const kindName = { X: 'a cross', T: 'a T', L: 'an L', knick: 'a kinked block' }[best.comp.kind as 'X' | 'T' | 'L' | 'knick'];
    messages.push({ message: `Free-standing corner building as ${kindName} of two wings at ${deg}°, ${best.floors} storeys.` });
  }
  if (best.comp.kind !== 'vieleck' && best.comp.kind !== 'hof' && best.comp.kind !== 'turm' && best.comp.sources.includes('neighbour')) messages.push({ message: 'One wing follows the line of a neighbouring building.' });
  if (c.trees.length) messages.push({ message: `Existing trees protected: ${c.trees.length} (crown + 1.5 m, DIN 18920).` });
  if (best.viol > 0) messages.push({ message: `Abstandsflächen: ${best.viol} wall(s) still violate the setback rules.` });
  if (best.err > 0.05 && gfaOf(best.bs) < c.T) messages.push({ message: `${c.forms === 'wings' ? 'The corner building' : 'The solitaire'} reaches a FAR of ${(gfaOf(best.bs) / Math.max(1, polygonArea(c.zone))).toFixed(2)}; the target is not reached.` });
  const objects: PlotraObject[] = [...best.bs];
  // Stellplätze wie bei den übrigen Bauformen (Bedarf aus den Wohnungen: je Wohnung und Geschoss ein Wohnungs-Mesh)
  // Vieleck: Fächerteilung (basic mit fan) – je Wohngeschoss die Wohnungen des Fächers (sonst gab es keinen Stellplatzbedarf)
  const unitAreas = best.bs.flatMap((b) => {
    if (b.detailing.type === 'detailed') return (b.detailing.meshDatas ?? []).filter((m) => m.properties?.type === 'apartment').map((m) => m.properties.netInternalArea ?? 0);
    const fan = (b.detailing as { fan?: { units: { netArea: number }[] } }).fan;
    const floors = (b.detailing as { floors?: { functionId?: string }[] }).floors ?? [];
    const living = floors.filter((f) => !f.functionId || f.functionId === 'apartments').length;
    return fan ? Array.from({ length: living }, () => fan.units.map((u) => u.netArea)).flat() : [];
  });
  if (c.bare) return { objects, messages, ok: true, head: { unitAreas, quads: best.comp.bars } };
  const parkBlocked = planZoneParking({
    zone: c.zone,
    zoneArea: polygonArea(c.zone),
    frame,
    toWorld,
    inputs,
    global: c.global,
    rules,
    rng: c.rng,
    objects,
    messages,
    buildings: [...best.bs, ...(c.extra?.buildings ?? [])],
    partQuads: [...best.comp.bars, ...(c.extra?.quads ?? [])],
    unitAreas: [...unitAreas, ...(c.extra?.unitAreas ?? [])],
    keepFree: c.trees.map((t) => Array.from({ length: 12 }, (_, k) => ({ x: t.x + t.r * Math.cos((k * Math.PI) / 6), y: t.y + t.r * Math.sin((k * Math.PI) / 6) }))),
    standing: c.existing.filter((e) => !e.id.startsWith('kopf-')).flatMap((e) => e.parts.map((p) => p.quad)).filter((q) => insideOverlap(c.zone, q) > 0),
  });
  // Bäume auf der freien Fläche wie bei den übrigen Bauformen
  const parts = [...best.comp.bars, ...(c.extra?.quads ?? [])].map((quad) => ({ quad, dir: { x: 1, y: 0 } }));
  const footprint = best.comp.area + (c.extra?.quads ?? []).reduce((s, q) => s + polygonArea(q), 0);
  const count = Math.max(0, Math.floor((polygonArea(c.zone) - footprint) / PLAN.treeAreaPerTree));
  const blocked = [...parkBlocked, ...c.trees.map((t) => Array.from({ length: 8 }, (_, k) => ({ x: t.x + t.r * Math.cos((k * Math.PI) / 4), y: t.y + t.r * Math.sin((k * Math.PI) / 4) })))];
  for (const p of placeTrees(c.zone, [{ parts } as unknown as LayoutBuilding], blocked, count, c.rng))
    objects.push({ id: c.rng.uuid(), type: 'tree', transformation: { position: roundPt(toWorld(p), 3), rotation: 0 }, properties: { isLocked: false, isVisible: true } } as Tree);
  return { objects, messages, ok: true };
}

/** /compute/generate-on-parcel */
export function generateOnParcel(req: GenerateOnParcelRequest): ComputeResult {
  const tn = req.inputs?.targetNia;
  const tg = req.inputs?.targetGfa;
  if (!hallKind(req.inputs?.use, req.inputs?.hall)) {
    if (tn && tn > 0) return generateToGfa(req, tn, 'nia');
    if (tg && tg > 0) return generateToGfa(req, tg, 'gfa');
  }
  return generateOnParcelOne(req);
}

/**
 * BGF-Ziel statt GFZ (Dok. 121 N5, Volumenvorschlag aus dem Raumprogramm): der Generator trifft eine GFZ je nach Bauform und
 * Mindestgeschossen nur ungefähr. Mehrere Läufe mit nachgeregelter GFZ (je ~0,1 s), das Ergebnis mit der kleinsten Abweichung gilt;
 * ab 3 % Abweichung wird nicht weiter gesucht.
 */
function generateToGfa(req: GenerateOnParcelRequest, target: number, measure: 'gfa' | 'nia'): ComputeResult {
  const poly = req.generativeZone?.footprint?.polygon;
  const area = poly && poly.length >= 3 ? polygonArea(poly) : 0;
  const base = { ...req.inputs, targetGfa: undefined, targetNia: undefined };
  if (!area) return generateOnParcelOne({ ...req, inputs: base });
  // NUF-Ziel (Raumprogramm): mit Zonenplan die Arbeits- und Mittelzonen ohne Flure – dort liegen die Programmräume (N6)
  const nufOf = (b: Building) => {
    const z = measure === 'nia' && b.detailing.type === 'detailed' ? zoneNufByFloor(b.detailing.meshDatas as never) : null;
    return z ? [...z.values()].reduce((a, x) => a + x, 0) : (buildingTotals(b)[measure] ?? 0);
  };
  const gfaOf = (r: ComputeResult) => r.plotraObjects.reduce((s, o) => s + (o.type === 'building' ? nufOf(o as Building) : 0), 0);
  // NUF-Ziel: Startwert über den NUF-Anteil der Nutzung, danach misst jeder Lauf die echte NUF der Gebäude
  let far = (measure === 'nia' ? target / (useOf(base.use)?.niaToGfa ?? 0.75) : target) / area;
  let best: { r: ComputeResult; err: number } | null = null;
  // erst mit den eingestellten Mindestgeschossen (kompakte Baukörper); nur wenn das Ziel so nicht erreicht wird, mit einem Geschoss
  // (Mindestgeschosse treiben die BGF kleiner Programme hoch)
  const start = far;
  for (const minF of [base.averageNumberOfFloorsMin, 1]) {
    far = start;
    for (let i = 0; i < 6; i++) {
      const inputs = { ...base, targetFloorAreaRatio: Math.max(0.05, far), ...(minF !== undefined ? { averageNumberOfFloorsMin: minF } : {}) };
      const r = generateOnParcelOne({ ...req, inputs });
      const g = gfaOf(r);
      const err = g > 0 ? g / target - 1 : -1;
      if (r.success && (!best || Math.abs(err) < Math.abs(best.err))) best = { r, err };
      if (best && Math.abs(best.err) <= 0.03) break;
      far = far / (1 + Math.max(-0.6, Math.min(1.5, err)));
    }
    if (best && Math.abs(best.err) <= (base.keepFloors ? 0.15 : 0.05)) break;
  }
  return best?.r ?? generateOnParcelOne({ ...req, inputs: base });
}

function generateOnParcelOne(req0: GenerateOnParcelRequest): ComputeResult {
  // feste Regel (Nutzer 18.12.2026: „16,5 m Tiefe Wohnzeilen sollten eigentlich immer mit innenliegendem Treppenkern oder Mittelflur
  // organisiert sein, da sonst keine guten Grundrisse bei rauskommen“; Dok. 133): Wohnen tiefer als 14 m nie als Spänner mit Kern an
  // der Fassade – gerade Zeilen bekommen den Mittelflur, Winkel/Höfe und Zeilen ohne passende Mittelflurlänge die Spännertiefe 13,5 m
  const inp = req0.inputs;
  const deep = !!inp && deepResidentialInputs(inp);
  const cap = (d: number | undefined) => (d !== undefined && d > RES_DEPTH_MAX ? RES_DEPTH : d);
  const req = deep && inp
    ? { ...req0, inputs: { ...inp, mittelgang: inp.mittelgang === false ? false : (inp.slabDepth ?? 0) > RES_DEPTH_MAX ? true : inp.mittelgang, lDepth: cap(inp.lDepth)!, uDepth: cap(inp.uDepth)!, oDepth: cap(inp.oDepth)! } }
    : req0;
  const r = generateOnParcelOuter(req);
  const r2 = req.inputs?.mittelgang === true ? withMittelgang(r) : r;
  if (!deep) return r2;
  const r3 = narrowDeepResidential(r2);
  return { ...r3, messages: [...r3.messages, { message: 'Residential deeper than 14 m: straight rows get a central corridor, corners and short rows are planned 13.5 m deep (no stair core at the facade).' }] };
}

/** Wohnen (ohne Beherbergung, Büro und Nutzungsmix) mit einer Typologietiefe über 14 m – die feste Regel aus generateOnParcelOne gilt */
function deepResidentialInputs(inp: Partial<GenerateOnParcelInputs>): boolean {
  if (officeSpec(inp.use) || lodgingSpec(inp.use) || !(isResidentialUse(inp.use || 'apartments') || inp.use === 'commercial') || activeMix(inp as GenerateOnParcelInputs) || inp.laubengang === true) return false;
  return [inp.slabDepth, inp.lDepth, inp.uDepth, inp.oDepth].some((d) => d !== undefined && d > RES_DEPTH_MAX + 1e-6);
}

/** Wohngebäude, die nach dem Mittelflur noch tiefer als 14 m sind (kein Mittelgang-Abschnitt), auf die Spännertiefe setzen */
function narrowDeepResidential(r: ComputeResult): ComputeResult {
  type Det = { blocks?: { typologyId: string; floorFunctionIds: string[] }[] };
  const objs = r.plotraObjects.map((o) => {
    const b = o as Building;
    const fp = b.type === 'building' ? (b.footprint as PolylineFootprint | undefined) : undefined;
    if (!fp || fp.type !== 'polyline' || !(fp.width > RES_DEPTH_MAX + 1e-6) || b.detailing.type !== 'detailed') return o;
    const bl = (b.detailing as Det).blocks ?? [];
    // Punkthaus (ein Abschnitt, frei stehend, höchstens 1,8 × so lang wie tief): Windmühle um den innenliegenden Kern – erfüllt die Regel
    if (bl.length === 1 && fp.points.length === 2 && isPointBlock(1, dist(fp.points[0] as V, fp.points[1] as V), fp.width, true, true)) return o;
    if (!bl.length || bl.some((x) => isMittelgangId(x.typologyId)) || !bl.some((x) => x.floorFunctionIds.some((f) => isResidentialUse(f) && !lodgingSpec(f) && !officeSpec(f)))) return o;
    const re = regenerateBuilding({ building: { ...b, footprint: { ...fp, width: RES_DEPTH, mittelgang: undefined } }, blockPlanGenerationParamsList: [], options: { changedParameter: 'width', keepLength: true } } as RegenerateBuildingRequest);
    return re.success && re.plotraObjects[0] ? re.plotraObjects[0] : o;
  });
  return { ...r, plotraObjects: objs };
}

/** Mittelflur (Nutzer 27.11.2026): gerade Riegel des Ergebnisses mit passender Tiefe bekommen den Mittelgang, wie je Gebäude gewählt */
function withMittelgang(r: ComputeResult): ComputeResult {
  const objs = r.plotraObjects.map((o) => {
    const b = o as Building;
    const fp = b.type === 'building' ? (b.footprint as PolylineFootprint | undefined) : undefined;
    if (!fp || fp.type !== 'polyline' || fp.points.length !== 2 || !mittelgangFor(fp.width, true)) return o;
    // Mittelgang-Teilungen gibt es für 24–28 m Länge (15–18,5 m tief) und 46–56 m (15–16 m tief): längere Riegel werden mittig auf die
    // nächste passende Länge gekürzt, kürzere bleiben Spänner
    const [a, c] = fp.points as [V, V];
    const L = dist(a, c);
    const band = L >= MG_LONG[0] ? { len: Math.min(L, MG_LONG[1]), width: Math.min(fp.width, MG_LONG_MAX_DEPTH) } : L >= MG_SHORT[0] ? { len: Math.min(L, MG_ONE_MAX_L), width: fp.width } : null;
    if (!band || band.width < MG_W[0]) return o;
    const m = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 }, ux = (c.x - a.x) / L, uy = (c.y - a.y) / L, h = band.len / 2;
    const points = [{ ...a, x: m.x - ux * h, y: m.y - uy * h }, { ...c, x: m.x + ux * h, y: m.y + uy * h }];
    const re = regenerateBuilding({ building: { ...b, footprint: { ...fp, points, width: band.width, mittelgang: [true] } }, blockPlanGenerationParamsList: [], options: { changedParameter: 'width', keepLength: false } } as RegenerateBuildingRequest);
    return re.success && re.plotraObjects[0] ? re.plotraObjects[0] : o;
  });
  return { ...r, plotraObjects: objs };
}

function generateOnParcelOuter(req: GenerateOnParcelRequest): ComputeResult {
  if (req.trace || req.pickForm) {
    const prev = [traceSink, traceOut, pickFormSink, pickHit] as const;
    traceSink = req.trace ? { pool: [], ranked: [] } : null;
    traceOut = req.trace ? [] : null;
    pickFormSink = req.pickForm ?? null;
    pickHit = false;
    try {
      const r0 = generateOnParcelOuter({ ...req, trace: false, pickForm: undefined });
      const r = req.pickForm ? { ...r0, picked: pickHit } : r0;
      const out = traceOut as GenTrace[] | null;
      return out?.length ? { ...r, trace: out.map((t) => ({ ...t, zoneId: req.generativeZone?.id })) } : r;
    } finally {
      [traceSink, traceOut, pickFormSink, pickHit] = prev;
    }
  }
  // Tiefgarage als eigener Schritt (22.11.2026): Aufträge sammeln statt planen, die App ruft danach planDeferredGarage
  if (!req.deferGarage) return generateOnParcelInner(req);
  const jobs: GarageJob[] = [];
  const prev = garageJobSink;
  garageJobSink = jobs;
  try {
    const r = generateOnParcelInner(req);
    return jobs.length ? { ...r, garageJobs: jobs } : r;
  } finally {
    garageJobSink = prev;
  }
}

function generateOnParcelInner(req: GenerateOnParcelRequest): ComputeResult {
  const zone = req.generativeZone;
  if (!zone?.footprint?.polygon || zone.footprint.polygon.length < 3) {
    return { plotraObjects: [], messages: [{ message: TOO_SMALL_MESSAGE }], success: false };
  }
  const inputs = resolveInputs(req.inputs);
  // Wohnen im EG (Nutzer 01.12.2026): Erdgeschoss so hoch wie die Obergeschosse, nicht die Gewerbehöhe
  inputs.firstFloorHeight = groundFloorHeightFor(inputs.groundFloorUse, inputs.firstFloorHeight, inputs.floorHeight);
  if (inputs.stayBelowHighRise) {
    // every section below the high-rise limit: cap the storeys (and the height) accordingly
    const nMax = maxStoreysBelowHighRise(inputs.firstFloorHeight, inputs.floorHeight);
    inputs.averageNumberOfFloorsMax = Math.min(inputs.averageNumberOfFloorsMax, nMax);
    inputs.averageNumberOfFloorsMin = Math.min(inputs.averageNumberOfFloorsMin, nMax);
    inputs.maxHeight = Math.min(inputs.maxHeight, inputs.firstFloorHeight + (nMax - 1) * inputs.floorHeight + 0.01);
  }
  // Plot edges bordering public streets (zone.properties.streetHalfWidths, one value per polygon edge)
  const halves = (zone.properties as { streetHalfWidths?: number[] }).streetHalfWidths;
  // Zufahrt der Tiefgarage nur aus dem Straßenraum (Nutzer 20.11.2026) – unabhängig davon, ob Abstandsflächen geprüft werden
  if (Array.isArray(halves) && halves.some((h) => h > 0)) {
    const P = zone.footprint.polygon;
    inputs.accessStreets = P.map((a, i) => ({ a: { x: a.x, y: a.y }, b: { x: P[(i + 1) % P.length].x, y: P[(i + 1) % P.length].y }, half: Number(halves[i]) || 0 })).filter((s) => s.half > 0);
  }
  if (inputs.setbackRules?.enabled && Array.isArray(halves) && halves.some((h) => h > 0)) {
    const P = zone.footprint.polygon;
    inputs.setbackRules = {
      ...inputs.setbackRules,
      streets: P.map((a, i) => ({ a: { x: a.x, y: a.y }, b: { x: P[(i + 1) % P.length].x, y: P[(i + 1) % P.length].y }, half: Number(halves[i]) || 0 })).filter((s) => s.half > 0),
    };
  }
  // Grenzbebauung an Nachbargrenzen (Zonen-Schalter, Nutzer 20.11.2026)
  if (inputs.setbackRules?.enabled && (zone.properties as { boundaryBuilding?: boolean }).boundaryBuilding) inputs.setbackRules = { ...inputs.setbackRules, boundaryBuilding: true };
  const global = resolveGlobalInputs(req.globalInputs);
  const seed = req.seed ?? hashString(zone.id ?? 'zone');
  // Per-click variants – the score tolerance within which another layout may be chosen (0 = always the best)
  const variation = Math.max(0, Math.min(0.3, req.variation ?? 0));
  const rng = createRng(seed);
  // eigener Zufallsstrom für den Höhenverlauf (Auto-Wurf, Richtung): lässt die Folge des Haupt-rng unverändert
  const gradRng = createRng((seed ^ 0x9e3779b1) >>> 0);
  const frame: ZoneFrame = { position: { x: zone.transformation?.position?.x ?? 0, y: zone.transformation?.position?.y ?? 0 }, rotation: zone.transformation?.rotation ?? 0 };
  const poly = zone.footprint.polygon.map((p) => ({ x: p.x, y: p.y }));
  // neighbours in zone coordinates (inverse of the zone frame), only those near the zone
  const toLocal = (p: V): V => rotate(sub(p, frame.position), -frame.rotation);
  const localContext = (req.contextBuildings ?? []).map((c) => ({ id: c.id, polygon: c.polygon.map(toLocal), height: c.height }));
  const existing = contextSolids(localContext, [poly]);
  // Kanten lesen (Dok. 121 K0): Nachbarhäuser mit Brandwand auf der Grenze → dort anbauen (K1, Vorgabe; einmal je Zone)
  if (inputs.setbackRules?.enabled && !inputs.setbackRules.boundaryBuilding && existing.length) {
    const fw = firewallEdges(poly, inputs.setbackRules.streets, existing);
    if (fw.length) inputs.setbackRules = { ...inputs.setbackRules, boundaryEdges: fw.map(({ a, b }) => ({ a, b })) };
  }
  // gezeichnete Parkplätze (Nutzer 01.12.2026): bleiben stehen und werden wie Hindernisse freigehalten
  // Himmelsrichtung der Staffelseiten im Generator (Dok. 126)
  inputs.frameRotation = frame.rotation;
  inputs.reservedAreas = (req.plotraObjects ?? [])
    .filter((o): o is Parking => o.type === 'parking' && (o as Parking).properties?.drawn === true && o.properties?.isVisible !== false && (o as Parking).footprint?.type === 'polygon')
    .map((o) => (o.footprint as { polygon: V[] }).polygon.map((p) => toLocal(add(o.transformation.position, rotate(p, o.transformation.rotation ?? 0)))))
    .filter((q) => q.length >= 3 && insideOverlap(poly, q) > 0);
  // Hallen-Nutzungen (Dok. 121 N7): eigener Generator nach Leitgröße (Halle, Hof, Aggregate, Parkplatz) statt Wohnbaukörper; Bestand
  // und gezeichnete Parkplätze in der Zone bleiben frei
  const hk = hallKind(inputs.use, inputs.hall);
  if (hk) {
    const obstacles = [...existing.flatMap((e) => e.parts.map((p) => p.quad)), ...(inputs.reservedAreas ?? [])];
    const site = planHallSite(poly, hk, inputs.hall ?? {}, (inputs.accessStreets ?? []).map((s) => ({ a: s.a, b: s.b })), obstacles);
    if (!site.ok) return { plotraObjects: [], messages: site.messages.map((message) => ({ message })), success: false };
    return { plotraObjects: hallObjects(hk, site, toWorldFn(frame), () => rng.uuid()), messages: site.messages.map((message) => ({ message })), success: true };
  }
  // wider radius for building lines and heights along the streets
  const alignSolids = contextSolids(localContext, [poly], 100);
  const alignPolys = alignSolids.map((e) => e.parts[0].quad);
  const heightRefs = alignSolids.map((e) => ({ polygon: e.parts[0].quad, height: e.parts[0].height }));
  // Dominante im Umkreis (Dok. 121 A3): nur die Höhe, über einen Begrenzungsrahmen um die Zone
  let farMaxHeight = 0;
  {
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const q of poly) {
      bx0 = Math.min(bx0, q.x); by0 = Math.min(by0, q.y); bx1 = Math.max(bx1, q.x); by1 = Math.max(by1, q.y);
    }
    for (const c of localContext)
      if (c.height > farMaxHeight && c.polygon.some((q) => q.x > bx0 - DOMINANT_RADIUS && q.x < bx1 + DOMINANT_RADIUS && q.y > by0 - DOMINANT_RADIUS && q.y < by1 + DOMINANT_RADIUS)) farMaxHeight = c.height;
  }
  // Bestandsbäume (Dok. 69 Schritt 2): ohne den geschätzten Füllwald, nur nahe der Zone
  const trees: SolitaireTree[] =
    inputs.protectTrees === false
      ? []
      : (req.contextTrees ?? [])
          .filter((t) => t && t.position && t.source !== 'fill')
          .map((t) => {
            const p = toLocal({ x: t.position.x, y: t.position.y });
            return { x: p.x, y: p.y, r: protectedRadius(t) };
          })
          .filter((t) => pointInPolygon({ x: t.x, y: t.y }, poly) || distToPolygonBoundary({ x: t.x, y: t.y }, poly) < t.r);

  if (inputs.siteDivisionActive) {
    const parts = subdividePolygon(poly, inputs.typicalBlockSideLengthBot, inputs.typicalBlockSideLengthTop, inputs.streetWidth);
    const total = polygonArea(poly);
    const sumParts = parts.reduce((s, p) => s + polygonArea(p), 0) || 1;
    const scaled = { ...inputs, targetFloorAreaRatio: (inputs.targetFloorAreaRatio * total) / sumParts };
    const objects: PlotraObject[] = [];
    const messages: ComputeMessage[] = [];
    let any = false;
    for (const p of parts) {
      const r = generateZone(p, scaled, global, frame, rng, existing, alignPolys, heightRefs, variation, gradRng, trees, farMaxHeight);
      if (r.ok) any = true;
      objects.push(...r.objects);
      for (const m of r.messages) if (!messages.some((x) => x.message === m.message)) messages.push(m);
    }
    if (any) return { plotraObjects: objects, messages: messages.filter((m) => m.message !== TOO_SMALL_MESSAGE), success: true };
    return { plotraObjects: [], messages: [{ message: TOO_SMALL_MESSAGE }], success: false };
  }
  const r = generateZone(poly, inputs, global, frame, rng, existing, alignPolys, heightRefs, variation, gradRng, trees, farMaxHeight);
  return { plotraObjects: r.objects, messages: r.messages, success: r.ok };
}

// ---------------------------------------------------------------------------
// regenerate / generate-on-block / create-detailed-building

/**
 * Tiefe je Seite eines Footprints (Tiefe je Schenkel): Liste der Länge points.length − 1 oder undefined, wenn alle Seiten die
 * Standardtiefe `width` haben. Ungültige/fehlende Einträge erben `width`.
 */
export function footprintSideWidths(fp: Pick<PolylineFootprint, 'points' | 'width' | 'widths'>): number[] | undefined {
  const sides = Math.max(0, fp.points.length - 1);
  if (!fp.widths?.length || !sides) return undefined;
  const w0 = fp.width > 0 ? fp.width : 13;
  const out = Array.from({ length: sides }, (_, i) => {
    const v = fp.widths![i];
    return typeof v === 'number' && v > 3 ? Math.round(v * 1000) / 1000 : w0;
  });
  return out.some((v) => Math.abs(v - w0) > 1e-6) ? out : undefined;
}

/**
 * Werte je Seite (Tiefen, Laubengang-Schalter) auf einen geänderten Umriss übertragen: stimmt die Seitenzahl, bleiben sie; sonst
 * erbt jede neue Seite den Wert der alten Seite, deren Mitte ihrer Mitte am nächsten liegt (bei ähnlicher Richtung).
 */
export function remapSideValues<T>(oldPts: readonly V[], values: readonly T[] | undefined, newPts: readonly V[]): T[] | undefined {
  if (!values?.length) return undefined;
  const nNew = newPts.length - 1;
  if (nNew === oldPts.length - 1) return values.slice(0, nNew);
  const segs = (pts: readonly V[]) => pts.slice(0, -1).map((p, i) => ({ m: mul(add(p, pts[i + 1]), 0.5), d: norm(sub(pts[i + 1], p)) }));
  const olds = segs(oldPts);
  return segs(newPts).map((s) => {
    let best = 0;
    let bd = Infinity;
    olds.forEach((o, i) => {
      const d = dist(o.m, s.m) + 20 * (1 - Math.abs(dot(o.d, s.d)));
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return values[Math.min(best, values.length - 1)];
  });
}

function centerlineFromFootprint(fp: PolylineFootprint, widths?: readonly number[]): V[] {
  const pts = fp.points.map((p) => ({ x: p.x, y: p.y }));
  const w = fp.width;
  // Tiefe je Schenkel: bei Bezugslinie an einer Fassade (left/right) bleibt diese liegen, jede Seite rückt um ihre halbe Tiefe
  const half = widths?.length ? widths.map((x) => x / 2) : w / 2;
  const neg = typeof half === 'number' ? -half : half.map((x) => -x);
  if (fp.alignment === 'left') return offsetPolyline(pts, neg);
  if (fp.alignment === 'right') return offsetPolyline(pts, half);
  return pts;
}

function isClosed(pts: V[]): boolean {
  return pts.length > 3 && dist(pts[0], pts[pts.length - 1]) < 0.05;
}

/** Eckkern mit Laubengängen: Schenkellänge (Mittellinie) – über 33 m wird der Rettungsweg vom Galerieende zum Kern zu lang */
export const ECKKERN_LEG_MAX = 33;
export const ECKKERN_LEG_MIN = 14;

function resegment(
  pts: V[],
  width: number,
  floors: number,
  global: GlobalInputs,
  gables: { start: boolean; end: boolean },
  template?: Partial<BlockSpec>,
  laubengang?: boolean,
  /** Tiefe je Seite (Tiefe je Schenkel) */
  widths?: readonly number[],
  /** Laubengang-Schalter je Seite (null/fehlend: `laubengang` bzw. automatisch nach Tiefe) */
  lgSides?: readonly (boolean | null | undefined)[],
  rotationDeg = 0,
  /** vorgegebene Galerieseite je Seite (segmentRun opts.galleryCourt; Laubengang an der Lärmseite, noiseAlternative.ts) */
  galleryCourt?: readonly (boolean | null | undefined)[],
  /** Mittelgang je Seite (Dok. 63; nur gerade Gebäude aus zwei Punkten) */
  mgSides?: readonly (boolean | null | undefined)[],
  /** Eckkern mit Laubengängen (Winkel aus zwei Schenkeln, PolylineFootprint.eckkern) */
  eckkern?: boolean,
  /** gezeichnete Länge behalten: Eckschenkel an freien Enden nicht kürzen (segmentRun keepEnds) */
  keepEnds = false,
): BlockSpec[] | null {
  const closed = isClosed(pts);
  const ring = closed ? pts.slice(0, -1) : pts;
  const sides = closed ? ring.length : ring.length - 1;
  const wOf = (k: number): number => widths?.[k] ?? width;
  // Büro im Skelettbau (Dok. 121 „Skelettbau“, Nutzer 14.12.2026: „in keiner Weise an den Wohngrundrissen orientieren“): ein Gebäude
  // ohne Wohngeschosse mit Büro/Gemeinbedarf ist eine durchgehende Geschossplatte – ein Abschnitt je Lauf statt Spänner-Abschnitten mit
  // Fugen; Kerne und Stützen setzt floorplan.ts nach dem Konstruktionsraster. Ein Hof (geschlossener Ring) wird an zwei
  // gegenüberliegenden Seiten in zwei Winkel/U geteilt (segmentation.ts skeletonRun)
  {
    const fnsS = template?.floorFunctionIds ?? [];
    const skeleton = fnsS.length > 0 && fnsS.every((id) => id === 'commercial' || !!officeSpec(id)) && fnsS.some((id) => !!officeSpec(id));
    // Beherbergung (16.12.2026): ein Ring mit nur stumpfen Ecken (Sechseck, Achteck, Rundbau) wird wie das Büro ein Ring aus Gliedern mit
    // Gehrung – die Spänner-Teilung kennt diese Ecken nicht und ließ das Gebäude ohne Teilung. Fünf- und Sechseck (Dok. 121 §17,
    // Lichthof aus dem gezeichneten Fünfeck: Knick 72°) ebenso – rechte Winkel bleiben beim Spänner-Ring
    const lodgingRing = !skeleton && closed && ring.length >= 5 && fnsS.length > 0 && fnsS.every((id) => id === 'commercial' || !!lodgingSpec(id)) && fnsS.some((id) => !!lodgingSpec(id)) &&
      ring.every((p, v) => { const a = ring[(v - 1 + ring.length) % ring.length]!, c = ring[(v + 1) % ring.length]!; const d1 = sub(p, a), d2 = sub(c, p); return Math.abs((Math.atan2(d1.x * d2.y - d1.y * d2.x, d1.x * d2.x + d1.y * d2.y) * 180) / Math.PI) <= LODGING_JOINT_MAX_DEG; });
    // Hotel/Wohnheim mit Knick (Nutzer 17.12.2026: „nicht jedes Mal aus einzelnen rechtwinkligen Baukörpern zusammensetzen“): ein offener
    // Lauf gleicher Tiefe wird eine Platte – Flur auf Gehrung, Zimmer je Schenkel, Kerne nach dem Rettungsweg (floorplan.ts restructureLodging)
    const fh0 = (template as { floorHeight?: number } | undefined)?.floorHeight ?? DEFAULT_INPUTS.floorHeight ?? 3;
    const ffh0 = (template as { firstFloorHeight?: number } | undefined)?.firstFloorHeight ?? DEFAULT_INPUTS.firstFloorHeight ?? 3.5;
    const lodgingKnick = !skeleton && !closed && ring.length >= 3 && fnsS.length > 0 && fnsS.every((id) => id === 'commercial' || !!lodgingSpec(id)) && fnsS.some((id) => !!lodgingSpec(id)) &&
      !(floors > 1 && ffh0 + (floors - 2) * fh0 > HOCHHAUS_ABOVE_M + 1e-9) && !lgSides?.some(Boolean) && !laubengangFor(wOf(0), laubengang) &&
      Array.from({ length: sides }, (_, k) => wOf(k)).every((x) => Math.abs(x - wOf(0)) < 1e-6) && structurePlannable(ring, wOf(0));
    if ((skeleton || lodgingRing || lodgingKnick) && sides >= 1) {
      const segs = skeletonRun(pts, closed, width, gables, Array.from({ length: sides }, (_, k) => wOf(k)));
      if (segs) return segBlocksToSpecs(segs, floors, (p) => p, true).map((b) => ({ ...template, ...b, floorFunctionIds: template?.floorFunctionIds }));
    }
  }
  // Dok. 78 G3: im Hochhaus (oberster Fußboden über 22 m) der Mittelgang mit Hochhauskern auch ohne Wahl, wo die Tiefe passt (abschaltbar
  // mit mittelgang: false); Spänner sind im Hochhaus gesperrt
  const tpl = template as { floorHeight?: number; firstFloorHeight?: number } | undefined;
  const fh = tpl?.floorHeight ?? DEFAULT_INPUTS.floorHeight ?? 3;
  const ffh = tpl?.firstFloorHeight ?? DEFAULT_INPUTS.firstFloorHeight ?? 3.5;
  const hochhaus = floors > 1 && ffh + (floors - 2) * fh > HOCHHAUS_ABOVE_M + 1e-9;
  // Dok. 81 Phase C: ein gezeichneter Turm in Punkthausform (frei stehend, Länge höchstens 1,8 × Tiefe) wird im Hochhaus ein einziger
  // Abschnitt mit dem Punkthaus-Hochhaus (Hochhauskern im Flurring) – sonst teilte ihn die Engine über 18,5 m Tiefe in Generic-Stücke
  if (!closed && ring.length === 2 && hochhaus && gables.start && gables.end && isPointBlock(1, dist(ring[0]!, ring[1]!), wOf(0), true, true) && !mittelgangFor(wOf(0), mgSides?.[0])) {
    const seg: SegBlock = { centerline: [ring[0]!, ring[1]!], widths: [wOf(0)], corner: false, startGable: true, endGable: true, typologyId: 'AO4_a', length: dist(ring[0]!, ring[1]!) };
    return segBlocksToSpecs([seg], floors, (p) => p, true).map((b) => ({ ...template, ...b, floorFunctionIds: template?.floorFunctionIds }));
  }
  if (!closed && ring.length === 2 && (mittelgangFor(wOf(0), mgSides?.[0]) || (hochhaus && mgSides?.[0] !== false && mittelgangFor(wOf(0), true)))) {
    // Weg C nur bis 30 m (oberster Fußboden) und wo das Land ihn kennt
    const wegC = hochhaus && !!global.blockPlanConfig.hochhausWegC && ffh + (floors - 2) * fh <= HOCHHAUS_C_MAX_M + 1e-9;
    const segs = segmentMittelgang(ring, wOf(0), global.blockPlanConfig, gables, hochhaus, wegC);
    if (segs) return segBlocksToSpecs(segs, floors, (p) => p, true).map((b) => ({ ...template, ...b, floorFunctionIds: template?.floorFunctionIds }));
    // keine Mittelgang-Teilung für diese Länge: wie ohne Mittelgang teilen (regenerateBuilding meldet es)
  }
  // Eckkern mit Laubengängen (Nutzer 29.11.2026): ein Winkel aus zwei Schenkeln bei Laubengang-Tiefe wird ein einziger Eckabschnitt,
  // Kern in der Innenecke, Galerien an beiden Innenseiten (Schenkel bis 33 m: Rettungsweg 35 m vom Galerieende zum Kern)
  if (eckkern && !closed && ring.length === 3 && laubengangFor(wOf(0), true) && laubengangFor(wOf(1), true)) {
    const la = dist(ring[0]!, ring[1]!);
    const lb = dist(ring[1]!, ring[2]!);
    const d0 = norm(sub(ring[1]!, ring[0]!));
    const d1 = norm(sub(ring[2]!, ring[1]!));
    const right = Math.abs(d0.x * d1.x + d0.y * d1.y) < 0.2;
    if (right && la <= ECKKERN_LEG_MAX && lb <= ECKKERN_LEG_MAX && la >= ECKKERN_LEG_MIN && lb >= ECKKERN_LEG_MIN) {
      const length = la + lb;
      const typologyId = chooseFamily({ width: wOf(0), length, startGable: gables.start, endGable: gables.end, corner: true, laubengang: true, eckkern: true }, global.blockPlanConfig);
      if (typologyId !== GENERIC_ID) {
        const seg: SegBlock = { centerline: [ring[0]!, ring[1]!, ring[2]!], widths: [wOf(0), wOf(1)], corner: true, startGable: gables.start, endGable: gables.end, typologyId, length };
        return segBlocksToSpecs([seg], floors, (p) => p, true).map((b) => ({ ...template, ...b, floorFunctionIds: template?.floorFunctionIds }));
      }
    }
  }
  const lg = Array.from({ length: Math.max(0, sides) }, (_, k) => laubengangFor(wOf(k), lgSides?.[k] ?? laubengang));
  // Nordrichtung im Gebäuderahmen (Galerieseite des Laubengangs je Arm, Regel LG-7)
  // Knotenmodul (Dok. 70): Kerntiefe des Eckkerns im Keil nach Geschosszahl (Krankentragen-Aufzug), Standard-Geschosshöhen
  // Länge des Keils für den tieferen Kern (Krankentragen-Aufzug) auslegen: die Geschosszahl ändert sich nach der Segmentierung noch
  // (Höhenstaffelung); building.ts rechnet die Kerntiefe dann mit der endgültigen Zahl – reichte die Verlängerung s dafür nicht, blieb der
  // Keil ohne Teilung und ohne Grundriss (Eck-Matrix 02.12.2026: 102°-Ecken der Parallelogramme 70×70 und 90×60, 6 Geschosse)
  const knotCoreD = Math.max(keilCoreDepth(floors, DEFAULT_INPUTS.firstFloorHeight ?? 3.5, DEFAULT_INPUTS.floorHeight ?? 3), keilCoreDepth(KNOT_SEG_FLOORS, DEFAULT_INPUTS.firstFloorHeight ?? 3.5, DEFAULT_INPUTS.floorHeight ?? 3));
  // Büro/Beherbergung ohne Wohngeschosse: tiefe Läufe als lange Abschnitte mit eigenen Kernen (Dok. 121 N2)
  const fns = template?.floorFunctionIds ?? [];
  const openPlan = fns.length > 0 && fns.every((id) => id === 'commercial' || !!officeSpec(id) || !!lodgingSpec(id)) && fns.some((id) => id !== 'commercial');
  let segs = segmentRun(ring, closed, width, global.blockPlanConfig, gables, { laubengang: lg, ...(widths?.length ? { widths } : {}), north: rotate({ x: 0, y: 1 }, -rotationDeg), ...(galleryCourt?.length ? { galleryCourt } : {}), knotCoreD, ...(keepEnds ? { keepEnds: true } : {}), ...(openPlan ? { openPlan: true, noKnots: true } : {}) });
  // Hotel/Wohnheim-Turm mit Zentralkern unter 34 m (unabhängige Prüfung 16.12.): die Spänner-Teilung des Rings braucht längere Seiten –
  // dann wie beim Büro ein Ring aus Gliedern (skeletonRun), die Zimmer ordnet floorplan.ts einbündig zum Kern
  if (!segs && closed && sides >= 1 && fns.length > 0 && fns.every((id) => id === 'commercial' || !!lodgingSpec(id)) && fns.some((id) => !!lodgingSpec(id))) {
    const sk = skeletonRun(pts, closed, width, gables, Array.from({ length: sides }, (_, k) => wOf(k)));
    if (sk) return segBlocksToSpecs(sk, floors, (p) => p, true).map((b) => ({ ...template, ...b, floorFunctionIds: template?.floorFunctionIds }));
  }
  if (!segs) return null;
  // Dok. 81 §18: gerader Laubengang im Hochhaus bis 30 m, wo das Land Weg C kennt – ab 40 m Abschnitte mit zwei Treppenräumen
  if (!closed && ring.length === 2 && hochhaus && !!global.blockPlanConfig.hochhausWegC && ffh + (floors - 2) * fh <= HOCHHAUS_C_MAX_M + 1e-9 && segs.length && segs.every((b) => b.laubengang && !b.corner)) {
    const c = segmentLaubengangC(ring, wOf(0), global.blockPlanConfig, gables, !!segs[0]!.courtGallery);
    if (c) segs = c;
  }
  return segBlocksToSpecs(segs, floors, (p) => p, true).map((b) => ({ ...template, ...b, floorFunctionIds: template?.floorFunctionIds }));
}

/**
 * Dok. 81 §18: Laubengang-Abschnitte mit Weg C (zwei Treppenräume an der Galerie, ein Kern mit Aufzügen): 40–44 m. Beide Treppen
 * stehen höchstens rund 13 m vom Galerieende (Stich ≤ 15 m); der Feuerwehraufzug am Kern K1-G erreicht dann die fernste Wohnung am
 * anderen Ende nur bis rund 44 m Abschnittslänge in 50 m Lauflinie (Messung 26.11.2026, 11 m tief: 44 m 49 m, 48 m Stich 15,75 m,
 * 52 m 54,6 m; 46 m ohne Grundriss; 10,5 m tief ohne Grundriss).
 */
export const LG_BLOCK_HH_C = { min: 40, max: 44 } as const;
/** Dok. 81 §24: längster Laubengang-Abschnitt mit drei Kernen (Feuerwehraufzug in der Mitte, 50 m Lauflinie) */
export const LG_BLOCK_HH_C3_MAX = 69;
/** Laubengang-Abschnitt mit Weg A neben einem mit Weg C (ein Kern K1-G; Messung 26.11.2026: 24 m ohne Teilung, 30 m planbar) */
export const LG_HH_A = { min: 30, max: 36 } as const;

/**
 * Dok. 81 §18 (Nutzer 26.11.2026: „automatisch ab 40 m“): gerader Laubengang – ein Abschnitt mit Weg C (40–44 m), zwei gleiche
 * (80–88 m), dazwischen (70–80 m) ein Abschnitt mit Weg C am Anfang und einer mit Weg A (30–36 m) am Ende. null: wie bisher (Weg A).
 */
function segmentLaubengangC(pts: V[], width: number, cfg: GlobalInputs['blockPlanConfig'], gables: { start: boolean; end: boolean }, courtGallery: boolean): SegBlock[] | null {
  const [a, b] = pts;
  const L = dist(a, b);
  let lengths: number[] | null = null;
  if (L >= LG_BLOCK_HH_C.min - 1e-6 && L <= LG_BLOCK_HH_C.max + 1e-6) lengths = [L];
  // Dok. 81 §24: 45–69 m ein Abschnitt mit drei Kernen (Treppenraum an jedem Ende, Aufzugskern in der Mitte)
  else if (L > LG_BLOCK_HH_C.max && L <= LG_BLOCK_HH_C3_MAX + 1e-6) lengths = [L];
  else if (L >= 2 * LG_BLOCK_HH_C.min - 1e-6 && L <= 2 * LG_BLOCK_HH_C.max + 1e-6) lengths = [L / 2, L / 2];
  else if (L > LG_BLOCK_HH_C.max && L < 2 * LG_BLOCK_HH_C.min) {
    const h = Math.max(LG_HH_A.min, L - LG_BLOCK_HH_C.max);
    if (h <= LG_HH_A.max + 1e-6 && L - h >= LG_BLOCK_HH_C.min - 1e-6) lengths = [L - h, h];
  }
  if (!lengths) return null;
  const out: SegBlock[] = [];
  let s0 = 0;
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i]!;
    const p0 = add(a, mul(sub(b, a), s0 / L));
    const p1 = i === lengths.length - 1 ? b : add(a, mul(sub(b, a), (s0 + len) / L));
    s0 += len;
    const wegC = len >= LG_BLOCK_HH_C.min - 1e-6;
    const ctx = { width, length: len, startGable: i === 0 && gables.start, endGable: i === lengths.length - 1 && gables.end, corner: false, laubengang: true, ...(wegC ? { hochhausC: true } : {}) };
    const typologyId = chooseFamily(ctx, cfg);
    if (!isLaubengangId(typologyId) || isLaubengangCId(typologyId) !== wegC) return null;
    out.push({ centerline: [p0, p1], widths: [width], corner: false, laubengang: true, ...(courtGallery ? { courtGallery: true } : {}), startGable: ctx.startGable, endGable: ctx.endGable, typologyId, length: len });
  }
  return out;
}

/** Mittelgang-Abschnitte (Dok. 63): bevorzugt 25 m, 23–28 m – ein Kern je Abschnitt (Giebelspänner) */
export const MG_BLOCK = { min: 23, preferred: 25, max: 28 } as const;
/**
 * Dok. 78 G3: Mittelgang-Abschnitte im Hochhaus – der Hochhauskern ist 9,40 statt 5,125 m breit: 26–34 m, bevorzugt 30 m (ein Kern je
 * Abschnitt; Stichflur vom Vorraum bis zum Flurende unter 15 m, Nr. 4.3.3)
 */
export const MG_BLOCK_HH = { min: 26, preferred: 30, max: 34 } as const;
/**
 * Dok. 78 § 4.4 / Dok. 81 Phase G: Mittelgang im Hochhaus mit Weg C (MG-2, zwei Treppenräume je Abschnitt, bis 30 m, nur wo das Land ihn
 * kennt: BlockPlanConfig.hochhausWegC). Untergrenze: zwei Giebelwohnungen im Nordband (je 8,80 m), K3-F (9,40 m) und K3-T (5,50 m)
 * nebeneinander (kurze Abschnitte ohne einseitige Wohnung zwischen den Kernen, Dok. 81 §17; gemessen 34 m); Obergrenze: Feuerwehraufzug
 * am Kern K3-F an einem Ende höchstens 50 m Lauflinie (Messung 25.11.2026, K3-F gespiegelt: 60 × 17 m 51,65 m, 48 × 16 m 38,65 m).
 */
export const MG_BLOCK_HH_C = { min: 34, preferred: 48, max: 56 } as const;
/**
 * Dok. 81 §17: kürzester Abschnitt mit Weg C, der nur am Anfang einen Giebel hat (an der Haustrennwand gilt das Giebelmaß der
 * Nordwohnung nicht; gemessen 64 × 16 m = 2 × 32 m).
 */
export const MG_C_PAIR_MIN = 32;
/** ab 2 × 38 m zwei Abschnitte mit Weg C, die je eine einseitige Wohnung zwischen den Kernen haben; darunter trägt ein Abschnitt mit Weg C
 *  und einer mit Weg A mehr Wohnungen bei weniger Kernfläche (Messung 26.11.2026: 70 × 16 m zwei Abschnitte mit Weg C je 7 Wohnungen, Kernanteil 29 %) */
export const MG_C_TWO_MIN = 38;
/** längster Mittelgang-Abschnitt mit Weg A neben einem Weg-C-Abschnitt (Kern K1-M, Stich zum offenen Gang höchstens 15 m; mit einem
 *  Giebel gemessen 27 m, 28 m wurde Weg B) */
export const MG_HH_A_MAX = 27;
/** zwei Mittelgang-Abschnitte nur bis zu dieser Tiefe (tiefer werden die durchgesteckten Eckwohnungen an der Haustrennwand 4–5-Zi-Felder
 *  ohne Grundriss, Messreihe 20.11.2026) */
export const MG_TWO_MAX_W = 16;
/** ein einzelner Mittelgang-Abschnitt erst ab dieser Länge (23 m: Nordwohnung 8,65 × 6,0 m ohne Grundriss) */
export const MG_ONE_MIN_L = 24;
/** längster Mittelgang-Abschnitt mit einem Kern (Nutzer 18.12.2026: tiefe Wohnzeilen immer mit Mittelflur; gemessen 18.12.2026 bei 16,5 m: 28–42 m planen alle, 44 und 46 m nicht) */
export const MG_ONE_MAX_L = 42;

/** Gerade Linie in gleich lange Mittelgang-Abschnitte teilen; null, wenn kein Abschnitt in MG_BLOCK passt */
function segmentMittelgang(pts: V[], width: number, cfg: GlobalInputs['blockPlanConfig'], gables: { start: boolean; end: boolean }, hochhaus = false, wegC = false): SegBlock[] | null {
  // Weg C zuerst (lange Abschnitte mit zwei Treppenräumen, ohne Sprinkler); passt keine Zahl, die Abschnitte mit einem Kern
  if (wegC) return segmentMittelgangMixedC(pts, width, cfg, gables) ?? segmentMittelgangBy(pts, width, cfg, gables, MG_BLOCK_HH_C) ?? segmentMittelgang(pts, width, cfg, gables, hochhaus, false);
  return segmentMittelgangBy(pts, width, cfg, gables, hochhaus ? MG_BLOCK_HH : MG_BLOCK, hochhaus);
}

/**
 * Dok. 81 §17: Längen von 58 bis unter 2 × {@link MG_C_TWO_MIN} m: am Anfang ein Abschnitt mit Weg C (mindestens {@link MG_C_PAIR_MIN} m),
 * am Ende einer von 26 bis {@link MG_HH_A_MAX} m für Weg A (ohne Sprinkler). null, wenn das nicht aufgeht (unter 58 m, ab 76 m).
 */
function segmentMittelgangMixedC(pts: V[], width: number, cfg: GlobalInputs['blockPlanConfig'], gables: { start: boolean; end: boolean }): SegBlock[] | null {
  const [a, b] = pts;
  const L = dist(a, b);
  if (L >= 2 * MG_C_TWO_MIN - 1e-6) return null;
  const h = Math.min(MG_HH_A_MAX, L - MG_C_PAIR_MIN);
  if (h < MG_BLOCK_HH.min - 1e-6) return null;
  return segmentMittelgangAt(pts, width, cfg, gables, [L - h, h]);
}

/** Linie in Abschnitte der gegebenen Längen (Summe = Linienlänge) teilen; null, wenn die Familienwahl keinen Mittelgang liefert */
function segmentMittelgangAt(pts: V[], width: number, cfg: GlobalInputs['blockPlanConfig'], gables: { start: boolean; end: boolean }, lengths: number[]): SegBlock[] | null {
  const [a, b] = pts;
  const L = dist(a, b);
  const out: SegBlock[] = [];
  let s0 = 0;
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i]!;
    const p0 = add(a, mul(sub(b, a), s0 / L));
    const p1 = i === lengths.length - 1 ? b : add(a, mul(sub(b, a), (s0 + len) / L));
    s0 += len;
    const ctx = { width, length: len, startGable: i === 0 && gables.start, endGable: i === lengths.length - 1 && gables.end, corner: false, mittelgang: true };
    const typologyId = chooseFamily(ctx, cfg);
    if (!isMittelgangId(typologyId)) return null;
    out.push({ centerline: [p0, p1], widths: [width], corner: false, startGable: ctx.startGable, endGable: ctx.endGable, typologyId, length: len });
  }
  return out;
}

function segmentMittelgangBy(pts: V[], width: number, cfg: GlobalInputs['blockPlanConfig'], gables: { start: boolean; end: boolean }, B: { min: number; preferred: number; max: number }, hochhaus = true): SegBlock[] | null {
  const [a, b] = pts;
  const L = dist(a, b);
  // Abschnittszahl mit der Länge nächst dem bevorzugten Maß (alle zulässigen Zahlen geprüft)
  let cnt: number | undefined;
  for (let c = Math.max(1, Math.ceil(L / B.max - 1e-9)); c <= Math.floor(L / B.min + 1e-9); c++)
    if (cnt === undefined || Math.abs(L / c - B.preferred) < Math.abs(L / cnt - B.preferred)) cnt = c;
  // höchstens zwei Abschnitte: jeder hat dann einen Giebel; Mittelstücke ohne Giebel trägt der Giebelspänner des Generators nicht
  // verlässlich (Messreihe 20.11.2026) – längere Gebäude teilen wie ohne Mittelgang (resegment)
  // ein langer Abschnitt mit einem Kern (Rettungsweg vom Flurende zum Treppenraum ≤ 35 m), wo zwei Abschnitte nicht gehen
  if (!hochhaus && L > B.max + 1e-6 && L <= MG_ONE_MAX_L + 1e-6 && (!cnt || cnt > 2 || (cnt === 2 && width > MG_TWO_MAX_W + 1e-6))) cnt = 1;
  else if (!cnt || cnt > 2 || (cnt === 2 && width > MG_TWO_MAX_W + 1e-6 && !hochhaus) || (cnt === 1 && L < (hochhaus ? B.min : MG_ONE_MIN_L) - 1e-6)) return null;
  const out: SegBlock[] = [];
  for (let i = 0; i < cnt; i++) {
    const p0 = add(a, mul(sub(b, a), i / cnt));
    const p1 = add(a, mul(sub(b, a), (i + 1) / cnt));
    const ctx = { width, length: L / cnt, startGable: i === 0 && gables.start, endGable: i === cnt - 1 && gables.end, corner: false, mittelgang: true };
    const typologyId = chooseFamily(ctx, cfg);
    if (!isMittelgangId(typologyId)) return null;
    out.push({ centerline: [p0, p1], widths: [width], corner: false, startGable: ctx.startGable, endGable: ctx.endGable, typologyId, length: L / cnt });
  }
  return out;
}

/** Geschosse, Höhen, Nutzungen und Dach eines einfachen Gebäudes als Vorlage für die Abschnitte beim ersten Teilen */
export function basicAsBlockTemplate(d: BasicDetailing): Partial<Block> {
  const fl = d.floors;
  return {
    numberOfFloors: fl.length,
    firstFloorHeight: fl[0]?.height ?? 4,
    floorHeight: fl[1]?.height ?? fl[0]?.height ?? 3,
    floorFunctionIds: fl.map((f) => f.functionId || 'apartments'),
    ...(d.roof ? { roof: d.roof } : {}),
  };
}

/**
 * Laubengang je Seite aus den bisherigen Abschnitten: eine Seite gilt als Laubengang, wenn ein Laubengang-Abschnitt auf ihr lag
 * (Stichproben entlang der Seite, nächstgelegenes paralleles Segment der alten Mittellinien); sonst undefined (automatisch).
 */
function legacyLaubengangSides(cl: V[], blocks: readonly DetailedDetailing['blocks'][number][]): (boolean | undefined)[] | undefined {
  if (!blocks.some((bl) => isLaubengangId(bl.typologyId))) return undefined;
  const closed = isClosed(cl);
  const ring = closed ? cl.slice(0, -1) : cl;
  const sides = closed ? ring.length : ring.length - 1;
  const segs = blocks.flatMap((bl) =>
    bl.centerline.slice(0, -1).map((a, i) => ({ a, b: bl.centerline[i + 1], lg: isLaubengangId(bl.typologyId) })),
  ).filter((sg) => dist(sg.a, sg.b) > 1e-6);
  return Array.from({ length: sides }, (_, k) => {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    const d = norm(sub(b, a));
    let lg = false;
    for (const t of [0.15, 0.35, 0.5, 0.65, 0.85]) {
      const p = add(a, mul(sub(b, a), t));
      let best: (typeof segs)[number] | null = null;
      let bd = Infinity;
      for (const sg of segs) {
        const ab = sub(sg.b, sg.a);
        const u = Math.max(0, Math.min(1, dot(sub(p, sg.a), ab) / Math.max(dot(ab, ab), 1e-9)));
        const q = add(sg.a, mul(ab, u));
        const score = dist(p, q) + 20 * (1 - Math.abs(dot(norm(ab), d)));
        if (score < bd) {
          bd = score;
          best = sg;
        }
      }
      if (best?.lg) lg = true;
    }
    return lg ? true : undefined;
  });
}

/**
 * Stimmen die Tiefen der bisherigen Abschnitte mit den Tiefen je Seite überein? Jedes Segment einer Abschnitts-Mittellinie wird der
 * nächstgelegenen parallelen Seite zugeordnet; seine Tiefe (Block.widths, sonst die bisherige Gebäudetiefe `oldWidth`) muss der Tiefe
 * dieser Seite (`widths`, sonst `width`) entsprechen. Nein, wenn der Footprint Tiefen trägt, mit denen die Abschnitte nicht
 * zugeschnitten sind (z. B. eine Liste ohne changedParameter 'width') – dann wird neu zugeschnitten statt einen widersprüchlichen
 * Zustand zu liefern.
 */
function blocksMatchSideWidths(cl: V[], blocks: readonly DetailedDetailing['blocks'][number][], widths: readonly number[] | undefined, width: number, oldWidth: number): boolean {
  const closed = isClosed(cl);
  const ring = closed ? cl.slice(0, -1) : cl;
  const sides = closed ? ring.length : ring.length - 1;
  if (sides < 1) return true;
  const sideSegs = Array.from({ length: sides }, (_, k) => ({ a: ring[k], b: ring[(k + 1) % ring.length] }));
  for (const bl of blocks) {
    for (let i = 0; i + 1 < bl.centerline.length; i++) {
      const a = bl.centerline[i];
      const b = bl.centerline[i + 1];
      if (dist(a, b) < 1e-6) continue;
      const d = norm(sub(b, a));
      const m = mul(add(a, b), 0.5);
      let best = 0;
      let bd = Infinity;
      sideSegs.forEach((sg, k) => {
        const ab = sub(sg.b, sg.a);
        const u = Math.max(0, Math.min(1, dot(sub(m, sg.a), ab) / Math.max(dot(ab, ab), 1e-9)));
        const score = dist(m, add(sg.a, mul(ab, u))) + 20 * (1 - Math.abs(dot(norm(ab), d)));
        if (score < bd) {
          bd = score;
          best = k;
        }
      });
      const want = widths?.[best] ?? width;
      const have = bl.widths?.[i] ?? oldWidth;
      if (Math.abs(want - have) > 1e-3) return false;
    }
  }
  return true;
}

/** ausdrücklicher Schalter je Seite vor dem übernommenen Laubengang der alten Abschnitte */
function mergeLegacyLaubengang(
  own: readonly (boolean | null | undefined)[] | undefined,
  legacy: readonly (boolean | undefined)[] | undefined,
): (boolean | null | undefined)[] | undefined {
  if (!legacy?.length) return own?.slice();
  const n = Math.max(own?.length ?? 0, legacy.length);
  return Array.from({ length: n }, (_, k) => {
    const v = own?.[k];
    return v === true || v === false ? v : legacy[k];
  });
}

/**
 * Lärmwerte je Seite eines alten Blocks an gleicher Lage für einen neuen Abschnitt (Regel UMW-L12): wie die App (environment.ts
 * carryOverrides) – Anfangs- und Endpunkt der Mittellinie höchstens 3 m bzw. ein Viertel der Blocklänge entfernt, bei umgekehrtem Lauf
 * tauschen links/rechts und Anfang/Ende. Ohne passenden Block entfallen sie (nie an einem falschen Abschnitt).
 */
export function carryNoise(blocks: readonly Block[], service: readonly (SideNoiseMap | undefined)[], cl: readonly V[]): { sideNoise?: SideNoiseMap; serviceNoise?: SideNoiseMap } {
  const hit = noiseSourceBlock(blocks, service, cl);
  if (!hit) return {};
  const swap: Record<string, string> = { left: 'right', right: 'left', start: 'end', end: 'start' };
  const map = (r: SideNoiseMap | undefined): SideNoiseMap | undefined =>
    r && hit.reversed ? (Object.fromEntries(Object.entries(r).map(([k, v]) => [swap[k] ?? k, v])) as SideNoiseMap) : r;
  // eigene Angaben nur bei gleicher Lage (wie die App), Werte des Umweltdienstes auch über die Seitenlage (nicht gespeichert)
  const own = hit.loose ? undefined : map(blocks[hit.i]!.sideNoise);
  const svc = map(service[hit.i]);
  return { ...(own ? { sideNoise: own } : {}), ...(svc ? { serviceNoise: svc } : {}) };
}

/**
 * Alter Block, dessen Lärmwerte ein neuer Abschnitt übernimmt (carryNoise): gleiche Lage (`loose` fehlt) oder überdeckende Strecke
 * (`loose`, nur Werte des Umweltdienstes); `reversed`: umgekehrter Lauf (links/rechts und Anfang/Ende tauschen). null ohne Treffer.
 */
export function noiseSourceBlock(blocks: readonly Block[], service: readonly (SideNoiseMap | undefined)[], cl: readonly V[]): { i: number; reversed: boolean; loose?: true } | null {
  if (cl.length < 2) return null;
  const n0 = cl[0]!;
  const n1 = cl[cl.length - 1]!;
  let best: { i: number; reversed: boolean; err: number; loose?: true } | null = null;
  blocks.forEach((bl, i) => {
    if (!bl.sideNoise && !service[i]) return;
    const p = bl.centerline;
    if (p.length < 2) return;
    const p0 = p[0]!;
    const p1 = p[p.length - 1]!;
    const tol = Math.max(3, dist(p0, p1) / 4);
    const fw = Math.max(dist(p0, n0), dist(p1, n1));
    const rv = Math.max(dist(p0, n1), dist(p1, n0));
    const m = fw <= tol && fw <= rv ? { reversed: false, err: fw } : rv <= tol ? { reversed: true, err: rv } : null;
    if (m && (!best || m.err < best.err)) best = { i, ...m };
  });
  const hit = (best as { i: number; reversed: boolean; err: number; loose?: true } | null) ?? looseNoiseMatch(blocks, service, cl);
  return hit ? { i: hit.i, reversed: hit.reversed, ...(hit.loose ? { loose: true as const } : {}) } : null;
}

/**
 * Werte des Umweltdienstes für einen neu zugeschnittenen Abschnitt ohne alten Block an gleicher Lage (z. B. Laubengang-Alternative
 * mit anderen Abschnittsgrenzen): der alte Block, dessen parallele Segmente die meiste Länge des neuen Abschnitts überdecken (Abstand
 * der Mittellinien ≤ 2 m); Laufrichtung nach dem Skalarprodukt.
 */
function looseNoiseMatch(blocks: readonly Block[], service: readonly (SideNoiseMap | undefined)[], cl: readonly V[]): { i: number; reversed: boolean; err: number; loose: true } | null {
  let best: { i: number; reversed: boolean; cover: number } | null = null;
  blocks.forEach((bl, i) => {
    if (!service[i]) return;
    let cover = 0;
    let dirSum = 0;
    for (let k = 0; k + 1 < cl.length; k++) {
      const a = cl[k]!;
      const b = cl[k + 1]!;
      const len = dist(a, b);
      if (len < 1e-6) continue;
      const d = norm(sub(b, a));
      for (let j = 0; j + 1 < bl.centerline.length; j++) {
        const p = bl.centerline[j]!;
        const q = bl.centerline[j + 1]!;
        const lq = dist(p, q);
        if (lq < 1e-6) continue;
        const e = norm(sub(q, p));
        const c = dot(d, e);
        if (Math.abs(c) < 0.95) continue;
        // seitlicher Abstand und Überdeckung längs
        const lat = Math.abs((a.x - p.x) * e.y - (a.y - p.y) * e.x);
        if (lat > 2) continue;
        const t0 = dot(sub(a, p), e);
        const t1 = dot(sub(b, p), e);
        const ov = Math.max(0, Math.min(Math.max(t0, t1), lq) - Math.max(Math.min(t0, t1), 0));
        cover += ov;
        dirSum += c * ov;
      }
    }
    if (cover > 1 && (!best || cover > best.cover)) best = { i, reversed: dirSum < 0, cover };
  });
  const b = best as { i: number; reversed: boolean; cover: number } | null;
  return b ? { i: b.i, reversed: b.reversed, err: 0, loose: true } : null;
}

function relayoutBuilding(
  b: Building,
  blockSpecs: BlockSpec[],
  points: V[],
  width: number,
  global: GlobalInputs,
  distribution = b.targets?.targetUnitDistribution,
  heights?: { first: number; floor: number },
  widths?: number[],
): Building {
  const det = b.detailing as DetailedDetailing;
  const first = heights?.first ?? det.blocks?.[0]?.firstFloorHeight ?? 4;
  const floor = heights?.floor ?? det.blocks?.[0]?.floorHeight ?? 3;
  const res = assembleBuilding({
    id: b.id,
    points,
    width,
    ...(widths?.length ? { widths } : {}),
    blocks: blockSpecs,
    firstFloorHeight: first,
    floorHeight: floor,
    targetUnitDistribution: distribution ?? resolveInputs({}).targetUnitDistribution,
    cfg: global.blockPlanConfig,
    position: { x: 0, y: 0 },
    properties: b.properties,
    facadeAlignment: det.facadeAlignment,
    rotation: b.transformation.rotation ?? 0,
  }).building;
  res.transformation = { position: { ...b.transformation.position }, rotation: b.transformation.rotation ?? 0 };
  const fp = res.footprint as PolylineFootprint;
  // Fugen und verdeckte Strecken eines Verbundteils bleiben (Dok. 69)
  if (b.footprint.type === 'polyline' && b.footprint.joints) fp.joints = { ...b.footprint.joints };
  if (b.footprint.type === 'polyline' && b.footprint.gableMitre) fp.gableMitre = { ...b.footprint.gableMitre };
  if (b.footprint.type === 'polyline' && b.footprint.cuts?.length) fp.cuts = b.footprint.cuts.map((c) => ({ ...c }));
  if (b.footprint.type === 'polyline' && b.footprint.covered?.length) fp.covered = b.footprint.covered.map((c) => ({ a: { ...c.a }, b: { ...c.b } }));
  if (b.footprint.type === 'polyline' && b.footprint.facadeRuns?.length) fp.facadeRuns = b.footprint.facadeRuns.map((r) => ({ a: { ...r.a }, b: { ...r.b }, d: r.d }));
  if (b.footprint.type === 'polyline' && b.footprint.alignment !== 'center') {
    // keep the user's reference line and alignment
    fp.points = b.footprint.points.map((p) => ({ ...p }));
    fp.alignment = b.footprint.alignment;
  }
  return res;
}

/** Abstand Punkt ↔ Strecke */
function segDist(p: V, a: V, b: V): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** /compute/regenerate-building */
/** Knickpunkte der Eckabschnitte, deren Eckteilung keine Regel einhält (alle Felder fit „Ecke“, teilungCheck.ts) */
function badCorners(b: Building): V[] {
  const bl = b.detailing?.type === 'detailed' ? (b.detailing as DetailedDetailing).blocks ?? [] : [];
  return bl
    .filter((x) => x.centerline.length === 3 && x.typologyId !== KEIL_ID && x.typologyId !== FUGE_ID && x.teilung?.access !== 'laubengang' && !isLaubengangId(x.typologyId) && !!x.teilung?.fields?.length && x.teilung.fields.every((f) => f.fit?.ok === false && f.fit.kind === 'Ecke'))
    .map((x) => x.centerline[1]!);
}

/**
 * Büro-Punkthaus (Dok. 121, Paritätsprüfung 16.12.2026): kleines kompaktes Vieleck unter 700 m² nur mit Bürogeschossen – vier
 * Büroeinheiten in der Fächerteilung des Wohn-Punkthauses (Kreuz/Windmühle), je Einheit Eingang vom Kern, WC und Teeküche, offene
 * Bürofläche (officeFan.ts). Ein Riegel quer durch den Umriss plante dort 70–80 % mit 12–24 Plätzen, die Einheiten 30–39 Plätze.
 * Die Teilung, wenn sie trägt, sonst null.
 */
function officeFanFor(poly: V[], fnIds: readonly (string | undefined)[], mix: { name: string; percentage: number }[], heights: number[] | undefined): FanDivision | null {
  if (polygonArea(poly) >= 700 || fnIds.length < 2 || !fnIds.slice(1).every((id) => !!officeSpec(id)?.workplaces)) return null;
  const fan = fanDivision(poly, mix, heights, { preferFour: true });
  if (!fan?.layout || fan.units.length < 3 || !fan.units.every((u) => !!u.arm)) return null;
  const lays = [...officeFanLayouts(fan).values()];
  return lays.every((L) => !L.findings.length && L.rooms.some((r) => r.kind === 'wc') && L.workplaces >= 4) ? fan : null;
}

/** K8: Ring-Footprint um den Zentralkern für ein massives rechteckiges Büro-Hochhaus (oberster Fußboden > 22 m), sonst null */
export function centralCoreFootprint(b: Building, fp: Footprint | undefined): Footprint | null {
  if (fp?.type !== 'polygon') return null;
  let q = fp.polygon.slice();
  if (q.length === 5 && Math.hypot(q[0]!.x - q[4]!.x, q[0]!.y - q[4]!.y) < 1e-3) q = q.slice(0, 4);
  const fl = b.detailing?.type === 'basic' ? b.detailing.floors ?? [] : [];
  if (fl.length < 2) return null;
  if (q.length >= 5) return compactCoreFootprint(q, fl) ?? compactCoreFootprint(q, fl, true);
  if (q.length !== 4) return null;
  // schiefes Viereck (Drachen, Trapez – Zufallsprüfung 16.12.2026: zwei Riegel planten 34 %): wie ein kompaktes Vieleck. Büro erst ab
  // 750 m²: kleinere Vierecke trugen als Großraum ohne Ring mehr Plätze (634 m²: 39 statt 26)
  const quadArea = Math.abs(q.reduce((t, p, i) => t + p.x * q[(i + 1) % 4]!.y - q[(i + 1) % 4]!.x * p.y, 0) / 2);
  if ((quadArea >= 750 || !fl.slice(1).every((f) => !!officeSpec(f.functionId)?.workplaces)) && q.some((p, i) => { const a = { x: q[(i + 1) % 4]!.x - p.x, y: q[(i + 1) % 4]!.y - p.y }, c = { x: q[(i + 3) % 4]!.x - p.x, y: q[(i + 3) % 4]!.y - p.y }; return Math.abs(a.x * c.x + a.y * c.y) > 0.2 * Math.hypot(a.x, a.y) * Math.hypot(c.x, c.y); })) return compactCoreFootprint(q, fl);
  const top = fl.slice(0, -1).reduce((t, f) => t + f.height, 0);
  if (top <= 22 + 1e-6) return null;
  const office = fl.slice(1).every((f) => !!officeSpec(f.functionId));
  const lsp = office ? null : lodgingSpec(fl[1]!.functionId);
  if (!office && !(lsp && fl.slice(1).every((f) => f.functionId === fl[1]!.functionId))) return null;
  for (let i = 0; i < 4; i++) {
    const a = { x: q[(i + 1) % 4]!.x - q[i]!.x, y: q[(i + 1) % 4]!.y - q[i]!.y }, c = { x: q[(i + 3) % 4]!.x - q[i]!.x, y: q[(i + 3) % 4]!.y - q[i]!.y };
    if (Math.abs(a.x * c.x + a.y * c.y) > 0.02 * Math.hypot(a.x, a.y) * Math.hypot(c.x, c.y)) return null;
  }
  const s0 = Math.hypot(q[1]!.x - q[0]!.x, q[1]!.y - q[0]!.y), s1 = Math.hypot(q[2]!.x - q[1]!.x, q[2]!.y - q[1]!.y);
  const m = Math.min(s0, s1), M = Math.max(s0, s1);
  // Büro: Lease Span 8,10–12,15 m, Kern mindestens 2 Felder (16,2 m) breit und höchstens 4 Felder lang. Hotel/Wohnheim: Zimmer
  // (halbe Tiefe des Mittelflurtyps) + Flur, Kern mindestens 12,1 m (zwei Hochhauskerne 6,05 m tief) und höchstens 26 m
  let w: number;
  if (office) {
    w = Math.min(12.15, (m - 16.2) / 2);
    // schlanker Turm 30–32 m (unabhängige Prüfung 16.12.: 30 × 30 m, 24 G. lief als Geschossplatte mit 85 m² Kern und Wänden): Kern
    // bis 13,8 m (zwei Sicherheitstreppen, Aufzugsgruppe, Schächte) bei 8,10 m Bürotiefe
    if (w < 8.1 - 1e-6 && m >= 13.8 + 2 * 8.1 - 1e-6) w = 8.1;
    if (w < 8.1 - 1e-6 || M - 2 * w > 32.4 + 1e-6) return null;
  } else {
    const room = (lsp!.use === "hotel" ? 16.5 : 15.5) / 2 - lsp!.corridor / 2;
    w = Math.round((room + lsp!.corridor) * 100) / 100;
    // schlanker Turm 28–30,4 m (unabhängige Prüfung 16.12.): Zimmer flacher (bis 6,3 m + Flur), der Kern behält seine 12,1 m
    if (m - 2 * w < 12.1 - 1e-6) w = Math.max(w - 1.5, Math.floor(((m - 12.1) / 2) * 100) / 100);
    if (m - 2 * w < 12.1 - 1e-6 || M - 2 * w > 26 + 1e-6) return null;
  }
  const h = w / 2;
  const unit = (p: { x: number; y: number }) => { const l = Math.hypot(p.x, p.y) || 1; return { x: p.x / l, y: p.y / l }; };
  const ring = q.map((p, i) => {
    const a = unit({ x: q[(i + 1) % 4]!.x - p.x, y: q[(i + 1) % 4]!.y - p.y }), c = unit({ x: q[(i + 3) % 4]!.x - p.x, y: q[(i + 3) % 4]!.y - p.y });
    return { x: Math.round((p.x + h * (a.x + c.x)) * 1000) / 1000, y: Math.round((p.y + h * (a.y + c.y)) * 1000) / 1000 };
  });
  return { type: 'polyline', points: [...ring, ring[0]!], width: Math.round(w * 1000) / 1000, alignment: 'center' } as Footprint;
}

/**
 * Kompaktes konvexes Vieleck/Rundbau Ø 24–36 m für Büro, Hotel, Wohnheim (dritte Paritätsprüfung 16.12.2026: ein Riegel quer plante nur
 * rund 60 % des Umrisses): Ring in Bürotiefe bzw. Zimmer + Flur um einen Zentralkern wie beim rechteckigen Turm (K8). Der Kern ist das
 * größte Rechteck im inneren Vieleck (building.ts centralCoreRing); mindestens 8 m, im Hochhaus 12,1 m.
 */
function compactCoreFootprint(q0: V[], fl: { height: number; functionId: string }[], small = false): Footprint | null {
  // Rundbau: auf acht gleichmäßig verteilte Ecken (Ringglieder ≥ 3 m)
  const q = ensureCCW(q0.length > 8 ? Array.from({ length: 8 }, (_, i) => q0[Math.round((i * q0.length) / 8) % q0.length]!) : q0);
  // konvex und kompakt (Seitenverhältnis des umschließenden Rechtecks ≤ 1,6; Büro bis 46 m – Zufallsprüfung 16.12.2026: frei gezeichnete
  // Vielecke 25–45 m wurden in Riegel mit 30–40 % ungeplantem Rest zerlegt; Hotel/Wohnheim bis 37 m, darüber trägt die Zerlegung mehr Zimmer)
  for (let i = 0; i < q.length; i++) {
    const a = q[i]!, b = q[(i + 1) % q.length]!, c = q[(i + 2) % q.length]!;
    // leicht eingeknickte Ecken (frei gezeichnet, bis 15°) gelten noch als konvex
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < -Math.sin((15 * Math.PI) / 180) * Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y) - 1e-6) return null;
  }
  // umschließendes Rechteck in der Lage mit der kleinsten Fläche (frei gezeichnete, gedrehte Vielecke, Zufallsprüfung 16.12.2026)
  let bw = Infinity, bh = Infinity;
  for (let i = 0; i < q.length; i++) {
    const a = q[i]!, b = q[(i + 1) % q.length]!, L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const us = q.map((p) => p.x * u.x + p.y * u.y), vs = q.map((p) => -p.x * u.y + p.y * u.x);
    const w0 = Math.max(...us) - Math.min(...us), h0 = Math.max(...vs) - Math.min(...vs);
    if (w0 * h0 < bw * bh - 1e-6) { bw = w0; bh = h0; }
  }
  const top = fl.slice(0, -1).reduce((t, f) => t + f.height, 0);
  const hh = top > 22 + 1e-6;
  const lodging = !fl.slice(1).every((f) => !!officeSpec(f.functionId)?.workplaces);
  // schlankes Hochhaus-Vieleck Ø 21–23 (Achteck Ø 24 über Eck, 16.12.2026: lief als Punkthaus, 96-m²-Kern neben vier Büros, 28 % NUF)
  // (nur Büro: 6 m Ring tragen 4,5-m-Zellen + Flur, für Zimmer mit Bad zu flach)
  // gestreckte Platte bis 1 : 2,2 und 50 m (Fünfeck 48 × 24: 41 % → voll geplant) (zwei Bürobänder um einen langen Mittelkern; Zufallsprüfung 16.12.2026: Fünfeck 47 × 26 m
  // als Riegel 7 AP, als Platte 42 AP)
  // Hotel/Wohnheim-Punkthaus ab 20 m (Paritätsprüfung 16.12.2026: Fünfeck 30 × 21 m wurde ein L um einen offenen Hof mit 7 Zimmern):
  // Ring 6,6 m = Flur 1,4 + Zimmermodul 5,2 (Bad 2,4 + Zimmer), innen 7 m für den Kern
  // kleines kompaktes Vieleck unter 600 m² mit Ø 23–28 (Zufallsprüfung 16.12.2026, Fünfeck 480 m²: kein 7-m-Kern im 6,5-m-Ring, als L um
  // einen offenen Hof 10 Zimmer) – nur als Rückfall, wenn der normale Ring keinen Kern findet (sonst R27 Seed 7: 14 → 11 Zimmer)
  const smallLodging = lodging && !hh && Math.min(bw, bh) >= 20 && (Math.min(bw, bh) < 23 || (small && Math.abs(polygonArea(q)) < 600));
  if (Math.max(bw, bh) / Math.min(bw, bh) > 2.2 || (Math.min(bw, bh) < (hh && fl.slice(1).every((f) => !!officeSpec(f.functionId)?.workplaces) ? 21 : 23) && !smallLodging) || Math.max(bw, bh) > 50) return null;
  const lodgingWide = lodging && (Math.max(bw, bh) / Math.min(bw, bh) > 1.6 || Math.max(bw, bh) > 37);
  // Handel/Gastro (offene Fläche) und Gemeinbedarf behalten ihre Riegel
  const office = fl.slice(1).every((f) => !!officeSpec(f.functionId)?.workplaces);
  const lsp = office ? null : lodgingSpec(fl[1]!.functionId);
  if (!office && !(lsp && fl.slice(1).every((f) => f.functionId === fl[1]!.functionId))) return null;
  // Hochhaus unter Ø 34 (22–60 m, ein Sicherheitstreppenraum genügt): ein Hochhauskern mit Sicherheitstreppe, Vorraum, Feuerwehraufzug
  // und Aufzug ab 8,5 m – mit 12,1 m (zwei Kerne) passte er erst ab Ø 34, darunter zerfiel der Turm in Riegel (Achteck Ø 32, 14 G.:
  // zwei Häuser mit zusammen 13 Arbeitsplätzen je Geschoss)
  // schlankes Vieleck unter Ø 23: der Hochhauskern selbst braucht nur 6,80 × 6,05 m (officeCore HH_CORE_L/W) – 7 m genügen
  const coreMin = smallLodging ? 6 : hh ? (Math.min(bw, bh) < 23 && top <= 60 ? 7 : Math.min(bw, bh) < 34 && top <= 60 ? 8.5 : 12.1) : 7;
  const std = office ? 12.15 : Math.round(((lsp!.use === 'hotel' ? 16.5 : 15.5) / 2 + lsp!.corridor / 2) * 100) / 100;
  // kleiner Umriss (Achteck/Fünfeck Ø 24, vierte/fünfte Paritätsprüfung 16.12.2026): schmalerer Ring, damit der Kern in die Mitte passt
  const lo = smallLodging ? 6.6 : Math.min(bw, bh) < 23 ? 6 : Math.min(bw, bh) < 28 ? 6.5 : office ? 7.5 : std - 1.5;
  for (let w = std; w >= lo - 1e-6; w = w - 0.25 < lo - 1e-6 && w > lo + 1e-6 ? lo : Math.round((w - 0.25) * 100) / 100) {
    const inner = insetPolygon(q, w);
    const mid = insetPolygon(q, w / 2);
      if (!inner || !mid || inner.polygon.length < 3 || mid.polygon.length !== q.length) continue;
    // verschobene Kernlage nur für Büro und das kleine Hotel/Wohnheim-Punkthaus (Zufallsprüfung 16.12.2026: Hotel 700–900 m² hatte als
    // Ring 3–4 Zimmer weniger als zerlegt)
    if (!innerCoreRect(inner.polygon, coreMin, office || smallLodging)) continue;
    // Hotel/Wohnheim über 37 m bzw. 1 : 1,6 (Zufallsprüfung 16.12.2026): nur, wenn die Mitte (Kern + Vorraum) höchstens 19 % des Umrisses
    // einnimmt – sonst trägt die Zerlegung mehr Zimmer (Fünfeck 45 × 30: Mitte 20 %, Ring 19 statt 25 Zimmer)
    if (lodgingWide && Math.abs(polygonArea(inner.polygon)) > 0.19 * Math.abs(polygonArea(q))) continue;
    const ring = mid.polygon.map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }));
    if (ring.some((p, i) => Math.hypot(ring[(i + 1) % ring.length]!.x - p.x, ring[(i + 1) % ring.length]!.y - p.y) < 3)) continue;
    return { type: 'polyline', points: [...ring, ring[0]!], width: w, alignment: 'center' } as Footprint;
  }
  return null;
}

/** Zimmer im ersten Obergeschoss aller Gebäude eines Ergebnisses (Hotel/Wohnheim) */
function lodgingRoomsOf(r: ComputeResult): number {
  if (!r.success) return -1;
  let n = 0;
  for (const o of r.plotraObjects) {
    if (o.type !== 'building' || (o as Building).detailing?.type !== 'detailed') continue;
    const md = ((o as Building).detailing as { meshDatas: LodgingMeshArg }).meshDatas;
    for (const [, L] of lodgingBlockLayouts(md, 1)) n += L.rooms.filter((x) => x.kind === 'guest' || x.kind === 'student').length;
  }
  return n;
}
type LodgingMeshArg = Parameters<typeof lodgingBlockLayouts>[0];

export function regenerateBuilding(req: RegenerateBuildingRequest): ComputeResult {
  let b = req.building;
  const global = resolveGlobalInputs(req.userProjectDefaults);
  const opts = req.options ?? {};
  const cp = opts.changedParameter;
  let fpIn = (opts.editedFootprint ?? b.footprint) as Footprint;
  let polygonFallback: (() => ComputeResult | null) | null = null;
  // Büro/Hotel/Wohnheim aus einem gezeichneten Vieleck: Riegel quer durch den Umriss als Alternative zum Stoß an einer spitzen Ecke
  let polygonBars: ((base: ComputeResult) => ComputeResult) | null = null;
  // Hochhaus-Zentralkern K8 (Dok. 121 Kernmuster): massives rechteckiges Büro-Hochhaus mit 32–52 m Seitenlänge → Ring in Bürotiefe
  // (8,10–12,15 m, einbündig) um einen Zentralkern; der Kern selbst entsteht in building.ts (properties.centralCore)
  {
    // Büro-Punkthaus vor dem Zentralkern-Ring: Achteck Ø 26 m (478 m²) trug als Ring 18 Plätze, als Punkthaus 31 (16.12.2026)
    const fanIds = b.detailing?.type === 'basic' ? (b.detailing.floors ?? []).map((f) => f.functionId) : [];
    const fanFirst = !opts.attach?.length && !opts.noPointHouse && fpIn?.type === 'polygon' && !!officeFanFor(fpIn.polygon, fanIds, (opts.targetUnitDistribution ?? b.targets?.targetUnitDistribution ?? DEFAULT_UNIT_DISTRIBUTION).targetDistribution, b.detailing?.type === 'basic' && b.detailing.floors?.length ? b.detailing.floors.map((f) => f.height) : undefined);
    const k8 = fanFirst || opts.centralCoreChecked === 'without' ? null : centralCoreFootprint(b, fpIn);
    // Hotel/Wohnheim (Zufallsprüfung 16.12.2026): der einhüftige Ring um den Zentralkern gegen die Fassung ohne ihn (Hofring, Zerlegung)
    // – Neuneck 918 m²: Ring 7,9 m 17 Zimmer, NUF/BGF 0,54; Hofring 12 m 22 Zimmer, 0,68. Es gilt die Fassung mit mehr Zimmern.
    // nur unter der Hochhausgrenze: der Hotel-/Wohnheimturm (K8, Prüfstand kernTueren 34 × 34 m) behält seinen Zentralkern – zerlegt
    // bekäme er Abschnittskerne ohne Sicherheitstreppenraum in der Mitte
    const fanTop = b.detailing?.type === 'basic' ? (b.detailing.floors ?? []).slice(0, -1).reduce((t, f) => t + f.height, 0) : 0;
    if (k8 && fanTop <= 22 + 1e-6 && !opts.centralCoreChecked && !opts.attach?.length && fpIn?.type === 'polygon' && fanIds.length > 1 && fanIds.slice(1).every((id) => !!lodgingSpec(id))) {
      const rWith = regenerateBuilding({ ...req, options: { ...opts, centralCoreChecked: 'with' } });
      const rWithout = regenerateBuilding({ ...req, options: { ...opts, centralCoreChecked: 'without' } });
      return lodgingRoomsOf(rWithout) > lodgingRoomsOf(rWith) ? rWithout : rWith;
    }
      if (k8) {
      fpIn = k8;
      b = { ...b, properties: { ...(b.properties ?? { isLocked: false, isVisible: true }), centralCore: true } as Building['properties'] };
    } else if ((b.properties as { centralCore?: boolean } | undefined)?.centralCore && fpIn?.type === 'polygon') {
      const { centralCore: _c, ...rest } = b.properties as Building['properties'] & { centralCore?: boolean };
      void _c;
      b = { ...b, properties: rest as Building['properties'] };
    }
  }
  // Trapez-Bürohaus (officeTrapez.ts, Nutzer 16.12.2026): Rechteck über der rechtwinkligen Grundseite planen, Oberseite auf die Schräge ziehen
  if (!opts.trapezRect && !opts.attach?.length && fpIn?.type === 'polygon' && b.detailing?.type === 'basic' && (b.detailing.floors?.length ?? 0) > 1 && b.detailing.floors!.every((f) => !!officeSpec(f.functionId)?.workplaces || f.functionId === 'commercial') && b.detailing.floors!.slice(1).every((f) => !!officeSpec(f.functionId)?.workplaces)) {
    const t = trapezFrame(fpIn.polygon);
    if (t) {
      const rr = withOfficeOpen(() => regenerateBuilding({ ...req, building: b, options: { ...opts, trapezRect: true, noPointHouse: true, editedFootprint: { type: 'polygon', polygon: t.rect } as never } }));
      const objs = rr.plotraObjects.filter((o) => o.type === 'building');
      const ob = objs.length === 1 && objs[0]!.detailing?.type === 'detailed' ? objs[0]! : null;
      const yW = ob ? trapezSplit(t, (ob.detailing as unknown as { meshDatas: never[] }).meshDatas) : null;
      if (ob && yW !== null) {
        const warp = trapezWarp(t, yW);
        const ratio = 1;
        const poly = [t.a, { x: t.a.x + t.ex.x * t.L, y: t.a.y + t.ex.y * t.L }, ...[t.rect[2]!, t.rect[3]!].map(warp)];
        const nb = { ...ob, footprint: { type: 'polygon', polygon: poly }, detailing: warpDetailing(ob.detailing as never, warp, ratio), properties: { ...(ob.properties ?? { isLocked: false, isVisible: true }), trapez: { a: t.a, ex: t.ex, L: t.L, h0: t.h0, h1: t.h1, yW } } } as unknown as Building;
        return { ...rr, plotraObjects: rr.plotraObjects.map((o) => (o === ob ? nb : o)), messages: [{ message: `Trapezoid office building: planned over the right-angled base side with a central core; the upper office zone follows the slanted facade and the middle zone widens as a wedge.` }, ...(rr.messages ?? [])] };
      }
    }
  }
  // Hallen, Parkhaus und Technik (Prüfung „alle Typologien“, 16.12.2026): der gezeichnete Umriss bleibt ein Baukörper – bisher wurde ein
  // Parkhaus 60 × 32 m wie Wohnen in zwei 12,5-m-Riegel mit Gasse zerlegt. Grundrisse dieser Nutzungen entstehen aus dem ganzen Umriss.
  if (fpIn?.type === 'polygon' && b.detailing?.type === 'basic' && b.detailing.floors?.length && b.detailing.floors.every((f) => VOLUME_USE(f.functionId))) {
    const nb: Building = { ...b, footprint: fpIn };
    return { plotraObjects: [nb], messages: [{ message: 'Halls, car parks and plant buildings keep their drawn outline as one volume.' }], success: true };
  }
  if (fpIn?.type === 'polygon') {
    const polyIn = fpIn.polygon;
    // Polygon-Gebäude (Dok. 68 §5.2): riegelartige Umrisse werden zum Liniengebäude (Mittellinie, Tiefe je Schenkel)
    let conv = polygonToLine(fpIn.polygon);
    const basicFl = b.detailing?.type === 'basic' && b.detailing.floors?.length ? b.detailing.floors.map((f) => f.height) : undefined;
    const mixIn = (opts.targetUnitDistribution ?? b.targets?.targetUnitDistribution ?? DEFAULT_UNIT_DISTRIBUTION).targetDistribution;
    const fanResult = (fan: FanDivision): ComputeResult => {
      const basicIn = b.detailing?.type === 'basic' ? b.detailing : null;
      const floors = basicIn?.floors?.length ? basicIn.floors : Array.from({ length: 6 }, (_, i) => ({ height: i === 0 ? 4 : 3, functionId: i === 0 ? 'commercial' : 'apartments' }));
      const nb: Building = { ...b, footprint: fpIn, detailing: { type: 'basic', floors, niaToGfaRatio: basicIn?.niaToGfaRatio ?? 0.8, ...(basicIn?.roof ? { roof: basicIn.roof } : {}), fan } };
      const message =
        fan.layout === 'pinwheel'
          ? `Point house as a pinwheel: ${fan.units.length} units per floor, each along one side of the central core (floor plans available).`
          : fan.layout === 'cross'
            ? `Point house with a cross division: ${fan.units.length} units per floor, each around one corner of the central core (floor plans available).`
            : `Point house with a fan division: ${fan.units.length} units per floor around a central core (floor plans only for pinwheel divisions with four units).`;
      return { plotraObjects: [nb], messages: [{ message }], success: true };
    };
    // Verbund aus den Teilen einer Zerlegung (Dok. 69 Schritt 1): jedes Teil ein Gebäude, mit derselben complexId
    /** Teil mit Grundriss (oder Knoten/Fächer mit Plan) */
    const planableObj = (o: PlotraObject): boolean => {
      if (o.type !== 'building') return true;
      const ob = o as Building;
      return ob.detailing?.type === 'detailed' || !!(ob.detailing as { fan?: FanDivision }).fan?.layout || !!(ob.properties as { hub?: boolean } | undefined)?.hub;
    };
    /** Grundfläche der Teile mit Grundriss */
    // nur der Teil im gezeichneten Umriss zählt; was darüber hinausragt, zählt doppelt dagegen (vierte Paritätsprüfung 16.12.2026: ein
    // 11-m-Band am Keil-Trapez ragte 26 m² über die schräge Seite und gewann damit gegen sauber geplante Fassungen)
    const plannedArea = (r: ComputeResult): number => r.plotraObjects.reduce((t, o) => {
      if (o.type !== 'building' || (o as Building).detailing?.type !== 'detailed') return t;
      const f = (o as Building).footprint;
      const ring = f.type === 'polyline' ? lineOutline(f as PolylineFootprint) : f.type === 'polygon' ? f.polygon : null;
      if (!ring || ring.length < 3) return t;
      const all = polygonArea(ring);
      if (fpIn.type !== 'polygon') return t + all;
      const PQ = (q: readonly V[]): [number, number][][] => [q.map((v) => [v.x, v.y] as [number, number])];
      let inA = all;
      try { inA = polygonClipping.intersection(PQ(ring), PQ(fpIn.polygon)).reduce((u, poly) => u + poly.reduce((w, rg, k) => w + (k ? -1 : 1) * polygonArea(rg.map(([x, y]) => ({ x, y }))), 0), 0); } catch { inA = all; }
      return t + inA - 2 * Math.max(0, all - inA);
    }, 0);
    const freedResults = new WeakSet<ComputeResult>();
    const complexOf = (dec: NonNullable<ReturnType<typeof decomposePolygon>>): ComputeResult => {
      const complexId = ((b.properties as { complexId?: string } | undefined)?.complexId ?? b.id) as string;
      const basicIn = b.detailing?.type === 'basic' ? b.detailing : null;
      const floors = basicIn?.floors?.length ? basicIn.floors : Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4 : 3, functionId: i === 0 ? 'commercial' : 'apartments' }));
      const { editedFootprint: _ef, ...restOpts } = opts;
      void _ef;
      const out: Building[] = [];
      /** je Teil: Ausgangsgebäude und Sehnen zum Nachbarn (für die zweite Fassung des Kopfs ohne Punkthaus) */
      const partIn: { pb: Building; attach: { a: V; b: V }[] }[] = [];
      let planned = 0;
      // Teil ohne Anschluss nachgeplant: das Ergebnis muss sich gegen einen Riegel quer durch den Umriss behaupten (freedResults)
      let freed = false;
      dec.parts.forEach((part, k) => {
        const pb: Building = {
          ...b,
          id: k === 0 ? b.id : `${b.id}~${k}`,
          footprint: part.kind === 'line' ? part.line! : { type: 'polygon', polygon: part.polygon },
          detailing: { type: 'basic', floors: floors.map((f) => ({ ...f })), niaToGfaRatio: basicIn?.niaToGfaRatio ?? 0.8, ...(basicIn?.roof ? { roof: basicIn.roof } : {}) },
          properties: { ...(b.properties ?? { isLocked: false, isVisible: true }), complexId } as Building['properties'],
        };
        // Knoten (Y): Eingangshalle ohne Wohnungen, bleibt einfacher Baukörper
        if (part.kind === 'hub') {
          out.push({ ...pb, properties: { ...pb.properties, hub: true } as Building['properties'] });
          return;
        }
        // Sehnen am Rand dieses Teils: dort muss es gebaut bleiben (attach)
        const onEdge = (p: V): boolean => part.polygon.some((q, i) => segDist(p, q, part.polygon[(i + 1) % part.polygon.length]!) < 0.1);
        const attach = part.kind === 'line' ? [] : dec.chords.filter((c) => onEdge(c.a) && onEdge(c.b));
        partIn[k] = { pb, attach };
        let r = regenerateBuilding({ ...req, building: pb, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true } as never], options: { ...restOpts, ...(attach.length ? { attach } : {}) } });
        let rb = r.success ? (r.plotraObjects.find((o) => o.type === 'building') as Building | undefined) : undefined;
        // Büro/Hotel/Wohnheim: Teil am Nachbarn ohne Grundriss (der Anschluss schließt Riegel und Ring aus) – frei stehend nachplanen
        // (Zufallsprüfung 16.12.2026: Sternvieleck 829 m², Teil 426 m² blieb Baukörper, der ganze Umriss plante 45 %)
        const fnPart = floors.map((f) => f.functionId);
        if (attach.length && rb?.detailing?.type !== 'detailed' && fnPart.every((id) => !hasDwellings(id) && (!!officeSpec(id) || !!lodgingSpec(id) || id === 'commercial'))) {
          const r2 = regenerateBuilding({ ...req, building: pb, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true } as never], options: restOpts });
          const rb2 = r2.success ? (r2.plotraObjects.find((o) => o.type === 'building') as Building | undefined) : undefined;
          if (rb2?.detailing?.type === 'detailed' && r2.plotraObjects.filter((o) => o.type === 'building').length === 1) { r = r2; rb = rb2; freed = true; }
        }
        if (rb) planned++;
        out.push(rb ?? pb);
      });
      // Riegel + Hof-Flügel in seiner Flucht (Kopfbau am Riegel, Nutzer 12.12.2026: „der Baukörper wurde geteilt“): die Fuge entfällt,
      // beide Teile werden ein Liniengebäude – Riegelachse bis zur Ecke des Flügels, Tiefe je Schenkel
      const mergeKopf = (out: Building[]): ComputeResult | null => {
        if (!(out.length === 2 && out.every((o) => o.footprint.type === 'polyline' && o.detailing?.type === 'detailed'))) return null;
        for (const [bi, wi] of [[0, 1], [1, 0]] as const) {
          const bar = out[bi]!.footprint as PolylineFootprint;
          const wing = out[wi]!.footprint as PolylineFootprint;
          if (bar.points.length !== 2 || wing.points.length < 3 || bar.alignment !== 'center' || wing.alignment !== 'center') continue;
          for (const be of ['start', 'end'] as const) {
            for (const we of ['start', 'end'] as const) {
              if (bar.joints?.[be] !== 0 || wing.joints?.[we] !== 0) continue;
              const bp = be === 'end' ? bar.points : [...bar.points].reverse();
              const wp = we === 'start' ? wing.points : [...wing.points].reverse();
              const ww = wing.widths?.length ? (we === 'start' ? wing.widths : [...wing.widths].reverse()) : wp.slice(1).map(() => wing.width);
              const d = norm(sub(bp[1]!, bp[0]!));
              const dw = norm(sub(wp[1]!, wp[0]!));
              const off = sub(wp[0]!, bp[1]!);
              const lat = off.x * -d.y + off.y * d.x;
              if (d.x * dw.x + d.y * dw.y < 0.999 || Math.hypot(off.x, off.y) > 1.5 || Math.abs(lat) > (bar.width - ww[0]!) / 2 + 0.3) continue;
              // Flügel seitlich auf die Riegelachse rücken; der erste Schenkel übernimmt die Tiefe des Riegels
              const shift = { x: d.y * lat, y: -d.x * lat };
              const pts = [bp[0]!, ...wp.slice(1).map((q) => ({ x: Math.round((q.x + shift.x) * 1000) / 1000, y: Math.round((q.y + shift.y) * 1000) / 1000 }))];
              const widths = [bar.width, ...ww.slice(1)];
              const even = widths.every((w) => Math.abs(w - widths[0]!) < 1e-6);
              const fp: PolylineFootprint = { type: 'polyline', points: pts, width: bar.width, ...(even ? {} : { widths }), alignment: 'center' };
              const src: Building = { ...b, footprint: fp, detailing: out[bi]!.detailing, properties: { ...(b.properties ?? { isLocked: false, isVisible: true }) } as Building['properties'] };
              const rm = regenerateBuilding({ ...req, building: src, blockPlanGenerationParamsList: [], options: { ...restOpts, editedFootprint: fp } });
              const mb = rm.success ? (rm.plotraObjects.find((o) => o.type === 'building') as Building | undefined) : undefined;
              if (mb && mb.detailing?.type === 'detailed')
                return { plotraObjects: [mb], messages: [{ message: 'The deep head of this outline carries no flats without a court, so the bar was continued around it as one L-shaped building with an open court.' }, ...(rm.messages ?? [])], success: true };
            }
          }
        }
        return null;
      };
      const merged = mergeKopf(out);
      if (merged) return merged;
      // Kopf als Punkthaus neben dem Riegel (seit dem maßgerechten Aufzugsschacht, 7e95ff1e, passt das Windrad in den tiefen Kopf
      // des Darmstädter Riegels): zweite Fassung des Kopfs ohne Punkthaus – läuft der Riegel dann als ein Winkel um den Hof des Kopfs,
      // bleibt es ein Gebäude (Nutzer 12.12.2026: „der Baukörper wurde geteilt“)
      if (out.length === 2) {
        for (const [bi, hi] of [[0, 1], [1, 0]] as const) {
          const head = out[hi]!;
          if (out[bi]!.footprint.type !== 'polyline' || out[bi]!.detailing?.type !== 'detailed' || head.detailing?.type !== 'basic' || !(head.detailing as { fan?: unknown }).fan || !partIn[hi]?.attach.length) continue;
          const r = regenerateBuilding({ ...req, building: partIn[hi]!.pb, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true } as never], options: { ...restOpts, attach: partIn[hi]!.attach, noPointHouse: true } });
          const wing = r.success ? (r.plotraObjects.find((o) => o.type === 'building') as Building | undefined) : undefined;
          if (!wing) continue;
          const m = mergeKopf(out.map((o, i) => (i === hi ? wing : o)));
          if (m) return m;
        }
      }
      const res: ComputeResult = {
        plotraObjects: out,
        messages: [{ message: `Divided into ${dec.parts.length} parts of one building complex (${planned} with a unit division).` }],
        success: true,
      };
      if (freed) freedResults.add(res);
      return res;
    };
    // Hofhaus (courtyard.ts, Nutzer 11.12.2026): kompakter Umriss, zu tief für Wohnungen ohne Hof – geschlossener Ring entlang des Umrisses
    const ringResult = (): ComputeResult | null => {
      // Büro ohne Wohngeschosse: Lichthof ≥ 12 m (ASR A3.4 Sichtverbindung, Dok. 121) – ein 6-m-Schacht taugt nicht als Hof
      const officeOnly = b.detailing?.type === 'basic' && (b.detailing.floors ?? []).length > 0 && (b.detailing.floors ?? []).every((f) => !hasDwellings(f.functionId) && (!!officeSpec(f.functionId) || f.functionId === 'commercial')) && (b.detailing.floors ?? []).some((f) => !!officeSpec(f.functionId));
      // Büro (vierte Paritätsprüfung 16.12.2026): tiefere Ringe zuerst (16,5 m; 18,5 m kostete Arbeitsplätze), damit der Hof nicht größer als nötig wird
      const ring = courtyardRing(polyIn, officeOnly ? { courtMin: 12, depths: [16.5, 15, 13.5, 12.5, 12, 11] } : {});
      // am Verbund angeschlossen: jede Sehne zum Nachbarteil liegt im gebauten Streifen der Linie (Rechteck je Segment, nicht über
      // das Ende hinaus)
      const attached = (fp: PolylineFootprint, closed = false): boolean =>
        (opts.attach ?? []).every((c) =>
          [0.2, 0.5, 0.8].every((t) => {
            const p = { x: c.a.x + (c.b.x - c.a.x) * t, y: c.a.y + (c.b.y - c.a.y) * t };
            const n = fp.points.length;
            for (let i = 0; i + 1 < n || (closed && i < n); i++) {
              const a = fp.points[i]!;
              const d0 = sub(fp.points[(i + 1) % n]!, a);
              const len = Math.hypot(d0.x, d0.y);
              const d = norm(d0);
              const u = (p.x - a.x) * d.x + (p.y - a.y) * d.y;
              const v = (p.x - a.x) * -d.y + (p.y - a.y) * d.x;
              if (u >= -0.3 && u <= len + 0.3 && Math.abs(v) <= (fp.widths?.[i] ?? fp.width) / 2 + 0.3) return true;
            }
            return false;
          }),
        );
      // Ende einer offenen Linie, das bis ATTACH_REACH vor einer Sehne aufhört, bis an die Sehne verlängern – dort eine Fuge statt
      // eines Giebels (Kopfbau am Riegel, Nutzer 12.12.2026: der Winkel stand mit 3,4 m Lücke neben dem Riegel)
      const reach = (fp: PolylineFootprint): PolylineFootprint => {
        if (!opts.attach?.length) return fp;
        const pts = fp.points.map((q) => ({ ...q }));
        const joints: { start?: number; end?: number } = { ...(fp.joints ?? {}) };
        for (const c of opts.attach) {
          const t = norm(sub(c.b, c.a));
          const mid = { x: (c.a.x + c.b.x) / 2, y: (c.a.y + c.b.y) / 2 };
          for (const end of ['start', 'end'] as const) {
            const e = end === 'start' ? pts[0]! : pts[pts.length - 1]!;
            const o = end === 'start' ? pts[1]! : pts[pts.length - 2]!;
            const d = norm(sub(e, o)); // nach außen
            const n = { x: -d.y, y: d.x };
            const tv = t.x * n.x + t.y * n.y;
            const tu = t.x * d.x + t.y * d.y;
            if (Math.abs(tv) < 0.5) continue; // Sehne längs der Achse
            const sA = (mid.x - e.x) * d.x + (mid.y - e.y) * d.y;
            const vO = (mid.x - e.x) * n.x + (mid.y - e.y) * n.y;
            const u = sA - (tu / tv) * vO; // Schnitt der Achse mit der Sehnengeraden
            const w = fp.widths?.[end === 'start' ? 0 : pts.length - 2] ?? fp.width;
            if (u < -0.3 || u > ATTACH_REACH || Math.abs(vO) > w / 2 + 0.3) continue;
            const ne = { x: Math.round((e.x + d.x * u) * 1000) / 1000, y: Math.round((e.y + d.y * u) * 1000) / 1000 };
            pts[end === 'start' ? 0 : pts.length - 1] = ne;
            // Gehrungswinkel der Fuge wie decompose.annotate
            const dir = end === 'start' ? { x: -d.x, y: -d.y } : d;
            const nn = { x: -dir.y, y: dir.x };
            const ang = (Math.atan2(t.x * dir.x + t.y * dir.y, t.x * nn.x + t.y * nn.y) * 180) / Math.PI;
            const m = end === 'end' ? -ang : ang;
            const mm = ((((m + 90) % 180) + 180) % 180) - 90;
            joints[end] = Math.abs(mm) < 1 ? 0 : Math.round(mm * 10) / 10;
            break;
          }
        }
        return { ...fp, points: pts, ...(Object.keys(joints).length ? { joints } : {}) };
      };
      const tryFp = (fp0: PolylineFootprint): ComputeResult | null => {
        const fp = fp0 === ring ? fp0 : reach(fp0);
        if (!attached(fp, fp0 === ring)) return null;
        const r = regenerateBuilding({ ...req, building: { ...b, footprint: fp }, options: { ...opts, editedFootprint: fp } });
        return r.success ? r : null;
      };
      const rr = ring ? tryFp(ring) : null;
      if (rr && ring) return { ...rr, messages: [{ message: `This outline is too deep for flats without a courtyard, so it was divided as a courtyard building: a ring ${ring.width} m deep along the outline around an inner court.` }, ...(rr.messages ?? [])] };
      // knapp gefüllte Felder (Σ Mindestflächen > 0,93 · Feldfläche: Generatorregel D-11) oder übergroße – nächste Fassung, die erste
      // bleibt Ersatz
      const tight = (r: ComputeResult): boolean =>
        r.plotraObjects.some((o) => {
          if (o.type !== 'building' || (o as Building).detailing?.type !== 'detailed') return false;
          return ((o as Building).detailing as { blocks: Block[] }).blocks.some((bl) => {
            const fs = bl.teilung?.fields ?? [];
            const area = fs.reduce((s0, f) => s0 + f.rects.reduce((s1, q) => s1 + Math.abs(signedArea(q)), 0), 0);
            const min = fs.reduce((s0, f) => s0 + (UNIT_SIZES[f.unitType as UnitType]?.min ?? 0), 0);
            // ebenso übergroße Felder (Wohnfläche ≈ 0,8 · Feld über der Höchstfläche des Typs + 15 %): kein Wohnungstyp füllt sie
            const over = fs.some((f) => 0.8 * f.rects.reduce((s1, q) => s1 + Math.abs(signedArea(q)), 0) > 1.15 * (UNIT_SIZES[f.unitType as UnitType]?.max ?? Infinity));
            return fs.length > 0 && (min > 0.93 * area || over);
          });
        });
      // zu klein für einen geschlossenen Ring: U mit offenem Hof; eine Fassung ohne knapp gefüllte Felder zuerst (12.12.2026, Rechteck
      // 36 × 28 m: die Endabschnitte der ersten Fassung hatten zwei Wohnungen auf 84 m² – ohne Grundriss)
      let firstU: { r: ComputeResult; u: PolylineFootprint } | null = null;
      let fitU = false;
      for (const u of courtyardU(polyIn)) {
        const ru = tryFp(u);
        if (!ru) continue;
        firstU ??= { r: ru, u };
        if (!tight(ru)) {
          firstU = { r: ru, u };
          fitU = true;
          break;
        }
      }
      const uResult = (): ComputeResult | null =>
        firstU ? { ...firstU.r, messages: [{ message: `This outline is too deep for flats without a courtyard and too small for a closed ring, so it was divided as a U-shaped building ${firstU.u.width} m deep around a court open to one side.` }, ...(firstU.r.messages ?? [])] } : null;
      // passt kein U ohne knappe Felder, zuerst Zeilenpaar und Winkel; das knappe U bleibt der Ersatz
      if (fitU) return uResult();
      // zu klein für Ring und U: Zeilenpaar mit Gasse (courtyardBars), als Verbund aus zwei Riegeln
      for (const bars of courtyardBars(polyIn)) {
        if (opts.attach?.length && !bars.some((q) => attached(q.line))) continue;
        // Rundbau Ø 30 (unabhängige Prüfung 15.12.): am Rund schrumpft der Riegel auf 9 m – zu schmal für Zimmer und Büros
        if (bars.some((q) => q.line.width < 11 - 1e-6)) continue;
        const rc = complexOf({ parts: bars.map((q) => ({ kind: 'line' as const, polygon: q.polygon, line: q.line })), chords: [], jogs: [], runs: [] });
        if (rc.plotraObjects.every((o) => o.type !== 'building' || (o as Building).detailing?.type === 'detailed'))
          return { ...rc, messages: [{ message: `This outline is too deep for flats without a courtyard and too small for a ring, so it was divided into two parallel bars ${bars[0]!.line.width} m deep with a lane between them.` }, ...(rc.messages ?? [])] };
      }
      // zu schmal für das Zeilenpaar: Winkel um einen offenen Hof (courtyardL)
      let firstL: { r: ComputeResult; l: PolylineFootprint } | null = null;
      // Teil eines Verbunds ohne Wohnungen (Büro-Winkel 60°): ein Winkel um einen offenen Hof hätte keinen eigenen Kern
      for (const l of noDwellings && opts.attach?.length ? [] : courtyardL(polyIn)) {
        const rl = tryFp(l);
        if (!rl) continue;
        firstL ??= { r: rl, l };
        if (!tight(rl)) {
          firstL = { r: rl, l };
          break;
        }
      }
      if (firstL && (!firstU || !tight(firstL.r))) {
        const lr: ComputeResult = { ...firstL.r, messages: [{ message: `This outline is too large for a point house with four units and too narrow for two bars, so it was divided as an L-shaped building ${firstL.l.width} m deep around an open court.` }, ...(firstL.r.messages ?? [])] };
        // Büro/Hotel/Wohnheim: am spitzen Winkel gestoßene Flügel lassen die Spitze leer – ein Riegel quer durch, wenn er deutlich mehr plant
        return polygonBars && firstL.r.plotraObjects.filter((o) => o.type === 'building').length > 1 ? polygonBars(lr) : lr;
      }
      return uResult();
    };
    // Nutzer 30.11.2026 (22 × 22 m Quadrat ohne Wohnungen): ein gerader Umriss tiefer als jeder Spänner/Mittelgang (18,5 m) wurde ein
    // Riegel aus Platzhalter-Abschnitten ohne Wohnungen. Ob ein Punkthaus passt, entscheidet das Seitenverhältnis wie beim Punkthaus aus
    // der Linie (isPointBlock, Länge ≤ 1,8 × Tiefe): kompakt → Mittelkern mit bevorzugt vier Wohnungen (Kreuz/Windmühle mit Grundrissen)
    // (Nutzer 30.11.2026, „Rechteckfelder ausbauen“): bis 24,5 m Tiefe und 28 m Länge das Punkthaus aus der Linie mit vier Rechteckfeldern
    // um den Kern (typologies.isDeepPointBlock, weiter unten im Linienzweig); sonst der Mittelkern der Fächerteilung
    // Dreieck in Punkthausgröße (courtyard.triangleCut): Riegel an der längsten Seite, die Spitze als Knoten ohne Wohnungen
    const tri = polyIn.length === 3 && polygonArea(polyIn) <= 600 ? triangleCut(polyIn) : null;
    if (tri) {
      const rt = complexOf({ parts: [{ kind: 'line' as const, polygon: tri.bar.polygon, line: tri.bar.line }, { kind: 'hub' as const, polygon: tri.tip }], chords: [], jogs: [], runs: [] });
      return { ...rt, messages: [{ message: `The acute corners of this triangle carry no flats, so it was divided into a bar ${tri.bar.line.width} m deep with slanted gables along the longest side and a common room in the tip.` }, ...(rt.messages ?? [])] };
    }
    const deepConv = conv && conv.footprint.points.length === 2 && conv.footprint.width > DEEP_LINE_MAX + 1e-6 ? conv.footprint : null;
    // Büro/Beherbergung ohne Wohngeschosse (Dok. 121 N2): tiefe Riegel sind Open Space bzw. Zonenplan mit eigenen Kernen – kein Abbruch
    const fnIds = b.detailing?.type === 'basic' ? (b.detailing.floors ?? []).map((f) => f.functionId) : [];
    const noDwellings = fnIds.length > 0 && fnIds.every((id) => !hasDwellings(id) && (!!officeSpec(id) || !!lodgingSpec(id) || id === 'commercial'));
    // Büro-Punkthaus (Dok. 121, Paritätsprüfung 16.12.2026): kleines kompaktes Vieleck unter 700 m² nur mit Bürogeschossen – vier
    // Büroeinheiten in der Fächerteilung des Wohn-Punkthauses (Kreuz/Windmühle), je Einheit Eingang vom Kern, WC und Teeküche, offene
    // Bürofläche (officeFan.ts). Ein Riegel quer durch den Umriss plante dort 70–80 % mit 12–24 Plätzen, die Einheiten 30–39 Plätze.
    if (!opts.attach?.length && !opts.noPointHouse && fpIn?.type === 'polygon') {
      const fan = officeFanFor(fpIn.polygon, fnIds, mixIn, basicFl);
      if (fan) {
        const lays = [...officeFanLayouts(fan).values()];
        const r = fanResult(fan);
        return { ...r, messages: [{ message: `Small compact office outline: ${fan.units.length} office units around the central core (${lays.reduce((t, L) => t + L.workplaces, 0)} workplaces per floor), each with WC and tea kitchen.` }] };
      }
    }
    if (deepConv && !noDwellings && !isDeepPointBlock(deepConv.width, dist(deepConv.points[0]!, deepConv.points[1]!))) {
      const len = dist(deepConv.points[0]!, deepConv.points[1]!);
      const w = deepConv.width;
      const ratio = Math.max(len, w) / Math.min(len, w);
      if (ratio <= POINT_MAX_RATIO + 1e-6) {
        const fan = fanDivision(fpIn.polygon, mixIn, basicFl, { preferFour: true });
        // großes Punkthaus mit Flurring (typologies.isBigPointBlock, Nutzer 11.12.2026): vor dem Fächer ohne Grundrisse
        const big = isBigPointBlock(w, len);
        if (fan?.layout && !opts.noPointHouse) return fanResult(fan);
        if (!big) {
          const rr = ringResult();
          if (rr) return rr;
        }
        if (fan && !big && !opts.noPointHouse) return fanResult(fan);
        if (!big) return { plotraObjects: [b], messages: [{ message: 'This outline is deeper than 18.5 m and too large for a point house around one core, so it cannot be divided yet. It stays a massing.' }], success: false };
      }
      if (ratio > POINT_MAX_RATIO + 1e-6 || !isBigPointBlock(w, len)) return { plotraObjects: [b], messages: [{ message: 'This outline is deeper than 18.5 m and too elongated for a point house, so it cannot be divided yet. It stays a massing. Make it narrower or more compact.' }], success: false };
    }
    // kleines Punkthaus (Quadrat 15–17 m, 12.12.2026): als Linie vier Felder um den Kern mit 4,3 m breiten 1-Zimmer-Wohnungen ohne
    // Grundriss – die Kreuzteilung (jede Wohnung um eine Ecke) plant sie
    if (conv && conv.footprint.points.length === 2 && conv.footprint.width <= SMALL_POINT_MAX + 1e-6) {
      const len = dist(conv.footprint.points[0]!, conv.footprint.points[1]!);
      // Büro/Hotel/Wohnheim (unabhängige Prüfung 16.12.: Punkthaus 15 m bekam die Kreuzteilung mit vier Wohnungen): nicht hier
      if (!noDwellings && len <= SMALL_POINT_MAX + 1e-6 && Math.min(len, conv.footprint.width) >= 14.5 - 1e-6) {
        const fan = fanDivision(fpIn.polygon, mixIn, basicFl, { preferFour: true });
        if (fan?.layout === 'cross') return fanResult(fan);
      }
    }
    // Zufallsprüfung 16.12.2026: Fünfeck 475 m² wurde an der spitzen Ecke in zwei kurze Büroriegel mit 6 AP und 65 % Planfläche gestoßen
    if (noDwellings && !opts.attach?.length) {
      const poly0 = polyIn.slice();
      const PQ = (q: readonly V[]): [number, number][][] => [q.map((v) => [v.x, v.y] as [number, number])];
      const areaIn = (r: ComputeResult): number => r.plotraObjects.reduce((t, o) => {
        if (o.type !== 'building' || (o as Building).detailing?.type !== 'detailed') return t;
        const f = (o as Building).footprint;
        const ring = f.type === 'polyline' ? lineOutline(f as PolylineFootprint) : f.type === 'polygon' ? f.polygon : null;
        if (!ring || ring.length < 3) return t;
        const all = polygonArea(ring);
        let inA = all;
        try { inA = polygonClipping.intersection(PQ(ring), PQ(poly0)).reduce((u, pl) => u + pl.reduce((w, rg, k) => w + (k ? -1 : 1) * polygonArea(rg.map(([x, y]) => ({ x, y }))), 0), 0); } catch { inA = all; }
        return t + inA - 2 * Math.max(0, all - inA);
      }, 0);
      polygonBars = (base: ComputeResult): ComputeResult => {
        const { editedFootprint: _e3, ...barOpts3 } = opts;
        void _e3;
        let best = base, bestA = areaIn(base);
        const officeW = fnIds.some((id) => !!officeSpec(id)?.workplaces);
        for (const line of compactBars(poly0, [...(officeW ? [18.5] : []), 17, 16.5, 15.5, 14, 13.5, 12.5, 12]).slice(0, 4)) {
          const r = regenerateBuilding({ ...req, building: { ...b, footprint: line }, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true } as never], options: barOpts3 });
          if (!r.success || !r.plotraObjects.every((o) => o.type !== 'building' || (o as Building).detailing?.type === 'detailed')) continue;
          const a = areaIn(r);
          if (a > bestA * 1.1) { best = { ...r, messages: [{ message: `This outline has no flats; a bar ${line.width} m deep across it gives more planned floor area than abutting two wings at its acute corner.` }, ...(r.messages ?? [])] }; bestA = a; }
        }
        return best;
      };
    }
    polygonFallback = (): ComputeResult | null => {
      // Linie aus dem Vieleck ließ sich nicht in Abschnitte teilen (z. B. kurzer Steg zwischen zwei versetzten Riegeln): zerlegen
      const dec = decomposePolygon(polyIn, { split: true });
      const rd = dec && dec.parts.length > 1 ? complexOf(dec) : null;
      // Büro/Hotel/Wohnheim (unabhängige Prüfung 16.12.: schmales Siebeneck, ein Teil ohne Grundriss): auch ein Riegel quer durch den
      // Umriss; es gilt die Lösung mit der größeren geplanten Fläche
      if (!noDwellings || opts.attach?.length || (rd && rd.plotraObjects.every(planableObj) && !freedResults.has(rd))) return rd;
      const { editedFootprint: _e2, ...barOpts2 } = opts;
      void _e2;
      let best = rd, bestA = rd ? plannedArea(rd) : 0;
      for (const line of compactBars(polyIn, [17, 16.5, 15.5, 14, 13.5, 12.5, 12, 11, 10, 9.5]).slice(0, 4)) {
        const r = regenerateBuilding({ ...req, building: { ...b, footprint: line }, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true } as never], options: barOpts2 });
        if (!r.success) continue;
        const a = plannedArea(r);
        if (a > bestA + 1) { best = { ...r, messages: [{ message: `This outline has no flats; a bar ${line.width} m deep across it gives more planned floor area than dividing it into parts.` }, ...(r.messages ?? [])] }; bestA = a; }
      }
      return best;
    };
    // Büro im Skelettbau (Dok. 121): ein rechteckiger Umriss bis 36 m Tiefe ist eine Geschossplatte (Mittelkern, je Seite 10–14 m
    // Bürotiefe bis zur Fassade) – kein Punkthaus-Fächer, kein Ring/U/Zeilenpaar aus der Wohnlogik
    if (!conv && noDwellings && fnIds.some((id) => !!officeSpec(id)) && polyIn.length === 4) {
      const e = [0, 1, 2, 3].map((k) => sub(polyIn[(k + 1) % 4]!, polyIn[k]!));
      const square = e.every((d, k) => Math.abs(d.x * e[(k + 1) % 4]!.x + d.y * e[(k + 1) % 4]!.y) < 0.02 * Math.hypot(d.x, d.y) * Math.hypot(e[(k + 1) % 4]!.x, e[(k + 1) % 4]!.y));
      if (square) {
        const k = Math.hypot(e[0]!.x, e[0]!.y) >= Math.hypot(e[1]!.x, e[1]!.y) ? 1 : 0; // kurze Seite k und k + 2
        const mid = (i: number) => ({ x: (polyIn[i]!.x + polyIn[(i + 1) % 4]!.x) / 2, y: (polyIn[i]!.y + polyIn[(i + 1) % 4]!.y) / 2 });
        const w = Math.hypot(e[k]!.x, e[k]!.y);
        if (w <= 36 + 1e-6) conv = { footprint: { type: 'polyline', points: [mid(k), mid(k + 2)], width: Math.round(w * 100) / 100, alignment: 'center' } as PolylineFootprint, iou: 1 };
      }
    }
    if (!conv) {
      // kompakter Umriss (Vieleck, Rundbau, unregelmäßiger Turm): Fächerteilung um einen Mittelkern (Dok. 68 §5.3)
      // vier Wohnungen bevorzugt (Kreuz/Windmühle haben Grundrisse, Nutzer 30.11.2026); passen sie nicht, der Fächer mit 3–6 Wohnungen
      // (noPointHouse: zweite Fassung eines Kopfs am Riegel, ohne Mittelkern)
      // Büro/Hotel/Wohnheim (unabhängige Prüfung 15.12.): die Kreuzteilung plant Wohnungen – kein Punkthaus-Fächer ohne Wohngeschosse
      const fan = opts.noPointHouse || noDwellings ? null : fanDivision(fpIn.polygon, mixIn, basicFl, { preferFour: true });
      if (fan?.layout) return fanResult(fan);
      // verzweigter Umriss (T, X, Y, Riegel mit Kopfbau): in Teile zerlegen, jedes Teil ein Gebäude des Verbunds (Dok. 69 Schritt 1)
      const dec = fan ? null : decomposePolygon(fpIn.polygon);
      // Büro/Hotel/Wohnheim: eine Zerlegung mit Teilen ohne Grundriss nur, wenn weiter unten nichts Besseres entsteht (decLater)
      let decLater: ComputeResult | null = null;
      if (dec && dec.parts.length > 1) {
        const rd = complexOf(dec);
        if (!noDwellings || opts.attach?.length || (rd.plotraObjects.every(planableObj) && !freedResults.has(rd))) return rd;
        decLater = rd;
      }
      // Keil: gestufte Abschnitte (courtyard.taperPieces)
      const tp = taperPieces(fpIn.polygon);
      if (tp) {
        const rt = complexOf({ parts: tp.map((q) => ({ kind: 'line' as const, polygon: q.polygon, line: q.line })), chords: [], jogs: [], runs: [] });
        return { ...rt, messages: [{ message: `The facades of this outline diverge, so it was divided into ${tp.length} stepped sections of different depth.` }, ...(rt.messages ?? [])] };
      }
      // zu tief für Wohnungen ohne Hof (courtyard.ts): Ring entlang des Umrisses
      const rr = ringResult();
      if (rr) return rr;
      // konvexer Umriss ohne Hof-Lösung (großes Fünfeck, großes Dreieck): Riegel an einer Kante + Rest (decompose.edgeCuts), nur wenn
      // jedes Teil eine Teilung mit Grundrissen bekommt
      const { editedFootprint: _e0, ...lineOpts } = opts;
      void _e0;
      const barOk = (line: PolylineFootprint): boolean =>
        regenerateBuilding({ ...req, building: { ...b, footprint: line }, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true } as never], options: lineOpts }).success;
      let cutLater: ComputeResult | null = null;
      const cut = decomposePolygon(fpIn.polygon, { cuts: barOk });
      if (cut && cut.parts.length > 1) {
        const rc = complexOf(cut);
        const planable = (o: PlotraObject): boolean => {
          if (o.type !== 'building') return true;
          const ob = o as Building;
          return ob.detailing?.type === 'detailed' || !!(ob.detailing as { fan?: FanDivision }).fan?.layout || !!(ob.properties as { hub?: boolean } | undefined)?.hub;
        };
        // nachgeplante Teile (freedResults) nur, wenn weiter unten kein Riegel mehr plant (decLater)
        if (rc.plotraObjects.every(planable) && freedResults.has(rc)) cutLater = { ...rc, messages: [{ message: 'This outline is too large for a point house with four units and too small for a courtyard ring, so it was divided into a bar along one side and the part behind it.' }, ...(rc.messages ?? [])] };
        else if (rc.plotraObjects.every(planable))
          return { ...rc, messages: [{ message: 'This outline is too large for a point house with four units and too small for a courtyard ring, so it was divided into a bar along one side and the part behind it.' }, ...(rc.messages ?? [])] };
      }
      if (cutLater && (!decLater || plannedArea(cutLater) > plannedArea(decLater))) decLater = cutLater;
      // Büro/Beherbergung (Dok. 121 §17): dicker Winkel, T oder U ohne Hof – an den einspringenden Ecken in Vierecke teilen, jedes Teil
      // mit eigener Typologie (Geschossplatte, Ring mit Lichthof, Riegelpaar)
      // Hotel/Wohnheim (Dok. 121 §17, Browserprüfung 15.12.: am dicken L standen zwei getrennte 12-m-Riegel): ein durchgehender Flügel
      // längs der Außenkanten (Winkel, U), der Innenwinkel bleibt Garten
      const lodgingOnly = fnIds.length > 0 && fnIds.every((id) => id === 'commercial' || !!lodgingSpec(id)) && fnIds.some((id) => !!lodgingSpec(id));
      if (lodgingOnly && !opts.attach?.length) {
        for (const d of [13.5, 12.5, 12]) {
          const pts = outerWing(fpIn.polygon, d);
          if (!pts) continue;
          const fp: PolylineFootprint = { type: 'polyline', points: pts, width: d, alignment: 'center' } as PolylineFootprint;
          const r = regenerateBuilding({ ...req, building: { ...b, footprint: fp }, options: { ...opts, editedFootprint: fp } });
          const ob = r.success ? (r.plotraObjects.find((o) => o.type === 'building') as Building | undefined) : undefined;
          if (ob?.detailing?.type === 'detailed') return { ...r, messages: [{ message: 'This outline is too deep for rooms on both sides, so one continuous wing follows its outer edges; the inner corner stays a garden.' }, ...(r.messages ?? [])] };
        }
      }
      if (!opts.attach?.length) {
        const rp = rectPieces(fpIn.polygon);
        // Hotel/Wohnheim: mittige, verbundene Flügel je Teil (dickes T: Stamm bis an die Fassade des Querbalkens)
        if (lodgingOnly && rp && rp.pieces.length > 1) {
          for (const d of [13.5, 12.5, 12]) {
            const wings = pieceWings(rp.pieces, d);
            if (!wings) continue;
            const parts = wings.map((w) => {
              const u = norm(sub(w.b, w.a)), nn = { x: -u.y * d / 2, y: u.x * d / 2 };
              return { kind: 'line' as const, polygon: [add(w.a, nn), add(w.b, nn), sub(w.b, nn), sub(w.a, nn)], line: { type: 'polyline', points: [w.a, w.b], width: d, alignment: 'center', ...(Object.keys(w.joints).length ? { joints: w.joints } : {}), ...(w.covered.length ? { covered: w.covered } : {}) } as PolylineFootprint };
            });
            const rc = complexOf({ parts, chords: [], jogs: [], runs: [] });
            if (rc.plotraObjects.every((o) => o.type !== 'building' || (o as Building).detailing?.type === 'detailed'))
              return { ...rc, messages: [{ message: `This outline is too deep for rooms on both sides, so it was divided at its inner corners into ${parts.length} connected wings.` }, ...(rc.messages ?? [])] };
          }
        }
        if (rp && rp.pieces.length > 1) {
          for (const chords of [rp.chords, []]) {
            const rc = complexOf({ parts: rp.pieces.map((q) => ({ kind: 'fan' as const, polygon: q })), chords, jogs: [], runs: [] });
            if (rc.plotraObjects.every((o) => o.type !== 'building' || (o as Building).detailing?.type === 'detailed'))
              return { ...rc, messages: [{ message: `This outline is too deep for one wing, so it was divided at its inner corners into ${rp.pieces.length} parts, each with its own floor plan type.` }, ...(rc.messages ?? [])] };
          }
        }
      }
      // kleiner Rundbau/Vieleck ohne Wohnungen (Büro, Hotel, Wohnheim): ein Riegel quer durch den Umriss statt der Kreuzteilung
      if (noDwellings && !opts.attach?.length) {
        const { editedFootprint: _e1, ...barOpts } = opts;
        void _e1;
        let bestBar: ComputeResult | null = null, bestBarA = decLater ? plannedArea(decLater) : 0;
        // Büro: auch die tiefe Geschossplatte (bis 24 m, Mittelkern) – kompakte Vielecke Ø 24–34 m waren nur zu 60 % geplant
        const officeOnlyB = fnIds.some((id) => !!officeSpec(id)) && fnIds.every((id) => id === 'commercial' || !!officeSpec(id));
        for (const line of compactBars(fpIn.polygon, [...(officeOnlyB ? (fnIds.some((id) => !!officeSpec(id)?.workplaces) && Math.abs(polygonArea(fpIn.polygon)) >= 700 ? [18.5] : [24, 22, 20, 18.5]) : []), 17, 16.5, 15.5, 14, 13.5, 12.5, 12, 11, 10, 9.5]).slice(0, 6)) {
          const r = regenerateBuilding({ ...req, building: { ...b, footprint: line }, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true } as never], options: barOpts });
          if (!r.success || !r.plotraObjects.every((o) => o.type !== 'building' || (o as Building).detailing?.type === 'detailed')) continue;
          const a = plannedArea(r);
          if (a > bestBarA + 1) { bestBarA = a; bestBar = { ...r, messages: [{ message: `This compact outline is too small for a courtyard and has no flats, so it was planned as one bar ${line.width} m deep across it with slanted gables.` }, ...(r.messages ?? [])] }; }
        }
        // eingeknickter Umriss (Zufallsprüfung 16.12.2026: Siebeneck 1.300 m², ein Riegel quer durch plante 54 %): auch ein durchgehender
        // Flügel längs der Außenkanten, wenn er deutlich mehr plant
        if (!lodgingOnly && bestBarA < 0.75 * Math.abs(polygonArea(fpIn.polygon)))
          for (const d of [13.5, 12.5, 12]) {
            const pts = outerWing(fpIn.polygon, d);
            if (!pts) continue;
            const fp: PolylineFootprint = { type: 'polyline', points: pts, width: d, alignment: 'center' } as PolylineFootprint;
            const r = regenerateBuilding({ ...req, building: { ...b, footprint: fp }, options: { ...opts, editedFootprint: fp } });
            if (!r.success || !r.plotraObjects.every((o) => o.type !== 'building' || (o as Building).detailing?.type === 'detailed')) continue;
            const a = plannedArea(r);
            if (a > bestBarA * 1.1) { bestBarA = a; bestBar = { ...r, messages: [{ message: 'This outline is bent inwards and has no flats, so one continuous wing follows its outer edges.' }, ...(r.messages ?? [])] }; }
          }
        if (bestBar) return bestBar;
      }
      if (fan) return fanResult(fan);
      if (decLater) return decLater;
      return {
        plotraObjects: [b],
        messages: [{ message: 'This outline is not a line building (e.g. point house, polygon or very deep), so it cannot be divided yet. It stays a massing.' }],
        success: false,
      };
    }
    // stumpfer Knick 125–150° (Nutzer 11.12.2026, Freiformen: Winkel 135°): das Knotenmodul plant die Eckwohnung im Keil dort nicht (Bad
    // nach dem Setzen auf die Schräge zu schmal, Dok. 97 offen) – als Verbund zweier Riegel mit Fuge, wenn die Zerlegung ihn trägt
    const obtuse = conv.footprint.points.some((p, i, a) => {
      if (i === 0 || i === a.length - 1) return false;
      const u = norm(sub(p, a[i - 1]!));
      const v = norm(sub(a[i + 1]!, p));
      const dev = (Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y))) * 180) / Math.PI;
      return dev >= 30 && dev <= 55;
    });
    const ms = obtuse ? mitreSplit(polyIn, conv.footprint) : null;
    if (ms) {
      const rm = complexOf({ parts: ms.map((q) => ({ kind: 'line' as const, polygon: q.polygon, line: q.line })), chords: [], jogs: [], runs: [] });
      return { ...rm, messages: [{ message: 'The obtuse bend of this outline was divided on the mitre into two wings with slanted gables.' }, ...(rm.messages ?? [])] };
    }
    b = { ...b, footprint: conv.footprint };
    fpIn = conv.footprint;
  }
  const fp = fpIn as PolylineFootprint;
  if (!fp || fp.type !== 'polyline') {
    return { plotraObjects: [b], messages: [{ message: 'Only polyline buildings can be regenerated.' }], success: false };
  }
  const det: DetailedDetailing =
    b.detailing?.type === 'detailed' ? (b.detailing as DetailedDetailing) : { type: 'detailed', blocks: [], facadeAlignment: 'left' };
  const blocks = det.blocks ?? [];
  const params = new Map((req.blockPlanGenerationParamsList ?? []).map((p) => [p.blockIndex, p]));
  // ein einfaches (z. B. gezeichnetes) Gebäude behält beim ersten Teilen seine Geschosse, Höhen, Nutzungen und sein Dach
  // (Dok. 63 §3: vorher galten ohne Abschnitte pauschal 6 Geschosse mit 4/3 m – wie bei Hektars createDetailedBuilding)
  const basic = b.detailing?.type === 'basic' && b.detailing.floors?.length ? b.detailing : null;
  const first: Partial<Block> | undefined = blocks[0] ?? (basic ? basicAsBlockTemplate(basic) : undefined);
  const floors = blocks.length ? Math.max(...blocks.map((x) => x.numberOfFloors)) : (first?.numberOfFloors ?? 6);
  const heights = { first: first?.firstFloorHeight ?? 4, floor: first?.floorHeight ?? 3 };
  const width = fp.width > 0 ? fp.width : 13;
  // Tiefe je Schenkel und Laubengang je Seite: aus dem (bearbeiteten) Footprint, sonst vom bisherigen Umriss übertragen
  const oldFp = b.footprint.type === 'polyline' ? b.footprint : null;
  // eine Liste mit falscher Länge stammt vom alten Umriss (die App kopiert den Footprint und verschiebt Punkte) und wird übertragen
  const inheritSides = <T,>(own: T[] | undefined, old: T[] | undefined): T[] | undefined => {
    if (own?.length === fp.points.length - 1) return own;
    const src = own?.length ? own : old;
    return oldFp && src?.length && oldFp.points.length - 1 === src.length ? remapSideValues(oldFp.points, src, fp.points) : undefined;
  };
  // Tiefe für alle Seiten geändert (changedParameter 'width' ohne eigene Liste): die Tiefen je Seite entfallen
  const resetSides = cp === 'width' && !fp.widths?.length;
  const widths = resetSides ? undefined : footprintSideWidths({ points: fp.points, width, widths: inheritSides(fp.widths, oldFp?.widths) });
  const lgSides = inheritSides(fp.laubengang, oldFp?.laubengang);
  const mgSides = inheritSides(fp.mittelgang, oldFp?.mittelgang);
  const centerline = centerlineFromFootprint(fp, widths);
  const distribution = opts.targetUnitDistribution ?? b.targets?.targetUnitDistribution;
  const workBuilding: Building = { ...b, footprint: fp, targets: { ...(b.targets ?? {}), targetUnitDistribution: distribution } };
  // Lärmwerte des Umweltdienstes je bisherigem Block (Regel UMW-L12; nur für die Teilung, nicht gespeichert)
  const serviceNoise = blocks.map((_, i) => req.environment?.blocks?.find((e) => e.blockIndex === i)?.sideNoise);

  const geometryChanged =
    !!opts.editedFootprint ||
    cp === 'width' ||
    cp === 'alignment' ||
    cp === 'reference_line' ||
    cp === 'orientation' ||
    blocks.length === 0 ||
    // Eckkern mit Laubengängen ein- oder ausgeschaltet (Umriss `eckkern` passt nicht zur Familie der Abschnitte)
    !!(fp as PolylineFootprint).eckkern !== blocks.some((bl) => isEckkernLgId(bl.typologyId)) ||
    // Tiefen je Seite, mit denen die Abschnitte nicht zugeschnitten sind (Prüfbefund 15.11.2026: sonst footprint.widths
    // [12, 14, 12, 14] neben 13 m tiefen Abschnitten)
    !blocksMatchSideWidths(centerline, blocks, widths, width, oldFp?.width ?? width);
  let specs: BlockSpec[] | null;
  let buttSplitAt: ((minTurn: number, maxTurn: number, onlyAt?: V[]) => ComputeResult | null) | null = null;
  let mitreSplitAt: ((maxDeg?: number) => ComputeResult | null) | null = null;
  // Hotel, Wohnheim, Büro (Dok. 121, Nutzer 16.12.2026): an stumpfen Knicken Gehrung bis 40° statt Stoß – die Mittelflure beider Flügel
  // treffen sich auf der Mittellinie und laufen durch; ein Stoß legte zwei Häuser mit getrennten Fluren und Kernen nebeneinander
  const openUse = (first?.floorFunctionIds ?? []).length > 0 && (first?.floorFunctionIds ?? []).every((id) => !hasDwellings(id) && (!!officeSpec(id) || !!lodgingSpec(id) || id === 'commercial'));
  if (geometryChanged) {
    const p0 = params.get(0);
    const pl = params.get(blocks.length - 1);
    // Laubengang bleibt beim Neuzuschnitt je Seite erhalten, wenn ein Abschnitt dieser Seite einer war (sonst automatisch nach der
    // Tiefe); ein ausdrücklicher Schalter der Seite geht vor. Früher galt „ein Laubengang-Abschnitt → alle Seiten Laubengang“ –
    // eine automatische Seite schaltete dann bei jeder Umrissänderung stillschweigend auf Laubengang um.
    // geschlossener Ring: kein Giebel, auch wenn der Aufrufer für den ersten/letzten Abschnitt einen meldet (die App schickte
    // isStartGable/isEndGable = erster/letzter Abschnitt – die Vorschau zeigte dann eine andere Eckteilung als die gespeicherte,
    // nach der die Grundrisse geplant werden; Nutzer 14.11.2026)
    const closed = isClosed(centerline);
    // Fugen (Dok. 69): ein Ende, das an ein anderes Teil des Verbunds stößt, ist kein Giebel
    const jt = (fp as PolylineFootprint).joints;
    specs = resegment(centerline, width, floors, global, { start: !closed && jt?.start === undefined && (p0?.isStartGable ?? true), end: !closed && jt?.end === undefined && (pl?.isEndGable ?? true) }, {
      floorFunctionIds: first?.floorFunctionIds,
      roof: first?.roof,
      // Höhen für die Einstufung als Hochhaus und die 30-m-Grenze des Wegs C (vorher die Voreinstellung 3,5/3 m)
      ...({ firstFloorHeight: heights.first, floorHeight: heights.floor } as Partial<BlockSpec>),
    }, undefined, widths, mergeLegacyLaubengang(lgSides, legacyLaubengangSides(centerline, blocks)), b.transformation.rotation ?? 0, opts.galleryCourt, mgSides, !!(fp as PolylineFootprint).eckkern, opts.keepLength !== false);
    // geknickte Linie, die sich als Ganzes nicht in Abschnitte teilen lässt (Nutzer 12.12.2026, Darmstadt: Winkel 95° mit 23 m
    // Mittelschenkel und stumpfem Knick 32° – jede Teilstrecke für sich teilbar): am flachsten Knick auf Gehrung in zwei Linien
    // teilen, beide als Verbund mit Fuge
    const mitreSplit = (maxDeg = KNICK_SPLIT_MAX_DEG): ComputeResult | null => {
      if (!closed && centerline.length >= 3 && !fp.joints) {
        const turnAt = (k: number): number => {
          const u = norm(sub(centerline[k]!, centerline[k - 1]!));
          const v = norm(sub(centerline[k + 1]!, centerline[k]!));
          return (Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y) * 180) / Math.PI;
        };
        const ks = Array.from({ length: centerline.length - 2 }, (_, i) => i + 1).sort((p, q) => Math.abs(turnAt(p)) - Math.abs(turnAt(q)));
        const { editedFootprint: _e1, ...rest } = opts;
        void _e1;
        for (const k of ks) {
          const m = Math.round((turnAt(k) / 2) * 10) / 10;
          if (Math.abs(m) > maxDeg) continue;
          const piece = (from: number, to: number, joints: { start?: number; end?: number }): PolylineFootprint => {
            const ws = widths?.slice(from, to);
            const even = !ws?.length || ws.every((w) => Math.abs(w - ws[0]!) < 1e-6);
            return { type: 'polyline', points: centerline.slice(from, to + 1).map((q) => ({ x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 })), width: ws?.[0] ?? width, ...(even ? {} : { widths: ws }), alignment: 'center', joints };
          };
          const fps = [piece(0, k, { end: m }), piece(k, centerline.length - 1, { start: m })];
          const complexId = ((b.properties as { complexId?: string } | undefined)?.complexId ?? b.id) as string;
          const parts: Building[] = [];
          for (const [i, pf] of fps.entries()) {
            const pb: Building = { ...b, id: i === 0 ? b.id : `${b.id}~${i}`, footprint: pf, properties: { ...(b.properties ?? { isLocked: false, isVisible: true }), complexId } as Building['properties'] };
            const r = regenerateBuilding({ ...req, building: pb, blockPlanGenerationParamsList: [], options: { ...rest, editedFootprint: pf } });
            const rb = r.success ? (r.plotraObjects.find((o) => o.type === 'building') as Building | undefined) : undefined;
            if (!rb || rb.detailing?.type !== 'detailed') break;
            parts.push(rb);
          }
          if (parts.length === 2) return { plotraObjects: parts, messages: [{ message: 'This bent building could not be divided as one line, so it was divided on the mitre of its flattest bend into two wings of one building complex.' }], success: true };
        }
      }
      return null;
    };
    /** an allen Knicken der Linie mit Drehung unter FLAT_CORNER_MAX_TURN_DEG zugleich auf Gehrung teilen (mindestens zwei solche Knicke) */
    const mitreSplitAll = (maxDeg: number): ComputeResult | null => {
      if (closed || centerline.length < 4 || fp.joints) return null;
      const turnAt = (k: number): number => {
        const u = norm(sub(centerline[k]!, centerline[k - 1]!));
        const v = norm(sub(centerline[k + 1]!, centerline[k]!));
        return (Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y) * 180) / Math.PI;
      };
      const ks = Array.from({ length: centerline.length - 2 }, (_, i) => i + 1).filter((k) => Math.abs(turnAt(k)) < FLAT_CORNER_MAX_TURN_DEG && Math.abs(turnAt(k)) / 2 <= maxDeg);
      if (ks.length < 2) return null;
      const { editedFootprint: _e2, ...rest } = opts;
      void _e2;
      const cuts = [0, ...ks, centerline.length - 1];
      const ms = ks.map((k) => Math.round((turnAt(k) / 2) * 10) / 10);
      const complexId = ((b.properties as { complexId?: string } | undefined)?.complexId ?? b.id) as string;
      const parts: Building[] = [];
      for (let i = 0; i + 1 < cuts.length; i++) {
        const from = cuts[i]!;
        const to = cuts[i + 1]!;
        const ws = widths?.slice(from, to);
        const even = !ws?.length || ws.every((w) => Math.abs(w - ws[0]!) < 1e-6);
        const joints = { ...(i > 0 ? { start: ms[i - 1]! } : {}), ...(i < ks.length ? { end: ms[i]! } : {}) };
        const pf: PolylineFootprint = { type: 'polyline', points: centerline.slice(from, to + 1).map((q) => ({ x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 })), width: ws?.[0] ?? width, ...(even ? {} : { widths: ws }), alignment: 'center', joints };
        const pb: Building = { ...b, id: i === 0 ? b.id : `${b.id}~${i}`, footprint: pf, properties: { ...(b.properties ?? { isLocked: false, isVisible: true }), complexId } as Building['properties'] };
        const r = regenerateBuilding({ ...req, building: pb, blockPlanGenerationParamsList: [], options: { ...rest, editedFootprint: pf } });
        const rb = r.success ? (r.plotraObjects.find((o) => o.type === 'building') as Building | undefined) : undefined;
        if (!rb || rb.detailing?.type !== 'detailed') return null;
        parts.push(rb);
      }
      return { plotraObjects: parts, messages: [{ message: `This bent building has bends no section plan can follow, so it was divided on their mitres into ${parts.length} wings of one building complex.` }], success: true };
    };
    /**
     * Stoß an einem Knick (Nutzer 13.12.2026, „alle Gebäude, auch selbstgezeichnete“): ein Flügel läuft über den Knick hinaus bis zur
     * Außenfassade des anderen, der andere beginnt an seiner Innenfassade (Fuge mit Gehrung Drehung − 90°), die Strecke dort ist am
     * durchlaufenden Flügel verdeckt (Dok. 69, Kern an die verdeckte Strecke). Für spitze Ecken (Innenwinkel unter 78°, die die
     * Grundrissplanung nicht zurückdrehen kann) und kurze Schenkel, an denen kein Eckabschnitt Platz hat (Z 25/20/25). Die äußere
     * Spitze des gezeichneten Umrisses entfällt.
     */
    const buttSplit = (minTurn: number, maxTurn: number, onlyAt?: V[]): ComputeResult | null => {
      // nicht in der Laubengang-Fassung nach Lärm (vorgegebene Galerieseiten): scheitert sie an der Teilung, gilt sie als nicht möglich
      if (closed || centerline.length < 3 || opts.galleryCourt) return null;
      const segW = (i: number) => widths?.[i] ?? width;
      const cross2 = (a: V, b: V) => a.x * b.y - a.y * b.x;
      /** Schnitt der Geraden p + t·d mit q + s·e */
      const meet = (p: V, d: V, q: V, e: V): V | null => {
        const den = cross2(d, e);
        if (Math.abs(den) < 1e-9) return null;
        return add(p, mul(d, cross2(sub(q, p), e) / den));
      };
      const turnAt = (k: number): number => {
        const u = norm(sub(centerline[k]!, centerline[k - 1]!));
        const v = norm(sub(centerline[k + 1]!, centerline[k]!));
        return (Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y) * 180) / Math.PI;
      };
      const r3 = (q: V) => ({ x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 });
      const mitreOf = (face: V, d: V, end: 'start' | 'end'): number | null => {
        const n = { x: -d.y, y: d.x };
        const ang = (Math.atan2(dot(face, d), dot(face, n)) * 180) / Math.PI;
        const m = end === 'end' ? -ang : ang;
        const mm = ((((m + 90) % 180) + 180) % 180) - 90;
        if (Math.abs(mm) > FLAT_CORNER_MITRE_MAX_DEG) return null;
        return Math.abs(mm) < 1 ? 0 : Math.round(mm * 10) / 10;
      };
      const ks = Array.from({ length: centerline.length - 2 }, (_, i) => i + 1).filter((k) => Math.abs(turnAt(k)) >= minTurn && Math.abs(turnAt(k)) <= maxTurn && (!onlyAt || onlyAt.some((q) => dist(q, centerline[k]!) < width)));
      const { editedFootprint: _e3, ...rest } = opts;
      void _e3;
      const complexId = ((b.properties as { complexId?: string } | undefined)?.complexId ?? b.id) as string;
      const ownJ = (fp as PolylineFootprint).joints;
      const ownCovered = (fp as PolylineFootprint).covered;
      const n = centerline.length - 1; // Segmente
      for (const k of ks) {
        const s = Math.sign(turnAt(k)); // +1: Innenseite links
        const p = centerline[k]!;
        const dIn = norm(sub(p, centerline[k - 1]!));
        const dOut = norm(sub(centerline[k + 1]!, p));
        const left = (d: V) => ({ x: -d.y, y: d.x });
        // zuerst der längere Schenkel als durchlaufender Flügel
        const lenIn = dist(p, centerline[k - 1]!);
        const lenOut = dist(p, centerline[k + 1]!);
        for (const throughFirst of lenIn >= lenOut ? [true, false] : [false, true]) {
          // durchlaufender Flügel T (Richtung dT, über p hinaus), anstoßender Flügel S (Richtung dS von p weg)
          const dT = throughFirst ? dIn : mul(dOut, -1);
          const dS = throughFirst ? dOut : mul(dIn, -1);
          const wT = segW(throughFirst ? k - 1 : k);
          const wS = segW(throughFirst ? k : k - 1);
          // Innenseite: auf der Seite von T, zu der S abbiegt
          const side = Math.sign(dot(dS, left(dT))) || s;
          const nT = mul(left(dT), side);
          const innerT = add(p, mul(nT, wT / 2));
          const sStart = meet(p, dS, innerT, dT);
          const nS = left(dS);
          const outerS = Math.sign(dot(nS, dT)) > 0 ? nS : mul(nS, -1); // Fassade von S auf der Außenseite (Richtung T-Fortsetzung)
          const X = meet(add(p, mul(outerS, wS / 2)), dS, innerT, dT);
          const Y = meet(add(p, mul(outerS, -wS / 2)), dS, innerT, dT);
          if (!sStart || !X || !Y) continue;
          const ext = dot(sub(X, p), dT);
          if (ext < 0 || ext > wT * 1.5) continue;
          const tEnd = add(p, mul(dT, ext));
          const sLen = throughFirst ? dist(sStart, centerline[k + 1]!) : dist(sStart, centerline[k - 1]!);
          if (sLen < 6) continue;
          let tPts: V[];
          let sPts: V[];
          let tWs: number[] | undefined;
          let sWs: number[] | undefined;
          let tJ: { start?: number; end?: number } | undefined;
          let sJ: { start?: number; end?: number };
          if (throughFirst) {
            tPts = [...centerline.slice(0, k), tEnd];
            sPts = [sStart, ...centerline.slice(k + 1)];
            tWs = widths?.slice(0, k);
            sWs = widths?.slice(k, n);
            const m = mitreOf(dT, dS, 'start');
            if (m === null) continue;
            tJ = ownJ?.start !== undefined ? { start: ownJ.start } : undefined;
            sJ = { start: m, ...(ownJ?.end !== undefined ? { end: ownJ.end } : {}) };
          } else {
            tPts = [tEnd, ...centerline.slice(k + 1)];
            sPts = [...centerline.slice(0, k), sStart];
            tWs = widths?.slice(k, n);
            sWs = widths?.slice(0, k);
            const m = mitreOf(dT, mul(dS, -1), 'end');
            if (m === null) continue;
            tJ = ownJ?.end !== undefined ? { end: ownJ.end } : undefined;
            sJ = { ...(ownJ?.start !== undefined ? { start: ownJ.start } : {}), end: m };
          }
          const even = (ws?: number[]) => !ws?.length || ws.every((w) => Math.abs(w - ws[0]!) < 1e-6);
          const fpOf = (pts: V[], ws: number[] | undefined, joints: { start?: number; end?: number } | undefined, covered: { a: V; b: V }[]): PolylineFootprint => ({
            type: 'polyline',
            points: pts.map(r3),
            width: ws?.[0] ?? width,
            ...(even(ws) ? {} : { widths: ws }),
            alignment: 'center',
            ...(joints && Object.keys(joints).length ? { joints } : {}),
            ...(covered.length ? { covered } : {}),
          });
          const onLine = (c: { a: V; b: V }, pts: V[]) => pts.some((_, i) => i + 1 < pts.length && Math.abs(cross2(norm(sub(pts[i + 1]!, pts[i]!)), sub(mul(add(c.a, c.b), 0.5), pts[i]!))) < segW(i) / 2 + 1 && dot(sub(mul(add(c.a, c.b), 0.5), pts[i]!), sub(pts[i + 1]!, pts[i]!)) >= 0 && dot(sub(mul(add(c.a, c.b), 0.5), pts[i + 1]!), sub(pts[i]!, pts[i + 1]!)) >= 0);
          const fpT = fpOf(tPts, tWs, tJ, [{ a: r3(Y), b: r3(X) }, ...(ownCovered ?? []).filter((c) => onLine(c, tPts))]);
          const fpS = fpOf(sPts, sWs, sJ, (ownCovered ?? []).filter((c) => onLine(c, sPts)));
          const order = throughFirst ? [fpT, fpS] : [fpS, fpT];
          const parts: Building[] = [];
          for (const [i, pf] of order.entries()) {
            const pb: Building = { ...b, id: i === 0 ? b.id : `${b.id}~${i}`, footprint: pf, properties: { ...(b.properties ?? { isLocked: false, isVisible: true }), complexId } as Building['properties'] };
            const r = regenerateBuilding({ ...req, building: pb, blockPlanGenerationParamsList: [], options: { ...rest, editedFootprint: pf } });
            const rbs = r.success ? (r.plotraObjects.filter((o) => o.type === 'building') as Building[]) : [];
            if (!rbs.length || rbs.some((x) => x.detailing?.type !== 'detailed')) break;
            // ein Flügel kann selbst wieder geteilt werden (Z: der anstoßende Flügel ist ein L) – Kennungen fortlaufend
            parts.push(...rbs.map((x, j) => (j === 0 ? x : { ...x, id: `${pb.id}~${j}` })));
          }
          if (parts.length >= 2 && parts.length >= order.length) {
            const seen = new Set<string>();
            const uniq = parts.map((x, i) => {
              const id = seen.has(x.id) ? `${b.id}~${i}` : x.id;
              seen.add(id);
              return { ...x, id };
            });
            return { plotraObjects: uniq, messages: [{ message: `At a bend without a plannable corner section, one wing now runs through and the other abuts it (${uniq.length} wings of one building complex).` }], success: true };
          }
        }
      }
      return null;
    };
    buttSplitAt = buttSplit;
    mitreSplitAt = mitreSplit;
    // Eckabschnitt an einem Knick, den die Grundrissplanung nicht rechtwinklig planen und zurückdrehen kann (Nutzer 13.12.2026,
    // gezeichnete Linien: flacher Knick 150°, Dresden – Drehung unter 78° ohne Knotenmodul, host/skew.ts MAX_OBTUSE_SKEW_DEG; die
    // Ecke blieb ohne Grundriss, „Teilstück ohne Treppenkern“): ebenso am Knick auf Gehrung in zwei Flügel teilen
    const flatCorner = !!specs?.some((sp) => {
      if (!sp.corner || sp.centerline.length !== 3 || sp.typologyId === KEIL_ID || sp.typologyId === FUGE_ID) return false;
      const [p0, p1, p2] = sp.centerline as [V, V, V];
      const u = norm(sub(p1, p0));
      const v = norm(sub(p2, p1));
      return (Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y))) * 180) / Math.PI < FLAT_CORNER_MAX_TURN_DEG;
    });
    // Büro, Hotel, Wohnheim (Nutzer 17.12.2026: „Innenwände niemals als Winkelhalbierende in die Ecke“ – auch keine Gebäudefuge): ein
    // Lauf, den die Struktur als eine Platte plant (Flur am Knick durchlaufend, floorplan.ts), wird nicht auf Gehrung in Häuser geteilt
    const structureRun = openUse && !closed && centerline.length >= 3 && !(widths?.some((x) => Math.abs(x - width) > 1e-6)) && structurePlannable(centerline, width);
    if (flatCorner && !structureRun) {
      // alle solchen Knicke zugleich (Dresden: zwei Knicke mit 63° und 70° Drehung, Mittelschenkel 24 m – an nur einem geteilt bliebe
      // der andere als Eckabschnitt ohne Grundriss), sonst nur am flachsten
      const ms = mitreSplitAll(FLAT_CORNER_MITRE_MAX_DEG) ?? mitreSplit(FLAT_CORNER_MITRE_MAX_DEG);
      if (ms) return ms;
    }
    // spitze Ecke (Innenwinkel unter 78°, Drehung über 102°): die Grundrissplanung dreht sie nicht zurück → Stoß
    const acuteCorner = !!specs?.some((sp) => {
      if (!sp.corner || sp.centerline.length !== 3 || sp.typologyId === KEIL_ID || sp.typologyId === FUGE_ID) return false;
      const [p0, p1, p2] = sp.centerline as [V, V, V];
      const u = norm(sub(p1, p0));
      const v = norm(sub(p2, p1));
      return (Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y))) * 180) / Math.PI > 90 + ACUTE_CORNER_MAX_DEV_DEG;
    });
    if (acuteCorner) {
      const bs = buttSplit(90 + ACUTE_CORNER_MAX_DEV_DEG, 90 + FLAT_CORNER_MITRE_MAX_DEG);
      if (bs) return polygonBars ? polygonBars(bs) : bs;
    }
    if (!specs) {
      const fb = polygonFallback?.();
      if (fb) return fb;
      const ms = mitreSplit(openUse ? OPEN_USE_MITRE_MAX_DEG : undefined);
      if (ms) return ms;
      // kein Eckabschnitt hat Platz (kurze Schenkel, Z): Stoß an einem Knick, rechtwinklig bis spitz
      const bs = buttSplit(180 - FLAT_CORNER_MAX_TURN_DEG - 24, 90 + FLAT_CORNER_MITRE_MAX_DEG);
      if (bs) return polygonBars ? polygonBars(bs) : bs;
      return { plotraObjects: [b], messages: [{ message: 'The building is too short for a block plan.' }], success: false };
    }
    // schräge Fuge: Gehrung am ersten/letzten Abschnitt (Übergangsfeld, mitre.ts)
    if (jt?.start && specs[0] && specs[0].centerline.length === 2) specs[0] = { ...specs[0], startGable: false, mitre: { ...(specs[0].mitre ?? {}), start: jt.start } };
    const sl = specs.length - 1;
    if (jt?.end && specs[sl] && specs[sl]!.centerline.length === 2) specs[sl] = { ...specs[sl]!, endGable: false, mitre: { ...(specs[sl]!.mitre ?? {}), end: jt.end } };
    // schräger Giebel: Gehrung am ersten/letzten Abschnitt, der Giebel bleibt (Fenster)
    const gm = (fp as PolylineFootprint).gableMitre;
    if (gm?.start && jt?.start === undefined && specs[0] && specs[0].centerline.length === 2) specs[0] = { ...specs[0], mitre: { ...(specs[0].mitre ?? {}), start: gm.start } };
    if (gm?.end && jt?.end === undefined && specs[sl] && specs[sl]!.centerline.length === 2) specs[sl] = { ...specs[sl]!, mitre: { ...(specs[sl]!.mitre ?? {}), end: gm.end } };
    // Fugenenden (auch rechtwinklige, ohne Gehrung) für den Abstand der Fassadensprünge
    if (jt?.start !== undefined && specs[0]) specs[0] = { ...specs[0], jointEnds: { ...(specs[0].jointEnds ?? {}), start: true } };
    if (jt?.end !== undefined && specs[sl]) specs[sl] = { ...specs[sl]!, jointEnds: { ...(specs[sl]!.jointEnds ?? {}), end: true } };
    // Verbund (Dok. 69 §8): keine Abschnittsgrenze in einer verdeckten Strecke – der Lauf wird so geteilt, dass ein Abschnitt mittig
    // über ihr liegt (sein Kern kommt an den Knoten, withCoreAt)
    if (jt || (fp as PolylineFootprint).covered?.length) specs = resplitAtCovered(specs, (fp as PolylineFootprint).covered ?? [], width, global.blockPlanConfig);
    // Keep the section heights when the footprint is edited (lengthened, a corner moved …): every new section
    // takes storeys, uses and roof of the old section nearest to it – instead of the building's highest storey count
    if (blocks.length) {
      const segDist = (p: V, cl: V[]) => {
        let m = Infinity;
        for (let i = 0; i + 1 < cl.length; i++) {
          const a = cl[i];
          const ab = sub(cl[i + 1], a);
          const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(dot(ab, ab), 1e-9)));
          m = Math.min(m, dist(p, add(a, mul(ab, t))));
        }
        return m;
      };
      const mid = (cl: V[]) => {
        const L = polylineLength(cl);
        let acc = 0;
        for (let i = 0; i + 1 < cl.length; i++) {
          const l = dist(cl[i], cl[i + 1]);
          if (acc + l >= L / 2 && l > 0) return add(cl[i], mul(sub(cl[i + 1], cl[i]), (L / 2 - acc) / l));
          acc += l;
        }
        return cl[0];
      };
      specs = specs.map((sp) => {
        const m = mid(sp.centerline);
        let best = blocks[0];
        let bd = Infinity;
        for (const bl of blocks) {
          const d = segDist(m, bl.centerline);
          if (d < bd) {
            bd = d;
            best = bl;
          }
        }
        return {
          ...sp,
          numberOfFloors: best.numberOfFloors,
          floorFunctionIds: adjustFloorFunctions(best.floorFunctionIds, best.numberOfFloors),
          roof: best.roof ?? sp.roof,
          zOffset: best.zOffset ?? sp.zOffset,
        };
      });
      // Lärmwerte je Seite (eigene Angabe und Umweltdienst) auf die neuen Abschnitte an gleicher Lage (Regel UMW-L12)
      specs = specs.map((sp) => ({ ...sp, ...carryNoise(blocks, serviceNoise, sp.centerline) }));
    }
  } else {
    const n = blocks.length;
    const ringClosed = isClosed(centerline);
    specs = blocks.map((bl, i) => {
      const p = params.get(i);
      return {
        centerline: bl.centerline.map((q) => ({ x: q.x, y: q.y })),
        ...(bl.widths?.length ? { widths: bl.widths.slice() } : {}),
        ...(bl.mitre ? { mitre: { ...bl.mitre } } : {}),
        typologyId: bl.typologyId,
        // Teilung mit Vorgabe des Nutzers (Dok. 52 E5): Typologie und Variante bleiben, die Teilung wird unten übernommen
        variantId: cp === 'unit_mix' && !bl.teilung?.user ? undefined : bl.variantId,
        allowFamilyChange: cp === 'unit_mix' && !bl.teilung?.user && !bl.typologyId.endsWith('_corner'),
        startGable: !ringClosed && !(i === 0 && (fp as PolylineFootprint).joints?.start !== undefined) && (p?.isStartGable ?? i === 0),
        endGable: !ringClosed && !(i === n - 1 && (fp as PolylineFootprint).joints?.end !== undefined) && (p?.isEndGable ?? i === n - 1),
        corner: bl.centerline.length >= 3,
        numberOfFloors: bl.numberOfFloors,
        floorFunctionIds: adjustFloorFunctions(bl.floorFunctionIds, bl.numberOfFloors),
        // geschlossener Blockrand: Kernseite neu wählen (Hof = ruhige Seite, chooseCoreSide) – sie ist nicht vom Nutzer gesetzt.
        // Laubengang: Galerieseite bleibt (sie hängt an der Segmentierung, Stoß-Ecken Regel LG-2/LG-7)
        // Laubengang-Eckabschnitt: `isFlipped` trägt erst ab LG_CORNER_ARM_SIDE_REVISION die Galerieseite des zweiten Arms (Regel
        // LG-7a); ältere Ecken (und Ecken ohne gespeicherte Teilung) übernehmen sie vom geraden Abschnitt, der den zweiten Arm
        // fortsetzt – sonst wechselte die Galerie im Flügel die Seite (Prüfung 15.11.2026)
        isFlipped: ringClosed && !isLaubengangId(bl.typologyId)
          ? null
          : isLaubengangId(bl.typologyId) && bl.centerline.length >= 3 && (bl.teilung?.revision ?? 0) < LG_CORNER_ARM_SIDE_REVISION
            ? lgCornerArmBOuter(blocks, i)
            : bl.isFlipped,
        isMirrored: bl.isMirrored,
        zOffset: bl.zOffset,
        floorsBelowLevelZero: bl.floorsBelowLevelZero,
        roof: bl.roof,
        covered: bl.coveredSides,
        ...(bl.sideNoise ? { sideNoise: bl.sideNoise } : {}),
        ...(bl.sunSides ? { sunSides: bl.sunSides } : {}),
        ...(serviceNoise[i] ? { serviceNoise: serviceNoise[i] } : {}),
      };
    });
  }
  // Verbund (Dok. 69 §8): Kern gerader Abschnitte an die verdeckte Strecke (dort stößt ein anderes Teil an, keine Fenster)
  const cov = (fp as PolylineFootprint).covered;
  if (cov?.length) specs = specs.map((sp) => withCoreAt(sp, cov, width));
  // gezeichnete Fassadensprünge (Zerlegung, Dok. 69): je geradem Abschnitt als eigene Sprünge der Fassade
  const runs = (fp as PolylineFootprint).facadeRuns;
  if (runs?.length)
    specs = specs.map((sp) => {
      if (sp.centerline.length !== 2 || sp.corner) return sp;
      const own = reliefFromRuns({ centerline: sp.centerline, width: sp.widths?.[0] ?? width, runs });
      return own.length ? { ...sp, ownRelief: own } : sp;
    });
  let out = relayoutBuilding(workBuilding, specs, centerline, width, global, distribution, heights, widths);
  // Dok. 52 E5: vom Nutzer gesetzte Feldgrenzen (Grundriss-Editor) bleiben, solange Lage und Typologie des Abschnitts gleich sind
  const carried = geometryChanged ? null : carryUserTeilung(blocks, out);
  if (carried) out = carried.building;
  // händische Teilung (handTeilung.ts): Wohnungsvolumen der übernommenen Abschnitte aus den Feldern, nicht aus dem Layout der Engine
  for (const k of carried?.kept ?? []) out = applyTeilungVolumes(out, k);
  const ofp = out.footprint as PolylineFootprint;
  if (geometryChanged) {
    ofp.points = fp.points.map((p) => ({ x: p.x, y: p.y }));
    ofp.alignment = fp.alignment;
    ofp.width = width;
  }
  if (widths) ofp.widths = widths.slice();
  else delete ofp.widths;
  if (lgSides?.some((v) => v !== null && v !== undefined)) ofp.laubengang = lgSides.slice();
  else delete ofp.laubengang;
  if (mgSides?.some((v) => v === true)) ofp.mittelgang = mgSides.slice();
  else delete ofp.mittelgang;
  if ((fp as PolylineFootprint).eckkern) ofp.eckkern = true;
  else delete ofp.eckkern;
  // Eckabschnitt ohne regelkonforme Eckteilung (Nutzer 13.12.2026, Darmstadt: 13,5 m tief, kurzer Schenkel 11 m – die alte Teilung
  // legte eine Eckwohnung von 12,8 × 17,5 m an, für die es keinen Grundriss gibt): Stoß an diesem Knick, wenn danach jede Ecke passt
  if (geometryChanged && buttSplitAt && !carried) {
    const bad = badCorners(out);
    if (bad.length) {
      const bs = buttSplitAt(180 - FLAT_CORNER_MAX_TURN_DEG - 24, 90 + FLAT_CORNER_MITRE_MAX_DEG, bad);
      if (bs && bs.plotraObjects.every((o) => o.type !== 'building' || !badCorners(o as Building).length)) {
        // Stoß statt Gehrung (Nutzer 17.12.2026: keine Fuge auf der Winkelhalbierenden)
        return polygonBars ? polygonBars(bs) : bs;
      }
    }
  }
  // gekappte Spitzen (Nutzer 17.12.2026): Grundriss für die volle Spitze geplant, an der Schnittkante beschnitten
  if ((fp as PolylineFootprint).cuts?.length) {
    ofp.cuts = (fp as PolylineFootprint).cuts!.filter((c) => c.at >= 1 && c.at <= ofp.points.length - 2).map((c) => ({ ...c }));
    if (!ofp.cuts.length) delete ofp.cuts;
    out = clipBuildingToCuts(out);
  } else delete ofp.cuts;
  const result: ComputeResult = { plotraObjects: [out], messages: [], success: true };
  // Mittelgang gewählt, aber nicht möglich (Länge außerhalb 21–56 m, Ecken): Hinweis, die Teilung ist die ohne Mittelgang
  const mgBlocks = (out.detailing as DetailedDetailing).blocks?.filter((bl) => isMittelgangId(bl.typologyId)).length ?? 0;
  if (mgSides?.some((v) => v === true) && !mgBlocks)
    result.messages.push({ message: 'A central corridor is possible for straight buildings of 24–28 m length (15–18.5 m deep) or 46–56 m length (15–16 m deep); this building was divided without it.' });
  if (carried?.lost.length) result.messages.push({ message: `The unit division you set in the floor plan editor no longer fits section ${carried.lost.map((i) => i + 1).join(', ')} and was recalculated.` });
  // Regel UMW-L12: bei sehr hohem Lärm die Laubengang-Fassung an der Lärmseite bewerten (gewählt oder als Alternative). Nur auf Anfrage
  // (Server vor den Grundrissen, environment/teilung.ts): die zweite Neuberechnung kostet mehrere Sekunden und gehört nicht in jede
  // Änderung am Baukörper oder die Vorschau im Browser (Prüfung 16.11.2026: Leipziger 1 kalt 5,7–6,8 s statt 2,1 s)
  // (Eckkern mit Laubengängen: die Erschließung ist gewählt – keine Laubengang-Fassung nach Lärm, die den Winkel neu teilte)
  if (req.noiseAlternative === true && !(ofp as PolylineFootprint).eckkern) {
    const alt = laubengangNoiseAlternative(req, out, (r) => regenerateBuilding({ ...r, noiseAlternative: false }));
    if (alt) {
      result.messages.push({ message: alt.summary_de });
      if (alt.selected) result.plotraObjects = [alt.building];
      else result.alternatives = [alt];
    }
  }
  return result;
}

/**
 * Galerieseite des zweiten Arms eines Laubengang-Eckabschnitts aus einer Teilung vor LG_CORNER_ARM_SIDE_REVISION (Regel LG-7a):
 * true = Außenseite der Drehung, wie der gerade Laubengang-Abschnitt, der den Arm fortsetzt (Galerie seiner gespeicherten Teilung,
 * sonst seine Kernseite `isFlipped` = links). Ohne solchen Abschnitt: Innenseite (bisherige Ecken).
 */
export function lgCornerArmBOuter(blocks: readonly Block[], i: number): boolean {
  const cl = blocks[i]!.centerline;
  const [a, p, q] = [cl[0]!, cl[1]!, cl[cl.length - 1]!];
  const dA = norm(sub(p, a));
  const dB = norm(sub(q, p));
  const turnLeft = dA.x * dB.y - dA.y * dB.x > 0;
  const crossB = (v: V) => dB.x * (v.y - p.y) - dB.y * (v.x - p.x);
  let best: { d: number; left: boolean } | null = null;
  blocks.forEach((bl, j) => {
    if (j === i || bl.centerline.length !== 2 || !isLaubengangId(bl.typologyId)) return;
    const [c0, c1] = [bl.centerline[0]!, bl.centerline[1]!];
    // auf der Linie des zweiten Arms, hinter der Ecke
    if (Math.abs(crossB(c0)) > 0.5 || Math.abs(crossB(c1)) > 0.5) return;
    const m = mul(add(c0, c1), 0.5);
    const d = dot(sub(m, p), dB);
    if (d <= 0) return;
    const g = bl.teilung?.galleries?.[0]?.rect;
    let left: boolean;
    if (g?.length) {
      const gc = g.reduce((s2: V, v: V) => add(s2, mul(v, 1 / g.length)), { x: 0, y: 0 });
      left = crossB(gc) > 0;
    } else {
      const same = dot(norm(sub(c1, c0)), dB) > 0;
      left = (bl.isFlipped ?? false) === same;
    }
    if (!best || d < best.d) best = { d, left };
  });
  const found = best as { d: number; left: boolean } | null;
  return found ? found.left !== turnLeft : false;
}

/** /compute/generate-on-block – re-plan the building honouring the (possibly changed) typology of one block. */
export function generateOnBlock(req: GenerateOnBlockRequest): ComputeResult {
  const p = req.blockPlanGenerationParams;
  const list = p ? [p] : [];
  return regenerateBuilding({ building: req.building, blockPlanGenerationParamsList: list, userProjectDefaults: req.userProjectDefaults, options: { changedParameter: 'detailing' } });
}

/** /compute/create-detailed-building */
export function createDetailedBuilding(req: CreateDetailedBuildingRequest): ComputeResult {
  const spec = req.buildingSpecification;
  const global = resolveGlobalInputs({ blockPlanConfig: spec.blockPlanConfig });
  let width = 13;
  let pts: V[];
  let widths: number[] | undefined;
  let lgSides: (boolean | null)[] | undefined;
  if (req.footprint.type === 'polyline') {
    width = req.footprint.width > 0 ? req.footprint.width : 13;
    widths = footprintSideWidths({ ...req.footprint, width });
    lgSides = req.footprint.laubengang;
    pts = centerlineFromFootprint(req.footprint, widths);
  } else {
    pts = [...ensureCCW(req.footprint.polygon)];
    pts.push({ ...pts[0] });
  }
  if (spec.isClosed && !isClosed(pts)) pts = [...pts, { ...pts[0] }];
  const floors = Math.max(1, Math.round(spec.numberOfFloors));
  const specs = resegment(pts, width, floors, global, { start: spec.startIsGable, end: spec.endIsGable }, {
    floorFunctionIds: spec.floorFunctionIds,
    roof: spec.roof,
  }, undefined, widths, lgSides, req.transformation.rotation ?? 0, undefined, undefined, req.footprint.type === 'polyline' && !!req.footprint.eckkern);
  if (!specs) return { plotraObjects: [], messages: [{ message: 'The building is too short for a block plan.' }], success: false };
  const rng = createRng(req.seed ?? hashString(JSON.stringify(req.footprint)));
  const res = assembleBuilding({
    id: rng.uuid(),
    points: pts,
    width,
    ...(widths ? { widths } : {}),
    blocks: specs,
    firstFloorHeight: spec.firstFloorHeight,
    floorHeight: spec.floorHeight,
    targetUnitDistribution: spec.targetUnitDistribution,
    cfg: global.blockPlanConfig,
    position: { x: 0, y: 0 },
    rotation: req.transformation.rotation ?? 0,
  }).building;
  res.transformation = { position: { ...req.transformation.position, z: req.transformation.position.z ?? 0 }, rotation: req.transformation.rotation ?? 0 };
  if (req.footprint.type === 'polyline') {
    const fp = res.footprint as PolylineFootprint;
    fp.points = req.footprint.points.map((p) => ({ ...p }));
    fp.alignment = req.footprint.alignment;
    if (lgSides?.some((v) => v !== null && v !== undefined)) fp.laubengang = lgSides.slice();
    if (req.footprint.eckkern) fp.eckkern = true;
  }
  return { plotraObjects: [res], messages: [], success: true };
}

export { round, mul };

/**
 * Kernvorgabe eines geraden Abschnitts aus den verdeckten Strecken des Verbunds (Dok. 69 §8): die längste Strecke an einer
 * Längsfassade des Abschnitts (Abstand halbe Tiefe ± 0,5 m) – Kernmitte = ihre Mitte, Kernseite = ihre Seite.
 */
export function withCoreAt(sp: BlockSpec, covered: readonly { a: V; b: V }[], width: number): BlockSpec {
  const cl = sp.centerline;
  if (cl.length !== 2) return sp;
  const a = cl[0];
  const L = dist(a, cl[1]);
  if (L < 1e-6) return sp;
  const u = mul(sub(cl[1], a), 1 / L);
  const half = (sp.widths?.[0] ?? width) / 2;
  let best: { x: number; left: boolean; len: number } | null = null;
  const runs: { side: 1 | -1; u0: number; u1: number }[] = [];
  for (const c of covered) {
    const loc = (p: V) => ({ s: dot(sub(p, a), u), n: u.x * (p.y - a.y) - u.y * (p.x - a.x) });
    const la = loc(c.a);
    const lb = loc(c.b);
    if (Math.abs(Math.abs(la.n) - half) > 0.5 || Math.abs(Math.abs(lb.n) - half) > 0.5 || Math.sign(la.n) !== Math.sign(lb.n)) continue;
    const s0 = Math.max(0, Math.min(la.s, lb.s));
    const s1 = Math.min(L, Math.max(la.s, lb.s));
    if (s1 - s0 < 0.5) continue;
    runs.push({ side: la.n > 0 ? 1 : -1, u0: s0, u1: s1 });
    if (best && s1 - s0 <= best.len) continue;
    best = { x: (s0 + s1) / 2, left: la.n > 0, len: s1 - s0 };
  }
  return best ? { ...sp, coreAt: { x: best.x, left: best.left }, coveredRuns: runs } : sp;
}

/** Abschnittslängen für die Neuteilung am Knoten (m) */
const RESPLIT_MIN = 12;
const RESPLIT_MAX = 30;

/**
 * Verbund (Dok. 69 §8): Liegt die Grenze zweier gerader Abschnitte in einer verdeckten Strecke (dort stößt ein anderes Teil an), bekäme
 * die Wohnung an der Grenze nur die halbe freie Fassade des Knotens – ein 3-Zi fand so keinen Grundriss. Der gerade Lauf wird dann neu
 * geteilt: ein Abschnitt mittig über der Strecke, die übrigen gleich lang links und rechts davon (je 12–30 m, jede Länge mit einer
 * Spänner-Familie); bevorzugt so wenige Abschnitte wie möglich, dann möglichst gleich lange.
 */
export function resplitAtCovered(specs: BlockSpec[], covered: readonly { a: V; b: V }[], width: number, cfg: BlockPlanConfig): BlockSpec[] {
  if (!covered.length || specs.length < 2) return specs;
  const straight = (sp: BlockSpec) => sp.centerline.length === 2 && !sp.corner && !isLaubengangId(sp.typologyId) && !isMittelgangId(sp.typologyId) && (sp.widths?.[0] ?? width) === width;
  const out: BlockSpec[] = [];
  let i = 0;
  while (i < specs.length) {
    // Kette gerader, fluchtender Abschnitte ab i
    let j = i;
    if (straight(specs[i])) {
      const d0 = norm(sub(specs[i].centerline[1], specs[i].centerline[0]));
      while (j + 1 < specs.length && straight(specs[j + 1]) && dist(specs[j].centerline[1], specs[j + 1].centerline[0]) < 0.05) {
        const d1 = norm(sub(specs[j + 1].centerline[1], specs[j + 1].centerline[0]));
        if (Math.abs(d0.x * d1.y - d0.y * d1.x) > 0.01 || dot(d0, d1) < 0) break;
        j++;
      }
    }
    const chain = specs.slice(i, j + 1);
    out.push(...(chain.length >= 2 ? resplitChain(chain, covered, width, cfg) ?? chain : chain));
    i = j + 1;
  }
  return out;
}

function resplitChain(chain: BlockSpec[], covered: readonly { a: V; b: V }[], width: number, cfg: BlockPlanConfig): BlockSpec[] | null {
  const a = chain[0].centerline[0];
  const b = chain[chain.length - 1].centerline[1];
  const L = dist(a, b);
  const u = norm(sub(b, a));
  const half = width / 2;
  const cuts = chain.slice(0, -1).map((sp) => dot(sub(sp.centerline[1], a), u));
  // verdeckte Strecken an einer Längsseite der Kette, längs als [s0, s1]
  const runs: [number, number][] = [];
  for (const c of covered) {
    const na = u.x * (c.a.y - a.y) - u.y * (c.a.x - a.x);
    const nb = u.x * (c.b.y - a.y) - u.y * (c.b.x - a.x);
    if (Math.abs(Math.abs(na) - half) > 0.5 || Math.abs(Math.abs(nb) - half) > 0.5 || Math.sign(na) !== Math.sign(nb)) continue;
    const sa = dot(sub(c.a, a), u);
    const sb = dot(sub(c.b, a), u);
    runs.push([Math.max(0, Math.min(sa, sb)), Math.min(L, Math.max(sa, sb))]);
  }
  const inside = (cs: number[]) => runs.some(([s0, s1]) => cs.some((x) => x > s0 - 1 && x < s1 + 1));
  if (!runs.length || !inside(cuts)) return null;
  const [s0, s1] = runs.reduce((m, r) => (r[1] - r[0] > m[1] - m[0] ? r : m));
  const cm = (s0 + s1) / 2;
  const startGable = chain[0].startGable;
  const endGable = chain[chain.length - 1].endGable;
  const famOf = (from: number, to: number, first: boolean, last: boolean) =>
    chooseFamily({ width, length: to - from, startGable: first && startGable, endGable: last && endGable, corner: false }, cfg);
  let best: { cuts: number[]; score: number } | null = null;
  for (let cnt = chain.length; cnt <= chain.length + 1 && !best; cnt++) {
    for (let kL = 0; kL < cnt; kL++) {
      const kR = cnt - 1 - kL;
      for (let ell = RESPLIT_MIN; ell <= RESPLIT_MAX + 1e-9; ell += 0.25) {
        const A = cm - ell / 2;
        const B = L - cm - ell / 2;
        if ((kL === 0 ? Math.abs(A) > 1e-6 : A / kL < RESPLIT_MIN || A / kL > RESPLIT_MAX) || (kR === 0 ? Math.abs(B) > 1e-6 : B / kR < RESPLIT_MIN || B / kR > RESPLIT_MAX)) continue;
        const cs = [...Array.from({ length: kL }, (_, k) => ((k + 1) * A) / kL), ...Array.from({ length: kR }, (_, k) => cm + ell / 2 + (k * B) / kR)];
        if (inside(cs)) continue;
        const bounds = [0, ...cs, L];
        const lens = bounds.slice(1).map((x, k) => x - bounds[k]);
        if (lens.some((l, k) => famOf(bounds[k], bounds[k + 1], k === 0, k === lens.length - 1) === GENERIC_ID)) continue;
        const mean = L / lens.length;
        const score = lens.reduce((s, l) => s + (l - mean) ** 2, 0);
        if (!best || score < best.score - 1e-9) best = { cuts: cs, score };
      }
    }
  }
  if (!best) return null;
  const bounds = [0, ...best.cuts, L];
  const P = (x: number): V => add(a, mul(u, x));
  return bounds.slice(1).map((x, k) => {
    const first = k === 0;
    const last = k === bounds.length - 2;
    const tpl = chain[Math.min(chain.length - 1, k)];
    const mitre = { ...(first && chain[0].mitre?.start !== undefined ? { start: chain[0].mitre.start } : {}), ...(last && chain[chain.length - 1].mitre?.end !== undefined ? { end: chain[chain.length - 1].mitre!.end } : {}) };
    const { mitre: _m, variantId: _v, ...rest } = tpl;
    return {
      ...rest,
      centerline: [P(bounds[k]), P(x)],
      widths: [width],
      startGable: first && startGable,
      endGable: last && endGable,
      typologyId: famOf(bounds[k], x, first, last),
      ...(Object.keys(mitre).length ? { mitre } : {}),
    };
  });
}

/** Befunde Beherbergung als Generator-Meldungen (Dok. 121 N1), je Art einmal mit dem schlechtesten Wert */
export function lodgingMessages(buildings: Parameters<typeof lodgingFindings>[0]): { message: string }[] {
  const fs = lodgingFindings(buildings);
  const worst = (k: string, pick: (a: number, b: number) => number) => fs.filter((f) => f.kind === k).reduce<number | null>((m, f) => (m === null ? f.value : pick(m, f.value)), null);
  const out: { message: string }[] = [];
  const bf = worst('bf', Math.min);
  if (bf !== null) out.push({ message: `Lodging: only ${Math.round(bf * 100)} % barrier-free rooms on a floor (at least 10 %).` });
  const st = worst('stich', Math.max);
  if (st !== null) out.push({ message: `Lodging: dead-end corridor of ${Math.round(st)} m to a room door (at most 15 m, MBeVO § 6).` });
  const ro = worst('route', Math.max);
  if (ro !== null) out.push({ message: `Lodging: escape route of ${Math.round(ro)} m to the next stair (at most 35 m).` });
  const be = worst('stairs', Math.max);
  if (be !== null) out.push({ message: `Lodging: ${Math.round(be)} guest beds with only one stair direction – above 60 beds a second structural escape route is needed.` });
  const h60 = worst('hh60', Math.max);
  if (h60 !== null) out.push({ message: `High-rise of ${Math.round(h60)} m: above 60 m every floor needs two safety stairwells (MHHR 4.2.1).` });
  const ofs = officeFindings(buildings);
  const oh60 = ofs.filter((f) => f.kind === 'hh60').reduce<number | null>((m, f) => Math.max(m ?? 0, f.value), null);
  if (oh60 !== null && h60 === null) out.push({ message: `High-rise of ${Math.round(oh60)} m: above 60 m every floor needs two safety stairwells (MHHR 4.2.1).` });
  const oro = ofs.filter((f) => f.kind === 'route').reduce<number | null>((m, f) => Math.max(m ?? 0, f.value), null);
  if (oro !== null) out.push({ message: `Office: escape route of ${Math.round(oro)} m to the next stair (at most 35 m).` });
  const nc = ofs.filter((f) => f.kind === 'corridor').reduce((s, f) => s + f.value, 0);
  if (nc > 0) out.push({ message: `Office: ${nc} tenant unit(s) without direct access to a stair need a protected corridor.` });
  return out;
}
