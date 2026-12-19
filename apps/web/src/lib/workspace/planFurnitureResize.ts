// Länge einer Küchenzeile (bzw. Kochinsel) am Ende ziehen (Nutzerwunsch 20.11.): das gegriffene Ende wandert längs der Zeile, das
// andere bleibt fest; die Länge ist stufenlos (auf 1 cm gerundet), mit Umschalt rastet sie auf das Modulmaß 0,30 m (alle Katalog-
// längen 1,80/2,10/2,40/2,70/3,30 m liegen darauf). Ergebnis ist ein furniture.swap mit gleicher Art und neuer Länge – dieselbe
// Operation wie der Tausch gegen einen Katalogeintrag, daher rechnet der Server sie ohne Änderung nach (gespeicherte Operationen mit
// Katalogmaßen bleiben, wie sie sind). Grenzen: Mindestlänge, Raumgrenze und Wandbänder, andere Möbel, Türen und Wandöffnungen samt
// Schwenkbereich und 0,10 m Abstand zur Leibung (DIN 18022 3.5, wie der Generator), Fenster mit Brüstung unter der Arbeitshöhe.
// Hindernisse, die die Zeile schon vor dem Ziehen berührt, zählen nicht (sie ließe sich sonst gar nicht mehr ändern).

import { fpWallPoint, type FpModel, type FpModelFurniture, type FpModelPt, type PtM } from './floorPlanDto';
import { furnitureBack, furnitureRect, insideRoom, rectsOverlap, type PlanOp } from './planEdit';

/** ziehbare Möbelarten: Mindestlänge (m) und Modulmaß (m, mit Umschalt) */
export const RESIZABLE: Readonly<Record<string, { min: number; step: number }>> = {
  // Küchenzeile: Spüle 0,60 m + Arbeitsfläche + Kochfeld 0,60 m (kürzeste Zeile mit beiden; Generator kürzt bis 0,60 m an Türleibungen)
  kuechenzeile: { min: 1.2, step: 0.3 },
  kochinsel: { min: 1.2, step: 0.3 },
  // Schränke (Nutzer 11.12.2026: „Schränke sollten sich in der Länge flexibel verlängern lassen wie Küchen“): Türbreite 0,50 m
  kleiderschrank: { min: 0.5, step: 0.5 },
  einbauschrank: { min: 0.5, step: 0.5 },
  // alle übrigen Möbel (Nutzer 13.12.2026: „Alle Möbel sollten sich in ihrer Länge anpassen lassen“): Länge = Maß längs der Wand
  'bett-einzel': { min: 0.8, step: 0.1 },
  'bett-doppel': { min: 0.8, step: 0.1 },
  schreibtisch: { min: 0.6, step: 0.2 },
  esstisch: { min: 0.6, step: 0.2 },
  sofa: { min: 1.2, step: 0.2 },
  ecksofa: { min: 1.8, step: 0.2 },
  sitzgruppe: { min: 1.8, step: 0.2 },
  sessel: { min: 0.6, step: 0.1 },
  couchtisch: { min: 0.4, step: 0.1 },
  bartresen: { min: 0.6, step: 0.3 },
  sideboard: { min: 0.6, step: 0.2 },
  kommode: { min: 0.4, step: 0.2 },
  regal: { min: 0.4, step: 0.2 },
  nachttisch: { min: 0.3, step: 0.05 },
  dusche: { min: 0.7, step: 0.1 },
  badewanne: { min: 1.4, step: 0.1 },
  waschtisch: { min: 0.4, step: 0.1 },
  handwaschbecken: { min: 0.35, step: 0.05 },
  wc: { min: 0.35, step: 0.05 }
};
/** Möbel, die vor einem niedrigen Fenster enden (Arbeitsplatte, hohe Schränke); Betten, Sofas, Tische dürfen davor stehen */
const STOP_AT_LOW_WINDOW = new Set(['kuechenzeile', 'kochinsel', 'kleiderschrank', 'einbauschrank', 'regal', 'bartresen']);
/** hohe Schränke: enden vor jedem Fenster, gleich welche Brüstung */
const STOP_AT_ANY_WINDOW = new Set(['kleiderschrank', 'einbauschrank', 'regal']);
/** Bett ab 1,40 m Breite = Doppelbett (Katalog: Einzelbetten 0,90–1,20 m, Doppelbetten 1,40–1,80 m) */
const DOUBLE_BED_M = 1.4;
const typeForLength = (type: string, w: number): string => (type === 'bett-einzel' || type === 'bett-doppel' ? (w >= DOUBLE_BED_M - 1e-9 ? 'bett-doppel' : 'bett-einzel') : type);
/** Arbeitshöhe (m): Fenster mit niedrigerer Brüstung begrenzen die Zeile (die Arbeitsplatte liefe vor das Glas) */
export const WORKTOP_M = 0.9;
/** Abstand der Zeile zur Türleibung (DIN 18022 3.5) */
const REVEAL_M = 0.1;
/** längste Zeile (m), damit die Suche ein Ende hat */
const MAX_M = 12;

