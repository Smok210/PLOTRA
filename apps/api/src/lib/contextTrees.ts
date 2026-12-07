// Context trees for the 3D scene: `context.trees` = [{id, position:[lon,lat], elevation, height, hidden}]
// (default height 8 m). Several sources are combined into this format (extra fields: crownDiameter, species, source):
//  1. municipal tree registers (currently Dresden "Stadtbäume" WFS: real height + crown diameter + species),
//  2. OpenStreetMap natural=tree nodes (Overpass; height/diameter_crown tags when present, else 8 m),
//  3. procedural fill of wooded/park areas from Mapbox Streets v8 landuse (deterministic jittered grid),
//  4. TopoExport TopoAPI (worldwide, with TOPOEXPORT_API_KEY): best TREES dataset for the location (`/lookup`), its points
//     with height (`/datasets/{id}/features?format=geojson`); billed in credits per hectare by TopoExport – fetched once
//     per project. When it delivers, the procedural fill is skipped (it would only guess where TopoExport measured).
//  5. trees detected in a free canopy height raster (`canopyTrees.ts`): laser-scan nDOM where a state offers it
//     (NRW), otherwise the worldwide Meta/WRI canopy height map. Also replaces the procedural fill when it delivers.
//  6. trees detected in the official aerial photo (DOP, `orthoTrees.ts`): only where no laser scan delivered; complements the
//     Meta/WRI map (crowns near an already known tree are dropped). Also replaces the procedural fill.
// Priority when trees overlap: register > TopoExport > laser scan / canopy map > aerial photo > OSM > fill.
import crypto from 'node:crypto';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import type { AppConfig } from '../config.js';
import type { ContextBuilding } from './contextBuilder.js';
import { canopyTrees, type CanopyTree } from './canopyTrees.js';
import { orthoTrees } from './orthoTrees.js';

export interface ContextTree {
  id: string;
  position: [number, number];
  elevation: number;
  height: number;
  hidden?: boolean;
  crownDiameter?: number;
  species?: string;
  source: 'register' | 'osm' | 'fill' | 'topoexport' | 'lidar' | 'canopy' | 'ortho';
}

type Bounds = [number, number, number, number];
const UA = 'plotra/1.0 (context trees)';
const DEFAULT_HEIGHT = 8;

