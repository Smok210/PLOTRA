// Solar Stufe 2 (Dok. 129 §5.2–5.3): Ertrag je Dachfläche.
//   - Spezifischer Ertrag (kWh/kWp und Jahr) aus PVGIS je Neigung/Ausrichtung (Server, gerundet 5°/15°, zwischengespeichert);
//     fehlt ein Wert, Näherung nach Breitengrad × Ausrichtungsfaktor (solar.ts), gekennzeichnet.
//   - Verschattung: dasselbe Höhenraster wie die Sonnenstudie (@plotra/engine/sun) mit allen Baukörpern und der Umgebung, Sonne am
//     21. jedes Monats im 30-min-Schritt. Gewichtet mit der Direktstrahlung auf die Fläche (Luftmasse nach Meinel, Einfallswinkel).
//     Nur der Direktanteil (BEAM_SHARE) wird verschattet; Diffuslicht bleibt (Näherung).
import { HeightField, sunDirections, type SunPrism } from '@plotra/engine/sun';
import { FLAT_COVER, yieldFactor, type RoofFace, type SolarRacking } from './solar';

export interface PvYield {
  tilt: number;
  azimuth: number;
  kwhPerKwp: number;
  monthly: number[];
}
export interface SolarYieldResponse {
  source: 'pvgis';
  yields: PvYield[];
  complete: boolean;
  lat: number;
}

/** Anteil der Direktstrahlung am Jahresertrag (Deutschland, geneigte Fläche) */
export const BEAM_SHARE = 0.55;
/** ab diesem spezifischen Ertrag gilt eine Fläche als sinnvoll belegbar (Dok. 129 §3) */
export const SENSIBLE_KWH = 750;
/** Farbskala der Szene (kWh/kWp) */
export const YIELD_SCALE: [number, number] = [600, 1100];

export const roundOrientation = (tilt: number, azimuth: number): { tilt: number; azimuth: number } => {
  const t = Math.max(0, Math.min(90, Math.round(tilt / 5) * 5));
  return { tilt: t, azimuth: t === 0 ? 180 : ((((Math.round(azimuth / 15) * 15) % 360) + 360) % 360) };
};
const keyOf = (o: { tilt: number; azimuth: number }) => `${o.tilt},${o.azimuth}`;

/** Modulausrichtungen einer Dachfläche mit Gewicht: Flachdach aufgeständert (Ost-West 10°, Süd 15°), geneigt in der Dachebene */
export function panelOrientations(f: Pick<RoofFace, 'kind' | 'tilt' | 'azimuth' | 'rackAzimuth' | 'rackTilt'>, racking: SolarRacking): { tilt: number; azimuth: number; weight: number }[] {
  if (f.kind === 'flat') {
    // Ausrichtung und Neigung der Modulreihen (solarLayout.ts); ohne Belegung die Vorgabe des Systems
    const t = f.rackTilt ?? (racking === 'south' ? 15 : 10);
    const az = f.rackAzimuth ?? (racking === 'south' ? 180 : 90);
    return racking === 'south' ? [{ tilt: t, azimuth: az, weight: 1 }] : [{ tilt: t, azimuth: az, weight: 0.5 }, { tilt: t, azimuth: (az + 180) % 360, weight: 0.5 }];
  }
  return [{ tilt: f.tilt, azimuth: f.azimuth, weight: 1 }];
}

/** Ausrichtungen für die Anfrage (gerundet, ohne Doppelte) */
export function orientationsFor(faces: readonly RoofFace[], racking: SolarRacking): { tilt: number; azimuth: number }[] {
  const m = new Map<string, { tilt: number; azimuth: number }>();
  for (const f of faces) {
    if (f.kind === 'terrace') continue;
    for (const o of panelOrientations(f, racking)) {
      const r = roundOrientation(o.tilt, o.azimuth);
      m.set(keyOf(r), r);
    }
  }
  return [...m.values()];
}

