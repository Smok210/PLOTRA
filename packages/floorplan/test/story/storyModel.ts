// Geometrie und Kennzahlen der Landing-Story (design/landing-konzepte.md): ein schematisches Beispielgrundstück an
// einer 16 m breiten Straße, Massenvarianten mit Höhenstaffelung zur Umgebung, Abstandsflächen nach SächsBO § 6
// (0,4 H, mind. 3 m) und Kennzahlen aus den Kennwerten der App (site/potential, Stellplatzsatzung Dresden).
// Alles in Metern; die Werte sind ein Beispiel, kein Projekt.
import { COST_EUR_PER_BGF, STOREY_HEIGHT_M, WF_PER_BGF } from '@/site';
import { COST_TG_PER_SPACE } from '@/gen/massing';

export interface MBox { x: number; y: number; w: number; d: number; z0: number; z1: number; staffel?: boolean; kind?: 'gallery' | 'core'; upf?: number; /** Haus des Beispielblocks (Fenster und Balkone aus storyPlans.json) */ house?: string }
export type Side = 'N' | 'S' | 'W' | 'E';

export const FL = STOREY_HEIGHT_M;
/** Grundstück 80 × 69 m (Blockecke); Straße (16 m) liegt auf der Seite y < 0 */
export const PLOT = { x: 0, y: 0, w: 80, d: 69 };
export const PLOT_AREA = PLOT.w * PLOT.d;
export const STREET_W = 16;
export const STREET_MID_Y = -STREET_W / 2;
export const IN = 3;
/** Traufhöhe gegenüber (6 Geschosse) – Maß für das Einfügen nach § 34 */
export const EAVES_AROUND = 6 * FL;
export const AF_FACTOR = 0.4, AF_MIN = 3;
export const UNIT_AVG_M2 = 68; // ANNAHME: mittlere Wohnungsgröße des Beispielmixes
export const CAR_PER_UNIT = 0.8; // Dresden StGaFaS Anl. 1
export const BIKE_PER_M2_WF = 0.025; // Dresden StGaFaS Anl. 1
export const TG_M2_PER_SPACE = 27;

// ── Aufgelockerter Blockrand (Nutzer 07.11.2026): klare Baufluchten außen (Nord y 0, Ost x 70,5, Süd y 62, West x 6),
// Fugen nach Abstandsflächen, begrünter Hof. Die Grundrisse rechnet der echte Generator (Nutzer: „richtige Grundrisse,
// wie es unser Generator auch tun würde“) – test/story/storyPlans.test.ts schreibt sie nach storyPlans.json. ──
export interface PRect { x: number; y: number; w: number; d: number }
export const BUILD_LINES = { N: 0, E: 71.8, S: 62.5, W: 6 };

/** Haus des Beispielblocks: Rechteck (Hüllrechteck) in Grundstückskoordinaten, Geschosse bei n = 6, Erschließung */
export interface StoryHouse extends PRect {
  id: string; name: string; logic: string; text: string; storeys: number; floors: string;
  mix: 'dreisp' | 'punkt' | 'laubengang' | 'mittelgang' | 'vierspaenner' | 'winkel';
  prefer: 'Punkthaus' | 'Dreispaenner' | 'Laubengang' | 'Zweispaenner' | 'Mittelgang' | 'Vierspaenner' | 'any';
  gallery?: Side; noisy?: Side;
  /** Höhe gegenüber n: 0 = n Geschosse, 1 = n − 1 … */
  drop: number;
  /** Wohnungen je Regelgeschoss (Generator) */
  upf: number;
  /** Umriss im Generator-Rahmen (m, y nach Norden, Ursprung unten links im Hüllrechteck) – sonst das Rechteck */
  outline?: [number, number][];
  /** Grundflächen (Grundstückskoordinaten) – sonst das Rechteck */
  rects?: PRect[];
}
/** Nutzer 07.11.2026 (Skizze auf Fassung v6: „Städtebaulich war diese Option die beste … die beiden Gebäude unten
 *  links zu einem L-Winkel, den Laubengang stattdessen rechts am Riegel, das Gebäude oben rechts als Vierspänner“).
 *  Zuschnitte gemessen mit test/story/explore.test.ts. */
