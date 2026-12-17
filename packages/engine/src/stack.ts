/**
 * Geschossstapel (Dok. 68 §5.1, Stufe 1): Operationen in `building.properties.stack` geben einzelnen Geschossen einen
 * eigenen Umriss – Staffelgeschoss, Rücksprung, Auskragung, Drehung, eigener Umriss. Gespeichert werden nur die
 * Operationen; die Umrisse folgen daraus (und damit jeder Änderung des Grundumrisses).
 *
 * Geschosse zählen ab 0 (= EG) über Gelände. Detaillierte Gebäude werden je Hausabschnitt (Block) gestapelt; Kanten an
 * der Fuge zum Nachbarabschnitt bleiben stehen. Veränderte Geschosse eines detaillierten Gebäudes sind Baukörper ohne Wohnungen –
 * außer Staffelgeschossen mit eigenem Grundriss (Dok. 118, staffel.ts): deren Wohnungen übernimmt adoptFloorplan als Volumen mit
 * `stackPlan`. Bei einem reinen Staffel-Stapel laufen die Treppenkerne der Teilung bis ins Staffelgeschoss durch (Umriss ∪ Kerne).
 *
 * Wird von Web (Darstellung, Kennzahlen) und Server (Kennzahlen, Abstandsflächen) gleich verwendet.
 */
import polygonClipping from 'polygon-clipping';
import { add, centroid, dist, distPointSegment, ensureCCW, mul, norm, offsetPolyline, polygonArea, rotate, signedArea, sub, type V } from './geometry.js';
import { hasMitre, mitreWarp, type Mitre } from './mitre.js';
import { reliefOutline, type Relief } from './relief.js';
import { applyCuts } from './cornerCut.js';
import type { Building, Footprint, MeshData } from './types.js';

export type Compass = 'N' | 'E' | 'S' | 'W';

export type StackOp =
  /** die obersten `floors` Geschosse springen auf den gewählten Seiten um `depth` zurück */
  /** keepCoreSide (Dok. 118 §9): die Fassade, an der der Treppenkern liegt, springt nicht zurück – Staffelgeschoss bleibt planbar */
  /** blocks (Dok. 126): nur diese Hausabschnitte (detaillierte Gebäude); fehlt = alle – der Generator setzt Staffeln je Abschnitt */
  | { type: 'staffel'; floors: number; depth: number; sides?: Compass[]; keepCoreSide?: boolean; blocks?: number[] }
  /** ab Geschoss `fromFloor` springt das Gebäude auf den gewählten Seiten um `depth` zurück */
  | { type: 'ruecksprung'; fromFloor: number; depth: number; sides?: Compass[] }
  /** ab Geschoss `fromFloor` kragt das Gebäude auf den gewählten Seiten um `depth` aus */
  | { type: 'auskragung'; fromFloor: number; depth: number; sides?: Compass[] }
  /** ab Geschoss `fromFloor` dreht jedes Geschoss um `degPerFloor` weiter (um den Schwerpunkt des Grundumrisses) */
  | { type: 'drehung'; degPerFloor: number; fromFloor?: number }
  /** Geschosse `fromFloor`…`toFloor` bekommen einen eigenen Umriss (lokale Koordinaten des Gebäudes); `block`: nur dieser
   *  Hausabschnitt (aufgesetztes Volumen, Dok. 121), sonst alle */
  | { type: 'polygon'; fromFloor: number; toFloor?: number; polygon: V[]; block?: number };

export const COMPASS: Compass[] = ['N', 'E', 'S', 'W'];

/** Teil eines gestapelten Gebäudes: zusammenhängende Geschosse mit gleichem Umriss (lokale Koordinaten) */
export interface StackPart {
  /** Hausabschnitt (detailliert) oder null */
  blockIndex: number | null;
  floorFrom: number;
  floorTo: number;
  z0: number;
  z1: number;
  polygon: V[];
  /** Umriss weicht vom Grundumriss ab */
  modified: boolean;
  /** Höhe je Geschoss dieses Teils */
  floorHeights: number[];
}

export interface StackResult {
  parts: StackPart[];
  /** erstes verändertes Geschoss je Hausabschnitt (Schlüssel −1 für nicht detaillierte Gebäude); fehlt = unverändert */
  firstModified: Map<number, number>;
  warnings: string[];
  /**
   * Reine Drehung (alle Operationen `drehung`, Dok. 68 Stufe 6): jedes Geschoss ist das Regelgeschoss, um `pivot` gedreht. Die
   * Wohnungen bleiben (gedreht) erhalten; der Kern steht senkrecht durch.
   */
  rotation?: { pivot: V; angle: (floor: number) => number };
}

/** Winkel je Geschoss aus den Drehungen (wie floorOutlines) */
function rotationAngle(ops: StackOp[]): (k: number) => number {
  return (k) => ops.reduce((s, op) => (op.type === 'drehung' && k >= (op.fromFloor ?? 1) ? s + (k - (op.fromFloor ?? 1) + 1) * op.degPerFloor : s), 0);
}

/** Zahl im Bereich: unter `lo` ungültig (null), über `hi` gekappt */
const num = (x: unknown, lo: number, hi: number): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= lo ? Math.min(hi, x) : null);
const sidesOf = (s: unknown): Compass[] | undefined => (Array.isArray(s) ? (s.filter((x) => COMPASS.includes(x as Compass)) as Compass[]) : undefined);

