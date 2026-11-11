// Server-side context computation (GET /project/:id/context → context.buildings):
// Mapbox building footprints (streets-v8, layer "building", z16) inside the project's contextBounds, clipped to the
// bounds, grouped by Mapbox feature id → { mapboxBuildingId, parts:[{footprints, height}], heightDelta, elevation, hidden }.
// Elevation: the terrain is flat → 0 (no absolute terrain elevation yet).
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import type { AppConfig } from '../config.js';

export interface ContextBuildingPart {
  /** polygons → rings → [lon, lat] */
  footprints: number[][][][];
  height: number;
}
export interface ContextBuilding {
  mapboxBuildingId: number;
  parts: ContextBuildingPart[];
  heightDelta: number;
  elevation: number;
  hidden?: boolean;
}

const Z = 16;
const lonToTileX = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z;
const latToTileY = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
};

type Pt = [number, number];

/** Sutherland–Hodgman clip of a ring against an axis-aligned rectangle. */
export function clipRing(ring: Pt[], [w, s, e, n]: number[]): Pt[] {
  const edges: [(p: Pt) => boolean, (a: Pt, b: Pt) => Pt][] = [
    [(p) => p[0] >= w, (a, b) => [w, a[1] + ((b[1] - a[1]) * (w - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= e, (a, b) => [e, a[1] + ((b[1] - a[1]) * (e - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= s, (a, b) => [a[0] + ((b[0] - a[0]) * (s - a[1])) / (b[1] - a[1]), s]],
    [(p) => p[1] <= n, (a, b) => [a[0] + ((b[0] - a[0]) * (n - a[1])) / (b[1] - a[1]), n]],
  ];
  let out = ring.slice(0, ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? -1 : undefined);
  for (const [inside, cut] of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i]!;
      const prev = input[(i + input.length - 1) % input.length]!;
      if (inside(cur)) {
        if (!inside(prev)) out.push(cut(prev, cur));
        out.push(cur);
      } else if (inside(prev)) out.push(cut(prev, cur));
    }
    if (!out.length) return [];
  }
  return out.length >= 3 ? [...out, out[0]!] : [];
}

export async function computeContextBuildings(bounds: number[], cfg: AppConfig): Promise<ContextBuilding[]> {
  if (!cfg.mapboxToken || cfg.offlineLayers || bounds.length !== 4) return [];
  const [w, s, e, n] = bounds as [number, number, number, number];
  const x0 = Math.floor(lonToTileX(w, Z));
  const x1 = Math.floor(lonToTileX(e, Z));
  const y0 = Math.floor(latToTileY(n, Z));
  const y1 = Math.floor(latToTileY(s, Z));
  // Sicherung auch für Altprojekte: höchstens 100 Kacheln (≈ 3 × 3 km bei z16)
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > 100) return [];
  const byId = new Map<number, Map<number, number[][][][]>>();
  const jobs: Promise<void>[] = [];
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      jobs.push(
        (async () => {
          const url = `https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/${Z}/${x}/${y}.vector.pbf?access_token=${cfg.mapboxToken}`;
          const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
          if (!r.ok) return;
          const tile = new VectorTile(new Pbf(new Uint8Array(await r.arrayBuffer())));
          const layer = tile.layers.building;
          if (!layer) return;
          for (let i = 0; i < layer.length; i++) {
            const f = layer.feature(i);
            const p = f.properties as Record<string, unknown>;
            if (p.underground === 'true' || p.extrude === 'false') continue;
            const gj = f.toGeoJSON(x, y, Z);
            const polys: number[][][][] = gj.geometry.type === 'Polygon' ? [gj.geometry.coordinates as number[][][]] : gj.geometry.type === 'MultiPolygon' ? (gj.geometry.coordinates as number[][][][]) : [];
            const height = Math.round(Number(p.height ?? 3) * 10) / 10;
            const id = Number(f.id ?? NaN);
            if (!Number.isFinite(id)) continue;
            for (const poly of polys) {
              const rings = poly.map((ring) => clipRing(ring as Pt[], bounds)).filter((r2) => r2.length >= 4);
              if (!rings.length) continue;
              if (!byId.has(id)) byId.set(id, new Map());
              const parts = byId.get(id)!;
              if (!parts.has(height)) parts.set(height, []);
              parts.get(height)!.push(rings);
            }
          }
        })().catch(() => undefined),
      );
    }
  }
  await Promise.all(jobs);
  return [...byId].map(([mapboxBuildingId, parts]) => ({
    mapboxBuildingId,
    parts: [...parts].map(([height, footprints]) => ({ footprints, height })),
    heightDelta: 0,
    elevation: 0,
    hidden: false,
  }));
}
