/**
 * Hallen-Generator (Dok. 121 N7): Rechenzentrum, Logistik/Produktion und Fachmarkt auf dem Grundstück nach einer Leitgröße statt
 * nach GFZ/Wohnungen.
 *
 * Ablauf:
 *  1. Baufeld: größtes Rechteck im Grundstück mit Gebäudeabstand zur Grenze, ausgerichtet an einer Straßenkante (Hof zur Straße),
 *     ohne bekannte Straßen an den langen Grundstückskanten.
 *  2. Im Baufeld Streifen von der Straße nach hinten: Hof/Anlieferung bzw. Parkplatz vorn, Halle dahinter, beim Rechenzentrum die
 *     Notstromaggregate hinter der Halle, bei Cross-Dock ein zweiter Hof hinten mit Umfahrt an der Stirnseite.
 *  3. Hallenmaße aus der Leitgröße auf dem Hallenraster (Logistik Tiefe in 24-m-Feldern, Rechenzentrum 6 m, Fachmarkt 5 m), Länge
 *     genau aus der Fläche; so trifft die Kennzahl die Leitgröße auf wenige Prozent.
 *
 * Höfe sind Verkehrsflächen ('road', Straße) und bleiben frei von Gebäuden, Aggregaten und Stellplätzen (Schleppkurve: Sattelzug
 * braucht 35 m vor dem Tor, Anlieferung Rechenzentrum/Fachmarkt 20 bzw. 12 m). Richtwerte nach Dok. 121 §2.4–2.6.
 */
import { clipPolygon, distToPolygonBoundary, ensureCCW, pointInPolygon, polygonArea, rotate, type V } from './geometry.js';
import { parkingLayout } from './parking.js';
import { useOf } from './uses.js';
import type { Building, Parking, PlotraObject, Road } from './types.js';

export type HallKind = 'datacenter' | 'logistics' | 'production' | 'retail';

export interface HallInputs {
  /** Leitgröße: MW IT (Rechenzentrum), Hallenfläche m² NUF (Logistik/Produktion, 0 = so groß wie möglich), Verkaufsfläche m² (Fachmarkt) */
  target?: number;
  /** Rechenzentrum: kW je Rack (Vorgabe aus dem Profil, 15) */
  kwPerRack?: number;
  /** Rechenzentrum: Geschosse (Vorgabe 2; reicht das Grundstück nicht, bis 4) */
  floors?: number;
  /** Logistik: Tore an einer Seite oder an beiden (Cross-Dock) */
  docking?: 'one' | 'cross';
  /** Logistik/Produktion: Tiefe des Lkw-Hofs vor den Toren (m) */
  yardDepth?: number;
  /** Einzelhandel: Fachmarkt mit Parkplatz (Vorgabe) oder Ladenzeile in den Gebäuden des Wohnungsgenerators */
  retailForm?: 'store' | 'row';
}

/** Leitgröße ohne Eingabe: 20 MW, Halle so groß wie möglich, Fachmarkt 1.500 m² VK */
export const HALL_DEFAULT_TARGET: Record<HallKind, number> = { datacenter: 20, logistics: 0, production: 0, retail: 1500 };
export const HALL_TARGET_UNIT: Record<HallKind, 'MW' | 'M2'> = { datacenter: 'MW', logistics: 'M2', production: 'M2', retail: 'M2' };

/** Nutzung mit eigenem Hallen-Generator, sonst null (Wohnungsgenerator mit der Nutzung in den Geschossen) */
export function hallKind(use: string | undefined, hall?: HallInputs): HallKind | null {
  if (use === 'datacenter' || use === 'logistics' || use === 'production') return use;
  if (use === 'retail' && (hall?.retailForm ?? 'store') === 'store') return 'retail';
  return null;
}