/** Operationen aus `properties.stack`, bereinigt (ungültige Einträge entfallen) */
export function stackOps(b: { properties?: unknown }): StackOp[] {
  const raw = (b.properties as { stack?: unknown } | undefined)?.stack;
  if (!Array.isArray(raw)) return [];
  const out: StackOp[] = [];
  for (const o of raw as Record<string, unknown>[]) {
    if (!o || typeof o !== 'object') continue;
    if (o.type === 'staffel') {
      const floors = num(Math.round(Number(o.floors)), 1, 50);
      const depth = num(o.depth, 0.1, 30);
      const blocks = Array.isArray(o.blocks) ? (o.blocks as unknown[]).filter((x): x is number => Number.isInteger(x) && (x as number) >= 0) : null;
      if (floors && depth && (!blocks || blocks.length))
        out.push({ type: 'staffel', floors: Math.round(floors), depth, sides: sidesOf(o.sides), ...(o.keepCoreSide === true ? { keepCoreSide: true } : {}), ...(blocks ? { blocks } : {}) });
    } else if (o.type === 'ruecksprung' || o.type === 'auskragung') {
      const fromFloor = num(Math.round(Number(o.fromFloor)), 1, 200);
      const depth = num(o.depth, 0.1, 30);
      if (fromFloor && depth) out.push({ type: o.type, fromFloor: Math.round(fromFloor), depth, sides: sidesOf(o.sides) });
    } else if (o.type === 'drehung') {
      const deg = typeof o.degPerFloor === 'number' && Number.isFinite(o.degPerFloor) ? Math.max(-45, Math.min(45, o.degPerFloor)) : null;
      if (deg) out.push({ type: 'drehung', degPerFloor: deg, fromFloor: Math.round(num(o.fromFloor, 0, 200) ?? 1) });
    } else if (o.type === 'polygon' && Array.isArray(o.polygon)) {
      const poly = (o.polygon as V[]).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => ({ x: p.x, y: p.y }));
      const fromFloor = num(o.fromFloor, 0, 200);
      if (poly.length >= 3 && polygonArea(poly) >= 4 && fromFloor !== null) {
        const toFloor = num(o.toFloor, fromFloor, 200);
        const block = num(o.block, 0, 500);
        out.push({ type: 'polygon', fromFloor: Math.round(fromFloor), ...(toFloor !== null ? { toFloor: Math.round(toFloor) } : {}), polygon: poly, ...(block !== null ? { block: Math.round(block) } : {}) });
      }
    }
  }
  return out;
}

export const hasStack = (b: { properties?: unknown }): boolean => stackOps(b).length > 0;

/** Operationen, die für Hausabschnitt `bi` gelten (Dok. 126: Staffel mit `blocks` nur für diese Abschnitte) */
export const opsForBlock = (ops: readonly StackOp[], bi: number): StackOp[] => ops.filter((o) => o.type !== 'staffel' || !o.blocks || o.blocks.includes(bi));

/** Umriss eines Footprints in lokalen Koordinaten (wie web `footprintPolygon`) */
export function footprintOutline(fp: Footprint): V[] {
  if (fp.type === 'polygon') return fp.polygon.map((p) => ({ ...p }));
  const n = Math.max(0, fp.points.length - 1);
  const w: number | number[] = fp.widths?.length ? Array.from({ length: n }, (_, i) => (fp.widths![i] && fp.widths![i] > 0 ? fp.widths![i] : fp.width)) : fp.width;
  const f = (k: number) => (typeof w === 'number' ? w * k : w.map((x) => x * k));
  const al = fp.alignment ?? 'center';
  const [l, r] = al === 'center' ? [f(0.5), f(-0.5)] : al === 'left' ? [0, f(-1)] : [f(1), 0];
  const L = offsetPolyline(fp.points, l);
  const R = offsetPolyline(fp.points, r);
  const P = [...L, ...R.reverse()];
  return fp.cuts?.length ? applyCuts(P, fp) : P;
}

/** Himmelsrichtung der Außennormalen einer Kante a→b eines CCW-Polygons (Welt: +y = Nord, `rot` = Drehung des Objekts) */
export function edgeCompass(a: V, b: V, rot: number): Compass {
  const d = norm(sub(b, a));
  const n = rotate({ x: d.y, y: -d.x }, rot);
  const ang = (Math.atan2(n.y, n.x) * 180) / Math.PI; // 0 = Ost, 90 = Nord
  if (ang >= 45 && ang < 135) return 'N';
  if (ang >= -45 && ang < 45) return 'E';
  if (ang >= -135 && ang < -45) return 'S';
  return 'W';
}

/**
 * Versatz je Kante (positiv = nach innen) mit Gehrung; Kanten mit Versatz 0 bleiben stehen. Gibt null zurück, wenn eine
 * Kante kollabiert oder sich umdreht.
 */
export function offsetEdges(polyIn: V[], depthOf: (i: number, a: V, b: V) => number): V[] | null {
  const P = ensureCCW(polyIn);
  const n = P.length;
  if (n < 3) return null;
  const lines = P.map((a, i) => {
    const b = P[(i + 1) % n];
    const d = norm(sub(b, a));
    const inward = { x: -d.y, y: d.x };
    const depth = depthOf(i, a, b);
    return { p: add(a, mul(inward, depth)), d, inward, depth };
  });
  const pts: V[] = [];
  for (let i = 0; i < n; i++) {
    const A = lines[(i - 1 + n) % n];
    const B = lines[i];
    const den = A.d.x * B.d.y - A.d.y * B.d.x;
    if (Math.abs(den) < 0.05) {
      // (fast) gleichgerichtete Kanten: Stufe statt fernem Schnittpunkt
      const ea = add(P[i], mul(A.inward, A.depth));
      const sb = add(P[i], mul(B.inward, B.depth));
      pts.push(ea);
      if (dist(ea, sb) > 1e-6) pts.push(sb);
      continue;
    }
    const w = sub(B.p, A.p);
    const t = (w.x * B.d.y - w.y * B.d.x) / den;
    pts.push(add(A.p, mul(A.d, t)));
  }
  // Prüfung: jede Kante behält ihre Richtung (keine Umkehr), Fläche positiv
  const out = cleanRing(pts);
  if (out.length < 3 || signedArea(out) <= 1 || selfIntersects(out)) return null;
  return out;
}

