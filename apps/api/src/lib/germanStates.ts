// Bundesländer am Standort (Eignungsprofil Stufe 4, Dok. 60): welche Landesdienste (Denkmal, Störfall, Bergbau) zuständig sind.
// Grundlage: BKG Verwaltungsgebiete 1 : 1 000 000 (VG1000, Ebene Länder, Stand 2026), Landfläche mit Struktur (gf 4), vereinfacht
// (Douglas-Peucker 0,001° ≈ 70–110 m), Koordinaten × 10⁴ als ganze Zahlen (germanStates.json, ≈ 310 kB).
// Quellenvermerk: © BKG (2026) dl-de/by-2-0, Datenquellen: https://sgx.geodatenzentrum.de/web_public/gdz/datenquellen/datenquellen_vg_nuts.pdf
//
// Die Grenze ist durch Maßstab und Vereinfachung einige hundert Meter ungenau. Deshalb gibt `statesNear` alle Länder zurück, deren
// Fläche den Punkt enthält oder näher als ein Puffer liegt: Eine „kein Treffer“-Aussage eines Landesdienstes gilt nur, wenn alle
// Länder in diesem Umkreis einen Dienst haben (sonst könnte der Ort im Nachbarland liegen).
import data from './germanStates.json' with { type: 'json' };
import type { LonLat } from './geo.js';

export type StateCode = 'SH' | 'HH' | 'NI' | 'HB' | 'NW' | 'HE' | 'RP' | 'BW' | 'BY' | 'SL' | 'BE' | 'BB' | 'MV' | 'SN' | 'ST' | 'TH';
export const STATE_NAMES: Record<StateCode, string> = {
  SH: 'Schleswig-Holstein', HH: 'Hamburg', NI: 'Niedersachsen', HB: 'Bremen', NW: 'Nordrhein-Westfalen', HE: 'Hessen', RP: 'Rheinland-Pfalz',
  BW: 'Baden-Württemberg', BY: 'Bayern', SL: 'Saarland', BE: 'Berlin', BB: 'Brandenburg', MV: 'Mecklenburg-Vorpommern', SN: 'Sachsen',
  ST: 'Sachsen-Anhalt', TH: 'Thüringen',
};
export const STATES_ATTRIBUTION = '© BKG (2026) dl-de/by-2-0 (VG1000)';

/** Unschärfe der vereinfachten Grenze (m): näher als das gilt ein Nachbarland als möglich */
export const STATE_BORDER_BUFFER_M = 1000;

interface Poly {
  rings: Float64Array[];
  bbox: [number, number, number, number];
}

let cache: Map<StateCode, Poly[]> | null = null;
function polys(): Map<StateCode, Poly[]> {
  if (cache) return cache;
  cache = new Map();
  for (const [code, list] of Object.entries(data as Record<string, number[][][]>)) {
    cache.set(code as StateCode, list.map((rings) => {
      const rs = rings.map((r) => Float64Array.from(r, (v) => v / 1e4));
      const o = rs[0]!;
      const bbox: Poly['bbox'] = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i < o.length; i += 2) {
        bbox[0] = Math.min(bbox[0], o[i]!); bbox[2] = Math.max(bbox[2], o[i]!);
        bbox[1] = Math.min(bbox[1], o[i + 1]!); bbox[3] = Math.max(bbox[3], o[i + 1]!);
      }
      return { rings: rs, bbox };
    }));
  }
  return cache;
}

function inRing(x: number, y: number, r: Float64Array): boolean {
  let inside = false;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r[2 * i]!, yi = r[2 * i + 1]!, xj = r[2 * j]!, yj = r[2 * j + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const inPoly = (x: number, y: number, p: Poly) => inRing(x, y, p.rings[0]!) && !p.rings.slice(1).some((h) => inRing(x, y, h));

/** kleinster Abstand (m) des Punkts zum Rand des Polygons (lokal gleichabstandstreu um den Punkt) */
function edgeDistM(p: LonLat, poly: Poly): number {
  const kx = 111_320 * Math.cos((p[1] * Math.PI) / 180);
  const ky = 110_574;
  let best = Infinity;
  for (const r of poly.rings) {
    const n = r.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ax = (r[2 * j]! - p[0]) * kx, ay = (r[2 * j + 1]! - p[1]) * ky;
      const bx = (r[2 * i]! - p[0]) * kx, by = (r[2 * i + 1]! - p[1]) * ky;
      const dx = bx - ax, dy = by - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

/** Land, dessen (vereinfachte) Fläche den Punkt enthält; null außerhalb Deutschlands bzw. in einer Lücke der Vereinfachung */
export function stateAt(p: LonLat): StateCode | null {
  for (const [code, list] of polys()) {
    if (list.some((poly) => p[0] >= poly.bbox[0] && p[0] <= poly.bbox[2] && p[1] >= poly.bbox[1] && p[1] <= poly.bbox[3] && inPoly(p[0], p[1], poly))) return code;
  }
  return null;
}

/**
 * Land am Punkt und alle Länder, deren Fläche näher als `bufferM` liegt (Ausland zählt nicht). `state` ist das Land, das den Punkt
 * enthält (bzw. das nächste innerhalb des Puffers), `near` alle möglichen Länder einschließlich `state`.
 */
export function statesNear(p: LonLat, bufferM: number = STATE_BORDER_BUFFER_M): { state: StateCode | null; near: StateCode[] } {
  const dDeg = bufferM / 70_000 + 0.01;
  const hits: { code: StateCode; d: number }[] = [];
  for (const [code, list] of polys()) {
    let d = Infinity;
    for (const poly of list) {
      if (p[0] < poly.bbox[0] - dDeg || p[0] > poly.bbox[2] + dDeg || p[1] < poly.bbox[1] - dDeg || p[1] > poly.bbox[3] + dDeg) continue;
      d = Math.min(d, inPoly(p[0], p[1], poly) ? 0 : edgeDistM(p, poly));
      if (d === 0) break;
    }
    if (d <= bufferM) hits.push({ code, d });
  }
  hits.sort((a, b) => a.d - b.d);
  return { state: hits[0]?.code ?? null, near: hits.map((h) => h.code) };
}