/** Näherung ohne PVGIS: Süd 30° nach Breitengrad (≈ 1.150 im Süden, 980 an der Küste) × Ausrichtungsfaktor */
export function approxKwh(lat: number, tilt: number, azimuth: number): number {
  const south30 = Math.max(900, Math.min(1250, 1060 + (51 - lat) * 30));
  return Math.round(south30 * yieldFactor(tilt, azimuth));
}

/** spezifischer Ertrag einer Fläche ohne Verschattung (kWh/kWp) und ob er genähert ist */
export function specificOf(f: RoofFace, racking: SolarRacking, yields: ReadonlyMap<string, number> | null, lat: number): { kwh: number; approx: boolean } {
  let kwh = 0;
  let approx = false;
  for (const o of panelOrientations(f, racking)) {
    const v = yields?.get(keyOf(roundOrientation(o.tilt, o.azimuth)));
    if (v === undefined) approx = true;
    kwh += o.weight * (v ?? approxKwh(lat, o.tilt, o.azimuth));
  }
  return { kwh: Math.round(kwh), approx };
}

export const yieldTable = (r: Pick<SolarYieldResponse, 'yields'> | null | undefined): Map<string, number> | null =>
  r ? new Map(r.yields.map((y) => [keyOf(roundOrientation(y.tilt, y.azimuth)), y.kwhPerKwp])) : null;

// ---- Verschattung --------------------------------------------------------------------------------------------------------------

/** Probepunkte auf den Dreiecken (Schwerpunkt und Teilschwerpunkte), höchstens `max` je Fläche */
function samplePoints(tris: readonly number[], max = 24): { x: number; y: number; z: number }[] {
  const out: { x: number; y: number; z: number }[] = [];
  const n = tris.length / 9;
  if (!n) return out;
  const area = (i: number) => {
    const ux = tris[i + 3]! - tris[i]!, uy = tris[i + 4]! - tris[i + 1]!, uz = tris[i + 5]! - tris[i + 2]!;
    const vx = tris[i + 6]! - tris[i]!, vy = tris[i + 7]! - tris[i + 1]!, vz = tris[i + 8]! - tris[i + 2]!;
    return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  };
  const total = Array.from({ length: n }, (_, k) => area(k * 9)).reduce((s, a) => s + a, 0) || 1;
  // Unterteilung je Dreieck nach Flächenanteil: Schwerpunkte der Teildreiecke (Stufe 1 = Schwerpunkt, 2 = 4 Teile, 3 = 9 …)
  for (let k = 0; k < n; k++) {
    const i = k * 9;
    const want = Math.max(1, Math.round((max * area(i)) / total));
    const lv = Math.max(1, Math.min(4, Math.round(Math.sqrt(want))));
    for (let a = 0; a < lv; a++)
      for (let b = 0; a + b < lv; b++) {
        const u = (a + 1 / 3) / lv, v = (b + 1 / 3) / lv;
        if (u + v > 1) continue;
        const w = 1 - u - v;
        out.push({
          x: w * tris[i]! + u * tris[i + 3]! + v * tris[i + 6]!,
          y: w * tris[i + 1]! + u * tris[i + 4]! + v * tris[i + 7]!,
          z: w * tris[i + 2]! + u * tris[i + 5]! + v * tris[i + 8]!
        });
      }
  }
  if (out.length <= max) return out;
  const step = out.length / max;
  return Array.from({ length: max }, (_, k) => out[Math.floor(k * step)]!);
}

/** Flächennormale (gemittelt, nach oben) */
function normalOf(tris: readonly number[]): { x: number; y: number; z: number } {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const ux = tris[i + 3]! - tris[i]!, uy = tris[i + 4]! - tris[i + 1]!, uz = tris[i + 5]! - tris[i + 2]!;
    const vx = tris[i + 6]! - tris[i]!, vy = tris[i + 7]! - tris[i + 1]!, vz = tris[i + 8]! - tris[i + 2]!;
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    if (z < 0) (x = -x), (y = -y), (z = -z);
    nx += x;
    ny += y;
    nz += z;
  }
  const l = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / l, y: ny / l, z: nz / l || 1 };
}

