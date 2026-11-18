// Zeichnen aus dem Bauteilmodell (Dok. 53 E4): Wände, Türen, Fenster und Möbel eines Grundrisses werden aus
// `variants[].model` erzeugt statt aus den fertigen Linienzügen in `drawing`. Türbögen sind echte Kreisbögen, Möbel sind
// Symbole im eigenen Rahmen des Objekts (Lage und Drehung aus dem Modell). Grundlage für den Editor (Dok. 52): wer ein
// Bauteil im Modell verschiebt, bekommt die Zeichnung ohne Server neu.
//
// Geometrie wie der Generator (packages/floorplan/src/export/drawModel.ts): Wandstücke zwischen den Öffnungen als Rechteck
// um die Achse, an beiden Enden um die halbe Stärke verlängert; Türblatt an der Wandfläche der Aufschlagseite, Bogen mit
// Radius = lichte Breite; Fenster mit Rahmen (±40 mm), Glaslinie und beiden Wandkanten.
//
// Nicht im Modell und deshalb weiter aus `drawing`: Treppe und Aufzug (Stil `core`), Wandflächen ohne Bauteilverweis
// (Aufzugsschacht) und Wandstücke, die der Generator über das Modell hinaus zeichnet (überbrückte Schächte).
// Modelle im rechtwinkligen Rahmen einer schiefen Ecke (`skew.rectified`: Stufe 3, vor DTO 29 auch Stufe 1 und 2) lassen sich
// nicht direkt zeichnen; drawFromModel gibt dann null zurück und das Web zeichnet wie bisher aus `drawing`.

import { furnitureShapes } from './planFurniture';
import { fpModelToBuilding, fpWallPoint, parseFpModel, type FpDraw, type FpModel, type FpModelDoor, type FpModelFurniture, type FpModelPt, type FpModelWall, type FpVariant, type PtM } from './floorPlanDto';

export interface PmWallPiece { id: string; dark: boolean; ring: PtM[] }
/** Drehflügel: Blatt von der Angel zum Blattende, Bogen vom Blattende zur geschlossenen Lage um die Angel */
export interface PmDoor {
  id: string;
  kind: FpModelDoor['kind'];
  hinge: PtM;
  leafEnd: PtM;
  closedEnd: PtM;
  /** Schiebetür: Schwelle und Flügel als Linien, kein Bogen */
  sliding: [PtM, PtM][] | null;
}
/** Fensterzeichen; `door`: Freisitztür (nicht greifbar, das deckungsgleiche Fenster ist es), `french`: Fenstertür ohne Brüstung */
export interface PmWindow { id: string; frame: PtM[] | null; lines: [PtM, PtM][]; door?: boolean; french?: boolean }
/** Symbol im Rahmen des Objekts: Ursprung = Mitte der Rückseite, ux = Richtung der Länge, uy = Richtung der Tiefe (je 1 m, gebäudelokal) */
export interface PmSymbol {
  id: string;
  type: string;
  o: PtM;
  ux: PtM;
  uy: PtM;
  shapes: { closed: boolean; p: FpModelPt[] }[];
}
export interface PlanModelDrawing {
  walls: PmWallPiece[];
  /** Wandflächen aus `drawing`, die das Modell nicht hergibt (Aufzugsschacht, überbrückte Schächte) */
  extraWalls: FpDraw[];
  doors: PmDoor[];
  windows: PmWindow[];
  symbols: PmSymbol[];
  /** Möbel ohne sichere Lage im Modell: unverändert aus `drawing` */
  looseFurniture: FpDraw[];
  core: FpDraw[];
}

const DARK_KINDS: ReadonlySet<string> = new Set(['aussen', 'trenn', 'kern', 'bruestung']);
/** kürzere Wandstücke entfallen (Generator: 0,5 mm) */
const MIN_PIECE_M = 0.0005;
const FRAME_HALF_M = 0.04;
const SLIDE_OFF_M = 0.06;
const SLIDE_LEAF_M = 0.04;
/** Abweichung, bis zu der ein Wandstück der Zeichnung als dasselbe Stück des Modells gilt */
const SAME_PIECE_M = 0.02;
/** Spielraum, in dem die Linien eines Möbels um seinen Umriss liegen dürfen (Stühle am Tisch, Kissen) */
const SYMBOL_SLACK_M = 1.2;
/** Toleranz, mit der der gezeichnete Umriss eines Möbels zu Länge und Tiefe im Modell passen muss */
const SYMBOL_FIT_M = 0.03;

