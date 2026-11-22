/**
 * Plastische Fassade (Dok. 68 §5.4, Stufe 5): Vor- und Rücksprünge an Wohnungsgrenzen eines geraden Abschnitts.
 *
 * Messung SD v3 (Dok. 68 §3.5): 82 % der Pläne haben Versprünge, Tiefe Median 1,41 m (meist 0,5–2 m), etwa ein Sprung je 25 m
 * (p90: je 11 m); 13 % liegen an Wohnungsgrenzen, Freisitze bevorzugt in der Nische. Die Engine kennt nur die Teilung (Wohnungen),
 * nicht die Räume – deshalb springen ganze Wohnungen:
 * - `light`: je Abschnitt eine Wohnung in der Mitte 0,9 m vor, die Seite wechselt von Abschnitt zu Abschnitt (≈ 1 Sprung je 20–25 m);
 * - `strong`: zusätzlich auf der anderen Seite eine Wohnung 1,0 m zurück (Nische für den Freisitz), ≈ 1 Sprung je 10 m.
 * Nie an Giebeln, Ecken, Gelenk-Übergängen, Laubengängen; eine Wohnung ändert sich höchstens um 10 % (Mix ±10 %). Vorsprünge
 * bleiben ≤ 1,5 m tief und ≤ ⅓ der Fassade – damit Vorbauten nach § 6 Abs. 6 Nr. 2 MBO (Schalter in der App, Dok. 68 §12).
 *
 * Geometrie: Lokale Koordinaten u längs c0→c1, v quer (links positiv), halbe Tiefe h. Ein Sprung {side, u0, u1, d} verschiebt
 * alles ab der Innenseite der Außenwand (|v| ≥ h − 0,6 m auf dieser Seite) zwischen u0 und u1 um d nach außen (d < 0: zurück).
 * Räume an der Fassade werden um d tiefer bzw. flacher, Fenster, Freisitze und Außenwand wandern mit.
 */
import { add, dist, dot, mul, norm, sub, type V } from './geometry.js';
import type { LineData, MeshData } from './types.js';

export type Plasticity = 'off' | 'light' | 'strong';

export interface Relief {
  /** +1 = linke Seite der Mittellinie (Richtung c0→c1), −1 = rechte */
  side: 1 | -1;
  u0: number;
  u1: number;
  /** Versatz nach außen (m), negativ = Rücksprung */
  d: number;
}

/** Band ab Fassade, das mit dem Sprung wandert (Außenwand + Innenputz) */
export const RELIEF_FACADE_BAND = 0.6;
export const RELIEF_OUT = { light: 0.9, strong: 1.2 } as const;
export const RELIEF_IN = 1.0;

export const plasticityOf = (p: unknown): Plasticity => (p === 'light' || p === 'strong' ? p : 'off');

interface Frame {
  c0: V;
  d: V;
  n: V;
  L: number;
}
const frameOf = (c0: V, c1: V): Frame => {
  const d = norm(sub(c1, c0));
  return { c0, d, n: { x: -d.y, y: d.x }, L: dist(c0, c1) };
};
const local = (f: Frame, p: V) => ({ u: dot(sub(p, f.c0), f.d), v: dot(sub(p, f.c0), f.n) });

/**
 * Sprünge eines geraden Abschnitts aus seiner Teilung. `fields` = Wohnungen mit Kacheln (gebäude-lokal, wie `centerline`).
 * `keepOff` = Abstand zu den Enden (Giebel, Gelenk-Übergang), `alternate` = Seite des Vorsprungs (Abschnittsindex gerade/ungerade).
 */
