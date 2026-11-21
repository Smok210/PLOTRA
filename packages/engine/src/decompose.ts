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
import { add, dist, dot, ensureCCW, mul, norm, pointInPolygon, polygonArea, sub, type V } from './geometry.js';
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
  kind: 'line' | 'fan';
  /** Liniengebäude mit Fugen (`joints`) und verdeckten Strecken (`covered`), kind = line */
  line?: PolylineFootprint;
}

export interface Decomposition {
  parts: DecompPart[];
  /** Sehnen zwischen den Teilen */
  chords: { a: V; b: V }[];
  /** vor der Zerlegung geglättete Vor-/Rücksprünge (≤ 2 m) */
  jogs: FlattenedJog[];
}

const MIN_PART_AREA = 60;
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

/** geglätteter Sprung: Kante a–b (Länge = Sprungtiefe) zwischen zwei gleichgerichteten Fassadenstücken */
export interface FlattenedJog {
  a: V;
  b: V;
  depth: number;
}

/**
 * Vor- und Rücksprünge bis `maxDepth` glätten (SD v3: 82 % der Pläne haben Sprünge von 0,5–2 m, Dok. 68 §3.5): eine kurze Kante
 * quer zwischen zwei gleichgerichteten Fassadenstücken wird entfernt, das kürzere Stück auf die Flucht des längeren gelegt. Die
 * Sprünge werden zurückgegeben (später als Plastizität, relief.ts).
 */
export function flattenJogs(polyIn: V[], maxDepth = 3): { polygon: V[]; jogs: FlattenedJog[] } {
  let P = clean(polyIn);
  const jogs: FlattenedJog[] = [];
  for (let guard = 0; guard < 200 && P.length > 4; guard++) {
    const n = P.length;
    let done = true;
    for (let i = 0; i < n; i++) {
      const p0 = P[(i - 1 + n) % n]!;
      const a = P[i]!;
      const b = P[(i + 1) % n]!;
      const p3 = P[(i + 2) % n]!;
      const e = dist(a, b);
      if (e < 0.05 || e > maxDepth) continue;
      const dPrev = norm(sub(a, p0));
      const dNext = norm(sub(p3, b));
      const dE = norm(sub(b, a));
      if (dot(dPrev, dNext) < Math.cos((5 * Math.PI) / 180)) continue; // Nachbarn nicht gleichgerichtet
      if (Math.abs(dot(dE, dPrev)) > Math.sin((10 * Math.PI) / 180)) continue; // Sprungkante nicht quer
      const lPrev = dist(p0, a);
      const lNext = dist(b, p3);
      if (Math.min(lPrev, lNext) < 1) continue;
      const off = sub(b, a);
      const Q = [...P];
      if (lPrev >= lNext) {
        // nächstes Stück auf die Flucht des vorigen: b und p3 um −off verschieben
        Q[(i + 1) % n] = sub(b, off);
        Q[(i + 2) % n] = sub(p3, off);
      } else {
        Q[i] = add(a, off);
        Q[(i - 1 + n) % n] = add(p0, off);
      }
      const R = clean(Q);
      if (R.length < 4 || Math.abs(polygonArea(R) - polygonArea(P)) > 0.25 * polygonArea(P)) continue;
      jogs.push({ a, b, depth: Math.round(e * 100) / 100 });
      P = R;
      done = false;
      break;
    }
    if (done) break;
  }
  return { polygon: P, jogs };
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
    for (const d of [norm(sub(r, a)), norm(sub(r, c))]) {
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

type Eval = { parts: V[][]; kinds: ('line' | 'fan')[]; straight: number; iou: number } | null;

function classify(P: V[]): Eval {
  if (polygonArea(P) < MIN_PART_AREA) return null;
  const l = polygonToLine(P);
  if (l) return { parts: [P], kinds: ['line'], straight: l.footprint.points.length, iou: l.iou };
  if (isCompactOutline(P) && fanDivision(P, [{ name: '2-bed', percentage: 100 }])) return { parts: [P], kinds: ['fan'], straight: 3, iou: 1 };
  return null;
}

const better = (a: Eval, b: Eval): boolean => {
  if (!a) return false;
  if (!b) return true;
  if (a.parts.length !== b.parts.length) return a.parts.length < b.parts.length;
  if (a.straight !== b.straight) return a.straight < b.straight;
  return a.iou > b.iou + 1e-6;
};

function solve(P: V[], depth: number, memo: Map<string, Eval>): Eval {
  const k = `${depth}:${key(P)}`;
  if (memo.has(k)) return memo.get(k)!;
  let best = classify(P);
  if (!best && depth > 0) {
    for (const c of chords(P)) {
      const [A, B] = split(P, c.i, c.j, c.s, c.q).map(clean);
      if (A!.length < 3 || B!.length < 3) continue;
      const ea = solve(A!, depth - 1, memo);
      if (!ea) continue;
      const eb = solve(B!, depth - 1, memo);
      if (!eb || ea.parts.length + eb.parts.length > MAX_PARTS) continue;
      const cand: Eval = { parts: [...ea.parts, ...eb.parts], kinds: [...ea.kinds, ...eb.kinds], straight: ea.straight + eb.straight, iou: Math.min(ea.iou, eb.iou) };
      if (better(cand, best)) best = cand;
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
 * Fächer ist, gibt ein einzelnes Teil zurück.
 */
export function decomposePolygon(poly: V[]): Decomposition | null {
  // erst ohne Glättung (gezeichnete Formen sind meist sauber), sonst mit geglätteten Sprüngen
  const P0 = clean(poly);
  if (P0.length < 4 || P0.length > 60) return null;
  let P = P0;
  let jogs: FlattenedJog[] = [];
  let best = P0.length <= 40 ? solve(P0, MAX_PARTS - 1, new Map()) : null;
  if (!best) {
    const f = flattenJogs(P0);
    if (f.jogs.length && f.polygon.length <= 40) {
      best = solve(f.polygon, MAX_PARTS - 1, new Map());
      P = f.polygon;
      jogs = f.jogs;
    }
  }
  void P;
  if (!best) return null;
  const chordsAll = best.parts.length > 1 ? sharedChords(best.parts) : [];
  const parts: DecompPart[] = [];
  for (let i = 0; i < best.parts.length; i++) {
    const polygon = best.parts[i]!;
    if (best.kinds[i] === 'fan') {
      parts.push({ polygon, kind: 'fan' });
      continue;
    }
    const l = polygonToLine(polygon)!;
    const here = chordsAll.filter((c) => c.p === i || c.q === i);
    const line = annotate(l.footprint, here);
    if (!line) return null;
    parts.push({ polygon, kind: 'line', line });
  }
  return { parts, chords: chordsAll.map((c) => ({ a: c.a, b: c.b })), jogs };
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
