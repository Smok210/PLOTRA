/**
 * Sonnenstand (NOAA-Näherung, Genauigkeit ≈ 0,1° – reicht für Schattenwurf und Besonnungsprüfung). Rein.
 * Zeit als UTC-Millisekunden (vom Aufrufer, z. B. UI), damit das Modul keine Uhr liest.
 */
const RAD = Math.PI / 180;

export interface SunPosition {
  /** Azimut, Grad im Uhrzeigersinn ab geografisch Nord */
  azimuthDeg: number;
  /** Höhe über dem Horizont, Grad */
  elevationDeg: number;
}

export function sunPosition(utcMs: number, lon: number, lat: number): SunPosition {
  const jd = utcMs / 86400000 + 2440587.5;
  const jc = (jd - 2451545) / 36525;
  const L0 = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360;
  const M = 357.52911 + jc * (35999.05029 - 0.0001537 * jc);
  const ecc = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc);
  const C =
    Math.sin(M * RAD) * (1.914602 - jc * (0.004817 + 0.000014 * jc)) +
    Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * jc) +
    Math.sin(3 * M * RAD) * 0.000289;
  const trueLong = L0 + C;
  const omega = 125.04 - 1934.136 * jc;
  const appLong = trueLong - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const meanObl = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60;
  const obl = meanObl + 0.00256 * Math.cos(omega * RAD);
  const decl = Math.asin(Math.sin(obl * RAD) * Math.sin(appLong * RAD));
  const y = Math.tan((obl / 2) * RAD) ** 2;
  const eqTime =
    4 / RAD *
    (y * Math.sin(2 * L0 * RAD) -
      2 * ecc * Math.sin(M * RAD) +
      4 * ecc * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) -
      0.5 * y * y * Math.sin(4 * L0 * RAD) -
      1.25 * ecc * ecc * Math.sin(2 * M * RAD));
  const minutes = ((utcMs % 86400000) + 86400000) % 86400000 / 60000;
  const trueSolarTime = (((minutes + eqTime + 4 * lon) % 1440) + 1440) % 1440;
  const hourAngle = trueSolarTime / 4 < 0 ? trueSolarTime / 4 + 180 : trueSolarTime / 4 - 180;
  const phi = lat * RAD;
  const cosZen = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(hourAngle * RAD);
  const zen = Math.acos(Math.min(1, Math.max(-1, cosZen)));
  let az = Math.acos(
    Math.min(1, Math.max(-1, (Math.sin(phi) * Math.cos(zen) - Math.sin(decl)) / (Math.cos(phi) * Math.sin(zen) || 1e-12))),
  ) / RAD;
  az = hourAngle > 0 ? (az + 180) % 360 : (540 - az) % 360;
  return { azimuthDeg: az, elevationDeg: 90 - zen / RAD };
}

/** Einheitsvektor zur Sonne im lokalen Rahmen (x Ost, y Nord, z oben), Gitter-Nord um `convergenceDeg` gedreht. */
export function sunVector(p: SunPosition, convergenceDeg = 0): { x: number; y: number; z: number } {
  const az = (p.azimuthDeg - convergenceDeg) * RAD;
  const el = p.elevationDeg * RAD;
  return { x: Math.sin(az) * Math.cos(el), y: Math.cos(az) * Math.cos(el), z: Math.sin(el) };
}
