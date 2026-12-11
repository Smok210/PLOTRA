/**
 * Video aus Einzelbildern (Dok. 117 §5.3/§5.4: Tag bis Nacht, Bauablauf) – ganz im Browser: Bilder auf eine Leinwand, weich
 * überblendet, mit MediaRecorder aufgenommen. MP4 (H.264), wo der Browser es aufnehmen kann (Safari, neuere Chrome), sonst WebM.
 */

export interface VideoOptions {
  /** Standzeit je Bild in Sekunden */
  hold?: number;
  /** Überblendung in Sekunden */
  fade?: number;
  fps?: number;
  /** längste Kante in Pixeln */
  maxSize?: number;
  onProgress?: (frac: number) => void;
}

const TYPES = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

export function videoType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  return TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

/** Zeitplan: welches Bild (und wie stark das nächste darüber) zum Zeitpunkt t */
export function frameAt(t: number, n: number, hold: number, fade: number): { i: number; next: number; mix: number } {
  const step = hold + fade;
  const k = Math.min(n - 1, Math.floor(t / step));
  const local = t - k * step;
  if (k >= n - 1 || local < hold) return { i: k, next: k, mix: 0 };
  return { i: k, next: k + 1, mix: Math.min(1, (local - hold) / fade) };
}

export function videoDuration(n: number, hold: number, fade: number): number {
  return n * hold + Math.max(0, n - 1) * fade;
}

async function loadImg(url: string): Promise<HTMLImageElement> {
  const blob = await (await fetch(url)).blob();
  const src = URL.createObjectURL(blob);
  const img = new Image();
  img.src = src;
  await img.decode();
  return img;
}

export async function framesToVideo(urls: string[], o: VideoOptions = {}): Promise<{ blob: Blob; ext: 'mp4' | 'webm' }> {
  const type = videoType();
  if (!type) throw new Error('This browser cannot record video.');
  if (!urls.length) throw new Error('No frames.');
  const hold = o.hold ?? 1.2;
  const fade = o.fade ?? 0.6;
  const fps = o.fps ?? 30;
  const imgs = await Promise.all(urls.map(loadImg));
  const scale = Math.min(1, (o.maxSize ?? 1920) / Math.max(imgs[0]!.naturalWidth, imgs[0]!.naturalHeight));
  // gerade Maße für H.264
  const w = Math.round((imgs[0]!.naturalWidth * scale) / 2) * 2;
  const h = Math.round((imgs[0]!.naturalHeight * scale) / 2) * 2;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext('2d')!;
  const draw = (t: number) => {
    const f = frameAt(t, imgs.length, hold, fade);
    g.globalAlpha = 1;
    g.drawImage(imgs[f.i]!, 0, 0, w, h);
    if (f.mix > 0) {
      g.globalAlpha = f.mix;
      g.drawImage(imgs[f.next]!, 0, 0, w, h);
      g.globalAlpha = 1;
    }
  };
  draw(0);
  const stream = canvas.captureStream(fps);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise<void>((ok) => (rec.onstop = () => ok()));
  const total = videoDuration(imgs.length, hold, fade);
  rec.start(250);
  const t0 = performance.now();
  await new Promise<void>((ok) => {
    const tick = () => {
      const t = (performance.now() - t0) / 1000;
      draw(Math.min(t, total));
      o.onProgress?.(Math.min(1, t / total));
      if (t >= total + 0.3) ok();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  rec.stop();
  await stopped;
  stream.getTracks().forEach((tr) => tr.stop());
  imgs.forEach((i) => URL.revokeObjectURL(i.src));
  return { blob: new Blob(chunks, { type: type.split(';')[0] }), ext: type.startsWith('video/mp4') ? 'mp4' : 'webm' };
}
