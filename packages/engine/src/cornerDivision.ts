import { UNIT_SIZES, type UnitType } from './typologies.js';
import { sectionFeasible } from './teilungCheck.js';
import { SECTION_ATLAS_GRID } from './sectionAtlas.js';

/**
 * Teilung eines Eckmoduls (Kern an der hofseitigen Innenecke) in Felder, die der Grundrissgenerator ableiten kann
 * (Nutzer 12.11.2026, Dok. 41). Regeln für jedes Feld:
 *  A  keine Streifen: jedes Rechteck-Teilstück hat eine kurze Seite ≥ MIN_PIECE (3,5 m), höchstens zwei Rechtecke
 *  B  Typ nach Fläche: der Typ, dessen Flächenband die Feldfläche enthält (unter dem Band der 2 Zi → 1 Zi)
 *  C  Obergrenze: Feldfläche ≤ Obergrenze von UNIT_SIZES['3-bed'] (4 Zi); Kontakt ≥ DOOR zum Kern, zusammenhängend
 *  D  Fassadenlänge ≥ 4 m (1/2 Zi) bzw. ≥ 7 m (3/4 Zi) UND genug Fensterplätze: je zusammenhängendem Fassadenabschnitt
 *     floor((Länge − 0,25) / 2,9) (Aufenthaltsraum ≥ 2,75 m breit + Wand, rules.json roomTypes.SCHLAFEN.minWidth 2,75),
 *     Summe ≥ Anzahl der Aufenthaltsräume des Typs (1 Zi: 1 … 4 Zi: 4; die Wohnküche zählt als einer)
 *  E  tiefenbewusster Typ: ist der Flächentyp bei dieser Gebäudetiefe nicht ableitbar (Fensterplätze, Nettofläche nach
 *     Erschließung < Mindestflächen), gilt der nächstkleinere Typ, sofern die Fläche ≤ dessen Obergrenze + 10 % bleibt
 * Das Modul arbeitet in Strip-Koordinaten des ersten Strips (x längs, y quer, Innenseite bei +y). Der zweite Arm
 * (`arm1`) liegt als virtuelles Rechteck [xb − D, xb] × [y1, y1 + arm1] in demselben Rahmen (frame 1); D ist seine Innentiefe
 * (`armD`, bei Schenkeln verschiedener Tiefe), sonst die des ersten Arms.
 */
export const MIN_PIECE = 3.5;
export const FACADE_MIN_SMALL = 4;
export const FACADE_MIN_LARGE = 7;
/** Obergrenze einer Eckwohnung: Obergrenze des 4-Zimmer-Bands (UNIT_SIZES['3-bed']) */
export const CORNER_MAX_AREA = UNIT_SIZES['3-bed'].max;
/** Untergrenze einer Eckwohnung: 1 Zi wird bis 10 % unter dem Studio-Band zugelassen (Feld brutto, Wände noch nicht abgezogen) */
export const CORNER_MIN_AREA = UNIT_SIZES.Studio.min * 0.9;

const EPS = 1e-6;

/** Breite eines Fensterplatzes: Mindestbreite Aufenthaltsraum 2,75 m (rules.json roomTypes.SCHLAFEN.minWidth) + Wand */
export const WINDOW_SLOT = 2.9;
export const WINDOW_SLOT_WALL = 0.25;
/** Aufenthaltsräume je Typ (Wohnen bzw. Wohnküche + Schlaf-/Zimmer): Studio 1 … 4-Zimmer 4 */
const HABITABLE: Record<string, number> = { Studio: 1, '1-bed': 2, '2-bed': 3, '3-bed': 4 };
/**
 * Summe der Mindestflächen je Typ (m²), aus rules.json (roomTypes minArea, unitTemplates, wohnkuecheMinM2 =
 * Wohnen-Softminimum + Essplatz): 1 Zi Wohnen 20 (Template-Knoten w) + Bad 3,8 + Diele 3 = 26,8; 2 Zi Wohnküche 20,3 +
 * Schlafen 14 + Bad 3,8 + Diele 3 + Abstell 1 = 42,1; 3 Zi Wohnküche 20,9 + 14 + Zimmer 10 + 3,8 + 3 + 1 = 52,7;
 * 4 Zi Wohnküche 24,5 (18 + 2,4 × 2,7) + 14 + 2 × 10 + Bad 3,8 + WC 2 + Abstell 1 + Diele 3 = 68,3.
 */
const MIN_PROGRAM: Record<string, number> = { Studio: 26.8, '1-bed': 42.1, '2-bed': 52.7, '3-bed': 68.3 };
/** innenliegende Erschließung (Flur) über die Diele hinaus: 3 Zi optional (2 m²), 4 Zi Pflicht (5 m²) */
const INNER_CIRC: Record<string, number> = { Studio: 0, '1-bed': 0, '2-bed': 2, '3-bed': 5 };
/** Prüfung von Fassadenverhältnis und Nettofläche ab dieser Innentiefe (m): darunter bleibt es bei den Flächenbändern (die gemessenen Fehlschläge liegen bei 12,5 und 13 m Innentiefe) */
const NET_CHECK_FROM_DEPTH = 12.5;
/** Nutzbare Nettofläche eines Felds / Bruttofläche (Trennwände, halbe Außenwand) */
const NET_FACTOR = 0.87;
/** Zuschlag auf die Mindestflächen: nicht alle Minima treffen in einem Rechteckzuschnitt zugleich (kalibriert an der Eckmatrix 13.5/14 m: Studio 32,5 m² und 2 Zi 55 m² brutto planen, 4 Zi 88 m² brutto nicht) */
const PROGRAM_SLACK: Record<string, number> = { Studio: 1, '1-bed': 1.05, '2-bed': 1.1, '3-bed': 1.1 };
/**
 * Fassadenlänge je m² Feldfläche (LBO-FENSTER: Fensterfläche ≥ 1/8 der Raumfläche): ein 2-Zi-L-Feld mit nur zwei
 * 4,45 m breiten Fassadenenden (8,9 m bei 72,5 m², Verhältnis 0,123) scheitert an „Fensterfläche 0,1185 < 0,125“, ein
 * 2-Zi-Streifen mit 8,9 m bei 55,6 m² (0,16) und ein 3-Zi-L-Feld mit 10,9 m bei 75,5 m² (0,144) planen (Matrix 13.5/14 m, 13.11.2026). 1 Zi: ein schiefer Eckabschnitt 84°/96°, Tiefe 14 m (L-Feld 69 m², Fassade 9,67 m, Verhältnis 0,140) plant (Matrix 13.11.2026), deshalb 0,138 statt 0,15
 */
const FACADE_PER_AREA: Record<string, number> = { Studio: 0.13, '1-bed': 0.138, '2-bed': 0.14, '3-bed': 0.14 };
/**
 * D-11 des Generators (precheck.ts): Σ Mindest-Wohnfläche je Feld (rules.json defaultTarget: 1 Zi 35, 2 Zi 50, 3 Zi 65, 4 Zi 80)
 * ≤ 0,95 · NUF-Schätzung (0,85 · Innenfläche der Platte). In einer schiefen Ecke (rektifizierter Rahmen) deckt die Platte die
 * Felder nur zu etwa 97 % und enthält den Kern nicht mehr (Messung 13.11.2026, Eckabschnitt 84°, Tiefe 13,5: Felder 233 m²,
 * NUF 192 m²; Tiefe 14: Felder 260 m², NUF 205 m²: NUF ≈ 0,79–0,82 · Σ Felder, mal 0,95 ≈ 0,74) – dort gilt die Grenze gegen die Summe der Felder.
 * Seit c3d2dda rechnet der Generator bei fester Teilung gegen max(NUF, Σ Felder) (precheck.ts baseOf): die Grenze ist deshalb 0,95 · Σ Felder
 * (vorher 0,74 – das verwarf bei Tiefe 14 m jede Teilung der schiefen Ecke, 13.11.2026).
 */
