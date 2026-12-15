// Händische Wohnungsteilung in der schematischen 2D-Grundrissansicht (Nutzer 03.12.2026): Grenzen (Kanten) und Eckpunkte zwischen
// Wohnungen verschieben, Wohnungen teilen (ergänzen), zusammenlegen und ihren Typ setzen. Bearbeitet wird die Teilung des Abschnitts
// (Kacheln je Wohnung, gebäude-lokale Meter, Engine: userTeilung.ts / handTeilung.ts); danach baut applyTeilungVolumes die
// Wohnungsvolumen neu – 3D, Kennzahlen und Sonnenstunden folgen sofort, Grundrisse planen aus der Teilung wie bisher.
import {
  applyTeilungVolumes,
  cutTeilungFieldChord,
  splitTeilungFieldBest,
  sweepTeilungPolygon,
  fieldArea,
  unitTypeForArea,
  mergeTeilungFields,
  moveTeilungBoundaries,
  releaseUserTeilung,
  setTeilungFieldType,
  splitTeilungField,
  sweepTeilungBoundary,
  teilungNiaRatio,
  teilungConsistent,
  tidyTeilungFields,
  type BoundaryMove,
  type Teilung
} from '@plotra/engine';
import type { BuildingObject, Point2 } from '../types';

/** Raster beim Ziehen (m): Achtelmeter; mit Alt frei (1 cm) */
export const DIVISION_GRID_M = 0.125;
export const snapDivision = (v: number, free = false): number => {
  const g = free ? 0.01 : DIVISION_GRID_M;
  return Math.round(v / g) * g;
};

/** Grenze zwischen zwei Wohnungen eines Abschnitts (gebäude-lokal) */
export interface DivisionSegment {
  key: string;
  blockIndex: number;
  a: Point2;
  b: Point2;
  /** Feld-Ids der beiden Wohnungen */
  fields: [string, string];
}
/** Eckpunkt: Ende einer oder mehrerer Grenzen */
export interface DivisionVertex {
  key: string;
  blockIndex: number;
  p: Point2;
  /** Grenzen, die hier enden */
  segments: string[];
}

const EPS = 1e-6;
const teilungOf = (b: BuildingObject, k: number): Teilung | undefined =>
  b.detailing.type === 'detailed' ? (b.detailing.blocks[k]?.teilung as Teilung | undefined) : undefined;

/** Abschnitte mit bearbeitbarer Teilung (detailliert, mit Feldern, ohne übernommenen Grundriss) */
export function editableBlocks(b: BuildingObject | null | undefined): number[] {
  if (!b || b.detailing.type !== 'detailed') return [];
  return b.detailing.blocks.flatMap((bl, k) => ((bl.teilung as Teilung | undefined)?.fields?.length && !bl.floorplanKey ? [k] : []));
}

/**
 * Grenzen zwischen den Wohnungen eines Abschnitts: kollineare, gegenläufige Kanten der Kacheln zweier verschiedener Felder; Stücke
 * derselben zwei Wohnungen auf einer Linie werden zusammengefasst, solange sie aneinanderstoßen.
 */
