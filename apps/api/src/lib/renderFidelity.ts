/**
 * Treueprüfung der KI-Renderings (Dok. 64 §4): Wie viele Kanten der Linienzeichnung aus dem 3D-Modell (Gebäudeumrisse,
 * Geschoss-, Fenster- und Dachkanten; dunkel auf weiß, gleiche Kamera) findet sich im Ergebnisbild wieder?
 *
 * Verfahren: beide Bilder auf höchstens 512 px Kantenlänge, Ergebnis in Graustufen, Sobel-Gradient, die stärksten 12 % als Kanten,
 * um 2 px erweitert; Wert = Anteil der Linienpixel, die auf eine Ergebnis-Kante treffen (0–1). Erfundene Geschosse, verschobene
 * oder fehlende Baukörper senken den Wert; neue Details auf Flächen (Texturen, Bäume) kaum, weil nur die Linien zählen.
 */
import { createCanvas, loadImage } from '@napi-rs/canvas';

const MAX = 512;

function gray(data: Uint8ClampedArray, n: number): Float32Array {
  const g = new Float32Array(n);
  for (let i = 0; i < n; i++) g[i] = 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
  return g;
}

async function pixels(buf: Buffer, w: number, h: number): Promise<Uint8ClampedArray> {
  const img = await loadImage(buf);
  const c = createCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}

/** Linientreue 0–1 (null, wenn die Linienzeichnung keine Linien enthält oder ein Bild nicht lesbar ist) */
export async function edgeFidelity(result: Buffer, lineDrawing: Buffer): Promise<number | null> {
  try {
    const ref = await loadImage(lineDrawing);
    const scale = Math.min(1, MAX / Math.max(ref.width, ref.height));
    const w = Math.max(8, Math.round(ref.width * scale));
    const h = Math.max(8, Math.round(ref.height * scale));
    const n = w * h;
    const lines = gray(await pixels(lineDrawing, w, h), n);
    const res = gray(await pixels(result, w, h), n);

    // Sobel-Betrag des Ergebnisses
    const mag = new Float32Array(n);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const gx = -res[i - w - 1]! - 2 * res[i - 1]! - res[i + w - 1]! + res[i - w + 1]! + 2 * res[i + 1]! + res[i + w + 1]!;
        const gy = -res[i - w - 1]! - 2 * res[i - w]! - res[i - w + 1]! + res[i + w - 1]! + 2 * res[i + w]! + res[i + w + 1]!;
        mag[i] = Math.hypot(gx, gy);
      }
    }
    const sorted = Float32Array.from(mag).sort();
    const thr = Math.max(20, sorted[Math.floor(n * 0.88)]!);
    // Kanten um 2 px erweitern (Kamera-, Antialiasing- und Modell-Toleranz)
    const edge = new Uint8Array(n);
    const R = 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (mag[y * w + x]! < thr) continue;
        for (let dy = -R; dy <= R; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -R; dx <= R; dx++) {
            const xx = x + dx;
            if (xx >= 0 && xx < w) edge[yy * w + xx] = 1;
          }
        }
      }
    }
    let total = 0;
    let hit = 0;
    for (let i = 0; i < n; i++) {
      if (lines[i]! >= 128) continue;
      total++;
      if (edge[i]) hit++;
    }
    if (total < 50) return null;
    return Math.round((hit / total) * 1000) / 1000;
  } catch {
    return null;
  }
}
