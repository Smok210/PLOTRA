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

import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import { furnitureShapes, kitchenJoins, type ShapeJoins } from './planFurniture';
import { liningRing } from '@plotra/planedit/planGraph/match';
import { toModelPt } from '@plotra/planedit/planGraph/sync';
import { fpModelToBuilding, fpWallPoint, parseFpModel, type FpDraw, type FpModel, type FpModelDoor, type FpModelFurniture, type FpModelPt, type FpModelWall, type FpVariant, type PtM } from './floorPlanDto';

/** Wandstück aus dem Modell; `kind` = Wandart des Bauteils (Hinweis, warum es gesperrt ist) */
export interface PmWallPiece { id: string; dark: boolean; ring: PtM[]; kind?: FpModelWall['kind']; /** Vorsatzschale (model.linings) */ lining?: boolean }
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
  /**
   * Alle Wandflächen vereint (Ringe je Fläche, erster außen, weitere Löcher), nur zu füllen, zwischen Konturen und Einzelflächen
   * (Nutzer 12.12.2026: „Auf den Bildern sieht es immer noch nicht richtig aus“): stoßen zwei Wandflächen schräg aneinander, blieb
   * an der Naht eine Haarlinie der Kontur stehen; schmale eingeschlossene Spalten zwischen Wänden (Keil einer schiefen Ecke) sind
   * darin geschlossen
   */
  fills?: PtM[][][];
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
/** Kernwand (Nutzer 12.12.2026: „Kernwände durchgehend 25 cm“) */
export const CORE_WALL_M = 0.25;
/** Innenwand gedrehter Wohnungen an schiefen Ecken (Nutzer 12.12.2026) */
export const SKEW_INNER_WALL_M = 0.125;

/** Rechteck (4 Punkte, fast rechtwinklig) mittig auf Stärke t; andere Formen unverändert */
export function rethicken(p: readonly PtM[], t: number): PtM[] {
  if (p.length !== 4) return [...p];
  const e = (i: number) => ({ x: p[(i + 1) % 4]!.x - p[i % 4]!.x, y: p[(i + 1) % 4]!.y - p[i % 4]!.y });
  const L = (v: PtM) => Math.hypot(v.x, v.y);
  for (let i = 0; i < 4; i++) {
    const a = e(i), b = e(i + 1);
    if (Math.abs(a.x * b.x + a.y * b.y) > 0.03 * L(a) * L(b)) return [...p];
  }
  // kurze Seiten: i und i+2
  const i = L(e(0)) < L(e(1)) ? 0 : 1;
  const w = L(e(i));
  if (!(w > 0.03) || Math.abs(w - t) < 0.005 || w > 0.3) return [...p];
  const ux = e(i).x / w, uy = e(i).y / w, k = (t - w) / 2;
  const q = [...p];
  // Punkte i, i+1 bilden eine kurze Seite; i+2, i+3 die andere (umgekehrt laufend)
  q[i] = { x: p[i]!.x - ux * k, y: p[i]!.y - uy * k };
  q[(i + 1) % 4] = { x: p[(i + 1) % 4]!.x + ux * k, y: p[(i + 1) % 4]!.y + uy * k };
  q[(i + 2) % 4] = { x: p[(i + 2) % 4]!.x + ux * k, y: p[(i + 2) % 4]!.y + uy * k };
  q[(i + 3) % 4] = { x: p[(i + 3) % 4]!.x - ux * k, y: p[(i + 3) % 4]!.y - uy * k };
  return q;
}

interface Axis { w: FpModelWall; len: number; ex: number; ey: number }
const axisOf = (w: FpModelWall): Axis => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy);
  return { w, len, ex: len > 0 ? dx / len : 1, ey: len > 0 ? dy / len : 0 };
};

const STUB_ALIGN_MAX_M = 1.5;
const STUB_ALIGN_COS = Math.cos((10 * Math.PI) / 180);
/** so weit darf das Ende der fluchtenden Wand neben dem Knoten des Stücks liegen (T-Stoß an derselben Querwand kurz davor) */
const STUB_NODE_M = 0.1;
/** die fluchtende Wand muss so lang sein, dass ihr Ende ohne merkliche Drehung auf den Knoten rücken kann */
const STUB_HOST_MIN_M = 1;
function alignStubs(axes: Map<string, Axis>): void {
  const lin = () => [...axes.values()].filter((x) => (x.w.kind === 'innen' || x.w.kind === 'trenn') && x.len > 0);
  const d2 = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!);
  const done = new Set<string>();
  for (const s0 of [...lin()].sort((x, y) => x.len - y.len)) {
    const s = axes.get(s0.w.id)!;
    if (s.len > STUB_ALIGN_MAX_M || done.has(s.w.id)) continue;
    let best: { v: Axis; se: 'a' | 'b'; ve: 'a' | 'b'; c: number; d: number } | null = null;
    for (const v of lin()) {
      if (v.w.id === s.w.id || v.len < STUB_HOST_MIN_M || v.len <= s.len) continue;
      for (const se of ['a', 'b'] as const) for (const ve of ['a', 'b'] as const) {
        const d = d2(s.w[se], v.w[ve]);
        if (d > STUB_NODE_M) continue;
        const dx = ve === 'b' ? v.ex : -v.ex, dy = ve === 'b' ? v.ey : -v.ey;
        const sx = se === 'a' ? s.ex : -s.ex, sy = se === 'a' ? s.ey : -s.ey;
        const c = dx * sx + dy * sy;
        if (c < STUB_ALIGN_COS || (c > 1 - 1e-9 && d < 1e-6)) continue;
        if (!best || d < best.d - 1e-6 || (Math.abs(d - best.d) <= 1e-6 && c > best.c)) best = { v, se, ve, c, d };
      }
    }
    if (!best) continue;
    const n = s.w[best.se];
    // die lange Wand endet am Knoten des Stücks …
    const vw = { ...best.v.w, [best.ve]: [n[0]!, n[1]!] } as FpModelWall;
    const vx = axisOf(vw);
    axes.set(vw.id, vx);
    // … und das Stück setzt sie gerade fort
    const dx = best.ve === 'b' ? vx.ex : -vx.ex, dy = best.ve === 'b' ? vx.ey : -vx.ey;
    const far: [number, number] = [n[0]! + dx * s.len, n[1]! + dy * s.len];
    const sw = { ...s.w, a: best.se === 'a' ? s.w.a : far, b: best.se === 'a' ? far : s.w.b } as FpModelWall;
    axes.set(sw.id, axisOf(sw));
    done.add(sw.id).add(vw.id);
  }
}

