// Stützenraster der Tiefgarage (Dok. 116, Stufe D): eigenes Raster aus den Platzmaßen, Kurzspann.
//
// Längs der Reihe steht eine Stütze in der Fuge nach je drei Plätzen: Feld = Stütze + 2 × Randplatz (an der Stütze begrenzt) +
// Mittelplatz (frei), in der Stufe Empfehlung 0,40 + 2,60 + 2,50 + 2,60 = 8,10 m. Quer zur Gasse sitzt die Stütze im Platzstreifen,
// 0,80–1,20 m hinter der Gassenkante (Kurzspann: Gasse und Einparken bleiben frei). Alle Reihen einer Richtung teilen dieselbe
// Rasterlage (durchgehende Achsen); gesucht wird die Lage mit den meisten Plätzen.
//
// Umgesetzt als Nachlauf über ein fertiges Layout: jede Reihe senkrechter Plätze wird zwischen ihren Enden mit Stützen neu gepackt
// (Breite nach Lage wie in fitSpotWidths). Schräg- und Längsparker bleiben ohne Stützen.

import { add, dot, mul, sub, type V } from './geometry.js';

export interface ColumnGrid {
  /** Stützenquerschnitt (m, quadratisch) */
  width: number;
  /** Plätze je Feld */
  bay: number;
  /** Achse hinter der Gassenkante (m, Mitte der Stütze) */
  setback: number;
}

export const COLUMN_GRID_DEFAULT: ColumnGrid = { width: 0.4, bay: 3, setback: 1.0 };

/** Feldlänge längs der Reihe: Stütze + 2 Randplätze + (bay − 2) freie Plätze */
export function columnPitch(grid: ColumnGrid, edge: { one: number }, free: number): number {
  return grid.width + 2 * edge.one + Math.max(0, grid.bay - 2) * free;
}

interface Row {
  /** Richtung längs (normiert, kanonisch auf [0°, 180°)), Tiefenrichtung (zur Rückseite) */
  t: V;
  n: V;
  /** Lage der Front (dot(front, nCanon)) und Tiefe */
  depth: number;
  front0: V;
  u0: number;
  u1: number;
  /** Enden begrenzt (Wand/Kern/Rampe näher als gap) */
  b0: boolean;
  b1: boolean;
  /** Platzrichtung wie im Original (t läuft von sp[0] nach sp[1] oder umgekehrt) */
  flip: boolean;
  /** ursprüngliche Plätze */
  spots: V[][];
}

const ANG_TOL = 1e-3;

/** Reihen senkrechter Plätze: gleiche Richtung, gleiche Frontlinie, lückenlos (≤ 0,30 m) aneinander */
function rowsOf(spots: V[][], sideGaps: (sp: V[]) => [number, number], gap: number): { rows: Row[]; rest: V[][] } {
  const rest: V[][] = [];
  const groups = new Map<string, { sp: V[]; t: V; n: V; flip: boolean; a: number; b: number }[]>();
  for (const sp of spots) {
    if (sp.length !== 4) { rest.push(sp); continue; }
    const f = sub(sp[1]!, sp[0]!), s = sub(sp[3]!, sp[0]!);
    const fl = Math.hypot(f.x, f.y), sl = Math.hypot(s.x, s.y);
    if (fl < 1e-6 || sl < 1e-6 || fl > 1.8 * sl || Math.abs(dot(f, s)) / (fl * sl) > ANG_TOL * 50) { rest.push(sp); continue; }
    let t = mul(f, 1 / fl), flip = false;
    const ang = Math.atan2(t.y, t.x);
    if (ang < -ANG_TOL || ang >= Math.PI - ANG_TOL) { t = mul(t, -1); flip = true; }
    const n = mul(s, 1 / sl);
    const key = `${Math.atan2(t.y, t.x).toFixed(3)}|${Math.atan2(n.y, n.x).toFixed(2)}|${dot(sp[0]!, n).toFixed(2)}|${sl.toFixed(2)}`;
    const a = Math.min(dot(sp[0]!, t), dot(sp[1]!, t)), b = Math.max(dot(sp[0]!, t), dot(sp[1]!, t));
    let g = groups.get(key);
    if (!g) groups.set(key, (g = []));
    g.push({ sp, t, n, flip, a, b });
  }
  const rows: Row[] = [];
  for (const g of groups.values()) {
    g.sort((x, y) => x.a - y.a);
    let cur: typeof g = [];
    const flush = () => {
      if (!cur.length) return;
      const first = cur[0]!, last = cur[cur.length - 1]!;
      const t = first.t, n = first.n;
      // Enden: die äußere Längsseite des ersten bzw. letzten Platzes
      const gL = sideGaps(first.sp), gR = sideGaps(last.sp);
      const lowGap = first.flip ? gL[1] : gL[0], highGap = last.flip ? gR[0] : gR[1];
      const depth = Math.hypot(first.sp[3]!.x - first.sp[0]!.x, first.sp[3]!.y - first.sp[0]!.y);
      // Frontpunkt bei u = 0 auf der Frontlinie
      const p0 = first.sp[0]!;
      const front0 = sub(p0, mul(t, dot(p0, t)));
      rows.push({ t, n, depth, front0, u0: first.a, u1: last.b, b0: lowGap < gap - 1e-6, b1: highGap < gap - 1e-6, flip: first.flip, spots: cur.map((c) => c.sp) });
      cur = [];
    };
    for (const e of g) {
      if (cur.length && e.a > cur[cur.length - 1]!.b + 0.3) flush();
      cur.push(e);
    }
    flush();
  }
  return { rows, rest };
}

