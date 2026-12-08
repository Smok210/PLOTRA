// Lage eines Gebäudes für die Fassadenordnung (Dok. 76 §14): welche Fassadenstelle an der Straße liegt und wie laut sie ist.
//
//  - Straße/Hof: Straßenkanten sind die Kanten der Zonen mit Straßenhalbbreite (`streetHalfWidths`, wie die Zufahrt der
//    Tiefgarage). Eine Stelle liegt an der Straße, wenn ein Blick nach außen (Normale und ±30°) eine Straßenkante trifft,
//    bevor er auf das eigene Gebäude trifft, und die Kante höchstens STREET_REACH entfernt ist. Alles andere ist Hofseite.
//    Ohne Straßenkante im Projekt gibt es keine Aussage (null).
//  - Lärm: Lärmklasse der Fassadenkante aus den Umweltdaten (Lärmkarte, eigene Korrektur), wie der Farbsaum im 3D.

import type { FacadeContext } from '../scene/facade3d';
import type { FacadeNoise, Front } from '../scene/facadeDesign';
import type { BuildingObject, PlotraObject, Point2 } from '../types';
import { footprintPolygon, rotatePoint, rotationToRad } from '../util/geo';
import { effective, facadeEdges, noiseClassOf, type SiteEnvironment } from './environment';
import { streetEdgesOf } from './parkingLayout';

/** größter Abstand einer Fassade zur Straßenkante, bis zu dem sie als Straßenseite zählt (m) */
export const STREET_REACH = 60;

type Seg = [Point2, Point2];

/** Abstand entlang des Strahls o + t·d bis zur Strecke (a, b); Infinity ohne Treffer */
function rayHit(o: Point2, d: Point2, a: Point2, b: Point2): number {
  const ex = b.x - a.x, ey = b.y - a.y;
  const den = d.x * ey - d.y * ex;
  if (Math.abs(den) < 1e-9) return Infinity;
  const t = ((a.x - o.x) * ey - (a.y - o.y) * ex) / den;
  const s = ((a.x - o.x) * d.y - (a.y - o.y) * d.x) / den;
  return t > 1e-6 && s >= -1e-6 && s <= 1 + 1e-6 ? t : Infinity;
}
const turn = (d: Point2, deg: number): Point2 => {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return { x: d.x * c - d.y * s, y: d.x * s + d.y * c };
};
function segDist(p: Point2, a: Point2, b: Point2): number {
  const ex = b.x - a.x, ey = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / (ex * ex + ey * ey || 1)));
  return Math.hypot(p.x - (a.x + t * ex), p.y - (a.y + t * ey));
}

/** Lage zur Straße aus Straßenkanten und eigenen Außenkanten (beide gebäudelokal); null ohne Straßenkanten */
export function frontFinder(streets: readonly Seg[], own: readonly Seg[], reach = STREET_REACH): ((p: Point2, n: Point2) => Front | null) | undefined {
  if (!streets.length) return undefined;
  return (p, n) => {
    const o = { x: p.x + n.x * 0.3, y: p.y + n.y * 0.3 };
    for (const deg of [0, 30, -30]) {
      const d = turn(n, deg);
      const ts = Math.min(...streets.map(([a, b]) => rayHit(o, d, a, b)));
      if (ts > reach) continue;
      const tb = Math.min(Infinity, ...own.map(([a, b]) => rayHit(o, d, a, b)));
      if (ts < tb) return 'street';
    }
    return 'court';
  };
}

/** Lärmklasse an einer Fassadenstelle aus den Fassadenkanten mit Klasse (gebäudelokal) */
export function noiseFinder(edges: readonly { a: Point2; b: Point2; outward: Point2; cls: FacadeNoise }[]): ((p: Point2, n: Point2) => FacadeNoise | null) | undefined {
  if (!edges.length) return undefined;
  return (p, n) => {
    let best: FacadeNoise | null = null, bd = 2.5;
    for (const e of edges) {
      if (e.outward.x * n.x + e.outward.y * n.y < 0.85) continue;
      const d = segDist(p, e.a, e.b);
      if (d < bd) (bd = d), (best = e.cls);
    }
    return best;
  };
}

export interface BuildingFacadeContext {
  context: Pick<FacadeContext, 'frontAt' | 'noiseAt'>;
  /** Schlüssel für Zwischenspeicher: ändert sich mit Straßenkanten und Lärmklassen */
  key: string;
  hasStreets: boolean;
  hasNoise: boolean;
}

const cache = new WeakMap<BuildingObject, Map<string, BuildingFacadeContext>>();

/** Lage eines Gebäudes aus den Objekten der Variante (Zonen mit Straßenkanten) und seinen Umweltdaten */
export function facadeContextOf(b: BuildingObject, objects: readonly PlotraObject[], env: SiteEnvironment | null | undefined): BuildingFacadeContext {
  const rad = rotationToRad(b.transformation.rotation ?? 0), pos = b.transformation.position;
  const toLocal = (p: Point2): Point2 => rotatePoint({ x: p.x - pos.x, y: p.y - pos.y }, -rad);
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const streets: Seg[] = streetEdgesOf(objects).map(([a, c]) => [toLocal(a), toLocal(c)]);
  const edges = facadeEdges(b).filter((e) => !e.party);
  const noise = edges.flatMap((e) => {
    const cls = noiseClassOf(effective(b, env, e.blockIndex, 'sideNoise', e.side).value);
    return cls ? [{ a: e.a, b: e.b, outward: e.outward, cls: cls as FacadeNoise }] : [];
  });
  const key = streets.map(([a, c]) => `${r1(a.x)},${r1(a.y)},${r1(c.x)},${r1(c.y)}`).join(';') + '|' + noise.map((e) => e.cls[0] + r1(e.a.x) + ',' + r1(e.a.y)).join(';');
  let m = cache.get(b);
  if (!m) cache.set(b, (m = new Map()));
  let out = m.get(key);
  if (!out) {
    const ring = footprintPolygon(b.footprint);
    const own: Seg[] = edges.length ? edges.map((e) => [e.a, e.b]) : ring.map((p, i) => [p, ring[(i + 1) % ring.length]!]);
    out = { context: { frontAt: frontFinder(streets, own), noiseAt: noiseFinder(noise) }, key, hasStreets: streets.length > 0, hasNoise: noise.length > 0 };
    m.clear();
    m.set(key, out);
  }
  return out;
}
