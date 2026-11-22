/**
 * Knotenmodul (Dok. 69 §10, Nutzer 21.11.2026: „Gelenke wie Ecken, Kern im unbelichteten Gelenk“): Zurückdrehen einer stumpfen Ecke
 * mit mehr als MAX_SKEW_DEG Abweichung vom rechten Winkel (bis 150° Innenwinkel).
 *
 * Der Generator plant die Ecke rechtwinklig (rectifyBends): Schenkel B ist dort starr um die echte Außenecke Po gedreht, die
 * Außenfassaden beider Schenkel liegen in beiden Fassungen gleich. Die Innenecke der rechtwinkligen Fassung (Pr, Ecke des Gelenks
 * 2h × 2hB) liegt dagegen vor der echten Innenecke Pi: zwischen beiden Lagen öffnet sich zur Innenseite ein Keil (Spitze an der
 * Außenecke, bei 120° Innenwinkel und 13 m Tiefe ≈ 84 m²). Er geht in die Räume des Gelenks – sie werden größer, keiner kleiner;
 * die Fassaden, ihre Fenster und die Räume an der Außenecke behalten ihre Länge.
 *
 * Abbildung (stückweise affin, ein Fächer um Pr über das L-förmige Gelenk mit Anlauf e in beide Schenkel):
 *   Ai/Ao = Anlauflinie in Schenkel A (innen/außen), Qr = Außenecke (= Po), Bo/Bi = Anlauflinie in Schenkel B (außen/innen);
 *   Dreiecke (Pr, Ai, Ao), (Pr, Ao, Qr), (Pr, Qr, Bo), (Pr, Bo, Bi). Pr → Pi, Ai/Ao/Qr bleiben, Bo/Bi drehen mit Schenkel B.
 *   Im ersten und letzten Dreieck wird nur längs des Schenkels gestreckt (Wände bleiben rechtwinklig), in den beiden mittleren
 *   (Eckwohnung, Kern) geschert. Vor der Anlauflinie von A: unverändert; hinter der von B: starr um Po gedreht.
 * Kerne bleiben starr (verschoben mit ihrem Schwerpunkt), Punkte an der Kernkontur gehen mit; Türen und Fenster behalten ihre Länge,
 * Türflügel, Aufschläge und Möbel gehen starr (wie skewLegacy.ts, Stufe 3).
 */
import type { PtM } from './adapter';
import type { SkewBend } from './skew';

const sub = (a: PtM, b: PtM): PtM => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: PtM, b: PtM): PtM => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: PtM, k: number): PtM => ({ x: a.x * k, y: a.y * k });
const dot = (a: PtM, b: PtM): number => a.x * b.x + a.y * b.y;
const cross = (a: PtM, b: PtM): number => a.x * b.y - a.y * b.x;
const rot = (p: PtM, c: PtM, a: number): PtM => {
  const s = Math.sin(a);
  const co = Math.cos(a);
  const d = sub(p, c);
  return { x: c.x + d.x * co - d.y * s, y: c.y + d.x * s + d.y * co };
};
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const round = (p: PtM): PtM => ({ x: r3(p.x), y: r3(p.y) });

/** Anlauf der Abbildung in die Schenkel (m), höchstens eine Gebäudetiefe und nicht bis an das Ende des Schenkels */
const KNOT_RUN_M = 1;

function ringArea(r: readonly PtM[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) a += cross(r[i]!, r[(i + 1) % r.length]!);
  return Math.abs(a) / 2;
}

/** Zurückdrehen aller Knicke (Knotenmodul), letzter zuerst – wie skewDTOAll */
export function knotDTOAll<T>(dto: T, bends: readonly SkewBend[]): T {
  let out = dto;
  for (const b of [...bends].reverse()) out = knotDTO(out, b);
  return out;
}

