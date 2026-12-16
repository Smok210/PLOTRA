// Erdgeschoss mit Gewerbe aus dem Regelgeschoss (Dok. 96 Stufe 1, Nutzer 30.11.2026): „Kernlage aus Generator für Obergeschosse.
// Zusätzlich im Erdgeschoss Eingangsbereiche mit Briefkästen und Nebenräumen. Der Rest als offene Gewerbefläche mit Stützenraster
// passend zu tragenden Wänden darüber und zur Fassade.“ Regelbasiert, nur Anzeige – kein Generatorergebnis.
//
// - Kerne (Treppe, Podest, Aufzug, Schächte) laufen aus dem Regelgeschoss durch.
// - Je Kern ein Eingangsband über die ganze Haustiefe: Durchgang von der Straße zum Hof neben dem Kern (Foyer, Hauseingang und
//   Hofausgang), Briefkastenanlage an der Foyerwand (Spalten à 0,40 m mit 5 Fächern), Nebenräume daneben. Die Außenkante des
//   Bandes liegt auf einer Feldlinie des Rasters (halbe Achse), die Gewerbeflächen dazwischen beginnen und enden also im Raster.
// - Nebenräume nur, soweit das Untergeschoss sie nicht hat: Müllraum (Tür ins Freie, hofseitig), Kinderwagenraum, Fahrradraum
//   (ohne Tiefgarage), Hausanschluss- und Technikraum (ohne Keller), Abstellräume für Wohnungen ohne Abstellraum (ohne Keller).
// - Stützenraster: Achsmaß 7,50 m (Studie Dok. 96 §5: drei Stellplätze à 2,40 m, zwei Fassadenfelder à 3,75 m); die Phase so,
//   dass möglichst viele Wohnungstrennwände darüber auf Achsen stehen. Stützenreihen ±3,0 m von der Hausmitte (Kanten der
//   Fahrgasse der Tiefgarage – auch ohne Garage, damit das Raster gleich bleibt), Fassadenpfeiler auf den Achsen.
// - Abfangträger unter jeder tragenden Wand darüber (Wohnungstrennwand), die nicht auf einer Achse bzw. Stützenreihe steht
//   (Nutzer 30.11.2026: „Abfangträger erlaubt, ein gleichmäßiges Raster wird angestrebt“).
// Alles gebäudelokal in m wie die Grundrisse (FpVariant).
import type { Unrelief } from './groundUnrelief';
import polygonClipping, { type MultiPolygon } from 'polygon-clipping';
import { BIKE_M2, BIKES_PER_UNIT, CELLAR_M2, UTILITY_M2, technicalM2, wasteM2 } from '@plotra/engine/basement';
import { fpModelToBuilding, parseFpModel, type FpVariant, type PtM } from './floorPlanDto';
import type { P, Ring } from './floorPlan';

/** Achsmaß der Stützen (m), Dok. 96 §5.3; Länder mit breiteren Mindest-Stellplätzen (NRW) 8,00 m */
export const AXIS_M = 7.5;
export const axisFor = (state: string | null | undefined): number => (state === 'NW' ? 8.0 : AXIS_M);
/** Abstand der inneren Stützenreihen von der Hausmitte (Kante der Fahrgasse 6,0 m) */
export const ROW_OFFSET_M = 3.0;
/** Stütze (Kantenlänge, m) */
export const COLUMN_M = 0.3;
/** Durchgang Straße–Hof neben dem Kern (m) */
export const PASSAGE_M = 1.8;
/** kleinste Raumbreite der Nebenräume (m) */
const ROOM_MIN_W = 2.4;
/** Briefkasten: Spalte 0,40 m mit 5 Fächern übereinander, 0,35 m tief (ANNAHME) */
export const MAILBOX_COL_M = 0.4;
export const MAILBOX_ROWS = 5;
const MAILBOX_D = 0.35;
/** Kinderwagenraum (ANNAHME): 0,25 m² je Wohnung, mindestens 4 m² */
export const pramM2 = (units: number) => Math.max(4, Math.round(0.25 * units));
/** kleinste Gewerbeeinheit (Breite an der Fassade, m); schmalere Reste werden Nebenraum */
export const MIN_SHOP_W = 4.5;
/** Toleranz: Wand steht auf einer Achse (m) */
const ON_AXIS = 0.2;

export type GroundRoomKind = 'foyer' | 'waste' | 'pram' | 'bike' | 'utility' | 'technical' | 'storage' | 'commercial' | 'sanitary' | 'ramp';
export interface GroundRoom {
  kind: GroundRoomKind;
  ring: Ring;
  area: number;
  /** englischer Quelltext (übersetzt in der Darstellung) */
  label: string;
  /** Gewerbeeinheit: laufende Nummer */
  no?: number;
}
export type GroundDoorKind = 'house' | 'court' | 'shop' | 'outside' | 'inner';
/** Wand des Erdgeschosses (Mittellinie, Stärke in m): Kernwände aus dem Regelgeschoss, Trennwände zwischen den Räumen */
export interface GroundWall { a: P; b: P; t: number; kind: 'core' | 'partition'; /** Wand um die Rampenöffnung */ ramp?: boolean }
export interface GroundFloorNeeds {
  /** Wohnungen des Gebäudes (Briefkästen, Raumgrößen) */
  units: number;
  /** im Untergeschoss vorhanden */
  below: { technical: boolean; bikes: boolean; waste: boolean };
  /** Fahrradplätze (Ortsrecht, sonst BIKES_PER_UNIT je Wohnung) */
  bikes?: number;
  /** Wohnungen ohne Abstellraum und ohne Kellerabteil (→ Abstellräume im EG) */
  storageMissing: number;
  /** Tiefgarage unter dem Gebäude */
  garage: boolean;
  /** Achsmaß (m) */
  axis?: number;
  /**
   * offene Teile der Tiefgaragenrampen unter dem Gebäude (gebäudelokal, rampCover.ts): dort hat das EG keine Decke – Räume, Eingänge,
   * Stützen und Briefkästen weichen aus, der Rest wird Rampenöffnung mit Wänden (Nutzer 13.12.2026)
   */
  rampOpen?: Ring[];
}
export interface GroundFloorBlock {
  /** Abschnitt des Gebäudes (Grundriss darüber: Kerne, Außenwände, Fenster wie dort gezeichnet) */
  blockIndex?: number;
  outline: Ring;
  rooms: GroundRoom[];
  mailboxes: { ring: Ring; columns: number }[];
  doors: { kind: GroundDoorKind; a: P; b: P }[];
  columns: Ring[];
  /** Stützenachsen (quer zum Haus) und -reihen (längs), mit Achsnummer */
  axes: { a: P; b: P; label: string }[];
  /** Abfangträger unter tragenden Wänden darüber */
  beams: { a: P; b: P }[];
  stairs: Ring[];
  landings: Ring[];
  /** Geschosspodeste (Podest, an dem darüber die Wohnungstüren liegen): Zugang vom Foyer nur hierher, nicht unter das Zwischenpodest */
  floorLandings?: Ring[];
  lifts: Ring[];
  shafts: Ring[];
  /** Kern- und Trennwände (Außenwand zeichnet das Blatt aus dem Umriss) */
  partitions: GroundWall[];
  /** Fläche des Umrisses, die weder Raum noch Kern ist (m², nach dem Schließen der Lücken ≈ 0) */
  holeM2: number;
  /** tragende Querwände darüber im Gewerbe: auf Achse / abgefangen */
  walls: { onAxis: number; transfer: number };
}
export interface GroundFloorPlan {
  blocks: GroundFloorBlock[];
  axis: number;
  commercialM2: number;
  ancillaryM2: number;
  commercialUnits: number;
  mailboxColumns: number;
  beams: number;
  wallsOnAxis: number;
  wallsTotal: number;
  /** Nebenräume, die im Eingangsband keinen Platz fanden (m²) */
  unplacedM2: number;
  /** Regelgrundrisse, aus denen das EG abgeleitet ist (ohne Vorsprünge der plastischen Fassade, groundUnrelief.ts) */
  sources?: { blockIndex: number; variant: FpVariant; unrelief?: Unrelief }[];
}

interface R { u0: number; u1: number; v0: number; v1: number }
const rw = (r: R) => r.u1 - r.u0;
const rh = (r: R) => r.v1 - r.v0;
const ra = (r: R) => Math.max(0, rw(r)) * Math.max(0, rh(r));

/** lokaler Rahmen des Abschnitts: u längs der längsten Umrisskante, v quer; Ursprung in der Ecke des Umrissrechtecks */
export function frameOf(outline: readonly PtM[]) {
  let best = 0, ang = 0;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l > best + 1e-6) { best = l; ang = Math.atan2(b.y - a.y, b.x - a.x); }
  }
  const c = Math.cos(ang), s = Math.sin(ang);
  const rot = (p: PtM): P => [p.x * c + p.y * s, -p.x * s + p.y * c];
  const pts = outline.map(rot);
  const u0 = Math.min(...pts.map((p) => p[0])), v0 = Math.min(...pts.map((p) => p[1]));
  const L = Math.max(...pts.map((p) => p[0])) - u0, D = Math.max(...pts.map((p) => p[1])) - v0;
  const toUV = (p: PtM): P => { const q = rot(p); return [q[0] - u0, q[1] - v0]; };
  const toXY = (u: number, v: number): P => { const U = u + u0, V = v + v0; return [U * c - V * s, U * s + V * c]; };
  return { L, D, toUV, toXY, u0 };
}

const bboxUV = (pts: readonly P[]): R => ({ u0: Math.min(...pts.map((p) => p[0])), u1: Math.max(...pts.map((p) => p[0])), v0: Math.min(...pts.map((p) => p[1])), v1: Math.max(...pts.map((p) => p[1])) });
const near = (a: R, b: R, tol: number) => a.u0 <= b.u1 + tol && b.u0 <= a.u1 + tol && a.v0 <= b.v1 + tol && b.v0 <= a.v1 + tol;
const union = (a: R, b: R): R => ({ u0: Math.min(a.u0, b.u0), u1: Math.max(a.u1, b.u1), v0: Math.min(a.v0, b.v0), v1: Math.max(a.v1, b.v1) });

/** Phase des Achsrasters: möglichst viele Querwände auf Achsen, dann kleinste Abweichung, dann mittig im Haus */
export function axisPhase(wallsU: readonly number[], L: number, A: number, global?: number): number {
  const mod = (x: number) => ((x % A) + A) % A;
  const cands = new Set<number>([mod((L % A) / 2), 0, ...wallsU.map((w) => Math.round(mod(w) * 100) / 100)]);
  // Raster am Gebäude (Engine Dok. 96 Stufe 2: Achsen bei Vielfachen des Achsmaßes ab dem Gebäudeursprung): gewinnt bei Gleichstand
  if (global !== undefined) {
    const g = mod(global);
    const hits = (ph: number) => wallsU.filter((w) => Math.abs(mod(w - ph + A / 2) - A / 2) <= ON_AXIS).length;
    const best = Math.max(0, ...[...cands].map(hits));
    if (hits(g) >= best) return g;
  }
  let best = { phase: 0, hit: -1, dev: Infinity, mid: Infinity };
  for (const ph of cands) {
    let hit = 0, dev = 0;
    for (const w of wallsU) {
      const d = Math.abs(mod(w - ph + A / 2) - A / 2);
      if (d <= ON_AXIS) hit++;
      dev += d;
    }
    const mid = Math.abs(mod(ph - (L % A) / 2 + A / 2) - A / 2);
    if (hit > best.hit || (hit === best.hit && (dev < best.dev - 1e-6 || (Math.abs(dev - best.dev) <= 1e-6 && mid < best.mid)))) best = { phase: ph, hit, dev, mid };
  }
  return best.phase;
}

/** Nebenräume des Erdgeschosses in der Reihenfolge der Lage: hofseitig zuerst (Müll mit Tür ins Freie) */
export function groundNeeds(n: GroundFloorNeeds): { kind: GroundRoomKind; area: number; label: string }[] {
  const out: { kind: GroundRoomKind; area: number; label: string }[] = [];
  if (!n.below.waste) out.push({ kind: 'waste', area: wasteM2(n.units), label: 'Waste room' });
  if (!n.below.bikes) out.push({ kind: 'bike', area: (n.bikes ?? n.units * BIKES_PER_UNIT) * BIKE_M2, label: 'Bicycle room' });
  out.push({ kind: 'pram', area: pramM2(n.units), label: 'Pram room' });
  if (!n.below.technical) {
    out.push({ kind: 'utility', area: UTILITY_M2, label: 'Utility connection room' });
    out.push({ kind: 'technical', area: technicalM2(n.units), label: 'Plant room' });
  }
  if (n.storageMissing > 0) out.push({ kind: 'storage', area: n.storageMissing * CELLAR_M2, label: 'Storage rooms' });
  return out;
}

/**
 * Erdgeschoss eines Abschnitts aus seinem Regelgeschoss. `share` = Anteil dieses Abschnitts an den Nebenräumen und Briefkästen
 * des Gebäudes (0…1). Null ohne Kern oder bei zu kleinem Abschnitt.
 */
export function groundFloorBlock(v: FpVariant, needs: GroundFloorNeeds, share = 1): GroundFloorBlock | null {
  if (v.outline.length < 3 || !v.cores.length) return null;
  const wings = wingsOf(v);
  if (wings.length <= 1) { const g = wingPlan(v, needs, share); return g ? finishBlock(v, g) : null; }
  // Winkel, U, …: je rechteckigem Flügel für sich (Kern dort, wo sein Mittelpunkt liegt); fremde Kerne werden ausgespart
  // Hüllrechteck im Raster des Abschnitts (nicht achsparallel im Gebäude: am gedrehten Flügel gab das schräge Raumkanten, 08.12.2026)
  const fr = frameOf(v.outline);
  const coreRing = (c: FpVariant['cores'][number]): Ring => {
    const q = [...c.stair, ...c.landing, ...(c.lift ?? [])].map(fr.toUV);
    const u0 = Math.min(...q.map((p) => p[0])), u1 = Math.max(...q.map((p) => p[0])), v0 = Math.min(...q.map((p) => p[1])), v1 = Math.max(...q.map((p) => p[1]));
    return [fr.toXY(u0, v0), fr.toXY(u1, v0), fr.toXY(u1, v1), fr.toXY(u0, v1)];
  };
  const total = v.cores.length;
  const parts: GroundFloorBlock[] = [];
  for (const w of wings) {
    const sub = { ...v, outline: w.outline, cores: w.cores, shafts: w.shafts, walls: w.walls } as FpVariant;
    const g = wingPlan(sub, needs, (share * w.cores.length) / total, w.cores.length ? undefined : { noCore: true });
    if (!g) continue;
    const foreign = v.cores.filter((c) => !w.cores.includes(c)).map(coreRing);
    for (const hole of foreign) {
      for (const r of g.rooms) {
        const cut = subtract(r.ring, hole);
        if (cut) { r.ring = cut; r.area = Math.abs(area(cut)); }
      }
      g.columns = g.columns.filter((c) => !insideRing(centroidOf(c), hole));
    }
    g.rooms = g.rooms.filter((r) => r.area >= 0.3);
    parts.push(g);
  }
  if (!parts.length) return null;
  const out: GroundFloorBlock & { unplaced?: number } = {
    outline: v.outline.map((p) => [p.x, p.y] as P),
    rooms: [], mailboxes: [], doors: [], columns: [], axes: [], beams: [], stairs: [], landings: [], lifts: [], shafts: [], partitions: [], holeM2: 0, walls: { onAxis: 0, transfer: 0 },
  };
  let no = 0, unplaced = 0;
  for (const g of parts as (GroundFloorBlock & { unplaced?: number })[]) {
    out.rooms.push(...g.rooms.map((r) => (r.kind === 'commercial' ? { ...r, no: ++no } : r)));
    out.mailboxes.push(...g.mailboxes); out.doors.push(...g.doors); out.columns.push(...g.columns); out.axes.push(...g.axes); out.beams.push(...g.beams);
    out.stairs.push(...g.stairs); out.landings.push(...g.landings); out.lifts.push(...g.lifts); out.shafts.push(...g.shafts);
    out.walls.onAxis += g.walls.onAxis; out.walls.transfer += g.walls.transfer;
    unplaced += g.unplaced ?? 0;
  }
  if (unplaced > 0.5) out.unplaced = unplaced;
  return finishBlock(v, out);
}

