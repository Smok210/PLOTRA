// Besonnung und Tageslicht (Dok. 49, Regel UMW-B5): eine Rechnung für App und Server.
// Sonnenstand nach NOAA (Spencer/Meeus-Näherung, Genauigkeit < 0,5°), Höhenraster der Prismen (Umgebungsgebäude, eigene
// Baukörper) und Ray-Marching je Probepunkt. Portiert aus apps/web/src/lib/solar.ts und apps/web/src/lib/scene/sunAnalysis.ts
// (ohne three.js); die App zeichnet das Ergebnis weiterhin selbst, der Server (apps/api/src/lib/environment/sun.ts) wertet
// je Fassadenseite und Geschoss aus.
//
// Koordinaten: lokal in Metern, Ost = +x, Nord = +y (Projekt-Koordinaten der App und des Servers), Höhe z über Gelände.
// Azimut der Sonne in Grad ab Nord im Uhrzeigersinn.

const DEG = Math.PI / 180;

export interface Pt {
  x: number;
  y: number;
}

/** Sonnenstand: Azimut in Grad (0 = Nord, im Uhrzeigersinn, 90 = Ost), Höhe über dem Horizont in Grad. */
export interface SunPosition {
  azimuth: number;
  altitude: number;
}

function dayOfYearUTC(d: Date): number {
  const start = Date.UTC(d.getUTCFullYear(), 0, 0);
  return Math.floor((d.getTime() - start) / 86400000);
}

/** Sonnenstand für einen UTC-Zeitpunkt an lat/lon (Grad). */
export function sunPosition(date: Date, lat: number, lon: number): SunPosition {
  const doy = dayOfYearUTC(date);
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const gamma = ((2 * Math.PI) / 365) * (doy - 1 + (hours - 12) / 24);

  const eqtime =
    229.18 *
    (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma) - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const timeOffset = eqtime + 4 * lon; // Minuten (UTC-basiert)
  const tst = hours * 60 + timeOffset;
  const ha = (tst / 4 - 180) * DEG;
  const latR = lat * DEG;

  const cosZen = Math.sin(latR) * Math.sin(decl) + Math.cos(latR) * Math.cos(decl) * Math.cos(ha);
  const zenith = Math.acos(Math.min(1, Math.max(-1, cosZen)));
  const altitude = 90 - zenith / DEG;

  // Azimut (Nord = 0, im Uhrzeigersinn)
  const sinZ = Math.sin(zenith) || 1e-9;
  let cosAz = (Math.sin(latR) * Math.cos(zenith) - Math.sin(decl)) / (Math.cos(latR) * sinZ);
  cosAz = Math.min(1, Math.max(-1, cosAz));
  let az = Math.acos(cosAz) / DEG; // vom Süden gemessen
  az = ha > 0 ? (az + 180) % 360 : (540 - az) % 360;

  return { azimuth: az, altitude };
}

/**
 * Lokale Sonnenzeit-Näherung: Ortszeit = UTC + lon/15 h, auf volle Stunden der Zeitzone gerundet (keine
 * Zeitzonendatenbank offline). Für die UI („15:00“) als mittlere Ortszeit des Projektstandorts.
 */
export function localTimeToUTC(year: number, month: number, day: number, minutesOfDay: number, lon: number): Date {
  const tzOffsetH = Math.round(lon / 15);
  const utcMinutes = minutesOfDay - tzOffsetH * 60;
  return new Date(Date.UTC(year, month, day, 0, utcMinutes));
}

/** Richtungsvektor zur Sonne in lokalen ENU-Koordinaten (x Ost, y Nord, z oben). */
export function sunDirectionENU(pos: SunPosition): { x: number; y: number; z: number } {
  const alt = pos.altitude * DEG;
  const az = pos.azimuth * DEG;
  return { x: Math.cos(alt) * Math.sin(az), y: Math.cos(alt) * Math.cos(az), z: Math.sin(alt) };
}

export function dayOfYear(month: number, day: number, year = new Date().getFullYear()): number {
  return Math.floor((Date.UTC(year, month, day) - Date.UTC(year, 0, 0)) / 86400000);
}

export function pointInPolygon(pt: Pt, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y || 1e-12) + a.x) inside = !inside;
  }
  return inside;
}

// ---------------------------------------------------------------------------------------------------------------------
// Höhenraster und Sichtprüfung
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Prisma (Grundriss + Traufhöhe über Gelände); `base` = Unterkante über Gelände (Überbauung, Durchfahrt; Standard 0);
 * `scenario` = eigener Baukörper (App: Fassadenproben nur an diesen).
 */
export interface SunPrism {
  polygon: Pt[];
  height: number;
  base?: number;
  scenario?: boolean;
  /**
   * Geländehöhe, auf der das Prisma steht (m, gleicher Bezug wie `terrain`; Standard 0). Höhe, Unterkante und Fassadenproben
   * zählen ab hier (Nutzer 03.12.2026: Sonnensimulation auch mit 3D-Gelände).
   */
  ground?: number;
}

/** Geländehöhe an einer Lage (m über dem Bezugspunkt der Szene); fehlt sie, ist der Boden flach (0). */
export type TerrainFn = (x: number, y: number) => number;

/**
 * Höhenraster: je Zelle die größte Oberkante und die kleinste Unterkante der Prismen, deren Grundriss den Zellmittelpunkt
 * enthält. Ein Strahl ist in einer Zelle verdeckt, wenn er zwischen Unter- und Oberkante liegt; unter einer Überbauung
 * (base > 0) geht er hindurch. Überlagern sich in einer Zelle mehrere Prismen, gilt die Hülle (sichere Seite: eher zu viel
 * Schatten). Ohne `base` (Regelfall, Umgebungsdaten ohne Unterkante) wie bisher ein Vollkörper ab Gelände.
 */
