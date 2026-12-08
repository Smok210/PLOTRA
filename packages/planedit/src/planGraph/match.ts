// Wandgraph (Dok. 57 E3): Gibt eine abgeleitete Fläche den Raum des Generators wieder?
//
// Der Generator führt Raumflächen je nach Plan in einer von drei Fassungen (Dok. 56 G3, packages/floorplan/src/host/model.ts):
// 1. Modellfläche `rooms[].areaM2`: bei rechtwinkligen Plänen aus dem Raumpolygon der Teilung; bei zurückgedrehten Plänen der
//    Stufen 1/2 (DTO ≥ 30) die Aussparung zwischen den Wandkörpern (Rechteck je Wand, Enden um die halbe Stärke verlängert) minus
//    der Vorsatzschalen (Keile) im Raum;
// 2. Polygon der Variante `units[].rooms[].polygon` (gezeichnet, je nach Stufe zurückgedreht bzw. mit Keil);
// 3. Geometrie der Modellwände selbst.
// Die Fassungen 1 und 2 weichen an schiefen Ecken, an der Gebäudefuge (halbierte Außenwände, 7,5 cm) und in älteren Plänen (DTO < 30:
// Fläche aus der Teilung, Modell mit Lücken) um einige dm² von den Wänden ab. Der Graph rechnet aus den Wänden. Er gibt einen Raum
// wieder, wenn seine lichte Fläche (minus Vorsatzschalen) zu einer der Fassungen passt – für 3 heißt das: dieselbe Fläche wie
// „Achsring minus Wandkörper des Modells“ (Konvention des Generators für Stufen 1/2, unabhängig davon, ob das Modell geschlossen
// ist). Unveränderte Räume behalten ohnehin Polygon und Fläche des Generators; ein geänderter Raum bekommt die Fläche aus den Wänden.
//
// Altpläne (DTO 29, Stufe 2 vor G3; ältere rechtwinklige Pläne): die Modellfläche kommt aus der Teilung und weicht von den eigenen
// Wänden um bis zu 49 dm² ab (Flur, dessen Teilungsfläche nicht bis zur Wand reicht), Wand- und Teilungsfläche passen also zu keiner
// Fassung. Bestätigen die Wände die Ableitung (Fassung 3) und bleibt die Abweichung in einem engen Rahmen (höchstens 60 dm² bzw.
// 20 % – sonst läuft die Fläche durch eine fehlende Wand aus), gilt die Abweichung als Ausgangsfehler des Generators
// (Basisabweichung, `by: 'base'`): der Raum rechnet über den Wandgraphen statt mit Polygonen, ändert ihn eine Operation, bekommt er
// Fläche und Polygon aus den Wänden – ohne den Streifen, den ein unbeteiligtes Polygon der Variante belegt (sync.ts).

import polygonClipping from 'polygon-clipping';
import type { FpModel, FpUnit, PtM } from '../floorPlanDto.js';
import { add, cross, left, mul, pointInRing, signedArea, sub, unit, type Pt } from './geom.js';
import { faceContains, keyholeRing, type Face } from './faces.js';

type MP = [number, number][][][];
const close = (r: readonly Pt[]): [number, number][] => [...r, r[0]!].map((p) => [p[0], p[1]] as [number, number]);
export const mpArea = (mp: MP): number => mp.reduce((s, pg) => s + pg.reduce((t, r, i) => t + (i === 0 ? 1 : -1) * Math.abs(signedArea(r as Pt[])), 0), 0);
const asPoly = (f: Pick<Face, 'clear' | 'clearHoles'>): [number, number][][] => [f.clear, ...f.clearHoles].map(close);

/** Halbebene so weit vor einer Wandfläche (Rechteck, groß gegen jeden Grundriss) */
const FRONT_M = 200;
/** Spiel hinter der Wandfläche: die Keile sind auf Millimeter gerundet, ihre Ecken liegen bis knapp 1 mm hinter der Fläche */
const LINING_SLACK_M = 0.005;

/**
 * Vorsatzschale auf ihre Wand beschränkt: nur der Teil vor der Wandfläche (Achse um die halbe Stärke zur Seite des Keils versetzt,
 * abzüglich `LINING_SLACK_M`).
 * Der Generator legt den Keil zwischen die Wandfläche und die begradigte Raumkante; seine Spitze läuft oft über das Wandende hinaus
 * auf der Achse weiter, dort im Körper der anschließenden Wand und ohne Wirkung. Rückt eine Bearbeitung diese Wand weg (T-Knoten an
 * der Kernecke verschoben), läge die Spitze frei im Raum und schnitte ihn als schmaler Schlitz ein (Diele mit Zacke). Hinter der
 * Wandfläche liegt im Ausgangsplan nur Wandkörper – die Fläche des Generators bleibt gleich.
 */
