/**
 * Freie Polygone in planbare Teile zerlegen (Dok. 69 Schritt 1): Ein Umriss, der weder Liniengebäude (polygonLine.ts) noch
 * Fächer-Punkthaus (fan.ts) ist – etwa T, X, Y, L mit Anbau –, wird an Sehnen geteilt. Eine Sehne verlängert eine Kante über eine
 * einspringende Ecke bis zum gegenüberliegenden Rand (z. B. die Fassade des durchlaufenden Riegels quer über den Ansatz des
 * anstoßenden). Rekursiv, höchstens vier Teile; es gewinnt die Zerlegung mit den wenigsten Teilen, bei Gleichstand die mit den
 * geradesten Teilen (durchlaufender Riegel statt L) und der besten Deckung.
 *
 * Knoten: Ein Teil stößt mit einem Ende an eine Sehne (Fuge: kein Giebel, Gehrung nach dem Winkel der Sehne, mitre.ts); am Teil,
 * an dessen Längsseite die Sehne liegt, ist diese Strecke keine Außenwand (verdeckt). Knotenwinkel 60–120°, spitzer: keine Zerlegung.
 */
import { add, clipPolygon, dist, dot, ensureCCW, mul, norm, pointInPolygon, polygonArea, sub, type V } from './geometry.js';
import { polygonToLine } from './polygonLine.js';
import { fanDivision, isCompactOutline } from './fan.js';
import type { PolylineFootprint } from './types.js';

/** Fuge an einem Linienende: Gehrungswinkel (Grad, 0 = rechtwinklig; Vorzeichen wie mitre.ts) */
export interface LineJoints {
  start?: number;
  end?: number;
}
export interface DecompPart {
  polygon: V[];
  /** hub: Knoten, an dem drei Arme zusammentreffen (Y mit 120°) – gemeinsame Eingangshalle ohne Wohnungen, die Arme stoßen mit Fugen an */
  kind: 'line' | 'fan' | 'hub';
  /**
   * Liniengebäude mit Fugen (`joints`) und verdeckten Strecken (`covered`), kind = line; `facadeRuns` = geglättete Vor- und
   * Rücksprünge an seinem Umriss (gleiche Koordinaten wie `covered`), für die plastische Fassade (relief.ts `reliefFromRuns`)
   */
  line?: PolylineFootprint & { facadeRuns?: FacadeRun[] };
}

export interface Decomposition {
  parts: DecompPart[];
  /** Sehnen zwischen den Teilen */
  chords: { a: V; b: V }[];
  /** vor der Zerlegung geglättete Vor-/Rücksprünge und Eckschrägen (≤ 3 m) */
  jogs: FlattenedJog[];
  /** die geglätteten Sprünge als Strecken auf dem geglätteten Umriss mit Versatz (für die Fassade) */
  runs: FacadeRun[];
}

const MIN_PART_AREA = 60;
/** größter Knoten (Dreieck zwischen drei Armen, m²) */
const HUB_MAX_AREA = 150;
const MAX_PARTS = 4;
const KNOT_MIN_DEG = 60;

function clean(polyIn: V[]): V[] {
  let P = ensureCCW(polyIn).filter((p, i, a) => dist(p, a[(i + 1) % a.length]!) > 0.05);
  let changed = true;
  while (changed && P.length > 3) {
    changed = false;
    for (let i = 0; i < P.length; i++) {
      const a = P[(i - 1 + P.length) % P.length]!;
      const b = P[i]!;
      const c = P[(i + 1) % P.length]!;
      // fast gerade (< 2,5°) wie polygonLine.ts
      const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cr) < Math.sin((2.5 * Math.PI) / 180) * dist(a, b) * dist(b, c)) {
        P = P.filter((_, k) => k !== i);
        changed = true;
        break;
      }
    }
  }
  return P;
}

/**
 * geglätteter Sprung: Kante a–b (`depth` = Sprungtiefe quer zur Flucht) zwischen zwei Fassadenstücken; `corner` = kurze Schräge an
 * einer Ecke; `knick` = flacher Knick, a = b = entfallene Ecke, `depth` = ihr Abstand zur Geraden
 */
export interface FlattenedJog {
  a: V;
  b: V;
  depth: number;
  kind?: 'jog' | 'corner' | 'knick';
}

/**
 * Vor- oder Rücksprung, den die Glättung aus der Fassade genommen hat: Strecke a→b auf dem geglätteten Umriss (Umlaufrichtung
 * gegen den Uhrzeigersinn), an der die ursprüngliche Fassade um `d` nach außen (Vorsprung, > 0) bzw. innen (Rücksprung, < 0) lag.
 * Die plastische Fassade zeigt sie wieder (relief.ts `reliefFromRuns`).
 */
export interface FacadeRun {
  a: V;
  b: V;
  d: number;
}