export class HeightField {
  data: Float32Array;
  /** Unterkante je Zelle (nur angelegt, wenn ein Prisma eine Unterkante > 0 hat) */
  low: Float32Array | null;
  /** Geländehöhe je Zelle (nur mit Gelände) */
  ter: Float32Array | null;
  /** Zelle von einem Prisma belegt */
  solid: Uint8Array;
  /** höchste Oberkante (Gelände oder Prisma) */
  top = 0;
  nx: number;
  ny: number;
  constructor(
    public x0: number,
    public y0: number,
    public w: number,
    public h: number,
    public cell: number,
    prisms: readonly SunPrism[],
    terrain?: TerrainFn | null
  ) {
    this.nx = Math.ceil(w / cell);
    this.ny = Math.ceil(h / cell);
    this.data = new Float32Array(this.nx * this.ny);
    this.solid = new Uint8Array(this.nx * this.ny);
    this.ter = null;
    if (terrain) {
      // Gelände als Hindernis: jede Zelle mindestens so hoch wie das Gelände in ihrer Mitte (Hänge und Kuppen werfen Schatten)
      this.ter = new Float32Array(this.nx * this.ny);
      let top = -Infinity;
      for (let j = 0; j < this.ny; j++)
        for (let i = 0; i < this.nx; i++) {
          const v = terrain(x0 + (i + 0.5) * cell, y0 + (j + 0.5) * cell);
          const z = Number.isFinite(v) ? v : 0;
          this.ter[j * this.nx + i] = z;
          if (z > top) top = z;
        }
      this.data.set(this.ter);
      this.top = top;
    }
    this.low = prisms.some((p) => (p.base ?? 0) > 0) ? new Float32Array(this.nx * this.ny).fill(Infinity) : null;
    for (const pr of prisms) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of pr.polygon) {
        minX = Math.min(minX, p.x);
        minY = Math.min(minY, p.y);
        maxX = Math.max(maxX, p.x);
        maxY = Math.max(maxY, p.y);
      }
      const base = Math.max(0, pr.base ?? 0);
      if (!(pr.height > base)) continue;
      const g0 = pr.ground ?? 0;
      const zTop = g0 + pr.height;
      if (zTop > this.top) this.top = zTop;
      const i0 = Math.max(0, Math.floor((minX - x0) / cell));
      const i1 = Math.min(this.nx - 1, Math.floor((maxX - x0) / cell));
      const j0 = Math.max(0, Math.floor((minY - y0) / cell));
      const j1 = Math.min(this.ny - 1, Math.floor((maxY - y0) / cell));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const c = { x: x0 + (i + 0.5) * cell, y: y0 + (j + 0.5) * cell };
          if (pointInPolygon(c, pr.polygon)) {
            const k = j * this.nx + i;
            this.solid[k] = 1;
            if (zTop > this.data[k]!) this.data[k] = zTop;
            if (this.low && g0 + base < this.low[k]!) this.low[k] = g0 + base;
          }
        }
      }
    }
  }
  at(x: number, y: number): number {
    const i = Math.floor((x - this.x0) / this.cell);
    const j = Math.floor((y - this.y0) / this.cell);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) return 0;
    return this.data[j * this.nx + i]!;
  }
  /** Geländehöhe der Zelle (0 ohne Gelände) */
  terrainAt(x: number, y: number): number {
    if (!this.ter) return 0;
    const i = Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.x0) / this.cell)));
    const j = Math.min(this.ny - 1, Math.max(0, Math.floor((y - this.y0) / this.cell)));
    return this.ter[j * this.nx + i]!;
  }
  /** Liegt die Lage unter einem Prisma? */
  isSolid(x: number, y: number): boolean {
    const i = Math.floor((x - this.x0) / this.cell);
    const j = Math.floor((y - this.y0) / this.cell);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) return false;
    return this.solid[j * this.nx + i] === 1;
  }
  /** Unterkante der Zelle (0 ohne Überbauung) */
  baseAt(x: number, y: number): number {
    if (!this.low) return 0;
    const i = Math.floor((x - this.x0) / this.cell);
    const j = Math.floor((y - this.y0) / this.cell);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.ny) return 0;
    const v = this.low[j * this.nx + i]!;
    return Number.isFinite(v) ? v : 0;
  }
  /** Ist der Himmel/die Sonne von p (Höhe z) in Richtung (dx, dy) mit Steigung tanAlt frei? */
  visible(p: Pt, z: number, dx: number, dy: number, tanAlt: number, maxH: number): boolean {
    return this.hit(p, z, dx, dy, tanAlt, maxH) === null;
  }
  /** Erster verdeckter Rasterpunkt des Strahls (Lage und Strahlhöhe) oder null, wenn der Strahl frei ist */
  hit(p: Pt, z: number, dx: number, dy: number, tanAlt: number, maxH: number): { x: number; y: number; z: number } | null {
    const step = this.cell * 0.9;
    const maxDist = tanAlt > 0.001 ? Math.min(1500, (maxH - z) / tanAlt) : 1500;
    for (let d = step; d <= maxDist; d += step) {
      const x = p.x + dx * d;
      const y = p.y + dy * d;
      if (x < this.x0 || y < this.y0 || x > this.x0 + this.w || y > this.y0 + this.h) return null;
      const zr = z + d * tanAlt;
      // verdeckt: unter der Oberkante und über der Unterkante einer Überbauung – oder unter dem Gelände
      if (this.at(x, y) > zr && (!this.low || this.baseAt(x, y) <= zr || (this.ter !== null && this.terrainAt(x, y) > zr))) return { x, y, z: zr };
    }
    return null;
  }
}

/**
 * Abstand des Strahl-Startpunkts vor der Fassade (m): mindestens eine Dreiviertelzelle, damit die Rasterzellen des eigenen
 * Baukörpers, die bis zu einer halben Zelle über die Fassade hinausragen, den Strahl bei streifendem Sonnenstand nicht
 * fälschlich verschatten. Der Anzeigepunkt der App bleibt 0,35 m vor der Fassade.
 */
