/**
 * Wandknoten sauber verschneiden (Nutzer 24.11.2026: „Die Wand wird über den Wandknoten hinaus gezeichnet, was für ein unsauberes
 * Knotenbild sorgt. Die Wand sollte exakt am Knoten enden und die Wände sich miteinander verschneiden“; Dok. 82).
 *
 * Die Wandstücke der Zeichnung (aus dem Bauteilmodell bzw. aus `drawing`) enden rechteckig und werden am Anschluss pauschal
 * verlängert; an schiefen Knoten und bei verschiedenen Stärken (Außenwand im Modell 0,40, Schale 0,25) ragen sie darüber hinaus.
 * Hier entsteht je Knoten aus den Wandachsen des Plans (`walls`, nach Dok. 82 auf die Knoten gesetzt) die Fuge als Gehrung:
 * - Knoten: Punkt, an dem mindestens zwei tragende Wände enden, oder an dem eine Wand auf der Achse einer durchlaufenden endet,
 * - Arme: je Wand ab dem Knoten ihre Richtung und halbe Stärke (durchlaufende Wand: zwei Arme),
 * - Fugenfläche: Schnittpunkte der Flächen benachbarter Arme,
 * - erlaubt im Umkreis: Fugenfläche und die Bänder der Arme. Alles andere eines Wandstücks im Umkreis entfällt; Fugenfläche und
 *   Bandstücke bis zur nächsten Öffnung werden gefüllt, damit der Knoten geschlossen ist.
 */
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import type { PtM } from './floorPlanDto';

type Wall = { a: PtM; b: PtM; thicknessM: number; kind: string };
type Arm = { u: PtM; h: number };
export interface WallNode {
  p: PtM;
  /** Umkreis, in dem Wandstücke beschnitten werden */
  zone: PtM[];
  /** Fläche im Umkreis, die keine Wand belegen darf (Umkreis ohne Fuge und Arme) */
  forbidden: MultiPolygon;
  /** Flächen, die gefüllt werden: Fuge und Armstücke bis zur nächsten Öffnung */
  fills: PtM[][];
}

const HEAVY: ReadonlySet<string> = new Set(['outer', 'core', 'party', 'gallery', 'shaft']);
/** Umkreis eines Knotens (m) */
const ZONE_M = 0.6;
/** gleicher Punkt (m) */
const SAME_M = 0.003;
/** Schachtwand: gezeichnet in der Stärke der Kernwand */
const SHAFT_HALF_M = 0.125;

const sub = (a: PtM, b: PtM): PtM => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: PtM, b: PtM, s = 1): PtM => ({ x: a.x + b.x * s, y: a.y + b.y * s });
const dot = (a: PtM, b: PtM): number => a.x * b.x + a.y * b.y;
const len = (a: PtM): number => Math.hypot(a.x, a.y);
const halfOf = (w: Wall): number => (w.kind === 'shaft' ? SHAFT_HALF_M : w.thicknessM / 2);
const toPoly = (r: readonly PtM[]): Polygon => [[...r.map((p) => [p.x, p.y] as [number, number]), [r[0]!.x, r[0]!.y]]];

function lineX(p: PtM, d: PtM, q: PtM, e: PtM): PtM | null {
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den;
  return add(p, d, t);
}