/** Wandstücke [von, bis] längs der Achse (m ab a) zwischen den Öffnungen, Enden um die halbe Stärke (bzw. extA/extB) verlängert */
export function wallPieces(len: number, thickness: number, gaps: readonly { lo: number; hi: number }[], extA = thickness / 2, extB = thickness / 2): [number, number][] {
  const lo = -extA, hi = len + extB;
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
function partDrawing(md0: FpModel, md: FpModel, drawing: readonly FpDraw[], out: PlanModelDrawing, edit: PlanModelEdit | undefined, sweeps: Sweep[], openings: PtM[][] = []): void {
  const extraFrom = out.extraWalls.length;
  const B = (p: FpModelPt): PtM => fpModelToBuilding(md.frame, p);
  const axes = new Map<string, Axis>();
  for (const w of md.walls) axes.set(w.id, axisOf(w));
  // gedrehte Wohnungen: ein kurzes Wandstück, das eine Innen-/Trennwand am selben Knoten fast fluchtend fortsetzt, gehört oft zum Raster
  // eines anderen Raums (Abstell, Bad) und steht wenige Grad schräg zu ihr – gerade gezeichnet entstünde am Knoten ein Knick mit Kerbe
  // (Nutzer 12.12.2026, Abstell an der Diele). Es übernimmt die Flucht der längeren Wand; der Knoten bleibt, das freie Ende rückt um
  // höchstens Länge · sin 10°.
  if (md0.skew && !md0.skew.rectified && !(md0.skew.stage === 3) && md0.wallsFromModel !== true) {
    // Innenwände werden dort 12,5 cm stark gezeichnet: auch die Anschlüsse (Verlängerung, Gehrung) mit dieser Stärke rechnen, sonst bleibt
    // an jedem Stoß eine Kerbe von gut 1 cm
    for (const [id, x] of axes) if (x.w.kind === 'innen' && x.w.thickness > 0 && x.w.thickness !== SKEW_INNER_WALL_M) axes.set(id, { ...x, w: { ...x.w, thickness: SKEW_INNER_WALL_M } });
    alignStubs(axes);
  }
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

  // Wände (Vorsatzschalen kommen aus model.linings, ihre gezeichneten Flächen entfallen)
  const drawnByWall = new Map<string, FpDraw[]>();
  for (const d of drawing) if (d.k === 'poly' && d.s.startsWith('wall') && d.e && d.art !== 'vorsatz') drawnByWall.set(d.e, [...(drawnByWall.get(d.e) ?? []), d]);
  const ring = (ax: Axis, lo: number, hi: number, half: number): PtM[] => [at(ax, lo, -half), at(ax, hi, -half), at(ax, hi, half), at(ax, lo, half)];
  const ownPieces = (ax: Axis, half = ax.w.thickness / 2): PtM[][] =>
    wallPieces(ax.len, ax.w.thickness, gaps.get(ax.w.id) ?? []).map(([lo, hi]) => ring(ax, lo, hi, half));
  const drawable = (w: FpModelWall, ax: Axis): boolean => w.kind !== 'virtuell' && w.kind !== 'schacht' && w.thickness > 0 && ax.len > 0;
  // Schachtwände: das Modell führt sie dünner als die Zeichnung – gezeichnet in der gezeichneten Stärke
  const shaftHalf = (ax: Axis, drawn: readonly FpDraw[]): number =>
    Math.min(MAX_SHAFT_HALF_M, Math.max(ax.w.thickness / 2, ...drawn.flatMap((d) => d.p.map((p) => Math.abs(offsetOf(B, ax, p))))));
  // Eckanschluss (Dok. 56): an einem Knoten reicht das Stück um die halbe Stärke der querenden bzw. anschließenden Wand über den
  // Achsschnitt hinaus (L-, T- und Kreuzstoß geschlossen), an einem freien Ende und am geraden Stoß nicht
  const solidAxes = [...axes.values()].filter((x) => x.w.kind !== 'virtuell' && x.w.thickness > 0 && x.len > 0);
  // an einem schrägen Stoß endet das Stück nicht rechtwinklig, sondern längs der Fläche der querenden Wand (Gehrung): sonst ragt eine
  // Ecke über die Wand hinaus bzw. bleibt eine Kerbe (Nutzer 28.11.2026, verzerrte Treppenhauswand)
  const jointPieces = (ax: Axis, half: number): PtM[][] => {
    const extA = jointExt(solidAxes, ax, 'a'), extB = jointExt(solidAxes, ax, 'b');
    const cutA = jointCut(solidAxes, ax, 'a', half), cutB = jointCut(solidAxes, ax, 'b', half);
    return wallPieces(ax.len, ax.w.thickness, gaps.get(ax.w.id) ?? [], extA, extB).map(([lo, hi]) => {
      const atA = Math.abs(lo + extA) < 1e-9 && !!cutA, atB = Math.abs(hi - ax.len - extB) < 1e-9 && !!cutB;
      const l0 = atA ? -cutA!.reach[0] : lo, l1 = atA ? -cutA!.reach[1] : lo;
      const h0 = atB ? ax.len + cutB!.reach[0] : hi, h1 = atB ? ax.len + cutB!.reach[1] : hi;
      return [
        at(ax, l0, -half), at(ax, h0, -half), ...(atB && cutB!.c ? [B(cutB!.c)] : []),
        at(ax, h1, half), at(ax, l1, half), ...(atA && cutA!.c ? [B(cutA!.c)] : [])
      ];
    });
  };

  // Abgleich mit dem Generator. Deckt die Zeichnung jedes Modellstück einer Wand ab (Stücke mit Eckanschluss bzw. mit halber Stärke
  // an beiden Enden), kommt die Wand ganz aus dem Modell, und jedes gezeichnete Stück, das die Modellstücke abdecken, entfällt.
  // Sonst (Schnitt am Umriss des Blocks, überbrückter Schacht, Wandöffnung in älteren Ergebnissen) gilt der stückweise Abgleich: ein
  // Modellstück gilt, wenn der Generator es genauso zeichnet; die übrigen gezeichneten Stücke bleiben, ein Stück nur im Modell entfällt.
  const base = baseCoverage(md0, drawing, drawnByWall);
  // Stufe 3 im Gebäuderahmen (DTO 57): die Zeichnung des Generators ist Punkt für Punkt abgebildet (geknickte, geteilte Stücke), das
  // Modell gerade gerichtet – Wände ganz aus dem Modell, sonst läge die Zeichnung neben den Griffen des Editors (Nutzer 29.11.2026)
  // (ebenso das EG aus dem Regelgeschoss: ohne Zeichnung des Generators, Wände ganz aus dem Modell – groundFloorModel.ts)
  const stage3 = (md0.skew?.stage === 3 && !md0.skew.rectified) || md0.wallsFromModel === true;
  // Wohnungen, die an der schiefen Ecke gedreht bzw. verzerrt wurden (Stufen 1, 2, 4): die Zeichnung des Generators ist Punkt für
  // Punkt verschoben, Innen- und Trennwände wurden dabei keilförmig. Sie kommen ganz aus dem Modell, als gerade Wand gleicher Stärke,
  // Innenwände 12,5 cm (Nutzer 12.12.2026: „Wohnungswände … sollten niemals ihre Stärke dadurch ändern … als einfache gerade Wand
  // 12,5 cm dick neu gezeichnet werden“)
  const skewed = !!md0.skew && !md0.skew.rectified && !stage3;
  const straight = (w: FpModelWall): boolean => skewed && (w.kind === 'innen' || w.kind === 'trenn');
  const halfOf = (w: FpModelWall): number => (straight(w) && w.kind === 'innen' ? SKEW_INNER_WALL_M / 2 : w.thickness / 2);
  const match = new Map<string, { own: PtM[][]; matched: boolean[]; extra: FpDraw[] }>();
  for (const ax of axes.values()) {
    const drawn = drawnByWall.get(ax.w.id) ?? [];
    if (!drawable(ax.w, ax) || base.fromModel.has(ax.w.id)) continue;
    const own = ownPieces(ax);
    const matched = own.map(() => false);
    const extra: FpDraw[] = [];
    for (const d of drawn) {
      const i = own.findIndex((r, k) => !matched[k] && sameRing(r, d.p, SAME_PIECE_M));
      if (i >= 0) matched[i] = true;
      else if (!base.covered.has(d)) extra.push(d);
    }
    match.set(ax.w.id, { own, matched, extra });
  }
  // Bearbeitung (E0): Wände, deren Bauteil sich geändert hat, und ihre Nachbarn an berührten Knoten kommen ganz aus dem Modell;
  // gezeichnete Stücke im überstrichenen Band entfallen. Ist das Modell vollständig, kommt die ganze Zeichnung aus dem Modell.
  const affected = edit ? editedWalls(md0, md, edit, B, drawnByWall, sweeps, base.complete) : new Set<string>();
  for (const ax of axes.values()) {
    const w = ax.w;
    const drawn = drawnByWall.get(w.id) ?? [];
    // Stufe 3: auch die Schachtwand aus dem Modell (Nutzer 12.12.2026: die gezeichnete lag um 3° gegen die gerade Kernrückwand verdreht)
    const mode = (stage3 && (drawable(w, ax) || w.kind === 'schacht')) || (straight(w) && drawable(w, ax)) ? 'joint' : base.fromModel.get(w.id);
    if (affected.has(w.id) || mode) {
      drawnByWall.delete(w.id);
      if (!(ax.len > 0)) continue;
      if (w.kind === 'schacht') {
        if (drawn.length || mode) for (const r of (mode === 'joint' ? jointPieces : ownPieces)(ax, stage3 ? CORE_WALL_M / 2 : drawn.length ? shaftHalf(ax, drawn) : w.thickness / 2)) out.walls.push({ id: w.id, dark: true, ring: r, kind: w.kind });
        continue;
      }
      if (!drawable(w, ax)) continue;
      for (const r of mode === 'joint' || (affected.has(w.id) && !mode) ? jointPieces(ax, halfOf(w)) : ownPieces(ax)) out.walls.push({ id: w.id, dark: DARK_KINDS.has(w.kind), ring: r, kind: w.kind });
      // gezeichnete Stücke, die das Modell nicht abdeckt, bleiben (nur ohne Bearbeitung dieser Wand)
      if (!affected.has(w.id) && !stage3 && !straight(w)) out.extraWalls.push(...drawn.filter((d) => !base.covered.has(d)));
      continue;
    }
    const m = match.get(w.id);
    if (!m) continue;
    drawnByWall.delete(w.id);
    out.extraWalls.push(...m.extra);
    m.own.forEach((r, i) => { if (m.matched[i]) out.walls.push({ id: w.id, dark: DARK_KINDS.has(w.kind), ring: r, kind: w.kind }); });
  }
  // gezeichnete Wände ohne gezeichnetes Modellstück (Schachtwände, die eine andere Wand fortsetzen), soweit das Modell sie nicht abdeckt
  for (const [id, ds] of drawnByWall) if (axes.has(id)) out.extraWalls.push(...ds.filter((d) => !base.covered.has(d)));
  // Innenwand-Stücke der Zeichnung, die eine tragende Wand durchqueren (Wandlinie bis zum Rand eines ausgeblendeten Schachts),
  // enden an der Außenseite der ersten tragenden Wand – sonst steht ein Stummel in der Nachbarwohnung
  clipThroughHeavy(out, extraFrom, B, axes);
  // Kernwände durchgehend 25 cm (Nutzer 12.12.2026): gezeichnete Wandstücke im Kern (Aufzugs- und Schachtwände des Generators,
  // 16–20 cm) mittig auf Kernwandstärke
  out.extraWalls = out.extraWalls.map((d) => (d.s === 'wallCore' && d.k === 'poly' ? { ...d, p: rethicken(d.p, CORE_WALL_M) } : d));

  // Vorsatzschalen (Keile an schiefen Ecken) aus dem Modell; verschiebt sich ihre Wand, wandern sie mit, entfällt die Wand, entfallen sie
  const before = new Map(md0.walls.map((w) => [w.id, w]));
  for (const l of md.linings ?? []) {
    let dx = 0, dy = 0;
    if (l.wallId) {
      const w0 = before.get(l.wallId), w = md.walls.find((x) => x.id === l.wallId);
      if (w0 && !w) continue;
      if (w0 && w) {
        const a0 = axisOf(w0), a1 = axisOf(w);
        if (Math.abs(a0.ex * a1.ey - a0.ey * a1.ex) > 0.02) continue;
        const nx = -a0.ey, ny = a0.ex;
        const k = (w.a[0] - w0.a[0]) * nx + (w.a[1] - w0.a[1]) * ny;
        dx = nx * k; dy = ny * k;
      }
    }
    // nur der Teil vor der eigenen Wandfläche (wie die Flächenrechnung, match.ts): nach einer Knotenverschiebung ragt die Keilspitze
    // sonst sichtbar in den Nachbarraum
    const poly = l.poly.map(([x, y]) => [x + dx, y + dy] as [number, number]);
    // (ohne Bearbeitung unverändert wie gezeichnet: dort liegt eine überstehende Spitze ohnehin im Wandkörper)
    const rings = edit ? liningRing(md.walls, { wallId: l.wallId ?? null, poly }) : [[...poly, poly[0]!]];
    rings.forEach((r, i) => out.walls.push({ id: i ? `${l.id}~${i}` : l.id, dark: false, ring: r.slice(0, -1).map((q) => B(q)), lining: true }));
  }

  // Seite des Aufschlags: +1 = links der Achse a → b
  const roomAt = new Map<string, FpModelPt>();
  const roomType = new Map<string, string>();
  for (const r of md.rooms) { roomAt.set(r.id, r.at); roomType.set(r.id, r.type); }
  const sideOf = (ax: Axis, d: FpModelDoor): 1 | -1 => {
    if (d.swingInto === null) return 1;
    if (ax.w.roomLeft === d.swingInto && ax.w.roomRight !== d.swingInto) return 1;
    if (ax.w.roomRight === d.swingInto && ax.w.roomLeft !== d.swingInto) return -1;
    // Wand ohne Raumseiten (Kernwand): Seite aus dem Bezugspunkt eines Raums. Der Bezugspunkt eines verwinkelten Raums (L-förmige
    // Diele um die Kernecke) kann hinter dem Wandende auf der falschen Seite liegen – die Wohnungstür schlug dann ins Treppenhaus
    // (Nutzer 13.12.2026: „Wohnungstüren IMMER nach innen aufgehend“). Daher zuerst der Raum, dessen Bezugspunkt vor der Wand liegt,
    // bei gleichwertigen der Raum auf der anderen Seite (Podest, Flur: rechteckig, Bezugspunkt sicher), sonst wie bisher.
    const c = fpWallPoint(ax.w, d.t);
    const a0 = fpWallPoint(ax.w, 0);
    const sideAt = (p: FpModelPt): 1 | -1 => ((p[0] - c[0]) * -ax.ey + (p[1] - c[1]) * ax.ex >= 0 ? 1 : -1);
    const facing = (p: FpModelPt) => { const t = (p[0] - a0[0]) * ax.ex + (p[1] - a0[1]) * ax.ey; return t > -0.2 && t < ax.len + 0.2; };
    const p = roomAt.get(d.swingInto);
    const otherId = d.rooms.find((r) => r && r !== d.swingInto) ?? null;
    const q = otherId ? roomAt.get(otherId) : undefined;
    const qType = otherId ? roomType.get(otherId) : undefined;
    if (q && (qType === 'LANDING' || qType === 'FLUR_ALLG' || !p || !facing(p)) && facing(q)) return sideAt(q) === 1 ? -1 : 1;
    if (!p) return 1;
    return sideAt(p);
  };
  for (const d of md.doors) {
    const ax = axes.get(d.wallId);
    if (!ax) continue;
    const e = ax.w.thickness / 2;
    // Tür in der Kernwand: Podest- und Treppenhausfläche reichen in der Zeichnung bis zur Wandmitte, die Laibung stünde halb grau,
    // halb weiß (Nutzer 13.12.2026, Diele 12,3 m²) – die Öffnung ist über die ganze Wandstärke weiß wie jede andere Tür
    if (ax.w.kind === 'kern' && d.kind !== 'freisitz') {
      // an den Enden um die Strichbreite eingerückt: die Kanten der Laibung (Konturen der Wandstücke) bleiben sichtbar
      const h = d.width / 2 - 0.015, k = Math.max(e, CORE_WALL_M / 2);
      openings.push([at(ax, d.t - h, k), at(ax, d.t + h, k), at(ax, d.t + h, -k), at(ax, d.t - h, -k)]);
    }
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
  // Küchenzeilen über Eck bzw. in Flucht: aus dem Katalog gezeichnet, damit der Stoß ohne Trennlinie bleibt (Nutzer 13.12.2026)
  const joins = new Map<string, ShapeJoins>();
  for (const f of md.furniture) {
    if (f.type !== 'kuechenzeile') continue;
    const j = kitchenJoins(md, f);
    if (j) joins.set(f.id, j);
  }
  for (const id of joins.keys()) catalog.add(id);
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
      out.symbols.push({ id: f.id, type: f.type, ...poseOf(f, ax, B, f.rotation), shapes: furnitureShapes(f.type, f.w, f.d, joins.get(f.id)) });
    }
  }
  // Linien mit Verweis auf ein Möbel, das dieses Teilstück nicht kennt: bleiben für die anderen Teilstücke bzw. lose
  for (const [id, ds] of furnDraw) if (md0.furniture.some((f) => f.id === id)) out.looseFurniture.push(...ds);
}

