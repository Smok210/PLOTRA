/**
 * S3 – Kern-Bausteine (architektur-generator §4.4). All dimensions come from the profile:
 * law.stair.minFlightWidth (§ 34 SächsBO / Art. 32 BayBO), law.stair.geometry (DIN 18065), law.landingBeforeDoor
 * (SN § 34 Abs. 7), law.elevator.car (§ 39 Abs. 5 SächsBO / Art. 37 Abs. 5 BayBO), design.core, design.gallery.
 *
 * Core frame: origin bottom-left, facade side = S (y = 0). `d` is the full footprint depth INCLUDING the landing
 * (as in test/fixtures/builders makeSkeletonZ2; model.ts' comment "excl. landing" predates the fixture).
 * Every dimension is rounded up to the 125 mm grid.
 */
import {
  GRID_MM,
  type BuildingParams, type CoreBaustein, type CoreKind, type HochhausCoreParts, type Mm, type Mode, type PrecheckResult, type ProfileView, type Typology,
} from '@/model';
import { ceilTo, liftIsRequired, makeId, mm } from '@/core';
import { rect } from '@/geom';
import { entryMin, galleryWidth } from './util';
import { k1Gang, k1Mittel, k2Flach, k2Tief, k3Gang, k3Schere, k3Treppe } from './hochhausCore';

const up = (x: Mm): Mm => ceilTo(x, GRID_MM);

interface StairDims {
  flightWidth: Mm;
  risers: number;
  tread: Mm;
  run: Mm;
  stairW: Mm;
  stairD: Mm;
  coreWall: Mm;
  eye: Mm;
}

function typicalStep(P: ProfileView): [number, number] {
  const b = P.tryGet('design.typologies')?.['building'] as { stair?: { typical?: [number, number] } } | undefined;
  return b?.stair?.typical ?? [0.175, 0.28];
}

/** Stair geometry: risers ≤ max riser, 2s + a within the step formula (DIN 18065 via law.stair.geometry). */
export function stairDims(P: ProfileView, storeyHeight: Mm): StairDims {
  const fw = P.mm('law.stair.minFlightWidth');
  const g = P.get('law.stair.geometry');
  const [sTyp, aTyp] = typicalStep(P);
  const riserTarget = Math.min(mm(sTyp), mm(g.riser[1]));
  const risers = Math.max(6, Math.ceil(storeyHeight / riserTarget));
  const s = storeyHeight / risers;
  let tread = Math.max(mm(aTyp), mm(g.tread[0]));
  const [f0, f1] = g.stepFormula2sPlusA;
  const lo = mm(f0) - 2 * s;
  const hi = mm(f1) - 2 * s;
  if (tread < lo) tread = Math.ceil(lo);
  if (tread > hi) tread = Math.max(mm(g.tread[0]), Math.floor(hi));
  const run = (Math.ceil(risers / 2) - 1) * tread; // zweiläufig: flight with ceil(n/2) risers has ceil(n/2)-1 treads
  const core = P.get('design.core');
  const coreWall = mm(core.coreWall);
  const eye = mm(core.stairEye);
  return {
    flightWidth: fw,
    risers,
    tread,
    run,
    stairW: up(2 * fw + eye + 2 * coreWall),
    stairD: up(coreWall + run + fw), // flights + intermediate landing (Zwischenpodest = flight width) + outer wall
    coreWall,
    eye,
  };
}

/** Landing depth in front of the unit doors (SN § 34 Abs. 7; BF 1,50; at least door + 2 reveals). */
export function landingDepth(P: ProfileView, mode: Mode, fw: Mm, withLift: boolean): Mm {
  const lb = P.tryGet('law.landingBeforeDoor');
  const bld = P.tryGet('design.typologies')?.['building'] as { landingFreeArea?: [number, number] } | undefined;
  const free = mm(bld?.landingFreeArea?.[1] ?? 1.5);
  let d = fw;
  if (mode !== 'standard' || lb?.required) d = Math.max(d, free);
  if (withLift) {
    const car = P.tryGet('law.elevator.car');
    d = Math.max(d, mm(car?.frontAreaDIN18040?.[1] ?? 1.5));
  }
  return up(Math.max(d, entryMin(P)));
}