interface Axis { w: FpModelWall; len: number; ex: number; ey: number }
const axisOf = (w: FpModelWall): Axis => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy);
  return { w, len, ex: len > 0 ? dx / len : 1, ey: len > 0 ? dy / len : 0 };
};

/** Wandstücke [von, bis] längs der Achse (m ab a) zwischen den Öffnungen, Enden um die halbe Stärke verlängert */
export function wallPieces(len: number, thickness: number, gaps: readonly { lo: number; hi: number }[]): [number, number][] {
  const ext = thickness / 2;
  const lo = -ext, hi = len + ext;
  const sorted = gaps.map((g) => ({ lo: Math.min(g.lo, g.hi), hi: Math.max(g.lo, g.hi) })).sort((a, b) => a.lo - b.lo);
  const pieces: [number, number][] = [];
  let cur = lo;
  for (const g of sorted) {
    if (g.hi <= cur) continue;
    if (g.lo >= hi) break;
    if (g.lo > cur) pieces.push([cur, g.lo]);
    cur = Math.max(cur, g.hi);
  }
  if (cur < hi) pieces.push([cur, hi]);
  return pieces.filter(([a, b]) => b - a > MIN_PIECE_M);
}

const dist = (a: PtM, b: PtM): number => Math.hypot(a.x - b.x, a.y - b.y);
/** dieselbe Fläche: gleiche Eckenzahl, jede Ecke hat eine Ecke der anderen innerhalb der Toleranz */
const sameRing = (a: readonly PtM[], b: readonly PtM[], tol: number): boolean =>
  a.length === b.length && a.every((p) => b.some((q) => dist(p, q) <= tol)) && b.every((q) => a.some((p) => dist(p, q) <= tol));

/** Bearbeitung einer Variante (planEdit.ts applyPlanOps): bearbeitete Teilstücke, Wände mit geänderten Öffnungen, entfernte Möbel */
export interface PlanModelEdit { parts: readonly FpModel[]; touchedWalls: ReadonlySet<string>; removed: ReadonlySet<string>; /** hinzugefügte bzw. getauschte Möbel: Symbol aus dem Katalog */ catalog?: ReadonlySet<string> }

/**
 * `md0` ist das Teilstück der Ausgangsfassung (zu ihm gehört `drawing`), `md` das bearbeitete (ohne Bearbeitung dasselbe).
 * Wände, Türen und Fenster kommen aus `md`; die Form eines Möbelsymbols aus der Zeichnung in der Lage von `md0`, seine Lage
 * aus `md`.
 */
