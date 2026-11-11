/**
 * Winkelausgleich an einer schiefen Ecke (Nutzer 11.11.2026, Regel E5: „Der leicht spitze Winkel wird über die
 * durchgesteckte Wohnung ausgeglichen“). Der Generator rechnet nur rechtwinklig. Ein Block mit genau einem Knick, der
 * höchstens MAX_SKEW_DEG von 90° abweicht, wird deshalb
 *
 *   1. rechtwinklig gerechnet (`rectifyBend`: der Schenkel nach dem Knick wird um Δ um den Knickpunkt gedreht) – mit
 *      Eckkern und Eckwohnung wie jedes L, und
 *   2. danach zurückgedreht (`skewDTO`): das Gelenk (Eckquadrat) bleibt in der Lage des ersten Schenkels, der zweite
 *      Schenkel kommt starr in seine echte Lage; dazwischen liegt die erste Wohnung des zweiten Schenkels als Übergang –
 *      sie wird zum Trapez und schließt den Keil. Kerne, Bäder, Flure der übrigen Wohnungen bleiben rechtwinklig.
 *
 * Gedreht wird um die Ecke des Gelenks auf der Seite, die sich beim Zurückdrehen schließen würde; auf der anderen Seite
 * öffnet sich der Keil und wird vom Übergang gefüllt. Strecken, die die Übergangsgrenzen kreuzen, werden dort geteilt.
 */
import type { BlockGeometry, PtM } from './adapter';

/** größte Abweichung vom rechten Winkel, die über eine Trapezwohnung ausgeglichen wird (darüber: Ecke teilen) */
export const MAX_SKEW_DEG = 15;
/** kleinste Abweichung, ab der ausgeglichen wird (darunter gilt der Knick als rechtwinklig) */
export const MIN_SKEW_DEG = 1;
/** Breite des Übergangs, wenn keine Wohnung an der Gelenkgrenze gefunden wird (m) */
const DEFAULT_TRANSITION_M = 6;

export interface SkewBend {
  /** Index des Knicks in der rechtwinkligen Mittellinie `cl` */
  index: number;
  /** rechtwinklige Mittellinie (gebäudelokale Meter) – ordnet Punkte den Schenkeln vor/nach dem Knick zu */
  cl: PtM[];
  /** Knickpunkt (Mittellinie, gebäudelokale Meter) */
  K: PtM;
  /** Richtung des ersten Schenkels (Einheitsvektor) */
  dA: PtM;
  /** Richtung des zweiten Schenkels in der rechtwinkligen Fassung */
  dBrect: PtM;
  /** Drehung rechtwinklig → echt (Bogenmaß, gegen den Uhrzeigersinn positiv) */
  delta: number;
  /** halbe Gebäudetiefe (m) */
  h: number;
}

const sub = (a: PtM, b: PtM): PtM => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: PtM, b: PtM): number => a.x * b.x + a.y * b.y;
const unit = (a: PtM): PtM => {
  const l = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / l, y: a.y / l };
};
const rot = (p: PtM, c: PtM, a: number): PtM => {
  const s = Math.sin(a);
  const co = Math.cos(a);
  const d = sub(p, c);
  return { x: c.x + d.x * co - d.y * s, y: c.y + d.x * s + d.y * co };
};
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * Block mit leicht schiefen Knicken (je ≤ MAX_SKEW_DEG neben 90°) → rechtwinklige Fassung + Knickdaten (in der Reihenfolge
 * der Mittellinie); null, wenn kein Knick auszugleichen ist oder einer zu schief ist.
 */
export function rectifyBends(block: BlockGeometry): { block: BlockGeometry; bends: SkewBend[] } | null {
  const pts = block.centerline.map((p) => ({ ...p }));
  if (pts.length < 3) return null;
  const raw: Omit<SkewBend, 'cl'>[] = [];
  for (let k = 1; k < pts.length - 1; k++) {
    const K = pts[k]!;
    const dA = unit(sub(K, pts[k - 1]!));
    const dB = unit(sub(pts[k + 1]!, K));
    const cross = dA.x * dB.y - dA.y * dB.x;
    const turnDeg = (Math.acos(Math.max(-1, Math.min(1, dot(dA, dB)))) * 180) / Math.PI;
    const dev = Math.abs(turnDeg - 90);
    if (turnDeg < 45) continue; // (nahezu) gerade – kein Eckknick
    if (dev < MIN_SKEW_DEG) continue;
    if (dev > MAX_SKEW_DEG) return null;
    const sgn = cross > 0 ? 1 : -1;
    const dBrect = { x: -sgn * dA.y, y: sgn * dA.x };
    const delta = Math.atan2(dBrect.x * dB.y - dBrect.y * dB.x, dot(dBrect, dB));
    // alle folgenden Punkte um −delta um K drehen (rechtwinklige Fassung)
    for (let j = k + 1; j < pts.length; j++) pts[j] = round3(rot(pts[j]!, K, -delta));
    raw.push({ index: k, K: { ...K }, dA, dBrect, delta, h: block.width / 2 });
  }
  if (!raw.length) return null;
  const cl = pts.map((p) => ({ ...p }));
  return { block: { ...block, centerline: pts }, bends: raw.map((b) => ({ ...b, cl })) };
}

