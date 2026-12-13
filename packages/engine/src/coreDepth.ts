/**
 * Tiefe der gemeinsamen Kerne (Querkern 'stairQuer+lift', Längskern 'stairLaengs+lift') aus Geschosshöhe und Aufzugsart –
 * dieselbe Rechnung wie der Grundrissgenerator (packages/floorplan/src/gen/floor/coreBaustein.ts: stairDims,
 * buildCoreBaustein), damit der Kern der Teilung deckungsgleich mit dem Kern im Grundriss bleibt (Dok. 41, Schritt 1c).
 * Nutzer 13.11.2026: Geschosshöhe einstellbar, die Zahl der Steigungen folgt; Podest 1,50 m (DIN 18040-2 Bewegungsfläche).
 * Gleichheit mit dem Generator prüft packages/floorplan/test/integration/coreParity.test.ts.
 */

const GRID = 125;
const up = (v: number): number => Math.ceil(v / GRID - 1e-9) * GRID;

/** Profilwerte (mm), wie im Generator-Profil SN/BY: Wandstärke Kern, Laufbreite der Büro-Kerne, Schrittmaße DIN 18065 */
const CORE_WALL = 250;
const FLIGHT_WIDTH = 1200;
const RISER_TYPICAL = 175;
const RISER_MAX = 190;
const TREAD_TYPICAL = 280;
const TREAD_MIN = 260;
const STEP_FORMULA: [number, number] = [590, 650];
/** freies Podest vor Aufzug und Treppe: Querkern 1,50 m, Längskern 1,75 m (wie coreBaustein CORE_QUER) */
const LANDING = 1500;
const LANDING_LAENGS = 1750;
/** Installationsschacht hinter dem Aufzug (Querkern) */
const INSTALL_SHAFT = 625;
/** Aufzugsschacht innen (Tiefe): Krankentrage bzw. barrierefrei */
const LIFT_INNER_D = { stretcher: 2600, small: 1900 };
/** Abstand Wandachse der Fassade → Innenkante der Außenwand (Engine misst ab Innenkante) */
const AXIS_TO_INNER = 150;

/** Lauflänge einer zweiläufigen Treppe (mm) für die Geschosshöhe (m) */
export function stairRun(floorHeight: number): { risers: number; run: number } {
  const h = Math.round(floorHeight * 1000);
  const riserTarget = Math.min(RISER_TYPICAL, RISER_MAX);
  const risers = Math.max(6, Math.ceil(h / riserTarget));
  const s = h / risers;
  let tread = Math.max(TREAD_TYPICAL, TREAD_MIN);
  const lo = STEP_FORMULA[0] - 2 * s;
  const hi = STEP_FORMULA[1] - 2 * s;
  if (tread < lo) tread = Math.ceil(lo);
  if (tread > hi) tread = Math.max(TREAD_MIN, Math.floor(hi));
  return { risers, run: (Math.ceil(risers / 2) - 1) * tread };
}

/** Breite des Laubengangs (Galerie) im Baukörper an der Galeriefassade, ab Wandachse (Generator design.gallery.width 1,50 m) */
const GALLERY = 1500;

/**
 * Kerntiefe in m ab Innenkante der Außenwand. 'laubengang' (Laubengangkern 'stairLaubengang+lift' des Generators): Aufbau
 * wie der Querkern, das Podest ist aber der Galeriestreifen (1,50 m) an der Fassade.
 */
export function sharedCoreDepth(kind: 'quer' | 'laengs' | 'laubengang', floorHeight: number, stretcher: boolean): number {
  const { run } = stairRun(floorHeight);
  const liftD = up((stretcher ? LIFT_INNER_D.stretcher : LIFT_INNER_D.small) + 2 * CORE_WALL);
  const stair = up(CORE_WALL + FLIGHT_WIDTH + run);
  const d0 = up(Math.max(stair, CORE_WALL + INSTALL_SHAFT + liftD));
  const d = kind === 'quer' ? d0 + up(LANDING + CORE_WALL) : kind === 'laubengang' ? GALLERY + d0 : stair + up(LANDING_LAENGS) + liftD;
  return (d - AXIS_TO_INNER) / 1000;
}

/** Tiefe des Laubengangs ab Innenkante der Außenwand (m): der Wohnungsstreifen beginnt dort */
export function sharedGalleryDepth(): number {
  return (GALLERY - AXIS_TO_INNER) / 1000;
}

/**
 * Mittelgang (Giebelspänner des Generators, RFC 022 / Dok. 63): Mindesttiefe von Nord- und Südband ab Innenkante der Außenwand
 * und Flurbreite (m) – Generator layout.ts MG_NORTH_MIN_MM / MG_SOUTH_MIN_MM (6,00 m ab Wandachse) und MG_CORRIDOR_MM (1,50 m);
 * der Flur reicht je Seite mindestens `entryBeyondCore` über den Kern hinaus (Generator MG_ENTRY_MAX_MM, Filter der Flurenden)
 */
