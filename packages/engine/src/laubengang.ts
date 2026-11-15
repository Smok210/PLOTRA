/**
 * Laubengang (14.11.2026): planbare Breiten der Wohnungsfelder an der Galerie nach Messung des Grundrissgenerators im vollen
 * Lauf (packages/floorplan/test/perf/lgAtlas.test.ts mit BKG_LG_FULL=1: 3 600 Abschnitte der Familien LG2–LG6, Gebäudetiefe
 * 9,5–12 m, 4 und 6 Geschosse). Ein Feld zählt als planbar, wenn es in ≥ 90 % der Abschnitte, in denen es beurteilbar war,
 * in einer regelkonformen Variante lag. Höchstbreiten nur dort, wo breitere Felder nachweislich scheiterten.
 *
 * Feldarten: 'M' Wohnung zwischen zwei Nachbarn, 'G' am Giebel, 'L' mit dem Stück hinter dem Laubengangkern (Breite an der
 * Galerie), 'GL' beides. Befund: 3-Zi-Wohnungen brauchen ≈ 9–10 m Fassade und gehen nicht als L-Feld am Kern; bei 9,5–10 m
 * Tiefe praktisch nicht; 1-Zi-Wohnungen nie mit dem Kernstück (Fläche); 4-Zi-Wohnungen bietet keine Familie an.
 *
 * Nachmessung 14.11.2026 mit 5 Geschossen (Aufzug ohne Krankentrage – zwischen den gemessenen 4 und 6 Geschossen; BKG_LG_DEPTHS=11,12,
 * BKG_LG_FLOORS=5, 1 264 Abschnitte): bei 11 m Tiefe 2 Zi in der Mitte erst ab 8,0 m sicher (7,5 m: 5 von 21), 1 Zi ab 4,0 m (3,5 m:
 * 3 von 31); 3 Zi in der Mitte bei 11 und 12 m nicht verlässlich (9,0 m: 4 von 11 bzw. 3 von 5) – gestrichen. Ohne planbare Variante
 * bleibt der Abschnitt Laubengang; die Rückfallebenen der Teilung (building.ts, Regeln LG-5/LG-6) sichern den Grundriss.
 * Prüfung 15.11.2026 (Leipziger Zone bei 11,5 m, LG3_a 21,9 m zwischen zwei Spänner-Ecken): 2 Zi mit 7,5 m in der Mitte (Trennwand
 * statt Giebel) plante verankert nur mit fensterlosem Schlafen (LBO-FENSTER) – wie bei 11 m ab 8,0 m, auch bei 11,5 und 12 m.
 */
import { UNIT_SIZES, type UnitType } from './typologies.js';

export type LgPos = 'M' | 'G' | 'L' | 'GL';

type Cell = [number, number?];
type Row = Partial<Record<UnitType, Partial<Record<LgPos, Cell>>>>;

/** je gemessener Gebäudetiefe (m): Mindestbreite und ggf. Höchstbreite (m) */
const TABLE: [number, Row][] = [
  [9.5, { Studio: { M: [5.0] }, '1-bed': { M: [7.5], G: [7.5], L: [5.0], GL: [5.0, 6.75] }, '2-bed': { GL: [7.75] } }],
  [10, { Studio: { M: [4.75] }, '1-bed': { M: [7.5], G: [7.5], L: [4.5], GL: [4.75, 5.5] }, '2-bed': { G: [10.0], GL: [7.75] } }],
  [10.5, { Studio: { M: [4.0] }, '1-bed': { M: [7.5], G: [7.0], L: [4.5], GL: [4.5, 4.75] }, '2-bed': { M: [9.25], G: [9.25], GL: [7.75] } }],
  [11, { Studio: { M: [4.0, 5.0] }, '1-bed': { M: [8.0], G: [7.5], L: [5.25, 5.5], GL: [4.5, 4.75] }, '2-bed': { G: [9.0], GL: [6.75] } }],
  [11.5, { Studio: { M: [3.5, 5.0] }, '1-bed': { M: [8.0], G: [7.5], L: [5.0, 5.0], GL: [4.5, 4.75] }, '2-bed': { M: [9.0], G: [8.25, 9.25], GL: [6.0] } }],
  [12, { Studio: { M: [4.25, 4.5] }, '1-bed': { M: [8.0], G: [7.5], GL: [4.5, 5.25] }, '2-bed': { G: [8.25], GL: [5.75] } }],
];
/** Anzeige der Spanne: obere Grenze, wenn keine Höchstbreite gemessen ist */
const SHOW_MAX: Record<UnitType, number> = { Studio: 6, '1-bed': 9.5, '2-bed': 12, '3-bed': 0, '4-bed': 0 };