export function rayOffset(cell: number): number {
  return Math.max(0.35, 0.75 * cell);
}

// ---------------------------------------------------------------------------------------------------------------------
// Sonnenrichtungen und Himmelsstrahlen
// ---------------------------------------------------------------------------------------------------------------------

export interface SunHoursParams {
  year: number;
  /** Monat 0–11 (wie Date) */
  month: number;
  day: number;
  /** Zeitfenster in Minuten Ortszeit (localTimeToUTC) */
  fromMinutes: number;
  toMinutes: number;
  lat: number;
  lon: number;
  stepMinutes?: number;
  /** Mindesthöhe der Sonne in Grad (Standard 0,5°, wie die App bisher) */
  minAltitudeDeg?: number;
}

export interface SunDir {
  dx: number;
  dy: number;
  tan: number;
  ux: number;
  uy: number;
  uz: number;
}

/**
 * Mindesthöhe der Sonne für die Besonnungsdauer nach DIN 5034-1:2011-07, 3.6 (Sonne mindestens 6° über dem wahren
 * Horizont). Die Anzeige der App zählt wie bisher jede Sonne über 0,5° („astronomisch mögliche“ Sonnenstunden); der Server
 * liefert beide Werte, Normvergleiche (UMW-B6, DIN 5034-1 4.4) nutzen die DIN-Zählung.
 */
export const SUN_DIN_MIN_ALTITUDE_DEG = 6;
const TAN_DIN = Math.tan(SUN_DIN_MIN_ALTITUDE_DEG * DEG);

/** Zeitschritt der Sonnenstunden (min) der Fassadenwerte, App und Server gleich (Bodenfläche der App: APP_GROUND_STEP_MINUTES). */
export const SUN_STEP_MINUTES = 10;
/** Rasterweite des Höhenrasters (m) der Fassadenwerte, App und Server gleich (Bodenfläche der App: APP_GROUND_CELL_M). */
export const SUN_CELL_M = 1;

/** Sonnenrichtungen im Zeitfenster (Schritt stepMinutes, Standard SUN_STEP_MINUTES), nur über der Mindesthöhe. */
export function sunDirections(params: SunHoursParams): SunDir[] {
  const step = params.stepMinutes ?? SUN_STEP_MINUTES;
  const minAlt = params.minAltitudeDeg ?? 0.5;
  const dirs: SunDir[] = [];
  for (let m = params.fromMinutes; m <= params.toMinutes; m += step) {
    const pos = sunPosition(localTimeToUTC(params.year, params.month, params.day, m, params.lon), params.lat, params.lon);
    if (pos.altitude <= minAlt) continue;
    const d = sunDirectionENU(pos);
    const hl = Math.hypot(d.x, d.y) || 1;
    dirs.push({ dx: d.x / hl, dy: d.y / hl, tan: d.z / hl, ux: d.x, uy: d.y, uz: d.z });
  }
  return dirs;
}

/**
 * Mögliche Sonnenstunden an Punkt p (Höhe z). Mit `normal` (Außennormale einer Fassade) zählen nur Sonnenstände vor der
 * Fassade; `hoursPer` = Stunden je Richtung (Schritt / 60).
 */
export function sunHoursAt(hf: HeightField, p: Pt, z: number, normal: Pt | null, dirs: readonly SunDir[], hoursPer: number, maxH: number): number {
  let hrs = 0;
  for (const d of dirs) {
    if (normal && d.ux * normal.x + d.uy * normal.y <= 0) continue;
    if (hf.visible(p, z, d.dx, d.dy, d.tan, maxH)) hrs += hoursPer;
  }
  return hrs;
}

/**
 * Wie sunHoursAt, zählt aber in einem Durchgang zusätzlich nur die Sonnenstände ab SUN_DIN_MIN_ALTITUDE_DEG:
 * [alle Richtungen aus `dirs`, davon DIN 5034-1].
 */
export function sunHoursAtDin(hf: HeightField, p: Pt, z: number, normal: Pt | null, dirs: readonly SunDir[], hoursPer: number, maxH: number): [number, number] {
  let all = 0;
  let din = 0;
  for (const d of dirs) {
    if (normal && d.ux * normal.x + d.uy * normal.y <= 0) continue;
    if (hf.visible(p, z, d.dx, d.dy, d.tan, maxH)) {
      all += hoursPer;
      if (d.tan >= TAN_DIN) din += hoursPer;
    }
  }
  return [all, din];
}

export interface SkyRay {
  dx: number;
  dy: number;
  tan: number;
  e: number;
  L: number;
}

/** Himmelsstrahlen für VSC/Himmelssichtfaktor: 24 Azimute × 9 Höhen, Leuchtdichte des CIE-bedeckten Himmels (1 + 2 sin e) / 3. */
export const SKY_RAYS: readonly SkyRay[] = (() => {
  const AZ = 24;
  const EL = [5, 15, 25, 35, 45, 55, 65, 75, 85];
  const rays: SkyRay[] = [];
  for (let a = 0; a < AZ; a++) {
    const az = (a / AZ) * Math.PI * 2;
    for (const eDeg of EL) {
      const e = (eDeg * Math.PI) / 180;
      rays.push({ dx: Math.sin(az), dy: Math.cos(az), tan: Math.tan(e), e, L: (1 + 2 * Math.sin(e)) / 3 });
    }
  }
  return rays;
})();

/** VSC einer unverbauten senkrechten Fläche (BRE 209): 39,6 % */
export const VSC_MAX_PCT = 39.6;