/** Kompatibel: genau ein Knick */
export function rectifyBend(block: BlockGeometry): { block: BlockGeometry; bend: SkewBend } | null {
  if (block.centerline.length !== 3) return null;
  const r = rectifyBends(block);
  return r && r.bends.length === 1 ? { block: r.block, bend: r.bends[0]! } : null;
}

const round3 = (p: PtM): PtM => ({ x: r3(p.x), y: r3(p.y) });

/** Zurückdrehen aller Knicke, letzter zuerst (frühere Drehungen nehmen spätere Schenkel starr mit). */
export function skewDTOAll<T>(dto: T, bends: readonly SkewBend[]): T {
  let out = dto;
  for (const b of [...bends].reverse()) out = skewDTO(out, b);
  return out;
}

type Walk = (v: unknown) => unknown;

/**
 * Bildet einen platzierten Plan (rechtwinklige Fassung, gebäudelokale Meter) in die echte Lage ab. Erwartet die
 * FloorPlanDTO-Form ({x, y}-Punkte; Polygone als Punktlisten; Wände/Öffnungen als {a, b}).
 */
export function skewDTO<T>(dto: T, bend: SkewBend): T {
  const { K, dA, dBrect, delta, h } = bend;
  // Rahmen des zweiten Schenkels: s längs (ab Knickpunkt), t quer (links positiv)
  const tDir = { x: -dBrect.y, y: dBrect.x };
  const sOf = (p: PtM) => dot(sub(p, K), dBrect);
  const tOf = (p: PtM) => dot(sub(p, K), tDir);
  // Gelenkgrenze: das Eckquadrat reicht bis s = h (Außenkante des ersten Schenkels in Richtung B)
  const s0 = h;
  // Drehpunkt: Ecke des Gelenks auf der Seite, die sich schließen würde. Linksdrehung des zweiten Schenkels gegenüber
  // der Senkrechten (delta > 0) schließt die linke Seite (t > 0) – dort drehen, rechts öffnet sich der Keil.
  const side = delta > 0 ? 1 : -1;
  const pivot = { x: K.x + dBrect.x * s0 + tDir.x * side * h, y: K.y + dBrect.y * s0 + tDir.y * side * h };
  void dA;

  let s1 = s0 + DEFAULT_TRANSITION_M;

  // Schenkel nach dem Knick: nächstes Mittellinien-Segment mit Index ≥ bend.index
  const cl = bend.cl;
  const segOf = (p: PtM): number => {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i + 1 < cl.length; i++) {
      const a = cl[i]!;
      const b = cl[i + 1]!;
      const d = sub(b, a);
      const l2 = dot(d, d) || 1;
      const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / l2));
      const q = { x: a.x + d.x * t, y: a.y + d.y * t };
      const dd = Math.hypot(p.x - q.x, p.y - q.y);
      if (dd < bd - 1e-9) {
        bd = dd;
        best = i;
      }
    }
    return best;
  };
  const after = (p: PtM) => segOf(p) >= bend.index;
  // Übergangsbreite: die Wohnung(en) des zweiten Schenkels an der Gelenkgrenze (größte Ausdehnung in s)
  const units = (dto as { variants?: { units?: { polygon: PtM[] }[] }[] }).variants?.[0]?.units ?? [];
  let best = 0;
  for (const u of units) {
    const ss = u.polygon.map(sOf);
    const lo = Math.min(...ss);
    const hi = Math.max(...ss);
    const tt = u.polygon.map(tOf);
    if (Math.max(...tt.map(Math.abs)) > h + 1 || !u.polygon.every(after)) continue;
    if (Math.abs(lo - s0) < 0.6 && hi - s0 > 2 && hi - s0 < 14) best = Math.max(best, hi - s0);
  }
  if (best > 0) s1 = s0 + best;
  const map = (p: PtM): PtM => {
    const s = sOf(p);
    if (s <= s0 + 1e-9 || !after(p)) return p;
    if (s >= s1 - 1e-9) return round(rot(p, pivot, delta));
    // Übergang: zwischen s0 und s1 linear vom Gelenk (keine Drehung) zum zweiten Schenkel (volle Drehung). Auf jeder
    // Querlinie s = const starr, daher bleiben Querwände gerade; die Fassaden werden zu Geraden zwischen den Enden.
    const f = (s - s0) / (s1 - s0);
    return round(rot(p, pivot, delta * f));
  };
  const round = (p: PtM): PtM => ({ x: r3(p.x), y: r3(p.y) });

  /** Punkte einer Kette an den Übergangsgrenzen ergänzen (damit Strecken dort knicken) */
  const densify = (pts: PtM[], closed: boolean): PtM[] => {
    const out: PtM[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i]!;
      out.push(a);
      if (!closed && i === n - 1) break;
      const b = pts[(i + 1) % n]!;
      const sa = sOf(a);
      const sb = sOf(b);
      const cuts = [s0, s1].filter((c) => (sa - c) * (sb - c) < 0).map((c) => (c - sa) / (sb - sa)).sort((x, y) => x - y);
      for (const k of cuts) out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
    }
    return out;
  };
  const isPt = (v: unknown): v is PtM => !!v && typeof v === 'object' && Object.keys(v).length === 2 && typeof (v as PtM).x === 'number' && typeof (v as PtM).y === 'number';
  const isPtList = (v: unknown): v is PtM[] => Array.isArray(v) && v.length > 0 && v.every(isPt);

  const walk: Walk = (v) => {
    if (isPtList(v)) return densify(v, v.length > 2).map(map);
    if (Array.isArray(v)) return v.flatMap((x) => (isSegment(x) ? splitSegment(x) : [walk(x)]));
    if (isPt(v)) return map(v);
    if (v && typeof v === 'object') {
      // Zeichnungslinien (k = 'line') sind offene Ketten
      const o = v as { k?: unknown; p?: unknown };
      if (o.k === 'line' && isPtList(o.p)) return { ...o, p: densify(o.p, false).map(map) };
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x);
      return out;
    }
    return v;
  };
  /** Wand {a, b, …}: an den Übergangsgrenzen in Stücke teilen, jedes Stück abbilden */
  const isSegment = (x: unknown): x is { a: PtM; b: PtM; thicknessM: number } =>
    !!x && typeof x === 'object' && isPt((x as { a: unknown }).a) && isPt((x as { b: unknown }).b) && typeof (x as { thicknessM?: unknown }).thicknessM === 'number';
  const splitSegment = (w: { a: PtM; b: PtM; thicknessM: number }): unknown[] => {
    const pts = densify([w.a, w.b], false);
    const out: unknown[] = [];
    for (let i = 0; i + 1 < pts.length; i++) out.push({ ...w, a: map(pts[i]!), b: map(pts[i + 1]!) });
    return out;
  };
  const out = walk(dto) as T;
  // Flächen der veränderten Räume und Wohnungen nachführen (Verhältnis neue/alte Polygonfläche)
  type U = { polygon: PtM[]; woflvM2: number; rooms: { polygon: PtM[]; areaM2: number }[] };
  type V = { units: U[]; metrics: { wohnflaecheM2: number; bgfM2: number; effizienz: number } };
  const before = (dto as { variants?: V[] }).variants ?? [];
  const afterV = (out as { variants?: V[] }).variants ?? [];
  afterV.forEach((v, i) => {
    const b = before[i];
    if (!b) return;
    v.units.forEach((u, k) => {
      const bu = b.units[k];
      if (!bu) return;
      const fu = ringAreaM2(u.polygon) / (ringAreaM2(bu.polygon) || 1);
      if (Math.abs(fu - 1) > 1e-4) u.woflvM2 = Math.round(bu.woflvM2 * fu * 100) / 100;
      u.rooms.forEach((r, j) => {
        const br = bu.rooms[j];
        if (!br) return;
        const fr = ringAreaM2(r.polygon) / (ringAreaM2(br.polygon) || 1);
        if (Math.abs(fr - 1) > 1e-4) r.areaM2 = Math.round(br.areaM2 * fr * 100) / 100;
      });
    });
    const wf = v.units.reduce((t, u) => t + u.woflvM2, 0);
    v.metrics = { ...v.metrics, wohnflaecheM2: Math.round(wf * 100) / 100, effizienz: v.metrics.bgfM2 ? Math.round((wf / v.metrics.bgfM2) * 100) / 100 : v.metrics.effizienz };
  });
  return out;
}

/** Fläche eines Polygons (m²) */
export function ringAreaM2(r: readonly PtM[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}
