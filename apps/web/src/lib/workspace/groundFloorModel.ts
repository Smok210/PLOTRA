// Erdgeschoss als bearbeitbarer Grundriss (Nutzer 09.12.2026: „Die Erdgeschoss-Grundrisse sollten sich bearbeiten lassen wie die
// Obergeschosse auch“). Aus dem regelbasierten EG-Plan (groundFloorPlan.ts) entsteht je Abschnitt eine Variante mit Bauteilmodell
// im Rahmen des Regelgeschosses darüber – derselbe Editor (planEdit/planGraph) arbeitet dann auf ihr wie auf den Obergeschossen:
//   – Außenwände und Fenster aus dem Modell des Regelgeschosses (gleiche Lage, Stärke und Fenster wie darüber; an Türen des EG keine),
//   – Trenn- und Kernwände des EG (Wandachse auf der Raumgrenze, an der Außenwand bis zu deren Achse verlängert),
//   – Räume aus den Flächen zwischen den Wänden (planGraph), Art und Name aus dem EG-Raum an derselben Stelle,
//   – Türen aus der Zeichnung des EG (groundFloorDraw.ts), Kernzeichnung (Treppe, Aufzug) als `drawing`.
// Gewerbeeinheiten sind „Wohnungen“ des Modells (je Einheit mit ihrem WC), die Nebenräume samt Foyer eine gemeinsame. Gespeichert
// wird die Bearbeitung unter der Abschnittsnummer EG_BLOCK + Abschnitt (floorplan_edits.block_index), getrennt vom Regelgeschoss.
import { derivedKey } from './derivedKey';
import type { FpDraw, FpModel, FpModelDoor, FpModelOpening, FpModelRoom, FpModelWall, FpModelWindow, FpUnit, FpVariant, PtM } from './floorPlanDto';
import { parseFpModel } from './floorPlanDto';
import type { PlanOp } from './planEdit';
import { faceSeed, graphAndFaces, type Face } from '../planGraph/faces';
import { toBuilding, toModelPt } from '../planGraph/sync';
import type { GroundFloorPlan, GroundRoom, GroundRoomKind } from './groundFloorPlan';
import { groundFloorDrawing } from './groundFloorDraw';
import { drawFromModel } from './planModelDraw';
import { commercialGroundBlocks, groundFloorOf, hasGroundFloorPlan } from './groundFloorOf';
import { outerWallThickness } from './outerWall';
import type { BuildingObject, PlotraObject } from '../types';
import { pointInRing, type P } from './floorPlan';
import polygonClipping, { type Polygon } from 'polygon-clipping';

const area2 = (r: readonly (readonly number[])[]): number => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j]![0]! * r[i]![1]! - r[i]![0]! * r[j]![1]!; return a; };

import { EG_BLOCK } from './groundBlock';
import { plansWithCoreMoves } from './coreMoves';
export { EG_BLOCK, isGroundBlock } from './groundBlock';

type Plans = readonly { blockIndex: number; variant: FpVariant }[];
type Pt = [number, number];

const TYPE: Record<GroundRoomKind, string> = { commercial: 'GEWERBE', foyer: 'FOYER', waste: 'MUELL', pram: 'KINDERWAGEN', bike: 'FAHRRAD', utility: 'HAUSANSCHLUSS', technical: 'TECHNIK', storage: 'NEBENRAUM', sanitary: 'WC', ramp: 'RAMPE' };
const LABEL: Record<GroundRoomKind, string> = { commercial: 'Gewerbe', foyer: 'Eingangshalle', waste: 'Müllraum', pram: 'Kinderwagenraum', bike: 'Fahrradraum', utility: 'Hausanschluss', technical: 'Technik', storage: 'Nebenraum', sanitary: 'WC / Teeküche', ramp: 'Rampe' };

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];
const len = (a: Pt) => Math.hypot(a[0], a[1]);
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const rp = (p: Pt): Pt => [r4(p[0]), r4(p[1])];
/** Abstand von p zur Geraden durch a–b und Lage längs (0..1 auf der Strecke) */
function lineDist(p: Pt, a: Pt, b: Pt): { d: number; s: number; L: number } {
  const ab = sub(b, a), L = len(ab) || 1;
  return { d: Math.abs(cross(ab, sub(p, a))) / L, s: dot(sub(p, a), ab) / (L * L), L };
}
/** Schnitt der Geraden p+u·t mit der Geraden a–b */
function hit(p: Pt, u: Pt, a: Pt, b: Pt): Pt | null {
  const v = sub(b, a), den = cross(u, v);
  if (Math.abs(den) < 1e-9) return null;
  const t = cross(sub(a, p), v) / den;
  return [p[0] + u[0] * t, p[1] + u[1] * t];
}

/**
 * EG-Varianten je Abschnitt mit Gewerbe-EG (Abschnittsnummer EG_BLOCK + Abschnitt); Abschnitte, deren Regelgeschoss kein einfaches
 * Modell hat (mehrere Teilstücke, schiefe Ecke), fehlen – dort bleibt das EG ein reines Anzeigeblatt.
 */
type Seg = { a: Pt; b: Pt; t: number; core: boolean };
/**
 * Wandstücke an ihren Knoten ordnen (Nutzer 16.12.2026: „Versätze bei Zweispännern löschen“): zwei fluchtende Stücke gleicher Art und
 * Stärke, an deren Stoß keine dritte Wand endet, werden eine Wand (sonst stand ein Stummel von 12 cm ohne Raum in der Kernwand); eine
 * Wand, an deren Innerem eine andere endet (T-Stoß), wird dort geteilt – sonst lag die Wand der Halle zu Müll- und Kinderwagenraum mit der
 * zum Treppenraum in einem Stück und wurde mit ihr offen.
 */