export function sharedMittelgang(): { northMin: number; southMin: number; corridor: number; entryBeyondCore: number } {
  return { northMin: (6000 - AXIS_TO_INNER) / 1000, southMin: (6000 - AXIS_TO_INNER) / 1000, corridor: 1.5, entryBeyondCore: 2.0 };
}

/**
 * Tiefe des Geschosspodests im Querkern ab der Kernunterkante (m): freies Podest 1,50 m + Kernwand – nur an diesem Streifen
 * dürfen Wohnungen an den Kern anschließen (Nutzer 13.11.2026: nicht vom Treppenlauf, Zwischenpodest oder Aufzug).
 */
export function sharedLandingDepth(): number {
  return up(LANDING + CORE_WALL) / 1000;
}

/**
 * Eckkern mit Stichflur (42_kern_eck_fuenfspaenner.png, 6,75 m statt 5,125 m): der Stichflur neben der Treppe läuft vom
 * Podest bis an die Gegenseite des Kerns und erschließt dort eine fünfte Wohnung. Zusatzbreite gegenüber dem Querkern (m),
 * wie coreBaustein 'stairEck+lift' (Wand + Aufzug innen + Wand + Treppenzone 4,30 + Wand = 6,75 m).
 */
export const ECK_STICH = 1.625;
/** größte Tiefe der Wohnung vor dem Eckkern (m): Fensterregel der Eckteilung 0,13 m Fassade je m² → 1 / 0,13 = 7,69, abgerundet (Dok. 119 Nachtrag 3) */
export const ECK_BAND_MAX = 7.6;
/** dasselbe für die Wohnung neben dem Stichflur (2 Zimmer brauchen 0,138 m Fassade je m² → 1 / 0,138 = 7,24) */
export const ECK_SIDE_BAND_MAX = 7.2;

/** Hochhausgrenze: Fußboden eines Geschosses mit Aufenthaltsräumen über 22 m (Generator law.hochhausAbove, § 2 Abs. 4 Nr. 1 MBO) */
export const HOCHHAUS_ABOVE_M = 22;
/** Weg C (zwei notwendige Treppenräume) nur bis zu dieser Fußbodenhöhe des obersten Geschosses (Nr. 4.2.3 Satz 2, Stufe bis 30 m) */
export const HOCHHAUS_C_MAX_M = 30;

/** Treppenauge (Generator design.core.stairEye) */
const STAIR_EYE = 200;

/**
 * Dok. 78 G2 / Dok. 79: Außenmaße der Hochhauskerne für Weg B (m, Wandachse, Kern einschließlich Flurstreifen), dieselbe
 * Rechnung wie der Generator (packages/floorplan/src/gen/floor/hochhausCore.ts k2Flach / k2Tief; Paritätstest coreParity).
 * 'flach' = K2-F2 (getrennte Vorräume, alle Länder; `w` längs der Fassade, `d` von der Fassade bis Ende Flur);
 * 'tief' = K2-T1 (gemeinsamer Vorraum, nur Länder mit gemeinsamem Vorraum bis 60 m; `w` einschließlich Flurstreifen O).
 * Türabstand 3,0 m und Feuerwehraufzug-Vorraum wie im Profil SN/BY/MBO (überall gleich).
 */