/** Fächerabbildung einer Knotenmodul-Ecke (rechtwinklig → echt), siehe Kopf */
export function knotMap(bend: SkewBend): { map: (p: PtM) => PtM; legB: (p: PtM) => boolean; cutLines: { p: PtM; d: PtM }[] } {
  const k = bend.knot!;
  const Po = bend.P;
  const Pr = k.innerRect;
  const Pi = k.inner;
  const { dA, dBrect, delta } = bend;
  const H2 = 2 * bend.h;
  const H2v = 2 * (bend.hB ?? bend.h);
  const aDir = mul(dA, -1);
  const uOf = (p: PtM) => dot(sub(p, Pr), dBrect);
  const vOf = (p: PtM) => dot(sub(p, Pr), aDir);
  const at = (u: number, v: number): PtM => add(Pr, add(mul(dBrect, u), mul(aDir, v)));
  const cl = bend.cl;
  // Anlauf je Schenkel: eine Tiefe, höchstens bis KNOT_RUN_M vor das Ende des Schenkels
  const vEnd = vOf(cl[0]!);
  const uEnd = uOf(cl[cl.length - 1]!);
  const eA = Math.max(0.5, Math.min(H2v, vEnd - KNOT_RUN_M));
  const eB = Math.max(0.5, Math.min(H2, uEnd - KNOT_RUN_M));
  const segOf = (p: PtM): number => {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i + 1 < cl.length; i++) {
      const a = cl[i]!;
      const d = sub(cl[i + 1]!, a);
      const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)));
      const dd = Math.hypot(p.x - (a.x + d.x * t), p.y - (a.y + d.y * t));
      if (dd < bd - 1e-9) {
        bd = dd;
        best = i;
      }
    }
    return best;
  };
  const legB = (p: PtM) => uOf(p) > eB + 1e-6 && segOf(p) >= bend.index;
  const Ai = at(0, eA);
  const Ao = at(-H2, eA);
  const Qr = at(-H2, -H2v);
  const Bo = at(eB, -H2v);
  const Bi = at(eB, 0);
  const T = (p: PtM) => rot(p, Po, delta);
  // Dreiecke [rechtwinklig, echt]
  const tris: [PtM[], PtM[]][] = [
    [[Pr, Ai, Ao], [Pi, Ai, Ao]],
    [[Pr, Ao, Qr], [Pi, Ao, Qr]],
    [[Pr, Qr, Bo], [Pi, Qr, T(Bo)]],
    [[Pr, Bo, Bi], [Pi, T(Bo), T(Bi)]],
  ];
  const bary = (p: PtM, t: PtM[]): [number, number, number] => {
    const [a, b, c] = t as [PtM, PtM, PtM];
    const den = cross(sub(b, a), sub(c, a));
    const l1 = cross(sub(p, a), sub(c, a)) / den;
    const l2 = cross(sub(b, a), sub(p, a)) / den;
    return [1 - l1 - l2, l1, l2];
  };
  const map = (p: PtM): PtM => {
    if (legB(p)) return round(T(p));
    if (vOf(p) > eA + 1e-6) return p;
    // Dreieck mit der kleinsten Unterschreitung (Punkte knapp außerhalb, z. B. Außenwand: affin fortgesetzt)
    let best = tris[0]!;
    let bw = -Infinity;
    for (const t of tris) {
      const w = Math.min(...bary(p, t[0]));
      if (w > bw + 1e-12) {
        bw = w;
        best = t;
      }
    }
    const [l0, l1, l2] = bary(p, best[0]);
    const [a, b, c] = best[1] as [PtM, PtM, PtM];
    return round({ x: a.x * l0 + b.x * l1 + c.x * l2, y: a.y * l0 + b.y * l1 + c.y * l2 });
  };
  // Linien, an denen die Abbildung knickt (Kanten des Fächers, Anlauflinien)
  const cutLines = [
    { p: Pr, d: sub(Ai, Pr) },
    { p: Pr, d: sub(Ao, Pr) },
    { p: Pr, d: sub(Qr, Pr) },
    { p: Pr, d: sub(Bo, Pr) },
    { p: Pr, d: sub(Bi, Pr) },
    { p: Ai, d: sub(Ao, Ai) },
    { p: Bi, d: sub(Bo, Bi) },
  ];
  return { map, legB, cutLines };
}