function cell(type: UnitType, pos: LgPos, buildingDepth: number): Cell | null {
  let row = TABLE[0]![1];
  let bd = Infinity;
  for (const [d, r] of TABLE) if (Math.abs(d - buildingDepth) < bd - 1e-9) { bd = Math.abs(d - buildingDepth); row = r; }
  return row[type]?.[pos] ?? null;
}

/** Mindestbreite (m, an der Galerie) eines Laubengang-Felds; null = an dieser Stelle nicht planbar */
export function lgMinWidth(type: UnitType, pos: LgPos, buildingDepth: number): number | null {
  return cell(type, pos, buildingDepth)?.[0] ?? null;
}

/**
 * Höchstbreite ohne Kernstück (Feldarten 'M' und 'G'), wo die Messung keine nennt: breitere Wohnungen bekommen eine Diele, die über
 * die letzte Tür hinausläuft (Prüfung 15.11.2026, Laubengang zwischen schiefen Ecken bei 10,5 m: 2 Zi mit 9,3 m am Giebel und 9,47 m
 * in der Mitte, 3 Zi mit 10,33 m in der Mitte nicht regelkonform, EV-FLUR-STICH; 2 Zi bis 8,3 m und 3 Zi mit 9,48 m regelkonform) –
 * die Teilung nimmt dann eine Wohnung mehr. Nie unter der gemessenen Mindestbreite.
 */
const WIDTH_CAP: Partial<Record<LgPos, Partial<Record<UnitType, number>>>> = { M: { '1-bed': 8.75, '2-bed': 9.75 }, G: { '1-bed': 8.75 } };
const capOf = (type: UnitType, pos: LgPos, min: number): number | null => {
  const c = WIDTH_CAP[pos]?.[type];
  return c === undefined ? null : Math.max(min, c);
};

/** gemessene Höchstbreite (m), ohne Messung höchstens WIDTH_CAP, sonst Infinity */
export function lgMaxWidth(type: UnitType, pos: LgPos, buildingDepth: number): number {
  const c = cell(type, pos, buildingDepth);
  if (!c) return Infinity;
  return c[1] ?? capOf(type, pos, c[0]) ?? Infinity;
}

/** planbare Breitenspanne eines Laubengang-Felds (m); null = nicht planbar */
export function lgRange(type: UnitType, pos: LgPos, buildingDepth: number): [number, number] | null {
  const c = cell(type, pos, buildingDepth);
  return c ? [c[0], c[1] ?? capOf(type, pos, c[0]) ?? Math.max(c[0], SHOW_MAX[type])] : null;
}

/**
 * Breiten in Grenzen verteilen: `want` (Summe = Gesamtbreite) wird so verschoben, dass jede Breite in [min, max] liegt; ein
 * Fehlbetrag geht anteilig zulasten der Breiten mit Spielraum nach unten, ein Überschuss an die Breiten mit Spielraum nach
 * oben. Reicht die Gesamtbreite nicht für alle Mindestbreiten, werden diese anteilig gekürzt und `short` nennt die
 * Unterdeckung (m).
 */
export function fitWidths(want: number[], min: number[], max: number[] = want.map(() => Infinity)): { widths: number[]; short: number } {
  const T = want.reduce((a, b) => a + b, 0);
  const lo = min.map((m, i) => Math.min(m, max[i]));
  const sumMin = lo.reduce((a, b) => a + b, 0);
  // Mindestbreiten passen nicht: alle Mindestbreiten gleichmäßig kürzen (keine einzelne Wohnung weit darunter), Unterdeckung melden
  if (sumMin > T + 1e-9) return { widths: lo.map((m) => (m * T) / sumMin), short: sumMin - T };
  const w = want.map((x, i) => Math.min(Math.max(x, lo[i]), Math.max(lo[i], max[i])));
  for (let iter = 0; iter < 20; iter++) {
    const diff = T - w.reduce((a, b) => a + b, 0);
    if (Math.abs(diff) < 1e-9) break;
    const room = w.map((x, i) => (diff > 0 ? Math.max(0, max[i] - x) : Math.max(0, x - lo[i])));
    const total = room.reduce((a, b) => a + b, 0);
    // alle an der Höchstbreite: der Überschuss geht anteilig an alle (die Fläche darf über das Band, die Ampel meldet es)
    if (total < 1e-9) { for (let i = 0; i < w.length; i++) w[i] += diff / w.length; break; }
    const step = diff > 0 ? Math.min(diff, total) : Math.max(diff, -total);
    for (let i = 0; i < w.length; i++) w[i] += (step * room[i]) / total;
  }
  return { widths: w, short: 0 };
}