/** Breiten in einer Zelle [c0, c1] mit begrenzten Enden: so viele Plätze wie möglich */
function packCell(c0: number, c1: number, bl: boolean, br: boolean, edge: { one: number; both: number }, free: number): [number, number][] {
  const L = c1 - c0 + 1e-9;
  const wl = bl ? edge.one : free, wr = br ? edge.one : free;
  let n = 0;
  if (L >= (bl && br ? edge.both : bl || br ? edge.one : free)) n = 1;
  if (L >= wl + wr) n = 2 + Math.floor((L - wl - wr) / free);
  if (n === 0) return [];
  const out: [number, number][] = [];
  if (n === 1) {
    const w1 = bl && br ? edge.both : bl || br ? edge.one : free;
    return [br && !bl ? [c1 - w1, c1] : [c0, c0 + w1]];
  }
  let x = c0;
  for (let i = 0; i < n; i++) {
    const w = i === 0 ? wl : i === n - 1 ? wr : free;
    out.push([x, x + w]);
    x += w;
  }
  // Rest an die begrenzte Seite rücken (der Platz dort bleibt an Stütze/Wand)
  const slack = c1 - x;
  if (slack > 1e-6 && br && !bl) return out.map(([a, b]) => [a + slack, b + slack]);
  return out;
}

export interface ColumnResult {
  spots: V[][];
  columns: V[][];
}

/**
 * Stützen in ein Layout setzen: Reihen neu packen, Stützenquerschnitte zurück
 * @param sideGaps Abstand der beiden Längsseiten eines Platzes zum nächsten Bauteil (spotSideGaps)
 */