export const STORY_HOUSES: StoryHouse[] = [
  { id: 'P', name: 'Punkthaus', logic: 'Vierspänner', x: 6, y: 0, w: 17.5, d: 17.5, storeys: 5, drop: 1, upf: 4, floors: '5', mix: 'punkt', prefer: 'Punkthaus', noisy: 'N',
    text: 'Markiert die Ecke zur Straße: ein Kern mit Treppe und Aufzug, vier Wohnungen über Eck mit 62–64 m².' },
  { id: 'N', name: 'Nordriegel', logic: 'Vierspänner', x: 46.8, y: 0, w: 25, d: 13, storeys: 6, drop: 0, upf: 4, floors: '6', mix: 'vierspaenner', prefer: 'Vierspaenner', noisy: 'N',
    text: 'Kern an der Straße, vier Wohnungen an einer Treppe: zwei 3-Zimmer-Enden mit Tageslichtbad, Schlafen am Giebel und kompaktem Abstellraum, zwei 2-Zimmer-Mitten zum Hof.' },
  { id: 'O', name: 'Ostriegel', logic: 'Laubengang', x: 57.8, y: 29, w: 14, d: 33.5, storeys: 4, drop: 2, upf: 4, floors: '4', mix: 'laubengang', prefer: 'Laubengang', gallery: 'E',
    text: 'Laubengang zur Nachbarseite, Treppe davor: Endwohnungen an beiden Giebeln, dazwischen zwei 2-Zimmer-Wohnungen – alle durchgesteckt mit Wohnräumen und Loggien zum Hof.' },
  { id: 'L', name: 'Winkel', logic: 'Dreispänner', x: 6, y: 29.5, w: 41, d: 33, storeys: 5, drop: 1, upf: 9, floors: '5', mix: 'winkel', prefer: 'any',
    outline: [[0, 0], [41, 0], [41, 13], [13, 13], [13, 33], [0, 33]],
    rects: [{ x: 6, y: 49.5, w: 41, d: 13 }, { x: 6, y: 29.5, w: 13, d: 20 }],
    text: 'Fasst die Südwestecke: zwei Arme mit drei Treppen, neun Wohnungen von 2 bis 4 Zimmern, die Endwohnungen über Eck belichtet.' },
];
/** Treppen vor dem Laubengang (Lage aus dem Generator, storyPlans.json) */
export const STORY_TOWERS: PRect[] = [{ x: 71.8, y: 43.5, w: 3.15, d: 4.375 }];
/** begrünter Hof (frei von Häusern, Treppen und Fugenrändern) */
export const COURT: PRect = { x: 21, y: 19.5, w: 34, d: 28 };
export const houseRects = (h: StoryHouse): PRect[] => h.rects ?? [{ x: h.x, y: h.y, w: h.w, d: h.d }];
const houseH = (h: StoryHouse, n: number) => Math.max(2, n - h.drop) * FL;

/** Massen des Blocks: Straßenhäuser n (+ Staffel), Punkthäuser n − 1, Gartenhaus n − 2 */
export function mixedBlock(n: number, withStaffel = true): MBox[] {
  const out: MBox[] = [];
  for (const h of STORY_HOUSES) {
    const z1 = houseH(h, n);
    const rs = houseRects(h);
    for (const [i, r] of rs.entries()) {
      const upf = i === 0 ? h.upf : 0.001;
      if (h.gallery === 'N') {
        out.push({ ...r, y: r.y + 1.5, d: r.d - 1.5, z0: 0, z1, upf, house: h.id });
        out.push({ ...r, d: 1.5, z0: 0, z1, kind: 'gallery' });
      } else if (h.gallery === 'E') {
        out.push({ ...r, w: r.w - 1.5, z0: 0, z1, upf, house: h.id });
        out.push({ ...r, x: r.x + r.w - 1.5, w: 1.5, z0: 0, z1, kind: 'gallery' });
      } else out.push({ ...r, z0: 0, z1, upf, house: h.id });
    }
    if (withStaffel && h.drop === 0) out.push({ x: h.x + 2, y: h.y + 2, w: h.w - 4, d: h.d - 4, z0: z1, z1: z1 + FL, staffel: true, upf: 2 });
  }
  for (const t of STORY_TOWERS) out.push({ ...t, z0: 0, z1: Math.max(2, n - 2) * FL, kind: 'core' });
  return out;
}
const afOf = (h: number) => Math.max(AF_MIN, AF_FACTOR * h);
/** Abstandsflächenprüfung des Blocks: Straßenmitte, Fugen zwischen den Häusern, Nachbargrenzen */
export function blockChecks(n: number, withStaffel = true) {
  const H = (id: string) => houseH(STORY_HOUSES.find((h) => h.id === id)!, n);
  const street = { need: Math.max(afOf(H('N')), afOf(H('P')), withStaffel ? afOf(H('N') + FL) - 2 : 0), have: STREET_W / 2 };
  const pairs = [
    { t: 'Öffnung Punkthaus ↔ Nordriegel', need: afOf(H('P')) + afOf(H('N')), have: 46.8 - 23.5 },
    { t: 'Fuge Punkthaus ↔ Winkel', need: afOf(H('P')) + afOf(H('L')), have: 29.5 - 17.5 },
    { t: 'Fuge Nordriegel ↔ Ostriegel', need: afOf(H('N')) + afOf(H('O')), have: 29 - 13 },
    { t: 'Fuge Winkel ↔ Ostriegel', need: afOf(H('L')) + afOf(H('O')), have: 57.8 - 47 },
  ];
  const bounds = [
    { t: 'West · Punkthaus', need: afOf(H('P')), have: 6 },
    { t: 'West · Winkel', need: afOf(H('L')), have: 6 },
    { t: 'Ost · Nordriegel', need: afOf(H('N')), have: PLOT.w - 71.8 },
    { t: 'Ost · Ostriegel (Treppe)', need: afOf(H('O')), have: PLOT.w - 71.8 - 3.15 },
    { t: 'Süd · Winkel', need: afOf(H('L')), have: PLOT.d - 62.5 },
  ];
  const worst = <T extends { need: number; have: number }>(xs: T[]) => xs.reduce((p, q) => (q.need / q.have > p.need / p.have ? q : p));
  return { street, pair: worst(pairs), bound: worst(bounds), pairsOk: pairs.every((p) => p.need <= p.have + 1e-6), boundsOk: bounds.every((p) => p.need <= p.have + 1e-6) };
}

