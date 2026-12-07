// Kontextgebäude: bevorzugt vom API (/project/:id/context), sonst aus Mapbox-Vektorkacheln (streets-v8, Layer "building").
import { VectorTile, classifyRings } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { MAPBOX_TOKEN } from '../config';
import type { ContextBuildingNormalized, ContextTreeNormalized, Point2 } from '../types';
import { centroid, lonLatToLocal } from '../util/geo';
import { lonToX, latToY } from './mapTiles';

type AnyObj = Record<string, any>;

function toLocalRing(ring: any[], ref: [number, number]): Point2[] {
  return ring
    .map((p) => {
      if (Array.isArray(p)) return Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90 ? lonLatToLocal(p[0], p[1], ref) : { x: p[0], y: p[1] };
      if (p && typeof p === 'object' && 'x' in p) return { x: Number(p.x), y: Number(p.y) };
      if (p && typeof p === 'object' && 'lng' in p) return lonLatToLocal(p.lng, p.lat, ref);
      return null;
    })
    .filter(Boolean) as Point2[];
}

/**
 * Context buildings from the API (format: parts[].footprints = polygons → rings → [lon, lat],
 * effective part height = part.height + heightDelta). Hidden buildings are kept (flag) so they can be previewed.
 */
export function normalizeContextBuildings(raw: unknown, ref: [number, number]): ContextBuildingNormalized[] {
  const list: AnyObj[] = Array.isArray(raw) ? raw : [];
  const out: ContextBuildingNormalized[] = [];
  for (const b of list) {
    const bid = String(b.mapboxBuildingId ?? b.id ?? out.length);
    const parts: AnyObj[] = Array.isArray(b.parts) && b.parts.length ? b.parts : [b];
    let n = 0;
    for (const p of parts) {
      const baseHeight = Number(p.height ?? b.height ?? 10);
      const height = baseHeight + Number(b.heightDelta ?? 0);
      // LoD2 surfaces: roof shapes; height changes scale the model vertically
      const zs = baseHeight > 0 ? Math.max(0, height) / baseHeight : 1;
      const surfaces = Array.isArray(p.lod2?.surfaces)
        ? (p.lod2.surfaces as { t: string; ring: number[] }[])
            .filter((sf) => Array.isArray(sf.ring) && sf.ring.length >= 9)
            .map((sf) => {
              const pts: { x: number; y: number; z: number }[] = [];
              for (let i = 0; i + 2 < sf.ring.length; i += 3) {
                const q = lonLatToLocal(sf.ring[i], sf.ring[i + 1], ref);
                pts.push({ x: q.x, y: q.y, z: sf.ring[i + 2] * zs });
              }
              return { roof: sf.t === 'r', pts };
            })
        : null;
      let surfacesUsed = false;
      let polys: any[] = [];
      if (Array.isArray(p.footprints)) polys = p.footprints.map((poly: any) => (Array.isArray(poly?.[0]?.[0]) ? poly[0] : poly));
      else {
        let ring: any = p.polygon ?? p.footprint ?? p.buildingFootprints ?? p.coordinates ?? p.geometry?.coordinates ?? p.points;
        if (ring && p.geometry?.type === 'Polygon') ring = ring[0];
        if (ring && p.geometry?.type === 'MultiPolygon') ring = ring[0][0];
        if (Array.isArray(ring) && Array.isArray(ring[0]) && Array.isArray(ring[0][0])) ring = ring[0];
        if (ring) polys = [ring];
      }
      for (const ring of polys) {
        if (!Array.isArray(ring) || ring.length < 3) continue;
        const polygon = toLocalRing(ring, ref);
        if (polygon.length < 3) continue;
        out.push({ id: `${bid}-${n++}`, buildingId: bid, polygon, height: Math.max(0, height), base: Number(p.minHeight ?? p.min_height ?? 0), hidden: !!b.hidden, ...(surfaces && !surfacesUsed ? { surfaces } : {}) });
        surfacesUsed = true;
      }
    }
  }
  return out;
}

export function normalizeContextTrees(raw: unknown, ref: [number, number]): ContextTreeNormalized[] {
  const list: AnyObj[] = Array.isArray(raw) ? raw : [];
  return list
    .filter((t) => Array.isArray(t.position))
    .map((t) => {
      const [a, b] = t.position;
      const position = Math.abs(a) <= 180 && Math.abs(b) <= 90 && Math.abs(a) > 1e-3 ? lonLatToLocal(a, b, ref) : { x: a, y: b };
      return { id: String(t.id), position, height: Number(t.height ?? 8), crownDiameter: plausibleCrown(t.crownDiameter), hidden: !!t.hidden };
    });
}

/**
 * Kronendurchmesser aus Baumkatastern plausibel halten (07.12.2026): Dresden liefert vereinzelt Werte wie 911 (offenbar cm).
 * Ein solcher Baum wurde als 911-m-Krone gezeichnet, lag unsichtbar über allem und fing jeden Klick auf Flächen ab.
 * Über 40 m: als Zentimeter lesen, wenn das 1–40 m ergibt, sonst verwerfen (dann Vorgabe aus der Höhe).
 */
export function plausibleCrown(v: unknown): number | undefined {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  if (n <= 40) return n;
  const cm = n / 100;
  return cm >= 1 && cm <= 40 ? Math.round(cm * 10) / 10 : undefined;
}

const cache = new Map<string, ContextBuildingNormalized[]>();

