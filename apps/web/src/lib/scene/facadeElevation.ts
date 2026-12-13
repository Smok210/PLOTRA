// Fassadenansichten (Dok. 76 §12, Stufe 1): orthogonale Ansicht eines Gebäudes je Hauptrichtung als Vektorzeichnung, aus denselben
// Bauteilen wie das 3D (FacadeRecord aus composeFacade, Symbolteile aus facadeDesign.resolveParts).
//
// Blickrichtungen: die Hauptachse des Gebäudes (Flächennormale mit dem größten Wandanteil, modulo 90°) und ihre drei Drehungen um
// 90° – so liegen die Hauptfassaden parallel zur Zeichenebene. Benannt nach der Himmelsrichtung der gezeigten Fassade.
//
// Zeichnen: Maleralgorithmus von hinten nach vorn. Jede Wandfläche ist ein Pfad mit ihren Aussparungen als Löchern (gerade/ungerade);
// hinter jedem Loch liegt die Laibung (dunkel), davor die Bauteile des Symbols. Schräg gesehene Flächen werden verkürzt und leicht
// abgedunkelt. Gelände ist eben angenommen (±0,00 = Geländeoberkante am Gebäude).

import type { PtM } from '../workspace/floorPlanDto';
import type { FacadeRecord } from './facade3d';
import { finishParts, isLoud, isOutlineShape, matOf, partMat, partOutline, partsFor, resolveParts, wallFor, type ResolvedDesign } from './facadeDesign';
import { bearingOf, compassOf, distinctOpenings, type Compass } from './facadeStats';
import { castShadows, jointColor, matPattern, revealShadow, SHADOW, type Caster, type Receiver, type ShadowPoly } from './facadeShade';

import { PAL } from '../palette.gen';
const dot = (p: PtM, q: PtM) => p.x * q.x + p.y * q.y;
const add = (p: PtM, q: PtM, s = 1): PtM => ({ x: p.x + q.x * s, y: p.y + q.y * s });

/** Zeichenelement in Ansichtskoordinaten (X nach rechts, Z nach oben, Meter); `rings` mit Löchern (gerade/ungerade) */
export interface ElevPrim {
  rings: [number, number][][];
  fill: string;
  stroke?: string;
  /** Strichstärke in Metern (wird beim Zeichnen in Pixel umgerechnet, mindestens 0,5 px) */
  sw?: number;
  opacity?: number;
  depth: number;
  /** Wandmaterial (Fugenbild, facadeShade.matPattern) */
  mat?: string;
}
export interface ElevationView {
  /** Blickrichtung = Normale der gezeigten Fassade (gebäudelokal), Betrachter steht davor */
  dir: PtM;
  compass: Compass;
  bearing: number;
  prims: ElevPrim[];
  /** Ausdehnung der Zeichnung */
  x0: number;
  x1: number;
  top: number;
  /** Geschossebenen (Oberkante Rohdecke) und Dach- bzw. Attikaoberkante */
  levels: number[];
  parapetTop: number;
  /** Nachbargebäude als Umriss (Straßenabwicklung, Dok. 76 §21): Lage längs der Ansicht und Höhe */
  neighbours?: { x0: number; x1: number; h: number }[];
  /** Schlagschatten (45° von links oben) und Laibungsschatten; gezeichnet nach allen Elementen bis zur Tiefe `front` */
  shadows: ShadowPoly[];
  front: number;
}

function mix(hex: string, k: number, to = 0): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s: number) => Math.round(((n >> s) & 255) * (1 - k) + to * k);
  return `#${[16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('')}`;
}
const LINE = PAL.graphite100;
const REVEAL = PAL.graphite75;

/** Hauptrichtung der Wände (Winkel der Normale in rad, modulo 90°), nach Fläche gewichtet */
export function mainAxis(rec: FacadeRecord): number {
  const bins = new Float64Array(90);
  for (const w of rec.walls) {
    const a = (Math.atan2(w.face.n.y, w.face.n.x) * 180) / Math.PI;
    bins[((Math.round(a) % 90) + 90) % 90] += (w.s1 - w.s0) * (w.z1 - w.z0);
  }
  // geglättet (±2°), damit leicht schiefe Ecken die Achse nicht teilen
  let best = 0, bestV = -1;
  for (let i = 0; i < 90; i++) {
    let v = 0;
    for (let k = -2; k <= 2; k++) v += bins[(i + k + 90) % 90]! * (3 - Math.abs(k));
    if (v > bestV) { bestV = v; best = i; }
  }
  return (best * Math.PI) / 180;
}