/** Neigung (Grad, 0…180) zwischen zwei Richtungen */
const turnDeg = (u: V, w: V) => (Math.acos(Math.max(-1, Math.min(1, dot(u, w)))) * 180) / Math.PI;
const crossV = (u: V, w: V) => u.x * w.y - u.y * w.x;

/** einfaches Polygon (keine Kanten, die sich echt schneiden) */
function isSimple(P: V[]): boolean {
  const n = P.length;
  for (let i = 0; i < n; i++) {
    const a = P[i]!;
    const b = P[(i + 1) % n]!;
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const c = P[j]!;
      const d = P[(j + 1) % n]!;
      const d1 = crossV(sub(b, a), sub(c, a));
      const d2 = crossV(sub(b, a), sub(d, a));
      const d3 = crossV(sub(d, c), sub(a, c));
      const d4 = crossV(sub(d, c), sub(b, c));
      if (d1 * d2 < -1e-9 && d3 * d4 < -1e-9) return false;
    }
  }
  return true;
}

/** Schnitt der Geraden p + s·d und q + t·e */
function lineX(p: V, d: V, q: V, e: V): V | null {
  const den = crossV(d, e);
  if (Math.abs(den) < 1e-9) return null;
  return add(p, mul(d, crossV(sub(q, p), e) / den));
}

/** Gleichgerichtete Nachbarn: bis zu dieser Abweichung gilt eine kurze Kante dazwischen als Sprung (zwei leicht verdrehte Raster) */
const JOG_PARALLEL_DEG = 15;
/** flacher Knick (≤ 8°): größter Abstand der Ecke von der Geraden ihrer Nachbarn, bis zu dem sie entfällt (m; 8–12°: 0,4 m) */
const KNICK_MAX_DEV = 0.75;

/**
 * Vor- und Rücksprünge bis `maxDepth` glätten (SD v3: 82 % der Pläne haben Sprünge von 0,5–2 m, Dok. 68 §3.5), kürzeste zuerst:
 * - Sprung: eine kurze Kante zwischen zwei (fast, ≤ 15°) gleichgerichteten Fassadenstücken – quer oder schräg, auch in schief
 *   verlaufenden Fassaden und zwischen zwei leicht verdrehten Rastern. Das kürzere Stück wird quer zur Flucht des längeren auf
 *   diese gelegt (nur der Querversatz, ein schräger Sprung verschiebt nichts längs).
 * - Ecke mit kurzer Schräge (Fase, abgeschnittene oder eingekerbte Ecke bis `maxDepth`): die Nachbarkanten werden bis zu ihrem
 *   Schnitt verlängert.
 * - flacher Knick, dessen Ecke nah an der Geraden ihrer Nachbarn liegt (≤ 8°: 0,75 m, ≤ 12°: 0,4 m; Rest zweier Raster): Ecke entfällt.
 * Ein Schritt gilt nur, wenn das Polygon einfach bleibt und sich die Fläche je Schritt um höchstens 15 %, insgesamt um höchstens
 * 25 % ändert. Die Sprünge werden zurückgegeben; die Fassade zeigt sie wieder (`facadeRuns`, relief.ts).
 */
