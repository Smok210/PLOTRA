/**
 * Solitär-Generator (Dok. 69 §4, Schritt 2).
 *
 * Begriff: Ein Solitär ist ein einzeln und allseitig frei stehender Baukörper, der nicht in Block, Zeile, Reihe oder Gruppe eingebunden
 * ist – alle Seiten sind Ansichtsseiten, er wirkt als städtebaulicher Akzent bzw. Orientierungspunkt (Städtebaulehre: Bebauungsstrukturen
 * Hof, Block, Reihe, Zeile, Solitär, Gruppe). Die Grundrissform ist dafür nicht maßgeblich: Kubus, Vieleck, Rundbau und frei geformte
 * Baukörper sind ebenso Solitäre wie verschnittene Flügel (Nutzer 29.11.2026: ein Solitär ist nicht an zwei Flügel gebunden, Freiformen
 * und Vielecke zählen dazu).
 * Der Generator setzt deshalb je Zone genau EIN frei stehendes Gebäude, entweder
 *  - als Vieleck (5, 6, 8 oder 12 Ecken, Rundbau-Näherung): kompakter Einzelbaukörper mit Fächerteilung um einen Mittelkern (fan.ts),
 *    eine Kante an einer Bezugsrichtung ausgerichtet; oder
 *  - als freie Form aus zwei Riegeln, die Bezugsrichtungen der Umgebung aufnehmen – Straßenkanten der Zone und Kanten der
 *    Nachbargebäude (die nächsten zuerst).
 *
 * Freie Formen aus zwei Riegeln (Winkel δ zwischen den Riegeln):
 *  - Kreuz (X) und T bei 75–90°, nur bei schmalen Baukörpern bis 11 m (T-Anschlüsse sind schwer zu belichten, Nutzer 21.11.2026):
 *    die Riegel verschneiden sich; das Polygon zerlegt Schritt 1 (decompose.ts) in einen Verbund.
 *    Spitzer nicht: an der Innenecke überdeckten sich die Abstandsflächen (Befreiung erst ab 75°, MBO § 6)
 *  - L bei 78–90° (schiefe Ecke bis 12°): Liniengebäude mit Eckabschnitt
 *  - Knick bei 8–20°: Liniengebäude mit Gelenk (Dok. 68 §5.2)
 *  - stumpfer Knick bei 30–80° Drehung (100–150° Innenwinkel, Dok. 70): Liniengebäude mit Knotenmodul „Kern im Keil“ (knot.ts); die
 *    Schenkel reichen für Keil, Fugenabschnitt und einen geraden Abschnitt (sonst entfällt die Komposition). Die Innenecke liegt über
 *    75°, ihre Abstandsflächen sind befreit (MBO § 6).
 * Übrige Winkel von 20–75° entfallen (nicht planbar bzw. Abstandsflächen an der Innenecke).
 *
 * Bestandsbäume (DIN 18920: Kronentraufe + 1,50 m) und Bestandsgebäude sind Hindernisse: jeder Riegel bzw. jedes Vieleck liegt nur auf
 * freier Fläche – er weicht durch Lage, Kürzung oder die Wahl der Richtung aus (keine Kerben; SD v3 zeigt Knicke, fast nie Kerben).
 *
 * Alles in Zonenkoordinaten; die Prüfung mit Abstandsflächen, Geschossen und Grundrissen macht generate.ts.
 */
import polygonClipping from 'polygon-clipping';
import { decomposePolygon } from './decompose.js';
import { add, distToPolygonBoundary, dot, ensureCCW, mul, pointInPolygon, polygonArea, sub, type V } from './geometry.js';
import type { Rng } from './random.js';
import { FUGE_LEN, isKnotTurn, keilCoreDepth, keilExtension, keilHalf } from './knot.js';
import { fanDivision, isCompactOutline } from './fan.js';

export type SolitaireKind = 'X' | 'T' | 'L' | 'knick' | 'stumpf' | 'vieleck' | 'hof' | 'turm';

export interface SolitaireTree {
  x: number;
  y: number;
  /** geschützter Radius (Kronenradius + 1,5 m) */
  r: number;
}

export interface SolitaireInput {
  /** Zone (Zonenkoordinaten) */
  zone: V[];
  /** Fläche, auf der die Riegel liegen dürfen (Zone abzüglich Rand bzw. Abstandsflächen-Tiefe) */
  area: V[];
  /** Gebäudetiefe */
  depth: number;
  /** Ziel-BGF (m²) */
  target: number;
  /** Geschosse min./max. */
  lo: number;
  hi: number;
  /** Straßenkanten der Zone (Zonenkoordinaten) */
  streets?: { a: V; b: V }[];
  /** Nachbargebäude (Umrisse, Zonenkoordinaten) für die Bezugsrichtungen */
  neighbours?: V[][];
  /** Hindernisse (Umrisse) */
  obstacles?: V[][];
  trees?: SolitaireTree[];
  rng?: Rng;
  /** Spielraum der Wahl (0 = immer die beste Komposition) */
  variation?: number;
  /** kleinster Winkel einer Verschneidung (Standard 75°, Befreiung der Innenecke nach MBO § 6) */
  minKnotDeg?: number;
  /** Kreuz und T zulassen; Standard nur bei Tiefen bis CROSS_MAX_DEPTH (T-Anschlüsse sind schwer zu belichten) */
  allowCross?: boolean;
  /**
   * welche Formen (Nutzer 30.11.2026): 'polygon' = nur Vielecke (Bauform Solitär), 'wings' = nur Flügelformen – L, Knick, stumpfe
   * Ecke, T, Kreuz (frei stehende Winkelbauten der Bauform L-Winkel); Standard beide
   */
  forms?: 'polygon' | 'wings' | 'all';
  /**
   * Büro, Hotel, Wohnheim (Nutzer 15.12.2026: „Auch ein großer Würfel mit Innenhof / Lichthof kann ein Solitär sein“): statt der
   * Wohn-Vielecke Würfel mit Lichthof; kleinste lichte Hofweite (m, Abstandsflächen der Hofwände gegeneinander)
   */
  lichthof?: { courtMin: number; /** Hochhaus: massiver Turm mit Zentralkern K8, Seitenlängen (m) */ tower?: { min: number; max: number; ring: number } };
  /**
   * Zug zum Rand (Dok. 121 K2, Rest hinter dem Kopf; Referenz Nutzer 14.12.2026): Gewicht für den Abstand der Schenkel von der
   * Grenze der Fläche quer zu ihrer Richtung, gemittelt (0 = beide an der eingerückten Flucht, 1 = mittig). Fehlt = 0.
   */
  edgeBias?: number;
  /**
   * Flächen, von denen die Abstandsflächen des Baukörpers (Tiefe g vor jeder seiner Wände) frei bleiben müssen – Körper und
   * Abstandsflächen schon stehender Häuser (K2); der Körper selbst bleibt ganz draußen
   */
  soft?: { q: V[]; g: number }[];
  /** nur Kompositionen mit einem Schenkel in dieser Richtung (Grad) an der eingerückten Flucht – Winkel an der Straße (K2) */
  anchorDeg?: number;
}

