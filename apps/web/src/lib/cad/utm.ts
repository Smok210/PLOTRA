// UTM (ETRS89/WGS84, z. B. EPSG:25832/25833) ↔ geographische Koordinaten, Reihenentwicklung nach Snyder (mm-genau im Streifen).
// ETRS89 und WGS84 werden gleichgesetzt (Abweichung < 1 m, für Lagepläne belanglos).

const A = 6378137;
const F = 1 / 298.257222101;
const E2 = F * (2 - F);
const EP2 = E2 / (1 - E2);
const K0 = 0.9996;
const DEG = Math.PI / 180;

export const utmZoneOf = (lon: number) => Math.floor((lon + 180) / 6) + 1;
const centralMeridian = (zone: number) => (zone - 1) * 6 - 180 + 3;

/** Ostwert/Nordwert (Nordhalbkugel, ohne Zonenvorsatz) → [lon, lat] */
export function utmToLonLat(e: number, n: number, zone: number): [number, number] {
  const x = e - 500000;
  const m = n / K0;
  const mu = m / (A * (1 - E2 / 4 - (3 * E2 * E2) / 64 - (5 * E2 * E2 * E2) / 256));
  const s = Math.sqrt(1 - E2);
  const e1 = (1 - s) / (1 + s);
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * e1 ** 3) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * e1 ** 4) / 32) * Math.sin(4 * mu) +
    ((151 * e1 ** 3) / 96) * Math.sin(6 * mu) +
    ((1097 * e1 ** 4) / 512) * Math.sin(8 * mu);
  const sin = Math.sin(phi1);
  const cos = Math.cos(phi1);
  const tan = Math.tan(phi1);
  const c1 = EP2 * cos * cos;
  const t1 = tan * tan;
  const w = 1 - E2 * sin * sin;
  const n1 = A / Math.sqrt(w);
  const r1 = (A * (1 - E2)) / (w * Math.sqrt(w));
  const d = x / (n1 * K0);
  const lat =
    phi1 -
    ((n1 * tan) / r1) * ((d * d) / 2 - ((5 + 3 * t1 + 10 * c1 - 4 * c1 * c1 - 9 * EP2) * d ** 4) / 24 + ((61 + 90 * t1 + 298 * c1 + 45 * t1 * t1 - 252 * EP2 - 3 * c1 * c1) * d ** 6) / 720);
  const lon = (d - ((1 + 2 * t1 + c1) * d ** 3) / 6 + ((5 - 2 * c1 + 28 * t1 - 3 * c1 * c1 + 8 * EP2 + 24 * t1 * t1) * d ** 5) / 120) / cos;
  return [centralMeridian(zone) + lon / DEG, lat / DEG];
}

/** [lon, lat] → Ostwert/Nordwert im Streifen `zone` (für Tests und die Gegenprobe) */
export function lonLatToUtm(lon: number, lat: number, zone = utmZoneOf(lon)): [number, number] {
  const phi = lat * DEG;
  const sin = Math.sin(phi);
  const cos = Math.cos(phi);
  const tan = Math.tan(phi);
  const n = A / Math.sqrt(1 - E2 * sin * sin);
  const t = tan * tan;
  const c = EP2 * cos * cos;
  const a = cos * (lon - centralMeridian(zone)) * DEG;
  const m =
    A *
    ((1 - E2 / 4 - (3 * E2 * E2) / 64 - (5 * E2 ** 3) / 256) * phi -
      ((3 * E2) / 8 + (3 * E2 * E2) / 32 + (45 * E2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * E2 * E2) / 256 + (45 * E2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * E2 ** 3) / 3072) * Math.sin(6 * phi));
  const e = K0 * n * (a + ((1 - t + c) * a ** 3) / 6 + ((5 - 18 * t + t * t + 72 * c - 58 * EP2) * a ** 5) / 120) + 500000;
  const north = K0 * (m + n * tan * ((a * a) / 2 + ((5 - t + 9 * c + 4 * c * c) * a ** 4) / 24 + ((61 - 58 * t + t * t + 600 * c - 330 * EP2) * a ** 6) / 720));
  return [e, north];
}

/**
 * Sieht der Punkt (Meter) nach UTM in Mitteleuropa aus? Ostwert 100 000…900 000 (auch mit Zonenvorsatz 28…38, z. B.
 * 32 500 000), Nordwert 4,5…6,6 Mio. Gibt die Zone aus dem Vorsatz zurück (sonst null) und den Ostwert ohne Vorsatz.
 */
export function utmLike(x: number, y: number): { zone: number | null } | null {
  if (!(y > 4_500_000 && y < 6_600_000)) return null;
  if (x > 100_000 && x < 900_000) return { zone: null };
  const z = Math.floor(x / 1_000_000);
  const rest = x - z * 1_000_000;
  if (z >= 28 && z <= 38 && rest > 100_000 && rest < 900_000) return { zone: z };
  return null;
}
