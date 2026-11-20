// Schenkel eines Liniengebäudes umformen (Nutzer 20.11.2026): Am U erklärt – den Seitenschenkel an seiner Fassade
// nach außen ziehen, dann wird der Mittelschenkel länger und der Seitenschenkel rutscht mit, ohne seine Tiefe oder
// Länge zu ändern. Allgemein: ein Segment der Bezugslinie wandert parallel, seine Endpunkte gleiten auf den Linien der
// Nachbarsegmente. Eine Giebelfassade an einem freien Ende verlängert bzw. kürzt den Schenkel in Achsrichtung.
// Alle Punkte in einem gemeinsamen Koordinatensystem (die Ansicht rechnet in Weltkoordinaten).
import type { Alignment, Point2 } from '../types';

/** Fassade → Schenkel: Segment `seg` der Bezugslinie; `end` gesetzt = Giebel am freien Ende (0 = Anfang, 1 = Ende) */
export interface LegRef {
  seg: number;
  end?: 0 | 1;
}

const sub = (a: Point2, b: Point2) => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: Point2, b: Point2) => a.x * b.x + a.y * b.y;
const cross = (a: Point2, b: Point2) => a.x * b.y - a.y * b.x;
const len = (a: Point2) => Math.hypot(a.x, a.y);
const unit = (a: Point2) => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l };
};

export const isClosedLine = (p: Point2[]) => p.length > 3 && Math.hypot(p[0].x - p[p.length - 1].x, p[0].y - p[p.length - 1].y) < 0.05;

/** Abstand der beiden Längsfassaden von der Bezugslinie (Linksnormale positiv) je nach Ausrichtung */
function faceOffsets(w: number, alignment: Alignment): [number, number] {
  return alignment === 'left' ? [0, -w] : alignment === 'right' ? [w, 0] : [w / 2, -w / 2];
}

/**
 * Zu welchem Schenkel gehört die Fassade a→b mit Außennormale n? Längsfassade (parallel zum Segment, im Abstand der
 * halben Tiefe) oder Giebel an einem freien Ende; sonst null (z. B. Fassaden eines bereits abgelösten Abschnitts).
 */
export function legOfFace(points: Point2[], depths: number | readonly number[], alignment: Alignment, face: { a: Point2; b: Point2; n: Point2 }): LegRef | null {
  const ring = isClosedLine(points);
  const base = ring ? points.slice(0, -1) : points;
  const nSeg = ring ? base.length : base.length - 1;
  const e = unit(sub(face.b, face.a));
  const M = { x: (face.a.x + face.b.x) / 2, y: (face.a.y + face.b.y) / 2 };
  const tol = 0.15;
  let best: { ref: LegRef; score: number } | null = null;
  for (let j = 0; j < nSeg; j++) {
    const A = base[j];
    const B = base[(j + 1) % base.length];
    const L = len(sub(B, A));
    if (L < 1e-6) continue;
    const d = unit(sub(B, A));
    const nl = { x: -d.y, y: d.x };
    const w = typeof depths === 'number' ? depths : depths[j] ?? depths[0] ?? 0;
    const s = dot(sub(M, A), nl);
    const t = dot(sub(M, A), d);
    if (Math.abs(cross(e, d)) < 0.02) {
      // Längsfassade: auf einer der beiden Fassadenlinien, Außennormale zeigt von der Bezugslinie weg
      const [hi, lo] = faceOffsets(w, alignment);
      const reach = Math.max(w, 1);
      if (t < -reach || t > L + reach) continue;
      for (const [off, sign] of [
        [hi, 1],
        [lo, -1],
      ] as const) {
        if (Math.abs(s - off) > tol || dot(face.n, nl) * sign < 0.9) continue;
        // bei kollinearen Segmenten gewinnt das, in dessen Spanne die Fassadenmitte liegt
        const score = t < 0 ? -t : t > L ? t - L : 0;
        if (!best || score < best.score) best = { ref: { seg: j }, score };
      }
    } else if (!ring && Math.abs(dot(e, d)) < 0.02) {
      // Giebel an einem freien Ende (Fassadenmitte zwischen den beiden Längsfassaden)
      const [hi, lo] = faceOffsets(w, alignment);
      if (s < lo - tol || s > hi + tol) continue;
      if (j === 0 && Math.abs(t) < tol && dot(face.n, d) < -0.9) return { seg: 0, end: 0 };
      if (j === nSeg - 1 && Math.abs(t - L) < tol && dot(face.n, d) > 0.9) return { seg: j, end: 1 };
    }
  }
  return best?.ref ?? null;
}