const BAND_MIN: Record<string, number> = { Studio: 35, '1-bed': 50, '2-bed': 65, '3-bed': 80 };
const D11_SKEW = 0.95;
/** erweitertes Band des kleineren Typs bei der Typ-Rückstufung */
const DOWNGRADE_BAND = 1.1;
/**
 * Bein der Arm-1-Wohnung (L aus Arm 1 und einem Stück neben dem Kern, über das sie ihren Eingang am Kern erhält):
 * Breite ab Kernkante und Höhe ab Innenfassade. Der Generator leitet das L nur für schmale Spannen ab (Messung
 * 12.11.2026, Eckmodul 17,4 × 17,4 m, Tiefe 12,3 m: Breite 3,875 m, Höhe 4,35–4,65 m ergibt 3 Ableitungen; 3,5–3,75 m
 * Breite und andere Höhen scheitern an „Tür nicht erfüllbar“ bzw. „Öffnung nicht erfüllbar“).
 */
/** Ein L-Feld mit 4 Zi leitet der Generator in den Eckmodulen nicht ab (Messung 12.11.2026: Fassadenkontakt/Abstellraum) – Strafe in der Auswahl */
const L4_PENALTY = 0.5;
const LEG_WIDTHS = [3.875];
const LEG_HEIGHTS = [4.35];
/**
 * Zugangsstreifen (zweiter Durchgang, wenn mit dem gemessenen Bein keine Teilung ohne 4-Zi-L-Feld zustande kommt): das Bein
 * ist so breit wie die Seite neben dem Kern und niedriger als MIN_PIECE – der Eingangsflur der Arm-1-Wohnung, wie ihn der
 * Generator ableitet (Messung 12.11.2026: L aus Arm 1 und einem 7,5 × 1,4 m Streifen → 3 Zi). Die einzige Ausnahme von Regel A.
 */
const STRIP_HEIGHTS = [2, 2.25, 2.5];
const ASC: UnitType[] = ['Studio', '1-bed', '2-bed', '3-bed'];
/** Strafe je Feld nur an der lauten Seite (Regel UMW-L12, Stufe 'studio') in der Auswahl der Teilung */
const NOISE_LOUD_PENALTY = 0.5;
/** Strafe je Schlafraum ohne Fensterplatz an der ruhigen Seite (Regel UMW-L12) */
const NOISE_BEDROOM_PENALTY = 0.25;

export interface CornerGeom {
  xa: number;
  xs: number;
  xb: number;
  cx0: number;
  cx1: number;
  y0: number;
  y1: number;
  /** Vorderkante des Bands vor dem Kern */
  fyi: number;
  /** Unterkante des Kerns */
  coreY0: number;
  /** Länge des zweiten Arms (quer zum ersten) */
  arm1: number;
  /**
   * Innentiefe des zweiten Arms, wenn er anders tief ist als der erste (Tiefe je Schenkel, Nutzer 14.11.2026). Der Arm liegt dann
   * als [xb − armD, xb] × [y1, y1 + arm1] im Rahmen 0; das Eckquadrat (xs … xb) ist entsprechend lang. Ohne Angabe: y1 − y0.
   */
  armD?: number;
  startGable: boolean;
  endGable: boolean;
  door: number;
  /**
   * Podest des Kerns (Nutzer 13.11.2026: Wohnungen nur vom Geschosspodest erschließen, nicht von Treppenlauf, Zwischenpodest
   * oder Aufzug): Tiefe des Podeststreifens ab der Unterkante des Kerns (coreY0). Ohne Angabe gilt die ganze Kernseite.
   */
  landD?: number;
  /**
   * Eckkern mit Stichflur (42_kern_eck_fuenfspaenner.png): Breite des Stichflurs an der Kernseite cx1. Er läuft vom Podest
   * bis an die Oberkante des Kerns – die ganze Seite cx1 und das Stück [cx1 − stich, cx1] der Oberkante (zum zweiten Arm)
   * sind Eingangsseiten. 0/ohne: Querkern.
   */
  stich?: number;
  /** zusätzliche Bedingung an jedes Feld (z. B. Verträglichkeit mit der Rektifizierung schiefer Ecken); `variant` fließt in den Cache-Schlüssel */
  fieldOk?: (rects: CRect[]) => boolean;
  /**
   * Feldaufteilungen, die nicht gewählt werden dürfen ({@link divisionSignature}) – für die Ersatzteilung einer Ecke, wenn alle
   * Varianten dieselbe Aufteilung ergeben (Ecken mit zwei Tiefen, Leipziger 1)
   */
  exclude?: string[];
  variant?: string;
  /** 4-Zi-Eckmuster (EK-4Zi-L-a) erlaubt; ohne Angabe ja (rechtwinklige Ecke), bei spitzen schiefen Ecken nein */
  l4Ok?: boolean;
  /**
   * Schallschutz-Grundriss in der Teilung (Regel UMW-L12, noiseDivision.ts): `loud` ist die laute Seite des Rahmens ('y0' Außenseite
   * der Drehung mit der äußeren Fassade des zweiten Arms, 'y1' Innenseite mit der inneren Fassade des zweiten Arms), `gableQuiet` sagt,
   * ob die Giebel (Anfang / Ende) als ruhige Fassade zählen. Stufe 'strict': kein Feld nur an der lauten Seite; 'studio': nur 1-Zi-
   * Felder (ohne eigenen Schlafraum) dürfen nur an der lauten Seite liegen; 'min': keine harte Bedingung, die Auswahl meidet
   * Schlafräume ohne Fensterplatz an der ruhigen Seite (loudBedrooms). `keepTypes`: nur Teilungen mit genau diesen Wohnungstypen
   * (sortiert, durch Komma getrennt – Wohnungsmix wie die Teilung ohne Lärm). Ohne Angabe: wie bisher (bitgleich).
   */
  noise?: { loud: 'y0' | 'y1'; gableQuiet: [boolean, boolean]; stage: 'strict' | 'studio' | 'min'; keepTypes?: string };
  /**
   * Kernlage (Regel UMW-L12, Prüfung 16.11.2026): der Kern (gleiche Maße cx1 − cx0 × y1 − coreY0) an der Außenseite y0 – 'outer' in der
   * Außenecke [xb − (cx1 − cx0), xb] (Puffer an beiden Außenfassaden), 'street' an der Innenecken-Flucht [xs, xs + (cx1 − cx0)]
   * (Puffer an der Außenfassade des ersten Arms). Eingänge: Kernseiten links/rechts (Podest `landD` an der Oberkante) und Oberkante;
   * kein Stichflur. Ohne Angabe: Innenecke (wie bisher).
   */
  coreAt?: 'outer' | 'street';
  /** Prüfung (Regel UMW-L12): 4-Zi-Felder nur mit ruhiger Fassade (für Teilung.noise.l4Quiet) */
  l4QuietOnly?: boolean;
}

