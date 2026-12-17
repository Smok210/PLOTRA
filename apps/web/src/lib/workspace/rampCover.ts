// Überbaute Rampe der Tiefgarage (Nutzer 13.12.2026: „Liegt eine Rampe unter dem Gebäude, kann sie ab einer entsprechenden Länge bzw.
// lichten Höhe auch gedeckelt sein, was sich im EG-Grundriss entsprechend abbilden sollte“).
//
// Planungswerte (Recherche 13.12.2026):
// - lichte Höhe mindestens 2,00 m (M-GarVO 2022 § 6, „auch unter Unterzügen, Lüftungsleitungen“); geplant wird 2,10 m – die übliche
//   Durchfahrtshöhe mit 10 cm Reserve (Eger, Handbuch Garagenplanung). Barrierefreie Wege 2,20 m, Rampen an Kuppe und Wanne
//   empfohlen 2,30 m (bauforumstahl) – die Decke beginnt erst hinter der Kuppe, dort gilt 2,10 m.
// - Neigung höchstens 15 % (M-GarVO § 4 Abs. 1); die Rampe des Generators hat 1:7 ≈ 14,3 % (RAMP_SLOPE).
// - Kuppe ab 8 % Neigungswechsel abgeflacht: halbe Neigung über 1,50 m (EAR 05, Bild 4.5-6).
// - vor der Rampe 3 m Aufstellfläche ≤ 5 % (M-GarVO § 4 Abs. 2) – außerhalb der Garage, nicht Teil der Rampe hier.
// - Decke über der Rampe: Rohdecke, Dämmung und EG-Fußboden zusammen 0,45 m; EG-Fußboden 0,30 m über Gelände am Portal.
//
// Die Fahrbahn muss unter der Deckenunterkante um Δh = lichte Höhe + Decke − EG über Gelände abgesenkt sein (2,10 + 0,45 − 0,30 = 2,25 m).
// Bei 1:7 mit abgeflachter Kuppe ist das 1,50 + (2,25 − 1,50 · s/2) / s ≈ 16,5 m hinter dem Portal erreicht: bis dahin bleibt die Rampe
// offen (keine EG-Decke, Rampenöffnung), dahinter darf das Gebäude sie überdecken.
import { RAMP_SLOPE } from '@plotra/engine/garage';
import type { P, Ring } from './floorPlan';

export const RAMP_CLEAR_HEIGHT_M = 2.1;
export const RAMP_SLAB_M = 0.45;
export const GROUND_FLOOR_ABOVE_GRADE_M = 0.3;
export const RAMP_CREST_M = 1.5;

/** Abstand vom Portal (m), ab dem die EG-Decke über der Rampe beginnen darf; `slope` = Neigung als Verhältnis (1:7 → 1/7) */
export function rampCoverFrom(slope = 1 / RAMP_SLOPE): number {
  const drop = RAMP_CLEAR_HEIGHT_M + RAMP_SLAB_M - GROUND_FLOOR_ABOVE_GRADE_M;
  const crestDrop = RAMP_CREST_M * (slope / 2);
  return RAMP_CREST_M + Math.max(0, drop - crestDrop) / slope;
}

/**
 * Rampe (Punkte 0–1 Portal auf Geländehöhe, 2–3 Mündung im UG) geteilt in den offenen Teil bis zum Deckenbeginn und den überbaubaren
 * Teil dahinter (null, wenn die Rampe kürzer ist); `cut` = Linie des Deckenbeginns
 */
export function rampSections(ramp: Ring, slope = 1 / RAMP_SLOPE, from = rampCoverFrom(slope)): { open: Ring; covered: Ring | null; cut: [P, P] | null } {
  if (ramp.length !== 4) return { open: ramp, covered: null, cut: null };
  const [r0, r1, r2, r3] = ramp as [P, P, P, P];
  const m0: P = [(r0[0] + r1[0]) / 2, (r0[1] + r1[1]) / 2];
  const m1: P = [(r2[0] + r3[0]) / 2, (r2[1] + r3[1]) / 2];
  const L = Math.hypot(m1[0] - m0[0], m1[1] - m0[1]);
  const x = from;
  if (!(L > x + 0.1)) return { open: ramp, covered: null, cut: null };
  if (x <= 0) return { open: [r0, r1, r1, r0], covered: ramp, cut: [r0, r1] };
  const k = x / L;
  const lerp = (a: P, b: P): P => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  const c1 = lerp(r1, r2), c0 = lerp(r0, r3);
  return { open: [r0, r1, c1, c0], covered: [c0, c1, r2, r3], cut: [c0, c1] };
}

