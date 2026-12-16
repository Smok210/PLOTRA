/**
 * Ringteilung (Dok. 124, 16.12.2026): Grundriss eines Vielecks mit Zentralkern aus einer lückenlosen Zerlegung des Geschosses statt aus
 * zusammengesetzten Riegeln (Nutzerkritik Hotel-Fünfeck: „Lücken und Löcher an den Ecken, aus mehreren Riegeln zusammengebastelt“).
 *
 * Drei Bänder aus Versätzen des Umrisses: Zimmerband (Fassade F … R), Flurring (R … K), Kernzone (K: Flur, Nebenräume, Kern C). Jede Zimmerwand
 * steht rechtwinklig auf ihrer Fassade, keine läuft in eine Gebäudeecke (Nutzer 16.12.2026: spitze Innenwinkel und Zimmerflure, die
 * sich verengen, vermeiden). Das Eckfeld zwischen den Loten der Flurecke gehört zum Endzimmer einer Kante; hinter den Bädern dürfen die
 * Trennwände parallel zur Fassade verspringen, so verteilt sich die Fläche, und am Flur behält jedes Zimmer Bad + 1 m Durchgang.
 */
import polygonClipping, { type Polygon } from 'polygon-clipping';
import { lodgingModule, HOTEL_ROOM_MIN, STUDENT_ROOM_MIN, LODGING_BATH, type LodgingRoomType } from './lodgingRooms.js';
import { placeAlongWalls, planarWalls, pointInRing, type OfficeDoor, type OfficeFurniture, type OfficeLayout, type OfficeRoom, type OfficeRoomFinding, type OfficeWindow } from './officeRooms.js';
import type { OfficeCoreFit } from './officeCore.js';

type V = { x: number; y: number };
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const cross = (a: V, b: V) => a.x * b.y - a.y * b.x;
const len = (a: V) => Math.hypot(a.x, a.y);
const unit = (a: V): V => mul(a, 1 / (len(a) || 1));
const lerp = (a: V, b: V, t: number): V => add(a, mul(sub(b, a), t));
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const rp = (p: V): V => ({ x: r4(p.x), y: r4(p.y) });
const signed = (r: readonly V[]) => r.reduce((s, p, i) => s + cross(p, r[(i + 1) % r.length]!), 0) / 2;
const areaOf = (r: readonly V[]) => Math.abs(signed(r));
const ccw = (r: readonly V[]): V[] => (signed(r) < 0 ? [...r].reverse() : [...r]);

export interface RingPlanInput {
  /** Fassade (Umriss des Geschosses) */
  F: V[];
  /** Kern (Rechteck) */
  core: V[];
  /** Zimmertiefe (Flurkante bis Fassade) */
  d: number;
  /** Flurbreite */
  c: number;
  use: 'hotel' | 'student';
  /** Regelachse an der Fassade */
  axis?: number;
  /** Türen des Kerns (aus dem Kernmuster), sonst eine Tür zur längsten Kernkante */
  coreDoors?: OfficeDoor[];
  coreFits?: OfficeCoreFit[];
  /** Zimmermix: Anteil der Zimmer, die paarweise Suiten (Hotel) bzw. Zweier-Apartments (Wohnheim) werden */
  pairs?: number;
}

/** Versatz eines konvexen, gegen den Uhrzeigersinn laufenden Vielecks um d nach innen; null, wenn eine Kante verschwindet */
export function offsetConvex(F: readonly V[], d: number | readonly number[]): V[] | null {
  const n = F.length;
  const lines = F.map((a, i) => { const e = unit(sub(F[(i + 1) % n]!, a)); return { p: add(a, mul({ x: -e.y, y: e.x }, typeof d === 'number' ? d : d[i]!)), e }; });
  const out = lines.map((l, i) => {
    const m = lines[(i + n - 1) % n]!;
    const den = cross(m.e, l.e);
    if (Math.abs(den) < 1e-9) return l.p;
    return add(m.p, mul(m.e, cross(sub(l.p, m.p), l.e) / den));
  });
  for (let i = 0; i < n; i++) if (dot(sub(out[(i + 1) % n]!, out[i]!), lines[i]!.e) < 0.3) return null;
  return out;
}

const toPoly = (r: readonly V[]): Polygon => [r.map((p) => [p.x, p.y] as [number, number])];
type MP = ReturnType<typeof polygonClipping.union>;
const ringsOf = (mp: MP): V[][] => mp.map((p) => p[0]!.slice(0, -1).map(([x, y]) => ({ x, y })));
/** Punkte auf einer Geraden und doppelte Punkte entfernen */
export function simplify(r: readonly V[], tol = 0.01): V[] {
  let pts = [...r];
  for (let pass = 0; pass < 3; pass++) {
    const keep: V[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length]!, p = pts[i]!, b = pts[(i + 1) % pts.length]!;
      if (len(sub(p, a)) < tol) continue;
      if (Math.abs(cross(sub(p, a), sub(b, p))) / (len(sub(b, a)) || 1) < tol) continue;
      keep.push(p);
    }
    pts = keep;
  }
  return pts;
}