/** Eine Knotenmodul-Ecke zurückdrehen (FloorPlanDTO-Form wie skewDTO) */
export function knotDTO<T>(dto: T, bend: SkewBend): T {
  if (!bend.knot) return dto;
  const { map: fan, legB, cutLines } = knotMap(bend);
  const EPS = 1e-6;
  const densify = (pts: PtM[], closed: boolean): PtM[] => {
    const out: PtM[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i]!;
      out.push(a);
      if (!closed && i === n - 1) break;
      const b = pts[(i + 1) % n]!;
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      const ts: number[] = [];
      for (const l of cutLines) {
        const fa = cross(l.d, sub(a, l.p));
        const fb = cross(l.d, sub(b, l.p));
        if (fa * fb < 0) ts.push(fa / (fa - fb));
      }
      ts.sort((x, y) => x - y);
      let last = -1;
      for (const t of ts) {
        if (t * segLen > 1e-3 && (1 - t) * segLen > 1e-3 && (last < 0 || (t - last) * segLen > 1e-3)) {
          out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
          last = t;
        }
      }
    }
    return out;
  };
  const isPt = (v: unknown): v is PtM => !!v && typeof v === 'object' && Object.keys(v).length === 2 && typeof (v as PtM).x === 'number' && typeof (v as PtM).y === 'number';
  const isPtList = (v: unknown): v is PtM[] => Array.isArray(v) && v.length > 0 && v.every(isPt);
  // Hilfspunkte der Verdichtung, die nach der Abbildung auf einer Geraden liegen, fallen weg (wie skewDTO)
  const COLLINEAR_TOL = 0.0025;
  const dropCollinear = (pts: PtM[], closed: boolean): PtM[] => {
    if (pts.length < 3) return pts;
    const off = (p: PtM, a: PtM, b: PtM): number => {
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < EPS) return Math.hypot(p.x - a.x, p.y - a.y);
      const t = dot(sub(p, a), sub(b, a)) / (L * L);
      if (t < 0 || t > 1) return Infinity;
      return Math.abs(cross(sub(b, a), sub(p, a))) / L;
    };
    const n = pts.length;
    const keep = pts.map((_, i) => i);
    const spanOk = (ia: number, ib: number): boolean => {
      for (let j = (ia + 1) % n; j !== ib; j = (j + 1) % n) if (off(pts[j]!, pts[ia]!, pts[ib]!) > COLLINEAR_TOL) return false;
      return true;
    };
    for (let changed = true; changed && keep.length > (closed ? 3 : 2); ) {
      changed = false;
      for (let i = closed ? 0 : 1; i < (closed ? keep.length : keep.length - 1) && keep.length > (closed ? 3 : 2); i++) {
        if (spanOk(keep[(i - 1 + keep.length) % keep.length]!, keep[(i + 1) % keep.length]!)) {
          keep.splice(i, 1);
          changed = true;
          i--;
        }
      }
    }
    return keep.map((i) => pts[i]!);
  };
  // Kerne starr: Verschiebung des Schwerpunkts, hinter der Anlauflinie von B zusätzlich die Drehung
  type Frame = { c0: PtM; m0: PtM; theta: number; lo: PtM; hi: PtM };
  const coreFrames: Frame[] = [];
  for (const v of (dto as { variants?: { cores?: Record<string, unknown>[] }[] }).variants ?? []) {
    for (const c of v.cores ?? []) {
      const pts = Object.values(c).filter(isPtList).flat();
      if (!pts.length) continue;
      const c0 = { x: pts.reduce((t, q) => t + q.x, 0) / pts.length, y: pts.reduce((t, q) => t + q.y, 0) / pts.length };
      coreFrames.push({ c0, m0: fan(c0), theta: legB(c0) ? bend.delta : 0, lo: { x: Math.min(...pts.map((q) => q.x)) - 0.5, y: Math.min(...pts.map((q) => q.y)) - 0.5 }, hi: { x: Math.max(...pts.map((q) => q.x)) + 0.5, y: Math.max(...pts.map((q) => q.y)) + 0.5 } });
    }
  }
  const frameOf = (pts: readonly PtM[]): Frame | null => {
    for (const fr of coreFrames) if (pts.every((q) => q.x >= fr.lo.x && q.x <= fr.hi.x && q.y >= fr.lo.y && q.y <= fr.hi.y)) return fr;
    return null;
  };
  const rigid = (q: PtM, fr: Frame): PtM => {
    const r = rot(q, fr.c0, fr.theta);
    return round({ x: r.x - fr.c0.x + fr.m0.x, y: r.y - fr.c0.y + fr.m0.y });
  };
  /** Punkte an der Kernkontur gehen mit dem Kern (bis jenseits der Kernwand), Punkte auf dem Umriss nie */
  const SNAP = 0.4;
  const outlineR = ((dto as { variants?: { outline?: PtM[] }[] }).variants?.[0]?.outline ?? []) as PtM[];
  const onOutline = (p: PtM): boolean => {
    for (let i = 0; i < outlineR.length; i++) {
      const a = outlineR[i]!;
      const b = outlineR[(i + 1) % outlineR.length]!;
      const d = sub(b, a);
      const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)));
      if (Math.hypot(p.x - a.x - t * d.x, p.y - a.y - t * d.y) < 0.02) return true;
    }
    return false;
  };
  const map = (p: PtM): PtM => {
    if (!onOutline(p)) {
      for (const fr of coreFrames) {
        if (p.x >= fr.lo.x + 0.5 - SNAP && p.x <= fr.hi.x - 0.5 + SNAP && p.y >= fr.lo.y + 0.5 - SNAP && p.y <= fr.hi.y - 0.5 + SNAP) return rigid(p, fr);
      }
    }
    return fan(p);
  };
  /** Zeichenelement starr: Bezugspunkt die Mitte, Drehung die der Abbildung dort (Mittel beider Achsrichtungen) */
  const rigidPts = (pts: readonly PtM[]): PtM[] => {
    const c = { x: pts.reduce((t, q) => t + q.x, 0) / pts.length, y: pts.reduce((t, q) => t + q.y, 0) / pts.length };
    const m = map(c);
    const D = 0.3;
    const mx = map({ x: c.x + D, y: c.y });
    const my = map({ x: c.x, y: c.y + D });
    const ax = Math.atan2(mx.y - m.y, mx.x - m.x);
    const ay = Math.atan2(my.y - m.y, my.x - m.x) - Math.PI / 2;
    const th = Math.atan2(Math.sin(ax) + Math.sin(ay), Math.cos(ax) + Math.cos(ay));
    const cs = Math.cos(th);
    const sn = Math.sin(th);
    return pts.map((q) => round({ x: m.x + (q.x - c.x) * cs - (q.y - c.y) * sn, y: m.y + (q.x - c.x) * sn + (q.y - c.y) * cs }));
  };
  const isSegment = (x: unknown): x is { a: PtM; b: PtM; thicknessM: number; kind?: string } =>
    !!x && typeof x === 'object' && isPt((x as { a: unknown }).a) && isPt((x as { b: unknown }).b) && typeof (x as { thicknessM?: unknown }).thicknessM === 'number';
  const splitSegment = (w: { a: PtM; b: PtM; thicknessM: number; kind?: string }): unknown[] => {
    if (w.kind === 'core') {
      const fr = frameOf([w.a, w.b]);
      if (fr) return [{ ...w, a: rigid(w.a, fr), b: rigid(w.b, fr) }];
    }
    const pts = densify([w.a, w.b], false);
    const out: unknown[] = [];
    for (let i = 0; i + 1 < pts.length; i++) out.push({ ...w, a: map(pts[i]!), b: map(pts[i + 1]!) });
    return out;
  };
  const walk = (v: unknown): unknown => {
    if (isPtList(v)) return dropCollinear(densify(v, v.length > 2).map(map), v.length > 2);
    if (Array.isArray(v)) return v.flatMap((x) => (isSegment(x) ? splitSegment(x) : [walk(x)]));
    if (isPt(v)) return map(v);
    if (v && typeof v === 'object') {
      const o = v as { k?: unknown; p?: unknown; s?: unknown; stair?: unknown; a?: unknown; b?: unknown };
      if (isPtList(o.stair)) {
        const fr = frameOf(o.stair);
        if (fr) {
          const out: Record<string, unknown> = {};
          for (const [key, x] of Object.entries(v)) out[key] = isPtList(x) ? x.map((q) => rigid(q, fr)) : x;
          return out;
        }
      }
      if ((o.s === 'core' || o.s === 'wallCore') && isPtList(o.p)) {
        const fr = frameOf(o.p);
        if (fr) return { ...o, p: o.p.map((q) => rigid(q, fr)) };
      }
      if ((o.s === 'door' || o.s === 'doorSwing' || o.s === 'furniture') && isPtList(o.p)) return { ...o, p: rigidPts(o.p) };
      if (o.k === 'line' && isPtList(o.p)) return { ...o, p: dropCollinear(densify(o.p, false).map(map), false) };
      // Türen/Fenster: Länge bleibt erhalten, Lage am Mittelpunkt
      if (isPt(o.a) && isPt(o.b) && ('swing' in o || 'sillM' in o)) {
        const out: Record<string, unknown> = {};
        for (const [key, x] of Object.entries(v)) out[key] = key === 'a' || key === 'b' ? map(x as PtM) : walk(x);
        const a1 = out['a'] as PtM;
        const b1 = out['b'] as PtM;
        const l0 = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
        const l1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
        if (l1 > 1e-9 && Math.abs(l1 - l0) > 1e-6) {
          const mid = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
          const d = { x: (b1.x - a1.x) / l1, y: (b1.y - a1.y) / l1 };
          out['a'] = { x: r3(mid.x - (d.x * l0) / 2), y: r3(mid.y - (d.y * l0) / 2) };
          out['b'] = { x: r3(mid.x + (d.x * l0) / 2), y: r3(mid.y + (d.y * l0) / 2) };
        }
        return out;
      }
      const out: Record<string, unknown> = {};
      for (const [key, x] of Object.entries(v)) out[key] = walk(x);
      return out;
    }
    return v;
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
      const fu = ringArea(u.polygon) / (ringArea(bu.polygon) || 1);
      if (Math.abs(fu - 1) > 1e-4) u.woflvM2 = Math.round(bu.woflvM2 * fu * 100) / 100;
      u.rooms.forEach((r, j) => {
        const br = bu.rooms[j];
        if (!br) return;
        const fr = ringArea(r.polygon) / (ringArea(br.polygon) || 1);
        if (Math.abs(fr - 1) > 1e-4) r.areaM2 = Math.round(br.areaM2 * fr * 100) / 100;
      });
    });
    const wf = v.units.reduce((t, u) => t + u.woflvM2, 0);
    v.metrics = { ...v.metrics, wohnflaecheM2: Math.round(wf * 100) / 100, effizienz: v.metrics.bgfM2 ? Math.round((wf / v.metrics.bgfM2) * 100) / 100 : v.metrics.effizienz };
  });
  return out;
}