/** Vertical Sky Component (%) an einem Fassadenpunkt mit Außennormale `normal` (CIE-bedeckter Himmel, max. 39,6 %). */
export function vscAt(hf: HeightField, p: Pt, z: number, normal: Pt, maxH: number): number {
  let vis = 0;
  let total = 0;
  for (const r of SKY_RAYS) {
    const inc = r.dx * normal.x + r.dy * normal.y;
    if (inc <= 0) continue;
    const w = r.L * inc * Math.cos(r.e) * Math.cos(r.e);
    total += w;
    if (hf.visible(p, z, r.dx, r.dy, r.tan, maxH)) vis += w;
  }
  return total > 0 ? (vis / total) * VSC_MAX_PCT : 0;
}

/** Himmelssichtfaktor (%) an einem Bodenpunkt. */
export function skyViewAt(hf: HeightField, p: Pt, z: number, maxH: number): number {
  let vis = 0;
  let totalH = 0;
  for (const r of SKY_RAYS) {
    const w = r.L * Math.sin(r.e) * Math.cos(r.e);
    totalH += w;
    if (hf.visible(p, z, r.dx, r.dy, r.tan, maxH)) vis += w;
  }
  return (vis / totalH) * 100;
}

// ---------------------------------------------------------------------------------------------------------------------
// Szenenanalyse der App (Boden + Fassaden)
// ---------------------------------------------------------------------------------------------------------------------

export interface Sample {
  p: Pt;
  z: number;
  normal: Pt | null;
  value: number;
}

export interface AnalysisResult {
  mode: 'sun' | 'vsc';
  ground: { grid: Float32Array; nx: number; ny: number; x0: number; y0: number; step: number };
  facades: Sample[];
  max: number;
  histogram: number[];
  unit: string;
}

/** Fassadenproben der eigenen Prismen: alle `spacing` m je Kante, 0,35 m vor der Fassade, je Geschoss (Höhe floorH/2 + k·floorH). */
export function facadeSamples(prisms: readonly SunPrism[], spacing = 3, floorH = 3): { p: Pt; z: number; normal: Pt }[] {
  const out: { p: Pt; z: number; normal: Pt }[] = [];
  for (const pr of prisms) {
    if (!pr.scenario) continue;
    const poly = pr.polygon;
    // Umlaufsinn für Außennormale
    let area = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      area += a.x * b.y - b.x * a.y;
    }
    const ccw = area > 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.5) continue;
      const tx = (b.x - a.x) / len;
      const ty = (b.y - a.y) / len;
      const normal = ccw ? { x: ty, y: -tx } : { x: -ty, y: tx };
      const n = Math.max(1, Math.round(len / spacing));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        const base = { x: a.x + (b.x - a.x) * t + normal.x * 0.35, y: a.y + (b.y - a.y) * t + normal.y * 0.35 };
        for (let z = floorH / 2; z < pr.height; z += floorH) out.push({ p: base, z: (pr.ground ?? 0) + z, normal });
      }
    }
  }
  return out;
}

function histogram(samples: readonly Sample[], max: number, bins = 8): number[] {
  const h = new Array<number>(bins).fill(0);
  for (const s of samples) h[Math.min(bins - 1, Math.floor((s.value / max) * bins))]!++;
  const total = samples.length || 1;
  return h.map((v) => v / total);
}

/** Auflösung der Bodenfläche in der App-Anzeige (Höhenraster 2 m, 30-min-Schritte wie vor Dok. 49; nur Anzeige) */
export const APP_GROUND_CELL_M = 2;
export const APP_GROUND_STEP_MINUTES = 30;

/** Auflösung von runSunAnalysis: Fassadenproben wie der Server, Bodenfläche gröber (nur Anzeige, nicht verglichen). */
export interface SunAnalysisResolution {
  /** Höhenraster der Fassadenproben in m (Standard SUN_CELL_M wie der Server) */
  cell?: number;
  /** Höhenraster der Bodenfläche in m (Standard APP_GROUND_CELL_M) */
  groundCell?: number;
  /** Zeitschritt der Bodenfläche in min (Standard params.stepMinutes, sonst APP_GROUND_STEP_MINUTES) */
  groundStepMinutes?: number;
  /** Gelände (3D-Relief der App): Bodenproben liegen darauf, Hänge verschatten; Prismen stehen auf `ground` */
  terrain?: TerrainFn | null;
}

/**
 * Sonnenstunden- bzw. VSC-Analyse einer Szene (App, Panel „Sonne und Schatten“): Boden als Raster, Fassaden der eigenen
 * Prismen als Proben. Die Fassadenproben rechnen wie der Server (Höhenraster SUN_CELL_M, Schritt SUN_STEP_MINUTES), damit
 * App und Grundriss dieselben Stunden zeigen; die Bodenfläche bleibt in der gröberen Auflösung der bisherigen Anzeige
 * (APP_GROUND_*), die den Großteil der Rechenzeit ausmacht.
 */
