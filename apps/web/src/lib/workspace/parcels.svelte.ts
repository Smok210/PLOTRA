// Parcel-based site selection: load cadastral parcels for the
// project's context area (GET /property-search/parcels), hover/click to pick one, add adjoining parcels (a
// disconnected parcel starts over), show count + area, then create a zone from the union – rotated so its longest
// edge runs along the zone's x axis ("Orient site"; our generator lays buildings out in the zone frame).
import polygonClipping from 'polygon-clipping';
import { http, TIMEOUT } from '../api/http';
import { lonLatToLocal, pointInPolygon, polygonArea, rotatePoint } from '../util/geo';
import type { Point2 } from '../types';

export interface LocalParcel {
  id: string;
  label: string;
  /** official area (m²) if provided, else computed */
  area: number;
  landUse?: string;
  location?: string;
  /** polygons: [outer, ...holes] in local metres */
  polygons: Point2[][][];
}

interface ParcelFeatureJson {
  id: string;
  geometry: { type: string; coordinates: number[][][][] };
  properties?: { label?: string; area?: number; landUse?: string; location?: string };
}

export function toLocalParcels(features: ParcelFeatureJson[], ref: [number, number]): LocalParcel[] {
  const out: LocalParcel[] = [];
  for (const f of features) {
    if (f.geometry?.type !== 'MultiPolygon') continue;
    const polygons = f.geometry.coordinates.map((poly) =>
      poly.map((ring) => {
        const pts = ring.map(([lon, lat]) => lonLatToLocal(lon, lat, ref));
        // drop the closing duplicate
        if (pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 1e-6) pts.pop();
        return pts;
      })
    );
    const computed = polygons.reduce((s, p) => s + polygonArea(p[0]) - p.slice(1).reduce((h, r) => h + polygonArea(r), 0), 0);
    out.push({
      id: String(f.id),
      label: f.properties?.label ?? String(f.id),
      area: f.properties?.area ?? computed,
      landUse: f.properties?.landUse,
      location: f.properties?.location,
      polygons
    });
  }
  return out;
}

const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);

export function parcelContains(p: LocalParcel, pt: Point2) {
  return p.polygons.some((poly) => pointInPolygon(pt, poly[0]) && !poly.slice(1).some((h) => pointInPolygon(pt, h)));
}

/** Parcel under the point (smallest first, so nested/overlapping parcels stay pickable). */
export function pickParcel(parcels: LocalParcel[], pt: Point2): LocalParcel | null {
  let best: LocalParcel | null = null;
  for (const p of parcels) if (parcelContains(p, pt) && (!best || p.area < best.area)) best = p;
  return best;
}

function* edges(p: LocalParcel) {
  for (const poly of p.polygons)
    for (const ring of poly) for (let i = 0; i < ring.length; i++) yield [ring[i], ring[(i + 1) % ring.length]] as const;
}

/** Adjoining = the parcels share a piece of boundary (≥ minShared m), not just a corner. */
export function adjoining(a: LocalParcel, b: LocalParcel, tol = 0.05, minShared = 0.5): boolean {
  for (const [a0, a1] of edges(a)) {
    const len = dist(a0, a1);
    if (len < 1e-6) continue;
    const ux = (a1.x - a0.x) / len;
    const uy = (a1.y - a0.y) / len;
    for (const [b0, b1] of edges(b)) {
      // both endpoints of b's edge close to a's supporting line
      const off0 = Math.abs((b0.x - a0.x) * uy - (b0.y - a0.y) * ux);
      const off1 = Math.abs((b1.x - a0.x) * uy - (b1.y - a0.y) * ux);
      if (off0 > tol || off1 > tol) continue;
      const t0 = (b0.x - a0.x) * ux + (b0.y - a0.y) * uy;
      const t1 = (b1.x - a0.x) * ux + (b1.y - a0.y) * uy;
      const overlap = Math.min(len, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
      if (overlap >= minShared) return true;
    }
  }
  return false;
}

/** Union outline of the parcels (largest polygon's outer ring, holes dropped – zones are simple polygons). */
export function unionOutline(parcels: LocalParcel[]): Point2[] {
  if (!parcels.length) return [];
  const geoms = parcels.map((p) => p.polygons.map((poly) => poly.map((ring) => ring.map((q) => [q.x, q.y] as [number, number]))));
  const result = polygonClipping.union(geoms[0] as never, ...(geoms.slice(1) as never[]));
  let best: Point2[] = [];
  let bestArea = -1;
  for (const poly of result) {
    const ring = poly[0].map(([x, y]) => ({ x, y }));
    if (ring.length > 1 && dist(ring[0], ring[ring.length - 1]) < 1e-9) ring.pop();
    const a = polygonArea(ring);
    if (a > bestArea) {
      bestArea = a;
      best = ring;
    }
  }
  return simplifyRing(best);
}

/** Drop near-duplicate and collinear vertices (parcel unions keep the shared-boundary vertices). */
export function simplifyRing(ring: Point2[], tol = 0.02): Point2[] {
  let pts = ring.filter((p, i) => dist(p, ring[(i + 1) % ring.length]) > tol);
  let changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length];
      const b = pts[i];
      const c = pts[(i + 1) % pts.length];
      const len = dist(a, c);
      const off = len > 1e-9 ? Math.abs((c.x - a.x) * (a.y - b.y) - (a.x - b.x) * (c.y - a.y)) / len : 0;
      if (off < tol) {
        pts = pts.filter((_, j) => j !== i);
        changed = true;
        break;
      }
    }
  }
  return pts;
}

