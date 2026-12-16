// Strenge Erreichbarkeit eines Bürogeschosses (Prüfstand Dok. 121): Start nur an Treppenhaustüren; Flure hängen über gemeinsame
// Kanten zusammen, alle anderen Räume nur über Türen. Liefert die unerreichbaren Räume.
import type { OfficeLayout } from '../../src/officeRooms.js';
type V = { x: number; y: number };
const sub = (a: V, b: V) => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const cross = (a: V, b: V) => a.x * b.y - a.y * b.x;
const len = (a: V) => Math.hypot(a.x, a.y);
const onEdge = (p: V, ring: readonly V[]) =>
  ring.some((q0, k) => {
    const q1 = ring[(k + 1) % ring.length]!;
    const e = sub(q1, q0), L = len(e);
    if (L < 1e-6) return false;
    const t = dot(sub(p, q0), e) / (L * L);
    return t > -0.01 && t < 1.01 && Math.abs(cross(e, sub(p, q0))) / L < 0.2;
  });
/** gemeinsame Kante (kollinear, Überdeckung ≥ 0,9 m) */
const touch = (A: readonly V[], B: readonly V[]) => {
  for (let i = 0; i < A.length; i++) {
    const a0 = A[i]!, a1 = A[(i + 1) % A.length]!;
    const e = sub(a1, a0), L = len(e);
    if (L < 0.9) continue;
    const d = { x: e.x / L, y: e.y / L };
    for (let j = 0; j < B.length; j++) {
      const b0 = B[j]!, b1 = B[(j + 1) % B.length]!;
      if (Math.abs(cross(d, sub(b0, a0))) > 0.3 || Math.abs(cross(d, sub(b1, a0))) > 0.3) continue;
      const s0 = dot(sub(b0, a0), d), s1 = dot(sub(b1, a0), d);
      if (Math.min(L, Math.max(s0, s1)) - Math.max(0, Math.min(s0, s1)) >= 0.9) return true;
    }
  }
  return false;
};
export function unreachableRooms(lay: OfficeLayout): number[] {
  const R = lay.rooms;
  const seen = new Set<number>(R.flatMap((r, i) => (lay.doors.some((d) => d.kind === 'treppenhaus' && onEdge(d.at, r.ring)) ? [i] : [])));
  const q = [...seen];
  const inner = lay.doors.filter((d) => d.kind === 'innen');
  while (q.length) {
    const i = q.shift()!;
    R.forEach((r, k) => {
      if (seen.has(k)) return;
      const viaDoor = inner.some((d) => onEdge(d.at, R[i]!.ring) && onEdge(d.at, r.ring));
      const viaHall = R[i]!.kind === 'corridor' && r.kind === 'corridor' && touch(R[i]!.ring, r.ring);
      // Teile desselben Programmraums (Kantine über zwei Zonen) sind ein Raum
      const viaPart = !!r.ref && r.ref === R[i]!.ref && touch(R[i]!.ring, r.ring);
      if (viaDoor || viaHall || viaPart) { seen.add(k); q.push(k); }
    });
  }
  return R.flatMap((_, i) => (seen.has(i) ? [] : [i]));
}

/**
 * Erreichbarkeit über das ganze Geschoss (Ringglieder ohne eigenen Kern, 16.12.2026): alle Abschnitte zusammen, Flure verschiedener
 * Abschnitte hängen über gemeinsame Kanten zusammen. Liefert je Abschnitt die unerreichbaren Räume.
 */
export function unreachableOnFloor(lays: readonly OfficeLayout[]): number[][] {
  const rooms = lays.flatMap((L) => L.rooms);
  const doors = lays.flatMap((L) => L.doors);
  const merged = { rooms, doors } as unknown as OfficeLayout;
  const all = new Set(unreachableRooms(merged));
  const out: number[][] = [];
  let off = 0;
  for (const L of lays) {
    out.push(L.rooms.flatMap((_, i) => (all.has(off + i) ? [i] : [])));
    off += L.rooms.length;
  }
  return out;
}
