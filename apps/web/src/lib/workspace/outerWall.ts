// Außenwände für EG- und UG-Blatt (Nutzer 04.12.2026): wie in den Obergeschossen weiß mit dunkler Kontur in der Wandstärke der
// Außenwände darüber. Die Innenkante entsteht, indem vom Umriss (mit Höfen) je Kante ein Band der doppelten Wandstärke abgezogen
// wird – scharfe Ecken auch an einspringenden Ecken, Höfe wachsen nach außen.
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import type { Ring } from './floorPlan';
import type { EffectivePlan } from './effectivePlans.svelte';

/** Standard, wenn kein Grundriss darüber Außenwände nennt (Stahlbeton mit Dämmung) */
export const OUTER_WALL_M = 0.3;

/** Stärke der Außenwände aus den Grundrissen darüber (Median der Außenwandstücke), sonst der Standard */
export function outerWallThickness(plans: readonly Pick<EffectivePlan, 'variant'>[]): number {
  const ts = plans.flatMap((p) => (p.variant?.walls ?? []).filter((w) => w.kind === 'outer' && w.thicknessM > 0.1).map((w) => w.thicknessM)).sort((a, b) => a - b);
  if (!ts.length) return OUTER_WALL_M;
  const m = ts[Math.floor(ts.length / 2)]!;
  return Math.min(0.6, Math.max(0.2, m));
}

const open = (r: Ring): Ring => (r.length > 1 && r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1] ? r.slice(0, -1) : r);
const close = (r: Ring): [number, number][] => [...r.map(([x, y]) => [x, y] as [number, number]), [r[0]![0], r[0]![1]]];

/**
 * Innenkanten der Außenwand: Ringe (äußere und Löcher) der Fläche innerhalb der Wand. rings: Umriss mit Höfen (gerade/ungerade)
 * oder Abschnitte (union),
 * t: Wandstärke (m). Leere Liste, wenn die Fläche ganz in der Wand verschwindet oder das Verschneiden scheitert.
 */
export function outerWallInner(rings: readonly Ring[], t: number, mode: 'evenodd' | 'union' = 'evenodd'): Ring[] {
  return outerWallBand(rings, t, mode).inner;
}

/** Außenwand als Fläche: Außenkanten (vereinter Umriss) und Innenkanten; gerade/ungerade gefüllt ergibt das Wandband */
export function outerWallBand(rings: readonly Ring[], t: number, mode: 'evenodd' | 'union' = 'evenodd'): { outer: Ring[]; inner: Ring[] } {
  if (!rings.length || t <= 0) return { outer: [], inner: [] };
  const bands: Polygon[] = [];
  for (const r0 of rings) {
    const r = open(r0);
    for (let i = 0; i < r.length; i++) {
      const [ax, ay] = r[i]!;
      const [bx, by] = r[(i + 1) % r.length]!;
      const l = Math.hypot(bx - ax, by - ay);
      if (l < 1e-6) continue;
      const ux = (bx - ax) / l, uy = (by - ay) / l;
      const wx = -uy * t, wy = ux * t;
      const a0x = ax - ux * t, a0y = ay - uy * t, b0x = bx + ux * t, b0y = by + uy * t;
      bands.push([close([[a0x - wx, a0y - wy], [b0x - wx, b0y - wy], [b0x + wx, b0y + wy], [a0x + wx, a0y + wy]])]);
    }
  }
  try {
    // gerade/ungerade: XOR aller Ringe ergibt die Fläche mit Höfen; union: Abschnitte eines Hauses (Wände zwischen ihnen innen)
    const polys = rings.map((r) => [close(open(r))] as Polygon);
    const area: MultiPolygon = mode === 'union' ? polygonClipping.union(polys[0]!, ...polys.slice(1)) : polys.reduce<MultiPolygon>((acc, p) => polygonClipping.xor(acc, p), []);
    const inner = polygonClipping.difference(area, ...bands);
    const flat = (m: MultiPolygon): Ring[] => m.flatMap((pg) => pg.map((r) => r.slice(0, -1).map(([x, y]) => [x, y] as [number, number])));
    return { outer: flat(area), inner: flat(inner) };
  } catch {
    return { outer: [], inner: [] };
  }
}
