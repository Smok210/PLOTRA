// Kleine, eingeschlossene Nachbar-Flurstücke zum Grundstück vorschlagen (Nutzer 28.11.2026, Leipziger Str. 1: „Beim Grundstück
// fehlt ein Flurstück“). Die Adresse trifft nur ein Flurstück (848/a, 3.120 m²); zum Grundstück gehören aber auch die
// Restflächen 849/a und 849 an der Ecke, deren Rand fast ganz am Grundstück oder an Straßen liegt (zusammen 3.560 m²).
import type { Point2 } from '../types';

export interface EnclosureParcel {
  id: string;
  /** äußerer Ring in lokalen Metern */
  ring: Point2[];
  area: number;
  /** Verkehrs- oder Wasserfläche: zählt als „Straße“, wird nie vorgeschlagen */
  street: boolean;
}

const STREET_USE = /Straßenverkehr|Weg|Platz|Bahnverkehr|Gewässer|Flugverkehr|Schiffsverkehr/i;
export const isStreetUse = (landUse: string | undefined) => !!landUse && STREET_USE.test(landUse);

function segDist(p: Point2, a: Point2, b: Point2) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
const nearRing = (p: Point2, ring: Point2[], tol: number) => ring.some((a, i) => segDist(p, a, ring[(i + 1) % ring.length]) <= tol);

function bbox(ring: Point2[]) {
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const;
}
const touches = (a: readonly number[], b: readonly number[], pad: number) => a[0] - pad <= b[2] && b[0] - pad <= a[2] && a[1] - pad <= b[3] && b[1] - pad <= a[3];

/** Punkte entlang des Rings, etwa alle `step` m */
function samples(ring: Point2[], step = 0.75): Point2[] {
  const out: Point2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let j = 0; j < n; j++) out.push({ x: a.x + ((b.x - a.x) * j) / n, y: a.y + ((b.y - a.y) * j) / n });
  }
  return out;
}

/**
 * Ids der Flurstücke, die zum Grundstück dazugehören dürften: kein Verkehrsweg, höchstens 30 % (und 1.500 m²) der gewählten
 * Fläche, mindestens 15 % des Randes am Grundstück, und der Rand liegt zu mindestens 85 % am Grundstück, an Verkehrsflächen oder
 * an anderen solchen Restflächen (als Gruppe geprüft: zwei Eckstücke grenzen oft aneinander).
 */
export function enclosedNeighbours(selected: EnclosureParcel[], all: EnclosureParcel[], tol = 0.6): string[] {
  if (!selected.length) return [];
  const chosen = new Set(selected.map((p) => p.id));
  const baseArea = selected.reduce((s, p) => s + p.area, 0);
  const siteBoxes = selected.map((p) => bbox(p.ring));
  const streets = all.filter((p) => p.street);
  type Cand = { p: EnclosureParcel; pts: Point2[]; atSite: boolean[]; box: readonly number[] };
  let cands: Cand[] = [];
  for (const o of all) {
    if (chosen.has(o.id) || o.street || o.area > Math.min(1500, baseArea * 0.3) || o.ring.length < 3) continue;
    const box = bbox(o.ring);
    const near = selected.filter((_, k) => touches(box, siteBoxes[k], tol));
    if (!near.length) continue;
    const pts = samples(o.ring);
    const atSite = pts.map((q) => near.some((n) => nearRing(q, n.ring, tol)));
    if (atSite.filter(Boolean).length / pts.length >= 0.15) cands.push({ p: o, pts, atSite, box });
  }
  // gruppenweise: Rand an Grundstück, Straße oder anderem Kandidaten; Kandidaten ohne genug Deckung fallen heraus
  for (let round = 0; round < 6 && cands.length; round++) {
    const keep = cands.filter((c) => {
      const others = cands.filter((o) => o !== c && touches(c.box, o.box, tol)).map((o) => o.p);
      const nearStreets = streets.filter((s) => touches(c.box, bbox(s.ring), tol));
      const covered = c.pts.filter((q, i) => c.atSite[i] || nearStreets.some((n) => nearRing(q, n.ring, tol)) || others.some((n) => nearRing(q, n.ring, tol))).length;
      return covered / c.pts.length >= 0.85;
    });
    if (keep.length === cands.length) break;
    cands = keep;
  }
  return cands.map((c) => c.p.id);
}