// ── Grundrisse aus dem Generator (storyPlans.json, nachgeladen) ───────────────────────────────────────────────
export interface StoryPrim { k: 'polygon' | 'polyline' | 'line' | 'arc' | 'circle' | 'text'; s: string; p: number[]; c?: 1; a?: number[]; t?: string; h?: number; z?: string; rt?: string; u?: string }
export interface StoryPlan {
  id: string; typology: string; rank: number; S: number; variants: number; bgf: number; wf: number; aVF: number; eff: number; escape: number;
  units: { id: string; type: string; woflv: number; rooms: { z: string; t: string; p: number[] }[] }[];
  cores: (PRect & { lift: boolean })[];
  /** Fenster des Regelgeschosses: Seite, Mitte entlang der Fassade, Breite, Brüstung, Höhe (m); door = Fenstertür */
  windows: { s: Side; a: number; p: number; w: number; sill: number; h: number; door: 0 | 1 }[];
  balconies: (PRect & { k: 'balcony' | 'loggia' })[];
  prims: StoryPrim[];
}
let plansCache: Promise<StoryPlan[]> | null = null;
export const loadStoryPlans = (): Promise<StoryPlan[]> => (plansCache ??= import('./storyPlans.json').then((m) => m.default as unknown as StoryPlan[]));

// ── Umriss und Seiten einer Vereinigung achsparalleler Rechtecke ──────────────────────────────────────────────
export interface Seg { x1: number; y1: number; x2: number; y2: number; side: Side }
export const insideRects = (x: number, y: number, rs: readonly PRect[]) => rs.some((r) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.d);
/** Außenkanten der Vereinigung, je Seite (Normalenrichtung) zusammengefasst */
export function outlineSegs(rs: readonly PRect[]): Seg[] {
  const xs = [...new Set(rs.flatMap((r) => [r.x, r.x + r.w]))].sort((a, b) => a - b);
  const ys = [...new Set(rs.flatMap((r) => [r.y, r.y + r.d]))].sort((a, b) => a - b);
  const e = 0.02, out: Seg[] = [];
  const push = (sg: Seg) => {
    const l = out[out.length - 1];
    if (l && l.side === sg.side && Math.abs(l.x2 - sg.x1) < 1e-6 && Math.abs(l.y2 - sg.y1) < 1e-6 && (sg.side === 'N' || sg.side === 'S' ? l.y1 === sg.y1 : l.x1 === sg.x1)) { l.x2 = sg.x2; l.y2 = sg.y2; } else out.push({ ...sg });
  };
  for (const y of ys) for (let i = 0; i + 1 < xs.length; i++) {
    const xm = (xs[i]! + xs[i + 1]!) / 2, a = insideRects(xm, y - e, rs), b = insideRects(xm, y + e, rs);
    if (a !== b) push({ x1: xs[i]!, y1: y, x2: xs[i + 1]!, y2: y, side: a ? 'S' : 'N' });
  }
  for (const x of xs) for (let i = 0; i + 1 < ys.length; i++) {
    const ym = (ys[i]! + ys[i + 1]!) / 2, a = insideRects(x - e, ym, rs), b = insideRects(x + e, ym, rs);
    if (a !== b) push({ x1: x, y1: ys[i]!, x2: x, y2: ys[i + 1]!, side: a ? 'E' : 'W' });
  }
  return out;
}

