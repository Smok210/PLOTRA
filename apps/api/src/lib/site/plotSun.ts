// Besonnung des Baufelds (Eignungsprofil Stufe 3, Dok. 60 §4.4): mögliche Sonnenstunden auf dem Grundstück am 21.3. und am 21.12.,
// verschattet durch die Nachbargebäude. Dieselbe Rechnung wie die Fassadenwerte (environment/sun.ts, @plotra/engine/sun):
// Sonnenstand NOAA, Höhenraster 1 m, Strahlverfolgung, 10-min-Schritte, Zählung nach DIN 5034-1 (Sonne mindestens 6° über dem
// Horizont).
//
// - Messpunkte: Raster über dem Grundstück, Weite 5–8 m (je nach Fläche, höchstens ~400 Punkte; bei sehr großen Grundstücken
//   weiter), 1,5 m über Gelände (Fensterhöhe Erdgeschoss, DIN EN 17037: Bezugspunkt mindestens 1,2 m).
// - Gebäude: die Umgebungsgebäude des Projekts (wie die 3D-Szene, contextPrisms) – fehlen sie, die Gebäude der Plan-Datei mit
//   Höhe aus building:levels (Geschosse × 3 m + 1 m, ohne Angabe 3 Geschosse). Gebäude, deren Schwerpunkt auf dem Grundstück
//   liegt, zählen nicht: sie sind Bestand, der überplant wird. Die eigenen Baukörper zählen nicht – bewertet wird das Grundstück.
// - Kennwerte: mittlere Sonnenstunden je Stichtag und Anteil der Messpunkte mit mindestens SUN_MARCH_MIN_H (21.3.) bzw.
//   SUN_WINTER_MIN_H (21.12.). Orientierung DIN EN 17037: Besonnung mindestens 1,5 h an einem Tag zwischen 1.2. und 21.3.
//   (Stufe „hoch“: 4 h); der 21.12. ist der ungünstigste Tag, 2 h dort sind eine strenge, aber erreichbare Schwelle.
// Orientierend, ersetzt kein Besonnungsgutachten.
import crypto from 'node:crypto';
import { HeightField, pointInPolygon, SUN_DIN_MIN_ALTITUDE_DEG, sunDirections, sunHoursAt, type SunPrism } from '@plotra/engine/sun';
import type { Point2 } from '../geo.js';
import type { PlotSun } from './suitability.js';

/** Version der Rechnung (Cache) */
export const PLOT_SUN_REVISION = 1;
/** Höhe der Messpunkte über Gelände (m) */
export const PLOT_SUN_Z_M = 1.5;
/** Schwellen: Stunden am 21.3. bzw. 21.12. (DIN-Zählung) */
export const SUN_MARCH_MIN_H = 4;
export const SUN_WINTER_MIN_H = 2;
/** Rasterweite (m): mindestens, höchstens (bis ~400 Punkte), darüber nur bei sehr großen Grundstücken */
const SPACING_MIN = 5;
const SPACING_MAX = 8;
const TARGET_POINTS = 400;
const MAX_POINTS = 1500;
/** Umkreis um das Grundstück, aus dem Gebäude verschatten (m): 30 m hoch bei 6° Sonnenhöhe wirft ~285 m Schatten */
export const SUN_CONTEXT_MARGIN_M = 300;
const YEAR = 2026;
const STEP_MIN = 10;

export interface SunBuilding {
  polygon: Point2[];
  height: number;
}

/** Höhe eines Plan-Datei-Gebäudes aus der Geschosszahl (m) */
export function heightFromLevels(levels: number | undefined): number {
  return (levels && levels > 0 ? levels : 3) * 3 + 1;
}

