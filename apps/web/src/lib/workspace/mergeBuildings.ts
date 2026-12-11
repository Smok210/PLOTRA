// Baukörper verschmelzen (Nutzer 30.11.2026): Berührt oder überlappt ein bearbeiteter Baukörper einen anderen, werden beide eins.
// Drei Fälle, in dieser Reihenfolge:
//  1. Linie an Linie Ende an Ende (Block weiterziehen, offenen Block schließen): ein Liniengebäude, ggf. geschlossener Ring
//     (Mittellinien wie beim Zeichnen verbunden, joinBuildings.ts).
//  2. Riegelende auf der Fassade eines Liniengebäudes (T-Stoß, Mittelriegel in einer O-Form → „8“): Gebäudeverbund wie bei der
//     Zerlegung der Engine (Dok. 69) – der Riegel endet an der Fassade mit einer Fuge (`joints`, Gehrung nach dem Winkel), am
//     anderen ist die Strecke verdeckt (`covered`); beide tragen dieselbe complexId. Ein Hof bleibt so erhalten.
//  3. sonst: Vereinigung der Umrisse zu einem Polygon-Gebäude (die Engine teilt es als Linie, Punkthaus oder zerlegt es).
// Reine Geometrie; Neuteilung und Undo macht der Store (mergeBuildings).
import polygonClipping from 'polygon-clipping';
import type { BuildingObject, PlotraObject, Point2 } from '../types';
import { rotationToRad } from '../util/geo';
import { complexIdOf, cutCourtyard, grow, mergeComplex, partFromRing, toLocalPoint, worldOutline } from './complexes';
import { closeRing, closeRingSides, footprintSides, isClosedLine, joinLines, joinSides, worldCentreline, type Side } from './joinBuildings';

type P = Point2;
const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: P, b: P): P => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: P, k: number): P => ({ x: a.x * k, y: a.y * k });
const len = (a: P) => Math.hypot(a.x, a.y);
const dist = (a: P, b: P) => len(sub(a, b));
const norm = (a: P): P => mul(a, 1 / (len(a) || 1));
const cross = (a: P, b: P) => a.x * b.y - a.y * b.x;
const dot = (a: P, b: P) => a.x * b.x + a.y * b.y;

/** Abstand, bis zu dem zwei Umrisse als berührend gelten (m) */
export const TOUCH_TOL = 0.1;
/** Knotenwinkel wie in der Engine (decompose.ts KNOT_MIN_DEG): spitzer → kein Verbund */
const KNOT_MIN_DEG = 60;

const usable = (o: PlotraObject): o is BuildingObject => o.type === 'building' && !o.properties?.isLocked && o.properties?.isVisible !== false;

const asGeom = (r: P[]) => [[...r, r[0]].map((p) => [p.x, p.y] as [number, number])];

/** Gebäude, deren Umriss den von `id` berührt oder überlappt (andere Teile desselben Verbunds ausgenommen) */
export function touchingBuildings(objects: PlotraObject[], id: string): BuildingObject[] {
  const a = objects.find((o) => o.id === id);
  if (!a || !usable(a)) return [];
  const cid = complexIdOf(a);
  const A = worldOutline(a);
  if (A.length < 3) return [];
  const Ag = asGeom(grow(A, TOUCH_TOL));
  const out: BuildingObject[] = [];
  for (const o of objects) {
    if (o.id === id || !usable(o) || (cid && complexIdOf(o) === cid)) continue;
    const B = worldOutline(o);
    if (B.length < 3) continue;
    try {
      const x = polygonClipping.intersection(Ag as never, asGeom(B) as never);
      if (x.length) out.push(o);
    } catch {
      /* entartete Umrisse */
    }
  }
  return out;
}

/** Ergebnis eines geplanten Verschmelzens: zu ersetzende Gebäude (neuer Stand) und zu entfernende */
export interface MergePlan {
  kind: 'line' | 'joint' | 'union';
  /** neuer Stand der bleibenden Gebäude (id wie vorher) */
  update: BuildingObject[];
  /** ids der Gebäude, die im Ergebnis aufgehen */
  removeIds: string[];
  /** Linie zu einem Ring geschlossen */
  closed?: boolean;
}
export type MergeFail = { kind: 'none'; reason: 'hole' | 'apart' | 'angle' | 'empty' };

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

/** Welt-Mittellinie in die lokalen Koordinaten eines Gebäudes (Mittellinie = Footprint-Linie, Ausrichtung Mitte) */
function toLocalLine(line: P[], b: BuildingObject): P[] {
  const rad = rotationToRad(b.transformation.rotation);
  const cos = Math.cos(-rad);
  const sin = Math.sin(-rad);
  return line.map((p) => {
    const q = sub(p, b.transformation.position);
    return { x: +(q.x * cos - q.y * sin).toFixed(3), y: +(q.x * sin + q.y * cos).toFixed(3) };
  });
}