/** Rechteck im Baufeld-Rahmen (x längs der Straße, y von der Straße weg) */
export interface HallPiece {
  kind: 'hall' | 'yard' | 'lane' | 'parking' | 'genset';
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HallPlan {
  pieces: HallPiece[];
  floors: number;
  /** NUF der Halle */
  nia: number;
  gfa: number;
  /** Leitgrößen aus dem Profil (racks, itPower, hallArea, docks, salesArea) */
  leads: Record<string, number>;
  /** erreichte Leitgröße in der Einheit der Eingabe */
  reached: number;
  target: number;
  requiredSpots: number;
  providedSpots: number;
  gensets: number;
  yardDepth: number;
}

const GENSET = { w: 3, d: 12.5, pitch: 5, rowGap: 6, front: 6 };
const LANE = 10;
const RETAIL_LANE = 12;
const DC_YARD = 20;
const ceilTo = (v: number, s: number) => Math.ceil(v / s - 1e-9) * s;
const floorTo = (v: number, s: number) => Math.floor(v / s + 1e-9) * s;

/** Stellplätze eines Rechtecks (Doppelreihen bzw. automatisch) */
function spotsIn(w: number, h: number): number {
  if (w < 5 || h < 5) return 0;
  return parkingLayout([{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]).spotCount;
}

/** kleinste Parkfläche w × h (h in 2,5-m-Schritten) mit mindestens n Plätzen; null, wenn h ≤ hMax nicht reicht */
function parkingDepth(w: number, n: number, hMax: number): { h: number; spots: number } | null {
  if (n <= 0) return { h: 0, spots: 0 };
  for (let h = 12.5; h <= hMax + 1e-9; h += 2.5) {
    const s = spotsIn(w, h);
    if (s >= n) return { h, spots: s };
  }
  return null;
}

/** Leitgrößen und erreichte Leitgröße aus der NUF */
function leadsOf(kind: HallKind, nia: number, gfa: number, kwPerRack?: number): { leads: Record<string, number>; reached: number } {
  const p = useOf(kind)!;
  const params = { ...p.params, ...(kind === 'datacenter' && kwPerRack ? { kwPerRack } : {}) };
  const leads = p.compute(nia, gfa, params, 1);
  const reached = kind === 'datacenter' ? leads.itPower! : kind === 'retail' ? leads.salesArea! : leads.hallArea!;
  return { leads, reached };
}

function spotsFor(kind: HallKind, nia: number, leads: Record<string, number>): number {
  const pk = useOf(kind)?.parking;
  if (!pk) return 0;
  const basis = pk.per === 'm2NIA' ? nia : (leads[pk.per] ?? 0);
  return Math.ceil(basis * pk.value - 1e-9);
}

/**
 * Hallenplan in einem Baufeld W × H (Straße an y = 0). Liefert null, wenn nicht einmal eine kleine Halle passt; sonst den Plan, auch
 * wenn die Leitgröße nicht erreicht wird (reached < target).
 */
export function planHall(kind: HallKind, W: number, H: number, hall: HallInputs = {}): HallPlan | null {
  const p = useOf(kind)!;
  const target = hall.target && hall.target > 0 ? hall.target : HALL_DEFAULT_TARGET[kind];
  if (kind === 'datacenter') return planDatacenter(W, H, target, hall, p.niaToGfa);
  if (kind === 'retail') return planRetail(W, H, target, p.niaToGfa, p.params.salesShare!);
  return planLogistics(kind, W, H, target, hall, p.niaToGfa);
}

function finish(kind: HallKind, pieces: HallPiece[], floors: number, niaToGfa: number, target: number, required: number, provided: number, gensets: number, yardDepth: number, kw?: number): HallPlan {
  const area = pieces.filter((q) => q.kind === 'hall').reduce((s, q) => s + q.w * q.h, 0);
  const gfa = area * floors;
  const nia = gfa * niaToGfa;
  const { leads, reached } = leadsOf(kind, nia, gfa, kw);
  return { pieces, floors, nia, gfa, leads, reached, target, requiredSpots: required, providedSpots: provided, gensets, yardDepth };
}

/** Parkplatz neben (rechts von x0) oder hinter (ab y0) der Anlage; liefert das Stück und die Plätze */
function placeParking(W: number, H: number, x0: number, yTop: number, usedW: number, need: number): { piece: HallPiece | null; spots: number } {
  if (need <= 0) return { piece: null, spots: 0 };
  // seitlich über die ganze Anlagentiefe
  const side = W - x0;
  if (side >= 17.5) {
    const w = Math.min(side, 60);
    const d = parkingDepth(w, need, yTop);
    if (d) return { piece: { kind: 'parking', x: x0, y: 0, w, h: d.h }, spots: d.spots };
  }
  // hinter der Anlage
  const back = H - yTop;
  if (back >= 12.5) {
    const d = parkingDepth(usedW, need, back);
    if (d) return { piece: { kind: 'parking', x: 0, y: yTop, w: usedW, h: d.h }, spots: d.spots };
    const s = spotsIn(usedW, back);
    if (s > 0) return { piece: { kind: 'parking', x: 0, y: yTop, w: usedW, h: back }, spots: s };
  }
  if (side >= 12.5) {
    const s = spotsIn(Math.min(side, 60), yTop);
    if (s > 0) return { piece: { kind: 'parking', x: x0, y: 0, w: Math.min(side, 60), h: yTop }, spots: s };
  }
  return { piece: null, spots: 0 };
}

function planLogistics(kind: HallKind, W: number, H: number, target: number, hall: HallInputs, niaToGfa: number): HallPlan | null {
  const cross = kind === 'logistics' && hall.docking === 'cross';
  const yard = Math.max(kind === 'production' ? 20 : 30, hall.yardDepth ?? (kind === 'production' ? 25 : 35));
  const yards = cross ? 2 * yard : yard;
  const lane = cross ? LANE : 0;
  const BAY = 24;
  const dMax = floorTo(Math.min(H - yards, 240), BAY);
  if (dMax < BAY || W - lane < 24) return null;
  const gfaT = target > 0 ? target / niaToGfa : 0;
  let D = dMax;
  let L = floorTo(W - lane, 0.5);
  if (gfaT > 0) {
    let best: { D: number; L: number; s: number } | null = null;
    for (let d = BAY; d <= dMax + 1e-9; d += BAY) {
      const l = ceilTo(gfaT / d, 0.5);
      if (l + lane > W + 1e-9 || l < 24) continue;
      // Torseite lang (Länge ≈ 2 × Tiefe), Platz für den Pkw-Parkplatz bevorzugt
      const room = W - l - lane >= 17.5 || H - yards - d >= 12.5 ? 0 : 0.5;
      const s = Math.abs(Math.log(l / d / 2)) + room;
      if (!best || s < best.s) best = { D: d, L: l, s };
    }
    if (best) ({ D, L } = best);
  } else if (W - lane >= 100 && H - yards - dMax < 12.5) {
    // „so groß wie möglich“: seitlich Platz für den Pkw-Parkplatz lassen
    L = floorTo(W - lane - 20, 0.5);
  }
  const pieces: HallPiece[] = [
    { kind: 'yard', x: 0, y: 0, w: L, h: yard },
    { kind: 'hall', x: 0, y: yard, w: L, h: D },
  ];
  if (cross) {
    pieces.push({ kind: 'yard', x: 0, y: yard + D, w: L, h: yard }, { kind: 'lane', x: L, y: 0, w: lane, h: yards + D });
  }
  const nia = L * D * niaToGfa;
  const required = spotsFor(kind, nia, leadsOf(kind, nia, L * D).leads);
  const pk = placeParking(W, H, L + lane, yards + D, L + lane, required);
  if (pk.piece) pieces.push(pk.piece);
  return finish(kind, pieces, 1, niaToGfa, target > 0 ? target : nia, required, pk.spots, 0, yard);
}

function planDatacenter(W: number, H: number, mw: number, hall: HallInputs, niaToGfa: number): HallPlan | null {
  const p = useOf('datacenter')!;
  const kw = hall.kwPerRack && hall.kwPerRack > 0 ? hall.kwPerRack : p.params.kwPerRack!;
  const racks = Math.ceil((mw * 1000) / kw - 1e-9);
  // eine Rack-Reserve, damit die abgerundete Rack-Zahl die Leitgröße erreicht
  const nia = ((racks + 1) * p.params.m2PerRack!) / p.params.whitespaceShare!;
  const gfa = nia / niaToGfa;
  // Notstrom: 2,5-MVA-Aggregate für IT-Last × 1,3 (Kühlung, Verluste), N+1
  const gensets = Math.ceil((mw * 1.3) / 2.5 - 1e-9) + 1;
  const f0 = Math.max(1, Math.min(4, Math.round(hall.floors ?? 2)));
  const aggDepth = (L: number) => {
    const per = Math.max(1, Math.floor((L + GENSET.pitch - GENSET.w) / GENSET.pitch));
    const rows = Math.ceil(gensets / per);
    return { rows, per, depth: GENSET.front + rows * GENSET.d + (rows - 1) * GENSET.rowGap };
  };
  let pick: { D: number; L: number; f: number } | null = null;
  // kleine Leitgröße: so wenige Geschosse, dass die Halle mindestens 12 × 12 m groß wird
  const fStart = Math.max(1, Math.min(f0, Math.floor(gfa / 144)));
  for (let f = fStart; f <= 4 && !pick; f++) {
    const F = gfa / f;
    let best: { D: number; L: number; s: number } | null = null;
    for (let D = 12; D <= 96 + 1e-9; D += 6) {
      const L = ceilTo(F / D, 0.5);
      if (L > W + 1e-9 || L < 12) continue;
      if (DC_YARD + D + aggDepth(L).depth > H + 1e-9) continue;
      const s = Math.abs(Math.log(L / D / 1.5));
      if (!best || s < best.s) best = { D, L, s };
    }
    if (best) pick = { D: best.D, L: best.L, f };
  }
  let shortfall = false;
  if (!pick) {
    // Leitgröße passt nicht: größte Halle mit 4 Geschossen, die mit den Aggregaten noch Platz hat
    shortfall = true;
    const L = floorTo(W, 0.5);
    const D = floorTo(H - DC_YARD - aggDepth(L).depth, 6);
    if (D < 18 || L < 24) return null;
    pick = { D, L, f: 4 };
  }
  const { D, L, f } = pick;
  const pieces: HallPiece[] = [
    { kind: 'yard', x: 0, y: 0, w: L, h: DC_YARD },
    { kind: 'hall', x: 0, y: DC_YARD, w: L, h: D },
  ];
  // Aggregate senkrecht zur Halle in Reihen dahinter, zwischen den Reihen eine Fahrgasse
  const reachedMw = shortfall ? leadsOf('datacenter', L * D * f * niaToGfa, L * D * f, kw).reached : mw;
  const n = shortfall ? Math.ceil((reachedMw * 1.3) / 2.5 - 1e-9) + 1 : gensets;
  const ag = aggDepth(L);
  for (let i = 0; i < n; i++) {
    const r = Math.floor(i / ag.per);
    const k = i % ag.per;
    pieces.push({ kind: 'genset', x: k * GENSET.pitch, y: DC_YARD + D + GENSET.front + r * (GENSET.d + GENSET.rowGap), w: GENSET.w, h: GENSET.d });
  }
  const used = DC_YARD + D + ag.depth;
  const niaB = L * D * f * niaToGfa;
  const required = spotsFor('datacenter', niaB, {});
  const pk = placeParking(W, H, L, used, L, required);
  if (pk.piece) pieces.push(pk.piece);
  return finish('datacenter', pieces, f, niaToGfa, mw, required, pk.spots, n, DC_YARD, kw);
}

function planRetail(W: number, H: number, vk: number, niaToGfa: number, salesShare: number): HallPlan | null {
  const gfa = vk / salesShare / niaToGfa;
  const p = useOf('retail')!;
  const need = Math.ceil(vk * p.parking!.value - 1e-9);
  let best: { D: number; L: number; P: number; spots: number; s: number } | null = null;
  for (let D = 25; D <= 70 + 1e-9; D += 5) {
    const L = ceilTo(gfa / D, 0.5);
    if (L < 20 || L + RETAIL_LANE > W + 1e-9) continue;
    const pk = parkingDepth(L, need, H - D);
    if (!pk) continue;
    const s = Math.abs(Math.log(L / D / 1.3));
    if (!best || s < best.s) best = { D, L, P: pk.h, spots: pk.spots, s };
  }
  if (!best) {
    // zu klein: größter Markt mit einer Doppelreihe Parkplatz davor
    const L = floorTo(W - RETAIL_LANE, 0.5);
    const P = Math.min(17.5, Math.max(0, H - 25));
    const D = floorTo(Math.min(70, H - P), 5);
    if (L < 20 || D < 20) return null;
    best = { D, L, P, spots: spotsIn(L, P), s: 0 };
  }
  const { D, L, P } = best;
  const pieces: HallPiece[] = [
    { kind: 'hall', x: 0, y: P, w: L, h: D },
    { kind: 'lane', x: L, y: 0, w: RETAIL_LANE, h: P + D },
  ];
  if (P > 0) pieces.push({ kind: 'parking', x: 0, y: 0, w: L, h: P });
  return finish('retail', pieces, 1, niaToGfa, vk, need, best.spots, 0, RETAIL_LANE);
}

// ---------------------------------------------------------------------------
// Baufeld

interface FieldRect {
  /** Drehung des Baufeld-Rahmens gegen die Zone (Grad) */
  angle: number;
  /** linke vordere Ecke im gedrehten Rahmen */
  x0: number;
  y0: number;
  w: number;
  h: number;
  /** Straßenkante, an der das Baufeld liegt */
  street: boolean;
}

/** größtes achsparalleles Rechteck (gedrehter Rahmen), dessen Punkte ≥ setback von der Grenze liegen */
function maxRect(q: V[], setback: number, obstacles: V[][] = []): { x0: number; y0: number; w: number; h: number } | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of q) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const s = Math.max(1, Math.min(3, Math.sqrt(polygonArea(q)) / 120));
  const nx = Math.floor((maxX - minX) / s), ny = Math.floor((maxY - minY) / s);
  if (nx < 2 || ny < 2) return null;
  const hgt = new Array<number>(nx).fill(0);
  let best = { a: 0, i0: 0, i1: 0, j0: 0, j1: 0 };
  for (let j = 0; j < ny; j++) {
    const y = minY + (j + 0.5) * s;
    for (let i = 0; i < nx; i++) {
      const c = { x: minX + (i + 0.5) * s, y };
      const free = pointInPolygon(c, q) && distToPolygonBoundary(c, q) >= setback + s / 2 - 1e-9 && !obstacles.some((o) => pointInPolygon(c, o) || distToPolygonBoundary(c, o) < setback + s / 2);
      hgt[i] = free ? hgt[i]! + 1 : 0;
    }
    // größtes Rechteck im Histogramm
    const st: number[] = [];
    for (let i = 0; i <= nx; i++) {
      const hi = i < nx ? hgt[i]! : 0;
      while (st.length && hgt[st[st.length - 1]!]! >= hi) {
        const top = st.pop()!;
        const hh = hgt[top]!;
        const left = st.length ? st[st.length - 1]! + 1 : 0;
        const a = hh * (i - left);
        if (a > best.a) best = { a, i0: left, i1: i, j0: j - hh + 1, j1: j + 1 };
      }
      st.push(i);
    }
  }
  if (!best.a) return null;
  // Zellränder bis an die Abstandslinie (die Zellmitten liegen ≥ setback + s/2 innen)
  return { x0: minX + best.i0 * s, y0: minY + best.j0 * s, w: (best.i1 - best.i0) * s, h: (best.j1 - best.j0) * s };
}

