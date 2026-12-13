/**
 * Prüfregeln auf dem ausgelieferten Grundriss-DTO (Dok. 53, Etappe E0). Sie messen, was der Nutzer sieht – nach
 * Platzierung und Rückdrehen an schiefen Ecken (placeDTO) –, und lassen sich auf jede Variante anwenden. Noch keine
 * Nutzerregel (kein Befund im Bericht): Messgröße für das Bauteilmodell (E1–E3) und für Tests.
 *
 *  A TUER     Türaufschlag ist ein Kreisbogen um die Angel, Türblatt so lang wie der Radius und senkrecht zur Wand.
 *  B WAND     Jede Wand parallel oder senkrecht zu einer Fassadenrichtung (an schiefen Ecken: einer der beiden
 *             Schenkel), keine Knicke innerhalb einer Wand (Wandstücke derselben Art bzw. Ecken einer gezeichneten
 *             Wandfläche, die um mehr als die Toleranz und weniger als 20° abknicken).
 *  C STREIFEN Kein Streifen schmaler als 1,25 m in einem Raum (reiner Verkehrsraum FLUR: 1,20 m), gemessen als
 *             morphologische Öffnung des Raumpolygons: Teile mit > 0,25 m², die nach Erosion um die halbe Breite und
 *             Dilatation wieder um sie fehlen. Bei Nebenräumen (Bad, WC, Abstell, HWR) zählen nur Fortsätze eines
 *             breiteren Kerns – dass der ganze Raum schmaler ist, regeln die Mindestbreiten.
 *  D RECHTWINKLIG Möbel (Polygone) und Balkone rechtwinklig; Möbel an einer Raumkante, Balkone an einer Fassade
 *             ausgerichtet.
 *  E TRAPEZ   Diele, Flur, Bad, WC, Abstell: alle Innenwinkel 90°/180°/270° ± 1°.
 *  F LOCH     (Koordinator 17.11.2026) Die Wohnung ist lückenlos von Räumen bedeckt: Wohnungspolygon minus Raumpolygone,
 *             Wandstreifen bis 0,16 m je Raumseite (wie die Messung im Zweig kern-ketten), Vorsatzschalen und Schächte;
 *             Reste schmaler als 2 cm (Rundung) entfallen, jedes Stück über 0,05 m² ist ein Verstoß.
 *  G PFEILER  (17.11.2026, Dok. 53 E5) Öffnungen einer Wand im Bauteilmodell überlappen nicht, lassen einen Pfeiler von
 *             mindestens 11,5 cm und liegen innerhalb der Wand. Deckungsgleiche Öffnungen (Freisitztür = Fenstertür) zählen
 *             als eine. Anlass: in der Modellstufe glitten Fenster und Fenstertür an der Außenecke ineinander.
 */
import type { Polygon, Vec2 } from '@/model';
import { clipDifference, clipUnion, offsetPolygon, polygonArea } from '@/geom';
import type { FloorPlanVariantDTO } from './dto';
import { modelToBuilding } from './model';

type P = { x: number; y: number };
export type DtoRuleId = 'TUER' | 'WAND' | 'STREIFEN' | 'RECHTWINKLIG' | 'TRAPEZ' | 'LOCH' | 'PFEILER';
export const DTO_RULES: readonly DtoRuleId[] = ['TUER', 'WAND', 'STREIFEN', 'RECHTWINKLIG', 'TRAPEZ', 'LOCH', 'PFEILER'];
export interface DtoViolation { rule: DtoRuleId; code: string; where: string; detail: string; at?: P }
export interface DtoCheckOptions {
  /** Winkeltoleranz in Grad (Standard 1) */
  angleTolDeg?: number;
  /** Mindestbreite eines Streifens in m (Standard 1,25) */
  stripMinM?: number;
  /** Mindestbreite im reinen Verkehrsraum (FLUR) in m (Standard 1,20) */
  corridorMinM?: number;
  /** Flächenschwelle eines Streifens in m² (Standard 0,25) */
  stripMinAreaM2?: number;
  /** Regel LOCH prüfen (Standard ja) */
  holes?: boolean;
}