const bboxXY = (pts: readonly PtM[]) => ({ x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)) });
const centroidOf = (r: Ring): P => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
function insideRing(p: P, r: Ring): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i]!, [xj, yj] = r[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Rechteckige Flügel eines rechtwinkligen Umrisses: Scheiben längs der längsten Kante an jedem Eckpunkt, gleiche Querschnitte
 * zusammengelegt (Winkel → 2, U → 3). Je Flügel die Kerne, Schächte und Wände, deren Mittelpunkt darin liegt.
 */
export function wingsOf(v: FpVariant): { outline: PtM[]; cores: FpVariant['cores']; shafts: FpVariant['shafts']; walls: FpVariant['walls'] }[] {
  const fr = frameOf(v.outline);
  const pts = v.outline.map(fr.toUV);
  if (Math.abs(area(pts)) >= 0.97 * fr.L * fr.D) return [{ outline: v.outline, cores: v.cores, shafts: v.shafts, walls: v.walls }];
  const us = [...new Set(pts.map((p) => Math.round(p[0] * 100) / 100))].sort((a, b) => a - b);
  const slabs: { u0: number; u1: number; iv: [number, number][] }[] = [];
  for (let i = 0; i + 1 < us.length; i++) {
    const u0 = us[i]!, u1 = us[i + 1]!;
    if (u1 - u0 < 0.05) continue;
    const m = (u0 + u1) / 2;
    const vs: number[] = [];
    for (let k = 0; k < pts.length; k++) {
      const a = pts[k]!, b = pts[(k + 1) % pts.length]!;
      if ((a[0] - m) * (b[0] - m) < 0) vs.push(a[1] + ((m - a[0]) / (b[0] - a[0])) * (b[1] - a[1]));
    }
    vs.sort((a, b) => a - b);
    const iv: [number, number][] = [];
    for (let k = 0; k + 1 < vs.length; k += 2) iv.push([vs[k]!, vs[k + 1]!]);
    const last = slabs[slabs.length - 1];
    const same = last && last.iv.length === iv.length && last.iv.every((x, k) => Math.abs(x[0] - iv[k]![0]) < 0.05 && Math.abs(x[1] - iv[k]![1]) < 0.05);
    if (same) last!.u1 = u1;
    else slabs.push({ u0, u1, iv });
  }
  const rects: R[] = slabs.flatMap((s) => s.iv.map(([v0, v1]) => ({ u0: s.u0, u1: s.u1, v0, v1 })));
  if (rects.length <= 1) return [{ outline: v.outline, cores: v.cores, shafts: v.shafts, walls: v.walls }];
  const inR = (r: R, p: P, tol = 0) => p[0] >= r.u0 - tol && p[0] <= r.u1 + tol && p[1] >= r.v0 - tol && p[1] <= r.v1 + tol;
  const mid = (q: readonly PtM[]): P => { const b = bboxXY(q); return fr.toUV({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }); };
  const owner = (p: P) => { const k = rects.findIndex((r) => inR(r, p)); return k >= 0 ? k : rects.findIndex((r) => inR(r, p, 0.5)); };
  return rects.map((r, k) => {
    const [a, b, c, d] = [fr.toXY(r.u0, r.v0), fr.toXY(r.u1, r.v0), fr.toXY(r.u1, r.v1), fr.toXY(r.u0, r.v1)];
    return {
      outline: [a, b, c, d].map(([x, y]) => ({ x, y })),
      cores: v.cores.filter((co) => owner(mid([...co.stair, ...co.landing, ...(co.lift ?? [])])) === k),
      shafts: v.shafts.filter((s) => owner(mid(s)) === k),
      walls: v.walls.filter((w) => owner(mid([w.a, w.b])) === k),
    };
  });
}

function wingPlan(v: FpVariant, needs: GroundFloorNeeds, share: number, opts: { noCore?: boolean } = {}): GroundFloorBlock | null {
  // reicht das Eingangsband nicht, um ein Feld (höchstens zwei) breiter
  let g = wingOnce(v, needs, share, opts, 0);
  for (let extra = 1; extra <= 2 && g && ((g as { unplaced?: number }).unplaced ?? 0) > 0.5; extra++) g = wingOnce(v, needs, share, opts, extra);
  return g;
}

function wingOnce(v: FpVariant, needs: GroundFloorNeeds, share: number, opts: { noCore?: boolean }, extra: number): GroundFloorBlock | null {
  if (v.outline.length < 3 || (!v.cores.length && !opts.noCore)) return null;
  const A = needs.axis ?? AXIS_M;
  const F = A / 2;
  const fr = frameOf(v.outline);
  const { L, D } = fr;
  if (L < 3 || D < 3) return null;
  const uv = (pts: readonly PtM[]) => pts.map(fr.toUV);
  const ring = (r: R): Ring => [fr.toXY(r.u0, r.v0), fr.toXY(r.u1, r.v0), fr.toXY(r.u1, r.v1), fr.toXY(r.u0, r.v1)];
  const pt = (u: number, vv: number): P => fr.toXY(u, vv);

  // ---- Kerne (Treppe, Podest, Aufzug, angrenzende Schächte) ----
  // (die Schächte bestimmen nur das Band am Kern; gezeichnet werden sie im EG nicht, ihre Fläche geht an den Raum daneben)
  const shaftR = v.shafts.map((s) => bboxUV(uv(s)));
  let cores: R[] = v.cores.map((c) => bboxUV(uv([...c.stair, ...c.landing, ...(c.lift ?? [])])));
  // nur Schächte ganz neben dem Kern (zu 90 % in seiner Breite bzw. Tiefe); ein Schacht hinter der Kernecke auf der Achse der
  // Trennwand vergrößerte das Kernrechteck in beide Richtungen, die Wand daneben sprang um 12,5 cm (Nutzer 12.12.2026: „Versatz der Wand an
  // der anderen Ecke“)
  // (geprüft im Raster des Kerns: an einer schiefen Ecke steht er gedreht im Raster des Flügels)
  const beside = (core: readonly PtM[], sh: readonly PtM[]): boolean => {
    let best = 0, ex = 1, ey = 0;
    for (let k = 0; k < core.length; k++) {
      const a = core[k]!, b = core[(k + 1) % core.length]!;
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      if (l > best) { best = l; ex = (b.x - a.x) / l; ey = (b.y - a.y) / l; }
    }
    const span = (pts: readonly PtM[], fx: number, fy: number) => { const t = pts.map((q) => q.x * fx + q.y * fy); return [Math.min(...t), Math.max(...t)] as const; };
    // Anteil der Schachtbreite, der neben dem Kern liegt
    const ov = (fx: number, fy: number) => { const [a0, a1] = span(core, fx, fy), [b0, b1] = span(sh, fx, fy); return (Math.min(a1, b1) - Math.max(a0, b0)) / (b1 - b0 || 1); };
    return ov(ex, ey) >= 0.9 || ov(-ey, ex) >= 0.9;
  };
  for (let i = 0; i < cores.length; i++) {
    const c = v.cores[i]!;
    const pts = [...c.landing, ...c.stair, ...(c.lift ?? [])];
    v.shafts.forEach((sp, k) => { if (near(cores[i]!, shaftR[k]!, 0.6) && beside(pts, sp)) cores[i] = union(cores[i]!, shaftR[k]!); });
  }
  // überlappende Kerne zusammenfassen
  for (let merged = true; merged;) {
    merged = false;
    outer: for (let i = 0; i < cores.length; i++)
      for (let j = i + 1; j < cores.length; j++)
        if (near(cores[i]!, cores[j]!, 0.3)) { cores[i] = union(cores[i]!, cores[j]!); cores.splice(j, 1); merged = true; break outer; }
  }
  cores = cores.map((c) => ({ u0: Math.max(0, c.u0), u1: Math.min(L, c.u1), v0: Math.max(0, c.v0), v1: Math.min(D, c.v1) })).sort((a, b) => a.u0 - b.u0);

  // Straßenseite: die Fassade, an der die Kerne liegen (Treppenhaus an der Fassade, Hauseingang dort)
  const streetLow = cores.reduce((s, c) => s + c.v0 - (D - c.v1), 0) <= 0;
  const nCores = Math.max(1, cores.length);
  const streetV = streetLow ? 0 : D, courtV = streetLow ? D : 0;

  // ---- Achsraster aus den tragenden Querwänden darüber ----
  const party = v.walls.filter((w) => w.kind === 'party').map((w) => { const a = fr.toUV(w.a), b = fr.toUV(w.b); return { a, b }; });
  const transverse = party.filter((w) => Math.abs(w.a[0] - w.b[0]) < 0.05 && Math.abs(w.a[1] - w.b[1]) > 0.5);
  const longit = party.filter((w) => Math.abs(w.a[1] - w.b[1]) < 0.05 && Math.abs(w.a[0] - w.b[0]) > 0.5);
  const phase = axisPhase(transverse.map((w) => (w.a[0] + w.b[0]) / 2), L, A, -fr.u0);
  const axesU: number[] = [];
  for (let u = phase; u <= L + 1e-6; u += A) if (u >= -1e-6) axesU.push(u);
  const onAxis = (u: number) => axesU.some((x) => Math.abs(x - u) <= ON_AXIS);
  const rows = D >= 9 ? [D / 2 - ROW_OFFSET_M, D / 2 + ROW_OFFSET_M] : [D / 2];
  const onRow = (vv: number) => rows.some((x) => Math.abs(x - vv) <= ON_AXIS) || vv < 0.3 || vv > D - 0.3;
  const fieldLines: number[] = [];
  for (let u = phase - Math.ceil(phase / F) * F; u <= L + 1e-6; u += F) if (u >= -1e-6) fieldLines.push(u);
  const snapOut = (u: number, dir: 1 | -1) => {
    const c = dir > 0 ? fieldLines.find((x) => x >= u - 0.05) : [...fieldLines].reverse().find((x) => x <= u + 0.05);
    return c ?? (dir > 0 ? L : 0);
  };

  // ---- Nebenräume (Anteil dieses Abschnitts), je Kern gleich verteilt ----
  const list = groundNeeds(needs).map((x) => ({ ...x, area: (x.area * share) / nCores }));
  const perCore = list.reduce((s, x) => s + x.area, 0);
  const unitsHere = Math.max(1, Math.round((needs.units * share) / nCores));

  const rooms: GroundRoom[] = [];
  const mailboxes: GroundFloorBlock['mailboxes'] = [];
  const doors: GroundFloorBlock['doors'] = [];
  const strips: R[] = [];
  let unplaced = 0;
  const addRoom = (kind: GroundRoomKind, r: R, label: string) => { if (ra(r) > 0.3) rooms.push({ kind, ring: ring(r), area: ra(r), label }); };
  const sideDoor = (kind: GroundDoorKind, u0: number, u1: number, vv: number) => { const m = (u0 + u1) / 2, w = Math.min(1.25, (u1 - u0) * 0.8) / 2; doors.push({ kind, a: pt(m - w, vv), b: pt(m + w, vv) }); };

  cores.forEach((c, i) => {
    // Seite der Nebenräume: zur größeren freien Strecke (Nachbarkern bzw. Giebel)
    const leftFree = c.u0 - (i > 0 ? cores[i - 1]!.u1 : 0);
    const rightFree = (i < cores.length - 1 ? cores[i + 1]!.u0 : L) - c.u1;
    const dir: 1 | -1 = rightFree >= leftFree ? 1 : -1;
    // Kern ohne Schächte: auf der Seite weg vom Durchgang enden die Nebenräume hinter dem Kern und das Band in der Flucht der Kernwand
    // (der Schacht daneben geht im EG an das Gewerbe; Nutzer 16.12.2026: „Versätze bei Zweispännern löschen“ – Müll- und
    // Kinderwagenraum standen um die Schachtbreite über die Kernwand vor)
    const bare = v.cores.map((k) => bboxUV(uv([...k.stair, ...k.landing, ...(k.lift ?? [])]))).filter((k) => k.u0 < c.u1 - 0.1 && k.u1 > c.u0 + 0.1).reduce<R | null>((s2, k) => (s2 ? union(s2, k) : k), null);
    const farU0 = dir > 0 && bare ? Math.max(c.u0, bare.u0) : c.u0, farU1 = dir < 0 && bare ? Math.min(c.u1, bare.u1) : c.u1;
    // Nebenräume hinter dem Kern (Hofseite), wenn dort Platz ist
    const behind: R = streetLow ? { u0: farU0, u1: farU1, v0: c.v1, v1: D } : { u0: farU0, u1: farU1, v0: 0, v1: c.v0 };
    const before: R = streetLow ? { u0: c.u0, u1: c.u1, v0: 0, v1: c.v0 } : { u0: c.u0, u1: c.u1, v0: c.v1, v1: D };
    const behindUse = rh(behind) >= 1.8 ? ra(behind) : 0;
    const need = Math.max(0, perCore - behindUse);
    // Reserve 20 %: Räume teilen sich nicht über zwei Zonen, kleine Räume haben eine Mindesttiefe
    const roomW = need > 0.5 ? Math.max(ROOM_MIN_W, (need * 1.2) / D) + extra * F : 0;
    const pass = dir > 0 ? { u0: c.u1, u1: c.u1 + PASSAGE_M } : { u0: c.u0 - PASSAGE_M, u1: c.u0 };
    /** Haus- und Hofeingang im Durchgang am Kern (auch wenn das Foyer bis zur Feldlinie breiter wird) */
    const door = { ...pass };
    let outerU = dir > 0 ? snapOut(pass.u1 + roomW, 1) : snapOut(pass.u0 - roomW, -1);
    // kein schmaler Gewerberest am Giebel bzw. vor dem Nachbarkern (kleinste Gewerbeeinheit 4,50 m breit)
    const limitR = i < cores.length - 1 ? cores[i + 1]!.u0 : L, limitL = i > 0 ? cores[i - 1]!.u1 : 0;
    if (dir > 0 && limitR - outerU < MIN_SHOP_W) outerU = i < cores.length - 1 ? Math.min(outerU, limitR) : L;
    if (dir < 0 && outerU - limitL < MIN_SHOP_W) outerU = i > 0 ? Math.max(outerU, limitL) : 0;
    const strip: R = dir > 0 ? { u0: farU0, u1: Math.min(L, outerU), v0: 0, v1: D } : { u0: Math.max(0, outerU), u1: farU1, v0: 0, v1: D };
    strips.push(strip);
    // Nebenräume ganz hinter dem Kern und nur ein Feldrest neben dem Durchgang (unter 2,40 m): das Band endet am Durchgang, der Rest
    // gehört zur Gewerbeeinheit daneben (Nutzer 08.12.2026: „Vermeide kleinteilige und/oder schmale Räume“ – ein Rest von 1,70 m
    // wurde zum Streifen; als Teil des Foyers war es „zu groß“). Grenzt kein Gewerbe an (Giebel, Nachbarkern), bleibt er beim Foyer.
    const sideW = dir > 0 ? strip.u1 - pass.u1 : pass.u0 - strip.u0;
    if (need === 0 && sideW > 0.05 && sideW < ROOM_MIN_W) {
      const shopBeyond = dir > 0 ? limitR - strip.u1 >= MIN_SHOP_W : strip.u0 - limitL >= MIN_SHOP_W;
      if (shopBeyond) { if (dir > 0) strip.u1 = pass.u1; else strip.u0 = pass.u0; }
      else if (dir > 0) pass.u1 = strip.u1;
      else pass.u0 = strip.u0;
    }
    // Foyer: Durchgang Straße–Hof neben dem Kern und der Raum zwischen Kern und Straße
    const passR: R = { ...pass, v0: 0, v1: D };
    const foyerParts: R[] = [passR];
    // (ein Streifen unter 1,20 m vor dem Kern ist kein Foyer, sondern Kern bis an die Fassade – sonst ein 35-cm-Arm des Foyers)
    if (rh(before) >= 1.2) foyerParts.push(before);
    if (rh(behind) > 0.3 && rh(behind) < 1.8) foyerParts.push(behind);
    const foyerRing = unionRings(foyerParts.map(ring));
    rooms.push({ kind: 'foyer', ring: foyerRing, area: foyerParts.reduce((s, r) => s + ra(r), 0), label: 'Entrance hall' });
    doors.push({ kind: 'house', a: pt(door.u0 + 0.25, streetV), b: pt(door.u1 - 0.25, streetV) });
    doors.push({ kind: 'court', a: pt(door.u0 + 0.25, courtV), b: pt(door.u1 - 0.25, courtV) });
    // Briefkastenanlage an der Foyerwand zu den Nebenräumen, ab 1,0 m hinter dem Hauseingang
    const cols = Math.max(1, Math.ceil(unitsHere / MAILBOX_ROWS));
    const len = Math.min(cols * MAILBOX_COL_M, D / 2 - 1);
    const wallU = dir > 0 ? pass.u1 : pass.u0;
    const mu0 = dir > 0 ? wallU - MAILBOX_D : wallU, mu1 = dir > 0 ? wallU : wallU + MAILBOX_D;
    const mv0 = streetLow ? 1.0 : D - 1.0 - len, mv1 = streetLow ? 1.0 + len : D - 1.0;
    mailboxes.push({ ring: ring({ u0: mu0, u1: mu1, v0: mv0, v1: mv1 }), columns: cols });

    // Nebenräume: Zone neben dem Durchgang, dann hinter dem Kern; hofseitig beginnend
    const zone: R = dir > 0 ? { u0: pass.u1, u1: strip.u1, v0: 0, v1: D } : { u0: strip.u0, u1: pass.u0, v0: 0, v1: D };
    const zones: R[] = [];
    // genügt die Fläche hinter dem Kern und ist die Zone neben dem Durchgang breit wie ein Laden, zuerst hinter dem Kern (die Zone
    // bleibt am Stück und wird Gewerbe statt Müll- und Kinderwagenraum mit Reststück)
    const behindFirst = need === 0 && behindUse > 0 && rw(zone) >= MIN_SHOP_W;
    if (behindFirst) zones.push(behind);
    if (rw(zone) > 0.5) zones.push(zone);
    if (!behindFirst && behindUse > 0) zones.push(behind);
    let zi = 0, cursor = 0;
    const take = (z: R, from: number, depth: number): R => (streetLow ? { u0: z.u0, u1: z.u1, v0: z.v1 - from - depth, v1: z.v1 - from } : { u0: z.u0, u1: z.u1, v0: z.v0 + from, v1: z.v0 + from + depth });
    for (const it of list) {
      let left = it.area;
      while (left > 0.3 && zi < zones.length) {
        const z = zones[zi]!;
        const room = rh(z) - cursor;
        if (room < 1.2) { zi++; cursor = 0; continue; }
        // Raum nicht auf zwei Zonen verteilen: passt er hier nicht mehr, aber in die nächste, dort beginnen (Rest hier wird Nebenraum)
        const next = zones[zi + 1];
        if (room * rw(z) < left * 0.9 && next && rh(next) * rw(next) >= left && left === it.area) {
          const restR = take(z, cursor, room);
          if (ra(restR) >= 2) addRoom('storage', restR, 'Ancillary room');
          zi++;
          cursor = 0;
          continue;
        }
        // Mindesttiefe 2,00 m, in breiten Zonen bis 2,40 m (Nutzer 08.12.2026: „kleinteilige und/oder schmale Räume vermeiden“;
        // vorher 1,60 m – Streifen von 1,60 × 5,95 m)
        // (reicht der Platz so nicht und wird das Band verbreitert, genügen 2,00 m)
        const minDepth = extra > 0 ? NARROW_M : Math.min(ROOM_MIN_W, Math.max(NARROW_M, rw(z) * 0.45));
        const depth = Math.min(room, Math.max(minDepth, left / rw(z)));
        const r = take(z, cursor, depth);
        addRoom(it.kind, r, it.label);
        if (it.kind === 'waste' && Math.abs((streetLow ? r.v1 : r.v0) - courtV) < 0.05) sideDoor('outside', r.u0, r.u1, courtV);
        left -= ra(r);
        cursor += depth;
        if (rh(z) - cursor < NARROW_M) {
          // Rest der Zone dem letzten Raum zuschlagen
          const restR = take(z, cursor, rh(z) - cursor);
          if (ra(restR) > 0.05 && rooms.length) {
            const last = rooms[rooms.length - 1]!;
            const merged = streetLow ? { ...r, v0: z.v0 } : { ...r, v1: z.v1 };
            last.ring = ring(merged);
            last.area = ra(merged);
          }
          zi++;
          cursor = 0;
        }
      }
      unplaced += Math.max(0, left);
    }
    // ungenutzter Rest der Zonen: Nebenraum
    for (; zi < zones.length; zi++, cursor = 0) {
      const z = zones[zi]!;
      const restR = take(z, cursor, rh(z) - cursor);
      if (ra(restR) >= 2) addRoom('storage', restR, 'Ancillary room');
    }
  });

  // ---- Gewerbe: Haus ohne Eingangsbänder ----
  const cuts = [...strips].sort((a, b) => a.u0 - b.u0);
  const free: [number, number][] = [];
  let at = 0;
  for (const s of cuts) { if (s.u0 > at + 0.05) free.push([at, s.u0]); at = Math.max(at, s.u1); }
  if (L > at + 0.05) free.push([at, L]);
  let no = 0;
  for (const [a, b] of free) {
    const r: R = { u0: a, u1: b, v0: 0, v1: D };
    if (rw(r) < MIN_SHOP_W) { addRoom('storage', r, 'Ancillary room'); continue; }
    no++;
    // WC/Teeküche am Eingangsband, hofseitig – aus der Gewerbefläche ausgeschnitten (Prüfstand 05.12.2026: sie lag doppelt)
    let san: R | null = null;
    if (rw(r) >= 6) {
      const nearStrip = cuts.some((s) => Math.abs(s.u1 - a) < 0.05) ? 'left' : 'right';
      const su0 = nearStrip === 'left' ? a : b - 2.4, su1 = nearStrip === 'left' ? a + 2.4 : b;
      san = streetLow ? { u0: su0, u1: su1, v0: D - 2.2, v1: D } : { u0: su0, u1: su1, v0: 0, v1: 2.2 };
    }
    let shop: Ring = ring(r);
    if (san) {
      try {
        const m = polygonClipping.difference([[...shop, shop[0]!]], [[...ring(san), ring(san)[0]!]]);
        if (m.length === 1 && m[0]!.length === 1) shop = m[0]![0]!.slice(0, -1) as Ring;
      } catch {
        /* Rechteck behalten */
      }
    }
    rooms.push({ kind: 'commercial', ring: shop, area: ra(r) - (san && shop.length > 4 ? ra(san) : 0), label: 'Commercial unit', no });
    if (san) rooms.push({ kind: 'sanitary', ring: ring(san), area: ra(san), label: 'WC / tea kitchen' });
    // Ladeneingang straßenseitig in der Mitte eines Feldes
    const mids = fieldLines.map((x) => x + F / 2).filter((m) => m > a + 0.8 && m < b - 0.8);
    const m = mids.length ? mids[Math.floor((mids.length - 1) / 2)]! : (a + b) / 2;
    doors.push({ kind: 'shop', a: pt(m - 0.625, streetV), b: pt(m + 0.625, streetV) });
  }
  const inCommercial = (u: number, margin = 0) => free.some(([a, b]) => b - a >= MIN_SHOP_W && u > a + margin && u < b - margin);

  // ---- Stützen: Achsen × (Fassaden + innere Reihen) im Gewerbe ----
  const columns: Ring[] = [];
  const h = COLUMN_M / 2;
  // nur innere Reihen (Nutzer 11.12.2026: „nur im Inneren dargestellt werden, nicht über den Außenwänden“) – an der Fassade und an den
  // Giebeln trägt die Außenwand
  const colV = rows.filter((vv) => vv > 0.6 && vv < D - 0.6);
  for (const u of axesU) {
    if (!inCommercial(u, -0.3) || u < 0.6 || u > L - 0.6) continue;
    for (const vv of colV) columns.push(ring({ u0: u - h, u1: u + h, v0: vv - h, v1: vv + h }));
  }
  const axes: GroundFloorBlock['axes'] = axesU.map((u, k) => ({ a: pt(u, -1.2), b: pt(u, D + 1.2), label: String(k + 1) }));
  rows.forEach((vv, k) => axes.push({ a: pt(-1.2, vv), b: pt(L + 1.2, vv), label: String.fromCharCode(65 + k) }));

  // ---- Abfangträger unter tragenden Wänden darüber, die nicht auf Achse/Reihe stehen ----
  const beams: GroundFloorBlock['beams'] = [];
  let wOn = 0, wTr = 0;
  for (const w of transverse) {
    const u = (w.a[0] + w.b[0]) / 2;
    if (!inCommercial(u, 0.3)) continue;
    if (onAxis(u)) { wOn++; continue; }
    wTr++;
    beams.push({ a: pt(u, Math.max(0, Math.min(w.a[1], w.b[1]))), b: pt(u, Math.min(D, Math.max(w.a[1], w.b[1]))) });
  }
  for (const w of longit) {
    const vv = (w.a[1] + w.b[1]) / 2;
    const u0 = Math.min(w.a[0], w.b[0]), u1 = Math.max(w.a[0], w.b[0]);
    // nur der Teil über dem Gewerbe
    for (const [a, b] of free) {
      const s0 = Math.max(a, u0), s1 = Math.min(b, u1);
      if (b - a < MIN_SHOP_W || s1 - s0 < 0.5) continue;
      if (onRow(vv)) { wOn++; continue; }
      wTr++;
      beams.push({ a: pt(s0, vv), b: pt(s1, vv) });
    }
  }

  // nicht rechteckiger Umriss: Räume auf den Umriss zuschneiden
  const outlineRing: Ring = v.outline.map((p) => [p.x, p.y] as P);
  if (Math.abs(area(outlineRing)) < 0.97 * L * D) {
    for (const r of rooms) {
      const c = clipTo(r.ring, outlineRing);
      if (c) { r.ring = c; r.area = Math.abs(area(c)); }
    }
    for (let k = rooms.length - 1; k >= 0; k--) if (rooms[k]!.area < 0.3) rooms.splice(k, 1);
  }

  return {
    outline: outlineRing,
    rooms,
    mailboxes,
    doors,
    columns,
    axes,
    beams,
    stairs: v.cores.map((c) => c.stair.map((p) => [p.x, p.y] as P)),
    landings: v.cores.map((c) => c.landing.map((p) => [p.x, p.y] as P)),
    lifts: v.cores.flatMap((c) => (c.lift ? [c.lift.map((p) => [p.x, p.y] as P)] : [])),
    // keine Schächte im EG (Nutzer 08.12.2026: „zeichne keine Schächte“) – ihre Fläche gehört zu den Räumen
    shafts: [],
    partitions: [],
    holeM2: 0,
    walls: { onAxis: wOn, transfer: wTr },
    ...(unplaced > 0.5 ? { unplaced } : {}),
  } as GroundFloorBlock & { unplaced?: number };
}

/**
 * Wandstärken der Obergeschosse (Nutzer 08.12.2026: „wie die Darstellung der Obergeschosse“): tragende Trenn- und Kernwände
 * (heavy) und leichte Innenwände (light) als Median der Wände darüber; ohne Angabe 25 bzw. 10 cm wie der Grundrissgenerator.
 */
export function upperWallThickness(v: Pick<FpVariant, 'walls'>): { heavy: number; light: number } {
  const med = (k: string[], d: number) => {
    const ts = (v.walls ?? []).filter((w) => k.includes(w.kind) && w.thicknessM > 0.05).map((w) => w.thicknessM).sort((a, b) => a - b);
    return ts.length ? ts[Math.floor(ts.length / 2)]! : d;
  };
  return { heavy: med(['party', 'core'], 0.25), light: med(['inner'], 0.1) };
}
/** Stärke der Trennwand je Raumart (m): WC/Teeküche im Gewerbe leicht wie Innenwände, alle übrigen (F90) wie Trennwände darüber */
const partitionT = (k: GroundRoomKind, th: { heavy: number; light: number }): number => (k === 'sanitary' ? th.light : th.heavy);
/** Nebenräume mit Tür zum Foyer */
const NEEDS_DOOR: GroundRoomKind[] = ['waste', 'pram', 'bike', 'utility', 'technical', 'storage'];
const DOOR_W = 1.0;

/** gemeinsame Kantenstücke zweier Ringe (kollinear, überlappend, Toleranz tol) */
export function sharedSegments(r1: Ring, r2: Ring, tol = 0.05): [P, P][] {
  const out: [P, P][] = [];
  for (let i = 0; i < r1.length; i++) {
    const a = r1[i]!, b = r1[(i + 1) % r1.length]!;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    for (let j = 0; j < r2.length; j++) {
      const c = r2[j]!, d = r2[(j + 1) % r2.length]!;
      const dist = (p: P) => Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux);
      if (dist(c) > tol || dist(d) > tol) continue;
      const tc = (c[0] - a[0]) * ux + (c[1] - a[1]) * uy, td = (d[0] - a[0]) * ux + (d[1] - a[1]) * uy;
      const t0 = Math.max(0, Math.min(tc, td)), t1 = Math.min(L, Math.max(tc, td));
      if (t1 - t0 > tol) out.push([[a[0] + ux * t0, a[1] + uy * t0], [a[0] + ux * t1, a[1] + uy * t1]]);
    }
  }
  return out;
}
const segLen = (s: [P, P]) => Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]);

/** Polygon-Ringe (ohne Schlusspunkt) aus einem MultiPolygon, nur Außenringe */
const outers = (m: MultiPolygon): Ring[] => m.map((pg) => pg[0]!.slice(0, -1).map((p) => [p[0], p[1]] as P));
const closed = (r: Ring) => [[...r, r[0]!]] as MultiPolygon[number];

/**
 * Abschluss eines Erdgeschoss-Abschnitts (Nutzer 05.12.2026: „Treppenkerne erhalten keine Wände wie in den Obergeschossen,
 * Nebenräume keine Wände und Grundrisse haben Lücken“):
 * 1. Lücken – Umriss ohne Räume, Kerne und Schächte – gehen an den Raum mit der längsten gemeinsamen Kante (sonst Nebenraum);
 * 2. Kernwände (Treppenraum, Aufzug, Schächte) aus dem Regelgeschoss, Trennwände auf allen Raumgrenzen im Inneren;
 * 3. Nebenräume erhalten eine Tür zum Foyer (bzw. zum Nachbarraum, der ans Foyer grenzt).
 */