/** Keil (Vorsatzschale) auf den Teil vor seiner eigenen Wandfläche beschränkt (auch für die Zeichnung, planModelDraw.ts) */
export function liningRing(walls: readonly { id: string; a: readonly number[]; b: readonly number[]; thickness: number }[], l: { wallId: string | null; poly: readonly (readonly number[])[] }): [number, number][][] {
  const ring = close(l.poly as Pt[]);
  const w = l.wallId ? walls.find((x) => x.id === l.wallId) : undefined;
  if (!w || !(w.thickness > 0)) return [ring];
  const A: Pt = [w.a[0]!, w.a[1]!], d = unit(sub([w.b[0]!, w.b[1]!], A)), n = left(d);
  // Seite des Keils: die am weitesten von der Achse entfernte Ecke (die dicke Seite liegt vor der Fläche)
  let off = 0;
  for (const q of l.poly) { const o = cross(d, sub(q as Pt, A)); if (Math.abs(o) > Math.abs(off)) off = o; }
  if (Math.abs(off) <= w.thickness / 2 - LINING_SLACK_M) return [ring];
  const s = Math.sign(off);
  const F = add(A, mul(n, s * (w.thickness / 2 - LINING_SLACK_M)));
  const P = (k: number, m: number): Pt => add(add(F, mul(d, k)), mul(n, s * m));
  // längs nur bis zu den Wandenden: über das Ende hinaus liegt im Ausgangsplan der Körper der anschließenden Wand (ohne Wirkung);
  // wird die Wand gekürzt (Nachbarwand verschoben), ragte die Spitze sonst in den Nachbarraum
  const len = Math.hypot(w.b[0]! - w.a[0]!, w.b[1]! - w.a[1]!);
  const front = close([P(-LINING_SLACK_M, 0), P(len + LINING_SLACK_M, 0), P(len + LINING_SLACK_M, FRONT_M), P(-LINING_SLACK_M, FRONT_M)]);
  try {
    return (polygonClipping.intersection([ring] as never, [front] as never) as MP).map((pg) => pg[0]!);
  } catch {
    return [ring];
  }
}

/** Fläche ohne Vorsatzschalen (Keile an schiefen Ecken, je auf den Teil vor ihrer Wand beschränkt): Ring (Modellrahmen) und Fläche */
export function minusLinings(part: Pick<FpModel, 'linings' | 'walls'>, f: Face): { ring: Pt[]; area: number } {
  const ring = keyholeRing(f);
  const lin = (part.linings ?? []).filter((l) => l.poly.length >= 3 && l.poly.some((p) => faceContains(f, p as Pt) || pointInRing(p as Pt, f.clear)));
  if (!lin.length || !f.clear.length) return { ring, area: f.area };
  try {
    const cut = lin.flatMap((l) => liningRing(part.walls, l)).filter((r) => r.length >= 4);
    if (!cut.length) return { ring, area: f.area };
    const mp = polygonClipping.difference(asPoly(f) as never, ...cut.map((r) => [r] as never)) as MP;
    let best: [number, number][][] | null = null, ba = 0;
    for (const pg of mp) { const a = Math.abs(signedArea(pg[0] as Pt[])); if (a > ba) { ba = a; best = pg; } }
    if (!best) return { ring, area: f.area };
    const outer = (best[0] as Pt[]).slice(0, -1);
    const holes = best.slice(1).map((h) => (h as Pt[]).slice(0, -1));
    return { ring: keyholeRing({ clear: signedArea(outer) >= 0 ? outer : outer.reverse(), clearHoles: holes }), area: mpArea([best]) };
  } catch {
    return { ring, area: f.area };
  }
}

// ---- Fassung 3: Achsring minus Wandkörper ----
type WallBody = { a: readonly number[]; b: readonly number[]; thickness: number };
const bodyMemo = new Map<string, MP | null>();
/** Vereinigung der Wandkörper (Rechteck je Wand, Enden um die halbe Stärke verlängert – wie model.ts wallBodiesMm, ohne Toleranz) */
function bodies(walls: readonly WallBody[]): MP | null {
  const key = walls.map((w) => `${w.a[0]},${w.a[1]},${w.b[0]},${w.b[1]},${w.thickness}`).join(';');
  if (bodyMemo.has(key)) return bodyMemo.get(key)!;
  const rects = walls.flatMap((w) => {
    const dx = w.b[0]! - w.a[0]!, dy = w.b[1]! - w.a[1]!, l = Math.hypot(dx, dy), h = w.thickness / 2;
    if (!(l > 1e-6) || !(h > 0)) return [];
    const ex = dx / l, ey = dy / l;
    const P = (k: number, m: number): Pt => [w.a[0]! + ex * k - ey * m, w.a[1]! + ey * k + ex * m];
    return [[close([P(-h, -h), P(l + h, -h), P(l + h, h), P(-h, h)])]];
  });
  let u: MP | null = null;
  try { u = rects.length ? (polygonClipping.union(...(rects as [never])) as MP) : []; } catch { u = null; }
  bodyMemo.set(key, u);
  if (bodyMemo.size > 8) bodyMemo.delete(bodyMemo.keys().next().value!);
  return u;
}