export function divisionSegments(b: BuildingObject, blockIndex: number, gap = 0.62): DivisionSegment[] {
  const t = teilungOf(b, blockIndex);
  if (!t?.fields?.length) return [];
  const edges: { f: string; p: Point2; q: Point2 }[] = [];
  for (const f of t.fields) for (const r of f.rects) for (let i = 0; i < r.length; i++) edges.push({ f: f.id, p: r[i]!, q: r[(i + 1) % r.length]! });
  const raw: { pair: [string, string]; u: Point2; o: Point2; t0: number; t1: number }[] = [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i]!;
    const l = Math.hypot(e.q.x - e.p.x, e.q.y - e.p.y);
    if (l < EPS) continue;
    const u = { x: (e.q.x - e.p.x) / l, y: (e.q.y - e.p.y) / l };
    for (let j = i + 1; j < edges.length; j++) {
      const g = edges[j]!;
      if (g.f === e.f) continue;
      const off = (x: Point2) => (x.x - e.p.x) * -u.y + (x.y - e.p.y) * u.x;
      // gegenüberliegende Kanten: parallel, gegenläufig, höchstens `gap` auseinander (Eckabschnitt: Streifen zwischen zwei Feldern) –
      // die Grenze liegt dann in der Mitte, moveTeilungBoundaries erfasst beide Kanten (tol = gap/2)
      const gl = Math.hypot(g.q.x - g.p.x, g.q.y - g.p.y) || 1;
      if ((g.q.x - g.p.x) * u.x + (g.q.y - g.p.y) * u.y > -0.99 * gl) continue;
      if (Math.abs(off(g.p) - off(g.q)) > 0.02 || Math.abs(off(g.p)) > gap) continue;
      const mid = off(g.p) / 2;
      const s = (x: Point2) => (x.x - e.p.x) * u.x + (x.y - e.p.y) * u.y;
      const lo = Math.max(0, Math.min(s(g.p), s(g.q)));
      const hi = Math.min(l, Math.max(s(g.p), s(g.q)));
      if (hi - lo < 0.05) continue;
      // Linie in einer festen Richtung (u mit positivem x bzw. y) und Lage, damit Stücke derselben Linie zusammenfinden
      const flip = u.x < -EPS || (Math.abs(u.x) <= EPS && u.y < 0);
      const U = flip ? { x: -u.x, y: -u.y } : u;
      const nL = { x: -u.y, y: u.x };
      const A = { x: e.p.x + u.x * lo + nL.x * mid, y: e.p.y + u.y * lo + nL.y * mid };
      const B = { x: e.p.x + u.x * hi + nL.x * mid, y: e.p.y + u.y * hi + nL.y * mid };
      const ta = A.x * U.x + A.y * U.y, tb = B.x * U.x + B.y * U.y;
      const o = { x: -U.y, y: U.x };
      const pair = [e.f, g.f].sort() as [string, string];
      raw.push({ pair, u: U, o: { x: (A.x * o.x + A.y * o.y), y: 0 }, t0: Math.min(ta, tb), t1: Math.max(ta, tb) });
    }
  }
  // zusammenfassen: gleiche Wohnungen, gleiche Linie (Richtung, Abstand), aneinanderstoßend
  const groups = new Map<string, typeof raw>();
  for (const s of raw) {
    const k = `${s.pair.join('|')}|${s.u.x.toFixed(3)},${s.u.y.toFixed(3)}|${s.o.x.toFixed(2)}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const out: DivisionSegment[] = [];
  for (const list of groups.values()) {
    list.sort((x, y) => x.t0 - y.t0);
    let cur = { ...list[0]! };
    const flush = () => {
      const { u, o } = cur;
      const n = { x: -u.y, y: u.x };
      const P = (t: number): Point2 => ({ x: u.x * t + n.x * o.x, y: u.y * t + n.y * o.x });
      out.push({ key: `${blockIndex}:${cur.pair.join('|')}:${out.length}`, blockIndex, a: P(cur.t0), b: P(cur.t1), fields: cur.pair });
    };
    for (const s of list.slice(1)) {
      if (s.t0 <= cur.t1 + 0.02) cur.t1 = Math.max(cur.t1, s.t1);
      else {
        flush();
        cur = { ...s };
      }
    }
    flush();
  }
  return out;
}

/**
 * Eckpunkte der Grenzen: Enden, die höchstens `join` m auseinander liegen, sind ein Punkt (an einem Streifen im Eckabschnitt liegt die
 * Grenze darüber in dessen Mitte, die Grenze darunter endet an der Kachel – T-Stoß um den halben Streifen versetzt)
 */
export function divisionVertices(segments: readonly DivisionSegment[], join = 0.4): DivisionVertex[] {
  const out: (DivisionVertex & { n: number })[] = [];
  for (const s of segments)
    for (const p of [s.a, s.b]) {
      const v = out.find((x) => x.blockIndex === s.blockIndex && Math.hypot(x.p.x - p.x, x.p.y - p.y) <= join);
      if (v) {
        if (!v.segments.includes(s.key)) v.segments.push(s.key);
        v.p = { x: (v.p.x * v.n + p.x) / (v.n + 1), y: (v.p.y * v.n + p.y) / (v.n + 1) };
        v.n++;
      } else out.push({ key: `${s.blockIndex}:v${out.length}`, blockIndex: s.blockIndex, p: { ...p }, segments: [s.key], n: 1 });
    }
  return out.map(({ n: _n, ...v }) => v);
}

export type DivisionEditResult = { building: BuildingObject; teilung: Teilung } | { error: 'no-boundary' | 'too-narrow' | 'overlap' | 'too-small' | 'split' | 'not-adjacent' | 'not-found' | 'not-rectangular' | 'nothing' };

/** Gebäude mit neuer Teilung eines Abschnitts und daraus gebauten Wohnungsvolumen */
function withTeilungVolumes(b: BuildingObject, blockIndex: number, teilung: Teilung): BuildingObject {
  if (b.detailing.type !== 'detailed') return b;
  const blocks = b.detailing.blocks.map((bl, i) => (i === blockIndex ? { ...bl, teilung: JSON.parse(JSON.stringify(teilung)) } : bl));
  const next = { ...b, detailing: { ...b.detailing, blocks } } as BuildingObject;
  return applyTeilungVolumes(next as never, blockIndex) as unknown as BuildingObject;
}

/** Linke Normale einer Grenze a → b */
const leftNormal = (s: Pick<DivisionSegment, 'a' | 'b'>): Point2 => {
  const l = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) || 1;
  return { x: -(s.b.y - s.a.y) / l, y: (s.b.x - s.a.x) / l };
};
/** Versatz einer Verschiebung um `delta` quer zu einer Grenze (m, längs ihrer linken Normalen) */
export const offsetAcross = (s: Pick<DivisionSegment, 'a' | 'b'>, delta: Point2): number => {
  const n = leftNormal(s);
  return delta.x * n.x + delta.y * n.y;
};

/** Vorschau einer Verschiebung: neue Teilung und geänderte Felder, ohne Volumen (beim Ziehen bei jeder Mausbewegung) */
export function previewMoves(b: BuildingObject, blockIndex: number, moves: BoundaryMove[]): { teilung: Teilung; moved: string[] } | { error: Exclude<DivisionEditResult, { building: BuildingObject }>['error'] } {
  const t = teilungOf(b, blockIndex);
  if (!t) return { error: 'not-found' };
  const real = moves.filter((m) => Math.abs(m.offset) >= 0.005);
  if (!real.length) return { error: 'nothing' };
  const r = moveTeilungBoundaries(t, real, { minWidth: 1.5, tol: 0.35 });
  // jedes Ergebnis muss stimmig bleiben (Fläche gleich, keine Überdeckung – Nutzer 14.12.2026, Darmstadt: Wohnungen wuchsen ineinander,
  // Löcher bis 37 m²); sonst rechnet der nächste Weg
  if (!r.rejected.length && r.moved.length && teilungConsistent(t, r.teilung)) return { teilung: retypeOutOfRange(tidyTeilungFields(r.teilung), r.moved, teilungNiaRatio(b as never, blockIndex)), moved: r.moved };
  // Kachelkante lässt sich nicht verschieben (schmales Stück einer L-Wohnung am Kern, Nutzer 9.12.2026): die überstrichene Fläche
  // wechselt die Wohnung – die Grenze läuft über Kachelgrenzen hinweg bis an den Kern und darüber hinaus
  let cur = t;
  const moved = new Set<string>();
  let idle = false;
  for (const m of real) {
    let s = sweepTeilungBoundary(cur, m, { tol: 0.35 });
    if (!('error' in s) && !teilungConsistent(cur, s.teilung)) s = { error: 'no-boundary' };
    // Wohnungen, deren Kacheln schräg zur Grenze liegen (Eckabschnitt, Nutzer 12.12.2026): mit den Flächen selbst rechnen
    if ('error' in s && (s.error === 'no-boundary' || s.error === 'not-rectangular')) {
      let p = sweepTeilungPolygon(cur, m);
      if (!('error' in p) && !teilungConsistent(cur, p.teilung)) p = { error: 'no-boundary' };
      // die Flächenrechnung kennt die Grenze: ihr Ergebnis bzw. ihr genauerer Grund gilt (nur „keine Grenze“ der Kachelrechnung bleibt,
      // wenn auch sie keine findet)
      if (!('error' in p) || s.error === 'not-rectangular' || p.error !== 'no-boundary') s = p;
    }
    if ('error' in s) {
      // noch in der Fuge zwischen beiden Wohnungen (Eckabschnitt, 0,5 m): nichts ändert sich – kein Fehler (Nutzer 13.12.2026: das
      // erste Stück jeder Verschiebung meldete „Diese Grenze lässt sich nicht verschieben“)
      if (s.error === 'nothing') { idle = true; continue; }
      return { error: s.error === 'not-rectangular' ? 'no-boundary' : s.error };
    }
    cur = s.teilung;
    for (const id of s.moved) moved.add(id);
  }
  if (!moved.size) return { error: idle ? 'nothing' : (r.rejected[0]?.reason ?? 'nothing') };
  return { teilung: retypeOutOfRange(tidyTeilungFields(cur), [...moved], teilungNiaRatio(b as never, blockIndex)), moved: [...moved] };
}

/** Flächenspannen der Wohnungstypen (m² Wohnfläche, wie die Engine UNIT_SIZES) */
const TYPE_RANGE: Record<string, [number, number]> = { Studio: [35, 45], '1-bed': [52, 70], '2-bed': [68, 84], '3-bed': [80, 96], '4-bed': [90, 110] };
const NOMINAL: Record<string, number> = { Studio: 40, '1-bed': 60, '2-bed': 76, '3-bed': 88, '4-bed': 100 };
/**
 * Verschobene Wohnungen, deren Fläche aus der Spanne ihres Typs fällt, bekommen den Typ nach Fläche (sonst plant der Grundriss-
 * generator ein zu kleines Feld als 3-Zi nicht – „kein Grundgerüst trägt die Teilung“). Innerhalb der Spanne bleibt der Typ.
 */
export function retypeOutOfRange(t: Teilung, ids: readonly string[], niaRatio: number): Teilung {
  let changed = false;
  const fields = t.fields.map((f) => {
    if (!ids.includes(f.id)) return f;
    const nia = fieldArea(f) * niaRatio;
    const [lo, hi] = TYPE_RANGE[f.unitType] ?? [0, Infinity];
    if (nia >= lo * 0.95 && nia <= hi * 1.05) return f;
    const unitType = unitTypeForArea(nia);
    if (unitType === f.unitType) return f;
    changed = true;
    const { upType: _u, ...g } = f;
    void _u;
    return { ...g, unitType, nominalAreaM2: NOMINAL[unitType] ?? g.nominalAreaM2 };
  });
  return changed ? { ...t, fields } : t;
}

function applyMoves(b: BuildingObject, blockIndex: number, moves: BoundaryMove[]): DivisionEditResult {
  const r = previewMoves(b, blockIndex, moves);
  if ('error' in r) return r;
  return { building: withTeilungVolumes(b, blockIndex, r.teilung), teilung: r.teilung };
}

/** Verschiebungen eines Eckpunkts: je Grenze, die hier endet, der Anteil quer zu ihr */
export function vertexMoves(v: DivisionVertex, segments: readonly DivisionSegment[], delta: Point2): BoundaryMove[] {
  return v.segments.flatMap((key) => {
    const s = segments.find((x) => x.key === key);
    return s ? [{ a: s.a, b: s.b, offset: offsetAcross(s, delta) }] : [];
  });
}

/** Grenze quer verschieben (Versatz in m längs ihrer linken Normalen) */
export function moveSegment(b: BuildingObject, seg: DivisionSegment, offset: number): DivisionEditResult {
  return applyMoves(b, seg.blockIndex, [{ a: seg.a, b: seg.b, offset }]);
}

/**
 * Eckpunkt verschieben: jede Grenze, die hier endet, wandert um den Anteil der Verschiebung quer zu ihr – bei einer durchgehenden
 * Trennwand wie das Ziehen der Kante, an einer L- oder T-Ecke entsteht der Versprung.
 */
export function moveVertex(b: BuildingObject, v: DivisionVertex, segments: readonly DivisionSegment[], delta: Point2): DivisionEditResult {
  return applyMoves(b, v.blockIndex, vertexMoves(v, segments, delta));
}

/** Bearbeitung mit fertiger Teilung übernehmen (nach der Vorschau beim Ziehen) */
export function commitTeilung(b: BuildingObject, blockIndex: number, teilung: Teilung): BuildingObject {
  return withTeilungVolumes(b, blockIndex, teilung);
}

/** Richtung des Abschnitts an einer Stelle (Segment der Mittellinie, das ihr am nächsten liegt) */
export function blockDirectionAt(b: BuildingObject, blockIndex: number, p: Point2): Point2 {
  if (b.detailing.type !== 'detailed') return { x: 1, y: 0 };
  const cl = b.detailing.blocks[blockIndex]?.centerline ?? [];
  let best: { d: number; u: Point2 } | null = null;
  for (let i = 0; i + 1 < cl.length; i++) {
    const a = cl[i]!, c = cl[i + 1]!;
    const l = Math.hypot(c.x - a.x, c.y - a.y);
    if (l < EPS) continue;
    const u = { x: (c.x - a.x) / l, y: (c.y - a.y) / l };
    const t = Math.max(0, Math.min(l, (p.x - a.x) * u.x + (p.y - a.y) * u.y));
    const d = Math.hypot(p.x - (a.x + u.x * t), p.y - (a.y + u.y * t));
    if (!best || d < best.d) best = { d, u };
  }
  return best?.u ?? { x: 1, y: 0 };
}

const fieldCenter = (t: Teilung, id: string): Point2 => {
  const pts = t.fields.find((f) => f.id === id)?.rects.flat() ?? [];
  return { x: pts.reduce((s, p) => s + p.x, 0) / (pts.length || 1), y: pts.reduce((s, p) => s + p.y, 0) / (pts.length || 1) };
};
const fieldIdAt = (t: Teilung, unitIndex: number): string | undefined => t.fields[unitIndex]?.id;

/** Wohnung teilen: zwei Wohnungen quer zur Abschnittsrichtung, beide mit Fassade */
export function splitUnit(b: BuildingObject, blockIndex: number, unitIndex: number): DivisionEditResult {
  const t = teilungOf(b, blockIndex);
  const id = t && fieldIdAt(t, unitIndex);
  if (!t || !id) return { error: 'not-found' };
  const c = fieldCenter(t, id);
  const dir = blockDirectionAt(b, blockIndex, c);
  let r = splitTeilungField(t, id, dir, { niaRatio: teilungNiaRatio(b as never, blockIndex) });
  // schiefe Wohnung, Eckwohnung (Nutzer 13.12.2026): beste Teilung an einer Fuge zwischen ihren Kacheln oder rechtwinklig zu einer
  // Kachelkante – ohne Keile und Streifen (vorher eine Gerade quer durch alle Kacheln)
  if ('error' in r && r.error === 'not-rectangular') r = splitTeilungFieldBest(t, id, { niaRatio: teilungNiaRatio(b as never, blockIndex) });
  if ('error' in r) return { error: r.error };
  return { building: withTeilungVolumes(b, blockIndex, r.teilung), teilung: r.teilung };
}

/**
 * Wohnung an einer Schnittlinie von Kontur zu Kontur teilen (Nutzer 13.12.2026: „nicht frei gezeichnet – auf der Kontur oder den
 * Eckpunkten einrasten und bis zu einem anderen Punkt auf der Kontur schneiden“): nur die Kacheln, die die Strecke a → c kreuzt,
 * werden geteilt. Ohne Volumen (Vorschau beim Zeichnen); `cutUnit` baut sie dazu.
 */
export function previewCut(b: BuildingObject, blockIndex: number, unitIndex: number, a: Point2, c: Point2): { teilung: Teilung; fields: string[] } | { error: Exclude<DivisionEditResult, { building: BuildingObject }>['error'] } {
  const t = teilungOf(b, blockIndex);
  const id = t && fieldIdAt(t, unitIndex);
  if (!t || !id) return { error: 'not-found' };
  if (Math.hypot(c.x - a.x, c.y - a.y) < 0.5) return { error: 'nothing' };
  return cutTeilungFieldChord(t, id, a, c, { niaRatio: teilungNiaRatio(b as never, blockIndex) });
}
export function cutUnit(b: BuildingObject, blockIndex: number, unitIndex: number, a: Point2, c: Point2): DivisionEditResult {
  const r = previewCut(b, blockIndex, unitIndex, a, c);
  if ('error' in r) return r;
  return { building: withTeilungVolumes(b, blockIndex, r.teilung), teilung: r.teilung };
}

/** Einrastpunkt der Schnittlinie auf der Kontur einer Wohnung */
export interface CutSnap {
  p: Point2;
  /** Eckpunkt, rechtwinklig (zur Kante am Anfang oder zur getroffenen Kante), Kantenpunkt */
  kind: 'vertex' | 'square' | 'edge';
  blockIndex: number;
  unitIndex: number;
  /** Kante, auf der der Punkt liegt */
  edge: [Point2, Point2];
}
const nearestOnSeg = (q: Point2, a: Point2, b: Point2): { p: Point2; t: number; d: number; len: number } => {
  const vx = b.x - a.x, vy = b.y - a.y;
  const len = Math.hypot(vx, vy);
  const t = len < EPS ? 0 : Math.max(0, Math.min(len, ((q.x - a.x) * vx + (q.y - a.y) * vy) / len));
  const p = len < EPS ? a : { x: a.x + (vx / len) * t, y: a.y + (vy / len) * t };
  return { p, t, d: Math.hypot(q.x - p.x, q.y - p.y), len };
};
const pointIn = (q: Point2, r: readonly Point2[]): boolean => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};
/** Kanten der Kacheln einer Wohnung */
function unitEdges(t: Teilung, unitIndex: number): [Point2, Point2][] {
  const f = t.fields[unitIndex];
  if (!f) return [];
  return f.rects.flatMap((r) => r.map((p, i) => [p, r[(i + 1) % r.length]!] as [Point2, Point2])).filter(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y) > 0.05);
}

/**
 * Einrasten der Schnittlinie (gebäude-lokale Meter, `tol` = Fangradius in m). Ohne `from`: Anfang – der nächste Eckpunkt oder
 * Kantenpunkt einer Wohnung der Abschnitte `blocks` im Fangradius. Mit `from`: Ende auf der Kontur derselben Wohnung – Eckpunkt im
 * Fangradius, sonst ein Punkt, an dem der Schnitt rechtwinklig steht (zur Kante am Anfang oder zur getroffenen Kante), sonst der
 * nächste Kantenpunkt (immer, auch außerhalb des Fangradius). Kantenpunkte rasten auf 12,5 cm vom nächsten Eckpunkt (`free`: 1 cm).
 */
export function cutSnap(b: BuildingObject, blocks: readonly number[], q: Point2, tol: number, from?: CutSnap, free = false): CutSnap | null {
  const grid = free ? 0.01 : DIVISION_GRID_M;
  const onEdge = (e: [Point2, Point2], k: number, u: number): CutSnap | null => {
    const n = nearestOnSeg(q, e[0], e[1]);
    const fromA = n.t <= n.len / 2;
    const dist = Math.round((fromA ? n.t : n.len - n.t) / grid) * grid;
    const tt = Math.max(0, Math.min(n.len, fromA ? dist : n.len - dist));
    const ux = (e[1].x - e[0].x) / (n.len || 1), uy = (e[1].y - e[0].y) / (n.len || 1);
    return { p: { x: e[0].x + ux * tt, y: e[0].y + uy * tt }, kind: 'edge', blockIndex: k, unitIndex: u, edge: e };
  };
  if (!from) {
    let best: { s: CutSnap; d: number } | null = null;
    // gemeinsame Kante zweier Wohnungen: die, in der der Zeiger steht (5 cm Abstandsvorteil)
    const bias = (k: number, u: number) => {
      const f = teilungOf(b, k)?.fields[u];
      return f && f.rects.some((r) => pointIn(q, r)) ? -0.05 : 0;
    };
    for (const k of blocks) {
      const t = teilungOf(b, k);
      if (!t) continue;
      t.fields.forEach((_, u) => {
        const bu = bias(k, u);
        for (const e of unitEdges(t, u)) {
          const dv = Math.hypot(e[0].x - q.x, e[0].y - q.y);
          // Eckpunkte vor Kantenpunkten: im Fangradius gewinnt ein Eckpunkt auch gegen eine nähere Kante
          if (dv <= tol && (!best || best.s.kind !== 'vertex' || dv + bu < best.d)) best = { s: { p: { ...e[0] }, kind: 'vertex', blockIndex: k, unitIndex: u, edge: e }, d: dv + bu };
          const n = nearestOnSeg(q, e[0], e[1]);
          if (n.d <= tol && (!best || (best.s.kind !== 'vertex' && n.d + bu < best.d))) best = { s: onEdge(e, k, u)!, d: n.d + bu };
        }
      });
    }
    return best ? (best as { s: CutSnap }).s : null;
  }
  const t = teilungOf(b, from.blockIndex);
  if (!t) return null;
  const a = from.p;
  const edges = unitEdges(t, from.unitIndex).filter((e) => nearestOnSeg(a, e[0], e[1]).d > 0.01);
  if (!edges.length) return null;
  // 1) Eckpunkt im Fangradius
  let vBest: { s: CutSnap; d: number } | null = null;
  for (const e of edges) {
    const d = Math.hypot(e[0].x - q.x, e[0].y - q.y);
    if (d <= tol && Math.hypot(e[0].x - a.x, e[0].y - a.y) > 0.3 && (!vBest || d < vBest.d)) vBest = { s: { p: { ...e[0] }, kind: 'vertex', blockIndex: from.blockIndex, unitIndex: from.unitIndex, edge: e }, d };
  }
  if (vBest) return vBest.s;
  // 2) rechtwinklig: zur Kante am Anfang (Gerade durch a quer zu ihr) oder zur getroffenen Kante (Lot von a)
  const se = from.edge;
  const sl = Math.hypot(se[1].x - se[0].x, se[1].y - se[0].y) || 1;
  const w = { x: -(se[1].y - se[0].y) / sl, y: (se[1].x - se[0].x) / sl };
  let sBest: { s: CutSnap; d: number } | null = null;
  for (const e of edges) {
    // [Punkt, Vorteil]: rechtwinklig zur Anfangskante geht bei fast parallelen Kanten vor (3 cm)
    const cands: [Point2, number][] = [];
    const ex = e[1].x - e[0].x, ey = e[1].y - e[0].y;
    const den = w.x * ey - w.y * ex;
    if (Math.abs(den) > EPS) {
      const s = ((e[0].x - a.x) * ey - (e[0].y - a.y) * ex) / den;
      const r = ((e[0].x - a.x) * w.y - (e[0].y - a.y) * w.x) / den;
      if (r >= -EPS && r <= 1 + EPS && Math.abs(s) > 0.3) cands.push([{ x: a.x + w.x * s, y: a.y + w.y * s }, 0.03]);
    }
    const foot = nearestOnSeg(a, e[0], e[1]);
    if (foot.t > 0.01 && foot.t < foot.len - 0.01 && foot.d > 0.3) cands.push([foot.p, 0]);
    for (const [c, adv] of cands) {
      const d = Math.hypot(c.x - q.x, c.y - q.y) - adv;
      if (d <= tol * 1.5 && (!sBest || d < sBest.d)) sBest = { s: { p: c, kind: 'square', blockIndex: from.blockIndex, unitIndex: from.unitIndex, edge: e }, d };
    }
  }
  if (sBest) return sBest.s;
  // 3) nächster Kantenpunkt
  let eBest: { e: [Point2, Point2]; d: number } | null = null;
  for (const e of edges) {
    const d = nearestOnSeg(q, e[0], e[1]).d;
    if (!eBest || d < eBest.d) eBest = { e, d };
  }
  return eBest ? onEdge(eBest.e, from.blockIndex, from.unitIndex) : null;
}

/** Kacheln einer Wohnung (Umriss für die Hervorhebung beim Schneiden) */
export function unitRings(b: BuildingObject, blockIndex: number, unitIndex: number): Point2[][] {
  return (teilungOf(b, blockIndex)?.fields[unitIndex]?.rects ?? []) as Point2[][];
}

/** zwei benachbarte Wohnungen zusammenlegen */
export function mergeUnits(b: BuildingObject, blockIndex: number, unitA: number, unitB: number): DivisionEditResult {
  const t = teilungOf(b, blockIndex);
  const a = t && fieldIdAt(t, unitA);
  const c = t && fieldIdAt(t, unitB);
  if (!t || !a || !c) return { error: 'not-found' };
  const r = mergeTeilungFields(t, a, c, { niaRatio: teilungNiaRatio(b as never, blockIndex) });
  if ('error' in r) return { error: r.error };
  return { building: withTeilungVolumes(b, blockIndex, r.teilung), teilung: r.teilung };
}

/** Wohnungstyp setzen */
export function setUnitType(b: BuildingObject, blockIndex: number, unitIndex: number, unitType: 'Studio' | '1-bed' | '2-bed' | '3-bed' | '4-bed'): DivisionEditResult {
  const t = teilungOf(b, blockIndex);
  const id = t && fieldIdAt(t, unitIndex);
  if (!t || !id) return { error: 'not-found' };
  const r = setTeilungFieldType(t, id, unitType);
  if ('error' in r) return { error: r.error };
  return { building: withTeilungVolumes(b, blockIndex, r.teilung), teilung: r.teilung };
}

/** Hat ein Abschnitt eine händische Teilung? */
export const hasUserDivision = (b: BuildingObject | null | undefined, blockIndex: number): boolean => !!(b && teilungOf(b, blockIndex)?.user);

/** Händische Teilung aller Abschnitte aufheben (die Neuberechnung danach teilt wieder automatisch) */
export function withoutUserDivisions(b: BuildingObject): BuildingObject {
  if (b.detailing.type !== 'detailed') return b;
  const blocks: unknown[] = b.detailing.blocks.map((bl) => (bl.teilung && (bl.teilung as Teilung).user ? { ...bl, teilung: releaseUserTeilung(bl.teilung as Teilung) } : bl));
  return { ...b, detailing: { ...b.detailing, blocks } } as BuildingObject;
}
