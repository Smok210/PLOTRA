// Amtliches Luftbild (DOP) als Bodentextur: die API holt das Bild beim Landesdienst für genau das Mercator-Rechteck der
// Projektgrenzen (bzw. der Umgebung) und legt es unter /api/files ab – gleiche Ausrichtung wie composeGroundTexture.
import { projectApi } from '../api/endpoints';
import { API_BASE } from '../api/http';

export interface OrthoTexture {
  canvas: HTMLCanvasElement;
  service: { id: string; label: string; attribution: string; license: string; resolutionM: number };
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** Luftbild des Projekts als Canvas; null ohne Dienst, offline oder bei Fehlern (dann bleibt das Mapbox-Satellitenbild) */
export async function loadOrthoTexture(projectId: string, scope: 'site' | 'surround'): Promise<OrthoTexture | null> {
  try {
    const meta = await projectApi.orthoImage(projectId, scope);
    if (!meta?.url) return null;
    const src = /^https?:/.test(API_BASE) ? new URL(meta.url, API_BASE).href : meta.url;
    const img = await loadImage(src);
    if (!img) return null;
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d')?.drawImage(img, 0, 0);
    return { canvas, service: meta.service as OrthoTexture['service'] };
  } catch {
    return null;
  }
}