function liftShaft(P: ProfileView): { w: Mm; d: Mm; car: [Mm, Mm] } {
  const car = P.get('law.elevator.car').stretcher;
  const shaft = P.get('design.core').liftShaft;
  const w = up(Math.max(mm(shaft[0]), mm(car[0]) + 500));
  const d = up(Math.max(mm(shaft[1]), mm(car[1]) + 550));
  return { w, d, car: [mm(car[0]), mm(car[1])] };
}

/**
 * Querliegender Kern (Büro-Vorgabe 12.11.2026, 42_kern_quer_vorgabe.png): Aufzug neben der zweiläufigen Treppe, Podest
 * über die ganze Breite. Maße der Zeichnung in mm; alles Weitere (Laufbreite mindestens nach Bauordnung, Steigungen,
 * Wandstärke, Treppenauge) kommt wie bei den anderen Kernarten aus dem Profil. Gemeinsamer Kern von Baukörper-Engine
 * und Grundrissgenerator (Dok. 41, Schritt 1c). Aufzugsgröße nach Baurecht: siehe querLift.
 */
export const CORE_QUER = {
  /** Laufbreite der Treppe */
  flightWidth: 1200,
  /** Aufzugsschacht innen, Aufzug für Krankentragen (Kabine 1,10 × 2,10 m): Breite (an der Fassade) × Tiefe */
  liftInner: [1700, 2600] as const,
  /** Aufzugsschacht innen, barrierefreier Aufzug (Kabine 1,10 × 1,40 m) – wo das Baurecht keinen Aufzug fordert */
  liftInnerSmall: [1700, 1900] as const,
  /** Installationsschacht hinter dem Aufzug, Tiefe innen (Zeichnung 0,62 m, auf das Raster gerundet) */
  installShaft: 625,
  /** freie Podesttiefe vor Aufzug und Treppe (Querkern; Nutzer 13.11.2026: 1,50 m = DIN-18040-Bewegungsfläche, vorher 1,75 m) */
  landingClear: 1500,
  /**
   * freie Podesttiefe des Längskerns: bleibt 1,75 m wie in 42_kern_laengs_zweispaenner.png – Wohnungstüren links und rechts,
   * Aufzugstür gegenüber der Treppe; mit 1,50 m plante das 2-Zi-L-Feld daneben nicht mehr (Benchmark riegel, 13.11.2026)
   */
  landingClearLaengs: 1750,
  /** Eckkern: Breite der Treppenzone innen (dreiläufige Treppe, 42_kern_eck_fuenfspaenner.png) */
  eckStairZone: 4300,
  /** Längskern: Installationsschacht neben dem Aufzug, Breite innen (Zeichnung 0,65 m: Rest der Kernbreite) */
} as const;

/**
 * Aufzug der Büro-Kerne (Quer, Längs, Eck): Krankentragen-Maß nur, wo das Baurecht einen Aufzug fordert
 * (law.elevator.requiredAbove) und das Profil dafür das Krankentragen-Maß verlangt; sonst der barrierefreie Aufzug.
 */
/** Fahrkorb für Rollstühle: Landesmaß, sonst Typ 2 nach DIN EN 81-70 (1,10 × 1,40 m), den DIN 18040-2 4.3.5 verlangt (HE: HBO ohne Maß) */
const WHEELCHAIR_CAR_TYPE2: readonly [number, number] = [1.1, 1.4];
const wheelchairCar = (car: { wheelchair?: readonly [number, number] | null }): readonly [number, number] => car.wheelchair ?? WHEELCHAIR_CAR_TYPE2;

export function querLift(P: ProfileView, b: BuildingParams): { inner: readonly [Mm, Mm]; car: [Mm, Mm]; stretcher: boolean } {
  const car = P.get('law.elevator.car');
  const stretcher = liftRequiredFor(P, b) && car.mandatoryLiftUsesStretcherSize !== false;
  const c = stretcher ? car.stretcher : wheelchairCar(car);
  return { inner: stretcher ? CORE_QUER.liftInner : CORE_QUER.liftInnerSmall, car: [mm(c[0]), mm(c[1])], stretcher };
}

/** Top floor FFL (m) per BuildingParams default (storeys − 1) · storeyHeight. */
export function topFloorFFL(b: BuildingParams): Mm {
  return b.topFloorFFL ?? (b.storeys - 1) * b.storeyHeight;
}