/** lichte Fläche einer Fläche nach der Konvention des Generators: Achsring (ohne Löcher) minus Vereinigung der Modell-Wandkörper */
export function bodyClearArea(walls: readonly WallBody[], f: Face): number | null {
  const u = bodies(walls);
  if (!u) return null;
  try {
    const ring = [close(f.axis), ...f.holeAxes.map((h) => close(h))];
    return mpArea(polygonClipping.difference([ring] as never, u as never) as MP);
  } catch {
    return null;
  }
}

// ---- Vergleich ----
const BODY_SLACK_M2 = 0.03;
const BODY_SLACK_REL = 0.01;
/** Basisabweichung (Altpläne): Ableitung höchstens so weit neben der Fläche des Generators (größte bekannte: 49 dm², Flur Stufe 2) */
export const BASE_SLACK_M2 = 0.6;
export const BASE_SLACK_REL = 0.2;
const areaB = (poly: readonly PtM[]): number => Math.abs(signedArea(poly.map((q) => [q.x, q.y] as Pt)));

export interface RoomMatch {
  ok: boolean;
  /** lichte Fläche der Ableitung (ohne Vorsatzschalen) */
  area: number;
  /** Bezugswerte: Modellfläche, Polygon der Variante, Achsring minus Wandkörper */
  model: number;
  dto: number | null;
  body: number | null;
  /** passende Fassung; 'base': nur die Wände bestätigen die Ableitung, die Fläche des Generators weicht ab (Altplan) */
  by?: 'model' | 'dto' | 'body' | 'base';
  /** Basisabweichung (nur `by: 'base'`): abgeleitete minus Fläche des Generators (Polygon der Variante, sonst Modellfläche), m² */
  base?: number;
}

/**
 * Passt die abgeleitete Fläche `f` zum Raum (Modellfläche, Polygon der Variante `dtoPoly` oder Wandgeometrie des Modells)? `tol` in m².
 * Die Wandgeometrie zählt nur, wenn die Fläche nicht aus einer Lücke im Modell zusammengewachsen ist (ein Raum je Fläche prüft der
 * Aufrufer).
 */
export function matchRoom(part: Pick<FpModel, 'walls' | 'linings'>, room: { areaM2: number }, f: Face, dtoPoly: readonly PtM[] | null, tol: number): RoomMatch {
  const area = minusLinings(part, f).area;
  const dto = dtoPoly && dtoPoly.length >= 3 ? areaB(dtoPoly) : null;
  const near = (ref: number | null): boolean => ref !== null && Math.abs(area - ref) <= tol;
  if (near(room.areaM2)) return { ok: true, area, model: room.areaM2, dto, body: null, by: 'model' };
  if (near(dto)) return { ok: true, area, model: room.areaM2, dto, body: null, by: 'dto' };
  const raw = bodyClearArea(part.walls as never, f);
  // Fassung 3 vor Abzug der Keile: die Keile stehen nicht im Wandkörper
  const body = raw === null ? null : raw - (f.area - area);
  // die Wände bestätigen die Ableitung; die Fläche des Generators darf davon nur wenig abweichen (Rundung der Teilung, halbierte
  // Außenwände an der Gebäudefuge: höchstens 3 dm²). Mehr ist eine Basisabweichung (unten), auch wenn sie unter 1 % der Fläche
  // bleibt (Fuzz 19.11., Altplan: Wohnküche 30,90 m², Wände 30,78 m² – die virtuelle Grenze zur Diele läuft im Graphen schräg zum
  // Wandknoten; als „Rundung“ durchgelassen sprang die Fläche beim ersten Eingriff unvermerkt um 12 dm², die Diele daneben um
  // dieselbe Grenze dagegen als Basisabweichung)
  const plausible = [room.areaM2, dto].some((ref) => ref !== null && Math.abs(area - ref) <= BODY_SLACK_M2);
  if (near(body) && plausible) return { ok: true, area, model: room.areaM2, dto, body, by: 'body' };
  // Altplan: die Wände bestätigen die Ableitung (wie oben höchstens 1 %, mindestens 3 dm²), die Fläche des Generators liegt im Rahmen
  // der Basisabweichung – Ausgangsfehler des Generators statt fehlender Wand
  const confirmed = body !== null && Math.abs(area - body) <= Math.max(tol, BODY_SLACK_M2, body * BODY_SLACK_REL);
  const ref = dto ?? room.areaM2;
  if (confirmed && ref > 0 && Math.abs(area - ref) <= Math.max(BASE_SLACK_M2, ref * BASE_SLACK_REL)) {
    return { ok: true, area, model: room.areaM2, dto, body, by: 'base', base: area - ref };
  }
  return { ok: false, area, model: room.areaM2, dto, body };
}