/** Länge der Mittellinie eines Rampenbogens (Ring aus rampBent: Seite 0 hin, Seite 1 zurück) */
export function bendLength(bend: Ring): number {
  const n = bend.length / 2;
  let L = 0;
  for (let k = 0; k + 1 < n; k++) {
    const m0: P = [(bend[k]![0] + bend[bend.length - 1 - k]![0]) / 2, (bend[k]![1] + bend[bend.length - 1 - k]![1]) / 2];
    const m1: P = [(bend[k + 1]![0] + bend[bend.length - 2 - k]![0]) / 2, (bend[k + 1]![1] + bend[bend.length - 2 - k]![1]) / 2];
    L += Math.hypot(m1[0] - m0[0], m1[1] - m0[1]);
  }
  return L;
}

/**
 * offene und überbaubare Teile einer Rampe mit oder ohne Bogen: die Decke beginnt rampCoverFrom() längs der Mittellinie hinter der
 * Einfahrt – bei einer gebogenen Rampe zuerst durch den Bogen (bleibt offen; liegt der Deckenbeginn schon im Bogen, ab dem geraden Stück)
 */
export function rampPartSections(part: { ramp: Ring; bend: Ring | null }, slope = 1 / RAMP_SLOPE): { open: Ring[]; covered: Ring | null; cut: [P, P] | null } {
  if (!part.bend) { const s = rampSections(part.ramp, slope); return { open: [s.open], covered: s.covered, cut: s.cut }; }
  const from = rampCoverFrom(slope);
  // Bogen unten (gerades Stück an der Wand, dann der Bogen): der Deckenbeginn liegt im Bogenring – offen nur bis dorthin
  if (bendLength(part.bend) > from + 0.1) {
    const b = bendUntil(part.bend, from);
    return { open: [b.open], covered: part.ramp, cut: b.cut };
  }
  const s = rampSections(part.ramp, slope, Math.max(0, from - bendLength(part.bend)));
  return { open: [part.bend, ...(s.open[1] === s.open[2] ? [] : [s.open])], covered: s.covered, cut: s.cut };
}

/** Bogenring bis `at` m längs der Mittellinie (offener Teil) und die Schnittlinie dort */
export function bendUntil(bend: Ring, at: number): { open: Ring; cut: [P, P] } {
  const n = bend.length / 2;
  const s0: P[] = [bend[0]!], s1: P[] = [bend[bend.length - 1]!];
  const mid = (k: number): P => [(bend[k]![0] + bend[bend.length - 1 - k]![0]) / 2, (bend[k]![1] + bend[bend.length - 1 - k]![1]) / 2];
  let acc = 0;
  for (let k = 0; k + 1 < n; k++) {
    const L = Math.hypot(mid(k + 1)[0] - mid(k)[0], mid(k + 1)[1] - mid(k)[1]);
    if (acc + L >= at) {
      const f = L > 0 ? (at - acc) / L : 0;
      const lp = (p: P, q: P): P => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
      const c0 = lp(bend[k]!, bend[k + 1]!), c1 = lp(bend[bend.length - 1 - k]!, bend[bend.length - 2 - k]!);
      s0.push(c0);
      s1.push(c1);
      return { open: [...s0, ...s1.reverse()], cut: [c0, c1] };
    }
    acc += L;
    s0.push(bend[k + 1]!);
    s1.push(bend[bend.length - 2 - k]!);
  }
  return { open: bend, cut: [bend[n - 1]!, bend[n]!] };
}

/** Querstriche eines Rampenbogens je `step` m Mittellinie (Gefälle wie beim geraden Stück) */
export function bendTicks(bend: Ring, step = 1): [P, P][] {
  const n = bend.length / 2;
  const pairs: [P, P][] = [];
  for (let k = 0; k < n; k++) pairs.push([bend[k]!, bend[bend.length - 1 - k]!]);
  const mid = (s: [P, P]): P => [(s[0][0] + s[1][0]) / 2, (s[0][1] + s[1][1]) / 2];
  const out: [P, P][] = [];
  let acc = 0, next = step;
  for (let k = 0; k + 1 < pairs.length; k++) {
    const a = pairs[k]!, b = pairs[k + 1]!;
    const L = Math.hypot(mid(b)[0] - mid(a)[0], mid(b)[1] - mid(a)[1]);
    while (L > 0 && next <= acc + L) {
      const f = (next - acc) / L;
      const lp = (p: P, q: P): P => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
      out.push([lp(a[0], b[0]), lp(a[1], b[1])]);
      next += step;
    }
    acc += L;
  }
  return out;
}