const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: P): number => Math.hypot(a.x, a.y);
const dist = (a: P, b: P): number => Math.hypot(a.x - b.x, a.y - b.y);
const deg = (r: number): number => (r * 180) / Math.PI;
/** Richtung einer Strecke in Grad, modulo 180 */
const dirMod180 = (a: P, b: P): number => {
  const d = deg(Math.atan2(b.y - a.y, b.x - a.x));
  return ((d % 180) + 180) % 180;
};
/** kleinster Abstand zweier Richtungen modulo `m` Grad */
const angDiff = (x: number, y: number, m: number): number => {
  const d = (((x - y) % m) + m) % m;
  return Math.min(d, m - d);
};
const centroid = (pts: readonly P[]): P => pts.reduce((s, q) => ({ x: s.x + q.x / pts.length, y: s.y + q.y / pts.length }), { x: 0, y: 0 });
const r2 = (n: number): number => Math.round(n * 100) / 100;
const fmt = (p: P): string => `(${r2(p.x)}, ${r2(p.y)})`;

/** Innenwinkel eines Rings (Grad, 0–360), Ecken an Kanten < minEdge werden übersprungen */
function cornerAngles(ring: readonly P[], minEdge = 0.05): { at: P; deg: number }[] {
  const pts = dedupe(ring);
  const n = pts.length;
  if (n < 3) return [];
  const s = signedArea(pts) >= 0 ? 1 : -1;
  const out: { at: P; deg: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n]!, p = pts[i]!, c = pts[(i + 1) % n]!;
    const u = sub(p, a), v = sub(c, p);
    if (len(u) < minEdge || len(v) < minEdge) continue;
    // Abbiegewinkel (links positiv); Innenwinkel = 180 − Abbiegung (bei CCW)
    const turn = deg(Math.atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y)) * s;
    out.push({ at: p, deg: 180 - turn });
  }
  return out;
}
function signedArea(r: readonly P[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}
function dedupe(r: readonly P[]): P[] {
  const out: P[] = [];
  for (const p of r) if (!out.length || dist(out[out.length - 1]!, p) > 1e-4) out.push(p);
  while (out.length > 1 && dist(out[0]!, out[out.length - 1]!) <= 1e-4) out.pop();
  return out;
}
const isRightAngled = (deg0: number, tol: number): boolean => Math.min(...[90, 180, 270].map((t) => Math.abs(deg0 - t))) <= tol;
/** Möbelsymbole: rechte Winkel oder (gefaste Ecken, z. B. Wanne) 135°/225° */
const isSymbolAngle = (deg0: number, tol: number): boolean => Math.min(...[90, 135, 180, 225, 270].map((t) => Math.abs(deg0 - t))) <= tol;
function inPoly(q: P, poly: readonly P[]): boolean {
  let k = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const A = poly[i]!, C = poly[j]!;
    if (A.y > q.y !== C.y > q.y && q.x < ((C.x - A.x) * (q.y - A.y)) / (C.y - A.y) + A.x) k = !k;
  }
  return k;
}
function distToSeg(p: P, a: P, b: P): number {
  const d = sub(b, a), l2 = d.x * d.x + d.y * d.y;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * d.x + (p.y - a.y) * d.y) / l2)) : 0;
  return dist(p, { x: a.x + d.x * t, y: a.y + d.y * t });
}
/** Kreis durch drei Punkte (null bei kollinearen Punkten) */
function circle3(a: P, m: P, c: P): P | null {
  const D = 2 * (a.x * (m.y - c.y) + m.x * (c.y - a.y) + c.x * (a.y - m.y));
  if (Math.abs(D) < 1e-12) return null;
  const A = a.x ** 2 + a.y ** 2, M = m.x ** 2 + m.y ** 2, C = c.x ** 2 + c.y ** 2;
  return { x: (A * (m.y - c.y) + M * (c.y - a.y) + C * (a.y - m.y)) / D, y: (A * (c.x - m.x) + M * (a.x - c.x) + C * (m.x - a.x)) / D };
}
const edgesOf = (ring: readonly P[]): [P, P][] => ring.map((p, i) => [p, ring[(i + 1) % ring.length]!] as [P, P]);