export function planRelief(input: {
  centerline: V[];
  width: number;
  fields: { rects: V[][]; nominalAreaM2?: number }[];
  level: Plasticity;
  blockIndex: number;
  keepOff?: { start: number; end: number };
  /** Verbund (Dok. 69): verdeckte Strecken (Seite wie `side`, längs u0…u1) – dort springt keine Wohnung (Fuge an der Fassade) */
  blocked?: { side: 1 | -1; u0: number; u1: number }[];
}): Relief[] {
  const { centerline: cl, width, level } = input;
  if (level === 'off' || cl.length !== 2 || !input.fields.length) return [];
  const f = frameOf(cl[0]!, cl[1]!);
  const h = width / 2;
  // Abstand zu Giebeln und Gelenk-Übergängen; an einer Trennwand zum Nachbarabschnitt darf der Sprung auf der Wand liegen
  const ks = input.keepOff?.start ?? 1.5;
  const ke = input.keepOff?.end ?? 1.5;
  // Wohnungen je Seite: Spanne längs der Fassade, Fläche
  const units: { side: 1 | -1; u0: number; u1: number; area: number }[] = [];
  for (const fd of input.fields) {
    const pts = fd.rects.flat().map((p) => local(f, p));
    if (!pts.length) continue;
    const area = fd.rects.reduce((s, r) => s + polyArea(r), 0);
    for (const side of [1, -1] as const) {
      const onSide = pts.filter((p) => p.v * side > h - 1.5);
      if (onSide.length < 2) continue;
      let u0 = Math.min(...onSide.map((p) => p.u));
      let u1 = Math.max(...onSide.map((p) => p.u));
      // Reste bis zur Trennwand (Außenwandstärke) auf das Abschnittsende einrasten
      if (u0 < 0.6) u0 = 0;
      if (u1 > f.L - 0.6) u1 = f.L;
      if (u1 - u0 < 3.5) continue;
      units.push({ side, u0, u1, area });
    }
  }
  const pick = (side: 1 | -1): (typeof units)[number] | null => {
    const mid = f.L / 2;
    // höchstens 0,6 der Abschnittslänge und 10 m: die Seite wechselt von Abschnitt zu Abschnitt, je Fassadenseite springt also höchstens
    // jeder zweite Abschnitt vor – das Drittel der Außenwand (§ 6 Abs. 6 Nr. 2) bleibt gewahrt
    const free = (x: (typeof units)[number]) => !(input.blocked ?? []).some((b) => b.side === x.side && x.u0 < b.u1 + 1 && x.u1 > b.u0 - 1);
    const ok = units.filter((x) => x.side === side && x.u0 >= ks && x.u1 <= f.L - ke && x.u1 - x.u0 <= 0.6 * f.L + 1e-6 && x.u1 - x.u0 <= 10 && free(x));
    if (!ok.length) return null;
    return ok.reduce((b, x) => (Math.abs((x.u0 + x.u1) / 2 - mid) < Math.abs((b.u0 + b.u1) / 2 - mid) ? x : b));
  };
  // Tiefe so begrenzen, dass die Wohnung höchstens 10 % gewinnt bzw. verliert (Mix ±10 %, Teilungskonzept)
  const clampD = (x: (typeof units)[number], d: number): number => {
    const w = x.u1 - x.u0;
    const max = x.area > 0 ? (0.1 * x.area) / w : Math.abs(d);
    const dd = Math.sign(d) * Math.min(Math.abs(d), max);
    return Math.abs(dd) >= 0.5 ? Math.round(dd * 100) / 100 : 0;
  };
  const out: Relief[] = [];
  // Vorsprung auf der Seite des Abschnittsindex; liegt dort keine geeignete Wohnung, auf der anderen Seite
  let outSide: 1 | -1 = input.blockIndex % 2 === 0 ? 1 : -1;
  let a = pick(outSide);
  if (!a) {
    outSide = -outSide as 1 | -1;
    a = pick(outSide);
  }
  if (a) {
    const d = clampD(a, RELIEF_OUT[level]);
    if (d) out.push({ side: outSide, u0: r2(a.u0), u1: r2(a.u1), d });
  }
  if (level === 'strong') {
    const inSide = -outSide as 1 | -1;
    const b = pick(inSide);
    if (b) {
      const d = clampD(b, -RELIEF_IN);
      if (d) out.push({ side: inSide, u0: r2(b.u0), u1: r2(b.u1), d });
    }
  }
  return out;
}

/**
 * Vor- und Rücksprünge eines gezeichneten Umrisses, die die Polygon-Zerlegung geglättet hat (decompose.ts `FacadeRun`, Dok. 69
 * §12): Strecke a→b auf der geglätteten Fassade (gleiche Koordinaten wie die Mittellinie), ursprünglicher Versatz `d` nach außen.
 */