/** Ecken eines Möbels (Rückseite `back`, Breite längs `rotation`, Tiefe links davon) */
function furnCorners(m: OfficeFurniture): V[] {
  const a = (m.rotation * Math.PI) / 180, dir = { x: Math.cos(a), y: Math.sin(a) }, dep = { x: -dir.y, y: dir.x };
  const b0 = add(m.back, mul(dir, -m.w / 2)), b1 = add(m.back, mul(dir, m.w / 2));
  return [b0, b1, add(b1, mul(dep, m.d)), add(b0, mul(dep, m.d))];
}
const distToRing = (p: V, r: readonly V[]) => Math.min(...r.map((a, i) => { const b = r[(i + 1) % r.length]!, e = sub(b, a), L2 = dot(e, e) || 1; const t = Math.max(0, Math.min(1, dot(sub(p, a), e) / L2)); return len(sub(p, add(a, mul(e, t)))); }));
const insideTol = (p: V, r: readonly V[]) => pointInRing(p, r) || distToRing(p, r) < 0.03;

/**
 * Grundriss eines Vielecks mit Zentralkern als Ringteilung; null, wenn die Form dafür nicht taugt (konkav, Kante zu kurz für ein
 * Zimmer, Kern ragt in den Flurring) – dann bleibt der Ring aus Riegeln.
 */
