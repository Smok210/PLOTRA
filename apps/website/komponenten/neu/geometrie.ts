/*
 * Geometrie und Rechenhilfen der Modellszene (Konzept 86, 27.11.2026).
 * Daten: studie-daten.ts, aus der lokalen App erzeugt (Leipziger Straße 1, Dresden, Variante 1).
 * Koordinaten in Metern, x nach Osten, y nach Süden.
 */

import { BAEUME_ROH, BLOECKE_ROH, PARZELLE_ROH, UMGEBUNG_ROH, type P } from './studie-daten';

export type { P };
export type Koerper = { fp: P[]; geschosse: number; plan?: boolean; ab: number; bis: number; marke?: boolean };
export type Iso = (x: number, y: number, z?: number) => P;
export type Blick = { iso: Iso; dreh: (x: number, y: number) => P; zurueck: (X: number, Y: number) => P };

export const GESCHOSS = 3.1;

/* Echte Studie (studie-daten.ts): Grundstück, sechs Blöcke der U-Form, Umgebung und Bäume. */
export const PARZELLE: P[] = PARZELLE_ROH;

/** Blöcke wachsen nacheinander; der Hochpunkt (VIII) trägt die Marke. */
export const BLOCKRAND: Koerper[] = BLOECKE_ROH.map((b, i) => ({
  fp: b.fp, geschosse: b.geschosse, plan: true, ab: 0.3 + i * 0.03, bis: 0.6 + i * 0.035, marke: b.geschosse === Math.max(...BLOECKE_ROH.map((x) => x.geschosse)),
}));

export const UMGEBUNG: Koerper[] = UMGEBUNG_ROH.map((u, i) => ({
  fp: u.fp, geschosse: Math.max(1, u.hoehe / GESCHOSS), ab: 0.02 + (i % 6) * 0.015, bis: 0.16 + (i % 6) * 0.015,
}));

export const BAEUME = BAEUME_ROH;

export const RASTER = { x0: -80, x1: 80, y0: -80, y1: 80 };
export const MITTE: P = [0, 0];
/** Bildausschnitt der Szene (SVG-viewBox) */
export const VB = { x: -98, y: -78, b: 196, h: 124 };
export const VIEWBOX = `${VB.x} ${VB.y} ${VB.b} ${VB.h}`;

/* Isometrie: Blick von Südosten, größere x + y liegen vorn. Die Kamera dreht um die Grundstücksmitte (Winkel w). */
export const C = Math.cos(Math.PI / 6);
export function blickFuer(w: number): Blick {
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const dreh = (x: number, y: number): P => {
    const dx = x - MITTE[0];
    const dy = y - MITTE[1];
    return [MITTE[0] + dx * cw - dy * sw, MITTE[1] + dx * sw + dy * cw];
  };
  const iso: Iso = (x, y, z = 0) => {
    const [u, v] = dreh(x, y);
    return [(u - v) * C, (u + v) * 0.5 - z];
  };
  const zurueck = (X: number, Y: number): P => {
    const d = X / C;
    const sum = Y * 2;
    const u = (sum + d) / 2 - MITTE[0];
    const v = (sum - d) / 2 - MITTE[1];
    return [MITTE[0] + u * cw + v * sw, MITTE[1] - u * sw + v * cw];
  };
  return { iso, dreh, zurueck };
}

export const pfad = (pts: P[]) => `M${pts.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}Z`;
export const linie = (pts: P[]) => `M${pts.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}`;
export const glatt = (t: number) => t * t * (3 - 2 * t);
export const kurve = (t: number) => 1 - Math.pow(1 - t, 3);
export const abschnitt = (p: number, a: number, b: number) => Math.min(1, Math.max(0, (p - a) / (b - a)));
export const zahl = (v: number, n = 1) => v.toLocaleString('de-DE', { minimumFractionDigits: n, maximumFractionDigits: n });

/** Höhe zum Zeitpunkt p. Geplante Häuser wachsen Geschoss für Geschoss: kurzer Ruck, kurze Pause. */
export function hoehe(k: Koerper, p: number) {
  const t = abschnitt(p, k.ab, k.bis);
  if (!k.plan) return glatt(t) * k.geschosse * GESCHOSS;
  const g = t * k.geschosse;
  const i = Math.floor(g);
  if (i >= k.geschosse) return k.geschosse * GESCHOSS;
  return (i + glatt(Math.min(1, (g - i) * 2.4))) * GESCHOSS;
}

/* Schatten: tiefe Nachmittagssonne aus Westsüdwest (≈ 28°). Grundriss + Wandschleppen + verschobenes Dach. */
const SONNE_TAN = Math.tan((28 * Math.PI) / 180);
export function schattenTeile(k: Koerper, h: number, azimut: number, iso: Iso): string[] {
  if (h <= 0.05) return [];
  const l = h / SONNE_TAN;
  const sx = Math.cos(azimut) * l;
  const sy = Math.sin(azimut) * l;
  const fp = k.fp;
  const weg = fp.map(([x, y]) => [x + sx, y + sy] as P);
  const teile = [pfad(fp.map(([x, y]) => iso(x, y))), pfad(weg.map(([x, y]) => iso(x, y)))];
  fp.forEach((_, i) => {
    const j = (i + 1) % fp.length;
    teile.push(pfad([fp[i], fp[j], weg[j], weg[i]].map(([x, y]) => iso(x, y))));
  });
  return teile;
}

/** Licht aus Südwesten (warm): Wände, die zum Licht stehen, bekommen einen Hauch Signal. */
export const licht = (nx: number, ny: number) => nx * -0.71 + ny * 0.71;
export const ROEMISCH = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
