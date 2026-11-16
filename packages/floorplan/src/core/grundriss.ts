/**
 * Grundrissmaße der Nutzervorgaben 16.11.2026, gemeinsam für den Generator (gen/unit/zones.ts: Zonen-Suche) und die
 * Prüfregeln (rules/checks/grundriss.ts: EV-DIELE-MAX, EV-AUFENTHALT-STREIFEN) – ein Modul ohne Abhängigkeit in
 * eine der beiden Schichten.
 */
import type { Rect } from '@/model';

/** Nutzervorgabe: Diele (mit offen angeschlossenem Flur) höchstens so groß (m² netto); auch Entwurfsflag dieleMax des Generators */
export const DIELE_MAX_M2 = 12;
/** Mindestbreite (Achsmaß, mm) jedes Teils eines Aufenthaltsraums: 1,25 m Achse ≈ 1,15–1,20 m lichte Breite */
export const STREIFEN_MIN_MM = 1250;
/** Streifenfläche (m²), ab der ein Raum als Befund gilt (Rasterrundung, Wandversätze darunter zählen nicht) */
export const STREIFEN_MIN_AREA_M2 = 0.25;
/** Aufenthaltsräume, für die EV-AUFENTHALT-STREIFEN gilt */
export const STREIFEN_TYPES: ReadonlySet<string> = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER', 'KUECHE']);
const CELL = 125;

/**
 * Fläche (mm²) der Teile einer Rechteckvereinigung, die kein achsparalleles Quadrat der Kantenlänge t innerhalb der Vereinigung
 * erreicht – die „Schläuche“ schmaler als t. Raster 125 mm (das Maß der Raumteilung); eine einzelne Fläche gilt nicht als
 * Schlauch, wenn sie selbst schmaler ist (dafür gilt die Mindestbreite B2-MINWIDTH).
 */
export function thinPartArea(rs: readonly Rect[], t: number = STREIFEN_MIN_MM): number {
  if (rs.length < 2) return 0;
  const x0 = Math.min(...rs.map((r) => r.x0));
  const y0 = Math.min(...rs.map((r) => r.y0));
  const nx = Math.round((Math.max(...rs.map((r) => r.x1)) - x0) / CELL);
  const ny = Math.round((Math.max(...rs.map((r) => r.y1)) - y0) / CELL);
  if (nx <= 0 || ny <= 0 || nx * ny > 40000) return 0;
  const k = Math.max(1, Math.round(t / CELL));
  const inside = new Uint8Array(nx * ny);
  for (const r of rs) {
    const a = Math.round((r.x0 - x0) / CELL), b = Math.round((r.x1 - x0) / CELL);
    const c = Math.round((r.y0 - y0) / CELL), d = Math.round((r.y1 - y0) / CELL);
    for (let j = c; j < d; j++) for (let i = a; i < b; i++) inside[j * nx + i] = 1;
  }
  // Summentabelle der Innenzellen, Differenzfeld der von einem k×k-Quadrat erreichten Zellen
  const W = nx + 1;
  const sum = new Int32Array(W * (ny + 1));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) sum[(j + 1) * W + i + 1] = inside[j * nx + i]! + sum[j * W + i + 1]! + sum[(j + 1) * W + i]! - sum[j * W + i]!;
  const diff = new Int32Array(W * (ny + 1));
  for (let j = 0; j + k <= ny; j++) for (let i = 0; i + k <= nx; i++) {
    const s = sum[(j + k) * W + i + k]! - sum[j * W + i + k]! - sum[(j + k) * W + i]! + sum[j * W + i]!;
    if (s !== k * k) continue;
    diff[j * W + i]! += 1;
    diff[j * W + i + k]! -= 1;
    diff[(j + k) * W + i]! -= 1;
    diff[(j + k) * W + i + k]! += 1;
  }
  let thin = 0;
  const acc = new Int32Array(W * (ny + 1));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = diff[j * W + i]! + (i ? acc[j * W + i - 1]! : 0) + (j ? acc[(j - 1) * W + i]! : 0) - (i && j ? acc[(j - 1) * W + i - 1]! : 0);
    acc[j * W + i] = v;
    if (inside[j * nx + i] && v <= 0) thin++;
  }
  return thin * CELL * CELL;
}