/**
 * Abgleich der Ausgangsfassung mit der Zeichnung (je Teilstück und Zeichnung einmal gerechnet, siehe COVER_CACHE):
 * `fromModel` – Wände, deren Modellstücke die gezeichneten Wandflächen ganz abdecken ('joint' mit Eckanschluss, 'half' mit halber
 * Stärke an beiden Enden); `covered` – gezeichnete Stücke, die die Modellstücke dieser Wände ganz abdecken; `complete` – jedes
 * gezeichnete Stück mit Bauteil ist abgedeckt.
 */
interface BaseCoverage { fromModel: Map<string, 'joint' | 'half'>; covered: Set<FpDraw>; complete: boolean }
const COVER_CACHE = new WeakMap<readonly FpDraw[], Map<string, BaseCoverage>>();
function baseCoverage(md0: FpModel, drawing: readonly FpDraw[], drawnByWall: ReadonlyMap<string, FpDraw[]>): BaseCoverage {
  const key = JSON.stringify(md0.frame) + ':' + md0.walls.length + ':' + (md0.walls[0]?.id ?? '');
  let byPart = COVER_CACHE.get(drawing);
  const hit = byPart?.get(key);
  if (hit) return hit;
  const B = (p: FpModelPt): PtM => fpModelToBuilding(md0.frame, p);
  const axes = md0.walls.map(axisOf);
  const gaps = new Map<string, { lo: number; hi: number }[]>();
  for (const o of [...md0.doors, ...md0.windows, ...(md0.openings ?? [])]) gaps.set(o.wallId, [...(gaps.get(o.wallId) ?? []), { lo: o.t - o.width / 2, hi: o.t + o.width / 2 }]);
  const solid = axes.filter((x) => x.w.kind !== 'virtuell' && x.w.thickness > 0 && x.len > 0);
  const allDrawn = drawing.filter((d) => d.k === 'poly' && d.s.startsWith('wall') && d.art !== 'vorsatz' && d.p.length >= 3).map((d) => d.p);
  const drawnIdx = new SpatialIndex(allDrawn);
  const fromModel = new Map<string, 'joint' | 'half'>();
  const modelRings: PtM[][] = [];
  for (const ax of solid) {
    const w = ax.w;
    const drawn = drawnByWall.get(w.id) ?? [];
    if (!drawn.length) continue;
    let half = w.thickness / 2;
    if (w.kind === 'schacht') half = Math.min(MAX_SHAFT_HALF_M, Math.max(half, ...drawn.flatMap((d) => d.p.map((p) => Math.abs(offsetOf(B, ax, p))))));
    const g = gaps.get(w.id) ?? [];
    const ringOf = ([lo, hi]: [number, number]): PtM[] => [B(fpWallPoint(w, lo, -half)), B(fpWallPoint(w, hi, -half)), B(fpWallPoint(w, hi, half)), B(fpWallPoint(w, lo, half))];
    for (const [mode, pieces] of [['joint', wallPieces(ax.len, w.thickness, g, jointExt(solid, ax, 'a'), jointExt(solid, ax, 'b'))], ['half', wallPieces(ax.len, w.thickness, g)]] as const) {
      const rings = pieces.map(ringOf);
      if (rings.length && rings.every((r) => covers(drawnIdx, r))) { fromModel.set(w.id, mode); modelRings.push(...rings); break; }
    }
  }
  const modelIdx = new SpatialIndex(modelRings);
  const covered = new Set<FpDraw>();
  let complete = true;
  for (const [id, ds] of drawnByWall) {
    if (!md0.walls.some((w) => w.id === id)) continue;
    for (const d of ds) {
      if (covers(modelIdx, d.p)) covered.add(d);
      else complete = false;
    }
  }
  const res: BaseCoverage = { fromModel, covered, complete };
  if (!byPart) { byPart = new Map(); COVER_CACHE.set(drawing, byPart); }
  byPart.set(key, res);
  return res;
}