export function flattenJogs(polyIn: V[], maxDepth = 3): { polygon: V[]; jogs: FlattenedJog[] } {
  let P = clean(polyIn);
  const A0 = polygonArea(P);
  const jogs: FlattenedJog[] = [];
  for (let guard = 0; guard < 300 && P.length > 4; guard++) {
    const n = P.length;
    const cands: { score: number; Q: V[]; jog: FlattenedJog }[] = [];
    for (let i = 0; i < n; i++) {
      const p0 = P[(i - 1 + n) % n]!;
      const a = P[i]!;
      const b = P[(i + 1) % n]!;
      const p3 = P[(i + 2) % n]!;
      const e = dist(a, b);
      if (e < 0.05 || e > maxDepth) continue;
      const lPrev = dist(p0, a);
      const lNext = dist(b, p3);
      const dPrev = norm(sub(a, p0));
      const dNext = norm(sub(p3, b));
      const turn = turnDeg(dPrev, dNext);
      if (turn <= JOG_PARALLEL_DEG) {
        // Sprung: das kürzere Stück quer auf die Flucht des längeren
        if (Math.max(lPrev, lNext) < 1.5 || Math.min(lPrev, lNext) < 0.2) continue;
        const Q = [...P];
        let off: number;
        if (lPrev >= lNext) {
          const nL = { x: -dPrev.y, y: dPrev.x };
          off = dot(sub(b, a), nL);
          Q[(i + 1) % n] = sub(b, mul(nL, off));
          Q[(i + 2) % n] = sub(p3, mul(nL, off));
        } else {
          const nL = { x: -dNext.y, y: dNext.x };
          off = dot(sub(a, b), nL);
          Q[i] = sub(a, mul(nL, off));
          Q[(i - 1 + n) % n] = sub(p0, mul(nL, off));
        }
        if (Math.abs(off) < 0.05 || Math.abs(off) > maxDepth) continue;
        cands.push({ score: Math.abs(off), Q, jog: { a, b, depth: Math.round(Math.abs(off) * 100) / 100, kind: 'jog' } });
      } else if (turn <= 165) {
        // kurze Schräge an einer Ecke: Nachbarkanten bis zum Schnitt verlängern
        const X = lineX(a, dPrev, b, dNext);
        if (!X) continue;
        if (dist(X, a) > maxDepth || dist(X, b) > maxDepth) continue;
        // die Nachbarkanten dürfen dabei nicht umklappen
        if (dot(sub(X, p0), dPrev) < 0.5 || dot(sub(p3, X), dNext) < 0.5) continue;
        const Q = [...P];
        Q[i] = X;
        Q.splice((i + 1) % n, 1);
        cands.push({ score: e + 0.01, Q, jog: { a, b, depth: Math.round(e * 100) / 100, kind: 'corner' } });
      }
    }
    // flacher Knick, dessen Ecke nah an der Geraden ihrer Nachbarn liegt (bis 12°: 0,4 m, bis 8°: 0,75 m): Rest zweier leicht
    // verdrehter Raster oder eines geglätteten Sprungs – die Ecke entfällt
    for (let i = 0; i < n; i++) {
      const a = P[(i - 1 + n) % n]!;
      const b = P[i]!;
      const c = P[(i + 1) % n]!;
      const ac = dist(a, c);
      if (ac < 1) continue;
      const tk = turnDeg(norm(sub(b, a)), norm(sub(c, b)));
      if (tk > 12) continue;
      const dev = Math.abs(crossV(sub(c, a), sub(b, a))) / ac;
      if (dev > (tk <= 8 ? KNICK_MAX_DEV : 0.4)) continue;
      cands.push({ score: dev, Q: P.filter((_, k) => k !== i), jog: { a: b, b: b, depth: Math.round(dev * 100) / 100, kind: 'knick' } });
    }
    if (!cands.length) break;
    cands.sort((x, y) => x.score - y.score);
    const A = polygonArea(P);
    let applied = false;
    for (const c of cands) {
      const R = clean(c.Q);
      if (R.length < 4) continue;
      const AR = polygonArea(R);
      if (Math.abs(AR - A) > 0.15 * A || Math.abs(AR - A0) > 0.25 * A0) continue;
      if (!isSimple(R)) continue;
      jogs.push(c.jog);
      P = R;
      applied = true;
      break;
    }
    if (!applied) break;
  }
  return { polygon: P, jogs };
}

/**
 * Vor- und Rücksprünge des ursprünglichen Umrisses gegenüber dem geglätteten: Je Kante des geglätteten Umrisses wird alle 0,25 m
 * quer gemessen, wie weit die ursprüngliche Fassade davor oder dahinter liegt; gleich weit versetzte Strecken (≥ 0,75 m lang,
 * Versatz ≥ 0,25 m) sind ein Sprung. Schrägen an Ecken (Versatz läuft aus) ergeben keinen.
 */
export function facadeRuns(original: V[], flattened: V[], maxDepth = 3): FacadeRun[] {
  const O = ensureCCW(original);
  const F = ensureCCW(flattened);
  const out: FacadeRun[] = [];
  const reach = maxDepth + 0.3;
  const STEP = 0.25;
  for (let k = 0; k < F.length; k++) {
    const a = F[k]!;
    const b = F[(k + 1) % F.length]!;
    const L = dist(a, b);
    if (L < 0.75) continue;
    const d = norm(sub(b, a));
    const nOut = { x: d.y, y: -d.x };
    const samples: { u: number; t: number }[] = [];
    for (let u = STEP / 2; u < L; u += STEP) {
      const p = add(a, mul(d, u));
      let best = Infinity;
      for (let j = 0; j < O.length; j++) {
        const c = O[j]!;
        const e = sub(O[(j + 1) % O.length]!, c);
        const den = crossV(nOut, e);
        if (Math.abs(den) < 1e-9) continue;
        const w = sub(c, p);
        const t = crossV(w, e) / den;
        const s = crossV(w, nOut) / den;
        if (s < -1e-6 || s > 1 + 1e-6 || Math.abs(t) > reach) continue;
        if (Math.abs(t) < Math.abs(best)) best = t;
      }
      samples.push({ u, t: Number.isFinite(best) ? best : 0 });
    }
    // gleich weit versetzte Folgen
    let i = 0;
    while (i < samples.length) {
      const t0 = samples[i]!.t;
      if (Math.abs(t0) < 0.25) {
        i++;
        continue;
      }
      let j = i;
      let sum = 0;
      while (j < samples.length && Math.sign(samples[j]!.t) === Math.sign(t0) && Math.abs(samples[j]!.t - t0) <= 0.2) sum += samples[j++]!.t;
      let u0 = Math.max(0, samples[i]!.u - STEP / 2);
      let u1 = Math.min(L, samples[j - 1]!.u + STEP / 2);
      // Enden auf die Ecken des ursprünglichen Umrisses einrasten
      const snap = (u: number) => {
        let bu = u;
        let bd = 0.35;
        for (const q of O) {
          const ql = dot(sub(q, a), d);
          const qv = dot(sub(q, a), nOut);
          if (Math.abs(qv) > reach || Math.abs(ql - u) >= bd) continue;
          bd = Math.abs(ql - u);
          bu = ql;
        }
        return Math.max(0, Math.min(L, bu));
      };
      u0 = snap(u0);
      u1 = snap(u1);
      const mean = sum / (j - i);
      if (u1 - u0 >= 0.75) out.push({ a: add(a, mul(d, u0)), b: add(a, mul(d, u1)), d: Math.round(mean * 100) / 100 });
      i = j;
    }
  }
  return out;
}

