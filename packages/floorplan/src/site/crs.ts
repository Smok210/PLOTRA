/**
 * ETRS89/UTM ↔ geografische Koordinaten (RFC 026). Krüger-Reihen 6. Ordnung (Karney 2011), GRS80 ≈ WGS84 für
 * unsere Zwecke (< 1 mm). Rein, deterministisch, ohne Abhängigkeit (proj4 nicht nötig).
 */
import type { CrsId } from '@/model';

const A = 6378137;
const F = 1 / 298.257222101; // GRS80
const K0 = 0.9996;
const FE = 500000;

const N = F / (2 - F);
const N2 = N * N, N3 = N2 * N, N4 = N3 * N, N5 = N4 * N, N6 = N5 * N;
const AH = (A / (1 + N)) * (1 + N2 / 4 + N4 / 64 + N6 / 256);
const ALPHA = [
  N / 2 - (2 / 3) * N2 + (5 / 16) * N3 + (41 / 180) * N4 - (127 / 288) * N5 + (7891 / 37800) * N6,
  (13 / 48) * N2 - (3 / 5) * N3 + (557 / 1440) * N4 + (281 / 630) * N5 - (1983433 / 1935360) * N6,
  (61 / 240) * N3 - (103 / 140) * N4 + (15061 / 26880) * N5 + (167603 / 181440) * N6,
  (49561 / 161280) * N4 - (179 / 168) * N5 + (6601661 / 7257600) * N6,
  (34729 / 80640) * N5 - (3418889 / 1995840) * N6,
  (212378941 / 319334400) * N6,
];
const BETA = [
  N / 2 - (2 / 3) * N2 + (37 / 96) * N3 - (1 / 360) * N4 - (81 / 512) * N5 + (96199 / 604800) * N6,
  (1 / 48) * N2 + (1 / 15) * N3 - (437 / 1440) * N4 + (46 / 105) * N5 - (1118711 / 3870720) * N6,
  (17 / 480) * N3 - (37 / 840) * N4 - (209 / 4480) * N5 + (5569 / 90720) * N6,
  (4397 / 161280) * N4 - (11 / 504) * N5 - (830251 / 7257600) * N6,
  (4583 / 161280) * N5 - (108847 / 3991680) * N6,
  (20648693 / 638668800) * N6,
];
const E = Math.sqrt(F * (2 - F));
const RAD = Math.PI / 180;

export function utmZoneOf(crs: CrsId): number {
  if (crs === 'EPSG:25832') return 32;
  if (crs === 'EPSG:25833') return 33;
  throw new Error(`utmZoneOf: ${crs} ist kein UTM-System`);
}

/** UTM-Zone (32/33) passend zur Länge; Deutschland: Bayern 32, Sachsen 33 (amtlich). */
export function crsForLon(lon: number): CrsId {
  return lon >= 12 ? 'EPSG:25833' : 'EPSG:25832';
}

/** geografisch (Grad) → UTM (m) der gegebenen Zone; liefert zusätzlich Meridiankonvergenz (Grad) und Maßstab. */
export function lonLatToUtm(lon: number, lat: number, zone: number): { x: number; y: number; convergenceDeg: number; scale: number } {
  const lon0 = (zone * 6 - 183) * RAD;
  const phi = lat * RAD;
  const lam = lon * RAD - lon0;
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - E * Math.atanh(E * Math.sin(phi)));
  const xiP = Math.atan2(t, Math.cos(lam));
  const etaP = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let xi = xiP, eta = etaP, sp = 0, tp = 0;
  for (let j = 1; j <= 6; j++) {
    const a = ALPHA[j - 1] as number;
    xi += a * Math.sin(2 * j * xiP) * Math.cosh(2 * j * etaP);
    eta += a * Math.cos(2 * j * xiP) * Math.sinh(2 * j * etaP);
    sp += 2 * j * a * Math.cos(2 * j * xiP) * Math.cosh(2 * j * etaP);
    tp += 2 * j * a * Math.sin(2 * j * xiP) * Math.sinh(2 * j * etaP);
  }
  const x = FE + K0 * AH * eta;
  const y = K0 * AH * xi; // Nordhalbkugel
  const gamma = Math.atan2(tp, 1 + sp) + Math.atan2(t * Math.tan(lam), Math.sqrt(1 + t * t));
  const k =
    K0 * (AH / A) * Math.sqrt((1 + sp) ** 2 + tp ** 2) *
    (Math.sqrt(1 - E * E * Math.sin(phi) ** 2) * Math.sqrt(1 + t * t)) / Math.sqrt(t * t + Math.cos(lam) ** 2);
  return { x, y, convergenceDeg: gamma / RAD, scale: k };
}

/** UTM (m) → geografisch (Grad). */
export function utmToLonLat(x: number, y: number, zone: number): { lon: number; lat: number } {
  const lon0 = (zone * 6 - 183) * RAD;
  const xi = y / (K0 * AH);
  const eta = (x - FE) / (K0 * AH);
  let xiP = xi, etaP = eta;
  for (let j = 1; j <= 6; j++) {
    const b = BETA[j - 1] as number;
    xiP -= b * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    etaP -= b * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const tP = Math.sin(xiP) / Math.sqrt(Math.sinh(etaP) ** 2 + Math.cos(xiP) ** 2);
  let t = tP;
  for (let i = 0; i < 8; i++) {
    const s = Math.sinh(E * Math.atanh((E * t) / Math.sqrt(1 + t * t)));
    const tPi = t * Math.sqrt(1 + s * s) - s * Math.sqrt(1 + t * t);
    const dt = ((tP - tPi) / Math.sqrt(1 + tPi * tPi)) * ((1 + (1 - E * E) * t * t) / ((1 - E * E) * Math.sqrt(1 + t * t)));
    t += dt;
    if (Math.abs(dt) < 1e-14) break;
  }
  const lat = Math.atan(t);
  const lam = Math.atan2(Math.sinh(etaP), Math.cos(xiP));
  return { lon: (lon0 + lam) / RAD, lat: lat / RAD };
}

/** Projiziert lon/lat in das angegebene System (UTM) bzw. gibt 4326 durch. */
export function project(lon: number, lat: number, crs: CrsId): { x: number; y: number } {
  if (crs === 'EPSG:4326') return { x: lon, y: lat };
  const r = lonLatToUtm(lon, lat, utmZoneOf(crs));
  return { x: r.x, y: r.y };
}

export function unproject(x: number, y: number, crs: CrsId): { lon: number; lat: number } {
  if (crs === 'EPSG:4326') return { lon: x, lat: y };
  return utmToLonLat(x, y, utmZoneOf(crs));
}