/** Nebenräume (Müll, Kinderwagen, Fahrräder, Abstell, Technik) */
const ANC_KINDS: GroundRoomKind[] = ['storage', 'waste', 'pram', 'bike', 'utility', 'technical'];
function finishBlock<B extends GroundFloorBlock>(v: FpVariant, g: B): B {
  const outline = g.outline;
  const fr = frameOf(v.outline);
  // Rechteck je Kern aus Treppe, Podest und Aufzug, bis an die Außenwand, wenn er höchstens 0,5 m davor endet (dort liegt im
  // Regelgeschoss die Außenwand)
  const toWall = (bx: R): R => ({ u0: bx.u0 < 0.5 ? 0 : bx.u0, u1: fr.L - bx.u1 < 0.5 ? fr.L : bx.u1, v0: bx.v0 < 0.5 ? 0 : bx.v0, v1: fr.D - bx.v1 < 0.5 ? fr.D : bx.v1 });
  // Schächte am Kern gehören mit ins Rechteck: im EG Kernfläche ohne Schachtwände, sonst stünden an ihrer Stelle Nischen im Foyer
  // (Nutzer 08.12.2026: „Foyer … hat jetzt Nischen an der Stelle der Schächte“)
  const coreBoxes = v.cores.map((c) => {
    let bx = bboxUV([...c.stair, ...c.landing, ...(c.lift ?? [])].map(fr.toUV));
    for (const s of v.shafts ?? []) {
      const sb = bboxUV(s.map(fr.toUV));
      // (nur wenn das Rechteck dadurch höchstens 0,6 m wächst: ein tieferer Schacht zöge sonst ein Kernband über die ganze Kernbreite)
      const ub = union(bx, sb);
      if (near(bx, sb, 0.6) && Math.max(bx.u0 - ub.u0, ub.u1 - bx.u1, bx.v0 - ub.v0, ub.v1 - bx.v1) <= 0.6) bx = ub;
    }
    return toWall(bx);
  });
  const boxRing = (bx: R): Ring => [fr.toXY(bx.u0, bx.v0), fr.toXY(bx.u1, bx.v0), fr.toXY(bx.u1, bx.v1), fr.toXY(bx.u0, bx.v1)];
  /** Außenkanten der Kernwände (Umriss der Treppenhäuser wie im Regelgeschoss) – dort keine Trennwand */
  const coreOuters: Ring[] = [];
  /** Kernumrisse (Achse, Rechteck) – Kernwände des Regelgeschosses daneben rücken darauf */
  const coreRects: Ring[] = [];
  /** Kernwände auf den offenen Seiten des Kerns (im Regelgeschoss zum Flur offen) */
  const coreOpen: { a: P; b: P; t: number; mid: P }[] = [];
  // Podestflächen des Regelgeschosses gehören zum Kern, aber nur im Kernrechteck: der Stichflur darüber ragte sonst als Kasten
  // in den Laden (Nutzer 08.12.2026: „was sollen die merkwürdigen Flächen hier sein?“)
  for (const c of v.circulation ?? []) {
    if (c.kind !== 'LANDING' || c.polygon.length < 3) continue;
    const ring = closed(c.polygon.map((p) => [p.x, p.y] as P));
    for (const bx of coreBoxes) {
      let m: MultiPolygon = [];
      try { m = polygonClipping.intersection(ring, closed(boxRing(bx))) as MultiPolygon; } catch { /* ohne Stichflur */ }
      for (const r of outers(m)) if (Math.abs(area(r)) > 0.05) { g.landings.push(r); (g.floorLandings ??= []).push(cleanRing(r)); }
    }
  }
  const occupied: Ring[] = [...g.stairs, ...g.landings, ...g.lifts, ...g.shafts].filter((r) => r.length >= 3);
  const holesOf = (): Ring[] => {
    try {
      // (aktueller Stand der Kernflächen – Podestreste, die der Kernumriss unten abgibt, sind danach Lücken)
      const used = [...g.rooms.map((r) => r.ring), ...g.stairs, ...g.landings, ...g.lifts, ...g.shafts].filter((r) => r.length >= 3).map(closed);
      const snap = (pg: MultiPolygon[number]) => pg.map((r) => r.map((p) => [Math.round(p[0]! * 1000) / 1000, Math.round(p[1]! * 1000) / 1000] as [number, number]));
      let diff: MultiPolygon;
      try {
        diff = (used.length ? polygonClipping.difference(closed(outline), ...used) : [closed(outline)]) as MultiPolygon;
      } catch {
        // polygon-clipping scheitert gelegentlich an fast kollinearen Kanten: auf mm gerundet nochmals
        diff = (used.length ? polygonClipping.difference(snap(closed(outline)), ...used.map(snap)) : [closed(outline)]) as MultiPolygon;
      }
      // Lücke rings um einen Kern (Polygon mit Loch): an den Kanten des Lochs zerschneiden, sonst deckte ihr Außenring den Kern zu
      const out: Ring[] = [];
      for (const pg of diff) {
        if (pg.length === 1) { out.push(...outers([pg])); continue; }
        const q = pg[0]!.map((p) => fr.toUV({ x: p[0], y: p[1] }));
        const cu = uniq([Math.min(...q.map((p) => p[0])), Math.max(...q.map((p) => p[0])), ...pg.slice(1).flatMap((h) => h.map((p) => fr.toUV({ x: p[0], y: p[1] })[0]))]);
        const cv = uniq([Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[1])), ...pg.slice(1).flatMap((h) => h.map((p) => fr.toUV({ x: p[0], y: p[1] })[1]))]);
        for (let i = 0; i + 1 < cu.length; i++)
          for (let j = 0; j + 1 < cv.length; j++) {
            const cell: Ring = [fr.toXY(cu[i]!, cv[j]!), fr.toXY(cu[i + 1]!, cv[j]!), fr.toXY(cu[i + 1]!, cv[j + 1]!), fr.toXY(cu[i]!, cv[j + 1]!)];
            let m: MultiPolygon;
            try { m = polygonClipping.intersection([pg] as MultiPolygon, closed(cell)) as MultiPolygon; } catch { m = polygonClipping.intersection([snap(pg)] as MultiPolygon, snap(closed(cell))) as MultiPolygon; }
            out.push(...outers(m));
          }
      }
      // (Rückläufer längs der Außenwand aus der Verschneidung entfernen, sonst hinge das Stück über eine Kante am Nachbarn)
      return out.map(cleanRing).filter((r) => Math.abs(area(r)) > 0.05);
    } catch {
      return [];
    }
  };
  // 1. Lücken schließen (mehrere Durchgänge: Stücke einer zerschnittenen Lücke hängen auch an schon verteilten Stücken)
  // Fugen zwischen Treppe, Podest und Aufzug (Wandstärke, kein Quadrat 0,5 m passt hinein) gehören zum Kern
  // nur innerhalb des Rechtecks aus Treppe, Podest und Aufzug eines Kerns (sonst Inseln im Laden neben dem Stichflur darüber)
  const atCore = (r: Ring) => occupied.some((o) => sharedSegments(r, o).reduce((s, x) => s + segLen(x), 0) > 0.1);
  const touchesCore = (r: Ring) => {
    const q = r.map((p) => fr.toUV({ x: p[0], y: p[1] }));
    const inBox = coreBoxes.some((bx) => q.every((p) => p[0] >= bx.u0 - 0.3 && p[0] <= bx.u1 + 0.3 && p[1] >= bx.v0 - 0.3 && p[1] <= bx.v1 + 0.3));
    return inBox && atCore(r);
  };
  // schmale Stücke am Kern (unter 1,20 m) erst nach den übrigen: in einen Nachbarraum, der davon nicht schmal wird, sonst zum Kern
  // (sonst ein Arm des Foyers oder Ladens neben dem Treppenhaus)
  const slim: Ring[] = [];
  const inCoreBox = (r: Ring) => {
    const q = r.map((p) => fr.toUV({ x: p[0], y: p[1] }));
    return coreBoxes.some((bx) => q.every((p) => p[0] >= bx.u0 - 0.3 && p[0] <= bx.u1 + 0.3 && p[1] >= bx.v0 - 0.3 && p[1] <= bx.v1 + 0.3));
  };
  let open = holesOf().filter((h) => {
    // alles im Kernrechteck ist Kern (Schachtflächen, Fugen) – außer dem Spalt zwischen Kernwand und Nebenraum dahinter: der gehört zum
    // Nebenraum (Nutzer 16.12.2026: „Versätze bei Zweispännern löschen“ – sonst Wandstummel und Kerben an der Kernecke)
    const atAnc = g.rooms.some((r) => ANC_KINDS.includes(r.kind) && sharedSegments(h, r.ring).reduce((s, x) => s + segLen(x), 0) > 0.8);
    if (inCoreBox(h) && !(atAnc && narrowParts(h, fr, 0.3).wide < 0.05)) { g.landings.push(h); occupied.push(h); return false; }
    if (!atCore(h)) return true;
    // Fuge zwischen Kernteilen nur, wenn kein Raum daran grenzt – sonst stünden Raumwand und Kernwand doppelt (Nutzer 08.12.2026:
    // „Wandstärken … teilweise deutlich zu dick“)
    const atRoom = g.rooms.some((r) => sharedSegments(h, r.ring).reduce((s, x) => s + segLen(x), 0) > 0.3);
    if (!atRoom && narrowParts(h, fr, 0.5).wide < 0.05) { g.landings.push(h); occupied.push(h); return false; }
    if (narrowParts(h, fr, 1.2).wide < 0.05) { slim.push(h); return false; }
    return true;
  });
  for (let pass = 0; pass < 4 && open.length; pass++) {
    const rest: Ring[] = [];
    for (const hole of open) {
      const cands = g.rooms
        .map((r) => ({ r, len: sharedSegments(hole, r.ring).reduce((s, x) => s + segLen(x), 0) * (r.kind === 'commercial' ? 0.8 : 1) })) // lieber Foyer/Nebenraum als Gewerbe
        .filter((c) => c.len > 0.2)
        .sort((a, b) => b.len - a.len);
      const hit = cands.find((c) => mergeInto(c.r, hole));
          if (!hit) rest.push(hole);
    }
    if (rest.length === open.length) break;
    open = rest;
  }
  for (const h of slim) {
      // (Foyer zuletzt: ein Schachtstreifen am Kern wäre dort eine Nische, Nutzer 08.12.2026)
    const ok = g.rooms
      .filter((r) => r.kind !== 'sanitary' && sharedSegments(h, r.ring).reduce((s, x) => s + segLen(x), 0) > 0.8)
      .sort((x, y) => Number(x.kind === 'foyer') - Number(y.kind === 'foyer'))
      .some((r) => {
        const u = unionSolid(r.ring, h);
        // (das Foyer ist Durchgang: es nimmt den Streifen bis an die Kernwand auf, aber nicht als Nische – dann bekommt sein Umriss
        // mehr Ecken, Nutzer 08.12.2026: „Foyer … hat jetzt Nischen an der Stelle der Schächte“; der Streifen gehört dann zum Kern)
        if (!u) return false;
        if (r.kind === 'foyer' ? cleanRing(u).length > cleanRing(r.ring).length : narrowParts(u, fr).narrow > narrowParts(r.ring, fr).narrow + 0.1) return false;
        return mergeInto(r, h);
      });
    if (!ok) { g.landings.push(h); occupied.push(h); }
  }
  // Reste ohne Nachbarraum: kleine am Kern gehören zum Kern (Nebenflächen des Treppenhauses darüber), sonst Nebenraum
  for (const hole of open) {
    const a = Math.abs(area(hole));
    if (a < SMALL_REST_M2 && touchesCore(hole)) { g.landings.push(hole); occupied.push(hole); continue; }
    g.rooms.push({ kind: 'storage', ring: hole, area: a, label: 'Ancillary room' });
  }
  // schmale Streifen und Kleinstflächen auflösen (Nutzer 08.12.2026: „Vermeide kleinteilige und/oder schmale Räume im Erdgeschoss“)
  tidyRooms(v, g, (piece) => {
    if (Math.abs(area(piece)) >= SMALL_REST_M2 || !touchesCore(piece)) return false;
    g.landings.push(piece);
    occupied.push(piece);
    return true;
  });
  // große Restflächen (≥ 40 m²) sind kein Nebenraum: zum angrenzenden Gewerbe, sonst eigene Gewerbeeinheit
  for (let k = g.rooms.length - 1; k >= 0; k--) {
    const r = g.rooms[k]!;
    if (r.kind !== 'storage' || r.label !== 'Ancillary room' || r.area < 40) continue;
    const shop = g.rooms.filter((o) => o.kind === 'commercial').map((o) => ({ o, len: sharedSegments(r.ring, o.ring).reduce((s, x) => s + segLen(x), 0) })).sort((a, b) => b.len - a.len)[0];
    if (shop && shop.len >= 2 && mergeInto(shop.o, r.ring)) {
      g.rooms.splice(k, 1);
    } else {
      r.kind = 'commercial';
      r.label = 'Commercial unit';
      // Ladentür in der längsten Kante an der Außenwand
      const out = r.ring
        .map((a, i) => sharedSegments([a, r.ring[(i + 1) % r.ring.length]!], outline, 0.05))
        .flat()
        .sort((p, q) => segLen(q) - segLen(p))[0];
      if (out && segLen(out) >= 2) {
        const m: P = [(out[0][0] + out[1][0]) / 2, (out[0][1] + out[1][1]) / 2], L = segLen(out);
        const ux = (out[1][0] - out[0][0]) / L, uy = (out[1][1] - out[0][1]) / L;
        g.doors.push({ kind: 'shop', a: [m[0] - ux * 0.625, m[1] - uy * 0.625], b: [m[0] + ux * 0.625, m[1] + uy * 0.625] });
      }
    }
  }
  // Zugang zum Geschosspodest: liegt das Foyer auf der anderen Seite des Kerns (die Tür führte sonst unter das Zwischenpodest,
  // Nutzer 08.12.2026), ein Flur von 1,50 m längs des Kerns aus Gewerbe- bzw. Restfläche bis an das Podest
  accessCorridors(g, fr, coreBoxes, occupied);
  // Treppenhaus in allen Geschossen gleich (Nutzer 11.12.2026: „Die Treppenhäuser in allen Geschossen exakt gleich in ihrer Geometrie“,
  // vorher „das trapezförmige Treppenhaus wird begradigt“): Umriss = Achsen der Kernwände des Regelgeschosses; die Kernfläche reicht bis
  // zur Achse (das Wandband der Zeichnung liegt mittig darauf wie im OG), die Räume bis zur Außenkante der Kernwand. Was zwischen dem
  // Rechteck der Raumaufteilung und dem Umriss frei bleibt, geht je Seite an den Raum dahinter (an der Fuge zum Nachbarabschnitt: Kern)
  /**
   * Reststück an den Raum mit der längsten gemeinsamen Kante – mit Toleranz (Kanten um wenige Zentimeter versetzt, Nutzer 11.12.2026:
   * „Immer noch viele Vor- und Rücksprünge“); klappt die Vereinigung nicht, wird das Stück bis an den Raum ergänzt (ohne Kerne)
   */
  const absorb = (piece: Ring, blockers: Ring[]): boolean => {
    for (const tol of [0.02, 0.15, 0.3]) {
      const to = g.rooms.map((r) => ({ r, len: sharedSegments(piece, r.ring, tol).reduce((s, x) => s + segLen(x), 0) })).filter((x) => x.len > 0.02).sort((x, y) => y.len - x.len)[0];
      if (!to) continue;
      if (mergeInto(to.r, piece)) return true;
      try {
        const q = outers(polygonClipping.difference(polygonClipping.intersection(closed(offsetConvex(convexHull(piece), tol + 0.02)), closed(outline)) as MultiPolygon, ...blockers.map(closed), ...[...g.stairs, ...g.lifts].filter((r) => r.length >= 3).map(closed), ...g.rooms.map((r) => closed(r.ring))) as MultiPolygon).sort((x, y) => Math.abs(area(y)) - Math.abs(area(x)))[0];
        if (q && mergeInto(to.r, q)) return true;
      } catch { /* weiter */ }
    }
    return false;
  };
  for (const c of v.cores) {
    // nur schief zum Abschnitt stehende Kerne (achsparallele Kerne deckt das Kernrechteck oben schon genau)
    const sa = c.stair.map((p) => fr.toUV(p));
    const skew = sa.some((p, i) => {
      const q = sa[(i + 1) % sa.length]!;
      const ang = Math.abs(Math.atan2(q[1] - p[1], q[0] - p[0])) % (Math.PI / 2);
      return Math.min(ang, Math.PI / 2 - ang) > (2 * Math.PI) / 180;
    });
    // alle Kerne (Nutzer 11.12.2026: „Immer noch viele Vor- und Rücksprünge“): auch achsparallele Kerne als Rechteck bis zur Achse
    void skew;
    const ax = coreAxis(v, c);
    if (!ax) continue;
    coreRects.push(ax.ring);
    const { t: ct } = ax;
    // (im EG endet der Kern an der Innenkante der Außenwand bzw. am Umriss)
    let C = ax.ring;
    try { C = outers(polygonClipping.intersection(closed(ax.ring), closed(outline)) as MultiPolygon).sort((a2, b2) => Math.abs(area(b2)) - Math.abs(area(a2)))[0] ?? C; } catch { /* ganz */ }
    const outer = offsetConvex(ax.ring, ct / 2);
    coreOuters.push(outer);
    // offene Seiten des Kerns (im Regelgeschoss zum Flur) schließt im EG eine Kernwand – außer an der Außenwand
    for (const [a, b] of ax.open) {
      const onOut = sharedSegments([a, b], outline, 0.3).reduce((s, x) => s + segLen(x), 0) > 0.5 * segLen([a, b]);
      if (!onOut) coreOpen.push({ a, b, t: ct, mid: centroidOf(ax.ring) });
    }
    const ctr = centroidOf(C);
    const [cu, cv] = fr.toUV({ x: ctr[0], y: ctr[1] });
    const bx0 = coreBoxes.find((q) => cu >= q.u0 - 0.1 && cu <= q.u1 + 0.1 && cv >= q.v0 - 0.1 && cv <= q.v1 + 0.1);
    if (!bx0) continue;
    const bx = union(bx0, bboxUV(outer.map((p) => ({ x: p[0], y: p[1] })).map(fr.toUV)));
    // Räume enden an der Außenkante der Kernwand
    for (const r of g.rooms) {
      try {
        const m = polygonClipping.difference(closed(r.ring), closed(outer)) as MultiPolygon;
        const big = outers(m).sort((a2, b2) => Math.abs(area(b2)) - Math.abs(area(a2)))[0];
        if (big && Math.abs(Math.abs(area(big)) - r.area) > 0.01) { r.ring = big; r.area = Math.abs(area(big)); }
      } catch { /* unverändert */ }
    }
    const grow = (q: R, d: number): R => ({ u0: q.u0 - d, u1: q.u1 + d, v0: q.v0 - d, v1: q.v1 + d });
    const ex = grow(bx, 0.7), exR = boxRing(ex);
    const others = [...g.stairs, ...g.lifts].filter((r) => r.length >= 3 && !insideRing(centroidOf(r), C));
    let rest: MultiPolygon = [];
    try {
      const area0 = polygonClipping.intersection(closed(exR), closed(outline)) as MultiPolygon;
      rest = polygonClipping.difference(area0, closed(outer), ...g.rooms.map((r) => closed(r.ring)), ...others.map(closed)) as MultiPolygon;
    } catch { continue; }
    const keep: Ring[] = [];
    for (let k = 0; k < 4; k++) {
      const far = (p: P): P => [ctr[0] + (p[0] - ctr[0]) * 3, ctr[1] + (p[1] - ctr[1]) * 3];
      const sector: Ring = [ctr, far(exR[k]!), far(exR[(k + 1) % 4]!)];
      let parts: Ring[] = [];
      try { parts = outers(polygonClipping.intersection(rest, closed(sector)) as MultiPolygon); } catch { continue; }
      for (const piece of parts) {
        if (Math.abs(area(piece)) < 0.02) continue;
        if (!absorb(piece, [outer])) keep.push(piece);
      }
    }
    // Kernfläche: Umriss bis zur Achse ohne Treppe und Aufzug (+ Reste ohne Nachbarraum)
    let fill: Ring[] = [];
    try { fill = outers(polygonClipping.difference(closed(C), ...[...g.stairs, ...g.lifts].filter((r) => r.length >= 3 && insideRing(centroidOf(r), C)).map(closed)) as MultiPolygon).filter((q) => Math.abs(area(q)) > 0.05); } catch { /* ohne */ }
    // (alles Bisherige im Umfeld des Kerns weicht: Kernfläche ist genau der Umriss, der Rest gehört den Räumen)
    // (auch kleine Podestreste, die außen am Kernumriss kleben – sie gehen unten als Restlücke an den Raum daneben)
    const nearC = (r: Ring) => !insideRing(centroidOf(r), C) && Math.abs(area(r)) < 4 && r.some((p) => C.some((a2, i) => distSeg(p, a2, C[(i + 1) % C.length]!) < ct + 0.1));
    const inCore = (r: Ring) => insideRing(centroidOf(r), exR) || nearC(r);
    g.landings = [...g.landings.filter((r) => !inCore(r)), ...fill, ...keep];
    if (g.floorLandings) g.floorLandings = g.floorLandings.flatMap((r) => {
      if (!inCore(r)) return [r];
      try { return outers(polygonClipping.intersection(closed(r), closed(C)) as MultiPolygon).filter((q) => Math.abs(area(q)) > 0.05); } catch { return [r]; }
    });
  }
  // Restlücken neben den Kernen (zwischen Kernrechteck und Kernumriss) an den Raum mit der längsten gemeinsamen Kante
  if (coreOuters.length) for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const h of holesOf()) if (absorb(h, coreOuters)) moved = true;
    if (!moved) break;
  }
  // Ringe glätten: Schlitze und Spitzen ohne Fläche (aus gerundeten Verschneidungen) würden sonst als Trennwand gezeichnet
  for (const r of g.rooms) r.ring = cleanRing(r.ring);
  // Ladentüren nur in der Fassade (die Grenze zwischen zwei Flügeln eines Abschnitts liegt im Laden, Nutzer 08.12.2026); eine Einheit
  // ohne Tür bekommt sie in der längsten Kante an der Außenwand
  const onOutline = (d: { a: P; b: P }) => sharedSegments([d.a, d.b], outline, 0.05).reduce((s2, x) => s2 + segLen(x), 0) > 0.5;
  g.doors = g.doors.filter((d) => d.kind !== 'shop' || onOutline(d));
  for (const r of g.rooms.filter((x) => x.kind === 'commercial')) {
    if (g.doors.some((d) => d.kind === 'shop' && sharedSegments([d.a, d.b], r.ring, 0.05).length)) continue;
    const out = r.ring
      .map((a, i) => sharedSegments([a, r.ring[(i + 1) % r.ring.length]!], outline, 0.05))
      .flat()
      .sort((p2, q) => segLen(q) - segLen(p2))[0];
    if (!out || segLen(out) < 2) continue;
    const m: P = [(out[0][0] + out[1][0]) / 2, (out[0][1] + out[1][1]) / 2], L = segLen(out);
    const ux = (out[1][0] - out[0][0]) / L, uy = (out[1][1] - out[0][1]) / L;
    g.doors.push({ kind: 'shop', a: [m[0] - ux * 0.625, m[1] - uy * 0.625], b: [m[0] + ux * 0.625, m[1] + uy * 0.625] });
  }
  let no = 0;
  for (const r of g.rooms) if (r.kind === 'commercial') r.no = ++no;
  // Räume enden am Umriss des Abschnitts (Nutzer 11.12.2026: „doppelte Wände“ – ein Laden der schiefen Ecke ragte als Keil über die
  // Fuge in den Nachbarabschnitt, mit einer zweiten Wand neben der Fugenwand)
  for (const r of g.rooms) {
    try {
      const big = outers(polygonClipping.intersection(closed(r.ring), closed(outline)) as MultiPolygon).sort((x, y) => Math.abs(area(y)) - Math.abs(area(x)))[0];
      if (big && Math.abs(Math.abs(area(big)) - Math.abs(area(r.ring))) > 0.01) { r.ring = cleanRing(big); r.area = Math.abs(area(big)); }
    } catch { /* unverändert */ }
  }
  g.holeM2 = holesOf().reduce((s, r) => s + Math.abs(area(r)), 0);
  // Spalten unter 60 cm zwischen einem Nebenraum (WC, Müll, Kinderwagen …) und der nächsten Kante dahinter schließen (nach dem Anpassen an den Kernumriss:
  // dort entstehen sie – Reste zwischen Raster und Kernachse gehen an den Raum dahinter)
  facadeStrips(v, g);
  closeGaps(v, g);
  // 2. Wände: Kern und Schacht aus dem Regelgeschoss
  // Kernwände des Regelgeschosses; eine schiefe Außenwand des Kerns (Ausgleich einer schiefen Ecke) rückt auf die Kante des
  // Kernrechtecks – sonst stünden alte und neue Wand nebeneinander (Nutzer 11.12.2026: „doppelte Wände“)
  const onRect = (p: P) => coreRects.some((r) => insideRing(p, r) || r.some((a, i) => distSeg(p, a, r[(i + 1) % r.length]!) < 0.05));
  const walls: GroundWall[] = [];
  for (const w of v.walls.filter((x) => x.kind === 'core')) {
    const a: P = [w.a.x, w.a.y], b: P = [w.b.x, w.b.y];
    const ok = [0.1, 0.5, 0.9].every((s) => onRect([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]));
    if (ok) { walls.push({ a, b, t: w.thicknessM, kind: 'core' }); continue; }
    // nächste Kante eines Kernrechtecks (bis 1,5 m): Projektion der Wand darauf
    let best: { p: P; q: P; d: number } | null = null;
    for (const r of coreRects) for (let i = 0; i < r.length; i++) {
      const e0 = r[i]!, e1 = r[(i + 1) % r.length]!, L = segLen([e0, e1]) || 1;
      const ux = (e1[0] - e0[0]) / L, uy = (e1[1] - e0[1]) / L;
      const s = (p: P) => Math.max(0, Math.min(L, (p[0] - e0[0]) * ux + (p[1] - e0[1]) * uy));
      const d = (distSeg(a, e0, e1) + distSeg(b, e0, e1)) / 2;
      const ang = Math.abs((b[0] - a[0]) * uy - (b[1] - a[1]) * ux) / (segLen([a, b]) || 1);
      if (ang > 0.3 || d > 1.5 || (best && best.d <= d)) continue;
      const s0 = Math.min(s(a), s(b)), s1 = Math.max(s(a), s(b));
      if (s1 - s0 < 0.1) continue;
      best = { p: [e0[0] + ux * s0, e0[1] + uy * s0], q: [e0[0] + ux * s1, e0[1] + uy * s1], d };
    }
    if (best) walls.push({ a: best.p, b: best.q, t: w.thicknessM, kind: 'core' });
    else if (!coreRects.length) walls.push({ a, b, t: w.thicknessM, kind: 'core' });
  }
  // offene Seiten des Kerns: zum Foyer bleiben sie offen (wie im Regelgeschoss zum Flur: Zugang), sonst schließt sie eine Kernwand
  const foyerOpen: { a: P; b: P; t: number }[] = [];
  for (const o of coreOpen) {
    const L = segLen([o.a, o.b]) || 1;
    let nx = -(o.b[1] - o.a[1]) / L, ny = (o.b[0] - o.a[0]) / L;
    const m: P = [(o.a[0] + o.b[0]) / 2, (o.a[1] + o.b[1]) / 2];
    if ((m[0] - o.mid[0]) * nx + (m[1] - o.mid[1]) * ny < 0) { nx = -nx; ny = -ny; }
    const probe: P = [m[0] + nx * (o.t / 2 + 0.3), m[1] + ny * (o.t / 2 + 0.3)];
    const beyond = g.rooms.find((r) => insideRing(probe, r.ring));
    if (beyond?.kind === 'foyer') foyerOpen.push(o);
    else walls.push({ a: o.a, b: o.b, t: o.t, kind: 'core' });
  }
  const coreAx = [...walls.map((w) => ({ a: w.a, b: w.b, t: w.t })), ...foyerOpen];
  /** Stück einer Raumkante, das an einer Kernwand liegt (Außenkante der Kernwand): dort keine zweite Wand */
  const alongCore = (p: P, q: P) => [0.2, 0.5, 0.8].every((s) => {
    const m: P = [p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s];
    return coreAx.some((w) => distSeg(m, w.a, w.b) < w.t / 2 + 0.08);
  });
  // schmale Gewerbestreifen an der WC/Teeküche (Winkel: Kernband des einen Flügels, Eckstück mit WC des anderen): der Streifen steht im
  // Raster des WC, nicht des Abschnitts – dort gemessen und dem WC zugeschlagen (Nutzer 12.12.2026: ein Arm des Gewerbes von 0,5 m
  // zwischen Kernwand und WC/Teeküche, an seinen Enden Kerben in der Wand)
  for (const S of g.rooms.filter((x) => x.kind === 'sanitary')) {
    const fs = frameOf(S.ring.map((q) => ({ x: q[0], y: q[1] })));
    for (const r of g.rooms.filter((x) => x.kind === 'commercial')) {
      for (const piece of narrowParts(r.ring, fs, 1).parts) {
        const pa = Math.abs(area(piece));
        if (pa < 0.3 || pa >= SMALL_REST_M2) continue;
        if (sharedSegments(piece, S.ring).reduce((s2, x) => s2 + segLen(x), 0) < 0.8) continue;
        const cut = subtract(r.ring, piece);
        if (!cut || cut.length < 3 || Math.abs(Math.abs(area(cut)) - (Math.abs(area(r.ring)) - pa)) > 0.1) continue;
        if (!mergeInto(S, piece)) continue;
        r.ring = cut;
        r.area = Math.abs(area(cut));
      }
    }
  }
  // Sprung in der Grenze zweier Räume an der Kernecke (Nutzer 12.12.2026, Doppeltür der Eingangshalle: die Trennwand setzte 25 cm neben
  // der Kernwand fort, in der Wand blieb ein Versatz): die Grenze in der Flucht der Kernwand weiterführen, der Streifen wechselt den Raum
  let straightened = false;
  for (let guard = 0; guard < 12 && straightenStep(g, alongCore, coreAx); guard++) straightened = true;
  // Türen auf die nächste parallele Raumkante (sie standen in der verschobenen Grenze)
  if (straightened)
    for (const d of g.doors) {
      const L = segLen([d.a, d.b]);
      if (L < 0.3) continue;
      const ux = (d.b[0] - d.a[0]) / L, uy = (d.b[1] - d.a[1]) / L, m: P = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
      let best: { off: number; n: P } | null = null;
      for (const r of g.rooms)
        for (let k = 0; k < r.ring.length; k++) {
          const e0 = r.ring[k]!, e1 = r.ring[(k + 1) % r.ring.length]!, el = segLen([e0, e1]);
          if (el < L) continue;
          const ex = (e1[0] - e0[0]) / el, ey = (e1[1] - e0[1]) / el;
          if (Math.abs(ex * uy - ey * ux) > 0.03) continue;
          const t = (m[0] - e0[0]) * ex + (m[1] - e0[1]) * ey, off = (m[0] - e0[0]) * ey - (m[1] - e0[1]) * ex;
          if (t < 0 || t > el || Math.abs(off) > 0.3) continue;
          if (!best || Math.abs(off) < Math.abs(best.off)) best = { off, n: [ey, -ex] };
        }
      if (best && Math.abs(best.off) > 0.005) {
        const { off, n } = best;
        d.a = [d.a[0] - n[0] * off, d.a[1] - n[1] * off];
        d.b = [d.b[0] - n[0] * off, d.b[1] - n[1] * off];
      }
    }
  // Haus- und Hoftür, die nicht in der Außenwand liegt (Fuge zweier Flügel: die Straßenseite des einen ist die Trennwand zum anderen),
  // ist eine Innentür – als Außentür rückte die Zeichnung sie um die Wandstärke neben die Wand (Nutzer 12.12.2026, Doppeltür im Laden)
  for (const d of g.doors)
    if ((d.kind === 'house' || d.kind === 'court') && sharedSegments([d.a, d.b], outline, 0.1).reduce((s2, x) => s2 + segLen(x), 0) < 0.5 * segLen([d.a, d.b])) d.kind = 'inner';
  // Trennwände auf jeder Raumkante, die nicht auf dem Umriss liegt (Außenwand)
  const th = upperWallThickness(v);
  for (const r of g.rooms) {
    const t = partitionT(r.kind, th);
    for (let i = 0; i < r.ring.length; i++) {
      const a = r.ring[i]!, b = r.ring[(i + 1) % r.ring.length]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.05) continue;
      const onOutline = sharedSegments([a, b], outline, 0.05).reduce((s, x) => s + segLen(x), 0);
      if (onOutline >= Math.hypot(b[0] - a[0], b[1] - a[1]) - 0.05) continue;
      // Stücke außerhalb der Außenwand; zwischen Laden und seinem WC zieht das WC die leichte Wand (keine tragende Wand darauf)
      const san = r.kind === 'commercial' ? g.rooms.filter((x) => x.kind === 'sanitary').flatMap((x) => sharedSegments([a, b], x.ring, 0.05)) : [];
      const pieces = subtractSegments([a, b], [...sharedSegments([a, b], outline, 0.05), ...san]);
      for (const [p, q] of pieces) if (!alongCore(p, q)) walls.push({ a: p, b: q, t, kind: 'partition' });
    }
  }
  g.partitions = walls;
  // 3. Türen der Nebenräume zum Foyer (oder über einen Nebenraum, der ans Foyer grenzt)
  const foyers = g.rooms.filter((r) => r.kind === 'foyer');
  const hasDoor = new Set<GroundRoom>();
  const doorOn = (r: GroundRoom, other: GroundRoom): boolean => {
    const seg = sharedSegments(r.ring, other.ring).filter((x) => segLen(x) >= DOOR_W + 0.3).sort((p, q) => segLen(q) - segLen(p))[0];
    if (!seg) return false;
    const m: P = [(seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2];
    const L = segLen(seg), ux = (seg[1][0] - seg[0][0]) / L, uy = (seg[1][1] - seg[0][1]) / L;
    g.doors.push({ kind: 'inner', a: [m[0] - ux * DOOR_W / 2, m[1] - uy * DOOR_W / 2], b: [m[0] + ux * DOOR_W / 2, m[1] + uy * DOOR_W / 2] });
    hasDoor.add(r);
    return true;
  };
  const anc = g.rooms.filter((r) => NEEDS_DOOR.includes(r.kind));
  for (const r of anc) for (const f of foyers) if (!hasDoor.has(r) && doorOn(r, f)) break;
  for (let pass = 0; pass < 3; pass++)
    for (const r of anc) {
      if (hasDoor.has(r)) continue;
      for (const o of anc) if (o !== r && hasDoor.has(o) && doorOn(r, o)) break;
    }
  // WC/Teeküche und Nebenräume ohne Zugang aus Foyer oder Nebenraum: Tür zur Gewerbeeinheit daneben (Prüfstand 05.12.2026)
  const shops = g.rooms.filter((r) => r.kind === 'commercial');
  for (const r of g.rooms.filter((x) => x.kind === 'sanitary' || NEEDS_DOOR.includes(x.kind)))
    for (const o of shops) if (!hasDoor.has(r) && doorOn(r, o)) break;
  return g;
}

