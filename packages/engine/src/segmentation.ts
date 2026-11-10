/**
 * Segmentation of building centrelines into blocks: corner modules with 22.7 m legs,
 * straight blocks of 15–28 m (preferred ~21 m), remainders absorbed by neighbouring corner legs.
 */
import { PLAN } from './defaults.js';
import { add, dist, mul, norm, sub, type V } from './geometry.js';
import { CORNER_IDS, GENERIC_ID, chooseFamily, usesGeneric } from './typologies.js';
import type { BlockPlanConfig } from './types.js';

export interface SegBlock {
  centerline: V[];
  corner: boolean;
  startGable: boolean;
  endGable: boolean;
  typologyId: string;
  length: number;
}

function splitCount(r: number, generic: boolean): number | null {
  const pref = generic ? PLAN.genericBlock : PLAN.preferredBlock;
  const minB = generic ? 8 : PLAN.minBlockRelaxed;
  const maxB = generic ? 14 : PLAN.maxBlock;
  const kmin = Math.max(1, Math.ceil(r / maxB - 1e-9));
  const kmax = Math.floor(r / minB + 1e-9);
  if (kmax < kmin) return null;
  return Math.min(kmax, Math.max(kmin, Math.round(r / pref)));
}

/**
 * @param pts polyline points; for closed rings pass the ring vertices WITHOUT repeating the first point.
 */
export function segmentRun(pts: V[], closed: boolean, width: number, cfg: BlockPlanConfig, gables = { start: true, end: true }): SegBlock[] | null {
  const generic = usesGeneric(width);
  const n = pts.length;
  const sides = closed ? n : n - 1;
  if (sides < 1) return null;
  const leg = PLAN.cornerBlockLength / 2;
  const minStraight = generic ? 8 : PLAN.minBlock;
  const dirs: V[] = [];
  const lens: number[] = [];
  for (let k = 0; k < sides; k++) {
    const a = pts[k];
    const b = pts[(k + 1) % n];
    dirs.push(norm(sub(b, a)));
    lens.push(dist(a, b));
  }
  const legStart = new Array<number>(sides).fill(0);
  const legEnd = new Array<number>(sides).fill(0);
  const straights: number[][] = [];
  for (let k = 0; k < sides; k++) {
    const cs = closed || k > 0;
    const ce = closed || k < sides - 1;
    legStart[k] = cs ? leg : 0;
    legEnd[k] = ce ? leg : 0;
    let r = lens[k] - legStart[k] - legEnd[k];
    if (r < -1e-6) return null;
    if (r < minStraight - 1e-6) {
      if (r > 1e-6) {
        if (cs && ce) {
          legStart[k] += r / 2;
          legEnd[k] += r / 2;
        } else if (cs) {
          legStart[k] += r;
          if (legStart[k] > 26) return null;
        } else if (ce) {
          legEnd[k] += r;
          if (legEnd[k] > 26) return null;
        } else {
          return null;
        }
      } else if (!cs && !ce) return null;
      straights.push([]);
      continue;
    }
    const cnt = splitCount(r, generic);
    if (cnt === null) return null;
    straights.push(new Array<number>(cnt).fill(r / cnt));
  }

  const blocks: SegBlock[] = [];
  let cornerToggle = 0;
  const cornerBlock = (v: number) => {
    const prev = (v - 1 + sides) % sides;
    const p = pts[v % n];
    const a = sub(p, mul(dirs[prev], legEnd[prev]));
    const b = add(p, mul(dirs[v % sides], legStart[v % sides]));
    blocks.push({
      centerline: [a, p, b],
      corner: true,
      startGable: false,
      endGable: false,
      typologyId: generic ? GENERIC_ID : CORNER_IDS[cornerToggle++ % 2],
      length: legEnd[prev] + legStart[v % sides],
    });
  };
  for (let k = 0; k < sides; k++) {
    if (closed || k > 0) cornerBlock(k);
    let cur = add(pts[k], mul(dirs[k], legStart[k]));
    for (const L of straights[k]) {
      const nxt = add(cur, mul(dirs[k], L));
      blocks.push({ centerline: [cur, nxt], corner: false, startGable: false, endGable: false, typologyId: '', length: L });
      cur = nxt;
    }
  }
  if (!closed && blocks.length) {
    blocks[0].startGable = gables.start;
    blocks[blocks.length - 1].endGable = gables.end;
  }
  for (const b of blocks) {
    if (!b.corner) {
      b.typologyId = generic
        ? GENERIC_ID
        : chooseFamily({ width, length: b.length, startGable: b.startGable, endGable: b.endGable, corner: false }, cfg);
    }
  }
  return blocks;
}