/** lässt sich das Möbel an den Enden in der Länge ziehen? (Hauptmöbel mit Bezugswand) */
export const resizable = (f: Pick<FpModelFurniture, 'id' | 'type' | 'group' | 'refWallId'>): boolean => !!RESIZABLE[f.type] && (f.group === undefined || f.group === f.id) && !!f.refWallId;

/** Richtung längs des Möbels (Modellrahmen, Einheitsvektor) */
const along = (f: Pick<FpModelFurniture, 'rotation'>): FpModelPt => { const r = (f.rotation * Math.PI) / 180; return [Math.cos(r), Math.sin(r)]; };

/** Griffpunkte an den beiden Enden (Mitte der Stirnseiten, Modellrahmen): 0 = Anfang (−x), 1 = Ende (+x) */
export function furnitureEnds(part: FpModel, f: FpModelFurniture): [FpModelPt, FpModelPt] | null {
  const back = furnitureBack(part, f);
  if (!back) return null;
  const u = along(f), n: FpModelPt = [-u[1], u[0]];
  const m = (s: number): FpModelPt => [back[0] + u[0] * s * (f.w / 2) + n[0] * (f.d / 2), back[1] + u[1] * s * (f.w / 2) + n[1] * (f.d / 2)];
  return [m(-1), m(1)];
}

/** Möbel mit neuer Länge `w`; das Ende gegenüber von `end` bleibt stehen (Bezugswand, Abstand und Drehung bleiben) */
export function withLength(part: FpModel, f: FpModelFurniture, end: 0 | 1, w: number): FpModelFurniture | null {
  const back = furnitureBack(part, f);
  const wall = part.walls.find((x) => x.id === f.refWallId);
  if (!back || !wall) return null;
  const u = along(f), s = end === 1 ? 1 : -1;
  // feste Stirnseite: back − s·u·w/2; neue Mitte der Rückseite: feste Stirnseite + s·u·w'/2
  const k = (s * (w - f.w)) / 2;
  const nb: FpModelPt = [back[0] + u[0] * k, back[1] + u[1] * k];
  const dx = wall.b[0] - wall.a[0], dy = wall.b[1] - wall.a[1], l = Math.hypot(dx, dy) || 1;
  const ex = dx / l, ey = dy / l, px = nb[0] - wall.a[0], py = nb[1] - wall.a[1];
  return { ...f, w, t: r4(px * ex + py * ey), offset: r4(-px * ey + py * ex) };
}
const r4 = (x: number): number => Math.round(x * 10000) / 10000;

/** Hindernisse für die Zeile (Modellrahmen): Wandbänder, andere Möbel, Türen/Öffnungen mit Schwenkbereich, niedrige Fenster */
/** Hindernisse für die Länge von `f` (Türen samt Schwenkbereich und Leibung, Wandöffnungen, niedrige Fenster, andere Möbel) */
export function obstacles(part: FpModel, f: FpModelFurniture): FpModelPt[][] {
  const out: FpModelPt[][] = [];
  const box = (wallId: string, t0: number, t1: number, o0: number, o1: number): FpModelPt[] | null => {
    const w = part.walls.find((x) => x.id === wallId);
    return w ? [fpWallPoint(w, t0, o0), fpWallPoint(w, t1, o0), fpWallPoint(w, t1, o1), fpWallPoint(w, t0, o1)] : null;
  };
  for (const w of part.walls) {
    if (w.kind === 'virtuell' || !(w.thickness > 0)) continue;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    if (len > 0) out.push(box(w.id, -w.thickness / 2, len + w.thickness / 2, -w.thickness / 2, w.thickness / 2)!);
  }
  for (const o of part.furniture) {
    if (o.id === f.id || o.group === f.id) continue;
    const r = furnitureRect(part, o);
    if (r) out.push(r);
  }
  // Türen und Wandöffnungen: Leibung ± 0,10 m, auf beiden Seiten so tief wie breit (Schwenkbereich bzw. Durchgang)
  for (const d of [...part.doors, ...(part.openings ?? [])]) {
    const w = part.walls.find((x) => x.id === d.wallId);
    if (!w) continue;
    const h = w.thickness / 2, a = d.t - d.width / 2 - REVEAL_M, b = d.t + d.width / 2 + REVEAL_M;
    const r = box(w.id, a, b, -h - d.width, h + d.width);
    if (r) out.push(r);
  }
  // Fenster mit Brüstung unter der Arbeitshöhe (auch Fenstertüren), für hohe Schränke jedes Fenster (Nutzer 19.12.2026: „Ja, vor Fenstern
  // kürzen“ – ein Kleiderschrank verstellt auch ein Fenster mit 0,90 m Brüstung): Fläche vor dem Fenster 0,10 m tief
  for (const win of STOP_AT_LOW_WINDOW.has(f.type) ? part.windows : []) {
    if (!(win.sill < WORKTOP_M) && !STOP_AT_ANY_WINDOW.has(f.type)) continue;
    const w = part.walls.find((x) => x.id === win.wallId);
    if (!w) continue;
    const h = w.thickness / 2;
    const r = box(w.id, win.t - win.width / 2, win.t + win.width / 2, -h - 0.1, h + 0.1);
    if (r) out.push(r);
  }
  return out;
}