/** Fassadenrichtungen (Grad modulo 90) aus den Kanten des Umrisses ≥ 1 m */
export function facadeDirections(outline: readonly P[]): number[] {
  const out: number[] = [];
  for (const [a, b] of edgesOf(dedupe(outline))) {
    if (dist(a, b) < 1) continue;
    const d = dirMod180(a, b) % 90;
    if (!out.some((x) => angDiff(x, d, 90) < 0.05)) out.push(d);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- A
function checkDoors(v: FloorPlanVariantDTO, tol: number): DtoViolation[] {
  const out: DtoViolation[] = [];
  const leaves = v.drawing.filter((d) => d.s === 'door' && d.k === 'line' && d.p.length === 2);
  for (const d of v.drawing) {
    if (d.s !== 'doorSwing' || d.p.length < 3) continue;
    const a = d.p[0]!, m = d.p[Math.floor(d.p.length / 2)]!, c = d.p[d.p.length - 1]!;
    const ctr = circle3(a, m, c);
    const at = m;
    if (!ctr) { out.push({ rule: 'TUER', code: 'BOGEN', where: fmt(at), detail: 'Aufschlag gerade', at }); continue; }
    const rs = d.p.map((q) => dist(q, ctr));
    const spread = Math.max(...rs) - Math.min(...rs);
    if (spread > 0.01) { out.push({ rule: 'TUER', code: 'BOGEN', where: fmt(at), detail: `Aufschlag kein Kreisbogen (Radius ${r2(Math.min(...rs))}–${r2(Math.max(...rs))} m)`, at }); continue; }
    // Türblatt: Strecke mit einem Ende an der Angel (Kreismitte) und dem anderen an einem Bogenende
    const leaf = leaves.find((l) => Math.min(dist(l.p[0]!, ctr), dist(l.p[1]!, ctr)) < 0.02);
    if (!leaf) { out.push({ rule: 'TUER', code: 'BLATT', where: fmt(at), detail: 'kein Türblatt an der Angel', at }); continue; }
    const hinge = dist(leaf.p[0]!, ctr) < dist(leaf.p[1]!, ctr) ? leaf.p[0]! : leaf.p[1]!;
    const tip = hinge === leaf.p[0] ? leaf.p[1]! : leaf.p[0]!;
    const r = rs[0]!;
    if (Math.abs(dist(hinge, tip) - r) > 0.01 || Math.min(dist(tip, a), dist(tip, c)) > 0.02) {
      out.push({ rule: 'TUER', code: 'BLATT', where: fmt(at), detail: `Türblatt ${r2(dist(hinge, tip))} m endet nicht am Bogen (r ${r2(r)} m)`, at });
      continue;
    }
    // zugehörige Öffnung: die Tür, deren Laibungsstrecke der Angel am nächsten liegt
    let best: { a: P; b: P } | null = null, bd = Infinity;
    for (const o of v.doors) {
      const dd = distToSeg(hinge, o.a, o.b);
      if (dd < bd) { bd = dd; best = o; }
    }
    if (!best || bd > 0.5) { out.push({ rule: 'TUER', code: 'BLATT', where: fmt(at), detail: 'keine Öffnung zur Angel', at }); continue; }
    const dev = angDiff(dirMod180(hinge, tip), dirMod180(best.a, best.b) + 90, 180);
    if (dev > tol) out.push({ rule: 'TUER', code: 'SENKRECHT', where: fmt(at), detail: `Türblatt ${r2(dev)}° aus der Senkrechten zur Wand`, at });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- B
const WALL_STYLES = new Set(['wallInner', 'wallParty', 'wallCore']);
function checkWalls(v: FloorPlanVariantDTO, tol: number): DtoViolation[] {
  const out: DtoViolation[] = [];
  const dirs = facadeDirections(v.outline);
  const allowed = (a: P, b: P): number => Math.min(...dirs.map((x) => angDiff(dirMod180(a, b) % 90, x, 90)));
  // Koordinaten sind auf mm gerundet: unter 0,2 m Länge wäre die Richtung auf > 0,3° unsicher
  const ws = v.walls.filter((w) => dist(w.a, w.b) >= 0.2 && w.kind !== 'parapet');
  for (const w of ws) {
    const dev = allowed(w.a, w.b);
    if (dev > tol) {
      const at = centroid([w.a, w.b]);
      out.push({ rule: 'WAND', code: 'RICHTUNG', where: fmt(at), detail: `${w.kind}-Wand ${r2(dist(w.a, w.b))} m: ${r2(dev)}° neben jeder Fassadenrichtung`, at });
    }
  }
  // Knick: zwei Wandstücke derselben Art (nicht Außenwand) mit gemeinsamem Endpunkt und 0,5°–20° Richtungsunterschied
  for (let i = 0; i < ws.length; i++) {
    for (let j = i + 1; j < ws.length; j++) {
      const p = ws[i]!, q = ws[j]!;
      if (p.kind !== q.kind || p.kind === 'outer') continue;
      const shared = [p.a, p.b].find((x) => dist(x, q.a) < 0.01 || dist(x, q.b) < 0.01);
      if (!shared) continue;
      const d = angDiff(dirMod180(p.a, p.b), dirMod180(q.a, q.b), 180);
      if (d > tol && d < 20) out.push({ rule: 'WAND', code: 'KNICK', where: fmt(shared), detail: `${p.kind}-Wand knickt um ${r2(d)}°`, at: shared });
    }
  }
  // Zeichnung: Wandflächen der Innen-, Trenn- und Kernwände ohne flache Knicke (Abbiegung über der Toleranz bis 20°)
  for (const d of v.drawing) {
    if (d.k !== 'poly' || !WALL_STYLES.has(d.s)) continue;
    for (const c of cornerAngles(d.p, 0.15)) {
      const bend = Math.abs(180 - c.deg);
      if (bend > tol && bend < 20) out.push({ rule: 'WAND', code: 'KNICK', where: fmt(c.at), detail: `${d.s} knickt in der Zeichnung um ${r2(bend)}°`, at: c.at });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- C
const SERVICE = new Set(['BAD', 'WC', 'ABSTELL', 'HWR', 'SCHACHT']);
function toMm(ring: readonly P[]): Polygon {
  return { outer: dedupe(ring).map((p): Vec2 => ({ x: Math.round(p.x * 1000), y: Math.round(p.y * 1000) })) };
}
/** Teile eines Polygons (m), die schmaler als `minW` sind: Polygon minus seine morphologische Öffnung, Teile > minArea */
export function narrowStrips(ring: readonly P[], minW: number, minAreaM2 = 0.25): { pieces: { areaM2: number; at: P }[]; coreAreaM2: number } {
  const poly = toMm(ring);
  if (poly.outer.length < 3) return { pieces: [], coreAreaM2: 0 };
  const h = Math.round((minW / 2) * 1000) - 5; // 5 mm Toleranz: genau 1,25 m breite Räume bleiben erhalten
  const eroded = offsetPolygon(poly, -h, 'miter');
  const opened = eroded.flatMap((e) => offsetPolygon(e, h, 'miter'));
  let rest: Polygon[] = [poly];
  for (const o of opened) rest = rest.flatMap((r) => clipDifference(r, o));
  const pieces = rest
    .map((r) => ({ areaM2: polygonArea(r) / 1e6, at: centroid(r.outer.map((q) => ({ x: q.x / 1000, y: q.y / 1000 }))) }))
    .filter((r) => r.areaM2 > minAreaM2);
  return { pieces, coreAreaM2: opened.reduce((s, o) => s + polygonArea(o), 0) / 1e6 };
}
function checkStrips(v: FloorPlanVariantDTO, o: Required<DtoCheckOptions>): DtoViolation[] {
  const out: DtoViolation[] = [];
  for (const u of v.units) {
    for (const r of u.rooms) {
      if (r.type === 'FREISITZ' || r.type === 'SCHACHT') continue;
      const minW = r.type === 'FLUR' ? o.corridorMinM : o.stripMinM;
      const { pieces, coreAreaM2 } = narrowStrips(r.polygon, minW, o.stripMinAreaM2);
      if (SERVICE.has(r.type) && coreAreaM2 === 0) continue;
      for (const p of pieces) {
        out.push({ rule: 'STREIFEN', code: coreAreaM2 === 0 ? 'SCHMAL' : 'FORTSATZ', where: `W${u.index} ${r.type} ${fmt(p.at)}`, detail: `${r.label} ${r2(r.areaM2)} m²: ${r2(p.areaM2)} m² schmaler als ${minW} m`, at: p.at });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- D
function checkRectangular(v: FloorPlanVariantDTO, tol: number): DtoViolation[] {
  const out: DtoViolation[] = [];
  const rooms = v.units.flatMap((u) => u.rooms);
  for (const d of v.drawing) {
    // Möbel als Polygon; Kreise (≥ 12 Punkte) ausgenommen
    if (d.s !== 'furniture' || d.k !== 'poly' || d.p.length < 3 || d.p.length >= 12) continue;
    const c = centroid(d.p);
    const bad = cornerAngles(d.p, 0.1).filter((x) => !isSymbolAngle(x.deg, tol));
    if (bad.length) { out.push({ rule: 'RECHTWINKLIG', code: 'MOEBEL-SCHIEF', where: fmt(c), detail: `Möbel mit Winkel ${bad.map((x) => r2(x.deg)).join('/')}°`, at: c }); continue; }
    const room = rooms.find((r) => inPoly(c, r.polygon));
    const ref = room ? edgesOf(dedupe(room.polygon)).filter(([a, b]) => dist(a, b) >= 0.5) : edgesOf(dedupe(v.outline)).filter(([a, b]) => dist(a, b) >= 1);
    const e = edgesOf(dedupe(d.p)).sort((x, y) => dist(y[0], y[1]) - dist(x[0], x[1]))[0]!;
    const dev = Math.min(...ref.map(([a, b]) => angDiff(dirMod180(e[0], e[1]), dirMod180(a, b), 90)));
    if (dev > tol) out.push({ rule: 'RECHTWINKLIG', code: 'MOEBEL-DREHUNG', where: fmt(c), detail: `Möbel ${r2(dev)}° gegen jede Wand${room ? ` (${room.type})` : ''} gedreht`, at: c });
  }
  const fac = edgesOf(dedupe(v.outline)).filter(([a, b]) => dist(a, b) >= 1);
  for (const u of v.units) {
    for (const f of u.freisitze) {
      // von Hand schräg gestellt (Nutzer 13.12.2026): die Winkel sind gewollt
      if (f.slanted) continue;
      const c = centroid(f.polygon);
      const bad = cornerAngles(f.polygon, 0.02).filter((x) => !isRightAngled(x.deg, tol));
      if (bad.length) { out.push({ rule: 'RECHTWINKLIG', code: 'BALKON-SCHIEF', where: `W${u.index} ${fmt(c)}`, detail: `${f.kind} mit Winkel ${bad.map((x) => r2(x.deg)).join('/')}°`, at: c }); continue; }
      // an der nächsten Fassade ausgerichtet
      const near = [...fac].sort((x, y) => distToSeg(c, x[0], x[1]) - distToSeg(c, y[0], y[1]))[0];
      if (!near) continue;
      const e = edgesOf(dedupe(f.polygon))[0]!;
      const dev = angDiff(dirMod180(e[0], e[1]), dirMod180(near[0], near[1]), 90);
      if (dev > tol) out.push({ rule: 'RECHTWINKLIG', code: 'BALKON-DREHUNG', where: `W${u.index} ${fmt(c)}`, detail: `${f.kind} ${r2(dev)}° gegen die Fassade gedreht`, at: c });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- E
const NO_TRAPEZ = new Set(['DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL']);
function checkTrapez(v: FloorPlanVariantDTO, tol: number): DtoViolation[] {
  const out: DtoViolation[] = [];
  for (const u of v.units) {
    for (const r of u.rooms) {
      if (!NO_TRAPEZ.has(r.type)) continue;
      // Kanten unter 0,15 m (Wandversätze, mm-Rundung) zählen nicht
      const bad = cornerAngles(r.polygon, 0.15).filter((x) => !isRightAngled(x.deg, tol));
      if (bad.length) {
        const at = centroid(r.polygon);
        out.push({ rule: 'TRAPEZ', code: r.type, where: `W${u.index} ${r.type} ${fmt(at)}`, detail: `${r.label} ${r2(r.areaM2)} m² mit Winkeln ${bad.map((x) => r2(x.deg)).join('/')}°`, at });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------- F
/** Löcher je Wohnung: Teile des Wohnungspolygons, die weder Raum noch Wand noch Schacht/Kern sind (m², Lage) */
export function unitHoles(v: FloorPlanVariantDTO, minAreaM2 = 0.05): { unit: number; areaM2: number; at: P }[] {
  const mm = (r: readonly P[]): Polygon => toMm(r);
  // Wandstreifen bis 2 · 0,16 m zählen nicht (Raumkanten liegen an den Wandflächen); Vorsatzschalen und Schächte sind Körper. Der Kern
  // zählt nicht: ragt das Wohnungspolygon in ihn, ist das ebenfalls eine Lücke zwischen Wohnung und Räumen
  const W = 160;
  const solids: Polygon[] = [];
  for (const d of v.drawing ?? []) if (d.k === 'poly' && d.art === 'vorsatz' && d.p.length >= 3) solids.push(mm(d.p));
  for (const s of v.shafts ?? []) if (s.length >= 3) solids.push(mm(s));
  const out: { unit: number; areaM2: number; at: P }[] = [];
  for (const u of v.units) {
    if (u.polygon.length < 3) continue;
    const cover = [...solids];
    for (const r of u.rooms) if (r.polygon.length >= 3) cover.push(...offsetPolygon(mm(r.polygon), W, 'miter'));
    // Loggien liegen im Wohnungspolygon: Freisitz samt Brüstungs-, Rück- und Seitenwänden (bis Außenwandstärke) ist keine Lücke
    for (const f of u.freisitze ?? []) if (f.polygon.length >= 3) cover.push(...offsetPolygon(mm(f.polygon), 400, 'miter'));
    let rest: Polygon[] = offsetPolygon(mm(u.polygon), -W, 'miter');
    for (const c of clipUnion(cover)) rest = rest.flatMap((x) => clipDifference(x, c));
    // Reste schmaler als 2 cm entfallen (Rundung)
    const opened = rest.flatMap((x) => offsetPolygon(x, -10, 'miter')).flatMap((x) => offsetPolygon(x, 10, 'miter'));
    for (const o of opened) {
      const a = polygonArea(o) / 1e6;
      if (a > minAreaM2) out.push({ unit: u.index, areaM2: a, at: centroid(o.outer.map((q) => ({ x: q.x / 1000, y: q.y / 1000 }))) });
    }
  }
  return out;
}
function checkHoles(v: FloorPlanVariantDTO): DtoViolation[] {
  return unitHoles(v).map((h) => ({ rule: 'LOCH' as const, code: 'LOCH', where: `W${h.unit} ${fmt(h.at)}`, detail: `Loch ${r2(h.areaM2)} m² in Wohnung ${h.unit} (weder Raum noch Wand)`, at: h.at }));
}

// ---------------------------------------------------------------------------------------------------------------- G
/** kleinster zulässiger Pfeiler zwischen zwei Öffnungen einer Wand (m) */
export const MIN_OPENING_PIER_M = 0.115;
/** Öffnungen je Wand des Bauteilmodells: Überlappung, Pfeiler unter MIN_OPENING_PIER_M, Öffnung über das Wandende hinaus */
export function openingPiers(v: FloorPlanVariantDTO, minPierM = MIN_OPENING_PIER_M): { wallId: string; a: string; b: string | null; pierM: number; at: P }[] {
  const out: { wallId: string; a: string; b: string | null; pierM: number; at: P }[] = [];
  for (const md of v.model ?? []) {
    const byWall = new Map<string, { id: string; t: number; w: number }[]>();
    for (const o of [...md.doors, ...md.windows]) byWall.set(o.wallId, [...(byWall.get(o.wallId) ?? []), { id: o.id, t: o.t, w: o.width }]);
    for (const w of md.walls) {
      const os = byWall.get(w.id);
      if (!os) continue;
      const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      if (!(L > 0)) continue;
      const at = (t: number): P => modelToBuilding(md.frame, [w.a[0] + ((w.b[0] - w.a[0]) * t) / L, w.a[1] + ((w.b[1] - w.a[1]) * t) / L]);
      os.sort((x, y) => x.t - y.t);
      for (let i = 0; i < os.length; i++) {
        const o = os[i]!;
        const lo = o.t - o.w / 2, hi = o.t + o.w / 2;
        if (lo < -0.005 || hi > L + 0.005) out.push({ wallId: w.id, a: o.id, b: null, pierM: Math.min(lo, L - hi), at: at(o.t) });
        const n = os[i + 1];
        if (!n || (Math.abs(n.t - o.t) < 0.002 && Math.abs(n.w - o.w) < 0.002)) continue;
        const pier = n.t - n.w / 2 - hi;
        if (pier < minPierM - 1e-6) out.push({ wallId: w.id, a: o.id, b: n.id, pierM: pier, at: at((hi + n.t - n.w / 2) / 2) });
      }
    }
  }
  return out;
}
function checkPiers(v: FloorPlanVariantDTO): DtoViolation[] {
  return openingPiers(v).map((x) => x.b === null
    ? { rule: 'PFEILER' as const, code: 'WANDENDE', where: `${x.wallId} ${fmt(x.at)}`, detail: `Öffnung ${x.a} ragt ${r2(-x.pierM)} m über das Wandende`, at: x.at }
    : { rule: 'PFEILER' as const, code: x.pierM < 0 ? 'UEBERLAPPT' : 'SCHMAL', where: `${x.wallId} ${fmt(x.at)}`, detail: x.pierM < 0 ? `Öffnungen ${x.a} und ${x.b} überlappen um ${r2(-x.pierM)} m` : `Pfeiler ${r2(x.pierM)} m zwischen ${x.a} und ${x.b}`, at: x.at });
}

/** alle Prüfregeln A–G auf einer Variante des ausgelieferten DTO */
export function checkPlanDTO(v: FloorPlanVariantDTO, opts: DtoCheckOptions = {}): DtoViolation[] {
  const o: Required<DtoCheckOptions> = { angleTolDeg: 1, stripMinM: 1.25, corridorMinM: 1.2, stripMinAreaM2: 0.25, holes: true, ...opts };
  return [
    ...checkDoors(v, o.angleTolDeg),
    ...checkWalls(v, o.angleTolDeg),
    ...checkStrips(v, o),
    ...checkRectangular(v, o.angleTolDeg),
    ...checkTrapez(v, o.angleTolDeg),
    ...(o.holes ? checkHoles(v) : []),
    ...checkPiers(v),
  ];
}

/** Anzahl Verstöße je Regel */
export function countByRule(vs: readonly DtoViolation[]): Record<DtoRuleId, number> {
  const c = Object.fromEntries(DTO_RULES.map((r) => [r, 0])) as Record<DtoRuleId, number>;
  for (const x of vs) c[x.rule]++;
  return c;
}
