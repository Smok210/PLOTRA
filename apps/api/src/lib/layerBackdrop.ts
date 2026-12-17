// Schlichte Grundkarte unter den Vorschaubildern der Ebenenliste (Nutzer 17.12.2026: „minimalistischer“).
// Statt einer amtlichen Webkarte mit Beschriftung und Symbolen zeichnet der Server selbst aus Mapbox Streets v8
// (dieselben Vektorkacheln wie die Umgebungsgebäude, contextBuilder.ts): Grund, Wasser, Gebäude, Straßen, Gleise –
// keine Schrift, keine Symbole, Farben aus der Marke (Fog-Töne). Ausschnitt = bbox der Vorschaubilder (EPSG:3857).
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import type { AppConfig } from '../config.js';

const R = 6378137;
const HALF = Math.PI * R;

/** Marke, helle Fog-Leiter */
const FARBE = {
  grund: '#F3F6F5', // fog-10
  gruen: '#EAEEED', // fog-25
  wasser: '#DCE6E6',
  gebaeude: '#D5DEDB', // fog-50
  strasse: '#FFFFFF',
  gleis: '#C3CFCB',
};

/** Straßenbreite in Metern je Mapbox-Klasse (wird auf Pixel umgerechnet, mit Mindestbreite) */
const STRASSE_M: Record<string, number> = {
  motorway: 16, trunk: 14, primary: 12, secondary: 10, tertiary: 9, street: 7, street_limited: 6, service: 4, pedestrian: 4,
};

/** z16 wie die Umgebungsgebäude; bei größerem Ausschnitt gröber, damit es bei wenigen Kacheln bleibt */
function zoomFor(widthM: number): number {
  return widthM > 2500 ? 14 : widthM > 1200 ? 15 : 16;
}

/**
 * Zeichnet die Grundkarte als PNG (w × h px) für bbox [x0, y0, x1, y1] in EPSG:3857.
 * null ohne Mapbox-Schlüssel, offline oder wenn keine Kachel kam.
 */
export async function renderMinimalBackdrop(bbox: number[], w: number, h: number, cfg: Pick<AppConfig, 'mapboxToken' | 'offlineLayers'>): Promise<Buffer | null> {
  if (!cfg.mapboxToken || cfg.offlineLayers || bbox.length !== 4) return null;
  const [x0, y0, x1, y1] = bbox as [number, number, number, number];
  const z = zoomFor(x1 - x0);
  const n = 2 ** z;
  const tileOf = (mx: number) => ((mx + HALF) / (2 * HALF)) * n;
  const tileOfY = (my: number) => ((HALF - my) / (2 * HALF)) * n;
  const tx0 = Math.floor(tileOf(x0)), tx1 = Math.floor(tileOf(x1));
  const ty0 = Math.floor(tileOfY(y1)), ty1 = Math.floor(tileOfY(y0));
  if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) > 64) return null;

  const tiles: { x: number; y: number; tile: VectorTile }[] = [];
  const jobs: Promise<void>[] = [];
  for (let x = tx0; x <= tx1; x++) {
    for (let y = ty0; y <= ty1; y++) {
      jobs.push(
        (async () => {
          const url = `https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/${z}/${x}/${y}.vector.pbf?access_token=${cfg.mapboxToken}`;
          const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
          if (!r.ok) return;
          tiles.push({ x, y, tile: new VectorTile(new Pbf(new Uint8Array(await r.arrayBuffer()))) });
        })().catch(() => undefined),
      );
    }
  }
  await Promise.all(jobs);
  if (!tiles.length) return null;

  const canvas = createCanvas(w, h);
  const ctx = canvas.getContext('2d');
  const sx = w / (x1 - x0);
  const sy = h / (y1 - y0);
  /** Meter (Mercator) → Pixel; Mercator-Meter sind am Ort um 1/cos(φ) gestreckt */
  const latMid = (Math.atan(Math.sinh(((y0 + y1) / 2) / R)) * 180) / Math.PI;
  const pxPerM = sx / Math.cos((latMid * Math.PI) / 180);

  ctx.fillStyle = FARBE.grund;
  ctx.fillRect(0, 0, w, h);

  const trace = (c: SKRSContext2D, f: VectorTileFeature, tx: number, ty: number, extent: number, close: boolean) => {
    for (const ring of f.loadGeometry()) {
      ring.forEach((p, i) => {
        const mx = ((tx + p.x / extent) / n) * 2 * HALF - HALF;
        const my = HALF - ((ty + p.y / extent) / n) * 2 * HALF;
        const px = (mx - x0) * sx;
        const py = (y1 - my) * sy;
        if (i === 0) c.moveTo(px, py);
        else c.lineTo(px, py);
      });
      if (close) c.closePath();
    }
  };
  const each = (layer: string, fn: (f: VectorTileFeature, x: number, y: number, extent: number) => void) => {
    for (const { x, y, tile } of tiles) {
      const l = tile.layers[layer];
      if (!l) continue;
      for (let i = 0; i < l.length; i++) fn(l.feature(i), x, y, l.extent);
    }
  };
  const fill = (layer: string, color: string, keep: (p: Record<string, unknown>) => boolean = () => true) => {
    ctx.beginPath();
    each(layer, (f, x, y, e) => {
      if (f.type === 3 && keep(f.properties as Record<string, unknown>)) trace(ctx, f, x, y, e, true);
    });
    ctx.fillStyle = color;
    ctx.fill(); // nonzero: Höfe bleiben (Gegenläufige Innenringe), Doppelungen an Kachelrändern löschen sich nicht aus
  };

  // Grün nur als Hauch (Parks, Friedhöfe, Sport), damit Freiflächen lesbar bleiben
  fill('landuse', FARBE.gruen, (p) => ['park', 'grass', 'cemetery', 'pitch', 'wood', 'scrub', 'agriculture'].includes(String(p.class)));
  fill('water', FARBE.wasser);
  // Straßen unter den Gebäuden: Breite in Metern, so passt der Maßstab zur Karte darüber
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [cls, m] of Object.entries(STRASSE_M).sort((a, b) => a[1] - b[1])) {
    ctx.beginPath();
    each('road', (f, x, y, e) => {
      const p = f.properties as Record<string, unknown>;
      if (f.type === 2 && p.class === cls && p.structure !== 'tunnel') trace(ctx, f, x, y, e, false);
    });
    ctx.strokeStyle = FARBE.strasse;
    ctx.lineWidth = Math.max(1.5, m * pxPerM);
    ctx.stroke();
  }
  ctx.beginPath();
  each('road', (f, x, y, e) => {
    const p = f.properties as Record<string, unknown>;
    if (f.type === 2 && (p.class === 'major_rail' || p.class === 'minor_rail') && p.structure !== 'tunnel') trace(ctx, f, x, y, e, false);
  });
  ctx.strokeStyle = FARBE.gleis;
  ctx.lineWidth = 1;
  ctx.stroke();
  fill('building', FARBE.gebaeude, (p) => p.underground !== 'true');

  return canvas.toBuffer('image/png');
}