/** Liniengebäude mit neuer Welt-Mittellinie und Werten je Seite (Tiefe, Erschließung) im Rahmen von `host` */
function withLine(host: BuildingObject, line: P[], sides: Side[], w: number): BuildingObject {
  const b = clone(host);
  const local = toLocalLine(line, host);
  const fp: BuildingObject['footprint'] = { type: 'polyline', points: local, width: w, alignment: 'center' };
  if (sides.length === local.length - 1) {
    if (sides.some((x) => Math.abs(x.w - w) > 1e-6)) fp.widths = sides.map((x) => x.w);
    if (sides.some((x) => x.lg !== null)) fp.laubengang = sides.map((x) => x.lg);
  }
  b.footprint = fp;
  return b;
}

interface LineEnds {
  b: BuildingObject;
  line: P[];
  sides: Side[];
  w: number;
}
function lineOf(b: BuildingObject): LineEnds | null {
  if (b.footprint.type !== 'polyline') return null;
  const line = worldCentreline(b);
  if (!line || line.length < 2) return null;
  return { b, line, sides: footprintSides(b.footprint), w: b.footprint.width };
}

/** 1. Linie an Linie: passende Enden (Abstand ≤ halbe Tiefen + Spiel) wie beim Zeichnen verbinden; beide Endpaare → Ring */
export function planLineJoin(a: BuildingObject, b: BuildingObject): MergePlan | null {
  const A = lineOf(a);
  const B = lineOf(b);
  if (!A || !B || isClosedLine(A.line) || isClosedLine(B.line)) return null;
  const w = Math.max(A.w, B.w);
  // Enden dürfen sich bis zu einer Tiefe überlappen (Nutzer 11.12.2026: rechts- bzw. linksbündig gezeichnete Riegel, die sich an der
  // Ecke überdecken, liegen mit ihren Mittellinien weiter auseinander – sie wurden zum Verbund aus zwei Stücken); joinLines prüft,
  // dass der Eckpunkt nahe an beiden Enden liegt (kein T-Stoß mitten an einer Fassade)
  const reach = A.w + B.w + 0.6;
  let best: { line: P[]; sides: Side[]; gap: number; aAtEnd: boolean; bAtStart: boolean } | null = null;
  for (const aAtEnd of [true, false])
    for (const bAtStart of [true, false]) {
      const la = aAtEnd ? A.line : [...A.line].reverse();
      const sa = aAtEnd ? A.sides : [...A.sides].reverse();
      const lb = bAtStart ? B.line : [...B.line].reverse();
      const sb = bAtStart ? B.sides : [...B.sides].reverse();
      const gap = dist(la[la.length - 1], lb[0]);
      if (gap > reach) continue;
      const j = joinLines(la, lb, w);
      if (!j) continue;
      if (!best || gap < best.gap) best = { line: j, sides: joinSides(la, lb, j, sa, sb), gap, aAtEnd, bAtStart };
    }
  if (!best) return null;
  let { line, sides } = best;
  let closed = false;
  // die beiden anderen Enden berühren sich auch → Ring (offener Block geschlossen)
  if (dist(line[0], line[line.length - 1]) <= reach) {
    const r = closeRing(line, w);
    if (r) {
      sides = closeRingSides(line, r, sides);
      line = r;
      closed = true;
    }
  }
  return { kind: 'line', update: [withLine(a, line, sides, A.w)], removeIds: [b.id], closed };
}

/** ein Liniengebäude, dessen eigene Enden sich berühren (U zugezogen) → Ring */
export function planSelfClose(a: BuildingObject): MergePlan | null {
  const A = lineOf(a);
  if (!A || isClosedLine(A.line) || A.line.length < 3) return null;
  if (dist(A.line[0], A.line[A.line.length - 1]) > A.w + 0.6) return null;
  const r = closeRing(A.line, A.w);
  if (!r) return null;
  return { kind: 'line', update: [withLine(a, r, closeRingSides(A.line, r, A.sides), A.w)], removeIds: [], closed: true };
}

/** Schnitt der Geraden p + s·d mit der Strecke q0–q1: Parameter s und Lage t auf der Strecke (0…1), sonst null */
function rayHit(p: P, d: P, q0: P, q1: P): { s: number; t: number; x: P } | null {
  const e = sub(q1, q0);
  const den = cross(d, e);
  if (Math.abs(den) < 1e-9) return null;
  const w = sub(q0, p);
  const s = cross(w, e) / den;
  const t = cross(w, d) / den;
  return { s, t, x: add(p, mul(d, s)) };
}

