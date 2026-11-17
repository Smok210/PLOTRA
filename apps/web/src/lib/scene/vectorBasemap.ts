// Vector base map for the 3D terrain: the base map is rendered from the Mapbox Streets v8 vector tiles with
// Mapbox GL (offscreen) – no labels, no building footprints, wide white roads, sage green areas – and the canvas is
// used as terrain texture (2048 px … 4 px/m, zoom 13–18).
import mapboxgl from 'mapbox-gl';
import { MAPBOX_TERRAIN_STYLE, MAPBOX_TOKEN } from '../config';

/**
 * PLOTRA palette of the base map (Designsystem D, 17.11.2026 – every value is a step of tokens.json: ground grey-100,
 * green green-150, grass green-100, areas grey-150, water green-200): cool, lightly sage-tinted ground so the white roads read,
 * green areas from the green-blue steps, nothing warm. Used by the built-in fallback style; the Mapbox Studio style
 * (VITE_MAPBOX_TERRAIN_STYLE) and its template mapbox/plotra-terrain.style.json (repo root) carry the same values.
 */
export const BASEMAP_COLORS = {
  ground: '#f1f6f4',
  road: '#ffffff',
  path: '#ffffff',
  green: '#d2e7e0',
  greenLight: '#e4f0ec',
  area: '#e9f1ee',
  water: '#bfddd3',
  rail: '#e9f1ee',
  sand: '#e9f1ee'
};

/** Road widths in metres (no casings). */
const ROAD_WIDTH_M: [string[], number][] = [
  [['motorway', 'trunk'], 16],
  [['primary'], 13],
  [['secondary'], 11],
  [['tertiary'], 10],
  [['street', 'street_limited', 'primary_link', 'secondary_link', 'tertiary_link', 'trunk_link', 'motorway_link'], 7],
  [['service', 'track'], 4],
  [['pedestrian'], 4],
  [['path'], 2]
];