export interface ShadeOptions {
  lat: number;
  lon: number;
  year?: number;
  /** Rasterweite (m) */
  cell?: number;
  /** Höhe des Probepunkts über der Dachfläche (m; Modulebene) */
  lift?: number;
}

/**
 * Freier Anteil der Direktstrahlung je Dachfläche (1 = unverschattet), gewichtet nach Strahlung auf die Fläche über das Jahr.
 * `prisms` = alle Baukörper und die Umgebung (Oberkante Traufe; die Dachfläche selbst liegt darüber).
 */
export function shadingOf(faces: readonly RoofFace[], prisms: readonly SunPrism[], opts: ShadeOptions): Map<string, number> {
  const out = new Map<string, number>();
  const live = faces.filter((f) => f.kind !== 'terrace' && f.tris.length >= 9);
  if (!live.length) return out;
  const cell = opts.cell ?? 1;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const f of live)
    for (let i = 0; i + 2 < f.tris.length; i += 3) {
      minX = Math.min(minX, f.tris[i]!);
      maxX = Math.max(maxX, f.tris[i]!);
      minY = Math.min(minY, f.tris[i + 1]!);
      maxY = Math.max(maxY, f.tris[i + 1]!);
    }
  // Umgebung nur im Umkreis, der bei tiefer Sonne noch Schatten werfen kann
  const margin = 250;
  const near = prisms.filter((p) => p.polygon.some((q) => q.x > minX - margin && q.x < maxX + margin && q.y > minY - margin && q.y < maxY + margin));
  const hf = new HeightField(minX - margin, minY - margin, maxX - minX + 2 * margin, maxY - minY + 2 * margin, cell, near);
  const maxH = Math.max(1, hf.top, ...near.map((p) => (p.ground ?? 0) + p.height));
  const year = opts.year ?? new Date().getFullYear();
  const dirs = Array.from({ length: 12 }, (_, m) =>
    sunDirections({ year, month: m, day: 21, fromMinutes: 0, toMinutes: 24 * 60 - 30, stepMinutes: 30, lat: opts.lat, lon: opts.lon, minAltitudeDeg: 2 })
  ).flat();
  // Direktstrahlung je Richtung (normal zur Sonne): Meinel 0,7^(AM^0,678)
  const dni = dirs.map((d) => {
    const am = 1 / Math.max(0.035, d.uz);
    return Math.pow(0.7, Math.pow(am, 0.678));
  });
  const lift = opts.lift ?? 0.3;
  for (const f of live) {
    const n = normalOf(f.tris);
    const w = dirs.map((d, k) => Math.max(0, d.ux * n.x + d.uy * n.y + d.uz * n.z) * dni[k]!);
    const sum = w.reduce((s, x) => s + x, 0);
    if (sum <= 0) {
      out.set(f.id, 1);
      continue;
    }
    const pts = samplePoints(f.tris);
    let free = 0;
    for (const p of pts) {
      for (let k = 0; k < dirs.length; k++) {
        if (!w[k]) continue;
        const d = dirs[k]!;
        if (hf.visible(p, p.z + lift, d.dx, d.dy, d.tan, maxH)) free += w[k]!;
      }
    }
    out.set(f.id, Math.round((free / (sum * pts.length)) * 1000) / 1000);
  }
  return out;
}

/** Ertrag nach Verschattung (kWh/kWp): nur der Direktanteil fällt weg */
export const shadedKwh = (kwh: number, free: number | undefined): number => Math.round(kwh * (1 - BEAM_SHARE * (1 - (free ?? 1))));

/** Modulfläche einer belegten Fläche je Fläche (für Rechnung außerhalb von solarOf) */
export const moduleShare = (f: RoofFace, racking: SolarRacking): number => (f.kind === 'flat' ? FLAT_COVER[racking] : 1);