function cleanRing(pts: V[]): V[] {
  const out: V[] = [];
  for (const p of pts) if (!out.length || dist(out[out.length - 1], p) > 1e-4) out.push(p);
  if (out.length > 1 && dist(out[0], out[out.length - 1]) <= 1e-4) out.pop();
  // kollineare Punkte entfernen
  let changed = true;
  while (changed && out.length > 3) {
    changed = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i - 1 + out.length) % out.length];
      const b = out[i];
      const c = out[(i + 1) % out.length];
      if (distPointSegment(b, a, c) < 1e-3) {
        out.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
}

function segX(a: V, b: V, c: V, d: V): boolean {
  const o = (p: V, q: V, r: V) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(a, b, c);
  const d2 = o(a, b, d);
  const d3 = o(c, d, a);
  const d4 = o(c, d, b);
  return d1 * d2 < -1e-9 && d3 * d4 < -1e-9;
}

function selfIntersects(P: V[]): boolean {
  const n = P.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segX(P[i], P[(i + 1) % n], P[j], P[(j + 1) % n])) return true;
    }
  return false;
}

/**
 * Umrisse je Geschoss aus Grundumriss und Operationen. `fixed(i)` hält Kante i des Grundumrisses fest (Fuge zum
 * Nachbarabschnitt). Operationen wirken in ihrer Reihenfolge nacheinander.
 */
export function floorOutlines(baseIn: V[], nFloors: number, ops: StackOp[], rot: number, fixed: (a: V, b: V) => boolean = () => false, pivotIn?: V): { polygons: V[][]; warnings: string[] } {
  const base = ensureCCW(baseIn);
  // Drehpunkt: Schwerpunkt des ganzen Gebäudes (mehrere Abschnitte drehen gemeinsam, die Fugen bleiben deckungsgleich)
  const pivot = pivotIn ?? centroid(base);
  const warnings: string[] = [];
  const polygons: V[][] = [];
  for (let k = 0; k < nFloors; k++) {
    let poly = base;
    for (const op of ops) {
      let next: V[] | null = poly;
      if (op.type === 'staffel' || op.type === 'ruecksprung' || op.type === 'auskragung') {
        const on = op.type === 'staffel' ? k >= nFloors - op.floors && k > 0 : k >= op.fromFloor;
        if (!on) continue;
        const sign = op.type === 'auskragung' ? -1 : 1;
        const sides = op.sides?.length ? op.sides : COMPASS;
        const depthOf = (_i: number, a: V, b: V) => (fixed(a, b) || !sides.includes(edgeCompass(a, b, rot)) ? 0 : sign * op.depth);
        // keine Kante bewegt sich (alle fest oder abgewählt): der Umriss bleibt Punkt für Punkt der alte (kein „verändertes“ Geschoss)
        if (poly.every((a, i) => depthOf(i, a, poly[(i + 1) % poly.length]!) === 0)) continue;
        next = offsetEdges(poly, depthOf);
        if (!next) warnings.push(`${op.type}: Umriss von Geschoss ${k} lässt sich nicht um ${op.depth} m versetzen`);
      } else if (op.type === 'drehung') {
        const from = op.fromFloor ?? 1;
        if (k < from) continue;
        const deg = (k - from + 1) * op.degPerFloor;
        next = poly.map((p) => rotate(p, deg, pivot));
      } else if (op.type === 'polygon') {
        if (k < op.fromFloor || k > (op.toFloor ?? Number.POSITIVE_INFINITY)) continue;
        next = ensureCCW(op.polygon);
      }
      if (next) poly = next;
    }
    polygons.push(poly);
  }
  return { polygons, warnings: [...new Set(warnings)] };
}

/** nur Staffelgeschosse im Stapel (Dok. 118): die Kerne laufen durch */
export const staffelOnly = (ops: readonly StackOp[]): boolean => ops.length > 0 && ops.every((o) => o.type === 'staffel');

/**
 * Staffelumriss vereinigt mit den Treppenkernen der Teilung (Dok. 118): Treppe und Aufzug reichen bis ins Staffelgeschoss, auch wo es
 * an der Kernseite zurückspringt. Ohne Kerne oder bei mehrteiligem Ergebnis bleibt der Umriss.
 */
export function withCores(poly: V[], cores: readonly (readonly V[])[]): V[] {
  const cs = cores.filter((c) => c.length >= 3);
  if (!cs.length) return poly;
  const ring = (r: readonly V[]): [number, number][] => ensureCCW([...r]).map((p) => [Math.round(p.x * 1e4) / 1e4, Math.round(p.y * 1e4) / 1e4]);
  try {
    const u = polygonClipping.union([ring(poly)], ...cs.map((c) => [ring(c)]));
    if (u.length !== 1) return poly;
    const outer = u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y }));
    const clean = cleanRing(outer);
    return clean.length >= 3 ? ensureCCW(clean) : poly;
  } catch {
    return poly;
  }
}

const samePoly = (a: V[], b: V[]): boolean => a.length === b.length && a.every((p, i) => dist(p, b[i]) < 1e-3);

function groupParts(polys: V[][], heights: number[], z0: number, base: V[], blockIndex: number | null): StackPart[] {
  const parts: StackPart[] = [];
  let z = z0;
  for (let k = 0; k < polys.length; k++) {
    const h = heights[k];
    const last = parts[parts.length - 1];
    if (last && samePoly(last.polygon, polys[k])) {
      last.floorTo = k;
      last.z1 = z + h;
      last.floorHeights.push(h);
    } else parts.push({ blockIndex, floorFrom: k, floorTo: k, z0: z, z1: z + h, polygon: polys[k], modified: !samePoly(polys[k], ensureCCW(base)), floorHeights: [h] });
    z += h;
  }
  return parts;
}