export interface CRect {
  f: 0 | 1;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface CornerField {
  rects: CRect[];
  area: number;
  type: UnitType;
  facade: number;
}

const rectArea = (r: CRect): number => (r.x1 - r.x0) * (r.y1 - r.y0);

/** Kernrechteck im Rahmen 0: Innenecke (cx0 … cx1 × coreY0 … y1) oder Außenecke ({@link CornerGeom.coreAt}) */
export function cornerCoreRect(g: CornerGeom): { x0: number; x1: number; y0: number; y1: number } {
  if (!g.coreAt) return { x0: g.cx0, x1: g.cx1, y0: g.coreY0, y1: g.y1 };
  const x0 = g.coreAt === 'outer' ? g.xb - (g.cx1 - g.cx0) : g.xs;
  return { x0, x1: x0 + (g.cx1 - g.cx0), y0: g.y0, y1: g.y0 + (g.y1 - g.coreY0) };
}

/** Kennung einer Feldaufteilung (nur die Geometrie der Felder, ohne Typen) */
export function divisionSignature(fields: readonly { rects: readonly CRect[] }[]): string {
  return fields
    .map((f) => f.rects.map((r) => `${r.f}:${r.x0.toFixed(2)},${r.x1.toFixed(2)},${r.y0.toFixed(2)},${r.y1.toFixed(2)}`).sort().join('+'))
    .sort()
    .join('|');
}

/**
 * Typ nach Fläche (Regel B): der Typ, dessen Flächenband die Feldfläche enthält. Wo sich Bänder überlappen, gilt der
 * kleinere Typ (der Generator leitet große L-Felder mit kleinerem Typ eher ab); unter dem Band der 2 Zi → 1 Zi.
 * null, wenn die Fläche außerhalb von Studio-Untergrenze und 4-Zi-Obergrenze liegt.
 */
export function unitTypeForArea(area: number): UnitType | null {
  if (area > CORNER_MAX_AREA + EPS || area < CORNER_MIN_AREA - EPS) return null;
  if (area < UNIT_SIZES['1-bed'].min - EPS) return 'Studio';
  for (const u of ASC.slice(1)) if (area <= UNIT_SIZES[u].max + EPS) return u;
  return null;
}

/** Länge der belichteten Fassade, an der ein Rechteck liegt */
function facadeOf(g: CornerGeom, r: CRect): number {
  let len = 0;
  if (r.f === 0) {
    if (Math.abs(r.y0 - g.y0) < EPS) len += r.x1 - r.x0;
    // Hoffassade nur vor der Innenecke (bis xs); ein Rechteck über xs hinaus (Kern an der Außenseite) zählt bis xs
    if (Math.abs(r.y1 - g.y1) < EPS && r.x0 < g.xs - EPS) len += Math.min(r.x1, g.xs) - r.x0;
    if (g.startGable && Math.abs(r.x0 - g.xa) < EPS) len += r.y1 - r.y0;
    if (Math.abs(r.x1 - g.xb) < EPS) len += r.y1 - r.y0;
  } else {
    len += 2 * (r.y1 - r.y0);
    if (g.endGable && Math.abs(r.y1 - (g.y1 + g.arm1)) < EPS) len += r.x1 - r.x0;
  }
  return len;
}

type Seg = [number, number, number, number];
/** Seite einer Fassadenstrecke: außen (y0 und Außenfassade des zweiten Arms), innen (Hof der Drehung), Giebel am Anfang / Ende */
type SegSide = 'outer' | 'inner' | 'gable0' | 'gable1';

/** Fassadenstrecken eines Rechtecks mit ihrer Seite (wie facadeOf, aber als Strecken) */
function facadeSegsSided(g: CornerGeom, r: CRect): { sg: Seg; side: SegSide }[] {
  const out: { sg: Seg; side: SegSide }[] = [];
  if (r.f === 0) {
    if (Math.abs(r.y0 - g.y0) < EPS) out.push({ sg: [r.x0, r.y0, r.x1, r.y0], side: 'outer' });
    if (Math.abs(r.y1 - g.y1) < EPS && r.x0 < g.xs - EPS) out.push({ sg: [r.x0, r.y1, Math.min(r.x1, g.xs), r.y1], side: 'inner' });
    if (g.startGable && Math.abs(r.x0 - g.xa) < EPS) out.push({ sg: [r.x0, r.y0, r.x0, r.y1], side: 'gable0' });
    if (Math.abs(r.x1 - g.xb) < EPS) out.push({ sg: [r.x1, r.y0, r.x1, r.y1], side: 'outer' });
  } else {
    out.push({ sg: [r.x0, r.y0, r.x0, r.y1], side: 'inner' }, { sg: [r.x1, r.y0, r.x1, r.y1], side: 'outer' });
    if (g.endGable && Math.abs(r.y1 - (g.y1 + g.arm1)) < EPS) out.push({ sg: [r.x0, r.y1, r.x1, r.y1], side: 'gable1' });
  }
  return out;
}

/** Fassadenstrecken eines Rechtecks (wie facadeOf, aber als Strecken) */
function facadeSegs(g: CornerGeom, r: CRect): Seg[] {
  return facadeSegsSided(g, r).map((x) => x.sg);
}

/** ruhige Seite einer Fassadenstrecke nach Regel UMW-L12 (ohne Lärmangabe: jede) */
function quietSide(g: CornerGeom, side: SegSide): boolean {
  const n = g.noise;
  if (!n) return true;
  if (side === 'outer') return n.loud !== 'y0';
  if (side === 'inner') return n.loud !== 'y1';
  return side === 'gable0' ? n.gableQuiet[0] : n.gableQuiet[1];
}

/**
 * Hat das Feld eine Fassade an einer ruhigen Seite (Regel UMW-L12)? Seiten: im ersten Arm y0 und die Außenfassade des zweiten Arms
 * (x = xb) außen, y1 (bis xs) innen; im zweiten Arm x = xb außen, x = xb − D innen; Giebel nach `gableQuiet`.
 */
export function quietFacade(g: CornerGeom, cells: readonly CRect[]): boolean {
  return !g.noise || cells.some((c) => facadeSegsSided(g, c).some((x) => quietSide(g, x.side)));
}

/**
 * Ruhige Fassade der Regel UMW-L12 im Eckmodul: Länge und Fensterplätze an ihr für das ganze Eckmodul. Ruhig sind im Blockrand nur die
 * Hoffassade des ersten Arms vor der Innenecke (xa … xs) und die Innenfassade des zweiten Arms (Länge arm1) – das Eckquadrat (xs … xb)
 * hat keine Hoffassade, seine Innenseite stößt an den zweiten Arm. Die Zahl ist eine Obergrenze für Schlafräume mit Fenster zur ruhigen
 * Seite, keine für Wohnungen: welche Wohnungen die Fensterplätze nutzen, entscheidet die Teilung (gemessen je Modul in Teilung.noise:
 * andere Kernlagen `coreAlt`, 4-Zi mit ruhiger Fassade `l4Quiet`, eine Wohnung mehr/weniger `unitsAlt`).
 */
export function cornerQuietBound(g: CornerGeom): { quietFacadeM: number; quietSlots: number } {
  if (!g.noise) return { quietFacadeM: 0, quietSlots: 0 };
  const DA = g.armD ?? g.y1 - g.y0;
  const cells: CRect[] = [
    { f: 0, x0: g.xa, x1: g.xs, y0: g.y0, y1: g.y1 },
    { f: 0, x0: g.xs, x1: g.xb, y0: g.y0, y1: g.y1 },
    { f: 1, x0: g.xb - DA, x1: g.xb, y0: g.y1, y1: g.y1 + g.arm1 },
  ];
  const quietFacadeM = cells.flatMap((c) => facadeSegsSided(g, c)).filter((x) => quietSide(g, x.side)).reduce((s, x) => s + Math.hypot(x.sg[2] - x.sg[0], x.sg[3] - x.sg[1]), 0);
  return { quietFacadeM, quietSlots: windowPlaces(g, cells, (side) => quietSide(g, side)) };
}

/** Schlafräume einer Liste von Wohnungstypen (1 Zi 0 … 4 Zi 3) */
export function bedroomsOf(types: readonly string[]): number {
  return types.reduce((s, t) => s + (BEDROOMS[t] ?? 0), 0);
}

/** Schlafräume je Typ (Aufenthaltsräume ohne den Wohnraum bzw. die Wohnküche): 1 Zi 0 … 4 Zi 3 */
const BEDROOMS: Record<string, number> = { Studio: 0, '1-bed': 1, '2-bed': 2, '3-bed': 3 };

/**
 * Schlafräume eines Felds, die keinen Fensterplatz an einer ruhigen Fassade finden (Regel UMW-L12, Schätzung wie Regel D:
 * Fensterplätze je zusammenhängendem ruhigen Fassadenabschnitt). 0 ohne Lärmangabe.
 */
export function loudBedrooms(g: CornerGeom, cells: readonly CRect[], type: UnitType): number {
  if (!g.noise) return 0;
  return Math.max(0, (BEDROOMS[type] ?? 0) - windowPlaces(g, cells as CRect[], (side) => quietSide(g, side)));
}

/** Fensterplätze eines Felds: je zusammenhängendem Fassadenabschnitt floor((Länge − 0,25) / 2,9); `keep` wählt die Seiten */
export function windowPlaces(g: CornerGeom, cells: CRect[], keep?: (side: SegSide) => boolean): number {
  const segs = cells.flatMap((c) => facadeSegsSided(g, c)).filter((x) => !keep || keep(x.side)).map((x) => x.sg);
  const parent = segs.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i] as number)));
  const touch = (a: Seg, b: Seg): boolean => {
    const pa: [number, number][] = [[a[0], a[1]], [a[2], a[3]]];
    const pb: [number, number][] = [[b[0], b[1]], [b[2], b[3]]];
    if (pa.some((p) => pb.some((q) => Math.abs(p[0] - q[0]) < 1e-4 && Math.abs(p[1] - q[1]) < 1e-4))) return true;
    // kollineare Überlappung
    const horizA = Math.abs(a[1] - a[3]) < EPS;
    const horizB = Math.abs(b[1] - b[3]) < EPS;
    if (horizA && horizB && Math.abs(a[1] - b[1]) < 1e-4) return Math.min(Math.max(a[0], a[2]), Math.max(b[0], b[2])) - Math.max(Math.min(a[0], a[2]), Math.min(b[0], b[2])) > 1e-4;
    if (!horizA && !horizB && Math.abs(a[0] - b[0]) < 1e-4) return Math.min(Math.max(a[1], a[3]), Math.max(b[1], b[3])) - Math.max(Math.min(a[1], a[3]), Math.min(b[1], b[3])) > 1e-4;
    return false;
  };
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) if (touch(segs[i] as Seg, segs[j] as Seg)) parent[find(i)] = find(j);
  const len = new Map<number, number>();
  segs.forEach((sg, i) => len.set(find(i), (len.get(find(i)) ?? 0) + Math.hypot(sg[2] - sg[0], sg[3] - sg[1])));
  let n = 0;
  for (const L of len.values()) n += Math.max(0, Math.floor((L - WINDOW_SLOT_WALL + 1e-6) / WINDOW_SLOT));
  return n;
}