/** Ansicht in Blickrichtung `dir` (Normale der gezeigten Fassade) */
export function elevationView(rec: FacadeRecord, design: ResolvedDesign, dir: PtM, rotationDeg = 0): ElevationView {
  const r: PtM = { x: -dir.y, y: dir.x }; // nach rechts, von außen gesehen (wie `place` in facade3d.ts)
  const X = (p: PtM) => dot(p, r);
  const D = (p: PtM) => dot(p, dir);
  const T = rec.reveal;
  const prims: ElevPrim[] = [];
  const shade = (n: PtM) => Math.max(0, Math.min(0.35, (1 - dot(n, dir)) * 0.4));
  const seen = (n: PtM) => dot(n, dir) > 0.05;
  const rect = (xa: number, xb: number, z0: number, z1: number): [number, number][] => [[Math.min(xa, xb), z0], [Math.max(xa, xb), z0], [Math.max(xa, xb), z1], [Math.min(xa, xb), z1]];
  let x0 = Infinity, x1 = -Infinity;
  // Schatten: Empfänger (Wandflächen) und Werfer (Körper vor ihnen)
  const receivers: Receiver[] = [];
  const casters: Caster[] = [];
  const shadows: ShadowPoly[] = [];
  const FAR = -1e9;
  /** Wandscheibe: Empfänger und, wo sie vor einer anderen steht, Werfer (Körper bis weit nach hinten) */
  const plane = (xa: number, xb: number, z0: number, z1: number, d: number) => {
    const a = Math.min(xa, xb), b = Math.max(xa, xb);
    receivers.push({ x0: a, x1: b, z0, z1, depth: d });
    casters.push({ pts: [[a, z0, d], [b, z0, d], [b, z1, d], [a, z1, d], [a, z0, FAR], [b, z0, FAR], [b, z1, FAR], [a, z1, FAR]] });
  };
  const ext = (...xs: number[]) => { for (const x of xs) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); } };

  // Wände mit Aussparungen
  for (const w of rec.walls) {
    if (!seen(w.face.n)) continue;
    const f = w.face;
    const pa = add(add(f.a, f.u, w.e0), f.n, T), pb = add(add(f.a, f.u, w.e1), f.n, T);
    ext(X(pa), X(pb));
    const holes = rec.cuts
      .filter((c) => c.face === f && c.z1 > w.z0 + 1e-3 && c.z0 < w.z1 - 1e-3 && c.s1 > w.s0 + 1e-3 && c.s0 < w.s1 - 1e-3)
      .map((c) => rect(X(add(add(f.a, f.u, Math.max(c.s0, w.s0)), f.n, T)), X(add(add(f.a, f.u, Math.min(c.s1, w.s1)), f.n, T)), Math.max(c.z0, w.z0), Math.min(c.z1, w.z1)));
    const dw = (D(pa) + D(pb)) / 2;
    prims.push({ rings: [rect(X(pa), X(pb), w.z0, w.z1), ...holes], fill: mix(matOf(w.mat).color, shade(f.n)), depth: dw, mat: w.mat });
    plane(X(pa), X(pb), w.z0, w.z1, dw);
  }
  // Attika und Abdeckung
  for (const p of rec.parapets) {
    if (!seen(p.face.n)) continue;
    const f = p.face;
    const pa = add(add(f.a, f.u, p.e0), f.n, T), pb = add(add(f.a, f.u, p.e1), f.n, T);
    ext(X(pa), X(pb));
    const d = (D(pa) + D(pb)) / 2;
    prims.push({ rings: [rect(X(pa), X(pb), p.z0, p.z1 - 0.035)], fill: mix(matOf(p.mat).color, shade(f.n)), depth: d, mat: p.mat });
    plane(X(pa), X(pb), p.z0, p.z1, d);
    prims.push({ rings: [rect(X(pa), X(pb), p.z1 - 0.035, p.z1)], fill: matOf('sill').color, stroke: LINE, sw: 0.015, depth: d + 0.03 });
  }
  // Öffnungen: Laibung hinter dem Loch, Bauteile des Symbols davor
  for (const o of distinctOpenings(rec)) {
    if (!seen(o.n)) continue;
    const H = o.z1 - o.z0;
    const P = (x: number, y: number) => add(add(o.a, o.u, x), o.n, y);
    const base = D(P(o.L / 2, 0));
    // Balkon: kein Loch dahinter
    if (o.kind !== 'balcony') {
      prims.push({ rings: [rect(X(P(0, 0)), X(P(o.L, 0)), o.z0, o.z1)], fill: o.kind === 'loggia' ? matOf('recess').color : REVEAL, depth: base - 0.001 });
      // Laibungsschatten: so tief wie Wandschicht und Anschlag, in der Loggia ihre Tiefe
      const xa = Math.min(X(P(0, 0)), X(P(o.L, 0))), xb = Math.max(X(P(0, 0)), X(P(o.L, 0)));
      const ring = dot(o.n, dir) > 0.9 ? revealShadow(xa, xb, o.z0, o.z1, o.kind === 'loggia' ? Math.max(T, o.depth) : T + 0.06) : null;
      if (ring) shadows.push({ ring });
    }
    else ext(X(P(0, o.depth)), X(P(o.L, o.depth)));
    if (o.kind === 'loggia' || !o.group) continue;
    const wm = wallFor(design, o.zone, o.side, o.front);
    const sym = finishParts(partsFor(design, o.group, o.zone, o.side, o.front, isLoud(design.noise, o.noise)), o.kind, o.L, H, design.division, o.at ?? null);
    for (const b of resolveParts(sym, o.L, H, o.depth, { guard: !!o.at && !o.at.transom, sill: o.sill })) {
      const y = Math.max(b.y0, b.y1, b.yt0, b.yt1);
      const xa = X(P(b.x0, y)), xb = X(P(b.x1, y));
      const z0 = o.z0 + b.z0, z1 = o.z0 + b.z1;
      const mat = matOf(partMat(b.part.mat, wm));
      let rings: [number, number][][];
      const ol = isOutlineShape(b.part.shape) ? partOutline(b) : null;
      if (!b.part.shape) rings = [rect(xa, xb, z0, z1)];
      else if (ol) rings = [ol.map(([x, z]) => [X(P(x, y)), o.z0 + z] as [number, number])];
      else if (isOutlineShape(b.part.shape)) continue;
      else {
        const cx = (xa + xb) / 2, cz = (z0 + z1) / 2, rx = Math.abs(xb - xa) / 2, rz = (z1 - z0) / 2;
        const ell = (k: number) => Array.from({ length: 36 }, (_, i) => [cx + Math.cos((i * Math.PI) / 18) * rx * k, cz + Math.sin((i * Math.PI) / 18) * rz * k] as [number, number]);
        if (b.part.shape === 'round') rings = [ell(1)];
        else if (b.part.shape === 'roundHole') rings = [rect(xa, xb, z0, z1), ell(1)];
        else rings = [ell(1), ell(Math.max(0, 1 - (b.part.ring ?? 0.06) / Math.max(1e-3, Math.min(rx, rz))))];
      }
      const glassy = mat.look !== 'opaque';
      prims.push({ rings, fill: glassy ? mat.color : mix(mat.color, shade(o.n) * 0.6), stroke: glassy ? undefined : LINE, sw: 0.008, opacity: mat.look === 'clear' ? 0.55 : undefined, depth: base + y * dot(o.n, dir) + 1e-4 });
    }
  }
  // Gliederung: Sockel, Geschossbänder, Lisenen, Gesims
  for (const t of rec.trims) {
    if (!seen(t.face.n)) continue;
    const f = t.face;
    const pa = add(add(f.a, f.u, t.s0), f.n, T + t.out), pb = add(add(f.a, f.u, t.s1), f.n, T + t.out);
    ext(X(pa), X(pb));
    const dt = (D(pa) + D(pb)) / 2;
    prims.push({ rings: [rect(X(pa), X(pb), t.z0, t.z1)], fill: mix(matOf(t.mat).color, shade(f.n)), stroke: LINE, sw: 0.008, depth: dt, mat: t.mat });
    if (t.out > 0.005) {
      const a = Math.min(X(pa), X(pb)), b = Math.max(X(pa), X(pb));
      casters.push({ pts: [[a, t.z0, dt], [b, t.z0, dt], [b, t.z1, dt], [a, t.z1, dt], [a, t.z0, dt - t.out], [b, t.z0, dt - t.out], [b, t.z1, dt - t.out], [a, t.z1, dt - t.out]] });
    }
  }
  // Balkonplatten, Laubengänge und Geländer
  const railFill = rec.railing === 'solid' ? matOf(rec.wall).color : rec.railing === 'bars' ? matOf('rail').color : matOf('railGlass').color;
  for (const s of rec.slabs) {
    const xs = s.ring.map(X), ds = s.ring.map(D);
    ext(...xs);
    prims.push({ rings: [rect(Math.min(...xs), Math.max(...xs), s.z - 0.22, s.z)], fill: matOf('slab').color, stroke: LINE, sw: 0.012, depth: Math.max(...ds) + 0.002 });
    casters.push({ pts: s.ring.flatMap((p) => [[X(p), s.z - 0.22, D(p)], [X(p), s.z, D(p)]] as [number, number, number][]) });
    for (const [p, q] of s.rails) {
      const xa = X(p), xb = X(q);
      // Geländerfeld als Werfer (auch die seitlichen, quer zur Ansicht): Glas und Stäbe lassen Licht durch (heller Schatten)
      casters.push({ pts: [[xa, s.z, D(p)], [xa, s.z + 1, D(p)], [xb, s.z, D(q)], [xb, s.z + 1, D(q)]], ...(rec.railing === 'solid' ? {} : { light: true }) });
      if (Math.abs(xb - xa) < 0.05) continue;
      const d = Math.max(D(p), D(q)) + 0.003;
      if (rec.railing === 'bars') {
        prims.push({ rings: [rect(xa, xb, s.z + 0.96, s.z + 1.0)], fill: railFill, depth: d });
        const n = Math.max(1, Math.round(Math.abs(xb - xa) / 0.125));
        for (let i = 0; i <= n; i++) {
          const x = Math.min(xa, xb) + (i * Math.abs(xb - xa)) / n;
          prims.push({ rings: [rect(x - 0.008, x + 0.008, s.z + 0.06, s.z + 0.96)], fill: railFill, depth: d });
        }
      } else {
        prims.push({ rings: [rect(xa, xb, s.z, s.z + 1.0)], fill: railFill, stroke: LINE, sw: 0.01, opacity: rec.railing === 'glass' ? 0.55 : undefined, depth: d });
      }
    }
  }
  prims.sort((a, b) => a.depth - b.depth);
  shadows.push(...castShadows(casters, receivers));
  const front = receivers.length ? Math.max(...receivers.map((r) => r.depth)) + 0.005 : Infinity;
  const levels = [...new Set(rec.levels.flatMap((l) => [Math.round(l.z * 100) / 100]))].sort((a, b) => a - b);
  const parapetTop = Math.max(rec.top, ...rec.parapets.map((p) => p.z1));
  return { dir, compass: compassOf(dir, rotationDeg), bearing: bearingOf(dir, rotationDeg), prims, x0: Number.isFinite(x0) ? x0 : 0, x1: Number.isFinite(x1) ? x1 : 0, top: rec.top, levels, parapetTop, shadows, front };
}