/** Hausabschnitt als Polygon (Mittellinie ± halbe Tiefe je Segment) */
export function blockOutline(bl: { centerline: V[]; widths?: number[]; mitre?: Mitre; relief?: Relief[] }, width: number): V[] {
  const half = bl.widths?.length ? bl.widths.map((w) => w / 2) : width / 2;
  const neg = typeof half === 'number' ? -half : half.map((x) => -x);
  // plastische Fassade (Dok. 68 §5.4): Umriss mit Vor- und Rücksprüngen
  const out =
    bl.relief?.length && bl.centerline.length === 2
      ? reliefOutline(bl.centerline[0]!, bl.centerline[1]!, bl.widths?.[0] ?? width, bl.relief)
      : [...offsetPolyline(bl.centerline, half), ...offsetPolyline(bl.centerline, neg).reverse()];
  // Gelenk (Dok. 68 §5.2): Enden auf der Winkelhalbierenden
  if (hasMitre(bl.mitre) && bl.centerline.length === 2) return out.map(mitreWarp(bl.centerline[0], bl.centerline[1], bl.mitre));
  return out;
}

/**
 * Dok. 118 §9: Kanten des Umrisses, die je Treppenkern am nächsten liegen (die Kernseite). Bei keepCoreSide springen sie im
 * Staffelgeschoss nicht zurück – der Kern bleibt an der Fassade, daneben bleibt Raumtiefe für Wohnungen.
 */
export function coreSideEdges(poly: readonly V[], cores: readonly (readonly V[])[], skip: (a: V, b: V) => boolean = () => false): (a: V, b: V) => boolean {
  const keep: [V, V][] = [];
  for (const c of cores) {
    if (!c.length) continue;
    const cc = { x: c.reduce((s, p) => s + p.x, 0) / c.length, y: c.reduce((s, p) => s + p.y, 0) / c.length };
    let best = -1;
    let bd = Infinity;
    poly.forEach((a, i) => {
      const d0 = distPointSegment(cc, a, poly[(i + 1) % poly.length]!);
      if (d0 < bd - 1e-6 && !skip(a, poly[(i + 1) % poly.length]!)) { bd = d0; best = i; }
    });
    if (best >= 0) keep.push([poly[best]!, poly[(best + 1) % poly.length]!]);
    // Eckkern: liegt an zwei Hofkanten – jede Kante, die der Kern auf ≤ 1 m berührt, bleibt stehen
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length]!;
      if (i !== best && Math.min(...c.map((p) => distPointSegment(p, a, b))) <= 1) keep.push([a, b]);
    });
  }
  const near = (p: V, q: V) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
  return (a, b) => keep.some(([p, q]) => (near(a, p) && near(b, q)) || (near(a, q) && near(b, p)));
}

const onBoundary = (p: V, poly: V[], tol = 0.05): boolean => poly.some((a, i) => distPointSegment(p, a, poly[(i + 1) % poly.length]) < tol);

/** kleinste Raumtiefe zwischen innenliegendem Treppenkern und Fassade des Staffelgeschosses (m) */
export const STAFFEL_MIN_ROOM_DEPTH = 4.5;
/** Endwohnung zwischen Kern und Giebel: unter dieser Breite (Achsmaß, m) bleibt der Giebel bündig – 4,5 m Raum plus Wände; bei
 *  4,51 m fand der Generator am kurzen Laubengang (16 m) nichts */
export const STAFFEL_MIN_END_WIDTH = 5;
/** schmalster Streifen neben dem Eckkern (Achsmaß, m), mit dem die Ecke im Staffelgeschoss noch Wohnungen trägt */
export const STAFFEL_MIN_CORNER_STRIP = 3.75;

/** Angaben der Teilung, die die bündigen Kanten bestimmen (Kerne, Kerne des Nachbarn, Knotenmodul) */
export type StaffelTeilung = { cores?: readonly { rect: readonly V[] }[]; externalCores?: readonly { rect: readonly V[] }[]; knot?: unknown };

/** Teilung, nach der das Staffelgeschoss rechnet: die erste Stufe der Kette (`alt`), die Kern oder Felder trägt. Kurze Laubengänge
 *  (LG2_a, 16 m) haben eine leere erste Stufe; das Regelgeschoss plant dort ebenfalls nach `alt`. */
export function staffelBaseTeilung<T extends { cores?: readonly unknown[]; fields?: readonly unknown[]; externalCores?: readonly unknown[]; alt?: unknown }>(t: T | undefined): T | undefined {
  let cur = t;
  while (cur && !cur.cores?.length && !cur.fields?.length && !cur.externalCores?.length && cur.alt) cur = cur.alt as T;
  return cur;
}

/**
 * Nutzerregel 13.12.2026: „rundum die Staffelung funktioniert mit den Kernen außen überhaupt nicht. Also sollten Treppenkerne an der
 * Fassade immer bündig bleiben.“ Steht ein Kern (eigener oder des Nachbarn im Keil) an einer Außenkante – höchstens 1 m davon, der
 * Laubengangkern liegt 0,5 m hinter der Galeriekante –, gilt „Treppenhausseite bündig“ auch ohne den Schalter. Frei stehende Kerne
 * (Punkthaus) bleiben bei der Wahl.
 */
export function staffelCoreAtFacade(polyIn: readonly V[], t: StaffelTeilung | undefined, party: (a: V, b: V) => boolean = () => false): boolean {
  const cores = [...(t?.cores ?? []), ...(t?.externalCores ?? [])].map((c) => c.rect).filter((c) => c.length >= 3);
  const n = polyIn.length;
  return cores.some((c) => polyIn.some((a, i) => {
    const b = polyIn[(i + 1) % n]!;
    return !party(a, b) && Math.min(...c.map((p) => distPointSegment(p, a, b))) <= 1;
  }));
}

/** Staffel-Schritt, nach dem die bündigen Kanten gerechnet werden: mit „Treppenhausseite bündig“, wenn gewählt oder ein Kern an der
 *  Fassade steht (staffelCoreAtFacade), sonst null */
