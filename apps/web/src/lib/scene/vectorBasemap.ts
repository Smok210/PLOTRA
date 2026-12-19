// Vector base map for the 3D terrain: the base map is rendered from the Mapbox Streets v8 vector tiles with
// Mapbox GL (offscreen) – no labels, no building footprints, wide white roads, sage green areas – and the canvas is
// used as terrain texture (2048 px … 4 px/m, zoom 13–18).
import mapboxgl from 'mapbox-gl';
import { MAPBOX_TERRAIN_STYLE, MAPBOX_TOKEN } from '../config';
import { MAP_PALETTE, mapPaletteFor, type MapPalette, type ModelStyle } from '../mapPalette';

/**
 * Plotra palette of the base map: one source for the 3D base map, the Mapbox Studio template
 * (mapbox/plotra-terrain.style.json, repo root – a test keeps it in sync) and the 2D plan of the Standort tool.
 */
export const BASEMAP_COLORS = MAP_PALETTE;

/** Road widths in metres (no casings). */
// Breiten der Fahrbahn bzw. des Wegs in Metern. 22.11.2026 schmaler (≈ 60 % der früheren Werte, wie bei Hektar):
// Mapbox-Linien sind Achsen mit runden Enden – mit Gesamtbreiten wie 7 m wirkten Kreuzungen klobig und das Straßennetz
// drängte sich vor die Bebauung.
const ROAD_WIDTH_M: [string[], number][] = [
  [['motorway', 'trunk'], 10],
  [['primary'], 8],
  [['secondary'], 7],
  [['tertiary'], 6],
  [['street', 'street_limited', 'primary_link', 'secondary_link', 'tertiary_link', 'trunk_link', 'motorway_link'], 4.5],
  [['service', 'track'], 3],
  [['pedestrian'], 3],
  [['path'], 1.2]
];

/** Ebenen, die vertieft in die Platte geschnitten werden: Fahrbahnen und Wirtschaftswege, keine Fußwege (zu schmal für die Kante) */
const ROAD_ENGRAVED = new Set(ROAD_WIDTH_M.map(([, m], i) => (m > 2.5 ? `road-${i}` : '')).filter(Boolean));

function metersPerPixel(lat: number, zoom: number) {
  return (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);
}

function style(zoom: number, lat: number, pal: MapPalette = BASEMAP_COLORS): mapboxgl.StyleSpecification {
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
    paint: { 'line-color': m <= 2.5 ? pal.path : pal.road, 'line-width': px(m) }
  }));
  roadLayers.reverse(); // small roads first, main roads on top
  return {
    version: 8,
    sources: { streets: { type: 'vector', url: 'mapbox://mapbox.mapbox-streets-v8' } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': pal.ground } },
      {
        id: 'landuse-green',
        type: 'fill',
        source: 'streets',
        'source-layer': 'landuse',
        filter: ['match', ['get', 'class'], ['park', 'grass', 'wood', 'scrub', 'cemetery', 'pitch', 'agriculture', 'garden'], true, false],
        paint: { 'fill-color': ['match', ['get', 'class'], ['grass', 'pitch', 'agriculture'], pal.greenLight, pal.green], 'fill-antialias': true }
      },
      { id: 'landuse-sand', type: 'fill', source: 'streets', 'source-layer': 'landuse', filter: ['match', ['get', 'class'], ['sand'], true, false], paint: { 'fill-color': pal.sand } },
      { id: 'landuse-rail', type: 'fill', source: 'streets', 'source-layer': 'landuse', filter: ['match', ['get', 'class'], ['railway'], true, false], paint: { 'fill-color': pal.rail } },
      {
        id: 'landuse-area',
        type: 'fill',
        source: 'streets',
        'source-layer': 'landuse',
        filter: ['match', ['get', 'class'], ['parking', 'school', 'hospital', 'industrial', 'commercial_area'], true, false],
        paint: { 'fill-color': pal.area }
      },
      { id: 'national-park', type: 'fill', source: 'streets', 'source-layer': 'landuse_overlay', paint: { 'fill-color': pal.greenLight, 'fill-opacity': 0.5 } },
      { id: 'water', type: 'fill', source: 'streets', 'source-layer': 'water', paint: { 'fill-color': pal.water } },
      { id: 'waterway', type: 'line', source: 'streets', 'source-layer': 'waterway', paint: { 'line-color': pal.waterEdge, 'line-width': px(4) } },
      ...roadLayers
    ]
  };
}

/**
 * Bodenkarte fürs Rendern (Nutzer 16.12.: Gleise wurden zu Straßen): Bodenarten in Kennfarben, Gleise als eigene Linien.
 * Muss mit GROUND_CLASSES in apps/api/src/lib/renderPrompts.ts übereinstimmen.
 */