export interface SolitaireComposition {
  kind: SolitaireKind;
  /** Umriss: Polygon (X, T, Vieleck) oder Mittellinie mit Tiefe (L, Knick) */
  footprint: { type: 'polygon'; polygon: V[] } | { type: 'polyline'; points: V[]; width: number };
  /** Rechtecke der Riegel bzw. der Umriss des Vielecks (für Bäume und Stellplätze) */
  bars: V[][];
  area: number;
  floors: number;
  /** Bezugsrichtungen der beiden Riegel (Grad, 0…180) und ihre Herkunft; beim Vieleck zweimal die Richtung seiner Bezugskante */
  dirs: [number, number];
  sources: [string, string];
  /** Vieleck: Zahl der Ecken */
  corners?: number;
  /** Vieleck: Teilung mit vier Wohnungen je Geschoss (Windmühle bzw. Kreuz, Detailgrundrisse vorhanden) */
  fan4?: boolean;
  score: number;
}

const DEG = Math.PI / 180;
/** kürzester Arm über die Fassade des anderen Riegels hinaus (m) */
const ARM_MIN = 8;
/** Mindestlänge eines Riegels bzw. Schenkels (m) */
const LEG_MIN = 16;
/** kürzester Schenkel eines L hinter dem Kopf (Dok. 121 K2) */
const LEG_MIN_EDGE = 12;
/** Abstand des Knicks von der nächsten Ecke der Fläche, ab dem er als „mittig“ gilt (m; Zug zum Rand) */
const KNEE_FAR = 30;
/** Neigung des Querschenkels eines Straßenwinkels gegen die Senkrechte (Grad, beide Seiten) */
const ANCHOR_TILT = 11;
/** Kreuz und T nur bis zu dieser Gebäudetiefe (m): tiefer bleibt am Anschluss zu viel unbelichtete Fläche (Nutzer 21.11.2026) */
export const CROSS_MAX_DEPTH = 11;
/** gerader Abschnitt hinter dem Fugenabschnitt eines Knotens (kürzester planbarer gerader Abschnitt mit Giebel, segmentation.ts) */
const KNOT_STRAIGHT_MIN = 15.5;
/** längster Arm (m) – längere Riegel wirken nicht mehr als Solitär */
const ARM_MAX = 36;

interface Dir {
  deg: number;
  weight: number;
  source: string;
}

const dirOf = (deg: number): V => ({ x: Math.cos(deg * DEG), y: Math.sin(deg * DEG) });
const nrmOf = (deg: number): V => ({ x: -Math.sin(deg * DEG), y: Math.cos(deg * DEG) });
const norm180 = (deg: number) => ((deg % 180) + 180) % 180;
const angDiff = (a: number, b: number) => {
  const d = Math.abs(norm180(a) - norm180(b));
  return Math.min(d, 180 - d);
};

/** Bezugsrichtungen: Zonenkanten (Straßen stärker), Kanten der Nachbargebäude (nähere stärker); gebündelt auf 4° */
export function referenceDirections(inp: Pick<SolitaireInput, 'zone' | 'streets' | 'neighbours'>, max = 6): Dir[] {
  const raw: Dir[] = [];
  const Z = inp.zone;
  const per = Z.reduce((s, p, i) => s + Math.hypot(Z[(i + 1) % Z.length].x - p.x, Z[(i + 1) % Z.length].y - p.y), 0) || 1;
  const isStreet = (a: V, b: V) =>
    (inp.streets ?? []).some((s) => Math.hypot(s.a.x - a.x, s.a.y - a.y) + Math.hypot(s.b.x - b.x, s.b.y - b.y) < 1 || Math.hypot(s.a.x - b.x, s.a.y - b.y) + Math.hypot(s.b.x - a.x, s.b.y - a.y) < 1);
  Z.forEach((a, i) => {
    const b = Z[(i + 1) % Z.length];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 5) return;
    const street = isStreet(a, b);
    raw.push({ deg: norm180(Math.atan2(b.y - a.y, b.x - a.x) / DEG), weight: (4 * L) / per * (street ? 1.6 : 1), source: street ? 'street' : 'zone' });
  });
  for (const q of inp.neighbours ?? []) {
    if (q.length < 3) continue;
    let best = { L: 0, deg: 0 };
    q.forEach((a, i) => {
      const b = q[(i + 1) % q.length];
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L > best.L) best = { L, deg: norm180(Math.atan2(b.y - a.y, b.x - a.x) / DEG) };
    });
    if (best.L < 6) continue;
    // Abstand zur Zone (nicht zu ihrer Mitte): die Flucht eines Nachbarn jenseits der Straße wirkt so stark wie eine Zonenkante
    const m = q.reduce((s, p) => add(s, mul(p, 1 / q.length)), { x: 0, y: 0 });
    const d = pointInPolygon(m, Z) ? 0 : distToPolygonBoundary(m, Z);
    raw.push({ deg: best.deg, weight: (1.5 * Math.min(1, best.L / 30)) / (1 + d / 40), source: 'neighbour' });
  }
  // bündeln: gewichtetes Mittel je Bündel (auf dem Halbkreis)
  const out: Dir[] = [];
  for (const r of [...raw].sort((a, b) => b.weight - a.weight)) {
    const hit = out.find((o) => angDiff(o.deg, r.deg) <= 4);
    if (hit) {
      hit.weight += r.weight;
      if (r.source === 'street') hit.source = 'street';
    } else out.push({ ...r });
  }
  // eine eigene Nachbarflucht (weicht von allen Zonenkanten ab) ist der Anlass für die Verdrehung: doppelt gewichtet
  for (const o of out) if (o.source === 'neighbour') o.weight *= 2;
  // ab einem Gewicht von 1,5 gilt eine Richtung als voll tragfähig (parallele Zonenkanten summieren sich sonst zu weit auf)
  for (const o of out) o.weight = Math.min(1.5, o.weight);
  return out.sort((a, b) => b.weight - a.weight).slice(0, max);
}