/**
 * Feld liegt nur im Band vor dem Kern – einseitig belichtet, 5,9–6,4 m tief. Eine 4-Zi-Wohnung plant der Generator dort
 * nicht (Messung 13.11.2026, Staging-U: 14,90 × 6,28/6,40 m „kein Grundriss“); das Band wird stattdessen geteilt.
 */
function shallowBandOnly(g: CornerGeom, cells: CRect[]): boolean {
  return !g.coreAt && cells.every((c) => c.f === 0 && c.y1 <= g.fyi + EPS);
}

/** Ist der Typ `t` für ein Feld dieser Fläche und Fassade bei dieser Gebäudetiefe ableitbar (Regel D/E)? */
function typeFeasible(g: CornerGeom, cells: CRect[], area: number, t: UnitType): boolean {
  if (windowPlaces(g, cells) < (HABITABLE[t] ?? 1)) return false;
  // einseitiges Feld nur im Band vor dem Kern: eine 4-Zi-Wohnung plant der Generator dort nicht (Messung 13.11.2026,
  // Staging-U mit 5 Geschossen: Band 14,90 × 6,28–6,40 m „kein Grundriss“) – das Band wird stattdessen geteilt (Vier-/Fünfspänner)
  if (t === '3-bed' && shallowBandOnly(g, cells)) return false;
  // einseitiges Einzelfeld (an genau einer der beiden Fassaden, nicht durchgesteckt): gegen den Abschnitts-Atlas prüfen – er misst den
  // Generator auf echten Abschnitten (13.11.2026: 2 Zi 9,78 × 5,40 m mit Eingang an der Stirnseite ist zu knapp); Breite auf
  // das Atlasraster abgerundet (gerundet zählte 9,78 m als die planbare 10-m-Zelle)
  if (cells.length === 1) {
    const c = cells[0] as CRect;
    const atFront = Math.abs(c.y0 - g.y0) < EPS;
    const atBack = Math.abs(c.y1 - g.y1) < EPS;
    if (c.f === 0 && atFront !== atBack && sectionFeasible('single', t, Math.floor((c.x1 - c.x0) / SECTION_ATLAS_GRID + 1e-6) * SECTION_ATLAS_GRID, c.y1 - c.y0) === false) return false;
  }
  // Fassadenverhältnis und Nettofläche sind an den Messungen ab 12,5 m Innentiefe kalibriert; darunter gelten die Flächenbänder
  if (g.y1 - g.y0 < NET_CHECK_FROM_DEPTH - EPS) return true;
  if (cells.reduce((sum, c) => sum + facadeOf(g, c), 0) < (FACADE_PER_AREA[t] ?? 0) * area - EPS) return false;
  return area * NET_FACTOR >= ((MIN_PROGRAM[t] ?? 0) + (INNER_CIRC[t] ?? 0)) * (PROGRAM_SLACK[t] ?? 1);
}

/** Typ nach Fläche, tiefenbewusst zurückgestuft (Regel E); null, wenn kein Typ ableitbar */
/** Feld an mehr als einer Fassadenrichtung bzw. an beiden Längsfassaden (durchgesteckt oder über Eck) */
function litTwoSides(g: CornerGeom, cells: CRect[]): boolean {
  const segs = cells.flatMap((c) => facadeSegs(g, c).map((sg) => ({ f: c.f, sg })));
  const kinds = new Set(segs.map(({ f, sg }) => (Math.abs(sg[1] - sg[3]) < EPS ? `${f}h${sg[1].toFixed(3)}` : `${f}v${sg[0].toFixed(3)}`)));
  return kinds.size > 1;
}

/**
 * Nutzer 14.11.2026 (4-Zi-Eckmuster EK-4Zi-L-a): ein L-Feld, lang und flach, mit Kerbe (Podest) in einer Ecke und an zwei
 * Fassadenrichtungen – Maße wie die requires-Bedingung des Musters (12,15 × 8,15 m bei Kerbe 5,6 × 2,25 m), etwas Toleranz für
 * Wand- und Rasterunterschiede.
 */
export function l4FlatFits(g: CornerGeom, cells: CRect[]): boolean {
  if (g.l4Ok === false || !cells.length || !litTwoSides(g, cells)) return false;
  const x0 = Math.min(...cells.map((c) => c.x0));
  const y0 = Math.min(...cells.map((c) => c.y0));
  const x1 = Math.max(...cells.map((c) => c.x1));
  const y1 = Math.max(...cells.map((c) => c.y1));
  if (new Set(cells.map((c) => c.f)).size > 1) return false;
  const w = x1 - x0;
  const h = y1 - y0;
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  const cover = cells.reduce((s, c) => s + rectArea(c), 0) / (w * h);
  return long >= L4_FLAT_LONG[0] - EPS && long <= L4_FLAT_LONG[1] + EPS && short >= L4_FLAT_SHORT[0] - EPS && short <= L4_FLAT_SHORT[1] + EPS && cover >= 0.78 && cover <= 0.9;
}
/** Liegt der Kern in der Kerbe des L-Felds (Hüllrechteck des Felds überdeckt den Kern um mehr als 0,5 m)? */
function l4NotchAtCore(g: CornerGeom, rects: readonly CRect[]): boolean {
  const f0 = rects.filter((r) => r.f === 0);
  if (!f0.length) return false;
  const x0 = Math.min(...f0.map((r) => r.x0));
  const x1 = Math.max(...f0.map((r) => r.x1));
  const y0 = Math.min(...f0.map((r) => r.y0));
  const y1 = Math.max(...f0.map((r) => r.y1));
  const k = cornerCoreRect(g);
  return Math.min(x1, k.x1) - Math.max(x0, k.x0) > 0.5 && Math.min(y1, k.y1) - Math.max(y0, k.y0) > 0.5;
}

// Maßfamilie, die der Generator nachweislich plant (Eck-Matrix 14.11.2026: 9,0 × 6,1–6,35 m + 5,75 × 5,65–5,9 m, Umriss ≈ 12 × 9 m);
// andere L-Formen (12,5 × 7,65, 3,98 × 12 + 5,5 × 6,35 …) planten nicht
const L4_FLAT_LONG: [number, number] = [11.7, 12.4];
const L4_FLAT_SHORT: [number, number] = [8.7, 9.4];

