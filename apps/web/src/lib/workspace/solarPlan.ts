// Belegungsplan für das Berichtsblatt „Solar“ (Nutzer 17.12.2026: „mit PV-Modulen“): Draufsicht nach Norden, alle Dachflächen
// hell, belegte Flächen kräftig umrandet, jedes Modul einzeln in der Farbe seines Ertrags (kWh/kWp), Maßstab und Nordpfeil.
// Weltlage: x Ost, y Nord (Meter). Reiner Text (SVG), damit er im Test und im Druck gleich aussieht.
import type { SolarResult } from './solar';
import { boundaryEdges, type PlacedModule } from './solarLayout';

export interface SolarPlanColors {
  roof: string;
  roofLine: string;
  usedLine: string;
  moduleLine: string;
  ink: string;
}

const f2 = (v: number) => (Math.round(v * 100) / 100).toString();

/** Ecken eines Moduls in der Draufsicht (x, y) */
export function moduleCorners(m: PlacedModule): [number, number][] {
  const ax = (m.a[0] * m.w) / 2, ay = (m.a[1] * m.w) / 2;
  const sx = (m.s[0] * m.h) / 2, sy = (m.s[1] * m.h) / 2;
  return [
    [m.x - ax - sx, m.y - ay - sy],
    [m.x + ax - sx, m.y + ay - sy],
    [m.x + ax + sx, m.y + ay + sy],
    [m.x - ax + sx, m.y - ay + sy]
  ];
}

/** SVG des Belegungsplans; `colorOf` gibt die Modulfarbe aus dem Ertrag der Fläche (kWh/kWp, null ohne Ertrag) */
export function solarPlanSVG(result: Pick<SolarResult, 'faces' | 'used'>, colorOf: (kwh: number | null) => string, C: SolarPlanColors): string | null {
  const faces = result.faces.filter((f) => f.kind !== 'terrace' && f.tris.length >= 9);
  if (!faces.length) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const f of faces)
    for (let i = 0; i + 2 < f.tris.length; i += 3) {
      const x = f.tris[i]!, y = f.tris[i + 1]!;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
  const w = maxX - minX, h = maxY - minY;
  const pad = Math.max(w, h) * 0.04 + 1.5;
  const foot = Math.max(w, h) * 0.08 + 3;
  // Strichstärken in Planmetern, am Maß des Plans
  const u = Math.max(w, h) / 400;
  const X = (x: number) => f2(x - minX + pad);
  const Y = (y: number) => f2(maxY - y + pad);
  const tri = (t: number[], i: number) => `M${X(t[i]!)} ${Y(t[i + 1]!)}L${X(t[i + 3]!)} ${Y(t[i + 4]!)}L${X(t[i + 6]!)} ${Y(t[i + 7]!)}Z`;
  const out: string[] = [];
  const vw = w + 2 * pad, vh = h + 2 * pad + foot;
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f2(vw)} ${f2(vh)}" preserveAspectRatio="xMidYMid meet" font-family="Funnel Sans, Helvetica, Arial, sans-serif">`);
  // Dachflächen: Dreiecke mit Kante in Flächenfarbe (keine sichtbaren Triangulationslinien), darüber die Außenkanten
  out.push(`<g fill="${C.roof}" stroke="${C.roof}" stroke-width="${f2(u * 0.6)}" stroke-linejoin="round">`);
  for (const f of faces) {
    let p = '';
    for (let i = 0; i + 8 < f.tris.length; i += 9) p += tri(f.tris, i);
    out.push(`<path d="${p}"/>`);
  }
  out.push('</g>');
  const used = new Set(result.used.map((x) => x.face.id));
  out.push(`<g fill="none" stroke-linecap="round">`);
  for (const f of faces) {
    const on = used.has(f.id);
    const p = boundaryEdges(f.tris).map(([a, b]) => `M${X(a[0])} ${Y(a[1])}L${X(b[0])} ${Y(b[1])}`).join('');
    out.push(`<path d="${p}" stroke="${on ? C.usedLine : C.roofLine}" stroke-width="${f2(u * (on ? 1.4 : 0.9))}"/>`);
  }
  out.push('</g>');
  // Module einzeln
  out.push(`<g stroke="${C.moduleLine}" stroke-width="${f2(u * 0.35)}" stroke-linejoin="round">`);
  for (const x of result.used) {
    let p = '';
    for (const m of x.modules) {
      const c = moduleCorners(m);
      p += `M${X(c[0]![0])} ${Y(c[0]![1])}L${X(c[1]![0])} ${Y(c[1]![1])}L${X(c[2]![0])} ${Y(c[2]![1])}L${X(c[3]![0])} ${Y(c[3]![1])}Z`;
    }
    if (p) out.push(`<path d="${p}" fill="${colorOf(x.face.kwh ?? null)}"/>`);
  }
  out.push('</g>');
  // Nordpfeil und Maßstab unten links
  const bar = niceBar(w);
  const s = foot * 0.3;
  const by = h + 2 * pad + foot * 0.5;
  out.push(`<g fill="${C.ink}">`);
  out.push(`<path d="M${f2(pad + s)} ${f2(by - s * 1.1)}L${f2(pad + s * 1.45)} ${f2(by + s * 0.6)}L${f2(pad + s)} ${f2(by + s * 0.3)}L${f2(pad + s * 0.55)} ${f2(by + s * 0.6)}Z"/>`);
  const bx = pad + s * 2.6;
  out.push(`<rect x="${f2(bx)}" y="${f2(by - s * 0.1)}" width="${f2(bar / 2)}" height="${f2(s * 0.2)}"/>`);
  out.push(`<rect x="${f2(bx + bar / 2)}" y="${f2(by - s * 0.1)}" width="${f2(bar / 2)}" height="${f2(s * 0.2)}" fill="none" stroke="${C.ink}" stroke-width="${f2(s * 0.05)}"/>`);
  out.push(`<text x="${f2(bx)}" y="${f2(by + s * 0.95)}" font-size="${f2(s * 0.5)}">0</text>`);
  out.push(`<text x="${f2(bx + bar)}" y="${f2(by + s * 0.95)}" font-size="${f2(s * 0.5)}" text-anchor="end">${bar} m</text>`);
  out.push('</g>');
  out.push('</svg>');
  return out.join('');
}

function niceBar(w: number): number {
  const target = w / 5;
  for (const s of [5, 10, 20, 25, 50, 100]) if (s >= target) return s;
  return 100;
}
