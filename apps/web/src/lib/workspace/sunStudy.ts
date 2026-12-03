// Besonnungsstudie für den Bericht (Nutzer 03.12.2026): Schattenstände aus der aktuellen 3D-Ansicht für die vier
// Stichtage in einem festen Rhythmus, dazu Sonnenstunden und Himmelsanteil (VSC) mit einer Gesamtbewertung – zusammen
// auf einem Blatt. Hier nur die reine Rechnung (Zeitpunkte, Kennzahlen, Bewertung); die Aufnahmen macht
// lib/scene/sunStudyCapture.ts, das Blatt workspace/SunStudyBody.svelte.
import type { AnalysisResult } from '@plotra/engine/sun';
import { sunPosition, localTimeToUTC } from '../solar';
import { pointInPolygon } from '../util/geo';
import type { Point2 } from '../types';
import { intlLocale, t } from '../i18n/index.svelte';
import { formatNumber } from '../util/math';

export interface StudyDay {
  key: 'spring' | 'summer' | 'autumn' | 'winter';
  /** Monat 0–11 */
  month: number;
  day: number;
}

/** Die vier Stichtage: Tagundnachtgleichen und Sonnenwenden (Nordhalbkugel; Süden: Sommer und Winter getauscht) */
export function studyDays(lat: number): StudyDay[] {
  const north = lat >= 0;
  return [
    { key: 'spring', month: 2, day: 21 },
    { key: north ? 'summer' : 'winter', month: 5, day: 21 },
    { key: 'autumn', month: 8, day: 23 },
    { key: north ? 'winter' : 'summer', month: 11, day: 21 }
  ];
}

/** Sonnenstunden nach DIN EN 17037 und BRE: am 21. März */
export const SUN_HOURS_DAY = { month: 2, day: 21 } as const;

export interface StudySettings {
  /** Rhythmus in Stunden */
  every: number;
  /** Zeitraum in Minuten des Tages */
  from: number;
  to: number;
}
export const DEFAULT_STUDY: StudySettings = { every: 2, from: 8 * 60, to: 20 * 60 };
export const STUDY_RHYTHMS = [1, 2, 3, 4] as const;

/** Zeitpunkte von `from` bis `to` (einschließlich) im Rhythmus; höchstens 13 Spalten */
export function studyTimes(s: StudySettings): number[] {
  const step = Math.max(1, s.every) * 60;
  const from = Math.max(0, Math.min(s.from, s.to));
  const to = Math.min(24 * 60, Math.max(s.from, s.to));
  const out: number[] = [];
  for (let m = from; m <= to && out.length < 13; m += step) out.push(m);
  return out;
}

/**
 * Zellgröße der Schattenmatrix auf dem Blatt (px bei 1400 px Seitenbreite): Inhaltsbreite 1304, Kopfspalte 112, Lücke 6.
 * 03.12.2026: die Matrix hat ein eigenes Blatt (bis 700 px hoch, 4 Zeilen + Kopf); Seitenverhältnis zwischen 4:3 und 2,2:1 –
 * viele Spalten werden schmaler, wenige breiter (das Raster steht dann mittig). Die Aufnahmen nutzen dasselbe Verhältnis.
 */
export const MATRIX = { width: 1304, label: 112, gap: 6, height: 700, head: 22 } as const;
export const CELL_ASPECT = { min: 4 / 3, max: 2.2 } as const;
export function matrixCell(cols: number): { w: number; h: number; aspect: number } {
  const n = Math.max(1, cols);
  const byWidth = (MATRIX.width - MATRIX.label - MATRIX.gap * n) / n;
  const maxH = (MATRIX.height - MATRIX.head) / 4 - MATRIX.gap;
  const aspect = Math.min(CELL_ASPECT.max, Math.max(CELL_ASPECT.min, byWidth / maxH));
  const h = Math.min(maxH, byWidth / aspect);
  return { w: Math.floor(h * aspect), h: Math.floor(h), aspect };
}

/** Sonnenhöhe in Grad zur Ortszeit (Normalzeit, wie die übrige App) */
export function sunAltitude(year: number, month: number, day: number, minutes: number, lat: number, lon: number): number {
  return sunPosition(localTimeToUTC(year, month, day, minutes, lon), lat, lon).altitude;
}

/** Zeitzone der Uhrzeiten (wie localTimeToUTC): ganze Stunden aus der Länge */
export const utcOffset = (lon: number): number => Math.round(lon / 15);

export const fmtClock = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;

// ---- Kennzahlen -------------------------------------------------------------------------------------------------

/** Orientierungswerte: DIN EN 17037 (mind. 1,5 h am 21.3.), BRE 209 (Freiflächen: Hälfte ≥ 2 h am 21.3.; VSC ≥ 27 %) */
export const LIMITS = { facadeSunH: 1.5, groundSunH: 2, groundShare: 0.5, vscPct: 27 } as const;

export interface StudyFigures {
  /** Anteil der Fassadenpunkte zur Südhälfte (± 90° von Süd, BRE 209) mit ≥ 1,5 h Sonne am 21.3. */
  facadeSun: number | null;
  /** mittlere Sonnenstunden an den Fassaden zur Südhälfte */
  facadeSunMean: number | null;
  /** Anteil der Freifläche (im Grundstück, sonst im ganzen Ausschnitt) mit ≥ 2 h Sonne am 21.3. */
  groundSun: number | null;
  /** Freifläche innerhalb des Grundstücks gerechnet? */
  groundOnSite: boolean;
  /** Anteil der Fassadenpunkte mit VSC ≥ 27 % */
  facadeVsc: number | null;
  /** mittlerer VSC der Fassaden in % */
  facadeVscMean: number | null;
  /** Fassadenpunkte gesamt */
  samples: number;
}