/** ab dieser Breite (m) ist eine Rampe zweispurig: zwei Fahrbahnen von je 2,50–2,75 m (GarVO) */
export const RAMP_TWO_LANE_M = 5;

/**
 * Umriss einer Rampe mit Bogen als ein Ring (Nutzer 13.12.2026: „Rampe … mit Querlinien“): Bogen und gerades Stück stoßen an der
 * Einfahrtskante des geraden Stücks aneinander (bend[n−1] = ramp[0], bend[n] = ramp[1]); gezeichnet ohne die Stoßkante.
 */
export function rampOutline<T extends readonly [number, number]>(ramp: readonly T[], bend: readonly T[] | null): T[] {
  if (!bend || bend.length < 4 || bend.length % 2 || ramp.length !== 4) return [...ramp];
  const n = bend.length / 2;
  const near = (a: T, b: T) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05 * Math.max(1, Math.hypot(ramp[1]![0] - ramp[0]![0], ramp[1]![1] - ramp[0]![1]));
  if (!near(bend[n - 1]!, ramp[0]!) || !near(bend[n]!, ramp[1]!)) return [...ramp];
  return [...bend.slice(0, n), ramp[3]!, ramp[2]!, ...bend.slice(n)];
}

/**
 * Markierung einer Rampe (Nutzer 13.12.2026: „Querlinien auf der Rampe löschen … je nach Breite, ob ein- oder zweispurig, mit Mittellinie
 * und Richtungspfeilen zeichnen“): Mittellinie über Bogen und gerades Stück; zweispurig gestrichelt als Spurtrennung mit je einem Pfeil
 * je Spur (Rechtsverkehr: hinab rechts, hinauf links), einspurig als Achse mit einem Pfeil in beide Richtungen.
 */
export function rampLaneMarks(part: { ramp: Ring; bend: Ring | null }): { centre: P[]; twoLane: boolean; arrows: { shaft: P[]; head: P[] }[] } {
  const r = part.ramp;
  if (r.length !== 4) return { centre: [], twoLane: false, arrows: [] };
  const mid = (a: P, b: P): P => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const pts: P[] = [];
  if (part.bend) {
    const n = part.bend.length / 2;
    for (let k = 0; k < n; k++) pts.push(mid(part.bend[k]!, part.bend[part.bend.length - 1 - k]!));
  } else pts.push(mid(r[0]!, r[1]!));
  pts.push(mid(r[2]!, r[3]!));
  const w = Math.hypot(r[1]![0] - r[0]![0], r[1]![1] - r[0]![1]);
  const cum = [0];
  for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1]! + Math.hypot(pts[k]![0] - pts[k - 1]![0], pts[k]![1] - pts[k - 1]![1]));
  const L = cum.at(-1)!;
  // Punkt, Richtung und Normale (links der Fahrt hinab) bei s
  const at = (s: number): { p: P; t: P; n: P } => {
    const x = Math.max(0, Math.min(L, s));
    let k = 1;
    while (k < pts.length - 1 && cum[k]! < x) k++;
    const a = pts[k - 1]!, b = pts[k]!, l = cum[k]! - cum[k - 1]! || 1;
    const f = (x - cum[k - 1]!) / l;
    const t: P = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], t, n: [-t[1], t[0]] };
  };
  const off = (s: number, o: number): P => { const q = at(s); return [q.p[0] + q.n[0] * o, q.p[1] + q.n[1] * o]; };
  const headAt = (s: number, o: number, dir: 1 | -1): P[] => {
    const q = at(s), tip = off(s, o), t: P = [q.t[0] * dir, q.t[1] * dir];
    // wie die Pfeile der Fahrgassen (garageMarks.ts): Kopf 0,45 m lang, 0,36 m breit
    return [tip, [tip[0] - t[0] * 0.45 + q.n[0] * 0.18, tip[1] - t[1] * 0.45 + q.n[1] * 0.18], [tip[0] - t[0] * 0.45 - q.n[0] * 0.18, tip[1] - t[1] * 0.45 - q.n[1] * 0.18]];
  };
  const shaft = (s0: number, s1: number, o: number): P[] => Array.from({ length: 7 }, (_, i) => off(s0 + ((s1 - s0) * i) / 6, o));
  const twoLane = w >= RAMP_TWO_LANE_M;
  // Pfeillänge wie in den Fahrgassen (1,8 m)
  const A = Math.min(1.8, L * 0.3);
  const arrows: { shaft: P[]; head: P[] }[] = [];
  if (twoLane) {
    // Rechtsverkehr: hinab auf der rechten Spur (Normale zeigt nach links), hinauf auf der linken
    const s1 = L * 0.35, s2 = L * 0.65;
    arrows.push({ shaft: shaft(s1 - A / 2, s1 + A / 2 - 0.45, -w / 4), head: headAt(s1 + A / 2, -w / 4, 1) });
    arrows.push({ shaft: shaft(s2 + A / 2, s2 - A / 2 + 0.45, w / 4), head: headAt(s2 - A / 2, w / 4, -1) });
  } else {
    const s = L / 2;
    arrows.push({ shaft: shaft(s - A / 2 + 0.45, s + A / 2 - 0.45, 0), head: headAt(s + A / 2, 0, 1) });
    arrows.push({ shaft: [], head: headAt(s - A / 2, 0, -1) });
  }
  return { centre: pts, twoLane, arrows };
}