function typeForField(g: CornerGeom, cells: CRect[], area: number): UnitType | null {
  // 4-Zi-Eckmuster: im Überlapp der Bänder (3 Zi bis 84, 4 Zi ab 80 m²) wird das passende flache L-Feld 4 Zi
  if (area >= UNIT_SIZES['3-bed'].min - EPS && area <= UNIT_SIZES['3-bed'].max + EPS && l4FlatFits(g, cells) && typeFeasible(g, cells, area, '3-bed')) return '3-bed';
  // Nutzer 13.11.2026: 1 Zi nur einseitig belichtet – durchgesteckte und Eckfelder sind mindestens 2 Zi
  const minType: UnitType = litTwoSides(g, cells) ? '1-bed' : 'Studio';
  // einseitiges Band vor dem Kern: höchstens 3 Zi innerhalb ihres Bands, keine Rückstufung mit Toleranz (Messung 13.11.2026:
  // 86,8 m² als 3 Zi → Generator 90 m² mit überzogenen Räumen) – ein größeres Band wird geteilt
  if (shallowBandOnly(g, cells) && area > UNIT_SIZES['2-bed'].max + EPS) return null;
  let t = unitTypeForArea(area);
  if (t === 'Studio' && minType !== 'Studio') t = area >= UNIT_SIZES['1-bed'].min * 0.9 - EPS ? '1-bed' : null;
  while (t) {
    if (typeFeasible(g, cells, area, t)) return t;
    const i = ASC.indexOf(t);
    if (i <= ASC.indexOf(minType)) return null;
    const smaller = ASC[i - 1] as UnitType;
    if (area > UNIT_SIZES[smaller].max * DOWNGRADE_BAND + EPS) return null;
    t = smaller;
  }
  return null;
}

/** Länge des Kontakts eines Rechtecks mit dem Kern (Toleranz wie coreContact: Trennwand/Schachtwand) */
function contactOf(g: CornerGeom, r: CRect, tol = 0.5): number {
  const ov = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
  let best = 0;
  if (g.coreAt) {
    // Kern an der Außenseite: Kernseiten (Podest an der Oberkante) und Oberkante (über den Schacht hinweg, Toleranz wie das Band)
    if (r.f === 1) return 0;
    const k = cornerCoreRect(g);
    const land0 = g.landD === undefined ? k.y0 : k.y1 - g.landD;
    if (Math.abs(r.x1 - k.x0) <= tol) best = Math.max(best, ov(r.y0, r.y1, land0, k.y1));
    if (Math.abs(r.x0 - k.x1) <= tol) best = Math.max(best, ov(r.y0, r.y1, land0, k.y1));
    if (r.y0 >= k.y1 - EPS && r.y0 - k.y1 <= tol) best = Math.max(best, ov(r.x0, r.x1, k.x0, k.x1));
    return best;
  }
  const stich = g.stich ?? 0;
  const landTop = g.landD === undefined ? g.y1 : g.coreY0 + g.landD;
  // Arm 1 liegt am Kern an; einen Eingang hat sie dort nur über den Stichflur des Eckkerns (Querkern: Treppe/Aufzug an der Oberseite)
  if (r.f === 1) return stich > 0 && Math.abs(r.y0 - g.y1) <= tol ? ov(r.x0, r.x1, g.cx1 - stich, g.cx1) : 0;
  if (Math.abs(r.x1 - g.cx0) <= tol) best = Math.max(best, ov(r.y0, r.y1, g.coreY0, landTop));
  if (Math.abs(r.x0 - g.cx1) <= tol) best = Math.max(best, ov(r.y0, r.y1, g.coreY0, stich > 0 ? g.y1 : landTop));
  if (r.y1 <= g.coreY0 + EPS && g.coreY0 - r.y1 <= tol) best = Math.max(best, ov(r.x0, r.x1, g.cx0, g.cx1));
  return best;
}

/** Zerlegung der Vereinigung von Rechtecken (Rahmen 0) in ≤ 2 Rechtecke; bevorzugt die mit der größten kleinsten Seite */
function decompose(cells: CRect[]): CRect[] | null {
  if (!cells.length) return [];
  const bb = (rs: CRect[]): CRect => {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const r of rs) {
      if (r.x0 < x0) x0 = r.x0;
      if (r.x1 > x1) x1 = r.x1;
      if (r.y0 < y0) y0 = r.y0;
      if (r.y1 > y1) y1 = r.y1;
    }
    return { f: 0, x0, x1, y0, y1 };
  };
  const total = cells.reduce((s, r) => s + rectArea(r), 0);
  const whole = bb(cells);
  if (Math.abs(rectArea(whole) - total) < 1e-4) return [whole];
  let best: CRect[] | null = null;
  let bestShort = -1;
  const tryCut = (axis: 'x' | 'y', at: number): void => {
    const lo: CRect[] = [];
    const hi: CRect[] = [];
    for (const r of cells) {
      if (axis === 'x' ? r.x1 <= at + EPS : r.y1 <= at + EPS) lo.push(r);
      if (axis === 'x' ? r.x0 >= at - EPS : r.y0 >= at - EPS) hi.push(r);
    }
    if (lo.length + hi.length !== cells.length || !lo.length || !hi.length) return;
    const a = bb(lo);
    const b = bb(hi);
    const areaLo = lo.reduce((s, r) => s + rectArea(r), 0);
    const areaHi = hi.reduce((s, r) => s + rectArea(r), 0);
    if (Math.abs(rectArea(a) - areaLo) > 1e-4 || Math.abs(rectArea(b) - areaHi) > 1e-4) return;
    const short = Math.min(a.x1 - a.x0, a.y1 - a.y0, b.x1 - b.x0, b.y1 - b.y0);
    if (short > bestShort + EPS) {
      bestShort = short;
      best = [a, b];
    }
  };
  for (const r of cells) {
    tryCut('x', r.x0);
    tryCut('x', r.x1);
    tryCut('y', r.y0);
    tryCut('y', r.y1);
  }
  return best;
}

const adjacent = (a: CRect, b: CRect, minLen = 1): boolean => {
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (a.f !== b.f) {
    // Arm 1 liegt über der Oberkante des ersten Strips (y1): berührt die Zellen, deren Oberkante y1 ist
    const lower = a.f === 0 ? a : b;
    const upper = a.f === 0 ? b : a;
    return Math.abs(lower.y1 - upper.y0) < EPS && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) >= minLen;
  }
  if (ox >= minLen - EPS && (Math.abs(a.y1 - b.y0) < EPS || Math.abs(b.y1 - a.y0) < EPS)) return true;
  if (oy >= minLen - EPS && (Math.abs(a.x1 - b.x0) < EPS || Math.abs(b.x1 - a.x0) < EPS)) return true;
  return false;
};

