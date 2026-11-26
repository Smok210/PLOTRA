// Deckblatt des Berichts (Nutzer 26.11.2026, Variante „Blaupause“ in PLOTRA-Petrol): der Lageplan als feine weiße Linien auf
// der Farbfläche – Straßen als Doppellinie (Kante weiß, Innenseite in der Grundfarbe), Gebäude der Umgebung als Umriss, Bäume
// als Kreis, das Grundstück strichpunktiert, der Entwurf kräftig. Quelle der Umgebung ist die Grundkarte des Standort-Plans
// (SiteMapBase, Planmeter um base.origin); ohne sie zeichnet das Blatt nur, was das Szenario mitbringt (Umgebungsgebäude,
// Grundstück, Entwurf, Bäume). Das Grundstück sitzt rechts der Mitte, links bleibt Platz für Titel und Logos.

import type { SitePlanModel } from './sitePlan';
import type { SiteMapBase, StreetClass, Flat } from './siteMapTypes';
import { localToLonLat, lonLatToLocal } from '../util/geo';
import type { Point2 } from '../types';

export interface CoverPlanOptions {
  /** Seitengröße in px (Blattmaß 1400 × 990) */
  w: number;
  h: number;
  /** Grundfarbe (Innenseite der Straßen, Füllung des Entwurfs) */
  ground: string;
  /** Linienfarbe */
  ink: string;
  /** Grundkarte des Standort-Plans; Szenario-Koordinaten werden über `referencePoint` in deren Planmeter umgerechnet */
  base?: SiteMapBase | null;
  referencePoint?: [number, number] | null;
  /** Umgebungsgebäude des Szenarios (Szenario-Koordinaten), wenn keine Grundkarte da ist – ohne Reichweitengrenze */
  context?: { polygon: Point2[]; hidden?: boolean }[];
  /**
   * Grundrisse des Entwurfs (Nutzer 26.11.2026): je Gebäude mit Wohnungsteilung ein Regelgeschoss, Szenario-Koordinaten –
   * Wohnungen in ihrer Farbe, Treppenkerne hell, Wände weiß.
   */
  plans?: CoverFloorPlan[];
  /** Farbe der Treppenkerne */
  coreColor?: string;
}

type XY = [number, number];
export interface CoverFloorPlan {
  outline: XY[][];
  cores: XY[][];
  units: { rings: XY[][]; color: string }[];
}

/** Wandstärken (m): Außenwand, Innen- und Wohnungstrennwand */
const WALL_OUT = 0.4;
const WALL_IN = 0.25;