const ring = (n: number): MBox[] => [
  { x: 0, y: 0, w: 80, d: 13, z0: 0, z1: n * FL },
  { x: 6, y: 2, w: 68, d: 11, z0: n * FL, z1: (n + 1) * FL, staffel: true },
  { x: 0, y: 13, w: 13, d: 49, z0: 0, z1: (n - 1) * FL },
  { x: 67, y: 13, w: 13, d: 49, z0: 0, z1: (n - 1) * FL },
  { x: 13, y: 49, w: 54, d: 13, z0: 0, z1: (n - 2) * FL },
];
export const STORY_VARIANTS: { name: string; note: string; boxes: MBox[] }[] = [
  { name: 'Blockrand', note: 'geschlossen, Straße 6 + Staffel, Hof 5 → 4', boxes: ring(6) },
  { name: 'Zeilen', note: 'drei Zeilen 6 + S / 5 / 4', boxes: [
    { x: 7, y: 0, w: 66, d: 12.5, z0: 0, z1: 6 * FL },
    { x: 13, y: 2, w: 54, d: 10.5, z0: 6 * FL, z1: 7 * FL, staffel: true },
    { x: 7, y: 25, w: 66, d: 12.5, z0: 0, z1: 5 * FL },
    { x: 7, y: 49.5, w: 66, d: 12.5, z0: 0, z1: 4 * FL },
  ] },
  { name: 'Winkel + Punkthäuser', note: 'Winkel 6 + S / 5, zwei Punkthäuser 5', boxes: [
    { x: 7, y: 0, w: 66, d: 13, z0: 0, z1: 6 * FL },
    { x: 13, y: 2, w: 54, d: 11, z0: 6 * FL, z1: 7 * FL, staffel: true },
    { x: 60, y: 13, w: 13, d: 35, z0: 0, z1: 5 * FL },
    { x: 7, y: 40, w: 17, d: 17, z0: 0, z1: 5 * FL },
    { x: 34, y: 42, w: 17, d: 17, z0: 0, z1: 5 * FL },
  ] },
  { name: 'Aufgelockerter Blockrand', note: 'Punkthaus, Vierspänner, Laubengang und Winkel, grüner Hof', boxes: mixedBlock(6, false) },
];
/** Die empfohlene Variante der Story (Grundriss, Datenblatt) */
export const BEST = STORY_VARIANTS.length - 1;
const y0 = 0;

const EPS = 0.01;
/** Sichtbare Teilflächen einer Fassade (abzüglich anliegender Baukörper), als [a0, a1, z0, z1] entlang der Seite */
export function exposed(b: MBox, side: Side, all: readonly MBox[]): [number, number, number, number][] {
  const alongX = side === 'N' || side === 'S';
  const lo = alongX ? b.x : b.y, hi = alongX ? b.x + b.w : b.y + b.d;
  const plane = side === 'S' ? b.y + b.d : side === 'N' ? b.y : side === 'E' ? b.x + b.w : b.x;
  const out = side === 'S' || side === 'E' ? 1 : -1;
  const cover: [number, number, number, number][] = [];
  for (const o of all) {
    if (o === b) continue;
    const oLo = alongX ? o.y : o.x, oHi = alongX ? o.y + o.d : o.x + o.w;
    const probe = plane + out * EPS;
    if (!(oLo < probe && oHi > probe)) continue;
    const a0 = Math.max(lo, alongX ? o.x : o.y), a1 = Math.min(hi, alongX ? o.x + o.w : o.y + o.d);
    const z0 = Math.max(b.z0, o.z0), z1 = Math.min(b.z1, o.z1);
    if (a1 - a0 > EPS && z1 - z0 > EPS) cover.push([a0, a1, z0, z1]);
  }
  const cuts = [...new Set([lo, hi, ...cover.flatMap((c) => [c[0], c[1]])])].filter((v) => v >= lo && v <= hi).sort((p, q) => p - q);
  const res: [number, number, number, number][] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a0 = cuts[i]!, a1 = cuts[i + 1]!, m = (a0 + a1) / 2;
    let zs: [number, number][] = [[b.z0, b.z1]];
    for (const c of cover) if (c[0] <= m && c[1] >= m) zs = zs.flatMap(([p, q]) => [[p, Math.min(q, c[2])], [Math.max(p, c[3]), q]] as [number, number][]).filter(([p, q]) => q - p > EPS);
    for (const [p, q] of zs) {
      const last = res[res.length - 1];
      if (last && Math.abs(last[1] - a0) < EPS && Math.abs(last[2] - p) < EPS && Math.abs(last[3] - q) < EPS) last[1] = a1;
      else res.push([a0, a1, p, q]);
    }
  }
  return res;
}

