/**
 * S3 – Skelette (architektur-generator §4.4): Produktionen × Kernlagen × Kernarten × Hinterzonenregel × Kernanzahl,
 * Guards (35-m-Rettungsweg optimistisch, Laubengang-Stich SN, D-04 Mittelwohnung, Kerntiefe), Dedupe per
 * kanonischem Schlüssel, Auswahl ≤ budget.maxSkeletons (je Typologie-Kombination mindestens das beste Skelett),
 * sortiert nach upperBound desc, key asc.
 */
import {
  GRID_MM,
  type Arm, type BehindCoreRule, type CirculationSpace, type CoreBaustein, type CoreKind, type CorePlacement, type CorePosition,
  type D4, type FloorGraph, type GenBudget, type GenInput, type GraphEdge, type GraphNode, type Id, type JointCell, type Mm,
  type PlateContext, type PrecheckResult, type ProfileView, type Rect, type Rejection, type Skeleton, type TraceStep,
  type Transform2, type Typology,
  type UnitTypeKey,
} from '@/model';
import { UNIT_NET_TARGET_M2, cmpNum, cmpStr, fmtM, hashHex, innerCorner, jointEdge, lArms, makeId, mm, rejection, resolveProjectOptions, roundScore, roundTo, toM, trace } from '@/core';
import { applyD4Rect, applyD4Side, areaMm2, bboxOf, polygonBBox, rect, rectEquals, toLocal } from '@/geom';
import { floorGraphTemplate } from '@/graph';
import { buildCoreBaustein, coreKindsFor } from './coreBaustein';
import { noiseClassOf } from '@/rules';
import { applicableProductions, typologyMixBonus, type FloorGuardCtx, type FloorProduction } from './floorGrammar';
import { LG_CORE_DAY_COL_MM, LG_DEEP_MID3_MAX_MM, LG_DEEP_MID3_MIN_MM, LG_DEEP_MID_MAX_MM, LG_DEEP_MID_MIN_MM, LG_END_BODY_MM, MG_CORE_MAX_DEPTH_MM, MG_CORRIDOR_MM, MG_ENTRY_MAX_MM, MG_GANG_END_MM, MG_NORTH_MIN_MM, MG_SOUTH_MIN_MM, MIN_PIECE_MM, Z4_FLAP_MAX_MM } from './layout';
import { LG_DEEP_FROM_M, facadesOnRectSide, fixedJointCore, snapCoreToFacadeAxes, snapCoreToFacadeInner, typologyRestriction, wallHalfOf } from './plate';
import { MAX_UNIT_WIDTH_MM, PRECHECK_KNET, VORBEMESSUNG_MAX_UNIT_M2, VORBEMESSUNG_TOL } from './precheck';
import {
  armFrame, armRect, boxSideOf, capFor, effectiveArm, entryMin, galleryWidth, isNorthish, minUnitWidth, mixMeanTarget, mixShares, rectInArm, roomsOf,
  subtractRects, unitBand, type ArmFrame, type ArmSide,
} from './util';

/** kürzeste Galerie je Laubengangkern in Baukörpern der Engine (mm), wie der kürzeste Laubengang-Abschnitt der Engine (17,5 m) */
export const LG_MIN_GALLERY_PER_CORE_MM = 17_500;
/** Staffelgeschoss mit festem Kern: kleinste Hinterzone des Zweispänners (Bad/Flur statt Aufenthaltsraum; kleines O 16 × 13 m: 2,30 m) */
export const STAFFEL_BEHIND_MIN_MM = 2200;
const ESCAPE_REF_KEYS = ['law.escape.maxDistance'] as const;

interface CoreDraft {
  baustein: CoreBaustein;
  side: ArmSide;
  a: Mm;
  position: CorePosition;
  fixed: boolean;
  /** RFC 023: stair tower in front of the gallery – only the landing lies in the gallery strip, stair (and lift) outside */
  outward?: boolean;
}

interface ArmOption {
  armId: Id;
  typology: Typology;
  cores: CoreDraft[];
  behind: BehindCoreRule;
  side: ArmSide;
  /** LG: gallery side */
  gallery: boolean;
  /** Laubengang ab Eckkern: the gallery ends before the last unit, which takes the full depth (u range of the gallery) */
  galleryRange?: [Mm, Mm];
  /** RFC 022 Giebelspänner: corridor in the depth middle (+ connector to a shallow core), arm frame u0, u1, v0, v1 */
  corridor?: [Mm, Mm, Mm, Mm][];
  score: number;
  unitsPerCore: number[];
  keyPart: string;
  trace: TraceStep[];
}

// ---------------------------------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------------------------------

function d4ForFacade(side: 'S' | 'N' | 'W' | 'E'): D4 {
  for (let k = 0; k < 4; k++) if (applyD4Side(k as D4, 'S') === side) return k as D4;
  return 0;
}

/** Transform core frame → LOCAL so that [0,w]×[0,d] lands on `target` with the facade side S on `side`. */
function coreTransform(cb: CoreBaustein, target: Rect, side: 'S' | 'N' | 'W' | 'E'): Transform2 {
  const d4 = d4ForFacade(side);
  const r0 = applyD4Rect({ d4, tx: 0, ty: 0 }, rect(0, 0, cb.w, cb.d));
  return { d4, tx: target.x0 - r0.x0, ty: target.y0 - r0.y0 };
}

/** Effective Arm (plate arm + merged joints) with recomputed facades/ends. */
function effectiveArmObj(plate: PlateContext, arm: Arm, joints: JointCell[], half: number): Arm {
  if (!joints.length) return arm;
  const r = bboxOf([arm.rect, ...joints.map((j) => j.rect)]);
  const longAxis = r.x1 - r.x0 >= r.y1 - r.y0 ? 'x' : 'y';
  const fs = plate.facades;
  const fac = longAxis === 'x'
    ? { lo: facadesOnRectSide(fs, half, r, 'S'), hi: facadesOnRectSide(fs, half, r, 'N'), endLo: facadesOnRectSide(fs, half, r, 'W'), endHi: facadesOnRectSide(fs, half, r, 'E') }
    : { lo: facadesOnRectSide(fs, half, r, 'W'), hi: facadesOnRectSide(fs, half, r, 'E'), endLo: facadesOnRectSide(fs, half, r, 'S'), endHi: facadesOnRectSide(fs, half, r, 'N') };
  const length = longAxis === 'x' ? r.x1 - r.x0 : r.y1 - r.y0;
  const depth = longAxis === 'x' ? r.y1 - r.y0 : r.x1 - r.x0;
  const other = plate.arms.filter((a) => a.id !== arm.id);
  const touches = (end: 'lo' | 'hi') =>
    other.some((o) => {
      const q = o.rect;
      if (longAxis === 'x') {
        const x = end === 'lo' ? r.x0 : r.x1;
        return (end === 'lo' ? q.x1 === x : q.x0 === x) && Math.min(q.y1, r.y1) > Math.max(q.y0, r.y0);
      }
      const y = end === 'lo' ? r.y0 : r.y1;
      return (end === 'lo' ? q.y1 === y : q.y0 === y) && Math.min(q.x1, r.x1) > Math.max(q.x0, r.x0);
    });
  return {
    ...arm,
    id: [arm.id, ...joints.map((j) => j.id)].join('+'),
    rect: r,
    longAxis,
    length,
    depth,
    facades: fac,
    endOpen: { lo: fac.endLo.length > 0 && !touches('lo'), hi: fac.endHi.length > 0 && !touches('hi') },
  };
}

function sideFacades(plate: PlateContext, arm: Arm, s: ArmSide) {
  const ids = s === 'lo' ? arm.facades.lo : arm.facades.hi;
  return plate.facades.filter((f) => ids.includes(f.id));
}

function positionOf(plate: PlateContext, arm: Arm, s: ArmSide): CorePosition {
  const fs = sideFacades(plate, arm, s);
  if (fs.some((f) => isNorthish(f.sector))) return 'facadeNorth';
  if (fs.some((f) => f.tags.includes('quiet'))) return 'facadeQuiet';
  return 'facadeOther';
}

/**
 * Desirability of a core/gallery side: north or noisy good, quiet or south bad (A-08, A-16, D-05; UMW-L4: with noise
 * data a moderate facade (Lärmpegelbereich III) counts as noisy, the tags noisy/quiet otherwise).
 */
function sideScore(plate: PlateContext, arm: Arm, s: ArmSide): number {
  const fs = sideFacades(plate, arm, s);
  if (!fs.length) return -1;
  let v = 0;
  const cls = (f: (typeof fs)[number]) => noiseClassOf(f.tags, f.noise);
  if (fs.some((f) => isNorthish(f.sector))) v += 0.05;
  if (fs.some((f) => f.tags.includes('gallery') || (cls(f) !== null && cls(f) !== 'quiet'))) v += 0.05;
  if (fs.some((f) => cls(f) === 'quiet')) v -= 0.05;
  if (fs.some((f) => f.sector === 'S' || f.sector === 'SE' || f.sector === 'SW')) v -= 0.08;
  return v;
}

function posToken(pos: CorePosition, boxSide: string): string {
  return pos === 'facadeNorth' || pos === 'centre' || pos === 'fixed' ? pos : `${pos}@${boxSide}`;
}

/** Evenly spaced core starts (centres at (2k+1)/(2n) of the arm), on the 125 grid. */
/** RFC 023: mean office target size of the mix (Bürozielwerte 45/65/85/105/125 m², share-weighted; 85 m² without mix). */
function officeMeanTarget(mix: readonly { unitType: UnitTypeKey; share: number }[]): number {
  let a = 0;
  let w = 0;
  for (const m of mix) {
    const t = UNIT_NET_TARGET_M2[m.unitType];
    if (m.share > 0 && t) {
      a += m.share * t;
      w += m.share;
    }
  }
  return w > 0 ? a / w : 85;
}

