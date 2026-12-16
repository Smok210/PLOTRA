// Parkdeck-Grundrisse außerhalb des Hauptthreads (volume.worker.ts). Fehlt ein Ergebnis, rechnet es der Worker; bis dahin liefert
// `volumeJob` undefined (der Plan zeigt das Deck ohne Einteilung), danach lässt `volumeTick` neu ableiten. Ohne Worker rechnet der
// Aufrufer selbst.
import type { OfficeLayout } from '@plotra/engine/officeRooms';

let tick = $state(0);
/** im Aufrufer lesen: Ableitungen hängen so vom Eintreffen eines Ergebnisses ab */
export const volumeTick = (): number => tick;

interface Job { key: string; poly: { x: number; y: number }[]; kind: string; floor: number; floors: number }
let worker: Worker | null = null;
let failed = false;
let busy = false;
const queue = new Map<string, Job>();
const results = new Map<string, OfficeLayout | null>();

function ensure(): Worker | null {
  if (worker || failed || typeof Worker === 'undefined') return worker;
  try {
    worker = new Worker(new URL('./volume.worker.ts', import.meta.url), { type: 'module', name: 'plotra-volume' });
  } catch {
    failed = true;
    return null;
  }
  worker.onmessage = (e: MessageEvent<{ key: string; value: OfficeLayout | null }>) => {
    results.set(e.data.key, e.data.value);
    if (results.size > 300) results.delete(results.keys().next().value!);
    busy = false;
    tick++;
    next();
  };
  worker.onerror = () => {
    failed = true;
    worker = null;
    busy = false;
    tick++;
  };
  return worker;
}
function next() {
  if (busy || !worker) return;
  const first = queue.entries().next();
  if (first.done) return;
  const [k, job] = first.value;
  queue.delete(k);
  busy = true;
  worker.postMessage(job);
}

/**
 * Ergebnis für `job` aus dem Hintergrund: das Layout (oder null, wenn der Umriss nicht passt), undefined solange es rechnet,
 * 'local', wenn kein Worker läuft (dann rechnet der Aufrufer selbst)
 */
export function volumeJob(job: Job): OfficeLayout | null | undefined | 'local' {
  if (results.has(job.key)) return results.get(job.key)!;
  const w = ensure();
  if (!w) return 'local';
  if (!queue.has(job.key)) queue.set(job.key, JSON.parse(JSON.stringify(job)) as Job);
  next();
  return undefined;
}