/**
 * Eckanschluss: wie weit ein Wandstück am Ende `end` über den Achspunkt hinausreicht – bis zur abgewandten Fläche der querenden bzw.
 * anschließenden Wand (L-, T-, Kreuzstoß; schräg um 1/|cos| länger). Liegt der Knoten an der abgewandten Fläche (halbierte Außenwand an
 * der Gebäudefuge, Schnitt am Umriss), endet das Stück dort. Ohne querende Wand (freies Ende, gerader Stoß): die eigene halbe Stärke.
 */
function jointExt(solid: readonly Axis[], ax: Axis, end: 'a' | 'b'): number {
  const p = ax.w[end];
  const ux = end === 'b' ? ax.ex : -ax.ex, uy = end === 'b' ? ax.ey : -ax.ey;
  let ext = -1;
  for (const o of solid) {
    if (o === ax || o.w.id === ax.w.id) continue;
    const nx = -o.ey, ny = o.ex;
    const k = ux * nx + uy * ny;
    if (Math.abs(k) < 0.2) continue;
    const dx = p[0] - o.w.a[0], dy = p[1] - o.w.a[1];
    const t = dx * o.ex + dy * o.ey, off = dx * nx + dy * ny;
    const h = o.w.thickness / 2;
    if (Math.abs(off) > h + NODE_TOL_M || t < -h - NODE_TOL_M || t > o.len + h + NODE_TOL_M) continue;
    ext = Math.max(ext, Math.max(0, (h - Math.sign(k) * off) / Math.abs(k)));
  }
  // freies Ende bzw. gerader Stoß: um die eigene halbe Stärke (wie der Generator)
  return ext < 0 ? ax.w.thickness / 2 : ext;
}

/**
 * Verschnitt am Ende `end` (Nutzer 28.11.2026: verzerrte Wände verschneiden sich sauber): alle Wandarme am Stoß werden um den
 * Achsschnitt C nach Winkel sortiert; jede Fläche des Stücks endet am Schnitt mit der zugewandten Fläche des Nachbararms auf ihrer
 * Seite. Das ergibt Gehrung an L-Ecken und Knicken, glatte T- und Kreuzstöße – bei jedem Winkel. Ergebnis: wie weit die Flächen
 * −half und +half über den Modellpunkt hinausreichen (längs der Achse nach außen) und der Stoßpunkt C, bis zu dem das Ende zwischen
 * den beiden Ecken reicht (jedes Stück deckt sein „Tortenstück“ des Stoßes – auch an zweigeteilten Durchlaufwänden bleibt keine
 * Lücke); null an einem freien Ende (dann gilt jointExt).
 */