function corePositions(f: ArmFrame, n: number, w: Mm): Mm[] {
  const L = f.u1 - f.u0;
  const out: Mm[] = [];
  for (let k = 0; k < n; k++) out.push(roundTo(f.u0 + (L * (2 * k + 1)) / (2 * n) - w / 2, GRID_MM));
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// arm options
// ---------------------------------------------------------------------------------------------------------------------

interface ArmEnv {
  plate: PlateContext;
  pre: PrecheckResult;
  P: ProfileView;
  input: GenInput;
  rejections: Rejection[];
}

function estimateMean(arm: Arm, typology: Typology, n: number, coreArea: number, gw: Mm, unitsPerCore: number): number {
  let a = areaMm2(arm.rect) - n * coreArea;
  if (typology === 'Laubengang') a -= arm.length * gw;
  return (Math.max(0, a) / 1e6) * PRECHECK_KNET[typology] / Math.max(1, n * unitsPerCore);
}

/**
 * RFC 022 T1: estimated WoFlV of the largest unit. Drei-/Vierspänner: the middle unit(s) behind the core are small
 * (≤ 2 Zi, behind the core and – Vierspänner – its flaps), the end units take the rest; the plain mean hid 205-m² ends
 * behind a 93-m² middle unit (G9).
 */
function estimateLargest(arm: Arm, typology: Typology, n: number, cbW: Mm, cbD: Mm, D: Mm, mean: number, nMid = 0): number {
  if (typology === 'Mittelgang') {
    // Giebelspänner: north corner unit (half the north band beside the core + corridor end strip) or a south unit
    const L = arm.length;
    const dN = Math.max(cbD, MG_NORTH_MIN_MM);
    const north = ((L - cbW) / 2) * dN;
    const south = (L * Math.max(0, D - dN - MG_CORRIDOR_MM) + 2 * MG_GANG_END_MM * MG_CORRIDOR_MM) / (2 + Math.max(0, nMid));
    return (Math.max(north, south) / 1e6) * PRECHECK_KNET[typology];
  }
  if (typology !== 'Dreispaenner' && typology !== 'Vierspaenner') return mean;
  const midW = typology === 'Vierspaenner' ? cbW + 2 * Z4_FLAP_MAX_MM : cbW;
  const mid = n * midW * Math.max(0, D - cbD);
  const ends = areaMm2(arm.rect) - n * cbW * cbD - mid;
  return (Math.max(0, ends) / 1e6) * PRECHECK_KNET[typology] / Math.max(1, 2 * n);
}

function armOptions(env: ArmEnv, arm: Arm, armProd: FloorProduction): ArmOption[] {
  const { plate, pre, P, input } = env;
  const f = armFrame(arm.id, arm.rect, arm.longAxis);
  const D = f.v1 - f.v0;
  const L = f.u1 - f.u0;
  const minW = minUnitWidth(P);
  const gw = galleryWidth(P);
  const meanTarget = mixMeanTarget(P, input.mix);
  const caps = P.tryGet('funding.caps');
  const tol = P.tryGet('funding.bandTolerance') ?? 0.15;
  const capMax = mixShares(input.mix).reduce<number | null>((m, s) => {
    const c = capFor(caps, roomsOf(s.type), unitBand(s.type, P, input.mix).persons);
    return c === null ? m : Math.max(m ?? 0, c);
  }, null);
  const escapeMax = mm(P.get('law.escape.maxDistance'));
  const out: ArmOption[] = [];
  const guardCtx: FloorGuardCtx = { arm, plate, pre, P, mix: input.mix, anchoredMittelgang: input.anchoredDivision?.access === 'Mittelgang' };
  // Dok. 63: Mittelgang der Teilung – Zahl der Flurwohnungen und Flurenden aus ihren Feldern statt aus dem Mittel des Mix
  const mgAnchor = input.anchoredDivision?.access === 'Mittelgang' ? anchoredGiebel(input.anchoredDivision, plate, f) : null;
  const fixedHere = plate.fixedCoresLocal.filter((c) => c.rect.x0 < arm.rect.x1 && c.rect.x1 > arm.rect.x0 && c.rect.y0 < arm.rect.y1 && c.rect.y1 > arm.rect.y0);

  const typologies: { t: Typology; prod: FloorProduction }[] = [];
  if (armProd.id === 'ARM_LAUBENGANG') typologies.push({ t: 'Laubengang', prod: armProd });
  else {
    for (const p of applicableProductions('Bay', guardCtx)) {
      if (p.id === 'BAY_Z2') typologies.push({ t: 'Zweispaenner', prod: p });
      if (p.id === 'BAY_Z3') typologies.push({ t: 'Dreispaenner', prod: p });
      if (p.id === 'BAY_Z4') typologies.push({ t: 'Vierspaenner', prod: p });
      if (p.id === 'BAY_MG') typologies.push({ t: 'Mittelgang', prod: p });
    }
  }

  // RFC 024 L3 (Nutzer 06.11.2026: „2. Rettungsweg baulich“): Spänner keep their stair as Sicherheitstreppenraum
  // (Druckbelüftung, cost), the Laubengang additionally gets a variant with a second stair (two escape directions)
  const escapeBuilt = resolveProjectOptions(input.options).secondEscape === 'baulich';
  for (const { t, prod } of typologies) {
    let kinds = coreKindsFor(pre, t);
    // RFC 023: the deep Laubengang stands its stair tower in front of the gallery (stair and lift outside the outline)
    const lgDeep = t === 'Laubengang' && D > mm(LG_DEEP_FROM_M) && !fixedHere.length && !pre.hochhaus?.built;
    // RFC 024 § 6 Nr. 1: or the single-flight outside stair parallel to the gallery
    if (lgDeep) kinds = [...kinds.filter((k) => k === 'stairLaubengang'), 'stairOutside1'];
    // fixed cores: kind follows the input ('stair+lift' ⇒ only kinds with lift)
    if (fixedHere.some((c) => c.kind === 'stair+lift')) kinds = kinds.filter((k) => k !== 'stair2');
    // Dok. 41 Schritt 1c: mit pipeline 'v2' steht an einem festen Kern der gemeinsame querliegende Kern der Engine
    if (input.pipeline === 'v2' && fixedHere.length && !pre.hochhaus?.built && (t === 'Zweispaenner' || t === 'Dreispaenner' || t === 'Vierspaenner')) {
      // Kernform aus der Breite des festen Kerns entlang des Arms: schmal = Längskern (Zweispänner), sehr breit = Eckkern
      const wFixed = Math.max(...fixedHere.map((c) => { const q = rectInArm(f, c.rect); return q.u1 - q.u0; }));
      kinds = [wFixed < 4000 ? 'stairLaengs+lift' : wFixed > 6000 ? 'stairEck+lift' : 'stairQuer+lift'];
    }
    // Laubengang der Teilung (Engine-Typologie Laubengang, 14.11.2026): der gemeinsame Laubengangkern mit Aufzug nach Baurecht,
    // Podest im Galeriestreifen (Engine coreDepth.ts 'laubengang')
    if (input.pipeline === 'v2' && fixedHere.length && t === 'Laubengang' && !pre.hochhaus?.built) kinds = ['stairLaubengang+lift'];
    // Baukörper der Engine (Umriss fest): kein Aufzugsturm vor der Galerie, sondern der Laubengangkern mit innenliegendem Aufzug
    if (input.coresInsideOutline && t === 'Laubengang' && !lgDeep) kinds = [...new Set(kinds.map((k): CoreKind => (k === 'stairLaubengang+liftOutside' ? 'stairLaubengang+lift' : k)))];
    if (!kinds.length) continue;
    // sides
    let sides: ArmSide[];
    if (t === 'Laubengang') {
      const galleryHi = sideFacades(plate, arm, 'hi').some((x) => x.tags.includes('gallery'));
      const galleryLo = sideFacades(plate, arm, 'lo').some((x) => x.tags.includes('gallery'));
      sides = galleryHi ? ['hi'] : galleryLo ? ['lo'] : [sideScore(plate, arm, 'hi') >= sideScore(plate, arm, 'lo') ? 'hi' : 'lo'];
    } else {
      sides = (['hi', 'lo'] as ArmSide[]).filter((s) => sideFacades(plate, arm, s).length > 0);
      // Kernlage (architektur-generator §4.4): Nordfassade / lärmseitig; only where no side qualifies, both sides
      const best = Math.max(...sides.map((s) => sideScore(plate, arm, s)));
      if (best > 0) sides = sides.filter((s) => sideScore(plate, arm, s) === best);
    }
    if (fixedHere.length) {
      // fixed cores stand on a long facade of the arm; their side is given (inside cores: TODO arch §4.4 'inside')
      const sideOfFixed = (r: Rect): ArmSide | null => {
        const q = rectInArm(f, r);
        return q.v1 >= f.v1 ? 'hi' : q.v0 <= f.v0 ? 'lo' : null;
      };
      // Konzept Schritt 2b (Generator robust verankern): a fixed core that touches neither long facade (inner core) or a
      // set of cores split across both facades no longer kills the arm (→ 0 Skelette on a real Baukörper-Teilung, staging
      // 11.11.2026). Only the core's u-position and its side matter for seating (buildSkeleton seats every fixed core
      // against f.v0/f.v1 at depth cb.d), so an ambiguous core is LAID onto the arm's best long facade – a named
      // deviation reported via A-16 – instead of being rejected. The free-search fallback (gen/pipeline) still backs it up.
      const nearestSide = (r: Rect): ArmSide => {
        const q = rectInArm(f, r);
        const mid = (q.v0 + q.v1) / 2;
        return mid - f.v0 <= f.v1 - mid ? 'lo' : 'hi';
      };
      const resolved = fixedHere.map((c) => sideOfFixed(c.rect) ?? nearestSide(c.rect));
      const clean = fixedHere.every((c) => sideOfFixed(c.rect) !== null) && new Set(resolved).size === 1;
      let fixedSide: ArmSide;
      if (new Set(resolved).size === 1) fixedSide = resolved[0] as ArmSide;
      else {
        const lo = resolved.filter((s) => s === 'lo').length;
        const hi = resolved.length - lo;
        fixedSide = lo > hi ? 'lo' : hi > lo ? 'hi' : sideScore(plate, arm, 'hi') >= sideScore(plate, arm, 'lo') ? 'hi' : 'lo';
      }
      // keep the forced side only if it actually carries a long facade of the arm; else leave the computed sides
      if (sideFacades(plate, arm, fixedSide).length) sides = [fixedSide];
      if (!clean) {
        env.rejections.push(rejection('skeleton', `${arm.id}|fixed`, 'A-16', `Feste Kerne liegen nicht sauber an einer gemeinsamen Längsfassade – an die ${boxSideOf(f, fixedSide)}-Fassade gelegt (benannte Abweichung; innenliegende Kerne noch nicht exakt gesetzt)`));
      }
    }
    for (const side of sides) {
      const boxSide = boxSideOf(f, side);
      // Z3: the middle unit faces the opposite facade – never north / noisy (D-04)
      if (t === 'Dreispaenner' || t === 'Vierspaenner') {
        const opp = sideFacades(plate, arm, side === 'hi' ? 'lo' : 'hi');
        const bad = opp.find((x) => isNorthish(x.sector) || x.tags.includes('noisy') || x.tags.includes('gallery'));
        if (bad || !opp.length) {
          env.rejections.push(
            rejection('skeleton', `${arm.id}|${t}|${boxSide}`, 'D-04', `${t === 'Dreispaenner' ? 'Dreispänner' : 'Vierspänner'} verworfen: Mittelwohnung wäre einseitig nach Norden bzw. zur Lärmseite orientiert (D-04)`, {
              measured: bad ? bad.sector : 'keine Fassade',
            }),
          );
          continue;
        }
      }
      for (const kind of kinds) {
        const cb = buildCoreBaustein(kind as CoreKind, P, input.building, input.mode, pre.liftPlanned ?? pre.liftRequired);
        // Dok. 81 Phase G, Weg C: zwei feste Kerne – der Kern 'stair' der Teilung ist der Treppenraum ohne Aufzüge (K3-T), der andere K3-F
        // Dok. 81 §18: am Laubengang ist der Kern mit Aufzugsgruppe K1-G, der Kern 'stair' der Treppenraum an der Galerie (K3-GT)
        const cbT = kind === 'stairHH-C' ? buildCoreBaustein('stairHH-CT', P, input.building, input.mode, pre.liftPlanned ?? pre.liftRequired)
          : kind === 'stairHH-A' && pre.hochhaus?.route === 'C' ? buildCoreBaustein('stairHH-CG', P, input.building, input.mode, pre.liftPlanned ?? pre.liftRequired) : null;
        const fixedKinds = fixedHere.map((c) => ({ u0: rectInArm(f, c.rect).u0, kind: c.kind })).sort((x, y) => x.u0 - y.u0).map((x) => x.kind);
        const cbAt = (i: number): CoreBaustein => (cbT && fixedKinds[i] === 'stair' ? cbT : cb);
        // Dok. 78 G3: der Flurstreifen des Hochhauskerns (Podest) ist der Mittelgang – im Nordband steht nur der Kern ohne Flur
        const cbN = mgCoreDepth(cb);
        const rest = D - cb.d;
        if (t === 'Mittelgang' && cbN > MG_CORE_MAX_DEPTH_MM) continue;
        const needRest = t === 'Dreispaenner' || t === 'Vierspaenner' ? 5000 : t === 'Mittelgang' ? Math.max(0, MG_NORTH_MIN_MM - cbN) + MG_CORRIDOR_MM + MG_SOUTH_MIN_MM - (cb.d - cbN) : input.staffelFloor && fixedHere.length ? STAFFEL_BEHIND_MIN_MM : 2500;
        if (rest < needRest) {
          env.rejections.push(
            rejection('skeleton', `${arm.id}|${t}|${kind}`, 'A-14', `${t} verworfen: Kern (${fmtM(cb.d)} tief) lässt bei Tiefe ${fmtM(D)} nur ${fmtM(rest)} Hinterzone`, {
              measured: toM(rest), required: toM(needRest),
            }),
          );
          continue;
        }
        // core counts
        let counts: number[];
        if (fixedHere.length) counts = [fixedHere.length];
        else if (t === 'Laubengang') {
          // minimal core count by the (state-independent) 35-m escape route, plus one more; the SN 15-m gallery limit
          // only applies towards a Sicherheitstreppenraum (RFC 008), so SN and BY get the same counts here
          const escOk = (n: number): boolean => {
            const st = corePositions(f, n, cb.w);
            const en = st.map((x) => x + cb.w);
            let g = 0;
            for (let k = 0; k + 1 < n; k++) g = Math.max(g, ((st[k + 1] as Mm) - (en[k] as Mm)) / 2);
            // RFC 023: in the deep Laubengang the route runs through the end unit (Diele, Wohnküche, Giebelflur) – the
            // optimistic estimate missed 48 × 14 m by ≈ 1,1 m (36,1 m measured, 06.11.2026)
            return Math.max((st[0] as Mm) - f.u0, f.u1 - (en[n - 1] as Mm), g) + D + (lgDeep ? LG_DEEP_ESCAPE_MARGIN_MM : 0) <= escapeMax;
          };
          const nMin = [1, 2, 3, 4].find(escOk) ?? 3;
          // RFC 023 (Nutzer 05.11.2026: „Anzahl an notwendigen Kernen durch maximale Fluchtweglänge“): the tower in front of
          // the gallery costs no unit area – the escape route alone sets the count
          counts = lgDeep ? [nMin] : [nMin, nMin + 1];
          // Baukörper der Engine (Umriss fest, Prüfung 15.11.2026: zwei Laubengangkerne für drei Wohnungen in einem 20-m-Abschnitt):
          // ein weiterer Kern nur, wenn jeder Kern mindestens LG_MIN_GALLERY_PER_CORE_MM Galerie bedient (Engine LG_BLOCK.min)
          if (input.coresInsideOutline) counts = counts.filter((n) => n === nMin || L / n >= LG_MIN_GALLERY_PER_CORE_MM);
          // RFC 024 L3: second escape route built – at least two stairs on the gallery
          if (escapeBuilt) counts = [...new Set([...counts, ...counts.map((n) => Math.max(2, n))])].sort(cmpNum);
          // Dok. 81 Phase E: im Hochhaus kostet jeder Kern zwei Aufzüge und einen Sicherheitstreppenraum – nur so viele Kerne, wie der
          // Rettungsweg verlangt (Prüfung 24.11.2026: 36 × 11 m mit zwei Kernen K1-G für vier Wohnungen, Kernanteil 29 %)
          if (pre.hochhaus?.built) counts = [nMin];
        }
        else if (t === 'Mittelgang') counts = [1];
        else {
          const per = t === 'Zweispaenner' ? 2 : t === 'Vierspaenner' ? 4 : 3;
          // Vierspänner: two end units and two middle units behind the core (RFC 018 §4)
          const span = t === 'Vierspaenner' ? 2 * MAX_UNIT_WIDTH_MM + cb.w + 2 * Z4_FLAP_MAX_MM : 2 * MAX_UNIT_WIDTH_MM + (per - 1) * cb.w;
          const n0 = Math.max(1, Math.ceil(L / span));
          counts = [n0, n0 + 1].filter((n) => (L - n * cb.w) / (per * n) >= minW * (t === 'Dreispaenner' ? 0.8 : 1));
        }
        for (const n of counts) {
          const starts = fixedHere.length
            ? fixedHere.map((c) => rectInArm(f, c.rect).u0).sort(cmpNum)
            : corePositions(f, n, cb.w);
          if (starts.some((a, i) => a < f.u0 + MIN_PIECE_MM || a + cbAt(i).w > f.u1 - MIN_PIECE_MM)) continue;
          const ends = starts.map((a, i) => a + cbAt(i).w);
          const key0 = `${arm.id}|${t}|${n}`;
          // escape route (optimistic): arm end → nearest core edge + depth (A-15)
          const deadLo = (starts[0] as Mm) - f.u0;
          const deadHi = f.u1 - (ends[ends.length - 1] as Mm);
          let gapMax = 0;
          for (let k = 0; k + 1 < n; k++) gapMax = Math.max(gapMax, ((starts[k + 1] as Mm) - (ends[k] as Mm)) / 2);
          const escape = Math.max(deadLo, deadHi, gapMax) + D;
          if (escape > escapeMax) {
            env.rejections.push(
              rejection('skeleton', key0, 'LBO-RETTUNGSWEG-35', `${t} mit ${n} Kern(en) verworfen: Rettungsweg ≈ ${fmtM(escape)} > ${fmtM(escapeMax)}`, {
                measured: toM(escape), required: toM(escapeMax), provenance: P.refs([...ESCAPE_REF_KEYS]),
              }),
            );
            continue;
          }
          const trc: TraceStep[] = [
            trace('skeleton', 'TYPOLOGY_BY_DEPTH', `${t} in ${arm.id}: ${armProd.why_de}; d = ${fmtM(D)}`, armProd.refs, { depth: D, armId: arm.id }),
          ];
          if (prod !== armProd) trc.push(trace('skeleton', 'BAY_PRODUCTION', `${prod.rhs}: ${prod.why_de}`, prod.refs));
          if (t === 'Laubengang') {
            const stichMax = mm(P.tryGet('law.corridor')?.deadEndToSafetyStairMax ?? 15);
            const dead = Math.max(deadLo, deadHi);
            // § 36 Abs. 3 S. 5 SächsBO limits only galleries/corridors leading to a SICHERHEITStreppenraum to 15 m
            // (RFC 008); ordinary notwendige Treppenräume are bounded by the 35-m escape route checked above
            const safetyStair = /sicherheit|safety/i.test(cb.kind);
            if (safetyStair && P.tryGet('law.openWalkwayDeadEnd15m') === true && dead > stichMax && input.exploration) {
              // exploration (architektur-generator §4.18): keep the skeleton – the rule check reports
              // LBO-LAUBENGANG-STICH as a hard fail and the gate G demotes the variant instead of hiding it
              trc.push(trace('skeleton', 'EXPLORATION_KEEP', `Exploration: Laubengang mit ${n} Kern(en) trotz Stich ${fmtM(dead)} > ${fmtM(stichMax)} behalten`, ['LBO-LAUBENGANG-STICH'], { deadEnd: dead }));
            } else if (safetyStair && P.tryGet('law.openWalkwayDeadEnd15m') === true && dead > stichMax) {
              env.rejections.push(
                rejection('skeleton', key0, 'LBO-LAUBENGANG-STICH', `Laubengang mit ${n} Kern(en) verworfen: Stich ${fmtM(dead)} > ${fmtM(stichMax)} (offener Gang mit nur einer Fluchtrichtung)`, {
                  measured: toM(dead), required: toM(stichMax), provenance: P.refs(['law.openWalkwayDeadEnd15m', 'law.corridor']),
                }),
              );
              continue;
            }
            trc.push(trace('skeleton', 'GALLERY', `Galerie (${fmtM(gw)}) an der ${boxSide}-Seite, Stich max. ${fmtM(dead)} (A-08)`, ['A-08', 'A-15'], { deadEnd: dead, side: boxSide }));
          }
          const behinds: BehindCoreRule[] = t === 'Zweispaenner' ? ['splitBoth', 'toLeft', 'toRight'] : t === 'Dreispaenner' || t === 'Vierspaenner' ? ['middleUnit'] : t === 'Mittelgang' ? ['none'] : ['splitBoth', 'toLeft'];
          const position: CorePosition = fixedHere.length ? 'fixed' : positionOf(plate, arm, side);
          // RFC 022 Giebelspänner: number of single-aspect south units between the two south corner units, from the mean
          // target (WoFlV → width in the south band); two neighbouring counts compete
          const dS = D - Math.max(cbN, MG_NORTH_MIN_MM) - MG_CORRIDOR_MM;
          const wT = Math.max(minW, (meanTarget / PRECHECK_KNET.Mittelgang) * 1e6 / Math.max(1, dS));
          const mid0 = Math.max(0, Math.round(L / wT) - 2);
          const mids = t === 'Mittelgang' ? (mgAnchor ? [mgAnchor.m] : [mid0, mid0 + 1].filter((m) => L / (m + 2) >= minW)) : [-1];
          for (const nMid of mids) {
          const nNorth = t === 'Mittelgang' ? mgAnchor?.north ?? 0 : 0;
          const per = t === 'Zweispaenner' ? 2 : t === 'Dreispaenner' ? 3 : t === 'Vierspaenner' ? 4 : t === 'Mittelgang' ? 4 + nMid + nNorth : 0;
          const lgUnits = t === 'Laubengang' ? Math.max(1, Math.round((L - n * cb.w) / Math.max(minW, (meanTarget / PRECHECK_KNET.Laubengang) * 1e6 / Math.max(1, D - gw)))) : 0;
          // Weg C: die Wohnungen des Mittelgangs verteilen sich auf beide Treppenräume
          const unitsPerCore = t === 'Mittelgang' && n > 1 ? Array.from({ length: n }, (_, k) => Math.floor(per / n) + (k < per % n ? 1 : 0))
            : per ? Array(n).fill(per) : Array.from({ length: n }, (_, k) => Math.floor(lgUnits / n) + (k < lgUnits % n ? 1 : 0));
          const mean = estimateMean(arm, t, n, cb.w * cb.d, gw, per || lgUnits / n);
          const meanMax = VORBEMESSUNG_MAX_UNIT_M2 * (1 + VORBEMESSUNG_TOL);
          const largest = estimateLargest(arm, t, n, cb.w, cb.d, D, mean, nMid);
          if (!fixedHere.length && largest > meanMax) {
            env.rejections.push(
              rejection('skeleton', key0, 'A-07', `${t} mit ${n} Kern(en) verworfen: größte Wohnung ≈ ${Math.round(largest)} m² (Ø ${Math.round(mean)} m²) – größer als 5 Zi (${VORBEMESSUNG_MAX_UNIT_M2} m² + ${Math.round(VORBEMESSUNG_TOL * 100)} %), mehr Kerne oder Eingänge nötig (Vorbemessung, RFC 022)`, {
                measured: Math.round(largest), required: Math.round(meanMax),
              }),
            );
            continue;
          }
          // the deep-arm penalty (ARM_BAYS_DEEP, no middle zone) does not hit the Vierspänner – its gang is the middle zone
          let score = 0.6 + typologyMixBonus(t, input.mix) - (t === 'Vierspaenner' || t === 'Mittelgang' ? 0 : armProd.penalty ?? 0) - (prod.penalty ?? 0);
          // RFC 023: the deep Laubengang (Nebenraumzone innen) ranks behind the Spänner in the skeleton bound, so that it
          // does not crowd them out of the budget on 12–13 m bars without a gallery tag (the final S decides)
          if (t === 'Laubengang' && D > mm(LG_DEEP_FROM_M) && !sideFacades(plate, arm, side).some((x) => x.tags.includes('gallery'))) score -= LG_DEEP_BOUND_PENALTY;
          // RFC 018 §4 (Nutzer 03.11.2026): Vierspänner preferably with the stair in the east, the Freisitze west
          if (t === 'Vierspaenner' && boxSide === 'E') score += 0.02;
          score += 0.2 * (1 - Math.min(1, Math.abs(mean - meanTarget) / meanTarget));
          if (capMax !== null && mean > capMax * (1 + tol)) score -= 0.15;
          score += sideScore(plate, arm, side);
          score -= 0.03 * (n - (counts[0] ?? n));
          if (kind === 'stair2+liftInEye') score -= 0.01;
          // RFC 018 §2: the deep core with the lift opposite the stair ranks after the other lift cores at equal bounds
          if (kind === 'stair2+liftOpposite') score -= 0.02;
          // RFC 022 Giebelspänner (Nutzer 04.11.2026: „Eckwohnungen unten größer, Flur kürzer, Wohnungstrennwand gerade
          // nach oben“): the corridor ends at the party wall of the south corner unit, which takes the corridor band
          // beyond as a full rectangle; two corner widths compete (an equal share of the south band and 1 m more)
          const a0 = starts[0] as Mm;
          const e0 = ends[ends.length - 1] as Mm;
          // Nutzer 18.12.2026 („Lange Flure bei den Giebelwohnungen vermeiden. Wohnküche über gesamte Breite ziehen oder andere
          // Lösung finden“): mit der Teilung der Engine läuft der Mittelflur bis an jeden Giebel (Abstand 0, belichtetes Flurende,
          // Dok. 133 §3) – die Giebelwohnung wird vom Flur aus erschlossen wie alle anderen, statt das Flurband mit einer 7–10 m langen
          // Diele zu umschließen; je Ende eigener Abstand (an einer Haustrennwand endet er an der durchgesteckten Endwohnung). Die
          // freie Suche ohne Teilung behält die alten Eckbreiten (bis zum Giebel liefen ihre Worker aus dem Speicher, Messung 18.12.)
          const gEnds: [Mm, Mm][] = t !== 'Mittelgang' ? [[-1, -1]] : !mgAnchor
            ? [0, 1000].map((dx) => Math.floor((L / (nMid + 2) + dx) / GRID_MM) * GRID_MM).filter((g) =>
              g >= minW && (nMid === 0 || (L - 2 * g) / nMid >= minW) && L - 2 * g >= MG_ENTRY_MAX_MM && a0 - f.u0 - g >= MG_ENTRY_MAX_MM && f.u1 - g - e0 >= MG_ENTRY_MAX_MM).map((g) => [g, g] as [Mm, Mm])
            : mgAnchor.gEnds.filter(([gl, gh]) =>
            (gl === 0 || gl >= minW) && (gh === 0 || gh >= minW) && (nMid === 0 || (L - gl - gh) / nMid >= minW) && L - gl - gh >= MG_ENTRY_MAX_MM
            && a0 - f.u0 - gl >= MG_ENTRY_MAX_MM && f.u1 - gh - e0 >= MG_ENTRY_MAX_MM);
          for (const [gEnd, gEndHi] of gEnds)
          for (const behind of behinds) {
            const s = score + (behind === 'splitBoth' || behind === 'middleUnit' ? 0.01 : 0);
            const cores: CoreDraft[] = starts.map((a, i) => ({ baustein: cbAt(i), side, a, position, fixed: fixedHere.length > 0 }));
            const tok = posToken(position, boxSide);
            const keyPart = `${t}|${Array(n).fill(tok).join(',')}|${starts.map((_, i) => cbAt(i).kind).join(',')}|${Array(n).fill(behind).join(',')}${t === 'Mittelgang' ? `|s${nMid}e${gEnd}${gEndHi !== gEnd ? `_${gEndHi}` : ''}${nNorth ? `n${nNorth}` : ''}` : ''}`;
            let corridor: [Mm, Mm, Mm, Mm][] | undefined;
            if (t === 'Mittelgang') {
              const dN = Math.max(cbN, MG_NORTH_MIN_MM);
              const v0 = side === 'hi' ? f.v1 - dN - MG_CORRIDOR_MM : f.v0 + dN;
              corridor = [[f.u0 + gEnd, f.u1 - gEndHi, v0, v0 + MG_CORRIDOR_MM]];
              // connector between a shallower core and the corridor (part of the notwendiger Flur)
              if (dN > cbN) for (const [i, a] of starts.entries()) corridor.push(side === 'hi' ? [a, a + cbAt(i).w, f.v1 - dN, f.v1 - cbN] : [a, a + cbAt(i).w, f.v0 + cbN, f.v0 + dN]);
            }
            const opt: ArmOption = {
              armId: arm.id, typology: t, cores, behind, side, gallery: t === 'Laubengang', score: s, unitsPerCore, keyPart, ...(corridor ? { corridor } : {}),
              trace: [
                ...trc,
                trace('skeleton', 'CORE_COUNT', `${n} Kern(e) ${kind} in ${arm.id}, je ${per || '≈ ' + Math.round(lgUnits / n)} WE, Ø ≈ ${Math.round(mean)} m² WoFlV (geschätzt)`, ['A-03', 'A-07'], { cores: n, meanWoFlV: Math.round(mean) }),
                trace('skeleton', 'CORE_POSITION', position === 'fixed'
                  ? 'Kernlage fest vorgegeben'
                  : `Kern an der ${boxSide}-Fassade (${position}) mit Fenster ≥ 0,5 m² je Geschoss (A-16)`, ['A-16', 'D-05'], { side: boxSide }),
                trace('skeleton', 'BEHIND_CORE', `Hinterzone: ${behind}`, ['A-04'], { rule: behind }),
              ],
            };
            if (!lgDeep) {
              out.push(opt);
              continue;
            }
            // RFC 023 (Nutzer 05.11.2026, Denkreihenfolge „Gebäudeform → BGF → Wohnungszahl aus Mix / mittlerer Größe →
            // Kerne aus dem Fluchtweg → Erschließungsform → Wohnungsgrenzen aus den Grundrissvarianten“): stair tower in front
            // of the gallery; the gallery ends before the gable column of an end unit at each open arm end („große Wohnungen
            // an den Enden, Zimmer ausgeschoben“) – the full-length gallery and one-sided ends compete
            if (behind !== 'splitBoth') continue;
            const wf = (L * (D - gw) / 1e6) * PRECHECK_KNET.Laubengang;
            const meanOffice = officeMeanTarget(input.mix);
            const nUnits = Math.max(1, Math.round(wf / meanOffice));
            const vb = trace('skeleton', 'VORBEMESSUNG', `Vorbemessung Laubengang tief: BGF ${Math.round((L * D) / 1e6)} m², WF ≈ ${Math.round(wf)} m², Ø Zielgröße ${Math.round(meanOffice)} m² ⇒ ≈ ${nUnits} Wohnungen; ${n} Kern(e) aus dem Rettungsweg (35 m), Treppe vor dem Laubengang (RFC 023)`, ['RFC-023', 'A-15', 'A-07'], { units: nUnits, wf: Math.round(wf), cores: n });
            const large = input.mix.some((m) => m.share > 0 && roomsOf(m.unitType) >= 4);
            const outCores = cores.map((c) => ({ ...c, outward: true }));
            const endsOpen: ('lo' | 'hi')[] = [...(arm.endOpen.lo ? ['lo' as const] : []), ...(arm.endOpen.hi ? ['hi' as const] : [])];
            // Nutzer 06.11.2026: „Bei längeren Zeilen sollte auch am linken Ende eine große Wohnung entstehen“ – from
            // LG_DEEP_BOTH_ENDS_FROM_MM on only both ends (the 4-Zi middle stays a variant between them)
            // Nutzer 07.11.2026 („Laubengang mit Endwohnung auf beiden Seiten“; „ist der Kern außen, sollte es auch unter 40 m
            // klappen“): with the stair in front of the gallery both gables get the end unit wherever the length fits the
            // module chain end + n · middle + end (lgBothEndsFit) – one-sided ends only in the gaps of the chain
            const combos: ('lo' | 'hi')[][] = endsOpen.length === 2 && (L >= LG_DEEP_BOTH_ENDS_FROM_MM || lgBothEndsFit(L))
              ? [endsOpen]
              // Nutzer 06.11.2026: „Die 4-Zi-Wohnung am Ende ist eine sehr gute Idee“ – an open gable always gets the end unit
              : endsOpen.length ? [...endsOpen.map((e) => [e]), ...(endsOpen.length === 2 ? [endsOpen] : [])] : [[]];
            for (const ends of combos) for (const gc of ends.length ? LG_DEEP_GABLE_COLS_MM : [0]) {
              const g0 = ends.includes('lo') ? f.u0 + gc : f.u0;
              const g1 = ends.includes('hi') ? f.u1 - gc : f.u1;
              if (outCores.some((c) => c.a < g0 || c.a + cb.w > g1)) continue;
              const endKey = ends.length ? `|Ende ${ends.join('+')} ${fmtM(gc)}` : '';
              out.push({
                ...opt, cores: outCores, galleryRange: [g0, g1], keyPart: `${keyPart}|vor${endKey}`,
                score: s - (sideFacades(plate, arm, side).some((x) => x.tags.includes('gallery')) ? 0 : LG_DEEP_BOUND_PENALTY) + (large ? 0.01 * ends.length : 0),
                trace: [...opt.trace, vb, trace('skeleton', 'GALLERY_END', ends.length
                  ? `Treppe vor dem Laubengang; Galerie endet vor der Giebelspalte der Endwohnung (${ends.length === 2 ? 'beide Enden' : 'ein Ende'}, ${fmtM(gc)}), Zimmer im Galeriestreifen (RFC 023)`
                  : 'Treppe vor dem Laubengang, Galerie über die ganze Länge (RFC 023)', ['RFC-023', 'C-H7'], { ends: ends.length })],
              });
              // RFC 024 § 6 Nr. 3 (Skizze 06.11.2026: „Treppe in den Baukörper integriert, gekoppelt mit dem Aufzug in der
              // Mitte“): the same core inside the band, landing in the gallery strip, the unit behind it wraps it
              // two core units: KERN-b (Skizze: Aufzug in der Dielenachse, Diele 2,5–2,75 m beside the core) and KERN-a (whole
              // day column 3,5–4,75 m beside the core) – each with a core position on its own module
              const with3 = input.mix.some((m) => m.share > 0 && m.unitType === '3Zi');
              for (const [tag, sides] of [['innen-b', LG_CORE_DAY_COL_MM.filter((x) => x < 3000)], ['innen', LG_CORE_DAY_COL_MM.filter((x) => x >= 3000)]] as const) {
                const aIn = kind === 'stairLaubengang' ? innerCoreStart(f.u0, f.u1, cb.w, ends.includes('lo') ? gc : null, ends.includes('hi') ? gc : null, with3, sides) : null;
                if (aIn === null) continue;
                const inCores = cores.map((c) => ({ ...c, a: aIn }));
                out.push({
                  ...opt, cores: inCores, galleryRange: [g0, g1], keyPart: `${keyPart}|${tag}${endKey}`,
                  score: s - 0.01 - (sideFacades(plate, arm, side).some((x) => x.tags.includes('gallery')) ? 0 : LG_DEEP_BOUND_PENALTY),
                  trace: [...opt.trace, vb, trace('skeleton', 'GALLERY_END', 'Treppe mit Aufzug im Baukörper am Laubengang, Wohnung hinter dem Kern (RFC 024)', ['RFC-024', 'A-08'], { ends: ends.length })],
                });
              }
            }
            // RFC 024 § 6 Nr. 2 (Skizze 06.11.2026: „wenn der Baukörper besonders lang ist und/oder der 2. Rettungsweg
            // baulich erfolgen soll, können zwei Treppenkerne an den Enden an Stelle der Zimmer entstehen“): the stairs stand
            // in the gable columns under the gallery strip, the gallery runs the whole length (two escape directions); the
            // lift (if planned) outside in front of the gallery at the low-end core (a separate lift in the middle is open)
            if (kind === 'stairLaubengang' && endsOpen.length === 2 && n === counts[0]) {
              const cbNo = buildCoreBaustein('stairLaubengang', P, input.building, input.mode, false);
              // Skizze 06.11.2026: the lift (if planned) as a tower of its own in the middle in front of the gallery
              const cbL = cbNo;
              const endCores: CoreDraft[] = [
                { baustein: cbL, side, a: f.u0, position, fixed: false },
                { baustein: cbNo, side, a: f.u1 - cbNo.w, position, fixed: false },
              ];
              if (cb.lift) {
                const cbLift = buildCoreBaustein('liftOutside', P, input.building, input.mode, true);
                endCores.push({ baustein: cbLift, side, a: roundTo((f.u0 + f.u1) / 2 - cbLift.w / 2, GRID_MM), position, fixed: false, outward: true });
              }
              // the farthest point lies deep in a middle unit: half the gallery + depth + route through the unit (48 × 14 m
              // measured 38,7 m against 34,6 m estimated, 06.11.2026)
              const esc = (L - cbL.w - cbNo.w) / 2 + D + LG_END_CORES_ESCAPE_MARGIN_MM;
              if (esc <= escapeMax) {
                out.push({
                  ...opt, cores: endCores, galleryRange: [f.u0, f.u1], unitsPerCore: [Math.ceil(nUnits / 2), Math.floor(nUnits / 2), ...(cb.lift ? [0] : [])],
                  keyPart: `${t}|${tok}|stairLaubengang,stairLaubengang${cb.lift ? ',liftOutside' : ''}|${behind}|Enden-Kerne`,
                  score: s - (sideFacades(plate, arm, side).some((x) => x.tags.includes('gallery')) ? 0 : LG_DEEP_BOUND_PENALTY),
                  trace: [...opt.trace, vb, trace('skeleton', 'GALLERY_END', 'Zwei Treppenkerne an den Enden in den Giebelspalten, Galerie über die ganze Länge – zwei Fluchtrichtungen (RFC 024)', ['RFC-024', 'A-15'], { ends: 2 })],
                });
              }
            }
          }
          }
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// skeleton assembly
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Abstract floor access graph (A-03) via graph.floorGraphTemplate: star of degree k per core, Laubengang as a
 * gallery path. Several typologies (L-shapes) are merged; the shared OUTSIDE node appears once.
 */
function floorTemplate(typology: Typology | 'mixed', cores: CorePlacement[], unitsPerCore: number[], typologyOfCore: (c: CorePlacement) => Typology): FloorGraph {
  const groups = new Map<Typology, { ids: Id[]; slots: Record<Id, number> }>();
  cores.forEach((c, k) => {
    const t = typologyOfCore(c);
    const g = groups.get(t) ?? { ids: [], slots: {} };
    g.ids.push(c.id);
    g.slots[c.id] = unitsPerCore[k] ?? 0;
    groups.set(t, g);
  });
  const nodes = new Map<Id, GraphNode>();
  const edges = new Map<Id, GraphEdge>();
  const coreDegrees: Record<Id, number> = {};
  for (const t of [...groups.keys()].sort(cmpStr)) {
    const g = groups.get(t) as { ids: Id[]; slots: Record<Id, number> };
    const fg = floorGraphTemplate(t, g.ids, g.slots, t === 'Laubengang');
    for (const n of fg.nodes) nodes.set(n.id, n);
    for (const e of fg.edges) edges.set(e.id, e);
    Object.assign(coreDegrees, fg.coreDegrees);
  }
  const byId = <T extends { id: Id }>(a: T, b: T) => cmpStr(a.id, b.id);
  return { nodes: [...nodes.values()].sort(byId), edges: [...edges.values()].sort(byId), typology, coreDegrees };
}

function buildSkeleton(plate: PlateContext, P: ProfileView, options: ArmOption[], jointTrace: TraceStep[], cornerIn?: CornerCoreDraft | CornerCoreDraft[]): Skeleton {
  // Eckkerne: L one, U/T/Blockrand one per corner (Nutzer 11.11.2026)
  const corners: CornerCoreDraft[] = cornerIn === undefined ? [] : Array.isArray(cornerIn) ? cornerIn : [cornerIn];
  const corner = corners[0];
  const cores: CorePlacement[] = [];
  const circulation: CirculationSpace[] = [];
  const behindCore: Record<Id, BehindCoreRule> = {};
  const typologyByArm: Record<Id, Typology> = {};
  const unitsPerCore: number[] = [];
  const gw = galleryWidth(P);
  let cornerId: Id | null = null;
  for (const corner of corners) {
    const idx = cores.length;
    const cid = makeId('core', idx);
    cornerId ??= cid;
    cores.push({ ...corner.placement, id: cid });
    circulation.push({ id: makeId('circ', 'landing', idx), kind: 'LANDING', rect: corner.placement.landing, coreId: cid });
    behindCore[cid] = 'splitBoth';
    unitsPerCore.push(corner.units);
    if (corner.gallery) circulation.push({ id: makeId('circ', 'gallery', 'joint', ...(corners.length > 1 ? [idx] : [])), kind: 'GALLERY', rect: corner.gallery, coreId: cid });
    for (const x of corner.extra ?? []) {
      const i = cores.length;
      const id = makeId('core', i);
      cores.push({ ...x.placement, id });
      circulation.push({ id: makeId('circ', 'landing', i), kind: 'LANDING', rect: x.placement.landing, coreId: id });
      behindCore[id] = 'splitBoth';
      unitsPerCore.push(0);
    }
  }
  for (const o of options) {
    typologyByArm[o.armId] = o.typology;
    const arm = effectiveArmFrame(plate, o.armId);
    const f = arm;
    const armCoreIds: Id[] = [];
    o.cores.forEach((c, k) => {
      const idx = cores.length;
      const id = makeId('core', idx);
      const cb = c.baustein;
      // RFC 023: a stair tower in front of the gallery – the landing (core frame side S) lies in the gallery strip, stair
      // and lift reach beyond the facade (outside the outline)
      const gwO = galleryWidth(P);
      const target = c.outward
        ? (c.side === 'hi' ? armRect(f, c.a, c.a + cb.w, f.v1 - gwO, f.v1 - gwO + cb.d) : armRect(f, c.a, c.a + cb.w, f.v0 + gwO - cb.d, f.v0 + gwO))
        : c.side === 'hi' ? armRect(f, c.a, c.a + cb.w, f.v1 - cb.d, f.v1) : armRect(f, c.a, c.a + cb.w, f.v0, f.v0 + cb.d);
      let t = coreTransform(cb, target, c.outward ? boxSideOf(f, c.side === 'hi' ? 'lo' : 'hi') : boxSideOf(f, c.side));
      // Dok. 81 §11: K1-M gespiegelt, wenn sein Durchgang dann näher an der Flurmitte liegt (die Engine rückt den Kern dafür um den
      // Versatz des Durchgangs, der Stichflur bis zum offenen Gang bleibt so kurz)
      // Dok. 81 Phase G: K3-F (Weg C) gespiegelt, wenn der Vorraum des Feuerwehraufzugs dann näher an der Flurmitte liegt – die
      // Lauflinie zum Feuerwehraufzug (höchstens 50 m) zählt vom fernsten Flurende
      const passR = cb.kind === 'stairHH-C' ? cb.hochhaus?.lobbies.find((l) => l.fireLift)?.rect : cb.hochhaus?.lobbies.find((l) => l.passage)?.rect;
      if ((cb.kind === 'stairHH-AM' || cb.kind === 'stairHH-C') && passR && o.corridor?.[0]) {
        const side = boxSideOf(f, c.side);
        const k = ([4, 5, 6, 7] as const).find((x) => applyD4Side(x, 'S') === side);
        if (k !== undefined) {
          const r0 = applyD4Rect({ d4: k, tx: 0, ty: 0 }, rect(0, 0, cb.w, cb.d));
          const tm: Transform2 = { d4: k, tx: target.x0 - r0.x0, ty: target.y0 - r0.y0 };
          const cc = (o.corridor[0][0] + o.corridor[0][1]) / 2;
          const pu = (tr: Transform2) => { const q = rectInArm(f, applyD4Rect(tr, passR)); return Math.abs((q.u0 + q.u1) / 2 - cc); };
          if (pu(tm) < pu(t) - 1) t = tm;
        }
      }
      // Dok. 81 §18: Weg C am Laubengang – beide Treppenräume mit der Treppe zum nahen Galerieende (Stich dahinter ≤ 15 m); K1-G hat
      // damit den Feuerwehraufzug zur Abschnittsmitte (Lauflinie ≤ 50 m)
      if (o.gallery && o.cores.length >= 2 && (cb.kind === 'stairHH-A' || cb.kind === 'stairHH-CG')) {
        const side = boxSideOf(f, c.side);
        const k = ([4, 5, 6, 7] as const).find((x) => applyD4Side(x, 'S') === side);
        if (k !== undefined) {
          const r0 = applyD4Rect({ d4: k, tx: 0, ty: 0 }, rect(0, 0, cb.w, cb.d));
          const tm: Transform2 = { d4: k, tx: target.x0 - r0.x0, ty: target.y0 - r0.y0 };
          const cu = (f.u0 + f.u1) / 2;
          const su = (tr: Transform2) => { const q = rectInArm(f, applyD4Rect(tr, cb.stair)); return Math.abs((q.u0 + q.u1) / 2 - cu); };
          if (su(tm) > su(t) + 1) t = tm;
        }
      }
      const rectL = applyD4Rect(t, rect(0, 0, cb.w, cb.d));
      if (!rectEquals(rectL, target)) throw new RangeError('Kerntransformation inkonsistent');
      const landing = applyD4Rect(t, cb.landing);
      cores.push({ id, armId: o.armId, baustein: cb, transform: t, rect: rectL, landing, position: c.position, fixed: c.fixed });
      circulation.push({ id: makeId('circ', 'landing', idx), kind: 'LANDING', rect: landing, coreId: id });
      // Dok. 81 §11: K1-M – das Podest ist der offene Gang in einer Nische der Fassade; als Galerie ist ihr Fassadenstück offen
      // (Brüstung statt Außenwand) und die Wände der Nachbarwohnungen zum Gang sind Galeriewände
      if (cb.kind === 'stairHH-AM') circulation.push({ id: makeId('circ', 'gallery', 'hh', idx), kind: 'GALLERY', rect: landing, coreId: id });
      behindCore[id] = o.behind;
      unitsPerCore.push(o.unitsPerCore[k] ?? 0);
      armCoreIds.push(id);
    });
    // Nutzerskizze 05.11.2026 („Die Trennwand zum notwendigen Flur rutscht nach unten, damit der Flur ein klares Rechteck
    // bildet und die Fläche vor dem Aufzug ausreichend groß ist“): the piece between a shallower core and the corridor
    // belongs to the Treppenraum (landing in front of the lift), the stairwell door sits on the corridor line
    (o.corridor ?? []).forEach(([c0, c1, v0, v1], i) => {
      circulation.push(i === 0
        ? { id: makeId('circ', 'corridor', o.armId, i), kind: 'CORRIDOR', rect: armRect(f, c0, c1, v0, v1), coreId: armCoreIds[0] as Id }
        : { id: makeId('circ', 'landing-ext', o.armId, i), kind: 'LANDING', rect: armRect(f, c0, c1, v0, v1), coreId: armCoreIds[0] as Id });
    });
    if (o.gallery) {
      const [g0, g1] = o.galleryRange ?? [f.u0, f.u1];
      const strip = o.side === 'hi' ? armRect(f, g0, g1, f.v1 - gw, f.v1) : armRect(f, g0, g1, f.v0, f.v0 + gw);
      const pieces = subtractRects(strip, cores.filter((c) => c.armId === o.armId).map((c) => c.landing));
      pieces.forEach((pc, i) => {
        const pu = rectInArm(f, pc);
        const mid = (pu.u0 + pu.u1) / 2;
        let best: CorePlacement | null = null;
        let bd = Infinity;
        for (const c of cores.filter((x) => x.armId === o.armId)) {
          const cu = rectInArm(f, c.rect);
          const dd = Math.abs((cu.u0 + cu.u1) / 2 - mid);
          if (dd < bd) {
            bd = dd;
            best = c;
          }
        }
        // a gallery fed by the Eckkern (Laubengang ohne eigenen Kern) belongs to the corner core
        circulation.push({ id: makeId('circ', 'gallery', o.armId, i), kind: 'GALLERY', rect: pc, coreId: best?.id ?? armCoreIds[0] ?? (cornerId as Id) });
      });
    }
  }
  const typos = [...new Set(options.map((o) => o.typology))];
  const typology: Typology | 'mixed' = typos.length === 1 ? (typos[0] as Typology) : 'mixed';
  const sorted = [...options].sort((a, b) => cmpStr(a.armId, b.armId));
  const armKey = sorted.length === 1 ? (sorted[0] as ArmOption).keyPart : sorted.map((o) => `${o.armId}:${o.keyPart}`).join(' + ');
  const key = corners.length ? `${corners.map((c) => c.keyPart).join(' + ')} + ${armKey}` : armKey;
  let wsum = 0;
  let ssum = 0;
  for (const o of options) {
    const a = areaMm2(effectiveArmFrame(plate, o.armId).rect);
    wsum += a;
    ssum += a * o.score;
  }
  // Eckkern: the arm options run on the arms minus the joint reserve (lower mean estimates); the bonus puts the corner
  // solution (Brandwand at the core, shared landing) among the first jobs instead of behind the time brake
  const upperBound = roundScore(Math.max(0, Math.min(1, (wsum > 0 ? ssum / wsum : 0) + (corner ? CORNER_BOUND_BONUS : 0))));
  return {
    id: makeId('sk', hashHex(key)),
    key,
    typologyByArm,
    cores,
    circulation,
    behindCore,
    floorGraphTemplate: floorTemplate(typology, cores, unitsPerCore, (c) => typologyByArm[c.armId ?? ''] ?? 'Zweispaenner'),
    upperBound,
    trace: [...jointTrace, ...corners.flatMap((c) => c.trace), ...options.flatMap((o) => o.trace)],
  };
}

/** Eckkern (RFC 018 §4 Schritt 2): the core in the joint cell of an L. */
interface CornerCoreDraft {
  placement: Omit<CorePlacement, 'id'>;
  /** gallery piece in the joint from the landing to the Laubengang of an arm (mode 'gang') */
  gallery?: Rect;
  /** further cores (Außentreppe at the end of a Laubengang, RFC 018 §4.6) */
  extra?: { placement: Omit<CorePlacement, 'id'> }[];
  units: number;
  keyPart: string;
  trace: TraceStep[];
}

/**
 * Laubengang ab Eckkern: gallery along the arm side on the inner-corner line, no core in the arm; its units are
 * durchgesteckt (Küche/Bad an der Galerie, LG-*-DS-a). Only where the opposite side is no north/noisy side (the living
 * rooms face it) and the gallery end stays within the escape route.
 */
function galleryFromCorner(env: ArmEnv, arm: Arm, K: { x: Mm; y: Mm }, gw: Mm, escapeMax: Mm, joint: JointCell): ArmOption[] {
  const { plate, input, rejections } = env;
  const f = armFrame(arm.id, arm.rect, arm.longAxis);
  const kv = arm.longAxis === 'x' ? K.y : K.x;
  const side: ArmSide | null = kv === f.v1 ? 'hi' : kv === f.v0 ? 'lo' : null;
  if (!side) return [];
  const opp = sideFacades(plate, arm, side === 'hi' ? 'lo' : 'hi');
  const key0 = `${arm.id}|Laubengang|Eckkern`;
  if (!opp.length || opp.some((x) => isNorthish(x.sector) || x.tags.includes('noisy'))) {
    rejections.push(rejection('skeleton', key0, 'D-04', 'Laubengang ab Eckkern verworfen: die Wohnseite gegenüber der Galerie läge nach Norden bzw. zur Lärmseite'));
    return [];
  }
  const D = f.v1 - f.v0;
  if (f.u1 - f.u0 + D > escapeMax) {
    rejections.push(rejection('skeleton', key0, 'LBO-RETTUNGSWEG-35', `Laubengang ab Eckkern verworfen: Rettungsweg ≈ ${fmtM(f.u1 - f.u0 + D)} > ${fmtM(escapeMax)}`, { measured: toM(f.u1 - f.u0 + D), required: toM(escapeMax) }));
    return [];
  }
  if (D - gw < 7000) return [];
  const boxSide = boxSideOf(f, side);
  // Nutzer 03.11.2026: „Die letzte Wohnung am Laubengang kann über die gesamte Tiefe gehen und der Laubengang dadurch
  // gekürzt werden“ – the gallery stops at the last unit, which enters at its end face; the full-length gallery stays
  // as an alternative
  const e = jointEdge(arm, joint);
  const out: ArmOption[] = [];
  // Eckkern mit Laubengängen auf Wunsch (Nutzer 29.11.2026): auch an kurzen Armen (zwei Wohnungen) endet die Galerie vor der letzten
  // Wohnung, die dann über die volle Tiefe geht – dafür auch schmalere Endwohnungen
  const lastWidths = input.accessPreference === 'eckkernLaubengang' ? [...LAST_UNIT_WIDTHS_SHORT, ...LAST_UNIT_WIDTHS] : LAST_UNIT_WIDTHS;
  for (const lastW of [0, ...lastWidths]) {
    if (lastW > 0 && f.u1 - f.u0 - lastW < 2 * MIN_PIECE_MM + 4000) continue;
    const range: [Mm, Mm] = lastW === 0 ? [f.u0, f.u1] : e.dir === 1 ? [f.u0, f.u1 - lastW] : [f.u0 + lastW, f.u1];
    out.push({
      armId: arm.id, typology: 'Laubengang', cores: [], behind: 'splitBoth', side, gallery: true, galleryRange: range,
      score: 0.6 + typologyMixBonus('Laubengang', input.mix) + sideScore(plate, arm, side) + CORE_SAVED_BOUND_BONUS + (lastW > 0 ? 0.01 : 0), unitsPerCore: [],
      keyPart: `Laubengang|ab Eckkern@${boxSide}${lastW > 0 ? `|Ende ${fmtM(lastW)}` : ''}`,
      trace: [trace('skeleton', 'GALLERY', `Laubengang ab Eckkern an der ${boxSide}-Seite von ${arm.id} (${fmtM(gw)}), kein eigener Kern${lastW > 0 ? `, endet vor der letzten Wohnung (${fmtM(lastW)} breit, volle Tiefe)` : ''} (Nutzerskizze 03.11.2026)`, ['A-08', 'A-15'], { armId: arm.id, side: boxSide })],
    });
  }
  return out;
}

/** Widths of the full-depth last unit at the end of a Laubengang ab Eckkern [ANNAHME BKG-H]. */
const LAST_UNIT_WIDTHS: readonly Mm[] = [7500, 9000, 10500];
/** Eckkern mit Laubengängen an kurzen Armen: schmalere Endwohnungen über die volle Tiefe [ANNAHME BKG-H] */
const LAST_UNIT_WIDTHS_SHORT: readonly Mm[] = [6500];
/** RFC 023: widths of the gable column of a Laubengang-tief end unit (reaches into the gallery strip; LG-4Zi-TIEF-ENDE-b). */
/** RFC 024 § 6 Nr. 2 / § 4a: detour of the escape route from a middle unit to an end core – with the entrance at the
 *  stair end of its wall (doors.ts) 48 × 14 m measured ≤ 32,8 m against 34,6 m estimated without detour (06.11.2026). */
const LG_END_CORES_ESCAPE_MARGIN_MM: Mm = 0;
/** Nutzer 06.11.2026: row length from which a deep Laubengang gets an end unit at both gables. */
const LG_DEEP_BOTH_ENDS_FROM_MM: Mm = 40000;
/**
 * Nutzer 07.11.2026: a deep Laubengang with the stair in front of the gallery takes an end unit at both gables when its
 * axis length fits gable column + end body, n ≥ 1 middle units (LGM), end body + gable column (Sweet-Spots, e.g.
 * 31,5–34,5 m axis length for n = 2).
 */
export function lgBothEndsFit(L: Mm): boolean {
  const eMin = 2 * (Math.min(...LG_DEEP_GABLE_COLS_MM) + Math.min(...LG_END_BODY_MM));
  const eMax = 2 * (Math.max(...LG_DEEP_GABLE_COLS_MM) + Math.max(...LG_END_BODY_MM));
  for (let n = 1; n <= 8; n++) if (L >= eMin + n * LG_DEEP_MID_MIN_MM && L <= eMax + n * LG_DEEP_MID_MAX_MM) return true;
  return false;
}
/** RFC 023: detour of the escape route through a deep end unit beyond arm end → core + depth (measured 48 × 14 m). */
const LG_DEEP_ESCAPE_MARGIN_MM: Mm = 1500;
export const LG_DEEP_GABLE_COLS_MM: readonly Mm[] = [2750, 3000];
/** RFC 023: bound penalty of the deep Laubengang on arms without a gallery tag (job order and budget only) [ANNAHME]. */
const LG_DEEP_BOUND_PENALTY = 0.12;

/** Bound bonus of an arm without a core of its own (one Treppenhaus fewer; job order only, the score decides) [ANNAHME]. */
const CORE_SAVED_BOUND_BONUS = 0.08;

/** Open Außentreppe beyond the far end of an arm, its landing at the end of the gallery on side `side` (RFC 018 §4.6). */
function outsideStair(env: ArmEnv, arm: Arm, joint: JointCell, side: ArmSide): Omit<CorePlacement, 'id'> | null {
  const { P, input } = env;
  const cb = buildCoreBaustein('stairOutside', P, input.building, input.mode, false);
  const f = armFrame(arm.id, arm.rect, arm.longAxis);
  const e = jointEdge(arm, joint);
  // far end of the arm (away from the joint); the stair runs outwards, the landing touches the gable at the gallery
  const atHi = e.dir === 1;
  const u0 = atHi ? f.u1 : f.u0 - cb.d;
  const v0 = side === 'hi' ? f.v1 - cb.w : f.v0;
  const target = armRect(f, u0, u0 + cb.d, v0, v0 + cb.w);
  // core frame: stair at the facade side S (outer end), landing towards the building
  const box: 'N' | 'S' | 'E' | 'W' = arm.longAxis === 'x' ? (atHi ? 'E' : 'W') : atHi ? 'N' : 'S';
  const t = coreTransform(cb, target, box);
  const rectL = applyD4Rect(t, rect(0, 0, cb.w, cb.d));
  if (!rectEquals(rectL, target)) return null;
  return { armId: arm.id, baustein: cb, transform: t, rect: rectL, landing: applyD4Rect(t, cb.landing), position: 'gable', fixed: false };
}

/** Arm length kept free at the joint end for the first unit of an arm beside the Eckkern (arm cores stand beyond it). */
const CORNER_RESERVE_MM = 5000;
/** Skelette „Laubengang ab Eckkern“ bei gewünschter Erschließung Eckkern mit Laubengängen (Laufzeit je Skelett) [ANNAHME BKG-H]. */
const ECKKERN_LG_SKELETONS = 4;
/** Eckkern skeletons kept on top of the skeleton budget [ANNAHME BKG-H]. */
const CORNER_EXTRA_MAX = 4;
/** Upper-bound bonus of Eckkern skeletons (job order; RFC 018 §4 Schritt 2) [ANNAHME BKG-H]. */
const CORNER_BOUND_BONUS = 0.03;
/** Smallest depth of the corner unit beyond the Eckkern landing [ANNAHME BKG-H]. */
const CORNER_UNIT_MIN_DEPTH_MM = 3500;
/** Arm options per arm combined with an Eckkern (bounded product). */
const CORNER_ARM_OPTIONS = 4;

/**
 * RFC 018 §4 Schritt 2 (Nutzer 03.11.2026: „Mehrspänner an den Ecken von L-förmigen Winkeln“): Eckkern in the joint
 * cell with one corner at the inner corner of the L. The stair stands at the inner corner, the landing band faces the
 * outer corner; it is entered by the corner unit (outer corner, beyond the landing), the first unit of one arm through
 * the end wall (beside the landing) and the first unit of the other arm through the strip beside the core (L-shaped).
 * The rest of each arm gets cores of its own (arm options on the arm minus CORNER_RESERVE_MM at the joint). A Brandwand
 * line can then run between the first arm unit and the arm core (≥ 5 m from the inner corner).
 */
function cornerCoreSkeletons(env: ArmEnv): Skeleton[] {
  const { plate, pre, P, input, rejections } = env;
  const l = lArms(plate);
  if (!l) return [];
  const J = l.joint.rect;
  const K = innerCorner(l.ax, l.ay, l.joint);
  const kinds = coreKindsFor(pre, 'Zweispaenner').filter((k) => k === 'stair2' || k === 'stair2+lift');
  // arm options on the arms minus the reserve at the joint
  const perArm: ArmOption[][] = [];
  for (const arm of [l.ax, l.ay]) {
    const e = jointEdge(arm, l.joint);
    const R = CORNER_RESERVE_MM;
    const r = { ...arm.rect };
    if (arm.longAxis === 'x') {
      if (e.dir === 1) r.x0 += R;
      else r.x1 -= R;
    } else if (e.dir === 1) r.y0 += R;
    else r.y1 -= R;
    const trimmed: Arm = { ...arm, rect: r, length: arm.length - R, endOpen: e.dir === 1 ? { ...arm.endOpen, lo: false } : { ...arm.endOpen, hi: false } };
    if (trimmed.length < 2 * MIN_PIECE_MM) return [];
    const prods = applicableProductions('Arm', { arm: trimmed, plate, pre, P, mix: input.mix });
    const opts = prods.flatMap((pr) => armOptions(env, trimmed, pr)).filter((o) => !o.gallery && o.typology !== 'Laubengang');
    opts.sort((a, b) => b.score - a.score || cmpStr(a.keyPart, b.keyPart));
    const pick: ArmOption[] = [];
    const seen = new Set<string>();
    for (const o of opts) {
      const k = `${o.typology}|${o.cores[0]?.baustein.kind ?? ''}`;
      if (seen.has(k) || pick.length >= CORNER_ARM_OPTIONS) continue;
      seen.add(k);
      pick.push(o);
    }
    // Eckkern mit Laubengängen auf Wunsch: ein Arm ohne eigenen Spänner (zu kurz neben dem Gelenk) bekommt seinen Laubengang ab Eckkern
    // weiter unten – nicht abbrechen (Prüfung 29.11.2026: L 24 × 24 m, 11 m tief, fand sonst kein Eckkern-Skelett)
    if (!pick.length && input.accessPreference !== 'eckkernLaubengang') return [];
    perArm.push(pick);
  }
  const out: Skeleton[] = [];
  const gw = galleryWidth(P);
  const escapeMax = mm(P.get('law.escape.maxDistance'));
  // zwei Laubengänge an einem Eckkern brauchen eine zweite Treppe (Außentreppe am Galerieende) nur, wenn der Winkel eine innere
  // Brandwand braucht (Länge der Mittellinie über dem Brandwandabstand des Landes, je Brandabschnitt eine Treppe) oder der zweite
  // Rettungsweg baulich sein muss (Option secondEscape 'baulich')
  const bw = (P.get('law.brandwand') ?? {}) as { innerFirewallMaxSpacing?: number };
  const spacing = mm(typeof bw.innerFirewallMaxSpacing === 'number' ? bw.innerFirewallMaxSpacing : 40);
  const Jw = l.joint.rect.x1 - l.joint.rect.x0;
  const Jh = l.joint.rect.y1 - l.joint.rect.y0;
  const lAll = l.ax.length + l.ay.length + (Jw + Jh) / 2;
  const twoLgStair = resolveProjectOptions(input.options).secondEscape === 'baulich' || lAll > spacing;
  const opposite = { N: 'S', S: 'N', E: 'W', W: 'E' } as const;
  for (const kind of kinds) {
    const cb = buildCoreBaustein(kind as CoreKind, P, input.building, input.mode, pre.liftPlanned ?? pre.liftRequired);
    for (const [facing, mode] of [['y', 'base'], ['x', 'base'], ['y', 'innen'], ['x', 'innen'], ['y', 'gang'], ['x', 'gang'], ['y', 'gangi'], ['x', 'gangi']] as const) {
      const atK = mode === 'innen' || mode === 'gangi';
      // mode 'gang' (Nutzer 03.11.2026, „die andere Lösung“): as 'base' (landing band towards the corner unit, its entry
      // at mid-height), the core moved by the gallery width off the other inner-corner line; the gallery of the arm
      // beyond that line continues over the core into the joint to the landing
      // mode 'gangi' (Nutzer 03.11.2026, Südwohnung vom Kern): as 'gang', the core turned round – the landing faces the
      // inner-corner line and opens onto the unit with the strip under the core at mid-height; the corner unit and the
      // first unit of the other arm are entered from the gallery piece over the core
      const gang = mode === 'gang' || mode === 'gangi';
      // facing 'y': the core lies on the line y = K.y (box side N/S), the landing band runs along x. atK = false: the
      // stair stands at the inner corner, the landing faces the outer corner; atK = true (Nutzerskizze 03.11.2026): the
      // landing lies on the inner-corner line – it opens onto the first unit of the arm beyond that line and, at its end,
      // onto the other arm (a Laubengang there needs no core of its own); the corner unit wraps round the core
      const sideK: 'N' | 'S' | 'E' | 'W' = facing === 'y' ? (K.y === J.y1 ? 'N' : 'S') : K.x === J.x1 ? 'E' : 'W';
      const side = atK ? opposite[sideK] : sideK;
      const ex = facing === 'y' ? cb.w : cb.d;
      const ey = facing === 'y' ? cb.d : cb.w;
      const shiftX = gang && facing === 'y' ? gw : 0;
      const shiftY = gang && facing === 'x' ? gw : 0;
      const x0 = K.x === J.x1 ? J.x1 - ex - shiftX : J.x0 + shiftX;
      const y0 = K.y === J.y1 ? J.y1 - ey - shiftY : J.y0 + shiftY;
      const target = rect(x0, y0, x0 + ex, y0 + ey);
      // the gallery piece in the joint: over the core along the other inner-corner line, from the landing to the arm
      const jointGallery: Rect | null = !gang ? null : facing === 'x'
        ? rect(x0, K.y === J.y1 ? J.y1 - gw : J.y0, x0 + ex, K.y === J.y1 ? J.y1 : J.y0 + gw)
        : rect(K.x === J.x1 ? J.x1 - gw : J.x0, y0, K.x === J.x1 ? J.x1 : J.x0 + gw, y0 + ey);
      const across = facing === 'y' ? J.x1 - J.x0 - ex : J.y1 - J.y0 - ey;
      const beyond = facing === 'y' ? J.y1 - J.y0 - ey : J.x1 - J.x0 - ex;
      const key0 = `corner|${kind}|${side}`;
      if (across < MIN_PIECE_MM || (mode !== 'innen' && mode !== 'gangi' && beyond < CORNER_UNIT_MIN_DEPTH_MM) || (gang && (facing === 'x' ? J.y1 - J.y0 - ey - gw : J.x1 - J.x0 - ex - gw) < MIN_PIECE_MM)) {
        rejections.push(rejection('skeleton', key0, 'A-10', `Eckkern verworfen: Gelenk zu klein (Streifen ${fmtM(across)}, Eckwohnung ${fmtM(beyond)} tief)`, { measured: toM(Math.min(across, beyond)) }));
        continue;
      }
      const t = coreTransform(cb, target, side);
      const rectL = applyD4Rect(t, rect(0, 0, cb.w, cb.d));
      if (!rectEquals(rectL, target)) throw new RangeError('Eckkern: Kerntransformation inkonsistent');
      const corner: CornerCoreDraft = {
        placement: { armId: null, baustein: cb, transform: t, rect: rectL, landing: applyD4Rect(t, cb.landing), position: 'joint', fixed: false },
        units: 3,
        keyPart: `corner:${kind}@${side}${mode === 'base' ? '' : `/${mode}`}`,
        ...(jointGallery ? { gallery: jointGallery } : {}),
        trace: [trace('skeleton', 'CORNER_CORE', `Eckkern ${kind} im Gelenk ${l.joint.id} an der Innenecke (Treppe zur ${side}-Seite), Podest zur Außenecke: Eckwohnung und je eine Wohnung beider Arme (RFC 018 §4)`, ['A-10', 'A-03'], { joint: l.joint.id })],
      };
      // Laubengang ab Eckkern: the arm whose inner-corner side meets the end of the landing band gets a gallery along that
      // side instead of a core (Nutzer 03.11.2026: „Treppenkern in der Ecke als Gelenk und ein Laubengang, um den
      // Treppenraum im Osten einzusparen“)
      const lists = perArm.map((l) => [...l]);
      if (atK || gang) {
        // 'innen': the landing band ends on the line of the other arm; 'gang': the joint gallery runs along that line
        const k = gang ? (facing === 'x' ? 0 : 1) : facing === 'y' ? 0 : 1;
        const arm = k === 0 ? l.ax : l.ay;
        (lists[k] as ArmOption[]).unshift(...galleryFromCorner(env, arm, K, gw, escapeMax, l.joint));
        // Nutzer 03.11.2026 („Variante mit zwei Laubengängen“): with the gallery piece over the core ('gang'), the other arm
        // can take a Laubengang along its inner-corner side as well – the Eckkern then serves the whole floor
        // Nutzer 29.11.2026 („mehr als eine Wohnung direkt vom Treppenhaus“): mit dem Podest an der Innenecke ('innen', 'gangi') auch
        // ein zweiter Laubengang – beide Galerien beginnen am Podest, die ersten Wohnungen beider Arme und die Eckwohnung liegen an ihm
        if (gang || (atK && input.accessPreference === 'eckkernLaubengang')) {
          const other = k === 0 ? l.ay : l.ax;
          // ohne Außentreppe (nicht nötig, s. u.) darf auch dieser Laubengang vor der letzten Wohnung enden (volle Tiefe, Nutzer 29.11.2026)
          const og = galleryFromCorner(env, other, K, gw, escapeMax, l.joint);
          (lists[1 - k] as ArmOption[]).unshift(...(twoLgStair ? og.filter((o) => !o.keyPart.includes('|Ende')).slice(0, 1) : og.slice(0, 4)));
        }
      }
      for (const a of lists[0] as ArmOption[]) for (const b of lists[1] as ArmOption[]) {
        // a joint gallery only with the Laubengang it feeds
        if (gang && !a.keyPart.includes('ab Eckkern') && !b.keyPart.includes('ab Eckkern')) continue;
        const twoLG = a.keyPart.includes('ab Eckkern') && b.keyPart.includes('ab Eckkern');
        if (twoLG && !twoLgStair) {
          // Nutzer 29.11.2026 („warum ist dort eine zusätzliche Außentreppe?“): keine innere Brandwand nötig (Winkel kürzer als der
          // Brandwandabstand) und zweiter Rettungsweg über die Feuerwehr – der Eckkern erschließt beide Laubengänge allein; die
          // Galerien dürfen vor der letzten Wohnung enden (volle Tiefe, Eingang an der Stirnseite der Galerie)
          out.push(buildSkeleton(plate, P, [a, b], [], corner));
          if (mode === 'gang') out.push(buildSkeleton(plate, P, [a, b], [], { ...corner, units: 4, keyPart: `${corner.keyPart}/sued` }));
          continue;
        }
        if (twoLG) {
          // Nutzer 03.11.2026 („Außentreppe am Ende“): two Laubengänge on one Eckkern need a second stair (Brandwand: each
          // section its own) – an open Außentreppe beyond the gable at the end of the gallery that runs to the gable
          // (29.11.2026: nur, wenn der Winkel eine innere Brandwand braucht oder der zweite Rettungsweg baulich sein muss)
          const full = [a, b].find((o) => !o.keyPart.includes('|Ende'));
          const arm = full ? [l.ax, l.ay].find((x) => x.id === full.armId) : undefined;
          const ext = full && arm ? outsideStair(env, arm, l.joint, full.side) : null;
          if (ext) {
            out.push(buildSkeleton(plate, P, [a, b], [], { ...corner, keyPart: `${corner.keyPart}+aussentreppe`, extra: [{ placement: ext }] }));
            // Nutzer 29.11.2026 („mehr als eine Wohnung direkt vom Treppenhaus oder die Treppe drehen – sonst nicht flächeneffizient“):
            // auch mit zwei Laubengängen der größere gedrehte Kern, an dessen Podest eine Wohnung mehr liegt
            if (mode === 'gang') out.push(buildSkeleton(plate, P, [a, b], [], { ...corner, units: 4, keyPart: `${corner.keyPart}/sued+aussentreppe`, extra: [{ placement: ext }] }));
          }
          continue;
        }
        out.push(buildSkeleton(plate, P, [a, b], [], corner));
        // Nutzer 03.11.2026: with the larger rotated core one more unit is entered from the landing – the unit with the
        // strip under the core (Laubengang arm), instead of from the gallery
        if (mode === 'gang') out.push(buildSkeleton(plate, P, [a, b], [], { ...corner, units: 4, keyPart: `${corner.keyPart}/sued` }));
      }
    }
  }
  return out;
}

/** Largest deviation between the Baustein and the fixed core rectangle that is still adapted (landing depth / width) [ANNAHME]. */
const FIXED_CORE_ADAPT_MM = 250;
/** Mehrmaß des festen Eckkerns über die Kernart hinaus, das das Podest aufnimmt (tiefe Ecke: Engine floorplan.ts eckCoreD/eckW) */
const FIXED_CORE_DEEP_MM = 1500;

/**
 * Eckabschnitt der Baukörper-Engine (pipeline 'v2'): EIN Skelett, das den festen Kern im Gelenk unverändert lässt.
 * Kernart `stairQuer+lift` (Kernmaß ≤ 6 m), sonst `stairEck+lift` (needsFacade false); die Transformation legt das
 * Baustein-Rechteck exakt auf das feste Rechteck (Treppe zur näheren Gelenkkante, Podest zur Gegenseite; weicht das Maß
 * der Teilung um ≤ {@link FIXED_CORE_ADAPT_MM} vom Baustein ab, nimmt das Podest den Unterschied auf). Erschließungsfläche
 * (LANDING) ist nur das Geschosspodest und – im Eckkern – der Stichflur (Nutzer 13.11.2026: keine Wohnungstür am
 * Treppenlauf, Zwischenpodest oder Aufzug). Das Gelenk wird dem ersten Besitzer-Arm zugeschlagen, beide Arme tragen die
 * Typologie nach Wohnungen je Kern. Keine A-16-Verlegung.
 */
function fixedJointCoreSkeleton(env: ArmEnv): Skeleton | null {
  const { plate, pre, P, input, rejections } = env;
  const fj = fixedJointCore(plate, input);
  if (!fj) return null;
  const R0 = fj.core.rect;
  let R = input.coreFacadeFlush ? snapCoreToFacadeAxes(R0, plate.facades, wallHalfOf(P)) : input.coreInnerFlush ? snapCoreToFacadeInner(R0, plate.facades, wallHalfOf(P), Math.round(mm(P.get('design.core').coreWall) / 2)) : R0;
  if (input.coreInnerFlush && R !== R0) {
    // Breite (Treppe + Aufzug) bleibt: quer zum Podest rückt der Kern als Ganzes, nur die Tiefe (Podest) wird kürzer
    const cbW = buildCoreBaustein(Math.max(R0.x1 - R0.x0, R0.y1 - R0.y0) > 6000 ? 'stairEck+lift' : 'stairQuer+lift', P, input.building, input.mode, pre.liftPlanned ?? pre.liftRequired).w;
    const alongX = Math.abs(R0.x1 - R0.x0 - cbW) <= Math.abs(R0.y1 - R0.y0 - cbW);
    if (alongX) R = R.x0 !== R0.x0 ? { ...R, x1: R.x0 + (R0.x1 - R0.x0) } : { ...R, x0: R.x1 - (R0.x1 - R0.x0) };
    else R = R.y0 !== R0.y0 ? { ...R, y1: R.y0 + (R0.y1 - R0.y0) } : { ...R, y0: R.y1 - (R0.y1 - R0.y0) };
  }
  const rw = R.x1 - R.x0;
  const rh = R.y1 - R.y0;
  // Dok. 78 G3: Punkthaus-Hochhaus – Hochhauskern K2-F2 mit seinem Flurstreifen, dazu die beiden Flurstreifen der Teilung (U-Flur)
  const hhFlur = !!pre.hochhaus?.built && input.anchoredDivision?.access === 'Flur';
  const kind: CoreKind = hhFlur ? 'stairHH-flach' : Math.max(rw, rh) > 6000 ? 'stairEck+lift' : 'stairQuer+lift';
  const cb0 = buildCoreBaustein(kind, P, input.building, input.mode, pre.liftPlanned ?? pre.liftRequired);
  // orientation: Baustein width along x ('y' facing, box side N/S) or along y ('x' facing, box side E/W)
  const devY = Math.max(Math.abs(cb0.w - rw), Math.abs(cb0.d - rh));
  const devX = Math.max(Math.abs(cb0.d - rw), Math.abs(cb0.w - rh));
  const facing: 'x' | 'y' = devY <= devX ? 'y' : 'x';
  const dev = Math.min(devY, devX);
  const key0 = `fixedJoint|${kind}`;
  // schiefe Ecke mit Kern an der Fassadeninnenkante: das Podest nimmt die Verkürzung bis auf die Laufbreite auf (Nutzer 12.12.2026)
  const short = input.coreInnerFlush ? Math.max(0, (facing === 'y' ? cb0.d - rh : cb0.d - rw)) : 0;
  const landD = cb0.landing.y1 - cb0.landing.y0;
  const shortOk = short > 0 && landD - short >= cb0.flightWidth + mm(P.get('design.core').coreWall) && Math.abs((facing === 'y' ? cb0.w - rw : cb0.w - rh)) <= FIXED_CORE_ADAPT_MM;
  // tiefe Ecke (Dok. 119 Nachtrag 3, 13.12.2026): die Engine macht den Eckkern tiefer, damit die Wohnung vor dem Kern belichtet
  // bleibt, und breiter, damit es die Wohnung neben dem Stichflur auch bleibt – das Podest nimmt das Mehrmaß auf (Treppe und Aufzug
  // unverändert, bis FIXED_CORE_DEEP_MM je Richtung)
  const deep = facing === 'y' ? rh - cb0.d : rw - cb0.d;
  const wide = facing === 'y' ? rw - cb0.w : rh - cb0.w;
  const deepOk = kind === 'stairEck+lift' && deep >= -FIXED_CORE_ADAPT_MM && deep <= FIXED_CORE_DEEP_MM && wide >= -FIXED_CORE_ADAPT_MM && wide <= FIXED_CORE_DEEP_MM;
  if (dev > FIXED_CORE_ADAPT_MM && !shortOk && !deepOk) {
    rejections.push(rejection('skeleton', key0, 'A-16', `Fester Eckkern ${fmtM(rw)} × ${fmtM(rh)} passt nicht zur Kernart ${kind} (${fmtM(cb0.w)} × ${fmtM(cb0.d)}) – nicht als Eckkern übernommen`, { measured: toM(dev), required: toM(FIXED_CORE_ADAPT_MM) }));
    return null;
  }
  // the Baustein takes over the deviation in w (stair and lift fixed, landing wider) and d (landing deeper/shallower)
  const w = facing === 'y' ? rw : rh;
  const d = facing === 'y' ? rh : rw;
  const cbA: CoreBaustein = w === cb0.w && d === cb0.d ? cb0 : {
    ...cb0,
    id: makeId('cb', kind, w, d),
    w,
    d,
    landing: rect(cb0.landing.x0, cb0.landing.y0, w, d),
    stair: rect(cb0.stair.x0, cb0.stair.y0, cb0.stair.x1 === cb0.w ? w : cb0.stair.x1, cb0.stair.y1),
    ...(cb0.landingExt ? { landingExt: rect(cb0.landingExt.x0, cb0.landingExt.y0, w, cb0.landingExt.y1) } : {}),
  };
  const J = fj.joint.rect;
  const side: 'N' | 'S' | 'E' | 'W' = facing === 'y' ? (J.y1 - R.y1 <= R.y0 - J.y0 ? 'N' : 'S') : (J.x1 - R.x1 <= R.x0 - J.x0 ? 'E' : 'W');
  // Eckkern: der Stichflur liegt auf der Kernseite zum Inneren des Gelenks (nicht an der Gelenkkante zum Arm) – sonst gespiegelt
  const flipX = (q: Rect): Rect => rect(cbA.w - q.x1, q.y0, cbA.w - q.x0, q.y1);
  const cbB: CoreBaustein | null = cbA.landingExt
    ? { ...cbA, id: `${cbA.id}~m`, stair: flipX(cbA.stair), landing: flipX(cbA.landing), landingExt: flipX(cbA.landingExt), shafts: cbA.shafts.map(flipX), ...(cbA.lift ? { lift: flipX(cbA.lift) } : {}) }
    : null;
  const extAway = (c: CoreBaustein): boolean => {
    if (!c.landingExt) return true;
    const e = applyD4Rect(coreTransform(c, R, side), c.landingExt);
    // Abstand der Stichflur-Außenkante zur Gelenkkante in Querrichtung: größer = zum Gelenkinneren
    return facing === 'y' ? (e.x1 === R.x1 ? J.x1 - R.x1 : R.x0 - J.x0) >= (e.x1 === R.x1 ? R.x0 - J.x0 : J.x1 - R.x1) : (e.y1 === R.y1 ? J.y1 - R.y1 : R.y0 - J.y0) >= (e.y1 === R.y1 ? R.y0 - J.y0 : J.y1 - R.y1);
  };
  const cb: CoreBaustein = cbB && !extAway(cbA) ? cbB : cbA;
  const t = coreTransform(cb, R, side);
  const rectL = applyD4Rect(t, rect(0, 0, cb.w, cb.d));
  if (!rectEquals(rectL, R)) throw new RangeError('Fester Eckkern: Kerntransformation inkonsistent');
  const owner = jointOwners(plate, fj.joint)[0];
  if (!owner) {
    rejections.push(rejection('skeleton', key0, 'A-10', `Gelenk ${fj.joint.id} lässt sich keinem Arm zuordnen – nicht geplant`));
    return null;
  }
  const effId = `${owner}+${fj.joint.id}`;
  const other = (plate.arms.find((a) => a.id !== owner) as Arm).id;
  const keyPart = `${fj.typology}|fixedJoint|${kind}|${fj.units}`;
  const mk = (armId: Id): ArmOption => ({
    armId, typology: fj.typology, cores: [], behind: 'none', side: 'lo', gallery: false, score: 0.7, unitsPerCore: [], keyPart,
    trace: [],
  });
  const draft: CornerCoreDraft = {
    placement: { armId: null, baustein: cb, transform: t, rect: rectL, landing: applyD4Rect(t, cb.landing), ...(cb.landingExt ? { landingExt: applyD4Rect(t, cb.landingExt) } : {}), position: 'joint', fixed: true },
    units: fj.units,
    keyPart: `fixedJoint:${kind}@${side}`,
    trace: [trace('skeleton', 'CORNER_CORE', `Fester Eckkern ${kind} (${fmtM(rw)} × ${fmtM(rh)}) im Gelenk ${fj.joint.id} unverändert übernommen, Treppe zur ${side}-Seite; ${fj.units} Wohnungen der Teilung am Podest${cb.landingExt ? ' und Stichflur' : ''} (${fj.typology})`, ['A-16', 'A-10'], { joint: fj.joint.id })],
  };
  const sk = buildSkeleton(plate, P, [mk(effId), mk(other)], [trace('skeleton', 'JOINT_ROLE', `${fj.joint.id} → ${owner}: Gelenk mit festem Eckkern der Teilung`, ['A-10'], { joint: fj.joint.id, arm: owner })], draft);
  // Nutzer 13.11.2026: Wohnungen nur vom Geschosspodest (und vom Stichflur des Eckkerns) – nicht mehr die ganze Kernfläche
  const ext = sk.cores[0]?.landingExt;
  return ext ? { ...sk, circulation: [...sk.circulation, { id: makeId('circ', 'landing-ext', 'eck'), kind: 'LANDING', rect: { ...ext }, coreId: sk.cores[0]!.id }] } : sk;
}

/**
 * Punkthaus der Baukörper-Engine (pipeline 'v2', 17.11.2026): ein gerades Stück mit EINEM festen Kern im Inneren (keine
 * Kernseite an der Fassade), die Felder der Teilung liegen als Windmühle um ihn. Der Kern bleibt unverändert an seiner Stelle
 * (kein A-16-Verlegen an die Fassade): Kernart wie beim festen Eckkern nach dem Kernmaß – `stairEck+lift` (Stichflur neben der
 * Treppe vom Podest bis an die Gegenseite des Kerns, so liegt jede der vier Wohnungen an Podest oder Stichflur), bis 6 m der
 * Querkern. Je Lage des Podests (zwei Seiten) und des Stichflurs (gespiegelt) ein Skelett; die Auswahl in gen/pipeline nimmt
 * das erste, dessen Erschließung alle Felder erreicht (partitionFromFields: Eingang je Feld am Podest/Stichflur).
 */
function fixedInnerCoreSkeletons(env: ArmEnv): Skeleton[] {
  const { plate, pre, P, input, rejections } = env;
  if (input.pipeline !== 'v2' || !input.anchoredDivision?.fields.length) return [];
  if (plate.shapeClass !== 'bar' || plate.arms.length !== 1 || plate.joints.length !== 0 || plate.fixedCoresLocal.length !== 1) return [];
  const arm = plate.arms[0] as Arm;
  const R = (plate.fixedCoresLocal[0] as { rect: Rect }).rect;
  const A = arm.rect;
  // Kern innen: zu jeder Fassade bleibt mindestens ein Raum (sonst ist es ein Kern an der Fassade – Regelmodul des Arms)
  if (Math.min(R.x0 - A.x0, A.x1 - R.x1, R.y0 - A.y0, A.y1 - R.y1) < INNER_CORE_MIN_MARGIN_MM) return [];
  const rw = R.x1 - R.x0;
  const rh = R.y1 - R.y0;
  // Dok. 78 G3: Punkthaus-Hochhaus – Hochhauskern K2-F2 mit seinem Flurstreifen, dazu die beiden Flurstreifen der Teilung (U-Flur)
  // großes Punkthaus unter der Hochhausgrenze (Nutzer 11.12.2026, Engine isBigPointBlock): gewöhnlicher Kern, Podest am Flurring
  const flurRing = input.anchoredDivision?.access === 'Flur' && !!input.anchoredDivision.corridors?.length;
  const hhFlur = !!pre.hochhaus?.built && flurRing;
  // Dok. 81 §22: Weg C mit einem Kern im Ring = K3-S (Scherentreppenhaus, zwei Treppenräume)
  const scissor = !!pre.hochhaus?.built && pre.hochhaus.route === 'C' && hhFlur && plate.fixedCoresLocal.length === 1;
  const kind: CoreKind = hhFlur ? (scissor ? 'stairHH-CS' : 'stairHH-flach') : Math.max(rw, rh) > 6000 ? 'stairEck+lift' : 'stairQuer+lift';
  const cb0 = buildCoreBaustein(kind, P, input.building, input.mode, pre.liftPlanned ?? pre.liftRequired);
  const devY = Math.max(Math.abs(cb0.w - rw), Math.abs(cb0.d - rh));
  const devX = Math.max(Math.abs(cb0.d - rw), Math.abs(cb0.w - rh));
  const facing: 'x' | 'y' = devY <= devX ? 'y' : 'x';
  const dev = Math.min(devY, devX);
  if (dev > FIXED_CORE_ADAPT_MM) {
    rejections.push(rejection('skeleton', `fixedInner|${kind}`, 'A-16', `Fester Innenkern ${fmtM(rw)} × ${fmtM(rh)} passt nicht zur Kernart ${kind} (${fmtM(cb0.w)} × ${fmtM(cb0.d)}) – nicht übernommen`, { measured: toM(dev), required: toM(FIXED_CORE_ADAPT_MM) }));
    return [];
  }
  // wie beim festen Eckkern: das Podest nimmt eine Maßabweichung bis FIXED_CORE_ADAPT_MM auf (Treppe und Aufzug fest)
  const w = facing === 'y' ? rw : rh;
  const d = facing === 'y' ? rh : rw;
  const cbA: CoreBaustein = w === cb0.w && d === cb0.d ? cb0 : {
    ...cb0,
    id: makeId('cb', kind, w, d),
    w,
    d,
    landing: rect(cb0.landing.x0, cb0.landing.y0, w, d),
    stair: rect(cb0.stair.x0, cb0.stair.y0, cb0.stair.x1 === cb0.w ? w : cb0.stair.x1, cb0.stair.y1),
    ...(cb0.landingExt ? { landingExt: rect(cb0.landingExt.x0, cb0.landingExt.y0, w, cb0.landingExt.y1) } : {}),
  };
  const flipX = (q: Rect): Rect => rect(cbA.w - q.x1, q.y0, cbA.w - q.x0, q.y1);
  const cbB: CoreBaustein = { ...cbA, id: `${cbA.id}~m`, stair: flipX(cbA.stair), landing: flipX(cbA.landing), ...(cbA.landingExt ? { landingExt: flipX(cbA.landingExt) } : {}), shafts: cbA.shafts.map(flipX), ...(cbA.lift ? { lift: flipX(cbA.lift) } : {}) };
  const units = input.anchoredDivision.fields.length;
  const typology: Typology = units <= 2 ? 'Zweispaenner' : units === 3 ? 'Dreispaenner' : 'Vierspaenner';
  const out: Skeleton[] = [];
  const sides: ('N' | 'S' | 'E' | 'W')[] = facing === 'y' ? ['N', 'S'] : ['E', 'W'];
  for (const side of sides) {
    for (const cb of [cbA, cbB]) {
      const t = coreTransform(cb, R, side);
      const rectL = applyD4Rect(t, rect(0, 0, cb.w, cb.d));
      if (!rectEquals(rectL, R)) throw new RangeError('Fester Innenkern: Kerntransformation inkonsistent');
      const mirrored = cb === cbB;
      const keyPart = `${typology}|fixedInner|${kind}|${units}`;
      const option: ArmOption = { armId: arm.id, typology, cores: [], behind: 'none', side: 'lo', gallery: false, score: 0.7 - (side === sides[0] ? 0 : 0.002) - (mirrored ? 0.001 : 0), unitsPerCore: [], keyPart, trace: [] };
      const draft: CornerCoreDraft = {
        placement: { armId: null, baustein: cb, transform: t, rect: rectL, landing: applyD4Rect(t, cb.landing), ...(cb.landingExt ? { landingExt: applyD4Rect(t, cb.landingExt) } : {}), position: 'fixed', fixed: true },
        units,
        keyPart: `fixedInner:${kind}@${side}${mirrored ? '~m' : ''}`,
        trace: [trace('skeleton', 'CORE_POSITION', `Fester Innenkern ${kind} (${fmtM(rw)} × ${fmtM(rh)}) der Teilung unverändert übernommen, Treppe zur ${side}-Seite; ${units} Wohnungen der Teilung am Podest${cb.landingExt ? ' und Stichflur' : ''} (${typology})`, ['A-16', 'A-06'], { side })],
      };
      const sk = buildSkeleton(plate, P, [option], [], draft);
      const ext = sk.cores[0]?.landingExt;
      if (flurRing) {
        // Flurstreifen der Teilung (Plan → LOCAL); nur ein Skelett, dessen Kernflur (Podest) beide Streifen verbindet
        const strips = (input.anchoredDivision?.corridors ?? []).map((pg) => polygonBBox(toLocal(pg, plate.frameRotationDeg, plate.frameOrigin)));
        const land = sk.cores[0]!.landing;
        const touches = (q: Rect) => Math.min(q.y1, land.y1) - Math.max(q.y0, land.y0) >= 1000 && (Math.abs(q.x1 - land.x0) <= 150 || Math.abs(q.x0 - land.x1) <= 150)
          || Math.min(q.x1, land.x1) - Math.max(q.x0, land.x0) >= 1000 && (Math.abs(q.y1 - land.y0) <= 150 || Math.abs(q.y0 - land.y1) <= 150);
        // Ring (Dok. 78 G3): zwei Seitenstreifen am Kernflur, ein Streifen an der Gegenseite
        if (strips.length < 2 || strips.filter(touches).length < 2) continue;
        // Dok. 81 §23: der Kernflur liegt auf der Seite ohne Flurstreifen – liegt er an der Längsseite neben dem Gegenstreifen, bliebe die
        // andere Kernseite ohne Flur und die Wohnung dort ohne Eingang (28 × 24 m: mittlere Bandwohnung hinter dem Scherentreppenhaus)
        const lH = land.x1 - land.x0 >= land.y1 - land.y0;
        const doubled = strips.some((q) => lH
          ? Math.min(q.x1, land.x1) - Math.max(q.x0, land.x0) >= 1000 && (Math.abs(q.y0 - land.y1) <= 150 || Math.abs(q.y1 - land.y0) <= 150)
          : Math.min(q.y1, land.y1) - Math.max(q.y0, land.y0) >= 1000 && (Math.abs(q.x0 - land.x1) <= 150 || Math.abs(q.x1 - land.x0) <= 150));
        if (doubled) continue;
        out.push({
          ...sk,
          key: `${sk.key}|HH-Flur`,
          circulation: [...sk.circulation, ...strips.map((q, i): CirculationSpace => ({ id: makeId('circ', 'corridor', 'hh', i), kind: 'CORRIDOR', rect: q, coreId: sk.cores[0]!.id }))],
          trace: [...sk.trace, trace('skeleton', 'CORE_POSITION', !hhFlur
            ? 'Großes Punkthaus: Podest des Kerns verbindet die beiden Seitenstreifen des Flurrings, Wohnungen in Bändern davor und dahinter (Nutzer 11.12.2026)'
            : scissor
            ? 'Punkthaus-Hochhaus mit Weg C: Kern K3-S (Scherentreppenhaus) im Flurring, Treppenraumtüren an den Stirnseiten zu den Seitenstreifen (Dok. 81 §22)'
            : 'Punkthaus-Hochhaus: Hochhauskern K2-F2, sein Flurstreifen verbindet die beiden Flurstreifen der Teilung (U-förmiger notwendiger Flur, Dok. 78 G3)', ['A-16'], {})],
        });
        continue;
      }
      out.push(ext ? { ...sk, circulation: [...sk.circulation, { id: makeId('circ', 'landing-ext', 'innen'), kind: 'LANDING', rect: { ...ext }, coreId: sk.cores[0]!.id }] } : sk);
    }
  }
  return out;
}

/** Tiefe des Kerns im Nordband des Mittelgangs: beim Hochhauskern ohne seinen Flurstreifen (der Flurstreifen ist der Gang). */
function mgCoreDepth(cb: CoreBaustein): Mm {
  return cb.kind === 'stairHH-flach' || cb.kind === 'stairHH-C' || cb.kind === 'stairHH-CT' ? cb.landing.y0 : cb.d;
}

/** Mindestabstand eines festen Innenkerns zu jeder Fassade (Achsmaß): darunter ist es ein Kern an der Fassade. */
const INNER_CORE_MIN_MARGIN_MM = 2500;

/** Größter Abstand eines externen Kerns (Ersatzrechteck) von der Trennwand, an der er anliegt (Achsmaß, Stärke der Trennwand + Raster) */
const EXTERNAL_CORE_GAP_MM = 1000;

/**
 * Knotenmodul „Kern im Keil“ (Dok. 70 §3.1): gerades Stück OHNE eigenen Kern, dessen Wohnungen der Kern eines Nachbarstücks jenseits
 * einer Haustrennwand erschließt (Tür in der Trennwand, Diele am Podest). Der externe Kern (FixedCore.external) liegt außerhalb des
 * Umrisses; er wird als Ersatz-Querkern an die Trennwand gelegt (Podest zur Wohnung), der Eingang nur an dem Stück der Trennwand, an
 * dem Podest bzw. Flur des Kerns wirklich anliegen (`external.a`/`b`). Der Kern gehört zum Nachbarstück: er steht in keiner Zeichnung
 * dieses Abschnitts (Position 'external'). Felder der Teilung unverändert als Slots (partitionFromFields).
 */
function fixedExternalCoreSkeletons(env: ArmEnv): Skeleton[] {
  const { plate, pre, P, input, rejections } = env;
  if (input.pipeline !== 'v2' || !input.anchoredDivision?.fields.length) return [];
  const ext = plate.fixedCoresLocal.filter((c) => c.external);
  if (!ext.length) return [];
  // gerades Stück oder Winkel (Eckwohnung im Keil: Band an der Fassade + Spalte neben dem Kern), ohne eigenen Kern im Umriss
  if (ext.length !== plate.fixedCoresLocal.length || plate.arms.length < 1 || plate.arms.length > 2 || plate.joints.length !== plate.arms.length - 1) {
    rejections.push(rejection('skeleton', 'fixedExternal', 'A-16', 'Externer Kern nur an einem geraden Stück oder Winkel ohne eigenen Kern – nicht geplant'));
    return [];
  }
  const joint = plate.joints[0];
  const owner = joint ? jointOwners(plate, joint)[0] : undefined;
  if (joint && !owner) {
    rejections.push(rejection('skeleton', 'fixedExternal', 'A-10', `Gelenk ${joint.id} lässt sich keinem Arm zuordnen – nicht geplant`));
    return [];
  }
  const armIds = plate.arms.map((a) => (a.id === owner && joint ? `${a.id}+${joint.id}` : a.id));
  const armRects = armIds.map((id) => effectiveArmFrame(plate, id).rect);
  const placements: Omit<CorePlacement, 'id'>[] = [];
  const entryOnly = new Map<number, Rect>();
  for (const c of ext) {
    const R = c.rect;
    // Seite des Stücks (Arm), jenseits der der Kern liegt: kleinster Abstand nach außen über alle Arme
    let best: { side: 'N' | 'S' | 'W' | 'E'; gap: number; A: Rect } | null = null;
    // Kern in der Kerbe eines Winkels (Kreuzteilung): er liegt an zwei Armen gleich nah – es gilt die Seite, längs der die Anlage der Tür
    // läuft (12.12.2026: mit der Tür an der anderen Kernkante maß die Anlage 0 m, zwei von vier Wohnungen blieben ohne Grundriss)
    const eA = c.external!.a;
    const eB = c.external!.b;
    const doorAlong: 'x' | 'y' | null = Math.abs(eA.x - eB.x) > Math.abs(eA.y - eB.y) ? 'x' : Math.abs(eA.y - eB.y) > Math.abs(eA.x - eB.x) ? 'y' : null;
    for (const pass of doorAlong ? [doorAlong, null] : [null]) {
      for (const A of armRects) {
        const over = (lo0: number, hi0: number, lo1: number, hi1: number) => Math.min(hi0, hi1) - Math.max(lo0, lo1) > 0;
        const cand: [('N' | 'S' | 'W' | 'E'), number, boolean][] = [
          ['E', R.x0 - A.x1, over(R.y0, R.y1, A.y0, A.y1)], ['W', A.x0 - R.x1, over(R.y0, R.y1, A.y0, A.y1)],
          ['N', R.y0 - A.y1, over(R.x0, R.x1, A.x0, A.x1)], ['S', A.y0 - R.y1, over(R.x0, R.x1, A.x0, A.x1)],
        ];
        for (const [side, gap, ok] of cand) {
          if (pass && (side === 'E' || side === 'W' ? 'y' : 'x') !== pass) continue;
          if (ok && gap >= -GRID_MM && (!best || gap < best.gap)) best = { side, gap, A };
        }
      }
      if (best && best.gap <= EXTERNAL_CORE_GAP_MM) break;
      best = null;
    }
    if (!best || best.gap > EXTERNAL_CORE_GAP_MM) {
      rejections.push(rejection('skeleton', `fixedExternal|${c.id}`, 'A-16', `Externer Kern ${c.id} liegt nicht an einer Trennwand des Stücks${best ? ` (Abstand ${fmtM(best.gap)})` : ''} – nicht geplant`));
      return [];
    }
    const { side, A } = best;
    // Anlage der Tür: Stück der Trennwand längs der Seite (LOCAL), auf die Innenkante des Stücks begrenzt
    const along = side === 'E' || side === 'W' ? 'y' : 'x';
    const lo0 = Math.min(c.external!.a[along], c.external!.b[along]);
    const hi0 = Math.max(c.external!.a[along], c.external!.b[along]);
    const lim = along === 'y' ? [A.y0, A.y1] : [A.x0, A.x1];
    const lo = Math.max(lim[0] as number, Math.round(lo0 / GRID_MM) * GRID_MM);
    const hi = Math.min(lim[1] as number, Math.round(hi0 / GRID_MM) * GRID_MM);
    if (hi - lo < entryMin(P)) {
      rejections.push(rejection('skeleton', `fixedExternal|${c.id}`, 'A-16', `Externer Kern ${c.id}: Anlage an der Trennwand ${fmtM(Math.max(0, hi - lo))} zu kurz für eine Wohnungstür – nicht geplant`));
      return [];
    }
    // an die Innenkante des Stücks rücken (Podest berührt die Wohnung)
    const shift = side === 'E' ? A.x1 - R.x0 : side === 'W' ? A.x0 - R.x1 : side === 'N' ? A.y1 - R.y0 : A.y0 - R.y1;
    const Rs = along === 'y' ? rect(R.x0 + shift, R.y0, R.x1 + shift, R.y1) : rect(R.x0, R.y0 + shift, R.x1, R.y1 + shift);
    if (c.external!.own) {
      // eigener Kern des Keils: Kernart nach Größe, unverändert an seiner Stelle; Stichflur des Eckkerns am Ende `b` der Anlage
      const rw = Rs.x1 - Rs.x0;
      const rh = Rs.y1 - Rs.y0;
      const kind: CoreKind = Math.max(rw, rh) > 6000 ? 'stairEck+lift' : 'stairQuer+lift';
      const cbK = buildCoreBaustein(kind, P, input.building, input.mode, pre.liftPlanned ?? pre.liftRequired);
      const w = along === 'x' ? rw : rh;
      const d = along === 'x' ? rh : rw;
      if (Math.abs(cbK.w - w) > FIXED_CORE_ADAPT_MM || Math.abs(cbK.d - d) > FIXED_CORE_ADAPT_MM) {
        rejections.push(rejection('skeleton', `fixedExternal|${c.id}`, 'A-16', `Kern ${c.id} ${fmtM(rw)} × ${fmtM(rh)} passt nicht zur Kernart ${kind} (${fmtM(cbK.w)} × ${fmtM(cbK.d)})`));
        return [];
      }
      const cbA: CoreBaustein = w === cbK.w && d === cbK.d ? cbK : {
        ...cbK, id: makeId('cb', kind, w, d), w, d,
        landing: rect(cbK.landing.x0, d - (cbK.landing.y1 - cbK.landing.y0), w, d),
        stair: rect(cbK.stair.x0, cbK.stair.y0, cbK.stair.x1 === cbK.w ? w : cbK.stair.x1, cbK.stair.y1),
        ...(cbK.landingExt ? { landingExt: rect(cbK.landingExt.x0, cbK.landingExt.y0, w, d - (cbK.landing.y1 - cbK.landing.y0)) } : {}),
      };
      const flipX = (q: Rect): Rect => rect(cbA.w - q.x1, q.y0, cbA.w - q.x0, q.y1);
      const cbB: CoreBaustein = { ...cbA, id: `${cbA.id}~m`, stair: flipX(cbA.stair), landing: flipX(cbA.landing), ...(cbA.landingExt ? { landingExt: flipX(cbA.landingExt) } : {}), shafts: cbA.shafts.map(flipX), ...(cbA.lift ? { lift: flipX(cbA.lift) } : {}) };
      const pick = [cbA, cbB].map((cb) => {
        const t = coreTransform(cb, Rs, side);
        // Stichflur des Eckkerns – beim Querkern der Aufzug – zum Ende `b` der Anlage (Keil: Aufzug zu Flügel A, Dok. 70 §7)
        const e = cb.landingExt ? applyD4Rect(t, cb.landingExt) : cb.lift ? applyD4Rect(t, cb.lift) : null;
        const bpt = c.external!.b;
        const dist = e ? Math.hypot((e.x0 + e.x1) / 2 - bpt.x, (e.y0 + e.y1) / 2 - bpt.y) : 0;
        return { cb, t, dist };
      }).sort((x, y) => x.dist - y.dist)[0]!;
      const rectL = applyD4Rect(pick.t, rect(0, 0, pick.cb.w, pick.cb.d));
      if (!rectEquals(rectL, Rs)) throw new RangeError('Kern des Keils: Kerntransformation inkonsistent');
      const landOwn = applyD4Rect(pick.t, pick.cb.landing);
      placements.push({ armId: null, baustein: pick.cb, transform: pick.t, rect: rectL, landing: landOwn, ...(pick.cb.landingExt ? { landingExt: applyD4Rect(pick.t, pick.cb.landingExt) } : {}), position: 'fixed', fixed: true });
      // Eingang der Eckwohnung nur am angegebenen Stück des Podests (der übrige Podestrand grenzt an Fluchten anderer Wohnungen)
      if (hi - lo < (along === 'y' ? landOwn.y1 - landOwn.y0 : landOwn.x1 - landOwn.x0) - GRID_MM) entryOnly.set(placements.length - 1, along === 'y' ? rect(landOwn.x0, lo, landOwn.x1, hi) : rect(lo, landOwn.y0, hi, landOwn.y1));
      continue;
    }
    // Ersatz-Querkern jenseits der Trennwand: Podest (Kernseite gegenüber der „Fassadenseite“ S des Bausteins) zur Wohnung, mittig
    // über der Anlage
    const cb0 = buildCoreBaustein('stairQuer+lift', P, input.building, input.mode, pre.liftPlanned ?? pre.liftRequired);
    const mid = Math.round((lo + hi) / 2 / GRID_MM) * GRID_MM;
    // Lage längs der Trennwand: mittig über der Anlage – außer der Ersatzkern ragte dort in die Felder dieses Stücks. Windmühle (Dok. 69
    // §21, Zwölfeck 23.11.2026): der Standard-Querkern (≈ 5,1 m) ist länger als die Kernseite des Kernviertels (3,6 m); mittig über einer
    // Tür in der Mitte der Kernseite ragte er 1 m über die Kerbe hinaus, die Felder verloren diesen Streifen und zwischen Kern und Bad
    // blieb ein leerer Spalt. Gewählt wird die Lage (mittig, bündig mit dem einen oder dem anderen Ende der Kernseite), die die Tür
    // abdeckt und am wenigsten Feldfläche wegnimmt.
    const wMid = mid - Math.round(cb0.w / 2 / GRID_MM) * GRID_MM;
    const Rlo = along === 'y' ? R.y0 : R.x0;
    const Rhi = along === 'y' ? R.y1 : R.x1;
    const tilesL = input.anchoredDivision.fields.flatMap((fd) => (fd.rects?.length ? fd.rects : [fd.rect]).map((p) => polygonBBox(toLocal(p, plate.frameRotationDeg, plate.frameOrigin))));
    const targetAt = (w: number): Rect => side === 'E' ? rect(A.x1, w, A.x1 + cb0.d, w + cb0.w)
      : side === 'W' ? rect(A.x0 - cb0.d, w, A.x0, w + cb0.w)
      : side === 'N' ? rect(w, A.y1, w + cb0.w, A.y1 + cb0.d)
      : rect(w, A.y0 - cb0.d, w + cb0.w, A.y0);
    const lossOf = (w: number): number => tilesL.reduce((s, q) => {
      const r = targetAt(w);
      return s + Math.max(0, Math.min(r.x1, q.x1) - Math.max(r.x0, q.x0)) * Math.max(0, Math.min(r.y1, q.y1) - Math.max(r.y0, q.y0));
    }, 0);
    // das Podest des Bausteins muss an der Anlage liegen (Tür); Überdeckungen unter 1 m² (Randstreifen der Felder) zählen nicht
    const landOk = (w: number): boolean => {
      const lt = applyD4Rect(coreTransform(cb0, targetAt(w), side), cb0.landing);
      const l0 = along === 'y' ? lt.y0 : lt.x0;
      const l1 = along === 'y' ? lt.y1 : lt.x1;
      return Math.min(l1, hi) - Math.max(l0, lo) >= entryMin(P);
    };
    const w0 = [wMid, Math.round((Rhi - cb0.w) / GRID_MM) * GRID_MM, Math.round(Rlo / GRID_MM) * GRID_MM]
      .filter((w) => w <= lo && w + cb0.w >= hi && (w === wMid || landOk(w)))
      .map((w) => ({ w, loss: Math.floor(lossOf(w) / 1e6) }))
      .sort((a, b) => a.loss - b.loss || Number(b.w === wMid) - Number(a.w === wMid))[0]?.w ?? wMid;
    const target = side === 'E' ? rect(A.x1, w0, A.x1 + cb0.d, w0 + cb0.w)
      : side === 'W' ? rect(A.x0 - cb0.d, w0, A.x0, w0 + cb0.w)
      : side === 'N' ? rect(w0, A.y1, w0 + cb0.w, A.y1 + cb0.d)
      : rect(w0, A.y0 - cb0.d, w0 + cb0.w, A.y0);
    const t = coreTransform(cb0, target, side);
    const rectL = applyD4Rect(t, rect(0, 0, cb0.w, cb0.d));
    if (!rectEquals(rectL, target)) throw new RangeError('Externer Kern: Kerntransformation inkonsistent');
    const land = applyD4Rect(t, cb0.landing);
    // Podest nur dort, wo er an der Trennwand wirklich anliegt (Eingang nur an der Anlage)
    const landing = along === 'y' ? rect(land.x0, lo, land.x1, hi) : rect(lo, land.y0, hi, land.y1);
    placements.push({ armId: null, baustein: cb0, transform: t, rect: rectL, landing, position: 'external', fixed: true });
  }
  const units = input.anchoredDivision.fields.length;
  const typology: Typology = units <= 2 ? 'Zweispaenner' : units === 3 ? 'Dreispaenner' : 'Vierspaenner';
  const keyPart = `${typology}|fixedExternal|${units}`;
  const options: ArmOption[] = armIds.map((armId) => ({ armId, typology, cores: [], behind: 'none', side: 'lo', gallery: false, score: 0.7, unitsPerCore: [], keyPart, trace: [] }));
  const drafts: CornerCoreDraft[] = placements.map((pl, i) => ({
    placement: pl,
    units: i === 0 ? units : 0,
    keyPart: `fixedExternal:${i}${pl.position === 'fixed' ? ':eigen' : ''}`,
    trace: [trace('skeleton', 'CORE_POSITION', `${pl.position === 'fixed' ? 'Kern des Keils' : 'Externer Kern im Nachbarstück'} ${ext[i]!.id} (Knotenmodul, Dok. 70): Eingang ${pl.position === 'fixed' ? 'vom Podest' : 'durch die Trennwand'}`, ['A-16', 'A-06'], {})],
  }));
  const sk = buildSkeleton(plate, P, options, joint && owner ? [trace('skeleton', 'JOINT_ROLE', `${joint.id} → ${owner}: Gelenk der Eckwohnung`, ['A-10'], { joint: joint.id, arm: owner })] : [], drafts);
  const extC: CirculationSpace[] = sk.cores.flatMap((k): CirculationSpace[] => (k.landingExt ? [{ id: makeId('circ', 'landing-ext', 'keil', k.id), kind: 'LANDING', rect: { ...k.landingExt }, coreId: k.id }] : []));
  const circ = sk.circulation.map((c) => {
    const i = sk.cores.findIndex((k) => k.id === c.coreId);
    const r = entryOnly.get(i);
    return r && c.kind === 'LANDING' && rectEquals(c.rect, sk.cores[i]!.landing) ? { ...c, rect: r } : c;
  });
  return [{ ...sk, circulation: [...circ, ...extC] }];
}

/** Arm options per arm on plates with several Eckkerne (bounded product) [ANNAHME]. */
const MULTI_CORNER_ARM_OPTIONS = 2;
/** Eckkern skeletons of a multi-corner plate kept at most (job order and budget) [ANNAHME]. */
const MULTI_CORNER_MAX = 24;

/**
 * Nutzer 11.11.2026 (Skizze U-Block): U-, T- und Blockrand-Platten bekommen an jeder rechtwinkligen Innenecke einen
 * Eckkern wie das L (RFC 018 §4, Modus 'base'): Treppe an der Innenecke, Podest zur Außenecke, Eckwohnung dahinter und
 * je eine Wohnung der beiden Arme. Jeder Arm hält an jedem Gelenkende CORNER_RESERVE_MM frei; seine eigenen Kerne
 * (Regelmodule) reihen sich dahinter.
 */
function multiCornerSkeletons(env: ArmEnv): Skeleton[] {
  const { plate, pre, P, input, rejections } = env;
  if (plate.joints.length < 2 || !plate.isRectilinear) return [];
  const js: { j: JointCell; ax: Arm; ay: Arm }[] = [];
  for (const j of plate.joints) {
    if (j.armIds.length !== 2) return []; // T-Knoten mit drei Armen: noch nicht
    const arms = j.armIds.map((id) => plate.arms.find((a) => a.id === id));
    const ax = arms.find((a) => a?.longAxis === 'x');
    const ay = arms.find((a) => a?.longAxis === 'y');
    if (!ax || !ay) return [];
    js.push({ j, ax, ay });
  }
  const perArm: ArmOption[][] = [];
  for (const arm of plate.arms) {
    const r = { ...arm.rect };
    let length = arm.length;
    let endOpen = { ...arm.endOpen };
    for (const { j } of js) {
      if (!j.armIds.includes(arm.id)) continue;
      const e = jointEdge(arm, j);
      const R = CORNER_RESERVE_MM;
      if (arm.longAxis === 'x') {
        if (e.dir === 1) r.x0 += R;
        else r.x1 -= R;
      } else if (e.dir === 1) r.y0 += R;
      else r.y1 -= R;
      length -= R;
      endOpen = e.dir === 1 ? { ...endOpen, lo: false } : { ...endOpen, hi: false };
    }
    const between = js.filter(({ j }) => j.armIds.includes(arm.id)).length >= 2;
    // Skizze U-Block: a short arm between two Eckkerne has no core of its own – its units are entered from the Eckkerne
    const noCore: ArmOption = {
      armId: arm.id, typology: 'Zweispaenner', cores: [], behind: 'splitBoth', side: 'lo', gallery: false, score: 0.6, unitsPerCore: [],
      keyPart: `${arm.id}:zwischen Eckkernen`,
      trace: [trace('skeleton', 'ARM_BETWEEN_CORNERS', `${arm.id}: ohne eigenen Kern, Wohnungen von den Eckkernen beider Enden erschlossen`, ['A-03'], { arm: arm.id })],
    };
    if (length < 2 * MIN_PIECE_MM) {
      if (!between) return [];
      perArm.push([noCore]);
      continue;
    }
    const trimmed: Arm = { ...arm, rect: r, length, endOpen };
    const prods = applicableProductions('Arm', { arm: trimmed, plate, pre, P, mix: input.mix });
    const opts = prods.flatMap((pr) => armOptions(env, trimmed, pr)).filter((o) => !o.gallery && o.typology !== 'Laubengang');
    if (between && arm.length <= 3 * CORNER_RESERVE_MM) opts.unshift(noCore);
    opts.sort((a, b) => b.score - a.score || cmpStr(a.keyPart, b.keyPart));
    const pick: ArmOption[] = [];
    const seen = new Set<string>();
    for (const o of opts) {
      const k = `${o.typology}|${o.cores[0]?.baustein.kind ?? ''}`;
      if (seen.has(k) || pick.length >= MULTI_CORNER_ARM_OPTIONS) continue;
      seen.add(k);
      pick.push(o);
    }
    if (!pick.length) {
      if (!between) return [];
      pick.push(noCore);
    }
    perArm.push(pick);
  }
  const kinds = coreKindsFor(pre, 'Zweispaenner').filter((k) => k === 'stair2' || k === 'stair2+lift');
  const out: Skeleton[] = [];
  for (const kind of kinds) {
    const cb = buildCoreBaustein(kind as CoreKind, P, input.building, input.mode, pre.liftPlanned ?? pre.liftRequired);
    // Eckkern-Entwürfe je Gelenk (Modus 'base', Podest zur Außenecke; Ausrichtung entlang x oder y)
    const perJoint: CornerCoreDraft[][] = [];
    for (const { j, ax, ay } of js) {
      const J = j.rect;
      const K = innerCorner(ax, ay, j);
      const drafts: CornerCoreDraft[] = [];
      for (const facing of ['y', 'x'] as const) {
        const side: 'N' | 'S' | 'E' | 'W' = facing === 'y' ? (K.y === J.y1 ? 'N' : 'S') : K.x === J.x1 ? 'E' : 'W';
        const ex = facing === 'y' ? cb.w : cb.d;
        const ey = facing === 'y' ? cb.d : cb.w;
        const x0 = K.x === J.x1 ? J.x1 - ex : J.x0;
        const y0 = K.y === J.y1 ? J.y1 - ey : J.y0;
        const target = rect(x0, y0, x0 + ex, y0 + ey);
        const across = facing === 'y' ? J.x1 - J.x0 - ex : J.y1 - J.y0 - ey;
        const beyond = facing === 'y' ? J.y1 - J.y0 - ey : J.x1 - J.x0 - ex;
        if (across < MIN_PIECE_MM || beyond < CORNER_UNIT_MIN_DEPTH_MM) {
          rejections.push(rejection('skeleton', `corner|${kind}|${j.id}|${side}`, 'A-10', `Eckkern verworfen: Gelenk ${j.id} zu klein (Streifen ${fmtM(across)}, Eckwohnung ${fmtM(beyond)} tief)`, { measured: toM(Math.min(across, beyond)) }));
          continue;
        }
        // the joint strip beside the core lies along the arm the core faces away from: facing 'y' → strip along x
        // (borders the y-arm's end … ) – keep the facing whose strip goes to an arm with cores of its own, so the units
        // of a short arm between two Eckkerne stay plain through-units (Skizze U-Block)
        const stripArm = facing === 'y' ? ay : ax;
        const stripBetween = js.filter((q) => q.j.armIds.includes(stripArm.id)).length >= 2 && stripArm.length <= 3 * CORNER_RESERVE_MM;
        if (stripBetween) continue;
        const t = coreTransform(cb, target, side);
        const rectL = applyD4Rect(t, rect(0, 0, cb.w, cb.d));
        if (!rectEquals(rectL, target)) throw new RangeError('Eckkern: Kerntransformation inkonsistent');
        drafts.push({
          placement: { armId: null, baustein: cb, transform: t, rect: rectL, landing: applyD4Rect(t, cb.landing), position: 'joint', fixed: false },
          units: 3,
          keyPart: `corner:${j.id}:${kind}@${side}`,
          trace: [trace('skeleton', 'CORNER_CORE', `Eckkern ${kind} im Gelenk ${j.id} an der Innenecke (Treppe zur ${side}-Seite): Eckwohnung und je eine Wohnung beider Arme (U/Blockrand, Nutzer 11.11.2026)`, ['A-10', 'A-03'], { joint: j.id })],
        });
      }
      if (!drafts.length) return out;
      perJoint.push(drafts);
    }
    // Kombinationen: Ausrichtung je Gelenk × Armoptionen (beschränkt)
    let cornerCombos: CornerCoreDraft[][] = [[]];
    for (const d of perJoint) {
      const next: CornerCoreDraft[][] = [];
      for (const c of cornerCombos) for (const x of d) next.push([...c, x]);
      cornerCombos = next.slice(0, 8);
    }
    let armCombos: ArmOption[][] = [[]];
    for (const l of perArm) {
      const next: ArmOption[][] = [];
      for (const c of armCombos) for (const o of l) next.push([...c, o]);
      armCombos = next.slice(0, 8);
    }
    for (const cc of cornerCombos) for (const ac of armCombos) {
      if (out.length >= MULTI_CORNER_MAX) return out;
      out.push(buildSkeleton(plate, P, ac, [], cc));
    }
  }
  return out;
}

function effectiveArmFrame(plate: PlateContext, effId: Id): ArmFrame {
  return effectiveArm(plate, effId).frame;
}

// ---------------------------------------------------------------------------------------------------------------------
// Punkthaus
// ---------------------------------------------------------------------------------------------------------------------

function punkthausSkeletons(plate: PlateContext, pre: PrecheckResult, P: ProfileView, input: GenInput, rejections: Rejection[]): Skeleton[] {
  const prod = applicableProductions('Point', { plate, pre, P, mix: input.mix })[0];
  if (!prod) return [];
  const allowed = typologyRestriction(input);
  if (allowed && !allowed.includes('Punkthaus')) return [];
  const box = polygonBBox(plate.innerLocal);
  const cb = buildCoreBaustein('stairPunkthaus', P, input.building, input.mode, pre.liftPlanned ?? pre.liftRequired);
  const cx = roundTo((box.x0 + box.x1) / 2, GRID_MM);
  const cy = roundTo((box.y0 + box.y1) / 2, GRID_MM);
  const lcx = Math.round((cb.landing.x0 + cb.landing.x1) / 2);
  const lcy = Math.round((cb.landing.y0 + cb.landing.y1) / 2);
  const out: Skeleton[] = [];
  for (const orient of ['y', 'x'] as const) {
    const t: Transform2 = orient === 'y' ? { d4: 0, tx: cx - lcx, ty: cy - lcy } : { d4: 1, tx: cx + lcy, ty: cy - lcx };
    const r = applyD4Rect(t, rect(0, 0, cb.w, cb.d));
    const margin = Math.min(r.x0 - box.x0, box.x1 - r.x1, r.y0 - box.y0, box.y1 - r.y1);
    const key = `Punkthaus|centre@${orient}|stairPunkthaus|none`;
    if (margin < 2500) {
      rejections.push(rejection('skeleton', key, 'A-06', `Punkthaus verworfen: Zentralkern lässt nur ${fmtM(margin)} bis zur Fassade`, { measured: toM(margin), required: 2.5 }));
      continue;
    }
    const id = 'core:0';
    const landing = applyD4Rect(t, cb.landing);
    const core: CorePlacement = { id, armId: null, baustein: cb, transform: t, rect: r, landing, position: 'centre', fixed: false };
    const circulation: CirculationSpace[] = [{ id: makeId('circ', 'landing', 0), kind: 'LANDING', rect: landing, coreId: id }];
    const meanTarget = mixMeanTarget(P, input.mix);
    const mean = ((areaMm2(box) - cb.w * cb.d) / 1e6) * PRECHECK_KNET.Punkthaus / 4;
    const score = 0.65 + 0.2 * (1 - Math.min(1, Math.abs(mean - meanTarget) / meanTarget)) - (orient === 'x' ? 0.005 : 0);
    out.push({
      id: makeId('sk', hashHex(key)),
      key,
      typologyByArm: { point: 'Punkthaus' },
      cores: [core],
      circulation,
      behindCore: { [id]: 'none' },
      floorGraphTemplate: floorTemplate('Punkthaus', [core], [4], () => 'Punkthaus'),
      upperBound: roundScore(Math.min(1, score)),
      trace: [
        trace('skeleton', 'TYPOLOGY_POINT', prod.why_de, prod.refs, { aspect: Math.round(((box.x1 - box.x0) / (box.y1 - box.y0)) * 100) / 100 }),
        trace('skeleton', 'CORE_POSITION', `Zentralkern (${cb.kind}${cb.lift ? ' mit Aufzug' : ''}) im Schwerpunkt, Ausrichtung ${orient}`, ['A-06', 'A-17'], { orient }),
      ],
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// public
// ---------------------------------------------------------------------------------------------------------------------

/** Joint ownership options: adjacent arms whose union with the joint is a rectangle. */
function jointOwners(plate: PlateContext, j: JointCell): Id[] {
  return j.armIds
    .filter((id, i, a) => id && a.indexOf(id) === i)
    .filter((id) => {
      const arm = plate.arms.find((a) => a.id === id);
      if (!arm) return false;
      const bb = bboxOf([arm.rect, j.rect]);
      return areaMm2(bb) === areaMm2(arm.rect) + areaMm2(j.rect);
    })
    .sort(cmpStr);
}

/** Middle units of 6,5–7,125 m fill [s, e]: inner walls on the absolute 125-mm grid (as layout.gridRange), s/e as given. */
function fillsWithMids(s: Mm, e: Mm, with3 = false): boolean {
  if (Math.abs(e - s) < 1) return true;
  let front = new Set<Mm>([s]);
  for (let n = 0; n < 8 && front.size; n++) {
    const next = new Set<Mm>();
    for (const x of front) {
      const ranges: [Mm, Mm][] = with3 ? [[LG_DEEP_MID_MIN_MM, LG_DEEP_MID_MAX_MM], [LG_DEEP_MID3_MIN_MM, LG_DEEP_MID3_MAX_MM]] : [[LG_DEEP_MID_MIN_MM, LG_DEEP_MID_MAX_MM]];
      for (const [r0, r1] of ranges) {
        if (e - x >= r0 && e - x <= r1) return true;
        for (let w = Math.ceil((x + r0) / 125) * 125; w <= x + r1 && w <= e - LG_DEEP_MID_MIN_MM; w += 125) next.add(w);
      }
    }
    front = next;
  }
  return false;
}

/**
 * RFC 024 § 6 Nr. 3: start of a core inside the band so that the unit around it (core + day column 3,5–4,75 m on one side)
 * and whole 2-Zi middle units fill the rest up to the end units (gable column + 6,5–7,125 m body); nearest to the centre.
 */
function innerCoreStart(u0: Mm, u1: Mm, w: Mm, gableLo: Mm | null, gableHi: Mm | null, with3 = false, sides: readonly Mm[] = LG_CORE_DAY_COL_MM): Mm | null {
  const loStarts = gableLo === null ? [u0] : LG_END_BODY_MM.map((b) => u0 + gableLo + b);
  const hiEnds = gableHi === null ? [u1] : LG_END_BODY_MM.map((b) => u1 - gableHi - b);
  const mid = (u0 + u1 - w) / 2;
  let best: Mm | null = null;
  for (let a = Math.ceil((u0 + 3000) / 125) * 125; a + w <= u1 - 3000; a += 125) {
    const ok = sides.some((wd) => [true, false].some((left) =>
      loStarts.some((s0) => fillsWithMids(s0, a - (left ? wd : 0), with3)) && hiEnds.some((e1) => fillsWithMids(a + w + (left ? 0 : wd), e1, with3))));
    if (ok && (best === null || Math.abs(a - mid) < Math.abs(best - mid))) best = a;
  }
  return best;
}

/** S3: enumerate skeletons, sorted by upperBound desc, key asc; ≤ budget.maxSkeletons. */
/**
 * Dok. 78 G3: im Hochhaus mit gebautem Weg (precheck.hochhaus.built) nur Skelette, deren Kerne Hochhauskerne sind – die Kerne
 * der Gebäude unter der Grenze (Treppenraum mit Fenster, ein Aufzug) sind dort unzulässig (HH-VORRAUM, HH-FWA, HH-AUFZUG-2).
 */
export function enumerateSkeletons(plate: PlateContext, pre: PrecheckResult, P: ProfileView, input: GenInput, budget: GenBudget): { skeletons: Skeleton[]; rejections: Rejection[] } {
  const r = sameCoreLayout(plate, enumerateSkeletonsAll(plate, pre, P, input, budget));
  if (!pre.hochhaus?.built) return r;
  const ok = r.skeletons.filter((s) => s.cores.length > 0 && s.cores.every((c) => !!c.baustein.hochhaus || c.baustein.kind === 'stairOutside' || c.baustein.kind === 'stairOutside1'));
  for (const s of r.skeletons) {
    if (!ok.includes(s)) r.rejections.push(rejection('skeleton', s.key, 'HH-VORRAUM', `Hochhaus: Skelett mit ${[...new Set(s.cores.map((c) => c.baustein.kind))].join(', ')} verworfen – im Hochhaus nur Kerne mit Sicherheitstreppenraum, Vorraum und Feuerwehraufzug (Dok. 78)`));
  }
  return { skeletons: ok, rejections: r.rejections };
}

/** Abstand (mm), bis zu dem Treppe bzw. Aufzug eines Kerns als „an derselben Stelle“ gelten */
const CORE_LAYOUT_TOL = 300;

/**
 * Kerne wie im Geschoss darunter (GenInput.fixedCoreLayouts, Nutzer 13.12.2026: „Treppen und Aufzug (generell Kerne) sollten in allen
 * Geschossen immer gleich sein!“): Gibt es Skelette, deren Kerne Treppe und Aufzug dort haben, wo sie darunter liegen, bleiben nur
 * diese – das gespiegelte Gegenstück desselben Kerns fällt weg. Sonst bleibt die Liste, wie sie ist.
 */
export function sameCoreLayout(plate: PlateContext, r: { skeletons: Skeleton[]; rejections: Rejection[] }): { skeletons: Skeleton[]; rejections: Rejection[] } {
  const hints = plate.fixedCoreLayoutsLocal ?? [];
  if (!hints.length || r.skeletons.length < 2) return r;
  const mid = (q: Rect) => ({ x: (q.x0 + q.x1) / 2, y: (q.y0 + q.y1) / 2 });
  const near = (a: Rect, b: Rect) => { const p = mid(a), q = mid(b); return Math.hypot(p.x - q.x, p.y - q.y) <= CORE_LAYOUT_TOL; };
  const inside = (q: Rect, R: Rect) => { const p = mid(q); return p.x >= R.x0 && p.x <= R.x1 && p.y >= R.y0 && p.y <= R.y1; };
  const fits = (s: Skeleton) => s.cores.every((c) => {
    const h = hints.find((x) => inside(x.stair, c.rect));
    if (!h) return true;
    if (!near(applyD4Rect(c.transform, c.baustein.stair), h.stair)) return false;
    if (h.lift && c.baustein.lift && !near(applyD4Rect(c.transform, c.baustein.lift), h.lift)) return false;
    return true;
  });
  const ok = r.skeletons.filter(fits);
  if (!ok.length || ok.length === r.skeletons.length) return r;
  for (const s of r.skeletons) if (!ok.includes(s)) r.rejections.push(rejection('skeleton', s.key, 'KERN-GLEICH', 'Kern anders als im Geschoss darunter (Treppe/Aufzug gespiegelt) – verworfen, weil ein Skelett mit gleichem Kern vorliegt'));
  return { skeletons: ok, rejections: r.rejections };
}

function enumerateSkeletonsAll(plate: PlateContext, pre: PrecheckResult, P: ProfileView, input: GenInput, budget: GenBudget): { skeletons: Skeleton[]; rejections: Rejection[] } {
  const rejections: Rejection[] = [];
  if (!pre.ok) {
    rejections.push(rejection('skeleton', 'precheck', pre.fatal[0]?.ruleId ?? 'PRECHECK', 'Vorprüfung nicht bestanden – keine Skelette erzeugt'));
    return { skeletons: [], rejections };
  }
  // Eckabschnitt der Teilung (v2): genau ein Skelett mit dem festen Kern im Gelenk, unverändert (keine A-16-Verlegung)
  const fixedJoint = fixedJointCoreSkeleton({ plate, pre, P, input, rejections });
  if (fixedJoint) return { skeletons: [fixedJoint], rejections };
  // Knotenmodul (Dok. 70): Stück ohne eigenen Kern, erschlossen vom Kern im Nachbarstück durch die Trennwand
  const fixedExternal = fixedExternalCoreSkeletons({ plate, pre, P, input, rejections });
  if (fixedExternal.length || plate.fixedCoresLocal.some((c) => c.external)) return { skeletons: fixedExternal, rejections };
  // Punkthaus der Teilung (v2): fester Kern im Inneren, unverändert (nie an die Fassade verlegt)
  const fixedInner = fixedInnerCoreSkeletons({ plate, pre, P, input, rejections });
  if (fixedInner.length) return { skeletons: fixedInner, rejections };
  let all: Skeleton[] = [];
  if (plate.shapeClass === 'point') {
    all = punkthausSkeletons(plate, pre, P, input, rejections);
  } else {
    const half = wallHalfOf(P);
    // joint ownership assignments (cartesian, ≤ 4)
    let assignments: Record<Id, Id>[] = [{}];
    for (const j of plate.joints) {
      const owners = jointOwners(plate, j);
      if (!owners.length) {
        rejections.push(rejection('skeleton', j.id, 'A-10', `Gelenk ${j.id} lässt sich keinem Arm zuordnen (Plattenform) – Bereich bleibt unbelegt`));
        assignments = [];
        break;
      }
      const next: Record<Id, Id>[] = [];
      for (const a of assignments) for (const o of owners) next.push({ ...a, [j.id]: o });
      assignments = next.slice(0, 4);
    }
    const env: ArmEnv = { plate, pre, P, input, rejections };
    const optionCache = new Map<Id, ArmOption[]>();
    for (const asg of assignments) {
      const jointTrace: TraceStep[] = [];
      const effArms: Arm[] = [];
      for (const arm of plate.arms) {
        const js = plate.joints.filter((j) => asg[j.id] === arm.id);
        const eff = effectiveArmObj(plate, arm, js, half);
        effArms.push(eff);
        for (const j of js) {
          const prod = applicableProductions('Joint', { joint: j, plate, pre, P, mix: input.mix })[0];
          jointTrace.push(trace('skeleton', 'JOINT_ROLE', `${j.id} → Ende von ${arm.id}: ${prod?.why_de ?? 'Gelenk wird Teil des Armendes'}`, prod?.refs ?? ['A-10'], { joint: j.id, arm: arm.id }));
        }
      }
      const perArm: ArmOption[][] = [];
      let dead = false;
      for (const eff of effArms) {
        let opts = optionCache.get(eff.id);
        if (!opts) {
          const prods = applicableProductions('Arm', { arm: eff, plate, pre, P, mix: input.mix });
          opts = prods.flatMap((p) => armOptions(env, eff, p));
          opts.sort((a, b) => b.score - a.score || cmpStr(a.keyPart, b.keyPart));
          optionCache.set(eff.id, opts);
        }
        if (!opts.length) {
          rejections.push(rejection('skeleton', eff.id, 'A-14', `Keine Erschließung für ${eff.id} (Tiefe ${fmtM(eff.depth)}) gefunden`, { measured: toM(eff.depth) }));
          dead = true;
          break;
        }
        perArm.push(opts);
      }
      if (dead) continue;
      // per arm keep the best options of each typology plus the overall best (bounded product)
      const M = Math.max(2, Math.ceil(budget.maxSkeletons / Math.max(1, perArm.length)) + 2);
      const lists = perArm.map((opts) => {
        if (perArm.length === 1) return opts;
        const pick: ArmOption[] = [];
        const seenT = new Set<Typology>();
        for (const o of opts) if (!seenT.has(o.typology)) {
          seenT.add(o.typology);
          pick.push(o);
        }
        for (const o of opts) if (pick.length < M && !pick.includes(o)) pick.push(o);
        return pick;
      });
      let combos: ArmOption[][] = [[]];
      for (const l of lists) {
        const next: ArmOption[][] = [];
        for (const c of combos) for (const o of l) next.push([...c, o]);
        combos = next.slice(0, 256);
      }
      for (const c of combos) all.push(buildSkeleton(plate, P, c, jointTrace));
    }
  }
  if (plate.shapeClass !== 'point' && plate.joints.length === 1) {
    all.push(...cornerCoreSkeletons({ plate, pre, P, input, rejections }));
  }
  if (plate.shapeClass !== 'point' && plate.joints.length >= 2) {
    all.push(...multiCornerSkeletons({ plate, pre, P, input, rejections }));
  }
  // dedupe by key (keep higher bound)
  const byKey = new Map<string, Skeleton>();
  for (const s of all) {
    const cur = byKey.get(s.key);
    if (!cur || s.upperBound > cur.upperBound) byKey.set(s.key, s);
  }
  const sorted = [...byKey.values()].sort((a, b) => b.upperBound - a.upperBound || cmpStr(a.key, b.key));
  // diversity: first the best skeleton of every typology combination, then by bound
  // RFC 018 §2: the core kind is part of the group – every lift position keeps its best skeleton in the budget (an extra
  // core kind otherwise pushed the solvable skeleton of another kind out, G4-SN with 'stair2+liftBehind', 02.11.2026)
  const groupOf = (s: Skeleton) => Object.keys(s.typologyByArm).sort(cmpStr).map((k) => `${s.typologyByArm[k]}×${s.cores.filter((c) => c.armId === k).length}×${[...new Set(s.cores.filter((c) => c.armId === k).map((c) => c.baustein.kind))].sort(cmpStr).join('/')}`).join('+')
    // RFC 024 § 6: the core position of the deep Laubengang (tower in front, inside the band, at the ends) is a group of its own
    + (s.key.includes('|innen-b') ? '|innen-b' : s.key.includes('|innen') ? '|innen' : s.key.includes('|Enden-Kerne') ? '|enden' : '');
  const chosen: Skeleton[] = [];
  const seen = new Set<string>();
  // RFC 018 §4: the Vierspänner groups come after the established typologies – on an L their many combinations
  // crowded the only solvable skeletons out of the budget (G4, measured)
  const isZ4 = (s: Skeleton) => Object.values(s.typologyByArm).includes('Vierspaenner');
  // RFC 018 §4 Schritt 2: the best Eckkern skeleton of each core orientation is kept on top of the budget (their arm
  // bounds run lower – the reserve at the joint – so they never reached it, G4; displacing others cost G4 its best plan)
  const cornerSide = (s: Skeleton) => (s.key.startsWith('corner:') ? `${s.key.slice(0, s.key.indexOf(' '))}${'|LG'.repeat(s.key.split('ab Eckkern').length - 1)}${(/\|Ende [0-9,]+ m/.exec(s.key) ?? [''])[0]}` : null);
  const cornerSeen = new Set<string>();
  const extra: Skeleton[] = [];
  for (const s of sorted) {
    const cs = cornerSide(s);
    if (!cs || cornerSeen.has(cs)) continue;
    cornerSeen.add(cs);
    extra.push(s);
  }
  for (const pass of [false, true]) {
    for (const s of sorted) {
      if (isZ4(s) !== pass) continue;
      const g = groupOf(s);
      if (seen.has(g)) continue;
      seen.add(g);
      if (chosen.length < budget.maxSkeletons && !chosen.includes(s)) chosen.push(s);
    }
  }
  // then per core count / typology round robin by bound
  for (const s of sorted) {
    if (chosen.length >= budget.maxSkeletons) break;
    if (!chosen.includes(s)) chosen.push(s);
  }
  // at most CORNER_EXTRA_MAX corner skeletons on top of the budget (the many orientation × gallery × end-width keys pushed
  // the regular jobs behind the time brake, G4 03.11.2026)
  for (const s of extra.slice(0, CORNER_EXTRA_MAX)) if (!chosen.includes(s)) chosen.push(s);
  for (const s of sorted) {
    if (!chosen.includes(s)) rejections.push(rejection('skeleton', s.key, 'BUDGET', 'Skelett wegen Budget (maxSkeletons) nicht weiter verfolgt', { measured: s.upperBound }));
  }
  chosen.sort((a, b) => b.upperBound - a.upperBound || cmpStr(a.key, b.key));
  // Eckkern mit Laubengängen auf Wunsch (GenInput.accessPreference): nur die Skelette „Laubengang ab Eckkern“ – zwei Laubengänge (mit
  // Außentreppe), sonst einer; sie lagen sonst wegen ihrer niedrigeren Schranke außerhalb des Budgets (Prüfung 29.11.2026, L 30 × 11 m)
  if (input.accessPreference === 'eckkernLaubengang') {
    const lgCount = (s: Skeleton) => s.key.split('ab Eckkern').length - 1;
    // verkürzte Galerien zuerst (letzte Wohnung über die volle Tiefe, Nutzer 29.11.2026), dann nach Schranke; dazu die durchgehende
    // Fassung als Rückfall (die Auswahl in finalizeResult nimmt die verkürzte, wenn sie regelkonform plant)
    const endsOf = (s: Skeleton) => s.key.split('|Ende').length - 1;
    const twoAll = sorted.filter((s) => lgCount(s) >= 2);
    const twoEnd = [...twoAll].filter((s) => endsOf(s) > 0).sort((x, y) => endsOf(y) - endsOf(x) || y.upperBound - x.upperBound);
    const two = [...twoEnd.slice(0, ECKKERN_LG_SKELETONS), ...twoAll.filter((s) => endsOf(s) === 0).slice(0, ECKKERN_LG_SKELETONS)];
    // ein Laubengang (der andere Arm als Spänner) nur, wo zwei nicht gehen (Rettungsweg, Wohnseite nach Norden, Außentreppe)
    const pick = two.length ? two : sorted.filter((s) => lgCount(s) === 1).slice(0, ECKKERN_LG_SKELETONS);
    if (pick.length) {
      for (const s of sorted) if (!pick.includes(s)) rejections.push(rejection('skeleton', s.key, 'ACCESS-PREF', 'Skelett ohne Laubengang ab Eckkern (Erschließung Eckkern mit Laubengängen gewählt) nicht verfolgt'));
      return { skeletons: pick, rejections };
    }
    rejections.push(rejection('skeleton', 'accessPreference', 'ACCESS-PREF', 'Eckkern mit Laubengängen: kein passendes Skelett (Gelenk, Tiefe, Rettungsweg 35 m oder Wohnseite nach Norden) – geplant wie ohne Wunsch'));
  }
  return { skeletons: chosen, rejections };
}

/**
 * Dok. 63: Giebelspänner aus einer verankerten Mittelgang-Teilung – Zahl der einseitigen Flurwohnungen (Felder − 4: zwei neben dem
 * Kern, zwei an den Enden) und die Flurenden an den Trennwänden der beiden Endwohnungen (Feldgrenzen entlang des Arms, nächste zu
 * jedem Ende). Der Flur des Gerüsts endet so dort, wo die Teilung ihn enden lässt (sonst trügen die Felder das Gerüst nicht).
 */
function anchoredGiebel(div: NonNullable<GenInput['anchoredDivision']>, plate: PlateContext, f: ArmFrame): { m: number; north: number; gEnds: [Mm, Mm][] } | null {
  // Felder neben dem Kern und an den Enden: je Ende zwei (Nord- und Endwohnung) oder eine durchgesteckte Eckwohnung aus zwei Kacheln
  const merged = div.fields.filter((fd) => (fd.rects?.length ?? 1) === 2).length;
  const m = div.fields.length + merged - 4;
  if (m < 1) return null;
  const L = f.u1 - f.u0;
  const us = div.fields.flatMap((fd) => (fd.rects?.length ? fd.rects : [fd.rect]).map((p) => polygonBBox(toLocal(p, plate.frameRotationDeg, plate.frameOrigin))))
    .flatMap((b) => (f.axis === 'x' ? [b.x0, b.x1] : [b.y0, b.y1]));
  const inner = us.filter((u) => u > f.u0 + MIN_PIECE_MM && u < f.u1 - MIN_PIECE_MM);
  if (!inner.length) return null;
  const lo = Math.min(...inner) - f.u0;
  const hi = f.u1 - Math.max(...inner);
  const g = Math.round(Math.min(lo, hi) / GRID_MM) * GRID_MM;
  const g2 = Math.round(Math.max(lo, hi) / GRID_MM) * GRID_MM;
  // Weg C (Dok. 81 Phase G): einseitige Wohnungen im Nordband zwischen den beiden Kernen – Felder neben den Kernen (gleiches Tiefenband)
  let north = 0;
  const fc = plate.fixedCoresLocal.map((c) => rectInArm(f, c.rect)).sort((x, y) => x.u0 - y.u0);
  if (fc.length === 2) {
    const [c1, c2] = fc as [ReturnType<typeof rectInArm>, ReturnType<typeof rectInArm>];
    north = div.fields.filter((fd) => !(fd.rects?.length && fd.rects.length > 1)).map((fd) => rectInArm(f, polygonBBox(toLocal(fd.rects?.[0] ?? fd.rect, plate.frameRotationDeg, plate.frameOrigin))))
      .filter((b) => b.v0 < c1.v1 - 1000 && b.v1 > c1.v0 + 1000 && b.u0 >= c1.u1 - 500 && b.u1 <= c2.u0 + 500).length;
  }
  // Flurenden aus den Flurflächen der Teilung (Nutzer 18.12.2026: an einem Giebel läuft der Flur bis zur Fassade, Abstand 0)
  const cs = (div.corridors ?? []).map((p) => rectInArm(f, polygonBBox(toLocal(p, plate.frameRotationDeg, plate.frameOrigin))))
    .filter((c) => c.u1 - c.u0 > 2 * MIN_PIECE_MM);
  if (cs.length) {
    const snap = (d: number) => (d < MIN_PIECE_MM ? 0 : Math.round(d / GRID_MM) * GRID_MM);
    const gl = snap(Math.min(...cs.map((c) => c.u0)) - f.u0);
    const gh = snap(f.u1 - Math.max(...cs.map((c) => c.u1)));
    // Flurwohnungen: Felder jenseits des Flurs (Seite ohne Kern) ohne die beiden an den Enden – das Nordband kann mehrere Felder je
    // Seite haben (Giebelwohnung und Wohnung am Kern), die Zahl der Felder sagt dann nichts über die Flurwohnungen
    const cv = (Math.min(...cs.map((c) => c.v0)) + Math.max(...cs.map((c) => c.v1))) / 2;
    const coreV = fc.length ? (fc[0]!.v0 + fc[0]!.v1) / 2 : null;
    const south = coreV === null ? -1 : div.fields.filter((fd) => (fd.rects?.length ? fd.rects : [fd.rect]).some((p) => {
      const b = rectInArm(f, polygonBBox(toLocal(p, plate.frameRotationDeg, plate.frameOrigin)));
      return Math.sign((b.v0 + b.v1) / 2 - cv) === -Math.sign(coreV - cv);
    })).length;
    const mS = south >= 3 ? south - 2 : m - north;
    if (gl < L / 2 && gh < L / 2) return { m: mS, north, gEnds: [[gl, gh]] };
  }
  return { m: m - north, north, gEnds: [...new Set([g, g2])].filter((x) => x > 0 && x < L / 2).map((x) => [x, x] as [Mm, Mm]) };
}
