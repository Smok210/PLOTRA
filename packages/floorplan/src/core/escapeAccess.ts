import type { CirculationSpace, CoreLayout, Rect, Vec2 } from '@/model';

/**
 * RFC 024 L3 (2. Rettungsweg baulich): which notwendige Treppen a unit door reaches over the floor circulation, and
 * whether a stair is reached over open air (Laubengang, offene Treppe) – an außenliegender Sicherheitstreppenraum.
 */
export interface StairAccess {
  /** stair cores in the circulation component of the door */
  stairs: number;
  /** the reached stair lies in the open (outward tower, open stair) or behind an open gallery (Schleuse) */
  viaOpenAir: boolean;
  /** walking distance on the circulation from the door to the nearest stair landing (mm, Manhattan) */
  distToStair: number;
}

const touches = (a: Rect, b: Rect): boolean => a.x0 <= b.x1 + 1 && b.x0 <= a.x1 + 1 && a.y0 <= b.y1 + 1 && b.y0 <= a.y1 + 1
  && (Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1 || Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 1);
const distToRect = (p: Vec2, r: Rect): number => Math.max(0, r.x0 - p.x, p.x - r.x1) + Math.max(0, r.y0 - p.y, p.y - r.y1);

/** Cores of these kinds stand in the open (no Treppenraum to protect). */
const OPEN_KINDS = new Set(['stairOutside', 'stairOutside1']);

export function stairAccess(door: Vec2 | undefined, circulation: readonly CirculationSpace[], coresIn: readonly CoreLayout[], insideOutline: (p: Vec2) => boolean): StairAccess {
  const none: StairAccess = { stairs: 0, viaOpenAir: false, distToStair: Infinity };
  if (!door) return none;
  // a lift tower without stair is no notwendige Treppe
  const cores = coresIn.filter((k) => k.placement.baustein.kind !== 'liftOutside');
  const spaces = circulation.map((c) => ({ c, cores: new Set<string>() }));
  for (const sp of spaces) {
    if (sp.c.kind === 'LANDING' && cores.some((k) => k.id === sp.c.coreId)) sp.cores.add(sp.c.coreId);
    for (const k of cores) if (touches(sp.c.rect, k.placement.rect)) sp.cores.add(k.id);
  }
  const parent = spaces.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i] as number)));
  for (let i = 0; i < spaces.length; i++) for (let j = i + 1; j < spaces.length; j++) {
    if (touches((spaces[i] as (typeof spaces)[number]).c.rect, (spaces[j] as (typeof spaces)[number]).c.rect)) parent[find(i)] = find(j);
  }
  const near = spaces.map((sp, i) => ({ sp, i })).filter(({ sp }) => distToRect(door, sp.c.rect) <= 400);
  if (!near.length) return none;
  const root = find((near[0] as { i: number }).i);
  const comp = spaces.filter((_, i) => find(i) === root);
  const ids = new Set(comp.flatMap((x) => [...x.cores]));
  const reached = cores.filter((k) => ids.has(k.id));
  const gallery = comp.some((x) => x.c.kind === 'GALLERY');
  const open = reached.some((k) => {
    const r = k.placement.rect;
    return OPEN_KINDS.has(k.placement.baustein.kind) || !insideOutline({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 });
  });
  let dist = Infinity;
  for (const k of reached) dist = Math.min(dist, distToRect(door, k.landing));
  return { stairs: reached.length, viaOpenAir: open || gallery, distToStair: dist };
}