/** schmaler als das (Durchgang und WC ausgenommen; Nutzer 08.12.2026) */
export const NARROW_M = 2.0;
/** Restflächen (Nebenraum ohne Zweck, Gewerbe) darunter gehen im Nachbarraum auf */
export const SMALL_REST_M2 = 6;
type Frame = ReturnType<typeof frameOf>;
const uniq = (a: number[]) => [...a].sort((x, y) => x - y).filter((x, i, s) => i === 0 || x - s[i - 1]! > 0.01);

/**
 * Teile eines im Rahmen des Abschnitts rechtwinkligen Raums, in die kein Quadrat w × w passt (morphologische Öffnung):
 * schmale Streifen und Arme. `wide` = Fläche des übrigen Raums.
 */
export function narrowParts(ring: Ring, fr: Frame, w = NARROW_M): { parts: Ring[]; narrow: number; wide: number } {
  const q = ring.map((p) => fr.toUV({ x: p[0], y: p[1] }));
  const us = uniq(q.map((p) => p[0])), vs = uniq(q.map((p) => p[1]));
  if (us.length < 2 || vs.length < 2) return { parts: [], narrow: 0, wide: 0 };
  const base = us.slice(0, -1).map((u, i) => vs.slice(0, -1).map((vv, j) => insideRing([(u + us[i + 1]!) / 2, (vv + vs[j + 1]!) / 2], q)));
  const e = 1e-6;
  const fits = (x0: number, y0: number) => {
    const x1 = x0 + w, y1 = y0 + w;
    if (x0 < us[0]! - e || x1 > us[us.length - 1]! + e || y0 < vs[0]! - e || y1 > vs[vs.length - 1]! + e) return false;
    for (let i = 0; i + 1 < us.length; i++) {
      if (us[i + 1]! <= x0 + e || us[i]! >= x1 - e) continue;
      for (let j = 0; j + 1 < vs.length; j++) if (!(vs[j + 1]! <= y0 + e || vs[j]! >= y1 - e) && !base[i]![j]) return false;
    }
    return true;
  };
  const grid = (c: number[]) => uniq([...c, ...c.map((x) => x - w), ...c.map((x) => x + w)].filter((x) => x >= c[0]! - e && x <= c[c.length - 1]! + e));
  const gu = grid(us), gv = grid(vs);
  const cand = (c: number[], a: number, b: number) => uniq([...c, ...c.map((x) => x - w), a, b - w]).filter((x) => x >= b - w - e && x <= a + e);
  const bad: boolean[][] = [];
  let narrow = 0, wide = 0;
  for (let i = 0; i + 1 < gu.length; i++) {
    bad.push([]);
    for (let j = 0; j + 1 < gv.length; j++) {
      const a = (gu[i + 1]! - gu[i]!) * (gv[j + 1]! - gv[j]!);
      if (!insideRing([(gu[i]! + gu[i + 1]!) / 2, (gv[j]! + gv[j + 1]!) / 2], q)) { bad[i]!.push(false); continue; }
      // Zellmitte von einem Quadrat bedeckt (die Ränder der Öffnung liegen auf den Linien c, c ± w: je Zelle einheitlich)
      const mu = (gu[i]! + gu[i + 1]!) / 2, mv = (gv[j]! + gv[j + 1]!) / 2;
      const xs = cand(us, mu, mu), ys = cand(vs, mv, mv);
      const ok = xs.some((x0) => ys.some((y0) => fits(x0, y0)));
      bad[i]!.push(!ok);
      if (ok) wide += a; else narrow += a;
    }
  }
  // zusammenhängende schmale Zellen je ein Teil
  const parts: Ring[] = [];
  const seen = bad.map((r) => r.map(() => false));
  for (let i = 0; i < bad.length; i++)
    for (let j = 0; j < bad[i]!.length; j++) {
      if (!bad[i]![j] || seen[i]![j]) continue;
      const cells: Ring[] = [];
      const st: [number, number][] = [[i, j]];
      seen[i]![j] = true;
      while (st.length) {
        const [a, b] = st.pop()!;
        cells.push([fr.toXY(gu[a]!, gv[b]!), fr.toXY(gu[a + 1]!, gv[b]!), fr.toXY(gu[a + 1]!, gv[b + 1]!), fr.toXY(gu[a]!, gv[b + 1]!)]);
        for (const [c, d] of [[a + 1, b], [a - 1, b], [a, b + 1], [a, b - 1]] as [number, number][])
          if (bad[c]?.[d] && !seen[c]![d]) { seen[c]![d] = true; st.push([c, d]); }
      }
      parts.push(unionRings(cells));
    }
  return { parts, narrow, wide };
}

/**
 * Schmaler Streifen Gewerbe bzw. Restfläche längs der Fassade (Nutzer 12.12.2026: an der schiefen Ecke lag zwischen Müllraum, Foyer
 * und Außenwand ein Gewerbestreifen von knapp 1 m, Hof- und Mülltür führten hinein statt ins Freie): im Rahmen der Fassadenkante
 * bis FACADE_STRIP_M tief, dahinter schon ein anderer Raum (auch als Keil) – je Stück an den Raum dahinter (Abschnitt seiner Breite längs
 * der Fassade).
 * Außentüren, die danach nicht mehr in der Fassade liegen, rücken parallel auf sie.
 */
const FACADE_STRIP_M = 2.0;
function facadeStrips(v: FpVariant, g: GroundFloorBlock): void {
  const ol = v.outline.map((p) => [p.x, p.y] as P);
  for (let i = 0; i < ol.length; i++) {
    const a = ol[i]!, b = ol[(i + 1) % ol.length]!;
    const L = segLen([a, b]);
    if (L < 2) continue;
    const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    // Normale ins Haus
    let nx = -uy, ny = ux;
    const m: P = [(a[0] + b[0]) / 2 + nx * 0.3, (a[1] + b[1]) / 2 + ny * 0.3];
    if (!insideRing(m, ol)) { nx = -nx; ny = -ny; }
    const fe: Frame = {
      L, D: FACADE_STRIP_M, u0: 0,
      toUV: (p: PtM): P => [(p.x - a[0]) * ux + (p.y - a[1]) * uy, (p.x - a[0]) * nx + (p.y - a[1]) * ny],
      toXY: (u: number, w: number): P => [a[0] + ux * u + nx * w, a[1] + uy * u + ny * w],
    };
    const uvOf = (p: P) => fe.toUV({ x: p[0], y: p[1] });
    for (const r of [...g.rooms]) {
      if (r.kind !== 'commercial' && !(r.kind === 'storage' && r.label === 'Ancillary room')) continue;
      if (!g.rooms.includes(r)) continue;
      // Abschnitte der Fassade, an denen der Raum an der Fassade liegt, in FACADE_STRIP_M + 0,1 m Tiefe aber schon ein anderer Raum
      const spans: [number, number][] = [];
      let from = -1;
      for (let k = 0; k <= Math.ceil(L / 0.05); k++) {
        const u = Math.min(L, k * 0.05);
        const arm = u < L && insideRing(fe.toXY(u, 0.3), r.ring) && !insideRing(fe.toXY(u, FACADE_STRIP_M + 0.1), r.ring) && g.rooms.some((o) => o !== r && insideRing(fe.toXY(u, FACADE_STRIP_M + 0.1), o.ring));
        if (arm && from < 0) from = u;
        if (!arm && from >= 0) { if (u - from >= 0.8) spans.push([from, u]); from = -1; }
      }
      for (let [s0, s1] of spans) {
        // bis in die Ecke (die Probe 30 cm vor der Fassade fällt dort aus dem Raum)
        if (s0 < 0.5) s0 = -0.5;
        if (s1 > L - 0.5) s1 = L + 0.5;
        const p = clipTo(r.ring, [fe.toXY(s0, -0.2), fe.toXY(s1, -0.2), fe.toXY(s1, FACADE_STRIP_M + 0.1), fe.toXY(s0, FACADE_STRIP_M + 0.1)]);
        if (!p || p.length < 3) continue;
        const pa = Math.abs(area(p));
        if (pa < 0.3) continue;
        const cut = subtract(r.ring, p);
        if (!cut || cut.length < 3 || Math.abs(Math.abs(area(cut)) - (Math.abs(area(r.ring)) - pa)) > 0.05) continue;
        // Abschnitte längs der Fassade je Nachbarraum: nach der Lage der gemeinsamen Kante, Grenzen mittig dazwischen, lückenlos
        const nbs = g.rooms
          .filter((o) => o !== r && o.kind !== 'sanitary')
          .map((o) => ({ o, seg: sharedSegments(p, o.ring, 0.05) }))
          .filter((x) => x.seg.reduce((s2, y) => s2 + segLen(y), 0) >= 0.3)
          .map(({ o, seg }) => { const us = seg.flat().map((y) => uvOf(y)[0]); return { o, lo: Math.min(...us), hi: Math.max(...us) }; })
          .sort((x, y) => x.lo - y.lo);
        const plan: { o: GroundRoom; piece: Ring }[] = [];
        let rest: Ring | null = null;
        // Grenze zwischen zwei Nachbarn: in der Flucht ihrer gemeinsamen Wand bis an die Fassade (Nutzer 12.12.2026: „keine
        // abgeknickten Wände“ – rechtwinklig zur schiefen Fassade knickte die Wand um 5,6°), sonst mittig und rechtwinklig
        const pc: P = [p.reduce((t, q) => t + q[0], 0) / p.length, p.reduce((t, q) => t + q[1], 0) / p.length];
        const lineAt = (k: number): { c: P; d: P } => {
          const segs = sharedSegments(nbs[k]!.o.ring, nbs[k + 1]!.o.ring, 0.05).filter((y) => segLen(y) >= 0.3);
          let best: { c: P; d: P; dist: number } | null = null;
          for (const y of segs) {
            const l = segLen(y);
            let d: P = [(y[1][0] - y[0][0]) / l, (y[1][1] - y[0][1]) / l];
            if (Math.abs(d[0] * ux + d[1] * uy) > 0.5) continue;
            if (d[0] * nx + d[1] * ny < 0) d = [-d[0], -d[1]];
            const dist = Math.min(...y.map((q) => Math.hypot(q[0] - pc[0], q[1] - pc[1])));
            if (!best || dist < best.dist) best = { c: y[0], d, dist };
          }
          if (best) return { c: best.c, d: best.d };
          return { c: fe.toXY((nbs[k]!.hi + nbs[k + 1]!.lo) / 2, 0), d: [nx, ny] };
        };
        const lines = nbs.slice(0, -1).map((_, k) => lineAt(k));
        const onL = (l: { c: P; d: P }, t: number): P => [l.c[0] + l.d[0] * t, l.c[1] + l.d[1] * t];
        // Lage einer Grenzlinie längs der Fassade (Schnitt mit der Fassade)
        const sOf = (l: { c: P; d: P }): number => { const q = uvOf(l.c); const dv = l.d[0] * nx + l.d[1] * ny; const du = l.d[0] * ux + l.d[1] * uy; return q[0] - (du * q[1]) / (dv || 1); };
        const far: { c: P; d: P }[] = [{ c: fe.toXY(-1e3, 0), d: [nx, ny] }, { c: fe.toXY(1e3, 0), d: [nx, ny] }];
        const ordered = lines.map((l, k) => ({ l, k, s: sOf(l) }));
        if (ordered.some((x, k) => k && x.s <= ordered[k - 1]!.s)) continue;
        nbs.forEach((x, k) => {
          const L0 = k === 0 ? far[0]! : lines[k - 1]!, L1 = k === nbs.length - 1 ? far[1]! : lines[k]!;
          const piece = clipTo(p, [onL(L0, -50), onL(L1, -50), onL(L1, 50), onL(L0, 50)]);
          if (piece && piece.length >= 3 && Math.abs(area(piece)) >= 0.05) plan.push({ o: x.o, piece });
        });
        if (Math.abs(plan.reduce((s2, x) => s2 + Math.abs(area(x.piece)), 0) - pa) > 0.05) rest = p;
        if (!plan.length || (rest && rest.length >= 3 && Math.abs(area(rest)) > 0.05)) continue;
        if (!plan.every(({ o, piece }) => !!unionSolid(o.ring, piece))) continue;
        for (const { o, piece } of plan) if (mergeInto(o, piece)) o.ring = cleanRing(o.ring);
        r.ring = cleanRing(cut);
        r.area = Math.abs(area(cut));
      }
    }
  }
  // Außentüren in die Fassade: auf die nächste Fassadenkante (bis FACADE_STRIP_M + 0,1 m, bis 10° schief – Keil), in ihrer Richtung
  for (const d of g.doors) {
    if (d.kind === 'inner') continue;
    const dm: P = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
    const dl = segLen([d.a, d.b]) || 1;
    let best: { a: P; b: P; d: number } | null = null;
    for (let i = 0; i < ol.length; i++) {
      const a = ol[i]!, b = ol[(i + 1) % ol.length]!;
      const L = segLen([a, b]) || 1;
      const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
      if (Math.abs(((d.b[0] - d.a[0]) * uy - (d.b[1] - d.a[1]) * ux) / dl) > 0.18) continue;
      const t = (dm[0] - a[0]) * ux + (dm[1] - a[1]) * uy;
      if (t < dl / 2 + 0.2 || t > L - dl / 2 - 0.2) continue;
      const off = Math.abs(-(dm[0] - a[0]) * uy + (dm[1] - a[1]) * ux);
      if (off > FACADE_STRIP_M + 0.1 || (best && best.d <= off)) continue;
      const sg = (d.b[0] - d.a[0]) * ux + (d.b[1] - d.a[1]) * uy >= 0 ? 1 : -1;
      best = { a: [a[0] + ux * (t - (sg * dl) / 2), a[1] + uy * (t - (sg * dl) / 2)], b: [a[0] + ux * (t + (sg * dl) / 2), a[1] + uy * (t + (sg * dl) / 2)], d: off };
    }
    if (!best || best.d < 0.02) continue;
    d.a = best.a;
    d.b = best.b;
  }
}

/**
 * Spalt hinter einem Neben- oder Sanitärraum (Nutzer 12.12.2026: WC-Box 42 cm vor der Kernwand, 47-cm-Streifen Eingangshalle zwischen
 * Nebenraum und Gewerbe bis an die Fassade): liegt parallel zu einer Seite des (rechteckigen) Raums in 2 bis 60 cm Abstand eine Kante
 * – Kern, Umriss oder Raumgrenze –, die die Seite zu 90 % überdeckt, und gehört der Streifen dazwischen ganz zu einem Raum (Gewerbe,
 * Foyer, Nebenraum), rückt die Seite bis dorthin; der Raum dahinter gibt den Streifen ab, wenn er dabei zusammenhängend bleibt.
 */
const GAP_MAX_M = 0.6;
function closeGaps(v: FpVariant, g: GroundFloorBlock): void {
  const fr = frameOf(v.outline);
  const uvOf = (p: P): P => fr.toUV({ x: p[0], y: p[1] });
  const kinds: ReadonlySet<GroundRoomKind> = new Set(['sanitary', ...NEEDS_DOOR]);
  const outline = v.outline.map((p) => [p.x, p.y] as P);
  for (const r of g.rooms.filter((x) => kinds.has(x.kind))) {
    for (let side = 0; side < 4; side++) {
      const q = r.ring.map(uvOf);
      if (q.length !== 4) break;
      const b = bboxUV(q);
      // nur Rechtecke im Raster des Abschnitts
      if (q.some((p) => [b.u0, b.u1].every((u) => Math.abs(p[0] - u) > 0.03) || [b.v0, b.v1].every((w) => Math.abs(p[1] - w) > 0.03))) break;
      const alongU = side >= 2; // Seiten v0/v1 laufen längs u
      const face = side === 0 ? b.u0 : side === 1 ? b.u1 : side === 2 ? b.v0 : b.v1;
      const dir = side % 2 === 0 ? -1 : 1;
      const [s0, s1] = alongU ? [b.u0, b.u1] : [b.v0, b.v1];
      let best = Infinity;
      const rings = [...g.rooms.filter((o) => o !== r).map((o) => o.ring), ...g.stairs, ...g.landings, ...g.lifts, outline];
      for (const ring of rings)
        for (let i = 0; i < ring.length; i++) {
          const a = uvOf(ring[i]!), e = uvOf(ring[(i + 1) % ring.length]!);
          const k = alongU ? 1 : 0, o = alongU ? 0 : 1;
          // parallel bis 0,6° (Kern und Abschnitt sind an schiefen Ecken um Zehntelgrad verdreht)
          const span = Math.abs(e[o] - a[o]);
          if (span < 0.3 || Math.abs(a[k] - e[k]) > 0.01 * span) continue;
          const lo = Math.max(s0, Math.min(a[o], e[o])), hi = Math.min(s1, Math.max(a[o], e[o]));
          if (hi - lo < 0.9 * (s1 - s0)) continue;
          const at = (x: number) => a[k] + ((e[k] - a[k]) * (x - a[o])) / (e[o] - a[o]);
          const dl = (at(lo) - face) * dir, dh = (at(hi) - face) * dir;
          const d = Math.min(dl, dh), d2 = Math.max(dl, dh);
          if (d < 0.02 || d2 > GAP_MAX_M || d >= best) continue;
          best = d;
        }
      if (!Number.isFinite(best)) continue;
      const nb: R = { ...b };
      if (side === 0) nb.u0 -= best; else if (side === 1) nb.u1 += best; else if (side === 2) nb.v0 -= best; else nb.v1 += best;
      const st: R = side === 0 ? { ...b, u0: b.u0 - best, u1: b.u0 } : side === 1 ? { ...b, u0: b.u1, u1: b.u1 + best } : side === 2 ? { ...b, v0: b.v0 - best, v1: b.v0 } : { ...b, v0: b.v1, v1: b.v1 + best };
      const strip: Ring = [fr.toXY(st.u0, st.v0), fr.toXY(st.u1, st.v0), fr.toXY(st.u1, st.v1), fr.toXY(st.u0, st.v1)];
      const c = fr.toXY((st.u0 + st.u1) / 2, (st.v0 + st.v1) / 2);
      const host = g.rooms.find((o) => o !== r && insideRing(c, o.ring));
      if (!host) continue;
      // (an einer schiefen Fassade ragt der Streifen mit einer Spitze aus dem Haus: nur der Teil im Raum dahinter)
      const piece = clipTo(strip, host.ring);
      const sa = ra(st), pa = piece ? Math.abs(area(piece)) : 0;
      if (!piece || piece.length < 3 || pa < 0.85 * sa) continue;
      const cut = subtract(host.ring, piece);
      if (!cut || cut.length < 3 || Math.abs(Math.abs(area(cut)) - (Math.abs(area(host.ring)) - pa)) > 0.02) continue;
      const grown = pa > sa - 0.01 ? [fr.toXY(nb.u0, nb.v0), fr.toXY(nb.u1, nb.v0), fr.toXY(nb.u1, nb.v1), fr.toXY(nb.u0, nb.v1)] as Ring : unionSolid(r.ring, piece);
      if (!grown) continue;
      host.ring = cleanRing(cut);
      host.area = Math.abs(area(host.ring));
      r.ring = cleanRing(grown);
      r.area = Math.abs(area(r.ring));
      // (kein Rechteck mehr: weitere Seiten bleiben)
      if (r.ring.length !== 4) break;
    }
  }
}

/**
 * Schmale Teile (< NARROW_M) von Gewerbe- und Nebenräumen dem Nachbarraum zuschlagen, in dem sie aufgehen (dort nicht wieder
 * schmal), sonst – klein und am Kern – dem Kern (`toCore`); schmale oder kleine Restflächen (Nebenraum ohne Zweck, Gewerbe) ganz.
 * Durchgang (Foyer) und WC bleiben.
 */
function tidyRooms(v: FpVariant, g: GroundFloorBlock, toCore: (piece: Ring) => boolean): void {
  const fr = frameOf(v.outline);
  const isRest = (r: GroundRoom) => r.kind === 'commercial' || (r.kind === 'storage' && r.label === 'Ancillary room');
  const narrowOf = (r: Ring) => narrowParts(r, fr).narrow;
  /** Nachbar, der `piece` aufnimmt, ohne schmaler zu werden: längste gemeinsame Kante zuerst, Foyer zuletzt */
  const absorb = (from: GroundRoom, piece: Ring, loose = false): boolean => {
    const cands = g.rooms
      .filter((o) => o !== from && o.kind !== 'sanitary')
      .map((o) => ({ o, len: sharedSegments(piece, o.ring).reduce((s, x) => s + segLen(x), 0) * (o.kind === 'foyer' ? 0.3 : 1) }))
      .filter((c) => c.len >= 0.8)
      .sort((a, b) => b.len - a.len);
    for (const { o } of cands) {
      const u = unionSolid(o.ring, piece);
      if (!u) continue;
      const au = Math.abs(area(u));
      if (au < Math.abs(area(o.ring)) + Math.abs(area(piece)) - 0.05) continue;
      if (!loose && o.kind !== 'foyer' && narrowOf(u) > narrowOf(o.ring) + 0.1) continue;
      o.ring = u;
      o.area = au;
      return true;
    }
    return false;
  };
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const r of [...g.rooms]) {
      if (r.kind === 'foyer' || r.kind === 'sanitary' || !g.rooms.includes(r)) continue;
      const np = narrowParts(r.ring, fr);
      if (isRest(r) && (np.wide < 0.5 || r.area < SMALL_REST_M2)) {
        // kleine Reste notfalls auch als Nische (lieber eine Ecke im Nachbarraum als ein Kleinstraum)
        if (absorb(r, r.ring) || (r.area < SMALL_REST_M2 && absorb(r, r.ring, true))) { g.rooms.splice(g.rooms.indexOf(r), 1); changed = true; }
        continue;
      }
      for (const piece of np.parts) {
        const a = Math.abs(area(piece));
        if (a < 0.3) continue;
        const cut = subtract(r.ring, piece);
        // nur wenn der Rest zusammenhängt (sonst ginge Fläche verloren)
        if (!cut || cut.length < 3 || Math.abs(Math.abs(area(cut)) - (Math.abs(area(r.ring)) - a)) > 0.1) continue;
        // kein Nachbarraum nimmt es auf: kleine Stücke am Kern (Nische neben dem Treppenhaus) gehören zum Kern
        if (!absorb(r, piece) && !toCore(piece)) continue;
        r.ring = cut;
        r.area = Math.abs(area(cut));
        changed = true;
      }
    }
    if (!changed) break;
  }
}

/**
 * Vereinigung zweier Ringe als ein Polygon; null, wenn sie zerfällt oder ein Loch über 0,3 m² umschließt (ein Loch wäre ein Kern,
 * der sonst unter dem Raum verschwände, 08.12.2026). Kleinere Löcher (Fugen) deckt der Raum mit.
 */
function unionSolid(a: Ring, b: Ring): Ring | null {
  let m: MultiPolygon;
  try { m = polygonClipping.union(closed(a), closed(b)) as MultiPolygon; } catch { m = []; }
  if (m.length !== 1) {
    // auf mm gerundet: Lückenstücke aus einer gerundeten Verschneidung liegen sonst Bruchteile eines mm neben dem Raum
    const mmR = (r: Ring) => closed(r.map((p) => [Math.round(p[0] * 1000) / 1000, Math.round(p[1] * 1000) / 1000] as P));
    try { m = polygonClipping.union(mmR(a), mmR(b)) as MultiPolygon; } catch { m = []; }
  }
  if (m.length !== 1) {
    // Punkte, die Bruchteile eines mm neben der Kante des anderen Rings liegen (schräge Abschnitte), auf die Kante ziehen
    const onto = (r: Ring, o: Ring): Ring => r.map((p) => {
      for (let i = 0; i < o.length; i++) {
        const q = o[i]!, w = o[(i + 1) % o.length]!, dx = w[0] - q[0], dy = w[1] - q[1], l2 = dx * dx + dy * dy;
        if (!l2) continue;
        const t = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / l2));
        const f: P = [q[0] + dx * t, q[1] + dy * t];
        if (Math.hypot(f[0] - p[0], f[1] - p[1]) < 0.003) return f;
      }
      return p;
    });
    try { m = polygonClipping.union(closed(a), closed(onto(b, a))) as MultiPolygon; } catch { return null; }
  }
  if (m.length !== 1 || m[0]!.slice(1).some((h) => Math.abs(area(h)) >= 0.3)) return null;
  return outers(m)[0]!;
}

/**
 * Ring ohne doppelte und kollineare Punkte, Spitzen und Schlitze ohne Fläche: Punkte, deren Dreieck mit den Nachbarn unter 5 cm² hat
 * oder deren Nachbarn zusammenfallen, entfallen (wiederholt, bis nichts mehr wegfällt)
 */
export function cleanRing(r: Ring): Ring {
  let q = r.slice();
  for (let changed = true; changed && q.length > 3;) {
    changed = false;
    for (let i = 0; i < q.length && q.length > 3; i++) {
      const a = q[(i - 1 + q.length) % q.length]!, b = q[i]!, c = q[(i + 1) % q.length]!;
      const tri = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
      // Zipfel: spitzer Winkel an b, Fuß a–c nur wenige Zentimeter breit (sonst als langer Strich im Raum gezeichnet, Nutzer 08.12.2026)
      const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), cb = Math.hypot(b[0] - c[0], b[1] - c[1]);
      const cos = ab && cb ? ((a[0] - b[0]) * (c[0] - b[0]) + (a[1] - b[1]) * (c[1] - b[1])) / (ab * cb) : 1;
      // (fast null Grad: Rückläufer längs einer Kante, z. B. 7 m über die Außenwand zurück)
      const sliver = (cos > Math.cos((10 * Math.PI) / 180) && Math.hypot(c[0] - a[0], c[1] - a[1]) < 0.1) || cos > Math.cos((2 * Math.PI) / 180);
      if (ab < 0.005 || tri < 0.0005 || sliver) { q.splice(i, 1); changed = true; i--; }
    }
  }
  return q;
}

