// Mapbox-Raster-Kacheln (Static Tiles API) auf ein Canvas für die Kontext-Bounds komponieren → Bodentextur.
import { tileUrl } from '../util/mapbox';
import { MAPBOX_TOKEN } from '../config';

import { PAL } from '../palette.gen';
const TILE = 512; // logische Kachelgröße
const SCALE = 2; // @2x → 1024 px pro Kachel

function lonToX(lon: number, z: number) {
  return ((lon + 180) / 360) * Math.pow(2, z);
}
function latToY(lat: number, z: number) {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * Math.pow(2, z);
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/** Wählt den Zoom so, dass die Textur ≈ targetPx breit wird (max. 8192). */
export function chooseZoom(bounds: [number, number, number, number], targetPx = 2048) {
  for (let z = 19; z >= 10; z--) {
    const w = (lonToX(bounds[2], z) - lonToX(bounds[0], z)) * TILE * SCALE;
    if (w <= targetPx * 1.15) return z;
  }
  return 10;
}

export async function composeGroundTexture(
  bounds: [number, number, number, number],
  style = 'mapbox/light-v11',
  targetPx = 2048
): Promise<HTMLCanvasElement | null> {
  if (!MAPBOX_TOKEN || bounds.length !== 4) return null;
  const z = chooseZoom(bounds, targetPx);
  const x0 = lonToX(bounds[0], z);
  const x1 = lonToX(bounds[2], z);
  const y0 = latToY(bounds[3], z); // Norden oben
  const y1 = latToY(bounds[1], z);
  const px = TILE * SCALE;
  const w = Math.max(1, Math.round((x1 - x0) * px));
  const h = Math.max(1, Math.round((y1 - y0) * px));
  const canvas = document.createElement('canvas');
  // up to 8192 px (desktop GPUs support ≥ 8192² textures); satellite imagery is composed at ~0.1–0.2 m per pixel
  canvas.width = Math.min(8192, w);
  canvas.height = Math.min(8192, h);
  const sx = canvas.width / w;
  const sy = canvas.height / h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = PAL.frost50;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const jobs: Promise<void>[] = [];
  const n = Math.pow(2, z);
  for (let tx = Math.floor(x0); tx <= Math.floor(x1); tx++) {
    for (let ty = Math.floor(y0); ty <= Math.floor(y1); ty++) {
      if (ty < 0 || ty >= n) continue;
      const wrapped = ((tx % n) + n) % n;
      jobs.push(
        loadImage(tileUrl(z, wrapped, ty, style)).then((img) => {
          if (!img) return;
          const dx = (tx - x0) * px * sx;
          const dy = (ty - y0) * px * sy;
          ctx.drawImage(img, dx, dy, px * sx + 0.5, px * sy + 0.5);
        })
      );
    }
  }
  await Promise.all(jobs);
  return canvas;
}

export { lonToX, latToY };