function joinAndSplit(ws: Seg[]): Seg[] {
  const TOL = 0.03;
  const out = ws.map((w) => ({ ...w }));
  const same = (p: Pt, q: Pt) => len(sub(p, q)) < TOL;
  const dirOf = (w: Seg): Pt => { const d = sub(w.b, w.a), L = len(d) || 1; return [d[0] / L, d[1] / L]; };
  const endsAt = (p: Pt, skip: Seg[]) => out.filter((o) => !skip.includes(o) && (same(o.a, p) || same(o.b, p)));
  const passes = (p: Pt, skip: Seg[]) => out.some((o) => { if (skip.includes(o)) return false; const q = lineDist(p, o.a, o.b); return q.d < TOL && q.s > 0.01 && q.s < 0.99; });
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < out.length && !again; i++)
      for (let j = 0; j < out.length && !again; j++) {
        if (i === j) continue;
        const s = out[i]!, o = out[j]!;
        if (s.core !== o.core || Math.abs(s.t - o.t) > 1e-3 || Math.abs(cross(dirOf(s), dirOf(o))) > 0.01) continue;
        // Stoß: Ende von s = Anfang/Ende von o, Richtungen fortgesetzt
        const pairs: [Pt, Pt, Pt][] = [];
        if (same(s.b, o.a)) pairs.push([s.a, s.b, o.b]);
        else if (same(s.b, o.b)) pairs.push([s.a, s.b, o.a]);
        if (!pairs.length) continue;
        const [a, m, b] = pairs[0]!;
        const d1 = sub(m, a), d2 = sub(b, m);
        if (d1[0] * d2[0] + d1[1] * d2[1] <= 0) continue;
        if (endsAt(m, [s, o]).length || passes(m, [s, o])) continue;
        out.splice(Math.max(i, j), 1);
        out.splice(Math.min(i, j), 1, { ...s, a: rp(a), b: rp(b) });
        again = true;
      }
  }
  // T-Stöße: Enden anderer Wände im Inneren einer Wand teilen sie
  const res: Seg[] = [];
  for (const w of out) {
    const L = len(sub(w.b, w.a));
    const ts = out.filter((o) => o !== w).flatMap((o) => [o.a, o.b]).map((p) => ({ p, q: lineDist(p, w.a, w.b) })).filter(({ q }) => q.d < TOL && q.s * L > 0.1 && (1 - q.s) * L > 0.1).map(({ q }) => q.s).sort((x, y) => x - y);
    let t0 = 0;
    const at = (t: number): Pt => rp([w.a[0] + (w.b[0] - w.a[0]) * t, w.a[1] + (w.b[1] - w.a[1]) * t]);
    for (const t of ts) { if ((t - t0) * L < 0.1) continue; res.push({ ...w, a: t0 ? at(t0) : w.a, b: at(t) }); t0 = t; }
    res.push({ ...w, a: t0 ? at(t0) : w.a, b: w.b });
  }
  return res;
}

/** Teilweise überdeckende Stücke auf einer Linie vereinigen (siehe groundVariant); `eg` wird verändert */
function mergeCollinear(eg: Seg[]): void {
  const TOL = 0.02;
  const along = (s: Seg, p: Pt): number => { const d = sub(s.b, s.a), L = len(d); return ((p[0] - s.a[0]) * d[0] + (p[1] - s.a[1]) * d[1]) / L; };
  const onLine = (s: Seg, o: Seg): boolean => {
    const d = sub(s.b, s.a), e = sub(o.b, o.a);
    if (Math.abs(cross(d, e)) / (len(d) * len(e)) > 0.01) return false;
    return [o.a, o.b].every((p) => Math.abs(cross(d, sub(p, s.a))) / len(d) < TOL);
  };
  const at = (s: Seg, t: number): Pt => { const d = sub(s.b, s.a), L = len(d); return rp([s.a[0] + (d[0] / L) * t, s.a[1] + (d[1] / L) * t]); };
  const made = new Set<Seg>();
  const ends0 = new Map<Seg, Pt[]>();
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < eg.length && !again; i++) {
      for (let j = i + 1; j < eg.length && !again; j++) {
        const s = eg[i]!, o = eg[j]!;
        if (!onLine(s, o)) continue;
        const L = len(sub(s.b, s.a));
        const t0 = Math.min(along(s, o.a), along(s, o.b)), t1 = Math.max(along(s, o.a), along(s, o.b));
        const ov = Math.min(L, t1) - Math.max(0, t0);
        if (ov <= TOL) continue;
        // ganz enthalten: bleibt für den Filter unten (Stärke und Kern gehen auf die längere über)
        if ((t0 >= -1e-3 && t1 <= L + 1e-3) || (t0 <= 1e-3 && t1 >= L - 1e-3)) continue;
        const out: Seg[] = [];
        if (s.core !== o.core) {
          // Kern bleibt, die andere Wand nur außerhalb des Kerns
          const core = s.core ? s : o, rest = s.core ? o : s;
          const c0 = Math.min(along(rest, core.a), along(rest, core.b)), c1 = Math.max(along(rest, core.a), along(rest, core.b));
          const RL = len(sub(rest.b, rest.a));
          out.push(core);
          if (c0 > 0.05) out.push({ ...rest, a: rest.a, b: at(rest, c0) });
          if (c1 < RL - 0.05) out.push({ ...rest, a: at(rest, c1), b: rest.b });
        } else {
          // (alte Enden bleiben Knoten: Querwände schlossen dort über die Endpunkt-Toleranz an)
          const ends = [...(ends0.get(s) ?? [s.a, s.b]), ...(ends0.get(o) ?? [o.a, o.b])];
          const m: Seg = { a: at(s, Math.min(0, t0)), b: at(s, Math.max(L, t1)), t: Math.max(s.t, o.t), core: s.core };
          ends0.set(m, ends);
          out.push(m);
        }
        eg.splice(j, 1);
        eg.splice(i, 1, ...out);
        for (const x of out) made.add(x);
        again = true;
      }
    }
  }
  // vereinigte Stücke an den Stößen anderer Wände teilen (je Raum eine Wand, wie im Regelgeschoss)
  for (const s of [...made]) {
    if (!eg.includes(s) || s.core) continue;
    const L = len(sub(s.b, s.a));
    const cuts = [...new Set([...eg.filter((o) => o !== s && !onLine(s, o)).flatMap((o) => [o.a, o.b]), ...(ends0.get(s) ?? [])].filter((p) => Math.abs(cross(sub(s.b, s.a), sub(p, s.a))) / L < TOL).map((p) => along(s, p)).filter((t) => t > 0.05 && t < L - 0.05).map((t) => Math.round(t * 1000) / 1000))].sort((x, y) => x - y);
    if (!cuts.length) continue;
    const ts = [0, ...cuts, L];
    const parts = ts.slice(1).map((t, k) => ({ ...s, a: k === 0 ? s.a : at(s, ts[k]!), b: k === ts.length - 2 ? s.b : at(s, t) }));
    eg.splice(eg.indexOf(s), 1, ...parts);
  }
}

/**
 * Freies Wandende knapp neben einer Kernecke (Trennwand des EG an der Außenseite der Kernwand statt an ihrer Achse, Spalt ≈ eine
 * Wandstärke – Nutzer 13.12.2026): ein kurzes Stück derselben Wand schließt den Spalt, sonst hingen die Räume beiderseits über den
 * Spalt zusammen (eingeschnürte Fläche: der Gang neben dem Kern gehörte zur Gewerbeeinheit, keine Wand ließ sich verschieben)
 */
function closeCoreGaps(eg: Seg[]): void {
  const touches = (p: Pt, self: Seg) => eg.some((o) => o !== self && ([o.a, o.b].some((q) => len(sub(q, p)) < 0.02) || lineDist(p, o.a, o.b).d < 0.02 && lineDist(p, o.a, o.b).s > 0.001 && lineDist(p, o.a, o.b).s < 0.999));
  const corners = eg.filter((o) => o.core).flatMap((o) => [o.a, o.b]);
  const add: Seg[] = [];
  for (const s of eg) {
    if (s.core) continue;
    for (const p of [s.a, s.b]) {
      if (touches(p, s)) continue;
      let best: Pt | null = null, bd = 0.35;
      for (const c of corners) { const d = len(sub(c, p)); if (d > 0.02 && d < bd) { bd = d; best = c; } }
      if (best) add.push({ a: rp(p), b: rp(best), t: s.t, core: false });
    }
  }
  eg.push(...add);
}