function jointCut(solid: readonly Axis[], ax: Axis, end: 'a' | 'b', half: number): { reach: [number, number]; c: FpModelPt | null } | null {
  const p = ax.w[end];
  const ux = end === 'b' ? ax.ex : -ax.ex, uy = end === 'b' ? ax.ey : -ax.ey;
  const near = solid.filter((o) => {
    if (o === ax || o.w.id === ax.w.id) return false;
    const nx = -o.ey, ny = o.ex;
    const dx = p[0] - o.w.a[0], dy = p[1] - o.w.a[1];
    const t = dx * o.ex + dy * o.ey, off = dx * nx + dy * ny;
    const h = o.w.thickness / 2;
    return Math.abs(off) <= h + NODE_TOL_M && t >= -h - NODE_TOL_M && t <= o.len + h + NODE_TOL_M;
  });
  if (!near.length) return null;
  // Stoßpunkt: Achsschnitt mit der ersten querenden Wand, sonst der Modellpunkt (gerade Fortsetzung)
  let C: [number, number] = [p[0], p[1]];
  const crossing = near.find((o) => Math.abs(ux * -o.ey + uy * o.ex) >= 0.2);
  if (crossing) {
    const det = ux * crossing.ey - uy * crossing.ex;
    const s = ((crossing.w.a[0] - p[0]) * crossing.ey - (crossing.w.a[1] - p[1]) * crossing.ex) / det;
    C = [p[0] + ux * s, p[1] + uy * s];
  }
  // Arme: Richtung (von C weg), Punkt auf der Achse, halbe Stärke
  type Arm = { dx: number; dy: number; bx: number; by: number; h: number; own?: boolean; wall?: string };
  const arms: Arm[] = [{ dx: -ux, dy: -uy, bx: p[0], by: p[1], h: half, own: true }];
  for (const o of near) {
    const h = o.w.thickness / 2;
    const tC = (C[0] - o.w.a[0]) * o.ex + (C[1] - o.w.a[1]) * o.ey;
    const par = Math.abs(ux * -o.ey + uy * o.ex) < 0.2;
    if (par) {
      // gleichgerichtet: ein Arm vom näheren Ende weg
      const ta = Math.hypot(o.w.a[0] - p[0], o.w.a[1] - p[1]), tb = Math.hypot(o.w.b[0] - p[0], o.w.b[1] - p[1]);
      const sg = ta <= tb ? 1 : -1;
      arms.push({ dx: o.ex * sg, dy: o.ey * sg, bx: o.w.a[0], by: o.w.a[1], h, wall: o.w.id });
      continue;
    }
    // ein Arm nur, wo die Wand über den eigenen Wandkörper hinaus weiterläuft (Modellenden reichen am Eckstoß bis zur Außenfläche
    // der anderen Wand – das ist kein Weiterlaufen, sonst wäre die L-Ecke ein T-Stoß und die Außenecke fehlte)
    const k = Math.abs(ux * -o.ey + uy * o.ex) || 1;
    const beyond = half / k + 0.02;
    if (o.len - tC > beyond) arms.push({ dx: o.ex, dy: o.ey, bx: o.w.a[0], by: o.w.a[1], h, wall: o.w.id });
    if (tC > beyond) arms.push({ dx: -o.ex, dy: -o.ey, bx: o.w.a[0], by: o.w.a[1], h, wall: o.w.id });
  }
  if (arms.length < 2) return null;
  const ang = (a: Arm) => Math.atan2(a.dy, a.dx);
  const own = arms[0]!;
  const a0 = ang(own);
  const rel = (a: Arm) => { let r = ang(a) - a0; while (r <= 1e-9) r += 2 * Math.PI; while (r > 2 * Math.PI) r -= 2 * Math.PI; return r; };
  // Nachbarn: nur gleich starke oder stärkere Wände – eine dünne Innenwand, die an eine Ecke tragender Wände stößt, schneidet die Ecke
  // nicht an (sie endet an deren Flächen, die Außenecke bleibt geschlossen)
  const all = arms.slice(1);
  const strong = all.filter((a) => a.h >= half - 0.005);
  const others = (strong.length ? strong : all).sort((x, y) => rel(x) - rel(y));
  const ccw = others[0]!, cw = others[others.length - 1]!;
  // Fläche eines Arms: Gerade durch (Achspunkt + Normale·side·h) in Armrichtung; Normale = links der Armrichtung
  const face = (a: Arm, side: 1 | -1): { px: number; py: number; dx: number; dy: number } => ({ px: a.bx - a.dy * side * a.h, py: a.by + a.dx * side * a.h, dx: a.dx, dy: a.dy });
  const meet = (f: ReturnType<typeof face>, g: ReturnType<typeof face>): [number, number] | null => {
    const det = f.dx * g.dy - f.dy * g.dx;
    if (Math.abs(det) < 0.035) return null; // (fast) parallel: gerade Fortsetzung
    const s = ((g.px - f.px) * g.dy - (g.py - f.py) * g.dx) / det;
    return [f.px + f.dx * s, f.py + f.dy * s];
  };
  const cap = 3 * Math.max(half, ...arms.map((a) => a.h)) + 0.05;
  const reachOf = (X: [number, number] | null): number => {
    const r = X ? (X[0] - p[0]) * ux + (X[1] - p[1]) * uy : (C[0] - p[0]) * ux + (C[1] - p[1]) * uy;
    return Math.max(-cap, Math.min(cap, r));
  };
  // linke Fläche des eigenen Arms trifft die rechte Fläche des Nachbarn gegen den Uhrzeigersinn, rechte die linke im Uhrzeigersinn.
  // Fast gerade Fortsetzung (über 170°): Schnitt auf der Winkelhalbierenden durch C – die Flächen liefen sonst (versetzte Achsen,
  // ungleiche Stärken) erst weit draußen zusammen
  const corner = (side: 1 | -1, nb: Arm): [number, number] | null => {
    const f = face(own, side);
    if (own.dx * nb.dx + own.dy * nb.dy > -0.985) return meet(f, face(nb, side === 1 ? -1 : 1));
    // Winkelhalbierende: senkrecht zur Summe der Richtungen (bei 180° senkrecht zum eigenen Arm)
    let bx = own.dx - nb.dx, by = own.dy - nb.dy;
    const bl = Math.hypot(bx, by) || 1;
    bx /= bl; by /= bl;
    // Schnittlinie durch C senkrecht zu b
    return meet(f, { px: C[0], py: C[1], dx: -by, dy: bx });
  };
  const left = reachOf(corner(1, ccw));
  const right = reachOf(corner(-1, cw));
  // Armrichtung −u: links davon liegt am Ende b die Seite −half, am Ende a die Seite +half
  const reach: [number, number] = end === 'b' ? [left, right] : [right, left];
  // T-Stoß an einer durchlaufenden Wand (beide Nachbararme gehören zu ihr): ihr Körper deckt den Stoß – kein Punkt C (er läge sonst
  // z. B. in einer Fensteröffnung der Fassade frei)
  const through = ccw !== cw && !!ccw.wall && ccw.wall === cw.wall;
  return { reach, c: !through && Math.hypot(C[0] - p[0], C[1] - p[1]) <= cap ? [C[0], C[1]] : null };
}

const HEAVY_DRAWN: ReadonlySet<string> = new Set(['wallOuter', 'wallParty', 'wallCore']);
/** Abtastweite beim Kürzen durchlaufender Innenwand-Stücke */
const CLIP_STEP_M = 0.01;
/**
 * Innenwand-Stücke aus `drawing` (ab Index `from`), die eine tragende Wand durchqueren, enden an deren Außenseite: von dem Ende,
 * das der Achse ihres Bauteils näher liegt, bis zum Austritt aus der ersten tragenden Wand. Liegt das Stück ganz in der Wand, bleibt
 * es (unsichtbar unter der weißen Wandfläche); berührt es keine tragende Wand, bleibt es unverändert.
 */