/** deckende Mischfarbe aus zwei #RRGGBB-Werten (Anteil t von b) */
function mix(a: string, b: string, t: number): string {
  const p = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return '#' + [0, 1, 2].map((i) => Math.round(p(a, i) * (1 - t) + p(b, i) * t).toString(16).padStart(2, '0')).join('');
}
function inside(x: number, y: number, pts: Point2[]): boolean {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i];
    const b = pts[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Straßenbreite in Metern je Klasse (Doppellinie); Wege einfach */
const STREET_W: Partial<Record<StreetClass, number>> = { motorway: 24, primary: 18, secondary: 15, tertiary: 12, residential: 9, service: 5.5, pedestrian: 6 };
const PATHS: StreetClass[] = ['path', 'cycleway', 'steps'];

const r1 = (v: number) => (Math.round(v * 10) / 10).toString();

export function coverPlanSVG(model: SitePlanModel, o: CoverPlanOptions): string {
  const base = o.base && o.referencePoint ? o.base : null;
  // Szenario → Planmeter der Grundkarte (oder unverändert ohne Grundkarte)
  const conv = (p: Point2): Point2 => {
    if (!base) return p;
    const [lon, lat] = localToLonLat(p, o.referencePoint!);
    return lonLatToLocal(lon, lat, base.origin);
  };
  // Grundstück; ohne Grundstücksgrenze die Baufelder (generative Zonen) als Umriss
  const siteOnly = model.shapes.filter((s) => s.layer === 'site');
  const site = (siteOnly.length ? siteOnly : model.shapes.filter((s) => s.layer === 'zone')).map((s) => s.pts.map(conv));
  const design = model.shapes.filter((s) => s.layer === 'building').map((s) => s.pts.map(conv));
  const own = site.length ? site : design;
  // Mittelpunkt und Größe des Grundstücks
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of own) for (const p of r) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  if (!Number.isFinite(x0)) {
    if (base) { x0 = y0 = -40; x1 = y1 = 40; } else return '';
  }
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const size = Math.max(40, x1 - x0, y1 - y0);
  // Maßstab: das Grundstück nimmt gut ein Drittel der Blatthöhe ein, höchstens 4,5 px/m – genug Umgebung mit Straßen ringsum
  const k = Math.max(0.9, Math.min(4.5, (o.h * 0.36) / size));
  const px = o.w * 0.64; // Grundstück rechts der Mitte
  const py = o.h * 0.5;
  const X = (x: number) => px + (x - cx) * k;
  const Y = (y: number) => py - (y - cy) * k;
  const halfW = o.w / k; // Planmeter, die sicher außerhalb liegen
  // im Ausschnitt: Rahmen der Linie überlappt ihn (auch lange Straßen, deren Enden beide außerhalb liegen)
  const inView = (f: Flat) => {
    let a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity;
    for (let i = 0; i + 1 < f.length; i += 2) { a0 = Math.min(a0, f[i]); a1 = Math.max(a1, f[i]); b0 = Math.min(b0, f[i + 1]); b1 = Math.max(b1, f[i + 1]); }
    return a1 > cx - halfW && a0 < cx + halfW && b1 > cy - halfW && b0 < cy + halfW;
  };
  const flatD = (f: Flat, close: boolean) => {
    let d = '';
    for (let i = 0; i + 1 < f.length; i += 2) d += `${i ? 'L' : 'M'}${r1(X(f[i]))} ${r1(Y(f[i + 1]))}`;
    return close ? d + 'Z' : d;
  };
  const ptsD = (pts: Point2[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${r1(X(p.x))} ${r1(Y(p.y))}`).join('') + 'Z';
  const lw = (m: number) => r1(Math.max(0.6, m * k));

  const out: string[] = [];
  out.push(`<g class="cover-plan" fill="none" stroke="${o.ink}" stroke-linejoin="round" stroke-linecap="round">`);
  if (base) {
    // Wasser und Flussläufe
    const water = base.water.filter(inView).map((f) => flatD(f, true)).join('');
    if (water) out.push(`<path d="${water}" stroke-width="0.9" stroke-opacity="0.7"/>`);
    // Straßen: erst alle Kanten (breit, Linienfarbe), dann alle Innenseiten (schmaler, Grundfarbe) – Kreuzungen verschmelzen
    const streets = base.streets.filter((s) => !s.tunnel && inView(s.pts));
    const byW = new Map<number, string>();
    let paths = '';
    for (const s of streets) {
      const w = STREET_W[s.cls];
      if (w) byW.set(w, (byW.get(w) ?? '') + flatD(s.pts, false));
      else if (PATHS.includes(s.cls)) paths += flatD(s.pts, false);
    }
    const ws = [...byW].sort((a, b) => b[0] - a[0]);
    for (const [w, d] of ws) out.push(`<path d="${d}" stroke-width="${r1(w * k + 2.4)}"/>`);
    for (const [w, d] of ws) out.push(`<path d="${d}" stroke="${o.ground}" stroke-width="${r1(w * k)}"/>`);
    if (paths) out.push(`<path d="${paths}" stroke-width="0.6" stroke-dasharray="3 3" stroke-opacity="0.6"/>`);
    // Bahn: feine Doppellinie mit Schwellen
    const rail = base.rail.filter((r) => r.kind !== 'subway' && inView(r.pts)).map((r) => flatD(r.pts, false)).join('');
    if (rail) out.push(`<path d="${rail}" stroke-width="${lw(3)}" stroke-dasharray="1 4" stroke-opacity="0.55"/>`);
    // Gebäude der Umgebung (ohne die unter dem Entwurf)
    // Gebäude verschnitten: erst alle Umrisse doppelt so breit, dann alle Flächen deckend darüber – Fugen zwischen
    // aneinandergebauten Häusern verschwinden, außen bleibt eine Linie. Gebäude unter dem Entwurf entfallen.
    const under = (f: Flat) => {
      let sx = 0, sy = 0, n = 0;
      for (let i = 0; i + 1 < f.length; i += 2) { sx += f[i]; sy += f[i + 1]; n++; }
      return n > 0 && design.some((d) => inside(sx / n, sy / n, d));
    };
    const bl = base.buildings.filter((b) => inView(b.ring) && !under(b.ring)).map((b) => flatD(b.ring, true)).join('');
    if (bl) out.push(`<path d="${bl}" stroke-width="2"/><path d="${bl}" fill="${o.ground}" stroke="none"/>`);
    // Bäume: Kreis mit innerem, gestricheltem Kreis (wie eine gezeichnete Krone)
    const tr = base.trees;
    let t1 = '';
    let t2 = '';
    const rr = Math.max(2.5, 4.5 * k);
    for (let i = 0; i + 1 < tr.length; i += 2) {
      if (Math.abs(tr[i] - cx) > halfW || Math.abs(tr[i + 1] - cy) > halfW) continue;
      const x = X(tr[i]);
      const y = Y(tr[i + 1]);
      if (x < -20 || x > o.w + 20 || y < -20 || y > o.h + 20) continue;
      t1 += `M${r1(x + rr)} ${r1(y)}a${r1(rr)} ${r1(rr)} 0 1 0 ${r1(-2 * rr)} 0a${r1(rr)} ${r1(rr)} 0 1 0 ${r1(2 * rr)} 0`;
      t2 += `M${r1(x + rr * 0.55)} ${r1(y)}a${r1(rr * 0.55)} ${r1(rr * 0.55)} 0 1 0 ${r1(-1.1 * rr)} 0a${r1(rr * 0.55)} ${r1(rr * 0.55)} 0 1 0 ${r1(1.1 * rr)} 0`;
    }
    if (t1) out.push(`<path d="${t1}" stroke-width="0.7" stroke-opacity="0.8"/><path d="${t2}" stroke-width="0.5" stroke-dasharray="1.5 2" stroke-opacity="0.6"/>`);
  } else {
    const rings = o.context ? o.context.filter((c) => !c.hidden && c.polygon.length >= 3).map((c) => c.polygon) : model.shapes.filter((s) => s.layer === 'context').map((s) => s.pts);
    const ctx = rings
      .filter((r) => {
        const m = r.reduce((a, p) => ({ x: a.x + p.x / r.length, y: a.y + p.y / r.length }), { x: 0, y: 0 });
        return Math.abs(m.x - cx) < halfW && Math.abs(m.y - cy) < halfW && !design.some((d) => inside(m.x, m.y, d));
      })
      .map(ptsD)
      .join('');
    const area = model.shapes.filter((s) => s.layer === 'road' || s.layer === 'park').map((s) => ptsD(s.pts)).join('');
    if (area) out.push(`<path d="${area}" stroke-width="1"/>`);
    if (ctx) out.push(`<path d="${ctx}" stroke-width="2"/><path d="${ctx}" fill="${o.ground}" stroke="none"/>`);
  }
  // Bäume des Entwurfs
  if (model.trees.length) {
    const rr = Math.max(2.5, 3.5 * k);
    const d = model.trees.map((p0) => { const p = conv(p0); return `M${r1(X(p.x) + rr)} ${r1(Y(p.y))}a${r1(rr)} ${r1(rr)} 0 1 0 ${r1(-2 * rr)} 0a${r1(rr)} ${r1(rr)} 0 1 0 ${r1(2 * rr)} 0`; }).join('');
    out.push(`<path d="${d}" stroke-width="0.7"/>`);
  }
  // Grundstück strichpunktiert, Entwurf kräftig mit leicht aufgehellter Füllung
  if (site.length) out.push(`<path d="${site.map(ptsD).join('')}" stroke-width="1.6" stroke-dasharray="12 5 2 5"/>`);
  // Entwurf verschnitten (Bauteile, Treppenhäuser, Anbauten ohne innere Linien): breiter Umriss, deckende Fläche darüber
  if (design.length) {
    const dd = design.map(ptsD).join('');
    out.push(`<path d="${dd}" stroke-width="3.2"/><path d="${dd}" fill="${mix(o.ground, o.ink, 0.18)}" stroke="none" class="cover-design"/>`);
  }
  // Grundrisse darüber: Geschossfläche weiß (Wände), Wohnungen und Kerne farbig, um die halbe Wandstärke eingerückt
  // (weißer Strich über dem Rand der Fläche); außen die Außenwand als weißer Rand
  const ringsD = (rs: XY[][]) => rs.map((r) => ptsD(r.map(([x, y]) => conv({ x, y })))).join('');
  for (const pl of o.plans ?? []) {
    const od = ringsD(pl.outline);
    if (od) out.push(`<path d="${od}" fill="${o.ink}" stroke-width="${r1(Math.max(1.2, WALL_OUT * 2 * k))}" fill-rule="evenodd" class="cover-floor"/>`);
    const byColor = new Map<string, string>();
    for (const u of pl.units) byColor.set(u.color, (byColor.get(u.color) ?? '') + ringsD(u.rings));
    const wall = r1(Math.max(0.8, WALL_IN * k));
    for (const [c, d] of byColor) out.push(`<path d="${d}" fill="${c}" stroke="${o.ink}" stroke-width="${wall}" fill-rule="evenodd"/>`);
    const cd = ringsD(pl.cores);
    if (cd) out.push(`<path d="${cd}" fill="${o.coreColor ?? o.ink}" stroke="${o.ink}" stroke-width="${wall}"/>`);
  }
  out.push('</g>');
  return out.join('');
}