const share = (vals: number[], min: number): number | null => (vals.length ? vals.filter((v) => v >= min - 1e-9).length / vals.length : null);
const mean = (vals: number[]): number | null => (vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null);

/** Bodenzellen der Sonnenanalyse innerhalb der Grundstücke (ohne Grundstück: alle freien Zellen) */
export function groundValues(res: AnalysisResult, sites: Point2[][]): { values: number[]; onSite: boolean } {
  const { grid, nx, ny, x0, y0, step } = res.ground;
  const polys = sites.filter((p) => p.length >= 3);
  const all: number[] = [];
  const inside: number[] = [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const v = grid[j * nx + i]!;
      if (v < 0) continue;
      all.push(v);
      if (polys.length) {
        const p = { x: x0 + (i + 0.5) * step, y: y0 + (j + 0.5) * step };
        if (polys.some((poly) => pointInPolygon(p, poly))) inside.push(v);
      }
    }
  return inside.length ? { values: inside, onSite: true } : { values: all, onSite: false };
}

export function studyFigures(sun: AnalysisResult | null, vsc: AnalysisResult | null, sites: Point2[][]): StudyFigures {
  // Sonnenstunden nur an Fassaden zur Südhälfte (y = Nord): Nordfassaden bekommen am 21.3. rechnerisch keine Sonne
  const fSun = sun?.facades.filter((f) => !f.normal || f.normal.y <= 1e-6).map((f) => f.value) ?? [];
  const fVsc = vsc?.facades.map((f) => f.value) ?? [];
  const g = sun ? groundValues(sun, sites) : { values: [], onSite: false };
  return {
    facadeSun: share(fSun, LIMITS.facadeSunH),
    facadeSunMean: mean(fSun),
    groundSun: share(g.values, LIMITS.groundSunH),
    groundOnSite: g.onSite,
    facadeVsc: share(fVsc, LIMITS.vscPct),
    facadeVscMean: mean(fVsc),
    samples: Math.max(fSun.length, fVsc.length)
  };
}

// ---- Bewertung --------------------------------------------------------------------------------------------------

export type Grade = 'good' | 'fair' | 'poor';
export interface Criterion {
  key: 'facadeSun' | 'groundSun' | 'facadeVsc';
  value: number;
  grade: Grade;
}
export interface StudyRating {
  criteria: Criterion[];
  overall: Grade | null;
}

/** Sonne an Fassaden zur Südhälfte: ab 75 % gut, ab 50 % eingeschränkt. Freifläche (BRE: Hälfte ≥ 2 h) und Himmelsanteil
 *  (alle Fassaden, auch verdichtete Lagen): ab 50 % gut, ab 25 % eingeschränkt. */
function gradeOf(key: Criterion['key'], v: number): Grade {
  const [good, fair] = key === 'facadeSun' ? [0.75, 0.5] : [0.5, 0.25];
  return v >= good - 1e-9 ? 'good' : v >= fair - 1e-9 ? 'fair' : 'poor';
}
const POINTS: Record<Grade, number> = { good: 2, fair: 1, poor: 0 };

/** Gesamtbewertung: Mittel der Einzelnoten (gut 2, eingeschränkt 1, kritisch 0); ein kritisches Kriterium deckelt auf „eingeschränkt“ */
export function rateStudy(f: StudyFigures): StudyRating {
  const criteria: Criterion[] = [];
  for (const key of ['facadeSun', 'groundSun', 'facadeVsc'] as const) {
    const v = f[key];
    if (v !== null) criteria.push({ key, value: v, grade: gradeOf(key, v) });
  }
  if (!criteria.length) return { criteria, overall: null };
  const avg = criteria.reduce((k, c) => k + POINTS[c.grade], 0) / criteria.length;
  let overall: Grade = avg >= 1.5 ? 'good' : avg >= 0.75 ? 'fair' : 'poor';
  if (overall === 'good' && criteria.some((c) => c.grade === 'poor')) overall = 'fair';
  return { criteria, overall };
}

// ---- Texte ------------------------------------------------------------------------------------------------------

export const GRADE_LABEL: Record<Grade, string> = { good: 'Good', fair: 'Limited', poor: 'Critical' };
export const DAY_LABEL: Record<StudyDay['key'], string> = { spring: 'Spring', summer: 'Summer', autumn: 'Autumn', winter: 'Winter' };

/** Datum eines Stichtags in der Sprache der App, z. B. „21. März“ */
export const dayDate = (d: { month: number; day: number }, year: number): string =>
  new Date(year, d.month, d.day).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long' });

const pct = (v: number) => `${formatNumber(v * 100, 0)} %`;

/** Überschrift des Blatts: Gesamturteil mit der tragenden Zahl */
export function studyHeadline(r: StudyRating | null, f: StudyFigures | null): string {
  if (!r?.overall || !f) return t('Shadows, sunlight hours and sky component over the year');
  const lead = f.facadeSun !== null ? t('{pct} of the south-facing facades get at least 1.5 h of sun on 21 March', { pct: pct(f.facadeSun) }) : t('{pct} of the open space gets at least 2 h of sun on 21 March', { pct: pct(f.groundSun ?? 0) });
  const verdict = { good: t('Well sunlit'), fair: t('Sunlight limited'), poor: t('Sunlight critical') }[r.overall];
  return `${verdict}: ${lead}`;
}