/**
 * Kernwand im EG verschoben (Nutzer 13.12.2026: „Auch Kernwände sollten sich verschieben lassen und automatisch in allen Geschossen
 * anpassen“): das Treppenhaus läuft durch alle Geschosse, die Operation gilt der gleichliegenden Kernwand des Regelgeschosses
 * (`upper`, bearbeiteter Stand). EG und UG leiten sich daraus neu ab. undefined: keine Operation an einer Kernwand (bleibt im EG);
 * null: Kernwand, aber keine Entsprechung oben bzw. eine andere Operation an ihr (abgelehnt).
 */
export function upperCoreOp(eg: FpVariant, upper: FpVariant, op: PlanOp): PlanOp | null | undefined {
  const id = 'id' in op && typeof op.id === 'string' ? op.id : null;
  const ep = (parseFpModel(eg) ?? [])[0];
  const w = id && ep ? ep.walls.find((x) => x.id === id) : undefined;
  if (!w || w.kind !== 'kern') return undefined;
  if (op.op !== 'core.move' && op.op !== 'wall.move') return null;
  const d = sub(w.b, w.a), L = len(d);
  if (!(L > 0)) return null;
  const same = (a: FpModel['frame'], b: FpModel['frame']) => JSON.stringify(a) === JSON.stringify(b);
  const ups = parseFpModel(upper) ?? [];
  let best: { id: string; sign: number; ov: number } | null = null;
  for (const p of [...ups.filter((x) => same(x.frame, ep!.frame)), ...ups.filter((x) => !same(x.frame, ep!.frame))]) {
    for (const o of p.walls) {
      if (o.kind !== 'kern') continue;
      const e = sub(o.b, o.a), M = len(e);
      if (!(M > 0) || Math.abs(cross(d, e)) / (L * M) > 0.02) continue;
      if ([o.a, o.b].some((q) => Math.abs(cross(d, sub(q, w.a))) / L > 0.05)) continue;
      const t0 = dot(sub(o.a, w.a), d) / L, t1 = dot(sub(o.b, w.a), d) / L;
      const ov = Math.min(L, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1));
      if (ov > 0.05 && (!best || ov > best.ov)) best = { id: o.id, sign: Math.sign(dot(d, e)), ov };
    }
    if (best) break;
  }
  if (!best) return null;
  return op.op === 'core.move' ? { op: 'core.move', id: best.id, delta: op.delta * best.sign } : { op: 'wall.move', id: best.id, delta: op.delta * best.sign };
}

export function groundFloorVariants(gp: GroundFloorPlan, plans0: Plans, wallT: number): { blockIndex: number; variant: FpVariant }[] {
  // Kern im Regelgeschoss verschoben: Treppe und Podest an der neuen Lage (coreMoves.ts)
  const plans = plansWithCoreMoves(plans0);
  const drw = groundFloorDrawing(gp, plans, wallT);
  const out: { blockIndex: number; variant: FpVariant }[] = [];
  for (const bl of gp.blocks) {
    if (bl.blockIndex === undefined) continue;
    const up = plans.find((p) => p.blockIndex === bl.blockIndex);
    const parts = up ? parseFpModel(up.variant) : null;
    if (!up || !parts || parts.length !== 1 || parts[0]!.skew?.rectified) continue;
    const v = groundVariant(bl, up.variant, parts[0]!, drw);
    if (v) out.push({ blockIndex: EG_BLOCK + bl.blockIndex, variant: v });
  }
  // Gewerbeeinheiten über das ganze Haus nummerieren (der EG-Plan zählt je Abschnitt: „Gewerbe 1“ stand sonst in jedem Abschnitt,
  // Browserprüfung 10.12.)
  // Raumnummern (R n.m) über das Haus eindeutig: Gewerbe n trägt n, die Allgemeinflächen folgen danach
  out.sort((a, b) => a.blockIndex - b.blockIndex);
  let k = 0;
  for (const o of out) {
    o.variant = { ...o.variant, units: o.variant.units.map((u) => {
      if (!u.name?.startsWith(LABEL.commercial)) return u;
      const name = `${LABEL.commercial} ${++k}`;
      return { ...u, name, no: k, rooms: u.rooms.map((r) => (r.label?.startsWith(LABEL.commercial) ? { ...r, label: name } : r)) };
    }) };
  }
  for (const o of out) o.variant = { ...o.variant, units: o.variant.units.map((u) => (u.no ? u : { ...u, no: ++k })) };
  return out;
}