/** Gültigkeit einer Zellgruppe als Feld (Regeln A–D); null, wenn ungültig */
function evaluateGroup(g: CornerGeom, cells: CRect[], mode: SearchMode): CornerField | null {
  // zusammenhängend
  const seen = new Set<number>([0]);
  const stack = [0];
  while (stack.length) {
    const i = stack.pop()!;
    cells.forEach((c, j) => {
      if (!seen.has(j) && adjacent(cells[i]!, c)) {
        seen.add(j);
        stack.push(j);
      }
    });
  }
  if (seen.size !== cells.length) return null;
  const f0 = cells.filter((c) => c.f === 0);
  const f1 = cells.filter((c) => c.f === 1);
  // Arm 1 hat nur über ein Bein am Kern ihren Eingang (strict: das gemessene Bein, siehe LEG_*)
  const leg = f1.length && f0.length === 1 ? f0[0]! : null;
  // Eckkern mit Stichflur: Arm 1 allein hat ihren Eingang am Ende des Stichflurs, ein Bein braucht sie nicht
  if (mode !== 'free' && f1.length && !((g.stich ?? 0) > 0 && !f0.length)) {
    const heights = mode === 'measured' ? LEG_HEIGHTS : STRIP_HEIGHTS;
    const legOk = !!leg && Math.abs(leg.x0 - g.cx1) < 1e-3 && Math.abs(leg.y1 - g.y1) < 1e-3 && heights.some((h) => Math.abs(leg.y1 - leg.y0 - h) < 1e-3);
    if (!legOk) return null;
  }
  const dec = decompose(f0);
  if (!dec) return null;
  const rects = [...dec, ...f1.map((c) => ({ ...c }))];
  if (rects.length > 2) return null;
  for (const r of rects) {
    const stripLeg = mode === 'strip' && leg && r.f === 0 && Math.abs(r.y0 - leg.y0) < 1e-3 && Math.abs(r.x0 - leg.x0) < 1e-3;
    if (!stripLeg && Math.min(r.x1 - r.x0, r.y1 - r.y0) < MIN_PIECE - EPS) return null;
  }
  const area = rects.reduce((s, r) => s + rectArea(r), 0);
  // letzter Ausweg (freier Durchgang, Innentiefe < 12,5 m): ein echtes 4-Zi-L-Feld bleibt wie bisher zugelassen (mit Strafe in der Auswahl), ohne Rückstufung;
  // ab 12,5 m Innentiefe plant der Generator es nicht (Messung 13.11.2026, 88 m², 9,65 × 12,80 m)
  // Nutzer 13.11.2026 (nur noch Eingänge am Podest): die frühere Ausnahme „4-Zi-L-Feld im freien Durchgang“ plant der
  // Generator nicht (Matrix: 12,65 × 6,78 m, 12,30 × 11,53 m „kein Grundriss“) – ohne regelkonforme Teilung wählt die Engine
  // eine andere Variante (z. B. mit vier Wohnungen am Eckkern mit Stichflur)
  const lastResortL4 = false;
  const type = lastResortL4 ? ('3-bed' as UnitType) : typeForField(g, cells, area);
  if (!type) return null;
  // kein 4-Zi-L-Feld ableitbar (Messung); gilt auch, wenn der Typ tiefenbewusst zurückgestuft würde (Messung 13.11.2026: L-Feld > 84 m²
  // als 3 Zi, 4,45 m Streifen + Feld vor dem Kern, 88 m², 9,65 × 12,80 m, plant nicht); nur im freien Durchgang bleibt ein echtes
  // 4-Zi-L-Feld erlaubt
  if ((unitTypeForArea(area) === '3-bed' || type === '3-bed') && rects.length > 1 && !l4FlatFits(g, cells)) return null;
  // Regel UMW-L12: ein 4-Zi-L-Feld nur mit der Kerbe am Kern (wie EK-4Zi-L-a); ein flaches L mit der Kerbe an einer Nachbarwohnung
  // plant der Generator nicht (Leipziger 1, B0 16.11.2026: 9,03 × 12,30 m „kein Grundriss“)
  if (g.noise && type === '3-bed' && rects.length > 1 && !l4NotchAtCore(g, rects)) return null;
  if (Math.max(...rects.map((r) => contactOf(g, r))) < g.door - EPS) return null;
  // Fassadenlänge: Summe über die Zellen (die Zerlegung teilt Fassadenkanten nicht)
  const facade = cells.reduce((s, c) => s + facadeOf(g, c), 0);
  const need = ASC.indexOf(type) >= 2 ? FACADE_MIN_LARGE : FACADE_MIN_SMALL;
  if (facade < need - EPS) return null;
  if (g.fieldOk && !g.fieldOk(rects)) return null;
  // Regel UMW-L12: kein Feld nur an der lauten Seite (Stufe 'studio': außer 1-Zi-Feldern ohne eigenen Schlafraum)
  if (g.noise && g.noise.stage !== 'min' && !quietFacade(g, cells) && (g.noise.stage === 'strict' || type !== 'Studio')) return null;
  if (g.l4QuietOnly && type === '3-bed' && !quietFacade(g, cells)) return null;
  groupCells.set(rects, cells);
  return { rects, area, type, facade };
}

/** Zellen eines ausgewerteten Felds (für die nachträgliche Typ-Rückstufung der Teilung) */
const groupCells = new WeakMap<CRect[], CRect[]>();

/**
 * D-11 auf Teilungsebene (nur schiefe Ecke): Σ Mindestflächen ≤ Grenze – wenn nicht, werden Felder zurückgestuft (größte Ersparnis
 * zuerst), sofern Fläche, Fassade und Nettofläche den kleineren Typ tragen (Regel E); null, wenn es nicht reicht.
 */
function fitProgram(g: CornerGeom, fields: CornerField[]): CornerField[] | null {
  const limit = D11_SKEW * fields.reduce((sum, f) => sum + f.area, 0);
  const out = fields.map((f) => ({ ...f }));
  const total = (): number => out.reduce((sum, f) => sum + (BAND_MIN[f.type] ?? 0), 0);
  while (total() > limit + EPS) {
    let bestI = -1;
    let bestSave = 0;
    out.forEach((f, i) => {
      const k = ASC.indexOf(f.type);
      if (k <= 0) return;
      const smaller = ASC[k - 1] as UnitType;
      if (f.area > UNIT_SIZES[smaller].max * DOWNGRADE_BAND + EPS) return;
      const cells = groupCells.get(f.rects);
      if (!cells || !typeFeasible(g, cells, f.area, smaller)) return;
      const save = (BAND_MIN[f.type] ?? 0) - (BAND_MIN[smaller] ?? 0);
      if (save > bestSave) {
        bestSave = save;
        bestI = i;
      }
    });
    if (bestI < 0) return null;
    out[bestI]!.type = ASC[ASC.indexOf(out[bestI]!.type) - 1] as UnitType;
  }
  return out;
}

/** Prüft beliebige Rechtecke eines (alten) Felds gegen die Regeln A–D; Anzahl verletzter Regeln */
export function fieldViolations(g: CornerGeom, rects: CRect[]): number {
  let bad = 0;
  if (rects.length > 2) bad++;
  if (rects.some((r) => Math.min(r.x1 - r.x0, r.y1 - r.y0) < MIN_PIECE - EPS)) bad++;
  const area = rects.reduce((s, r) => s + rectArea(r), 0);
  const type = unitTypeForArea(area);
  if (!type) bad++;
  if (Math.max(0, ...rects.map((r) => contactOf(g, r))) < g.door - EPS) bad++;
  const need = type && ASC.indexOf(type) >= 2 ? FACADE_MIN_LARGE : FACADE_MIN_SMALL;
  if (rects.reduce((s, r) => s + facadeOf(g, r), 0) < need - EPS) bad++;
  return bad;
}

export function cornerFieldType(area: number): UnitType {
  return unitTypeForArea(area) ?? (area > CORNER_MAX_AREA ? '3-bed' : 'Studio');
}

type SearchMode = 'measured' | 'strip' | 'free';

const cache = new Map<string, CornerField[] | null>();

/**
 * Beste Teilung des Eckmoduls in `shares.length` Felder (Regeln A–D) oder null. Die Felder zielen auf die Flächen der
 * Nennwerte `shares`. Zuerst mit dem gemessenen Bein der Arm-1-Wohnung (strict), sonst mit beliebigem Bein.
 */
export function divideCorner(g: CornerGeom, shares: number[]): CornerField[] | null {
  const gKey = [g.xa, g.xs, g.xb, g.cx0, g.cx1, g.y0, g.y1, g.fyi, g.coreY0, g.arm1, g.armD ?? -1, g.startGable, g.endGable, g.door, g.landD ?? -1, g.stich ?? 0, g.variant ?? '', g.l4Ok === false ? 'no4' : '', g.coreAt ?? '', g.l4QuietOnly ? 'q4' : '', ...(g.noise ? [`n${g.noise.loud}${g.noise.gableQuiet.map(Number).join('')}${g.noise.stage}${g.noise.keepTypes ?? ''}`] : [])].map((v) => (typeof v === 'number' ? v.toFixed(3) : String(v))).join('|');
  const key = [gKey, ...(g.exclude ?? []).map((x) => `x${x}`), ...shares.map((v) => v.toFixed(3))].join('|');
  if (cache.has(key)) return cache.get(key)!;
  // schiefe Ecke (rektifizierter Rahmen, `variant` gesetzt): zuerst das Streifen-Bein – das gemessene L-Bein (4,35 m) plant der
  // Generator nach dem Zurückdrehen seltener (Matrix 12.11.2026: 75 statt 74 saubere Abschnitte, Tiefe 11,5 m / 96°)
  if (g.coreAt) {
    const out = searchOuter(g, shares, gKey);
    cache.set(key, out);
    return out;
  }
  const res = g.variant
    ? search(g, shares, 'strip', gKey) ?? search(g, shares, 'measured', gKey) ?? search(g, shares, 'free', gKey)
    : search(g, shares, 'measured', gKey) ?? search(g, shares, 'strip', gKey) ?? search(g, shares, 'free', gKey);
  // Rückfall (Nutzer 13.12.2026, Leipziger 1: „ein Ecktreppenhaus erschließt vier Wohnungen in beiden Schenkeln“): ist das Stück vor dem
  // Kern lang (U-Ecke 16,8/11,4 m bei 13 m: 10,15 m), trägt es ungeteilt keine Wohnung – Schnitte dort wie bei Lärm (Regel UMW-L12);
  // sonst fiel die Ecke auf die alte Teilung mit zwei L-Wohnungen ohne Grundriss
  const res2 = res ?? (g.noise ? null : search(g, shares, g.variant ? 'strip' : 'measured', gKey, true) ?? search(g, shares, 'free', gKey, true));
  cache.set(key, res2);
  return res2;
}