/** Knoten der tragenden Wände eines Plans */
export function wallNodes(walls: readonly Wall[], openings: readonly { a: PtM; b: PtM }[] = []): WallNode[] {
  const heavy = walls.filter((w) => HEAVY.has(w.kind) && len(sub(w.b, w.a)) > 0.05);
  // Knotenpunkte mit ihren Armen
  const pts: { p: PtM; arms: Arm[] }[] = [];
  const at = (p: PtM) => {
    let n = pts.find((x) => len(sub(x.p, p)) <= SAME_M);
    if (!n) pts.push((n = { p, arms: [] }));
    return n;
  };
  const addArm = (n: { arms: Arm[] }, u: PtM, h: number) => {
    if (!n.arms.some((a) => dot(a.u, u) > 0.9999 && Math.abs(a.h - h) < 1e-6)) n.arms.push({ u, h });
  };
  for (const w of heavy) {
    const L = len(sub(w.b, w.a));
    const e = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
    for (const [p, u] of [[w.a, e], [w.b, { x: -e.x, y: -e.y }]] as const) {
      // Ende auf der Achse einer durchlaufenden Wand (T-Stoß): deren beide Richtungen als Arme
      const through = heavy.find((o) => {
        if (o === w) return false;
        const ol = len(sub(o.b, o.a));
        const oe = { x: (o.b.x - o.a.x) / ol, y: (o.b.y - o.a.y) / ol };
        const t = dot(sub(p, o.a), oe);
        return t > SAME_M && t < ol - SAME_M && Math.abs((p.x - o.a.x) * oe.y - (p.y - o.a.y) * oe.x) <= SAME_M;
      });
      const others = heavy.filter((o) => o !== w && (len(sub(o.a, p)) <= SAME_M || len(sub(o.b, p)) <= SAME_M));
      if (!through && !others.length) continue;
      const n = at(p);
      addArm(n, u, halfOf(w));
      if (through) {
        const ol = len(sub(through.b, through.a));
        const oe = { x: (through.b.x - through.a.x) / ol, y: (through.b.y - through.a.y) / ol };
        addArm(n, oe, halfOf(through));
        addArm(n, { x: -oe.x, y: -oe.y }, halfOf(through));
      }
    }
  }
  const out: WallNode[] = [];
  for (const { p, arms } of pts) {
    if (arms.length < 2) continue;
    arms.sort((a, b) => Math.atan2(a.u.y, a.u.x) - Math.atan2(b.u.y, b.u.x));
    // Fuge: zwischen Arm i und dem nächsten (gegen den Uhrzeigersinn) der Schnitt der linken Fläche von i mit der rechten von i+1
    const left = (a: Arm): PtM => add(p, { x: -a.u.y, y: a.u.x }, a.h);
    const right = (a: Arm): PtM => add(p, { x: a.u.y, y: -a.u.x }, a.h);
    const corner: PtM[] = arms.map((a, i) => {
      const b = arms[(i + 1) % arms.length]!;
      const x = lineX(left(a), a.u, right(b), b.u);
      // fast gleiche Richtung oder gerade Fortsetzung: der Flächenpunkt am Knoten
      if (!x || len(sub(x, p)) > 3 * Math.max(a.h, b.h)) return left(a);
      return x;
    });
    const joint = corner;
    // Armbänder bis über den Umkreis hinaus, je von der Fuge an
    const reach = ZONE_M * 1.6;
    const armBand = (a: Arm, i: number, d = reach): PtM[] => {
      const c0 = corner[(i - 1 + arms.length) % arms.length]!; // rechte Seite
      const c1 = corner[i]!; // linke Seite
      return [c0, add(right(a), a.u, d), add(left(a), a.u, d), c1];
    };
    const zone = Array.from({ length: 24 }, (_, k) => add(p, { x: Math.cos((k * Math.PI) / 12), y: Math.sin((k * Math.PI) / 12) }, ZONE_M));
    let allowed: MultiPolygon;
    try {
      // bei zwei Armen (L-Stoß) ist die Fuge die Gehrungslinie selbst: die Bänder schließen den Knoten
      const bands = arms.map((a, i) => toPoly(armBand(a, i)));
      allowed = joint.length >= 3 ? polygonClipping.union(toPoly(joint), ...bands) : polygonClipping.union(bands[0]!, ...bands.slice(1));
    } catch {
      continue;
    }
    const forbidden = polygonClipping.difference(toPoly(zone), allowed);
    // Füllung: Fuge und je Arm das Stück bis zur nächsten Öffnung (höchstens bis an den Umkreis)
    const fills: PtM[][] = joint.length >= 3 ? [joint] : [];
    arms.forEach((a, i) => {
      let d = ZONE_M;
      for (const o of openings) {
        for (const q of [o.a, o.b]) {
          const v = sub(q, p);
          const t = dot(v, a.u);
          const off = Math.abs(v.x * a.u.y - v.y * a.u.x);
          if (t > 0 && off <= a.h + 0.02) d = Math.min(d, t);
        }
      }
      if (d > 0.02) fills.push(armBand(a, i, d));
    });
    out.push({ p, zone, forbidden, fills });
  }
  return out;
}

/** Wandfläche ohne die im Umkreis eines Knotens verbotenen Teile (mehrere Stücke möglich); unberührt, wenn kein Knoten nah ist */
export function clipAtNodes(ring: readonly PtM[], nodes: readonly WallNode[]): PtM[][] {
  if (ring.length < 3) return [ring as PtM[]];
  const near = nodes.filter((n) => ring.some((q) => len(sub(q, n.p)) < ZONE_M + 2) && ringNear(ring, n.p));
  if (!near.length) return [ring as PtM[]];
  try {
    let mp: MultiPolygon = [toPoly(ring)];
    for (const n of near) mp = polygonClipping.difference(mp, n.forbidden);
    return mp.flatMap((pg) => (pg[0] ? [pg[0].slice(0, -1).map(([x, y]) => ({ x, y }))] : []));
  } catch {
    return [ring as PtM[]];
  }
}

