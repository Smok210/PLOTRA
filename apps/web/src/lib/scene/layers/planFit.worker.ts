// Einpassen hochgeladener Pläne im Hintergrund (planFit.ts): Kantenbild aus den Bildpunkten, dann die Suche – zuerst nur mit
// den Gebäudeumrissen, bei unklarem Ergebnis zusätzlich mit den Flurstücksgrenzen (nicht jeder Plan zeigt sie; fehlen sie im
// Plan, überstimmen ihre langen Linien sonst die Gebäude). Es gilt das belastbarere Ergebnis.
import { edgeRaster, fitPlan, fitTrusted, type FitResult, type Pt } from './planFit';

type Req = { id: number; rgba: Uint8ClampedArray; w: number; h: number; buildings: Pt[][]; parcels: Pt[][]; origin: Pt; k0: number; kRange?: number };

/** besser = belastbar vor unsicher, dann mehr Punkte auf Kanten */
const better = (a: FitResult | null, b: FitResult | null) => (!b ? a : !a ? b : fitTrusted(a) !== fitTrusted(b) ? (fitTrusted(a) ? a : b) : a.onEdge >= b.onEdge ? a : b);

self.onmessage = (e: MessageEvent<Req>) => {
  const m = e.data;
  const post = (msg: unknown) => (self as unknown as Worker).postMessage(msg);
  try {
    const { raster, hist } = edgeRaster(m.rgba, m.w, m.h);
    const variants = [m.buildings, ...(m.parcels.length ? [[...m.buildings, ...m.parcels]] : [])].filter((l) => l.length >= 4);
    let best: FitResult | null = null;
    for (let i = 0; i < variants.length; i++) {
      const r = fitPlan({ raster, hist, lines: variants[i], origin: m.origin, k0: m.k0, kRange: m.kRange, onProgress: (share) => post({ id: m.id, progress: (i + share) / variants.length }) });
      best = better(best, r);
      if (best && fitTrusted(best) && best.onEdge >= 0.8) break;
    }
    post({ id: m.id, ok: true, result: best });
  } catch (err) {
    post({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