/**
 * Bewertete Feldgruppen je Geometrie, Suchmodus und Zellraster – unabhängig von den Nennwerten `shares`. Die Variantenwahl
 * (building.ts) teilt dieselbe Ecke mit vielen Nennwert-Sätzen; ohne diesen Speicher wurde jede Gruppe für jeden Satz neu
 * bewertet (Ecken mit zwei Tiefen: über 1 s je Gebäude).
 */
const groupCache = new Map<string, Map<number, CornerField | null>>();

function search(g: CornerGeom, shares: number[], mode: SearchMode, gKey?: string, leftCuts = false): CornerField[] | null {
  const N = shares.length;
  const D = g.y1 - g.y0;
  const DA = g.armD ?? D;
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  // Schnittkandidaten x: im Band vor dem Kern (nur Unterreihe), an der Kernkante und rechts davon (beide Reihen)
  const cands = new Set<number>();
  const lo = g.xs + MIN_PIECE;
  const hi = g.cx1 - g.door;
  // gemessen (12.11.2026): der Schnitt an der Kernflanke – das Band vor dem Kern behält genau den Türkontakt – leitet der
  // Generator in allen Eckabschnitten ab, die Schnitte 3,5 m und Mitte nicht (EV-FLUR-STICH); nur der freie Durchgang probiert sie
  if (hi >= lo - EPS) for (const v of mode === 'free' ? [lo, (lo + hi) / 2, hi] : [hi]) cands.add(r3(v));
  // ungerundet: die Zellen oben (upperB) beginnen bei g.cx1 – ein auf 3 Stellen gerundeter Schnitt ließe bei schiefen Ecken (cx1 = xs + coreW mit krummem xs) 0,4 mm Spalt und verwürfe jede Teilung
  if (g.cx1 - g.xs >= MIN_PIECE) cands.add(g.cx1);
  const sideW = g.xb - g.cx1;
  if (sideW >= 2 * MIN_PIECE - EPS) {
    const ws = mode === 'measured' ? LEG_WIDTHS : mode === 'free' ? [MIN_PIECE, sideW / 2, sideW - MIN_PIECE] : [];
    for (const w of ws) if (w >= MIN_PIECE - EPS && sideW - w >= MIN_PIECE - EPS) cands.add(r3(g.cx1 + w));
  }
  const list = [...cands].sort((a, b) => a - b);
  const cutSets: number[][] = [[]];
  list.forEach((a, i) => {
    cutSets.push([a]);
    for (let j = i + 1; j < list.length; j++) if ((list[j] as number) - a >= MIN_PIECE - EPS) cutSets.push([a, list[j] as number]);
  });
  // Querschnitt der Seite neben dem Kern: der obere Teil (das Bein von Arm 1) ist mindestens MIN_PIECE hoch
  const ymOpts: (number | null)[] = mode === 'free' ? [null] : [];
  for (const h of mode === 'measured' ? LEG_HEIGHTS : mode === 'strip' ? STRIP_HEIGHTS : [MIN_PIECE, 4, 4.5, 5, 5.5]) {
    const ym = g.y1 - h;
    if (ym - g.fyi >= 0.5 && (mode === 'strip' || g.y1 - ym >= MIN_PIECE - EPS)) ymOpts.push(r3(ym));
  }
  if (!ymOpts.length) return null;
  const armT: CRect = { f: 1, x0: g.xb - DA, x1: g.xb, y0: g.y1, y1: g.y1 + g.arm1 };
  const totalArea = (g.xs - g.xa) * D + (g.xb - g.xs) * (g.fyi - g.y0) + (g.xb - g.cx1) * (g.y1 - g.fyi) + rectArea(armT);
  const sumShares = shares.reduce((a, b) => a + b, 0) || 1;
  const wantSorted = shares.map((s) => (totalArea * s) / sumShares).sort((a, b) => a - b);
  let best: { cost: number; fields: CornerField[] } | null = null;
  // Regel UMW-L12: zusätzlich Schnitte im Stück vor dem Kern (xa … xs), damit dort durchgesteckte Felder entstehen, die ein Band an
  // der lauten Seite bis an den Kern mitnehmen (L-Feld mit Fassade an der ruhigen Seite)
  const leftOpts: (number | null)[] = [null];
  // Rückfall ohne Lärm (leftCuts): Schnitte wie bei Lärm und eine durchgesteckte Wohnung am Anfang des Stücks, 5–6,5 m breit
  const leftVals = g.noise ? [g.xa + MIN_PIECE, g.xs - MIN_PIECE, (g.xa + g.xs) / 2, g.xs - 4.5, g.xs - 5.5] : leftCuts ? [g.xa + MIN_PIECE, g.xs - MIN_PIECE, (g.xa + g.xs) / 2, g.xs - 4.5, g.xs - 5.5, ...[5, 5.5, 6, 6.5].map((w) => g.xa + w)] : [];
  for (const v of leftVals) {
    const c = r3(v);
    if (c - g.xa >= MIN_PIECE - EPS && g.xs - c >= MIN_PIECE - EPS && !leftOpts.some((o) => o !== null && Math.abs(o - c) < 0.05)) leftOpts.push(c);
  }
  for (const xl of leftOpts) for (const cuts of cutSets) for (const ym of ymOpts) {
    const lowerB = [g.xs, ...cuts, g.xb];
    const cells: CRect[] = [];
    if (g.xs - g.xa > EPS) {
      for (const [a, b] of xl === null ? [[g.xa, g.xs]] : [[g.xa, xl], [xl, g.xs]]) {
        cells.push({ f: 0, x0: a as number, x1: b as number, y0: g.y0, y1: g.fyi });
        cells.push({ f: 0, x0: a as number, x1: b as number, y0: g.fyi, y1: g.y1 });
      }
    }
    for (let i = 0; i + 1 < lowerB.length; i++) cells.push({ f: 0, x0: lowerB[i] as number, x1: lowerB[i + 1] as number, y0: g.y0, y1: g.fyi });
    const upperB = [g.cx1, ...cuts.filter((c) => c > g.cx1 + EPS), g.xb];
    for (let i = 0; i + 1 < upperB.length; i++) {
      const x0 = upperB[i] as number;
      const x1 = upperB[i + 1] as number;
      if (x1 - x0 <= EPS) continue;
      if (ym === null) cells.push({ f: 0, x0, x1, y0: g.fyi, y1: g.y1 });
      else {
        cells.push({ f: 0, x0, x1, y0: g.fyi, y1: ym });
        cells.push({ f: 0, x0, x1, y0: ym, y1: g.y1 });
      }
    }
    cells.push(armT);
    const memoKey = gKey === undefined ? null : `${gKey}|${mode}|${cuts.join(',')}|${ym ?? 'n'}${xl === null ? '' : `|l${xl}`}`;
    best = bestPartition(g, cells, N, mode, memoKey, wantSorted, best);
  }
  return best ? (best as { cost: number; fields: CornerField[] }).fields : null;
}