export interface ResizeResult {
  /** neue Länge (m) */
  w: number;
  f: FpModelFurniture;
  /** begrenzt durch Mindestlänge bzw. Hindernis/Raumgrenze */
  limited: 'min' | 'max' | null;
  op: PlanOp;
}

/**
 * Länge nach dem gewünschten Wert `want` (m): gerundet (1 cm bzw. Modulmaß), nicht unter der Mindestlänge und nicht weiter als bis
 * zum ersten Hindernis am gezogenen Ende. `rooms` = Raumpolygone (gebäudelokal) – steht die Zeile vorher ganz in einem Raum, bleibt
 * sie darin.
 */
export function resizeTo(part: FpModel, f: FpModelFurniture, end: 0 | 1, want: number, opts: { rooms?: readonly (readonly PtM[])[]; module?: boolean } = {}): ResizeResult | null {
  const spec = RESIZABLE[f.type];
  if (!spec || !resizable(f)) return null;
  const rect0 = furnitureRect(part, f);
  if (!rect0) return null;
  const step = opts.module ? spec.step : 0.01;
  const min = Math.min(spec.min, f.w);
  let w = Math.round(want / step) * step;
  if (opts.module && w < min - 1e-9) w = Math.ceil(min / spec.step - 1e-9) * spec.step;
  w = Math.round(Math.max(min, Math.min(MAX_M, w)) * 1000) / 1000;
  let limited: ResizeResult['limited'] = want < min - 1e-9 ? 'min' : null;
  const obs = obstacles(part, f).filter((o) => !rectsOverlap(rect0, o, 0.005));
  const rooms = opts.rooms?.length && insideRoom(part, f, opts.rooms) ? opts.rooms : null;
  const ok = (len: number): boolean => {
    const g = withLength(part, f, end, len);
    const r = g ? furnitureRect(part, g) : null;
    return !!g && !!r && !obs.some((o) => rectsOverlap(r, o, 0.005)) && (!rooms || insideRoom(part, g, rooms));
  };
  if (w > f.w + 1e-9 && !ok(w)) {
    // längste freie Länge zwischen der bisherigen und der gewünschten (die Fläche wächst nur am gezogenen Ende, also monoton)
    let lo = f.w, hi = w;
    for (let i = 0; i < 24 && hi - lo > 0.0005; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
    w = Math.max(f.w, Math.floor((lo + 1e-9) / step) * step);
    w = Math.round(w * 1000) / 1000;
    limited = 'max';
  }
  const g = withLength(part, f, end, w);
  if (!g) return null;
  const type = typeForLength(f.type, w);
  return { w, f: { ...g, type }, limited, op: { op: 'furniture.swap', id: f.id, type, w, d: f.d, t: g.t, offset: g.offset, rotation: f.rotation, refWallId: f.refWallId } };
}

/** Länge aus der Zeigerlage `q` (Modellrahmen): Abstand der festen Stirnseite zur Projektion des Zeigers auf die Längsachse */
export function resizeAt(part: FpModel, f: FpModelFurniture, end: 0 | 1, q: FpModelPt, opts: { rooms?: readonly (readonly PtM[])[]; module?: boolean } = {}): ResizeResult | null {
  const back = furnitureBack(part, f);
  if (!back) return null;
  const u = along(f), s = end === 1 ? 1 : -1;
  const fixed: FpModelPt = [back[0] - s * u[0] * (f.w / 2), back[1] - s * u[1] * (f.w / 2)];
  const want = s * ((q[0] - fixed[0]) * u[0] + (q[1] - fixed[1]) * u[1]);
  return resizeTo(part, f, end, want, opts);
}