/** liegt die Fläche im Umkreis des Punkts (Abstand zum Rand oder Punkt innen)? */
function ringNear(ring: readonly PtM[], p: PtM): boolean {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const e = sub(b, a);
    const l2 = dot(e, e);
    const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), e) / l2)) : 0;
    best = Math.min(best, len(sub(p, add(a, e, t))));
  }
  return inside || best < ZONE_M;
}

/** tragende Wand aus ihrer Achse (Dok. 82): Band in ihrer Stärke, an den Enden um die halbe Stärke verlängert (wie der Generator) */
export interface AxisWall { ring: PtM[]; a: PtM; b: PtM; h: number }

/**
 * Tragende Wände aus den Achsen des Plans: je Wand ein Band (Achse ± halbe Stärke), an Knoten auf Gehrung beschnitten (verbotene
 * Teile im Umkreis des Knotens entfallen), Fenster und Türen der Wand ausgespart. So liegt jede Wandfläche exakt auf ihrer Achse –
 * die übernommenen Zeichnungsstücke (nach dem Rückdrehen teils um Zentimeter daneben) werden für diese Wände nicht mehr gezeichnet.
 */
export function axisWalls(walls: readonly Wall[], openings: readonly { a: PtM; b: PtM }[], nodes: readonly WallNode[]): { walls: AxisWall[]; rings: PtM[][] } {
  const out: AxisWall[] = [];
  const rings: PtM[][] = [];
  for (const w of walls) {
    if (!HEAVY.has(w.kind)) continue;
    const L = len(sub(w.b, w.a));
    if (L < 0.05) continue;
    const u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
    const n = { x: -u.y, y: u.x };
    const h = halfOf(w);
    const a0 = add(w.a, u, -h), b0 = add(w.b, u, h);
    const band: PtM[] = [add(a0, n, h), add(b0, n, h), add(b0, n, -h), add(a0, n, -h)];
    out.push({ ring: band, a: w.a, b: w.b, h });
    let mp: MultiPolygon = [toPoly(band)];
    try {
      // Öffnungen in dieser Wand: Mitte auf der Achse (± halbe Stärke), Richtung längs der Wand
      for (const o of openings) {
        const m = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
        const k = dot(sub(m, w.a), n), t = dot(sub(m, w.a), u);
        const ol = len(sub(o.b, o.a));
        if (ol < 0.05 || Math.abs(k) > h + 0.3 || t < -0.05 || t > L + 0.05) continue;
        if (Math.abs(dot({ x: (o.b.x - o.a.x) / ol, y: (o.b.y - o.a.y) / ol }, u)) < 0.98) continue;
        const t0 = Math.min(dot(sub(o.a, w.a), u), dot(sub(o.b, w.a), u)), t1 = Math.max(dot(sub(o.a, w.a), u), dot(sub(o.b, w.a), u));
        const hole: PtM[] = [add(add(w.a, u, t0), n, h + 0.4), add(add(w.a, u, t1), n, h + 0.4), add(add(w.a, u, t1), n, -h - 0.4), add(add(w.a, u, t0), n, -h - 0.4)];
        mp = polygonClipping.difference(mp, toPoly(hole));
      }
      // nur an Knoten dieser Wand beschneiden: ein Ende liegt dort, oder der Knoten liegt auf ihrer Achse (durchlaufende Wand)
      for (const nd of nodes) {
        const atEnd = len(sub(nd.p, w.a)) <= SAME_M || len(sub(nd.p, w.b)) <= SAME_M;
        const t = dot(sub(nd.p, w.a), u);
        const through = Math.abs(dot(sub(nd.p, w.a), n)) <= SAME_M && t > 0 && t < L;
        if (atEnd || through) mp = polygonClipping.difference(mp, nd.forbidden);
      }
    } catch {
      mp = [toPoly(band)];
    }
    for (const pg of mp) if (pg[0]) rings.push(pg[0].slice(0, -1).map(([x, y]) => ({ x, y })));
  }
  return { walls: out, rings };
}

/** liegt ein gezeichnetes Wandstück auf einer tragenden Achse (dann ersetzt das Band aus der Achse es)? */
export function onAxisWall(ring: readonly PtM[], aw: readonly AxisWall[]): boolean {
  if (ring.length < 3) return false;
  const c = ring.reduce((s, p) => ({ x: s.x + p.x / ring.length, y: s.y + p.y / ring.length }), { x: 0, y: 0 });
  return aw.some((w) => {
    const L = len(sub(w.b, w.a));
    const u = { x: (w.b.x - w.a.x) / L, y: (w.b.y - w.a.y) / L };
    const n = { x: -u.y, y: u.x };
    const k = Math.abs(dot(sub(c, w.a), n)), t = dot(sub(c, w.a), u);
    return k <= w.h + 0.06 && t >= -w.h - 0.3 && t <= L + w.h + 0.3;
  });
}
