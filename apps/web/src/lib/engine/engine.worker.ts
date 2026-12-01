// Baukörper-Engine im Browser (Web Worker) für die sofortige Vorschau. Der Server rechnet parallel das verbindliche
// Ergebnis. Nur @plotra/engine – der Grundrissgenerator (@plotra/floorplan) gelangt nie in den Browser.
import * as engine from '@plotra/engine';

type Req = { id: number; name: 'generateOnParcel' | 'regenerateBuilding' | 'adoptFloorplan' | 'planDeferredGarage'; payload: unknown };

self.onmessage = (e: MessageEvent<Req | { warmup: true }>) => {
  const m = e.data;
  if ('warmup' in m) return;
  const t0 = performance.now();
  try {
    const fn = (engine as unknown as Record<string, (r: unknown) => unknown>)[m.name];
    const result = fn(m.payload);
    (self as unknown as Worker).postMessage({ id: m.id, ok: true, result, ms: performance.now() - t0 });
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
