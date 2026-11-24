// Hochgeladenen Plan am Bestand einpassen: Planbild laden, Geländelinien sammeln (Umrisse der Nachbargebäude, wo es Katasterdaten
// gibt auch Flurstücksgrenzen, in einem zweiten Lauf), Suche im Worker (planFit.worker.ts), belastbares Ergebnis als ein Bearbeitungsschritt übernehmen.
import { http } from '../api/http';
import { t } from '../i18n/index.svelte';
import { notify } from '../stores/ui';
import { normalizeContextBuildings } from '../scene/contextData';
import { fitTrusted, type FitResult, type Pt } from '../scene/layers/planFit';
import { overlayCorners, overlayFromFit, overlaySize, type ImageOverlayObject } from '../scene/layers/imageOverlays';
import { localToLonLat } from '../util/geo';
import { toLocalParcels } from './parcels.svelte';
import { formatNumber } from '../util/math';
import type { Point2 } from '../types';
import type { WorkspaceStore } from './store.svelte';

/** längste Seite des Planbilds für die Suche (Bildpunkte) */
const MAX_SIDE = 1000;

async function loadPixels(url: string): Promise<{ rgba: Uint8ClampedArray; w: number; h: number }> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  await img.decode();
  const f = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * f));
  const h = Math.max(1, Math.round(img.naturalHeight * f));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return { rgba: ctx.getImageData(0, 0, w, h).data, w, h };
}

const near = (l: Point2[], c: Point2, r: number) => l.some((p) => Math.hypot(p.x - c.x, p.y - c.y) <= r);
const closed = (l: Point2[]): Pt[] => [...l, l[0]].map((p) => [p.x, p.y]);

/** Geländelinien um `c` (lokale Meter): Umrisse der sichtbaren Nachbargebäude und, wo vorhanden, Flurstücksgrenzen */
async function groundLines(ws: WorkspaceStore, c: Point2, r: number): Promise<{ buildings: Pt[][]; parcels: Pt[][] }> {
  const buildings: Pt[][] = [];
  for (const b of normalizeContextBuildings(ws.contextBuildings.entities, ws.referencePoint)) if (!b.hidden && b.polygon.length >= 3 && near(b.polygon, c, r)) buildings.push(closed(b.polygon));
  const parcels: Pt[][] = [];
  try {
    const [w, s] = localToLonLat({ x: c.x - r, y: c.y - r }, ws.referencePoint);
    const [e, n] = localToLonLat({ x: c.x + r, y: c.y + r }, ws.referencePoint);
    const fc = await http.get<{ features: any[]; provider: string | null }>('/property-search/parcels', { query: { bbox: [w, s, e, n].map((v) => v.toFixed(6)).join(',') } });
    if (fc.provider)
      for (const p of toLocalParcels(fc.features ?? [], ws.referencePoint))
        for (const poly of p.polygons)
          for (const ring of poly)
            if (ring.length >= 3 && near(ring, c, r)) parcels.push(closed(ring));
  } catch {
    // ohne Katasterdaten nur die Gebäude
  }
  return { buildings, parcels };
}

let worker: Worker | null = null;
let seq = 0;

function runWorker(msg: Record<string, unknown>, transfer: Transferable[], onProgress: (s: number) => void): Promise<FitResult | null> {
  worker ??= new Worker(new URL('../scene/layers/planFit.worker.ts', import.meta.url), { type: 'module', name: 'plotra-plan-fit' });
  const id = ++seq;
  const w = worker;
  return new Promise((resolve, reject) => {
    const on = (e: MessageEvent<{ id: number; ok?: boolean; result?: FitResult | null; error?: string; progress?: number }>) => {
      if (e.data.id !== id) return;
      if (e.data.progress !== undefined) return onProgress(e.data.progress);
      w.removeEventListener('message', on);
      if (e.data.ok) resolve(e.data.result ?? null);
      else reject(new Error(e.data.error));
    };
    w.addEventListener('message', on);
    w.postMessage({ id, ...msg }, transfer);
  });
}

export type FitOutcome = 'placed' | 'uncertain' | 'no-context' | 'failed';

class PlanFitter {
  /** Planebene, die gerade eingepasst wird */
  running = $state<string | null>(null);
  progress = $state(0);
  /** letztes Ergebnis je Planebene (für den Hinweis im Panel) */
  last = $state<Record<string, FitOutcome>>({});

  /**
   * Planebene `id` einpassen. Belastbares Ergebnis → Lage, Drehung und Größe übernehmen (ein Bearbeitungsschritt, wird wie
   * jede Verschiebung gespeichert); sonst bleibt der Plan, wo er ist. `quiet`: Meldung nur bei Erfolg (nach dem Hochladen).
   */
  async fit(ws: WorkspaceStore, id: string, opts: { quiet?: boolean } = {}): Promise<FitOutcome> {
    if (this.running) return 'failed';
    const o = ws.objects.find((x) => x.id === id) as ImageOverlayObject | undefined;
    if (!o || o.properties.isLocked) return 'failed';
    this.running = id;
    this.progress = 0;
    let outcome: FitOutcome = 'failed';
    try {
      const corners = overlayCorners(o);
      const centre = { x: (corners[0].x + corners[2].x) / 2, y: (corners[0].y + corners[2].y) / 2 };
      const { width, height } = overlaySize(o);
      // Bestand im Umkreis des Blatts; der Maßstab darf bis zum Dreifachen daneben liegen
      const r = Math.max(80, Math.min(600, Math.max(width, height) * 0.6));
      const [px, ground] = await Promise.all([loadPixels(o.properties.imageUrl), groundLines(ws, centre, r)]);
      if (ground.buildings.length < 4 && ground.parcels.length < 4) outcome = 'no-context';
      else {
        const result = await runWorker(
          { rgba: px.rgba, w: px.w, h: px.h, buildings: ground.buildings, parcels: ground.parcels, origin: [centre.x, centre.y], k0: px.w / width, kRange: 3 },
          [px.rgba.buffer],
          (s) => (this.progress = s)
        );
        if (result && fitTrusted(result)) {
          const cur = ws.objects.find((x) => x.id === id) as ImageOverlayObject | undefined;
          if (cur && !cur.properties.isLocked) {
            const placed = overlayFromFit(result, centre, px.w, px.h);
            ws.update(id, (x) => ({ ...x, ...placed }) as typeof x);
            outcome = 'placed';
            notify.success(t('Plan fitted to the existing buildings (width {w} m).', { w: formatNumber(px.w / result.k, 0) }));
          }
        } else outcome = 'uncertain';
      }
    } catch (e) {
      console.error('Plan fit failed:', e);
      outcome = 'failed';
    } finally {
      this.running = null;
      this.progress = 0;
    }
    this.last = { ...this.last, [id]: outcome };
    if (!opts.quiet && outcome === 'no-context') notify.info(t('No existing buildings around the plan to fit it to.'));
    if (!opts.quiet && outcome === 'uncertain') notify.info(t('No reliable position found. Place the plan roughly over the existing buildings and try again.'));
    if (!opts.quiet && outcome === 'failed') notify.error(t('The plan could not be fitted.'));
    return outcome;
  }
}

export const planFitter = new PlanFitter();
