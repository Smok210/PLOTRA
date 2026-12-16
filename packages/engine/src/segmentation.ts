/**
 * Segmentation of building centrelines into blocks: corner modules with 22.7 m legs,
 * straight blocks of 15–28 m (preferred ~21 m), remainders absorbed by neighbouring corner legs.
 */
import { PLAN } from './defaults.js';
import { add, dist, mul, norm, signedArea, sub, type V } from './geometry.js';
import { CORNER_IDS, GENERIC_ID, chooseFamily, isBigPointBlock, isDeepPointBlock, isLaubengangId, usesGeneric } from './typologies.js';
import { lgSectionPlannable } from './laubengang.js';
import { lgSectionGreen } from './lgGreen.js';
import type { BlockPlanConfig } from './types.js';
import { FUGE_A_LENS, FUGE_ID, FUGE_LEN, FUGE_LENS, KEIL_ID, isKnotTurn, keilExtension, keilHalf } from './knot.js';

export interface SegBlock {
  centerline: V[];
  /** Tiefe je Segment der Mittellinie (Tiefe je Schenkel); bei Ecken in der Reihenfolge der Mittellinie */
  widths: number[];
  /** Laubengang-Abschnitt (gerader Abschnitt einer Laubengang-Familie) */
  laubengang?: boolean;
  corner: boolean;
  startGable: boolean;
  endGable: boolean;
  typologyId: string;
  length: number;
  /** Laubengang unter 11 m Tiefe: Galerie an der Hofseite (sonst an der Straßenseite), Regel LG-7 */
  courtGallery?: boolean;
  /** Laubengang-Eckabschnitt (Regel LG-7a): Galerie des zweiten Arms an der Außenseite der Drehung (der erste läuft bis an die
   * Außenecke, seine Galerie liegt immer an der Innenseite) */
  lgArmBOuter?: boolean;
  /**
   * Gelenk (Dok. 68 §5.2): halber Knickwinkel (Grad, Vorzeichen = Drehsinn) am Anfang bzw. Ende eines geraden Abschnitts, der an
   * einem flachen Knick stumpf an den Nachbarabschnitt stößt. Die Fuge liegt auf der Winkelhalbierenden.
   */
  mitre?: { start?: number; end?: number };
}

/** fast gerade Punkte einer Mittellinie (Drehung darunter, Grad) entfallen */
export const STRAIGHT_MAX_DEG = 2;
/** flache Knicke bis hierher (Drehung, Grad) werden Gelenke statt Eckabschnitte (SD v3: Knick-Median 22,5°, Dok. 68 §3.1) */
export const GELENK_MAX_DEG = 20;
/** Büro-Ring (skeletonRun): Ecken mit höchstens dieser Drehung werden Gelenke mit Gehrung */
export const OFFICE_JOINT_MAX_DEG = 65;

/**
 * Knotenmodul (Dok. 69 §10): stumpfe Ecken mit 12–60° Abweichung vom rechten Winkel plant der Generator rechtwinklig und dreht den
 * Plan danach zurück (host/skew.ts rectifyBends, floorplan.ts cornerSkew). Gedreht wird Schenkel B starr um die Außenecke: die
 * Außenfassaden bleiben unverändert, die Innenecke rückt in der rechtwinkligen Fassung zurück, und der Keil zwischen beiden Lagen
 * geht beim Zurückdrehen in die Räume des Gelenks (sie werden größer, keiner kleiner). Eine Drehung um die Innenecke (wie bei den
 * leicht schiefen Ecken) machte das Gelenk zum Drachenviereck mit nur tan(Drehung/2) der Fläche (bei 120° Innenwinkel 58 %) – die
 * Eckwohnung verlor bis zur Hälfte ihrer Fläche.
 * In der rechtwinkligen Fassung ist jeder Schenkel damit um `obtuseLegGrowth` (negativ) kürzer als in der echten Mittellinie, bei
 * 120° und 13 m Tiefe je 2,75 m. Die Segmentierung misst die Schenkel in der rechtwinkligen Fassung (Fenster cornerLegMaxFirst/
 * -Second, Sollmaß) und rechnet sie erst beim Bilden der Blöcke um – sonst passen die Fenster der Eckteilung nicht.
 */
// abgeschaltet (21.11.2026, Dok. 69 §11): längere Eckschenkel nur mit planbarem Knotenmodul; wieder einschalten: 12
const KNOT_MIN_DEV_DEG = 90;
const KNOT_MAX_DEV_DEG = 60;
export function obtuseLegGrowth(dPrev: V, dNext: V, hPrev: number, hNext: number): { prev: number; next: number } {
  const cos = Math.max(-1, Math.min(1, dPrev.x * dNext.x + dPrev.y * dNext.y));
  const turn = (Math.acos(cos) * 180) / Math.PI;
  if (turn > GELENK_MAX_DEG + 1e-6 && turn < 90 - KNOT_MIN_DEV_DEG - 1e-6 && turn >= 90 - KNOT_MAX_DEV_DEG - 1e-6) {
    const s = dPrev.x * dNext.y - dPrev.y * dNext.x > 0 ? 1 : -1;
    // echte Außenecke relativ zum Knick: Schnitt der Außenfassaden (Außenseite = gegen den Drehsinn)
    const p = { x: s * dPrev.y * hPrev, y: -s * dPrev.x * hPrev };
    const q = { x: s * dNext.y * hNext, y: -s * dNext.x * hNext };
    const den = dPrev.x * dNext.y - dPrev.y * dNext.x;
    const t = ((q.x - p.x) * dNext.y - (q.y - p.y) * dNext.x) / den;
    const Po = { x: p.x + dPrev.x * t, y: p.y + dPrev.y * t };
    // rechtwinklige Fassung um die Außenecke: der Schenkel davor endet eine halbe Tiefe des anderen vor ihr, der danach beginnt eine
    // halbe Tiefe des ersten hinter ihr (die Drehung erhält den Abstand der Achse von der Außenecke)
    return { prev: Po.x * dPrev.x + Po.y * dPrev.y - hNext, next: -(Po.x * dNext.x + Po.y * dNext.y) - hPrev };
  }
  return { prev: 0, next: 0 };
}

/**
 * Spitze schiefe Ecke (Innenwinkel 78–89°): der Generator plant sie rechtwinklig und dreht den Plan zurück (floorplan.ts cornerSkew,
 * host/skew.ts). Das Begradigen kürzt die Streifen der Ecke um etwa halbe Tiefe · tan Δ – bei 84° und 14 m Tiefe der Arm hinter dem
 * Eckkern von 4,45 m auf 3,68 m (Eck-Matrix d-O-84-70x70-t14, 01.12.2026). Unter 4,0 m trägt ihn keine Eckaufteilung mit Eckkern und
 * Stichflur (divideCorner, jeder Wohnungsmix), die Ecke fiel auf den Querkern zurück, den der Generator nicht plant. Fällt der Arm
 * darunter, werden die Schenkel um den ganzen Verlust länger angelegt (der Arm ist dann so lang wie an der rechtwinkligen Ecke;
 * Matrix 02.12.2026: nur bis 4,0 m aufgefüllt planten die 84°-Ecken bei 13,5 m nicht – Zurückdrehen verworfen). Sonst kein Zuschlag:
 * er fehlt den geraden Abschnitten, und die Baukörperwahl ist empfindlich (Neustadt-Ring bei 13 m, 84°, Arm ohne Zuschlag 4,04 m:
 * schon 0,16 m mehr Schenkel verschoben die Abschnitte so, dass der Ring Abstandsflächen verletzte und ein U gewann). Ab 1°
 * Abweichung bis zur Grenze der Begradigung (12°); stumpfe Ecken werden beim Begradigen nicht kürzer. Arm bei 90°: Schenkel − halbe
 * Tiefe − Stirnfuge (0,15 m).
 */
const ACUTE_GROW_DEG: [number, number] = [1, 30.01];
const ACUTE_ARM_MIN = 4.0;
const ARM_END_FACE = 0.15;
export function acuteLegGrowth(dPrev: V, dNext: V, width: number, leg: number): number {
  const cos = Math.max(-1, Math.min(1, dPrev.x * dNext.x + dPrev.y * dNext.y));
  const dev = (Math.acos(cos) * 180) / Math.PI - 90;
  if (dev < ACUTE_GROW_DEG[0] - 1e-6 || dev > ACUTE_GROW_DEG[1] + 1e-6) return 0;
  const loss = (width / 2) * Math.tan((dev * Math.PI) / 180);
  return leg - width / 2 - ARM_END_FACE - loss < ACUTE_ARM_MIN - 1e-6 ? loss : 0;
}

/** Laubengang-Abschnitte (ein Kern je Abschnitt): bevorzugt 30 m, 17,5–40 m (Rettungsweg 35 m bei Kern in der Mitte) */
export const LG_BLOCK = { min: 17.5, preferred: 30, max: 40 } as const;
/** Eckschenkel (Mittellinie ab Eckpunkt) eines Laubengang-Eckabschnitts unter 11 m Tiefe. Messung 14.11.2026 (Blockrand 70 × 70 m bei 9,5
 * und 10,5 m, L- und U-Winkel bei 10 und 10,5 m): mit 16 m planten die Ecken bei 9,5–10 m nicht, mit 20 m alle (teils über den Rückfall
 * des Servers, der die Ecke in zwei gerade Arme teilt). Laubengang-Ecke mit Teilung (15.11.2026): je Arm ≈ 15 m neben dem Eckquadrat für
 * Kern und zwei Wohnungen */
export const LG_CORNER_LEG = 20;
/** Laubengang-Ecke als Stoß zweier gerader Abschnitte (Regel LG-2): größte Abweichung vom rechten Winkel (Grad). Die Abschnitte
 * bleiben Rechtecke; bei schwach schiefer Ecke liegt der Versatz (höchstens Tiefe · tan 2,5° ≈ 0,45 m an einer Kante, an der anderen
 * 0) an der Außenecke bzw. vor der Stirnwand des stoßenden Arms, ohne Überschneidung (Leipziger Zone 15.11.2026: Ecke 88,0° im
 * Ring bei 10 m – mit 1° blieb sie Eckabschnitt, der Blockrand bildete sich nicht) */
export const LG_BUTT_MAX_DEG = 2.5;
/*
 * Regel LG-2f (Rettungsweg an der Stoß-Ecke, Prüfung 15.11.2026): die Galerie des durchlaufenden Arms führt auf der Tiefe des stoßenden
 * Arms (9,5–12 m) an dessen Stirnwand vorbei und ist dort beidseitig geschlossen – kein offener Gang, sondern ein Stück notwendiger
 * Flur. Zulässig als Stichflur nach MBO § 36 (3) (eine Fluchtrichtung höchstens 15 m): das Stück ist höchstens so lang wie die
 * Gebäudetiefe, mündet am anderen Ende in den offenen Teil der Galerie (Rauch zieht dort ab) und liegt im Rettungsweg ≤ 35 m, den der
 * Generator je Wohnung misst. Bauliche Anforderungen an das Stück (Wände wie notwendige Flure, feuerhemmend; Stirnwand ohne
 * Öffnungen) gehören in die Ausführungsplanung. Test: laubengang.test.ts „Regel LG-2f“.
 */
/** kürzester Arm an einer Stoß-Ecke: LG2 mit Kern und zwei Wohnungen zwischen zwei Giebeln teilt ab 16 m (15 m: keine planbare Variante) */
export const LG_BUTT_MIN_ARM = 16;
/** kürzester Laubengang-Abschnitt, den Regel LG-8 bildet, wenn längere Abschnitte keine planbare Teilung tragen (11,5 m: 14,5–15,2 m
 * mit 2-Zi-Wohnung am Kern und 1-Zi-Wohnung planen verankert in Sekunden, Prüfung 15.11.2026) */
export const LG_SECTION_MIN = 14.5;
/** längster Eckschenkel einer Laubengang-Ecke, der einen zu kurzen Arm neben einer Stoß-Ecke aufnimmt (Regel LG-2b) */
export const LG_CORNER_LEG_MAX = 28;
/**
 * Regel LG-2e (Prüfung 15.11.2026, Trapez-Blockrand 82°/98° und schiefer Blockrand 87°/93° bei 10 m): Zuschlag auf beide Schenkel einer
 * schiefen Laubengang-Ecke (über LG_BUTT_MAX_DEG). An der Schräge verliert ein Arm an der Galerieseite bis Tiefe · tan(Abweichung); mit
 * 20-m-Schenkeln lagen die Felder des zweiten Arms 0,1–0,4 m unter den gemessenen Mindestbreiten (Ampel rot, keine Variante grün) bzw.
 * trug nur eine Wohnungsfolge – die Ecke fiel auf die freie Suche mit fast nur 1-Zi-Wohnungen (Wohnräume 30–37 m²). Mit 21 m sind an
 * beiden Ecken fünf bis sechs Wohnungsfolgen grün (Messung planBlock über LG4–6_corner, Schenkel +0 / +0,5 / +1 m).
 */
export const LG_CORNER_LEG_SKEW = 1;
/**
 * Gewichte der Galerieseite (Regel LG-7): Wohnräume an der Straße (Lärm) und Wohnräume nach Norden (Besonnung).
 * Abwägung Lärm vor Besonnung (Stand 15.11.2026, offen zur Entscheidung durch den Nutzer): am Südflügel eines geschlossenen
 * Blockrands liegt die Galerie damit an der Straße (Süden), Wohnen und Schlafen der einseitig orientierten Laubengangwohnungen gehen
 * ruhig, aber nach Norden zum Hof (Rechteck 0°, Trapez 3° von Norden; Kosten 1 gegen 2 für die Hofgalerie). Mit LG_SUN_WEIGHT ≥
 * LG_NOISE_WEIGHT.closed kippt der Südflügel zur Hofgalerie (Wohnräume sonnig an der Straße), dann verlangen die Stoß-Ecken des
 * Nordflügels Hofgalerien an Ost- und Westflügel. Zwangslagen der Stoß-Ecken (leip-t10, leip-t11.5: ein Flügel zwischen zwei
 * Stoß-Ecken trägt beide, er bekommt die Hofgalerie, Wohnräume 54° von Norden an der Straße – die Alternative legte sie am Nachbarflügel
 * 34° von Norden an die Straße) entscheidet die Summe der Kosten je Seite.
 */