/** Abschnitte [s0, s1] der Geraden p + s·d innerhalb des Polygons (gerade-ungerade-Regel) */
function chords(poly: V[], p: V, d: V): [number, number][] {
  const n = { x: -d.y, y: d.x };
  const ts: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const fa = dot(sub(a, p), n);
    const fb = dot(sub(b, p), n);
    if ((fa > 0) === (fb > 0)) continue;
    const t = fa / (fa - fb);
    ts.push(dot(sub(add(a, mul(sub(b, a), t)), p), d));
  }
  ts.sort((x, y) => x - y);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < ts.length; i += 2) out.push([ts[i], ts[i + 1]]);
  return out;
}

const intersectIv = (A: [number, number][], B: [number, number][]): [number, number][] => {
  const out: [number, number][] = [];
  for (const a of A) for (const b of B) {
    const s0 = Math.max(a[0], b[0]);
    const s1 = Math.min(a[1], b[1]);
    if (s1 > s0 + 1e-6) out.push([s0, s1]);
  }
  return out.sort((x, y) => x[0] - y[0]);
};
const subtractIv = (A: [number, number][], cut: [number, number]): [number, number][] =>
  A.flatMap(([s0, s1]) => {
    if (cut[1] <= s0 || cut[0] >= s1) return [[s0, s1] as [number, number]];
    const r: [number, number][] = [];
    if (cut[0] > s0) r.push([s0, cut[0]]);
    if (cut[1] < s1) r.push([cut[1], s1]);
    return r;
  });