/** Baufelder je Ausrichtung: an jeder Straßenkante (Hof zur Straße), sonst an jeder langen Grundstückskante */
function fields(poly: V[], streets: { a: V; b: V }[], setback: number, obstacles: V[][] = []): FieldRect[] {
  const P = ensureCCW(poly);
  const n = P.length;
  const edges: { a: V; b: V; street: boolean }[] = [];
  const onStreet = (a: V, b: V) => streets.some((s) => Math.hypot(s.a.x - a.x, s.a.y - a.y) + Math.hypot(s.b.x - b.x, s.b.y - b.y) < 0.5 || Math.hypot(s.a.x - b.x, s.a.y - b.y) + Math.hypot(s.b.x - a.x, s.b.y - a.y) < 0.5);
  for (let i = 0; i < n; i++) {
    const a = P[i]!, b = P[(i + 1) % n]!;
    if (Math.hypot(b.x - a.x, b.y - a.y) < 15) continue;
    edges.push({ a, b, street: onStreet(a, b) });
  }
  const use = edges.some((e) => e.street) ? edges.filter((e) => e.street) : edges;
  const out: FieldRect[] = [];
  const seen = new Set<number>();
  for (const e of use) {
    const angle = (Math.atan2(e.b.y - e.a.y, e.b.x - e.a.x) * 180) / Math.PI;
    const key = Math.round(((angle % 360) + 360) % 360);
    if (seen.has(key)) continue;
    seen.add(key);
    const q = P.map((p) => rotate(p, -angle));
    const r = maxRect(q, setback, obstacles.map((o) => o.map((p) => rotate(p, -angle))));
    if (r) out.push({ angle, ...r, street: e.street });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Grundstück → Objekte

export interface HallSiteResult {
  ok: boolean;
  plan: HallPlan | null;
  /** Rechtecke in Zonenkoordinaten (je Stück das Viereck) */
  pieces: { kind: HallPiece['kind']; quad: V[] }[];
  /** Höfe bis an die Grundstücksgrenze zur Straße verlängert (Zonenkoordinaten) */
  yards: { kind: 'yard' | 'lane'; polygon: V[] }[];
  messages: string[];
}

/** Zahlen ohne Tausenderzeichen, Dezimalpunkt – das Web setzt sie im Format der Sprache ein (tServer) */
const fmt = (v: number, d = 0) => v.toFixed(d);

/** obstacles: Bestandsgebäude und gezeichnete Parkplätze in der Zone (Zonenkoordinaten) – das Baufeld hält den Gebäudeabstand zu ihnen */
export function planHallSite(poly: V[], kind: HallKind, hall: HallInputs = {}, streets: { a: V; b: V }[] = [], obstacles: V[][] = []): HallSiteResult {
  const p = useOf(kind)!;
  const height = p.floorHeight.regular * (kind === 'datacenter' ? Math.max(1, Math.min(4, hall.floors ?? 2)) : 1);
  // Gebäudeabstand zur Grenze: 0,4 H, mindestens 3 m (Abstandsfläche, auf der sicheren Seite für GE/GI mit 0,2 H)
  const setback = Math.max(3, 0.4 * height);
  const cands = fields(poly, streets, setback, obstacles);
  let best: { f: FieldRect; plan: HallPlan; s: number } | null = null;
  for (const f of cands) {
    // Hof zur Straße: Rahmen so, dass y = 0 die Straßenseite ist (die Kante liegt unten, das Grundstück oben)
    const plan = planHall(kind, f.w, f.h, hall);
    if (!plan) continue;
    const hit = Math.min(1, plan.reached / Math.max(1e-9, plan.target));
    const s = hit * 10 + (f.street ? 1 : 0) + (plan.providedSpots >= plan.requiredSpots ? 0.5 : 0) - Math.abs(Math.log(Math.max(1e-9, plan.reached / Math.max(1e-9, plan.target)))) * 2;
    if (!best || s > best.s) best = { f, plan, s };
  }
  if (!best) return { ok: false, plan: null, pieces: [], yards: [], messages: [obstacles.length ? 'This zone is too small for a hall next to the existing buildings.' : 'This zone is too small for automatic generation.'] };
  const { f, plan } = best;
  // Komposition im Baufeld mittig (längs der Straße)
  const usedW = Math.max(...plan.pieces.map((q) => q.x + q.w));
  const dx = Math.max(0, (f.w - usedW) / 2);
  const toZone = (x: number, y: number): V => rotate({ x: f.x0 + dx + x, y: f.y0 + y }, f.angle);
  const quadOf = (q: HallPiece): V[] => [toZone(q.x, q.y), toZone(q.x + q.w, q.y), toZone(q.x + q.w, q.y + q.h), toZone(q.x, q.y + q.h)];
  const pieces = plan.pieces.map((q) => ({ kind: q.kind, quad: quadOf(q) }));
  // Höfe und Umfahrt, die vorn an y = 0 beginnen, laufen bis zur Grundstücksgrenze (Zufahrt von der Straße)
  const P = ensureCCW(poly);
  const yards = plan.pieces
    .filter((q): q is HallPiece & { kind: 'yard' | 'lane' } => q.kind === 'yard' || q.kind === 'lane')
    .map((q) => {
      if (q.y > 1e-6) return { kind: q.kind, polygon: quadOf(q) };
      const reach = f.y0 + 1;
      const ext = { ...q, y: -reach - 50, h: q.h + reach + 50 };
      const clipped = clipPolygon(P, ensureCCW(quadOf(ext)));
      return { kind: q.kind, polygon: clipped.length >= 3 ? clipped : quadOf(q) };
    });
  const messages: string[] = [];
  const L = plan.leads;
  if (kind === 'datacenter') messages.push(`Data center: ${fmt(L.itPower!, 1)} MW IT, ${fmt(L.racks!)} racks, ${plan.floors} storeys, ${plan.gensets} emergency generators.`);
  else if (kind === 'retail') messages.push(`Retail store: ${fmt(L.salesArea!)} m² sales area, ${plan.providedSpots} parking spaces in front.`);
  else if (kind === 'logistics') messages.push(`Logistics: ${fmt(L.hallArea!)} m² hall area, ${L.docks} dock doors, truck yard ${fmt(plan.yardDepth)} m deep.`);
  else messages.push(`Production: ${fmt(L.hallArea!)} m² hall area, yard ${fmt(plan.yardDepth)} m deep.`);
  if (plan.reached < plan.target * 0.95) {
    const u = HALL_TARGET_UNIT[kind];
    messages.push(u === 'MW' ? `Target not reached: ${fmt(plan.reached, 1)} of ${fmt(plan.target, 1)} MW IT fit on the plot.` : `Target not reached: ${fmt(plan.reached)} of ${fmt(plan.target)} m² fit on the plot.`);
  }
  if (plan.providedSpots < plan.requiredSpots) messages.push(`Parking: ${plan.providedSpots} of ${plan.requiredSpots} parking spaces fit on the plot.`);
  return { ok: true, plan, pieces, yards, messages };
}

/**
 * Objekte des Hallenplans in Szenariokoordinaten: Halle (Gebäude der Nutzung, Geschosshöhe aus dem Profil), Aggregate (Technik,
 * 4 m), Höfe und Umfahrt (Straßenfläche), Pkw-Parkplatz mit dem Stellplatzbedarf der Nutzung.
 */
export function hallObjects(kind: HallKind, site: HallSiteResult, toWorld: (p: V) => V, uuid: () => string): PlotraObject[] {
  const plan = site.plan;
  if (!plan) return [];
  const p = useOf(kind)!;
  const out: PlotraObject[] = [];
  const place = (local: V[]) => {
    const w = local.map(toWorld);
    const c = { x: w.reduce((s, q) => s + q.x, 0) / w.length, y: w.reduce((s, q) => s + q.y, 0) / w.length };
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    const center = { x: r3(c.x), y: r3(c.y) };
    return { center, rel: w.map((q) => ({ x: r3(q.x - center.x), y: r3(q.y - center.y) })) };
  };
  const building = (quad: V[], use: string, floors: number, h: number, ratio: number): Building => {
    const { center, rel } = place(ensureCCW(quad));
    return {
      id: uuid(),
      type: 'building',
      footprint: { type: 'polygon', polygon: rel },
      detailing: { type: 'basic', floors: Array.from({ length: floors }, () => ({ height: h, functionId: use })), niaToGfaRatio: ratio },
      transformation: { position: center, rotation: 0 },
      properties: { isLocked: false, isVisible: true },
    } as unknown as Building;
  };
  for (const q of site.pieces) {
    if (q.kind === 'hall') out.push(building(q.quad, kind, plan.floors, p.floorHeight.regular, p.niaToGfa));
    else if (q.kind === 'genset') out.push(building(q.quad, 'technical', 1, 4, 0));
  }
  for (const y of site.yards) {
    const { center, rel } = place(ensureCCW(y.polygon));
    out.push({
      id: uuid(),
      type: 'road',
      footprint: { type: 'polygon', polygon: rel },
      transformation: { position: center, rotation: 0 },
      properties: { isLocked: false, isVisible: true, roadType: 'street', generated: true, name: y.kind === 'lane' ? 'Access lane' : kind === 'logistics' || kind === 'production' ? 'Truck yard' : 'Delivery yard' },
    } as Road);
  }
  let first = true;
  for (const q of site.pieces) {
    if (q.kind !== 'parking') continue;
    const { center, rel } = place(ensureCCW(q.quad));
    out.push({
      id: uuid(),
      type: 'parking',
      footprint: { type: 'polygon', polygon: rel },
      transformation: { position: center, rotation: 0 },
      properties: { isLocked: false, isVisible: true, type: 'ground-parking', name: 'Surface parking', areaPerParkingSpot: 25, ...(first ? { requiredSpots: plan.requiredSpots, usesSpots: plan.requiredSpots } : {}) },
    } as Parking);
    first = false;
  }
  return out;
}