/**
 * Kenngrößen eines geraden Laubengang-Abschnitts der Engine (planBlock, nachgemessen 15.11.2026 bei 9,5–12 m Tiefe und 4–7
 * Geschossen): Wohnungsfelder an der Galerie zusammen = Abschnittslänge − 5,42 m (Kern und Trennwände) − 0,35 m je Giebel;
 * Bandtiefe hinter der Galerie = Tiefe − 2,35 m; Stück hinter dem Kern ≈ 17,4 m² bei 9,5 m, + 5,1 m² je Meter Tiefe (bei 7 Geschossen
 * ≈ 1,3 m² weniger – hier der größere Wert, die Prüfung bleibt vorsichtig bei den Flächen-Untergrenzen).
 */
const LG_SECTION_OVERHEAD = 5.42;
const LG_GABLE_EXTRA = 0.35;
const LG_BAND_LOSS = 2.35;
const lgCorePiece = (depth: number): number => 17.4 + 5.1 * Math.max(0, depth - 9.5);
/** Abstand der Feldsumme zu den Grenzen der Spannen (m), siehe lgSectionPlannable */
const LG_SECTION_MARGIN = 0.1;
const LG_SECTION_TYPES: UnitType[] = ['Studio', '1-bed', '2-bed'];
const sectionCache = new Map<string, boolean>();

/**
 * Hat ein gerader Laubengang-Abschnitt (ein Kern) eine Wohnungsfolge mit lauter planbaren Feldern (Ampel, gemessene Spannen oben und
 * Flächenband der Typen)? Rechnet wie die Teilung (floorplan.ts layoutGallery: Kern an einer Wohnungsgrenze, Kernstück bei einer
 * Nachbarwohnung, Breiten in den Spannen verteilt) über alle Folgen von 2–6 Wohnungen, mit LG_SECTION_MARGIN Abstand zu den Grenzen der Summe (die Teilung rechnet mit
 * geschrumpften Feldern; 21,9 m bei 11,5 m mit drei 1-Zi-Wohnungen lag rechnerisch 1 cm im Band und war in planBlock nicht grün).
 * Regel LG-8 (Prüfung 15.11.2026, Leipziger Zone bei 11,5 m: zwei Abschnitte von 21,9 m zwischen zwei Spänner-Ecken ohne planbare
 * Teilung, die freie Suche setzte zwei Kerne je Abschnitt): die Segmentierung wählt die Abschnittszahl danach.
 */
export function lgSectionPlannable(length: number, depth: number, startGable: boolean, endGable: boolean): boolean {
  const key = `${length.toFixed(2)}|${depth.toFixed(2)}|${+startGable}${+endGable}`;
  const hit = sectionCache.get(key);
  if (hit !== undefined) return hit;
  const F = length - LG_SECTION_OVERHEAD - LG_GABLE_EXTRA * (+startGable + +endGable);
  const BD = depth - LG_BAND_LOSS;
  const piece = lgCorePiece(depth);
  // je Typ und Feldart: Spanne [min, max] der Breite an der Galerie (null = nicht planbar)
  const span = (t: UnitType, pos: LgPos): [number, number] | null => {
    const m = lgMinWidth(t, pos, depth);
    if (m === null) return null;
    const own = pos === 'L' || pos === 'GL' ? piece : 0;
    const lo = Math.max(m, (UNIT_SIZES[t].min - own) / BD);
    return [lo, Math.max(lo, Math.min(lgMaxWidth(t, pos, depth), (UNIT_SIZES[t].max - own) / BD))];
  };
  let ok = false;
  const types: UnitType[] = [];
  const check = (): boolean => {
    const k = types.length;
    for (let owner = 0; owner < k; owner++) {
      let lo = 0;
      let hi = 0;
      let feasible = true;
      for (let i = 0; i < k && feasible; i++) {
        const g = (i === 0 && startGable) || (i === k - 1 && endGable);
        const s = span(types[i]!, i === owner ? (g ? 'GL' : 'L') : g ? 'G' : 'M');
        if (!s) feasible = false;
        else {
          lo += s[0];
          hi += s[1];
        }
      }
      if (feasible && lo + LG_SECTION_MARGIN <= F + 1e-9 && F <= hi - LG_SECTION_MARGIN + 1e-9) return true;
    }
    return false;
  };
  const rec = (): void => {
    if (ok) return;
    if (types.length >= 2 && check()) {
      ok = true;
      return;
    }
    if (types.length >= 6) return;
    for (const t of LG_SECTION_TYPES) {
      types.push(t);
      rec();
      types.pop();
    }
  };
  if (F > 0) rec();
  sectionCache.set(key, ok);
  return ok;
}
