// Geländemodellierung (04.12.2026, nach Hektars „Terrain Modification Tool“): Ein gezeichnetes Vieleck wird zur ebenen
// Fläche auf einer wählbaren Höhe, ringsum läuft eine Böschung mit fester Neigung (1 : n) aus, bis sie das Bestandsgelände
// trifft. Das Ergebnis ist eine neue Höhenfunktion über der alten – Boden, Höhenlinien, Gebäude, Bäume und alle
// aufgelegten Flächen folgen ihr ohne eigene Logik. Dazu die Massenbilanz (Abtrag/Auftrag) gegen das Bestandsgelände.
//
// Höhe an (x, y) mit Abstand d ≥ 0 vom Vieleck (innen d = 0), Plateauhöhe z und Böschung 1 : n:
//   Abtrag und Auftrag: h' = clamp(h, z − d/n, z + d/n)
//   nur Abtrag:         h' = min(h, z + d/n)
//   nur Auftrag:        h' = max(h, z − d/n)
// Mehrere Flächen wirken nacheinander in Zeichenreihenfolge (die spätere gewinnt, wo sie sich überdecken).
import type { HeightFn } from './relief';
import type { Point2 } from '../types';

export type TerrainModMode = 'cutfill' | 'cut' | 'fill';

export interface TerrainMod {
  /** Vieleck in Szenenkoordinaten (m) */
  polygon: Point2[];
  /** Plateauhöhe relativ zum Bezugspunkt der Szene (wie die Höhenfunktion) */
  z: number;
  /** Böschungsneigung 1 : n (n m waagrecht je 1 m Höhe), > 0 */
  slope: number;
  mode: TerrainModMode;
}

/** Vorgaben für neue Flächen: Böschung 1 : 1,5 (übliche Erdböschung), Abtrag und Auftrag */
export const TERRAIN_MOD_DEFAULTS = { slope: 1.5, mode: 'cutfill' as TerrainModMode };

/** größter Höhenunterschied, den eine Böschung überbrücken muss – begrenzt den Einflussbereich (m) */
const MAX_RISE = 60;

interface Prepared extends TerrainMod {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  reach: number;
}

function prepare(m: TerrainMod): Prepared | null {
  if (m.polygon.length < 3 || !Number.isFinite(m.z)) return null;
  const slope = Math.max(0.05, m.slope || TERRAIN_MOD_DEFAULTS.slope);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of m.polygon) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  return { ...m, slope, minX, minY, maxX, maxY, reach: MAX_RISE * slope };
}

/** Abstand von (x, y) zum Vieleck, 0 innen */
export function polygonDistance(poly: Point2[], x: number, y: number): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j];
    const b = poly[i];
    if (b.y > y !== a.y > y && x < ((a.x - b.x) * (y - b.y)) / (a.y - b.y) + b.x) inside = !inside;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L2 = dx * dx + dy * dy;
    const t = L2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L2)) : 0;
    const d = Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy));
    if (d < best) best = d;
  }
  return inside ? 0 : best;
}

function applyOne(m: Prepared, h: number, x: number, y: number): number {
  if (x < m.minX - m.reach || x > m.maxX + m.reach || y < m.minY - m.reach || y > m.maxY + m.reach) return h;
  const band = polygonDistance(m.polygon, x, y) / m.slope;
  if (band > MAX_RISE) return h;
  const lo = m.z - band;
  const hi = m.z + band;
  if (m.mode === 'cut') return Math.min(h, hi);
  if (m.mode === 'fill') return Math.max(h, lo);
  return Math.min(hi, Math.max(lo, h));
}

/** Höhenfunktion mit Geländemodellierung (ohne Flächen: die Ausgangsfunktion selbst) */
export function applyTerrainMods(base: HeightFn, mods: TerrainMod[]): HeightFn {
  const ps = mods.map(prepare).filter((m): m is Prepared => !!m);
  if (!ps.length) return base;
  return (x, y) => {
    let h = base(x, y);
    for (const m of ps) h = applyOne(m, h, x, y);
    return h;
  };
}

/** Einflussbereich einer Fläche (Vieleck + auslaufende Böschung) gegen ein Gelände, grob: Vieleck + slope·Höhenunterschied */
export function modBounds(m: TerrainMod, rise: number): { minX: number; minY: number; maxX: number; maxY: number } {
  const p = prepare(m);
  if (!p) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  const r = Math.min(p.reach, Math.max(1, rise) * p.slope) + 1;
  return { minX: p.minX - r, minY: p.minY - r, maxX: p.maxX + r, maxY: p.maxY + r };
}

export interface MassBalance {
  /** Abtrag m³ (positiv) */
  cut: number;
  /** Auftrag m³ */
  fill: number;
  /** Auftrag − Abtrag (positiv: Boden muss angeliefert werden) */
  net: number;
  /** Fläche des Plateaus m² */
  area: number;
  /** bearbeitete Fläche inkl. Böschung m² */
  footprint: number;
}

/**
 * Massenbilanz einer Fläche: Differenz der Höhenfunktion mit und ohne diese Fläche, auf einem Raster (`cell` m) über ihrem
 * Einflussbereich aufsummiert. `before` ist das Gelände unter dieser Fläche (Bestand bzw. nach den früher gezeichneten).
 */
export function massBalance(before: HeightFn, m: TerrainMod, cell = 1): MassBalance {
  const p = prepare(m);
  if (!p) return { cut: 0, fill: 0, net: 0, area: 0, footprint: 0 };
  // Höhenunterschied am Vieleck abschätzen, um den Einflussbereich klein zu halten
  let rise = 0;
  const n = p.polygon.length;
  for (let i = 0; i < n; i++) {
    const a = p.polygon[i];
    const b = p.polygon[(i + 1) % n];
    for (let k = 0; k < 8; k++) {
      const t = k / 8;
      rise = Math.max(rise, Math.abs(before(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t) - p.z));
    }
  }
  const bb = modBounds(p, rise * 1.5 + 2);
  const after = applyTerrainMods(before, [p]);
  let cut = 0;
  let fill = 0;
  let touched = 0;
  const a = cell * cell;
  for (let y = bb.minY + cell / 2; y < bb.maxY; y += cell)
    for (let x = bb.minX + cell / 2; x < bb.maxX; x += cell) {
      const d = after(x, y) - before(x, y);
      if (d > 1e-4) fill += d * a;
      else if (d < -1e-4) cut -= d * a;
      else continue;
      touched += a;
    }
  let area = 0;
  for (let i = 0; i < n; i++) {
    const q = p.polygon[i];
    const r = p.polygon[(i + 1) % n];
    area += q.x * r.y - r.x * q.y;
  }
  return { cut, fill, net: fill - cut, area: Math.abs(area) / 2, footprint: touched };
}

/** mittlere Geländehöhe in einem Vieleck (Vorgabe der Plateauhöhe: Abtrag ≈ Auftrag auf ebener Fläche) */
export function meanHeightIn(h: HeightFn, poly: Point2[], cell = 2): number {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of poly) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  let s = 0;
  let k = 0;
  for (let y = minY + cell / 2; y < maxY; y += cell)
    for (let x = minX + cell / 2; x < maxX; x += cell)
      if (polygonDistance(poly, x, y) === 0) {
        s += h(x, y);
        k++;
      }
  if (!k) for (const p of poly) (s += h(p.x, p.y)), k++;
  return s / k;
}
