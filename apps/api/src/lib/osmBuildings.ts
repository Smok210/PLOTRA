// Lücken im LoD2-Modell mit OpenStreetMap-Gebäuden füllen (22.11.2026).
// Das sächsische LoD2-Modell (GeoSN) beruht auf einem Laserscan von 2016: alles, was danach gebaut wurde, fehlt.
// OSM ist meist aktuell. Ein OSM-Gebäude kommt dazu, wenn höchstens MAX_COVERED seiner Grundfläche schon von
// LoD2-Gebäuden bedeckt ist – dann steht es im LoD2 nicht. Höhe aus height bzw. building:levels, sonst ein Richtwert.
// Abgerissene Gebäude bleiben im LoD2 stehen (kein Abgleich in die andere Richtung).
import { clipRing, type ContextBuilding } from './contextBuilder.js';

type Pt = [number, number];
const UA = 'plotra/1.0 (context buildings)';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const TIMEOUT_MS = 12_000;
/** Anteil der Grundfläche, ab dem ein OSM-Gebäude als „im LoD2 vorhanden“ gilt */
const MAX_COVERED = 0.3;
/** ID-Raum der ergänzten Gebäude (getrennt von Mapbox-IDs) */
const ID_BASE = 9_000_000_000_000;
const SKIP = new Set(['construction', 'ruins', 'roof', 'demolished', 'proposed', 'no']);

export type OsmContextBuilding = ContextBuilding & { source: 'osm'; osmId: string };

interface OsmEl {
  type: 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  members?: { role: string; geometry?: { lat: number; lon: number }[] }[];
}

function heightOf(tags: Record<string, string>): number {
  const h = parseFloat((tags.height ?? '').replace(',', '.'));
  if (h > 1) return h;
  const lv = parseFloat(tags['building:levels'] ?? '');
  if (lv > 0) return lv * 3 + (parseFloat(tags['roof:levels'] ?? '') > 0 ? 1.5 : 0.5);
  if (['garage', 'garages', 'shed', 'carport', 'hut', 'kiosk'].includes(tags.building ?? '')) return 3;
  return 9;
}

/** Punkt-in-Polygon (gerade/ungerade) für einen Ring [lon, lat] */
function inRing(p: Pt, r: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i]!;
    const [xj, yj] = r[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

interface Foot {
  ring: Pt[];
  bbox: [number, number, number, number];
}
const bboxOf = (r: Pt[]): [number, number, number, number] => {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of r) {
    w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y);
  }
  return [w, s, e, n];
};

/** Anteil von ring, der von den Grundflächen in feet bedeckt ist (Stichproben auf einem Raster von ≈ 1 m) */
export function coveredShare(ring: Pt[], feet: Foot[]): number {
  const [w, s, e, n] = bboxOf(ring);
  const cand = feet.filter((f) => f.bbox[0] <= e && f.bbox[2] >= w && f.bbox[1] <= n && f.bbox[3] >= s);
  if (!cand.length) return 0;
  const lat = (s + n) / 2;
  const mx = 111320 * Math.cos((lat * Math.PI) / 180);
  const my = 110540;
  const steps = Math.max(4, Math.min(30, Math.ceil(Math.max((e - w) * mx, (n - s) * my))));
  let inside = 0;
  let hit = 0;
  for (let i = 0; i < steps; i++)
    for (let j = 0; j < steps; j++) {
      const p: Pt = [w + ((i + 0.5) / steps) * (e - w), s + ((j + 0.5) / steps) * (n - s)];
      if (!inRing(p, ring)) continue;
      inside++;
      if (cand.some((f) => p[0] >= f.bbox[0] && p[0] <= f.bbox[2] && p[1] >= f.bbox[1] && p[1] <= f.bbox[3] && inRing(p, f.ring))) hit++;
    }
  return inside ? hit / inside : 0;
}

async function overpassBuildings([w, s, e, n]: number[]): Promise<OsmEl[] | null> {
  const q = `[out:json][timeout:25];(way["building"](${s},${w},${n},${e});relation["building"]["type"="multipolygon"](${s},${w},${n},${e}););out geom;`;
  const ask = async (ep: string) => {
    const r = await fetch(ep, { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await r.text();
    if (!r.ok || !text.trim().startsWith('{')) throw new Error(`overpass ${r.status}`);
    return (JSON.parse(text) as { elements?: OsmEl[] }).elements ?? [];
  };
  try {
    return await Promise.any(OVERPASS.map(ask));
  } catch {
    return null;
  }
}

/**
 * OSM-Gebäude, die im LoD2 fehlen. null = OSM nicht erreichbar (später erneut versuchen), [] = keine Lücken.
 * lod2: die LoD2-Umgebungsgebäude (Grundflächen in parts[].footprints).
 */
export async function osmGapBuildings(bounds: number[], lod2: ContextBuilding[]): Promise<OsmContextBuilding[] | null> {
  if (bounds.length !== 4) return [];
  const els = await overpassBuildings(bounds);
  if (!els) return null;
  const feet: Foot[] = [];
  for (const b of lod2) for (const p of b.parts) for (const poly of p.footprints) if (poly[0]?.length) feet.push({ ring: poly[0] as Pt[], bbox: bboxOf(poly[0] as Pt[]) });
  const out: OsmContextBuilding[] = [];
  for (const el of els) {
    const tags = el.tags ?? {};
    if (SKIP.has(tags.building ?? '') || tags['building:part']) continue;
    const rings: Pt[][] =
      el.type === 'way'
        ? [(el.geometry ?? []).map((g) => [g.lon, g.lat] as Pt)]
        : (el.members ?? []).filter((m) => m.role === 'outer' && m.geometry?.length).map((m) => m.geometry!.map((g) => [g.lon, g.lat] as Pt));
    const polys: Pt[][][] = [];
    for (const r of rings) {
      if (r.length < 4) continue;
      const c = clipRing(r, bounds);
      if (c.length >= 4) polys.push([c]);
    }
    if (!polys.length) continue;
    // nur ergänzen, wenn das Gebäude im LoD2 (fast) nicht vorkommt
    if (polys.some((p) => coveredShare(p[0]!, feet) > MAX_COVERED)) continue;
    out.push({
      mapboxBuildingId: ID_BASE + (el.type === 'relation' ? 5e11 : 0) + el.id,
      parts: [{ footprints: polys as number[][][][], height: heightOf(tags) }],
      heightDelta: 0,
      elevation: 0,
      source: 'osm',
      osmId: `${el.type}/${el.id}`
    });
  }
  return out;
}