/** Kante von `land` (≥ 1,20 m) parallel zu einer Kante von `room`, höchstens 0,6 m entfernt und ≥ 1,20 m überlappend (Platz für die Tür) */
export function reachesLanding(room: Ring, land: Ring): boolean {
  for (let i = 0; i < land.length; i++) {
    const f0 = land[i]!, f1 = land[(i + 1) % land.length]!;
    const M = Math.hypot(f1[0] - f0[0], f1[1] - f0[1]);
    if (M < 1.2) continue;
    for (let j = 0; j < room.length; j++) {
      const e0 = room[j]!, e1 = room[(j + 1) % room.length]!;
      const L = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]);
      if (L < 1.2) continue;
      const ux = (e1[0] - e0[0]) / L, uy = (e1[1] - e0[1]) / L;
      if (Math.abs(ux * (f1[1] - f0[1]) - uy * (f1[0] - f0[0])) / M > 0.02) continue;
      if (Math.abs(-uy * (f0[0] - e0[0]) + ux * (f0[1] - e0[1])) > 0.6) continue;
      const t0 = (f0[0] - e0[0]) * ux + (f0[1] - e0[1]) * uy, t1 = (f1[0] - e0[0]) * ux + (f1[1] - e0[1]) * uy;
      if (Math.min(L, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1)) >= 1.2) return true;
    }
  }
  return false;
}

const CORRIDOR_M = 1.5;
/** Flur vom Foyer zum Geschosspodest, wenn das Foyer es nicht erreicht (siehe finishBlock) */
function accessCorridors(g: GroundFloorBlock, fr: Frame, coreBoxes: R[], occupied: Ring[]): void {
  const fl = g.floorLandings ?? [];
  if (!fl.length) return;
  const uvBox = (r: Ring) => bboxUV(r.map((p) => fr.toUV({ x: p[0], y: p[1] })));
  const toRing = (r: R): Ring => [fr.toXY(r.u0, r.v0), fr.toXY(r.u1, r.v0), fr.toXY(r.u1, r.v1), fr.toXY(r.u0, r.v1)];
  for (const f of g.rooms.filter((r) => r.kind === 'foyer')) {
    if (fl.some((l) => reachesLanding(f.ring, l))) continue;
    const fb = uvBox(f.ring);
    let best: { ring: Ring; cost: number; cuts: { r: GroundRoom; ring: Ring }[] } | null = null;
    for (const l of fl) {
      const lb = uvBox(l);
      const cb = coreBoxes.find((bx) => near(bx, lb, 0.05)) ?? lb;
      const cands: R[] = [];
      // Foyer jenseits des Kerns in v: Flur links oder rechts am Kern; in u: Flur davor oder dahinter
      const vs = fb.v0 >= lb.v1 - 0.05 ? [lb.v0, fb.v0] : fb.v1 <= lb.v0 + 0.05 ? [fb.v1, lb.v1] : null;
      if (vs) {
        if (Math.abs(lb.u1 - cb.u1) < 0.3) cands.push({ u0: cb.u1, u1: cb.u1 + CORRIDOR_M, v0: vs[0]!, v1: vs[1]! });
        if (Math.abs(lb.u0 - cb.u0) < 0.3) cands.push({ u0: cb.u0 - CORRIDOR_M, u1: cb.u0, v0: vs[0]!, v1: vs[1]! });
      }
      const us = fb.u0 >= lb.u1 - 0.05 ? [lb.u0, fb.u0] : fb.u1 <= lb.u0 + 0.05 ? [fb.u1, lb.u1] : null;
      if (us) {
        if (Math.abs(lb.v1 - cb.v1) < 0.3) cands.push({ v0: cb.v1, v1: cb.v1 + CORRIDOR_M, u0: us[0]!, u1: us[1]! });
        if (Math.abs(lb.v0 - cb.v0) < 0.3) cands.push({ v0: cb.v0 - CORRIDOR_M, v1: cb.v0, u0: us[0]!, u1: us[1]! });
      }
      for (const c of cands) {
        if (c.u0 < -0.01 || c.v0 < -0.01 || c.u1 > fr.L + 0.01 || c.v1 > fr.D + 0.01) continue;
        // ganz neben dem Foyer (Flur endet an seiner Kante)
        if (vs && (c.u0 < fb.u0 - 0.05 || c.u1 > fb.u1 + 0.05)) continue;
        if (!vs && (c.v0 < fb.v0 - 0.05 || c.v1 > fb.v1 + 0.05)) continue;
        let ring: Ring | null = toRing(c);
        // Kernflächen (Fugen neben dem Kernrechteck) bleiben Kern
        for (const o of occupied) { if (!ring) break; ring = subtract(ring, o); }
        if (!ring || Math.abs(area(ring)) < 0.5 * ra(c)) continue;
        let cost = 0, ok = true;
        const cuts: { r: GroundRoom; ring: Ring }[] = [];
        for (const r of g.rooms) {
          if (r === f) continue;
          let m: MultiPolygon = [];
          try { m = polygonClipping.intersection(closed(r.ring), closed(ring)) as MultiPolygon; } catch { ok = false; break; }
          const a = m.reduce((s2, pg) => s2 + Math.abs(area(pg[0]!)), 0);
          if (a < 0.05) continue;
          // nur aus Gewerbe- und Restflächen, die dabei zusammenhängen
          if (r.kind !== 'commercial' && !(r.kind === 'storage' && r.label === 'Ancillary room')) { ok = false; break; }
          let rest: MultiPolygon = [];
          try { rest = polygonClipping.difference(closed(r.ring), closed(ring)) as MultiPolygon; } catch { ok = false; break; }
          const big = rest.filter((pg) => Math.abs(area(pg[0]!)) > 0.3);
          if (big.length !== 1) { ok = false; break; }
          cuts.push({ r, ring: outers([big[0]!])[0]! });
          cost += a;
        }
        if (ok && (!best || cost < best.cost)) best = { ring, cost, cuts };
      }
    }
    if (!best) continue;
    const u = unionSolid(f.ring, best.ring);
    if (!u) continue;
    for (const { r, ring } of best.cuts) { r.ring = ring; r.area = Math.abs(area(ring)); }
    f.ring = u;
    f.area = Math.abs(area(u));
  }
}

/** Fläche `piece` dem Raum zuschlagen, nur wenn die Vereinigung zusammenhängt (sonst ginge ein Teil verloren) */
function mergeInto(r: GroundRoom, piece: Ring): boolean {
  const a0 = Math.abs(area(r.ring)), a1 = Math.abs(area(piece));
  const u = unionSolid(r.ring, piece);
  if (!u) return false;
  const au = Math.abs(area(u));
  if (au < a0 + a1 - 0.05) return false;
  r.ring = u;
  r.area = au;
  return true;
}

/**
 * Eine Stufe (≤ 35 cm) in einer Raumgrenze, deren eines Stück an einer Kernwand liegt (`alongCore`) und deren anderes Stück an einen
 * Nachbarraum grenzt: den Streifen zwischen den Fluchten dem anderen Raum zuschlagen, so dass die Grenze in der Flucht der Kernwand weiterläuft
 */
function straightenStep(g: GroundFloorBlock, alongCore: (p: P, q: P) => boolean, coreAx: readonly { a: P; b: P; t: number }[]): boolean {
  const unit = (a: P, b: P): P => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const proj = (p: P, a: P, d: P): P => { const t = (p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]; return [a[0] + d[0] * t, a[1] + d[1] * t]; };
  /** Länge aller Raumkanten auf der Geraden durch `a` mit Richtung `d` */
  const run = (a: P, d: P): number => {
    let s2 = 0;
    for (const o of g.rooms)
      for (let k = 0; k < o.ring.length; k++) {
        const u = o.ring[k]!, w = o.ring[(k + 1) % o.ring.length]!;
        const off = (q: P) => Math.abs((q[0] - a[0]) * d[1] - (q[1] - a[1]) * d[0]);
        if (off(u) < 0.03 && off(w) < 0.03) s2 += segLen([u, w]) + (alongCore(u, w) ? 100 : 0);
      }
    // Kernwände, deren Außenkante auf der Geraden liegt
    for (const w of coreAx) {
      const off = (q: P) => (q[0] - a[0]) * d[1] - (q[1] - a[1]) * d[0];
      const oa = off(w.a), ob = off(w.b);
      if (Math.abs(oa - ob) < 0.03 && Math.abs(Math.abs(oa) - w.t / 2) < 0.05) s2 += 2 * segLen([w.a, w.b]);
    }
    return s2;
  };
  for (const A of g.rooms) {
    const R = A.ring, n = R.length;
    if (n < 4) continue;
    for (let i = 0; i < n; i++) {
      const p0 = R[i]!, p1 = R[(i + 1) % n]!, p2 = R[(i + 2) % n]!, p3 = R[(i + 3) % n]!;
      const d1 = unit(p0, p1), d2 = unit(p2, p3);
      if (Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) > 0.035 || d1[0] * d2[0] + d1[1] * d2[1] < 0) continue;
      if (Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) > 0.4 || segLen([p0, p1]) < 0.5 || segLen([p2, p3]) < 0.5) continue;
      // es bleibt die Gerade an einer Kernwand, sonst die mit der längeren Flucht (Raumkanten auf derselben Geraden)
      const keep1 = run(p0, d1) >= run(p2, d2);
      const [ka, kd, m0, m1] = keep1 ? [p0, d1, p2, p3] : [p2, d2, p0, p1];
      const q0 = proj(m0, ka, kd), q1 = proj(m1, ka, kd);
      const h = Math.hypot(m0[0] - q0[0], m0[1] - q0[1]);
      if (h < 0.03 || h > 0.35) continue;
      const B = g.rooms.find((o) => o !== A && sharedSegments([m0, m1], o.ring).reduce((s2, x) => s2 + segLen(x), 0) >= 0.8 * segLen([m0, m1]));
      if (!B) continue;
      const strip: Ring = [m0, m1, q1, q0];
      const c: P = [(m0[0] + m1[0] + q0[0] + q1[0]) / 4, (m0[1] + m1[1] + q0[1] + q1[1]) / 4];
      const [from, to] = insideRing(c, A.ring) ? [A, B] : insideRing(c, B.ring) ? [B, A] : [null, null];
      if (!from || !to) continue;
      const cut = subtract(from.ring, strip);
      const sa = Math.abs(area(strip));
      if (!cut || cut.length < 3 || Math.abs(Math.abs(area(cut)) - (from.area - sa)) > 0.05) continue;
      const keep = to.ring;
      if (!mergeInto(to, strip)) continue;
      if (Math.abs(to.area - (Math.abs(area(keep)) + sa)) > 0.05) { to.ring = keep; to.area = Math.abs(area(keep)); continue; }
      from.ring = cleanRing(cut);
      from.area = Math.abs(area(from.ring));
      to.ring = cleanRing(to.ring);
      return true;
    }
  }
  return false;
}

/** Strecke [a, b] ohne die kollinearen Stücke `cut` */
function subtractSegments(s: [P, P], cut: [P, P][]): [P, P][] {
  const [a, b] = s;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (!cut.length) return [s];
  const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
  const iv = cut.map(([p, q]) => { const t0 = (p[0] - a[0]) * ux + (p[1] - a[1]) * uy, t1 = (q[0] - a[0]) * ux + (q[1] - a[1]) * uy; return [Math.min(t0, t1), Math.max(t0, t1)] as [number, number]; }).sort((x, y) => x[0] - y[0]);
  const out: [P, P][] = [];
  let at = 0;
  for (const [t0, t1] of iv) { if (t0 > at + 0.05) out.push([[a[0] + ux * at, a[1] + uy * at], [a[0] + ux * t0, a[1] + uy * t0]]); at = Math.max(at, t1); }
  if (L > at + 0.05) out.push([[a[0] + ux * at, a[1] + uy * at], b]);
  return out;
}

function unionRings(rings: Ring[]): Ring {
  if (rings.length === 1) return rings[0]!;
  try {
    const m = polygonClipping.union(...(rings.map((r) => [[...r, r[0]!]]) as [MultiPolygon[number], ...MultiPolygon[number][]])) as MultiPolygon;
    const outer = m.map((pg) => pg[0]!).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)))[0];
    if (!outer) return rings[0]!;
    const r = outer.map((p) => [p[0], p[1]] as P);
    r.pop();
    return r;
  } catch {
    return rings[0]!;
  }
}
function subtract(r: Ring, hole: Ring): Ring | null {
  try {
    const m = polygonClipping.difference([[...r, r[0]!]], [[...hole, hole[0]!]]) as MultiPolygon;
    if (m.length === 1 && m[0]!.length === 1 && Math.abs(Math.abs(area(m[0]![0]!)) - Math.abs(area([...r, r[0]!]))) < 1e-6) return null;
    const outer = m.map((pg) => pg[0]!).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)))[0];
    if (!outer) return [];
    const q = outer.map((p) => [p[0], p[1]] as P);
    q.pop();
    return q;
  } catch {
    return null;
  }
}
function clipTo(r: Ring, outline: Ring): Ring | null {
  try {
    const m = polygonClipping.intersection([[...r, r[0]!]], [[...outline, outline[0]!]]) as MultiPolygon;
    const outer = m.map((pg) => pg[0]!).sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)))[0];
    if (!outer) return [];
    const q = outer.map((p) => [p[0], p[1]] as P);
    q.pop();
    return q;
  } catch {
    return null;
  }
}
const area = (r: readonly (readonly number[])[]) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0]! * q[1]! - q[0]! * p[1]!; }, 0) / 2;

/** Erdgeschoss aller Gewerbe-Abschnitte eines Gebäudes; `share` je Abschnitt nach Zahl der Kerne */
export function groundFloorPlan(plans: readonly { blockIndex: number; variant: FpVariant }[], needs: GroundFloorNeeds): GroundFloorPlan | null {
  const coresOf = (v: FpVariant) => Math.max(1, v.cores.length);
  const total = plans.reduce((s, p) => s + coresOf(p.variant), 0);
  const blocks: (GroundFloorBlock & { unplaced?: number })[] = [];
  for (const p of plans) {
    const b = groundFloorBlock(p.variant, needs, total ? coresOf(p.variant) / total : 1);
    if (b) blocks.push({ ...b, blockIndex: p.blockIndex });
  }
  if (!blocks.length) return null;
  // Trennwand zwischen benachbarten Abschnitten (dort liegt keine Außenwand)
  const joint = upperWallThickness(plans[0]!.variant).heavy;
  for (let i = 0; i < blocks.length; i++)
    for (let j = i + 1; j < blocks.length; j++)
      for (const [a, b] of sharedSegments(blocks[i]!.outline, blocks[j]!.outline, 0.1)) {
        blocks[i]!.partitions.push({ a, b, t: joint, kind: 'core' });
        // Außentüren in der Fuge (Umriss des Abschnitts, aber keine Außenwand): Ladentür entfällt, Haus-/Hoftür wird Innentür
        // (Nutzer 12.12.2026: Doppeltür neben einem Wandstummel mitten im Laden)
        for (const blk of [blocks[i]!, blocks[j]!])
          blk.doors = blk.doors.flatMap((d) => {
            if (d.kind === 'inner' || subtractSegments([d.a, d.b], sharedSegments([d.a, d.b], [a, b], 0.1)).reduce((s2, x) => s2 + segLen(x), 0) > 0.5 * segLen([d.a, d.b])) return [d];
            return d.kind === 'shop' ? [] : [{ ...d, kind: 'inner' as const }];
          });
      }
  const th = upperWallThickness(plans[0]!.variant);
  if (needs.rampOpen?.length) for (const b of blocks) cutRampOpening(b, needs.rampOpen);
  // Treppe und Aufzug immer von außen erreichbar (Nutzer 16.12.2026: „Es muss immer eine Verbindung von mindestens einer
  // Fassadenkante zur Treppe + Aufzug führen“) – auch, wenn die Rampe den Hauseingang verdrängt hat
  const joints: [P, P][] = [];
  for (let i = 0; i < blocks.length; i++) for (let j = i + 1; j < blocks.length; j++) joints.push(...sharedSegments(blocks[i]!.outline, blocks[j]!.outline, 0.1));
  for (const b of blocks) ensureCoreAccess(b, blocks, joints, th);
  for (const b of blocks) rampMeetsCore(b);
  for (const b of blocks) shaftStripToRooms(b, th);
  for (const b of blocks) straightenJogs(b);
  for (const b of blocks) fillSteps(b);
  for (const b of blocks) slantStrips(b, joints);
  // eine Tür je Müllraum (Nutzer 16.12.2026: „Nur eine Tür pro Müllraum“): mit Außentür (Abholung) entfällt die Tür zur Halle
  for (const b of blocks)
    for (const W of b.rooms.filter((r) => r.kind === 'waste')) {
      const onRing = (d: GroundFloorBlock['doors'][number], r: Ring) => sharedSegments([d.a, d.b], r, 0.15).reduce((t, x) => t + segLen(x), 0) > 0.5 * segLen([d.a, d.b]);
      const own = b.doors.filter((d) => onRing(d, W.ring));
      if (!own.some((d) => d.kind === 'outside')) continue;
      const foyers = b.rooms.filter((r) => r.kind === 'foyer');
      b.doors = b.doors.filter((d) => !(d.kind === 'inner' && own.includes(d) && foyers.some((f) => onRing(d, f.ring))));
    }
  // keine Stütze in einer Türöffnung (nach dem Begradigen lag die Tür der Halle zum Gewerbe auf einer)
  for (const b of blocks) b.columns = b.columns.filter((c) => { const m = centroidOf(c); return !b.doors.some((d) => distSeg(m, d.a, d.b) < 0.4); });
  const sum = (k: GroundRoomKind[]) => blocks.reduce((s, b) => s + b.rooms.filter((r) => k.includes(r.kind)).reduce((t, r) => t + r.area, 0), 0);
  return {
    blocks,
    axis: needs.axis ?? AXIS_M,
    commercialM2: sum(['commercial']),
    ancillaryM2: sum(['waste', 'pram', 'bike', 'utility', 'technical', 'storage']),
    commercialUnits: blocks.reduce((s, b) => s + b.rooms.filter((r) => r.kind === 'commercial').length, 0),
    mailboxColumns: blocks.reduce((s, b) => s + b.mailboxes.reduce((t, m) => t + m.columns, 0), 0),
    beams: blocks.reduce((s, b) => s + b.beams.length, 0),
    wallsOnAxis: blocks.reduce((s, b) => s + b.walls.onAxis, 0),
    wallsTotal: blocks.reduce((s, b) => s + b.walls.onAxis + b.walls.transfer, 0),
    unplacedM2: blocks.reduce((s, b) => s + (b.unplaced ?? 0), 0),
  };
}

/**
 * Achsen der Kernwände eines Treppenhauses im Regelgeschoss als Ring (gegen den Uhrzeigersinn), ihre Stärke und die Seiten ohne
 * Kernwand (`open`: dort ist der Kern im Regelgeschoss zum Flur bzw. zur Außenwand offen). Kernwände gehören zum nächsten Kern; der
 * Ring ist die Hülle ihrer Endpunkte, offene Seiten zwischen zwei Wandachsen werden bis zum Schnitt der Achsen verlängert (parallele
 * Achsen: bis zur weiter reichenden). Ohne Kernwände Treppe, Podest und Aufzug um eine halbe Wandstärke nach außen.
 */
export function coreAxis(v: FpVariant, c: FpVariant['cores'][number]): { ring: Ring; t: number; open: [P, P][] } | null {
  const innerOf = (k: FpVariant['cores'][number]) => convexHull([...k.stair, ...k.landing, ...(k.lift ?? [])].map((p) => [p.x, p.y] as P));
  const inner = innerOf(c);
  if (inner.length < 3) return null;
  const dRing = (p: P, r: Ring) => (insideRing(p, r) ? 0 : Math.min(...r.map((a, i) => distSeg(p, a, r[(i + 1) % r.length]!))));
  const others = v.cores.filter((k) => k !== c).map(innerOf).filter((r) => r.length >= 3);
  // Kernwände aus dem Bauteilmodell, wie das Regelgeschoss sie zeichnet (Nutzer 12.12.2026: an der schiefen Ecke weicht die Liste
  // `walls` um einige Grad vom Modell ab, EG und UG standen neben dem Kern darüber), samt Schachtwand an der Rückseite; ohne Modell `walls`
  // (ohne Stummel: kurze Kernwand in der Flucht einer längeren, die ein verschobenes Treppenhaus an den alten Anschluss führt
  // – planGraph core.move; sie spannte die Hülle schief auf)
  const stub = (part: { walls: readonly { kind: string; a: [number, number]; b: [number, number] }[] }, w: { a: [number, number]; b: [number, number] }) => {
    const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (L >= 0.6) return false;
    return part.walls.some((o) => o !== w && o.kind === 'kern' && Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1]) > 2 * L &&
      Math.abs((o.b[0] - o.a[0]) * (w.b[1] - w.a[1]) - (o.b[1] - o.a[1]) * (w.b[0] - w.a[0])) / (L * Math.hypot(o.b[0] - o.a[0], o.b[1] - o.a[1])) < 0.02 &&
      [o.a, o.b].some((q) => [w.a, w.b].some((e) => Math.hypot(q[0] - e[0], q[1] - e[1]) < 0.02)));
  };
  const fromModel = (parseFpModel(v) ?? []).flatMap((part) =>
    part.walls
      .filter((w) => (w.kind === 'kern' && !stub(part, w)) || (w.kind === 'schacht' && w.thickness > 0))
      .map((w) => {
        const a = fpModelToBuilding(part.frame, w.a), b = fpModelToBuilding(part.frame, w.b);
        return { a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, thicknessM: w.thickness, kind: w.kind === 'kern' ? 'core' : 'shaft' };
      }),
  );
  const pool = fromModel.some((w) => w.kind === 'core') ? fromModel : (v.walls ?? []).map((w) => ({ a: w.a, b: w.b, thicknessM: w.thicknessM, kind: w.kind as string }));
  const ws = pool.filter((w) => {
    if (w.kind !== 'core' && w.kind !== 'shaft') return false;
    const m: P = [(w.a.x + w.b.x) / 2, (w.a.y + w.b.y) / 2];
    const d = dRing(m, inner);
    if (w.kind === 'shaft') return d < 1 && others.every((o) => dRing(m, o) > d) && pool.some((c) => c.kind === 'core' && [c.a, c.b].some((q) => [w.a, w.b].some((e) => Math.hypot(q.x - e.x, q.y - e.y) < 0.05)));
    return d < 3 && others.every((o) => dRing(m, o) > d);
  });
  const ts = ws.filter((w) => w.kind === 'core').map((w) => w.thicknessM).sort((a, b) => a - b);
  const t = ts.length ? ts[Math.floor(ts.length / 2)]! : 0.25;
  const segs = ws.map((w) => [[w.a.x, w.a.y] as P, [w.b.x, w.b.y] as P] as [P, P]);
  if (segs.length >= 2) {
    let ring = convexHull(segs.flat());
    if (ring.length >= 3 && Math.abs(area(ring)) >= 0.9 * Math.abs(area(inner))) {
      const onWall = (p: P) => segs.some(([a, b]) => distSeg(p, a, b) < 0.05);
      const covered = (a: P, b: P) => [0.1, 0.3, 0.5, 0.7, 0.9].every((s) => onWall([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]));
      const lineAt = (p: P) => segs.find(([a, b]) => Math.hypot(a[0] - p[0], a[1] - p[1]) < 0.05 || Math.hypot(b[0] - p[0], b[1] - p[1]) < 0.05);
      const out: P[] = [];
      for (let i = 0; i < ring.length; i++) {
        const A = ring[i]!, B = ring[(i + 1) % ring.length]!;
        out.push(A);
        if (covered(A, B)) continue;
        const la = lineAt(A), lb = lineAt(B);
        if (!la || !lb || la === lb) continue;
        const da: P = [la[1][0] - la[0][0], la[1][1] - la[0][1]], db: P = [lb[1][0] - lb[0][0], lb[1][1] - lb[0][1]];
        const na = Math.hypot(...da) || 1, nb = Math.hypot(...db) || 1;
        const cr = (da[0] * db[1] - da[1] * db[0]) / na / nb;
        if (Math.abs(cr) > 0.05) {
          // Schnitt der beiden Achsen
          const s = ((B[0] - A[0]) * db[1] - (B[1] - A[1]) * db[0]) / (da[0] * db[1] - da[1] * db[0]);
          const X: P = [A[0] + da[0] * s, A[1] + da[1] * s];
          const ab = (B[0] - A[0]) * (X[1] - A[1]) - (B[1] - A[1]) * (X[0] - A[0]);
          if (ab < 0 && (dRing(X, inner) < 1 || (Math.hypot(X[0] - A[0], X[1] - A[1]) < 3 && Math.hypot(X[0] - B[0], X[1] - B[1]) < 3))) out.push(X);
        } else {
          // parallel: die kürzere Achse bis auf die Höhe der längeren (Abschluss rechtwinklig)
          const u: P = [da[0] / na, da[1] / na];
          const pa = A[0] * u[0] + A[1] * u[1], pb = B[0] * u[0] + B[1] * u[1];
          const ctr = centroidOf(ring), pc = ctr[0] * u[0] + ctr[1] * u[1];
          const sgn = Math.sign(pa - pc) || 1;
          if ((pa - pb) * sgn > 0.02) out.push([B[0] + u[0] * (pa - pb), B[1] + u[1] * (pa - pb)]);
          else if ((pb - pa) * sgn > 0.02) out[out.length - 1] = [A[0] + u[0] * (pb - pa), A[1] + u[1] * (pb - pa)];
        }
      }
      ring = convexHull(out);
      // fast gerade Punkte (geteilte Wand, Rundung) entfallen: der Kern bleibt ein Viereck
      for (let k = 0; k < ring.length && ring.length > 3; ) {
        const p0 = ring[(k + ring.length - 1) % ring.length]!, p1 = ring[k]!, p2 = ring[(k + 1) % ring.length]!;
        const a1 = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]), a2 = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
        let d = Math.abs(a2 - a1); if (d > Math.PI) d = 2 * Math.PI - d;
        if (d < (3 * Math.PI) / 180) ring.splice(k, 1); else k++;
      }
      ring = rectifyCore(ring, c);
      const open: [P, P][] = [];
      for (let i = 0; i < ring.length; i++) {
        const A = ring[i]!, B = ring[(i + 1) % ring.length]!;
        if (!covered(A, B)) open.push([A, B]);
      }
      return { ring, t, open };
    }
  }
  const ring = offsetConvex(inner, t / 2);
  return { ring, t, open: ring.map((a, i) => [a, ring[(i + 1) % ring.length]!] as [P, P]) };
}