export function staffelKeepOp(op: Extract<StackOp, { type: 'staffel' }>, poly: readonly V[], t: StaffelTeilung | undefined, party: (a: V, b: V) => boolean = () => false): Extract<StackOp, { type: 'staffel' }> | null {
  if (op.keepCoreSide) return op;
  return staffelCoreAtFacade(poly, t, party) ? { ...op, keepCoreSide: true } : null;
}

/**
 * Kanten, die bei „Treppenhausseite bündig“ (keepCoreSide) im Staffelgeschoss stehen bleiben – dieselbe Regel für 3D, Kennzahlen und
 * Grundriss. Regelfall: die Kernseite (coreSideEdges). Mittelkern (Punkthaus): Der Kern steht ringsum innen, und nach dem Rücksprung
 * bliebe auf keiner Seite STAFFEL_MIN_ROOM_DEPTH. Dann springen nur zwei gegenüberliegende Seiten zurück – die mit der Südseite –, die
 * beiden anderen bleiben bündig (Prüfung 12.12.2026: gegenüberliegende Seiten ergeben Grundrisse, benachbarte nicht).
 */
export function staffelKeptEdges(polyIn: readonly V[], t: StaffelTeilung | undefined, op: Extract<StackOp, { type: 'staffel' }>, rot: number, party: (a: V, b: V) => boolean = () => false): (a: V, b: V) => boolean {
  const poly = ensureCCW([...polyIn]);
  // Knotenmodul „Kern im Keil“ (Dok. 70): Keil und Fugenwohnung A (mit Fuß unter dem Treppenhaus) bleiben in voller Höhe – die
  // Eckwohnung wäre zurückgesetzt nur 3,7 m tief (Prüfung 12.12.2026), ihr Regelgrundriss gilt weiter (Eckbetonung)
  if (t?.knot) return () => true;
  const own = (t?.cores ?? []).map((c) => c.rect);
  // Fugenabschnitt ohne eigenen Kern: die Seite des Treppenhauses im Keil (Hofseite) bleibt bündig
  if (!own.length && t?.externalCores?.length) return coreSideEdges(poly, t.externalCores.map((c) => c.rect), party);
  const cores = own;
  const cs = cores.filter((c) => c.length >= 3);
  // Eckabschnitt (Winkel um den Eckkern): bliebe neben dem Kern weniger als STAFFEL_MIN_CORNER_STRIP, steht die Ecke in voller Höhe
  // (Eckbetonung) – bis 2,5 m Rücksprung plant der Generator die Ecke, ab 2,75 m nicht mehr (Messung 12.12.2026, Tiefe 13 m)
  if (poly.length > 4 && cs.length === 1) {
    const sides = op.sides?.length ? op.sides : COMPASS;
    const n = poly.length;
    const raws = poly.map((a, i) => Math.min(...cs[0]!.map((p) => distPointSegment(p, a, poly[(i + 1) % n]!))));
    const back = (i: number) => !party(poly[i]!, poly[(i + 1) % n]!) && sides.includes(edgeCompass(poly[i]!, poly[(i + 1) % n]!, rot));
    // Giebel des Eckabschnitts (Gebäudeende): grenzt an die Hofkante, an der der Kern steht
    const isGable = (i: number) => raws[(i + 1) % n]! < 0.6 || raws[(i + n - 1) % n]! < 0.6;
    if (poly.some((_, i) => back(i) && !isGable(i) && raws[i]! > 0.3 && raws[i]! - op.depth < STAFFEL_MIN_CORNER_STRIP - 1e-6)) return () => true;
    // nur der Giebel zu nah am Kern: er allein bleibt bündig (wie am geraden Riegel), die Längsseiten springen zurück
    const gables = poly.map((_, i) => i).filter((i) => back(i) && isGable(i) && raws[i]! > 0.3 && raws[i]! - op.depth < STAFFEL_MIN_END_WIDTH - 1e-6);
    if (gables.length) {
      const side = coreSideEdges(poly, cores);
      const near = (p: V, q: V) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
      return (a, b) => side(a, b) || gables.some((g) => (near(a, poly[g]!) && near(b, poly[(g + 1) % n]!)) || (near(a, poly[(g + 1) % n]!) && near(b, poly[g]!)));
    }
  }
  if (poly.length === 4 && cs.length === 1) {
    const sides = op.sides?.length ? op.sides : COMPASS;
    const edges = poly.map((a, i) => {
      const b = poly[(i + 1) % 4]!;
      const raw = Math.min(...cs[0]!.map((p) => distPointSegment(p, a, b)));
      const back = !party(a, b) && sides.includes(edgeCompass(a, b, rot));
      const d = norm(sub(b, a));
      // Außennormale in Weltkoordinaten: je kleiner y, desto südlicher
      return { a, b, raw, back, south: -rotate({ x: d.y, y: -d.x }, rot).y };
    });
    // frei stehend heißt: mehr als 1 m von jeder Kante (der Laubengangkern liegt 0,5 m hinter der Galeriekante und steht an der Fassade)
    const ring = edges.every((e) => e.raw > 1 && e.raw - (e.back ? op.depth : 0) < STAFFEL_MIN_ROOM_DEPTH);
    if (ring) {
      // Paare gegenüberliegender Kanten, die bündig genug Raumtiefe lassen; bündig bleibt das Paar ohne die Südseite
      const pairs = [[0, 2], [1, 3]].filter((pr) => pr.every((i) => edges[i]!.raw >= STAFFEL_MIN_ROOM_DEPTH) && pr.some((i) => edges[i]!.back));
      const best = pairs.sort((x, y) => Math.max(...x.map((i) => edges[i]!.south)) - Math.max(...y.map((i) => edges[i]!.south)))[0];
      if (best) {
        const keep = best.map((i) => [edges[i]!.a, edges[i]!.b] as [V, V]);
        const near = (p: V, q: V) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
        return (a, b) => keep.some(([p, q]) => (near(a, p) && near(b, q)) || (near(a, q) && near(b, p)));
      }
      // kein solches Paar (kurzer Endabschnitt mit Querkern an der Hofseite): zur Kernseite bleibt die Seite mit der größten Raumtiefe
      // bündig – daneben passt wieder eine Wohnung
      const wide = edges.filter((e) => e.back && e.raw >= STAFFEL_MIN_ROOM_DEPTH).sort((x, y) => y.raw - x.raw)[0];
      if (wide) {
        const side = coreSideEdges(poly, cores);
        const near = (p: V, q: V) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
        return (a, b) => side(a, b) || (near(a, wide.a) && near(b, wide.b)) || (near(a, wide.b) && near(b, wide.a));
      }
    } else {
      // Kern nah am Giebel (kurzer Riegel, Laubengang mit Endkern): Springt der Giebel zurück, wird die Endwohnung neben dem Kern
      // schmaler als STAFFEL_MIN_ROOM_DEPTH – dann bleibt er bündig (Prüfung 12.12.2026: 3,2 m neben dem Kern planen nicht)
      const cc = { x: cs[0]!.reduce((a, p) => a + p.x, 0) / cs[0]!.length, y: cs[0]!.reduce((a, p) => a + p.y, 0) / cs[0]!.length };
      let best = 0;
      edges.forEach((e, i) => { if (distPointSegment(cc, e.a, e.b) < distPointSegment(cc, edges[best]!.a, edges[best]!.b) - 1e-6) best = i; });
      const gables = [(best + 1) % 4, (best + 3) % 4].map((i) => edges[i]!).filter((e) => e.back && e.raw > 0.3 && e.raw - op.depth < STAFFEL_MIN_END_WIDTH);
      if (gables.length) {
        const side = coreSideEdges(poly, cores);
        const near = (p: V, q: V) => Math.abs(p.x - q.x) < 1e-6 && Math.abs(p.y - q.y) < 1e-6;
        return (a, b) => side(a, b) || gables.some((g) => (near(a, g.a) && near(b, g.b)) || (near(a, g.b) && near(b, g.a)));
      }
    }
  }
  return coreSideEdges(poly, cores);
}