/** Direction of the longest edge in degrees, normalised to (−90, 90]. */
export function longestEdgeAngle(ring: Point2[]): number {
  let best = 0;
  let deg = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const l = dist(a, b);
    if (l > best) {
      best = l;
      deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    }
  }
  while (deg > 90) deg -= 180;
  while (deg <= -90) deg += 180;
  return Math.round(deg * 100) / 100;
}

/** Local (zone-frame) polygon and transformation so that the longest edge lies along the zone's x axis. */
export function orientedZoneFrame(ring: Point2[]) {
  const rotation = longestEdgeAngle(ring);
  // centre of the bounding box in the rotated frame keeps the local polygon centred
  const rad = (-rotation * Math.PI) / 180;
  const rotated = ring.map((p) => rotatePoint(p, rad));
  const xs = rotated.map((p) => p.x);
  const ys = rotated.map((p) => p.y);
  const cLocal = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const position = rotatePoint(cLocal, -rad);
  const polygon = rotated.map((p) => ({ x: Math.round((p.x - cLocal.x) * 1000) / 1000, y: Math.round((p.y - cLocal.y) * 1000) / 1000 }));
  return { polygon, rotation, position: { x: Math.round(position.x * 1000) / 1000, y: Math.round(position.y * 1000) / 1000 } };
}

/** ALKIS actual use of public traffic areas (Straßenverkehr, Weg, Platz); rail is not a public street. */
export const isTrafficParcel = (p: LocalParcel) => /stra(ß|ss)enverkehr|\bweg\b|^weg|platz|fußgänger|verkehrsbegleit/i.test(p.landUse ?? '') && !/bahn/i.test(p.landUse ?? '');

/**
 * Half street width in front of every edge of a plot ring (world/local metres): sample the edge at ¼, ½, ¾, step out,
 * and if the neighbour is a traffic parcel march outward through traffic parcels to measure the street width
 * (narrowest of the samples, ≤ 20 m half width).
 * 0 = neighbour plot (area must stay on the own plot). MBO/SächsBO § 6 Abs. 2: areas may reach the street middle.
 */
export function streetHalfWidths(ring: Point2[], parcels: LocalParcel[]): number[] {
  const traffic = parcels.filter(isTrafficParcel);
  const inTraffic = (p: Point2) => traffic.some((t) => parcelContains(t, p));
  // orientation-independent outward normal: test which side lies outside the ring
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const L = dist(a, b);
    if (L < 1) return 0;
    const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    let n = { x: d.y, y: -d.x };
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (pointInPolygon({ x: mid.x + n.x * 0.3, y: mid.y + n.y * 0.3 }, ring)) n = { x: -n.x, y: -n.y };
    const widths: number[] = [];
    for (const f of [0.25, 0.5, 0.75]) {
      const p = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
      if (!inTraffic({ x: p.x + n.x * 0.6, y: p.y + n.y * 0.6 })) continue;
      let w = 0.6;
      while (w < 80 && inTraffic({ x: p.x + n.x * (w + 0.25), y: p.y + n.y * (w + 0.25) })) w += 0.25;
      widths.push(w);
    }
    if (widths.length < 2) return 0;
    // conservative: the narrowest measurement (rays near corners run through junctions), at most 20 m half width
    return Math.round(Math.min(20, Math.min(...widths) / 2) * 10) / 10;
  });
}

