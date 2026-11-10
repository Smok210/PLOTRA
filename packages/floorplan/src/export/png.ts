/**
 * PNG export (module-contracts §4.11) – browser only: SVG → Image → OffscreenCanvas (or canvas) → PNG bytes.
 * In environments without Image/OffscreenCanvas (Node, workers without DOM) the promise rejects with a German message.
 */
import type { ExportArtifact, ExportOptions, Variant } from '@/model';
import { buildDrawModel } from './drawModel';
import { exportFilename, type ExportContext } from './filename';
import { referenceCredits, toSvgString } from './svg';

/** Maximum canvas side in px (browser limits; larger plans are scaled down). */
export const PNG_MAX_SIDE = 8192;

/** Pixel size of the PNG for a drawing model at pxPerM, clamped to PNG_MAX_SIDE (keeps the aspect ratio). */
export function pngSize(widthMm: number, heightMm: number, pxPerM: number): { w: number; h: number; pxPerM: number } {
  let ppm = pxPerM;
  const longest = (Math.max(widthMm, heightMm) / 1000) * ppm;
  if (longest > PNG_MAX_SIDE) ppm = (ppm * PNG_MAX_SIDE) / longest;
  return { w: Math.max(1, Math.round((widthMm / 1000) * ppm)), h: Math.max(1, Math.round((heightMm / 1000) * ppm)), pxPerM: ppm };
}

export async function toPng(v: Variant, o: ExportOptions & ExportContext): Promise<ExportArtifact> {
  const g = globalThis as unknown as { Image?: new () => HTMLImageElement; OffscreenCanvas?: typeof OffscreenCanvas; document?: Document; URL: typeof URL; Blob: typeof Blob };
  if (typeof g.Image !== 'function') throw new Error('PNG-Export ist nur im Browser verfügbar (kein Image-Objekt).');
  const dm = buildDrawModel(v, { frame: o.frame, includeFurniture: o.includeFurniture, includeGraphs: o.includeGraphs, includeAxisGrid: o.includeAxisGrid, labels: true });
  const margin = 1000;
  const size = pngSize(dm.bbox.x1 - dm.bbox.x0 + 2 * margin, dm.bbox.y1 - dm.bbox.y0 + 2 * margin, o.pxPerM ?? 50);
  const credits = referenceCredits(o.dataSources);
  const svg = toSvgString(dm, { pxPerM: size.pxPerM, theme: 'light', marginMm: margin, ...(credits.length ? { credits } : {}) });
  const url = g.URL.createObjectURL(new g.Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new g.Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    let blob: Blob;
    if (typeof g.OffscreenCanvas === 'function') {
      const canvas = new g.OffscreenCanvas(size.w, size.h);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('PNG-Export: 2D-Kontext nicht verfügbar.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size.w, size.h);
      ctx.drawImage(img, 0, 0, size.w, size.h);
      blob = await canvas.convertToBlob({ type: 'image/png' });
    } else if (g.document) {
      const canvas = g.document.createElement('canvas');
      canvas.width = size.w;
      canvas.height = size.h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('PNG-Export: 2D-Kontext nicht verfügbar.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, size.w, size.h);
      ctx.drawImage(img, 0, 0, size.w, size.h);
      blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('PNG-Export fehlgeschlagen.'))), 'image/png'));
    } else {
      throw new Error('PNG-Export: kein Canvas verfügbar.');
    }
    const data = new Uint8Array(await blob.arrayBuffer());
    return { filename: exportFilename(v, 'png', o.isoDate ?? '', o.state), mime: 'image/png', data };
  } finally {
    g.URL.revokeObjectURL(url);
  }
}