export const LG_NOISE_WEIGHT = { closed: 2, open: 1 } as const;
export const LG_SUN_WEIGHT = 1;
/** Regel LG-7b (Prüfung 15.11.2026, Trapez-Blockrand und leip-t10): Laubengangwohnungen sind einseitig orientiert (die Galerie trägt
 * keine Aufenthaltsraumfenster, C-H7). Liegen ihre Wohnräume an der Straße UND im Nordsektor, ist die Wohnung laut und dunkel und
 * die Galerie läge zum sonnigen, ruhigen Hof – das Gegenteil von A-08. Zusatzkosten LG_NORTH_STREET_WEIGHT × Rampe des Nordanteils
 * von 60° (0) bis 30° (1) Abweichung von Norden. Ohne diesen Term ist der rechteckige Blockrand ein Gleichstand (Nord-/Südgalerie
 * an der Straße gegen Ost-/Westgalerie an der Straße, beide 5); schon eine leichte Schiefe kippte ihn zur Hofgalerie am Nordflügel
 * (Trapez: 5 Wohnungen je Geschoss nur nach Norden zur Straße). In leip-t10 verlangt die Stoß-Ecke zwischen NNW- und ONO-Flügel
 * eine Hofgalerie an einem der beiden (Wohnräume an der Straße 34° bzw. 54° von Norden): gewählt wird jetzt der ONO-Flügel. */
export const LG_NORTH_STREET_WEIGHT = 3;
const LG_NORTH_RAMP = [Math.cos(Math.PI / 3), Math.cos(Math.PI / 6)] as const;

/** Bevorzugte Laubengang-Abschnittslänge ab 11,75 m Tiefe: die Messung trägt dort kein Feld mit dem Stück hinter dem Kern ohne
 * Giebel, der Abschnitt plant über die freie Suche an der Galerie – mit 35 m zwischen zwei Ecken bei 12 m nicht konform, mit ≈ 18 m
 * schon (Prüfung 15.11.2026) */
const LG_DEEP_PREFERRED = 20;

function splitCount(r: number, generic: boolean, lg = false, width = 0): number | null {
  const pref = lg ? (width >= 11.75 - 1e-6 ? LG_DEEP_PREFERRED : LG_BLOCK.preferred) : generic ? PLAN.genericBlock : PLAN.preferredBlock;
  const minB = lg ? LG_BLOCK.min : generic ? 8 : PLAN.minBlockRelaxed;
  const maxB = lg ? LG_BLOCK.max : generic ? 14 : PLAN.maxBlock;
  const kmin = Math.max(1, Math.ceil(r / maxB - 1e-9));
  const kmax = Math.floor(r / minB + 1e-9);
  if (kmax < kmin) return null;
  return Math.min(kmax, Math.max(kmin, Math.round(r / pref)));
}

/**
 * Längenfenster der Eckschenkel („erster Schenkel“ = der vor dem Eck durchlaufene, mit dem Kern; „zweiter“ = der danach,
 * Arm 1). Neu gemessen 13.11.2026 mit planBlock über die 7 Eckvarianten, Geschosshöhe 3,0 m (EG 4,0 m), 5 und 6 Geschosse
 * (barrierefreier bzw. Krankentragen-Aufzug, Kerntiefe aus coreDepth.ts), einseitige Felder im Band vor dem Kern höchstens
 * 3 Zi (cornerDivision.shallowBandOnly):
 *  - erster Schenkel: bis 18,5 m (Tiefe 11,5 m), 16,5 m (12,5 m), 16,375 m (13 m; 16,38 m scheitert), 14,5 m (13,5 und 14 m),
 *  - zweiter Schenkel: bis 12,5 m (Tiefe ≤ 13 m), 12 m (13,5 und 14 m),
 *  - unter 10,5 m gibt es keine Eckteilung mit Kern in der Innenecke (Prüfstand 12.11.2026, probe über Schenkel 7–13 m).
 */
export const CORNER_LEG_MAX_FIRST = 18.5;
const CORNER_LEG_MIN = 10.5;
/** Kürzester abgespaltener gerader Abschnitt: AO2_a (Zweispänner) trägt 12–17,5 m (chooseFamily gibt ab 12 m AO2_a, darunter Generic) */
const MIN_SPLIT_STRAIGHT = 12;
/** Schenkel am freien Giebelende: Grenzen, bis zu denen der Generator die Eckfelder plant (Messung, siehe unten) */
const CORNER_GABLE_MAX_FIRST = 12;
const CORNER_GABLE_MAX_SECOND = 12.5;
// Nutzer 13.11.2026 (Wohnungstüren nur am Podest, Eckkern mit Stichflur): neu gemessen mit der Eckteilung (test/tmpLegs2 über
// AF3_c_corner und AF3_cm_corner): Tiefe 13,5 bis 15,5 m, 14 bis 14,5 m erster Schenkel regelkonform. Bei 13 m bleibt 16,375 m
// (Staging-U: 32,7-m-Seite zwischen zwei Ecken; mit 15,5 m dreht die Segmentierung die Ecke nicht mehr um und der zweite Schenkel
// wird 16,4 m lang); dort plant die Eckteilung mit dem Eckkern fünf Wohnungen
export const cornerLegMaxFirst = (w: number): number => (w <= 11.6 ? CORNER_LEG_MAX_FIRST : w <= 12.6 ? 16.5 : w <= 13.1 ? 16.375 : w <= 13.6 ? 15.5 : 14.5);
export const cornerLegMaxSecond = (w: number, _first: number): number => (w <= 13.1 ? 12.5 : 12);
const legOk = (v: number, max: number): boolean => v <= max + 1e-9 && v >= CORNER_LEG_MIN - 1e-9;
/**
 * Schenkelpaar (erster, zweiter) eines Ecks mit regelkonformer Teilung. Tiefe je Schenkel: jeder Schenkel nach seiner eigenen Tiefe
 * (`wb` = Tiefe des zweiten, Standard wie der erste) – die Fenster sind an gleich tiefen Ecken gemessen; der erste Schenkel trägt
 * den Kern und hängt an seiner Tiefe, der zweite an seiner.
 */
export const cornerPairOk = (w: number, a: number, b: number, wb = w): boolean => legOk(a, cornerLegMaxFirst(w)) && legOk(b, cornerLegMaxSecond(wb, a));

/**
 * Verteilung des Rests `r` (kürzer als ein gerader Abschnitt) einer Seite. Schlägt man ihn den Eckschenkeln zu und bleiben
 * diese im Fenster, geschieht das wie bisher. Würde ein Schenkel zu lang (keine regelkonforme Eckteilung), wird Schenkel
 * + Rest in Eckschenkel und eigenen geraden Abschnitt (≥ MIN_SPLIT_STRAIGHT, eigener Kern) geteilt. Null: keine Lösung (alte
 * Verteilung bleibt, das Eck wird dann in building.ts über cornerViolations schlechter bewertet).
 */
function placeRemainder(
  r: number,
  cs: boolean,
  ce: boolean,
  leg: number,
  width: number,
): { start: number; end: number; straight: number; legStart: number; legEnd: number } | null {
  const minS = MIN_SPLIT_STRAIGHT;
  const maxFirst = cornerLegMaxFirst(width);
  const maxSecond = cornerLegMaxSecond(width, leg);
  if (cs && ce) {
    const capS = maxSecond - leg;
    const capE = maxFirst - leg;
    if (r <= capS + capE + 1e-9) {
      const start = Math.min(r / 2, capS);
      return { start, end: r - start, straight: 0, legStart: leg + start, legEnd: leg + r - start };
    }
    // Rest ≥ 12 m: eigener Abschnitt zwischen den Ecken, Schenkel bleiben beim Sollmaß
    if (r >= minS - 1e-9) return { start: 0, end: 0, straight: r, legStart: leg, legEnd: leg };
    return null;
  }
  if (!cs && !ce) return null;
  const max = cs ? maxSecond : maxFirst;
  if (leg + r <= max + 1e-9) return cs ? { start: r, end: 0, straight: 0, legStart: leg + r, legEnd: 0 } : { start: 0, end: r, straight: 0, legStart: 0, legEnd: leg + r };
  const T = leg + r;
  let L = Math.min(leg, T - minS);
  if (!legOk(L, max)) return null;
  const S = T - L;
  if (S > PLAN.maxBlock) return null;
  return cs ? { start: 0, end: 0, straight: S, legStart: L, legEnd: 0 } : { start: 0, end: 0, straight: S, legStart: 0, legEnd: L };
}

/**
 * Rest `r` einer Seite zwischen zwei Ecken auf ihre beiden Schenkel verteilen, je nach Rolle: `startFirst` – der Schenkel am
 * Seitenanfang ist der erste seiner Ecke (Ecke umgekehrt orientiert), `endFirst` – der am Seitenende ist der erste seiner
 * Ecke (übliche Orientierung). Null, wenn die Schenkel den Rest nicht fassen.
 */
function placeBetweenCorners(r: number, leg: number, width: number, startFirst: boolean, endFirst: boolean): { start: number; end: number; straight: number; legStart: number; legEnd: number } | null {
  const capS = (startFirst ? cornerLegMaxFirst(width) : cornerLegMaxSecond(width, leg)) - leg;
  const capE = (endFirst ? cornerLegMaxFirst(width) : cornerLegMaxSecond(width, leg)) - leg;
  if (r > capS + capE + 1e-9) return null;
  const start = Math.min(r / 2, capS);
  const end = r - start;
  if (end > capE + 1e-9) return null;
  return { start, end, straight: 0, legStart: leg + start, legEnd: leg + end };
}

/**
 * Rest `r` zwischen zwei Ecken, den weder die Schenkelfenster noch ein eigener Abschnitt fassen (Staging 01.12.2026: 33,6-m-Seite
 * zwischen zwei Ecken bei 13 m, Rest 10,9 m). Bisher bekam jeder Schenkel die Hälfte – der zweite Schenkel der Ecke am Seitenanfang
 * wurde 16,8 m lang (Fenster 12,5 m), sein Arm hinter dem Eckkern 9,45 × 12 m = 113 m², größer als jede Wohnung: keine Eckteilung,
 * Rückfall auf den Querkern, den der Generator nicht plant. Jetzt: die Ausrichtung (Ecke am Seitenanfang umgedreht, wenn `canRev`)
 * mit dem kleinsten Überschuss über die Fenster; der Überschuss geht nur auf erste Schenkel. Ein erster Schenkel knapp über seinem
 * Fenster trägt die Eckteilung (der Kernarm wird nur länger), ein zweiter darüber nicht (sein Arm wird größer als eine Wohnung).
 */
function splitOver(r: number, legS: number, legE: number, wS: number, wE: number, revS: boolean, endFirst: boolean, canRev: boolean): { rev: boolean; start: number; end: number } {
  let best: { rev: boolean; start: number; end: number; cost: number } | null = null;
  for (const sf of canRev && !revS ? [false, true] : [revS]) {
    const capS = Math.max(0, (sf ? cornerLegMaxFirst(wS) : cornerLegMaxSecond(wS, legS)) - legS);
    const capE = Math.max(0, (endFirst ? cornerLegMaxFirst(wE) : cornerLegMaxSecond(wE, legE)) - legE);
    const over = Math.max(0, r - capS - capE);
    // der Überschuss geht auf die ersten Schenkel; ist keiner ein erster, je zur Hälfte (dann zählt er vierfach)
    const firsts = (sf ? 1 : 0) + (endFirst ? 1 : 0);
    const start = capS + (firsts ? (sf ? over / firsts : 0) : over / 2);
    const cost = firsts ? over : 4 * over;
    if (!best || cost < best.cost - 1e-9) best = { rev: sf, start, end: r - start, cost };
  }
  return { rev: best!.rev, start: best!.start, end: best!.end };
}

/**
 * @param pts polyline points; for closed rings pass the ring vertices WITHOUT repeating the first point.
 *
 * Zusammenführung Tiefe je Schenkel und Laubengang (15.11.2026): Läufe mit einer Tiefe und einem Laubengang-Schalter für alle Seiten
 * segmentiert der Laubengang-Lauf (Stoß-Ecken Regel LG-2/LG-2d, Laubengang-Eckabschnitte unter 11 m, Galerieseite je Arm LG-7,
 * Abschnittslängen LG-8). Läufe mit verschieden tiefen Seiten oder Laubengang nur auf einem Teil der Seiten segmentiert der Lauf je
 * Seite (Tiefe je Schenkel); Laubengang gibt es dort nur in den geraden Abschnitten einer Laubengang-Seite (eigene Abschnittslängen,
 * LG-8 mit der Tiefe der Seite), die Ecken bleiben Spänner-Eckmodule bzw. generisch (Rückfall: Stoß und Laubengang-Eckabschnitt
 * setzen bisher zwei gleich tiefe Laubengang-Arme voraus – Eckgeometrie, Galerieseite und Eckschenkel sind auf eine Tiefe gemessen).
 */
/**
 * Büro im Skelettbau (Dok. 121 „Bürotypologien und Skelettbau“, Nutzer 14.12.2026: „in keiner Weise an den Wohngrundrissen
 * orientieren“): ein Lauf ist eine durchgehende Geschossplatte – ein generischer Abschnitt je offenem Lauf (Riegel, Winkel, U), Kerne,
 * Stützen und Zonen setzt floorplan.ts nach dem Konstruktionsraster. Ein Hof (geschlossener Ring) wird an zwei gegenüberliegenden
 * Seiten mittig in zwei Hälften geteilt (Gebäudetrennfuge).
 */
