// Rasterise PDF pages to PNG (/file-upload/upload returns one image URL per PDF page).
import { createCanvas } from '@napi-rs/canvas';

const MAX_PAGES = 50;
const MAX_SIDE = 4096;

export async function renderPdfPages(data: Buffer): Promise<Buffer[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false, verbosity: 0 }).promise;
  const out: Buffer[] = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES); n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = MAX_SIDE / Math.max(base.width, base.height);
      const vp = page.getViewport({ scale });
      const canvas = createCanvas(Math.max(1, Math.round(vp.width)), Math.max(1, Math.round(vp.height)));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: vp }).promise;
      out.push(canvas.toBuffer('image/png'));
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  return out;
}

/**
 * Ausschnitt einer Seite als PNG (PDF-Punkte ab oben links), längste Seite höchstens `maxSide` Bildpunkte – für das Teilblatt
 * einer Collage als Plangrundlage, schärfer als ein Zuschnitt des ganzen Seitenbilds.
 */
export async function renderPdfCrop(data: Buffer, pageNo: number, crop: { x: number; y: number; w: number; h: number }, maxSide = MAX_SIDE): Promise<Buffer | null> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false, verbosity: 0 }).promise;
  try {
    if (pageNo < 1 || pageNo > doc.numPages) return null;
    const page = await doc.getPage(pageNo);
    const base = page.getViewport({ scale: 1 });
    const x = Math.max(0, Math.min(crop.x, base.width));
    const y = Math.max(0, Math.min(crop.y, base.height));
    const w = Math.min(crop.w, base.width - x);
    const h = Math.min(crop.h, base.height - y);
    if (w < 1 || h < 1) return null;
    const scale = maxSide / Math.max(w, h);
    const canvas = createCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: page.getViewport({ scale, offsetX: -x * scale, offsetY: -y * scale }) }).promise;
    page.cleanup();
    return canvas.toBuffer('image/png');
  } finally {
    await doc.destroy();
  }
}
