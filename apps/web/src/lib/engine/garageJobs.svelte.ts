// Tiefgaragen außerhalb des Hauptthreads (Nutzer 11.12.2026: „Alles laggt extrem“ – Statistik, 3D und Grundrisse warteten bis zu 18 s
// auf die Garagenplanung). Fehlt ein Garagenergebnis im Merkspeicher der Engine, rechnet es ein Worker; bis dahin gilt das letzte
// Ergebnis dieser Garage (bzw. eine leere Garage) als Platzhalter. Ist es fertig, liegt es im Merkspeicher der Engine, und `garageTick`
// lässt alles neu rechnen, was die Garage gelesen hat (Statistik, 3D-Untergeschoss, UG-/EG-Grundrisse). Ohne Worker rechnet die Engine
// wie bisher selbst.
import { emptyGarageRooms, primeGarageRooms, setGarageRoomsMiss, type GarageRooms } from '@plotra/engine/basement';

let tick = $state(0);
/** im Aufrufer lesen: macht Ableitungen, die Garagen lesen, vom Eintreffen eines Ergebnisses abhängig */
export const garageTick = (): number => tick;

interface Job { key: string; id: string; p: unknown; objects: unknown[] }
let worker: Worker | null = null;
let busy: Job | null = null;
/** je Garage nur der neueste Auftrag (beim Ziehen entstehen viele) */
const queue = new Map<string, Job>();
const done = new Set<string>();
const lastById = new Map<string, GarageRooms>();
let installed = false;

function next() {
  if (busy || !worker) return;
  const first = queue.entries().next();
  if (first.done) {
    syncPending();
    const ws = idleWaiters;
    idleWaiters = [];
    ws.forEach((f) => f());
    return;
  }
  const [id, job] = first.value;
  queue.delete(id);
  busy = job;
  syncPending();
  worker.postMessage(job);
}

const plain = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Garagen, die im Hintergrund rechnen oder warten */
export const garagesRunning = (): number => (busy ? 1 : 0) + queue.size;
/** dasselbe reaktiv (Hinweis „Tiefgarage wird geplant …“) */
let pendingN = $state(0);
export const garagesPending = (): number => pendingN;
const syncPending = () => { pendingN = (busy ? 1 : 0) + queue.size; };

let idleWaiters: (() => void)[] = [];
/** wartet, bis keine Garage mehr im Hintergrund rechnet (höchstens `maxMs`) – vor dem Speichern der Kennzahlen */
export function garagesIdle(maxMs = 60_000): Promise<void> {
  if (!busy && !queue.size) return Promise.resolve();
  return new Promise((res) => {
    const t = setTimeout(res, maxMs);
    idleWaiters.push(() => { clearTimeout(t); res(); });
  });
}

export function installGarageWorker(): void {
  if (installed || typeof Worker === 'undefined') return;
  try {
    worker = new Worker(new URL('./garage.worker.ts', import.meta.url), { type: 'module', name: 'plotra-garage' });
  } catch {
    worker = null;
    return;
  }
  installed = true;
  worker.onmessage = (e: MessageEvent<{ key: string; id: string; value?: GarageRooms; error?: string }>) => {
    const { key, id, value, error } = e.data;
    busy = null;
    if (value) {
      primeGarageRooms(key, value);
      lastById.set(id, value);
    } else {
      done.add(key);
      console.warn('Tiefgarage im Hintergrund nicht berechnet:', error);
    }
    tick++;
    next();
  };
  worker.onerror = (e) => {
    // Worker unbrauchbar: die Engine rechnet wieder selbst
    console.warn('Garagen-Worker fällt aus, Rechnung im Hauptthread', e.message);
    setGarageRoomsMiss(null);
    worker?.terminate();
    worker = null;
    busy = null;
    queue.clear();
    tick++;
    const ws = idleWaiters;
    idleWaiters = [];
    ws.forEach((f) => f());
  };
  setGarageRoomsMiss((key, p, objects) => {
    // fehlgeschlagen (Fehler im Worker): einmal im Hauptthread rechnen lassen
    if (done.has(key)) return null;
    const id = (p as { id: string }).id;
    if (busy?.key !== key && queue.get(id)?.key !== key) {
      queue.set(id, { key, id, p: plain(p), objects: plain(objects.filter((o) => o.type !== 'tree')) });
      queueMicrotask(() => { syncPending(); next(); });
    }
    return lastById.get(id) ?? emptyGarageRooms();
  });
}