export function liftRequiredFor(P: ProfileView, b: BuildingParams): boolean {
  return liftIsRequired(P, b.storeys, topFloorFFL(b));
}

/**
 * RFC 017 (E3): cores get a lift if the law requires one or the office option „Aufzug ab n Geschossen“ applies
 * (storeys ≥ n). The statutory trigger alone stays liftRequiredFor (law checks, BY one-third rule).
 */
export function liftPlannedFor(P: ProfileView, b: BuildingParams, liftFromStoreys: number | null): boolean {
  return liftRequiredFor(P, b) || (liftFromStoreys !== null && b.storeys >= liftFromStoreys);
}

/** S3: parametric core building block. `liftPlanned` (precheck) decides the lift of Laubengang/Punkthaus cores. */
export function buildCoreBaustein(kind: CoreKind, P: ProfileView, b: BuildingParams, mode: Mode, liftPlanned = liftRequiredFor(P, b)): CoreBaustein {
  const st = stairDims(P, b.storeyHeight);
  if (kind === 'stairHH-flach' || kind === 'stairHH-tief' || kind === 'stairHH-A' || kind === 'stairHH-AM' || kind === 'stairHH-C' || kind === 'stairHH-CT' || kind === 'stairHH-CG' || kind === 'stairHH-CS') return buildHochhausCore(kind, P, st, mode);
  const fw = st.flightWidth;
  const needLift = kind === 'liftOutside' || kind === 'stair2+lift' || kind === 'stair2+liftInEye' || kind === 'stair2+liftOpposite' || kind === 'stairQuer+lift' || kind === 'stairLaengs+lift' || kind === 'stairEck+lift' || kind === 'stairLaubengang+liftOutside' || kind === 'stairLaubengang+lift' || ((kind === 'stairLaubengang' || kind === 'stairPunkthaus' || kind === 'stairOutside1') && liftPlanned);
  const lift = needLift ? liftShaft(P) : null;
  let w: Mm;
  let d: Mm;
  let stair = rect(0, 0, st.stairW, st.stairD);
  let liftR: ReturnType<typeof rect> | undefined;
  let landing: ReturnType<typeof rect>;
  let landingExt: ReturnType<typeof rect> | undefined;
  let quer: { flightWidth: Mm; shafts: ReturnType<typeof rect>[]; car: [Mm, Mm] } | undefined;
  // Installationsschacht in der Restfläche neben der Treppe (stair2+lift, Treppe tiefer als der Aufzug)
  const restShafts: ReturnType<typeof rect>[] = [];
  switch (kind) {
    case 'stair2': {
      const ld = landingDepth(P, mode, fw, false);
      w = st.stairW;
      d = st.stairD + ld;
      landing = rect(0, st.stairD, w, d);
      break;
    }
    case 'stair2+lift': {
      const l = lift as NonNullable<typeof lift>;
      const ld = landingDepth(P, mode, fw, true);
      const d0 = Math.max(st.stairD, l.d);
      w = st.stairW + l.w;
      d = d0 + ld;
      stair = rect(0, d0 - st.stairD, st.stairW, d0);
      liftR = rect(st.stairW, d0 - l.d, w, d0);
      landing = rect(0, d0, w, d);
      // Nutzer 28.11.2026 (Leipziger 1): die Restfläche hinter dem Aufzug ist der Installationsschacht des Kerns – vorher
      // nicht modelliert und im Plan eine leere Fläche ohne Wand
      if (st.stairD > l.d) restShafts.push(rect(st.stairW, 0, w, d0 - l.d));
      break;
    }
    case 'stair2+liftInEye': {
      const l = lift as NonNullable<typeof lift>;
      const ld = landingDepth(P, mode, fw, true);
      w = up(2 * fw + l.w + 2 * st.coreWall);
      // Der Aufzug steht im Auge zwischen den Läufen, das Zwischenpodest läuft an der Rückwand hinter ihm durch: Rückwand +
      // Zwischenpodest + Schacht. Vorher nur Rückwand + Schacht – der Schacht ragte ins Zwischenpodest, im Plan lag er quer
      // über einem Lauf (Blog-Grafiken 08.12.2026, G1-Z2-25x13 Var. 1/2/4/10). Läufe kürzer als der Schacht enden am Podest.
      const d0 = Math.max(st.stairD, up(st.coreWall + fw + l.d));
      d = d0 + ld;
      stair = rect(0, 0, w, d0);
      const lx = up(Math.floor((w - l.w) / 2 / GRID_MM) * GRID_MM);
      liftR = rect(lx, d0 - l.d, lx + l.w, d0);
      landing = rect(0, d0, w, d);
      break;
    }
    case 'stair2+liftOpposite': {
      // RFC 018 §2 (Nutzer 03.11.2026): stair at the facade, landing, lift opposite the stair across the landing – the
      // core keeps the width of the stair (widened to the lift where the lift is wider), the units enter from the
      // landing sides; deeper than 'stair2+lift', narrower frontage taken from the units
      const l = lift as NonNullable<typeof lift>;
      const ld = landingDepth(P, mode, fw, true);
      w = Math.max(st.stairW, l.w);
      stair = rect(0, 0, w, st.stairD);
      landing = rect(0, st.stairD, w, st.stairD + ld);
      d = st.stairD + ld + l.d;
      // Aufzug an eine Kernseite, nicht mittig (Nutzer 16.12.2026: „Bei dem Zweispänner mit mittigem Aufzug den Aufzug an eine Seite
      // schieben“) – die Restbreite daneben am Stück wird Installationsschacht
      liftR = rect(0, st.stairD + ld, l.w, d);
      if (w - l.w >= 400) restShafts.push(rect(l.w, st.stairD + ld, w, d));
      break;
    }
    case 'stairQuer+lift':
    case 'stairEck+lift': {
      const wall = st.coreWall;
      const fwQ = Math.max(fw, CORE_QUER.flightWidth);
      const ql = querLift(P, b);
      const liftW = up(ql.inner[0] + wall);
      const liftD = up(ql.inner[1] + 2 * wall);
      // Treppenzone: zweiläufig (Quer) bzw. die breite dreiläufige Zone des Eckkerns
      const total = kind === 'stairEck+lift' ? up(wall + ql.inner[0] + wall + CORE_QUER.eckStairZone + wall) : liftW + up(2 * fwQ + st.eye + 2 * wall);
      // Tiefe von Treppe (Wand + Zwischenpodest + Lauf) und Aufzugsblock (Wand + Installationsschacht + Aufzug)
      const d0 = up(Math.max(wall + fwQ + st.run, wall + CORE_QUER.installShaft + liftD));
      const ld = up(Math.max(landingDepth(P, mode, fwQ, true), CORE_QUER.landingClear) + wall);
      w = total;
      d = d0 + ld;
      liftR = rect(0, d0 - liftD, liftW, d0);
      landing = rect(0, d0, w, d);
      if (kind === 'stairEck+lift') {
        // Eckkern (42_kern_eck_fuenfspaenner.png): Treppe wie im Querkern, daneben der Stichflur vom Podest bis an die
        // Gegenseite des Kerns (Wohnungstür am Ende, Nutzer 13.11.2026: Vier-/Fünfspänner in der Innenecke)
        const stairQ = up(2 * fwQ + st.eye + 2 * wall);
        stair = rect(liftW, 0, liftW + stairQ, d0);
        landingExt = rect(liftW + stairQ, 0, w, d0);
      } else stair = rect(liftW, 0, w, d0);
      quer = { flightWidth: fwQ, shafts: [rect(0, 0, liftW, d0 - liftD)], car: ql.car };
      break;
    }
    case 'stairLaengs+lift': {
      // Längsvariante (42_kern_laengs_zweispaenner.png): Treppe an der Fassade, Podest mit Türen links und rechts,
      // dahinter der Aufzug, daneben der Installationsschacht
      const wall = st.coreWall;
      const fwQ = Math.max(fw, CORE_QUER.flightWidth);
      const ql = querLift(P, b);
      const d0 = up(wall + fwQ + st.run);
      const ld = up(Math.max(landingDepth(P, mode, fwQ, true), CORE_QUER.landingClearLaengs));
      const liftW = up(ql.inner[0] + 2 * wall);
      const liftD = up(ql.inner[1] + 2 * wall);
      w = up(2 * fwQ + st.eye + 2 * wall);
      d = d0 + ld + liftD;
      stair = rect(0, 0, w, d0);
      landing = rect(0, d0, w, d0 + ld);
      liftR = rect(0, d0 + ld, liftW, d);
      quer = { flightWidth: fwQ, shafts: [rect(liftW, d0 + ld, w, d)], car: ql.car };
      break;
    }
    case 'stairLaubengang': {
      // landing = part of the gallery at the facade side (S); stair behind it, lift beside the stair if required
      const gw = galleryWidth(P);
      w = st.stairW + (lift ? lift.w : 0);
      const d0 = Math.max(st.stairD, lift ? lift.d : 0);
      d = gw + d0;
      landing = rect(0, 0, w, gw);
      stair = rect(0, gw, st.stairW, gw + st.stairD);
      if (lift) liftR = rect(st.stairW, gw, w, gw + lift.d);
      break;
    }
    case 'stairLaubengang+lift': {
      // Laubengangkern der Teilung (Dok. 41, Laubengang als Typologie der Engine, 14.11.2026): Aufbau wie der Querkern –
      // Aufzug neben der zweiläufigen Treppe (Laufbreite 1,20 m), Installationsschacht hinter dem Aufzug, Aufzugsgröße nach
      // Baurecht (querLift) –, das Podest ist aber der Galeriestreifen an der Fassade (S); Engine coreDepth.ts rechnet gleich
      const wall = st.coreWall;
      const fwQ = Math.max(fw, CORE_QUER.flightWidth);
      const ql = querLift(P, b);
      const gw = galleryWidth(P);
      const liftW = up(ql.inner[0] + wall);
      const liftD = up(ql.inner[1] + 2 * wall);
      const d0 = up(Math.max(wall + fwQ + st.run, wall + CORE_QUER.installShaft + liftD));
      w = liftW + up(2 * fwQ + st.eye + 2 * wall);
      d = gw + d0;
      landing = rect(0, 0, w, gw);
      liftR = rect(0, gw, liftW, gw + liftD);
      stair = rect(liftW, gw, w, gw + d0);
      quer = { flightWidth: fwQ, shafts: [rect(0, gw + liftD, liftW, gw + d0)], car: ql.car };
      break;
    }
    case 'stairLaubengang+liftOutside': {
      // RFC 018 §3 (Raumpilot Grundlagen S. 90 „außenliegend“, Nutzer 03.11.2026): the lift stands outside the outline in
      // front of the gallery (y < 0, facade side S); the core inside keeps the width of the stair
      const l = lift as NonNullable<typeof lift>;
      const gw = galleryWidth(P);
      w = st.stairW;
      d = gw + st.stairD;
      landing = rect(0, 0, w, gw);
      stair = rect(0, gw, st.stairW, gw + st.stairD);
      const lx = up(Math.floor((w - l.w) / 2 / GRID_MM) * GRID_MM);
      liftR = rect(lx, -l.d, lx + l.w, 0);
      break;
    }
    case 'stairOutside': {
      // RFC 018 §4.6 (Nutzer 03.11.2026 „Außentreppe am Ende“): open two-flight stair outside the outline at the end of
      // a Laubengang – stair on the facade side S (outer end), landing towards the gallery; no Treppenraum (§ 35 Abs. 1
      // S. 3 SächsBO / Art. 32 Abs. 1 S. 3 BayBO: Außentreppe, wenn ausreichend sicher und im Brandfall nicht gefährdet)
      const ld = landingDepth(P, mode, fw, false);
      w = st.stairW;
      d = st.stairD + ld;
      landing = rect(0, st.stairD, w, d);
      break;
    }
    case 'stairOutside1': {
      // RFC 024 § 6 Nr. 1 (Skizze 06.11.2026 „einläufige Außentreppe am Laubengang, je nachdem wie es der Platz zulässt“):
      // one straight flight parallel to the gallery outside the outline (frame side S = gallery strip = landing at both
      // flight ends), a lift beside the flight end if planned; open, no Treppenraum (§ 35 Abs. 1 S. 3 SächsBO)
      const gw = galleryWidth(P);
      const run1 = up((st.risers - 1) * st.tread);
      w = run1 + (lift ? lift.w : 0);
      d = gw + Math.max(fw, lift ? lift.d : 0);
      landing = rect(0, 0, w, gw);
      stair = rect(0, gw, run1, gw + fw);
      if (lift) liftR = rect(run1, gw, w, gw + lift.d);
      break;
    }
    case 'liftOutside': {
      // RFC 024 § 6 Nr. 2 (Skizze 06.11.2026: „Der Aufzug könnte anderweitig, beispielsweise in der Mitte, integriert
      // werden“): lift tower in front of the gallery without a stair – landing = gallery strip (frame side S), car outside
      const l = lift as NonNullable<typeof lift>;
      const gw = galleryWidth(P);
      w = l.w;
      d = gw + l.d;
      landing = rect(0, 0, w, gw);
      stair = rect(0, gw, 0, gw);
      liftR = rect(0, gw, w, gw + l.d);
      break;
    }
    case 'stairPunkthaus': {
      // central hall: stair (S) · landing hall (≥ 2 entries on each end) · lift (N)
      const ld = Math.max(landingDepth(P, mode, fw, !!lift), 2 * entryMin(P));
      w = Math.max(st.stairW, lift ? lift.w : 0);
      landing = rect(0, st.stairD, w, st.stairD + ld);
      stair = rect(0, 0, st.stairW, st.stairD);
      d = st.stairD + ld + (lift ? lift.d : 0);
      if (lift) {
        const lx = Math.floor((w - lift.w) / 2 / GRID_MM) * GRID_MM;
        liftR = rect(lx, st.stairD + ld, lx + lift.w, d);
      }
      break;
    }
  }
  const refs = ['A-16', ...(lift ? ['A-17'] : []), ...P.refs(['law.stair.minFlightWidth', 'law.stair.geometry', 'law.landingBeforeDoor', ...(lift ? (['law.elevator.car'] as const) : [])]).map((r) => r.ref)];
  const out: CoreBaustein = {
    id: makeId('cb', kind, w, d),
    kind,
    w,
    d,
    stair,
    flightWidth: quer ? quer.flightWidth : fw,
    risers: st.risers,
    landing,
    shafts: quer ? quer.shafts : restShafts,
    needsFacade: kind !== 'stairPunkthaus' && kind !== 'stairOutside' && kind !== 'stairOutside1' && kind !== 'liftOutside' && kind !== 'stairEck+lift',
    smokeVentTop: kind !== 'stairOutside' && kind !== 'stairOutside1' && kind !== 'liftOutside',
    refs: [...new Set(refs)],
  };
  if (landingExt) out.landingExt = landingExt;
  if (kind === 'stair2+liftInEye') out.tread = st.tread;
  if (liftR && lift) {
    out.lift = liftR;
    out.liftCar = quer ? quer.car : lift.car;
  }
  return out;
}

