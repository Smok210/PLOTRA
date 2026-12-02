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
import polygonClipping, { type MultiPolygon } from 'polygon-clipping';
import { BIKE_M2, BIKES_PER_UNIT, CELLAR_M2, UTILITY_M2, technicalM2, wasteM2 } from '@plotra/engine/basement';
import type { FpVariant, PtM } from './floorPlanDto';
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

export type GroundRoomKind = 'foyer' | 'waste' | 'pram' | 'bike' | 'utility' | 'technical' | 'storage' | 'commercial' | 'sanitary';
export interface GroundRoom {
  kind: GroundRoomKind;
  ring: Ring;
  area: number;
  /** englischer Quelltext (übersetzt in der Darstellung) */
  label: string;
  /** Gewerbeeinheit: laufende Nummer */
  no?: number;
}
export type GroundDoorKind = 'house' | 'court' | 'shop' | 'outside';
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
}
export interface GroundFloorBlock {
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
  lifts: Ring[];
  shafts: Ring[];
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
}

interface R { u0: number; u1: number; v0: number; v1: number }
const rw = (r: R) => r.u1 - r.u0;
const rh = (r: R) => r.v1 - r.v0;
const ra = (r: R) => Math.max(0, rw(r)) * Math.max(0, rh(r));

/** lokaler Rahmen des Abschnitts: u längs der längsten Umrisskante, v quer; Ursprung in der Ecke des Umrissrechtecks */
function frameOf(outline: readonly PtM[]) {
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
  if (wings.length <= 1) return wingPlan(v, needs, share);
  // Winkel, U, …: je rechteckigem Flügel für sich (Kern dort, wo sein Mittelpunkt liegt); fremde Kerne werden ausgespart
  const coreRing = (c: FpVariant['cores'][number]): Ring => { const b = bboxXY([...c.stair, ...c.landing, ...(c.lift ?? [])]); return [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]]; };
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
    rooms: [], mailboxes: [], doors: [], columns: [], axes: [], beams: [], stairs: [], landings: [], lifts: [], shafts: [], walls: { onAxis: 0, transfer: 0 },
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
  return out;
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
  const shaftR = v.shafts.map((s) => bboxUV(uv(s)));
  let cores: R[] = v.cores.map((c) => bboxUV(uv([...c.stair, ...c.landing, ...(c.lift ?? [])])));
  for (let i = 0; i < cores.length; i++) for (const s of shaftR) if (near(cores[i]!, s, 0.6)) cores[i] = union(cores[i]!, s);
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
    // Nebenräume hinter dem Kern (Hofseite), wenn dort Platz ist
    const behind: R = streetLow ? { u0: c.u0, u1: c.u1, v0: c.v1, v1: D } : { u0: c.u0, u1: c.u1, v0: 0, v1: c.v0 };
    const before: R = streetLow ? { u0: c.u0, u1: c.u1, v0: 0, v1: c.v0 } : { u0: c.u0, u1: c.u1, v0: c.v1, v1: D };
    const behindUse = rh(behind) >= 1.8 ? ra(behind) : 0;
    const need = Math.max(0, perCore - behindUse);
    // Reserve 20 %: Räume teilen sich nicht über zwei Zonen, kleine Räume haben eine Mindesttiefe
    const roomW = need > 0.5 ? Math.max(ROOM_MIN_W, (need * 1.2) / D) + extra * F : 0;
    const pass = dir > 0 ? { u0: c.u1, u1: c.u1 + PASSAGE_M } : { u0: c.u0 - PASSAGE_M, u1: c.u0 };
    let outerU = dir > 0 ? snapOut(pass.u1 + roomW, 1) : snapOut(pass.u0 - roomW, -1);
    // kein schmaler Gewerberest am Giebel bzw. vor dem Nachbarkern (kleinste Gewerbeeinheit 4,50 m breit)
    const limitR = i < cores.length - 1 ? cores[i + 1]!.u0 : L, limitL = i > 0 ? cores[i - 1]!.u1 : 0;
    if (dir > 0 && limitR - outerU < MIN_SHOP_W) outerU = i < cores.length - 1 ? Math.min(outerU, limitR) : L;
    if (dir < 0 && outerU - limitL < MIN_SHOP_W) outerU = i > 0 ? Math.max(outerU, limitL) : 0;
    const strip: R = dir > 0 ? { u0: c.u0, u1: Math.min(L, outerU), v0: 0, v1: D } : { u0: Math.max(0, outerU), u1: c.u1, v0: 0, v1: D };
    strips.push(strip);
    // Foyer: Durchgang Straße–Hof neben dem Kern und der Raum zwischen Kern und Straße
    const passR: R = { ...pass, v0: 0, v1: D };
    const foyerParts: R[] = [passR];
    if (rh(before) > 0.3) foyerParts.push(before);
    if (rh(behind) > 0.3 && rh(behind) < 1.8) foyerParts.push(behind);
    const foyerRing = unionRings(foyerParts.map(ring));
    rooms.push({ kind: 'foyer', ring: foyerRing, area: foyerParts.reduce((s, r) => s + ra(r), 0), label: 'Entrance hall' });
    doors.push({ kind: 'house', a: pt(pass.u0 + 0.25, streetV), b: pt(pass.u1 - 0.25, streetV) });
    doors.push({ kind: 'court', a: pt(pass.u0 + 0.25, courtV), b: pt(pass.u1 - 0.25, courtV) });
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
    if (rw(zone) > 0.5) zones.push(zone);
    if (behindUse > 0) zones.push(behind);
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
        const depth = Math.min(room, Math.max(1.6, left / rw(z)));
        const r = take(z, cursor, depth);
        addRoom(it.kind, r, it.label);
        if (it.kind === 'waste' && Math.abs((streetLow ? r.v1 : r.v0) - courtV) < 0.05) sideDoor('outside', r.u0, r.u1, courtV);
        left -= ra(r);
        cursor += depth;
        if (rh(z) - cursor < 1.2) {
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
    rooms.push({ kind: 'commercial', ring: ring(r), area: ra(r), label: 'Commercial unit', no });
    // WC/Teeküche am Eingangsband, hofseitig
    if (rw(r) >= 6) {
      const nearStrip = cuts.some((s) => Math.abs(s.u1 - a) < 0.05) ? 'left' : 'right';
      const su0 = nearStrip === 'left' ? a : b - 2.4, su1 = nearStrip === 'left' ? a + 2.4 : b;
      const san: R = streetLow ? { u0: su0, u1: su1, v0: D - 2.2, v1: D } : { u0: su0, u1: su1, v0: 0, v1: 2.2 };
      rooms.push({ kind: 'sanitary', ring: ring(san), area: ra(san), label: 'WC / tea kitchen' });
    }
    // Ladeneingang straßenseitig in der Mitte eines Feldes
    const mids = fieldLines.map((x) => x + F / 2).filter((m) => m > a + 0.8 && m < b - 0.8);
    const m = mids.length ? mids[Math.floor((mids.length - 1) / 2)]! : (a + b) / 2;
    doors.push({ kind: 'shop', a: pt(m - 0.625, streetV), b: pt(m + 0.625, streetV) });
  }
  const inCommercial = (u: number, margin = 0) => free.some(([a, b]) => b - a >= MIN_SHOP_W && u > a + margin && u < b - margin);

  // ---- Stützen: Achsen × (Fassaden + innere Reihen) im Gewerbe ----
  const columns: Ring[] = [];
  const h = COLUMN_M / 2;
  const colV = [h + 0.05, ...rows, D - h - 0.05];
  for (const u of axesU) {
    if (!inCommercial(u, -0.3)) continue;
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
    shafts: v.shafts.map((s) => s.map((p) => [p.x, p.y] as P)),
    walls: { onAxis: wOn, transfer: wTr },
    ...(unplaced > 0.5 ? { unplaced } : {}),
  } as GroundFloorBlock & { unplaced?: number };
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
    if (b) blocks.push(b);
  }
  if (!blocks.length) return null;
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