function partDrawing(md0: FpModel, md: FpModel, drawing: readonly FpDraw[], out: PlanModelDrawing, edit?: PlanModelEdit): void {
  const B = (p: FpModelPt): PtM => fpModelToBuilding(md.frame, p);
  const axes = new Map<string, Axis>();
  for (const w of md.walls) axes.set(w.id, axisOf(w));
  const at = (ax: Axis, t: number, off: number): PtM => B(fpWallPoint(ax.w, t, off));

  // Öffnungen je Wand: Türen und Fenster mit dem Rohbaumaß, Wandöffnungen ohne Tür (ab DTO 28)
  const gaps = new Map<string, { lo: number; hi: number }[]>();
  const addGap = (wallId: string, t: number, width: number): void => {
    const arr = gaps.get(wallId) ?? [];
    arr.push({ lo: t - width / 2, hi: t + width / 2 });
    gaps.set(wallId, arr);
  };
  for (const d of md.doors) addGap(d.wallId, d.t, d.width);
  for (const f of md.windows) addGap(f.wallId, f.t, f.width);
  for (const o of md.openings ?? []) addGap(o.wallId, o.t, o.width);

  // Wände
  const drawnByWall = new Map<string, FpDraw[]>();
  for (const d of drawing) if (d.k === 'poly' && d.s.startsWith('wall') && d.e) drawnByWall.set(d.e, [...(drawnByWall.get(d.e) ?? []), d]);
  for (const ax of axes.values()) {
    const w = ax.w;
    if (w.kind === 'virtuell' || w.kind === 'schacht' || !(w.thickness > 0) || !(ax.len > 0)) continue;
    const e = w.thickness / 2;
    const own = wallPieces(ax.len, w.thickness, gaps.get(w.id) ?? []).map(([lo, hi]) => [at(ax, lo, -e), at(ax, hi, -e), at(ax, hi, e), at(ax, lo, e)]);
    const drawn = drawnByWall.get(w.id) ?? [];
    drawnByWall.delete(w.id);
    // bearbeitete Wand (Tür verschoben): die Stücke des Generators passen nicht mehr – ganz aus dem Modell
    if (edit?.touchedWalls.has(w.id)) {
      for (const ring of own) out.walls.push({ id: w.id, dark: DARK_KINDS.has(w.kind), ring });
      continue;
    }
    // Abgleich mit dem Generator: ein Stück aus dem Modell gilt, wenn er es genauso zeichnet. Wo er anders zeichnet, kennt das
    // Modell die Ursache nicht (Schnitt am Umriss des Blocks, überbrückter Schacht, Wandöffnung in älteren Ergebnissen) – dort gelten die
    // gezeichneten Stücke, und ein Stück nur im Modell entfällt
    const matched = own.map(() => false);
    for (const d of drawn) {
      const i = own.findIndex((r, k) => !matched[k] && sameRing(r, d.p, SAME_PIECE_M));
      if (i >= 0) matched[i] = true;
      else out.extraWalls.push(d);
    }
    own.forEach((ring, i) => { if (matched[i]) out.walls.push({ id: w.id, dark: DARK_KINDS.has(w.kind), ring }); });
  }
  // gezeichnete Wände ohne gezeichnetes Modellstück (Schachtwände, die eine andere Wand fortsetzen)
  for (const [id, ds] of drawnByWall) if (axes.has(id)) out.extraWalls.push(...ds);

  // Seite des Aufschlags: +1 = links der Achse a → b
  const roomAt = new Map<string, FpModelPt>();
  for (const r of md.rooms) roomAt.set(r.id, r.at);
  const sideOf = (ax: Axis, d: FpModelDoor): 1 | -1 => {
    if (d.swingInto === null) return 1;
    if (ax.w.roomLeft === d.swingInto && ax.w.roomRight !== d.swingInto) return 1;
    if (ax.w.roomRight === d.swingInto && ax.w.roomLeft !== d.swingInto) return -1;
    const p = roomAt.get(d.swingInto);
    if (!p) return 1;
    const c = fpWallPoint(ax.w, d.t);
    return (p[0] - c[0]) * -ax.ey + (p[1] - c[1]) * ax.ex >= 0 ? 1 : -1;
  };
  for (const d of md.doors) {
    const ax = axes.get(d.wallId);
    if (!ax) continue;
    const e = ax.w.thickness / 2;
    // Freisitztür: Fensterzeichen (Glaslinie und beide Wandkanten), kein Flügel
    if (d.kind === 'freisitz') {
      const h = d.width / 2;
      out.windows.push({ id: d.id, frame: null, lines: [-e, 0, e].map((off) => [at(ax, d.t - h, off), at(ax, d.t + h, off)] as [PtM, PtM]), door: true });
      continue;
    }
    const s = d.hinge === 'a' ? -1 : 1;
    const half = d.clearWidth / 2;
    const side = sideOf(ax, d);
    const face = side * e;
    const hinge = at(ax, d.t + s * half, face);
    const leafEnd = at(ax, d.t + s * half, face + side * d.clearWidth);
    const closedEnd = at(ax, d.t - s * half, face);
    let sliding: [PtM, PtM][] | null = null;
    if (d.swing === 'sliding') {
      const off = face + side * SLIDE_OFF_M;
      sliding = [
        [at(ax, d.t - half, off), at(ax, d.t + half, off)],
        [at(ax, d.t - half + s * d.clearWidth, off + side * SLIDE_LEAF_M), at(ax, d.t + half + s * d.clearWidth, off + side * SLIDE_LEAF_M)]
      ];
    }
    out.doors.push({ id: d.id, kind: d.kind, hinge, leafEnd, closedEnd, sliding });
  }

  for (const f of md.windows) {
    const ax = axes.get(f.wallId);
    if (!ax) continue;
    const h = f.width / 2, e = ax.w.thickness / 2, fr = Math.min(FRAME_HALF_M, e);
    out.windows.push({
      id: f.id,
      frame: [at(ax, f.t - h, -fr), at(ax, f.t + h, -fr), at(ax, f.t + h, fr), at(ax, f.t - h, fr)],
      // Fenstertür: nur die Glaslinie – die Wandkanten stehen für die Brüstung unter dem Schnitt
      lines: (f.frenchDoor ? [0] : [0, -e, e]).map((off) => [at(ax, f.t - h, off), at(ax, f.t + h, off)] as [PtM, PtM]),
      ...(f.frenchDoor ? { french: true } : {})
    });
  }

  // Möbel: Linien der Zeichnung in den Rahmen des Objekts umgerechnet (Hauptobjekt einer Gruppe trägt auch Stühle, Couchtisch).
  // Die Form entsteht in der Lage der Ausgangsfassung, gezeichnet wird in der Lage des bearbeiteten Modells
  const furnDraw = new Map<string, FpDraw[]>();
  for (const d of drawing) if (d.s === 'furniture' && d.e) furnDraw.set(d.e, [...(furnDraw.get(d.e) ?? []), d]);
  const members = new Map<string, FpModelFurniture[]>();
  for (const f of md0.furniture) { const k = f.group ?? f.id; members.set(k, [...(members.get(k) ?? []), f]); }
  const axes0 = md0 === md ? axes : new Map(md0.walls.map((w) => [w.id, axisOf(w)]));
  const B0 = md0 === md ? B : (p: FpModelPt): PtM => fpModelToBuilding(md0.frame, p);
  const edited = new Map(md.furniture.map((f) => [f.id, f]));
  // hinzugefügte und getauschte Möbel (andere Art oder Größe als in der Ausgangsfassung): Symbol aus dem Katalog
  const base0 = new Map(md0.furniture.map((f) => [f.id, f]));
  const catalog = new Set(edit?.catalog ?? []);
  if (md !== md0) for (const f of md.furniture) { const f0 = base0.get(f.id); if (!f0 || f0.type !== f.type || f0.w !== f.w || f0.d !== f.d) catalog.add(f.id); }
  for (const f of md0.furniture) {
    const ds = furnDraw.get(f.id);
    if (!ds) continue;
    furnDraw.delete(f.id);
    if (edit?.removed.has(f.id) || catalog.has(f.id)) continue;
    const ax0 = f.refWallId ? axes0.get(f.refWallId) : undefined;
    const sym = ax0 ? symbolOf(f, ax0, B0, ds, members.get(f.id) ?? [f]) : null;
    if (!sym) { out.looseFurniture.push(...ds); continue; }
    const now = edited.get(f.id);
    const axN = now?.refWallId ? axes.get(now.refWallId) : undefined;
    // verschoben oder gedreht: gleicher Symbolinhalt, neuer Rahmen
    // verschoben, gedreht oder an einer verschobenen Wand: gleicher Symbolinhalt, neuer Rahmen. Die Drehung des Symbols kann von der
    // des Modells abweichen (siehe symbolOf) – diese Abweichung bleibt erhalten, sonst stünde das Möbel gespiegelt hinter der Wand
    if (now && axN && (now.t !== f.t || now.offset !== f.offset || now.rotation !== f.rotation || now.refWallId !== f.refWallId || (now.refWallId && edit?.touchedWalls.has(now.refWallId)))) {
      const { deg, ...base } = sym;
      out.symbols.push({ ...base, ...poseOf(now, axN, B, now.rotation + (deg - f.rotation)) });
    } else { const { deg: _d, ...base } = sym; out.symbols.push(base); }
  }
  // hinzugefügte und getauschte Möbel: Symbol aus dem Katalog in der Lage des bearbeiteten Modells
  if (catalog.size) {
    for (const f of md.furniture) {
      if (!catalog.has(f.id) || (f.group !== undefined && f.group !== f.id)) continue;
      const ax = f.refWallId ? axes.get(f.refWallId) : undefined;
      if (!ax) continue;
      out.symbols.push({ id: f.id, type: f.type, ...poseOf(f, ax, B, f.rotation), shapes: furnitureShapes(f.type, f.w, f.d) });
    }
  }
  // Linien mit Verweis auf ein Möbel, das dieses Teilstück nicht kennt: bleiben für die anderen Teilstücke bzw. lose
  for (const [id, ds] of furnDraw) if (md0.furniture.some((f) => f.id === id)) out.looseFurniture.push(...ds);
}

