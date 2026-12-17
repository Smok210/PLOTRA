/**
 * Polygon → Liniengebäude (Dok. 68 §5.2, Stufe 3): Ein gezeichnetes oder aus dem Chat stammendes Polygon wird, wenn es
 * riegelartig ist (L, U, abgeknickt, Trapez, schiefe Enden, ungefähr gleiche Tiefe je Schenkel), in eine Mittellinie mit
 * Tiefe je Schenkel umgewandelt. Danach läuft die vorhandene Pipeline (Teilung, Kerne, Grundrisse) unverändert.
 *
 * Verfahren: Zwei nicht benachbarte Kanten werden als Giebel angenommen; die beiden Ketten dazwischen sind die
 * Längsfassaden. Haben beide gleich viele Kanten und liegen die Kantenpaare fast parallel (≤ 12°), ergibt je Paar die
 * Mitte einen Schenkel (Tiefe = Abstand der Fassaden), die Schenkel treffen sich im Schnitt ihrer Mittellinien. Von allen
 * Giebelpaaren gilt das mit der besten Deckung (Schnitt/Vereinigung von Polygon und neuem Umriss, Rasterprobe).
 * SD v3 (Dok. 68 §3): 24 % der Mehrfamilienhaus-Pläne sind Knicke oder schiefe Kanten, fast nie Kurven oder spitze Ecken.
 */
import { add, dist, ensureCCW, mul, norm, polygonArea, pointInPolygon, sub, dot, type V } from './geometry.js';
import { footprintOutline } from './stack.js';
import { applyCuts, cutPlanes } from './cornerCut.js';
import type { PolylineFootprint } from './types.js';

export interface PolygonLineResult {
  footprint: PolylineFootprint;
  /** Deckung Schnitt/Vereinigung (0–1) */
  iou: number;
}

export interface PolygonLineOptions {
  minDepth?: number;
  maxDepth?: number;
  minIou?: number;
  maxSkewDeg?: number;
}

/** schräger Giebel höchstens so steil (Grad gegen die Querrichtung); steiler bleibt das Ende rechtwinklig */
const GABLE_MITRE_MAX_DEG = 40;

/** Umriss mit schrägen Giebeln (gableMitre) und Fugen (joints): Kappen an Anfang und Ende geschert wie mitre.ts */
export function lineOutline(fp: PolylineFootprint): V[] {
  if (fp.cuts?.length) {
    const { cuts, ...raw } = fp;
    return applyCuts(lineOutline(raw as PolylineFootprint), { ...fp, cuts });
  }
  const P = footprintOutline(fp);
  const n = fp.points.length;
  const s = fp.joints?.start ?? fp.gableMitre?.start;
  const e = fp.joints?.end ?? fp.gableMitre?.end;
  if (n < 2 || P.length !== 2 * n || (!s && !e)) return P;
  const shift = (p: V, c: V, d: V, tanv: number, sign: 1 | -1): V => {
    const nn = { x: -d.y, y: d.x };
    const v = dot(sub(p, c), nn);
    return add(p, mul(d, sign * v * tanv));
  };
  const out = P.map((p) => ({ ...p }));
  if (s) {
    const d = norm(sub(fp.points[1]!, fp.points[0]!));
    const t = Math.tan((s * Math.PI) / 180);
    out[0] = shift(P[0]!, fp.points[0]!, d, t, 1);
    out[2 * n - 1] = shift(P[2 * n - 1]!, fp.points[0]!, d, t, 1);
  }
  if (e) {
    const d = norm(sub(fp.points[n - 1]!, fp.points[n - 2]!));
    const t = Math.tan((e * Math.PI) / 180);
    out[n - 1] = shift(P[n - 1]!, fp.points[n - 1]!, d, t, -1);
    out[n] = shift(P[n]!, fp.points[n - 1]!, d, t, -1);
  }
  return out;
}

const DEFAULTS: Required<PolygonLineOptions> = { minDepth: 7, maxDepth: 25, minIou: 0.93, maxSkewDeg: 12 };

/** Doppelte Punkte und (fast) gerade Ecken (< 2,5°, wie die Begradigung der Segmentierung unter 2°) entfernen */
function clean(polyIn: V[]): V[] {
  let P = ensureCCW(polyIn).filter((p, i, a) => dist(p, a[(i + 1) % a.length]) > 0.2);
  let changed = true;
  while (changed && P.length > 3) {
    changed = false;
    for (let i = 0; i < P.length; i++) {
      const a = P[(i - 1 + P.length) % P.length];
      const b = P[i];
      const c = P[(i + 1) % P.length];
      const d1 = norm(sub(b, a));
      const d2 = norm(sub(c, b));
      if (dot(d1, d2) > Math.cos((2.5 * Math.PI) / 180)) {
        P = P.filter((_, k) => k !== i);
        changed = true;
        break;
      }
    }
  }
  return P;
}

const lineDist = (p: V, a: V, d: V): number => Math.abs((p.x - a.x) * d.y - (p.y - a.y) * d.x);