export const GROUND_CLASS_COLORS = {
  rail: '#ff0000',
  road: '#ffff00',
  path: '#ff8000',
  parking: '#ff00ff',
  green: '#00ff00',
  water: '#0000ff',
  tree: '#00ffff',
  other: '#ffffff'
} as const;

function groundClassStyle(zoom: number, lat: number): mapboxgl.StyleSpecification {
  const mpp = metersPerPixel(lat, zoom);
  const px = (m: number) => Math.max(1, m / mpp);
  const c = GROUND_CLASS_COLORS;
  const roads = ROAD_WIDTH_M.map(([classes, m], i): mapboxgl.LayerSpecification => ({
    id: `road-${i}`,
    type: 'line',
    source: 'streets',
    'source-layer': 'road',
    filter: ['all', ['match', ['get', 'class'], classes, true, false], ['!=', ['get', 'structure'], 'tunnel']],
    layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: { 'line-color': m <= 3 && !['service', 'track'].some((k) => classes.includes(k)) ? c.path : c.road, 'line-width': px(m) }
  }));
  roads.reverse();
  return {
    version: 8,
    sources: { streets: { type: 'vector', url: 'mapbox://mapbox.mapbox-streets-v8' } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': c.other } },
      {
        id: 'landuse-green',
        type: 'fill',
        source: 'streets',
        'source-layer': 'landuse',
        filter: ['match', ['get', 'class'], ['park', 'grass', 'wood', 'scrub', 'cemetery', 'pitch', 'agriculture', 'garden'], true, false],
        paint: { 'fill-color': c.green, 'fill-antialias': false }
      },
      { id: 'landuse-parking', type: 'fill', source: 'streets', 'source-layer': 'landuse', filter: ['match', ['get', 'class'], ['parking'], true, false], paint: { 'fill-color': c.parking, 'fill-antialias': false } },
      { id: 'water', type: 'fill', source: 'streets', 'source-layer': 'water', paint: { 'fill-color': c.water, 'fill-antialias': false } },
      { id: 'waterway', type: 'line', source: 'streets', 'source-layer': 'waterway', paint: { 'line-color': c.water, 'line-width': px(4) } },
      ...roads,
      // Gleise: je Gleis ein Streifen in Schotterbettbreite (≈ 3,5 m); Bahnhofs- und Abstellgleise etwas schmaler
      {
        id: 'rail',
        type: 'line',
        source: 'streets',
        'source-layer': 'road',
        filter: ['all', ['match', ['get', 'class'], ['major_rail', 'minor_rail', 'service_rail'], true, false], ['!=', ['get', 'structure'], 'tunnel']],
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: { 'line-color': c.rail, 'line-width': ['match', ['get', 'class'], 'service_rail', px(3), px(3.5)] }
      }
    ]
  };
}

/** Bodenkarte (Kennfarben je Bodenart) für denselben Ausschnitt wie das Kartenbild; null ohne Token/WebGL */
export async function renderGroundClassMap(bounds: [number, number, number, number], widthPx: number, heightPx: number): Promise<HTMLCanvasElement | null> {
  if (!MAPBOX_TOKEN || typeof document === 'undefined') return null;
  const run = queue.then(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await renderBasemapOnce(bounds, widthPx, heightPx, false, 'map', false, attempt > 0, groundClassStyle);
      if (r) return r.canvas;
    }
    return null;
  });
  queue = run.catch(() => null);
  return run;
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

/**
 * dark: dunkle Grundkarte (Farbkonzept B). Der gehostete Studio-Stil ist hell – im Dunkelmodus gilt immer der eingebaute
 * Stil mit MAP_PALETTE_DARK (Vorlage mapbox/plotra-terrain-dark.style.json).
 * model: Modellart (Weiß-, Holz-, Konzeptmodell) – immer der eingebaute Stil mit der Platte der Modellart (mapPaletteFor),
 * hell wie dunkel; nur „Karte“ nutzt im Hellmodus den gehosteten Studio-Stil.
 */
export async function renderVectorBasemap(bounds: [number, number, number, number], widthPx: number, heightPx: number, dark = false, model: ModelStyle = 'map'): Promise<HTMLCanvasElement | null> {
  return (await renderBasemap(bounds, widthPx, heightPx, dark, model, false))?.canvas ?? null;
}

/**
 * Kartenbild einer Modellart samt Straßenmaske (Modellarten Stufe 2: vertiefte Straßen, modelPlate.engraveRoads). Die Maske
 * zeichnet dieselbe Karte ein zweites Mal – nur die Straßen (ohne Fußwege), deckend weiß auf transparentem Grund, gleiche
 * Größe und gleicher Ausschnitt. Kein zweites Kartenladen: die Kacheln sind schon da, es wird nur umgefärbt.
 */