/** Rahmen eines Möbels an seiner Bezugswand: Ursprung = Mitte der Rückseite, ux = Länge, uy = Tiefe (je 1 m, gebäudelokal) */
function poseOf(f: FpModelFurniture, ax: Axis, B: (p: FpModelPt) => PtM, deg: number): { o: PtM; ux: PtM; uy: PtM } {
  const oL = fpWallPoint(ax.w, f.t, f.offset);
  const o = B(oL);
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  const px = B([oL[0] + c, oL[1] + s]), py = B([oL[0] - s, oL[1] + c]);
  return { o, ux: { x: px.x - o.x, y: px.y - o.y }, uy: { x: py.x - o.x, y: py.y - o.y } };
}

/**
 * Symbol eines Möbels; null, wenn die gezeichneten Linien zu keiner Lage an der Bezugswand passen. Die Drehung des Modells
 * gilt, wenn der Umriss des Objekts dazu passt; sonst die Wandrichtung + k·90° (Modelle der Stufe 4 führen die Drehung nicht
 * bei jedem Möbel nach).
 */
function symbolOf(f: FpModelFurniture, ax: Axis, B: (p: FpModelPt) => PtM, ds: readonly FpDraw[], group: readonly FpModelFurniture[]): (PmSymbol & { deg: number }) | null {
  const oL = fpWallPoint(ax.w, f.t, f.offset);
  const o = B(oL);
  const wallDeg = (Math.atan2(ax.ey, ax.ex) * 180) / Math.PI;
  const reach = Math.max(...group.map((g) => Math.max(g.w, g.d))) + SYMBOL_SLACK_M;
  for (const deg of [f.rotation, wallDeg, wallDeg + 90, wallDeg + 180, wallDeg + 270]) {
    const rad = (deg * Math.PI) / 180;
    const c = Math.cos(rad), s = Math.sin(rad);
    const px = B([oL[0] + c, oL[1] + s]), py = B([oL[0] - s, oL[1] + c]);
    const ux = { x: px.x - o.x, y: px.y - o.y }, uy = { x: py.x - o.x, y: py.y - o.y };
    const det = ux.x * uy.y - ux.y * uy.x;
    if (Math.abs(det) < 1e-9) continue;
    const toLocal = (p: PtM): FpModelPt => {
      const dx = p.x - o.x, dy = p.y - o.y;
      return [(dx * uy.y - dy * uy.x) / det, (ux.x * dy - ux.y * dx) / det];
    };
    const shapes = ds.map((d) => ({ closed: d.k === 'poly', p: d.p.map(toLocal) }));
    const inBox = ([x, y]: FpModelPt, slack: number): boolean => Math.abs(x) <= f.w / 2 + slack && y >= -slack && y <= f.d + slack;
    // der Umriss des Objekts (Länge w längs x, Tiefe d längs y) ist als Fläche gezeichnet; Stühle und Couchtisch liegen darum
    const outline = shapes.some((sh) => sh.closed && sh.p.every((q) => inBox(q, SYMBOL_FIT_M)) && spanOf(sh.p, 0) >= f.w - 2 * SYMBOL_FIT_M && spanOf(sh.p, 1) >= f.d - 2 * SYMBOL_FIT_M);
    if (outline && shapes.every((sh) => sh.p.every((q) => inBox(q, reach)))) return { id: f.id, type: f.type, o, ux, uy, shapes, deg };
  }
  return null;
}
const spanOf = (p: readonly FpModelPt[], k: 0 | 1): number => Math.max(...p.map((q) => q[k])) - Math.min(...p.map((q) => q[k]));

