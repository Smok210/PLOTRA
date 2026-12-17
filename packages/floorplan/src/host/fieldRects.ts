/**
 * Felder einer Teilung als Rechtecke (Prüfung 17.12.2026, Dresden Leipziger Straße): „Wohnung teilen“ im Grundriss-Editor schrieb
 * Teilstücke eines L-Felds als ein Vieleck (5 Ecken mit einem Punkt auf der Kante, 6 Ecken als L). Das Grundgerüst erwartet je Stück
 * ein Rechteck; mit dem Vieleck fand es keins („Kein Grundgerüst trägt die Teilung“). Hier werden solche Stücke beim Einlesen
 * zerlegt: Punkte auf einer Kante entfallen, rechtwinklige Vielecke werden an der einspringenden Ecke in Rechtecke geteilt.
 * Nicht rechtwinklige Vielecke (Keile an schiefen Ecken) bleiben unverändert.
 */
type P = { x: number; y: number };

const EPS_ANG = 0.035; // ≈ 2°
const EPS_LEN = 0.02; // m

function area2(r: readonly P[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s;
}

/** doppelte Punkte und Punkte auf einer geraden Kante entfernen */
export function simplifyRing(r: readonly P[]): P[] {
  let pts = r.filter((p, i) => { const q = r[(i + 1) % r.length]!; return Math.hypot(p.x - q.x, p.y - q.y) > EPS_LEN; });
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length]!, b = pts[i]!, c = pts[(i + 1) % pts.length]!;
      const u = { x: b.x - a.x, y: b.y - a.y }, v = { x: c.x - b.x, y: c.y - b.y };
      const lu = Math.hypot(u.x, u.y), lv = Math.hypot(v.x, v.y);
      if (Math.abs((u.x * v.y - u.y * v.x) / (lu * lv)) < EPS_ANG && u.x * v.x + u.y * v.y > 0) {
        pts = pts.filter((_, j) => j !== i);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

/** alle Winkel rechtwinklig? */
function rectilinear(r: readonly P[]): boolean {
  for (let i = 0; i < r.length; i++) {
    const a = r[(i - 1 + r.length) % r.length]!, b = r[i]!, c = r[(i + 1) % r.length]!;
    const u = { x: b.x - a.x, y: b.y - a.y }, v = { x: c.x - b.x, y: c.y - b.y };
    if (Math.abs((u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y))) > EPS_ANG) return false;
  }
  return true;
}

/** Schnitt des Strahls p + t·d (t > 0) mit der Strecke a–b: t und Parameter s auf a–b */
function rayHit(p: P, d: P, a: P, b: P): { t: number; s: number } | null {
  const e = { x: b.x - a.x, y: b.y - a.y };
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-12) return null;
  const w = { x: a.x - p.x, y: a.y - p.y };
  const t = (w.x * e.y - w.y * e.x) / den;
  const s = (w.x * d.y - w.y * d.x) / den;
  return t > EPS_LEN && s > -1e-9 && s < 1 + 1e-9 ? { t, s } : null;
}

/** rechtwinkliges Vieleck an einer einspringenden Ecke teilen (Verlängerung der ankommenden Kante), rekursiv bis Rechtecke */
function splitRectilinear(r0: readonly P[], depth = 0): P[][] {
  const r = simplifyRing(r0);
  if (r.length <= 4 || depth > 12) return [r];
  const ccw = area2(r) > 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[(i - 1 + r.length) % r.length]!, b = r[i]!, c = r[(i + 1) % r.length]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const reflex = ccw ? cross < 0 : cross > 0;
    if (!reflex) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    let best: { t: number; j: number; q: P } | null = null;
    for (let j = 0; j < r.length; j++) {
      if (j === i || (j + 1) % r.length === i) continue;
      const h = rayHit(b, d, r[j]!, r[(j + 1) % r.length]!);
      if (h && (!best || h.t < best.t)) best = { t: h.t, j, q: { x: b.x + d.x * h.t, y: b.y + d.y * h.t } };
    }
    if (!best) continue;
    // Ring an i (b) und am Schnittpunkt q auf Kante j teilen
    const n = r.length;
    const A: P[] = [b];
    for (let k = (i + 1) % n; ; k = (k + 1) % n) { A.push(r[k]!); if (k === best.j) break; }
    A.push(best.q);
    const B: P[] = [best.q];
    for (let k = (best.j + 1) % n; ; k = (k + 1) % n) { B.push(r[k]!); if (k === i) break; }
    return [...splitRectilinear(A, depth + 1), ...splitRectilinear(B, depth + 1)];
  }
  return [r];
}

/** ein Stück eines Felds als Rechtecke (unverändert, wenn es schon eins ist oder nicht rechtwinklig) */
export function fieldPieceRects(r: readonly P[]): P[][] {
  if (r.length <= 4) return [r as P[]];
  const s = simplifyRing(r);
  if (s.length <= 4) return [s];
  if (!rectilinear(s)) return [r as P[]];
  return splitRectilinear(s).filter((q) => Math.abs(area2(q)) > 0.02);
}

/** Teilung mit zerlegten Feldstücken; dieselbe Teilung zurück, wenn nichts zu tun ist */
export function teilungWithRectFields<T extends { fields: { rects: P[][] }[] }>(t: T): T {
  if (!t.fields.some((f) => f.rects.some((r) => r.length > 4))) return t;
  return { ...t, fields: t.fields.map((f) => (f.rects.some((r) => r.length > 4) ? { ...f, rects: f.rects.flatMap(fieldPieceRects) } : f)) };
}