/**
 * Vier Ansichten eines Gebäudes: zuerst die beiden Fassaden der Längsrichtung (die nach Süden zuerst), dann die Stirnseiten.
 * Ansichten ohne sichtbare Wand entfallen.
 */
export function elevationViews(rec: FacadeRecord, design: ResolvedDesign, rotationDeg = 0): ElevationView[] {
  if (!rec.walls.length) return [];
  const a = mainAxis(rec);
  const dirs = [0, 1, 2, 3].map((k) => ({ x: Math.cos(a + (k * Math.PI) / 2), y: Math.sin(a + (k * Math.PI) / 2) }));
  const views = dirs.map((d) => elevationView(rec, design, d, rotationDeg)).filter((v) => v.prims.length && v.x1 - v.x0 > 0.1);
  const width = (v: ElevationView) => v.x1 - v.x0;
  const south = (v: ElevationView) => Math.abs(((v.bearing - 180 + 540) % 360) - 180);
  // Paare gegenüberliegender Ansichten; das breitere Paar zuerst, darin die südlichere Fassade
  const pairs = [views.filter((v) => [0, 2].some((k) => dot(v.dir, dirs[k]!) > 0.99)), views.filter((v) => [1, 3].some((k) => dot(v.dir, dirs[k]!) > 0.99))];
  pairs.sort((p, q) => Math.max(0, ...q.map(width)) - Math.max(0, ...p.map(width)));
  return pairs.flatMap((p) => [...p].sort((u, v) => south(u) - south(v)));
}

