// Sonnenstand nach NOAA (Spencer/Meeus-Näherung), Genauigkeit < 0.5° – ausreichend für Schatten/Sonnenstunden.

const DEG = Math.PI / 180;

export interface SunPosition {
  /** Azimut in Grad, 0 = Nord, im Uhrzeigersinn (90 = Ost). */
  azimuth: number;
  /** Höhe über Horizont in Grad. */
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
 * Lokale Sonnenzeit-Näherung: Ortszeit = UTC + lon/15 h.
 * Für die UI („15:00“) wird die Uhrzeit als mittlere Ortszeit des Projektstandorts interpretiert,
 * auf volle Stunden der Zeitzone gerundet (keine Zeitzonendatenbank offline).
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