export function ringPlanLayout(inp: RingPlanInput): OfficeLayout | null {
  const F = ccw(simplify(inp.F));
  const n = F.length;
  if (n < 3) return null;
  // nur konvexe Umrisse (konkave Ecken: Stufe 4 in Dok. 124)
  for (let i = 0; i < n; i++) if (cross(sub(F[i]!, F[(i + n - 1) % n]!), sub(F[(i + 1) % n]!, F[i]!)) <= 1e-6) return null;
  const { d, c } = inp;
  const C = ccw(inp.core);
  const student = inp.use === 'student';
  // Zimmertiefe je Kante: Regeltiefe, wo der Kern Platz lässt; sonst flacher bis zur Mindesttiefe (Bad + Bettlänge), damit der Flur
  // vor dem Kern seine Breite behält
  const dMin = student ? 4.2 : 4.6;
  const dE = F.map((a, i) => {
    const ee = unit(sub(F[(i + 1) % n]!, a)), ni = { x: -ee.y, y: ee.x };
    const toCore = Math.min(...C.map((p) => dot(sub(p, a), ni)));
    return Math.min(d, toCore - c);
  });
  if (dE.some((x) => x < dMin - 1e-6)) return null;
  const R = offsetConvex(F, dE);
  const K = offsetConvex(F, dE.map((x) => x + c));
  if (!R || !K) return null;
  try {
    if (ringsOf(polygonClipping.difference(toPoly(C), toPoly(K))).reduce((t, r) => t + areaOf(r), 0) > 0.05) return null;
  } catch { return null; }
  const axis = inp.axis ?? (student ? 3.45 : 3.6);
  const bathStd = LODGING_BATH[student ? 'student' : 'hotel'];
  // schmalste Zimmerachse am Flur: Bad + Tür + Wand
  const wMin = bathStd.w + 1.0;
  const e = F.map((a, i) => unit(sub(F[(i + 1) % n]!, a)));
  const nIn = e.map((x) => ({ x: -x.y, y: x.x }));

  const rooms: OfficeRoom[] = [];
  const doors: OfficeDoor[] = [];
  const windows: OfficeWindow[] = [];
  const furniture: OfficeFurniture[] = [];
  const findings: OfficeRoomFinding[] = [];

  const minA = student ? STUDENT_ROOM_MIN : HOTEL_ROOM_MIN;
  // Fußpunkte der Flurecke Rᵢ auf den Fassaden der Kanten i−1 und i; das Eckfeld Rᵢ–pmᵢ–Fᵢ–ppᵢ liegt zwischen den beiden Loten
  const pm = R.map((r, i) => add(r, mul(nIn[(i + n - 1) % n]!, -dE[(i + n - 1) % n]!)));
  const pp = R.map((r, i) => add(r, mul(nIn[i]!, -dE[i]!)));
  const kiteArea = F.map((f, i) => areaOf([R[i]!, pm[i]!, f, pp[i]!]));
  const LR = F.map((_, i) => len(sub(R[(i + 1) % n]!, R[i]!)));
  // Alle Zimmerwände stehen rechtwinklig auf ihrer Fassade; keine Wand läuft in eine Gebäudeecke. Das Eckfeld gehört zum Endzimmer der
  // längeren Kante (Grenze: das Lot Rᵢ–pmᵢ bzw. Rᵢ–ppᵢ). Hinter den Bädern (Tiefe H) dürfen die Trennwände parallel zur Fassade
  // verspringen: so verteilt sich die Fläche der Eckfelder auf die Nachbarzimmer, am Flur behält jedes Zimmer Bad + Durchgang
  let kiteToStart = F.map((_, i) => LR[i]! >= LR[(i + n - 1) % n]! - 0.01);
  const PASS = 1.0;
  type Slot = { i: number; xc0: number; xc1: number; xf0: number; xf1: number; ks: boolean; ke: boolean; type: LodgingRoomType; span: number; mirror: boolean };
  /** Badmaße eines Zimmers, wie das Modul sie setzt (das barrierefreie Bad wächst mit der Zimmerbreite) */
  const bathCache = new Map<string, { w: number; d: number } | null>();
  const bathDims = (s: { type: LodgingRoomType; xc0: number; xc1: number; i: number }): { w: number; d: number } | null => {
    const W = s.xc1 - s.xc0, key = `${s.type}:${W.toFixed(4)}:${dE[s.i]!.toFixed(4)}`;
    if (!bathCache.has(key)) {
      const m = lodgingModule({ o: { x: 0, y: 0 }, ex: { x: 1, y: 0 }, n: { x: 0, y: 1 }, W, D: dE[s.i]! }, s.type, false, 1, false);
      const b = m.rooms.find((r) => r.kind === 'bath');
      bathCache.set(key, b ? { w: Math.max(...b.ring.map((p) => p.x)) - Math.min(...b.ring.map((p) => p.x)), d: Math.max(...b.ring.map((p) => p.y)) } : null);
    }
    return bathCache.get(key)!;
  };
  const Ks = (i: number) => (kiteToStart[i] ? kiteArea[i]! : 0);
  const Ke = (i: number) => (!kiteToStart[(i + 1) % n] ? kiteArea[(i + 1) % n]! : 0);
  /** Badseiten: weg vom Eckfeld, sonst Rücken an Rücken mit dem Nachbarbad */
  const setMirrors = (row: Slot[]) => {
    let prev: boolean | null = null;
    for (const s of row) {
      s.mirror = s.ks && !s.ke ? true : s.ke && !s.ks ? false : prev === null ? false : !prev;
      prev = s.mirror;
    }
  };
  /** offener Teil der Flurzone eines Zimmers (ohne Bad) */
  const openOf = (s: Slot) => { const b = bathDims(s); return !b ? [s.xc0, s.xc1] : s.mirror ? [s.xc0, s.xc1 - b.w] : [s.xc0 + b.w, s.xc1]; };
  const depthH = (row: Slot[]) => Math.max(bathStd.d, ...row.map((s) => bathDims(s)?.d ?? 0));
  /** Fassadengrenzen so, dass die Zimmer gleich groß werden, begrenzt durch den Durchgang neben dem Bad; Flächen der Zimmer ohne Bad */
  const placeFacade = (i: number, row: Slot[]): number[] => {
    const D = dE[i]!, H = depthH(row), L = LR[i]!, k = row.length;
    const total = L * D + Ks(i) + Ke(i);
    const T = total / k;
    row[0]!.xf0 = 0;
    row[k - 1]!.xf1 = L;
    for (let q = 1; q < k; q++) {
      const A = row[q - 1]!, B = row[q]!, x = B.xc0;
      const cum = q * T;
      let xf = D > H + 0.5 ? (cum - Ks(i) - x * H) / (D - H) : x;
      // Durchgang: A behält über seiner Flurzone mindestens PASS Fassadenzone, B ebenso; nie über das Bad hinaus, das unter dem Versprung liegt
      const oA = openOf(A), oB = openOf(B);
      xf = Math.min(xf, oB[1]! - PASS, x + (B.mirror ? 0 : (bathDims(B)?.w ?? 0)));
      xf = Math.max(xf, oA[0]! + PASS, x - (A.mirror ? (bathDims(A)?.w ?? 0) : 0));
      if (B.type === 'service' || A.type === 'service') xf = x;
      A.xf1 = xf;
      B.xf0 = xf;
    }
    return row.map((s, q) => (s.xc1 - s.xc0) * H + (s.xf1 - s.xf0) * (D - H) + (q === 0 ? Ks(i) : 0) + (q === k - 1 ? Ke(i) : 0) - (bathDims(s) ? bathDims(s)!.w * bathDims(s)!.d : 0));
  };
  const okRow = (i: number, row: Slot[]) => placeFacade(i, row).every((a, q) => row[q]!.type === 'service' || a >= minA - 1e-6) && row.every((s) => s.ks || s.ke || s.xf1 - s.xf0 >= 2.2);
  /** Zimmerreihe einer Kante: so viele Zimmer wie möglich (Bad + Tür am Flur, Regelachse, Mindestfläche) */
  const edgeRow = (i: number): Slot[] | null => {
    const D = dE[i]!, L = LR[i]!;
    const make = (k: number): Slot[] => {
      const w = L / k;
      const row = Array.from({ length: k }, (_, q): Slot => ({ i, xc0: q * w, xc1: (q + 1) * w, xf0: q * w, xf1: (q + 1) * w, ks: q === 0 && Ks(i) > 0, ke: q === k - 1 && Ke(i) > 0, type: student ? 'student' : 'hotel', span: 1, mirror: false }));
      setMirrors(row);
      return row;
    };
    for (let k = Math.min(Math.floor(L / wMin + 1e-9), Math.floor((L + (Ks(i) + Ke(i)) / D) / (axis * 0.9) + 1e-9), Math.floor((L * D + Ks(i) + Ke(i)) / (minA + bathStd.w * bathStd.d) + 1e-9)); k >= 1; k--) {
      const r = make(k);
      if (okRow(i, r)) return r;
    }
    return null;
  };
  // Eckfelder so auf die Kanten verteilen, dass die meisten Zimmer entstehen (bei Gleichstand: zur längeren Kante)
  {
    const pref = kiteToStart;
    let best: { mask: boolean[]; n: number; dev: number } | null = null;
    const nm = n <= 10 ? 1 << n : 1;
    for (let m = 0; m < nm; m++) {
      const mask = n <= 10 ? F.map((_, i) => ((m >> i) & 1) === 1) : pref;
      kiteToStart = mask;
      let cnt = 0;
      for (let i = 0; i < n && cnt >= 0; i++) { const r = edgeRow(i); cnt = r ? cnt + r.length : -1; }
      if (cnt < 0) continue;
      const dev = mask.reduce((t, x, i) => t + (x !== pref[i] ? 1 : 0), 0);
      if (!best || cnt > best.n || (cnt === best.n && dev < best.dev)) best = { mask, n: cnt, dev };
    }
    if (!best) return null;
    kiteToStart = best.mask;
  }
  const slots: Slot[] = [];
  for (let i = 0; i < n; i++) {
    const row = edgeRow(i);
    if (!row) return null;
    slots.push(...row);
  }
  const rowOf = (i: number) => slots.filter((x) => x.i === i);
  // Nebenraum (Etagenoffice bzw. Gemeinschaftsraum) mitten auf den Kanten mit den meisten Zimmern, barrierefreie Zimmer auf den
  // breitesten Regelachsen, Zimmermix paarweise – jeweils nur, wenn die Kante danach noch aufgeht
  const plainSlot = (x: Slot | undefined): x is Slot => !!x && x.span === 1 && !x.ks && !x.ke && (x.type === 'hotel' || x.type === 'student');
  const tryType = (x: Slot, t: LodgingRoomType) => {
    const old = x.type;
    x.type = t;
    const row = rowOf(x.i);
    setMirrors(row);
    if (okRow(x.i, row)) return true;
    x.type = old;
    setMirrors(row);
    placeFacade(x.i, row);
    return false;
  };
  const nRooms = slots.length;
  const nService = student ? (nRooms >= 6 ? Math.ceil(nRooms / 24) : 0) : nRooms >= 30 ? 2 : nRooms >= 10 ? 1 : 0;
  const centrality = (x: Slot) => { const row = rowOf(x.i); return Math.abs(row.indexOf(x) - (row.length - 1) / 2); };
  const usedEdges = new Set<number>();
  let nSvc = 0;
  for (const x of slots.filter(plainSlot).sort((a, b) => rowOf(b.i).length - rowOf(a.i).length || centrality(a) - centrality(b))) {
    if (nSvc >= nService) break;
    if (usedEdges.has(x.i)) continue;
    if (!tryType(x, 'service')) continue;
    usedEdges.add(x.i);
    nSvc++;
  }
  const bfBath = LODGING_BATH[student ? 'student-bf' : 'hotel-bf'];
  const nBf = Math.max(1, Math.ceil((nRooms - nService) * 0.1));
  let nB = 0;
  for (const x of slots.filter((y) => plainSlot(y) && y.xc1 - y.xc0 >= bfBath.w + 1.5).sort((a, b) => b.xc1 - b.xc0 - (a.xc1 - a.xc0))) {
    if (nB >= nBf) break;
    if (tryType(x, student ? 'student-bf' : 'hotel-bf')) nB++;
  }
  const share = Math.max(0, Math.min(0.6, inp.pairs ?? 0));
  if (share > 0) {
    let want = Math.round((share * slots.filter(plainSlot).length) / 2);
    const edges = [...new Set(slots.map((x) => x.i))].sort((a, b) => rowOf(b).length - rowOf(a).length);
    for (const limit of [1, Infinity])
      for (const i of edges) {
        let got = 0;
        for (let q = rowOf(i).length - 1; q >= 1 && want > 0 && got < limit; q--) {
          const row = rowOf(i), a = row[q - 1], b = row[q];
          if (!plainSlot(a) || !plainSlot(b) || b.xc1 - a.xc0 < 5.2) continue;
          const keep = { ...a }, at = slots.indexOf(b);
          a.xc1 = b.xc1;
          a.xf1 = b.xf1;
          a.span = 2;
          a.type = student ? 'student-double' : 'hotel-suite';
          slots.splice(at, 1);
          setMirrors(rowOf(i));
          if (!okRow(i, rowOf(i))) { Object.assign(a, keep); slots.splice(at, 0, b); setMirrors(rowOf(i)); placeFacade(i, rowOf(i)); continue; }
          want--;
          got++;
          q--;
        }
      }
  }

  // Kerntüren: aus dem Kernmuster, sonst eine an der längsten Kernkante
  const nC = C.length;
  const coreEdgeOf = (p: V) => C.findIndex((a, i) => { const b = C[(i + 1) % nC]!; const dd = sub(b, a), Lc = len(dd); const t = dot(sub(p, a), dd) / (Lc * Lc); return t > -0.01 && t < 1.01 && Math.abs(cross(dd, sub(p, a))) / Lc < 0.25; });
  // nur Türen auf den Türkanten des Kernmusters (dort liegt der Kernvorraum; die Riegeltüren an den anderen Seiten führten auf Treppe
  // oder Aufzug), je Ort eine; ohne passende Tür eine in der Mitte der ersten Türkante
  const spans = (inp.coreFits ?? []).flatMap((f) => f.doorSpans);
  const onSpan = (p: V, [a, b]: [V, V]) => { const dd = sub(b, a), Ls = len(dd) || 1; const t = dot(sub(p, a), dd) / (Ls * Ls); return t >= -0.02 && t <= 1.02 && Math.abs(cross(dd, sub(p, a))) / Ls < 0.3; };
  // Vorderkante des Kernvorraums zuerst (spans[0]); Seitenkanten nur, wenn dort keine Tür liegt
  let cd = (inp.coreDoors ?? []).filter((x) => coreEdgeOf(x.at) >= 0 && (!spans.length || onSpan(x.at, spans[0]!)));
  if (!cd.length) cd = (inp.coreDoors ?? []).filter((x) => coreEdgeOf(x.at) >= 0 && (!spans.length || spans.some((sp) => onSpan(x.at, sp))));
  cd = cd.filter((x, k) => !cd.slice(0, k).some((y) => len(sub(y.at, x.at)) < 1.5));
  if (!cd.length && spans.length) {
    const [a, b] = spans[0]!, dd = unit(sub(b, a)), mid = mul(add(a, b), 0.5), j = coreEdgeOf(mid);
    if (j >= 0) { const o = { x: dd.y, y: -dd.x }; const out = dot(o, sub(mid, C[j]!)) >= 0 && dot(sub(mid, C.reduce((t, p) => add(t, mul(p, 1 / nC)), { x: 0, y: 0 })), o) > 0 ? o : mul(o, -1); cd = [{ at: rp(mid), dir: dd, width: 1.01, into: rp(add(mid, out)), kind: 'treppenhaus' }]; }
  }
  if (cd.length) doors.push(...cd);
  else {
    let bi = 0;
    for (let i = 1; i < nC; i++) if (len(sub(C[(i + 1) % nC]!, C[i]!)) > len(sub(C[(bi + 1) % nC]!, C[bi]!))) bi = i;
    const a = C[bi]!, b = C[(bi + 1) % nC]!, dd = unit(sub(b, a));
    const mid = mul(add(a, b), 0.5);
    doors.push({ at: rp(mid), dir: dd, width: 1.01, into: rp(add(mid, { x: dd.y, y: -dd.x })), kind: 'treppenhaus' });
  }
  const doorEdges = new Set(doors.filter((x) => x.kind === 'treppenhaus' || coreEdgeOf(x.at) >= 0).map((x) => coreEdgeOf(x.at)).filter((j) => j >= 0));

  // Kernzone (Nutzer 16.12.2026): Mitte K ohne Kern, gegliedert nach den Kernkanten: vor jeder Kernkante ein Feld bis zur Flurlinie K
  // (fassadenparallel), an den Kernecken Eckfelder. Seitenwände liegen immer in der Flucht der Kernkanten: kein Versprung zwischen
  // Kern und Nebenraum. Je Gebäude entscheidet die Form, was aus einem Feld ohne Kerntür wird:
  //  - Aufenthalt: das tiefste große Feld bleibt offen (Aufweitung mit Sitzgruppe); bei vielen Zimmern öffnet sich das gegenüberliegende
  //    Fassadenzimmer zum Flur, damit Tageslicht hineinkommt
  //  - Nebenraum rechtwinklig: Rechteck Kernkante × kleinste Tiefe, der Keil davor wird Flur (Aufweitung)
  //  - Nebenraum spitzwinklig: das ganze Feld, wenn das Rechteck zu flach wäre
  //  - sonst Flur
  const ringP = (r: readonly V[]): [number, number][][] => [r.map((q) => [q.x, q.y] as [number, number])];
  const big = 1000;
  const outN = C.map((a, j) => { const dd = unit(sub(C[(j + 1) % nC]!, a)); return { x: dd.y, y: -dd.x }; });
  const NEB_DEPTH = 1.25, NEB_AREA = 4.5, LOUNGE_AREA = 12, LOUNGE_DEPTH = 2.4;
  type Side = { j: number; ring: V[]; area: number; dmin: number; dmax: number; okFrac: number; Lc: number };
  const sideList: Side[] = [];
  try {
    const M = polygonClipping.difference(toPoly(K), toPoly(C));
    for (let j = 0; j < nC; j++) {
      if (doorEdges.has(j)) continue;
      const a = C[j]!, b = C[(j + 1) % nC]!, o = outN[j]!, ex = unit(sub(b, a)), Lc = len(sub(b, a));
      const strip = [a, b, add(b, mul(o, big)), add(a, mul(o, big))];
      const parts = polygonClipping.intersection(M, ringP(ccw(strip)));
      if (parts.length !== 1 || parts[0]!.length !== 1) continue;
      const ring = simplify(ccw(parts[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y }))));
      // Tiefe je Stelle längs der Kernkante: Strahl in Richtung o bis zur Flurlinie K
      const depthAt = (t: number) => {
        const p0 = add(a, mul(ex, t));
        let best = Infinity;
        K.forEach((k0, i) => { const k1 = K[(i + 1) % K.length]!, ed = sub(k1, k0), den = cross(o, ed); if (Math.abs(den) < 1e-9) return; const w = sub(k0, p0); const s1 = cross(w, ed) / den, s2 = cross(w, o) / den; if (s1 > -1e-6 && s2 > -1e-6 && s2 < 1 + 1e-6) best = Math.min(best, s1); });
        return best;
      };
      const ds: number[] = [];
      for (let q = 0; q <= 40; q++) ds.push(depthAt((Lc * q) / 40));
      if (ds.some((x) => !Number.isFinite(x))) continue;
      sideList.push({ j, ring, area: areaOf(ring), dmin: Math.min(...ds), dmax: Math.max(...ds), okFrac: ds.filter((x) => x >= NEB_DEPTH).length / ds.length, Lc });
    }
  } catch { return null; }
  const rectOf = (sd: Side): V[] => { const a = C[sd.j]!, b = C[(sd.j + 1) % nC]!, o = outN[sd.j]!; return [a, b, add(b, mul(o, sd.dmin)), add(a, mul(o, sd.dmin))]; };
  const canRect = (sd: Side) => sd.dmin >= NEB_DEPTH && sd.Lc * sd.dmin >= NEB_AREA && sd.Lc >= 1.5;
  const canAcute = (sd: Side) => sd.okFrac >= 0.6 && sd.area >= NEB_AREA && sd.Lc >= 1.5;
  const zoneRooms: { ring: V[]; kind: 'storage' | 'lounge'; side: number }[] = [];
  {
    const free = [...sideList].sort((x, y) => y.area - x.area);
    const lounge = free.find((sd) => sd.area >= LOUNGE_AREA && sd.dmax >= LOUNGE_DEPTH);
    if (lounge) zoneRooms.push({ ring: lounge.ring, kind: 'lounge', side: lounge.j });
    const need = student ? 1 : 2;
    for (const sd of free) {
      if (sd === lounge || zoneRooms.filter((z) => z.kind === 'storage').length >= need) continue;
      if (canRect(sd)) zoneRooms.push({ ring: ccw(rectOf(sd)), kind: 'storage', side: sd.j });
      else if (canAcute(sd)) zoneRooms.push({ ring: sd.ring, kind: 'storage', side: sd.j });
    }
  }
  // Tageslicht für den Aufenthalt: das Fassadenzimmer gegenüber öffnet sich zum Flur – nur bei vielen Zimmern (≥ 14 je Geschoss)
  const loungeSlots = new Set<Slot>();
  const lz = zoneRooms.find((z) => z.kind === 'lounge');
  if (lz && slots.filter((x) => x.type !== 'service').length >= 14) {
    const o = outN[lz.side]!, cz = mul(lz.ring.reduce((t, q) => add(t, q), { x: 0, y: 0 }), 1 / lz.ring.length);
    let fi = 0;
    for (let i = 1; i < n; i++) if (dot(nIn[i]!, o) < dot(nIn[fi]!, o)) fi = i;
    const uC = dot(sub(cz, R[fi]!), e[fi]!);
    const cand = rowOf(fi).filter((x) => plainSlot(x) && x.xc0 <= uC && uC <= x.xc1)[0] ?? rowOf(fi).filter(plainSlot).sort((x, y) => Math.abs((x.xc0 + x.xc1) / 2 - uC) - Math.abs((y.xc0 + y.xc1) / 2 - uC))[0];
    if (cand && Math.abs((cand.xc0 + cand.xc1) / 2 - uC) < 3 && dot(nIn[fi]!, o) < -0.7 && tryType(cand, 'service')) loungeSlots.add(cand);
  }

  let uNo = 0;
  for (let i = 0; i < n; i++) {
    const row = rowOf(i), j = (i + 1) % n, D = dE[i]!, ex = e[i]!, out = mul(nIn[i]!, -1);
    placeFacade(i, row);
    const H = depthH(row);
    for (const s of row) {
      const at = (u: number, v: number) => rp(add(add(R[i]!, mul(ex, u)), mul(out, v)));
      const W = s.xc1 - s.xc0;
      const unitNo = s.type === 'service' ? 900 + uNo : ++uNo;
      const m = lodgingModule({ o: at(s.xc0, 0), ex, n: out, W, D }, s.type, s.mirror, unitNo, false);
      const bathM = m.rooms.find((r) => r.kind === 'bath');
      const mainM = m.rooms.find((r) => r.kind !== 'bath')!;
      // Zimmer aus Rechtecken im Kantensystem (u längs, v zur Fassade; Stoßkanten haben dort exakt gleiche Koordinaten): Flurzone ohne
      // Bad, Fassadenzone (Versprung bei H), Eckfelder
      const loc = (p: V): V => { const w = sub(p, R[i]!); return { x: dot(w, ex), y: dot(w, out) }; };
      const rect = (u0: number, u1: number, v0: number, v1: number): V[] => [{ x: u0, y: v0 }, { x: u1, y: v0 }, { x: u1, y: v1 }, { x: u0, y: v1 }];
      const pieces: V[][] = [];
      const b = bathDims(s);
      if (b) {
        const bd = Math.min(H, b.d);
        if (!s.mirror) { pieces.push(rect(s.xc0 + b.w, s.xc1, 0, H)); if (bd < H - 1e-6) pieces.push(rect(s.xc0, s.xc0 + b.w, bd, H)); }
        else { pieces.push(rect(s.xc0, s.xc1 - b.w, 0, H)); if (bd < H - 1e-6) pieces.push(rect(s.xc1 - b.w, s.xc1, bd, H)); }
      } else pieces.push(rect(s.xc0, s.xc1, 0, H));
      pieces.push(rect(s.xf0, s.xf1, H, D));
      const L = LR[i]!;
      if (s.ks) pieces.push([{ x: 0, y: 0 }, { x: 0, y: D }, loc(F[i]!), loc(pm[i]!)]);
      if (s.ke) pieces.push([{ x: L, y: 0 }, loc(pp[j]!), loc(F[j]!), { x: L, y: D }]);
      let mainR: V[] | null = null;
      try {
        const [p0, ...pr] = pieces.map((r) => toPoly(ccw(r)));
        const u = polygonClipping.union(p0!, ...pr);
        const big = u.filter((pl) => areaOf(pl[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))) > 0.01);
        if (big.length === 1 && big[0]!.length === 1) mainR = ccw(simplify(big[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y })), 0.002).map((p) => at(p.x, p.y)));
      } catch { /* unten */ }
      if (!mainR) return null;
      const base = rooms.length;
      if (bathM) rooms.push(bathM);
      rooms.push({ ...mainM, ring: mainR.map(rp), area: r4(areaOf(mainR)), window: true });
      const main = rooms[rooms.length - 1]!;
      if (!loungeSlots.has(s)) doors.push(...m.doors);
      windows.push({ at: at((s.xf0 + s.xf1) / 2, D), dir: ex, width: r4(Math.max(0.9, Math.min(2.4, s.xf1 - s.xf0 - 0.9))) });
      const kiteWin = (a: V, c: V) => { const Lk = len(sub(c, a)); if (Lk >= 1.5) windows.push({ at: rp(lerp(a, c, 0.5)), dir: unit(sub(c, a)), width: r4(Math.min(2.4, Lk - 0.9)) }); };
      if (s.ks) { kiteWin(pm[i]!, F[i]!); kiteWin(F[i]!, pp[i]!); }
      if (s.ke) { kiteWin(pm[j]!, F[j]!); kiteWin(F[j]!, pp[j]!); }
      // Möbel des Moduls, die im Zimmer stehen; die übrigen neu an einer freien Wand
      const P = (rg: V[], t: string, w: number, dd: number, cl: number) => placeAlongWalls(rg, furniture, doors, windows, t, w, dd, cl);
      const roomOf = (x: OfficeFurniture) => (bathM && pointInRing(x.at, bathM.ring) ? bathM.ring : mainR!);
      const keep = m.furniture.filter((x) => furnCorners(x).every((p) => insideTol(p, roomOf(x))));
      furniture.push(...keep);
      for (const x of m.furniture.filter((y) => !keep.includes(y))) {
        const rg = roomOf(x);
        if (P(rg, x.type, x.w, x.d, 0.6) || P(rg, x.type, x.w, x.d, 0.3)) continue;
        if (x.type === 'bett-doppel') P(rg, 'bett-doppel', 1.4, 2.0, 0.5) || P(rg, 'bett-einzel', 0.9, 2.0, 0.5);
        else if (x.type === 'kleiderschrank') P(rg, 'kleiderschrank', 0.6, 0.6, 0.4);
      }
      // Schrank in jedem Zimmer (Formvergleich Achteck, 17.12.2026: Modul 3,08 m breit, Vorraum zu schmal für die Garderobe): Kleiderschrank
      // an einer freien Wand des Zimmers, notfalls schmal; sonst weicht der Sessel bzw. ein Nachttisch
      if ((main.kind === 'guest' || main.kind === 'student') && !furniture.some((x) => x.type === 'kleiderschrank' && (pointInRing(x.at, main.ring) || (bathM && pointInRing(x.at, bathM.ring))))) {
        const K = () => P(main.ring, 'kleiderschrank', 1.0, 0.6, 0.6) || P(main.ring, 'kleiderschrank', 0.8, 0.6, 0.5) || P(main.ring, 'kleiderschrank', 0.6, 0.6, 0.3) || P(main.ring, 'kleiderschrank', 0.8, 0.4, 0.3);
        if (!K())
          for (const t of ['sessel', 'nachttisch', 'nachttisch']) {
            const q = furniture.findIndex((x) => x.type === t && pointInRing(x.at, main.ring));
            if (q < 0) continue;
            const old = furniture.splice(q, 1)[0]!;
            if (K()) break;
            furniture.push(old);
          }
      }
      if ((s.ks || s.ke) && s.type !== 'service' && main.area >= minA + 6) P(main.ring, 'sessel', 0.8, 0.8, 0.6);
      if ((main.kind === 'guest' || main.kind === 'student') && main.area < minA - 1e-6) findings.push({ kind: 'roomArea', at: at((s.xc0 + s.xc1) / 2, D / 2), room: rooms.length - 1 });
      if (!student && main.kind === 'guest' && main.area >= 26 && !main.name) main.name = 'Suite';
      if (loungeSlots.has(s)) {
        // belichteter Aufenthalt: offen zum Flur (virtuelle Wand), Fenster bleiben
        for (let q = furniture.length - 1; q >= 0; q--) if (pointInRing(furniture[q]!.at, main.ring)) furniture.splice(q, 1);
        Object.assign(main, { kind: 'corridor', unit: 0, name: 'Aufenthalt', window: true });
        P(main.ring, 'sofa', 2.0, 0.9, 1.0) || P(main.ring, 'sessel', 0.8, 0.8, 0.8);
        P(main.ring, 'sessel', 0.8, 0.8, 0.8);
        continue;
      }
      if (s.type === 'service') {
        const r = rooms[base]!;
        for (let q = furniture.length - 1; q >= 0; q--) if (pointInRing(furniture[q]!.at, r.ring)) furniture.splice(q, 1);
        if (student) {
          r.kind = 'common';
          P(r.ring, 'kuechenzeile', 2.4, 0.6, 1.2) || P(r.ring, 'kuechenzeile', 1.8, 0.6, 1.0);
          P(r.ring, 'esstisch', 1.2, 0.8, 1.0);
        } else {
          r.name = 'Etagenoffice';
          P(r.ring, 'regal', 1.6, 0.4, 0.8);
        }
      }
    }
  }
  // Flur: Ring R … K und alle übrigen Felder als eine Fläche, in zwei Hälften längs der Kernachse (jede ein einfaches Vieleck; die
  // Stoßlinie ist virtuell, gezeichnet wird eine graue Fläche)
  try {
    const hole = polygonClipping.union(ringP(C), ...zoneRooms.map((x) => ringP(x.ring)));
    const flur = polygonClipping.difference(toPoly(R), hole);
    const cc = C.reduce((t, p) => add(t, mul(p, 1 / nC)), { x: 0, y: 0 });
    const ax = unit(sub(C[1]!, C[0]!)), nx = { x: -ax.y, y: ax.x };
    const half = (sg: number): V[] => [add(cc, mul(ax, -big)), add(cc, mul(ax, big)), add(add(cc, mul(ax, big)), mul(nx, sg * big)), add(add(cc, mul(ax, -big)), mul(nx, sg * big))];
    for (const sg of [1, -1])
      for (const p of polygonClipping.intersection(flur, ringP(ccw(half(sg))))) {
        if (p.length !== 1) return null;
        const ring = simplify(ccw(p[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))));
        if (ring.length < 3 || areaOf(ring) < 0.05) continue;
        rooms.push({ ring: ring.map(rp), kind: 'corridor', unit: 0, workplaces: 0, area: r4(areaOf(ring)), window: false, name: 'Flur' });
      }
  } catch { return null; }
  // Aufenthalt (offen, ohne Wand zum Flur) und Nebenräume mit Tür zum Flur (Mitte der längsten Kante auf der Flurlinie K)
  const onK = (p: V) => K.some((a, i) => { const b = K[(i + 1) % K.length]!; const dd = sub(b, a), Lk = len(dd); const t = dot(sub(p, a), dd) / (Lk * Lk); return t > -0.001 && t < 1.001 && Math.abs(cross(dd, sub(p, a))) / Lk < 0.02; });
  const nebNames = student ? ['Abstellraum', 'Putzraum'] : ['Wäschelager', 'Putzraum'];
  let nNeb = 0;
  for (const z of [...zoneRooms].sort((x, y) => areaOf(y.ring) - areaOf(x.ring))) {
    const ring = z.ring.map(rp);
    if (z.kind === 'lounge') {
      rooms.push({ ring, kind: 'corridor', unit: 0, workplaces: 0, area: r4(areaOf(ring)), window: false, name: 'Aufenthalt' });
      placeAlongWalls(ring, furniture, doors, windows, 'sofa', 2.0, 0.9, 1.0) || placeAlongWalls(ring, furniture, doors, windows, 'sessel', 0.8, 0.8, 0.8);
      placeAlongWalls(ring, furniture, doors, windows, 'sessel', 0.8, 0.8, 0.8);
      continue;
    }
    rooms.push({ ring, kind: 'storage', unit: 0, workplaces: 0, area: r4(areaOf(ring)), window: false, name: nebNames[Math.min(nNeb++, nebNames.length - 1)]! });
    let best: [V, V] | null = null;
    ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]!; if (onK(a) && onK(b) && len(sub(b, a)) >= 1.1 && (!best || len(sub(b, a)) > len(sub(best[1], best[0])))) best = [a, b]; });
    // Rechteck-Nebenraum: Tür an der Kante zum Flurkeil (parallel zur Kernkante)
    if (!best) ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length]!; const onC = C.some((c0, k) => { const c1 = C[(k + 1) % nC]!, dd = sub(c1, c0), Lq = len(dd); return Math.abs(cross(dd, sub(a, c0))) / Lq < 0.02 && Math.abs(cross(dd, sub(b, c0))) / Lq < 0.02; }); if (!onC && Math.abs(cross(unit(sub(b, a)), outN[z.side]!)) > 0.99 && len(sub(b, a)) >= 1.1 && (!best || len(sub(b, a)) > len(sub(best[1], best[0])))) best = [a, b]; });
    if (best) {
      const [a, b] = best as [V, V], dd = unit(sub(b, a)), mid = mul(add(a, b), 0.5);
      doors.push({ at: rp(mid), dir: dd, width: 0.885, into: rp(add(mid, { x: -dd.y, y: dd.x })), kind: 'innen' });
      placeAlongWalls(ring, furniture, doors, windows, 'regal', Math.min(1.6, len(sub(b, a)) - 0.2), 0.4, 0.8);
    } else findings.push({ kind: 'noAccess', at: mul(ring.reduce((t, q) => add(t, q), { x: 0, y: 0 }), 1 / ring.length), room: rooms.length - 1 });
  }
  const walls = planarWalls(rooms, [{ quad: F, facade: F.map((_, i) => i) }], [C], [], doors);
  return { rooms, walls, doors, windows, furniture, findings, workplaces: 0, ...(inp.coreFits?.length ? { coreFits: inp.coreFits } : {}) };
}