/**
 * 2. Riegelende an der Fassade eines Liniengebäudes (T-Stoß; beide Enden an einem Ring → „8“). Der Riegel wird bis an die
 * Fassade gekürzt oder verlängert und bekommt dort eine Fuge, am Ring wird die Strecke verdeckt. null, wenn kein Ende passt.
 */
export function planJoint(bar: BuildingObject, host: BuildingObject): MergePlan | MergeFail | null {
  const A = lineOf(bar);
  if (!A || isClosedLine(A.line) || host.footprint.type !== 'polyline') return null;
  const H = worldOutline(host);
  if (H.length < 3) return null;
  const line = A.line.map((p) => ({ ...p }));
  const n = line.length;
  const joints: { start?: number; end?: number } = { ...(bar.footprint.type === 'polyline' ? bar.footprint.joints ?? {} : {}) };
  const covered: { a: P; b: P }[] = [];
  let used = 0;
  for (const end of ['start', 'end'] as const) {
    const e = end === 'start' ? line[0] : line[n - 1];
    const inner = end === 'start' ? line[1] : line[n - 2];
    const d = norm(sub(e, inner)); // nach außen
    const segLen = dist(e, inner);
    const w = end === 'start' ? A.sides[0]?.w ?? A.w : A.sides[A.sides.length - 1]?.w ?? A.w;
    // erste Fassade des anderen Gebäudes, die die Achse vom Riegelinneren her trifft – nahe am Ende (zu kurz oder darüber hinaus)
    let hit: { s: number; q0: P; q1: P; x: P } | null = null;
    for (let i = 0; i < H.length; i++) {
      const q0 = H[i];
      const q1 = H[(i + 1) % H.length];
      const h = rayHit(inner, d, q0, q1);
      if (!h || h.t < -0.02 || h.t > 1.02 || h.s <= 0.5) continue;
      if (Math.abs(h.s - segLen) > w / 2 + 1.5) continue;
      if (!hit || h.s < hit.s) hit = { s: h.s, q0, q1, x: h.x };
    }
    if (!hit) continue;
    // Fugenstrecke: die beiden Fassaden des Riegels auf der Fassadenlinie des anderen
    const nn = { x: -d.y, y: d.x };
    const fa = rayHit(add(inner, mul(nn, w / 2)), d, hit.q0, hit.q1);
    const fb = rayHit(sub(inner, mul(nn, w / 2)), d, hit.q0, hit.q1);
    if (!fa || !fb || fa.t < -0.05 || fa.t > 1.05 || fb.t < -0.05 || fb.t > 1.05) continue;
    // Gehrungswinkel wie decompose.ts annotate (Segmentrichtung p0 → p1, Sehne a → b)
    const p0 = end === 'start' ? line[0] : line[n - 2];
    const p1 = end === 'start' ? line[1] : line[n - 1];
    const ds = norm(sub(p1, p0));
    const ns = { x: -ds.y, y: ds.x };
    const t = norm(sub(fb.x, fa.x));
    const ang = (Math.atan2(dot(t, ds), dot(t, ns)) * 180) / Math.PI;
    const m = end === 'end' ? -ang : ang;
    const mm = (((m + 90) % 180) + 180) % 180 - 90;
    if (90 - Math.abs(mm) < KNOT_MIN_DEG) return { kind: 'none', reason: 'angle' };
    joints[end] = Math.abs(mm) < 1 ? 0 : Math.round(mm * 10) / 10;
    if (end === 'start') line[0] = hit.x;
    else line[n - 1] = hit.x;
    covered.push({ a: fa.x, b: fb.x });
    used++;
  }
  if (!used) return null;
  // Riegel: Mittellinie im eigenen Rahmen, Fugen; anderes Gebäude: verdeckte Strecken in seinen Footprint-Koordinaten
  const nb = withLine(bar, line, A.sides, A.w);
  if (nb.footprint.type === 'polyline') nb.footprint.joints = joints;
  const nh = clone(host);
  if (nh.footprint.type === 'polyline') {
    const prev = nh.footprint.covered ?? [];
    nh.footprint.covered = [...prev, ...covered.map((c) => ({ a: toLocalPoint(c.a, host.transformation), b: toLocalPoint(c.b, host.transformation) }))];
  }
  const cid = complexIdOf(host) ?? complexIdOf(bar) ?? host.id;
  nb.properties = { ...nb.properties, complexId: cid };
  nh.properties = { ...nh.properties, complexId: cid };
  return { kind: 'joint', update: [nh, nb], removeIds: [] };
}

