// Gebäudeumrisse als flache 2D-Flächen auf der blassen Außenkarte (Nutzer 19.11.2026): außerhalb des Projektausschnitts
// gibt es keine 3D-Umgebungsgebäude, beim Rauszoomen soll die Bebauung trotzdem lesbar bleiben.
//
// Warum nicht als Ebene im Mapbox-GL-Stil der Außenkarte: die Außenkarte wird weit herausgezoomt gerendert (Kartenstufe
// ≈ 13–14), und auf diesen Kachelstufen führt streets-v8 nur die ganz großen Gebäude. Eine tiefere Stufe lässt sich in
// Mapbox GL 3 nicht erzwingen („vector tile sources must have a tileSize of 512“). Deshalb werden die Umrisse hier selbst
// aus tieferen Kacheln gelesen und mit Canvas 2D auf die fertige Außenkarte gezeichnet.
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { MAPBOX_TOKEN } from '../config';
import { MAP_PALETTE, type MapPalette } from '../mapPalette';
import { lonToX, latToY } from './mapTiles';

type Bounds = [number, number, number, number];

/** ab Stufe 15 sind die Umrisse vollständig; darunter fehlen kleine Gebäude, unter 13 gibt es keine */
const MAX_Z = 15;
const MIN_Z = 13;
/** höchstens so viele Kacheln je Außenkarte (≈ 7 × 7 bei einem 500-m-Projekt) – hält den Ladeaufwand klein */
export const MAX_FOOTPRINT_TILES = 81;

/** Kachelbereich [x0, y0, x1, y1] (einschließlich) der Bounds auf Stufe z */
function tileRange(b: Bounds, z: number): [number, number, number, number] {
  return [Math.floor(lonToX(b[0], z)), Math.floor(latToY(b[3], z)), Math.floor(lonToX(b[2], z)), Math.floor(latToY(b[1], z))];
}

/**
 * Tiefste Kachelstufe (15 … 13), deren Kachelzahl für die Bounds im Rahmen bleibt; null, wenn selbst Stufe 13 zu viele
 * Kacheln bräuchte. Große Projektausschnitte bekommen so gröbere Kacheln (nur größere Gebäude) – dort wären kleine
 * Gebäude ohnehin nur wenige Pixel groß.
 */
export function footprintTileZoom(b: Bounds): number | null {
  for (let z = MAX_Z; z >= MIN_Z; z--) {
    const [x0, y0, x1, y1] = tileRange(b, z);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= MAX_FOOTPRINT_TILES) return z;
  }
  return null;
}

/** Ringe einer Kachel in Kachel-Einheiten der Stufe z (Bruchteile), je Gebäude ein Pfad aus allen Ringen */
type TilePaths = { x: number; y: number }[][][];

const tileCache = new Map<string, Promise<TilePaths>>();

function loadTile(z: number, tx: number, ty: number): Promise<TilePaths> {
  const key = `${z}/${tx}/${ty}`;
  let job = tileCache.get(key);
  if (!job) {
    job = (async () => {
      const res = await fetch(`https://api.mapbox.com/v4/mapbox.mapbox-streets-v8/${z}/${tx}/${ty}.vector.pbf?access_token=${MAPBOX_TOKEN}`);
      if (!res.ok) return [];
      const layer = new VectorTile(new Pbf(new Uint8Array(await res.arrayBuffer()))).layers.building;
      const out: TilePaths = [];
      if (!layer) return out;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (f.type !== 3 || f.properties.underground === 'true') continue;
        const ext = f.extent;
        out.push(f.loadGeometry().map((ring) => ring.map((p) => ({ x: tx + p.x / ext, y: ty + p.y / ext }))));
      }
      return out;
    })().catch(() => {
      tileCache.delete(key); // Fehlversuch nicht behalten
      return [] as TilePaths;
    });
    tileCache.set(key, job);
    if (tileCache.size > 400) tileCache.delete(tileCache.keys().next().value as string);
  }
  return job;
}

/**
 * Zeichnet die Gebäudeumrisse der Bounds auf die Außenkarte (`canvas` deckt genau `bounds` ab, Mercator, Norden oben)
 * und gibt sie zurück. Weiß mit Haarlinie wie die Gebäude im 2D-Plan des Standort-Tools. Ohne Token oder bei
 * Ladefehlern bleibt die Karte, wie sie ist.
 */
/** pal: Kartenfarben des Farbmodus (dunkel: MAP_PALETTE_DARK) */
export async function drawSurroundFootprints(canvas: HTMLCanvasElement, bounds: Bounds, pal: MapPalette = MAP_PALETTE): Promise<HTMLCanvasElement> {
  const z = MAPBOX_TOKEN ? footprintTileZoom(bounds) : null;
  const ctx = z === null ? null : canvas.getContext('2d');
  if (z === null || !ctx) return canvas;
  const [tx0, ty0, tx1, ty1] = tileRange(bounds, z);
  const jobs: Promise<TilePaths>[] = [];
  for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) jobs.push(loadTile(z, tx, ty));
  const tiles = await Promise.all(jobs);

  const x0 = lonToX(bounds[0], z);
  const y0 = latToY(bounds[3], z);
  const sx = canvas.width / (lonToX(bounds[2], z) - x0);
  const sy = canvas.height / (latToY(bounds[1], z) - y0);
  // ein Pfad je Gebäude: Gebäude über Kachelgrenzen liegen (beschnitten, mit Überlappung) in beiden Kacheln – in einem
  // gemeinsamen Pfad würde die Gerade-Ungerade-Füllung, die die Innenhöfe freihält, auch die Überlappung aussparen
  const paths: Path2D[] = [];
  for (const tile of tiles) {
    for (const rings of tile) {
      const path = new Path2D();
      for (const ring of rings) {
        ring.forEach((p, i) => (i ? path.lineTo((p.x - x0) * sx, (p.y - y0) * sy) : path.moveTo((p.x - x0) * sx, (p.y - y0) * sy)));
        path.closePath();
      }
      paths.push(path);
    }
  }
  // erst alle Linien, dann alle Flächen: die Fläche der Nachbarkachel überdeckt die Schnittkante an der Kachelgrenze.
  // Die Fläche deckt auch die innere Hälfte der eigenen Linie → Linie in doppelter Breite.
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = pal.buildingLine;
  ctx.lineWidth = 3;
  for (const path of paths) ctx.stroke(path);
  ctx.fillStyle = pal.building;
  for (const path of paths) ctx.fill(path, 'evenodd');
  ctx.restore();
  return canvas;
}