function intersect(p: V, d: V, q: V, e: V): V | null {
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-9) return null;
  const w = sub(q, p);
  const t = (w.x * e.y - w.y * e.x) / den;
  return add(p, mul(d, t));
}

const project = (p: V, a: V, d: V): V => add(a, mul(d, dot(sub(p, a), d)));

/** Deckung Schnitt/Vereinigung zweier einfacher Polygone über eine Rasterprobe */
export function rasterIou(a: V[], b: V[]): number {
  const pts = [...a, ...b];
  const x0 = Math.min(...pts.map((p) => p.x));
  const x1 = Math.max(...pts.map((p) => p.x));
  const y0 = Math.min(...pts.map((p) => p.y));
  const y1 = Math.max(...pts.map((p) => p.y));
  const step = Math.max(0.2, Math.min(1, Math.sqrt(polygonArea(a)) / 80));
  let inter = 0;
  let uni = 0;
  for (let x = x0 + step / 2; x < x1; x += step)
    for (let y = y0 + step / 2; y < y1; y += step) {
      const p = { x, y };
      const ia = pointInPolygon(p, a);
      const ib = pointInPolygon(p, b);
      if (ia || ib) uni++;
      if (ia && ib) inter++;
    }
  return uni ? inter / uni : 0;
}

/** Kandidat für die Giebel i und j (Kantenindizes, Kante k läuft von P[k] nach P[k+1]) */
function candidate(P: V[], i: number, j: number, o: Required<PolygonLineOptions>): PolylineFootprint | null {
  const n = P.length;
  const edge = (k: number) => [P[((k % n) + n) % n], P[(((k + 1) % n) + n) % n]] as const;
  // Kette A: Kanten i+1 … j−1 (in Polygonrichtung), Kette B: Kanten j+1 … i−1, rückwärts gelesen (gleiche Laufrichtung wie A)
  const A: (readonly [V, V])[] = [];
  for (let k = i + 1; k < j; k++) A.push(edge(k));
  const Bfwd: (readonly [V, V])[] = [];
  for (let k = j + 1; k < i + n; k++) Bfwd.push(edge(k));
  const B = Bfwd.reverse().map(([a, b]) => [b, a] as const);
  if (!A.length || A.length !== B.length) return null;
  const cosMax = Math.cos((o.maxSkewDeg * Math.PI) / 180);
  const mids: { p: V; d: V; w: number }[] = [];
  for (let m = 0; m < A.length; m++) {
    const [a0, a1] = A[m];
    const [b0, b1] = B[m];
    const da = norm(sub(a1, a0));
    const db = norm(sub(b1, b0));
    if (dot(da, db) < cosMax) return null;
    const w = (lineDist(b0, a0, da) + lineDist(b1, a0, da) + lineDist(a0, b0, db) + lineDist(a1, b0, db)) / 4;
    if (w < o.minDepth || w > o.maxDepth) return null;
    const d = norm(add(da, db));
    const p = mul(add(mul(add(a0, a1), 0.5), mul(add(b0, b1), 0.5)), 0.5);
    mids.push({ p, d, w });
  }
  // gleichgerichtete Nachbarschenkel (Knick < 1°) zusammenfassen
  const legs: { p: V; d: V; w: number }[] = [];
  for (const m of mids) {
    const last = legs[legs.length - 1];
    if (last && dot(last.d, m.d) > Math.cos(Math.PI / 180)) {
      last.w = (last.w + m.w) / 2;
      continue;
    }
    legs.push({ ...m });
  }
  const g0 = mul(add(...edge(i)), 0.5);
  const g1 = mul(add(...edge(j)), 0.5);
  const pts: V[] = [project(g0, legs[0].p, legs[0].d)];
  for (let m = 1; m < legs.length; m++) {
    const x = intersect(legs[m - 1].p, legs[m - 1].d, legs[m].p, legs[m].d);
    if (!x) return null;
    pts.push(x);
  }
  pts.push(project(g1, legs[legs.length - 1].p, legs[legs.length - 1].d));
  // Schenkel in Laufrichtung, mindestens 4 m
  for (let m = 0; m + 1 < pts.length; m++) {
    const seg = sub(pts[m + 1], pts[m]);
    if (Math.hypot(seg.x, seg.y) < 4 || dot(seg, legs[m].d) <= 0) return null;
  }
  const widths = legs.map((l) => Math.round(l.w * 100) / 100);
  const width = Math.max(...widths);
  const same = widths.every((w) => Math.abs(w - widths[0]) < 0.05);
  // schräge Giebel (Nutzer 11.12.2026: Trapez, Parallelogramm, Keil): Gehrungswinkel aus der Giebelkante (mitre.ts: Anfang u = v·tan,
  // Ende u = L − v·tan; u längs, v quer nach links)
  const slant = (e: readonly [V, V], c: V, d: V, sign: 1 | -1): number => {
    const nn = { x: -d.y, y: d.x };
    const [a, b] = e;
    const dv = dot(sub(a, c), nn) - dot(sub(b, c), nn);
    if (Math.abs(dv) < 1e-6) return 0;
    const t = (sign * (dot(sub(a, c), d) - dot(sub(b, c), d))) / dv;
    return (Math.atan(t) * 180) / Math.PI;
  };
  const sDeg = slant(edge(i), pts[0], legs[0].d, 1);
  const eDeg = slant(edge(j), pts[pts.length - 1], legs[legs.length - 1].d, -1);
  const gm: { start?: number; end?: number } = {};
  if (Math.abs(sDeg) >= 3 && Math.abs(sDeg) <= GABLE_MITRE_MAX_DEG) gm.start = Math.round(sDeg * 10) / 10;
  if (Math.abs(eDeg) >= 3 && Math.abs(eDeg) <= GABLE_MITRE_MAX_DEG) gm.end = Math.round(eDeg * 10) / 10;
  return { type: 'polyline', points: pts.map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 })), width, alignment: 'center', ...(same ? {} : { widths }), ...(gm.start !== undefined || gm.end !== undefined ? { gableMitre: gm } : {}) };
}