export function placeColumns(spots: V[][], sideGaps: (sp: V[]) => [number, number], edge: { one: number; both: number; gap: number }, free: number, grid: ColumnGrid = COLUMN_GRID_DEFAULT): ColumnResult {
  const { rows, rest } = rowsOf(spots, sideGaps, edge.gap);
  if (!rows.length) return { spots, columns: [] };
  const pitch = columnPitch(grid, edge, free);
  const cw = grid.width;
  // je Richtung eine Rasterlage
  const byDir = new Map<string, Row[]>();
  for (const r of rows) {
    const k = Math.atan2(r.t.y, r.t.x).toFixed(3);
    let l = byDir.get(k);
    if (!l) byDir.set(k, (l = []));
    l.push(r);
  }
  const outSpots: V[][] = [...rest];
  const columns: V[][] = [];
  for (const rs of byDir.values()) {
    let best: { n: number; cells: { r: Row; xs: [number, number][]; cols: number[] }[] } | null = null;
    const PH = 24;
    for (let k = 0; k < PH; k++) {
      const phase = (k / PH) * pitch;
      let n = 0;
      const cells: { r: Row; xs: [number, number][]; cols: number[] }[] = [];
      for (const r of rs) {
        // Stützenachsen in der Reihe (nur innen: mindestens ein Platz Platz bis zum Ende)
        const cols: number[] = [];
        for (let x = phase + Math.ceil((r.u0 - phase) / pitch) * pitch; x < r.u1; x += pitch)
          if (x - cw / 2 > r.u0 + free * 0.9 && x + cw / 2 < r.u1 - free * 0.9) cols.push(x);
        const bounds: [number, boolean][] = [[r.u0, r.b0], ...cols.flatMap((x) => [[x - cw / 2, true], [x + cw / 2, true]] as [number, boolean][]), [r.u1, r.b1]];
        const xs: [number, number][] = [];
        for (let i = 0; i + 1 < bounds.length; i += 2) xs.push(...packCell(bounds[i]![0], bounds[i + 1]![0], bounds[i]![1], bounds[i + 1]![1], edge, free));
        // eine Stütze ohne Platz an einer Seite ist überflüssig
        const used = cols.filter((x) => xs.some(([a, b]) => Math.abs(b - (x - cw / 2)) < 1e-6 || Math.abs(a - (x + cw / 2)) < 1e-6));
        n += xs.length;
        cells.push({ r, xs, cols: used });
      }
      if (!best || n > best.n) best = { n, cells };
    }
    for (const { r, xs, cols } of best!.cells) {
      const back = mul(r.n, r.depth);
      for (const [a, b] of xs) {
        const p0 = add(r.front0, mul(r.t, a)), p1 = add(r.front0, mul(r.t, b));
        // Eckfolge wie im Original: [Front-Anfang, Front-Ende, Rücken-Ende, Rücken-Anfang]
        outSpots.push(r.flip ? [p1, p0, add(p0, back), add(p1, back)] : [p0, p1, add(p1, back), add(p0, back)]);
      }
      for (const x of cols) {
        const c = add(add(r.front0, mul(r.t, x)), mul(r.n, grid.setback));
        const ht = mul(r.t, cw / 2), hn = mul(r.n, cw / 2);
        columns.push([sub(sub(c, ht), hn), sub(add(c, ht), hn), add(add(c, ht), hn), add(sub(c, ht), hn)]);
      }
    }
  }
  return { spots: outSpots, columns };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Barrierefreie Plätze (Dok. 116, Stufe F): 1 je angefangene 50 Plätze, mindestens 1 (Vorgabe, wo Satzung und Landesprofil nichts
// sagen); 3,50 m breit. Liegen im 1. UG so nah wie möglich am Kern, bevorzugt am Reihenende an Wand oder Stütze (dort ist die
// Begrenzung egal, die Bewegungsfläche gehört zum Platz). Ein barrierefreier Platz entsteht aus zwei Nachbarplätzen der Reihe; der
// Rest des zweiten bleibt frei.
// ---------------------------------------------------------------------------------------------------------------------------------

export const ACCESSIBLE_PER_SPOTS = 50;
/** Breite eines barrierefreien Platzes (m, DIN 18040 / GaVO) */
export const ACCESSIBLE_W = 3.5;

/** Anzahl barrierefreier Plätze für so viele Plätze insgesamt */
export function accessibleCount(totalSpots: number): number {
  return totalSpots > 0 ? Math.max(1, Math.ceil(totalSpots / ACCESSIBLE_PER_SPOTS)) : 0;
}

/**
 * barrierefreie Plätze setzen
 * @param targets Punkte, zu denen der Weg kurz sein soll (Kerne/Schleusen)
 * @returns die Plätze (barrierefreie ersetzen je zwei) und die Nummern der barrierefreien
 */
export function placeAccessible(spots: V[][], n: number, targets: V[], sideGaps: (sp: V[]) => [number, number], width = ACCESSIBLE_W, gap = 0.1): { spots: V[][]; accessible: number[] } {
  if (n <= 0 || !targets.length || spots.length < 2) return { spots, accessible: [] };
  const cen = (q: V[]) => ({ x: (q[0]!.x + q[1]!.x + q[2]!.x + q[3]!.x) / 4, y: (q[0]!.y + q[1]!.y + q[2]!.y + q[3]!.y) / 4 });
  const near = (q: V[]) => Math.min(...targets.map((t) => Math.hypot(cen(q).x - t.x, cen(q).y - t.y)));
  const len = (a: V, b: V) => Math.hypot(b.x - a.x, b.y - a.y);
  const list = spots.slice();
  const acc: V[][] = [];
  const used = new Set<V[]>();
  for (let k = 0; k < n; k++) {
    let best: { a: V[]; b: V[]; q: V[]; score: number } | null = null;
    for (const a of list) {
      if (a.length !== 4 || used.has(a)) continue;
      const fa = len(a[0]!, a[1]!), da = len(a[0]!, a[3]!);
      if (fa > 1.8 * da) continue; // Längsparker nicht
      const t = { x: (a[1]!.x - a[0]!.x) / fa, y: (a[1]!.y - a[0]!.y) / fa };
      const [gl, gr] = sideGaps(a);
      for (const b of list) {
        if (b === a || b.length !== 4 || used.has(b)) continue;
        // Nachbar an der rechten (1–2) oder linken (0–3) Längsseite, gleiche Front
        const right = len(a[1]!, b[0]!) < 0.05 && len(a[2]!, b[3]!) < 0.05, left = len(a[0]!, b[1]!) < 0.05 && len(a[3]!, b[2]!) < 0.05;
        if (!right && !left) continue;
        const fb = len(b[0]!, b[1]!);
        if (fa + fb < width - 1e-6) continue;
        // vom äußeren Rand von a aus `width` breit in Richtung b
        const d = sub(a[3]!, a[0]!);
        const s0 = right ? a[0]! : sub(a[1]!, mul(t, width));
        const s1 = add(s0, mul(t, width));
        const q = [s0, s1, add(s1, d), add(s0, d)];
        const outerBounded = (right ? gl : gr) < gap - 1e-6;
        const score = near(a) + (outerBounded ? 0 : 6);
        if (!best || score < best.score) best = { a, b, q, score };
      }
    }
    if (!best) break;
    used.add(best.a); used.add(best.b);
    acc.push(best.q);
  }
  const out = list.filter((q) => !used.has(q));
  const start = out.length;
  out.push(...acc);
  return { spots: out, accessible: acc.map((_, i) => start + i) };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Abfangungen (Dok. 116, Stufe E): die tragenden Wände der Häuser über der Garage (Wohnungstrennwände und Kernwände des untersten
// Wohngeschosses) gegen das Stützenraster. Eine Wand, die auf keiner Stützenachse steht (parallel, ≤ 0,30 m daneben, eine Stütze in
// ihrer Nähe), braucht eine Abfangung – gemeldet mit Anzahl und Länge als Kostenhinweis.
// ---------------------------------------------------------------------------------------------------------------------------------

export interface TransferReport {
  /** tragende Wände über der Garage (≥ 1,5 m) und davon ohne Stützenachse */
  walls: number;
  unsupported: number;
  /** Länge der Wände ohne Stützenachse (m) */
  lengthM: number;
  /** die Wände ohne Stützenachse (Weltkoordinaten, zum Zeichnen) */
  segs: [V, V][];
}

const WALL_MIN = 1.5;
const AXIS_TOL = 0.3;

/**
 * gemeinsame Kanten benachbarter Wohnungen (Trennwände): gegenläufige, parallele Kanten im Abstand ≤ 0,5 m, ihr überlappender Teil
 * @param units Umrisse der Wohnungen eines Geschosses
 */
export function partyWalls(units: V[][]): [V, V][] {
  const out: [V, V][] = [];
  const edges = units.map((u) => u.map((a, i) => [a, u[(i + 1) % u.length]!] as [V, V]));
  for (let i = 0; i < units.length; i++)
    for (let j = i + 1; j < units.length; j++)
      for (const [a, b] of edges[i]!)
        for (const [c, d] of edges[j]!) {
          const L = Math.hypot(b.x - a.x, b.y - a.y);
          if (L < 0.5) continue;
          const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
          const e = { x: d.x - c.x, y: d.y - c.y }, M = Math.hypot(e.x, e.y);
          if (M < 0.5 || Math.abs(t.x * e.y - t.y * e.x) / M > 0.02) continue; // nicht parallel
          const off = Math.abs(-t.y * (c.x - a.x) + t.x * (c.y - a.y));
          if (off > 0.5) continue;
          const s0 = 0, s1 = L, u0 = t.x * (c.x - a.x) + t.y * (c.y - a.y), u1 = t.x * (d.x - a.x) + t.y * (d.y - a.y);
          const lo = Math.max(s0, Math.min(u0, u1)), hi = Math.min(s1, Math.max(u0, u1));
          if (hi - lo < WALL_MIN) continue;
          out.push([{ x: a.x + t.x * lo, y: a.y + t.y * lo }, { x: a.x + t.x * hi, y: a.y + t.y * hi }]);
        }
  return out;
}

/** Wände gegen die Stützenachsen prüfen (nur Wände, deren Mitte `inside` erfüllt) */
export function transferWalls(walls: [V, V][], columns: V[][], inside: (p: V) => boolean): TransferReport {
  const rep: TransferReport = { walls: 0, unsupported: 0, lengthM: 0, segs: [] };
  // Achsen je Stütze: durch die Mitte, in Richtung ihrer beiden Kanten
  const axes = columns.filter((c) => c.length === 4).flatMap((c) => {
    const m = { x: (c[0]!.x + c[2]!.x) / 2, y: (c[0]!.y + c[2]!.y) / 2 };
    return [sub(c[1]!, c[0]!), sub(c[3]!, c[0]!)].map((e) => { const l = Math.hypot(e.x, e.y) || 1; return { m, t: { x: e.x / l, y: e.y / l } }; });
  });
  for (const [a, b] of walls) {
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (L < WALL_MIN || !inside(mid)) continue;
    rep.walls++;
    const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const ok = axes.some((ax) => {
      if (Math.abs(ax.t.x * t.y - ax.t.y * t.x) > 0.09) return false; // > 5°
      if (Math.abs(-t.y * (ax.m.x - a.x) + t.x * (ax.m.y - a.y)) > AXIS_TOL) return false;
      const s = t.x * (ax.m.x - a.x) + t.y * (ax.m.y - a.y);
      return s > -4 && s < L + 4; // eine Stütze auf der Wandlinie in ihrer Nähe
    });
    if (!ok) { rep.unsupported++; rep.lengthM += L; rep.segs.push([a, b]); }
  }
  rep.lengthM = Math.round(rep.lengthM * 10) / 10;
  return rep;
}