/** wie weit die Abwicklung links und rechts über das Gebäude hinaus Nachbarn zeigt (m) */
export const NEIGHBOUR_REACH = 25;
/** Abstand der Vorderkante eines Nachbarn von der Fassadenflucht, bis zu dem er in der Abwicklung erscheint (m) */
const NEIGHBOUR_DEPTH = 12;

/**
 * Nachbargebäude in die Ansichten legen (Dok. 76 §21): Umrisse der Umgebungsgebäude (gebäudelokal), deren Vorderkante etwa in der
 * Flucht der Fassade liegt (±12 m) und die überwiegend neben dem Gebäude stehen; höchstens sechs, Überdeckungen ausgedünnt. Die
 * Zeichnung wird bis zu 25 m nach links und rechts erweitert; was darüber hinausreicht, wird abgeschnitten.
 */
export function addNeighbours(views: ElevationView[], rec: FacadeRecord, solids: readonly { polygon: readonly PtM[]; height: number }[]): void {
  if (!solids.length) return;
  const pts = rec.walls.flatMap((w) => [w.face.a, { x: w.face.a.x + w.face.u.x * w.face.L, y: w.face.a.y + w.face.u.y * w.face.L }]);
  for (const v of views) {
    const r: PtM = { x: -v.dir.y, y: v.dir.x };
    const front = Math.max(...pts.map((p) => dot(p, v.dir)));
    const lo = v.x0 - NEIGHBOUR_REACH, hi = v.x1 + NEIGHBOUR_REACH;
    const cand: { x0: number; x1: number; h: number; d: number }[] = [];
    for (const s of solids) {
      if (s.polygon.length < 3 || s.height < 1) continue;
      const xs = s.polygon.map((p) => dot(p, r)), dd = s.polygon.map((p) => dot(p, v.dir));
      // Vorderkante des Nachbarn etwa in der Flucht der Fassade
      const df = Math.max(...dd);
      if (Math.abs(df - front) > NEIGHBOUR_DEPTH) continue;
      const a = Math.max(lo, Math.min(...xs)), b = Math.min(hi, Math.max(...xs));
      if (b - a < 2) continue;
      // überwiegend neben dem Gebäude (sonst steht er davor oder dahinter)
      const over = Math.max(0, Math.min(b, v.x1) - Math.max(a, v.x0));
      if (over > 0.3 * (b - a)) continue;
      cand.push({ x0: a, x1: b, h: s.height, d: Math.abs(df - front) });
    }
    // nächstgelegene zuerst; was sich mit einem schon gezeichneten Nachbarn zur Hälfte deckt, entfällt
    const out: { x0: number; x1: number; h: number }[] = [];
    for (const c of cand.sort((p, q) => p.d - q.d)) {
      if (out.some((o) => Math.min(o.x1, c.x1) - Math.max(o.x0, c.x0) > 0.5 * (c.x1 - c.x0))) continue;
      out.push({ x0: c.x0, x1: c.x1, h: c.h });
      if (out.length >= 6) break;
    }
    if (!out.length) continue;
    v.neighbours = out.sort((p, q) => p.x0 - q.x0);
    v.x0 = Math.min(v.x0, ...out.map((n) => n.x0));
    v.x1 = Math.max(v.x1, ...out.map((n) => n.x1));
  }
}