/**
 * Zeichnung einer Variante aus dem Bauteilmodell; null ohne Modell, ohne `drawing` (Treppe und Symbole kommen von dort)
 * oder wenn ein Teilstück im rechtwinkligen Rahmen einer schiefen Ecke liegt (Stufen 1–3).
 */
export function drawFromModel(v: Pick<FpVariant, 'model' | 'drawing'>, edit?: PlanModelEdit): PlanModelDrawing | null {
  const parts = parseFpModel(v);
  const drawing = v.drawing;
  if (!parts || !drawing?.length) return null;
  if (parts.some((p) => p.skew?.rectified)) return null;
  const out: PlanModelDrawing = { walls: [], extraWalls: [], doors: [], windows: [], symbols: [], looseFurniture: [], core: [] };
  // `v` ist die Ausgangsfassung; mit `edit` wird die bearbeitete Fassung gezeichnet (gleiche Teilstücke, gleiche Reihenfolge)
  parts.forEach((md0, i) => partDrawing(md0, edit?.parts[i] ?? md0, drawing, out, edit));
  out.core = drawing.filter((d) => d.s === 'core');
  // Wandflächen und Möbel ohne Bauteilverweis (Aufzugsschacht, ältere Ergebnisse)
  out.extraWalls.push(...drawing.filter((d) => d.k === 'poly' && d.s.startsWith('wall') && !d.e));
  out.looseFurniture.push(...drawing.filter((d) => d.s === 'furniture' && !d.e));
  return out;
}

