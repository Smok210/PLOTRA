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
    // ohne doppelte Punkte (Kanten der Länge 0 haben keine Richtung)
    const r = open(r0).filter((p, i, a) => Math.hypot(p[0] - a[(i + 1) % a.length]![0], p[1] - a[(i + 1) % a.length]![1]) > 1e-6);
    const n = r.length;
    if (n < 3) continue;
    const dir = (i: number): [number, number] => {
      const [ax, ay] = r[i % n]!, [bx, by] = r[(i + 1) % n]!;
      const l = Math.hypot(bx - ax, by - ay);
      return [(bx - ax) / l, (by - ay) / l];
    };
    /**
     * Eckpunkt des Bands an Ecke i auf Seite s (±t quer zur Kante): Gehrung, der Schnitt der versetzten Nachbarkanten (Nutzer 12.12.2026:
     * „Solche unsauberen Anschlüsse müssen vermieden werden“ – das um t verlängerte Rechteck je Kante schnitt an einer nicht rechtwinkligen
     * Innenecke einen Keil in den Raum). Sehr spitze Ecken (Gehrung länger als 4 t): wie früher um t verlängert.
     */
    const miter = (i: number, s: number, edge: number): [number, number] => {
      const [px, py] = r[i % n]!;
      const [ux, uy] = dir(i - 1 + n), [vx, vy] = dir(i);
      const den = ux * vy - uy * vx;
      const [ex, ey] = edge === i ? [vx, vy] : [ux, uy];
      const fallback: [number, number] = [px - ey * s * t + (edge === i ? -ex : ex) * t, py + ex * s * t + (edge === i ? -ey : ey) * t];
      if (Math.abs(den) < 1e-9) return [px - ey * s * t, py + ex * s * t];
      // Punkt auf beiden versetzten Geraden: p + s·t·n_u + λ·u = p + s·t·n_v + μ·v
      const nux = -uy * s * t, nuy = ux * s * t, nvx = -vy * s * t, nvy = vx * s * t;
      const dx = nvx - nux, dy = nvy - nuy;
      const lam = (dx * vy - dy * vx) / den;
      const mx = px + nux + lam * ux, my = py + nuy + lam * uy;
      return Math.hypot(mx - px, my - py) > 4 * t ? fallback : [mx, my];
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      bands.push([close([miter(i, -1, i), miter(j, -1, i), miter(j, 1, i), miter(i, 1, i)])]);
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