function groundVariant(bl: GroundFloorPlan['blocks'][number], upper: FpVariant, part: FpModel, drw: ReturnType<typeof groundFloorDrawing>): FpVariant | null {
  const frame = part.frame;
  const M = (p: P): Pt => toModelPt(frame, { x: p[0], y: p[1] }) as Pt;
  const B = (p: Pt): PtM => toBuilding(frame, p as never);
  const inBlock = (p: PtM) => pointInRing([p.x, p.y], bl.outline) || bl.outline.some((q, i) => lineDist([p.x, p.y], q, bl.outline[(i + 1) % bl.outline.length]!).d < 0.4);

  // Außenwände und ihre Fenster wie im Regelgeschoss
  const outer: FpModelWall[] = part.walls.filter((w) => w.kind === 'aussen').map((w) => ({ id: w.id, a: w.a, b: w.b, thickness: w.thickness, kind: 'aussen', tragend: w.tragend, ...(w.facade ? { facade: w.facade } : {}) }));
  if (!outer.length) return null;

  // Wände des EG: doppelte (auch gegenläufige) und Stücke der Außenwand entfallen; Enden an der Außenwand bis zu deren Achse
  const eg: { a: Pt; b: Pt; t: number; core: boolean }[] = [];
  for (const w of bl.partitions) {
    let a = M(w.a), b = M(w.b);
    const u0 = sub(b, a), L0 = len(u0);
    if (L0 < 0.05) continue;
    const u: Pt = [u0[0] / L0, u0[1] / L0];
    const onOuter = outer.some((o) => { const da = lineDist(a, o.a, o.b), db = lineDist(b, o.a, o.b); const pad = 0.3 / da.L; return da.d < o.thickness / 2 + 0.06 && db.d < o.thickness / 2 + 0.06 && da.s > -pad && da.s < 1 + pad && db.s > -pad && db.s < 1 + pad && Math.abs(cross(u, sub(o.b, o.a))) / len(sub(o.b, o.a)) < 0.05; });
    if (onOuter) continue;
    const snap = (p: Pt, dir: Pt): Pt => {
      for (const o of outer) {
        const q = lineDist(p, o.a, o.b);
        const pad = (o.thickness + 0.1) / q.L;
        if (q.d < o.thickness / 2 + 0.08 && q.s > -pad && q.s < 1 + pad && Math.abs(cross(dir, sub(o.b, o.a))) / q.L > 0.3) {
          const x = hit(p, dir, o.a, o.b);
          if (x) return x;
        }
      }
      return p;
    };
    a = snap(a, u);
    b = snap(b, u);
    const same = eg.find((e) => (len(sub(e.a, a)) < 0.02 && len(sub(e.b, b)) < 0.02) || (len(sub(e.a, b)) < 0.02 && len(sub(e.b, a)) < 0.02));
    if (same) { same.t = Math.max(same.t, w.t); same.core ||= w.kind === 'core'; continue; }
    eg.push({ a: rp(a), b: rp(b), t: w.t, core: w.kind === 'core' });
  }
  // Stücke auf derselben Linie, die sich teilweise überdecken (Trennwand des Regelgeschosses über zwei EG-Räume, deren eigene Wände
  // daneben auf derselben Achse liegen – Nutzer 13.12.2026: „Nicht alle Wände im EG lassen sich verschieben“, zwei Wände übereinander
  // sperrten einander): zu einer Wand vereinigt, an den Stößen anderer Wände geteilt. Eine Kernwand behält ihr Stück, die andere
  // Wand nur, was über den Kern hinausreicht.
  mergeCollinear(eg);
  closeCoreGaps(eg);
  // Stücke, die ganz in einer längeren Wand liegen, entfallen
  const inside = (s: (typeof eg)[number], o: (typeof eg)[number]) => {
    if (s === o) return false;
    const L = len(sub(o.b, o.a));
    if (len(sub(s.b, s.a)) > L + 1e-3) return false;
    return [s.a, s.b].every((p) => { const q = lineDist(p, o.a, o.b); return q.d < 0.01 && q.s > -0.002 && q.s < 1.002; });
  };
  // (deckungsgleiche Stücke – nach dem Teilen vereinigter Wände möglich – schlössen sich gegenseitig aus: das erste bleibt, mit dem Kern
  // bzw. der größeren Stärke)
  const same = (s: (typeof eg)[number], o: (typeof eg)[number]) => inside(s, o) && inside(o, s);
  const inner = eg.filter((s, i) => !eg.some((o, j) => inside(s, o) && (!same(s, o) || (o.core !== s.core ? o.core : o.t !== s.t ? o.t > s.t : j < i))));
  for (const s of inner) for (const o of eg) if (o !== s && same(s, o)) { s.t = Math.max(s.t, o.t); s.core ||= o.core; }

  // Trennwand dicht neben einer Kernwand (Spalt unter 0,45 m, Nutzer 16.12.2026: weiß zerschnittener Treppenraum mit Streifen zwischen
  // zwei Wänden): längs der Kernwand trennt die Kernwand allein, die Trennwand behält nur ihre Stücke darüber hinaus
  const besideCore = (w: (typeof inner)[number]): (typeof inner)[number][] => {
    if (w.core) return [w];
    const wu = sub(w.b, w.a), wl = len(wu);
    const cuts: [number, number][] = [];
    for (const o of inner) {
      if (!o.core || o === w) continue;
      const ou = sub(o.b, o.a), L = len(ou);
      if (L < 0.5 || Math.abs(cross(ou, wu)) / (L * wl) > 0.03) continue;
      const da = lineDist(w.a, o.a, o.b), db = lineDist(w.b, o.a, o.b);
      if (Math.max(da.d, db.d) > (w.t + o.t) / 2 + 0.45 || Math.min(da.d, db.d) < (w.t + o.t) / 2 - 0.02) continue;
      // Lage der Kernwand-Enden auf w
      const sa = lineDist(o.a, w.a, w.b).s, sb = lineDist(o.b, w.a, w.b).s;
      const lo = Math.max(0, Math.min(sa, sb)), hi = Math.min(1, Math.max(sa, sb));
      if ((hi - lo) * wl > 1) cuts.push([lo, hi]);
    }
    if (!cuts.length) return [w];
    cuts.sort((p, q) => p[0] - q[0]);
    const out: (typeof inner)[number][] = [];
    const at = (t: number): Pt => rp([w.a[0] + wu[0] * t, w.a[1] + wu[1] * t]);
    let t0 = 0;
    for (const [lo, hi] of cuts) { if ((lo - t0) * wl > 0.1) out.push({ ...w, a: at(t0), b: at(lo) }); t0 = Math.max(t0, hi); }
    if ((1 - t0) * wl > 0.1) out.push({ ...w, a: at(t0), b: w.b });
    return out;
  };
  const walls0: FpModelWall[] = [
    ...outer,
    ...joinAndSplit(inner.flatMap(besideCore)).map((w, i): FpModelWall => ({ id: `e${i + 1}`, a: w.a, b: w.b, thickness: w.t, kind: w.core ? 'kern' : 'innen', tragend: w.core || w.t >= 0.2 }))
  ];
  // Aufzugswände wie im Regelgeschoss (Nutzer 16.12.2026: „Treppenhäuser im EG auch mit Wandstärken für Aufzüge darstellen“): die
  // gezeichneten Kernwandstücke am Aufzug (mit Türöffnung) als Kernwände, soweit nicht schon eine Kernwand des EG dort liegt
  // (liegt dort schon eine Wand des EG, bleibt sie – auch zur Halle hin, s. Raumverbund unten)
  const liftIds = new Set<string>();
  for (const lw of liftWalls(upper, bl.lifts, M)) {
    const on = walls0.filter((o) => o.kind !== 'aussen' && len(sub(o.b, o.a)) > 0.05 && [lw.a, lw.b].every((p) => { const q = lineDist(p, o.a, o.b); return q.d < 0.1 && q.s > -0.05 && q.s < 1.05; }));
    if (on.length) on.forEach((o) => liftIds.add(o.id));
    else { walls0.push(lw); liftIds.add(lw.id); }
  }
  const { faces } = graphAndFaces(walls0 as never);
  // Räume: je Fläche der EG-Raum an derselben Stelle; Flächen im Kern des EG (Treppe, Podest, Aufzug) sind der Treppenraum
  const coreRings = [...bl.stairs, ...bl.landings, ...bl.lifts, ...bl.shafts];
  type R = { f: Face; seed: Pt; g: GroundRoom | null; core: boolean };
  const rs: R[] = [];
  for (const f of faces) {
    if (f.area < 0.3) continue;
    const seed = faceSeed(f) as Pt;
    const s = B(seed);
    if (!inBlock(s)) continue;
    // Kern vor Raum (Nutzer 16.12.2026: „Gewerbe 2 120,8 m²“ stand im Treppenraum, weil der Ring des Ladens um den Kern ihn überdeckte):
    // eine Fläche, die überwiegend im Kern liegt, ist Treppenraum
    const inCore = coreRings.some((r) => pointInRing([s.x, s.y], r)) && coreShare(f, coreRings, B) > 0.5;
    const g = inCore ? null : (bl.rooms.find((r) => pointInRing([s.x, s.y], r.ring)) ?? null);
    const core = !g && (inCore || coreRings.some((r) => pointInRing([s.x, s.y], r)));
    rs.push({ f, seed, g, core });
  }
  if (!rs.some((r) => r.g)) return null;

  // Einheiten: jede Gewerbeeinheit mit dem WC an ihrer Wand; übrige Räume des EG (Foyer, Nebenräume) eine gemeinsame
  const commercial = rs.filter((r) => r.g?.kind === 'commercial');
  const unitOf = new Map<R, number>();
  commercial.forEach((r, i) => unitOf.set(r, i + 1));
  for (const r of rs) {
    if (unitOf.has(r) || r.core) continue;
    if (r.g?.kind === 'sanitary') {
      const host = commercial.find((c) => c.f.wallIds.some((w) => r.f.wallIds.includes(w) && w.startsWith('e')));
      if (host) { unitOf.set(r, unitOf.get(host)!); continue; }
    }
  }
  const common = commercial.length + 1;
  // Rampenöffnung: kein Raum der Allgemeinflächen – das Blatt zeichnet dort die Rampe (Nutzer 16.12.2026: „Die Rampe wird nicht als
  // Rampe, sondern als Räume, die ‚Rampe‘ heißen, angezeigt“)
  const isRamp = (r: R) => r.g?.kind === 'ramp';
  for (const r of rs) if (!unitOf.has(r) && !r.core && !isRamp(r)) unitOf.set(r, common);

  const rooms: FpModelRoom[] = [];
  const roomOf = new Map<R, string>();
  rs.forEach((r, i) => {
    const id = `r${i + 1}`;
    roomOf.set(r, id);
    const kind = r.g?.kind;
    rooms.push({ id, type: r.core ? 'LANDING' : kind ? TYPE[kind] : 'NEBENRAUM', unitId: r.core || isRamp(r) ? null : `u${unitOf.get(r)}`, wallIds: r.f.wallIds, at: rp(r.seed), areaM2: Math.round(r.f.area * 1000) / 1000 });
  });
  // Räume links/rechts jeder Wand; Wände zwischen zwei Einheiten sind Trennwände (verschieben führt die Einheiten nach)
  const faceSide = (w: FpModelWall, side: 1 | -1): R | undefined => {
    const d = sub(w.b, w.a), L = len(d) || 1;
    const m: Pt = [(w.a[0] + w.b[0]) / 2 - (d[1] / L) * side * (w.thickness / 2 + 0.05), (w.a[1] + w.b[1]) / 2 + (d[0] / L) * side * (w.thickness / 2 + 0.05)];
    return rs.find((r) => r.f.wallIds.includes(w.id) && pip(m, r.f.axis));
  };
  const walls: FpModelWall[] = walls0.map((w) => {
    const L = faceSide(w, 1), Rr = faceSide(w, -1);
    const lu = L ? rooms.find((x) => x.id === roomOf.get(L))?.unitId : undefined, ru = Rr ? rooms.find((x) => x.id === roomOf.get(Rr))?.unitId : undefined;
    const kind = w.kind === 'innen' && lu && ru && lu !== ru ? 'trenn' : w.kind;
    const unitId = w.kind === 'innen' && lu && lu === ru ? lu : undefined;
    return { ...w, kind, ...(L ? { roomLeft: roomOf.get(L)! } : {}), ...(Rr ? { roomRight: roomOf.get(Rr)! } : {}), ...(unitId ? { unitId } : {}) };
  });

  // Fenster: die des Regelgeschosses, die das EG zeichnet (an Türen des EG keine); Freisitztüren darüber werden Fenster
  const keepWin = new Set(drw.windows.map((w) => w.id));
  const roomAtWall = (wallId: string) => walls.find((w) => w.id === wallId)?.roomRight ?? walls.find((w) => w.id === wallId)?.roomLeft ?? null;
  const windows: FpModelWindow[] = [
    ...part.windows.filter((f) => keepWin.has(f.id) && outer.some((o) => o.id === f.wallId)).map((f) => ({ ...f, roomId: roomAtWall(f.wallId) })),
    // Freisitztüren nur ohne deckungsgleiche Fenstertür (sonst zwei Fenster übereinander, die einander jedes Verschieben sperren –
    // Browserprüfung 13.12.2026)
    ...part.doors.filter((d) => d.kind === 'freisitz' && keepWin.has(d.id) && outer.some((o) => o.id === d.wallId) && !part.windows.some((f) => keepWin.has(f.id) && f.wallId === d.wallId && Math.abs(f.t - d.t) < 0.05)).map((d): FpModelWindow => ({ id: d.id, wallId: d.wallId, t: d.t, width: d.width, height: 2.135, sill: 0, roomId: roomAtWall(d.wallId), frenchDoor: true }))
  ];

  // Türen aus der Zeichnung des EG (Angel und geschlossenes Blattende): auf die Wand, deren Achse sie quert
  const doors: FpModelDoor[] = [];
  for (const dr of drw.doors) {
    const ha = M([dr.hinge.x, dr.hinge.y]), ce = M([dr.closedEnd.x, dr.closedEnd.y]);
    const mid: Pt = [(ha[0] + ce[0]) / 2, (ha[1] + ce[1]) / 2];
    const width = len(sub(ce, ha));
    if (width < 0.5 || !inBlock(B(mid))) continue;
    const w = walls.filter((x) => x.thickness > 0).map((x) => ({ x, q: lineDist(mid, x.a, x.b) })).filter(({ x, q }) => q.d < x.thickness / 2 + 0.2 && q.s > 0 && q.s < 1 && Math.abs(cross(sub(ce, ha), sub(x.b, x.a))) / (width * q.L) < 0.1).sort((p, q) => p.q.d - q.q.d)[0];
    if (!w) continue;
    const t = w.q.s * w.q.L;
    if (doors.some((d) => d.wallId === w.x.id && Math.abs(d.t - t) < width)) continue;
    const leaf = M([dr.leafEnd.x, dr.leafEnd.y]);
    const into = rs.find((r) => pip(leaf, r.f.axis));
    const rooms2: [string | null, string | null] = [w.x.roomLeft ?? null, w.x.roomRight ?? null];
    const hingeA = dot(sub(ha, w.x.a), sub(w.x.b, w.x.a)) / w.q.L < t;
    doors.push({
      id: `t${doors.length + 1}`, wallId: w.x.id, t: r4(t), width: r4(width + 0.075), height: 2.135, clearWidth: r4(width), clearHeight: 2.06,
      hinge: hingeA ? 'a' : 'b', swing: dr.sliding ? 'sliding' : 'in', swingInto: into ? roomOf.get(into)! : null,
      kind: w.x.kind === 'aussen' ? 'wohnungseingang' : w.x.kind === 'kern' ? 'treppenhaus' : 'innen', rooms: rooms2
    } as FpModelDoor);
  }

  // Treppenraum mit Tür zur Eingangshalle (Nutzer 16.12.2026: „Auch andere Treppenräume sind nicht mehr von außen erschlossen“): fehlt
  // sie, kommt sie in die längste gemeinsame Wand; Kerntüren in Nebenräume entfallen, wenn der Raum eine andere Tür hat
  const typeOf = (id?: string | null) => (id ? rooms.find((x) => x.id === id)?.type : undefined);
  const doorRooms = (d: FpModelDoor) => { const w = walls.find((x) => x.id === d.wallId); return [w?.roomLeft, w?.roomRight]; };
  // Treppenraum und Eingangshalle als Raumverbund (Nutzer 16.12.2026: „Die Treppenhäuser müssen bei Wohngebäuden nicht von der
  // Eingangshalle getrennt sein … das kann flächensparend sein“): leichte Wände zwischen Podest und Halle entfallen (offene Raumgrenze),
  // Kernwände bleiben tragend und bekommen statt der Tür einen Durchgang über die ganze Länge bis auf je 25 cm Wandkopf
  const openings: FpModelOpening[] = [];
  const lf = (x: FpModelWall) => (typeOf(x.roomLeft) === 'LANDING' && typeOf(x.roomRight) === 'FOYER') || (typeOf(x.roomLeft) === 'FOYER' && typeOf(x.roomRight) === 'LANDING');
  for (let i = 0; i < walls.length; i++) {
    const w = walls[i]!;
    if (w.thickness <= 0 || !lf(w) || liftIds.has(w.id)) continue;
    const L = len(sub(w.b, w.a));
    // Halle gehört zum Treppenhaus (Nutzer 16.12.2026): auch die Kernwand dazwischen entfällt ganz – Wandköpfe von 25 cm standen als
    // Versprung zwischen Treppenhaus und Halle
    void L;
    for (const d of doors.filter((x) => x.wallId === w.id)) doors.splice(doors.indexOf(d), 1);
    walls[i] = { ...w, kind: 'virtuell' };
  }
  // (nach dem Öffnen der Halle zum Treppenraum: dort fehlt die Wand am Schacht)
  // Schächte am Kern ringsum gemauert (Nutzer 16.12.2026: „die Schächte sind immer noch nicht mit Wänden geschlossen“): auf jeder
  // Kante eines gezeichneten Schachts, an der keine Wand des EG steht, eine Schachtwand 12,5 cm, außen an der Schachtfläche
  const SHAFT_WALL_M = 0.125;
  let sid = 0;
  for (const sh of drw.core.filter((x) => x.k === 'poly' && x.s === 'shaft' && x.p.length >= 3 && x.p.every((p) => inBlock(p)))) {
    const ring = sh.p.map((q) => M([q.x, q.y]));
    const ccw = ring.reduce((t, p, i) => { const q = ring[(i + 1) % ring.length]!; return t + p[0] * q[1] - q[0] * p[1]; }, 0) > 0;
    // je Kante: Lage der Schachtwand (Mitte c, Stärke T, nach außen gemessen), freie Abschnitte
    const plan: { a: Pt; u: Pt; n: Pt; L: number; T: number; c: number; free: [number, number][] }[] = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!, d = sub(b, a), L = len(d);
      const u: Pt = L > 1e-9 ? [d[0] / L, d[1] / L] : [1, 0];
      const n: Pt = ccw ? [u[1], -u[0]] : [-u[1], u[0]];
      if (L < 0.2) { plan.push({ a, u, n, L, T: SHAFT_WALL_M, c: SHAFT_WALL_M / 2, free: [] }); continue; }
      // abgedeckte Abschnitte der Kante (Wand parallel, Kante in ihrer Stärke)
      const cov: [number, number][] = [];
      for (const o of walls) {
        if (!(o.thickness > 0) || o.kind === 'virtuell') continue;
        const od = sub(o.b, o.a), oL = len(od);
        if (oL < 0.05 || Math.abs(cross(u, od)) / oL > 0.05) continue;
        if (lineDist(a, o.a, o.b).d > o.thickness / 2 + 0.08 && Math.abs(cross(od, sub(a, o.a))) / oL > o.thickness / 2 + 0.08) continue;
        if (Math.abs(cross(od, sub(a, o.a))) / oL > o.thickness / 2 + 0.08) continue;
        const ta = ((o.a[0] - a[0]) * u[0] + (o.a[1] - a[1]) * u[1]), tb = ((o.b[0] - a[0]) * u[0] + (o.b[1] - a[1]) * u[1]);
        // (genau bis zum Wandende: sonst bleibt zwischen Schachtwand und Wandkopf eine Lücke)
        const lo = Math.max(0, Math.min(ta, tb)), hi = Math.min(L, Math.max(ta, tb));
        if (hi - lo > 0.02) cov.push([lo, hi]);
      }
      cov.sort((x, y) => x[0] - y[0]);
      const free: [number, number][] = [];
      let t0 = 0;
      for (const [lo, hi] of cov) { if (lo > t0) free.push([t0, lo]); t0 = Math.max(t0, hi); }
      if (t0 < L) free.push([t0, L]);
      // Außenseite in der Flucht einer Wand, die die Kante fortsetzt (Aufzugs-/Kernwand daneben): Schachtwand so dick, dass ihre
      // Außenfläche bündig weiterläuft (Nutzer 16.12.2026: „auch hier den Versatz in der Wand vermeiden“)
      let T = SHAFT_WALL_M, c = SHAFT_WALL_M / 2;
      for (const o of walls) {
        if (!(o.thickness > 0) || o.kind === 'virtuell') continue;
        const od = sub(o.b, o.a), oL = len(od);
        if (oL < 0.3 || Math.abs(cross(u, od)) / oL > 0.05) continue;
        const sN = (o.a[0] - a[0]) * n[0] + (o.a[1] - a[1]) * n[1];
        const face = sN + o.thickness / 2;
        if (face < -0.03 || face > 0.32 || sN - o.thickness / 2 > 0.02) continue;
        const ta = (o.a[0] - a[0]) * u[0] + (o.a[1] - a[1]) * u[1], tb = (o.b[0] - a[0]) * u[0] + (o.b[1] - a[1]) * u[1];
        const w0 = Math.min(ta, tb), w1 = Math.max(ta, tb);
        // setzt die Kante fort: endet an einem Kantenende (± Wandstärke) und liegt sonst außerhalb
        const cont = (Math.abs(w1) < 0.3 && w0 < -0.2) || (Math.abs(w0 - L) < 0.3 && w1 > L + 0.2);
        if (!cont) continue;
        // Außenfläche der Nachbarwand liegt auf der Kante: Schachtwand nach innen; sonst nach außen, bis zu ihrer Außenfläche
        if (face < 0.08) { T = SHAFT_WALL_M; c = face - T / 2; } else { T = Math.max(SHAFT_WALL_M, face); c = face - T / 2; }
        break;
      }
      plan.push({ a, u, n, L, T, c, free });
    }
    for (let i = 0; i < plan.length; i++) {
      const { a, u, n, L, T, c: off, free } = plan[i]!;
      // Ecken: bis an die Außenfläche der Nachbarkante verlängert, wo die Kante frei an einer Ecke endet
      const prev = plan[(i - 1 + plan.length) % plan.length]!, next = plan[(i + 1) % plan.length]!;
      for (const [lo, hi] of free) {
        if (hi - lo < 0.15) continue;
        const l2 = lo < 0.01 ? -(prev.c + prev.T / 2) : lo, h2 = hi > L - 0.01 ? L + next.c + next.T / 2 : hi;
        const pa: Pt = [a[0] + u[0] * l2 + n[0] * off, a[1] + u[1] * l2 + n[1] * off], pb: Pt = [a[0] + u[0] * h2 + n[0] * off, a[1] + u[1] * h2 + n[1] * off];
        walls.push({ id: `s${++sid}`, a: rp(pa), b: rp(pb), thickness: Math.round(T * 1000) / 1000, kind: 'kern', tragend: false });
      }
    }
  }
  for (const land of rooms.filter((x) => x.type === 'LANDING')) {
    const linked = openings.some((o) => o.rooms.includes(land.id)) || walls.some((x) => x.kind === 'virtuell' && lf(x) && (x.roomLeft === land.id || x.roomRight === land.id)) ||
      doors.some((d) => { const [l, r] = doorRooms(d); return (l === land.id && typeOf(r) === 'FOYER') || (r === land.id && typeOf(l) === 'FOYER'); });
    if (!linked) {
      const w = walls.filter((x) => x.thickness > 0 && ((x.roomLeft === land.id && typeOf(x.roomRight) === 'FOYER') || (x.roomRight === land.id && typeOf(x.roomLeft) === 'FOYER'))).map((x) => ({ x, L: len(sub(x.b, x.a)) })).sort((p, q) => q.L - p.L)[0];
      if (w && w.L >= 1.15) {
        const width = Math.min(1.01, w.L - 0.14);
        const foyer = w.x.roomLeft === land.id ? w.x.roomRight! : w.x.roomLeft!;
        doors.push({ id: `t${doors.length + 1}`, wallId: w.x.id, t: r4(w.L / 2), width: r4(width + 0.075), height: 2.135, clearWidth: r4(width), clearHeight: 2.06, hinge: 'a', swing: 'in', swingInto: foyer, kind: 'treppenhaus', rooms: [w.x.roomLeft ?? null, w.x.roomRight ?? null] } as FpModelDoor);
      }
    }
    for (const d of [...doors]) {
      const [l, r] = doorRooms(d);
      const other = l === land.id ? r : r === land.id ? l : undefined;
      const ot = typeOf(other);
      if (!other || !ot || ot === 'FOYER' || ot === 'LANDING') continue;
      // in die Rampenöffnung nie; in andere Räume nur, wenn sie eine weitere Tür haben
      if (ot === 'RAMPE' || doors.some((e) => e !== d && doorRooms(e).includes(other))) doors.splice(doors.indexOf(d), 1);
    }
  }

  const model: FpModel = { frame, walls, doors, windows, openings, furniture: [], balconies: [], rooms, wallsFromModel: true };
  // Einheiten der Variante (Namen und Flächen der Räume, Umriss aus den Räumen) – gelesen von Beschriftung, Flächen und Teilung
  const ring = (r: readonly Pt[]) => r.map((p) => { const q = B(p); return { x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 }; });
  const units: FpUnit[] = [];
  const nUnits = Math.max(0, ...[...unitOf.values()]);
  for (let k = 1; k <= nUnits; k++) {
    const mine = rs.filter((r) => unitOf.get(r) === k);
    if (!mine.length) continue;
    const no = mine.find((r) => r.g?.kind === 'commercial')?.g?.no;
    const fr = mine.map((r) => ({ type: rooms.find((x) => x.id === roomOf.get(r))!.type, label: r.g?.kind === 'commercial' ? `${LABEL.commercial}${no ? ` ${no}` : ''}` : r.g ? LABEL[r.g.kind] : LABEL.storage, areaM2: Math.round(r.f.area * 100) / 100, polygon: ring(r.f.clear.length ? r.f.clear : r.f.axis) }));
    // Umriss = Vereinigung der Raumflächen (Achsen); bei getrennten Teilen der größte (Klick wählt über die Räume ohnehin die Einheit)
    let outline: Pt[] = mine.reduce((a, b) => (b.f.area > a.f.area ? b : a)).f.axis as Pt[];
    try {
      const u = polygonClipping.union(...(mine.map((r) => [r.f.axis.map((p) => [p[0], p[1]] as [number, number])]) as [Polygon, ...Polygon[]]));
      const best = u.map((pg) => pg[0]!).sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a)))[0];
      if (best && best.length >= 4) outline = best.slice(0, -1) as Pt[];
    } catch { /* Rückfall: größter Raum */ }
    const name = no || mine.some((r) => r.g?.kind === 'commercial') ? `${LABEL.commercial}${no ? ` ${no}` : ''}` : 'Allgemeinflächen';
    units.push({ index: k, unitType: '1Zi', name, woflvM2: Math.round(fr.reduce((s, r) => s + r.areaM2, 0) * 100) / 100, persons: 0, polygon: ring(outline), rooms: fr, freisitze: [] });
  }
  const pts = (r: readonly P[]) => r.map(([x, y]) => ({ x, y }));
  // Treppenraum ganz grau (Nutzer 16.12.2026: „Manche Treppenräume werden nicht grau, sondern seltsam weiß zerschnitten angezeigt“):
  // die Podestform darüber ist an der Kernrückwand schräg, das EG zwischen rechtwinkligen Kernwänden – zuerst die ganze Fläche des
  // Treppenraums füllen, Öffnungsflächen (weiß) darin entfallen
  const coreFaces = rs.filter((r) => r.core).map((r) => r.f.axis.map((p) => B(p as Pt)));
  // Eingangshalle gehört zum Treppenhaus und ist grau hinterlegt wie der Treppenraum (Nutzer 16.12.2026)
  const hallFaces = rs.filter((r) => !r.core && r.g?.kind === 'foyer').map((r) => r.f.axis.map((p) => B(p as Pt)));
  const inCoreFace = (x: FpDraw) => { const c = { x: x.p.reduce((t, q) => t + q.x, 0) / x.p.length, y: x.p.reduce((t, q) => t + q.y, 0) / x.p.length }; return coreFaces.some((r) => pointInRing([c.x, c.y], r.map((q) => [q.x, q.y] as P))); };
  // Formen der Kernzeichnung nur im Treppenraum: die schräge Podestform darüber ragte sonst über die Kernwand ins Gewerbe
  const faceRings = coreFaces.map((r) => r.map((q) => [q.x, q.y] as [number, number]));
  let coreU: [number, number][][][] = [];
  try { if (faceRings.length) coreU = polygonClipping.union(...(faceRings.map((r) => [[...r, r[0]!]]) as [Polygon, ...Polygon[]])); } catch { coreU = []; }
  const nearFace = (q: PtM) => faceRings.some((r) => pointInRing([q.x, q.y], r) || r.some((a, i) => lineDist([q.x, q.y], a, r[(i + 1) % r.length]!).d < 0.15 && lineDist([q.x, q.y], a, r[(i + 1) % r.length]!).s > -0.01 && lineDist([q.x, q.y], a, r[(i + 1) % r.length]!).s < 1.01));
  const clipCore = (x: FpDraw): FpDraw[] => {
    if (!coreU.length || x.s === 'shaft' || x.k === 'text') return [x];
    if (x.k !== 'poly') return x.p.every(nearFace) ? [x] : [];
    try {
      const m = polygonClipping.intersection([[...x.p.map((q) => [q.x, q.y] as [number, number]), [x.p[0]!.x, x.p[0]!.y]]], coreU);
      return m.filter((pg) => Math.abs(area2(pg[0]!)) > 0.02).map((pg) => ({ ...x, p: pg[0]!.slice(0, -1).map(([px, py]) => ({ x: px, y: py })) }));
    } catch { return [x]; }
  };
  const drawing: FpDraw[] = [
    ...[...hallFaces, ...coreFaces].map((r): FpDraw => ({ k: 'poly', s: 'coreBase', p: r }) as FpDraw),
    ...drw.core.filter((x) => x.p.every((p) => inBlock(p)) && !(x.k === 'poly' && x.s === 'gap' && inCoreFace(x))).flatMap(clipCore)
  ];
  return {
    key: derivedKey(`eg:${upper.key}`, model),
    rank: 1,
    aborted: false,
    outline: pts(bl.outline),
    units,
    walls: [],
    doors: [],
    windows: [],
    cores: bl.stairs.map((s, i) => ({ stair: pts(s), landing: pts(bl.landings[i] ?? s), ...(bl.lifts[i] ? { lift: pts(bl.lifts[i]!) } : {}) })),
    shafts: bl.shafts.map(pts),
    circulation: [],
    drawing,
    metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 0, mix: {} },
    grade: 'A',
    findings: [],
    conform: true,
    model: [model]
  };
}