function ringCentroid(r: readonly Point2[]): Point2 {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const f = r[j]!.x * r[i]!.y - r[i]!.x * r[j]!.y;
    a += f;
    cx += (r[j]!.x + r[i]!.x) * f;
    cy += (r[j]!.y + r[i]!.y) * f;
  }
  if (Math.abs(a) < 1e-9) return { x: r.reduce((s, p) => s + p.x, 0) / r.length, y: r.reduce((s, p) => s + p.y, 0) / r.length };
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** Messpunkte im Grundstück (lokale Meter) und die gewählte Rasterweite */
export function sunGrid(ring: readonly Point2[]): { pts: Point2[]; spacing: number } {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) area += ring[j]!.x * ring[i]!.y - ring[i]!.x * ring[j]!.y;
  area = Math.abs(area / 2);
  let spacing = Math.max(SPACING_MIN, Math.min(SPACING_MAX, Math.sqrt(area / TARGET_POINTS)));
  if (area / (spacing * spacing) > MAX_POINTS) spacing = Math.sqrt(area / MAX_POINTS);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of ring) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const pts: Point2[] = [];
  // Raster mittig im Rechteck ausrichten
  const nx = Math.floor((x1 - x0) / spacing);
  const ny = Math.floor((y1 - y0) / spacing);
  const sx = x0 + (x1 - x0 - nx * spacing) / 2;
  const sy = y0 + (y1 - y0 - ny * spacing) / 2;
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const p = { x: sx + i * spacing, y: sy + j * spacing };
      if (pointInPolygon(p, ring)) pts.push(p);
    }
  }
  // sehr kleines oder schmales Grundstück: wenigstens der Schwerpunkt
  if (!pts.length) pts.push(ringCentroid(ring));
  return { pts, spacing: Math.round(spacing * 10) / 10 };
}

/**
 * Besonnung des Grundstücks (Ring in lokalen Metern) gegen die Gebäude (gleiches Bezugssystem). `lat`/`lon` des Bezugspunkts für
 * den Sonnenstand. Gebäude mit Schwerpunkt auf dem Grundstück und solche außerhalb des Umkreises zählen nicht.
 */
export function computePlotSun(ring: readonly Point2[], buildings: readonly SunBuilding[], lat: number, lon: number, basis: PlotSun['basis']): PlotSun {
  const t0 = performance.now();
  const { pts: grid, spacing } = sunGrid(ring);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of ring) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const m = SUN_CONTEXT_MARGIN_M;
  const prisms: SunPrism[] = [];
  let onPlot = 0;
  for (const b of buildings) {
    if (b.polygon.length < 3 || !(b.height > 0)) continue;
    if (!b.polygon.some((p) => p.x >= x0 - m && p.x <= x1 + m && p.y >= y0 - m && p.y <= y1 + m)) continue;
    if (pointInPolygon(ringCentroid(b.polygon), ring)) {
      onPlot++;
      continue;
    }
    prisms.push({ polygon: b.polygon.map((p) => ({ x: p.x, y: p.y })), height: b.height });
  }
  // Messpunkte in einem verbleibenden Gebäude (überragender Nachbar) zählen nicht
  const pts = grid.filter((p) => !prisms.some((pr) => pointInPolygon(p, pr.polygon)));
  const use = pts.length ? pts : grid;
  const hf = new HeightField(x0 - m, y0 - m, x1 - x0 + 2 * m, y1 - y0 + 2 * m, 1, prisms);
  const maxH = Math.max(1, ...prisms.map((p) => p.height));
  const day = (month: number, d: number) => sunDirections({ year: YEAR, month, day: d, fromMinutes: 0, toMinutes: 24 * 60 - STEP_MIN, lat, lon, stepMinutes: STEP_MIN, minAltitudeDeg: SUN_DIN_MIN_ALTITUDE_DEG });
  const mar = day(2, 21);
  const dec = day(11, 21);
  const per = STEP_MIN / 60;
  const hm = use.map((p) => sunHoursAt(hf, p, PLOT_SUN_Z_M, null, mar, per, maxH));
  const hd = use.map((p) => sunHoursAt(hf, p, PLOT_SUN_Z_M, null, dec, per, maxH));
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);
  const share = (xs: number[], min: number) => xs.filter((x) => x >= min - 1e-9).length / (xs.length || 1);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return {
    revision: PLOT_SUN_REVISION,
    march: { meanHours: r2(mean(hm)), share: r3(share(hm, SUN_MARCH_MIN_H)), minHours: SUN_MARCH_MIN_H, freeHours: r2(mar.length * per) },
    winter: { meanHours: r2(mean(hd)), share: r3(share(hd, SUN_WINTER_MIN_H)), minHours: SUN_WINTER_MIN_H, freeHours: r2(dec.length * per) },
    points: use.length,
    spacing,
    buildings: prisms.length,
    onPlot,
    basis,
    ms: Math.round(performance.now() - t0),
  };
}

/** Kennung der Eingaben (Grundstück, Gebäude, Verfahren) für den Rechenspeicher */
export function plotSunKey(plotHash: string, buildings: readonly SunBuilding[], basis: string): string {
  const r = (v: number) => Math.round(v * 10);
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ rev: PLOT_SUN_REVISION, plotHash, basis, b: buildings.map((b) => [b.polygon.map((p) => [r(p.x), r(p.y)]), r(b.height)]) }))
    .digest('hex')
    .slice(0, 32);
}