/** Viereck mit zwei benachbarten rechten Ecken, die beiden anderen bis 12° schief: Kern mit einer schrägen Seite (Rückwand) */
export function oneSkewSide(ring: readonly P[]): boolean {
  if (ring.length !== 4) return false;
  const ang = (a: P, b: P) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  const dev = ring.map((p, i) => {
    const q = ring[(i + 1) % 4]!, r = ring[(i + 2) % 4]!;
    const d = Math.abs(ang(p, q) - ang(q, r)) % Math.PI;
    return Math.abs(d - Math.PI / 2);
  });
  const ok = (Math.PI * 1.5) / 180, max = (Math.PI * 12) / 180;
  return dev.some((d, i) => d < ok && dev[(i + 1) % 4]! < ok && dev[(i + 2) % 4]! < max && dev[(i + 3) % 4]! < max);
}

/**
 * Kernumriss als Rechteck in der Richtung von Podest und Lauf (Nutzer 11.12.2026: „Treppenhaus im EG hat merkwürdige Nischen statt
 * ein einfaches Rechteck“, „Trapez Treppenhaus im UG“): steht eine Kernwand schief (Ausgleich einer schiefen Ecke in Stufe 3), umfasst
 * das Rechteck alle Achspunkte – EG und UG zeichnen den Kern rechtwinklig. Rechtwinklige Umrisse bleiben unverändert.
 */
function rectifyCore(ring: Ring, c: FpVariant['cores'][number]): Ring {
  if (ring.length < 3) return ring;
  const ang = (a: P, b: P) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  const right = ring.length === 4 && ring.every((p, i) => {
    const q = ring[(i + 1) % 4]!, r = ring[(i + 2) % 4]!;
    let d = Math.abs(ang(p, q) - ang(q, r)) % Math.PI;
    d = Math.abs(d - Math.PI / 2);
    return d < (1.5 * Math.PI) / 180;
  });
  if (right) return ring;
  // nur eine Seite schräg (Rückwand am Podest bzw. Schacht, Nutzer 12.12.2026: „dürfen schräg sein, alle anderen Wände der Kerne immer
  // rechtwinklig“): der Kern bleibt wie im Regelgeschoss – ein umschließendes Rechteck stünde als zweite Wand neben der schrägen
  if (oneSkewSide(ring)) return ring;
  const src = (c.landing?.length >= 3 ? c.landing : c.stair).map((p) => [p.x, p.y] as P);
  let best = 0, th = 0;
  for (let i = 0; i < src.length; i++) { const a = src[i]!, b = src[(i + 1) % src.length]!; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > best) { best = l; th = ang(a, b); } }
  const ux = Math.cos(th), uy = Math.sin(th);
  const us = ring.map((p) => p[0] * ux + p[1] * uy), vs = ring.map((p) => -p[0] * uy + p[1] * ux);
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  const at = (u: number, v: number): P => [u * ux - v * uy, u * uy + v * ux];
  const out: Ring = [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)];
  return area(out) * area(ring) < 0 ? out.reverse() : out;
}

const distSeg = (p: P, a: P, b: P): number => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
  const u = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - a[0] - dx * u, p[1] - a[1] - dy * u);
};

/** konvexen Ring (gegen den Uhrzeigersinn) um d nach außen versetzen (Gehrung an den Ecken) */
export function offsetConvex(r: Ring, d: number): Ring {
  const n = r.length;
  const lines = r.map((a, i) => {
    const b = r[(i + 1) % n]!;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = (b[1] - a[1]) / L, ny = -(b[0] - a[0]) / L; // außen bei Umlauf gegen den Uhrzeigersinn
    return { p: [a[0] + nx * d, a[1] + ny * d] as P, dx: (b[0] - a[0]) / L, dy: (b[1] - a[1]) / L };
  });
  return lines.map((l1, i) => {
    const l0 = lines[(i + n - 1) % n]!;
    const den = l0.dx * l1.dy - l0.dy * l1.dx;
    if (Math.abs(den) < 1e-9) return l1.p;
    const s = ((l1.p[0] - l0.p[0]) * l1.dy - (l1.p[1] - l0.p[1]) * l1.dx) / den;
    return [l0.p[0] + l0.dx * s, l0.p[1] + l0.dy * s] as P;
  });
}

/** konvexe Hülle (gegen den Uhrzeigersinn) */
function convexHull(pts: readonly P[]): Ring {
  const s = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (s.length < 3) return s;
  const cross = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: P[] = [], hi: P[] = [];
  for (const p of s) { while (lo.length >= 2 && cross(lo[lo.length - 2]!, lo[lo.length - 1]!, p) <= 1e-9) lo.pop(); lo.push(p); }
  for (let i = s.length - 1; i >= 0; i--) { const p = s[i]!; while (hi.length >= 2 && cross(hi[hi.length - 2]!, hi[hi.length - 1]!, p) <= 1e-9) hi.pop(); hi.push(p); }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)];
}

/** Rampenwand: Stahlbeton wie die Kernwände (feuerbeständig, M-GarVO § 7) */
const RAMP_WALL_M = 0.25;
const polyOf = (r: Ring): [number, number][][] => [[...r.map(([x, y]) => [x, y] as [number, number]), [r[0]![0], r[0]![1]]]];
const mpArea = (mp: MultiPolygon): number => mp.reduce((s, pg) => s + pg.reduce((t, ring, i) => { let a = 0; for (let k = 0; k + 1 < ring.length; k++) a += ring[k]![0]! * ring[k + 1]![1]! - ring[k + 1]![0]! * ring[k]![1]!; return t + (i ? -1 : 1) * Math.abs(a) / 2; }, 0), 0);
const inRing = (q: P, r: Ring): boolean => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i]!, b = r[j]!; if (a[1] > q[1] !== b[1] > q[1] && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };

/**
 * offener Rampenteil im EG (Nutzer 13.12.2026: „die Räume neu ordnen, damit die Rampe nicht andere Räume und besonders keine Eingänge
 * abdeckt“): Räume verlieren die Fläche über der offenen Rampe (größtes Reststück bleibt), Eingänge an der Fassade rücken neben die
 * Öffnung (sonst entfallen Ladentüren, Haus- und Hoftüren rücken in ihrem Raum an der Fassade entlang), Stützen und Briefkästen darin
 * entfallen; die Öffnung wird ein Raum „Rampe“ mit Wänden zum Gebäude.
 */
function cutRampOpening(b: GroundFloorBlock, ramps: readonly Ring[]): void {
  const outline = polyOf(b.outline);
  // Vereinigung aller Rampen im Umriss (je Rampe geschnitten: intersection mit mehreren Argumenten schnitte sie miteinander)
  let voids: MultiPolygon = [];
  for (const r of ramps) { try { voids = polygonClipping.union(voids as never, polygonClipping.intersection(outline as never, polyOf(r) as never) as never) as MultiPolygon; } catch { /* ohne diese Rampe */ } }
  if (mpArea(voids) < 1) return;
  // rechtwinklig im Rahmen des Abschnitts (Nutzer 16.12.2026: „manche Wände sind krumm und schief“): liegt die Rampe bis 5° schräg
  // zum Haus (Garage und Haus nicht ganz parallel), wird die Öffnung das umschreibende Rechteck im Rahmen des Abschnitts – die Rampe
  // selbst liegt darin, die Wände der Öffnung laufen parallel zu den Außenwänden
  {
    const fr = frameOf(b.outline.map(([x, y]) => ({ x, y })));
    let sq: MultiPolygon = [];
    for (const pg of voids) {
      const r = pg[0]!.slice(0, -1) as [number, number][];
      let la = 0, ang = 0;
      for (let i = 0; i < r.length; i++) { const p = r[i]!, q = r[(i + 1) % r.length]!; const l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > la) { la = l; ang = Math.atan2(q[1] - p[1], q[0] - p[0]); } }
      const a0 = fr.toUV({ x: 0, y: 0 }), a1 = fr.toUV({ x: Math.cos(ang), y: Math.sin(ang) });
      const rel = Math.atan2(a1[1] - a0[1], a1[0] - a0[0]);
      const off = Math.abs(rel - Math.round(rel / (Math.PI / 2)) * (Math.PI / 2));
      let ring: [number, number][][] = [pg[0]!];
      if (off > 1e-4 && off < (5 * Math.PI) / 180) {
        const bx = bboxUV(r.map(([x, y]) => fr.toUV({ x, y })));
        const rect = [fr.toXY(bx.u0, bx.v0), fr.toXY(bx.u1, bx.v0), fr.toXY(bx.u1, bx.v1), fr.toXY(bx.u0, bx.v1)];
        try { const m = polygonClipping.intersection(outline as never, polyOf(rect) as never) as MultiPolygon; if (m.length) ring = m[0]!; } catch { /* schräg lassen */ }
      }
      try { sq = polygonClipping.union(sq as never, [ring] as never) as MultiPolygon; } catch { sq = [...sq, [ring[0]!]]; }
    }
    voids = sq;
  }
  const vRings: Ring[] = voids.map((pg) => pg[0]!.slice(0, -1).map(([x, y]) => [x!, y!] as P));
  const inVoid = (q: P) => vRings.some((r) => inRing(q, r));
  // Räume ohne die Öffnung
  const before = b.rooms;
  const rooms: GroundRoom[] = [];
  for (const r of b.rooms) {
    let d: MultiPolygon;
    try { d = polygonClipping.difference(polyOf(r.ring) as never, voids as never) as MultiPolygon; } catch { rooms.push(r); continue; }
    let best: [number, number][] | null = null, ba = 0;
    for (const pg of d) { const a = mpArea([pg]); if (a > ba) { ba = a; best = pg[0]!; } }
    if (!best || ba < 1.5) continue;
    rooms.push({ ...r, ring: best.slice(0, -1).map(([x, y]) => [x!, y!] as P), area: Math.round(ba * 100) / 100 });
  }
  for (const v of vRings) rooms.push({ kind: 'ramp', ring: v, area: Math.round(mpArea([[[...v, v[0]!] as [number, number][]]]) * 100) / 100, label: 'Ramp opening' });
  b.rooms = rooms;
  // Wände um die Öffnung, soweit sie nicht auf der Außenwand liegen
  const rampWalls: GroundWall[] = [];
  for (const v of vRings) for (let i = 0; i < v.length; i++) {
    const a = v[i]!, c = v[(i + 1) % v.length]!;
    const outer = sharedSegments([a, c], b.outline, 0.15);
    // auch nicht auf einer Kernwand (die ist dann zugleich Rampenwand)
    const onCore = b.partitions.filter((w) => w.kind === 'core' && !w.ramp && distSeg(w.a, a, c) < 0.05 && distSeg(w.b, a, c) < 0.05).map((w) => [w.a, w.b] as [P, P]);
    for (const [p, q] of subtractSegments([a, c], [...outer, ...onCore])) if (segLen([p, q]) > 0.2) rampWalls.push({ a: p, b: q, t: RAMP_WALL_M, kind: 'core', ramp: true });
  }
  // Trenn- und Kernwände in der Öffnung entfallen – stückweise (Nutzer 16.12.2026: die Öffnung zerfiel in vier „Räume Rampe“, weil
  // Wände, deren Mitte außerhalb lag, hineinragten; Wände auf dem Rand der Öffnung ersetzt die Rampenwand)
  // Kernwände auf dem Rand der Öffnung bleiben (sie sind dort zugleich Rampenwand)
  const onEdge = (w: GroundWall) => w.kind === 'core' && vRings.some((v) => v.some((p, i) => { const q = v[(i + 1) % v.length]!; return distSeg(w.a, p, q) < 0.03 && distSeg(w.b, p, q) < 0.03; }));
  b.partitions = [...b.partitions.flatMap((w) => (onEdge(w) ? [w] : segmentsOutside(w, vRings, 0.05))), ...rampWalls];
  // Stützen, Briefkästen in der Öffnung entfallen
  b.columns = b.columns.filter((c) => !c.some((q) => inVoid(q)));
  b.mailboxes = b.mailboxes.filter((m) => !m.ring.some((q) => inVoid(q)));
  // Türen: auf der Fassade neben die Öffnung
  const vSegs = vRings.flatMap((v) => v.map((q, i) => [q, v[(i + 1) % v.length]!] as [P, P]));
  b.doors = b.doors.flatMap((d) => {
    // Stichproben alle 5 cm: in der Öffnung oder näher als Rampenwand + Laibung (0,25 + 0,10 m) an ihrem Rand
    const near = (q: P) => inVoid(q) || vSegs.some(([e0, e1]) => { const ex = e1[0] - e0[0], ey = e1[1] - e0[1], l2 = ex * ex + ey * ey || 1; const t = Math.max(0, Math.min(1, ((q[0] - e0[0]) * ex + (q[1] - e0[1]) * ey) / l2)); return Math.hypot(q[0] - e0[0] - ex * t, q[1] - e0[1] - ey * t) < RAMP_WALL_M / 2 + 0.1; });
    const hit = (s: [P, P]) => { const n = Math.max(2, Math.ceil(segLen(s) / 0.05)); let h = 0; for (let k = 0; k <= n; k++) if (near([s[0][0] + ((s[1][0] - s[0][0]) * k) / n, s[0][1] + ((s[1][1] - s[0][1]) * k) / n])) h++; return h; };
    if (!hit([d.a, d.b])) return [d];
    if (d.kind === 'shop' || d.kind === 'inner') return [];
    // längs der Fassade in beide Richtungen schieben, bis sie frei ist – auf dem Umriss und im selben Raum (Foyer), mit Abstand zu
    // dessen Wänden; reicht der Platz nicht, schmaler bis 1,00 m (lichte Breite einer Haustür)
    const L = segLen([d.a, d.b]) || 1, u: P = [(d.b[0] - d.a[0]) / L, (d.b[1] - d.a[1]) / L];
    // eine Strecke als Ring hat Hin- und Rückkante: halbe Summe
    const on = (s: [P, P], r: Ring, w: number) => sharedSegments(s, r, 0.15).reduce((t, x) => t + segLen(x), 0) / 2 > w - 0.05;
    const room = before.find((r) => on([d.a, d.b], r.ring, L * 0.5));
    const home = room ? rooms.find((r) => r.kind === room.kind && r.no === room.no && r.label === room.label) : null;
    // Außentür eines Raums, den die Öffnung ganz genommen hat: entfällt (nicht in einen fremden Raum)
    if (room && !home && d.kind === 'outside') return [];
    const c: P = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
    for (const w of [L, 1.1, 1.0].filter((x, i) => !i || x < L - 0.01))
      for (let k = 0; k <= 480; k++) for (const sg of [1, -1]) {
        const sh = sg * k * 0.025;
        const m: P = [c[0] + u[0] * sh, c[1] + u[1] * sh];
        const s: [P, P] = [[m[0] - (u[0] * w) / 2, m[1] - (u[1] * w) / 2], [m[0] + (u[0] * w) / 2, m[1] + (u[1] * w) / 2]];
        // im Raum mit 15 cm Abstand zu seinen Ecken (Wand + Laibung)
        const g: [P, P] = [[s[0][0] - u[0] * 0.15, s[0][1] - u[1] * 0.15], [s[1][0] + u[0] * 0.15, s[1][1] + u[1] * 0.15]];
        if (!hit(s) && on(s, b.outline, w) && (!home || on(g, home.ring, w + 0.3))) return [{ ...d, a: s[0], b: s[1] }];
      }
    return [];
  });
}