/** Maßstab, der eine Ausdehnung von `m` Metern auf `mm` Millimeter Papier bringt: nächster üblicher Wert darüber */
export function niceScale(m: number, mm: number): number {
  const need = (m * 1000) / Math.max(1e-6, mm);
  return [50, 100, 200, 250, 500, 1000, 2000].find((s) => s >= need) ?? Math.ceil(need / 1000) * 1000;
}

export interface ElevationSvgOptions {
  /** Pixel je Meter (für alle Ansichten eines Blatts gleich) */
  pxPerM: number;
  width: number;
  height: number;
  /** linker Rand für die Höhenkoten (px) */
  margin?: number;
  idPrefix: string;
}

const f2 = (v: number) => (Math.abs(v) < 0.005 ? '±0,00' : `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(2).replace('.', ',')}`);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** SVG einer Ansicht (ohne Überschrift): Zeichnung, Geländeoberkante, Geschosslinien und Höhenkoten links */
export function elevationSvg(v: ElevationView, o: ElevationSvgOptions): string {
  const m = o.margin ?? 64;
  const k = o.pxPerM;
  const ground = o.height - 22;
  // waagerecht in der Mitte des Rahmens
  const cx = m + (o.width - m - 8) / 2;
  const mid = (v.x0 + v.x1) / 2;
  const px = (x: number) => cx + (x - mid) * k;
  const pz = (z: number) => ground - z * k;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${o.width} ${o.height}" width="100%" height="100%" font-family="Geist Variable, Geist, sans-serif">`);
  out.push(`<defs><pattern id="${o.idPrefix}-gr" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="${PAL.graphite50}" stroke-width="1"/></pattern></defs>`);
  const gx0 = px(v.x0) - 18, gx1 = px(v.x1) + 18;
  // Geschosslinien (dünn, gestrichelt) hinter der Zeichnung
  for (const z of v.levels) if (z > 0.01) out.push(`<line x1="${(m - 6).toFixed(1)}" y1="${pz(z).toFixed(1)}" x2="${gx1.toFixed(1)}" y2="${pz(z).toFixed(1)}" stroke="${PAL.graphite50}" stroke-width="0.6" stroke-dasharray="6 3 1 3"/>`);
  // Nachbarn als Umriss hinter der Zeichnung (Straßenabwicklung)
  for (const nb of v.neighbours ?? []) out.push(`<rect x="${px(nb.x0).toFixed(1)}" y="${pz(nb.h).toFixed(1)}" width="${((nb.x1 - nb.x0) * k).toFixed(1)}" height="${(nb.h * k).toFixed(1)}" fill="${PAL.frost50}" stroke="${PAL.graphite50}" stroke-width="0.8" stroke-dasharray="4 2"/>`);
  // Fugenbild der Wandmaterialien, Ursprung auf ±0,00 und x = 0
  const pats = elevationPatterns(v, k);
  for (const pt of pats) {
    const w = pt.w * k, h = pt.h * k;
    const body = pt.lines.map(([a, b, c, d]) => `<line x1="${(a * k).toFixed(2)}" y1="${(h - b * k).toFixed(2)}" x2="${(c * k).toFixed(2)}" y2="${(h - d * k).toFixed(2)}"/>`).join('')
      + (pt.dots ?? []).map(([x, z, r]) => `<circle cx="${(x * k).toFixed(2)}" cy="${(h - z * k).toFixed(2)}" r="${Math.max(0.5, r * k).toFixed(2)}" fill="${pt.color}" stroke="none"/>`).join('');
    out.push(`<defs><pattern id="${o.idPrefix}-m-${pt.mat}" patternUnits="userSpaceOnUse" width="${w.toFixed(3)}" height="${h.toFixed(3)}" x="${px(0).toFixed(2)}" y="${(pz(0) - h).toFixed(2)}"><g stroke="${pt.color}" stroke-width="0.6" stroke-opacity="0.75">${body}</g></pattern></defs>`);
  }
  const has = new Set(pats.map((p) => p.mat));
  const path = (rings: [number, number][][]) => rings.map((r) => 'M' + r.map(([x, z]) => `${px(x).toFixed(2)},${pz(z).toFixed(2)}`).join('L') + 'Z').join('');
  const prim = (p: ElevPrim) => {
    const d = path(p.rings);
    const sw = p.stroke ? Math.max(0.5, (p.sw ?? 0.01) * k).toFixed(2) : '';
    out.push(`<path d="${d}" fill="${p.fill}" fill-rule="evenodd"${p.opacity ? ` fill-opacity="${p.opacity}"` : ''}${p.stroke ? ` stroke="${p.stroke}" stroke-width="${sw}"` : ''}/>`);
    if (p.mat && has.has(p.mat)) out.push(`<path d="${d}" fill="url(#${o.idPrefix}-m-${p.mat})" fill-rule="evenodd" pointer-events="none"/>`);
  };
  // hinten liegende Elemente, dann die Schatten, dann was vor der Wand steht (Platten, Geländer, Lisenen)
  for (const p of v.prims) if (p.depth <= v.front) prim(p);
  for (const light of [false, true]) {
    const sh = v.shadows.filter((s) => !!s.light === light);
    if (sh.length) out.push(`<g fill="${SHADOW.fill}" opacity="${light ? SHADOW.light : SHADOW.opacity}">${sh.map((s) => `<path d="${path([s.ring])}"/>`).join('')}</g>`);
  }
  for (const p of v.prims) if (p.depth > v.front) prim(p);
  // Umriss der Wandflächen kräftiger: Außenkante aller Wände als Linie oben und seitlich übernimmt die Geländelinie unten
  out.push(`<rect x="${gx0.toFixed(1)}" y="${ground.toFixed(1)}" width="${(gx1 - gx0).toFixed(1)}" height="10" fill="url(#${o.idPrefix}-gr)"/>`);
  out.push(`<line x1="${gx0.toFixed(1)}" y1="${ground.toFixed(1)}" x2="${gx1.toFixed(1)}" y2="${ground.toFixed(1)}" stroke="${LINE}" stroke-width="1.6"/>`);
  // Höhenkoten links: Dreieck auf der Linie, Wert darüber
  const kotes = [0, ...v.levels.filter((z) => z > 0.01), v.parapetTop];
  let last = Infinity;
  for (const z of kotes) {
    const y = pz(z);
    if (Math.abs(last - y) < 11) continue;
    last = y;
    out.push(`<path d="M${m - 14},${(y - 6).toFixed(1)}L${m - 6},${(y - 6).toFixed(1)}L${m - 10},${y.toFixed(1)}Z" fill="${LINE}"/>`);
    out.push(`<text x="${m - 16}" y="${(y - 1.5).toFixed(1)}" font-size="9.5" text-anchor="end" fill="${LINE}">${esc(f2(z))}</text>`);
  }
  out.push('</svg>');
  return out.join('');
}