/**
 * Dok. 78 G2: Hochhauskerne K2-F2 / K2-T1 (hochhausCore.ts). Laufbreite mindestens law.hochhaus.escapeRouteWidth, Podest =
 * Anfang des notwendigen Flurs (Breite wie das Geschosspodest der übrigen Kerne), Feuerwehraufzug mit Krankentragen-Kabine.
 */
function buildHochhausCore(kind: 'stairHH-flach' | 'stairHH-tief' | 'stairHH-A' | 'stairHH-AM' | 'stairHH-C' | 'stairHH-CT' | 'stairHH-CG' | 'stairHH-CS', P: ProfileView, st: StairDims, mode: Mode): CoreBaustein {
  const law = P.get('law.hochhaus');
  const fwQ = Math.max(st.flightWidth, mm(law.escapeRouteWidth), CORE_QUER.flightWidth);
  const hs = { run: st.run, flightWidth: fwQ, eye: st.eye, wall: st.coreWall, risers: st.risers, tread: st.tread };
  const flur = up(Math.max(landingDepth(P, mode, fwQ, true), mm(law.escapeRouteWidth)));
  // Weg A (K1-G): Podest = Galeriestreifen (offener Gang); K1-M: Podest = Nische des offenen Gangs an der Fassade
  // Weg C (Dok. 78 § 4.4): K3-F = K2-F2 ohne Druckbelüftung und Sprinkler, K3-T = zweiter Treppenraum mit Vorraum, ohne Aufzüge
  const g = kind === 'stairHH-A' ? k1Gang(hs, galleryWidth(P)) : kind === 'stairHH-AM' ? k1Mittel(hs, galleryWidth(P)) : kind === 'stairHH-flach' ? k2Flach(hs, law, flur)
    : kind === 'stairHH-C' ? k2Flach(hs, law, flur, true) : kind === 'stairHH-CT' ? k3Treppe(hs, law, flur) : kind === 'stairHH-CS' ? k3Schere(hs, law, flur) : kind === 'stairHH-CG' ? k3Gang(hs, galleryWidth(P)) : k2Tief(hs, law, flur);
  const car = P.get('law.elevator.car');
  const fireCar = law.fireLiftCar.map((v) => mm(v)) as [Mm, Mm];
  const refs = ['A-16', 'A-17', ...P.refs(['law.stair.minFlightWidth', 'law.stair.geometry', 'law.elevator.car', 'law.hochhaus']).map((r) => r.ref)];
  return {
    id: makeId('cb', kind, g.w, g.d),
    kind,
    w: g.w,
    d: g.d,
    stair: g.stair,
    flightWidth: fwQ,
    risers: st.risers,
    ...(g.lift ? { lift: g.lift, liftCar: fireCar } : {}),
    landing: g.landing,
    shafts: g.shafts,
    hochhaus: { ...g.parts, ...(g.parts.lift2 ? { lift2Car: [mm(wheelchairCar(car)[0]!), mm(wheelchairCar(car)[1]!)] as [Mm, Mm] } : {}) } as HochhausCoreParts,
    // innenliegender Sicherheitstreppenraum: Druckbelüftung statt Fenster und Rauchabzug; K1-G: Treppenraum am offenen Gang
    // (feste Verglasung zum Gang, Nr. 4.2.7) – kein Fenster an einer Wohnfassade nötig
    needsFacade: false,
    smokeVentTop: false,
    refs: [...new Set(refs)],
  };
}

