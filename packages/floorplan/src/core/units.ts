import { GRID_MM, type M2, type Meter, type Mm } from '@/model';

/** Normalises -0 to 0 (stable JSON / hashes). */
function nz(x: number): number {
  return x === 0 ? 0 : x;
}

/** Metres → integer millimetres (Math.round). */
export function mm(m: Meter): Mm {
  return nz(Math.round(m * 1000));
}

/** Millimetres → metres. */
export function toM(x: Mm): Meter {
  return nz(x / 1000);
}

/** mm² → m², rounded to 4 decimals. */
export function m2(mm2: number): M2 {
  return nz(Math.round(mm2 / 100) / 10_000);
}

function checkGrid(grid: Mm): void {
  if (!(grid > 0) || !Number.isFinite(grid)) throw new RangeError(`Rastermaß muss > 0 sein (grid=${grid})`);
}

/** Largest multiple of `grid` ≤ x (grid default GRID_MM = 125). */
export function floorTo(x: Mm, grid: Mm = GRID_MM): Mm {
  checkGrid(grid);
  return nz(Math.floor(x / grid) * grid);
}

/** Smallest multiple of `grid` ≥ x. */
export function ceilTo(x: Mm, grid: Mm = GRID_MM): Mm {
  checkGrid(grid);
  return nz(Math.ceil(x / grid) * grid);
}

/** Nearest multiple of `grid` (halves round towards +∞, deterministic). */
export function roundTo(x: Mm, grid: Mm = GRID_MM): Mm {
  checkGrid(grid);
  return nz(Math.round(x / grid) * grid);
}

/** Rounds a score to 1e-9 so that float noise never decides a comparison (module-contracts §0.5). */
export function roundScore(s: number): number {
  return nz(Math.round(s * 1e9) / 1e9);
}