export function runSunAnalysis(
  mode: 'sun' | 'vsc',
  prisms: readonly SunPrism[],
  extent: { w: number; h: number; cx?: number; cy?: number },
  params: SunHoursParams,
  groundStep = 4,
  res: SunAnalysisResolution = {}
): AnalysisResult {
  const x0 = (extent.cx ?? 0) - extent.w / 2;
  const y0 = (extent.cy ?? 0) - extent.h / 2;
  const cell = res.cell ?? SUN_CELL_M;
  const gCell = res.groundCell ?? APP_GROUND_CELL_M;
  const terrain = res.terrain ?? null;
  const hf = new HeightField(x0, y0, extent.w, extent.h, cell, prisms, terrain);
  const ghf = gCell === cell ? hf : new HeightField(x0, y0, extent.w, extent.h, gCell, prisms, terrain);
  const maxH = Math.max(1, ...prisms.map((p) => p.height), hf.top);
  const facades = facadeSamples(prisms);
  const off = rayOffset(cell) - 0.35;
  const origin = (f: { p: Pt; normal: Pt }): Pt => ({ x: f.p.x + f.normal.x * off, y: f.p.y + f.normal.y * off });

  if (mode === 'sun') {
    const nx = Math.ceil(extent.w / groundStep);
    const ny = Math.ceil(extent.h / groundStep);
    const grid = new Float32Array(nx * ny);
    const step = params.stepMinutes ?? SUN_STEP_MINUTES;
    const dirs = sunDirections(params);
    const gStep = res.groundStepMinutes ?? params.stepMinutes ?? APP_GROUND_STEP_MINUTES;
    const gDirs = gStep === step ? dirs : sunDirections({ ...params, stepMinutes: gStep });
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const p = { x: x0 + (i + 0.5) * groundStep, y: y0 + (j + 0.5) * groundStep };
        if (ghf.isSolid(p.x, p.y)) {
          grid[j * nx + i] = -1; // unter Gebäude
          continue;
        }
        grid[j * nx + i] = sunHoursAt(ghf, p, ghf.terrainAt(p.x, p.y) + 0.2, null, gDirs, gStep / 60, maxH);
      }
    }
    const fSamples: Sample[] = facades.map((f) => ({ ...f, value: sunHoursAt(hf, origin(f), f.z, f.normal, dirs, step / 60, maxH) }));
    const max = Math.max(1, (params.toMinutes - params.fromMinutes) / 60);
    return { mode, ground: { grid, nx, ny, x0, y0, step: groundStep }, facades: fSamples, max, histogram: histogram(fSamples, max), unit: 'h' };
  }

  // VSC (Fassaden, max. 39,6 %) bzw. Himmelssichtfaktor (Boden, %), CIE-bedeckter Himmel
  const groundStepVsc = groundStep * 1.5;
  const gnx = Math.ceil(extent.w / groundStepVsc);
  const gny = Math.ceil(extent.h / groundStepVsc);
  const ggrid = new Float32Array(gnx * gny);
  for (let j = 0; j < gny; j++) {
    for (let i = 0; i < gnx; i++) {
      const p = { x: x0 + (i + 0.5) * groundStepVsc, y: y0 + (j + 0.5) * groundStepVsc };
      if (ghf.isSolid(p.x, p.y)) {
        ggrid[j * gnx + i] = -1;
        continue;
      }
      ggrid[j * gnx + i] = skyViewAt(ghf, p, ghf.terrainAt(p.x, p.y) + 0.2, maxH);
    }
  }
  const fSamples: Sample[] = facades.map((f) => ({ ...f, value: vscAt(hf, origin(f), f.z, f.normal, maxH) }));
  return {
    mode,
    ground: { grid: ggrid, nx: gnx, ny: gny, x0, y0, step: groundStepVsc },
    facades: fSamples,
    max: VSC_MAX_PCT,
    histogram: histogram(fSamples, VSC_MAX_PCT),
    unit: '%',
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Fassadenauswertung des Servers (je Fassadenabschnitt und Geschoss)
// ---------------------------------------------------------------------------------------------------------------------

/** Ein gerader Fassadenabschnitt mit Außennormale und den Probehöhen je Geschoss (m über Gelände). */
export interface FacadeProbe {
  a: Pt;
  b: Pt;
  outward: Pt;
  heights: readonly number[];
}

/** Werte eines Fassadenabschnitts in einem Geschoss: Mittel über die Probepunkte, dazu Kleinst- und Größtwert. */
export interface FacadeFloorSun {
  z: number;
  /** Probepunkte, die nicht in einem anderen Baukörper liegen */
  points: number;
  hours21Mar: number;
  hours21MarMin: number;
  hours21MarMax: number;
  hours17Jan: number;
  /** Besonnungsdauer nach DIN 5034-1 (Sonne ≥ 6°), Mittel über die Probepunkte */
  hours21MarDin: number;
  hours17JanDin: number;
  vscPct: number;
  vscPctMin: number;
}

export interface FacadeSunOptions {
  lat: number;
  lon: number;
  /** Jahr der Stichtage (Standard 2026) */
  year?: number;
  /** Rasterweite des Höhenrasters (Standard 1 m) */
  cellM?: number;
  /** Zeitschritt (Standard 10 min) */
  stepMinutes?: number;
  /** Abstand der Probepunkte entlang der Fassade (Standard 3 m, wie die App) */
  spacingM?: number;
  /** Rand um die Szene (Standard 20 m) */
  marginM?: number;
  /** Mindesthöhe der Sonne (Standard 0,5°, wie die App) */
  minAltitudeDeg?: number;
  /** VSC mitrechnen (Standard ja) */
  vsc?: boolean;
}

/** Probepunkte eines Abschnitts: alle spacing m (Mitte der Teilstücke) wie facadeSamples der App, 0,35 m vor der Fassade. */
export function probePoints(f: Pick<FacadeProbe, 'a' | 'b' | 'outward'>, spacing = 3): Pt[] {
  const len = Math.hypot(f.b.x - f.a.x, f.b.y - f.a.y);
  if (len < 0.5) return [];
  const n = Math.max(1, Math.round(len / spacing));
  const out: Pt[] = [];
  for (let k = 0; k < n; k++) {
    const t = (k + 0.5) / n;
    out.push({ x: f.a.x + (f.b.x - f.a.x) * t + f.outward.x * 0.35, y: f.a.y + (f.b.y - f.a.y) * t + f.outward.y * 0.35 });
  }
  return out;
}

const round = (v: number, q: number): number => Number((Math.round(v / q) * q).toFixed(3));

/**
 * Mögliche Sonnenstunden am 21.3. und 17.1. (ganzer Tag) und VSC je Fassadenabschnitt und Probehöhe gegen die Prismen
 * (Umgebung + eigene Baukörper). Probepunkte innerhalb eines Prismas (Fassade an einem anschließenden Baukörper) zählen
 * nicht; ein Geschoss ohne gültigen Punkt fehlt im Ergebnis. Rundung: Stunden auf 0,05 h, VSC auf 0,1 %.
 */
export function facadeSun(facades: readonly FacadeProbe[], prisms: readonly SunPrism[], opts: FacadeSunOptions): FacadeFloorSun[][] {
  const cell = opts.cellM ?? SUN_CELL_M;
  const step = opts.stepMinutes ?? SUN_STEP_MINUTES;
  const spacing = opts.spacingM ?? 3;
  const margin = opts.marginM ?? 20;
  const year = opts.year ?? 2026;
  const doVsc = opts.vsc !== false;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (p: Pt) => {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  };
  for (const pr of prisms) pr.polygon.forEach(grow);
  for (const f of facades) {
    grow(f.a);
    grow(f.b);
  }
  if (!Number.isFinite(minX)) return facades.map(() => []);
  const x0 = minX - margin;
  const y0 = minY - margin;
  const hf = new HeightField(x0, y0, maxX - minX + 2 * margin, maxY - minY + 2 * margin, cell, prisms);
  const maxH = Math.max(1, ...prisms.map((p) => p.height));
  const day = (month: number, d: number): SunHoursParams => ({ year, month, day: d, fromMinutes: 0, toMinutes: 24 * 60 - step, lat: opts.lat, lon: opts.lon, stepMinutes: step, ...(opts.minAltitudeDeg !== undefined ? { minAltitudeDeg: opts.minAltitudeDeg } : {}) });
  const mar = sunDirections(day(2, 21));
  const jan = sunDirections(day(0, 17));
  const hoursPer = step / 60;
  const off = rayOffset(cell) - 0.35;
  return facades.map((f) => {
    const pts = probePoints(f, spacing).filter((p) => !prisms.some((pr) => pointInPolygon(p, pr.polygon)));
    const origins = pts.map((p) => ({ x: p.x + f.outward.x * off, y: p.y + f.outward.y * off }));
    const out: FacadeFloorSun[] = [];
    if (!origins.length) return out;
    for (const z of f.heights) {
      const mm = origins.map((p) => sunHoursAtDin(hf, p, z, f.outward, mar, hoursPer, maxH));
      const jj = origins.map((p) => sunHoursAtDin(hf, p, z, f.outward, jan, hoursPer, maxH));
      const m = mm.map((x) => x[0]);
      const j = jj.map((x) => x[0]);
      const v = doVsc ? origins.map((p) => vscAt(hf, p, z, f.outward, maxH)) : [];
      const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / (xs.length || 1);
      out.push({
        z,
        points: origins.length,
        hours21Mar: round(mean(m), 0.05),
        hours21MarMin: round(Math.min(...m), 0.05),
        hours21MarMax: round(Math.max(...m), 0.05),
        hours17Jan: round(mean(j), 0.05),
        hours21MarDin: round(mean(mm.map((x) => x[1])), 0.05),
        hours17JanDin: round(mean(jj.map((x) => x[1])), 0.05),
        vscPct: doVsc ? round(mean(v), 0.1) : NaN,
        vscPctMin: doVsc ? round(Math.min(...v), 0.1) : NaN,
      });
    }
    return out;
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Besonnung je Wohnung (Dok. 85 §4, Vorbild Planimetric „Colour by insolation“)
// ---------------------------------------------------------------------------------------------------------------------

/** Mindestwerte der Besonnungsdauer nach DIN EN 17037:2019 (Stichtag zwischen 1.2. und 21.3.): gering / mittel / hoch */
export const EN17037_SUN_LEVELS = { min: 1.5, medium: 3, high: 4 } as const;
export type UnitSunLevel = 'high' | 'medium' | 'min' | 'fail';

/** Stufe nach DIN EN 17037 aus den Stunden am Stichtag */
export function unitSunLevel(hours: number): UnitSunLevel {
  return hours >= EN17037_SUN_LEVELS.high ? 'high' : hours >= EN17037_SUN_LEVELS.medium ? 'medium' : hours >= EN17037_SUN_LEVELS.min ? 'min' : 'fail';
}

/** Eine Wohnung: Grundriss (Weltkoordinaten), Fußbodenhöhe über Gelände; `id` frei wählbar */
export interface UnitSunInput {
  id: string;
  ring: readonly Pt[];
  floorZ: number;
}

export interface UnitSunOptions {
  lat: number;
  lon: number;
  year?: number;
  /** Stichtag, Monat 0–11 (Standard 21. März, wie DIN EN 17037 empfiehlt) */
  month?: number;
  day?: number;
  /** Abstand der Fensterproben entlang der Außenwand (Standard 3 m) */
  spacingM?: number;
  /** Probenhöhe über Fußboden (Standard 1,2 m, Brüstung/Fenstermitte) */
  sillM?: number;
  cellM?: number;
  stepMinutes?: number;
}

/**
 * Mögliche Sonnenstunden je Wohnung am Stichtag (Sonne ≥ 6° nach DIN 5034-1, wie die übrigen Normvergleiche): bester
 * Probepunkt an den Außenwänden der Wohnung. Außenwand = Kante, deren Probepunkt 0,35 m davor in keinem Prisma liegt (an
 * Nachbarwohnung, Flur oder Treppenhaus liegt er im eigenen Baukörper). Wohnungen ohne Außenwand bekommen 0 h.
 * Ergebnis auf 0,05 h gerundet, gleiche Reihenfolge wie `units`.
 */
export function unitSunHours(units: readonly UnitSunInput[], prisms: readonly SunPrism[], opts: UnitSunOptions): number[] {
  return unitSunDetail(units, prisms, opts).hours;
}

/**
 * Wie unitSunHours; für die Wohnungen, für die `wantBlockers(i)` gilt, zusätzlich die verschattenden Prismen: Index des
 * Prismas → Sonnenstunden, die es am besten Probepunkt der Wohnung wegnimmt (größter Wert über alle Probepunkte). Der Treffer
 * des Strahls wird dem Prisma zugeordnet, dessen Grundriss den Rasterpunkt enthält (sonst dem nächsten innerhalb einer Zelle).
 */
export function unitSunDetail(
  units: readonly UnitSunInput[],
  prisms: readonly SunPrism[],
  opts: UnitSunOptions,
  wantBlockers?: (i: number) => boolean
): { hours: number[]; blockers: (Map<number, number> | null)[] } {
  if (!units.length) return { hours: [], blockers: [] };
  const cell = opts.cellM ?? SUN_CELL_M;
  const step = opts.stepMinutes ?? SUN_STEP_MINUTES;
  const spacing = opts.spacingM ?? 3;
  const sill = opts.sillM ?? 1.2;
  const margin = 20;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (p: Pt) => {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  };
  for (const pr of prisms) pr.polygon.forEach(grow);
  for (const u of units) u.ring.forEach(grow);
  const hf = new HeightField(minX - margin, minY - margin, maxX - minX + 2 * margin, maxY - minY + 2 * margin, cell, prisms);
  const maxH = Math.max(1, ...prisms.map((p) => p.height));
  const dirs = sunDirections({
    year: opts.year ?? 2026,
    month: opts.month ?? 2,
    day: opts.day ?? 21,
    fromMinutes: 0,
    toMinutes: 24 * 60 - step,
    lat: opts.lat,
    lon: opts.lon,
    stepMinutes: step,
    minAltitudeDeg: SUN_DIN_MIN_ALTITUDE_DEG
  });
  const hoursPer = step / 60;
  const off = rayOffset(cell) - 0.35;
  // Prismen mit Bounding-Box für den schnellen Ausschluss beim Außenwand-Test
  const boxes = prisms.map((pr) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pr.polygon) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
    return { pr, x0, y0, x1, y1 };
  });
  const inBuilding = (p: Pt, z: number) => boxes.some((b) => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 && z >= (b.pr.base ?? 0) && z <= b.pr.height + 0.01 && pointInPolygon(p, b.pr.polygon));
  /** Prisma am Trefferpunkt: enthält den Punkt in der Höhe, sonst das nächste (Bounding-Box) innerhalb einer Zelle */
  const blockerAt = (h: { x: number; y: number; z: number }): number => {
    let near = -1, nd = Infinity;
    for (let k = 0; k < boxes.length; k++) {
      const b = boxes[k]!;
      if (h.z > b.pr.height + 0.01 || h.z < (b.pr.base ?? 0) - 0.01) continue;
      const dx = Math.max(b.x0 - h.x, 0, h.x - b.x1), dy = Math.max(b.y0 - h.y, 0, h.y - b.y1);
      if (dx > cell || dy > cell) continue;
      if (dx === 0 && dy === 0 && pointInPolygon(h, b.pr.polygon)) return k;
      const d = Math.hypot(dx, dy) + (dx === 0 && dy === 0 ? cell / 2 : 0);
      if (d < nd) (nd = d), (near = k);
    }
    return near;
  };
  const hours: number[] = [];
  const blockers: (Map<number, number> | null)[] = [];
  units.forEach((u, ui) => {
    const ring = u.ring.length > 1 && u.ring[0].x === u.ring[u.ring.length - 1].x && u.ring[0].y === u.ring[u.ring.length - 1].y ? u.ring.slice(0, -1) : u.ring;
    const want = !!wantBlockers?.(ui);
    const bl = want ? new Map<number, number>() : null;
    blockers.push(bl);
    if (ring.length < 3) return void hours.push(0);
    let a2 = 0;
    ring.forEach((p, i) => (a2 += p.x * ring[(i + 1) % ring.length].y - ring[(i + 1) % ring.length].x * p.y));
    const ccw = a2 > 0;
    const z = u.floorZ + sill;
    let best = 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.5) continue;
      // Außennormale: gegen den Uhrzeigersinn rechts der Kante
      const outward = ccw ? { x: (b.y - a.y) / len, y: -(b.x - a.x) / len } : { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
      for (const p of probePoints({ a, b, outward }, spacing)) {
        if (inBuilding(p, z)) continue;
        const o = { x: p.x + outward.x * off, y: p.y + outward.y * off };
        if (!bl) {
          best = Math.max(best, sunHoursAt(hf, o, z, outward, dirs, hoursPer, maxH));
          continue;
        }
        let hrs = 0;
        const lost = new Map<number, number>();
        for (const d of dirs) {
          if (d.ux * outward.x + d.uy * outward.y <= 0) continue;
          const h = hf.hit(o, z, d.dx, d.dy, d.tan, maxH);
          if (!h) {
            hrs += hoursPer;
            continue;
          }
          const k = blockerAt(h);
          if (k >= 0) lost.set(k, (lost.get(k) ?? 0) + hoursPer);
        }
        best = Math.max(best, hrs);
        for (const [k, v] of lost) if (v > (bl.get(k) ?? 0)) bl.set(k, v);
      }
    }
    hours.push(round(best, 0.05));
  });
  return { hours, blockers };
}

// ---------------------------------------------------------------------------------------------------------------------
// Besonnung verbessern (Vorbild Planimetric „Improve sunlight“): Verschatter je Runde um ein Geschoss absenken
// ---------------------------------------------------------------------------------------------------------------------

/** Höchstzahl der Runden (je Runde ein Geschoss weniger an jedem Verschatter), wie Planimetric */
export const SUN_IMPROVE_MAX_ROUNDS = 6;
/** Untergrenze der Geschosse eines abgesenkten Baukörpers (Planimetric: 3) */
export const SUN_IMPROVE_MIN_FLOORS = 3;
/** Ein Baukörper gilt als Verschatter einer Wohnung, wenn er ihr am besten Probepunkt mindestens so viel Sonne nimmt (h) */
export const SUN_IMPROVE_MIN_BLOCKED_H = 0.25;

/**
 * Absenkbarer Baukörper (Gebäude oder Abschnitt eines detaillierten Gebäudes): Prismen mit Oberkante = Höhe bei `floors`
 * Geschossen; je Geschoss weniger sinkt jede Oberkante um `floorHeight`.
 */
export interface SunImproveGroup {
  id: string;
  prisms: SunPrism[];
  floors: number;
  floorHeight: number;
  /** BGF je Geschoss (m²), für den Flächenverlust */
  floorArea: number;
  /** eigene Untergrenze (Standard SUN_IMPROVE_MIN_FLOORS) */
  minFloors?: number;
}

/** Wohnung mit Zugehörigkeit zu einem Baukörper (verschattet sich selbst nicht „fremd“; fällt beim Absenken weg) */
export interface SunImproveUnit extends UnitSunInput {
  group?: string;
}

export interface SunImproveOptions extends UnitSunOptions {
  maxRounds?: number;
  minFloors?: number;
  /** Mindestwert (h), Standard EN17037_SUN_LEVELS.min */
  minHours?: number;
}

export interface SunImproveState {
  /** Wohnungen (nach Absenkung: ohne die weggefallenen oberen Geschosse) */
  count: number;
  /** davon mit mindestens minHours */
  ok: number;
  /** Anteil 0–1 */
  share: number;
}

export interface SunImproveResult {
  before: SunImproveState;
  after: SunImproveState;
  /** geänderte Baukörper mit alter und neuer Geschosszahl und BGF-Verlust (m²) */
  changes: { id: string; from: number; to: number; lostGfa: number }[];
  lostGfa: number;
  /** übernommene Runden (0 = keine Verbesserung gefunden) */
  rounds: number;
}

/**
 * Besonnung verbessern: Baukörper, die Wohnungen anderer Baukörper unter den Mindestwert (1,5 h am 21. März) verschatten,
 * werden je Runde um ein Geschoss abgesenkt (nicht unter minFloors), höchstens maxRounds Runden; die Verschatter werden je
 * Runde neu bestimmt. Vorgeschlagen wird der Stand mit dem höchsten Anteil der Wohnungen ≥ Mindestwert (bei Gleichstand der
 * frühere, also mit weniger Flächenverlust); steigt der Anteil in keiner Runde, bleibt alles, wie es ist. Wohnungen in weggefallenen Geschossen
 * zählen danach nicht mehr mit (Anteil an den verbleibenden Wohnungen). `fixed` sind Prismen, die nicht verändert werden
 * (Umgebung, gesperrte oder gestapelte Gebäude).
 */
export function improveSunlight(units: readonly SunImproveUnit[], groups: readonly SunImproveGroup[], fixed: readonly SunPrism[], opts: SunImproveOptions): SunImproveResult {
  const maxRounds = opts.maxRounds ?? SUN_IMPROVE_MAX_ROUNDS;
  const minFloorsAll = opts.minFloors ?? SUN_IMPROVE_MIN_FLOORS;
  const minH = opts.minHours ?? EN17037_SUN_LEVELS.min;
  const byId = new Map(groups.map((g) => [g.id, g]));
  const evaluate = (floors: Map<string, number>) => {
    const prisms: SunPrism[] = [...fixed];
    const owner: (string | null)[] = fixed.map(() => null);
    const tops = new Map<string, number>();
    for (const g of groups) {
      const dz = (g.floors - (floors.get(g.id) ?? g.floors)) * g.floorHeight;
      let top = 0;
      for (const p of g.prisms) {
        const h = p.height - dz;
        top = Math.max(top, h);
        if (h > (p.base ?? 0) + 0.01) {
          prisms.push({ ...p, height: h });
          owner.push(g.id);
        }
      }
      tops.set(g.id, top);
    }
    // Wohnungen in weggefallenen Geschossen entfallen
    const live = units.filter((u) => !u.group || !tops.has(u.group) || u.floorZ < tops.get(u.group)! - 0.5);
    // ein Durchlauf: Stunden und Verschatter je Wohnung (der Treffer kostet nicht mehr als der Sichttest)
    const det = unitSunDetail(live, prisms, opts, () => true);
    const first = det.hours;
    const blockers = new Set<string>();
    det.blockers.forEach((m, i) => {
      if (!m || first[i]! >= minH) return;
      for (const [k, v] of m) {
        const gid = owner[k];
        if (!gid || gid === live[i]!.group || v < SUN_IMPROVE_MIN_BLOCKED_H) continue;
        blockers.add(gid);
      }
    });
    const ok = first.filter((h) => h >= minH).length;
    return { state: { count: live.length, ok, share: live.length ? ok / live.length : 0 }, blockers };
  };
  let cur = new Map(groups.map((g) => [g.id, g.floors]));
  const start = evaluate(cur);
  let last = start;
  let best = start;
  let floors = cur;
  let rounds = 0;
  for (let r = 1; r <= maxRounds; r++) {
    const lower = [...last.blockers].filter((id) => {
      const g = byId.get(id)!;
      return cur.get(id)! - 1 >= Math.max(1, g.minFloors ?? minFloorsAll);
    });
    if (!lower.length) break;
    const next = new Map(cur);
    for (const id of lower) next.set(id, next.get(id)! - 1);
    last = evaluate(next);
    cur = next;
    // bester Stand über alle Runden (ein Geschoss allein hilft oft noch nicht); bei Gleichstand der mit weniger Absenkung
    if (last.state.share > best.state.share + 1e-9) {
      best = last;
      floors = next;
      rounds = r;
    }
  }
  const changes = groups
    .filter((g) => floors.get(g.id)! < g.floors)
    .map((g) => ({ id: g.id, from: g.floors, to: floors.get(g.id)!, lostGfa: (g.floors - floors.get(g.id)!) * g.floorArea }));
  return { before: start.state, after: best.state, changes, lostGfa: changes.reduce((s, c) => s + c.lostGfa, 0), rounds };
}