const treeId = (source: string, lon: number, lat: number) => {
  const h = crypto.createHash('sha1').update(`${source}:${lon.toFixed(7)}:${lat.toFixed(7)}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};
const inside = (lon: number, lat: number, [w, s, e, n]: Bounds) => lon >= w && lon <= e && lat >= s && lat <= n;
const metresBetween = (a: [number, number], b: [number, number]) => {
  const dx = (a[0] - b[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180);
  const dy = (a[1] - b[1]) * 110540;
  return Math.hypot(dx, dy);
};

/* ---------------- 1. tree registers ---------------- */

interface Register {
  id: string;
  label: string;
  coverage: Bounds;
  fetch: (b: Bounds) => Promise<ContextTree[]>;
}

const REGISTERS: Register[] = [
  {
    id: 'dresden-stadtbaeume',
    label: 'Landeshauptstadt Dresden – Stadtbäume (WFS, Open Data)',
    coverage: [13.57, 50.97, 13.97, 51.18],
    fetch: async ([w, s, e, n]) => {
      const url =
        'https://kommisdd.dresden.de/net3/public/ogc.ashx?NodeId=1633&Service=WFS&Version=2.0.0&Request=GetFeature&TypeNames=cls:L1261' +
        `&OutputFormat=${encodeURIComponent('application/geo+json')}&SrsName=urn:ogc:def:crs:EPSG::4326&BBOX=${s},${w},${n},${e},urn:ogc:def:crs:EPSG::4326`;
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30_000) });
      if (!r.ok) return [];
      const fc = (await r.json()) as { features?: { geometry?: { coordinates?: number[] }; properties?: Record<string, unknown> }[] };
      return (fc.features ?? []).flatMap((f) => {
        const c = f.geometry?.coordinates;
        if (!c || c.length < 2) return [];
        const p = f.properties ?? {};
        const height = Number(p.baumhoehe_akt);
        // Kataster liefert vereinzelt Zentimeter (z. B. 911): über 40 m als cm lesen, sonst verwerfen (07.12.2026)
        const rawCrown = Number(p.kronendurchmesser_akt);
        const crown = rawCrown > 40 ? (rawCrown / 100 >= 1 && rawCrown / 100 <= 40 ? Math.round(rawCrown / 10) / 10 : 0) : rawCrown;
        return [
          {
            id: treeId('dd', c[0]!, c[1]!),
            position: [c[0]!, c[1]!] as [number, number],
            elevation: 0,
            height: height > 0 ? height : DEFAULT_HEIGHT,
            ...(crown > 0 ? { crownDiameter: crown } : {}),
            ...(p.art_deutsch ? { species: String(p.art_deutsch).trim() } : {}),
            source: 'register' as const,
          },
        ];
      });
    },
  },
];

/* ---------------- 2. OpenStreetMap ---------------- */

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

/** Overpass is often unreachable from some networks: remember a failure for a while instead of waiting each time. */
let overpassDownUntil = 0;

/** OSM ist nur Ergänzung: kurze Zeitgrenze, damit überlastete Overpass-Server den Kontext nicht aufhalten */
const OSM_TIMEOUT_MS = 5_000;

async function osmTrees([w, s, e, n]: Bounds): Promise<ContextTree[]> {
  if (Date.now() < overpassDownUntil) return [];
  const q = `[out:json][timeout:20];node["natural"="tree"](${s},${w},${n},${e});out;`;
  // all mirrors in parallel, first valid answer wins (public Overpass instances are often overloaded)
  const ask = async (ep: string) => {
    const r = await fetch(ep, { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(OSM_TIMEOUT_MS) });
    const text = await r.text();
    if (!r.ok || !text.trim().startsWith('{')) throw new Error(`overpass ${r.status}`);
    return JSON.parse(text) as { elements?: { lon: number; lat: number; tags?: Record<string, string> }[] };
  };
  let json: { elements?: { lon: number; lat: number; tags?: Record<string, string> }[] };
  try {
    json = await Promise.any(OVERPASS.map(ask));
  } catch {
    overpassDownUntil = Date.now() + 10 * 60 * 1000;
    return [];
  }
  return (json.elements ?? []).map((el) => {
    const height = parseFloat(el.tags?.height ?? el.tags?.est_height ?? '');
    const crown = parseFloat(el.tags?.diameter_crown ?? '');
    return {
      id: treeId('osm', el.lon, el.lat),
      position: [el.lon, el.lat] as [number, number],
      elevation: 0,
      height: height > 0 ? height : DEFAULT_HEIGHT,
      ...(crown > 0 ? { crownDiameter: crown } : {}),
      ...(el.tags?.species || el.tags?.genus ? { species: el.tags.species ?? el.tags.genus } : {}),
      source: 'osm' as const,
    };
  });
}

/* ---------------- 3. procedural fill of green areas ---------------- */

/** spacing [m] and height range per landuse class */
const FILL: Record<string, { spacing: number; h: [number, number]; crown: [number, number] }> = {
  wood: { spacing: 7, h: [12, 20], crown: [6, 9] },
  scrub: { spacing: 9, h: [4, 7], crown: [3, 5] },
  park: { spacing: 16, h: [9, 15], crown: [6, 9] },
  cemetery: { spacing: 14, h: [8, 14], crown: [5, 8] },
};

function rand(seed: string) {
  const h = crypto.createHash('md5').update(seed).digest();
  return [h.readUInt32BE(0) / 0xffffffff, h.readUInt32BE(4) / 0xffffffff, h.readUInt32BE(8) / 0xffffffff, h.readUInt32BE(12) / 0xffffffff];
}

function pointInRing(pt: [number, number], ring: number[][]) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi! > pt[1] !== yj! > pt[1] && pt[0] < ((xj! - xi!) * (pt[1] - yi!)) / (yj! - yi!) + xi!) c = !c;
  }
  return c;
}

const Z = 16;
const tileX = (lon: number) => ((lon + 180) / 360) * 2 ** Z;
const tileY = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z;
};

async function fillTrees(b: Bounds, cfg: AppConfig, buildings: ContextBuilding[]): Promise<ContextTree[]> {
  if (!cfg.mapboxToken) return [];
  const polys: { cls: string; rings: number[][][] }[] = [];
  const jobs: Promise<void>[] = [];
  for (let x = Math.floor(tileX(b[0])); x <= Math.floor(tileX(b[2])); x++) {
    for (let y = Math.floor(tileY(b[3])); y <= Math.floor(tileY(b[1])); y++) {
      jobs.push(
        (async () => {
          const r = await fetch(`https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/${Z}/${x}/${y}.vector.pbf?access_token=${cfg.mapboxToken}`, { signal: AbortSignal.timeout(20_000) });
          if (!r.ok) return;
          const layer = new VectorTile(new Pbf(new Uint8Array(await r.arrayBuffer()))).layers.landuse;
          if (!layer) return;
          for (let i = 0; i < layer.length; i++) {
            const f = layer.feature(i);
            const cls = String(f.properties.class ?? '');
            if (!FILL[cls]) continue;
            const g = f.toGeoJSON(x, y, Z).geometry;
            const list = g.type === 'Polygon' ? [g.coordinates as number[][][]] : g.type === 'MultiPolygon' ? (g.coordinates as number[][][][]) : [];
            for (const rings of list) polys.push({ cls, rings });
          }
        })().catch(() => undefined),
      );
    }
  }
  await Promise.all(jobs);
  const footprints = buildings.flatMap((bd) => bd.parts.flatMap((p) => p.footprints.map((poly) => poly[0] ?? [])));
  const out: ContextTree[] = [];
  const lat0 = (b[1] + b[3]) / 2;
  const mLon = 1 / (111320 * Math.cos((lat0 * Math.PI) / 180));
  const mLat = 1 / 110540;
  for (const { cls, rings } of polys) {
    const cfgFill = FILL[cls]!;
    const outer = rings[0]!;
    const xs = outer.map((p) => p[0]!);
    const ys = outer.map((p) => p[1]!);
    const minX = Math.max(Math.min(...xs), b[0]);
    const maxX = Math.min(Math.max(...xs), b[2]);
    const minY = Math.max(Math.min(...ys), b[1]);
    const maxY = Math.min(Math.max(...ys), b[3]);
    // global grid (aligned to metres from the bounds corner) so neighbouring tiles/polygons do not double up
    const sx = cfgFill.spacing * mLon;
    const sy = cfgFill.spacing * mLat;
    for (let gx = Math.floor((minX - b[0]) / sx); gx * sx + b[0] <= maxX; gx++) {
      for (let gy = Math.floor((minY - b[1]) / sy); gy * sy + b[1] <= maxY; gy++) {
        const [r1, r2, r3, r4] = rand(`${cls}:${gx}:${gy}`);
        const lon = b[0] + (gx + 0.15 + 0.7 * r1!) * sx;
        const lat = b[1] + (gy + 0.15 + 0.7 * r2!) * sy;
        if (!inside(lon, lat, b) || !pointInRing([lon, lat], outer)) continue;
        if (rings.slice(1).some((hole) => pointInRing([lon, lat], hole))) continue;
        if (footprints.some((fp) => fp.length > 3 && pointInRing([lon, lat], fp))) continue;
        out.push({
          id: treeId(`fill-${cls}`, lon, lat),
          position: [lon, lat],
          elevation: 0,
          height: Math.round((cfgFill.h[0] + r3! * (cfgFill.h[1] - cfgFill.h[0])) * 10) / 10,
          crownDiameter: Math.round((cfgFill.crown[0] + r4! * (cfgFill.crown[1] - cfgFill.crown[0])) * 10) / 10,
          source: 'fill',
        });
      }
    }
  }
  return out;
}

/* ---------------- merge ---------------- */

/* ---------------- 4. TopoExport TopoAPI ---------------- */

const TOPO_API = 'https://data.topoexport.com';

/** trees of the best TopoExport TREES dataset for the bounds (empty without key / dataset / on errors) */
export async function topoexportTrees(b: Bounds, key: string | null, fetchFn: typeof fetch = fetch): Promise<{ trees: ContextTree[]; label: string | null }> {
  if (!key) return { trees: [], label: null };
  const headers = { Authorization: `Bearer ${key}`, 'User-Agent': UA, Accept: 'application/json' };
  const [w, s, e, n] = b;
  try {
    const lr = await fetchFn(`${TOPO_API}/lookup?lat=${((s + n) / 2).toFixed(6)}&lon=${((w + e) / 2).toFixed(6)}`, { headers, signal: AbortSignal.timeout(20_000) });
    if (!lr.ok) return { trees: [], label: null };
    const look = (await lr.json()) as { region?: { name?: string }; datasets?: { id: string; type: string; maxYear?: number; product?: { name?: string; publisher?: { name?: string } } }[] };
    const ds = (look.datasets ?? []).filter((d) => d.type === 'TREES').sort((x, y) => (y.maxYear ?? 0) - (x.maxYear ?? 0))[0];
    if (!ds) return { trees: [], label: null };
    const fr = await fetchFn(`${TOPO_API}/datasets/${encodeURIComponent(ds.id)}/features?bbox=${w},${s},${e},${n}&format=geojson&targetSrid=4326&treeDefaultHeight=${DEFAULT_HEIGHT}`, {
      headers: { ...headers, Accept: 'application/geo+json' },
      signal: AbortSignal.timeout(60_000),
    });
    if (!fr.ok) return { trees: [], label: null };
    const fc = (await fr.json()) as { features?: { geometry?: { type?: string; coordinates?: number[] }; properties?: Record<string, unknown> }[] };
    const trees = (fc.features ?? []).flatMap((f) => {
      const c = f.geometry?.type === 'Point' ? f.geometry.coordinates : undefined;
      if (!c || c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return [];
      const [lon, lat] = c;
      if (Math.abs(lon) > 180 || Math.abs(lat) > 90 || !inside(lon, lat, b)) return [];
      const p = f.properties ?? {};
      const h = Number(p.height);
      const crown = Number(p.crownDiameter ?? p.crown_diameter ?? p.diameter);
      return [
        {
          id: treeId('topoexport', lon, lat),
          position: [lon, lat] as [number, number],
          elevation: 0,
          height: Number.isFinite(h) && h > 1 ? Math.round(h * 10) / 10 : DEFAULT_HEIGHT,
          ...(Number.isFinite(crown) && crown > 0.5 ? { crownDiameter: Math.round(crown * 10) / 10 } : {}),
          source: 'topoexport' as const,
        },
      ];
    });
    const by = [ds.product?.publisher?.name, ds.product?.name].filter(Boolean).join(' – ');
    return { trees, label: `TopoExport TopoAPI – trees${by ? ` (${by})` : ''}` };
  } catch {
    return { trees: [], label: null };
  }
}

/** a detected crown top near a known tree is that tree (register positions are trunks, tops lean a little) */
const nearCrownOf = (kept: ContextTree[], t: { position: [number, number]; crownDiameter?: number }) =>
  kept.some((k) => metresBetween(k.position, t.position) < Math.max(3, 0.45 * ((k.crownDiameter ?? 6) + (t.crownDiameter ?? 6))));

/** Luftbild-Bäume, die keinen schon bekannten Baum doppeln (Kronenbereich), als ContextTree mit source 'ortho' */
export function mergeOrthoTrees(kept: ContextTree[], ortho: CanopyTree[]): ContextTree[] {
  const added: ContextTree[] = [];
  for (const c of ortho) {
    const t: ContextTree = { id: treeId('ortho', c.position[0], c.position[1]), position: c.position, elevation: 0, height: c.height, crownDiameter: c.crownDiameter, source: 'ortho' };
    if (!nearCrownOf(kept, t)) added.push(t);
  }
  return added;
}

/**
 * Anteil der Bäume der Meta/WRI-Karte, an denen das Luftbild ebenfalls eine Krone findet. Unbelaubte Befliegungen (z. B. Berlin
 * TrueDOP, Frühjahr) treffen die Bäume kaum (gemessen 0,05) und liefern vor allem Rasen und Hecken; belaubte 0,3–0,5.
 */
export function orthoAgreement(map: CanopyTree[], ortho: CanopyTree[]): number {
  if (!map.length) return 1;
  return map.filter((t) => ortho.some((o) => metresBetween(o.position, t.position) < Math.max(3, 0.5 * t.crownDiameter))).length / map.length;
}
/** darunter (bei mindestens 20 Kartenbäumen) wird das Luftbild bei der automatischen Berechnung nicht verwendet */
export const MIN_ORTHO_AGREEMENT = 0.15;

export async function computeContextTrees(
  bounds: number[],
  cfg: AppConfig,
  buildings: ContextBuilding[],
  /** `ortho`: Luftbild-Erkennung schon bei der automatischen Berechnung (Standard aus – nur über „Bäume aus dem Luftbild erkennen“,
   *  weil viele Befliegungen unbelaubt sind und die Erkennung dort Rasen, Hecken und Schatten findet; Dok. 85 §8.2) */
  opts: { orthoSensitivity?: number; ortho?: boolean } = {},
): Promise<{ trees: ContextTree[]; sources: string[] }> {
  if (cfg.offlineLayers || bounds.length !== 4) return { trees: [], sources: [] };
  const b = bounds as Bounds;
  const regs = REGISTERS.filter((r) => b[0] < r.coverage[2] && b[2] > r.coverage[0] && b[1] < r.coverage[3] && b[3] > r.coverage[1]);
  // ein amtliches Baumkataster, das das Gebiet ganz abdeckt, macht OSM überflüssig (nur Dubletten, oft langsam)
  const registerCovers = regs.some((r) => b[0] >= r.coverage[0] && b[2] <= r.coverage[2] && b[1] >= r.coverage[1] && b[3] <= r.coverage[3]);
  // Luftbild nur, wo kein Laserscan geliefert hat (dort ist das nDOM genauer und hat echte Höhen)
  const canopyJob = canopyTrees(b, buildings).catch(() => ({ trees: [], source: null }));
  const orthoJob = canopyJob.then((c) =>
    !opts.ortho || (c.source?.id === 'lidar' && c.trees.length) ? { trees: [], service: null } : orthoTrees(cfg, b, buildings, opts.orthoSensitivity ?? 0.5),
  );
  const [regTrees, topo, canopy, ortho, osm, fill0] = await Promise.all([
    Promise.all(regs.map((r) => r.fetch(b).catch(() => [] as ContextTree[]))).then((l) => l.flat()),
    topoexportTrees(b, cfg.topoexportApiKey ?? null),
    canopyJob,
    orthoJob,
    registerCovers ? Promise.resolve([] as ContextTree[]) : osmTrees(b),
    fillTrees(b, cfg, buildings),
  ]);
  // measured trees (TopoExport, canopy / aerial photo detection) replace the guessed fill
  const fill = topo.trees.length || canopy.trees.length || ortho.trees.length ? [] : fill0;
  const kept: ContextTree[] = regTrees.filter((t) => inside(t.position[0], t.position[1], b));
  const near = (t: ContextTree, r: number) => kept.some((k) => metresBetween(k.position, t.position) < r);
  const nearCrown = (t: ContextTree) => nearCrownOf(kept, t);
  for (const t of topo.trees) if (!near(t, 2.5)) kept.push(t);
  const canopySource = canopy.source;
  if (canopySource) {
    for (const c of canopy.trees) {
      const t: ContextTree = { id: treeId(canopySource.id, c.position[0], c.position[1]), position: c.position, elevation: 0, height: c.height, crownDiameter: c.crownDiameter, source: canopySource.id };
      if (!nearCrown(t)) kept.push(t);
    }
  }
  // Plausibilität gegen die Baumhöhenkarte: passt das Luftbild nicht (unbelaubt, falsche Jahreszeit), bleibt es weg – von Hand
  // (Ansicht → Amtliches Luftbild → Bäume erkennen) lässt es sich trotzdem anwenden
  const orthoPlausible = canopy.source?.id !== 'canopy' || canopy.trees.length < 20 || orthoAgreement(canopy.trees, ortho.trees) >= MIN_ORTHO_AGREEMENT;
  const orthoAdded = orthoPlausible ? mergeOrthoTrees(kept, ortho.trees) : [];
  kept.push(...orthoAdded);
  for (const t of osm) if (inside(t.position[0], t.position[1], b) && !near(t, 2.5)) kept.push(t);
  for (const t of fill) if (!near(t, 4)) kept.push(t);
  const sources = [
    ...regs.filter(() => regTrees.length).map((r) => r.label),
    ...(topo.trees.length && topo.label ? [topo.label] : []),
    ...(canopy.trees.length && canopy.source ? [canopy.source.label] : []),
    ...(orthoAdded.length && ortho.service ? [`Detected from aerial photo: ${ortho.service.label} (${ortho.service.attribution}, ${ortho.service.license})`] : []),
    ...(osm.length ? ['OpenStreetMap natural=tree (ODbL)'] : []),
    ...(fill.length ? ['Procedural fill of wooded/park areas (Mapbox Streets v8 landuse)'] : []),
  ];
  return { trees: kept, sources };
}