/** Gebäude aus Mapbox-Vektorkacheln (z15) innerhalb der Bounds, in lokalen Metern relativ zu ref. */
export async function fetchMapboxBuildings(bounds: [number, number, number, number], ref: [number, number]): Promise<ContextBuildingNormalized[]> {
  if (!MAPBOX_TOKEN || bounds.length !== 4) return [];
  const key = bounds.join(',') + ref.join(',');
  if (cache.has(key)) return cache.get(key)!;
  const z = 15;
  const n = Math.pow(2, z);
  const tx0 = Math.floor(lonToX(bounds[0], z));
  const tx1 = Math.floor(lonToX(bounds[2], z));
  const ty0 = Math.floor(latToY(bounds[3], z));
  const ty1 = Math.floor(latToY(bounds[1], z));
  const out: ContextBuildingNormalized[] = [];
  const jobs: Promise<void>[] = [];
  for (let tx = tx0; tx <= tx1; tx++) {
    for (let ty = ty0; ty <= ty1; ty++) {
      jobs.push(
        (async () => {
          try {
            const res = await fetch(`https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/${z}/${tx}/${ty}.vector.pbf?access_token=${MAPBOX_TOKEN}`);
            if (!res.ok) return;
            const tile = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer())));
            const layer = tile.layers.building;
            if (!layer) return;
            for (let i = 0; i < layer.length; i++) {
              const f = layer.feature(i);
              if (f.type !== 3) continue;
              const props = f.properties;
              if (props.underground === 'true') continue;
              const ext = f.extent;
              const polygons = classifyRings(f.loadGeometry());
              for (const rings of polygons) {
                const ring = rings[0];
                if (!ring) continue;
                const poly = ring.map((p) => {
                  const lon = ((tx + p.x / ext) / n) * 360 - 180;
                  const yy = Math.PI - (2 * Math.PI * (ty + p.y / ext)) / n;
                  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(yy) - Math.exp(-yy)));
                  return lonLatToLocal(lon, lat, ref);
                });
                if (poly.length < 4) continue;
                poly.pop(); // geschlossener Ring
                const c = centroid(poly);
                const min = lonLatToLocal(bounds[0], bounds[1], ref);
                const max = lonLatToLocal(bounds[2], bounds[3], ref);
                if (c.x < min.x || c.y < min.y || c.x > max.x || c.y > max.y) continue;
                const height = Number(props.height ?? 0) || (Number(props.levels ?? 0) * 3.2 || 8);
                out.push({ id: `mb-${f.id ?? i}-${tx}-${ty}-${out.length}`, polygon: poly, height, base: Number(props.min_height ?? 0) });
              }
            }
          } catch {
            /* Kachel ignorieren */
          }
        })()
      );
    }
  }
  await Promise.all(jobs);
  cache.set(key, out);
  return out;
}

// ---------------------------------------------------------------------------
// Roads from the Mapbox vector tiles: centrelines for detecting street edges of a plot

/** drivable road classes of mapbox-streets-v8 (no footways, cycle paths, tracks, rail) */
const ROAD_CLASSES = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary', 'tertiary_link', 'street', 'street_limited', 'service']);

export interface RoadLine {
  line: Point2[];
  cls: string;
  /** Straßenname (deutsch, sonst Ortsname), für den Assistenten (Dok. 88) */
  name?: string;
}

const roadCache = new Map<string, Promise<RoadLine[]>>();

/** Road centrelines (local metres) for the bounds, from mapbox-streets-v8 at zoom 15 (cached). */
export function fetchMapboxRoads(bounds: [number, number, number, number], ref: [number, number]): Promise<RoadLine[]> {
  if (!MAPBOX_TOKEN || bounds.length !== 4) return Promise.resolve([]);
  const key = bounds.join(',') + ref.join(',');
  let p = roadCache.get(key);
  if (!p) {
    p = loadRoads(bounds, ref);
    roadCache.set(key, p);
  }
  return p;
}

async function loadRoads(bounds: [number, number, number, number], ref: [number, number]): Promise<RoadLine[]> {
  const z = 15;
  const n = Math.pow(2, z);
  const tx0 = Math.floor(lonToX(bounds[0], z));
  const tx1 = Math.floor(lonToX(bounds[2], z));
  const ty0 = Math.floor(latToY(bounds[3], z));
  const ty1 = Math.floor(latToY(bounds[1], z));
  const out: RoadLine[] = [];
  const jobs: Promise<void>[] = [];
  for (let tx = tx0; tx <= tx1; tx++)
    for (let ty = ty0; ty <= ty1; ty++)
      jobs.push(
        (async () => {
          try {
            const res = await fetch(`https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/${z}/${tx}/${ty}.vector.pbf?access_token=${MAPBOX_TOKEN}`);
            if (!res.ok) return;
            const tile = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer())));
            const layer = tile.layers.road;
            if (!layer) return;
            for (let i = 0; i < layer.length; i++) {
              const f = layer.feature(i);
              if (f.type !== 2) continue;
              const cls = String(f.properties.class ?? '');
              if (!ROAD_CLASSES.has(cls) || f.properties.structure === 'tunnel') continue;
              const ext = f.extent;
              for (const part of f.loadGeometry()) {
                const line = part.map((pt) => {
                  const lon = ((tx + pt.x / ext) / n) * 360 - 180;
                  const yy = Math.PI - (2 * Math.PI * (ty + pt.y / ext)) / n;
                  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(yy) - Math.exp(-yy)));
                  return lonLatToLocal(lon, lat, ref);
                });
                const name = String(f.properties.name_de ?? f.properties.name ?? '').trim();
                if (line.length >= 2) out.push({ line, cls, ...(name ? { name } : {}) });
              }
            }
          } catch {
            /* ignore tile */
          }
        })(),
      );
  await Promise.all(jobs);
  return out;
}