function metersPerPixel(lat: number, zoom: number) {
  return (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

function style(zoom: number, lat: number): mapboxgl.StyleSpecification {
  const mpp = metersPerPixel(lat, zoom);
  const px = (m: number) => Math.max(0.5, m / mpp);
  const roadLayers: mapboxgl.LayerSpecification[] = ROAD_WIDTH_M.map(([classes, m], i) => ({
    id: `road-${i}`,
    type: 'line',
    source: 'streets',
    'source-layer': 'road',
    filter: [
      'all',
      ['match', ['get', 'class'], classes, true, false],
      ['!=', ['get', 'structure'], 'tunnel'],
      ['match', ['get', 'type'], ['sidewalk', 'crossing', 'steps'], false, true]
    ],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': m <= 2.5 ? BASEMAP_COLORS.path : BASEMAP_COLORS.road, 'line-width': px(m) }
  }));
  roadLayers.reverse(); // small roads first, main roads on top
  return {
    version: 8,
    sources: { streets: { type: 'vector', url: 'mapbox://mapbox.mapbox-streets-v8' } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': BASEMAP_COLORS.ground } },
      {
        id: 'landuse-green',
        type: 'fill',
        source: 'streets',
        'source-layer': 'landuse',
        filter: ['match', ['get', 'class'], ['park', 'grass', 'wood', 'scrub', 'cemetery', 'pitch', 'agriculture', 'garden'], true, false],
        paint: { 'fill-color': ['match', ['get', 'class'], ['grass', 'pitch', 'agriculture'], BASEMAP_COLORS.greenLight, BASEMAP_COLORS.green], 'fill-antialias': true }
      },
      { id: 'landuse-sand', type: 'fill', source: 'streets', 'source-layer': 'landuse', filter: ['match', ['get', 'class'], ['sand'], true, false], paint: { 'fill-color': BASEMAP_COLORS.sand } },
      { id: 'landuse-rail', type: 'fill', source: 'streets', 'source-layer': 'landuse', filter: ['match', ['get', 'class'], ['railway'], true, false], paint: { 'fill-color': BASEMAP_COLORS.rail } },
      {
        id: 'landuse-area',
        type: 'fill',
        source: 'streets',
        'source-layer': 'landuse',
        filter: ['match', ['get', 'class'], ['parking', 'school', 'hospital', 'industrial', 'commercial_area'], true, false],
        paint: { 'fill-color': BASEMAP_COLORS.area }
      },
      { id: 'national-park', type: 'fill', source: 'streets', 'source-layer': 'landuse_overlay', paint: { 'fill-color': BASEMAP_COLORS.green, 'fill-opacity': 0.5 } },
      { id: 'water', type: 'fill', source: 'streets', 'source-layer': 'water', paint: { 'fill-color': BASEMAP_COLORS.water } },
      { id: 'waterway', type: 'line', source: 'streets', 'source-layer': 'waterway', paint: { 'line-color': BASEMAP_COLORS.water, 'line-width': px(4) } },
      ...roadLayers
    ]
  };
}

/** pixels per metre = max(min(4, 4096 / side), 2048 / side); vector rendering lets us go to 4096 px. */
export function basemapPixelsPerMeter(widthM: number, heightM: number) {
  const side = Math.max(widthM, heightM, 1);
  return Math.min(8, 4096 / side);
}

/**
 * Render the bounds [w, s, e, n] at the given pixel size into a canvas (offscreen Mapbox GL, vector tiles).
 * Resolves null when no token / WebGL is available.
 */
/** background colour of the last rendered style (Mapbox Studio `background` layer) – the scene uses it around the map */
export let lastBasemapBackground: string | null = null;

export async function renderVectorBasemap(bounds: [number, number, number, number], widthPx: number, heightPx: number): Promise<HTMLCanvasElement | null> {
  if (!MAPBOX_TOKEN || typeof document === 'undefined') return null;
  mapboxgl.accessToken = MAPBOX_TOKEN;
  // Mapbox GL renders at window.devicePixelRatio → size the (hidden) container in CSS px accordingly
  const ratio = window.devicePixelRatio || 1;
  const lat = (bounds[1] + bounds[3]) / 2;
  // zoom that fits the bounds into the container width (512-px world tiles): 512·2^z / 360 px per degree
  const cssW = Math.round(widthPx / ratio);
  const zoom = Math.log2((cssW * 360) / ((bounds[2] - bounds[0]) * 512));
  const container = document.createElement('div');
  Object.assign(container.style, { position: 'fixed', left: '-100000px', top: '0', width: `${cssW}px`, height: `${Math.round(heightPx / ratio)}px`, pointerEvents: 'none' });
  document.body.appendChild(container);
  let map: mapboxgl.Map | null = null;
  try {
    map = new mapboxgl.Map({
      container,
      // own Mapbox Studio style (mapbox/plotra-terrain.style.json in the repo root, uploaded to Studio); inline style as fallback
      // the Styles API caches a published style for up to 30 min (CDN and browser, max-age + stale-while-revalidate)
      // and ignores unknown query parameters, so a cache key does not help: `fresh=true` is its documented switch
      // for the current published version (no-cache). One style request per ground texture, so the lower rate
      // limit of fresh requests does not matter here.
      style: MAPBOX_TERRAIN_STYLE ? `${MAPBOX_TERRAIN_STYLE}${MAPBOX_TERRAIN_STYLE.includes('?') ? '&' : '?'}fresh=true` : style(zoom, lat),
      bounds: [
        [bounds[0], bounds[1]],
        [bounds[2], bounds[3]]
      ],
      fitBoundsOptions: { padding: 0 },
      interactive: false,
      attributionControl: false,
      preserveDrawingBuffer: true,
      fadeDuration: 0,
      antialias: true,
      projection: 'mercator'
    });
    const m = map;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('basemap timeout')), 20000);
      m.once('idle', () => {
        clearTimeout(t);
        resolve();
      });
      m.once('error', () => undefined);
    });
    try {
      const bg = m.getLayer('background') ? m.getPaintProperty('background', 'background-color') : null;
      lastBasemapBackground = typeof bg === 'string' ? bg : bg && typeof bg === 'object' && 'r' in (bg as object) ? `rgb(${Math.round((bg as any).r * 255)}, ${Math.round((bg as any).g * 255)}, ${Math.round((bg as any).b * 255)})` : null;
    } catch {
      lastBasemapBackground = null;
    }
    const src = m.getCanvas();
    const out = document.createElement('canvas');
    out.width = widthPx;
    out.height = heightPx;
    out.getContext('2d')!.drawImage(src, 0, 0, widthPx, heightPx);
    return out;
  } catch {
    return null;
  } finally {
    map?.remove();
    container.remove();
  }
}