/** Fugenbilder der Wandmaterialien einer Ansicht bei k px/m, mit Fugenfarbe */
export function elevationPatterns(v: Pick<ElevationView, 'prims'>, k: number): (NonNullable<ReturnType<typeof matPattern>> & { mat: string; color: string })[] {
  const mats = [...new Set(v.prims.map((p) => p.mat).filter((m): m is string => !!m))];
  return mats.flatMap((mat) => { const pt = matPattern(mat, k); return pt ? [{ ...pt, mat, color: jointColor(matOf(mat).color, pt.dark) }] : []; });
}

/** kleines Bild einer Ansicht ohne Koten und Maßstab (Varianten in der einfachen Ansicht, Dok. 76 §21), eingepasst in w × h */
export function elevationThumb(v: ElevationView, w: number, h: number): string {
  const k = Math.min((w - 6) / Math.max(1, v.x1 - v.x0), (h - 6) / Math.max(1, v.parapetTop));
  const ground = h - 3;
  const mid = (v.x0 + v.x1) / 2;
  const px = (x: number) => w / 2 + (x - mid) * k;
  const pz = (z: number) => ground - z * k;
  const out: string[] = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" height="100%" aria-hidden="true">`];
  for (const p of v.prims) {
    const d = p.rings.map((r) => 'M' + r.map(([x, z]) => `${px(x).toFixed(1)},${pz(z).toFixed(1)}`).join('L') + 'Z').join('');
    out.push(`<path d="${d}" fill="${p.fill}" fill-rule="evenodd"${p.opacity ? ` fill-opacity="${p.opacity}"` : ''}${p.stroke ? ` stroke="${p.stroke}" stroke-width="0.4"` : ''}/>`);
  }
  out.push(`<line x1="0" y1="${ground}" x2="${w}" y2="${ground}" stroke="${LINE}" stroke-width="1"/>`, '</svg>');
  return out.join('');
}