export function skeletonRun(pts: V[], closed: boolean, width: number, gables = { start: true, end: true }, widths?: readonly number[]): SegBlock[] | null {
  const ring = closed && pts.length > 3 && dist(pts[0]!, pts[pts.length - 1]!) < 0.05 ? pts.slice(0, -1) : pts;
  const n = ring.length;
  const sides = closed ? n : n - 1;
  if (sides < 1 || ring.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
  const wOf = (k: number): number => {
    const v = widths?.[((k % sides) + sides) % sides];
    return v !== undefined && v > 0 ? v : width;
  };
  const runs: { pts: V[]; ws: number[]; start: boolean; end: boolean }[] = [];
  if (!closed) runs.push({ pts: ring, ws: Array.from({ length: sides }, (_, k) => wOf(k)), start: gables.start, end: gables.end });
  else {
    if (n < 3) return null;
    // stumpfe Ecken (Sechseck, Achteck, Rundbau: Drehung ≤ 65°) werden Gelenke mit Gehrung – jeder Schenkel ein gerader Lauf; Eckzonen zweier
    // Schenkel überlappten dort sonst (16.12.2026)
    const turn = (v: number): number => {
      const a = ring[(v - 1 + n) % n]!, p = ring[v]!, c = ring[(v + 1) % n]!;
      const d1 = { x: p.x - a.x, y: p.y - a.y }, d2 = { x: c.x - p.x, y: c.y - p.y };
      return (Math.atan2(d1.x * d2.y - d1.y * d2.x, d1.x * d2.x + d1.y * d2.y) * 180) / Math.PI;
    };
    const joints = Array.from({ length: n }, (_, v) => v).filter((v) => Math.abs(turn(v)) <= OFFICE_JOINT_MAX_DEG);
    if (joints.length >= 2) {
      const out: SegBlock[] = [];
      for (let k = 0; k < joints.length; k++) {
        const from = joints[k]!, to = joints[(k + 1) % joints.length]! + (k + 1 === joints.length ? n : 0);
        const pts: V[] = [];
        const ws: number[] = [];
        for (let v = from; v <= to; v++) pts.push(ring[v % n]!);
        for (let v = from; v < to; v++) ws.push(wOf(v));
        let L = 0;
        for (let i = 1; i < pts.length; i++) L += dist(pts[i - 1]!, pts[i]!);
        out.push({ centerline: pts, widths: ws, corner: pts.length > 2, startGable: false, endGable: false, typologyId: GENERIC_ID, length: L, mitre: { start: turn(from % n) / 2, end: turn(to % n) / 2 } });
      }
      return out;
    }
    const mid = (k: number): V => ({ x: (ring[k % n]!.x + ring[(k + 1) % n]!.x) / 2, y: (ring[k % n]!.y + ring[(k + 1) % n]!.y) / 2 });
    // höchstens drei Ecken je Lauf (16.12.2026: Achteck/Rundbau mit vier Ecken je Hälfte ergab überlappende Kerne und Knotenflure):
    // Ring an den Mitten der Seiten cuts[0], cuts[1], … geteilt, gleichmäßig verteilt
    const parts = Math.max(2, Math.ceil(n / 3));
    const cuts = Array.from({ length: parts }, (_, i) => Math.round((i * n) / parts));
    for (let i = 0; i < parts; i++) {
      const c0 = cuts[i]!, c1 = i + 1 < parts ? cuts[i + 1]! : n;
      const pts: V[] = [mid(c0)];
      const ws: number[] = [wOf(c0)];
      for (let k = c0 + 1; k <= c1; k++) { pts.push(ring[k % n]!); ws.push(wOf(k)); }
      pts.push(mid(c1));
      runs.push({ pts, ws, start: false, end: false });
    }
  }
  return runs.map((r) => {
    let L = 0;
    for (let k = 1; k < r.pts.length; k++) L += dist(r.pts[k - 1]!, r.pts[k]!);
    return { centerline: r.pts, widths: r.ws, corner: r.pts.length > 2, startGable: r.start, endGable: r.end, typologyId: GENERIC_ID, length: L };
  });
}

export function segmentRun(
  pts: V[],
  closed: boolean,
  width: number,
  cfg: BlockPlanConfig,
  gables = { start: true, end: true },
  opts: Parameters<typeof segmentRunCore>[5] = {},
): SegBlock[] | null {
  if (opts.skeleton) return skeletonRun(pts, closed, width, gables, opts.widths);
  const n0 = pts.length;
  const sides0 = closed ? n0 : n0 - 1;
  if (sides0 < 2 || pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return segmentRunCore(pts, closed, width, cfg, gables, opts);
  const turnAt = (P: V[], v: number, cl: boolean): number => {
    const m = P.length;
    if (!cl && (v === 0 || v === m - 1)) return 180;
    const a = P[(v - 1 + m) % m];
    const b = P[v];
    const c = P[(v + 1) % m];
    const d1 = norm(sub(b, a));
    const d2 = norm(sub(c, b));
    return (Math.atan2(d1.x * d2.y - d1.y * d2.x, d1.x * d2.x + d1.y * d2.y) * 180) / Math.PI;
  };
  // Seitenattribute je Seite mitführen (Tiefe, Laubengang, Galerieseite)
  type Side = { w?: number; lg?: boolean; gc?: boolean | null };
  const sideAttr = (k: number): Side => ({
    w: opts.widths?.[k],
    lg: Array.isArray(opts.laubengang) ? !!(opts.laubengang as readonly boolean[])[k] : undefined,
    gc: opts.galleryCourt?.[k],
  });
  let P = [...pts];
  let S: Side[] = Array.from({ length: sides0 }, (_, k) => sideAttr(k));
  // 1) fast gerade Punkte entfallen (die Seite danach geht in der davor auf)
  for (let changed = true; changed && P.length > (closed ? 3 : 2); ) {
    changed = false;
    for (let v = closed ? 0 : 1; v < (closed ? P.length : P.length - 1); v++) {
      if (Math.abs(turnAt(P, v, closed)) >= STRAIGHT_MAX_DEG) continue;
      const prev = (v - 1 + S.length) % S.length;
      const next = v % S.length;
      if (S[prev].w !== S[next].w && S[prev].w !== undefined && S[next].w !== undefined) continue; // andere Tiefe: Knick bleibt
      P = P.filter((_, k) => k !== v);
      S = S.filter((_, k) => k !== next);
      changed = true;
      break;
    }
  }
  const optsOf = (side: Side[]): Parameters<typeof segmentRunCore>[5] => ({
    ...opts,
    ...(opts.widths ? { widths: side.map((x) => x.w ?? width) } : {}),
    ...(Array.isArray(opts.laubengang) ? { laubengang: side.map((x) => !!x.lg) } : {}),
    ...(opts.galleryCourt ? { galleryCourt: side.map((x) => x.gc) } : {}),
  });
  // 1b) Knotenmodul (Dok. 70): stumpfe Ecken (100–150° Innenwinkel) als Keil mit Fugenabschnitten, die Läufe dazwischen gerade
  if (!opts.noKnots) {
    const kn = segmentKnots(P, S.map((x) => x.w ?? width), S.map((x) => !!x.lg), closed, width, cfg, gables, (side) => optsOf(side.map((i) => S[i]!)), opts.knotCoreD ?? KNOT_CORE_D);
    if (kn) return kn;
  }
  // 2) Gelenke an flachen Knicken
  const m = P.length;
  const joints: number[] = [];
  for (let v = closed ? 0 : 1; v < (closed ? m : m - 1); v++) {
    const t = Math.abs(turnAt(P, v, closed));
    if (t >= STRAIGHT_MAX_DEG && t <= GELENK_MAX_DEG) joints.push(v);
  }
  if (!joints.length) return segmentRunCore(P, closed, width, cfg, gables, optsOf(S));
  // Läufe zwischen den Gelenken (beim Ring vom ersten Gelenk aus ringsum)
  const runs: { from: number; to: number }[] = [];
  if (closed) for (let k = 0; k < joints.length; k++) runs.push({ from: joints[k], to: joints[(k + 1) % joints.length] + (k + 1 === joints.length ? m : 0) });
  else {
    let from = 0;
    for (const j of joints) {
      runs.push({ from, to: j });
      from = j;
    }
    runs.push({ from, to: m - 1 });
  }
  const out: SegBlock[] = [];
  for (const r of runs) {
    const pts2: V[] = [];
    const side2: Side[] = [];
    for (let k = r.from; k <= r.to; k++) pts2.push(P[k % m]);
    for (let k = r.from; k < r.to; k++) side2.push(S[k % S.length]);
    const startJoint = closed || r.from !== 0;
    const endJoint = closed || r.to !== m - 1;
    const segs = segmentRunCore(pts2, false, width, cfg, { start: startJoint ? false : gables.start, end: endJoint ? false : gables.end }, optsOf(side2));
    // ein Lauf lässt sich nicht teilen (zu kurz): wie bisher mit Eckabschnitten an allen Knicken
    if (!segs?.length) return segmentRunCore(P, closed, width, cfg, gables, optsOf(S));
    if (startJoint) segs[0].mitre = { ...(segs[0].mitre ?? {}), start: turnAt(P, r.from % m, closed) / 2 };
    if (endJoint) segs[segs.length - 1].mitre = { ...(segs[segs.length - 1].mitre ?? {}), end: turnAt(P, r.to % m, closed) / 2 };
    out.push(...segs);
  }
  return out;
}

/**
 * Kerntiefe, mit der die Segmentierung die Verlängerung des Keils bemisst, ohne Angabe (opts.knotCoreD): der tiefere Kern mit
 * Krankentragen-Aufzug (keilCoreDepth ab 6 Geschossen). Vorher 5,5 m (kleiner Aufzug): Gebäude mit 6 Geschossen bekamen einen Keil, in den
 * der Kern nicht passt – keine Teilung, kein Grundriss (Eck-Matrix 02.12.2026, 102°-Ecken, Weg über layout.ts ohne knotCoreD).
 */
const KNOT_CORE_D = 5.75;

/**
 * Knotenmodul „Kern im Keil“ (Dok. 70, knot.ts): jede stumpfe Ecke (Drehung KNOT_MIN_TURN_DEG…KNOT_MAX_TURN_DEG) gleicher Tiefe ohne
 * Laubengang wird zu Fugenabschnitt A – Keil – Fugenabschnitt B; die Läufe dazwischen (bis zur nächsten solchen Ecke oder zum Ende)
 * segmentieren wie bisher (segmentRun ohne Knoten). Der Keil beginnt t + s vor dem Knick (Schnitt A' senkrecht zu Flügel A, s =
 * Verlängerung bei engen Ecken) und endet t dahinter (Schnitt B durch die Innenecke); die Fugenabschnitte sind FUGE_LEN lang.
 * null: keine Knotenecke oder ein Lauf lässt sich so nicht teilen (dann wie bisher, Eckmodul).
 */
function segmentKnots(
  P: V[],
  ws: readonly number[],
  lgs: readonly boolean[],
  closed: boolean,
  width: number,
  cfg: BlockPlanConfig,
  gables: { start: boolean; end: boolean },
  optsFor: (sides: number[]) => Parameters<typeof segmentRunCore>[5],
  coreD: number,
): SegBlock[] | null {
  const m = P.length;
  const sides = closed ? m : m - 1;
  if (sides < 2) return null;
  const knots: { v: number; dA: V; dB: V; w: number; t: number; s: number }[] = [];
  for (let v = closed ? 0 : 1; v < (closed ? m : m - 1); v++) {
    const prev = (v - 1 + sides) % sides;
    const next = v % sides;
    const w = ws[prev] ?? width;
    if (Math.abs((ws[next] ?? width) - w) > 1e-6 || lgs[prev] || lgs[next] || usesGeneric(w)) continue;
    const dA = norm(sub(P[v]!, P[(v - 1 + m) % m]!));
    const dB = norm(sub(P[(v + 1) % m]!, P[v]!));
    const turn = (Math.acos(Math.max(-1, Math.min(1, dA.x * dB.x + dA.y * dB.y))) * 180) / Math.PI;
    if (!isKnotTurn(turn)) continue;
    const s = keilExtension(dA, dB, w, coreD);
    if (s === null) continue;
    knots.push({ v, dA, dB, w, t: keilHalf(w, (turn * Math.PI) / 180), s });
  }
  if (!knots.length) return null;
  const isKnot = new Map(knots.map((k) => [k.v, k]));
  // Läufe von Knoten zu Knoten (offen: auch vom Anfang bzw. bis zum Ende)
  const runs: { from: number; to: number }[] = [];
  const kv = knots.map((k) => k.v);
  if (closed) for (let i = 0; i < kv.length; i++) runs.push({ from: kv[i]!, to: kv[(i + 1) % kv.length]! + (i + 1 === kv.length ? m : 0) });
  else {
    let from = 0;
    for (const v of kv) {
      runs.push({ from, to: v });
      from = v;
    }
    runs.push({ from, to: m - 1 });
  }
  const out: SegBlock[] = [];
  /** Länge der Fugenabschnitte je Knoten (A vor dem Keil, B dahinter), je nach Lauf gewählt */
  const lenA = new Map<number, number>();
  const lenB = new Map<number, number>();
  const knotBlocks = (k: (typeof knots)[number]): SegBlock[] => {
    const K = P[k.v]!;
    const la = lenA.get(k.v) ?? FUGE_LEN;
    const lb = lenB.get(k.v) ?? FUGE_LEN;
    const a1 = sub(K, mul(k.dA, k.t + k.s));
    const a0 = sub(a1, mul(k.dA, la));
    const b0 = add(K, mul(k.dB, k.t));
    const b1 = add(b0, mul(k.dB, lb));
    return [
      { centerline: [a0, a1], widths: [k.w], corner: false, startGable: false, endGable: false, typologyId: FUGE_ID, length: la },
      { centerline: [a1, K, b0], widths: [k.w, k.w], corner: true, startGable: false, endGable: false, typologyId: KEIL_ID, length: 2 * k.t + k.s },
      { centerline: [b0, b1], widths: [k.w], corner: false, startGable: false, endGable: false, typologyId: FUGE_ID, length: lb },
    ];
  };
  const runSegs: SegBlock[][] = [];
  for (let r = 0; r < runs.length; r++) {
    const { from, to } = runs[r]!;
    const pts0: V[] = [];
    const sideIdx: number[] = [];
    for (let k = from; k <= to; k++) pts0.push(P[k % m]!);
    for (let k = from; k < to; k++) sideIdx.push(k % sides);
    const kFrom = isKnot.get(from % m);
    const kTo = isKnot.get(to % m);
    // Länge der Fugenabschnitte: zuerst FUGE_LEN, sonst die nächste, mit der sich der Lauf dazwischen teilen lässt
    const cand = [FUGE_LEN, ...FUGE_LENS.filter((x) => x !== FUGE_LEN)];
    let found: SegBlock[] | null = null;
    // Fugenabschnitt A (mit dem Fuß unter dem Treppenhaus): kürzer, der Lauf davor nimmt den Platz (Nutzer 21.11.2026, Dok. 70 §14)
    const candA = kTo ? [...FUGE_A_LENS, ...cand.filter((x) => !(FUGE_A_LENS as readonly number[]).includes(x))] : [0];
    for (const lf of kFrom ? cand : [0]) {
      for (const lt of candA) {
        const pts = pts0.slice();
        // vom Knoten am Anfang: hinter Keil und Fugenabschnitt B; zum Knoten am Ende: vor Fugenabschnitt A und Keil
        if (kFrom) {
          const d = kFrom.t + lf;
          if (dist(pts[0]!, pts[1]!) <= d + 1) continue;
          pts[0] = add(pts[0]!, mul(kFrom.dB, d));
        }
        if (kTo) {
          const d = kTo.t + kTo.s + lt;
          const n = pts.length;
          if (dist(pts[n - 2]!, pts[n - 1]!) <= d + 1) continue;
          pts[n - 1] = sub(pts[n - 1]!, mul(kTo.dA, d));
        }
        const segs = segmentRun(pts, false, width, cfg, { start: kFrom ? false : gables.start, end: kTo ? false : gables.end }, { ...optsFor(sideIdx), noKnots: true });
        if (!segs?.length) continue;
        found = segs;
        if (kFrom) lenB.set(kFrom.v, lf);
        if (kTo) lenA.set(kTo.v, lt);
        break;
      }
      if (found) break;
    }
    if (!found) return null;
    runSegs.push(found);
  }
  for (let r = 0; r < runs.length; r++) {
    out.push(...runSegs[r]!);
    const kTo = isKnot.get(runs[r]!.to % m);
    if (kTo) out.push(...knotBlocks(kTo));
  }
  // geschlossener Ring: der Lauf vor dem ersten Knoten endet mit dessen Keil (oben), der erste Lauf beginnt dahinter – fertig
  return out;
}

function segmentRunCore(
  pts: V[],
  closed: boolean,
  width: number,
  cfg: BlockPlanConfig,
  gables = { start: true, end: true },
  opts: {
    /** Knotenmodul aus (Teilläufe zwischen Knoten, segmentKnots) */
    noKnots?: boolean;
    /** Büro/Beherbergung ohne Wohngeschosse (Dok. 121 N2): generische (tiefe) Läufe nur alle ≤ 65 m teilen – ein Abschnitt trägt
     *  Kerne und Zonenplan selbst (floorplan.ts synthCores), statt 12-m-Platzhaltern ohne Kern */
    openPlan?: boolean;
    /** Beherbergung (17.12.2026): auch im Wohn-Tiefenband generische Abschnitte bis 65 m (Kerne nach Rettungsweg statt je Spänner) */
    lodging?: boolean;
    /**
     * gezeichnete Länge behalten (Nutzer 11.12.2026: gezeichnete Gebäude wurden nach dem Fertigstellen beschnitten): Eckschenkel an
     * einem freien Laufende werden nicht auf das gemessene Giebelfenster gekürzt – das Gebäude endet, wo es gezeichnet ist
     */
    keepEnds?: boolean;
    /** Büro im Skelettbau (Dok. 121, Nutzer 14.12.2026): eine durchgehende Geschossplatte je Lauf statt Wohnabschnitten (skeletonRun) */
    skeleton?: boolean;
    /** Kerntiefe des Eckkerns im Keil (knot.ts keilCoreDepth nach Geschossen); fehlt = KNOT_CORE_D */
    knotCoreD?: number;
    /** Laubengang für alle Seiten oder je Seite (Index wie `widths`) */
    laubengang?: boolean | readonly boolean[];
    /** Tiefe je Seite (Footprint-Segment; Tiefe je Schenkel, Nutzer 14.11.2026); fehlt = `width` überall */
    widths?: readonly number[];
    /** Nordrichtung im Rahmen der Punkte (Galerieseite des Laubengangs je Arm, Regel LG-7) */
    north?: V;
    /**
     * vorgegebene Galerieseite je Seite (true = Hof, false = Straße, null/fehlend = frei; Index wie `widths`), nur im Laubengang-Lauf
     * mit Stoß-Ecken bzw. Laubengang-Eckabschnitten (Regel LG-1/LG-7, Lärmfassung UMW-L12 in noiseAlternative.ts). Die Vorgabe ist
     * hart: lässt sie keine Belegung nach Regel LG-2 zu (an jedem Stoß ein Arm mit Hofgalerie), gibt es keine Segmentierung (null)
     */
    galleryCourt?: readonly (boolean | null | undefined)[];
  } = {},
): SegBlock[] | null {
  const n = pts.length;
  const sides = closed ? n : n - 1;
  if (sides < 1) return null;
  // Punkte oder Tiefe ohne Zahlenwert (NaN aus einer kaputten Eingabe): keine Segmentierung statt RangeError bei der Abschnittszahl
  if (!Number.isFinite(width) || pts.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) return null;
  const wOf = (k: number): number => {
    const v = opts.widths?.[((k % sides) + sides) % sides];
    return v !== undefined && v > 0 ? v : width;
  };
  const lgOf = (k: number): boolean => {
    const l = opts.laubengang;
    return Array.isArray(l) ? !!l[((k % sides) + sides) % sides] : !!l;
  };
  const w0 = wOf(0);
  const lg0 = lgOf(0);
  let uniform = true;
  for (let k = 1; k < sides; k++) if (Math.abs(wOf(k) - w0) > 1e-6 || lgOf(k) !== lg0) uniform = false;
  if (!uniform) return segmentRunPerSide(pts, closed, width, cfg, gables, wOf, lgOf, !!opts.keepEnds);
  const segs = segmentRunUniform(pts, closed, w0, cfg, gables, { laubengang: lg0, ...(opts.north ? { north: opts.north } : {}), ...(opts.galleryCourt ? { galleryCourt: opts.galleryCourt } : {}), ...(opts.keepEnds ? { keepEnds: true } : {}), ...(opts.openPlan ? { openPlan: true } : {}), ...(opts.lodging ? { lodging: true } : {}) });
  if (!segs) return null;
  for (const b of segs) {
    b.widths = b.centerline.slice(1).map(() => w0);
    if (!b.corner && lg0 && isLaubengangId(b.typologyId)) b.laubengang = true;
  }
  return segs;
}

/** Lauf mit einer Tiefe und einem Laubengang-Schalter für alle Seiten (siehe segmentRun) */
function segmentRunUniform(pts: V[], closed: boolean, width: number, cfg: BlockPlanConfig, gables: { start: boolean; end: boolean }, opts: { laubengang?: boolean; north?: V; galleryCourt?: readonly (boolean | null | undefined)[]; keepEnds?: boolean; openPlan?: boolean; lodging?: boolean }): SegBlock[] | null {
  const segs = segmentRunWith(pts, closed, width, cfg, gables, opts, false);
  // Regel LG-2d (Prüfung 15.11.2026, Leipziger Zone bei 11,5 m): ab 11 m Tiefe sind die Ecken eines Laubengangs Spänner-Eckmodule.
  // Verlangt eine Seite zwischen zwei Ecken Eckschenkel, die der Generator nicht plant (spaennerLegsPlannable: 32,5-m-Seite mit zwei
  // 15,5-m-Schenkeln, die Ecken blieben ohne Grundriss, auch verankert-frei und geteilt), werden die fast rechtwinkligen, zum Hof
  // drehenden Ecken wie unter 11 m zum Stoß zweier gerader Laubengang-Abschnitte (Regel LG-2); die übrigen bleiben Spänner-Ecken
  if (!opts.laubengang || usesGeneric(width) || !segs) return segs;
  const bad = (x: SegBlock[]) => x.filter((b) => b.corner && !spaennerLegsPlannable(b.centerline, width)).length;
  if (!bad(segs)) return segs;
  const alt = segmentRunWith(pts, closed, width, cfg, gables, opts, true);
  return alt && bad(alt) < bad(segs) ? alt : segs;
}

/**
 * Längster Eckschenkel einer Spänner-Ecke, den der Grundrissgenerator plant. Die Engine-Messung (CORNER_LEG_MAX_FIRST, planBlock)
 * erlaubt bei 11,5 m bis 18,5 m; der Generator plant an der schiefen Ecke (86°, Leipziger Zone, Prüfung 15.11.2026) erste Schenkel bis
 * 13,5 m (2/3/2 Zi bzw. 3/3/2 Zi), ab 14,5 m nicht mehr (4-Zi-Feld 8,8 × 10,8 m, 2-Zi-Feld 5,5 m breit). Darüber: Werte der Engine.
 */
export const spaennerLegMaxFirst = (w: number): number => (w <= 11.6 ? 13.5 : cornerLegMaxFirst(w));
/** Spänner-Eckabschnitt mit Schenkeln, die der Generator plant (erster Schenkel = erstes Stück der Mittellinie) */
export function spaennerLegsPlannable(cl: readonly V[], width: number): boolean {
  if (cl.length < 3) return true;
  const a = dist(cl[0]!, cl[1]!);
  const b = dist(cl[1]!, cl[2]!);
  return a <= spaennerLegMaxFirst(width) + 1e-6 && b <= cornerLegMaxSecond(width, a) + 1e-6;
}

/** segmentRun; `lgButt`: Stoß-Ecken eines Laubengangs auch ab 11 m Tiefe (Regel LG-2d) */
function segmentRunWith(pts: V[], closed: boolean, width: number, cfg: BlockPlanConfig, gables: { start: boolean; end: boolean }, opts: { laubengang?: boolean; north?: V; galleryCourt?: readonly (boolean | null | undefined)[]; keepEnds?: boolean; openPlan?: boolean; lodging?: boolean }, lgButtDeep: boolean): SegBlock[] | null {
  // tiefes Punkthaus (typologies.isDeepPointBlock): ein gerader Abschnitt mit zwei Giebeln bleibt ein Abschnitt mit Teilung
  const deepPoint = !closed && pts.length === 2 && gables.start && gables.end && !opts.laubengang && (isDeepPointBlock(width, dist(pts[0]!, pts[1]!)) || isBigPointBlock(width, dist(pts[0]!, pts[1]!)));
  const generic = (usesGeneric(width) || (!!opts.lodging && !opts.laubengang)) && !deepPoint;
  // Laubengang (14.11.2026): gerade Abschnitte als Laubengang-Familien mit eigener Abschnittslänge; Ecken ab 11 m Tiefe bleiben
  // Eckmodule (Spänner), darunter Laubengang-Ecken mit langen Schenkeln (LG_CORNER_LEG, Familien LG4–6_corner: je Arm Galerie zum
  // Hof und Kern, Regel LG-2)
  const lg = !!opts.laubengang;
  const n = pts.length;
  const sides = closed ? n : n - 1;
  if (sides < 1) return null;
  // Gebäudetiefe ≥ 14 m: der Streifen am Reihenanfang und Arm 1 werden mit der Tiefe schmaler (4,2 m statt 4,45 m bei 13,5 m); ein
  // 2-Zi-Streifen von 4,2 m plant der Generator nicht (Abstellraum-Seitenverhältnis), von 4,45 m schon (Matrix 13.11.2026) –
  // der Schenkel wird um den Betrag verlängert, der den Streifen auf 4,45 m hält
  // Laubengang über Eck bei Tiefen ohne Spänner-Eckteilung (unter 11 m): längere Eckschenkel, damit beide Arme des Eckabschnitts
  // eigene Laubengänge mit Wohnungen tragen; mit 11,35-m-Schenkeln blieben neben dem Gelenk nur ≈ 6,4 m
  // lange Stummel, für die der Generator keine Erschließung findet
  const lgCorner = lg && generic;
  const leg = lgCorner ? LG_CORNER_LEG : PLAN.cornerBlockLength / 2 + (width >= 13.9 ? 0.25 : 0);
  // Stoß-Ecken: unter 11 m immer (Regel LG-2), ab 11 m nur im Rückfall (Regel LG-2d, Ecken sonst Spänner-Eckmodule)
  const lgButt = lgCorner || (lg && lgButtDeep);
  /** längster Eckschenkel, der einen zu kurzen Arm neben einer Stoß-Ecke aufnimmt (Regel LG-2b) */
  const absorbMax = lgCorner ? LG_CORNER_LEG_MAX : spaennerLegMaxFirst(width);
  /** kürzester Arm an einer Stoß-Ecke; ab 11 m plant LG2 (Kern, 2 Zi und 1 Zi) schon ab LG_SECTION_MIN */
  const buttMinArm = lgCorner ? LG_BUTT_MIN_ARM : LG_SECTION_MIN;
  /** kürzester Schenkel einer Ecke neben einem Stoß-Arm: Spänner-Ecken (ab 11 m) geben bis CORNER_LEG_MIN her, damit der Arm reicht */
  const legMin = lgButt && !lgCorner ? Math.min(leg, CORNER_LEG_MIN) : leg;
  // dort auch keine Reststücke unter 14 m zwischen den Ecken (zu kurz für Kern und zwei Wohnungen): sie gehen an die Schenkel
  const minStraightAt = (cs: boolean, ce: boolean): number => (lgCorner && (cs || ce) ? PLAN.minBlockRelaxed : generic ? 8 : PLAN.minBlock);
  const dirs: V[] = [];
  const lens: number[] = [];
  for (let k = 0; k < sides; k++) {
    const a = pts[k];
    const b = pts[(k + 1) % n];
    dirs.push(norm(sub(b, a)));
    lens.push(dist(a, b));
  }
  // Knotenmodul (stumpfe Ecken, siehe obtuseLegGrowth): Seitenlängen und Schenkel in der rechtwinkligen Fassung, beim Bilden der
  // Blöcke zurück (knotIn = rechtwinklig − echt am Ende der ankommenden Seite, knotOut = am Anfang der abgehenden)
  const knotIn = new Array<number>(sides).fill(0);
  const knotOut = new Array<number>(sides).fill(0);
  if (!generic) {
    for (let v = closed ? 0 : 1; v < sides; v++) {
      const g = obtuseLegGrowth(dirs[(v - 1 + sides) % sides], dirs[v], width / 2, width / 2);
      knotIn[v] = g.prev;
      knotOut[v] = g.next;
    }
    for (let k = 0; k < sides; k++) lens[k] += knotOut[k] + (closed || k < sides - 1 ? knotIn[(k + 1) % sides] : 0);
  }
  // Laubengang-Ecke als Stoß (Regel LG-2, Prüfung 15.11.2026): an rechtwinkligen (bis LG_BUTT_MAX_DEG) Ecken, die zum Hof drehen,
  // entsteht kein Eckabschnitt, sondern zwei gerade Laubengang-Abschnitte. Ein Arm läuft bis an die Außenecke durch (sein Ende ist
  // Giebel: Eckwohnung mit zwei Straßenfassaden), der andere stößt an dessen Hofseite (Trennwand). Der durchlaufende Arm hat die
  // Galerie zum Hof, der stoßende nach Lärm und Besonnung (Regel LG-7, assignGalleries); beide Galerien treffen sich an der Ecke.
  // Galerie im Eckquadrat (Prüfung 15.11.2026, begründete Lösung): die Hofgalerie des durchlaufenden Arms führt auf einer Gebäudetiefe
  // an der Stirnwand des stoßenden Arms entlang bis zur Straßenfassade und ist dort offen, zum Hof ist sie über die Breite des
  // stoßenden Arms durch dessen Stirnwand geschlossen – ein an beiden Enden offener Gang (Querlüftung, zweiter Ausgang zur Straße),
  // kein innenliegender Flur. Er erschließt die Eckwohnung (Eingang dort); deren Aufenthaltsräume haben dort keine Fenster (C-H7),
  // sie liegen an Straße und Giebel. Ein Galerieende vor dem Eckquadrat ließe die Eckwohnung ohne Eingang an der Galerie. Offen:
  // Nachweis der Rauchableitung des offenen Gangs (Brandschutzplanung).
  // Jeder Arm ist ein gewöhnlicher gerader Laubengang mit Kern und Teilung – der Generator plant ihn verankert in Sekunden.
  // Schiefe (über LG_BUTT_MAX_DEG) und zur Straße drehende Ecken bleiben Laubengang-Eckabschnitte (LG4–6_corner); der Host-Adapter
  // plant auch sie als Stoß (Regel LG-2c).
  const butt = new Array<boolean>(sides).fill(false);
  // Galerieseite je Arm (Regel LG-7, Umweltfaktoren) und durchlaufender Arm je Stoß-Ecke (siehe assignGalleries)
  let court: boolean[] | null = null;
  /** Stoß an Ecke v: läuft der ankommende Arm (v − 1) bis an die Außenecke (sonst der abgehende Arm v) */
  const inThrough = (v: number): boolean => !court || court[(v - 1 + sides) % sides];
  /** Abzug am Anfang/Ende eines Arms an einer Stoß-Ecke: der durchlaufende Arm reicht eine halbe Tiefe über den Eckpunkt hinaus,
   * der stoßende beginnt bzw. endet an dessen Hofseite (eine halbe Tiefe vor dem Eckpunkt) */
  // rechtwinklig: ±halbe Tiefe; schwach schief: so, dass kein Rechteck über die Straßenlinie des anderen Arms ragt bzw. in ihn hineinreicht
  const buttGeom = (v: number) => {
    const d0 = dirs[(v - 1 + sides) % sides];
    const d1 = dirs[v % sides];
    const ts = Math.sign(signedArea(pts)) || 1;
    // Hofnormalen beider Arme
    const n0c = { x: -d0.y * ts, y: d0.x * ts };
    const n1c = { x: -d1.y * ts, y: d1.x * ts };
    const h = width / 2;
    const a = Math.abs(n0c.x * n1c.x + n0c.y * n1c.y);
    const d1n0 = d1.x * n0c.x + d1.y * n0c.y;
    const d0n1 = -(d0.x * n1c.x + d0.y * n1c.y);
    return {
      /** Ende des ankommenden Arms: durchlaufend (negativ = über den Eckpunkt hinaus) bzw. stoßend */
      inThrough: (-h * (1 - a)) / d0n1,
      inButt: (h * (1 + a)) / d0n1,
      /** Anfang des abgehenden Arms: stoßend bzw. durchlaufend */
      outButt: (h * (1 + a)) / d1n0,
      outThrough: (-h * (1 - a)) / d1n0,
    };
  };
  const buttStart = (k: number): number => (inThrough(k) ? buttGeom(k).outButt : buttGeom(k).outThrough);
  /**
   * Laubengang-Eckabschnitte je Ecke (Regel LG-7a): 1 – Ecke dreht zum Hof, −1 – zur Straße, 0 – kein Eckabschnitt (Stoß, Laufende,
   * kein Laubengang unter 11 m). Der erste Arm des Eckabschnitts läuft bis an die Außenecke; seine Galerie liegt an der Innenseite
   * der Drehung (Eckwohnung mit Außenfassade und Giebel), die des zweiten Arms ist frei (Lärm und Besonnung wie ein gerader Arm).
   */
  let lgTurn: number[] = new Array<number>(sides).fill(0);
  const lgCornerTurns = (): number[] => {
    const ts = Math.sign(signedArea(pts));
    return dirs.map((_, v) => {
      if (!lgCorner || butt[v] || (!closed && v === 0)) return 0;
      const d0 = dirs[(v - 1 + sides) % sides];
      const d1 = dirs[v];
      const cross = d0.x * d1.y - d0.y * d1.x;
      return Math.abs(cross) < 1e-9 ? 0 : Math.sign(cross) === ts ? 1 : -1;
    });
  };
  const buttEnd = (k: number): number => (inThrough((k + 1) % sides) ? buttGeom(k + 1).inThrough : buttGeom(k + 1).inButt);
  if (lgButt) {
    const turnSign = Math.sign(signedArea(pts));
    for (let v = closed ? 0 : 1; v < sides; v++) {
      const d0 = dirs[(v - 1 + sides) % sides];
      const d1 = dirs[v];
      const cos = d0.x * d1.x + d0.y * d1.y;
      const cross = d0.x * d1.y - d0.y * d1.x;
      butt[v] = Math.abs(cos) <= Math.sin((LG_BUTT_MAX_DEG * Math.PI) / 180) && turnSign !== 0 && Math.sign(cross) === turnSign;
    }
    // jeder Arm an einer Stoß-Ecke braucht Platz für einen eigenen Abschnitt (mindestens buttMinArm), sonst bleibt die Ecke ein
    // Eckabschnitt. Ausnahme (Regel LG-2b, Leipziger Zone 15.11.2026: 27-m-Seite zwischen einer Stoß-Ecke und einer schiefen Ecke):
    // liegt am anderen Ende eine Laubengang-Ecke, nimmt deren Schenkel den ganzen Arm auf (bis LG_CORNER_LEG_MAX) – vorher fiel der
    // Stoß weg, zwei 20-m-Schenkel passten nicht auf die Seite und der Blockrand bildete sich nicht
    // fest vorgegebene Galerieseiten: ein zu kurzer Arm wird an seiner Stoß-Ecke zum durchlaufenden (Galerie zum Hof, der andere Arm
    // zur Straße), wenn er dadurch lang genug wird (Leipziger Zone 15.11.2026: 32,5-m-Seite zwischen Stoß- und schiefer Ecke)
    // Vorgabe des Aufrufers (opts.galleryCourt, Regel LG-1: eine Galerieseite je Seite) ist hart, die eigenen Vorgaben unten nicht
    const given = Array.from({ length: sides }, (_, k): boolean | undefined => opts.galleryCourt?.[k] ?? undefined);
    const hasGiven = given.some((x) => x !== undefined);
    const fixed = given.slice();
    const north = opts.north ?? { x: 0, y: 1 };
    for (let changed = true; changed; ) {
      changed = false;
      lgTurn = lgCornerTurns();
      court = turnSign !== 0 ? assignGalleries(dirs, closed, butt, turnSign, north, fixed, lgTurn) : null;
      if (turnSign !== 0 && !court) {
        // widersprüchliche Vorgaben: ohne die eigenen neu belegen (die betroffenen Stöße fallen unten weg); die des Aufrufers bleiben,
        // lassen sie keine Belegung zu, gibt es keine Segmentierung (keine Galerie, die im Schenkel die Seite wechselt)
        for (let k = 0; k < sides; k++) fixed[k] = given[k];
        court = assignGalleries(dirs, closed, butt, turnSign, north, fixed, lgTurn);
        if (!court && hasGiven) return null;
      }
      for (let k = 0; k < sides; k++) {
        const cs = closed || k > 0;
        const ce = closed || k < sides - 1;
        const kp = (k - 1 + sides) % sides;
        const kn = (k + 1) % sides;
        if (!(cs && butt[k]) && !(ce && butt[kn])) continue;
        const ls = cs ? (butt[k] ? buttStart(k) : legMin) : 0;
        const le = ce ? (butt[kn] ? buttEnd(k) : legMin) : 0;
        if (lens[k] - ls - le >= buttMinArm - 1e-6) continue;
        const absorbStart = cs && ce && butt[kn] && !butt[k] && lens[k] - le <= absorbMax + 1e-6 && lens[k] - le >= leg - 1e-6;
        const absorbEnd = cs && ce && butt[k] && !butt[kn] && lens[k] - ls <= absorbMax + 1e-6 && lens[k] - ls >= leg - 1e-6;
        // Regel LG-7b: hat der Arm nach Lärm und Besonnung die Galerie an der Straße, nimmt zuerst der Schenkel der Laubengang-Ecke am
        // anderen Ende den Rest auf (Galerieseite bleibt) – das Durchlaufen erzwänge die Hofgalerie (leip-t10: NNW-Flügel mit 32,5 m,
        // Wohnräume sonst nach Norden zur Straße)
        if ((absorbStart || absorbEnd) && court && !court[k]) continue;
        // Arm k an seinen Stoß-Ecken durchlaufen lassen (Anfang: k Hof, Vorgänger Straße; Ende: k Hof)
        const lsT = cs && butt[k] ? buttGeom(k).outThrough : ls;
        const leT = ce && butt[kn] ? buttGeom(k + 1).inThrough : le;
        const needPrevStreet = cs && butt[k] && ls > 0;
        if (lens[k] - lsT - leT >= buttMinArm - 1e-6 && fixed[k] !== false && !(needPrevStreet && fixed[kp] === true) && !(fixed[k] === true && (!needPrevStreet || fixed[kp] === false))) {
          fixed[k] = true;
          if (needPrevStreet) fixed[kp] = false;
          changed = true;
          break;
        }
        if (absorbStart || absorbEnd) continue;
        if (cs) butt[k] = false;
        if (ce) butt[kn] = false;
        changed = true;
        break;
      }
    }
  }
  /** Abweichung der Ecke v vom rechten Winkel (Grad) */
  const skewOf = (v: number): number => {
    const d0 = dirs[(v - 1 + sides) % sides];
    const d1 = dirs[v % sides];
    return Math.abs(90 - (Math.acos(Math.max(-1, Math.min(1, d0.x * d1.x + d0.y * d1.y))) * 180) / Math.PI);
  };
  /** Sollschenkel an Ecke v (Regel LG-2e: schiefe Laubengang-Ecken länger) */
  /** Zuschlag der spitzen schiefen Ecke v (acuteLegGrowth; Spänner-Ecken) */
  const acuteAt = (v: number): number => (generic || lg ? 0 : acuteLegGrowth(dirs[(v - 1 + sides) % sides], dirs[v % sides], width, leg));
  const legAt = (v: number): number => (lgCorner && skewOf(v) > LG_BUTT_MAX_DEG + 1e-6 ? leg + LG_CORNER_LEG_SKEW : leg + acuteAt(v));
  const legStart = new Array<number>(sides).fill(0);
  const legEnd = new Array<number>(sides).fill(0);
  /**
   * Ecke v umgekehrt orientiert (Nutzer 13.11.2026, U mit 32,7 m zwischen zwei Ecken): der Schenkel NACH dem Eck ist ihr
   * erster (mit dem Kern), der davor ihr zweiter. Nur gesetzt, wenn die übliche Orientierung keine regelkonforme
   * Verteilung zulässt; die Mittellinie des Eckblocks läuft dann rückwärts.
   */
  const rev = new Array<boolean>(sides).fill(false);
  const straights: number[][] = [];
  for (let k = 0; k < sides; k++) {
    const cs = closed || k > 0;
    const ce = closed || k < sides - 1;
    // Stoß: der abgehende Arm beginnt an der Hofseite des ankommenden (halbe Tiefe nach dem Eckpunkt), der ankommende endet an der
    // Außenecke (halbe Tiefe über den Eckpunkt hinaus)
    legStart[k] = cs ? (butt[k] ? buttStart(k) : legAt(k)) : 0;
    legEnd[k] = ce ? (butt[(k + 1) % sides] ? buttEnd(k) : legAt(k + 1)) : 0;
    let r = lens[k] - legStart[k] - legEnd[k];
    // Stoß an einem Ende, Spänner-Ecke am anderen (Regel LG-2d): reicht der Arm erst mit einem kürzeren Eckschenkel (bis legMin), gibt
    // die Ecke her (Leipziger Zone bei 11,5 m: 31-m-Seite, Arm 13,9 m mit 11,35-m-Schenkel, 14,75 m mit 10,5 m)
    if (lgButt && !lgCorner && cs && ce && butt[k] !== butt[(k + 1) % sides] && r < buttMinArm - 1e-6 && r + leg - legMin >= buttMinArm - 1e-6) {
      const d = buttMinArm - r;
      if (butt[k]) legEnd[k] -= d;
      else legStart[k] -= d;
      r = buttMinArm;
    }
    // Stoß an einem Ende, Laubengang-Ecke am anderen: der Rest gehört ganz zum Eckschenkel (Regel LG-2b)
    if (lgButt && cs && ce && butt[k] !== butt[(k + 1) % sides] && r < buttMinArm - 1e-6 && (butt[k] ? legEnd[k] : legStart[k]) + r <= absorbMax + 1e-6) {
      if (butt[k]) legEnd[k] += r;
      else legStart[k] += r;
      straights.push([]);
      continue;
    }
    // eine Seite, die die Schenkel nur ohne den Zuschlag der spitzen Ecke fasst: Zuschlag so weit zurück, wie nötig
    if (r < -1e-6) {
      const gS = cs && !butt[k] && !lgCorner ? acuteAt(k) : 0;
      const gE = ce && !butt[(k + 1) % sides] && !lgCorner ? acuteAt(k + 1) : 0;
      if (gS + gE > 0 && r + gS + gE >= -1e-6) {
        const cut = -r;
        legStart[k] -= (cut * gS) / (gS + gE);
        legEnd[k] -= (cut * gE) / (gS + gE);
        r = 0;
      }
    }
    if (r < -1e-6) return null;
    // Arm an einer Stoß-Ecke ab 11 m (Regel LG-2d): ein Laubengang-Abschnitt ab buttMinArm, kein Reststück für die Eckschenkel
    const buttArm = lgButt && !lgCorner && ((cs && butt[k]) || (ce && butt[(k + 1) % sides]));
    if (r < (buttArm ? Math.min(buttMinArm, minStraightAt(cs, ce)) : minStraightAt(cs, ce)) - 1e-6) {
      if (r > 1e-6) {
        let rem = generic ? null : cs && ce ? placeBetweenCorners(r, leg, width, rev[k], !rev[(k + 1) % sides]) : placeRemainder(r, cs, ce, leg, width);
        // zwischen zwei Ecken zu kurz für einen eigenen Abschnitt und zu lang für die Schenkel: die Ecke am Seitenanfang
        // umdrehen (ihr Schenkel auf dieser Seite wird ihr erster), wenn ihr anderer Schenkel als zweiter passt (im Ring an
        // der ersten Ecke ist er noch beim Sollmaß; die letzte Seite rechnet ihn dann als zweiten Schenkel)
        if (!rem && !generic && cs && ce && !rev[k] && (k === 0 ? closed : legOk(legEnd[k - 1], cornerLegMaxSecond(width, leg)))) {
          const alt = placeBetweenCorners(r, leg, width, true, !rev[(k + 1) % sides]);
          if (alt) {
            rev[k] = true;
            rem = alt;
          }
        }
        if (!rem && !generic && cs && ce) rem = placeRemainder(r, cs, ce, leg, width);
        if (rem) {
          legStart[k] += rem.start;
          legEnd[k] += rem.end;
          straights.push(rem.straight > 0 ? [rem.straight] : []);
          if (rem.straight > 0) {
            // der abgespaltene Teil ist ein eigener gerader Abschnitt (eigener Kern): Eckschenkel auf Sollmaß
            legStart[k] = cs ? rem.legStart : 0;
            legEnd[k] = ce ? rem.legEnd : 0;
          }
          continue;
        }
        if (cs && ce) {
          const sp = !generic && splitOver(r, leg, leg, width, width, rev[k], !rev[(k + 1) % sides], !rev[k] && (k === 0 ? closed : legOk(legEnd[k - 1], cornerLegMaxSecond(width, leg))));
          if (sp) {
            rev[k] = sp.rev;
            legStart[k] += sp.start;
            legEnd[k] += sp.end;
          } else {
            legStart[k] += r / 2;
            legEnd[k] += r / 2;
          }
        } else if (cs) {
          legStart[k] += r;
          if (legStart[k] > 26) return null;
        } else if (ce) {
          legEnd[k] += r;
          if (legEnd[k] > 26) return null;
        } else {
          return null;
        }
      } else if (!cs && !ce) return null;
      straights.push([]);
      continue;
    }
    // Laubengang: eigene Abschnittslängen; passt keine, die üblichen (der Abschnitt wird dann ggf. Spänner, siehe unten)
    // Laubengang zu kurz für einen eigenen Abschnitt (unter 17,5 m) bei Tiefen ohne Spänner: ein Abschnitt über die ganze Länge
    // (der Generator plant ihn frei) statt zweier Stummel von 8–9 m, die keine Wohnung aufnehmen (Riegel 17 × 9,5 m)
    const lgShort = lg && generic && r < LG_BLOCK.min - 1e-6 && r >= PLAN.minBlockRelaxed - 1e-6 ? 1 : null;
    // (Regel LG-5: Laubengang auch bei 12 m Tiefe zwischen zwei Ecken – der Nutzer hat ihn gewählt; was die verankerte Teilung
    // dort nicht plant, fängt die Rückfallebene der freien Suche an derselben Galerie auf)
    let cnt = deepPoint ? 1 : generic && opts.openPlan && !lg ? Math.max(1, Math.ceil(r / 65 - 1e-9)) : ((lg ? splitCount(r, generic, true, width) : null) ?? lgShort ?? splitCount(r, generic));
    if (cnt === null) return null;
    // Regel LG-8 (Prüfung 15.11.2026, Leipziger Zone bei 11,5 m: 43,8 m zwischen zwei Spänner-Ecken als zwei Abschnitte von 21,9 m –
    // keine Wohnungsfolge mit lauter planbaren Feldern, die freie Suche setzte zwei Kerne je Abschnitt, 3D zeigte einen): trägt die
    // gleichmäßige Teilung keinen planbaren Abschnitt (laubengang.ts lgSectionPlannable), einen Abschnitt mehr (bis LG_SECTION_MIN
    // herunter: 3 × 14,6 m mit je Kern, 2-Zi- und 1-Zi-Wohnung, plant verankert) oder einen weniger (bis LG_BLOCK.max) – sonst bleibt es
    // bei der Teilung, die Rückfallebenen der Teilung (building.ts) sichern den Grundriss
    if (lg && cnt >= 1) {
      const sg = cs ? butt[k] && !inThrough(k) : gables.start;
      const eg = ce ? butt[(k + 1) % sides] && inThrough((k + 1) % sides) : gables.end;
      // Regel LG-8c: planbar heißt auch in planBlock grün (lgGreen.ts) – die Spannenrechnung allein meldete an den Rändern ihrer
      // Fenster planbar, wo keine Variante lauter planbare Felder hat (Blockrand 80 × 60 m bei 11,5 m: 25,85 m)
      const plannable = (L: number, s: boolean, e: boolean): boolean => lgSectionPlannable(L, width, s, e) && lgSectionGreen(L, width, s, e, cfg);
      const fits = (c: number): boolean => {
        const L = r / c;
        for (let i = 0; i < c; i++) if (!plannable(L, i === 0 && sg, i === c - 1 && eg)) return false;
        return true;
      };
      const fitsAt = (c: number, len: number): boolean => {
        const L = len / c;
        if (L < LG_SECTION_MIN - 1e-6 || L > LG_BLOCK.max + 1e-6) return false;
        for (let i = 0; i < c; i++) if (!plannable(L, i === 0 && sg, i === c - 1 && eg)) return false;
        return true;
      };
      if (!fits(cnt)) {
        const alt = [cnt + 1, cnt - 1].find((c) => c >= 1 && r / c >= LG_SECTION_MIN - 1e-6 && r / c <= LG_BLOCK.max + 1e-6 && fits(c));
        if (alt !== undefined) cnt = alt;
        // Regel LG-8b (Prüfung 15.11.2026, Leipziger Zone bei 11,5 m: 20,8-m-Abschnitt zwischen Spänner-Ecke und Stoß – keine
        // Wohnungsfolge mit lauter planbaren Feldern, eine Abschnittszahl mehr oder weniger geht nicht, die freie Suche plante drei
        // 1-Zi-Wohnungen mit Wohnräumen bis 47 m²): die Spänner-Ecken an den Enden geben Schenkellänge her oder nehmen sie auf, im
        // gemessenen Fenster (CORNER_LEG_MIN bis zum kleineren der beiden Höchstmaße, spaennerLegsPlannable), kleinste Verschiebung
        // zuerst
        else if (!generic) {
          const kn = (k + 1) % sides;
          const legMax = Math.min(spaennerLegMaxFirst(width), cornerLegMaxSecond(width, leg));
          const adjS = cs && !butt[k];
          const adjE = ce && !butt[kn];
          // Spielraum je Ende: + Schenkel länger (Abschnitt kürzer), − Schenkel kürzer
          const upS = adjS ? Math.max(0, legMax - legStart[k]) : 0;
          const dnS = adjS ? Math.max(0, legStart[k] - CORNER_LEG_MIN) : 0;
          const upE = adjE ? Math.max(0, legMax - legEnd[k]) : 0;
          const dnE = adjE ? Math.max(0, legEnd[k] - CORNER_LEG_MIN) : 0;
          let found: { d: number; c: number } | null = null;
          for (let step = 1; step * 0.05 <= Math.max(upS + upE, dnS + dnE) + 1e-9 && !found; step++) {
            for (const d of [step * 0.05, -step * 0.05]) {
              if ((d > 0 && d > upS + upE + 1e-9) || (d < 0 && -d > dnS + dnE + 1e-9)) continue;
              const c = [cnt, cnt + 1, cnt - 1].find((x) => x >= 1 && fitsAt(x, r - d));
              if (c !== undefined) {
                found = { d, c };
                break;
              }
            }
          }
          if (found) {
            const { d } = found;
            const capS = d > 0 ? upS : dnS;
            const capE = d > 0 ? upE : dnE;
            const sS = Math.sign(d) * Math.min(Math.abs(d) * (capS / (capS + capE || 1)), capS);
            legStart[k] += sS;
            legEnd[k] += d - sS;
            r -= d;
            cnt = found.c;
          }
        }
      }
    }
    straights.push(new Array<number>(cnt).fill(r / cnt));
  }

  // Schenkelpaare an den Ecken offener Läufe: ist das Paar (erster, zweiter Schenkel) nicht regelkonform teilbar, wird der
  // Schenkel am freien Laufende gekürzt (Gebäude endet früher), sofern dort kein gerader Abschnitt anschließt – nicht bei
  // gezeichneten Gebäuden (keepEnds)
  if (!closed && !generic && !opts.keepEnds) {
    const shorten = (cur: number, ok: (v: number) => boolean): number | null => {
      for (let v = cur; v >= CORNER_LEG_MIN - 1e-9; v -= 0.05) if (ok(v)) return v;
      return null;
    };
    for (let v = 1; v < sides; v++) {
      const prev = v - 1;
      // Schenkel an einem freien Giebelende (kein gerader Abschnitt davor/danach): der Generator plant die Eckfelder nach
      // Messung (Prüfstand 12.11.2026, Tiefe 13 m) nur bis 14 m (erster) bzw. 12,5 m (zweiter Schenkel) mit Giebel
      const gA = prev === 0 && straights[0].length === 0 && gables.start;
      const gB = v === sides - 1 && straights[v].length === 0 && gables.end;
      if (gA && legEnd[prev] > CORNER_GABLE_MAX_FIRST) legEnd[prev] = shorten(legEnd[prev], (x) => legOk(x, CORNER_GABLE_MAX_FIRST)) ?? legEnd[prev];
      if (gB && legStart[v] > CORNER_GABLE_MAX_SECOND) legStart[v] = shorten(legStart[v], (x) => legOk(x, CORNER_GABLE_MAX_SECOND)) ?? legStart[v];
      const a = legEnd[prev];
      const b = legStart[v];
      // Schenkel an einem freien Giebelende haben ihr eigenes gemessenes Fenster (Giebelfläche statt Anschluss)
      const pairOk = (x: number, y: number): boolean =>
        rev[v]
          ? cornerPairOk(width, y, x)
          : legOk(x, gA ? CORNER_GABLE_MAX_FIRST : cornerLegMaxFirst(width)) && legOk(y, gB ? CORNER_GABLE_MAX_SECOND : cornerLegMaxSecond(width, x));
      if (pairOk(a, b)) continue;
      const freeA = prev === 0 && straights[0].length === 0;
      const freeB = v === sides - 1 && straights[v].length === 0;
      // kleinster Gesamtverlust über beide freien Schenkel
      let best: [number, number] | null = null;
      let bestLoss = Infinity;
      for (let x = freeA ? a : a; x >= (freeA ? CORNER_LEG_MIN : a) - 1e-9; x -= 0.05) {
        for (let y = b; y >= (freeB ? CORNER_LEG_MIN : b) - 1e-9; y -= 0.05) {
          if (!pairOk(x, y)) continue;
          const loss = a - x + (b - y);
          if (loss < bestLoss - 1e-9) {
            bestLoss = loss;
            best = [x, y];
          }
          break;
        }
        if (!freeA) break;
      }
      if (best) {
        legEnd[prev] = best[0];
        legStart[v] = best[1];
      }
    }
  }

  const blocks: SegBlock[] = [];
  let cornerToggle = 0;
  const cornerBlock = (v: number) => {
    const prev = (v - 1 + sides) % sides;
    const p = pts[v % n];
    // Laubengang-Eckabschnitt (Regel LG-7a): der Arm mit der Galerie an der Innenseite der Drehung läuft durch (erster Arm); hat sie
    // nur der abgehende Arm, läuft die Mittellinie rückwärts. Der zweite Arm behält die Galerieseite seiner Seite.
    let lgArmBOuter: boolean | undefined;
    const tv = lgTurn[v % sides];
    if (lgCorner && court && tv !== 0) {
      const inner = (k: number): boolean => (tv > 0 ? court![k] : !court![k]);
      if (!inner(prev) && inner(v % sides)) rev[v % sides] = true;
      lgArmBOuter = rev[v % sides] ? !inner(prev) : !inner(v % sides);
    }
    const a = sub(p, mul(dirs[prev], legEnd[prev] - knotIn[v % sides]));
    const b = add(p, mul(dirs[v % sides], legStart[v % sides] - knotOut[v % sides]));
    blocks.push({
      centerline: rev[v % sides] ? [b, p, a] : [a, p, b],
      widths: [width, width],
      corner: true,
      startGable: false,
      endGable: false,
      // Laubengang-Ecke unter 11 m (Regel LG-2): Laubengang-Eckfamilie (je Arm Galerie und Kern), sonst generisch
      typologyId: generic
        ? lgCorner
          ? chooseFamily({ width, length: legEnd[prev] + legStart[v % sides], startGable: false, endGable: false, corner: true, laubengang: true }, cfg)
          : GENERIC_ID
        : CORNER_IDS[cornerToggle++ % 2],
      length: legEnd[prev] + legStart[v % sides] - knotIn[v % sides] - knotOut[v % sides],
      ...(lgArmBOuter !== undefined ? { lgArmBOuter } : {}),
    });
  };
  for (let k = 0; k < sides; k++) {
    if ((closed || k > 0) && !butt[k]) cornerBlock(k);
    let cur = add(pts[k], mul(dirs[k], legStart[k] - knotOut[k]));
    // Stoß: das Ende des durchlaufenden Arms an der Außenecke ist Giebel (Straßenfassade)
    const endsInButt = (closed || k < sides - 1) && butt[(k + 1) % sides] && inThrough((k + 1) % sides);
    const startsInButt = (closed || k > 0) && butt[k] && !inThrough(k);
    const courtGallery = lgButt && court ? court[k] : undefined;
    straights[k].forEach((L, i) => {
      const nxt = add(cur, mul(dirs[k], L));
      blocks.push({
        centerline: [cur, nxt],
        widths: [width],
        corner: false,
        startGable: startsInButt && i === 0,
        endGable: endsInButt && i === straights[k].length - 1,
        typologyId: '',
        length: L,
        ...(courtGallery !== undefined ? { courtGallery } : {}),
      });
      cur = nxt;
    });
  }
  if (!closed && blocks.length) {
    blocks[0].startGable = gables.start;
    blocks[blocks.length - 1].endGable = gables.end;
  }
  for (const b of blocks) {
    if (!b.corner) {
      const ctx = { width, length: b.length, startGable: b.startGable, endGable: b.endGable, corner: false };
      b.typologyId = generic && !lg ? GENERIC_ID : chooseFamily({ ...ctx, laubengang: lg }, cfg);
      // Laubengang zu kurz (keine Laubengang-Familie passt): ab 11 m Tiefe der übliche Spänner
      if (lg && b.typologyId === GENERIC_ID && !generic) b.typologyId = chooseFamily(ctx, cfg);
    }
  }
  return blocks;
}

/**
 * Galerieseite je Arm eines Winkels/Blockrands mit Laubengang unter 11 m (Regel LG-7, Nutzer 15.11.2026: „Umweltfaktoren stärker in
 * die Grundrissermittlung“). Je Arm kostet die Lage der Wohnräume (der Galerie gegenüber):
 *  - an der Straße (Außenseite, Lärm, A-08): LG_NOISE_WEIGHT (geschlossener Blockrand 2, offener Winkel 1 – dort ist die Außenseite
 *    nicht sicher Straße),
 *  - nach Norden: LG_SUN_WEIGHT × Nordanteil der Fassadennormalen (Besonnung, DIN 5034-1),
 *  - an der Straße und im Nordsektor zugleich: zusätzlich LG_NORTH_STREET_WEIGHT (Rampe 60°–30° von Norden; Regel LG-7b, A-08:
 *    ein Nordflügel bekommt die Galerie nicht zum sonnigen, ruhigen Hof).
 * Zwangsbedingung an jeder Stoß-Ecke (Regel LG-2): der durchlaufende Arm hat die Galerie zum Hof – seine Eckwohnung braucht neben
 * der Galerie Straße und Giebel als Fensterseiten; mit der Galerie an der Straße blieben ihr nur der Giebel (Messung 15.11.2026:
 * Schlafen ohne Fenster). Gesucht ist die günstigste Belegung, in der an jeder Stoß-Ecke mindestens ein Arm die Galerie zum Hof hat
 * (dieser läuft dann durch); bei gleicher Summe die gleichmäßigere (Summe der Quadrate). Im Rechteck-Blockrand liegen damit die
 * Galerien des Nord- und Südflügels an der Straße (Wohnen und Schlafen ruhig zum Hof), die des Ost- und Westflügels am Hof.
 * Über 14 Seiten: alle Galerien zum Hof (bisherige Regel). `fixed` gibt Seiten vor (Arm muss durchlaufen, siehe segmentRun);
 * ohne zulässige Belegung: null.
 * Regel LG-7a (Prüfung 15.11.2026, leip-t10 und schiefer Blockrand): Laubengang-Eckabschnitte (`lgTurn` je Ecke, siehe segmentRun)
 * binden wie eine Stoß-Ecke – ein Arm hat die Galerie an der Innenseite der Drehung (zum Hof bzw. an einer zur Straße drehenden Ecke
 * zur Straße) und läuft durch, der andere wählt frei. Jede Seite hat damit EINE Galerieseite für alle ihre Abschnitte und den Arm
 * des Eckabschnitts – vorher lag die Galerie des Eckabschnitts fest am Hof und der gerade Abschnitt dazwischen an der Straße, die
 * Galerie wechselte im Flügel die Seite.
 */
export function assignGalleries(dirs: V[], closed: boolean, butt: boolean[], turnSign: number, north: V, fixed: readonly (boolean | undefined)[] = [], lgTurn: readonly number[] = []): boolean[] | null {
  const sides = dirs.length;
  const wn = closed ? LG_NOISE_WEIGHT.closed : LG_NOISE_WEIGHT.open;
  const cost = (k: number, courtGal: boolean): number => {
    const d = dirs[k];
    // Hofnormale (Innenseite der Drehung)
    const nc = { x: -d.y * turnSign, y: d.x * turnSign };
    const living = courtGal ? { x: -nc.x, y: -nc.y } : nc;
    const n = Math.max(0, living.x * north.x + living.y * north.y);
    const sector = Math.min(1, Math.max(0, (n - LG_NORTH_RAMP[0]) / (LG_NORTH_RAMP[1] - LG_NORTH_RAMP[0])));
    return (courtGal ? wn + LG_NORTH_STREET_WEIGHT * sector : 0) + LG_SUN_WEIGHT * n;
  };
  // [Arm vor der Ecke, Arm danach, Innenseite = Hof?]
  const cons: [number, number, boolean][] = [];
  for (let v = closed ? 0 : 1; v < sides; v++) {
    if (butt[v]) cons.push([(v - 1 + sides) % sides, v, true]);
    else if (lgTurn[v]) cons.push([(v - 1 + sides) % sides, v, lgTurn[v]! > 0]);
  }
  const pref = dirs.map((_, k) => fixed[k] ?? cost(k, true) < cost(k, false) - 1e-9);
  if (!cons.length) return pref;
  if (sides > 14) {
    // bisherige Regel: alle zum Hof; zur Straße drehende Laubengang-Ecken verlangen dort eine Straßengalerie
    const all = dirs.map(() => true);
    for (const [a, b, inner] of cons) if (!inner && all[a] && all[b]) all[b] = false;
    return all.some((x, k) => fixed[k] !== undefined && fixed[k] !== x) || !cons.every(([a, b, inner]) => (inner ? all[a] || all[b] : !all[a] || !all[b])) ? null : all;
  }
  let best: boolean[] | null = null;
  let bestSum = Infinity;
  let bestSq = Infinity;
  for (let mask = 0; mask < 1 << sides; mask++) {
    const c = dirs.map((_, k) => ((mask >> k) & 1) === 1);
    if (!cons.every(([a, b, inner]) => (inner ? c[a] || c[b] : !c[a] || !c[b])) || c.some((x, k) => fixed[k] !== undefined && fixed[k] !== x)) continue;
    let sum = 0;
    let sq = 0;
    for (let k = 0; k < sides; k++) {
      const x = cost(k, c[k]);
      sum += x;
      sq += x * x;
    }
    if (sum < bestSum - 1e-9 || (sum < bestSum + 1e-9 && sq < bestSq - 1e-9)) {
      best = c;
      bestSum = sum;
      bestSq = sq;
    }
  }
  return best;
}

/**
 * Lauf je Seite (Tiefe je Schenkel, Laubengang-Schalter je Seite), siehe segmentRun: jede Seite wird nach ihrer Tiefe segmentiert
 * (Abschnittslängen, Familien, Eckschenkel). Laubengang nur in den geraden Abschnitten einer Laubengang-Seite (eigene
 * Abschnittslängen, Regel LG-8 mit der Tiefe der Seite); die Ecken bleiben Eckmodule (Spänner) bzw. generisch – Stoß-Ecken und
 * Laubengang-Eckabschnitte gibt es nur im Lauf mit einer Tiefe (segmentRunUniform).
 */
function segmentRunPerSide(
  pts: V[],
  closed: boolean,
  width: number,
  cfg: BlockPlanConfig,
  gables: { start: boolean; end: boolean },
  wOf: (k: number) => number,
  lgOf: (k: number) => boolean,
  keepEnds = false,
): SegBlock[] | null {
  const n = pts.length;
  const sides = closed ? n : n - 1;
  if (sides < 1) return null;
  const genOf = (k: number): boolean => usesGeneric(wOf(k));
  // Gebäudetiefe ≥ 14 m: der Streifen am Reihenanfang und Arm 1 werden mit der Tiefe schmaler (4,2 m statt 4,45 m bei 13,5 m); ein
  // 2-Zi-Streifen von 4,2 m plant der Generator nicht (Abstellraum-Seitenverhältnis), von 4,45 m schon (Matrix 13.11.2026) –
  // der Schenkel wird um den Betrag verlängert, der den Streifen auf 4,45 m hält
  const legOf = (k: number): number => PLAN.cornerBlockLength / 2 + (wOf(k) >= 13.9 ? 0.25 : 0);
  // ein Eck ist generisch, wenn einer seiner Schenkel es ist (Eckmodule setzen durchgesteckte Tiefen voraus)
  const genCorner = (v: number): boolean => genOf(v - 1) || genOf(v);
  const anyGeneric = Array.from({ length: sides }, (_, k) => genOf(k)).some(Boolean);
  const dirs: V[] = [];
  const lens: number[] = [];
  for (let k = 0; k < sides; k++) {
    const a = pts[k];
    const b = pts[(k + 1) % n];
    dirs.push(norm(sub(b, a)));
    lens.push(dist(a, b));
  }
  /**
   * Ecken zwischen verschieden tiefen Schenkeln (Tiefe je Schenkel): das Eckquadrat ist so lang wie der zweite Schenkel tief und
   * der zweite Arm beginnt hinter der Innenfassade des ersten. Damit Band vor dem Kern und Arm so lang werden wie in der gemessenen
   * gleich tiefen Ecke, wird mit gleichwertigen Schenkellängen segmentiert (Fenster, Sollmaße) und erst beim Bilden der Blöcke um
   * delta = (Tiefe davor − Tiefe danach) / 2 verschoben: der Schenkel vor dem Knick wird um delta kürzer, der danach um delta
   * länger (in beiden Orientierungen der Ecke). Die Seitenlängen zählen entsprechend gleichwertig.
   */
  const delta = Array.from({ length: sides + 1 }, (_, v) => {
    const vv = v % sides;
    const isCorner = closed ? true : v > 0 && v < sides;
    return isCorner ? (wOf(vv - 1) - wOf(vv)) / 2 : 0;
  });
  // Knotenmodul (stumpfe Ecken, siehe obtuseLegGrowth): Schenkel und Seitenlängen ebenso in der rechtwinkligen Fassung, beim Bilden
  // der Blöcke zurück (knotIn = rechtwinklig − echt am Ende der ankommenden Seite, knotOut = am Anfang der abgehenden)
  const knotIn = new Array<number>(sides + 1).fill(0);
  const knotOut = new Array<number>(sides + 1).fill(0);
  for (let v = closed ? 0 : 1; v < sides; v++) {
    if (genCorner(v)) continue;
    const g = obtuseLegGrowth(dirs[(v - 1 + sides) % sides], dirs[v], wOf(v - 1) / 2, wOf(v) / 2);
    knotIn[v] = g.prev;
    knotOut[v] = g.next;
  }
  if (closed) knotIn[sides] = knotIn[0];
  const lensEq = lens.map((l, k) => l - delta[k] + delta[k + 1] + knotOut[k] + knotIn[k + 1]);
  const legStart = new Array<number>(sides).fill(0);
  const legEnd = new Array<number>(sides).fill(0);
  /**
   * Ecke v umgekehrt orientiert (Nutzer 13.11.2026, U mit 32,7 m zwischen zwei Ecken): der Schenkel NACH dem Eck ist ihr
   * erster (mit dem Kern), der davor ihr zweiter. Nur gesetzt, wenn die übliche Orientierung keine regelkonforme
   * Verteilung zulässt; die Mittellinie des Eckblocks läuft dann rückwärts.
   */
  const rev = new Array<boolean>(sides).fill(false);
  // Ecke zwischen verschieden tiefen Schenkeln: zunächst der flachere Schenkel als erster (mit dem Kern, siehe unten); die Verteilung
  // der Reste darf das zurücknehmen, wenn die Schenkel sonst nicht ins Fenster passen
  const preferRev = new Array<boolean>(sides).fill(false);
  for (let v = closed ? 0 : 1; v < sides; v++) if (!genCorner(v) && wOf(v - 1) > wOf(v) + 1e-6) rev[v] = preferRev[v] = true;
  const straights: number[][] = [];
  for (let k = 0; k < sides; k++) {
    const cs = closed || k > 0;
    const ce = closed || k < sides - 1;
    const width = wOf(k);
    const generic = genOf(k);
    const leg = legOf(k);
    const minStraight = generic ? 8 : PLAN.minBlock;
    // spitze schiefe Ecke: Schenkel um den Verlust beim Begradigen länger (acuteLegGrowth); nur gleich tiefe Ecken – Ecken zwischen
    // verschieden tiefen Schenkeln behalten ihre gemessene Ausrichtung (flacherer Schenkel zuerst)
    const grow = (v: number): number => (genCorner(v) || Math.abs(wOf(v - 1) - wOf(v)) > 1e-6 ? 0 : acuteLegGrowth(dirs[(v - 1 + sides) % sides], dirs[v % sides], width, leg));
    legStart[k] = cs ? leg + grow(k) : 0;
    legEnd[k] = ce ? leg + grow(k + 1) : 0;
    let r = lensEq[k] - legStart[k] - legEnd[k];
    if (r < -1e-6) return null;
    if (r < minStraight - 1e-6) {
      if (r > 1e-6) {
        let rem = generic ? null : cs && ce ? placeBetweenCorners(r, leg, width, rev[k], !rev[(k + 1) % sides]) : placeRemainder(r, cs, ce, leg, width);
        // zwischen zwei Ecken zu kurz für einen eigenen Abschnitt und zu lang für die Schenkel: die Ecke am Seitenanfang
        // umdrehen (ihr Schenkel auf dieser Seite wird ihr erster), wenn ihr anderer Schenkel als zweiter passt (im Ring an
        // der ersten Ecke ist er noch beim Sollmaß; die letzte Seite rechnet ihn dann als zweiten Schenkel)
        if (!rem && !generic && cs && ce && !rev[k] && (k === 0 ? closed : legOk(legEnd[k - 1], cornerLegMaxSecond(wOf(k - 1), legOf(k - 1))))) {
          const alt = placeBetweenCorners(r, leg, width, true, !rev[(k + 1) % sides]);
          if (alt) {
            rev[k] = true;
            rem = alt;
          }
        }
        // die Ecke am Seitenende war nur der Tiefen wegen umgedreht (flacherer Schenkel zuerst): ihr Schenkel auf dieser Seite wird
        // wieder ihr erster, wenn der Rest dann passt (Leipziger 1 mit 12/13 m: kurze Seite zwischen zwei Ecken)
        const kn = (k + 1) % sides;
        if (!rem && !generic && cs && ce && rev[kn] && preferRev[kn] && (kn !== 0 || !closed)) {
          const canFlipStart = k === 0 ? closed : legOk(legEnd[k - 1], cornerLegMaxSecond(wOf(k - 1), legOf(k - 1)));
          for (const sf of rev[k] ? [true] : canFlipStart ? [false, true] : [false]) {
            const alt = placeBetweenCorners(r, leg, width, sf, true);
            if (!alt) continue;
            rev[k] = sf;
            rev[kn] = false;
            rem = alt;
            break;
          }
        }
        if (!rem && !generic && cs && ce) rem = placeRemainder(r, cs, ce, leg, width);
        if (rem) {
          legStart[k] += rem.start;
          legEnd[k] += rem.end;
          straights.push(rem.straight > 0 ? [rem.straight] : []);
          if (rem.straight > 0) {
            // der abgespaltene Teil ist ein eigener gerader Abschnitt (eigener Kern): Eckschenkel auf Sollmaß
            legStart[k] = cs ? rem.legStart : 0;
            legEnd[k] = ce ? rem.legEnd : 0;
          }
          continue;
        }
        if (cs && ce) {
          legStart[k] += r / 2;
          legEnd[k] += r / 2;
        } else if (cs) {
          legStart[k] += r;
          if (legStart[k] > 26) return null;
        } else if (ce) {
          legEnd[k] += r;
          if (legEnd[k] > 26) return null;
        } else {
          return null;
        }
      } else if (!cs && !ce) return null;
      straights.push([]);
      continue;
    }
    // Laubengang: eigene Abschnittslängen (ab 11,75 m Tiefe kürzer); passt keine, die üblichen (der Abschnitt wird dann ggf. Spänner,
    // siehe unten). Zu kurz für einen eigenen Abschnitt bei Tiefen ohne Spänner: ein Abschnitt über die ganze Länge (wie im Lauf mit
    // einer Tiefe, segmentRunUniform)
    const lg = lgOf(k);
    const lgShort = lg && generic && r < LG_BLOCK.min - 1e-6 && r >= PLAN.minBlockRelaxed - 1e-6 ? 1 : null;
    let cnt = (lg ? splitCount(r, generic, true, width) : null) ?? lgShort ?? splitCount(r, generic);
    if (cnt === null) return null;
    // Regel LG-8 mit der Tiefe dieser Seite: trägt die gleichmäßige Teilung keinen planbaren Abschnitt, einen Abschnitt mehr oder
    // weniger. Regel LG-8b (Länge in die Spänner-Ecken verschieben) nur an Ecken zwischen gleich tiefen Schenkeln – die Fenster
    // spaennerLegMaxFirst/cornerLegMaxSecond sind an gleich tiefen Ecken gemessen.
    if (lg && cnt >= 1) {
      const sg = cs ? false : gables.start;
      const eg = ce ? false : gables.end;
      const plannable = (L: number, s: boolean, e: boolean): boolean => lgSectionPlannable(L, width, s, e) && lgSectionGreen(L, width, s, e, cfg);
      const fitsAt = (c: number, len: number): boolean => {
        const L = len / c;
        if (L < LG_SECTION_MIN - 1e-6 || L > LG_BLOCK.max + 1e-6) return false;
        for (let i = 0; i < c; i++) if (!plannable(L, i === 0 && sg, i === c - 1 && eg)) return false;
        return true;
      };
      const fits = (c: number): boolean => {
        const L = r / c;
        for (let i = 0; i < c; i++) if (!plannable(L, i === 0 && sg, i === c - 1 && eg)) return false;
        return true;
      };
      if (!fits(cnt)) {
        const alt = [cnt + 1, cnt - 1].find((c) => c >= 1 && fitsAt(c, r));
        if (alt !== undefined) cnt = alt;
        else if (!generic) {
          const kn = (k + 1) % sides;
          const sameDepth = (v: number): boolean => Math.abs(wOf(v - 1) - wOf(v)) < 1e-6 && !genCorner(v);
          const legMax = Math.min(spaennerLegMaxFirst(width), cornerLegMaxSecond(width, leg));
          const adjS = cs && sameDepth(k);
          const adjE = ce && sameDepth(kn);
          const upS = adjS ? Math.max(0, legMax - legStart[k]) : 0;
          const dnS = adjS ? Math.max(0, legStart[k] - CORNER_LEG_MIN) : 0;
          const upE = adjE ? Math.max(0, legMax - legEnd[k]) : 0;
          const dnE = adjE ? Math.max(0, legEnd[k] - CORNER_LEG_MIN) : 0;
          let found: { d: number; c: number } | null = null;
          for (let step = 1; step * 0.05 <= Math.max(upS + upE, dnS + dnE) + 1e-9 && !found; step++) {
            for (const d of [step * 0.05, -step * 0.05]) {
              if ((d > 0 && d > upS + upE + 1e-9) || (d < 0 && -d > dnS + dnE + 1e-9)) continue;
              const c = [cnt, cnt + 1, cnt - 1].find((x) => x >= 1 && fitsAt(x, r - d));
              if (c !== undefined) {
                found = { d, c };
                break;
              }
            }
          }
          if (found) {
            const { d } = found;
            const capS = d > 0 ? upS : dnS;
            const capE = d > 0 ? upE : dnE;
            const sS = Math.sign(d) * Math.min(Math.abs(d) * (capS / (capS + capE || 1)), capS);
            legStart[k] += sS;
            legEnd[k] += d - sS;
            r -= d;
            cnt = found.c;
          }
        }
      }
    }
    straights.push(new Array<number>(cnt).fill(r / cnt));
  }

  // Schenkelpaare an den Ecken offener Läufe: ist das Paar (erster, zweiter Schenkel) nicht regelkonform teilbar, wird der
  // Schenkel am freien Laufende gekürzt (Gebäude endet früher), sofern dort kein gerader Abschnitt anschließt (nicht mit keepEnds)
  if (!keepEnds && !closed && !anyGeneric) {
    const shorten = (cur: number, ok: (v: number) => boolean): number | null => {
      for (let v = cur; v >= CORNER_LEG_MIN - 1e-9; v -= 0.05) if (ok(v)) return v;
      return null;
    };
    for (let v = 1; v < sides; v++) {
      const prev = v - 1;
      // Schenkel an einem freien Giebelende (kein gerader Abschnitt davor/danach): der Generator plant die Eckfelder nach
      // Messung (Prüfstand 12.11.2026, Tiefe 13 m) nur bis 14 m (erster) bzw. 12,5 m (zweiter Schenkel) mit Giebel
      const gA = prev === 0 && straights[0].length === 0 && gables.start;
      const gB = v === sides - 1 && straights[v].length === 0 && gables.end;
      if (gA && legEnd[prev] > CORNER_GABLE_MAX_FIRST) legEnd[prev] = shorten(legEnd[prev], (x) => legOk(x, CORNER_GABLE_MAX_FIRST)) ?? legEnd[prev];
      if (gB && legStart[v] > CORNER_GABLE_MAX_SECOND) legStart[v] = shorten(legStart[v], (x) => legOk(x, CORNER_GABLE_MAX_SECOND)) ?? legStart[v];
      const a = legEnd[prev];
      const b = legStart[v];
      // Schenkel an einem freien Giebelende haben ihr eigenes gemessenes Fenster (Giebelfläche statt Anschluss)
      const pairOk = (x: number, y: number): boolean =>
        rev[v]
          ? cornerPairOk(wOf(v), y, x, wOf(prev))
          : legOk(x, gA ? CORNER_GABLE_MAX_FIRST : cornerLegMaxFirst(wOf(prev))) && legOk(y, gB ? CORNER_GABLE_MAX_SECOND : cornerLegMaxSecond(wOf(v), x));
      if (pairOk(a, b)) continue;
      const freeA = prev === 0 && straights[0].length === 0;
      const freeB = v === sides - 1 && straights[v].length === 0;
      // kleinster Gesamtverlust über beide freien Schenkel
      let best: [number, number] | null = null;
      let bestLoss = Infinity;
      for (let x = freeA ? a : a; x >= (freeA ? CORNER_LEG_MIN : a) - 1e-9; x -= 0.05) {
        for (let y = b; y >= (freeB ? CORNER_LEG_MIN : b) - 1e-9; y -= 0.05) {
          if (!pairOk(x, y)) continue;
          const loss = a - x + (b - y);
          if (loss < bestLoss - 1e-9) {
            bestLoss = loss;
            best = [x, y];
          }
          break;
        }
        if (!freeA) break;
      }
      if (best) {
        legEnd[prev] = best[0];
        legStart[v] = best[1];
      }
    }
  }

  // Ecke zwischen verschieden tiefen Schenkeln: der flachere Schenkel wird ihr erster (mit dem Kern), wenn das Schenkelpaar so im
  // Fenster liegt. Das Eckquadrat ist so lang wie der zweite Schenkel tief – mit dem tieferen als zweitem bleibt neben dem Kern
  // Platz für ein Feld, das der Generator plant (Ring 72 × 58 m, 14/12 m: mit dem 14-m-Schenkel zuerst blieb neben dem Kern ein
  // 3-Zi-Feld 6,15 × 13,15 m ohne Grundriss). Liegt nur die andere Richtung im Fenster (oder näher daran), bleibt die Richtung der
  // Verteilung: ein langer Schenkel muss der erste sein (Leipziger 1 mit 13/12 m: kurze 13-m-Seite zwischen zwei Ecken, Schenkel
  // 16,4 m – als zweiter Schenkel ein 4-Zi-L-Feld 13 × 17 m ohne Grundriss). Geprüft wird mit den gleichwertigen Längen.
  const pairViol = (wF: number, a: number, wS: number, b: number): number =>
    Math.max(0, a - cornerLegMaxFirst(wF)) + Math.max(0, b - cornerLegMaxSecond(wS, a)) + Math.max(0, CORNER_LEG_MIN - a) + Math.max(0, CORNER_LEG_MIN - b);
  for (let v = closed ? 0 : 1; v < sides; v++) {
    const prev = (v - 1 + sides) % sides;
    if (genCorner(v) || Math.abs(wOf(prev) - wOf(v)) < 1e-6) continue;
    // offene Läufe: Ecken an freien Giebelenden behalten die Richtung (eigene Giebelfenster, oben schon eingepasst)
    if (!closed && ((prev === 0 && straights[0].length === 0) || (v === sides - 1 && straights[v].length === 0))) continue;
    const a = legEnd[prev];
    const b = legStart[v];
    const vPrevFirst = pairViol(wOf(prev), a, wOf(v), b);
    const vNextFirst = pairViol(wOf(v), b, wOf(prev), a);
    const shallowNext = wOf(v) < wOf(prev);
    const vShallow = shallowNext ? vNextFirst : vPrevFirst;
    const vDeep = shallowNext ? vPrevFirst : vNextFirst;
    if (vShallow <= 1e-9 || vShallow < vDeep - 1e-9) rev[v] = shallowNext;
    else if (vDeep < vShallow - 1e-9) rev[v] = !shallowNext;
  }

  // gleichwertige → echte Schenkellängen an Ecken zwischen verschieden tiefen Schenkeln (siehe delta)
  for (let v = 0; v < sides; v++) {
    if (!(closed || (v > 0 && v < sides)) || Math.abs(delta[v]) < 1e-9) continue;
    legEnd[(v - 1 + sides) % sides] -= delta[v];
    legStart[v] += delta[v];
  }
  for (let v = 0; v < sides; v++) {
    legEnd[(v - 1 + sides) % sides] -= knotIn[v];
    legStart[v] -= knotOut[v];
  }
  const blocks: SegBlock[] = [];
  let cornerToggle = 0;
  const cornerBlock = (v: number) => {
    const prev = (v - 1 + sides) % sides;
    const p = pts[v % n];
    const a = sub(p, mul(dirs[prev], legEnd[prev]));
    const b = add(p, mul(dirs[v % sides], legStart[v % sides]));
    const wPrev = wOf(prev);
    const wNext = wOf(v % sides);
    blocks.push({
      centerline: rev[v % sides] ? [b, p, a] : [a, p, b],
      widths: rev[v % sides] ? [wNext, wPrev] : [wPrev, wNext],
      corner: true,
      startGable: false,
      endGable: false,
      typologyId: genCorner(v % sides) ? GENERIC_ID : CORNER_IDS[cornerToggle++ % 2],
      length: legEnd[prev] + legStart[v % sides],
    });
  };
  for (let k = 0; k < sides; k++) {
    if (closed || k > 0) cornerBlock(k);
    let cur = add(pts[k], mul(dirs[k], legStart[k]));
    for (const L of straights[k]) {
      const nxt = add(cur, mul(dirs[k], L));
      blocks.push({ centerline: [cur, nxt], widths: [wOf(k)], ...(lgOf(k) ? { laubengang: true } : {}), corner: false, startGable: false, endGable: false, typologyId: '', length: L });
      cur = nxt;
    }
  }
  if (!closed && blocks.length) {
    blocks[0].startGable = gables.start;
    blocks[blocks.length - 1].endGable = gables.end;
  }
  for (const b of blocks) {
    if (!b.corner) {
      const width = b.widths[0];
      const generic = usesGeneric(width);
      const lg = !!b.laubengang;
      const ctx = { width, length: b.length, startGable: b.startGable, endGable: b.endGable, corner: false };
      b.typologyId = generic && !lg ? GENERIC_ID : chooseFamily({ ...ctx, laubengang: lg }, cfg);
      // Laubengang zu kurz (keine Laubengang-Familie passt): ab 11 m Tiefe der übliche Spänner
      if (lg && b.typologyId === GENERIC_ID && !generic) b.typologyId = chooseFamily(ctx, cfg);
      if (!isLaubengangId(b.typologyId)) delete b.laubengang;
    }
  }
  return blocks;
}