/**
 * Polygon (lokale Koordinaten) → Liniengebäude, oder null, wenn es nicht riegelartig ist (Punkthaus, Vieleck, sehr tief,
 * Sägezahn, Innenhof). Ringe (geschlossene Blockränder) bleiben außen vor – ein einfaches Polygon hat keinen Hof.
 */
export function polygonToLine(poly: V[], opts: PolygonLineOptions = {}): PolygonLineResult | null {
  const o = { ...DEFAULTS, ...opts };
  const P = clean(poly);
  const n = P.length;
  if (n < 4 || n > 40) return null;
  let best = bestLine(P, P, o);
  // gekappte Spitze (Nutzer 17.12.2026): kurze Kante zwischen zwei konvexen Ecken – die Nachbarkanten bis zum Schnitt verlängert ergeben
  // einen Riegel mit Knick, dessen Außenecke dort liegt; der Riegel trägt die Kappung (cornerCut.ts)
  if (!best || best.iou < 0.985)
    for (let k = 0; k < n; k++) {
      const a = P[(k - 1 + n) % n]!, b = P[k]!, c = P[(k + 1) % n]!, d = P[(k + 2) % n]!;
      const len = dist(b, c);
      if (len < 1 || len > 15) continue;
      const turn = (p: V, q: V, r: V) => (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x);
      if (turn(a, b, c) <= 0 || turn(b, c, d) <= 0) continue;
      const X = intersect(b, norm(sub(b, a)), c, norm(sub(c, d)));
      if (!X || dot(sub(X, b), sub(b, a)) <= 0 || dot(sub(X, c), sub(c, d)) <= 0) continue;
      const P2 = P.flatMap((p, j) => (j === k ? [X] : j === (k + 1) % n ? [] : [p]));
      const r = bestLine(P2, P2, o, 0.9);
      if (!r) continue;
      const fp = r.footprint;
      for (let i = 1; i + 1 < fp.points.length; i++) {
        // nur spitze Knicke (Spitze < 90°, Nutzer 17.12.2026: „wenn der Winkel zu spitz wird“)
        const u1 = norm(sub(fp.points[i]!, fp.points[i - 1]!)), u2 = norm(sub(fp.points[i + 1]!, fp.points[i]!));
        if (dot(u1, u2) > Math.cos((90.5 * Math.PI) / 180)) continue;
        const cp = cutPlanes(fp, [{ at: i, len }])[0];
        if (!cp || dist(cp.o, X) > 0.6) continue;
        const cut: PolylineFootprint = { ...fp, cuts: [{ at: i, len: Math.round(len * 100) / 100 }] };
        const iou = rasterIou(P, lineOutline(cut));
        if (iou >= o.minIou && (!best || iou > best.iou + 0.005)) best = { footprint: cut, iou, ratio: r.ratio };
      }
    }
  return best && best.iou >= o.minIou ? { footprint: best.footprint, iou: best.iou } : null;
}

/** bestes Giebelpaar eines bereinigten Polygons (Deckung gegen `ref`) */
function bestLine(P: V[], ref: V[], o: Required<PolygonLineOptions>, minIou = 0): (PolygonLineResult & { ratio: number }) | null {
  const n = P.length;
  let best: (PolygonLineResult & { ratio: number }) | null = null;
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const fp = candidate(P, i, j, o);
      if (!fp) continue;
      const out = lineOutline(fp);
      if (out.length < 4) continue;
      const iou = rasterIou(ref, out);
      // bei gleicher Deckung die längere Achse (ein 12 × 23 m großes Rechteck ist ein 23 m langer Riegel, nicht ein 12 m langer,
      // 23 m tiefer)
      const len = fp.points.reduce((sum, p, k) => (k ? sum + dist(fp.points[k - 1]!, p) : 0), 0);
      const ratio = len / Math.max(1, fp.width);
      if (!best || iou > best.iou + 0.005 || (Math.abs(iou - best.iou) <= 0.005 && ratio > best.ratio + 1e-6)) best = { footprint: fp, iou, ratio };
    }
  return best && best.iou >= minIou ? best : null;
}
