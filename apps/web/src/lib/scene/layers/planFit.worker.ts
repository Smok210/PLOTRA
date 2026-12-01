// Einpassen hochgeladener Pläne im Hintergrund (planFit.ts): Kantenbild aus den Bildpunkten, dann die Suche in Stufen, vom
// stärksten Vorwissen zum schwächsten; die erste belastbare Stufe gilt:
//   1. Maßstab bekannt (PDF: Blattgröße + „1:M“ im Plantext), Plan genordet (Lagepläne sind es fast immer, ±3° Gitter-Nord)
//   2. Maßstab bekannt, Drehung frei
//   3. Maßstab frei (±3-fach um die heutige Größe), Drehung frei
// Je Stufe zuerst nur mit den Gebäudeumrissen, bei unklarem Ergebnis zusätzlich mit den Flurstücksgrenzen (nicht jeder Plan
// zeigt sie; fehlen sie im Plan, überstimmen ihre langen Linien sonst die Gebäude).
import { edgeRaster, fitPlan, fitTrusted, type FitResult, type Pt } from './planFit';
import { fitVector } from './planVectorFit';

type Req = { id: number; rgba: Uint8ClampedArray; w: number; h: number; buildings: Pt[][]; parcels: Pt[][]; origin: Pt; k0: number; kRange?: number; known?: number };

/** besser = belastbar vor unsicher, dann mehr Punkte auf Kanten */
const better = (a: FitResult | null, b: FitResult | null) => (!b ? a : !a ? b : fitTrusted(a) !== fitTrusted(b) ? (fitTrusted(a) ? a : b) : a.onEdge >= b.onEdge ? a : b);

/** Vektorplan (PDF-Linien, Blatt-mm) gegen Geländelinien: planVectorFit.ts */
type VReq = { id: number; mode: 'vector'; plan: Pt[][]; ground: Pt[][]; scale?: number | null };

self.onmessage = (e: MessageEvent<Req | VReq>) => {
  const post = (msg: unknown) => (self as unknown as Worker).postMessage(msg);
  if ('mode' in e.data && e.data.mode === 'vector') {
    const v = e.data;
    try {
      const result = fitVector({ plan: v.plan, ground: v.ground, scale: v.scale, onProgress: (s) => post({ id: v.id, progress: s }) });
      post({ id: v.id, ok: true, result });
    } catch (err) {
      post({ id: v.id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  const m = e.data as Req;
  try {
    const { raster, hist } = edgeRaster(m.rgba, m.w, m.h);
    const sets = [m.buildings, ...(m.parcels.length ? [[...m.buildings, ...m.parcels]] : [])].filter((l) => l.length >= 4);
    const stages: { k0: number; kRange: number; rot0?: number; prior: boolean }[] = m.known
      ? [
          { k0: m.known, kRange: 1.02, rot0: 0, prior: true },
          { k0: m.known, kRange: 1.02, prior: false }
        ]
      : [{ k0: m.k0, kRange: m.kRange ?? 3, prior: false }];
    const runs = stages.flatMap((st) => sets.map((lines) => ({ ...st, lines })));
    let best: FitResult | null = null;
    for (let i = 0; i < runs.length; i++) {
      const s = runs[i];
      const r = fitPlan({ raster, hist, lines: s.lines, origin: m.origin, k0: s.k0, kRange: s.kRange, rot0: s.rot0, onProgress: (share) => post({ id: m.id, progress: (i + share) / runs.length }) });
      best = better(best, r);
      if (best && fitTrusted(best) && (s.prior || best.onEdge >= 0.8)) break;
    }
    post({ id: m.id, ok: true, result: best });
  } catch (err) {
    post({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
