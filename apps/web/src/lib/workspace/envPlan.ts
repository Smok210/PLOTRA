// Umweltblatt im Bericht (Nutzer 17.12.2026: „sieht noch viel zu kompliziert aus und passt nicht auf das Blatt“): statt einer
// Tabelle je Abschnitt und Fassade zwei kleine Pläne mit Farbsaum (Lärm, Besonnung) und wenige Kennzahlen.
import type { BuildingObject, Point2 } from '../types';
import { transformPoints } from '../util/geo';
import { buildingParts } from './sitePlan';
import {
  effective,
  facadeBandQuads,
  facadeEdges,
  facadeSidesOf,
  noiseClassOf,
  sunBandOf,
  type NoiseClass,
  type SiteEnvironment,
  type SunBand
} from './environment';

const n2 = (v: number) => (Math.round(v * 100) / 100).toString();

export interface EnvPlanColors {
  building: string;
  line: string;
  ink: string;
}

/**
 * Draufsicht eines Gebäudes, Norden oben, mit farbigem Saum vor jeder Fassade (Lärmklasse bzw. Sonnenstunden am 21.3.).
 * null, wenn keine Fassade einen Wert hat.
 */
export function envPlanSVG(b: BuildingObject, env: SiteEnvironment | null | undefined, mode: 'noise' | 'sun', C: EnvPlanColors, title = ''): string | null {
  const bands = facadeBandQuads(b, env, mode, 0.5, 3.5);
  if (!bands.length) return null;
  const T = (pts: Point2[]) => transformPoints(pts, b.transformation);
  const parts = buildingParts(b)?.map((p) => p.pts) ?? [];
  const quads = bands.map((x) => ({ color: x.color, pts: T(x.quad) }));
  const all = [...parts, ...quads.map((q) => q.pts)].flat();
  const minX = Math.min(...all.map((p) => p.x));
  const maxX = Math.max(...all.map((p) => p.x));
  const minY = Math.min(...all.map((p) => p.y));
  const maxY = Math.max(...all.map((p) => p.y));
  const pad = Math.max(maxX - minX, maxY - minY) * 0.06 + 2;
  const w = maxX - minX + pad * 2;
  const h = maxY - minY + pad * 2;
  const u = Math.max(w, h) / 100;
  const d = (pts: Point2[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${n2(p.x)} ${n2(-p.y)}`).join('') + 'Z';
  const out: string[] = [];
  out.push(`<svg viewBox="${n2(minX - pad)} ${n2(-maxY - pad)} ${n2(w)} ${n2(h)}" preserveAspectRatio="xMidYMid meet" role="img"${title ? ` aria-label="${title.replace(/"/g, '&quot;')}"` : ''}>`);
  out.push(`<g stroke="none">`);
  for (const q of quads) out.push(`<path d="${d(q.pts)}" fill="${q.color}"/>`);
  out.push('</g>');
  out.push(`<g fill="${C.building}" stroke="${C.line}" stroke-width="${n2(u * 0.35)}" stroke-linejoin="round">`);
  for (const p of parts) out.push(`<path d="${d(p)}"/>`);
  out.push('</g>');
  // Nordpfeil oben rechts
  const s = u * 4;
  const cx = minX - pad + w - s;
  const cy = -maxY - pad + s * 0.6;
  out.push(
    `<g transform="translate(${n2(cx)} ${n2(cy)})" fill="${C.ink}"><path d="M0 0 ${n2(s * 0.4)} ${n2(s * 1.2)} 0 ${n2(s * 0.95)} ${n2(-s * 0.4)} ${n2(s * 1.2)}Z"/>` +
      `<text x="0" y="${n2(s * 1.2 + u * 3.4)}" font-size="${n2(u * 3.2)}" font-weight="600" text-anchor="middle">N</text></g>`
  );
  out.push('</svg>');
  return out.join('');
}

export interface EnvSummary {
  facades: number;
  /** Fassaden je Lärmklasse */
  noise: Partial<Record<NoiseClass, number>>;
  /** lautester Pegel (dB(A)) */
  loudestDb: number | null;
  /** Fassaden je Besonnungsstufe (21.3.) */
  sun: Partial<Record<SunBand, number>>;
  sunMin: number | null;
  sunMax: number | null;
}

/** Kennzahlen über alle Fassaden eines Gebäudes (wirksame Werte: Korrektur vor Dienst) */
export function envSummary(b: BuildingObject, env: SiteEnvironment | null | undefined): EnvSummary {
  const edges = facadeEdges(b);
  const n = b.detailing.type === 'detailed' ? b.detailing.blocks.length : 0;
  const s: EnvSummary = { facades: 0, noise: {}, loudestDb: null, sun: {}, sunMin: null, sunMax: null };
  for (let i = 0; i < n; i++)
    for (const side of facadeSidesOf(edges, i)) {
      s.facades++;
      const no = effective(b, env, i, 'sideNoise', side).value;
      const c = noiseClassOf(no);
      if (c) s.noise[c] = (s.noise[c] ?? 0) + 1;
      if (typeof no?.levelDbA === 'number') s.loudestDb = Math.max(s.loudestDb ?? -Infinity, no.levelDbA);
      const h = effective(b, env, i, 'sideSun', side).value?.hours21Mar;
      if (typeof h === 'number') {
        const band = sunBandOf(h);
        s.sun[band] = (s.sun[band] ?? 0) + 1;
        s.sunMin = Math.min(s.sunMin ?? Infinity, h);
        s.sunMax = Math.max(s.sunMax ?? -Infinity, h);
      }
    }
  return s;
}
