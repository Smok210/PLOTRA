// Tiefgaragen-Rechnung im Hintergrund (Nutzer 11.12.2026: „Alles laggt extrem“): die Engine plant Stellplätze und Nebenräume einer
// Garage (garageRooms, 1–10 s) hier statt im Hauptthread; das Ergebnis geht unter dem Schlüssel des Hauptthreads zurück.
import { garageRooms } from '@plotra/engine/basement';

interface Job { key: string; id: string; p: unknown; objects: unknown[] }

self.onmessage = (e: MessageEvent<Job>) => {
  const { key, id, p, objects } = e.data;
  try {
    const value = garageRooms(p as never, objects as never);
    (self as unknown as Worker).postMessage({ key, id, value });
  } catch (err) {
    (self as unknown as Worker).postMessage({ key, id, error: String((err as Error)?.message ?? err) });
  }
};
