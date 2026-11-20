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