export interface FacadeRunLike {
  a: V;
  b: V;
  d: number;
}

/**
 * Sprünge eines geraden Abschnitts aus den geglätteten Fassadensprüngen seines Umrisses: Strecken, die längs (≤ ~8°) an einer
 * Längsfassade des Abschnitts liegen (Abstand halbe Tiefe ± `tol`), werden auf die Abschnittslänge zugeschnitten (ohne `keepOff`
 * an den Enden) und behalten ihren Versatz. Anders als `planRelief` hängt das nicht an der Stufe der Plastizität – es ist die
 * gezeichnete Form – und nicht an Wohnungsgrenzen; die Mix-Grenze ±10 % gilt nicht.
 */
export function reliefFromRuns(input: {
  centerline: V[];
  width: number;
  runs: readonly FacadeRunLike[];
  keepOff?: { start: number; end: number };
  tol?: number;
}): Relief[] {
  const cl = input.centerline;
  if (cl.length !== 2 || !input.runs.length) return [];
  const f = frameOf(cl[0]!, cl[1]!);
  if (f.L < 1e-6) return [];
  const h = input.width / 2;
  const tol = input.tol ?? 1;
  const ks = input.keepOff?.start ?? 0;
  const ke = input.keepOff?.end ?? 0;
  const out: Relief[] = [];
  for (const r of input.runs) {
    if (Math.abs(r.d) < 0.25) continue;
    const a = local(f, r.a);
    const b = local(f, r.b);
    if (Math.sign(a.v) !== Math.sign(b.v) || Math.abs(Math.abs(a.v) - h) > tol || Math.abs(Math.abs(b.v) - h) > tol) continue;
    if (Math.abs(a.v - b.v) > 0.15 * Math.abs(b.u - a.u) + 0.1) continue; // nicht längs
    const u0 = Math.max(ks, Math.min(a.u, b.u));
    const u1 = Math.min(f.L - ke, Math.max(a.u, b.u));
    if (u1 - u0 < 0.75) continue;
    const side: 1 | -1 = a.v > 0 ? 1 : -1;
    // überlappende Strecken derselben Seite: die längere bleibt
    const clash = out.findIndex((o) => o.side === side && u0 < o.u1 && u1 > o.u0);
    if (clash >= 0) {
      if (out[clash]!.u1 - out[clash]!.u0 >= u1 - u0) continue;
      out.splice(clash, 1);
    }
    out.push({ side, u0: r2(u0), u1: r2(u1), d: r2(r.d) });
  }
  return out.sort((x, y) => x.side - y.side || x.u0 - y.u0);
}

/**
 * Sprünge der gezeichneten Form (`own`, reliefFromRuns) mit den geplanten der Plastizität (`planned`, planRelief) zusammenführen:
 * Die gezeichneten haben Vorrang; ein geplanter Sprung, der auf derselben Seite bis auf 1 m an einen gezeichneten heranreicht,
 * entfällt.
 */
export function mergeRelief(own: readonly Relief[], planned: readonly Relief[]): Relief[] {
  if (!own.length) return [...planned];
  const keep = planned.filter((p) => !own.some((o) => o.side === p.side && p.u0 < o.u1 + 1 && p.u1 > o.u0 - 1));
  return [...own, ...keep].sort((x, y) => x.side - y.side || x.u0 - y.u0);
}