function clipThroughHeavy(out: PlanModelDrawing, from: number, B: (p: FpModelPt) => PtM, axes: ReadonlyMap<string, Axis>): void {
  const heavy = [...out.walls.filter((w) => w.dark).map((w) => w.ring), ...out.extraWalls.filter((x) => HEAVY_DRAWN.has(x.s)).map((x) => x.p)];
  if (!heavy.length) return;
  const idx = new SpatialIndex(heavy);
  for (let i = from; i < out.extraWalls.length; i++) {
    const x = out.extraWalls[i]!;
    const ax = x.e ? axes.get(x.e) : undefined;
    if (x.s !== 'wallInner' || x.k !== 'poly' || x.p.length !== 4 || !ax) continue;
    const [p0, p1, p2, p3] = x.p as [PtM, PtM, PtM, PtM];
    // Mittellinie zwischen den Mitten der kurzen Seiten
    const long01 = dist(p0, p1) >= dist(p1, p2);
    const mid = (a: PtM, b: PtM): PtM => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    let s0 = long01 ? mid(p3, p0) : mid(p0, p1), s1 = long01 ? mid(p1, p2) : mid(p2, p3);
    const half = (long01 ? dist(p1, p2) : dist(p0, p1)) / 2;
    const L = dist(s0, s1);
    if (!(L > CLIP_STEP_M)) continue;
    // Ende näher an der Achse des Bauteils zuerst
    const a = B(ax.w.a), b = B(ax.w.b);
    const tOf = (p: PtM) => ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (ax.len || 1);
    const outside = (p: PtM) => { const t = tOf(p); return t < 0 ? -t : t > ax.len ? t - ax.len : 0; };
    if (outside(s1) < outside(s0)) [s0, s1] = [s1, s0];
    const ux = (s1.x - s0.x) / L, uy = (s1.y - s0.y) / L;
    const n = Math.ceil(L / CLIP_STEP_M);
    let entered = false, cut = -1;
    for (let k = 0; k <= n; k++) {
      const t = (L * k) / n;
      const inside = idx.has({ x: s0.x + ux * t, y: s0.y + uy * t }, 0);
      if (inside) entered = true;
      else if (entered) { cut = (L * (k - 1)) / n; break; }
    }
    if (cut < 0) continue;
    const e = { x: s0.x + ux * cut, y: s0.y + uy * cut }, nx = -uy * half, ny = ux * half;
    out.extraWalls[i] = { ...x, p: [{ x: s0.x + nx, y: s0.y + ny }, { x: e.x + nx, y: e.y + ny }, { x: e.x - nx, y: e.y - ny }, { x: s0.x - nx, y: s0.y - ny }] };
  }
}

/** schmaler Splitter: mindestens 1 m lang, mittlere Breite (Fläche / Länge) unter 4 cm */
function isSliver(p: readonly PtM[]): boolean {
  if (p.length < 3) return false;
  let a = 0, L = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i]!, r = p[(i + 1) % p.length]!;
    a += q.x * r.y - r.x * q.y;
    L = Math.max(L, dist(q, r));
  }
  return L >= 1 && Math.abs(a) / 2 / L < 0.04;
}

/** Punkt im Vieleck (gerade Anzahl Schnitte = außen) */
function inPoly(q: PtM, p: readonly PtM[]): boolean {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[i]!, b = p[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Abstand eines Punkts von einer Strecke */
function segDist(q: PtM, a: PtM, b: PtM): number {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
  const t = L2 > 1e-12 ? Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / L2)) : 0;
  return Math.hypot(q.x - a.x - t * dx, q.y - a.y - t * dy);
}

/** Länge, auf der zwei Vielecke eine Kante gemeinsam haben (gleiche Gerade, überlappend) */
function sharedEdge(p: readonly PtM[], q: readonly PtM[]): number {
  let best = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!, b = p[(i + 1) % p.length]!, L = dist(a, b);
    if (L < 1e-6) continue;
    const ux = (b.x - a.x) / L, uy = (b.y - a.y) / L;
    for (let j = 0; j < q.length; j++) {
      const c = q[j]!, d = q[(j + 1) % q.length]!;
      const off = (r: PtM) => Math.abs((r.x - a.x) * uy - (r.y - a.y) * ux);
      if (off(c) > 0.02 || off(d) > 0.02) continue;
      const t = (r: PtM) => (r.x - a.x) * ux + (r.y - a.y) * uy;
      const lo = Math.max(0, Math.min(t(c), t(d))), hi = Math.min(L, Math.max(t(c), t(d)));
      best = Math.max(best, hi - lo);
    }
  }
  return best;
}

/**
 * Podeste eines Treppenhauses, die aneinanderstoßen, als eine Fläche (Nutzer 13.12.2026: „Die beiden Podeste im Treppenhaus
 * sollten verbunden werden“ – die Trennlinie las sich wie eine Wand, an die die Wohnungstür schlägt). Podest = Kernfläche ohne
 * Linie darin (Treppenlauf: Stufen, Aufzug: Kreuz); gleiche Flächen doppelt bleiben einmal.
 */
function joinLandings(core: FpDraw[]): FpDraw[] {
  const lines = core.filter((d) => d.k === 'line' && d.p.length >= 2);
  const mid = (l: FpDraw) => ({ x: (l.p[0]!.x + l.p[l.p.length - 1]!.x) / 2, y: (l.p[0]!.y + l.p[l.p.length - 1]!.y) / 2 });
  const edgeDist = (q: PtM, p: readonly PtM[]) => Math.min(...p.map((a, i) => segDist(q, a, p[(i + 1) % p.length]!)));
  // Aufzugstür und Schwelle liegen als Linien knapp hinter der Podestkante, Stufen und Kreuz mitten in der Fläche
  const isLanding = (d: FpDraw) => d.k === 'poly' && d.s === 'core' && d.p.length >= 3 && !lines.some((l) => inPoly(mid(l), d.p) && edgeDist(mid(l), d.p) > 0.15);
  const same = (a: FpDraw, b: FpDraw) => a.p.length === b.p.length && a.p.every((q) => b.p.some((r) => dist(q, r) < 0.01));
  const out: FpDraw[] = [];
  const landings: FpDraw[] = [];
  let at = -1;
  for (const d of core) {
    if (!isLanding(d)) { out.push(d); continue; }
    if (at < 0) at = out.length;
    if (landings.some((l) => same(l, d))) continue;
    landings.push(d);
  }
  // zusammenwachsen lassen, solange zwei Podeste eine Kante von mindestens 0,5 m teilen
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < landings.length && !merged; i++) for (let j = i + 1; j < landings.length && !merged; j++) {
      if (sharedEdge(landings[i]!.p, landings[j]!.p) < 0.5) continue;
      const ring = (p: readonly PtM[]): Polygon => [[...p.map((q) => [q.x, q.y] as [number, number]), [p[0]!.x, p[0]!.y]]];
      let u: MultiPolygon;
      // Ecken des zweiten Podests, die knapp neben einer Kante des ersten liegen, auf die Kante legen (sonst bleibt ein Haarspalt)
      const a0 = landings[i]!.p;
      const snapped = landings[j]!.p.map((q) => {
        for (let k = 0; k < a0.length; k++) {
          const a = a0[k]!, b = a0[(k + 1) % a0.length]!, L = dist(a, b);
          if (L < 1e-6 || segDist(q, a, b) > 0.02) continue;
          const t = ((q.x - a.x) * (b.x - a.x) + (q.y - a.y) * (b.y - a.y)) / (L * L);
          return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
        }
        return q;
      });
      try { u = polygonClipping.union(ring(a0), ring(snapped)); } catch { continue; }
      if (u.length !== 1) continue;
      const pts = u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x: x!, y: y! }));
      // Punkte auf einer Geraden (Rest der gemeinsamen Kante) weglassen
      const clean = pts.filter((q, k) => { const a = pts[(k + pts.length - 1) % pts.length]!, b = pts[(k + 1) % pts.length]!; return Math.abs((q.x - a.x) * (b.y - a.y) - (q.y - a.y) * (b.x - a.x)) / Math.max(dist(a, b), 1e-9) > 0.005; });
      landings.splice(j, 1);
      landings[i] = { ...landings[i]!, p: clean };
      merged = true;
    }
  }
  out.splice(Math.max(at, 0), 0, ...landings);
  return out;
}