/**
 * Rampe parallel zur nächsten Außenwand eines Hauses drehen (Nutzer 16.12.2026: „Die Rampe verschneidet sich mit der Wand, da sie nicht
 * parallel zur oberen Außenwand eingedreht wurde“). Die Garage steht oft um Bruchteile eines Grades schräg zum Haus; die Rampe folgt
 * der Garage. Weicht ihre Achse um weniger als `maxDeg` von einer Hauskante ab, die höchstens `reach` m entfernt ist, dreht sie um die
 * Mitte ihrer Längsseite an dieser Kante – die Seite bleibt bündig, die Enden wandern um wenige Zentimeter. Bogen dreht mit.
 */
export function alignRampPart<T extends { ramp: Ring; bend: Ring | null }>(part: T, houses: readonly Ring[], maxDeg = 5, reach = 3): T {
  const r = part.ramp;
  if (r.length !== 4 || !houses.length) return part;
  const mid = (a: P, b: P): P => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const ax = Math.atan2(mid(r[2]!, r[3]!)[1] - mid(r[0]!, r[1]!)[1], mid(r[2]!, r[3]!)[0] - mid(r[0]!, r[1]!)[0]);
  const segDist = (q: P, a: P, b: P) => {
    const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey || 1;
    const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * ex + (q[1] - a[1]) * ey) / l2));
    return Math.hypot(q[0] - a[0] - ex * t, q[1] - a[1] - ey * t);
  };
  // Längsseiten 1→2 und 3→0
  const sides: [P, P][] = [[r[1]!, r[2]!], [r[3]!, r[0]!]];
  let best: { off: number; pivot: P; d: number } | null = null;
  for (const h of houses) for (let i = 0; i < h.length; i++) {
    const a = h[i]!, b = h[(i + 1) % h.length]!;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 3) continue;
    const rel = Math.atan2(b[1] - a[1], b[0] - a[0]) - ax;
    const off = rel - Math.round(rel / (Math.PI / 2)) * (Math.PI / 2);
    if (Math.abs(off) < 1e-5 || Math.abs(off) > (maxDeg * Math.PI) / 180) continue;
    for (const [p, q] of sides) {
      const m = mid(p, q);
      // Kante liegt neben der Seite (Mitte der Seite projiziert auf die Kante)
      const ex = b[0] - a[0], ey = b[1] - a[1], t = ((m[0] - a[0]) * ex + (m[1] - a[1]) * ey) / (L * L);
      if (t < -0.25 || t > 1.25) continue;
      const d = Math.min(segDist(p, a, b), segDist(q, a, b), segDist(m, a, b));
      if (d <= reach && (!best || d < best.d)) best = { off, pivot: m, d };
    }
  }
  if (!best) return part;
  const c = Math.cos(best.off), s = Math.sin(best.off), [px, py] = best.pivot;
  const rot = (q: P): P => [px + (q[0] - px) * c - (q[1] - py) * s, py + (q[0] - px) * s + (q[1] - py) * c];
  return { ...part, ramp: r.map(rot), bend: part.bend ? part.bend.map(rot) : null };
}