/** Sprünge, die auf dem Umriss eines Teils liegen (auf gemeinsamen, kollinearen Kanten), auf diese Kanten zugeschnitten */
function runsOnPart(runs: readonly FacadeRun[], part: V[]): FacadeRun[] {
  const out: FacadeRun[] = [];
  for (const r of runs) {
    const d = norm(sub(r.b, r.a));
    const len = dist(r.a, r.b);
    for (let k = 0; k < part.length; k++) {
      const c = part[k]!;
      const e = part[(k + 1) % part.length]!;
      const de = norm(sub(e, c));
      if (dot(d, de) < 0.999) continue;
      if (Math.abs(crossV(d, sub(c, r.a))) > 0.05) continue;
      const s0 = Math.max(0, dot(sub(c, r.a), d));
      const s1 = Math.min(len, dot(sub(e, r.a), d));
      if (s1 - s0 < 0.75) continue;
      out.push({ a: add(r.a, mul(d, s0)), b: add(r.a, mul(d, s1)), d: r.d });
    }
  }
  return out;
}

const key = (P: V[]) => P.map((p) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`).sort().join('|');

/** Strahl r + t·d gegen eine Kante a–b: t (> 0) und Kantenparameter s (0…1) */
function rayEdge(r: V, d: V, a: V, b: V): { t: number; s: number } | null {
  const e = sub(b, a);
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-12) return null;
  const w = sub(a, r);
  const t = (w.x * e.y - w.y * e.x) / den;
  const s = (w.x * d.y - w.y * d.x) / den;
  return t > 1e-6 && s >= -1e-9 && s <= 1 + 1e-9 ? { t, s } : null;
}

/** Sehnen an einspringenden Ecken: [Eckindex i, Kante j, Parameter s, Endpunkt q] */
function chords(P: V[]): { i: number; j: number; s: number; q: V }[] {
  const n = P.length;
  const out: { i: number; j: number; s: number; q: V }[] = [];
  for (let i = 0; i < n; i++) {
    const a = P[(i - 1 + n) % n]!;
    const r = P[i]!;
    const c = P[(i + 1) % n]!;
    const cr = (r.x - a.x) * (c.y - r.y) - (r.y - a.y) * (c.x - r.x);
    if (cr >= -1e-9) continue; // nicht einspringend (CCW: einspringend = Rechtsdrehung)
    // Kanten über die Ecke verlängert, dazu rechtwinklig zu den anliegenden Kanten (Nutzer 11.12.2026: Riegel mit schräg angesetztem
    // Kopf – die Verlängerung ließ ein schräges Riegelende bzw. einen unförmigen Kopf; rechtwinklig: Zeile + Punkthaus)
    const ea = norm(sub(r, a));
    const ec = norm(sub(c, r));
    for (const d of [ea, norm(sub(r, c)), { x: -ea.y, y: ea.x }, { x: ec.y, y: -ec.x }, { x: ea.y, y: -ea.x }, { x: -ec.y, y: ec.x }]) {
      let best: { j: number; t: number; s: number } | null = null;
      for (let j = 0; j < n; j++) {
        if (j === i || (j + 1) % n === i) continue; // Kanten an r
        const h = rayEdge(r, d, P[j]!, P[(j + 1) % n]!);
        if (h && (!best || h.t < best.t)) best = { j, ...h };
      }
      if (!best || best.t < 3 || best.t > 40) continue;
      const q = add(r, mul(d, best.t));
      if (!pointInPolygon(mul(add(r, q), 0.5), P)) continue;
      out.push({ i, j: best.j, s: best.s, q });
    }
  }
  // Diagonalen zwischen zwei Ecken rechtwinklig zu einer anliegenden Kante (Nutzer 11.12.2026, Y mit 120°: nach dem ersten Schnitt sind
  // die Ecken am Knoten nicht mehr einspringend; der Knoten löst sich nur über Ecke-zu-Ecke-Schnitte quer zu den Armen)
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const a = P[i]!;
      const b = P[j]!;
      const L = dist(a, b);
      if (L < 3 || L > 40) continue;
      const d = norm(sub(b, a));
      // quer zu einem Arm: die anliegende Kante steht rechtwinklig und ist länger als die Diagonale (Arm länger als breit)
      const perp = (e: V) => Math.abs(dot(d, norm(e))) < 0.05 && Math.hypot(e.x, e.y) >= L;
      if (!perp(sub(P[(i + 1) % n]!, a)) && !perp(sub(a, P[(i - 1 + n) % n]!)) && !perp(sub(P[(j + 1) % n]!, b)) && !perp(sub(b, P[(j - 1 + n) % n]!))) continue;
      // ganz im Umriss: Proben auf der Diagonale innen, kein Schnitt mit einer Kante
      if (![0.25, 0.5, 0.75].every((t) => pointInPolygon(add(a, mul(d, L * t)), P))) continue;
      let crosses = false;
      for (let e = 0; e < n && !crosses; e++) {
        if (e === i || e === j || (e + 1) % n === i || (e + 1) % n === j) continue;
        const h = rayEdge(a, d, P[e]!, P[(e + 1) % n]!);
        if (h && h.t < L - 1e-6) crosses = true;
      }
      if (!crosses) out.push({ i, j, s: 0, q: b });
    }
  return out;
}

/** Polygon an der Sehne P[i] → q (q auf Kante j) teilen */
function split(P: V[], i: number, j: number, s: number, q: V): [V[], V[]] {
  const n = P.length;
  // q als Punkt einfügen (oder vorhandene Ecke nutzen)
  let Q = [...P];
  let qi: number;
  if (s <= 1e-6) qi = j;
  else if (s >= 1 - 1e-6) qi = (j + 1) % n;
  else {
    Q = [...P.slice(0, j + 1), q, ...P.slice(j + 1)];
    qi = j + 1;
  }
  // r rückt nur weiter, wenn q vor ihr eingefügt wurde (Sehne endet auf einer vorhandenen Ecke: kein Einfügen)
  const inserted = s > 1e-6 && s < 1 - 1e-6;
  const ri = inserted && i > j ? i + 1 : i;
  const m = Q.length;
  if (ri === qi || ri >= m) return [[], []];
  const walk = (from: number, to: number) => {
    const out: V[] = [];
    for (let k = from; ; k = (k + 1) % m) {
      out.push(Q[k]!);
      if (k === to) break;
    }
    return out;
  };
  return [walk(ri, qi), walk(qi, ri)];
}

/** planless: Fächer-Teile ohne Kreuz/Windmühle (keine Grundrisse) – die Zerlegung meidet sie (Nutzer 11.12.2026) */
type Eval = { parts: V[][]; kinds: ('line' | 'fan' | 'hub')[]; straight: number; iou: number; planless: number } | null;

function classify(P: V[]): Eval {
  if (polygonArea(P) < MIN_PART_AREA) return null;
  const l = polygonToLine(P);
  if (l) return { parts: [P], kinds: ['line'], straight: l.footprint.points.length, iou: l.iou, planless: 0 };
  // Knoten eines Y (Nutzer 11.12.2026): kleines Dreieck zwischen drei Armen – keine Wohnungen, die Arme werden gerade Riegel
  if (P.length === 3 && polygonArea(P) <= HUB_MAX_AREA && P.every((p, i) => dist(p, P[(i + 1) % 3]!) >= 6)) return { parts: [P], kinds: ['hub'], straight: 2, iou: 1, planless: 0 };
  if (!isCompactOutline(P)) return null;
  // wie regenerateBuilding: vier Wohnungen bevorzugt (Kreuz/Windmühle mit Grundrissen)
  const fan = fanDivision(P, [{ name: '1-bed', percentage: 40 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 20 }], undefined, { preferFour: true });
  if (fan) return { parts: [P], kinds: ['fan'], straight: 3, iou: 1, planless: fan.layout ? 0 : 1 };
  return null;
}

const better = (a: Eval, b: Eval): boolean => {
  if (!a) return false;
  if (!b) return true;
  if (a.planless !== b.planless) return a.planless < b.planless;
  if (a.parts.length !== b.parts.length) return a.parts.length < b.parts.length;
  if (a.straight !== b.straight) return a.straight < b.straight;
  return a.iou > b.iou + 1e-6;
};

/** Schnitte parallel zu einer Kante: aus, an, oder an mit Prüfung des Riegels */
type Cuts = boolean | ((line: PolylineFootprint) => boolean);

/** Tiefen eines Riegels an einer Kante (m), wie der Ring in courtyard.ts; 10 m lässt dem Rest die Tiefe für einen Mittelkern */
const BAR_DEPTHS = [13.5, 12.5, 12, 11, 10];
/** kürzeste Kante, an die ein Riegel gelegt wird, und kleinste Tiefe des Rests dahinter (m) */
const BAR_MIN_EDGE = 10;
const BAR_MIN_REST = 6;

/**
 * Schnitte parallel zu einer Kante (12.12.2026, Freiformen: großes Fünfeck, großes Dreieck): ein konvexer kompakter Umriss, zu groß
 * für ein Punkthaus mit vier Wohnungen und zu klein für einen Ring mit planbaren Schenkeln, hat keine einspringende Ecke und damit keine
 * Sehne. Abgeleitet vom Riegel mit Kopfbau: ein Riegel der Tiefe d an einer Kante, der Rest dahinter als eigenes Teil (Riegel, Punkthaus
 * oder Knoten). Kanten von der längsten zur kürzesten, je Kante die Tiefen von groß nach klein; die erste Lösung, in der jedes
 * Teil Grundrisse bekommt, gilt.
 */
function edgeCuts(P: V[], barOk?: (line: PolylineFootprint) => boolean): [V[], V[]][] {
  const n = P.length;
  for (let i = 0; i < n; i++) {
    const a = P[(i - 1 + n) % n]!;
    const b = P[i]!;
    const c = P[(i + 1) % n]!;
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < -1e-6) return []; // einspringende Ecke: Sehnen
  }
  const out: [V[], V[]][] = [];
  const BIG = 1e3;
  // längste Kante zuerst: der Riegel liegt an der längsten Seite
  const order = P.map((_, i) => i).sort((x, y) => dist(P[y]!, P[(y + 1) % n]!) - dist(P[x]!, P[(x + 1) % n]!) || x - y);
  for (const i of order) {
    const a = P[i]!;
    const b = P[(i + 1) % n]!;
    if (dist(a, b) < BAR_MIN_EDGE) continue;
    const e = norm(sub(b, a));
    const nn = { x: -e.y, y: e.x };
    const H = Math.max(...P.map((p) => dot(sub(p, a), nn)));
    const band = (lo: number, hi: number): V[] => [add(add(a, mul(e, -BIG)), mul(nn, lo)), add(add(a, mul(e, BIG)), mul(nn, lo)), add(add(a, mul(e, BIG)), mul(nn, hi)), add(add(a, mul(e, -BIG)), mul(nn, hi))];
    for (const d of BAR_DEPTHS) {
      if (H - d < BAR_MIN_REST) continue;
      const bar = clean(clipPolygon(P, band(0, d)));
      const rest = clean(clipPolygon(P, band(d, BIG)));
      if (bar.length < 4 || rest.length < 3) continue;
      const l = polygonToLine(bar);
      if (!l || l.footprint.points.length !== 2 || (barOk && !barOk(l.footprint))) continue;
      out.push([bar, rest]);
    }
  }
  return out;
}

function solve(P: V[], depth: number, memo: Map<string, Eval>, noWhole = false, cuts: Cuts = false): Eval {
  const k = `${depth}:${noWhole ? 's' : ''}${cuts ? 'c' : ''}${key(P)}`;
  if (memo.has(k)) return memo.get(k)!;
  // noWhole: das ganze Polygon nicht als ein Teil (die Linie daraus ließ sich nicht teilen), nur Zerlegungen
  let best = noWhole ? null : classify(P);
  if ((!best || best.planless) && depth > 0) {
    for (const c of chords(P)) {
      const [A, B] = split(P, c.i, c.j, c.s, c.q).map(clean);
      if (A!.length < 3 || B!.length < 3) continue;
      const ea = solve(A!, depth - 1, memo);
      if (!ea) continue;
      const eb = solve(B!, depth - 1, memo);
      if (!eb || ea.parts.length + eb.parts.length > MAX_PARTS) continue;
      const cand: Eval = { parts: [...ea.parts, ...eb.parts], kinds: [...ea.kinds, ...eb.kinds], straight: ea.straight + eb.straight, iou: Math.min(ea.iou, eb.iou), planless: ea.planless + eb.planless };
      if (better(cand, best)) best = cand;
    }
    if (cuts && (!best || best.planless))
      for (const [A, B] of edgeCuts(P, cuts === true ? undefined : cuts)) {
        const ea = solve(A, 0, memo);
        if (!ea) continue;
        const eb = solve(B, depth - 1, memo, false, cuts);
        if (!eb || ea.parts.length + eb.parts.length > MAX_PARTS) continue;
        const cand: Eval = { parts: [...ea.parts, ...eb.parts], kinds: [...ea.kinds, ...eb.kinds], straight: ea.straight + eb.straight, iou: Math.min(ea.iou, eb.iou), planless: ea.planless + eb.planless };
        if (better(cand, best)) best = cand;
        // die erste Lösung mit Grundrissen gilt (längste Kante, tiefster Riegel): jede weitere Probe kostet eine Fächersuche
        if (best && !best.planless) break;
      }
  }
  memo.set(k, best);
  return best;
}

/** gemeinsame Kanten zweier Teile (Sehnen) */
function sharedChords(parts: V[][]): { a: V; b: V; p: number; q: number }[] {
  const out: { a: V; b: V; p: number; q: number }[] = [];
  const onSeg = (x: V, a: V, b: V) => {
    const ab = sub(b, a);
    const t = dot(sub(x, a), ab) / Math.max(1e-12, dot(ab, ab));
    return t > -1e-6 && t < 1 + 1e-6 && dist(x, add(a, mul(ab, t))) < 0.02;
  };
  for (let p = 0; p < parts.length; p++)
    for (let q = p + 1; q < parts.length; q++) {
      const A = parts[p]!;
      const B = parts[q]!;
      for (let i = 0; i < A.length; i++) {
        const a = A[i]!;
        const b = A[(i + 1) % A.length]!;
        for (let j = 0; j < B.length; j++) {
          const c = B[j]!;
          const d = B[(j + 1) % B.length]!;
          // Überlappung zweier gegenläufiger, kollinearer Kanten
          const pts = [a, b, c, d].filter((x) => onSeg(x, a, b) && onSeg(x, c, d));
          if (pts.length < 2) continue;
          const dir = norm(sub(b, a));
          pts.sort((x, y) => dot(x, dir) - dot(y, dir));
          const s = pts[0]!;
          const e = pts[pts.length - 1]!;
          if (dist(s, e) > 0.5) out.push({ a: s, b: e, p, q });
        }
      }
    }
  return out;
}

/** Fugen und verdeckte Strecken eines Liniengebäudes aus den Sehnen an seinem Umriss */
function annotate(line: PolylineFootprint, chordsHere: { a: V; b: V }[]): PolylineFootprint | null {
  const pts = line.points;
  const widthOf = (k: number) => line.widths?.[k] ?? line.width;
  const joints: LineJoints = {};
  const covered: { a: V; b: V }[] = [];
  const out: PolylineFootprint = { ...line, points: pts.map((p) => ({ ...p })) };
  for (const ch of chordsHere) {
    const t = norm(sub(ch.b, ch.a));
    const mid = mul(add(ch.a, ch.b), 0.5);
    let used = false;
    // Ende der Linie an der Sehne → Fuge
    for (const end of ['start', 'end'] as const) {
      const k = end === 'start' ? 0 : pts.length - 2;
      const p0 = pts[k]!;
      const p1 = pts[k + 1]!;
      const d = norm(sub(p1, p0));
      const n = { x: -d.y, y: d.x };
      const e = end === 'start' ? p0 : p1;
      if (Math.abs(dot(t, d)) > 0.9) continue; // längs: keine Stirnseite
      // Abstand Linienende ↔ Sehne längs der Achse
      const tu = dot(t, d);
      const tv = dot(t, n);
      const sAlong = dot(sub(mid, e), d);
      const vOff = dot(sub(mid, e), n);
      const uAtAxis = sAlong - (tu / tv) * vOff; // Schnitt der Achse mit der Sehnengeraden, relativ zum Ende
      if (Math.abs(uAtAxis) > widthOf(k) / 2 + 1) continue;
      // Linienende auf den Schnitt mit der Sehne legen
      const ne = add(e, mul(d, uAtAxis));
      // Zufallsprüfung 16.12.2026 (Sternform): eine kurze Sehne am anderen Ende eines keilförmigen Arms legte beide Enden auf denselben
      // Punkt (Linie 2 cm) – bleibt die Linie nicht mindestens 3 m lang, ist es keine Stirnseite
      if (dist(ne, out.points[end === 'start' ? out.points.length - 1 : 0]!) < 3 && pts.length === 2) continue;
      out.points[end === 'start' ? 0 : out.points.length - 1] = ne;
      // Gehrungswinkel: Ende u = L − v·tan(m) bzw. Anfang u = v·tan(m) (mitre.ts)
      const ang = (Math.atan2(tu, tv) * 180) / Math.PI; // Winkel der Sehne zur Querrichtung
      const m = end === 'end' ? -ang : ang;
      const mm = ((m + 90) % 180 + 180) % 180 - 90;
      if (90 - Math.abs(mm) < KNOT_MIN_DEG) return null; // Knoten zu spitz
      joints[end] = Math.abs(mm) < 1 ? 0 : Math.round(mm * 10) / 10;
      used = true;
      break;
    }
    if (used) continue;
    // Sehne längs an einem Segment → verdeckte Strecke
    for (let k = 0; k + 1 < pts.length; k++) {
      const p0 = pts[k]!;
      const p1 = pts[k + 1]!;
      const d = norm(sub(p1, p0));
      if (Math.abs(dot(t, d)) < 0.9) continue;
      const n = { x: -d.y, y: d.x };
      const v = dot(sub(mid, p0), n);
      if (Math.abs(Math.abs(v) - widthOf(k) / 2) > 1) continue;
      covered.push({ a: { ...ch.a }, b: { ...ch.b } });
      used = true;
      break;
    }
  }
  return { ...out, ...(Object.keys(joints).length ? { joints } : {}), ...(covered.length ? { covered } : {}) };
}

/**
 * Zerlegung eines Polygons (lokale Koordinaten) in Linien- und Fächerteile, oder null. Ein Polygon, das schon selbst Linie oder
 * Fächer ist, gibt ein einzelnes Teil zurück. `split`: nie als ein Teil; `cuts`: konvexe Umrisse auch parallel zu einer Kante
 * schneiden (Riegel + Rest, edgeCuts); als Funktion prüft sie zusätzlich jeden Riegel (z. B. ob er sich in Abschnitte teilen lässt).
 */
export function decomposePolygon(poly: V[], opts: { split?: boolean; cuts?: boolean | ((line: PolylineFootprint) => boolean) } = {}): Decomposition | null {
  // erst ohne Glättung (gezeichnete Formen sind meist sauber), sonst mit geglätteten Sprüngen
  const P0 = clean(poly);
  if (P0.length < (opts.cuts ? 3 : 4) || P0.length > 60) return null;
  let P = P0;
  let jogs: FlattenedJog[] = [];
  let best = P0.length <= 40 ? solve(P0, MAX_PARTS - 1, new Map(), !!opts.split, opts.cuts ?? false) : null;
  // mit geglätteten Sprüngen, wenn es ohne nicht geht oder mit weniger Teilen geht (sonst würde z. B. ein 1,5-m-Vorsprung ein eigenes
  // Teil); die Sprünge zeigt die Fassade wieder (facadeRuns)
  const f = flattenJogs(P0);
  if (f.jogs.length && f.polygon.length <= 40) {
    const flat = solve(f.polygon, MAX_PARTS - 1, new Map(), !!opts.split, opts.cuts ?? false);
    if (flat && (!best || flat.parts.length < best.parts.length)) {
      best = flat;
      P = f.polygon;
      jogs = f.jogs;
    }
  }
  if (!best) return null;
  const runs = jogs.length ? facadeRuns(P0, P) : [];
  const chordsAll = best.parts.length > 1 ? sharedChords(best.parts) : [];
  const parts: DecompPart[] = [];
  for (let i = 0; i < best.parts.length; i++) {
    const polygon = best.parts[i]!;
    if (best.kinds[i] === 'fan' || best.kinds[i] === 'hub') {
      parts.push({ polygon, kind: best.kinds[i] as 'fan' | 'hub' });
      continue;
    }
    const l = polygonToLine(polygon)!;
    const here = chordsAll.filter((c) => c.p === i || c.q === i);
    const line = annotate(l.footprint, here);
    if (!line) return null;
    const own = runs.length ? runsOnPart(runs, polygon) : [];
    parts.push({ polygon, kind: 'line', line: own.length ? { ...line, facadeRuns: own } : line });
  }
  return { parts, chords: chordsAll.map((c) => ({ a: c.a, b: c.b })), jogs, runs };
}

/* ---------------- Server-Grundriss: verdeckte Strecken ---------------- */

type P2 = { x: number; y: number };
const segDist = (p: P2, a: P2, b: P2) => {
  const ab = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / Math.max(1e-12, dot(ab, ab))));
  return dist(p, add(a, mul(ab, t)));
};
const centroidOf = (pts: P2[]) => pts.reduce((s, p) => ({ x: s.x + p.x / pts.length, y: s.y + p.y / pts.length }), { x: 0, y: 0 });

/**
 * An verdeckten Strecken (dort stößt ein anderes Teil des Verbunds an) entfallen Fenster, Freisitz-Türen und Freisitze des Plans
 * (Gebäudekoordinaten, nach placeDTO). Das Bauteilmodell (`model`) bleibt unverändert.
 */
export function coverDTO<T>(dto: T, strips: readonly { a: P2; b: P2 }[]): T {
  if (!strips.length) return dto;
  const near = (p: P2, tol: number) => strips.some((s) => segDist(p, s.a, s.b) <= tol);
  const opening = (o: { a?: P2; b?: P2 }) => !!o.a && !!o.b && near(mul(add(o.a, o.b), 0.5), 0.8);
  const variants = (dto as { variants?: Record<string, unknown>[] }).variants;
  if (!Array.isArray(variants)) return dto;
  return {
    ...(dto as object),
    variants: variants.map((v) => ({
      ...v,
      windows: Array.isArray(v.windows) ? (v.windows as { a: P2; b: P2 }[]).filter((w) => !opening(w)) : v.windows,
      doors: Array.isArray(v.doors) ? (v.doors as { a: P2; b: P2; kind?: string }[]).filter((d) => d.kind !== 'freisitz' || !opening(d)) : v.doors,
      units: Array.isArray(v.units)
        ? (v.units as { freisitze?: { polygon: P2[] }[] }[]).map((u) => ({ ...u, freisitze: (u.freisitze ?? []).filter((f) => !near(centroidOf(f.polygon), 3)) }))
        : v.units,
      drawing: Array.isArray(v.drawing)
        ? (v.drawing as { s: string; p: P2[] }[]).filter((d) => !((d.s === 'window' || d.s === 'door' || d.s === 'doorSwing') && d.p?.length && near(centroidOf(d.p), 0.9)))
        : v.drawing,
    })),
  } as T;
}