/**
 * Verschmelzen des bearbeiteten Gebäudes `a` mit `b` planen (Reihenfolge der Fälle siehe oben). Ein Ergebnis mit Hof, das keine
 * Linie und kein Verbund ist, ist nicht darstellbar ('hole').
 */
export function planMerge(a: BuildingObject, b: BuildingObject): MergePlan | MergeFail {
  const line = planLineJoin(a, b);
  if (line) return line;
  // T-Stoß: zuerst das bearbeitete Gebäude als Riegel, sonst umgekehrt
  for (const [bar, host] of [
    [a, b],
    [b, a]
  ] as const) {
    const j = planJoint(bar, host);
    if (j && j.kind === 'joint') return j;
    if (j && j.kind === 'none') return j;
  }
  const u = mergeComplex([a, b]);
  if (!u.ok) return { kind: 'none', reason: u.reason };
  // ohne Verbund vorher: die Engine darf frei zerlegen – keine vorgegebene complexId außer der eigenen id
  const merged = u.building;
  if (!complexIdOf(a) && !complexIdOf(b)) delete (merged.properties as Record<string, unknown>).complexId;
  return { kind: 'union', update: [{ ...merged, id: a.id }], removeIds: [b.id] };
}


/**
 * Alle Baukörper, die das Gebäude `id` überlappen oder berühren – auch über andere hinweg (Nutzer 11.12.2026: mehrere übereinander
 * gezeichnete Baukörper zu einem verschmelzen). Reihenfolge: `id` zuerst, dann in der Reihenfolge des Findens.
 */
export function mergeCluster(objects: PlotraObject[], id: string): BuildingObject[] {
  const first = objects.find((o) => o.id === id);
  if (!first || !usable(first)) return [];
  const out: BuildingObject[] = [first];
  const seen = new Set([id]);
  for (let i = 0; i < out.length; i++) {
    for (const o of touchingBuildings(objects, out[i].id)) {
      if (seen.has(o.id)) continue;
      seen.add(o.id);
      out.push(o);
    }
  }
  return out;
}

/**
 * Mehrere Baukörper zu einem verschmelzen: zwei Teile wie planMerge (Linie, T-Stoß, Vereinigung); mehr als zwei bzw. eine
 * Vereinigung mit Hof: Umrisse vereinigt zu einem Polygon-Gebäude, mit Hof als Verbund aus zwei Teilen (cutCourtyard). Das erste
 * Gebäude der Liste bleibt mit seiner id bestehen.
 */
export function planMergeAll(parts: BuildingObject[]): MergePlan | MergeFail {
  if (parts.length < 2) return { kind: 'none', reason: 'empty' };
  // lauter Liniengebäude, Ende an Ende: zu einer Linie bzw. einem Ring verketten (Nutzer 11.12.2026: drei Riegel zum O wurden zu
  // Polygon-Teilen ohne Wohnungsteilung und Grundrisse)
  if (parts.length > 2) {
    const chain = chainLines(parts);
    if (chain) return chain;
  }
  if (parts.length === 2) {
    const p = planMerge(parts[0], parts[1]);
    if (p.kind !== 'none' || p.reason !== 'hole') return p;
  } else {
    const u = mergeComplex(parts);
    if (u.ok) {
      const merged = u.building;
      if (!parts.some((x) => complexIdOf(x))) delete (merged.properties as Record<string, unknown>).complexId;
      return { kind: 'union', update: [{ ...merged, id: parts[0].id }], removeIds: parts.slice(1).map((x) => x.id) };
    }
    if (u.reason !== 'hole') return { kind: 'none', reason: u.reason };
  }
  const pieces = cutCourtyard(parts);
  if (!pieces) return { kind: 'none', reason: 'hole' };
  const cid = parts[0].id;
  const update = pieces.map((ring, i) => partFromRing(parts, ring, parts[i].id, cid));
  return { kind: 'joint', update, removeIds: parts.slice(2).map((x) => x.id) };
}

/** Liniengebäude nacheinander Ende an Ende verbinden (planLineJoin); null, wenn eines nicht anschließt */
function chainLines(parts: BuildingObject[]): MergePlan | null {
  if (!parts.every((p) => p.footprint.type === 'polyline')) return null;
  let cur = parts[0];
  let closed = false;
  const rest = parts.slice(1);
  while (rest.length) {
    if (closed) return null;
    let joined = false;
    for (let i = 0; i < rest.length; i++) {
      const j = planLineJoin(cur, rest[i]);
      if (!j) continue;
      cur = j.update[0];
      closed = !!j.closed;
      rest.splice(i, 1);
      joined = true;
      break;
    }
    if (!joined) return null;
  }
  return { kind: 'line', update: [cur], removeIds: parts.slice(1).map((x) => x.id), closed };
}
