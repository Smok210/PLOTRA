import { AXIS_GRID_PREFERRED_MM, type Mm, type Polygon, type Vec2 } from '@/model';
import { InvariantError, roundTo } from '@/core';
import { dedupeRing } from './polygon';

/** Snaps every vertex to the nearest grid point and removes resulting duplicates. */
export function snapPolygon(p: Polygon, grid: Mm): Polygon {
  const f = (r: Vec2[]) => dedupeRing(r.map((v) => ({ x: roundTo(v.x, grid), y: roundTo(v.y, grid) })));
  const out: Polygon = { outer: f(p.outer) };
  const holes = (p.holes ?? []).map(f).filter((h) => h.length >= 3);
  if (holes.length) out.holes = holes;
  return out;
}

/** The position closest to x (ties: the smaller position). Throws on an empty list. */
export function nearestOf(x: Mm, positions: readonly Mm[]): Mm {
  if (!positions.length) throw new InvariantError('nearestOf: leere Liste');
  let best = positions[0] as Mm;
  for (const p of positions) {
    const d = Math.abs(p - x);
    const db = Math.abs(best - x);
    if (d < db || (d === db && p < best)) best = p;
  }
  return best;
}

/** All positions ≡ phase (mod step) within [lo, hi], ascending (step default 1250 mm). */
export function axisPositions(lo: Mm, hi: Mm, phase: Mm, step: Mm = AXIS_GRID_PREFERRED_MM): Mm[] {
  if (!(step > 0)) throw new InvariantError(`axisPositions: Schrittweite ${step} ≤ 0`);
  const out: Mm[] = [];
  const ph = ((phase % step) + step) % step;
  let x = Math.ceil((lo - ph) / step) * step + ph;
  for (; x <= hi; x += step) out.push(x === 0 ? 0 : x);
  return out;
}