/** Anteil der Fläche `f`, der in den Kernringen liegt */
function coreShare(f: Face, coreRings: readonly (readonly P[])[], B: (p: Pt) => PtM): number {
  try {
    const ring = (f.clear.length ? f.clear : f.axis).map((p) => { const q = B(p as Pt); return [q.x, q.y] as [number, number]; });
    const fa = Math.abs(area2(ring));
    if (fa < 1e-6) return 0;
    const core = polygonClipping.union(...(coreRings.filter((r) => r.length >= 3).map((r) => [[...r.map(([x, y]) => [x, y] as [number, number]), [r[0]![0], r[0]![1]] as [number, number]]]) as [Polygon, ...Polygon[]]));
    const inter = polygonClipping.intersection([[...ring, ring[0]!]], core);
    return inter.reduce((t, pg) => t + Math.abs(area2(pg[0]!)) - pg.slice(1).reduce((h, x) => h + Math.abs(area2(x)), 0), 0) / fa;
  } catch { return 0; }
}

function pip(p: Pt, r: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/**
 * Lässt sich das EG des Gebäudes als Grundriss bearbeiten (Gewerbe-EG, je Gewerbe-Abschnitt ein Regelgeschoss mit einfachem Modell)?
 * Dann zeigt der Arbeitsbereich das EG im Grundrissblatt mit Editor statt im reinen Anzeigeblatt.
 */
export function groundFloorEditable(blocks: readonly number[], plans: Plans): boolean {
  const mine = plans.filter((p) => blocks.includes(p.blockIndex));
  // mindestens ein Abschnitt mit einfachem Modell (Nutzer 13.12.2026: „Im Erdgeschoss lässt sich gar nichts auswählen“ – eine schiefe
  // Ecke sperrte das ganze EG); die übrigen zeigt das Blatt als gesperrte Ebene (PlanSheet groundRest)
  return mine.length > 0 && mine.some((p) => { const parts = parseFpModel(p.variant); return !!parts && parts.length === 1 && !parts[0]!.skew?.rectified; });
}

/**
 * EG eines Gebäudes als bearbeitbare Grundrisse (Einzelhaus und „Alle Häuser“, Nutzer 10.12.2026): EG-Plan und je Abschnitt eine
 * Variante; null, wenn das EG kein Gewerbe-EG ist oder sich nicht als Grundriss bearbeiten lässt.
 */
export function groundPlansOf(b: BuildingObject, objects: readonly PlotraObject[], plans: Plans): { gp: GroundFloorPlan; variants: { blockIndex: number; variant: FpVariant }[] } | null {
  if (!hasGroundFloorPlan(b, plans) || !groundFloorEditable(commercialGroundBlocks(b), plans)) return null;
  const gp = groundFloorOf(b, objects, plans);
  const variants = gp ? groundFloorVariants(gp, plans, outerWallThickness(plans)) : [];
  return gp && variants.length ? { gp, variants } : null;
}

/** Wandstücke am Aufzug aus der Zeichnung des Regelgeschosses (Rechtecke der Kernwand) als Modellwände im Rahmen `M` */
function liftWalls(upper: FpVariant, lifts: readonly P[][], M: (p: P) => Pt): FpModelWall[] {
  if (!lifts.length) return [];
  let d: ReturnType<typeof drawFromModel> = null;
  try { d = drawFromModel(upper); } catch { d = null; }
  if (!d) return [];
  const nearLift = (q: PtM) => lifts.some((r) => pointInRing([q.x, q.y], r) || r.some((a, i) => lineDist([q.x, q.y], a, r[(i + 1) % r.length]!).d < 0.35));
  const out: FpModelWall[] = [];
  for (const x of d.extraWalls) {
    if (x.s !== 'wallCore' || x.k !== 'poly' || x.p.length !== 4 || !x.p.every(nearLift)) continue;
    const p = x.p.map((q) => M([q.x, q.y]));
    const e01 = len(sub(p[1]!, p[0]!)), e12 = len(sub(p[2]!, p[1]!));
    const [a, b, t] = e01 >= e12
      ? [[(p[0]![0] + p[3]![0]) / 2, (p[0]![1] + p[3]![1]) / 2], [(p[1]![0] + p[2]![0]) / 2, (p[1]![1] + p[2]![1]) / 2], e12]
      : [[(p[0]![0] + p[1]![0]) / 2, (p[0]![1] + p[1]![1]) / 2], [(p[3]![0] + p[2]![0]) / 2, (p[3]![1] + p[2]![1]) / 2], e01];
    if (len(sub(b as Pt, a as Pt)) < 0.3 || t < 0.08 || t > 0.4) continue;
    out.push({ id: `l${out.length + 1}`, a: rp(a as Pt), b: rp(b as Pt), thickness: Math.round(t * 1000) / 1000, kind: 'kern', tragend: true });
  }
  return out;
}