/**
 * Dok. 126: Seiten (Himmelsrichtung), auf denen Abschnitt `bi` im Staffelgeschoss bündig bleibt – Kernseite an der Fassade, Giebel
 * zu nah am Kern, Knotenmodul; dieselbe Regel wie stackParts. Der Generator setzt dort keine Staffel, sie würde nichts bewirken.
 */
export function staffelFixedSides(b: Pick<Building, 'footprint' | 'detailing' | 'transformation'>, bi: number, depth: number): Compass[] {
  const d = b.detailing;
  if (d.type !== 'detailed' || !d.blocks[bi]) return [];
  const rot = b.transformation?.rotation ?? 0;
  const width = b.footprint.type === 'polyline' ? b.footprint.width : 13;
  const outlines = d.blocks.map((bl) => blockOutline(bl, width));
  const others = outlines.filter((_, j) => j !== bi);
  const party = (a: V, c: V) => others.some((o) => onBoundary(mul(add(a, c), 0.5), o));
  const t = staffelBaseTeilung(d.blocks[bi]!.teilung);
  const poly = ensureCCW(outlines[bi]!);
  const op: Extract<StackOp, { type: 'staffel' }> = { type: 'staffel', floors: 1, depth };
  const keepOp = staffelKeepOp(op, poly, t, party);
  const keep = keepOp ? staffelKeptEdges(poly, t, keepOp, rot, party) : (t as StaffelTeilung | undefined)?.knot ? () => true : null;
  if (!keep) return [];
  const out = new Set<Compass>();
  poly.forEach((a, i) => {
    const c = poly[(i + 1) % poly.length]!;
    if (!party(a, c) && keep(a, c) && dist(a, c) > 0.5) out.add(edgeCompass(a, c, rot));
  });
  return [...out];
}

/**
 * Gestapelte Teile eines Gebäudes, oder null ohne Stapel. Basic: Höhen je Geschoss; Volume: Geschosse zu je 3 m
 * (Rest im obersten); detailliert: je Hausabschnitt mit EG-Höhe, Regelhöhe und Höhenversatz.
 */