export type ParcelStatus = 'idle' | 'loading' | 'ready' | 'unsupported' | 'error';

/** Workspace state of the parcel picker. */
export class ParcelPicker {
  status = $state<ParcelStatus>('idle');
  error = $state<string | null>(null);
  attribution = $state<string | null>(null);
  parcels = $state.raw<LocalParcel[]>([]);
  selectedIds = $state.raw<string[]>([]);
  hoverId = $state<string | null>(null);
  /** set when the last click started a new selection because the parcel did not adjoin */
  restarted = $state(false);
  private loadedKey = '';

  selected = $derived(this.parcels.filter((p) => this.selectedIds.includes(p.id)));
  area = $derived(this.selected.reduce((s, p) => s + p.area, 0));
  hovered = $derived(this.hoverId ? (this.parcels.find((p) => p.id === this.hoverId) ?? null) : null);

  async load(bounds: [number, number, number, number], ref: [number, number]) {
    const key = bounds.join(',') + '|' + ref.join(',');
    if (key === this.loadedKey && (this.status === 'ready' || this.status === 'loading' || this.status === 'unsupported')) return;
    this.loadedKey = key;
    this.status = 'loading';
    this.error = null;
    try {
      const fc = await http.get<{ features: ParcelFeatureJson[]; provider: string | null; attribution?: string }>('/property-search/parcels', {
        query: { bbox: bounds.map((v) => v.toFixed(6)).join(',') },
        // Bavaria derives parcels from map tiles; the first load of an area can take up to a minute
        timeout: TIMEOUT.long
      });
      if (key !== this.loadedKey) return;
      if (!fc.provider) {
        this.status = 'unsupported';
        this.parcels = [];
        return;
      }
      this.parcels = toLocalParcels(fc.features ?? [], ref);
      this.attribution = fc.attribution ?? null;
      this.status = 'ready';
    } catch (e) {
      if (key !== this.loadedKey) return;
      this.status = 'error';
      this.error = (e as Error).message;
    }
  }

  /** Click: toggle a selected parcel, add an adjoining one, or start over with a disconnected one. */
  click(id: string) {
    const p = this.parcels.find((x) => x.id === id);
    if (!p) return;
    this.restarted = false;
    if (this.selectedIds.includes(id)) {
      this.selectedIds = this.selectedIds.filter((x) => x !== id);
      return;
    }
    const sel = this.selected;
    if (!sel.length || sel.some((s) => adjoining(s, p))) this.selectedIds = [...this.selectedIds, id];
    else {
      this.selectedIds = [id];
      this.restarted = true;
    }
  }

  clear() {
    this.selectedIds = [];
    this.hoverId = null;
    this.restarted = false;
  }

  outline(): Point2[] {
    return unionOutline(this.selected);
  }
}

/**
 * Street edges from road centrelines (map data, e.g. Mapbox): for each ring edge the distance to a roughly parallel
 * road centreline in front of it (outside, ≤ 25 m) = the reach of the Abstandsfläche up to the street middle.
 * Sampled at ¼, ½, ¾ of the edge; at least two hits; the smallest value; at most 20 m. 0 = no street.
 */