/** Flächen mit Rechteck um jede (für schnelle Punktabfragen) */
class SpatialIndex {
  readonly items: { ring: readonly PtM[]; x0: number; y0: number; x1: number; y1: number }[];
  /** zuletzt getroffene Fläche: benachbarte Abtastpunkte liegen fast immer in derselben (Laufzeit 14.12.2026) */
  private last = 0;
  constructor(rings: readonly (readonly PtM[])[]) {
    // schlichte Kopien: die Zeichnung kommt als reaktiver Zustand, jeder Punktzugriff im Abtasten lief sonst über den Proxy
    // (beim Öffnen der Grundrisse ≈ 0,4 s im Hauptthread, Messung 14.12.2026)
    this.items = rings.map((r) => {
      const ring = plainRing(r);
      return { ring, x0: Math.min(...ring.map((p) => p.x)), y0: Math.min(...ring.map((p) => p.y)), x1: Math.max(...ring.map((p) => p.x)), y1: Math.max(...ring.map((p) => p.y)) };
    });
  }
  private hit(it: SpatialIndex['items'][number], p: PtM, tol: number): boolean {
    if (p.x < it.x0 - tol || p.x > it.x1 + tol || p.y < it.y0 - tol || p.y > it.y1 + tol) return false;
    return pointInRing(p, it.ring) || ringDist(p, it.ring) <= tol;
  }
  /** liegt p in einer der Flächen oder höchstens `tol` daneben? */
  has(p: PtM, tol: number): boolean {
    const items = this.items;
    const first = items[this.last];
    if (first && this.hit(first, p, tol)) return true;
    for (let i = 0; i < items.length; i++) {
      if (i === this.last) continue;
      if (this.hit(items[i]!, p, tol)) {
        this.last = i;
        return true;
      }
    }
    return false;
  }
}
/** Punkte als schlichte Objekte (ohne reaktiven Proxy) */
function plainRing(ring: readonly PtM[]): PtM[] {
  const out: PtM[] = new Array(ring.length);
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    out[i] = { x: p.x, y: p.y };
  }
  return out;
}
/** Abtastweite und Toleranz der Abdeckungsprüfung */
const COVER_STEP_M = 0.04;
const COVER_TOL_M = 0.012;
/** deckt die Vereinigung der Flächen im Index die Fläche `ring` ab? (Abtastung im Fächer der Dreiecke, Rand mit Toleranz) */
function covers(idx: SpatialIndex, ring0: readonly PtM[]): boolean {
  const ring = plainRing(ring0);
  const p0 = ring[0]!;
  for (let i = 1; i + 1 < ring.length; i++) {
    const p1 = ring[i]!, p2 = ring[i + 1]!;
    const n = Math.max(1, Math.ceil(Math.max(dist(p0, p1), dist(p1, p2), dist(p0, p2)) / COVER_STEP_M));
    for (let a = 0; a <= n; a++) for (let b = 0; a + b <= n; b++) {
      const u = a / n, v = b / n, w = 1 - u - v;
      const q = { x: p0.x * w + p1.x * u + p2.x * v, y: p0.y * w + p1.y * u + p2.y * v };
      if (!idx.has(q, COVER_TOL_M)) return false;
    }
  }
  return true;
}
function pointInRing(p: PtM, ring: readonly PtM[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
function ringDist(p: PtM, ring: readonly PtM[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - ex * t, p.y - a.y - ey * t));
  }
  return best;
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

/** Zeichenstile des Kerns: Treppe/Aufzug, Rettungsweg im Hochhauskern, Türöffnungen, Schächte, Beschriftung (Dok. 81) */
export const CORE_STYLES: ReadonlySet<string> = new Set(['coreBase', 'core', 'escape', 'gap', 'shaft', 'label', 'coreWall']);

/**
 * Versatz der Kernzeichnung nach core.move: je Teilstück die Schritte, die die Bearbeitung zu `coreMoves` hinzugefügt hat; eine Form,
 * deren Schwerpunkt im Umriss des Kerns liegt, wandert um dessen Versatz (mehrere Schritte nacheinander). null = unverändert.
 */
function coreShift(parts: readonly FpModel[], edit: PlanModelEdit | undefined): (d: FpDraw) => FpDraw | null {
  const steps: { md: FpModel; box: [number, number, number, number]; d: FpModelPt }[] = [];
  parts.forEach((md0, i) => {
    const md = edit?.parts[i];
    if (!md?.coreMoves) return;
    for (const m of md.coreMoves.slice(md0.coreMoves?.length ?? 0)) steps.push({ md, ...m });
  });
  if (!steps.length) return () => null;
  return (d) => {
    if (!d.p.length) return null;
    let c: PtM = { x: d.p.reduce((s, q) => s + q.x, 0) / d.p.length, y: d.p.reduce((s, q) => s + q.y, 0) / d.p.length };
    let dx = 0, dy = 0;
    for (const st of steps) {
      const [mx, my] = toModelPt(st.md.frame, c);
      if (mx < st.box[0] - 0.3 || mx > st.box[2] + 0.3 || my < st.box[1] - 0.3 || my > st.box[3] + 0.3) continue;
      const o = fpModelToBuilding(st.md.frame, [0, 0]), q = fpModelToBuilding(st.md.frame, st.d);
      dx += q.x - o.x; dy += q.y - o.y;
      c = { x: c.x + q.x - o.x, y: c.y + q.y - o.y };
    }
    return dx || dy ? { ...d, p: d.p.map((q) => ({ x: q.x + dx, y: q.y + dy })) } : null;
  };
}

/**
 * Kernformen wandern als Gruppe: Formen, die sich berühren (Treppe, Podest, Aufzug, Schachtwände, Türen eines Treppenhauses), bekommen
 * alle den Versatz des Teils, der sich am weitesten bewegt. Einzeln nach dem Schwerpunkt geprüft blieb ein Teil knapp außerhalb des
 * Kastens stehen – der Kern riss in zwei Hälften (Nutzer 14.12.2026, Darmstadt). Übrige Formen (Wandflächen ohne Verweis), die ganz in
 * einer bewegten Gruppe liegen, wandern mit.
 */
export function groupedCoreShift(items: readonly FpDraw[], single: (d: FpDraw) => FpDraw | null): (d: FpDraw) => FpDraw | null {
  type Box = [number, number, number, number];
  const boxOf = (d: FpDraw): Box | null => {
    if (!d.p.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const q of d.p) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
    return [x0, y0, x1, y1];
  };
  const off = items.map((d): [number, number] => {
    const m = single(d);
    return m && m.p.length ? [m.p[0]!.x - d.p[0]!.x, m.p[0]!.y - d.p[0]!.y] : [0, 0];
  });
  if (!off.some(([dx, dy]) => dx || dy)) return single;
  const boxes = items.map(boxOf);
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const near = (a: Box, b: Box, e = 0.05) => a[0] <= b[2] + e && b[0] <= a[2] + e && a[1] <= b[3] + e && b[1] <= a[3] + e;
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) if (boxes[i] && boxes[j] && near(boxes[i]!, boxes[j]!)) parent[find(i)] = find(j);
  const grp = new Map<number, { d: [number, number]; box: Box }>();
  items.forEach((_, i) => {
    const r = find(i), b = boxes[i];
    if (!b) return;
    const g = grp.get(r) ?? { d: [0, 0] as [number, number], box: [...b] as Box };
    if (Math.hypot(off[i]![0], off[i]![1]) > Math.hypot(g.d[0], g.d[1])) g.d = off[i]!;
    g.box = [Math.min(g.box[0], b[0]), Math.min(g.box[1], b[1]), Math.max(g.box[2], b[2]), Math.max(g.box[3], b[3])];
    grp.set(r, g);
  });
  const index = new Map(items.map((d, i) => [d, i] as const));
  const moved = [...grp.values()].filter((g) => g.d[0] || g.d[1]);
  const apply = (d: FpDraw, [dx, dy]: [number, number]): FpDraw => ({ ...d, p: d.p.map((q) => ({ x: q.x + dx, y: q.y + dy })) });
  return (d) => {
    const i = index.get(d);
    if (i !== undefined) {
      const g = grp.get(find(i));
      return g && (g.d[0] || g.d[1]) ? apply(d, g.d) : null;
    }
    const b = boxOf(d);
    const g = b && moved.find((m) => b[0] >= m.box[0] - 0.05 && b[1] >= m.box[1] - 0.05 && b[2] <= m.box[2] + 0.05 && b[3] <= m.box[3] + 0.05);
    return g ? apply(d, g.d) : single(d);
  };
}

