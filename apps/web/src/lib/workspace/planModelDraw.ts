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

/** Wandstück aus dem Modell; `kind` = Wandart des Bauteils (Hinweis, warum es gesperrt ist) */
export interface PmWallPiece { id: string; dark: boolean; ring: PtM[]; kind?: FpModelWall['kind'] }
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
  /** Glied einer Gruppe (Stuhl, Couchtisch): Kennung des Hauptmöbels */
  group?: string;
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
/** Spiel, mit dem die Linien eines Glieds (Stuhl) in seinem Umriss liegen müssen */
const MEMBER_SLACK_M = 0.03;
/** Knoten gelten als berührt, wenn ein Wandende bzw. eine Wandachse so nah liegt (zusätzlich zur halben Wandstärke) */
const NODE_TOL_M = 0.02;
/** ein gezeichnetes Stück liegt im überstrichenen Band, wenn es mindestens so tief hineinragt */
const SWEEP_DEPTH_M = 0.01;
/** Schachtwände: größte halbe Stärke, die aus der Zeichnung übernommen wird */
const MAX_SHAFT_HALF_M = 0.2;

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
function partDrawing(md0: FpModel, md: FpModel, drawing: readonly FpDraw[], out: PlanModelDrawing, edit: PlanModelEdit | undefined, sweeps: Sweep[]): void {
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
  const ownPieces = (ax: Axis, half = ax.w.thickness / 2): PtM[][] =>
    wallPieces(ax.len, ax.w.thickness, gaps.get(ax.w.id) ?? []).map(([lo, hi]) => [at(ax, lo, -half), at(ax, hi, -half), at(ax, hi, half), at(ax, lo, half)]);
  const drawable = (w: FpModelWall, ax: Axis): boolean => w.kind !== 'virtuell' && w.kind !== 'schacht' && w.thickness > 0 && ax.len > 0;
  // Abgleich mit dem Generator: ein Stück aus dem Modell gilt, wenn er es genauso zeichnet. Wo er anders zeichnet, kennt das
  // Modell die Ursache nicht (Schnitt am Umriss des Blocks, überbrückter Schacht, Wandöffnung in älteren Ergebnissen) – dort gelten die
  // gezeichneten Stücke, und ein Stück nur im Modell entfällt
  const match = new Map<string, { own: PtM[][]; matched: boolean[]; extra: FpDraw[] }>();
  let complete = true;
  for (const ax of axes.values()) {
    const drawn = drawnByWall.get(ax.w.id) ?? [];
    if (!drawable(ax.w, ax)) { if (drawn.length) complete = false; continue; }
    const own = ownPieces(ax);
    const matched = own.map(() => false);
    const extra: FpDraw[] = [];
    for (const d of drawn) {
      const i = own.findIndex((r, k) => !matched[k] && sameRing(r, d.p, SAME_PIECE_M));
      if (i >= 0) matched[i] = true;
      else extra.push(d);
    }
    if (extra.length) complete = false;
    match.set(ax.w.id, { own, matched, extra });
  }
  for (const id of drawnByWall.keys()) if (!axes.has(id) && md0.walls.some((w) => w.id === id)) complete = false;
  // Bearbeitung (E0): Wände, deren Bauteil sich geändert hat, und ihre Nachbarn an berührten Knoten kommen ganz aus dem Modell;
  // gezeichnete Stücke im überstrichenen Band entfallen. Ist das Modell vollständig (jedes gezeichnete Stück hat sein Modellstück),
  // kommt die ganze Zeichnung aus dem Modell.
  const affected = edit ? editedWalls(md0, md, edit, B, drawnByWall, sweeps, complete) : new Set<string>();
  for (const ax of axes.values()) {
    const w = ax.w;
    const drawn = drawnByWall.get(w.id) ?? [];
    if (affected.has(w.id)) {
      drawnByWall.delete(w.id);
      // Schachtwand: aus dem Modell in der gezeichneten Stärke (das Modell führt sie dünner)
      if (w.kind === 'schacht' && ax.len > 0 && drawn.length) {
        const half = Math.min(MAX_SHAFT_HALF_M, Math.max(w.thickness / 2, ...drawn.flatMap((d) => d.p.map((p) => Math.abs(offsetOf(B, ax, p))))));
        for (const ring of ownPieces(ax, half)) out.walls.push({ id: w.id, dark: true, ring, kind: w.kind });
        continue;
      }
      if (!drawable(w, ax)) continue;
      for (const ring of match.get(w.id)?.own ?? ownPieces(ax)) out.walls.push({ id: w.id, dark: DARK_KINDS.has(w.kind), ring, kind: w.kind });
      continue;
    }
    const m = match.get(w.id);
    if (!m) continue;
    drawnByWall.delete(w.id);
    out.extraWalls.push(...m.extra);
    m.own.forEach((ring, i) => { if (m.matched[i]) out.walls.push({ id: w.id, dark: DARK_KINDS.has(w.kind), ring, kind: w.kind }); });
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
  const place = (f: FpModelFurniture, sym: PmSymbol & { deg: number }): void => {
    const now = edited.get(f.id);
    // nicht mehr im bearbeiteten Modell (entfernt, mit dem Hauptmöbel getauscht)
    if (md !== md0 && !now) return;
    const axN = now?.refWallId ? axes.get(now.refWallId) : undefined;
    // verschoben, gedreht oder an einer verschobenen Wand: gleicher Symbolinhalt, neuer Rahmen. Die Drehung des Symbols kann von der
    // des Modells abweichen (siehe symbolOf) – diese Abweichung bleibt erhalten, sonst stünde das Möbel gespiegelt hinter der Wand
    const { deg, ...base } = sym;
    if (now && axN && (now.t !== f.t || now.offset !== f.offset || now.rotation !== f.rotation || now.refWallId !== f.refWallId || (now.refWallId && edit?.touchedWalls.has(now.refWallId)))) {
      out.symbols.push({ ...base, ...poseOf(now, axN, B, now.rotation + (deg - f.rotation)) });
    } else out.symbols.push(base);
  };
  for (const f of md0.furniture) {
    const ds = furnDraw.get(f.id);
    if (!ds) continue;
    furnDraw.delete(f.id);
    if (edit?.removed.has(f.id) || catalog.has(f.id)) continue;
    // Glieder einer Gruppe (Stühle, Couchtisch) als eigene Symbole (E0): jede Linie, die ganz im Umriss eines Glieds liegt, gehört ihm
    const own: FpModelFurniture[] = [];
    const memberSyms: { m: FpModelFurniture; sym: PmSymbol & { deg: number } }[] = [];
    let rest = ds;
    for (const m of members.get(f.id) ?? []) {
      if (m.id === f.id) continue;
      const ax0m = m.refWallId ? axes0.get(m.refWallId) : undefined;
      // Umriss in der Drehung des Modells bzw. (Stufe 4 führt sie nicht immer nach) in Wandrichtung + k·90°: die mit den meisten Linien
      let mine: FpDraw[] = [];
      if (ax0m) {
        const wallDeg = (Math.atan2(ax0m.ey, ax0m.ex) * 180) / Math.PI;
        for (const deg of [m.rotation, wallDeg, wallDeg + 90, wallDeg + 180, wallDeg + 270]) {
          const ring = memberRing(m, ax0m, B0, deg);
          const hit = rest.filter((d) => d.p.every((q) => inConvex(q, ring, MEMBER_SLACK_M)));
          if (hit.length > mine.length) mine = hit;
        }
      }
      const sym = mine.length && ax0m ? symbolOf(m, ax0m, B0, mine, [m]) : null;
      if (!sym) { own.push(m); continue; }
      memberSyms.push({ m, sym });
      rest = rest.filter((d) => !mine.includes(d));
    }
    const ax0 = f.refWallId ? axes0.get(f.refWallId) : undefined;
    const sym = ax0 ? symbolOf(f, ax0, B0, rest, [f, ...own]) : null;
    if (!sym) { out.looseFurniture.push(...ds); continue; }
    place(f, sym);
    for (const { m, sym: ms } of memberSyms) if (!edit?.removed.has(m.id)) place(m, { ...ms, group: f.id });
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

/** überstrichenes Band einer geänderten Wand (gebäudelokal): `band` mit, `core` ohne die Endzugaben (für Stücke ohne Bauteil) */
interface Sweep { band: PtM[]; core: PtM[] }

/** Querlage eines gebäudelokalen Punkts zur Achse (links positiv) */
function offsetOf(B: (p: FpModelPt) => PtM, ax: Axis, p: PtM): number {
  const a = B(ax.w.a), b = B(ax.w.b);
  const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return ((p.x - a.x) * -(b.y - a.y) + (p.y - a.y) * (b.x - a.x)) / l;
}

/**
 * Wände eines bearbeiteten Teilstücks, die ganz aus dem Modell gezeichnet werden: geänderte (Lage, Stärke, Öffnungen, neu, entfernt),
 * Nachbarn an ihren Knoten (alte und neue Lage, auch durchlaufende Wände eines T-Stoßes) und Wände, deren gezeichnete Stücke in das
 * überstrichene Band ragen. Die Bänder kommen nach `sweeps` (für Stücke ohne Bauteilverweis). Vollständiges Modell: alle Wände.
 */
function editedWalls(md0: FpModel, md: FpModel, edit: PlanModelEdit, B: (p: FpModelPt) => PtM, drawnByWall: ReadonlyMap<string, FpDraw[]>, sweeps: Sweep[], complete: boolean): Set<string> {
  const before = new Map(md0.walls.map((w) => [w.id, w]));
  const now = new Map(md.walls.map((w) => [w.id, w]));
  const same = (a: FpModelWall, b: FpModelWall): boolean =>
    a.thickness === b.thickness && a.kind === b.kind && Math.abs(a.a[0] - b.a[0]) + Math.abs(a.a[1] - b.a[1]) + Math.abs(a.b[0] - b.b[0]) + Math.abs(a.b[1] - b.b[1]) < 1e-6;
  const changed = new Set<string>([...edit.touchedWalls].filter((id) => before.has(id) || now.has(id)));
  for (const [id, w0] of before) { const w = now.get(id); if (!w || !same(w0, w)) changed.add(id); }
  for (const id of now.keys()) if (!before.has(id)) changed.add(id);
  if (!changed.size) return complete ? new Set(now.keys()) : new Set();
  // Knoten und überstrichene Bänder
  const nodes: FpModelPt[] = [];
  const local: Sweep[] = [];
  for (const id of changed) {
    const vs = [before.get(id), now.get(id)].filter((w): w is FpModelWall => !!w);
    for (const w of vs) nodes.push(w.a, w.b);
    const band: PtM[] = [], core: PtM[] = [];
    for (const w of vs) {
      const ax = axisOf(w);
      if (!(ax.len > 0)) continue;
      const e = Math.max(w.thickness, 0.01) / 2;
      for (const [t, o] of [[-e, -e], [ax.len + e, -e], [ax.len + e, e], [-e, e]] as const) band.push(B(fpWallPoint(w, t, o)));
      for (const [t, o] of [[0, -e], [ax.len, -e], [ax.len, e], [0, e]] as const) core.push(B(fpWallPoint(w, t, o)));
    }
    if (band.length >= 3) local.push({ band: hull(band), core: hull(core) });
  }
  sweeps.push(...local);
  if (complete) return new Set(now.keys());
  const affected = new Set(changed);
  for (const w of md.walls) {
    if (affected.has(w.id)) continue;
    const ax = axisOf(w);
    const reach = w.thickness / 2 + NODE_TOL_M;
    const atNode = nodes.some((p) => {
      if (Math.hypot(p[0] - w.a[0], p[1] - w.a[1]) <= reach || Math.hypot(p[0] - w.b[0], p[1] - w.b[1]) <= reach) return true;
      if (!(ax.len > 0)) return false;
      const dx = p[0] - w.a[0], dy = p[1] - w.a[1];
      const t = dx * ax.ex + dy * ax.ey, o = -dx * ax.ey + dy * ax.ex;
      return Math.abs(o) <= reach && t >= -NODE_TOL_M && t <= ax.len + NODE_TOL_M;
    });
    if (atNode || (drawnByWall.get(w.id) ?? []).some((d) => local.some((sw) => penetrates(d.p, sw.band, SWEEP_DEPTH_M)))) affected.add(w.id);
  }
  return affected;
}

/** konvexe Hülle (monotone Kette), gegen den Uhrzeigersinn */
function hull(pts: readonly PtM[]): PtM[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: PtM, a: PtM, b: PtM): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: PtM[] = [], upper: PtM[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, q) <= 1e-12) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]!; while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, q) <= 1e-12) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** zwei Flächen überdecken sich mindestens `depth` tief (Trennachsen über die Kanten beider; für konvexe Flächen genau) */
export function penetrates(a: readonly PtM[], b: readonly PtM[], depth: number): boolean {
  if (a.length < 3 || b.length < 3) return false;
  for (const ring of [a, b]) {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
      const l = Math.hypot(q.x - p.x, q.y - p.y);
      if (l < 1e-9) continue;
      const nx = -(q.y - p.y) / l, ny = (q.x - p.x) / l;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const v of a) { const s = v.x * nx + v.y * ny; a0 = Math.min(a0, s); a1 = Math.max(a1, s); }
      for (const v of b) { const s = v.x * nx + v.y * ny; b0 = Math.min(b0, s); b1 = Math.max(b1, s); }
      if (Math.min(a1, b1) - Math.max(a0, b0) < depth) return false;
    }
  }
  return true;
}