const r2 = (x: number) => Math.round(x * 100) / 100;
function polyArea(p: V[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!;
    const b = p[(i + 1) % p.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Versatz eines Punkts: liegt er im Fassadenband einer Sprungseite innerhalb (u0, u1), wandert er um d nach außen */
export function reliefShift(f: Frame, h: number, relief: readonly Relief[], p: V, uRef?: number): V {
  const { u, v } = local(f, p);
  const uu = uRef ?? u;
  for (const r of relief) {
    if (uu <= r.u0 + 1e-3 || uu >= r.u1 - 1e-3) continue;
    if (v * r.side < h - RELIEF_FACADE_BAND) continue;
    return add(p, mul(f.n, r.side * r.d));
  }
  return p;
}

/** Umriss eines geraden Abschnitts mit Sprüngen (gegen den Uhrzeigersinn, gebäude-lokal) */
export function reliefOutline(c0: V, c1: V, width: number, relief: readonly Relief[]): V[] {
  const f = frameOf(c0, c1);
  const h = width / 2;
  const P = (u: number, v: number): V => add(f.c0, add(mul(f.d, u), mul(f.n, v)));
  // rechte Seite (v = −h) von u = 0 nach L, dann linke (v = +h) von L nach 0
  const sideRun = (side: 1 | -1): V[] => {
    const rs = relief.filter((r) => r.side === side).sort((a, b) => a.u0 - b.u0);
    const pts: V[] = [];
    for (const r of rs) {
      const vv = side * (h + r.d);
      pts.push(P(r.u0, side * h), P(r.u0, vv), P(r.u1, vv), P(r.u1, side * h));
    }
    return pts;
  };
  const right = sideRun(-1);
  const left = sideRun(1).reverse();
  return [P(0, -h), ...right, P(f.L, -h), P(f.L, h), ...left, P(0, h)];
}

/**
 * Meshes und Linien eines Abschnitts an die Sprünge anpassen. Meshes wandern als Ganzes nach ihrem Schwerpunkt (eine Wohnung liegt
 * ganz auf einer Seite der Sprungstelle), Linienpunkte einzeln. Das Blockvolumen wird aus dem Umriss neu gebaut; Flächen-Kennwerte
 * wachsen um d × Breite je Geschoss.
 */
export function applyRelief(
  meshes: MeshData[],
  lines: LineData[],
  c0: V,
  c1: V,
  width: number,
  relief: readonly Relief[],
  rebuildVolume: (outline: V[], z0: number, z1: number) => { positions: number[]; indices: number[] },
): { meshDatas: MeshData[]; lineDatas: LineData[] } {
  if (!relief.length) return { meshDatas: meshes, lineDatas: lines };
  const f = frameOf(c0, c1);
  const h = width / 2;
  const dArea = relief.reduce((s, r) => s + r.d * (r.u1 - r.u0), 0);
  const outline = reliefOutline(c0, c1, width, relief);
  const meshDatas = meshes.map((m) => {
    const pos = m.mesh?.positions;
    if (!pos?.length) return m;
    const t = m.properties.type;
    if (t === 'block-volume') {
      let z0 = Infinity;
      let z1 = -Infinity;
      for (let i = 2; i < pos.length; i += 3) {
        z0 = Math.min(z0, pos[i]!);
        z1 = Math.max(z1, pos[i]!);
      }
      const floors = Math.max(1, m.properties.numberOfFloors ?? 1);
      const jogs = relief.reduce((s, r) => s + 2 * Math.abs(r.d), 0);
      return {
        ...m,
        mesh: rebuildVolume(outline, z0, z1),
        properties: {
          ...m.properties,
          grossFloorArea: (m.properties.grossFloorArea ?? 0) + dArea * floors,
          grossInternalArea: (m.properties.grossInternalArea ?? 0) + dArea * floors,
          footprintArea: (m.properties.footprintArea ?? 0) + dArea,
          facadeArea: (m.properties.facadeArea ?? 0) + jogs * (z1 - z0),
        },
      };
    }
    if (t === 'staircase') return m;
    // Schwerpunkt längs der Fassade entscheidet über die Spanne
    let su = 0;
    let k = 0;
    for (let i = 0; i + 2 < pos.length; i += 3) {
      su += local(f, { x: pos[i]!, y: pos[i + 1]! }).u;
      k++;
    }
    const uc = su / Math.max(1, k);
    const next = [...pos];
    let moved = false;
    for (let i = 0; i + 2 < next.length; i += 3) {
      const q = reliefShift(f, h, relief, { x: next[i]!, y: next[i + 1]! }, uc);
      if (q.x !== next[i] || q.y !== next[i + 1]) moved = true;
      next[i] = q.x;
      next[i + 1] = q.y;
    }
    if (!moved) return m;
    // Wohnungs- und Geschossflächen um d × Breite (die Breite der Wohnung an der Fassade = Spanne des Sprungs)
    const r = relief.find((x) => uc > x.u0 && uc < x.u1);
    const dA = r ? r.d * (r.u1 - r.u0) : 0;
    const props = { ...m.properties };
    if (t === 'apartment' || t === 'commercial') {
      props.netInternalArea = (props.netInternalArea ?? 0) + dA;
      props.grossInternalArea = (props.grossInternalArea ?? 0) + dA;
    }
    return { ...m, mesh: { ...m.mesh!, positions: next }, properties: props };
  });
  // Geschossweise Flächen (GFA/GIA/NIA je Geschoss) liegen über die ganze Länge: um die Summe aller Sprünge
  for (const m of meshDatas) {
    const t = m.properties.type;
    if (t === 'GFA') m.properties.grossFloorArea = (m.properties.grossFloorArea ?? 0) + dArea;
    if (t === 'GIA') m.properties.grossInternalArea = (m.properties.grossInternalArea ?? 0) + dArea;
    if (t === 'NIA') m.properties.netInternalArea = (m.properties.netInternalArea ?? 0) + dArea;
  }
  const lineDatas = lines.map((l) => {
    const t = l.properties.type;
    if (t === 'block-outline' || t === 'floor-slab') {
      // Umriss und Deckenkanten: aus dem Umriss mit Sprüngen auf der Höhe der jeweiligen Linie
      return {
        ...l,
        polylines: l.polylines.map((pl) => {
          const z = pl.length >= 3 ? pl[2]! : 0;
          const ring = [...outline, outline[0]!];
          return ring.flatMap((p) => [p.x, p.y, z]);
        }),
      };
    }
    return {
      ...l,
      polylines: l.polylines.map((pl) => {
        const q = [...pl];
        for (let i = 0; i + 2 < q.length; i += 3) {
          const s = reliefShift(f, h, relief, { x: q[i]!, y: q[i + 1]! });
          q[i] = s.x;
          q[i + 1] = s.y;
        }
        return q;
      }),
    };
  });
  return { meshDatas, lineDatas };
}

/* ---------------- Grundriss vom Server (DTO) an die Sprünge anpassen ---------------- */

type P2 = { x: number; y: number };
const isPt = (o: unknown): o is P2 => !!o && typeof o === 'object' && typeof (o as P2).x === 'number' && typeof (o as P2).y === 'number' && Object.keys(o as object).every((k) => k === 'x' || k === 'y' || k === 'z');
const CLOSED_KEYS = new Set(['polygon', 'outline', 'stair', 'landing', 'lift']);

/**
 * Plan in Gebäudekoordinaten an die Sprünge eines Abschnitts anpassen (Dok. 68 §5.4): Punktfolgen bekommen an jeder Sprungstelle im
 * Fassadenband zwei Punkte (vor und nach der Stufe), Punkte innerhalb der Spanne wandern um d; Wände werden an der Sprungstelle
 * geteilt und bekommen eine Stufenwand; Raum-, Freisitz- und Wohnungsflächen folgen der Polygonfläche. Das Bauteilmodell des Editors
 * (`model`) bleibt unverändert.
 */
export function reliefDTO<T>(dto: T, c0: V, c1: V, width: number, relief: readonly Relief[]): T {
  if (!relief.length) return dto;
  const f = frameOf(c0, c1);
  const h = width / 2;
  const inBand = (v: number, side: number) => v * side >= h - RELIEF_FACADE_BAND;
  const shift = (p: P2): P2 => {
    const q = reliefShift(f, h, relief, p);
    return q === p ? p : { ...p, x: q.x, y: q.y };
  };
  /** Kreuzungen einer Kante p→q mit Sprungstellen im Fassadenband: [t, Punkt vor der Stufe, Punkt nach der Stufe] */
  const crossings = (p: P2, q: P2): { t: number; pts: P2[] }[] => {
    const a = local(f, p);
    const b = local(f, q);
    const out: { t: number; pts: P2[] }[] = [];
    for (const r of relief) {
      if (!inBand(a.v, r.side) || !inBand(b.v, r.side)) continue;
      for (const uc of [r.u0, r.u1]) {
        if ((a.u - uc) * (b.u - uc) >= 0) continue;
        const t = (uc - a.u) / (b.u - a.u);
        const X = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
        const Xs = { x: X.x + f.n.x * r.side * r.d, y: X.y + f.n.y * r.side * r.d };
        const entering = (uc === r.u0) === (b.u > a.u); // in die Spanne hinein
        out.push({ t, pts: entering ? [X, Xs] : [Xs, X] });
      }
    }
    return out.sort((x, y) => x.t - y.t);
  };
  const path = (pts: P2[], closed: boolean): P2[] => {
    const n = pts.length;
    const out: P2[] = [];
    // Punkte genau auf einer Sprungstelle: es entscheidet der Schwerpunkt der Punktfolge (Wohnung/Raum des vortretenden Teils wandert,
    // der Nachbar bleibt)
    const cu = pts.reduce((sum, p) => sum + local(f, p).u, 0) / n;
    const shiftP = (p: P2): P2 => {
      const l = local(f, p);
      for (const r of relief) {
        if (Math.abs(l.u - r.u0) > 1e-3 && Math.abs(l.u - r.u1) > 1e-3) continue;
        if (cu > r.u0 + 1e-3 && cu < r.u1 - 1e-3 && inBand(l.v, r.side)) return { ...p, x: p.x + f.n.x * r.side * r.d, y: p.y + f.n.y * r.side * r.d };
      }
      return shift(p);
    };
    for (let i = 0; i < n; i++) {
      const p = pts[i]!;
      out.push(shiftP(p));
      if (i === n - 1 && !closed) break;
      const q = pts[(i + 1) % n]!;
      for (const c of crossings(p, q)) out.push(...c.pts);
    }
    return out;
  };
  const area = (pts: P2[]) => Math.abs(pts.reduce((s, p, i) => s + p.x * pts[(i + 1) % pts.length]!.y - pts[(i + 1) % pts.length]!.x * p.y, 0)) / 2;
  const walk = (v: unknown, key: string, parentPoly: boolean): unknown => {
    if (Array.isArray(v)) {
      if (v.length >= 2 && v.every(isPt)) return path(v as P2[], parentPoly || CLOSED_KEYS.has(key));
      // Liste von Wänden: an Sprungstellen teilen, Stufenwand ergänzen
      if (key === 'walls' && v.every((w) => w && typeof w === 'object' && isPt((w as { a?: unknown }).a) && isPt((w as { b?: unknown }).b) && typeof (w as { thicknessM?: unknown }).thicknessM === 'number')) {
        const out: unknown[] = [];
        for (const w of v as ({ a: P2; b: P2 } & Record<string, unknown>)[]) {
          const cs = crossings(w.a, w.b);
          if (!cs.length) {
            out.push({ ...w, a: shift(w.a), b: shift(w.b) });
            continue;
          }
          let start = shift(w.a);
          for (const c of cs) {
            out.push({ ...w, a: start, b: c.pts[0] });
            out.push({ ...w, a: c.pts[0], b: c.pts[1] }); // Stufe
            start = c.pts[1]!;
          }
          out.push({ ...w, a: start, b: shift(w.b) });
        }
        return out;
      }
      return v.map((x) => walk(x, key, false));
    }
    if (isPt(v)) return shift(v);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      const poly = o.k === 'poly';
      for (const [k, x] of Object.entries(o)) out[k] = k === 'model' || k === 'frame' ? x : walk(x, k, k === 'p' && poly);
      // Flächen folgen dem Polygon (Räume, Freisitze, Wohnungen)
      if (Array.isArray(o.polygon) && Array.isArray(out.polygon)) {
        const a0 = area(o.polygon as P2[]);
        const a1 = area(out.polygon as P2[]);
        const k = a0 > 0 ? a1 / a0 : 1;
        if (typeof o.areaM2 === 'number') out.areaM2 = Math.round(o.areaM2 * k * 100) / 100;
        if (typeof o.woflvM2 === 'number') out.woflvM2 = Math.round(o.woflvM2 * k * 100) / 100;
      }
      return out;
    }
    return v;
  };
  // an der Sprungstelle selbst (u = u0/u1) bleibt alles stehen; Fenster/Türen als Punktpaare wandern mit ihrer Wohnung
  return walk(dto, '', false) as T;
}
