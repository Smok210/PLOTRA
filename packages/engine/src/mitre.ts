/**
 * Übergangsfeld am Gelenk (Dok. 68 §5.2, Stufe 3): Ein gerader Abschnitt, der an einem flachen Knick stumpf an den Nachbarn
 * stößt, wird rechteckig geplant (Grundrissgenerator und Teilung rechnen rechtwinklig) und danach auf den letzten Metern
 * geschert, sodass die Fuge genau auf der Winkelhalbierenden liegt. Linien längs und quer zur Achse bleiben gerade, die Räume
 * am Gelenk werden Trapeze, die Fläche bleibt gleich (SD v3: die Schräge nehmen die Räume am Übergang auf, Dok. 68 §3.2).
 *
 * Lokale Koordinaten: u längs der Achse c0→c1 (0…L), v quer (links positiv). Fuge am Ende: u = L − v·tan(end),
 * am Anfang: u = v·tan(start); `start`/`end` = halber Knickwinkel (Grad, Drehsinn positiv = links), segmentation.ts.
 */
import { add, dist, dot, mul, norm, sub, type V } from './geometry.js';

export interface Mitre {
  start?: number;
  end?: number;
}

/** Breite des Übergangsfelds: höchstens 6 m, höchstens ein Drittel des Abschnitts */
export const MITRE_TRANSITION_M = 6;

export const hasMitre = (m: Mitre | undefined): m is Mitre => !!m && (Math.abs(m.start ?? 0) > 1e-6 || Math.abs(m.end ?? 0) > 1e-6);

/** Abbildung eines Punkts des rechteckig geplanten Abschnitts auf den geschrägten (gerade Mittellinie c0→c1) */
export function mitreWarp(c0: V, c1: V, m: Mitre, opts: { spread?: boolean } = {}): (p: V) => V {
  const L = dist(c0, c1);
  const d = norm(sub(c1, c0));
  const n = { x: -d.y, y: d.x };
  // spread (Beherbergungs-Ringglied, Dok. 121 §17): Scherung über das ganze Glied verteilen – jede Zimmerbreite wird gleichmäßig mit
  // (L − y·(tan ms + tan me)) / L skaliert; mit 4,6-m-Übergängen schrumpften die Endzimmer an der Fassade auf 2,5 m (Achteck Ø 44)
  const T = opts.spread ? Math.max(0.5, L / 2) : Math.max(0.5, Math.min(MITRE_TRANSITION_M, L / 3));
  const ts = Math.tan(((m.start ?? 0) * Math.PI) / 180);
  const te = Math.tan(((m.end ?? 0) * Math.PI) / 180);
  return (p: V): V => {
    const w = sub(p, c0);
    const u = dot(w, d);
    const v = dot(w, n);
    const rs = Math.min(1, Math.max(0, (T - u) / T));
    const re = Math.min(1, Math.max(0, (u - (L - T)) / T));
    const u2 = u + v * ts * rs - v * te * re;
    return add(c0, add(mul(d, u2), mul(n, v)));
  };
}

/** Mesh-Positionen [x, y, z, …] bzw. Linien [x, y, z, …] scheren (in place, gibt das Array zurück) */
export function warpXYZ(arr: number[], f: (p: V) => V): number[] {
  for (let i = 0; i + 2 < arr.length; i += 3) {
    const q = f({ x: arr[i], y: arr[i + 1] });
    arr[i] = q.x;
    arr[i + 1] = q.y;
  }
  return arr;
}