/** Ausdehnung eines konvexen Vielecks längs d im Band |lateral − t| ≤ half (Ecken im Band und Kantenschnitte mit den Bandrändern) */
function bandExtent(q: V[], n: V, d: V, t: number, half: number): [number, number] | null {
  // ohne Hilfsobjekte (Tempo, Dok. 125: die Ensemble-Suche ruft das je Kandidat und Abstandsfläche auf)
  let lo = Infinity, hi = -Infinity;
  const L = q.length;
  for (let i = 0; i < L; i++) {
    const a = q[i]!;
    const b = q[i + 1 < L ? i + 1 : 0]!;
    const la = a.x * n.x + a.y * n.y - t;
    const lb = b.x * n.x + b.y * n.y - t;
    if (Math.abs(la) <= half) {
      const s = a.x * d.x + a.y * d.y;
      if (s < lo) lo = s;
      if (s > hi) hi = s;
    }
    for (let e = 0; e < 2; e++) {
      const edge = e ? half : -half;
      if ((la - edge) * (lb - edge) < 0) {
        const k = (edge - la) / (lb - la);
        const s = (a.x + (b.x - a.x) * k) * d.x + (a.y + (b.y - a.y) * k) * d.y;
        if (s < lo) lo = s;
        if (s > hi) hi = s;
      }
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

/** Querlage (Normale) eines Umrisses: kleinster und größter Wert */
function qLateral(q: V[], n: V): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const p of q) {
    const v = p.x * n.x + p.y * n.y;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return [lo, hi];
}

/**
 * Freie Strecken eines Riegels der Tiefe w in Richtung `deg` mit der Mittellinie im Abstand t (Normale): innerhalb der Fläche
 * (beide Fassaden und Mitte), ohne Hindernisse und geschützte Bäume.
 */
export function freeIntervals(inp: Pick<SolitaireInput, 'area' | 'obstacles' | 'trees' | 'soft'>, deg: number, t: number, w: number): [number, number][] {
  const d = dirOf(deg);
  const n = nrmOf(deg);
  let iv: [number, number][] | null = null;
  for (const off of [-w / 2, 0, w / 2]) {
    const c = chords(inp.area, mul(n, t + off), d);
    iv = iv ? intersectIv(iv, c) : c;
  }
  let free = iv ?? [];
  for (const q of inp.obstacles ?? []) {
    // Ausdehnung des Hindernisses im Band |lateral − t| ≤ w/2 (konservativ: Ecken und Kantenschnitte im Band) – dieselbe Rechnung
    // wie bandExtent
    const [ql, qh] = qLateral(q, n);
    if (qh - t < -(w / 2) || ql - t > w / 2) continue;
    const ext = bandExtent(q, n, d, t, w / 2);
    if (ext) free = subtractIv(free, ext);
  }
  // Abstandsflächen des Riegels liegen vor seinen Wänden: quer (Band um g breiter) und längs (Ausdehnung um g länger), nicht an den Ecken
  for (const { q, g } of inp.soft ?? []) {
    // ganz außerhalb des verbreiterten Bands: beide Ausdehnungen leer (gleiches Ergebnis, ohne die Kanten zu gehen)
    // in derselben Rechnung wie bandExtent (Lage − t gegen die halbe Breite), sonst entscheidet die Rundung an anliegenden Kanten anders
    const [ql, qh] = qLateral(q, n);
    const hw = w / 2 + g;
    if (qh - t < -hw || ql - t > hw) continue;
    const wide = bandExtent(q, n, d, t, w / 2 + g);
    if (wide) free = subtractIv(free, wide);
    const own = bandExtent(q, n, d, t, w / 2);
    if (own) free = subtractIv(free, [own[0] - g, own[1] + g]);
  }
  for (const tr of inp.trees ?? []) {
    const lat = Math.abs(dot({ x: tr.x, y: tr.y }, n) - t);
    const gap = Math.max(0, lat - w / 2);
    if (gap >= tr.r) continue;
    const h = Math.sqrt(tr.r * tr.r - gap * gap);
    const s = dot({ x: tr.x, y: tr.y }, d);
    free = subtractIv(free, [s - h, s + h]);
  }
  return free.filter(([s0, s1]) => s1 - s0 >= ARM_MIN);
}

/** Rechteck eines Riegels von s0 bis s1 */
function barRect(deg: number, t: number, w: number, s0: number, s1: number): V[] {
  const d = dirOf(deg);
  const n = nrmOf(deg);
  const P = (s: number, l: number) => add(mul(d, s), mul(n, t + l));
  return [P(s0, -w / 2), P(s1, -w / 2), P(s1, w / 2), P(s0, w / 2)];
}

function union(rects: V[][]): V[] | null {
  const ring = (r: V[]) => [...r, r[0]].map((p) => [p.x, p.y] as [number, number]);
  const [first, ...rest] = rects.map((r) => [ring(ensureCCW(r))]);
  let res: ReturnType<typeof polygonClipping.union>;
  try {
    res = polygonClipping.union(first, ...rest);
  } catch {
    return null; // Rundungsfall der Bibliothek: diese Komposition entfällt
  }
  if (res.length !== 1 || res[0].length !== 1) return null;
  const pts = res[0][0].slice(0, -1).map(([x, y]) => ({ x, y }));
  return ensureCCW(pts);
}

/**
 * Arme auf die Ziel-Grundfläche kürzen: jeder Arm behält sein Minimum, der Überschuss (m²) geht anteilig von allen Armen ab.
 */
function fitArms(arms: number[], mins: number[], excess: number, w: number): number[] {
  if (excess <= 0) return arms;
  const spare = arms.reduce((s, a, i) => s + Math.max(0, a - mins[i]), 0);
  if (spare <= 1e-6) return arms;
  const lam = Math.max(0, 1 - excess / w / spare);
  return arms.map((a, i) => (a <= mins[i] ? a : mins[i] + (a - mins[i]) * lam));
}

/** Lateralbereich der Fläche quer zur Richtung (für die Abtastung der Riegellagen) */
function lateralRange(poly: V[], deg: number): [number, number] {
  const n = nrmOf(deg);
  const ls = poly.map((p) => dot(p, n));
  return [Math.min(...ls), Math.max(...ls)];
}

/**
 * Kompositionen aus je zwei Bezugsrichtungen, bewertet nach Ziel-BGF (Geschosse im Band) und Gewicht der Richtungen.
 * Gibt sie sortiert zurück (beste zuerst); mit `variation` leicht gemischt.
 */
export function solitaireCompositions(inp: SolitaireInput): SolitaireComposition[] {
  const w = inp.depth;
  const dirs = referenceDirections(inp);
  if (!dirs.length) return [];
  // mit Zug zum Rand (Winkel hinter dem Kopf): auch quer zu den Straßen – der freie Schenkel eines Winkels an der Straße steht
  // annähernd rechtwinklig zu ihr (Referenz Nutzer 14.12.2026 Darmstadt: Querschenkel an der Nordweststraße)
  if (inp.edgeBias)
    for (const d of dirs.filter((x) => x.source === 'street')) {
      const deg = norm180(d.deg + 90);
      if (!dirs.some((o) => angDiff(o.deg, deg) <= 4)) dirs.push({ deg, weight: d.weight * 0.6, source: 'zone' });
    }
  // Winkel an der Straße: der Querschenkel darf auch schräg stehen (Referenz: Innenwinkel ≈ 101°); knapp vor der Senkrechten
  // gewichtet – der geneigte Schenkel öffnet den Hof zur Zone und lässt dem zweiten Winkel Platz
  const street = inp.anchorDeg !== undefined ? dirs.find((o) => angDiff(o.deg, inp.anchorDeg!) <= 4) : undefined;
  if (street)
    for (const off of [-ANCHOR_TILT, ANCHOR_TILT]) {
      const deg = norm180(street.deg + 90 + off);
      if (!dirs.some((o) => angDiff(o.deg, deg) <= 4)) dirs.push({ deg, weight: street.weight * 0.65, source: 'zone' });
    }
  const wMax = Math.max(...dirs.map((d) => d.weight)) || 1;
  const out: SolitaireComposition[] = [];
  const seen = new Set<string>();
  const offsets = (deg: number): number[] => {
    const [t0, t1] = lateralRange(inp.area, deg);
    const lo = t0 + w / 2;
    const hi = t1 - w / 2;
    if (hi < lo) return [];
    const k = Math.max(1, Math.min(9, Math.floor((hi - lo) / 3) + 1));
    const base = Array.from({ length: k }, (_, i) => (k === 1 ? (lo + hi) / 2 : lo + ((hi - lo) * i) / (k - 1)));
    // mit Zug zum Rand: feine Lagen nahe beiden Rändern (die Stufen oben liegen bei breiten Flächen bis 7 m auseinander)
    if (inp.edgeBias && hi - lo > 6) for (const e of [0.75, 1.5, 3]) base.push(lo + e, hi - e);
    return base;
  };
  // freie Strecken je Richtung einmal (die Paare unten fragen jede Richtung mehrfach)
  const barMemo = new Map<number, { t: number; iv: [number, number] }[]>();
  const bars = (deg: number) => {
    let b = barMemo.get(deg);
    if (!b) barMemo.set(deg, (b = offsets(deg).flatMap((t) => freeIntervals(inp, deg, t, w).map((iv) => ({ t, iv })))));
    return b;
  };
  // Ziel-Grundfläche bei den größten zulässigen Geschossen der Bewertung (lo = hi: genau diese Geschosse)
  const At = inp.target / Math.max(1, inp.hi);

  // Lage eines Riegels quer zu seiner Richtung: 0 am Rand der Fläche, 1 in der Mitte (für edgeBias)
  const lateral = (deg: number, t: number) => {
    const [t0, t1] = lateralRange(inp.area, deg);
    const lo = t0 + w / 2, hi = t1 - w / 2;
    return hi - lo < 1 ? 0 : Math.max(0, Math.min(1, (2 * Math.min(t - lo, hi - t)) / (hi - lo)));
  };
  let edge = 0;
  const push = (c: Omit<SolitaireComposition, 'floors' | 'score'>, wA: number, wB: number) => {
    if (c.area < 150) return;
    // Winkel hinter dem Kopf (Zug zum Rand): nur L wie in der Referenz – Knick und stumpfer Knoten überdecken bei diesen Winkeln ihre
    // eigenen Abstandsflächen
    if (inp.edgeBias && c.kind !== 'L') return;
    const raw = inp.target / c.area;
    const floors = Math.max(inp.lo, Math.min(inp.hi, Math.round(raw)));
    const err = Math.abs(floors * c.area - inp.target) / Math.max(1, inp.target);
    // mit Zug zum Rand zählt auch die Lage (sonst bliebe je Form und Fläche nur die zuerst erzeugte, oft mittige)
    const key = `${c.kind}${c.corners ?? ''}|${c.dirs.map((x) => x.toFixed(0)).join(',')}|${Math.round(c.area / 40)}${inp.edgeBias ? `|${Math.round(edge * 10)}` : ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    const dirScore = (wA + wB) / (2 * wMax);
    // Die Form macht keinen Solitär aus (alle sind frei stehende Einzelbaukörper); kleine Abstufung nur nach Planbarkeit:
    // Kreuz zuerst, T knapp dahinter, L, Knick und stumpfe Ecke leicht nachrangig (stumpfer Knick mit Knotenmodul wie das L: belichtete
    // Flügel, Kern im unbelichteten Keil, Nutzer 21.11.2026: besser als T). Vieleck: Windmühle bzw. Kreuzteilung mit vier Wohnungen
    // (Detailgrundrisse vorhanden) wie das T, andere Fächer (3, 5, 6 Wohnungen, noch ohne Detailgrundrisse) hinter den Flügeln
    const kindPen = c.kind === 'X' ? 0 : c.kind === 'T' ? 0.02 : c.kind === 'vieleck' ? (c.fan4 ? 0.02 : 0.1) : 0.06;
    // verdreht: ein Flügel folgt einer Nachbarflucht, der andere der Zone bzw. Straße
    const twist = c.sources.includes('neighbour') && c.sources.some((x) => x !== 'neighbour') ? 0.08 : 0;
    const score = 3 * err + 0.6 * (1 - Math.min(1, dirScore)) + kindPen - twist + (inp.edgeBias ?? 0) * edge + (inp.variation && inp.rng ? inp.rng.next() * inp.variation : 0);
    out.push({ ...c, floors, score });
  };

  const forms = inp.forms ?? 'all';
  for (let i = 0; i < (forms === 'polygon' ? 0 : dirs.length); i++) {
    for (let j = 0; j < dirs.length; j++) {
      if (i === j) continue;
      const A = dirs[i];
      const B = dirs[j];
      const delta = angDiff(A.deg, B.deg);
      // Verschneidung erst ab dem Winkel, ab dem Wände desselben Gebäudes an der Innenecke befreit sind (MBO § 6: 75°) – an
      // spitzeren Innenecken überdeckten sich die Abstandsflächen der beiden Flügel
      const crossOk = delta >= (inp.minKnotDeg ?? 75) + 0.5;
      const knickOk = delta >= 8 && delta <= 20;
      // stumpfer Knick mit Knotenmodul (Dok. 70): Keil an der Ecke, Schenkel lang genug für Keil, Fugenabschnitt und einen Abschnitt
      const stumpfOk = isKnotTurn(delta);
      if (!crossOk && !knickOk && !stumpfOk) continue;
      const dA = dirOf(A.deg);
      const dB = dirOf(B.deg);
      const nA = nrmOf(A.deg);
      const nB = nrmOf(B.deg);
      const det = nA.x * nB.y - nA.y * nB.x;
      if (Math.abs(det) < 1e-6) continue;
      const sin = Math.sin(delta * DEG);
      // halbe Breite des anderen Riegels längs dieses Riegels (schräger Schnitt)
      const halfCross = w / 2 / Math.max(sin, 1e-3) + (w / 2) * Math.abs(Math.cos(delta * DEG)) / Math.max(sin, 1e-3);
      const barsA = bars(A.deg);
      const barsB = bars(B.deg);
      for (const a of barsA) {
        for (const b of barsB) {
          // Schnittpunkt der Mittellinien: P·nA = tA, P·nB = tB
          const P = { x: (a.t * nB.y - nA.y * b.t) / det, y: (nA.x * b.t - a.t * nB.x) / det };
          // Lage: Schenkel an den Fluchten und Knick nahe einer Ecke der Fläche (Referenz: jeder Winkel besetzt eine Ecke der Zone)
          edge = inp.edgeBias
            ? (lateral(A.deg, a.t) + lateral(B.deg, b.t)) / 4 + Math.min(1, Math.min(...inp.area.map((v) => Math.hypot(v.x - P.x, v.y - P.y))) / KNEE_FAR) / 2
            : 0;
          if (inp.anchorDeg !== undefined && !((angDiff(A.deg, inp.anchorDeg) <= 4 && lateral(A.deg, a.t) <= 0.15) || (angDiff(B.deg, inp.anchorDeg) <= 4 && lateral(B.deg, b.t) <= 0.15))) continue;
          const sA = dot(P, dA);
          const sB = dot(P, dB);
          if (sA < a.iv[0] || sA > a.iv[1] || sB < b.iv[0] || sB > b.iv[1]) continue;
          const armA0 = Math.min(ARM_MAX, sA - halfCross - a.iv[0]);
          const armA1 = Math.min(ARM_MAX, a.iv[1] - sA - halfCross);
          const armB0 = Math.min(ARM_MAX, sB - halfCross - b.iv[0]);
          const armB1 = Math.min(ARM_MAX, b.iv[1] - sB - halfCross);
          // angesetzte Arme (Stämme) länger als tief: sonst liest die Zerlegung sie als Querstück parallel zum Riegel
          const STEM = w + 3;
          if (crossOk) {
            // Kreuz und T nur bei schmalen Baukörpern (Nutzer 21.11.2026: T-Anschlüsse sind schwer zu belichten, bei tiefen Baukörpern
            // ungeeignet – das Gelenk ist unbelichtet und der durchlaufende Riegel verliert Fassade); Standard: nur L und Knick
            const crossAllowed = inp.allowCross ?? w <= CROSS_MAX_DEPTH;
            if (crossAllowed && armA0 >= ARM_MIN && armA1 >= ARM_MIN && armB0 >= STEM && armB1 >= STEM) {
              const full = (armA0 + armA1 + armB0 + armB1) * w + (2 * halfCross) * w * 2 - (w * w) / Math.max(sin, 1e-3);
              const [xa0, xa1, xb0, xb1] = fitArms([armA0, armA1, armB0, armB1], [ARM_MIN, ARM_MIN, STEM, STEM], full - At, w);
              const ra = barRect(A.deg, a.t, w, sA - halfCross - xa0, sA + halfCross + xa1);
              const rb = barRect(B.deg, b.t, w, sB - halfCross - xb0, sB + halfCross + xb1);
              const poly = union([ra, rb]);
              if (poly) push({ kind: 'X', footprint: { type: 'polygon', polygon: poly }, bars: [ra, rb], area: polygonArea(poly), dirs: [A.deg, B.deg], sources: [A.source, B.source] }, A.weight, B.weight);
            }
            // T: A läuft durch, B stößt von einer Seite an (der Stamm beginnt an der Mittellinie von A)
            if (crossAllowed && armA0 >= ARM_MIN && armA1 >= ARM_MIN) {
              for (const side of [-1, 1] as const) {
                const arm = side < 0 ? armB0 : armB1;
                if (arm < STEM) continue;
                const full = (armA0 + armA1 + 2 * halfCross) * w + arm * w;
                const [ta0, ta1, tb] = fitArms([armA0, armA1, arm], [ARM_MIN, ARM_MIN, STEM], full - At, w);
                const ra = barRect(A.deg, a.t, w, sA - halfCross - ta0, sA + halfCross + ta1);
                const rb = side < 0 ? barRect(B.deg, b.t, w, sB - halfCross - tb, sB) : barRect(B.deg, b.t, w, sB, sB + halfCross + tb);
                const poly = union([ra, rb]);
                if (poly) push({ kind: 'T', footprint: { type: 'polygon', polygon: poly }, bars: [ra, rb], area: polygonArea(poly), dirs: [A.deg, B.deg], sources: [A.source, B.source] }, A.weight, B.weight);
              }
            }
            // L (fast rechtwinklig): Schenkel von einem Ende zum Schnittpunkt und weiter
            if (delta >= 78 - 1e-6) {
              for (const ea of [-1, 1] as const) for (const eb of [-1, 1] as const) {
                // Straßenwinkel mit geneigtem Querschenkel: nur mit stumpfem Innenwinkel wie in der Referenz (≈ 101°, der Querschenkel
                // neigt sich vom Straßenschenkel weg); der spitze ergäbe einen Keil zwischen den Schenkeln
                if (inp.anchorDeg !== undefined && delta < 90 - 4 && dot(mul(dA, ea), mul(dB, eb)) > 0) continue;
                // Rest bis zum Ende der freien Strecke; der Riegel endet am Polylinienende (Winkel hinter dem Kopf: ohne Zuschlag)
                const slack = inp.edgeBias ? 0 : w / 2;
                const la = (ea < 0 ? sA - a.iv[0] : a.iv[1] - sA) - slack;
                const lb = (eb < 0 ? sB - b.iv[0] : b.iv[1] - sB) - slack;
                // Winkel hinter dem Kopf: kürzere Schenkel (von der Knickmitte; außen um die halbe Tiefe länger) – Eckwinkel neben dem Straßenwinkel
                const legMin = inp.edgeBias ? LEG_MIN_EDGE : LEG_MIN;
                if (la < legMin || lb < legMin) continue;
                const [LA, LB] = fitArms([Math.min(la, ARM_MAX + w), Math.min(lb, ARM_MAX + w)], [legMin, legMin], (Math.min(la, ARM_MAX + w) + Math.min(lb, ARM_MAX + w)) * w - At, w);
                const pA = add(P, mul(dA, ea * LA));
                const pB = add(P, mul(dB, eb * LB));
                const area = (LA + LB) * w;
                const ra = barRect(A.deg, a.t, w, Math.min(sA, sA + ea * LA), Math.max(sA, sA + ea * LA));
                const rb = barRect(B.deg, b.t, w, Math.min(sB, sB + eb * LB), Math.max(sB, sB + eb * LB));
                push({ kind: 'L', footprint: { type: 'polyline', points: [pA, P, pB], width: w }, bars: [ra, rb], area, dirs: [A.deg, B.deg], sources: [A.source, B.source] }, A.weight, B.weight);
              }
            }
          }
          if (stumpfOk) {
            // Knotenmodul: Schenkel A endet im Knick, B beginnt dort (Drehung = δ); Mindestlänge je Schenkel aus der Geometrie des Keils
            for (const ea of [-1, 1] as const) {
              const eb = (-ea * Math.sign(dot(dA, dB) || 1)) as 1 | -1;
              const la = ea < 0 ? sA - a.iv[0] : a.iv[1] - sA;
              const lb = eb < 0 ? sB - b.iv[0] : b.iv[1] - sB;
              const inA = mul(dA, -ea);
              const outB = mul(dB, eb);
              const sx = keilExtension(inA, outB, w, keilCoreDepth(inp.hi, 3.5, 3));
              if (sx === null) continue;
              const th = keilHalf(w, delta * DEG);
              const minA = th + sx + FUGE_LEN + KNOT_STRAIGHT_MIN;
              const minB = th + FUGE_LEN + KNOT_STRAIGHT_MIN;
              if (la < minA || lb < minB) continue;
              const [LA, LB] = fitArms([Math.min(la, ARM_MAX + 10), Math.min(lb, ARM_MAX + 10)], [minA, minB], (Math.min(la, ARM_MAX + 10) + Math.min(lb, ARM_MAX + 10)) * w - At, w);
              const pA = add(P, mul(dA, ea * LA));
              const pB = add(P, mul(dB, eb * LB));
              const ra = barRect(A.deg, a.t, w, Math.min(sA, sA + ea * LA), Math.max(sA, sA + ea * LA));
              const rb = barRect(B.deg, b.t, w, Math.min(sB, sB + eb * LB), Math.max(sB, sB + eb * LB));
              push({ kind: 'stumpf', footprint: { type: 'polyline', points: [pA, P, pB], width: w }, bars: [ra, rb], area: (LA + LB) * w, dirs: [A.deg, B.deg], sources: [A.source, B.source] }, A.weight, B.weight);
            }
          }
          if (knickOk) {
            // Knick mit Gelenk: Schenkel A endet im Schnittpunkt, B beginnt dort (flacher Winkel, Gelenk ≤ 20°)
            for (const ea of [-1, 1] as const) {
              const eb = (-ea * Math.sign(dot(dA, dB) || 1)) as 1 | -1;
              const la = ea < 0 ? sA - a.iv[0] : a.iv[1] - sA;
              const lb = eb < 0 ? sB - b.iv[0] : b.iv[1] - sB;
              if (la < LEG_MIN || lb < LEG_MIN) continue;
              const [LA, LB] = fitArms([Math.min(la, ARM_MAX + 10), Math.min(lb, ARM_MAX + 10)], [LEG_MIN, LEG_MIN], (Math.min(la, ARM_MAX + 10) + Math.min(lb, ARM_MAX + 10)) * w - At, w);
              const pA = add(P, mul(dA, ea * LA));
              const pB = add(P, mul(dB, eb * LB));
              const ra = barRect(A.deg, a.t, w, Math.min(sA, sA + ea * LA), Math.max(sA, sA + ea * LA));
              const rb = barRect(B.deg, b.t, w, Math.min(sB, sB + eb * LB), Math.max(sB, sB + eb * LB));
              push({ kind: 'knick', footprint: { type: 'polyline', points: [pA, P, pB], width: w }, bars: [ra, rb], area: (LA + LB) * w, dirs: [A.deg, B.deg], sources: [A.source, B.source] }, A.weight, B.weight);
            }
          }
        }
      }
    }
  }
  edge = 0;
  // Vieleck-Solitäre (kompakte Einzelbaukörper): Richtungsgewicht der Bezugskante zweimal
  if (forms !== 'wings' && inp.lichthof) for (const { w: wt, ...c } of lichthofSolitaires(inp, dirs, inp.lichthof.courtMin, inp.lichthof.tower)) push(c, wt, wt);
  else if (forms !== 'wings') for (const { w: wt, ...c } of polygonSolitaires(inp, dirs)) push(c, wt, wt);
  out.sort((x, y) => x.score - y.score);
  // Kreuz und T: nur zerlegbare Umrisse (Schritt 1), Vielecke nur mit Fächerteilung; geprüft in der Reihenfolge der Bewertung,
  // höchstens 40, davon höchstens 12 Vielecke (sie unterscheiden sich oft nur in der Lage)
  const res: SolitaireComposition[] = [];
  let poly = 0;
  for (const c of out) {
    if (res.length >= 40) break;
    if (c.kind === 'vieleck' || c.kind === 'hof' || c.kind === 'turm') {
      if (poly >= 12) continue;
      poly++;
    } else if (c.footprint.type === 'polygon' && !decomposePolygon(c.footprint.polygon)) continue;
    res.push(c);
  }
  return res;
}

/**
 * Inkreisdurchmesser der Vieleck-Solitäre (m). Gesetzt werden nur Größen, die vier Wohnungen je Geschoss tragen (Windmühle bzw. Kreuz,
 * mit Detailgrundrissen; Nutzer 30.11.2026: Fächer mit 5–6 Wohnungen haben keine Grundrisse) – die Fläche kommt dann über die Geschosse
 */
export const POLY_DIAMETERS = [18, 21, 24, 27, 30];
/** Eckenzahlen: Fünf-, Sechs-, Achteck und Zwölfeck als Näherung des Rundbaus */
export const POLY_CORNERS = [5, 6, 8, 12];
/** alle Größen-Ecken-Schlüssel `${Durchmesser}|${Ecken}` */
function POLY_SIZES_ALL(): string[] {
  return POLY_DIAMETERS.flatMap((d) => POLY_CORNERS.map((n) => `${d}|${n}`));
}
/**
 * Vier-Wohnungen-Teilung (Windmühle bzw. Kreuz) je Inkreisdurchmesser und Eckenzahl: feste Größen, daher vorab als Tabelle
 * (Dok. 121 §7: je Aufruf gerechnet kostete das ≈ 2,3 s beim ersten Klick). `fan4Tabelle.test.ts` rechnet die Tabelle mit
 * fanDivision nach – ändert sich die Fächerteilung, schlägt der Test an und die Tabelle wird neu geschrieben.
 */
export const FAN4_TABLE: readonly string[] = ['18|5', '18|6', '18|8', '18|12', '21|5', '21|6', '21|8', '21|12', '24|5', '24|6', '24|8', '24|12', '27|8', '27|12'];
const FAN4_MEMO = new Map<string, boolean>(POLY_SIZES_ALL().map((k) => [k, FAN4_TABLE.includes(k)]));

/**
 * Vieleck-Solitäre: regelmäßige Vielecke, eine Kante an einer der drei stärksten Bezugsrichtungen, ganz auf der freien Fläche
 * (Fläche, Hindernisse, Schutzkreise der Bäume). Je Größe, Eckenzahl und Richtung höchstens drei Lagen, die zentralsten zuerst –
 * ein Solitär steht frei, nicht an den Rand gedrückt.
 */
function polygonSolitaires(inp: SolitaireInput, dirs: Dir[]): (Omit<SolitaireComposition, 'floors' | 'score'> & { w: number })[] {
  const A = inp.area;
  if (A.length < 3) return [];
  const xs = A.map((p) => p.x);
  const ys = A.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const mid = A.reduce((s, p) => add(s, mul(p, 1 / A.length)), { x: 0, y: 0 });
  // Rasterpunkte mit ihrem freien Radius (Abstand zu Flächenrand, Hindernissen und Schutzkreisen)
  const step = Math.max(2, Math.min(4, Math.sqrt(((x1 - x0) * (y1 - y0)) / 600)));
  const pts: { c: V; free: number }[] = [];
  for (let x = x0 + step / 2; x < x1; x += step)
    for (let y = y0 + step / 2; y < y1; y += step) {
      const c = { x, y };
      if (!pointInPolygon(c, A)) continue;
      let free = distToPolygonBoundary(c, A);
      for (const q of inp.obstacles ?? []) free = Math.min(free, pointInPolygon(c, q) ? 0 : distToPolygonBoundary(c, q));
      for (const t of inp.trees ?? []) free = Math.min(free, Math.hypot(t.x - c.x, t.y - c.y) - t.r);
      if (free >= POLY_DIAMETERS[0] / 2) pts.push({ c, free });
    }
  if (!pts.length) return [];
  pts.sort((a, b) => Math.hypot(a.c.x - mid.x, a.c.y - mid.y) - Math.hypot(b.c.x - mid.x, b.c.y - mid.y));
  const out: (Omit<SolitaireComposition, 'floors' | 'score'> & { w: number })[] = [];
  // Teilung mit vier Wohnungen je Geschoss (Windmühle bzw. Kreuz, mit Detailgrundrissen)? hängt nur von Größe und Eckenzahl ab –
  // aus der festen Tabelle (FAN4_TABLE)
  const memo = FAN4_MEMO;
  const fan4 = (dia: number, n: number): boolean => {
    const k = `${dia}|${n}`;
    if (!memo.has(k)) {
      const R = dia / 2 / Math.cos(Math.PI / n);
      const f = fanDivision(Array.from({ length: n }, (_, j) => ({ x: R * Math.cos((2 * Math.PI * j) / n), y: R * Math.sin((2 * Math.PI * j) / n) })), [{ name: '2-bed', percentage: 50 }, { name: '3-bed', percentage: 50 }], undefined, { preferFour: true });
      memo.set(k, !!f && f.units.length === 4 && (f.layout === 'pinwheel' || f.layout === 'cross'));
    }
    return memo.get(k)!;
  };
  for (const dia of POLY_DIAMETERS) {
    for (const n of POLY_CORNERS) {
      if (!fan4(dia, n)) continue;
      // Umkreisradius: das ganze Vieleck liegt im freien Kreis um den Mittelpunkt
      const R = dia / 2 / Math.cos(Math.PI / n);
      const spots = pts.filter((p) => p.free >= R).slice(0, 3);
      for (const d of dirs.slice(0, 3)) {
        for (const { c } of spots) {
          // Kante 0 parallel zur Bezugsrichtung: Ecke k bei Winkel deg − 90° − 180°/n + k · 360°/n
          const a0 = (d.deg - 90 - 180 / n) * DEG;
          const polygon = ensureCCW(Array.from({ length: n }, (_, k) => ({ x: c.x + R * Math.cos(a0 + (2 * Math.PI * k) / n), y: c.y + R * Math.sin(a0 + (2 * Math.PI * k) / n) })));
          if (!isCompactOutline(polygon)) continue;
          out.push({ kind: 'vieleck', corners: n, fan4: true, footprint: { type: 'polygon', polygon }, bars: [polygon], area: polygonArea(polygon), dirs: [d.deg, d.deg], sources: [d.source, d.source], w: d.weight });
        }
      }
    }
  }
  return out;
}

/** Geschützter Radius eines Bestandsbaums (DIN 18920: Kronentraufe + 1,50 m); ohne Kronendurchmesser nach der Höhe geschätzt */
export function protectedRadius(t: { crownDiameter?: number; height?: number }): number {
  const crown = t.crownDiameter && t.crownDiameter > 0 ? t.crownDiameter : Math.max(4, Math.min(12, 0.6 * (t.height ?? 8)));
  return crown / 2 + 1.5;
}

/**
 * Würfel mit Lichthof (Büro, Hotel, Wohnheim; Nutzer 15.12.2026): Rechteck a × b (Seitenverhältnis ≤ 1,5) mit einem Hof in Gebäudetiefe
 * Abstand von den Fassaden; lichte Hofweite ≥ courtMin. Umriss als Ring mit Schlitz (Außenkante gegen den Uhrzeigersinn, Hof im
 * Uhrzeigersinn) wie beim Blockrand. Lagen: Mittelpunkte auf einem Raster der freien Fläche, die zentralsten zuerst; das Rechteck liegt
 * ganz auf der freien Fläche (Rand, Hindernisse, Schutzkreise der Bäume).
 */
function lichthofSolitaires(inp: SolitaireInput, dirs: Dir[], courtMin: number, tower?: { min: number; max: number; ring: number }): (Omit<SolitaireComposition, 'floors' | 'score'> & { w: number })[] {
  const A = inp.area;
  if (A.length < 3) return [];
  const d = inp.depth;
  const xs = A.map((p) => p.x);
  const ys = A.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const mid = A.reduce((acc, p) => add(acc, mul(p, 1 / A.length)), { x: 0, y: 0 });
  const step = Math.max(2, Math.min(5, Math.sqrt(((x1 - x0) * (y1 - y0)) / 400)));
  const centres: V[] = [];
  for (let x = x0 + step / 2; x < x1; x += step) for (let y = y0 + step / 2; y < y1; y += step) if (pointInPolygon({ x, y }, A)) centres.push({ x, y });
  centres.sort((a, b) => Math.hypot(a.x - mid.x, a.y - mid.y) - Math.hypot(b.x - mid.x, b.y - mid.y));
  const free = (p: V) => pointInPolygon(p, A) && !(inp.obstacles ?? []).some((q) => pointInPolygon(p, q)) && !(inp.trees ?? []).some((t) => Math.hypot(t.x - p.x, t.y - p.y) < t.r);
  const out: (Omit<SolitaireComposition, 'floors' | 'score'> & { w: number })[] = [];
  const minSide = 2 * d + courtMin;
  // Seiten im Raster 2,70 m (zwei Büroachsen bzw. drei Ausbaumodule), bis 1,5-faches Seitenverhältnis
  const sides: number[] = [];
  const s0 = Math.min(minSide, tower?.min ?? Infinity);
  for (let k = 0; k < 14; k++) sides.push(Math.ceil(s0 / 2.7) * 2.7 + k * 2.7);
  for (const dd of dirs.slice(0, 3)) {
    const u = dirOf(dd.deg), n = nrmOf(dd.deg);
    for (const a of sides)
      for (const b of sides) {
        if (b > a || a / b > 1.5 + 1e-9) continue;
        let placed = 0;
        for (const c of centres) {
          if (placed >= 2) break;
          const P = (su: number, sv: number): V => add(c, add(mul(u, su), mul(n, sv)));
          // Rand des Rechtecks abtasten (alle 2 m)
          const ring = [P(-a / 2, -b / 2), P(a / 2, -b / 2), P(a / 2, b / 2), P(-a / 2, b / 2)];
          let ok = true;
          for (let k = 0; k < 4 && ok; k++) {
            const p = ring[k]!, q = ring[(k + 1) % 4]!;
            const L = Math.hypot(q.x - p.x, q.y - p.y), m = Math.max(1, Math.ceil(L / 2));
            for (let j = 0; j <= m && ok; j++) ok = free(add(p, mul({ x: q.x - p.x, y: q.y - p.y }, j / m)));
          }
          if (!ok) continue;
          placed++;
          // Hochhaus (Dok. 121 K8): massiver Turm, Ring in Bürotiefe bzw. Zimmer + Flur um einen Zentralkern (generate.centralCoreFootprint)
          if (tower && b >= tower.min - 1e-6 && a - 2 * tower.ring <= tower.max + 1e-6 && b - 2 * tower.ring >= 12.1 - 1e-6) {
            const polygon = ring.map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }));
            out.push({ kind: 'turm', footprint: { type: 'polygon', polygon }, bars: [ring], area: a * b, dirs: [dd.deg, dd.deg], sources: [dd.source, dd.source], corners: 4, w: dd.weight });
          }
          if (a - 2 * d < courtMin - 1e-6 || b - 2 * d < courtMin - 1e-6) continue;
          const ia = a / 2 - d, ib = b / 2 - d;
          const polygon = [...ring, ring[0]!, P(-ia, -ib), P(-ia, ib), P(ia, ib), P(ia, -ib), P(-ia, -ib)].map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }));
          out.push({ kind: 'hof', footprint: { type: 'polygon', polygon }, bars: [ring], area: a * b - (a - 2 * d) * (b - 2 * d), dirs: [dd.deg, dd.deg], sources: [dd.source, dd.source], corners: 4, w: dd.weight });
        }
      }
  }
  return out;
}
