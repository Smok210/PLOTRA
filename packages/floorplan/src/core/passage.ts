import type { Mm, Rect } from '@/model';

/**
 * RFC 014 § 3.1 (U3a) – EV-PASSAGE: clear passage width along the circulation, measured on the FREE circulation
 * polygon (not only at doors). One implementation for gen/unit (constraint in the zone search and the pattern
 * derivation) and rules/checks (report); pure integer arithmetic, deterministic.
 *
 * Method (rules.json circulation.passage): a square of side `clear` is moved through the free area (union of `free`
 * minus `blocked`) – the morphological opening by clear/2 of the method text, computed exactly on the compressed
 * coordinates of the input instead of a 25-mm raster (same result for inputs on the raster, ≈ 100 × faster). The
 * square starts where it touches a start zone (entrance dock: 0,30 m in front of the Wohnungstür) and must reach
 * every target zone (dock in front of each room door / open edge). The square side is the clear width when `free`
 * holds NET rects; for wall-axis rects the caller adds the wall thickness (axis → net = − wall).
 */
export interface PassageZone {
  id: string;
  zone: Rect;
}

export interface PassageQuery {
  /** walkable area as a union of rects (mm) */
  free: readonly Rect[];
  /** subtracted from the free area (furniture, Garderobe, door swings into the path) */
  blocked?: readonly Rect[];
  /** side of the moving square (mm) */
  clear: Mm;
  /** raster (mm), rules.json circulation.passage.raster (0,025 m): step of the bottleneck width in the report */
  raster: Mm;
  /** dock zones of the entrance (the square starts wherever it overlaps one) */
  starts: readonly Rect[];
  /** dock zones that must be reached */
  targets: readonly PassageZone[];
}

export interface PassageResult {
  ok: boolean;
  /** ids of the target zones the square cannot reach (sorted) */
  unreachable: string[];
  /** no start zone reachable at all (the square does not fit at the entrance) */
  noStart: boolean;
}

const ovl = (a0: number, a1: number, b0: number, b1: number): number => Math.min(a1, b1) - Math.max(a0, b0);

/**
 * Exact test on the compressed coordinates of the input (no raster): every square inside the free set lies in a
 * maximal rectangle of it, so the square's configuration space is the union of [R.x0, R.x1 − c] × [R.y0, R.y1 − c]
 * over the rectangles R ⊆ F with both sides ≥ c (all column-span runs of the compressed grid – a superset of the
 * maximal ones). Two such pieces are connected iff R and S overlap by ≥ c in both directions; a zone is reached when
 * it overlaps a reached R with positive area (a square inside R covers every point of R).
 */
function exactCheck(q: PassageQuery): PassageResult {
  const c = q.clear;
  const blocked = q.blocked ?? [];
  const xs = [...new Set(q.free.flatMap((r) => [r.x0, r.x1]).concat(blocked.flatMap((r) => [r.x0, r.x1])))].sort(
    (a, b) => a - b,
  );
  const ys = [...new Set(q.free.flatMap((r) => [r.y0, r.y1]).concat(blocked.flatMap((r) => [r.y0, r.y1])))].sort(
    (a, b) => a - b,
  );
  const nx = xs.length - 1;
  const ny = ys.length - 1;
  const ids = q.targets.map((t) => t.id).sort();
  if (nx < 1 || ny < 1) return { ok: false, unreachable: ids, noStart: true };
  const cov = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const cy = ((ys[j] as number) + (ys[j + 1] as number)) / 2;
    for (let i = 0; i < nx; i++) {
      const cx = ((xs[i] as number) + (xs[i + 1] as number)) / 2;
      const inside = (r: Rect) => cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1;
      cov[j * nx + i] = q.free.some(inside) && !blocked.some(inside) ? 1 : 0;
    }
  }
  const rects: Rect[] = [];
  const colAll = new Uint8Array(ny);
  for (let i0 = 0; i0 < nx; i0++) {
    colAll.fill(1);
    for (let i1 = i0; i1 < nx; i1++) {
      let any = false;
      for (let j = 0; j < ny; j++) {
        colAll[j] = colAll[j]! & cov[j * nx + i1]!;
        if (colAll[j]) any = true;
      }
      if (!any) break;
      const x0 = xs[i0] as number;
      const x1 = xs[i1 + 1] as number;
      if (x1 - x0 < c) continue;
      let j = 0;
      while (j < ny) {
        if (!colAll[j]) {
          j++;
          continue;
        }
        const js = j;
        while (j < ny && colAll[j]) j++;
        const y0 = ys[js] as number;
        const y1 = ys[j] as number;
        if (y1 - y0 >= c) rects.push({ x0, y0, x1, y1 });
      }
    }
  }
  const hits = (z: Rect, r: Rect): boolean => ovl(z.x0, z.x1, r.x0, r.x1) > 0 && ovl(z.y0, z.y1, r.y0, r.y1) > 0;
  const n = rects.length;
  const seen = new Uint8Array(n);
  const stack: number[] = [];
  for (let i = 0; i < n; i++)
    if (q.starts.some((z) => hits(z, rects[i] as Rect))) {
      seen[i] = 1;
      stack.push(i);
    }
  const noStart = stack.length === 0;
  while (stack.length) {
    const a = rects[stack.pop() as number] as Rect;
    for (let j = 0; j < n; j++) {
      if (seen[j]) continue;
      const b = rects[j] as Rect;
      if (ovl(a.x0, a.x1, b.x0, b.x1) >= c && ovl(a.y0, a.y1, b.y0, b.y1) >= c) {
        seen[j] = 1;
        stack.push(j);
      }
    }
  }
  const unreachable = q.targets
    .filter((t) => !rects.some((r, i) => seen[i] === 1 && hits(t.zone, r)))
    .map((t) => t.id)
    .sort();
  return { ok: unreachable.length === 0 && !noStart, unreachable, noStart };
}

/** EV-PASSAGE: can a square of side `clear` move from the entrance to every target through the free area? */
export function passageCheck(q: PassageQuery): PassageResult {
  if (!q.targets.length) return { ok: true, unreachable: [], noStart: false };
  return exactCheck(q);
}

/**
 * Largest square side (multiple of the raster, ≤ `upTo`) with which every target is reachable – the clear width at
 * the bottleneck of the path (report value). 0 when not even one raster step connects.
 */
export function passageBottleneck(q: Omit<PassageQuery, 'clear'>, upTo: Mm): Mm {
  if (!q.targets.length) return upTo;
  const r = Math.max(1, q.raster);
  let lo = 0;
  let hi = Math.max(1, Math.floor(upTo / r));
  if (exactCheck({ ...q, clear: hi * r }).ok) return hi * r;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (exactCheck({ ...q, clear: mid * r }).ok) lo = mid;
    else hi = mid;
  }
  return lo * r;
}