/** Stücke der Wand außerhalb der Ringe (Abstand zum Rand mindestens `tol`); Rampenwände bleiben */
function segmentsOutside(w: GroundWall, rings: readonly Ring[], tol: number): GroundWall[] {
  if (w.ramp) return [w];
  const ts = [0, 1];
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  for (const r of rings)
    for (let i = 0; i < r.length; i++) {
      const p = r[i]!, q = r[(i + 1) % r.length]!;
      const ex = q[0] - p[0], ey = q[1] - p[1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((p[0] - w.a[0]) * ey - (p[1] - w.a[1]) * ex) / den, u = ((p[0] - w.a[0]) * dy - (p[1] - w.a[1]) * dx) / den;
      if (t > 0 && t < 1 && u >= -1e-9 && u <= 1 + 1e-9) ts.push(t);
    }
  ts.sort((x, y) => x - y);
  const at = (t: number): P => [w.a[0] + dx * t, w.a[1] + dy * t];
  const near = (q: P) => rings.some((r) => inRing(q, r) || r.some((p, i) => distSeg(q, p, r[(i + 1) % r.length]!) < tol));
  const out: GroundWall[] = [];
  let run: number | null = null;
  const L = Math.hypot(dx, dy);
  for (let k = 0; k + 1 < ts.length; k++) {
    const t0 = ts[k]!, t1 = ts[k + 1]!;
    if ((t1 - t0) * L < 1e-6) continue;
    // Stück frei, wenn Mitte und Viertel nicht in der Öffnung bzw. an ihrem Rand liegen
    const free = ![0.25, 0.5, 0.75].some((f) => near(at(t0 + (t1 - t0) * f)));
    if (free && run === null) run = t0;
    if (!free && run !== null) { out.push({ ...w, a: at(run), b: at(t0) }); run = null; }
  }
  if (run !== null) out.push({ ...w, a: at(run), b: w.b });
  return out.filter((x) => segLen([x.a, x.b]) > 0.1);
}

/**
 * Schachtstreifen hinter dem Podest an den Raum dahinter (Nutzer 16.12.2026, Skizze zu Leipziger 1: „Nebenräume größer, da die Fläche
 * vor dem Podest schon reicht als Fläche für die Eingangshalle“): die Schächte des Regelgeschosses stehen im EG nicht; liegt ihr Streifen
 * neben Treppe, Podest und Aufzug in der Halle, geht das Stück vor einem angrenzenden Raum an diesen Raum – der Gang der Halle daneben
 * bleibt. Wände und Türen folgen.
 */
function shaftStripToRooms(b: GroundFloorBlock, th: { heavy: number; light: number }): void {
  if (!b.stairs.length) return;
  const fr = frameOf(b.outline.map(([x, y]) => ({ x, y })));
  const uvBox = (r: Ring) => bboxUV(r.map(([x, y]) => fr.toUV({ x, y })));
  const toRing = (r: R): Ring => [fr.toXY(r.u0, r.v0), fr.toXY(r.u1, r.v0), fr.toXY(r.u1, r.v1), fr.toXY(r.u0, r.v1)];
  const inter = (a: Ring, c: Ring): number => { try { return mpArea(polygonClipping.intersection(polyOf(a) as never, polyOf(c) as never) as MultiPolygon); } catch { return 0; } };
  const ANC: GroundRoomKind[] = ['storage', 'waste', 'pram', 'bike', 'utility', 'technical'];
  for (let ci = 0; ci < b.stairs.length; ci++) {
    const cb = [b.stairs[ci], b.landings[ci], b.lifts[ci]].filter((r): r is Ring => !!r && r.length >= 3).map(uvBox).reduce(union);
    const lands = (b.floorLandings?.length ? b.floorLandings : [b.landings[ci] ?? b.stairs[ci]!]).filter((l) => near(uvBox(l), cb, 0.3));
    for (const N of b.rooms) {
      if (!ANC.includes(N.kind)) continue;
      const F = b.rooms.find((r) => r.kind === 'foyer' && lands.some((l) => reachesLanding(r.ring, l)));
      if (!F) break;
      const nb = uvBox(N.ring);
      // Streifen zwischen einer Kernseite und dem Raum (0,3 … 2,5 m), auf der gemeinsamen Länge
      const cands: R[] = [];
      const ou = [Math.max(cb.u0, nb.u0), Math.min(cb.u1, nb.u1)] as const, ov = [Math.max(cb.v0, nb.v0), Math.min(cb.v1, nb.v1)] as const;
      if (ou[1] - ou[0] >= 1.0) {
        if (nb.v0 - cb.v1 > 0.3 && nb.v0 - cb.v1 < 2.5) cands.push({ u0: ou[0], u1: ou[1], v0: cb.v1, v1: nb.v0 });
        if (cb.v0 - nb.v1 > 0.3 && cb.v0 - nb.v1 < 2.5) cands.push({ u0: ou[0], u1: ou[1], v0: nb.v1, v1: cb.v0 });
      }
      if (ov[1] - ov[0] >= 1.0) {
        if (nb.u0 - cb.u1 > 0.3 && nb.u0 - cb.u1 < 2.5) cands.push({ u0: cb.u1, u1: nb.u0, v0: ov[0], v1: ov[1] });
        if (cb.u0 - nb.u1 > 0.3 && cb.u0 - nb.u1 < 2.5) cands.push({ u0: nb.u1, u1: cb.u0, v0: ov[0], v1: ov[1] });
      }
      for (const T0 of cands) {
        // längs nur so weit wie der Nebenraum reicht: der vergrößerte Raum bleibt ein Rechteck, die Wand zur Halle läuft gerade durch
        // (Nutzer 16.12.2026: „keinen Versatz in der Wand zwischen Foyer und Nebenraum“); was darüber hinausgeht, bleibt Halle
        // Geht die Halle an einem Ende seitlich weiter (Gang zur Haustür), endet das Stück an dessen Innenkante: der Gang reicht dann
        // gerade bis an den Kern, die Wand zum Nebenraum läuft in seiner Flucht weiter
        const alongV = T0.v1 - T0.v0 > T0.u1 - T0.u0;
        const T: R = { ...T0 };
        {
          let rest0: MultiPolygon = [];
          try { rest0 = polygonClipping.difference(polyOf(F.ring) as never, polyOf(toRing(T0)) as never) as MultiPolygon; } catch { rest0 = []; }
          for (const pg of rest0) {
            if (mpArea([pg]) < 0.3) continue;
            const pb = uvBox(outers([pg])[0]!);
            // Gang seitlich am Streifen: das Stück endet an seiner Innenkante, zum näheren Streifenende hin bleibt Halle
            if (alongV) {
              const beside = (pb.u0 + pb.u1) / 2 < T0.u0 || (pb.u0 + pb.u1) / 2 > T0.u1; // (Splitter am Rand zählen nicht)
              if (!beside || pb.v1 - pb.v0 < 0.5 || pb.v1 <= T0.v0 || pb.v0 >= T0.v1) continue;
              if ((pb.v0 + pb.v1) / 2 < (T0.v0 + T0.v1) / 2) T.v0 = Math.max(T.v0, pb.v1); else T.v1 = Math.min(T.v1, pb.v0);
            } else {
              const beside = (pb.v0 + pb.v1) / 2 < T0.v0 || (pb.v0 + pb.v1) / 2 > T0.v1;
              if (!beside || pb.u1 - pb.u0 < 0.5 || pb.u1 <= T0.u0 || pb.u0 >= T0.u1) continue;
              if ((pb.u0 + pb.u1) / 2 < (T0.u0 + T0.u1) / 2) T.u0 = Math.max(T.u0, pb.u1); else T.u1 = Math.min(T.u1, pb.u0);
            }
          }
        }
        if (T.u1 - T.u0 < 0.3 || T.v1 - T.v0 < 0.3) continue;
        const tr = toRing(T);
        // ganz in der Halle (nicht im Kern, nicht in einem anderen Raum)
        if (inter(F.ring, tr) < ra(T) * 0.95) continue;
        let rest: MultiPolygon = [];
        try { rest = polygonClipping.difference(polyOf(F.ring) as never, polyOf(tr) as never) as MultiPolygon; } catch { continue; }
        const big = rest.filter((pg) => mpArea([pg]) > 0.3);
        if (big.length !== 1) continue;
        const fr2 = despike(outers([big[0]!])[0]!);
        // die Halle erreicht danach weiter das Podest und eine Haustür
        // … und den Kern (Podest oder Aufzug davor) auf mindestens 1,20 m Länge, über die Wanddicke hinweg
        const coreRings = [b.stairs[ci], b.landings[ci], b.lifts[ci], ...b.lifts].filter((r): r is Ring => !!r && r.length >= 3);
        const touch = coreRings.reduce((t, c) => t + sharedSegments(fr2, c, 0.35).reduce((a, x) => a + segLen(x), 0), 0);
        if (!lands.some((l) => reachesLanding(fr2, l)) && touch < 1.2) continue;
        if (!b.doors.some((d) => EXIT_DOORS.includes(d.kind) && doorOnRing(d, fr2))) continue;
        const nu0 = unionSolid(N.ring, tr);
        if (!nu0) continue;
        const nu = despike(nu0);
        F.ring = fr2;
        F.area = Math.round(Math.abs(area(fr2)) * 100) / 100;
        const nOld = N.ring;
        N.ring = nu;
        N.area = Math.round(Math.abs(area(nu)) * 100) / 100;
        // Wände im erweiterten Raum entfallen (die alte Raumkante), Türen darin auch; auf der neuen gemeinsamen Kante mit der Halle neue
        const innerN = offsetRing(nu, -0.06);
        const oldEdge = sharedSegments(nOld, tr, 0.05).map(([p0, p1]) => { const L = segLen([p0, p1]) || 1, ux = (p1[0] - p0[0]) / L, uy = (p1[1] - p0[1]) / L, nx = -uy * 0.15, ny = ux * 0.15; return [[p0[0] + ux * 0.05 + nx, p0[1] + uy * 0.05 + ny], [p1[0] - ux * 0.05 + nx, p1[1] - uy * 0.05 + ny], [p1[0] - ux * 0.05 - nx, p1[1] - uy * 0.05 - ny], [p0[0] + ux * 0.05 - nx, p0[1] + uy * 0.05 - ny]] as Ring; });
        b.partitions = b.partitions.flatMap((w) => (w.kind === 'partition' ? segmentsOutside(w, [innerN, ...oldEdge], 0) : [w]));
        b.doors = b.doors.filter((d) => !inRing([(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2], innerN));
        for (const seg of sharedSegments(nu, fr2, 0.05)) {
          if (segLen(seg) < 0.2) continue;
          const cover = b.partitions.filter((w) => distSeg(w.a, seg[0], seg[1]) < 0.1 && distSeg(w.b, seg[0], seg[1]) < 0.1).map((w) => [w.a, w.b] as [P, P]);
          // gleiche Stärke wie die Wand in derselben Flucht (sonst springt die Wandflucht)
          const L = segLen(seg) || 1, ux = (seg[1][0] - seg[0][0]) / L, uy = (seg[1][1] - seg[0][1]) / L;
          const far: [P, P] = [[seg[0][0] - ux * 50, seg[0][1] - uy * 50], [seg[1][0] + ux * 50, seg[1][1] + uy * 50]];
          const inLine = b.partitions.filter((w) => w.kind === 'partition' && distSeg(w.a, far[0], far[1]) < 0.03 && distSeg(w.b, far[0], far[1]) < 0.03);
          const t = inLine.length ? Math.max(...inLine.map((w) => w.t)) : th.light;
          for (const w of inLine) w.t = t;
          for (const [p0, p1] of subtractSegments(seg, cover)) if (segLen([p0, p1]) > 0.2) b.partitions.push({ a: p0, b: p1, t, kind: 'partition' });
        }
        // Wände (auch Kernwände) an den Ecken des Stücks teilen: je Stück ein Nachbarraum (Halle oder Nebenraum)
        for (const c of tr) b.partitions = b.partitions.flatMap((w) => {
          const L = segLen([w.a, w.b]);
          if (L < 0.2 || distSeg(c, w.a, w.b) > 0.03 || Math.hypot(c[0] - w.a[0], c[1] - w.a[1]) < 0.05 || Math.hypot(c[0] - w.b[0], c[1] - w.b[1]) < 0.05) return [w];
          return [{ ...w, b: c }, { ...w, a: c }];
        });
        // Tür zur Halle, wenn der Raum keine mehr hat
        if (!b.doors.some((d) => doorOnRing(d, N.ring))) {
          const seg = sharedSegments(N.ring, F.ring).filter((x) => segLen(x) >= DOOR_W + 0.3).sort((p, q) => segLen(q) - segLen(p))[0];
          if (seg) {
            const sm: P = [(seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2], sl = segLen(seg), sx = (seg[1][0] - seg[0][0]) / sl, sy = (seg[1][1] - seg[0][1]) / sl;
            b.doors.push({ kind: 'inner', a: [sm[0] - (sx * DOOR_W) / 2, sm[1] - (sy * DOOR_W) / 2], b: [sm[0] + (sx * DOOR_W) / 2, sm[1] + (sy * DOOR_W) / 2] });
          }
        }
        break;
      }
    }
  }
}

/**
 * Kleine Stufen und Kerben in Halle und Nebenräumen an Kernecken füllen (Nutzer 16.12.2026: „Versätze … löschen“): zwei kurze Kanten
 * (≤ 0,3 m) zwischen zwei rechtwinklig stehenden langen Kanten bzw. drei kurze zwischen fluchtenden – die Ecke bzw. Kerbe (≤ 0,06 m²)
 * kommt zum Raum, auch wenn ein Gewerbe sie hielt; die Wand folgt der neuen Kante.
 */
/**
 * Streifen eines Gewerbes zwischen Halle bzw. Nebenraum und einer schrägen Fassade an den Raum geben (Nutzer 16.12.2026: Müllraum
 * mit Lücke zur Fassade, Laden- und Außentür übereinander im Gewerbestreifen davor). Zerfällt das Gewerbe dabei, werden die Teile
 * eigene Einheiten (ab 15 m²); ohne Ladentür bekommen sie eine in der längsten Fassadenkante.
 */
function slantStrips(b: GroundFloorBlock, joints: [P, P][] = []): void {
  const fr = frameOf(b.outline.map(([x, y]) => ({ x, y })));
  const UV = (p: P): [number, number] => { const q = fr.toUV({ x: p[0], y: p[1] }); return [q[0]!, q[1]!]; };
  const XY = (u: number, v: number): P => fr.toXY(u, v);
  const mp = (r: Ring) => polyOf(r) as never;
  const op = (k: 'union' | 'difference' | 'intersection', ...a: unknown[]): MultiPolygon => { try { return (polygonClipping[k] as (...x: unknown[]) => MultiPolygon)(...a); } catch { return []; } };
  const rect = (u0: number, u1: number, v0: number, v1: number): Ring => [XY(u0, v0), XY(u1, v0), XY(u1, v1), XY(u0, v1)];
  const onOut = (r: Ring) => r.map((a, i) => sharedSegments([a, r[(i + 1) % r.length]!], b.outline, 0.05)).flat();
  const ar = (r: Ring) => Math.round(Math.abs(area(r)) * 100) / 100;
  let changed = false;
  for (let guard = 0; guard < 8; guard++) {
    let hit = false;
    for (const R of b.rooms) {
      if (R.kind !== 'foyer' && !ANC_KINDS.includes(R.kind)) continue;
      const ruv = R.ring.map(UV);
      for (let i = 0; i < ruv.length && !hit; i++) {
        const a = ruv[i]!, c = ruv[(i + 1) % ruv.length]!;
        const kk = Math.abs(c[0] - a[0]) < 0.01 ? 0 : Math.abs(c[1] - a[1]) < 0.01 ? 1 : -1;
        if (kk < 0) continue;
        const k = kk as 0 | 1, o = (1 - k) as 0 | 1, s0 = Math.min(a[o], c[o]), s1 = Math.max(a[o], c[o]), x = a[k];
        if (s1 - s0 < 1.0) continue;
        const mid = (s0 + s1) / 2;
        const pin = (d: number) => (k === 0 ? XY(x + d, mid) : XY(mid, x + d));
        const out = insideRing(pin(0.05), R.ring) ? -1 : insideRing(pin(-0.05), R.ring) ? 1 : 0;
        if (!out) continue;
        const x1 = x + out * 2.2;
        const box = k === 0 ? rect(Math.min(x, x1), Math.max(x, x1), s0, s1) : rect(s0, s1, Math.min(x, x1), Math.max(x, x1));
        for (const C of b.rooms) {
          if (C.kind !== 'commercial') continue;
          const piece = op('intersection', mp(C.ring), mp(box), mp(b.outline));
          const pa = mpArea(piece);
          if (pa < 0.3 || piece.length !== 1) continue;
          const pr = despike(outers(piece)[0]!);
          // liegt zwischen Raumkante und Fassade: berührt die Fassade fast über die ganze Kantenlänge
          const fac = onOut(pr);
          if (fac.reduce((t, x2) => t + segLen(x2), 0) < 0.7 * (s1 - s0)) continue;
          // nur ein schmaler Restkeil an einer schrägen Fassade (im Mittel unter 1,5 m tief), kein Ladenteil vor einer parallelen Fassade
          if (pa / (s1 - s0) > 1.5) continue;
          const slanted = fac.some(([p0, p1]) => { const q0 = UV(p0), q1 = UV(p1); return segLen([p0, p1]) > 0.5 && Math.abs(q1[k] - q0[k]) / segLen([p0, p1]) > 0.02; });
          if (!slanted) continue;
          // (Rundungsfuge zwischen Raum und Streifen mitnehmen)
          const xi = x - out * 0.05;
          const boxIn = k === 0 ? rect(Math.min(xi, x1), Math.max(xi, x1), s0, s1) : rect(s0, s1, Math.min(xi, x1), Math.max(xi, x1));
          const grab = op('intersection', op('union', mp(R.ring), mp(C.ring)), mp(boxIn), mp(b.outline));
          const nR = op('union', mp(R.ring), grab).filter((pg) => mpArea([pg]) > 0.01);
          if (nR.length !== 1) continue;
          const rest = op('difference', mp(C.ring), nR).filter((pg) => mpArea([pg]) > 0.05);
          const parts = rest.map((pg) => despike(outers([pg])[0]!)).sort((p1, p2) => Math.abs(area(p2)) - Math.abs(area(p1)));
          if (!parts.length || parts.some((q) => Math.abs(area(q)) < 15)) continue;
          // Wände: alte Grenze Raum/Streifen fällt, neue Grenzen kommen
          const nRr = despike(outers(nR)[0]!);
          const t = Math.max(0.1, ...b.partitions.filter((w) => w.kind === 'partition').map((w) => w.t));
          b.partitions = b.partitions.filter((w) => w.kind !== 'partition' || !insideRing([(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2], offsetRing(nRr, -0.03)));
          R.ring = nRr; R.area = ar(nRr);
          C.ring = parts[0]!; C.area = ar(parts[0]!);
          for (const q of parts.slice(1)) b.rooms.push({ ...C, ring: q, area: ar(q) });
          for (const r2 of b.rooms) {
            if (r2 === R) continue;
            for (const sg of sharedSegments(R.ring, r2.ring, 0.03)) {
              if (segLen(sg) < 0.05 || sharedSegments(sg as unknown as Ring, b.outline, 0.05).length) continue;
              const cover = b.partitions.filter((w) => distSeg(w.a, sg[0], sg[1]) < 0.03 && distSeg(w.b, sg[0], sg[1]) < 0.03).map((w) => [w.a, w.b] as [P, P]);
              for (const [p0, p1] of subtractSegments(sg, cover)) if (segLen([p0, p1]) > 0.05) b.partitions.push({ a: p0, b: p1, t, kind: 'partition' });
            }
          }
          // Ladentüren im Streifen entfallen (der Raum hat seine Außentür)
          b.doors = b.doors.filter((d) => !(d.kind === 'shop' && sharedSegments([d.a, d.b], pr, 0.15).reduce((t2, x2) => t2 + segLen(x2), 0) > 0.5 * segLen([d.a, d.b])));
          hit = changed = true;
          break;
        }
      }
      if (hit) break;
    }
    if (!hit) break;
  }
  if (!changed) return;
  for (const r of b.rooms.filter((x) => x.kind === 'commercial')) {
    if (b.doors.some((d) => d.kind === 'shop' && sharedSegments([d.a, d.b], r.ring, 0.05).length)) continue;
    // (nur an der Fassade, nicht in der Fuge zum Nachbarabschnitt)
    const o2 = onOut(r.ring).flatMap((sg) => subtractSegments(sg, joints.flatMap((j) => sharedSegments(sg as unknown as Ring, [j[0], j[1]], 0.1)))).sort((p2, q) => segLen(q) - segLen(p2))[0];
    if (!o2 || segLen(o2) < 2) continue;
    const m: P = [(o2[0][0] + o2[1][0]) / 2, (o2[0][1] + o2[1][1]) / 2], L = segLen(o2);
    const ux = (o2[1][0] - o2[0][0]) / L, uy = (o2[1][1] - o2[0][1]) / L;
    b.doors.push({ kind: 'shop', a: [m[0] - ux * 0.625, m[1] - uy * 0.625], b: [m[0] + ux * 0.625, m[1] + uy * 0.625] });
  }
  let no = 0;
  for (const r of b.rooms) if (r.kind === 'commercial') r.no = ++no;
}

function fillSteps(b: GroundFloorBlock): void {
  const mp = (r: Ring) => polyOf(r) as never;
  const op = (k: 'union' | 'difference' | 'intersection', ...a: unknown[]): MultiPolygon => { try { return (polygonClipping[k] as (...x: unknown[]) => MultiPolygon)(...a); } catch { return []; } };
  const solid = [...b.stairs, ...b.lifts, ...b.shafts, ...b.landings.filter((l) => Math.abs(area(l)) > 0.06)].filter((r) => r.length >= 3);
  const hit = (p: P, q: P, a: P, c: P): P | null => {
    const d1: P = [q[0] - p[0], q[1] - p[1]], d2: P = [c[0] - a[0], c[1] - a[1]];
    const den = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((a[0] - p[0]) * d2[1] - (a[1] - p[1]) * d2[0]) / den;
    return [p[0] + d1[0] * t, p[1] + d1[1] * t];
  };
  for (let guard = 0; guard < 20; guard++) {
    let done = false;
    outer: for (const A of b.rooms) {
      // (ein Gewerbe füllt nur freie Kerben – sonst stand an der Kernecke eine Lücke zwischen Wand und Kernwand)
      if (A.kind !== 'foyer' && A.kind !== 'commercial' && !ANC_KINDS.includes(A.kind)) continue;
      const r = A.ring, n = r.length;
      if (n < 6) continue;
      for (let i = 0; i < n; i++) {
        for (const m of [2, 3]) {
          const pts = Array.from({ length: m + 3 }, (_, k) => r[(i + k) % n]!); // langer Rand, m kurze Kanten, langer Rand
          const short = Array.from({ length: m }, (_, k) => segLen([pts[k + 1]!, pts[k + 2]!]));
          if (short.some((x) => x > 0.3 || x < 0.005)) continue;
          if (segLen([pts[0]!, pts[1]!]) < 0.6 || segLen([pts[m + 1]!, pts[m + 2]!]) < 0.6) continue;
          let Q: Ring;
          if (m === 2) {
            const c = hit(pts[0]!, pts[1]!, pts[3]!, pts[4]!);
            if (!c) continue;
            Q = [pts[1]!, pts[2]!, pts[3]!, c];
          } else Q = [pts[1]!, pts[2]!, pts[3]!, pts[4]!];
          const qa = Math.abs(area(Q));
          if (qa < 0.002 || qa > 0.06) continue;
          // außerhalb von A, nicht im Kern
          if (mpArea(op('intersection', mp(Q), mp(A.ring))) > qa * 0.5) continue;
          if (solid.some((c) => mpArea(op('intersection', mp(Q), mp(c))) > 0.003)) continue;
          if (b.rooms.some((o) => o !== A && o.kind !== 'commercial' && mpArea(op('intersection', mp(Q), mp(o.ring))) > 0.003)) continue;
          const u = unionSolid(A.ring, Q);
          if (!u) continue;
          const cuts = b.rooms.filter((o) => o !== A && o.kind === 'commercial' && mpArea(op('intersection', mp(Q), mp(o.ring))) > 0.001);
          if (A.kind === 'commercial' && cuts.length) continue;
          const nC = cuts.map((o) => { const big = op('difference', mp(o.ring), mp(Q)).filter((pg) => mpArea([pg]) > 0.05); return big.length === 1 ? despike(outers([big[0]!])[0]!) : null; });
          if (nC.some((x) => !x)) continue;
          cuts.forEach((o, k) => { o.ring = nC[k]!; o.area = Math.round(Math.abs(area(o.ring)) * 100) / 100; });
          A.ring = despike(u);
          A.area = Math.round(Math.abs(area(A.ring)) * 100) / 100;
          // Wände: in Q entfallen, auf den neuen Kanten von A (außerhalb des Umrisses) neu
          const t = Math.max(0.1, ...b.partitions.filter((w) => w.kind === 'partition' && Q.some((p) => distSeg(p, w.a, w.b) < 0.03)).map((w) => w.t));
          const Qx = offsetRing(Q, 0.02);
          b.partitions = b.partitions.flatMap((w) => (w.kind === 'partition' ? segmentsOutside(w, [Qx], 0) : [w]));
          const edges: [P, P][] = m === 2 ? [[pts[1]!, Q[3]!], [Q[3]!, pts[3]!]] : [[pts[1]!, pts[4]!]];
          for (const e of edges) {
            if (segLen(e) < 0.05 || sharedSegments(e as unknown as Ring, b.outline, 0.05).length || solid.some((c) => sharedSegments(e as unknown as Ring, c, 0.03).reduce((t2, x) => t2 + segLen(x), 0) > segLen(e) * 0.5)) continue;
            const cover = b.partitions.filter((w) => distSeg(w.a, e[0], e[1]) < 0.03 && distSeg(w.b, e[0], e[1]) < 0.03).map((w) => [w.a, w.b] as [P, P]);
            for (const [p0, p1] of subtractSegments(e, cover)) if (segLen([p0, p1]) > 0.05) b.partitions.push({ a: p0, b: p1, t, kind: 'partition' });
          }
          done = true;
          break outer;
        }
      }
    }
    if (!done) break;
  }
}

/**
 * Grenze eines Gewerbes `C` in der Box `box` auf die Gerade `line` (Achse k: 0 = u konstant) legen: Räume auf der Seite `sideA`
 * (Halle, Nebenräume) reichen bis an die Gerade, das Gewerbe von der anderen Seite; Wände und Türen in der Box folgen. Liefert false
 * (und ändert nichts), wenn ein Raum zerfiele oder ein Flur unter 1,45 m schmal würde (außer `wide`: der Raum wächst nur).
 */
function moveBand(b: GroundFloorBlock, C: GroundRoom, k: 0 | 1, line: number, box: R, sideA: number, fr: ReturnType<typeof frameOf>, wide = false): boolean {
  const UV = (p: P): [number, number] => { const q = fr.toUV({ x: p[0], y: p[1] }); return [q[0]!, q[1]!]; };
  const XY = (u: number, v: number): P => fr.toXY(u, v);
  const mp = (r: Ring) => polyOf(r) as never;
  const op = (kk: 'union' | 'difference' | 'intersection', ...a: unknown[]): MultiPolygon => { try { return (polygonClipping[kk] as (...x: unknown[]) => MultiPolygon)(...a); } catch { return []; } };
  const one = (m: MultiPolygon): Ring | null => { const big = m.filter((pg) => mpArea([pg]) > 0.05); return big.length === 1 ? despike(outers([big[0]!])[0]!) : null; };
  const rect = (r: R): Ring => [XY(r.u0, r.v0), XY(r.u1, r.v0), XY(r.u1, r.v1), XY(r.u0, r.v1)];
  const boxR = rect(box);
  const halfOf = (sgn: number): R => (k === 0 ? (sgn < 0 ? { ...box, u1: line } : { ...box, u0: line }) : sgn < 0 ? { ...box, v1: line } : { ...box, v0: line });
  const hA = rect(halfOf(sideA)), hC = rect(halfOf(-sideA));
  const o = 1 - k;
  // Räume auf der A-Seite in der Box (nicht Gewerbe C, nicht Kern) und ihr Abschnitt längs der Geraden
  const others = b.rooms.filter((r) => r !== C && r.kind !== 'ramp' && mpArea(op('intersection', mp(r.ring), mp(boxR))) > 0.002);
  if (others.some((r) => r.kind === 'commercial' || r.kind === 'sanitary')) return false;
  if (!others.length) return false;
  const spans = others.map((r) => { const m = op('intersection', mp(r.ring), mp(boxR)); const pts = m.flat(2).map((p) => UV(p as unknown as P)); return [Math.min(...pts.map((p) => p[o]!)), Math.max(...pts.map((p) => p[o]!))] as [number, number]; });
  // Abschnitte bis an die Boxenden bzw. bis zum Nachbarn ausdehnen (Ecke zum Kern)
  const order = others.map((_, i) => i).sort((x, y) => spans[x]![0] - spans[y]![0]);
  const bo0 = box[o === 0 ? 'u0' : 'v0'], bo1 = box[o === 0 ? 'u1' : 'v1'];
  order.forEach((i, j) => { const sp = spans[i]!; if (j === 0) sp[0] = bo0; if (j === order.length - 1) sp[1] = bo1; else sp[1] = (sp[1] + spans[order[j + 1]!]![0]) / 2; if (j > 0) sp[0] = Math.max(sp[0], spans[order[j - 1]!]![1]); });
  const slab = (sp: [number, number]): Ring => rect(o === 0 ? { ...box, u0: sp[0], u1: sp[1] } : { ...box, v0: sp[0], v1: sp[1] });
  const nO: Ring[] = [];
  for (let i = 0; i < others.length; i++) {
    const r = others[i]!;
    const gain = op('intersection', mp(C.ring), mp(hA), mp(slab(spans[i]!)));
    const n = one(op('union', op('difference', mp(r.ring), mp(hC)), gain));
    if (!n) return false;
    if (!wide && r.kind === 'foyer' && narrowParts(n, fr, 1.45).narrow > narrowParts(r.ring, fr, 1.45).narrow + 0.05) return false;
    nO.push(n);
  }
  let lost: MultiPolygon = [];
  for (const r of others) lost = op('union', lost, op('intersection', mp(r.ring), mp(hC)));
  const nC = one(op('union', op('difference', mp(C.ring), mp(hA)), lost));
  if (!nC) return false;
  // Wände in der Box neu aus den Raumgrenzen
  const t = Math.max(0.1, ...b.partitions.filter((w) => w.kind === 'partition' && segmentsOutside(w, [boxR], 0.02).length !== 1).map((w) => w.t));
  b.partitions = b.partitions.flatMap((w) => (w.kind === 'partition' ? segmentsOutside(w, [boxR], 0.02) : [w]));
  others.forEach((r, i) => { r.ring = nO[i]!; r.area = Math.round(Math.abs(area(r.ring)) * 100) / 100; });
  C.ring = nC; C.area = Math.round(Math.abs(area(nC)) * 100) / 100;
  const clipBox = ([p, q]: [P, P]): [P, P] | null => {
    const a = UV(p), c = UV(q);
    let t0 = 0, t1 = 1;
    for (const [ax, l, h] of [[0, box.u0 - 0.02, box.u1 + 0.02], [1, box.v0 - 0.02, box.v1 + 0.02]] as const) {
      const d = c[ax] - a[ax];
      if (Math.abs(d) < 1e-9) { if (a[ax] < l || a[ax] > h) return null; continue; }
      let ta = (l - a[ax]) / d, tb = (h - a[ax]) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
    }
    if (t1 - t0 < 1e-6) return null;
    return [[p[0] + (q[0] - p[0]) * t0, p[1] + (q[1] - p[1]) * t0], [p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1]];
  };
  const touched = [C, ...others];
  const near = b.rooms.filter((r) => !touched.includes(r) && mpArea(op('intersection', mp(r.ring), mp(offsetRing(boxR, 0.05)))) > 0);
  const cores = [...b.stairs, ...b.landings, ...b.lifts].filter((r) => r.length >= 3);
  for (let i = 0; i < touched.length; i++)
    for (const r2 of [...touched.slice(i + 1), ...near]) {
      for (const sg0 of sharedSegments(touched[i]!.ring, r2.ring, 0.03)) {
        const sg = clipBox(sg0);
        if (!sg || segLen(sg) < 0.05 || sharedSegments(sg as unknown as Ring, b.outline, 0.05).length) continue;
        if (cores.some((c) => sharedSegments(sg as unknown as Ring, c, 0.03).reduce((t2, x) => t2 + segLen(x), 0) > segLen(sg) * 0.5)) continue;
        const cover = b.partitions.filter((w) => distSeg(w.a, sg[0], sg[1]) < 0.03 && distSeg(w.b, sg[0], sg[1]) < 0.03).map((w) => [w.a, w.b] as [P, P]);
        for (const [p0, p1] of subtractSegments(sg, cover)) if (segLen([p0, p1]) > 0.05) b.partitions.push({ a: p0, b: p1, t, kind: 'partition' });
      }
    }
  // Türen in der Box längs der Geraden auf die Gerade
  b.doors = b.doors.map((d) => {
    const a = UV(d.a), c = UV(d.b);
    const m = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
    if (m[0]! < box.u0 - 0.05 || m[0]! > box.u1 + 0.05 || m[1]! < box.v0 - 0.05 || m[1]! > box.v1 + 0.05 || Math.abs(a[k] - c[k]) > 0.02) return d;
    a[k] = line; c[k] = line;
    return { ...d, a: XY(a[0], a[1]), b: XY(c[0], c[1]) };
  });
  return true;
}

/**
 * Zickzack in der Grenze zwischen Halle bzw. Nebenraum und Gewerbe begradigen (Nutzer 16.12.2026: „verzerrte Wand begradigen“ – an
 * der Ecke eines Winkels kamen Stücke aus zwei Rastern zusammen): kurze bzw. schräge Stücke der gemeinsamen Grenze werden auf die Flucht
 * des längsten anschließenden geraden Stücks gezogen; die Fläche dazwischen wechselt den Raum, die Wand steht auf der Geraden.
 */
function straightenJogs(b: GroundFloorBlock): void {
  const fr = frameOf(b.outline.map(([x, y]) => ({ x, y })));
  const UV = (p: P): [number, number] => { const q = fr.toUV({ x: p[0], y: p[1] }); return [q[0]!, q[1]!]; };
  const XY = (u: number, v: number): P => fr.toXY(u, v);
  const mp = (r: Ring) => polyOf(r) as never;
  const op = (k: 'union' | 'difference' | 'intersection', ...a: unknown[]): MultiPolygon => { try { return (polygonClipping[k] as (...x: unknown[]) => MultiPolygon)(...a); } catch { return []; } };
  const one = (m: MultiPolygon): Ring | null => { const big = m.filter((pg) => mpArea([pg]) > 0.05); return big.length === 1 ? despike(outers([big[0]!])[0]!) : null; };
  const coreBoxes = [...b.stairs, ...b.landings, ...b.lifts].filter((r) => r.length >= 3).map((r) => bboxUV(r.map(([x, y]) => fr.toUV({ x, y }))));
  for (let guard = 0; guard < 6; guard++) {
    let changed = false;
    for (const A of b.rooms) {
      if (A.kind !== 'foyer' && !ANC_KINDS.includes(A.kind)) continue;
      for (const C of b.rooms) {
        if (C.kind !== 'commercial') continue;
        const segs = sharedSegments(A.ring, C.ring, 0.03).map(([p, q]) => [UV(p), UV(q)] as const).filter(([p, q]) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.01);
        const axisK = (p: readonly number[], q: readonly number[]): 0 | 1 | -1 => (Math.abs(q[0]! - p[0]!) < 0.01 ? 0 : Math.abs(q[1]! - p[1]!) < 0.01 ? 1 : -1);
        const L = (p: readonly number[], q: readonly number[]) => Math.hypot(q[0]! - p[0]!, q[1]! - p[1]!);
        const bad = segs.filter(([p, q]) => axisK(p, q) < 0 || L(p, q) < 0.6);
        let k: 0 | 1 = 0, line = 0, box: R | null = null, long: (typeof segs)[number] | undefined;
        if (bad.length >= 2) {
          const pts = bad.flat();
          const cb = { u0: Math.min(...pts.map((p) => p[0])), u1: Math.max(...pts.map((p) => p[0])), v0: Math.min(...pts.map((p) => p[1])), v1: Math.max(...pts.map((p) => p[1])) };
          if (!(cb.u1 - cb.u0 > 1.2 && cb.v1 - cb.v0 > 1.2)) {
            // längstes gerades Stück der Grenze, das an den Zickzack stößt
            const touch = (p: readonly number[]) => p[0]! >= cb.u0 - 0.03 && p[0]! <= cb.u1 + 0.03 && p[1]! >= cb.v0 - 0.03 && p[1]! <= cb.v1 + 0.03;
            long = segs.filter(([p, q]) => axisK(p, q) >= 0 && L(p, q) >= 0.6 && (touch(p) || touch(q))).sort((x, y) => L(y[0], y[1]) - L(x[0], x[1]))[0];
            if (long) {
              k = axisK(long[0], long[1]) as 0 | 1; // 0: u konstant
              line = long[0][k]!;
              const lo = Math.min(line, k === 0 ? cb.u0 : cb.v0) - 0.01, hi = Math.max(line, k === 0 ? cb.u1 : cb.v1) + 0.01;
              if (hi - lo <= 1.0) box = k === 0 ? { u0: lo, u1: hi, v0: cb.v0, v1: cb.v1 } : { u0: cb.u0, u1: cb.u1, v0: lo, v1: hi };
            }
          }
        }
        // gerade Grenze bis 30 cm neben der Flucht einer Kernwand, an der sie endet: in die Flucht (Nutzer 16.12.2026: „Alle Wände
        // möglichst in einer Flucht. Kleine Versätze wenn möglich vermeiden“)
        if (!box)
          for (const S of segs.filter(([p, q]) => axisK(p, q) >= 0 && L(p, q) >= 0.6)) {
            const kk = axisK(S[0], S[1]) as 0 | 1, o = 1 - kk, x = S[0][kk]!;
            // (Flucht über alle Räume an diesem Gewerbe: Halle und Nebenräume wandern gemeinsam)
            const chain = b.rooms.filter((r) => r.kind !== 'commercial' && r.kind !== 'ramp').flatMap((r) => sharedSegments(r.ring, C.ring, 0.03).map(([p, q]) => [UV(p), UV(q)] as const));
            // (fluchtende Stücke bis 3 cm daneben, zusammenhängend mit S)
            const col = chain.filter(([p, q]) => axisK(p, q) === kk && Math.abs(p[kk]! - x) < 0.035).map(([p, q]) => ({ a: Math.min(p[o]!, q[o]!), b: Math.max(p[o]!, q[o]!), x: p[kk]! })).sort((m1, m2) => m1.a - m2.a);
            let s0 = Math.min(S[0][o]!, S[1][o]!), s1 = Math.max(S[0][o]!, S[1][o]!), xs0 = x, xs1 = x;
            for (let grow = true; grow;) {
              grow = false;
              for (const c of col) if (c.a <= s1 + 0.1 && c.b >= s0 - 0.1 && (c.a < s0 - 1e-6 || c.b > s1 + 1e-6)) { s0 = Math.min(s0, c.a); s1 = Math.max(s1, c.b); xs0 = Math.min(xs0, c.x); xs1 = Math.max(xs1, c.x); grow = true; }
            }
            for (const cbx of coreBoxes) {
              const c0 = kk === 0 ? cbx.v0 : cbx.u0, c1 = kk === 0 ? cbx.v1 : cbx.u1;
              if (c0 > s1 + 0.4 || c1 < s0 - 0.4 || (c0 < s1 - 0.05 && c1 > s0 + 0.05)) continue; // stößt an den Kern, liegt nicht neben ihm
              for (const e of kk === 0 ? [cbx.u0, cbx.u1] : [cbx.v0, cbx.v1]) {
                if (Math.abs(e - x) <= 0.05 || Math.abs(e - x) > 0.3) continue;
                const lo = Math.min(xs0, e) - 0.01, hi = Math.max(xs1, e) + 0.01;
                // Box längs der Grenze bis an den Kern (die Ecke dazwischen gehört dazu)
                const b0 = c1 < s0 + 0.05 ? Math.min(s0, Math.max(c1, s0 - 0.4)) : s0;
                const b1 = c0 > s1 - 0.05 ? Math.max(s1, Math.min(c0, s1 + 0.4)) : s1;
                box = kk === 0 ? { u0: lo, u1: hi, v0: b0, v1: b1 } : { u0: b0, u1: b1, v0: lo, v1: hi };
                k = kk; line = e; long = S;
                break;
              }
              if (box) break;
            }
            if (box) break;
          }
        if (!box || !long) continue;
        // Seite von A: Punkt 0,1 m neben der Mitte des langen Stücks
        const mid = [(long[0][0] + long[1][0]) / 2, (long[0][1] + long[1][1]) / 2];
        const probe = (sgn: number) => (k === 0 ? XY(mid[0]! + sgn * 0.1, mid[1]!) : XY(mid[0]!, mid[1]! + sgn * 0.1));
        const sideA = insideRing(probe(-1), A.ring) ? -1 : insideRing(probe(1), A.ring) ? 1 : 0;
        if (!sideA) continue;
        if (!moveBand(b, C, k, line, box, sideA, fr)) {
          // Flur zu schmal: die Gegenseite des Flurs wandert mit (Flur verschoben statt verengt)
          const x = long[0][k]!, delta = line - x;
          const o = 1 - k;
          const span0 = box[o === 0 ? 'u0' : 'v0'], span1 = box[o === 0 ? 'u1' : 'v1'];
          let done2 = false;
          for (const C2 of b.rooms.filter((r) => r.kind === 'commercial')) {
            for (const [p, q] of sharedSegments(A.ring, C2.ring, 0.03).map(([p, q]) => [UV(p), UV(q)] as const)) {
              if (axisK(p, q) !== k) continue;
              const y = p[k]!;
              if (Math.sign(y - x) !== sideA || Math.abs(y - x) > 2.5) continue;
              const a0 = Math.max(span0, Math.min(p[o]!, q[o]!)), a1 = Math.min(span1, Math.max(p[o]!, q[o]!));
              if (a1 - a0 < 0.6) continue;
              // Gegenseite um dasselbe Maß verschieben (A wächst dort), dann die Kernseite
              const y2 = y + delta;
              const box2: R = k === 0 ? { u0: Math.min(y, y2) - 0.01, u1: Math.max(y, y2) + 0.01, v0: Math.min(p[1]!, q[1]!), v1: Math.max(p[1]!, q[1]!) } : { u0: Math.min(p[0]!, q[0]!), u1: Math.max(p[0]!, q[0]!), v0: Math.min(y, y2) - 0.01, v1: Math.max(y, y2) + 0.01 };
              const snapA = A.ring, snapC2 = C2.ring, snapW = b.partitions, snapD = b.doors;
              if (!moveBand(b, C2, k, y2, box2, -sideA, fr, true)) continue;
              if (moveBand(b, C, k, line, box, sideA, fr)) { done2 = true; break; }
              A.ring = snapA; C2.ring = snapC2; b.partitions = snapW; b.doors = snapD;
              A.area = Math.round(Math.abs(area(A.ring)) * 100) / 100; C2.area = Math.round(Math.abs(area(C2.ring)) * 100) / 100;
            }
            if (done2) break;
          }
          if (!done2) continue;
        }
        changed = true;
      }
    }
    if (!changed) break;
  }
}

/**
 * Spalt zwischen Rampenöffnung und Treppenhaus schließen (Nutzer 16.12.2026: „Keine doppelten Wände, keine Versätze“, Skizze): liegt
 * eine Kante der Öffnung bis 0,60 m vor einer Kernkante, rückt die ganze Kante auf die Kernflucht. Die Kernwand ist dann zugleich
 * Rampenwand, die Rampenwand läuft gerade durch; die Räume daneben verlieren den schmalen Streifen. Läuft am Ende, wenn Halle und
 * Räume stehen.
 */
/** Ring ohne Stacheln und doppelte Punkte (Rückläufer auf derselben Geraden, wie sie beim Abziehen bündiger Flächen entstehen). */
function despike(r: Ring): Ring {
  let q = [...r];
  for (let guard = 0; guard < 50; guard++) {
    let changed = false;
    for (let i = 0; i < q.length && q.length > 3; i++) {
      const a = q[(i - 1 + q.length) % q.length]!, p = q[i]!, c = q[(i + 1) % q.length]!;
      const ax = p[0] - a[0], ay = p[1] - a[1], cx = c[0] - p[0], cy = c[1] - p[1];
      const la = Math.hypot(ax, ay), lc = Math.hypot(cx, cy);
      const cross = Math.abs(ax * cy - ay * cx), dot = ax * cx + ay * cy;
      // doppelter Punkt, oder kollinear (Stachel: Rücklauf; gerade: Zwischenpunkt)
      if (la < 1e-3 || lc < 1e-3 || cross < 1e-3 * Math.max(la, lc)) { if (la < 1e-3 || lc < 1e-3 || dot < 0 || cross < 1e-3 * Math.max(la, lc)) { q.splice(i, 1); changed = true; break; } }
    }
    if (!changed) break;
  }
  return q;
}

function rampMeetsCore(b: GroundFloorBlock): void {
  const ramps = b.rooms.filter((r) => r.kind === 'ramp');
  if (!ramps.length || !b.stairs.length) return;
  const fr = frameOf(b.outline.map(([x, y]) => ({ x, y })));
  const uvBox = (r: Ring) => bboxUV(r.map(([x, y]) => fr.toUV({ x, y })));
  const toRing = (r: R): Ring => [fr.toXY(r.u0, r.v0), fr.toXY(r.u1, r.v0), fr.toXY(r.u1, r.v1), fr.toXY(r.u0, r.v1)];
  for (let ci = 0; ci < b.stairs.length; ci++) {
    const cb = [b.stairs[ci], b.landings[ci], b.lifts[ci]].filter((r): r is Ring => !!r && r.length >= 3).map(uvBox).reduce(union);
    for (const ramp of ramps) {
      const rb = uvBox(ramp.ring);
      if (Math.abs(Math.abs(area(ramp.ring)) - (rb.u1 - rb.u0) * (rb.v1 - rb.v0)) > 0.5) continue; // nur rechteckige Öffnungen
      const ou = Math.min(rb.u1, cb.u1) - Math.max(rb.u0, cb.u0), ovv = Math.min(rb.v1, cb.v1) - Math.max(rb.v0, cb.v0);
      // die ganze Kante der Öffnung rückt auf die Kernflucht (gerade durch, ohne Versatz)
      const ok = (d: number) => d > 0.02 && d < 0.6;
      let g: R | null = null;
      // (1 cm in die Öffnung hinein, damit beim Vereinigen kein Schlitz bleibt)
      if (ou > 1 && ok(cb.v0 - rb.v1)) g = { u0: rb.u0, u1: rb.u1, v0: rb.v1 - 0.01, v1: cb.v0 };
      else if (ou > 1 && ok(rb.v0 - cb.v1)) g = { u0: rb.u0, u1: rb.u1, v0: cb.v1, v1: rb.v0 + 0.01 };
      else if (ovv > 1 && ok(cb.u0 - rb.u1)) g = { u0: rb.u1 - 0.01, u1: cb.u0, v0: rb.v0, v1: rb.v1 };
      else if (ovv > 1 && ok(rb.u0 - cb.u1)) g = { u0: cb.u1, u1: rb.u0 + 0.01, v0: rb.v0, v1: rb.v1 };
      if (!g) continue;
      const gr = clipTo(toRing(g), b.outline);
      if (!gr || gr.length < 3) continue;
      // Räume ohne den Streifen; jeder muss in einem Stück bleiben, Sanitärräume werden nicht beschnitten
      const cuts: { r: GroundRoom; ring: Ring | null }[] = [];
      let fine = true;
      for (const r of b.rooms) {
        if (r === ramp || r.kind === 'ramp') continue;
        let m: MultiPolygon = [];
        try { m = polygonClipping.intersection(polyOf(r.ring) as never, polyOf(gr) as never) as MultiPolygon; } catch { /* */ }
        if (mpArea(m) < 0.01) continue;
        if (r.kind === 'sanitary') { fine = false; break; }
        let d: MultiPolygon = [];
        try { d = polygonClipping.difference(polyOf(r.ring) as never, polyOf(gr) as never) as MultiPolygon; } catch { fine = false; break; }
        // Splitter (schmaler als 30 cm, etwa zwischen Kern und Fuge) fallen weg
        const big = d.filter((pg) => { const a = mpArea([pg]); if (a <= 0.3) return false; const q = uvBox(outers([pg])[0]!); return a / Math.max(q.u1 - q.u0, q.v1 - q.v0) >= 0.3; });
        if (big.length > 1) { fine = false; break; }
        cuts.push({ r, ring: big.length ? outers([big[0]!])[0]! : null });
      }
      if (!fine) continue;
      const nu = unionSolid(ramp.ring, gr);
      if (!nu) continue;
      for (const c of cuts) {
        if (!c.ring) { b.rooms = b.rooms.filter((x) => x !== c.r); continue; }
        c.r.ring = despike(c.ring);
        c.r.area = Math.round(Math.abs(area(c.ring)) * 100) / 100;
      }
      const old = ramp.ring;
      ramp.ring = despike(nu);
      ramp.area = Math.round(Math.abs(area(ramp.ring)) * 100) / 100;
      // Rampenwände neu: alte weg, neue auf dem Rand der Öffnung, außer auf der Fassade und auf Kernwänden
      const onRing = (w: GroundWall, r: Ring) => r.some((p, i) => { const q = r[(i + 1) % r.length]!; return distSeg(w.a, p, q) < 0.05 && distSeg(w.b, p, q) < 0.05; });
      const keepCore = (w: GroundWall) => w.kind === 'core' && !w.ramp && onRing(w, ramp.ring);
      // (alte Kante: Wände darauf entfallen ganz, auch solche ohne Rampenkennung)
      const oldEdge = sharedSegments(old, gr, 0.05);
      const onOld = (w: GroundWall) => oldEdge.some(([p, q]) => distSeg(w.a, p, q) < 0.05 && distSeg(w.b, p, q) < 0.05);
      b.partitions = b.partitions.filter((w) => !(w.ramp && onRing(w, old)) && !onOld(w)).flatMap((w) => (keepCore(w) ? [w] : segmentsOutside({ ...w, ramp: false }, [gr], 0.05).map((x) => ({ ...x, ramp: w.ramp }))));
      const nr = ramp.ring;
      for (let i = 0; i < nr.length; i++) {
        const a = nr[i]!, c = nr[(i + 1) % nr.length]!;
        const outer = sharedSegments([a, c], b.outline, 0.15);
        const onCore = b.partitions.filter((w) => w.kind === 'core' && !w.ramp && distSeg(w.a, a, c) < 0.05 && distSeg(w.b, a, c) < 0.05).map((w) => [w.a, w.b] as [P, P]);
        for (const [p, q] of subtractSegments([a, c], [...outer, ...onCore])) if (segLen([p, q]) > 0.2) b.partitions.push({ a: p, b: q, t: RAMP_WALL_M, kind: 'core', ramp: true });
      }
      // Türen im Streifen entfallen
      b.doors = b.doors.filter((d) => !inRing([(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2], offsetRing(gr, 0.05)));
    }
  }
}

/** Lage einer Tür auf einem Ring (mindestens die halbe Türbreite auf seinen Kanten) */
const doorOnRing = (d: { a: P; b: P }, r: Ring) => sharedSegments([d.a, d.b], r, 0.15).reduce((t, x) => t + segLen(x), 0) / 2 > segLen([d.a, d.b]) * 0.5 - 0.05;
const EXIT_DOORS: GroundDoorKind[] = ['house', 'court', 'outside'];

/**
 * Erschließung jedes Kerns von außen (Nutzer 16.12.2026: „Es muss immer eine Verbindung von mindest einer Fassadenkante zur Treppe +
 * Aufzug führen. Wird dadurch ein Hauseingang verdrängt, muss ein neuer Zugang gefunden werden“): erreicht kein Foyer am Kern eine
 * Außentür (auch über die Fuge ins Foyer des Nachbarabschnitts), wird ein Flur von 1,50 m vom Foyer – ohne Foyer vom Podest – bis an
 * die nächste Fassade geschnitten (aus Gewerbe und Nebenräumen, nie durch Rampe oder Kern), mit Hauseingang an seinem Ende.
 */
function ensureCoreAccess(b: GroundFloorBlock, blocks: readonly GroundFloorBlock[], joints: readonly [P, P][], th: { heavy: number; light: number }): void {
  if (!b.stairs.length) return;
  const fr = frameOf(b.outline.map(([x, y]) => ({ x, y })));
  const uvBox = (r: Ring) => bboxUV(r.map(([x, y]) => fr.toUV({ x, y })));
  const toRing = (r: R): Ring => [fr.toXY(r.u0, r.v0), fr.toXY(r.u1, r.v0), fr.toXY(r.u1, r.v1), fr.toXY(r.u0, r.v1)];
  const voids = b.rooms.filter((r) => r.kind === 'ramp').map((r) => r.ring);
  // (Schächte des Regelgeschosses stehen im EG nicht – ihre Fläche gehört dem Raum daneben, der Flur darf hindurch)
  const coreAll = [...b.stairs, ...b.landings, ...b.lifts].filter((r) => r.length >= 3);
  const onJoint = (s: [P, P]) => joints.some((j) => sharedSegments(s, [j[0], j[1]], 0.1).reduce((t, x) => t + segLen(x), 0) > 0.3);
  const exitOf = (f: GroundRoom, blk: GroundFloorBlock) => blk.doors.some((d) => EXIT_DOORS.includes(d.kind) && doorOnRing(d, f.ring) && !onJoint([d.a, d.b]) && sharedSegments([d.a, d.b], blk.outline, 0.15).length > 0);
  // Foyer mit Ausgang, auch über eine Tür in der Fuge in ein Foyer des Nachbarabschnitts mit Ausgang
  const hasExit = (f: GroundRoom) => exitOf(f, b) || blocks.some((o) => o !== b && o.rooms.some((g) => g.kind === 'foyer' && exitOf(g, o) && [...b.doors, ...o.doors].some((d) => doorOnRing(d, f.ring) && doorOnRing(d, g.ring))));
  for (let ci = 0; ci < b.stairs.length; ci++) {
    const cb = [b.stairs[ci], b.landings[ci], b.lifts[ci]].filter((r): r is Ring => !!r && r.length >= 3).map(uvBox).reduce(union);
    const lands = (b.floorLandings?.length ? b.floorLandings : [b.landings[ci] ?? b.stairs[ci]!]).filter((l) => near(uvBox(l), cb, 0.3));
    if (!lands.length) continue;
    const foyers = b.rooms.filter((r) => r.kind === 'foyer' && lands.some((l) => reachesLanding(r.ring, l)));
    if (foyers.some(hasExit)) continue;
    // Ausgangsflächen: Foyers am Kern, sonst das Podest
    const sources: { ring: Ring; foyer: GroundRoom | null }[] = foyers.length ? foyers.map((f) => ({ ring: f.ring, foyer: f })) : lands.map((l) => ({ ring: l, foyer: null }));
    const W = CORRIDOR_M;
    let best: { band: Ring; src: (typeof sources)[number]; cost: number; cuts: { r: GroundRoom; ring: Ring | null }[]; exit: [P, P] } | null = null;
    for (const src of sources) {
      const sb = uvBox(src.ring);
      for (const dir of ['u+', 'u-', 'v+', 'v-'] as const) {
        const alongU = dir[0] === 'u';
        const lo = alongU ? sb.v0 : sb.u0, hi = alongU ? sb.v1 : sb.u1;
        // Lagen im 25-cm-Schritt und bündig mit den Enden der Ausgangsfläche (kein Versatz zum Nachbarraum)
        const xs: number[] = [];
        for (let x = lo; x + W <= hi + 1e-6; x += 0.25) xs.push(x);
        if (hi - W > lo) xs.push(hi - W);
        // bündig mit der Kernwand (Nutzer 16.12.2026: „Alle Wände möglichst in einer Flucht“)
        const ce = alongU ? [cb.v0, cb.v1] : [cb.u0, cb.u1];
        for (const e of ce) for (const x of [e, e - W]) if (x >= lo - 0.3 && x + W <= hi + 0.3) xs.push(x);
        for (const x of xs) {
          const mid = alongU ? (sb.u0 + sb.u1) / 2 : (sb.v0 + sb.v1) / 2;
          const far = dir[1] === '+' ? (alongU ? fr.L : fr.D) + 1 : -1;
          const a0 = Math.min(mid, far), a1 = Math.max(mid, far);
          const box: R = alongU ? { u0: a0, u1: a1, v0: x, v1: x + W } : { u0: x, u1: x + W, v0: a0, v1: a1 };
          const band = clipTo(toRing(box), b.outline);
          if (!band || band.length < 3) continue;
          const ov = (r: Ring) => { try { return mpArea(polygonClipping.intersection(polyOf(band) as never, polyOf(r) as never) as MultiPolygon); } catch { return Infinity; } };
          if (voids.some((v) => ov(offsetRing(v, 0.15)) > 0.02)) continue;
          if (coreAll.some((c) => ov(offsetRing(c, 0.1)) > 0.02)) continue;
          if (ov(src.ring) < W * 0.5) continue;
          // Ende an der Fassade (nicht in der Fuge), in Richtung des Flurs
          const ex = sharedSegments(band, b.outline, 0.05).filter((s) => !onJoint(s) && segLen(s) >= W - 0.1).filter((s) => {
            const m = fr.toUV({ x: (s[0][0] + s[1][0]) / 2, y: (s[0][1] + s[1][1]) / 2 });
            return alongU ? (dir[1] === '+' ? m[0] > mid : m[0] < mid) : dir[1] === '+' ? m[1] > mid : m[1] < mid;
          });
          if (!ex.length) continue;
          let cost = 0, ok = true;
          const cuts: { r: GroundRoom; ring: Ring | null }[] = [];
          for (const r of b.rooms) {
            if (r === src.foyer || r.kind === 'ramp') continue;
            const a = ov(r.ring);
            if (a < 0.05) continue;
            if (r.kind === 'sanitary' || r.kind === 'foyer') { ok = false; break; }
            let rest: MultiPolygon = [];
            try { rest = polygonClipping.difference(polyOf(r.ring) as never, polyOf(band) as never) as MultiPolygon; } catch { ok = false; break; }
            const big = rest.filter((pg) => mpArea([pg]) > 0.5);
            const keep = big.length === 1 && mpArea(big) >= (r.kind === 'commercial' ? 12 : 3);
            // Raum ganz oder bis auf Splitter verbraucht: nur Nebenräume, mit Aufschlag
            if (!keep && (r.kind === 'commercial' || big.length > 1)) { ok = false; break; }
            cuts.push({ r, ring: keep ? outers([big[0]!])[0]! : null });
            cost += a * (r.kind === 'commercial' ? 1 : 2) + (keep ? 0 : 20);
          }
          if (!ok) continue;
          const added = mpArea(polygonClipping.difference(polyOf(band) as never, polyOf(src.ring) as never) as MultiPolygon);
          cost += added * 0.5;
          // nicht an der Rampe entlang (Nutzer 16.12.2026, Skizze): dort liegt besser der Nebenraum, der Flur an der Gegenseite
          if (voids.some((v) => ov(offsetRing(v, 0.6)) > 0.02)) cost += 40;
          // Flurwand in der Flucht einer Kernwand: kein Versatz an der Kernecke
          if (ce.some((e) => Math.abs(e - x) < 0.02 || Math.abs(e - x - W) < 0.02)) cost -= 5;
          if (!best || cost < best.cost) best = { band, src, cost, cuts, exit: ex.sort((p, q) => segLen(q) - segLen(p))[0]! };
        }
      }
    }
    if (!best) continue;
    const { band, src, cuts, exit } = best;
    // Räume zuschneiden, Foyer erweitern bzw. neu
    for (const c of cuts) {
      if (!c.ring) { b.rooms = b.rooms.filter((r) => r !== c.r); continue; }
      c.r.ring = c.ring;
      c.r.area = Math.round(Math.abs(area(c.ring)) * 100) / 100;
    }
    let foyer = src.foyer;
    if (foyer) {
      const u = unionSolid(foyer.ring, band);
      if (u) { foyer.ring = u; foyer.area = Math.round(Math.abs(area(u)) * 100) / 100; }
    } else {
      const own = subtract(band, src.ring) ?? band;
      foyer = { kind: 'foyer', ring: own, area: Math.round(Math.abs(area(own)) * 100) / 100, label: 'Entrance hall' };
      b.rooms.push(foyer);
    }
    // Trennwände im Flur entfallen, an seinen Seiten neue (nicht auf der Außenwand, nicht im Foyer, nicht doppelt)
    const inner = offsetRing(band, -0.05);
    b.partitions = b.partitions.flatMap((w) => (w.kind === 'partition' ? segmentsOutside(w, [inner], 0) : [w]));
    for (let i = 0; i < band.length; i++) {
      const a = band[i]!, c = band[(i + 1) % band.length]!;
      if (segLen([a, c]) < 0.1) continue;
      const cut: [P, P][] = [...sharedSegments([a, c], b.outline, 0.05)];
      for (const w of b.partitions) if (Math.abs((c[0] - a[0]) * (w.b[1] - w.a[1]) - (c[1] - a[1]) * (w.b[0] - w.a[0])) / (segLen([a, c]) * (segLen([w.a, w.b]) || 1)) < 0.02 && distSeg(w.a, a, c) < w.t / 2 + 0.1 && distSeg(w.b, a, c) < w.t / 2 + 0.1) cut.push([w.a, w.b]);
      for (const [p, q] of subtractSegments([a, c], cut)) {
        // nicht im bisherigen Foyer (dort ist der Flur offen)
        const pieces = src.foyer ? segmentsOutside({ a: p, b: q, t: th.heavy, kind: 'partition' }, [src.ring], 0.05) : [{ a: p, b: q, t: th.heavy, kind: 'partition' as const }];
        for (const w of pieces) if (segLen([w.a, w.b]) > 0.2) b.partitions.push(w);
      }
    }
    // Türen im Flur (in entfallenen Wänden) bzw. auf seiner Fassade entfallen; Hauseingang am Ende
    b.doors = b.doors.filter((d) => {
      const m: P = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
      return !inRing(m, inner) && !(d.kind !== 'inner' && distSeg(m, exit[0], exit[1]) < 0.2);
    });
    const L = segLen(exit), ux = (exit[1][0] - exit[0][0]) / L, uy = (exit[1][1] - exit[0][1]) / L, w = Math.min(1.25, L * 0.8) / 2;
    const em: P = [(exit[0][0] + exit[1][0]) / 2, (exit[0][1] + exit[1][1]) / 2];
    b.doors.push({ kind: 'house', a: [em[0] - ux * w, em[1] - uy * w], b: [em[0] + ux * w, em[1] + uy * w] });
    // Räume ohne Tür (ihre Tür lag im Flur): Tür zum Foyer
    for (const r of b.rooms) {
      if (r.kind === 'ramp' || r === foyer || b.doors.some((d) => doorOnRing(d, r.ring))) continue;
      const seg = sharedSegments(r.ring, foyer.ring).filter((x) => segLen(x) >= DOOR_W + 0.3).sort((p, q) => segLen(q) - segLen(p))[0];
      if (!seg) continue;
      const sm: P = [(seg[0][0] + seg[1][0]) / 2, (seg[0][1] + seg[1][1]) / 2], sl = segLen(seg), sx = (seg[1][0] - seg[0][0]) / sl, sy = (seg[1][1] - seg[0][1]) / sl;
      b.doors.push({ kind: r.kind === 'commercial' ? 'inner' : 'inner', a: [sm[0] - sx * DOOR_W / 2, sm[1] - sy * DOOR_W / 2], b: [sm[0] + sx * DOOR_W / 2, sm[1] + sy * DOOR_W / 2] });
    }
  }
}

/** Ring um `d` nach außen (negativ: innen) versetzt, über polygon-clipping nicht nötig: Kanten parallel verschoben (konvex wie konkav, rechtwinklige Ringe) */
function offsetRing(r: Ring, d: number): Ring {
  const n = r.length;
  const s = area(r) > 0 ? 1 : -1;
  const lines = r.map((p, i) => {
    const q = r[(i + 1) % n]!;
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    // Außennormale eines Rings gegen den Uhrzeigersinn: (dy, −dx)
    const nx = ((q[1] - p[1]) / L) * s, ny = (-(q[0] - p[0]) / L) * s;
    return { p: [p[0] + nx * d, p[1] + ny * d] as P, u: [(q[0] - p[0]) / L, (q[1] - p[1]) / L] as P };
  });
  return lines.map((l, i) => {
    const k = lines[(i - 1 + n) % n]!;
    const den = k.u[0] * l.u[1] - k.u[1] * l.u[0];
    if (Math.abs(den) < 1e-9) return l.p;
    const t = ((l.p[0] - k.p[0]) * l.u[1] - (l.p[1] - k.p[1]) * l.u[0]) / den;
    return [k.p[0] + k.u[0] * t, k.p[1] + k.u[1] * t] as P;
  });
}
