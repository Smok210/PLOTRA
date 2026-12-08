// Amtliches Geländemodell (DGM1, 1 m) für das 3D-Relief, Prototyp 29.11.2026 (API: routes/terrain.ts).
// Die API legt die Höhen des Projektausschnitts als Float32-Raster (zeilenweise, Norden oben, Pixelmitten) unter
// /api/files ab. Dämme, Einschnitte und die Fahrbahn unter Brücken sind darin enthalten – anders als in den groben
// AWS-Terrain-Tiles (terrain.ts), die bleiben die Rückfallebene.
import { projectApi } from '../api/endpoints';
import { request, TIMEOUT } from '../api/http';
import type { Dem } from './terrain';
import type { BridgeDeck } from './bridgeDecks';

export interface OfficialDem extends Dem {
  resolutionM: number;
  source: { label?: string; attribution?: string; license?: string };
}

const cache = new Map<string, Promise<OfficialDem | null>>();

export function loadOfficialDem(projectId: string): Promise<OfficialDem | null> {
  let p = cache.get(projectId);
  if (!p) {
    p = fetchDem(projectId);
    cache.set(projectId, p);
    // Fehlschlag nicht dauerhaft merken
    void p.then((d) => (d ? null : cache.delete(projectId)));
  }
  return p;
}

async function fetchDem(projectId: string): Promise<OfficialDem | null> {
  try {
    const meta = await projectApi.terrainDgm(projectId);
    if (!meta?.url) return null;
    const blob = await request<Blob>(meta.url, { responseType: 'blob', timeout: TIMEOUT.long });
    const heights = new Float32Array(await blob.arrayBuffer());
    if (heights.length !== meta.width * meta.height) return null;
    const [w, s, e, n] = meta.bounds as [number, number, number, number];
    // Werte gelten für Pixelmitten; demSampler rechnet mit Eckpunkten → Grenzen um ein halbes Pixel einrücken
    const hx = (e - w) / meta.width / 2;
    const hy = (n - s) / meta.height / 2;
    return {
      heights,
      width: meta.width,
      height: meta.height,
      mx: meta.resolutionM,
      my: meta.resolutionM,
      bounds: [w + hx, s + hy, e - hx, n - hy],
      min: meta.min,
      max: meta.max,
      resolutionM: meta.resolutionM,
      source: meta.source as OfficialDem['source'],
    };
  } catch {
    return null;
  }
}

export async function loadBridgeDecks(projectId: string): Promise<BridgeDeck[]> {
  try {
    const r = await projectApi.terrainBridges(projectId);
    return (r?.decks ?? []) as unknown as BridgeDeck[];
  } catch {
    return [];
  }
}