/** Core kinds per typology (lift mandatory ⇒ only kinds with lift; architektur-generator §4.4 Kernart). */
export function coreKindsFor(pre: PrecheckResult, typology: Typology): CoreKind[] {
  // Dok. 78 G3: im Hochhaus (Weg B gebaut) nur Hochhauskerne – Mittelgang mit K2-F2; Spänner und Laubengang sind gesperrt
  // (Laubengang = Weg A, s. u.), der Punkthauskern K2-F2 mit Flurring kommt über die Teilung
  if (pre.hochhaus?.built && pre.hochhaus.route === 'B') return typology === 'Mittelgang' ? ['stairHH-flach'] : [];
  // Dok. 81 Phase E: Weg A ohne Sprinkler – Laubengang mit Kern K1-G (Galerie = offener Gang), Mittelgang mit Kern K1-M (offener
  // Gang als Nische an der Nordfassade, Dok. 81 §11)
  if (pre.hochhaus?.built && pre.hochhaus.route === 'A') return typology === 'Laubengang' ? ['stairHH-A'] : typology === 'Mittelgang' ? ['stairHH-AM'] : [];
  // Dok. 81 Phase G: Weg C – Mittelgang mit Treppenpaar; K3-F hier, der zweite Treppenraum K3-T kommt im Gerüst an den Kern 'stair'
  // Dok. 81 §18: am Laubengang K1-G mit Aufzugsgruppe, der zweite Treppenraum K3-GT kommt im Gerüst an den Kern 'stair'
  if (pre.hochhaus?.built && pre.hochhaus.route === 'C') return typology === 'Mittelgang' ? ['stairHH-C'] : typology === 'Laubengang' ? ['stairHH-A'] : [];
  switch (typology) {
    case 'Punkthaus':
      return ['stairPunkthaus'];
    case 'Laubengang':
      return (pre.liftPlanned ?? pre.liftRequired) ? ['stairLaubengang', 'stairLaubengang+liftOutside'] : ['stairLaubengang'];
    case 'Zweispaenner':
    case 'Dreispaenner':
    case 'Einspaenner':
    case 'Vierspaenner':
    case 'Mittelgang': // RFC 022 T3: Giebelspänner with the Spänner cores at the north facade
      return (pre.liftPlanned ?? pre.liftRequired) ? ['stair2+lift', 'stair2+liftInEye', 'stair2+liftOpposite'] : ['stair2'];
  }
}
