/**
 * Segmentation of building centrelines into blocks: corner modules with 22.7 m legs,
 * straight blocks of 15–28 m (preferred ~21 m), remainders absorbed by neighbouring corner legs.
 */
import { PLAN } from './defaults.js';
import { add, dist, mul, norm, sub, type V } from './geometry.js';
import { CORNER_IDS, GENERIC_ID, chooseFamily, usesGeneric } from './typologies.js';
import type { BlockPlanConfig } from './types.js';

export interface SegBlock {
  centerline: V[];
  corner: boolean;
  startGable: boolean;
  endGable: boolean;
  typologyId: string;
  length: number;
}

/** Laubengang-Abschnitte (ein Kern je Abschnitt): bevorzugt 30 m, 17,5–40 m (Rettungsweg 35 m bei Kern in der Mitte) */
export const LG_BLOCK = { min: 17.5, preferred: 30, max: 40 } as const;
/** Eckschenkel (Mittellinie ab Eckpunkt) eines Laubengang-Eckabschnitts unter 11 m Tiefe. Messung 14.11.2026 (Blockrand 70 × 70 m bei 9,5
 * und 10,5 m, L- und U-Winkel bei 10 und 10,5 m): mit 16 m planten die Ecken bei 9,5–10 m nicht, mit 20 m alle (teils über den Rückfall
 * des Servers, der die Ecke in zwei gerade Arme teilt). Laubengang-Ecke mit Teilung (15.11.2026): je Arm ≈ 15 m neben dem Eckquadrat für
 * Kern und zwei Wohnungen */
export const LG_CORNER_LEG = 20;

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
/** Schenkelpaar (erster, zweiter) eines Ecks mit regelkonformer Teilung */
export const cornerPairOk = (w: number, a: number, b: number): boolean => legOk(a, cornerLegMaxFirst(w)) && legOk(b, cornerLegMaxSecond(w, a));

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
 * @param pts polyline points; for closed rings pass the ring vertices WITHOUT repeating the first point.
 */
export function segmentRun(pts: V[], closed: boolean, width: number, cfg: BlockPlanConfig, gables = { start: true, end: true }, opts: { laubengang?: boolean } = {}): SegBlock[] | null {
  const generic = usesGeneric(width);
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
    legStart[k] = cs ? leg : 0;
    legEnd[k] = ce ? leg : 0;
    let r = lens[k] - legStart[k] - legEnd[k];
    if (r < -1e-6) return null;
    if (r < minStraightAt(cs, ce) - 1e-6) {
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
    // Laubengang: eigene Abschnittslängen; passt keine, die üblichen (der Abschnitt wird dann ggf. Spänner, siehe unten)
    // Laubengang zu kurz für einen eigenen Abschnitt (unter 17,5 m) bei Tiefen ohne Spänner: ein Abschnitt über die ganze Länge
    // (der Generator plant ihn frei) statt zweier Stummel von 8–9 m, die keine Wohnung aufnehmen (Riegel 17 × 9,5 m)
    const lgShort = lg && generic && r < LG_BLOCK.min - 1e-6 && r >= PLAN.minBlockRelaxed - 1e-6 ? 1 : null;
    // (Regel LG-5: Laubengang auch bei 12 m Tiefe zwischen zwei Ecken – der Nutzer hat ihn gewählt; was die verankerte Teilung
    // dort nicht plant, fängt die Rückfallebene der freien Suche an derselben Galerie auf)
    const cnt = (lg ? splitCount(r, generic, true, width) : null) ?? lgShort ?? splitCount(r, generic);
    if (cnt === null) return null;
    straights.push(new Array<number>(cnt).fill(r / cnt));
  }

  // Schenkelpaare an den Ecken offener Läufe: ist das Paar (erster, zweiter Schenkel) nicht regelkonform teilbar, wird der
  // Schenkel am freien Laufende gekürzt (Gebäude endet früher), sofern dort kein gerader Abschnitt anschließt
  if (!closed && !generic) {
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
    const a = sub(p, mul(dirs[prev], legEnd[prev]));
    const b = add(p, mul(dirs[v % sides], legStart[v % sides]));
    blocks.push({
      centerline: rev[v % sides] ? [b, p, a] : [a, p, b],
      corner: true,
      startGable: false,
      endGable: false,
      // Laubengang-Ecke unter 11 m (Regel LG-2): Laubengang-Eckfamilie (je Arm Galerie und Kern), sonst generisch
      typologyId: generic
        ? lgCorner
          ? chooseFamily({ width, length: legEnd[prev] + legStart[v % sides], startGable: false, endGable: false, corner: true, laubengang: true }, cfg)
          : GENERIC_ID
        : CORNER_IDS[cornerToggle++ % 2],
      length: legEnd[prev] + legStart[v % sides],
    });
  };
  for (let k = 0; k < sides; k++) {
    if (closed || k > 0) cornerBlock(k);
    let cur = add(pts[k], mul(dirs[k], legStart[k]));
    for (const L of straights[k]) {
      const nxt = add(cur, mul(dirs[k], L));
      blocks.push({ centerline: [cur, nxt], corner: false, startGable: false, endGable: false, typologyId: '', length: L });
      cur = nxt;
    }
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