export function stackParts(b: Pick<Building, 'footprint' | 'detailing' | 'properties' | 'transformation'>): StackResult | null {
  const allOps = stackOps(b);
  const ops = allOps.filter((o) => o.type !== 'staffel' || !o.blocks);
  if (!allOps.length) return null;
  const rot = b.transformation?.rotation ?? 0;
  const d = b.detailing;
  const warnings: string[] = [];
  const firstModified = new Map<number, number>();
  const parts: StackPart[] = [];
  const note = (bi: number, ps: StackPart[]) => {
    const m = ps.find((p) => p.modified);
    if (m) firstModified.set(bi, m.floorFrom);
  };
  if (d.type === 'detailed' && d.blocks.length) {
    const width = b.footprint.type === 'polyline' ? b.footprint.width : 13;
    const outlines = d.blocks.map((bl) => blockOutline(bl, width));
    const areaSum = outlines.reduce((s, o) => s + polygonArea(o), 0) || 1;
    const pivot = outlines.reduce((acc, o) => add(acc, mul(centroid(o), polygonArea(o) / areaSum)), { x: 0, y: 0 });
    // Büro, Hotel, Wohnheim (Skelett ohne Wohnungsteilung): die Kerne stehen als Treppenhaus-Körper im Modell – ein Kern an der Fassade
    // hält die Kernseite im Staffelgeschoss bündig wie im Wohnungsbau (Nutzer 17.12.2026: „der Kern auch im Staffelgeschoss funktioniert“)
    const skelCores = (bi: number): StaffelTeilung | undefined => {
      const rects: V[][] = [];
      let f0 = Number.POSITIVE_INFINITY;
      for (const m of d.meshDatas ?? []) { const q = m.properties as { type?: string; blockIndex?: number; floorIndex?: number }; if (q.type === 'staircase' && q.blockIndex === bi) f0 = Math.min(f0, q.floorIndex ?? 0); }
      for (const m of d.meshDatas ?? []) {
        const q = m.properties as { type?: string; blockIndex?: number; floorIndex?: number };
        if (q.type !== 'staircase' || q.blockIndex !== bi || (q.floorIndex ?? 0) !== f0) continue;
        rects.push(...meshFootprints(m.mesh.positions));
      }
      return rects.length ? { cores: rects.map((rect) => ({ rect })) } : undefined;
    };
    d.blocks.forEach((bl, bi) => {
      const heights = Array.from({ length: bl.numberOfFloors }, (_, f) => (f === 0 ? bl.firstFloorHeight : bl.floorHeight));
      const ops = opsForBlock(allOps, bi);
      const others = outlines.filter((_, j) => j !== bi);
      const party = (a: V, c: V) => others.some((o) => onBoundary(mul(add(a, c), 0.5), o));
      const tB = staffelBaseTeilung(bl.teilung) ?? (bl.teilung ? undefined : skelCores(bi));
      const stOp = ops.find((o): o is Extract<StackOp, { type: 'staffel' }> => o.type === 'staffel');
      const keepOp = stOp ? staffelKeepOp(stOp, outlines[bi], tB, party) : null;
      // Knotenmodul „Kern im Keil“: bleibt auch ohne „Treppenhausseite bündig“ in voller Höhe – zurückgesetzt ist die Eckwohnung nicht planbar
      const knot = !!(tB as StaffelTeilung | undefined)?.knot && ops.some((o) => o.type === 'staffel');
      const keepCore = keepOp ? staffelKeptEdges(outlines[bi], tB, keepOp, rot, party) : knot ? () => true : null;
      const fixed = keepCore ? (a: V, c: V) => party(a, c) || keepCore(a, c) : party;
      // Umrisse mit Abschnittsbezug (aufgesetzte Volumen) nur in ihrem Abschnitt
      const opsBi = ops.filter((o) => o.type !== 'polygon' || o.block === undefined || o.block === bi);
      const r = floorOutlines(outlines[bi], heights.length, opsBi, rot, fixed, pivot);
      warnings.push(...r.warnings);
      // reiner Staffel-Stapel: veränderte Geschosse ∪ Kerne der Teilung (Treppe läuft durch, Dok. 118)
      const cores = staffelOnly(ops) ? (tB?.cores ?? []).map((c) => c.rect) : [];
      if (cores.length) {
        const base = ensureCCW(outlines[bi]);
        r.polygons = r.polygons.map((p) => (samePoly(p, base) ? p : withCores(p, cores)));
      }
      const ps = groupParts(r.polygons, heights, bl.zOffset ?? 0, outlines[bi], bi);
      note(bi, ps);
      parts.push(...ps);
    });
    if (allOps.every((o) => o.type === 'drehung')) return { parts, firstModified, warnings: [...new Set(warnings)], rotation: { pivot, angle: rotationAngle(allOps) } };
  } else {
    // ohne Abschnitte: Staffeln mit `blocks` gelten nicht
    if (!ops.length) return null;
    const base = footprintOutline(b.footprint);
    if (base.length < 3) return null;
    let heights: number[];
    if (d.type === 'basic') heights = d.floors.map((f) => f.height);
    else if (d.type === 'volume') {
      const n = Math.max(1, Math.round(d.height / 3));
      heights = Array.from({ length: n }, (_, i) => (i < n - 1 ? 3 : Math.max(0.5, d.height - 3 * (n - 1))));
    } else return null;
    const r = floorOutlines(base, heights.length, ops, rot);
    warnings.push(...r.warnings);
    const ps = groupParts(r.polygons, heights, 0, base, null);
    note(-1, ps);
    parts.push(...ps);
    if (ops.every((o) => o.type === 'drehung')) return { parts, firstModified, warnings: [...new Set(warnings)], rotation: { pivot: centroid(ensureCCW(base)), angle: rotationAngle(ops) } };
  }
  return { parts, firstModified, warnings: [...new Set(warnings)] };
}

const perimeter = (p: V[]): number => p.reduce((s, a, i) => s + dist(a, p[(i + 1) % p.length]), 0);

/** Kennzahlen der veränderten Geschosse: Fläche je Geschoss, Umfang × Höhe */
export function modifiedTotals(parts: StackPart[], outerWall: number): { gfa: number; gia: number; facade: number } {
  let gfa = 0;
  let gia = 0;
  let facade = 0;
  for (const p of parts) {
    if (!p.modified) continue;
    const A = polygonArea(p.polygon);
    const P = perimeter(p.polygon);
    const n = p.floorHeights.length;
    gfa += A * n;
    gia += Math.max(0, A - outerWall * P) * n;
    facade += P * (p.z1 - p.z0);
  }
  return { gfa, gia, facade };
}

/**
 * Kennzahlen eines gestapelten Baukörpers (basic/volume): alle Geschosse aus ihren Umrissen. null ohne Stapel bzw. für
 * detaillierte Gebäude.
 */
export function stackedSimpleTotals(b: Pick<Building, 'footprint' | 'detailing' | 'properties' | 'transformation'>, outerWall: number): { gfa: number; gia: number; facade: number; footprint: number; floors: number } | null {
  if (b.detailing.type === 'detailed') return null;
  const s = stackParts(b);
  if (!s) return null;
  let gfa = 0;
  let gia = 0;
  let facade = 0;
  let floors = 0;
  for (const p of s.parts) {
    const A = polygonArea(p.polygon);
    const P = perimeter(p.polygon);
    const n = p.floorHeights.length;
    gfa += A * n;
    gia += Math.max(0, A - outerWall * P) * n;
    facade += P * (p.z1 - p.z0);
    floors += n;
  }
  const fp0 = s.parts.find((p) => p.floorFrom === 0);
  return { gfa, gia, facade, footprint: fp0 ? polygonArea(fp0.polygon) : 0, floors };
}