export function hochhausCore(kind: 'flach' | 'tief' | 'gang' | 'mittel' | 'treppe' | 'gangTreppe' | 'schere', floorHeight: number): { w: number; d: number; flur: number; passageOff?: number } {
  const W = CORE_WALL;
  const DIST = 3000;
  /** Türen im Rettungsweg 1,20 m licht (Nr. 4.1.2), Fahrschachttür Feuerwehraufzug 1,10 m, Abstand zur Raumecke 0,15 m */
  const DOOR = 1200;
  const DOOR_FWA = 1100;
  const INS = 150;
  const { run } = stairRun(floorHeight);
  const sl = up(LANDING + run + FLIGHT_WIDTH);
  const sw = up(2 * FLIGHT_WIDTH + STAIR_EYE);
  const fire: [number, number] = [1700, 2600];
  const small: [number, number] = [1700, 1900];
  const flur = up(LANDING);
  const dx = (dy: number): number => (dy >= DIST ? 0 : Math.sqrt(DIST * DIST - dy * dy));
  if (kind === 'gang') {
    // Dok. 81 Phase E: K1-G am Laubengang (Generator hochhausCore.ts k1Gang) – Galerie = offener Gang (`flur`), dahinter
    // Sicherheitstreppenraum (stehend) | Vorraum 2,25 × 1,75 m mit zweitem Aufzug | Feuerwehraufzug; `d` ab Fassade (Wandachse)
    const w = up(W + sw + W + Math.max(2250, small[0]) + W + fire[0] + W);
    const d = up(GALLERY + W + Math.max(sl, fire[1], 1750 + W + small[1]) + W);
    return { w: w / 1000, d: d / 1000, flur: GALLERY / 1000 };
  }
  if (kind === 'gangTreppe') {
    // Dok. 81 §18: K3-GT, zweiter Treppenraum am Laubengang mit Weg C (Generator hochhausCore.ts k3Gang) – Galerie = offener Gang,
    // dahinter Treppenraum (stehend, ohne Vorraum) | Schacht der Steigleitung 1,0 m
    const w = up(W + sw + W + 1000 + W);
    const d = up(GALLERY + W + sl + W);
    return { w: w / 1000, d: d / 1000, flur: GALLERY / 1000 };
  }
  if (kind === 'mittel') {
    // Dok. 81 §11: K1-M im Nordband des Mittelgangs (Generator hochhausCore.ts k1Mittel) – offener Gang als Nische an der Fassade
    // (`flur` = Nischentiefe), dahinter Sicherheitstreppenraum (liegend) mit zweitem Aufzug quer + Vorraum dahinter | Durchgang
    // 1,50 m zum Mittelgang | Feuerwehraufzug mit Schächten dahinter; `d` ab Fassade bis Mittelgang (kein eigener Flurstreifen)
    const vw = 2250, vd = 1750, pw = 1500, shaftMin = 500;
    const xs1 = W + Math.max(sl, small[1] + W + vw);
    const w = up(xs1 + W + pw + W + fire[0] + W);
    const y0 = GALLERY + W;
    const yIn = Math.max(y0 + sw + W + Math.max(small[0], vd), y0 + fire[1] + W + shaftMin);
    // Mitte des Durchgangs neben der Kernmitte (für die Stichflurlänge, Engine floorplan.ts hhMgStich)
    const passageOff = Math.abs(xs1 + W + pw / 2 - w / 2);
    return { w: w / 1000, d: up(yIn + W) / 1000, flur: GALLERY / 1000, passageOff: passageOff / 1000 };
  }
  if (kind === 'schere') {
    // Dok. 81 §22: K3-S mit Scherentreppenhaus (Generator k3Schere) – einläufige Läufe über das Geschoss, Podeste an beiden Enden,
    // Trennwand 0,20 m; Aufzugsreihe (FwA, zweiter Aufzug, zwei Schächte je 1,0 m) und Vorraum 2,0 m davor
    const { risers } = stairRun(floorHeight);
    const tread = run / Math.max(1, Math.ceil(risers / 2) - 1);
    const ls = LANDING + (risers - 1) * tread + LANDING;
    const rowMin = W + fire[0] + W + small[0] + W + 1000 + 100 + 1000 + W;
    const w = up(Math.max(W + ls + W, rowMin));
    const dCore = up(W + 2 * FLIGHT_WIDTH + 200 + W + Math.max(fire[1], small[1]) + W + 2000 + W);
    return { w: w / 1000, d: (dCore + flur) / 1000, flur: flur / 1000 };
  }
  if (kind === 'treppe') {
    // Dok. 78 § 4.4 K3-T, Weg C: zweiter Treppenraum ohne Aufzüge (Generator hochhausCore.ts k3Treppe) – der Treppenteil von K2-F2,
    // gleich tief (der Kern mit Aufzugsgruppe K3-F ist 'flach')
    const tv = up(INS + DOOR + dx(3000) + DOOR + INS);
    const stairX1 = W + Math.max(sl, tv + W + 1000);
    const dCore = W + Math.max(sw, fire[1], small[1]) + W + 3000 + W;
    return { w: (stairX1 + W) / 1000, d: (dCore + flur) / 1000, flur: flur / 1000 };
  }
  if (kind === 'flach') {
    // Vorräume 3,00 m licht tief: der lichte Abstand der Türzargen an gegenüberliegenden Wänden ist die Vorraumtiefe
    const ld = 3000;
    const tv = up(INS + DOOR + dx(ld) + DOOR + INS);
    const stairX1 = W + Math.max(sl, tv + W + 1000);
    const fX0 = stairX1 + W;
    const aX1 = fX0 + fire[0] + W + small[0];
    const vX1 = Math.max(aX1, up(fX0 + 200 + DOOR_FWA + dx(ld) + DOOR + INS));
    const dCore = W + Math.max(sw, fire[1], small[1]) + W + ld + W;
    return { w: (vX1 + W) / 1000, d: (dCore + flur) / 1000, flur: flur / 1000 };
  }
  const ld = 2000;
  const yS1 = W + sw;
  const yL0 = yS1 + W;
  const yL1 = yL0 + ld;
  const dCore = yL1 + W + Math.max(fire[1], small[1]) + W;
  const tEnd = W + INS + DOOR;
  const fX0 = up(tEnd + dx(ld) - 200);
  const fEnd = fX0 + 200 + DOOR_FWA;
  const aX1 = fX0 + fire[0] + W + small[0];
  const cY0 = yL0 + 75;
  const cY1 = cY0 + DOOR;
  const xFace = Math.max(fEnd + dx(yL1 - cY1), aX1, tEnd + dx(Math.max(0, cY0 - yL0)));
  const wCore = Math.max(up(xFace + W), up(W + sl + W + 1875 + W));
  return { w: (wCore + flur) / 1000, d: dCore / 1000, flur: flur / 1000 };
}