/** Abstandsflächen vor den Außenwänden: Tiefe 0,4 H (mind. 3 m), H = Wandhöhe über Gelände */
export function setbackRects(boxes: readonly MBox[]): { x: number; y: number; w: number; d: number; side: Side; depth: number }[] {
  const out: { x: number; y: number; w: number; d: number; side: Side; depth: number }[] = [];
  for (const b of boxes) for (const side of ['N', 'S', 'W', 'E'] as Side[]) {
    for (const [a0, a1, z0, z1] of exposed(b, side, boxes)) {
      if (z1 <= 0 || z0 > EPS) continue; // Wandteile über einem tieferen Dach werfen keine Fläche aufs Gelände
      const t = Math.max(AF_MIN, AF_FACTOR * z1);
      if (side === 'N') out.push({ x: a0, y: b.y - t, w: a1 - a0, d: t, side, depth: t });
      if (side === 'S') out.push({ x: a0, y: b.y + b.d, w: a1 - a0, d: t, side, depth: t });
      if (side === 'W') out.push({ x: b.x - t, y: a0, w: t, d: a1 - a0, side, depth: t });
      if (side === 'E') out.push({ x: b.x + b.w, y: a0, w: t, d: a1 - a0, side, depth: t });
    }
  }
  return out;
}

export interface StoryMetrics {
  bgf: number; wf: number; units: number; footprint: number; grz: number; gfz: number; maxH: number; topFloorLevel: number;
  facade: number; roof: number; cars: number; bikes: number; tgArea: number; costBuilding: number; costTg: number; cost: number;
  afMaxStreet: number; afStreetOk: boolean; storeys: number;
}

export function metricsOf(boxes: readonly MBox[]): StoryMetrics {
  let bgf = 0, footprint = 0, facade = 0, roof = 0, maxH = 0, topFloorLevel = 0;
  let upfUnits = 0, upfAll = true;
  for (const b of boxes) {
    const n = Math.round((b.z1 - b.z0) / FL);
    if (b.kind !== 'gallery') bgf += b.w * b.d * n; // offener Laubengang ist keine BGF (R)
    if (!b.kind) { if (b.upf) upfUnits += b.upf * n; else upfAll = false; }
    if (b.z0 === 0) footprint += b.w * b.d;
    maxH = Math.max(maxH, b.z1);
    topFloorLevel = Math.max(topFloorLevel, b.z1 - FL);
    for (const s of ['N', 'S', 'W', 'E'] as Side[]) for (const [a0, a1, z0, z1] of exposed(b, s, boxes)) facade += (a1 - a0) * (z1 - z0);
  }
  for (const b of boxes) roof += b.w * b.d - boxes.filter((o) => o.z0 >= b.z1 - EPS && o.z0 <= b.z1 + EPS).reduce((a, o) => a + Math.max(0, Math.min(b.x + b.w, o.x + o.w) - Math.max(b.x, o.x)) * Math.max(0, Math.min(b.y + b.d, o.y + o.d) - Math.max(b.y, o.y)), 0);
  const wf = bgf * WF_PER_BGF;
  const units = upfAll && upfUnits ? Math.round(upfUnits) : Math.round(wf / UNIT_AVG_M2);
  const cars = Math.ceil(units * CAR_PER_UNIT);
  const bikes = Math.ceil(wf * BIKE_PER_M2_WF);
  const tgArea = cars * TG_M2_PER_SPACE;
  const costBuilding = bgf * COST_EUR_PER_BGF, costTg = cars * COST_TG_PER_SPACE;
  const streetWall = Math.max(0, ...boxes.filter((b) => b.z0 === 0 && Math.abs(b.y - y0) < EPS).map((b) => b.z1));
  const afMaxStreet = Math.max(AF_MIN, AF_FACTOR * streetWall);
  return {
    bgf, wf, units, footprint, grz: footprint / PLOT_AREA, gfz: bgf / PLOT_AREA, maxH, topFloorLevel, facade, roof,
    cars, bikes, tgArea, costBuilding, costTg, cost: costBuilding + costTg,
    afMaxStreet, afStreetOk: afMaxStreet <= STREET_W / 2 + EPS, storeys: Math.round(streetWall / FL),
  };
}
