// Client für den Engine-Worker: ein Worker, Aufrufe nacheinander; eine neue Vorschau verdrängt die wartende alte.
import type { ComputeResult } from '../types';

type Name = 'generateOnParcel' | 'regenerateBuilding' | 'adoptFloorplan' | 'planDeferredGarage';
let worker: Worker | null = null;
let failed = false;
let seq = 0;
const pending = new Map<number, { resolve: (r: ComputeResult | null) => void }>();

function get(): Worker | null {
  if (failed || typeof Worker === 'undefined') return null;
  if (!worker) {
    try {
      worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'plotra-engine-preview' });
      worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: ComputeResult; error?: string; ms?: number }>) => {
        const p = pending.get(e.data.id);
        if (!p) return;
        pending.delete(e.data.id);
        p.resolve(e.data.ok ? (e.data.result ?? null) : null);
      };
      worker.onerror = () => {
        failed = true;
        for (const p of pending.values()) p.resolve(null);
        pending.clear();
      };
    } catch {
      failed = true;
      return null;
    }
  }
  return worker;
}

/** Engine-Modul im Hintergrund laden, damit die erste Vorschau nicht wartet */
export function warmupLocalEngine() {
  get()?.postMessage({ warmup: true });
}

/** Vorschau im Browser; null bei Fehler oder wenn kein Worker verfügbar ist (dann nur Server). */
export function previewCompute(name: Name, payload: unknown): Promise<ComputeResult | null> {
  const w = get();
  if (!w) return Promise.resolve(null);
  const id = ++seq;
  return new Promise((resolve) => {
    pending.set(id, { resolve });
    w.postMessage({ id, name, payload: JSON.parse(JSON.stringify(payload)) });
  });
}