export async function renderModelBasemap(bounds: [number, number, number, number], widthPx: number, heightPx: number, model: ModelStyle): Promise<{ canvas: HTMLCanvasElement; mask: HTMLCanvasElement | null } | null> {
  return renderBasemap(bounds, widthPx, heightPx, false, model, model !== 'map');
}

/** nur ein Kartenbild zugleich: mehrere unsichtbare Mapbox-Karten (Boden, Außenkarte, Isometrie) teilen sich sonst Netz und
 *  GPU, und beim ersten Laden eines Projekts lief der Boden in die Zeitgrenze – die Szene stand dann ohne Straßen da */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Kartenbild mit bis zu drei Versuchen (Nutzer 04.12.2026: „lädt zunächst ohne die weißen Straßenlinien, erst nach dem
 * Umschalten“). Ein Fehlschlag (Zeitgrenze, Stilfehler) gab bisher null zurück, und der Boden blieb einfarbig.
 */
async function renderBasemap(bounds: [number, number, number, number], widthPx: number, heightPx: number, dark: boolean, model: ModelStyle, withMask: boolean): Promise<{ canvas: HTMLCanvasElement; mask: HTMLCanvasElement | null } | null> {
  if (!MAPBOX_TOKEN || typeof document === 'undefined') return null;
  const run = queue.then(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await renderBasemapOnce(bounds, widthPx, heightPx, dark, model, withMask, attempt > 0);
      if (r) return r;
      await new Promise((res) => setTimeout(res, 1200 * (attempt + 1)));
    }
    return null;
  });
  queue = run.catch(() => null);
  return run;
}

async function renderBasemapOnce(
  bounds: [number, number, number, number],
  widthPx: number,
  heightPx: number,
  dark: boolean,
  model: ModelStyle,
  withMask: boolean,
  retry: boolean,
  /** eigener Stil (Bodenkarte); sonst Studio-Stil bzw. eingebauter Stil der Modellart */
  customStyle?: (zoom: number, lat: number) => mapboxgl.StyleSpecification
): Promise<{ canvas: HTMLCanvasElement; mask: HTMLCanvasElement | null } | null> {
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
      style: customStyle ? customStyle(zoom, lat) : dark || model !== 'map' ? style(zoom, lat, mapPaletteFor(model, dark)) : MAPBOX_TERRAIN_STYLE ? (retry ? MAPBOX_TERRAIN_STYLE : `${MAPBOX_TERRAIN_STYLE}${MAPBOX_TERRAIN_STYLE.includes('?') ? '&' : '?'}fresh=true`) : style(zoom, lat),
      bounds: [
        [bounds[0], bounds[1]],
        [bounds[2], bounds[3]]
      ],
      fitBoundsOptions: { padding: 0 },
      interactive: false,
      attributionControl: false,
      preserveDrawingBuffer: true,
      fadeDuration: 0,
      antialias: !customStyle,
      projection: 'mercator'
    });
    const m = map;
    const studio = !customStyle && !(dark || model !== 'map') && !!MAPBOX_TERRAIN_STYLE;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('basemap timeout')), retry ? 40000 : 30000);
      m.once('idle', () => {
        clearTimeout(t);
        resolve();
      });
      // Studio-Stil nicht ladbar (z. B. Ratenbegrenzung der frischen Stilabfrage): eingebauter Stil derselben Farben
      let fellBack = false;
      m.on('error', () => {
        if (studio && !fellBack && !m.isStyleLoaded()) {
          fellBack = true;
          m.setStyle(style(zoom, lat));
        }
      });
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
    let mask: HTMLCanvasElement | null = null;
    if (withMask) {
      try {
        // Straßenmaske: alles außer den Fahrbahnen aus, Grund durchsichtig, Fahrbahnen deckend weiß
        for (const l of m.getStyle()?.layers ?? []) {
          if (l.id === 'background') m.setPaintProperty('background', 'background-opacity', 0);
          else if (l.id.startsWith('road-') && ROAD_ENGRAVED.has(l.id)) m.setPaintProperty(l.id, 'line-color', '#ffffff');
          else m.setLayoutProperty(l.id, 'visibility', 'none');
        }
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 5000);
          m.once('idle', () => {
            clearTimeout(t);
            resolve();
          });
          m.triggerRepaint();
        });
        mask = document.createElement('canvas');
        mask.width = widthPx;
        mask.height = heightPx;
        mask.getContext('2d')!.drawImage(m.getCanvas(), 0, 0, widthPx, heightPx);
      } catch {
        mask = null;
      }
    }
    return { canvas: out, mask };
  } catch {
    return null;
  } finally {
    map?.remove();
    container.remove();
  }
}