/**
 * Meshes eines detaillierten Gebäudes für die Kennzahlen bei Stapel: Wohnungs-, NIA-, GFA-, GIA- und Laubengangmeshes
 * veränderter Geschosse entfallen; das Blockvolumen eines veränderten Abschnitts zählt nur noch die unveränderten
 * Geschosse (anteilig), die veränderten kommen als Baukörper aus ihren Umrissen hinzu (NIA mit `niaRatio`).
 */
export function stackAdjustedMeshes(b: Pick<Building, 'footprint' | 'detailing' | 'properties' | 'transformation'>, meshes: MeshData[], outerWall = 0.5, niaRatio = 0.79): MeshData[] {
  if (b.detailing.type !== 'detailed') return meshes;
  const s = stackParts(b);
  // reine Drehung: Flächen und Wohnungen bleiben (gedrehte Kopien des Regelgeschosses)
  if (!s || !s.firstModified.size || s.rotation) return meshes;
  const blocks = b.detailing.blocks;
  // Staffelgeschoss mit eigenem Grundriss (Dok. 118): Wohnfläche der übernommenen Wohnungen statt der Schätzung aus dem Umriss
  const planNia = new Map<number, number>();
  for (const m of meshes) if (m.properties.stackPlan && m.properties.type === 'apartment') {
    planNia.set(m.properties.blockIndex ?? 0, (planNia.get(m.properties.blockIndex ?? 0) ?? 0) + (m.properties.netInternalArea ?? 0));
    // abgedeckte Abschnitte ohne eigenen Kern: ihre Fläche steckt in den Wohnungen des Nachbarn
    for (const j of m.properties.stackCovers ?? []) if (!planNia.has(j)) planNia.set(j, 0);
  }
  const out: MeshData[] = [];
  for (const m of meshes) {
    const p = m.properties;
    const bi = p.blockIndex ?? 0;
    const fm = s.firstModified.get(bi);
    if (fm === undefined) {
      out.push(m);
      continue;
    }
    const f = p.floorIndex ?? -1;
    if (p.stackPlan) {
      out.push(m);
      continue;
    }
    if (p.type === 'block-volume') {
      const bl = blocks[bi];
      const n = Math.max(1, bl?.numberOfFloors ?? 1);
      const hTot = bl ? bl.firstFloorHeight + Math.max(0, n - 1) * bl.floorHeight : 1;
      const hKeep = bl && fm > 0 ? bl.firstFloorHeight + Math.max(0, fm - 1) * bl.floorHeight : 0;
      const kf = fm / n;
      const kh = hTot > 0 ? hKeep / hTot : kf;
      const mod = modifiedTotals(s.parts.filter((q) => q.blockIndex === bi), outerWall);
      out.push({ ...m, properties: { ...p, grossFloorArea: (p.grossFloorArea ?? 0) * kf + mod.gfa, grossInternalArea: (p.grossInternalArea ?? 0) * kf + mod.gia, facadeArea: (p.facadeArea ?? 0) * kh + mod.facade } });
      const nia = planNia.get(bi) ?? mod.gfa * niaRatio;
      out.push({ mesh: { positions: [], indices: [] }, properties: { ...p, type: 'NIA', grossFloorArea: 0, grossInternalArea: 0, netInternalArea: nia, footprintArea: 0, facadeArea: 0, floorIndex: fm, unitIndex: -1, unitTypeName: null } });
      continue;
    }
    if (f >= fm && (p.type === 'apartment' || p.type === 'commercial' || p.type === 'room' || p.type === 'NIA' || p.type === 'GFA' || p.type === 'GIA' || p.type === 'gallery')) continue;
    out.push(m);
  }
  return out;
}

/**
 * Aufgesetztes Volumen (Dok. 121 §14.4): gezeichneter Umriss auf dem Dach, auf den Dachumriss `roof` zugeschnitten (größtes
 * Stück, gegen den Uhrzeigersinn). null, wenn weniger als 4 m² auf dem Dach liegen.
 */
export function roofVolumeOutline(drawn: readonly V[], roof: readonly V[]): V[] | null {
  if (drawn.length < 3 || roof.length < 3) return null;
  const ring = (r: readonly V[]): [number, number][] => ensureCCW([...r]).map((p) => [p.x, p.y]);
  try {
    const parts = polygonClipping.intersection([ring(drawn)], [ring(roof)]);
    const best = parts
      .map((pg) => pg[0]!.slice(0, -1).map(([x, y]) => ({ x, y })))
      .sort((a, b) => polygonArea(b) - polygonArea(a))[0];
    // Schnittpunkte nahe an Ecken (< 5 cm) zusammenfassen: sonst entstehen Splitterkanten im Umriss
    const clean = best ? best.filter((p, i) => dist(p, best[(i + 1) % best.length]!) >= 0.05) : [];
    return clean.length >= 3 && polygonArea(clean) >= 4 ? ensureCCW(clean) : null;
  } catch {
    return null;
  }
}

/** Grundflächen (Unterseite) der Quader eines Körpers (je 8 Eckpunkte, wie officeRooms.boxQuads) */
function meshFootprints(positions: readonly number[]): V[][] {
  const out: V[][] = [];
  for (let i = 0; i + 24 <= positions.length; i += 24) {
    const pts = Array.from({ length: 8 }, (_, k) => ({ x: positions[i + 3 * k]!, y: positions[i + 3 * k + 1]!, z: positions[i + 3 * k + 2]! }));
    const z0 = Math.min(...pts.map((p) => p.z));
    const bot = pts.filter((p) => p.z < z0 + 1e-3).map((p) => ({ x: p.x, y: p.y }));
    if (bot.length !== 4) continue;
    const c = centroid(bot);
    bot.sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x));
    out.push(bot);
  }
  return out;
}