/** Schnittpunkt der Geraden p + s·u und q + r·v (null bei fast parallelen Geraden) */
function intersect(p: Point2, u: Point2, q: Point2, v: Point2): Point2 | null {
  const den = cross(u, v);
  if (Math.abs(den) < 0.1) return null; // < ~6° – Endpunkt dann einfach mitverschieben
  const s = cross(sub(q, p), v) / den;
  return { x: p.x + u.x * s, y: p.y + u.y * s };
}

/** kürzester erlaubter Nachbarschenkel (m) */
export const MIN_LEG = 1;

/**
 * Segment `seg` um `dist` Meter in Richtung `dir` (Einheitsvektor, meist die Fassadennormale) parallel verschieben.
 * Die Endpunkte gleiten auf den Nachbarsegmenten, die dadurch länger oder kürzer werden; der Schenkel selbst behält
 * Richtung und Tiefe. null, wenn ein Nachbarschenkel kürzer als MIN_LEG würde oder umklappt.
 */
export function moveLeg(points: Point2[], seg: number, dir: Point2, dist: number): Point2[] | null {
  const ring = isClosedLine(points);
  const base = ring ? points.slice(0, -1) : points.slice();
  const n = base.length;
  const nSeg = ring ? n : n - 1;
  if (seg < 0 || seg >= nSeg) return null;
  const ia = seg;
  const ib = (seg + 1) % n;
  const A = base[ia];
  const B = base[ib];
  const d = unit(sub(B, A));
  const shift = { x: dir.x * dist, y: dir.y * dist };
  const A1 = { x: A.x + shift.x, y: A.y + shift.y };
  const B1 = { x: B.x + shift.x, y: B.y + shift.y };
  const ip = ring ? (ia - 1 + n) % n : ia - 1;
  const inx = ring ? (ib + 1) % n : ib + 1;
  const out = base.map((p) => ({ ...p }));
  // Endpunkt A gleitet auf der Linie (Vorgänger → A), B auf (B → Nachfolger)
  const prev = ip >= 0 && !(ring && n < 3) ? base[ip] : undefined;
  const next = inx < n && !(ring && n < 3) ? base[inx] : undefined;
  out[ia] = prev ? intersect(A1, d, prev, unit(sub(A, prev))) ?? A1 : A1;
  out[ib] = next ? intersect(B1, d, next, unit(sub(next, B))) ?? B1 : B1;
  // Nachbarschenkel dürfen nicht verschwinden oder umklappen
  for (const [from, to, newFrom, newTo] of [
    prev ? [prev, A, prev, out[ia]] : null,
    next ? [B, next, out[ib], next] : null,
  ].filter(Boolean) as [Point2, Point2, Point2, Point2][]) {
    const o = sub(to, from);
    const nw = sub(newTo, newFrom);
    if (len(nw) < MIN_LEG || dot(o, nw) <= 0) return null;
  }
  if (len(sub(out[ib], out[ia])) < MIN_LEG) return null;
  if (ring) out.push({ ...out[0] });
  return out;
}

/** Schenkel am freien Ende (`end` 0 = Anfang, 1 = Ende) in Achsrichtung um `dist` Meter verlängern (negativ: kürzen) */
export function extendLeg(points: Point2[], end: 0 | 1, dist: number): Point2[] | null {
  if (points.length < 2 || isClosedLine(points)) return null;
  const out = points.map((p) => ({ ...p }));
  const i = end === 0 ? 0 : out.length - 1;
  const j = end === 0 ? 1 : out.length - 2;
  const d = unit(sub(out[i], out[j])); // nach außen
  const L = len(sub(out[i], out[j])) + dist;
  if (L < 2) return null;
  out[i] = { x: out[j].x + d.x * L, y: out[j].y + d.y * L };
  return out;
}

/** Längen der Segmente (für die Anzeige beim Ziehen) */
export function segmentLengths(points: Point2[]): number[] {
  return points.slice(1).map((p, i) => len(sub(p, points[i])));
}