/** beste Teilung einer Zellmenge in N Felder (Regeln A–D, Kosten wie {@link search}); `best` ist der bisher beste Stand */
function bestPartition(
  g: CornerGeom,
  cells: CRect[],
  N: number,
  mode: SearchMode,
  memoKey: string | null,
  wantSorted: number[],
  best: { cost: number; fields: CornerField[] } | null,
): { cost: number; fields: CornerField[] } | null {
  const n = cells.length;
  if (n < N) return best;
  let memo = memoKey === null ? undefined : groupCache.get(memoKey);
  if (!memo) {
    memo = new Map<number, CornerField | null>();
    if (memoKey !== null) {
      if (groupCache.size > 4000) groupCache.clear();
      groupCache.set(memoKey, memo);
    }
  }
  const groups = memo;
  const groupOf = (mask: number): CornerField | null => {
    if (groups.has(mask)) return groups.get(mask)!;
    const r = evaluateGroup(g, cells.filter((_, i) => mask & (1 << i)), mode);
    groups.set(mask, r);
    return r;
  };
  const chosen: CornerField[] = [];
  const rec = (remaining: number): void => {
    if (remaining === 0) {
      if (chosen.length !== N) return;
      if (g.exclude?.length && g.exclude.includes(divisionSignature(chosen))) return;
      if (g.noise?.keepTypes !== undefined && chosen.map((f) => f.type).sort().join(',') !== g.noise.keepTypes) return;
      let fieldsOk: CornerField[] = chosen;
      if (g.variant && g.y1 - g.y0 >= NET_CHECK_FROM_DEPTH - EPS) {
        const fit = fitProgram(g, chosen);
        if (!fit) return;
        fieldsOk = fit;
      }
      const areas = chosen.map((f) => f.area).sort((a, b) => a - b);
      const cost =
        areas.reduce((s, a, i) => s + ((a - (wantSorted[i] as number)) / (wantSorted[i] as number)) ** 2, 0) +
        0.03 * chosen.filter((f) => f.rects.length > 1).length +
        L4_PENALTY * chosen.filter((f) => f.rects.length > 1 && f.type === '3-bed' && !l4FlatFits(g, f.rects)).length +
        // Regel UMW-L12: so wenige Felder nur an der lauten Seite und Schlafräume ohne ruhigen Fensterplatz wie möglich
        (g.noise ? chosen.reduce((sum, f) => { const c = groupCells.get(f.rects) ?? f.rects; return sum + (quietFacade(g, c) ? 0 : NOISE_LOUD_PENALTY) + NOISE_BEDROOM_PENALTY * loudBedrooms(g, c, f.type); }, 0) : 0);
      if (!best || cost < best.cost - 1e-9) best = { cost, fields: fieldsOk.map((f) => ({ ...f })) };
      return;
    }
    if (chosen.length >= N) return;
    const low = remaining & -remaining;
    const rest = remaining ^ low;
    for (let sub = rest; ; sub = (sub - 1) & rest) {
      const grp = groupOf(sub | low);
      if (grp) {
        chosen.push(grp);
        rec(remaining & ~(sub | low));
        chosen.pop();
      }
      if (sub === 0) break;
    }
  };
  rec((1 << n) - 1);
  return best;
}

/**
 * Teilung mit dem Kern in der Außenecke ({@link CornerGeom.coreAt} 'outer', Regel UMW-L12 „Kern an die laute Seite“): Zellen links vom
 * Kern (Rest des ersten Arms, Spalte zwischen Innenecke und Kern) je in eine vordere und hintere Reihe geteilt, das Stück über dem Kern
 * und der zweite Arm; Felder nach denselben Regeln A–D wie die Innenecke (freier Durchgang: ohne gemessenes Bein, der zweite Arm hat
 * seinen Eingang über das Stück über dem Kern). null, wenn keine regelkonforme Teilung besteht.
 */
function searchOuter(g: CornerGeom, shares: number[], gKey?: string): CornerField[] | null {
  const N = shares.length;
  const k = cornerCoreRect(g);
  const shaft = Math.max(0, g.coreY0 - g.fyi);
  const top = k.y1 + shaft;
  const DA = g.armD ?? g.y1 - g.y0;
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  if (g.y1 - top < MIN_PIECE - EPS || g.xs - g.xa < MIN_PIECE - EPS || k.x0 - g.xs < -EPS) return null;
  if (k.x0 - g.xs > EPS && k.x0 - g.xs < MIN_PIECE - EPS) return null;
  if (g.xb - k.x1 > EPS && g.xb - k.x1 < MIN_PIECE - EPS) return null;
  // Spalten links vom Kern: Rest des ersten Arms (ggf. einmal geteilt) und die Spalte zwischen Innenecke und Kern (ggf. einmal geteilt)
  const colSets: number[][] = [k.x0 - g.xs > EPS ? [g.xa, g.xs, k.x0] : [g.xa, g.xs]];
  for (const v of [g.xa + MIN_PIECE, (g.xa + g.xs) / 2, g.xs - MIN_PIECE]) {
    const c = r3(v);
    if (c - g.xa >= MIN_PIECE - EPS && g.xs - c >= MIN_PIECE - EPS && !colSets.some((cs) => Math.abs((cs[1] as number) - c) < 0.05)) colSets.push([g.xa, c, ...(colSets[0] as number[]).slice(1)]);
  }
  if (k.x0 - g.xs >= 2 * MIN_PIECE - EPS) for (const cs of [...colSets]) colSets.push([...cs.slice(0, -1), r3((g.xs + k.x0) / 2), k.x0]);
  // Spalte rechts vom Kern (nur Kern an der Innenecken-Flucht)
  const right: number[] = g.xb - k.x1 > EPS ? [k.x1, g.xb] : [];
  // Reihen: ungeteilt oder an einer Höhe geteilt (je Spaltengruppe: erster Arm / Eckquadrat), beide Reihen ≥ MIN_PIECE
  const yOpts: (number | null)[] = [null];
  for (const v of [g.y0 + MIN_PIECE, k.y1 - g.door, k.y1, g.y1 - MIN_PIECE]) {
    const c = r3(v);
    if (c - g.y0 >= MIN_PIECE - EPS && g.y1 - c >= MIN_PIECE - EPS && !yOpts.some((o) => o !== null && Math.abs(o - c) < 0.05)) yOpts.push(c);
  }
  const armT: CRect = { f: 1, x0: g.xb - DA, x1: g.xb, y0: g.y1, y1: g.y1 + g.arm1 };
  const above: CRect = { f: 0, x0: k.x0, x1: k.x1, y0: top, y1: g.y1 };
  const totalArea = (g.xb - g.xa) * (g.y1 - g.y0) - (k.x1 - k.x0) * (top - g.y0) + rectArea(armT);
  const sumShares = shares.reduce((a, b) => a + b, 0) || 1;
  const wantSorted = shares.map((s) => (totalArea * s) / sumShares).sort((a, b) => a - b);
  let best: { cost: number; fields: CornerField[] } | null = null;
  // Eckquadrat: ein Schnitt; neben dem Kern an der Innenecken-Flucht bis zu zwei (Bein des zweiten Arms, Mitte, Feld an der Außenecke)
  const ybOpts: number[][] = yOpts.map((o) => (o === null ? [] : [o]));
  if (right.length) for (const a of yOpts) for (const b of yOpts) if (a !== null && b !== null && b - a >= MIN_PIECE - EPS) ybOpts.push([a, b]);
  for (const cs of colSets) for (const ya of yOpts) for (const yb of ybOpts) {
    const cells: CRect[] = [];
    const cols = [...cs.slice(0, -1).map((x, i) => [x, cs[i + 1] as number] as const), ...(right.length ? [[right[0] as number, right[1] as number] as const] : [])];
    for (const [x0, x1] of cols) {
      const ys = [g.y0, ...(x1 <= g.xs + EPS ? (ya === null ? [] : [ya]) : yb), g.y1];
      for (let i = 0; i + 1 < ys.length; i++) cells.push({ f: 0, x0, x1, y0: ys[i] as number, y1: ys[i + 1] as number });
    }
    cells.push(above, armT);
    if (cells.length > 14) continue;
    const memoKey = gKey === undefined ? null : `${gKey}|outer|${cs.join(',')}|${ya ?? 'n'}|${yb.join(',')}`;
    best = bestPartition(g, cells, N, 'free', memoKey, wantSorted, best);
  }
  return best ? (best as { cost: number; fields: CornerField[] }).fields : null;
}
