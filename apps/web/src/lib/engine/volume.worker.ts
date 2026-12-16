// Parkdecks im Hintergrund (16.12.2026): der Garagenlöser braucht für ein Parkhaus 2–6 s je Umriss (volumeRooms.ts); die Grundrisse
// der übrigen Nutzungen mit einem Baukörper rechnet der Hauptthread selbst (Millisekunden).
import { volumeLayout } from '@plotra/engine/volumeRooms';

interface Job { key: string; poly: { x: number; y: number }[]; kind: string; floor: number; floors: number }

self.onmessage = (e: MessageEvent<Job>) => {
  const { key, poly, kind, floor, floors } = e.data;
  try {
    const value = volumeLayout(poly, kind as never, floor, floors);
    (self as unknown as Worker).postMessage({ key, value });
  } catch (err) {
    (self as unknown as Worker).postMessage({ key, value: null, error: String((err as Error)?.message ?? err) });
  }
};