/** Umriss eines Möbels (gebäudelokal) in der Lage des Modells */
function memberRing(f: FpModelFurniture, ax: Axis, B: (p: FpModelPt) => PtM, deg: number): PtM[] {
  const { o, ux, uy } = poseOf(f, ax, B, deg);
  const h = f.w / 2;
  return [[-h, 0], [h, 0], [h, f.d], [-h, f.d]].map(([x, y]) => ({ x: o.x + ux.x * x! + uy.x * y!, y: o.y + ux.y * x! + uy.y * y! }));
}
/** Punkt in der konvexen Fläche (beliebiger Umlaufsinn), mit Spiel */
function inConvex(p: PtM, ring: readonly PtM[], slack: number): boolean {
  let sign = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const c = ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / l;
    if (Math.abs(c) <= slack) continue;
    const sg = Math.sign(c);
    if (sign && sg !== sign) return false;
    sign = sg;
  }
  return true;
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
  const sweeps: Sweep[] = [];
  parts.forEach((md0, i) => partDrawing(md0, edit?.parts[i] ?? md0, drawing, out, edit, sweeps));
  out.core = drawing.filter((d) => d.s === 'core');
  // Wandflächen und Möbel ohne Bauteilverweis (Aufzugsschacht, ältere Ergebnisse); nach einer Bearbeitung entfallen die, die im
  // überstrichenen Band einer geänderten Wand liegen
  out.extraWalls.push(...drawing.filter((d) => d.k === 'poly' && d.s.startsWith('wall') && !d.e && !sweeps.some((sw) => penetrates(d.p, sw.core, SWEEP_DEPTH_M))));
  out.looseFurniture.push(...drawing.filter((d) => d.s === 'furniture' && !d.e));
  return out;
}