/**
 * Nutzer 29.11.2026 (Hochhauskern: „die Tür des Aufzugs wird nicht dargestellt“): Türen ohne Bauteil im Modell – Fahrschacht-Schiebetüren,
 * Treppenraumtür im Kern, Rauchschutztüren im Flur. Sie tragen keinen Verweis `e`; Wohnungstüren tragen ihn, seit die Zeichnung Verweise
 * hat. Ältere Zeichnungen ohne jeden Türverweis geben keine Kerntüren her (sonst doppelt zu den Türen aus dem Modell).
 */
const DOOR_REFS = new WeakMap<readonly FpDraw[], boolean>();
function isCoreDoor(d: FpDraw, drawing: readonly FpDraw[]): boolean {
  if ((d.s !== 'door' && d.s !== 'doorSwing') || d.e) return false;
  let refs = DOOR_REFS.get(drawing);
  if (refs === undefined) {
    refs = drawing.some((x) => (x.s === 'door' || x.s === 'doorSwing') && !!x.e);
    DOOR_REFS.set(drawing, refs);
  }
  return refs;
}

/**
 * Zeichnung einer Variante aus dem Bauteilmodell; null ohne Modell, ohne `drawing` (Treppe und Symbole kommen von dort)
 * oder wenn ein Teilstück im rechtwinkligen Rahmen einer schiefen Ecke liegt (Stufen 1–3).
 */
const NO_EDIT = {};
const DRAW_MEMO = new WeakMap<object, WeakMap<object, WeakMap<object, PlanModelDrawing | null>>>();
/**
 * Zeichnung einer Variante aus dem Bauteilmodell, gemerkt je Modell, Zeichnung und bearbeitetem Stand (Messung 14.12.2026: beim
 * Ziehen zeichnete jedes Bild alle Abschnitte aller Häuser neu, ~10 ms je Bild). Die bearbeiteten Teilstücke (`edit.parts`) entstehen
 * je Ergebnis von applyPlanOps neu und tragen damit den ganzen Stand (berührte, entfernte Wände, Katalog); die Zeichnung wird von
 * keinem Aufrufer verändert.
 */
export function drawFromModel(v: Pick<FpVariant, 'model' | 'drawing'>, edit?: PlanModelEdit): PlanModelDrawing | null {
  const m = v.model, dr = v.drawing;
  if (!m || typeof m !== 'object' || !dr) return drawFromModelRaw(v, edit);
  const k3 = (edit?.parts as object | undefined) ?? NO_EDIT;
  let byDr = DRAW_MEMO.get(m as object);
  if (!byDr) DRAW_MEMO.set(m as object, (byDr = new WeakMap()));
  let byEdit = byDr.get(dr);
  if (!byEdit) byDr.set(dr, (byEdit = new WeakMap()));
  if (byEdit.has(k3)) return byEdit.get(k3)!;
  const out = drawFromModelRaw(v, edit);
  byEdit.set(k3, out);
  return out;
}
function drawFromModelRaw(v: Pick<FpVariant, 'model' | 'drawing'>, edit?: PlanModelEdit): PlanModelDrawing | null {
  const parts = parseFpModel(v);
  const drawing = v.drawing;
  if (!parts || !drawing?.length) return null;
  if (parts.some((p) => p.skew?.rectified)) return null;
  const out: PlanModelDrawing = { walls: [], extraWalls: [], doors: [], windows: [], symbols: [], looseFurniture: [], core: [] };
  // `v` ist die Ausgangsfassung; mit `edit` wird die bearbeitete Fassung gezeichnet (gleiche Teilstücke, gleiche Reihenfolge)
  const sweeps: Sweep[] = [];
  const openings: PtM[][] = [];
  parts.forEach((md0, i) => partDrawing(md0, edit?.parts[i] ?? md0, drawing, out, edit, sweeps, openings));
  // Treppenhaus verschoben (core.move): Treppe, Podest, Aufzug und Aufzugswände der Zeichnung wandern mit
  const shift = groupedCoreShift(drawing.filter((d) => CORE_STYLES.has(d.s) || isCoreDoor(d, drawing)), coreShift(parts, edit));
  out.core = joinLandings(drawing.filter((d) => CORE_STYLES.has(d.s) || isCoreDoor(d, drawing)).map((d) => shift(d) ?? d));
  // Wandflächen und Möbel ohne Bauteilverweis (Aufzugsschacht, ältere Ergebnisse); nach einer Bearbeitung entfallen die, die im
  // überstrichenen Band einer geänderten Wand liegen
  for (const d of drawing) {
    if (d.k !== 'poly' || !d.s.startsWith('wall') || d.e) continue;
    // Keilsplitter älterer Ergebnisse (bis DTO 70 an schiefen Ecken): lang, im Mittel keine 4 cm breit, laufen spitz neben der
    // eigentlichen Wand aus – gezeichnet stand dort eine schräge Doppelkontur (Nutzer 13.12.2026, Keilwand mit Fenster)
    if (d.s !== 'wallCore' && isSliver(d.p)) continue;
    const moved = shift(d);
    if (moved) out.extraWalls.push(moved);
    else if (!sweeps.some((sw) => penetrates(d.p, sw.core, SWEEP_DEPTH_M))) out.extraWalls.push(d);
  }
  out.looseFurniture.push(...drawing.filter((d) => d.s === 'furniture' && !d.e));
  out.fills = wallFills([...out.walls.map((w) => w.ring), ...out.extraWalls.filter((x) => x.k === 'poly' && x.p.length >= 3).map((x) => x.p), ...openings]);
  return out;
}

/** Spalt zwischen Wänden, der als Wand gilt: mittlere Breite (2·Fläche/Umfang) und Fläche */
const GAP_WIDTH_M = 0.1;
const GAP_AREA_M2 = 0.6;
/** Wandflächen vereint, schmale Löcher geschlossen (PlanModelDrawing.fills) */
export function wallFills(rings: readonly PtM[][]): PtM[][][] {
  const area = (r: readonly (readonly number[])[]) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j]![0]! * r[i]![1]! - r[i]![0]! * r[j]![1]!; return Math.abs(a) / 2; };
  const perim = (r: readonly (readonly number[])[]) => r.reduce((t, p, i) => (i ? t + Math.hypot(p[0]! - r[i - 1]![0]!, p[1]! - r[i - 1]![1]!) : t), 0);
  const polys: Polygon[] = rings.filter((r) => r.length >= 3).map((r) => [[...r.map((p) => [Math.round(p.x * 1e5) / 1e5, Math.round(p.y * 1e5) / 1e5] as [number, number]), [Math.round(r[0]!.x * 1e5) / 1e5, Math.round(r[0]!.y * 1e5) / 1e5]]]);
  if (!polys.length) return [];
  let u: MultiPolygon;
  try {
    u = polygonClipping.union(polys[0]!, ...polys.slice(1));
  } catch {
    return [];
  }
  const thin = (r: readonly (readonly number[])[]) => { const a = area(r); return a < GAP_AREA_M2 && (2 * a) / Math.max(perim(r), 1e-9) < GAP_WIDTH_M; };
  return u.map((pg) => pg.filter((r, i) => i === 0 || !thin(r)).map((r) => r.slice(0, -1).map(([x, y]) => ({ x: x!, y: y! }))));
}