export function streetHalfWidthsFromRoads(ring: Point2[], roads: { line: Point2[] }[]): number[] {
  const segs: { a: Point2; b: Point2; d: Point2; len: number }[] = [];
  for (const r of roads)
    for (let i = 1; i < r.line.length; i++) {
      const a = r.line[i - 1];
      const b = r.line[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len > 0.5) segs.push({ a, b, d: { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, len });
    }
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1 || !segs.length) return 0;
    const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    let n = { x: d.y, y: -d.x };
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (pointInPolygon({ x: mid.x + n.x * 0.3, y: mid.y + n.y * 0.3 }, ring)) n = { x: -n.x, y: -n.y };
    const hits: number[] = [];
    for (const f of [0.25, 0.5, 0.75]) {
      const p = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
      let best = Infinity;
      for (const s of segs) {
        if (Math.abs(s.d.x * d.x + s.d.y * d.y) < 0.9) continue; // roughly parallel
        // ray p + n·t against the segment
        const den = n.x * s.d.y - n.y * s.d.x;
        if (Math.abs(den) < 1e-9) continue;
        const wx = s.a.x - p.x;
        const wy = s.a.y - p.y;
        const t = (wx * s.d.y - wy * s.d.x) / den;
        const u = (wx * n.y - wy * n.x) / den;
        if (t > 0.3 && t <= 25 && u >= -0.5 && u <= s.len + 0.5) best = Math.min(best, t);
      }
      if (Number.isFinite(best)) hits.push(best);
    }
    if (hits.length < 2) return 0;
    return Math.round(Math.min(20, Math.min(...hits)) * 10) / 10;
  });
}

/**
 * Name of the street in front of each edge (null = none found): the named road centreline that a ray from the edge
 * (outwards, at a quarter, half and three quarters) meets first within 40 m, roughly parallel to the edge – for the
 * assistant (Dok. 88), which otherwise only knows "edge 2 touches a street".
 */
export function streetNamesFromRoads(ring: Point2[], roads: { line: Point2[]; name?: string }[]): (string | null)[] {
  const segs: { a: Point2; d: Point2; len: number; name: string }[] = [];
  for (const r of roads) {
    if (!r.name) continue;
    for (let i = 1; i < r.line.length; i++) {
      const a = r.line[i - 1];
      const b = r.line[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len > 0.5) segs.push({ a, d: { x: (b.x - a.x) / len, y: (b.y - a.y) / len }, len, name: r.name });
    }
  }
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 3 || !segs.length) return null;
    const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    let n = { x: d.y, y: -d.x };
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (pointInPolygon({ x: mid.x + n.x * 0.3, y: mid.y + n.y * 0.3 }, ring)) n = { x: -n.x, y: -n.y };
    const votes = new Map<string, number>();
    for (const f of [0.25, 0.5, 0.75]) {
      const p = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
      let best = Infinity;
      let name: string | null = null;
      for (const s of segs) {
        if (Math.abs(s.d.x * d.x + s.d.y * d.y) < 0.8) continue;
        const den = n.x * s.d.y - n.y * s.d.x;
        if (Math.abs(den) < 1e-9) continue;
        const wx = s.a.x - p.x;
        const wy = s.a.y - p.y;
        const t = (wx * s.d.y - wy * s.d.x) / den;
        const u = (wx * n.y - wy * n.x) / den;
        if (t > 0.3 && t <= 40 && u >= -0.5 && u <= s.len + 0.5 && t < best) {
          best = t;
          name = s.name;
        }
      }
      if (name) votes.set(name, (votes.get(name) ?? 0) + 1);
    }
    let top: string | null = null;
    let k = 0;
    for (const [nm, v] of votes) if (v > k) [top, k] = [nm, v];
    return k >= 2 ? top : null;
  });
}

/**
 * Overlay of cadastre and map: an edge is a street edge if the cadastre shows a traffic parcel in front of it, or –
 * where the cadastre does not show building land in front of it (no data, gaps) – if the map shows a road centreline.
 */
export function combineStreetHalves(ring: Point2[], fromParcels: number[] | null, fromRoads: number[], parcels: LocalParcel[]): number[] {
  return ring.map((a, i) => {
    const p = fromParcels?.[i] ?? 0;
    if (p > 0) return p;
    const r = fromRoads[i] ?? 0;
    if (r <= 0) return 0;
    if (!parcels.length) return r;
    // building land directly in front of the edge → neighbour plot according to the cadastre
    const b = ring[(i + 1) % ring.length];
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    let n = { x: d.y, y: -d.x };
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (pointInPolygon({ x: mid.x + n.x * 0.3, y: mid.y + n.y * 0.3 }, ring)) n = { x: -n.x, y: -n.y };
    const probe = { x: mid.x + n.x * 1.0, y: mid.y + n.y * 1.0 };
    const owner = parcels.filter((pc) => parcelContains(pc, probe));
    if (owner.length && owner.every((pc) => !isTrafficParcel(pc))) return 0;
    return r;
  });
}
