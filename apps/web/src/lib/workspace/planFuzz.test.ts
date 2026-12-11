// Zufalls- und Eigenschaftstests des Grundriss-Editors (Dok. 52): je Fixture viele deterministische Folgen gültiger Operationen,
// erzeugt wie die Oberfläche (PlanSheet.svelte) sie erzeugt – Wandversatz über snapWallDelta, Möbel über placeFurniture bzw.
// addPlacement/swapPlacement, Türen über clampDoorT/freeDoorT, Wände einfügen über snapWallInsert/canAddWallAny (Wandgraph mit
// Rückfall, wie applyPlanOps), Löschen über isRemovableWall des Wandgraphen. Nach jedem Schritt
// gelten die Invarianten unten. Mehr Durchläufe: FUZZ_RUNS=20 npx vitest run src/lib/workspace/planFuzz.test.ts
//
// Fixtures ohne Wohnungen (nur `model`/`drawing`, schiefe Ecken) bekommen Raumpolygone aus dem Modell: Gebäuderahmen minus
// Wandbänder, je Modellraum das Stück, in dem sein Schildpunkt liegt.

import { afterAll, describe, expect, it } from 'vitest';
import { editableParts } from '@plotra/planedit/planSharedRooms';
import { readFileSync } from 'node:fs';
import polygonClipping, { type Ring } from 'polygon-clipping';
import { applyPlanOps, checkPlanEdit, clampDoorT, compactOps, dtoRoomOf, freeDoorT, furnitureBack, placeFurniture, rotateFurniture, type PlanEditResult, type PlanOp } from './planEdit';
import { NEW_DOOR, snapWallInsert } from './planRoomEdit';
import { WALL_GRID_M, dtoRoomAt, isEditableWall, polyArea, snapWallDelta, toLocal, wallChain, wallMoveRange } from './planWall';
import { FURNITURE_CATALOG, addPlacement, editId, modelIds, swapOptions, swapPlacement } from './planFurniture';
import { drawFromModel } from './planModelDraw';
import { canAddWallAny as canAddWall, graphCapable, graphNodes, isRemovableWall, roomRemoval, wallAddLine, wallTrimRange } from './planGraphOps';
import { snapWallTrim } from './planDrawBind';
import type { SnapKind } from './planSnap';
import { withEditedMetrics } from './planMetrics';
import { transferOps } from './planEditor.svelte';
import { furnitureErrors, roomDragOps, roomDragPlan, roomMoveCandidates } from './planRoomDrag';
import { fpModelToBuilding, parseFpModel, type FpModel, type FpModelPt, type FpUnit, type FpVariant, type PtM } from './floorPlanDto';
import { loadServer, parityDiff } from './__fixtures__/serverParity';

/** Server-Nachrechnung (Dok. 57 E4, packages/planedit/dist): jede Folge ergibt auf dem Server dasselbe wie im Browser */
const server = await loadServer();
const parityStats = { sequences: 0, maxMs: 0, maxOps: 0 };

const RUNS = Math.max(1, Number(process.env.FUZZ_RUNS ?? 1) || 1);
/** Folgen je Fixture und Durchlauf */
const SEQS = 4;

// ---- Zufall ----
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rnd = () => number;
const pick = <T>(rnd: Rnd, xs: readonly T[]): T | undefined => (xs.length ? xs[Math.floor(rnd() * xs.length)] : undefined);
const range = (rnd: Rnd, lo: number, hi: number): number => lo + (hi - lo) * rnd();

// ---- Fixtures ----
import { fixture, simplify } from './__fixtures__/fixture';
export { fixture };

function deepFreeze<T>(x: T): T {
  if (x && typeof x === 'object' && !Object.isFrozen(x)) {
    Object.freeze(x);
    for (const k of Object.keys(x)) deepFreeze((x as Record<string, unknown>)[k]);
  }
  return x;
}

const FIXTURES = ['planModel-zeile-neustadt', 'planModel-zeile-haus2', 'planModel-gerade', 'planModel-stufe2', 'planModel-stufe4'] as const;

// ---- Erzeugen gültiger Operationen (wie die Oberfläche) ----
const ROOM_TYPES = ['ZIMMER', 'SCHLAFEN', 'ABSTELL', 'BAD', 'KUECHE', 'WOHNEN', 'FLUR'];
const OPS_BASE = ['furniture.move', 'furniture.rotate', 'furniture.remove', 'furniture.add', 'furniture.swap', 'door.move', 'door.flip', 'door.add', 'door.remove', 'room.rename', 'wall.move', 'wall.nudge', 'wall.depth', 'wall.remove', 'wall.add'] as const;
/** mit den Grundoperationen des Wandgraphen (Dok. 57 E2); eigene Folgen, damit die bisherigen Folgen gleich bleiben */
const OPS = [...OPS_BASE, 'wall.draw', 'node.move', 'wall.split'] as const;
/**
 * mit ganzer Wandlinie (wall.move `line`), Löschen mit Wandresten (`clean`) und „Raum löschen“ (Gruppe aus wall.remove, Nutzerbefund
 * 19.11.); eigene Folgen
 */
const OPS_LINE = [...OPS, 'wall.line', 'wall.clean', 'room.remove'] as const;
/** mit „Raum versetzen“ und „Räume tauschen“ (Nutzerwunsch 20.11.; dieselbe Kandidatensuche wie die Oberfläche, planRoomDrag.ts) */
const OPS_ROOM = [...OPS_LINE, 'room.move', 'room.swap', 'room.move', 'room.swap', 'room.move', 'room.move'] as const;
/**
 * mit „Wand kürzen“ (Endgriff längs der Achse, wall.trim; Fang wie die Oberfläche, planDrawBind.ts snapWallTrim) und „Raum löschen“
 * auch über Teilstücke von Wänden (roomRemoval `partial`, Nutzerbefund Cotta 20.11.); eigene Folgen
 */
const OPS_TRIM = [...OPS_LINE, 'wall.trim', 'wall.trim', 'wall.trim', 'room.removeAny', 'room.removeAny'] as const;
/**
 * mit Kernwänden des Treppenhauses (Nutzerwunsch 22.11.: verschiebbar wie Trennwände, nie in Treppe, Podest oder Aufzug); eigene
 * Folgen – die übrigen Wandgeneratoren wählen weiter nur Innen- und Trennwände, damit ihre Folgen gleich bleiben
 */
const OPS_CORE = [...OPS_LINE, 'wall.core', 'wall.core', 'wall.core', 'wall.core'] as const;
/** verschiebbare Wand der bisherigen Folgen (ohne Kernwände) */
const editableOld = (w: FpModel['walls'][number]): boolean => isEditableWall(w) && w.kind !== 'kern';
type Kind = (typeof OPS_ROOM)[number] | (typeof OPS_TRIM)[number] | (typeof OPS_CORE)[number];
/** angebotene Ziele, die beim Übernehmen nicht greifen (die Oberfläche böte sie an, pushGroup lehnte ab) – für die Prüfung unten */
const roomOffered: { kind: string; ops: PlanOp[]; seq: PlanOp[] }[] = [];
/** rechnet die Oberfläche das Teilstück über den Wandgraphen? (PlanSheet.svelte graphOk: Ausgangsfassung) – sonst keine Wandlinie */
const graphOkMemo = new WeakMap<FpVariant, boolean[]>();
function graphOk(ctx: Ctx, part: FpModel): boolean {
  let m = graphOkMemo.get(ctx.base);
  if (!m) { m = (parseFpModel(ctx.base) ?? []).map((p) => graphCapable(p, ctx.base.units)); graphOkMemo.set(ctx.base, m); }
  return m[ctx.res.parts!.indexOf(part)] ?? false;
}

interface Ctx { base: FpVariant; res: PlanEditResult; ops: PlanOp[] }

function newId(ctx: Ctx, prefix: string, seed: string): string {
  const ids = modelIds(ctx.res.parts ?? []);
  return editId(prefix, `${seed}:${ctx.ops.length}`, (id) => ids.has(id) || ids.has(`${id}.r`) || ids.has(`${id}.d`));
}

/** Zufallspunkt im Polygon (Modellrahmen) */
function pointIn(rnd: Rnd, L: readonly FpModelPt[]): FpModelPt | null {
  const xs = L.map((p) => p[0]), ys = L.map((p) => p[1]);
  for (let k = 0; k < 30; k++) {
    const p: FpModelPt = [range(rnd, Math.min(...xs), Math.max(...xs)), range(rnd, Math.min(...ys), Math.max(...ys))];
    let c = false;
    for (let i = 0, j = L.length - 1; i < L.length; j = i++) {
      const a = L[i]!, b = L[j]!;
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    if (c) return p;
  }
  return null;
}

function genOp(rnd: Rnd, ctx: Ctx, kind: Kind): PlanOp | PlanOp[] | null {
  const parts = ctx.res.parts!;
  const units = ctx.res.variant.units;
  const part = pick(rnd, parts)!;
  switch (kind) {
    case 'furniture.move': {
      const f = pick(rnd, part.furniture.filter((x) => furnitureBack(part, x)));
      if (!f) return null;
      const b = furnitureBack(part, f)!;
      // wie beim Ziehen (PlanSheet): Drehen an Querwänden erlaubt, Raumgrenze hart
      const pl = placeFurniture(part, f, [b[0] + range(rnd, -1.5, 1.5), b[1] + range(rnd, -1.5, 1.5)], f.rotation, { turn: true, rooms: units.flatMap((u) => u.rooms.map((r) => r.polygon)) });
      return { op: 'furniture.move', id: f.id, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId };
    }
    case 'furniture.rotate': {
      const f = pick(rnd, part.furniture.filter((x) => furnitureBack(part, x)));
      const r = f ? rotateFurniture(part, f, 90) : null;
      return f && r ? { op: 'furniture.move', id: f.id, t: r.t, offset: r.offset, rotation: r.rotation, refWallId: r.refWallId } : null;
    }
    case 'furniture.remove': {
      const f = pick(rnd, part.furniture);
      return f ? { op: 'furniture.remove', id: f.id } : null;
    }
    case 'furniture.add': {
      const r = pick(rnd, part.rooms.filter((x) => x.unitId));
      const hit = r ? dtoRoomOf({ units }, part, r.id) : null;
      const e = pick(rnd, FURNITURE_CATALOG)!;
      if (!r || !hit) return null;
      const c = rnd() < 0.5 ? r.at : pointIn(rnd, hit.room.polygon.map((p) => toLocal(part.frame, p))) ?? r.at;
      const pl = addPlacement(part, hit.room.polygon, c, e.w, e.d);
      if (!pl) return null;
      return { op: 'furniture.add', id: newId(ctx, 'nf', `furniture:${e.key}:${r.id}`), type: e.type, w: e.w, d: e.d, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId };
    }
    case 'furniture.swap': {
      const f = pick(rnd, part.furniture.filter((x) => (x.group === undefined || x.group === x.id) && swapOptions(x).length));
      const e = f ? pick(rnd, swapOptions(f)) : undefined;
      const pl = f && e ? swapPlacement(part, f, e.w, e.d) : null;
      return f && e && pl ? { op: 'furniture.swap', id: f.id, type: e.type, w: e.w, d: e.d, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId } : null;
    }
    case 'door.move': {
      const d = pick(rnd, part.doors.filter((x) => x.kind !== 'freisitz'));
      return d ? { op: 'door.move', id: d.id, t: clampDoorT(part, d, d.t + range(rnd, -1.5, 1.5)) } : null;
    }
    case 'door.flip': {
      const d = pick(rnd, part.doors);
      if (!d) return null;
      if (rnd() < 0.5) return { op: 'door.flip', id: d.id, hinge: d.hinge === 'a' ? 'b' : 'a' };
      return { op: 'door.flip', id: d.id, swingInto: d.rooms[0] === d.swingInto ? d.rooms[1] : d.rooms[0] };
    }
    case 'door.add': {
      const w = pick(rnd, part.walls.filter((x) => x.kind === 'innen' && x.thickness > 0));
      if (!w) return null;
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      const t = freeDoorT(part, w.id, NEW_DOOR.width, rnd() < 0.5 ? len / 2 : range(rnd, 0, len));
      return t === null ? null : { op: 'door.add', id: newId(ctx, 'nd', `door:${w.id}`), wallId: w.id, t };
    }
    case 'door.remove': {
      const d = pick(rnd, part.doors.filter((x) => x.kind === 'innen'));
      return d ? { op: 'door.remove', id: d.id } : null;
    }
    case 'room.rename': {
      const r = pick(rnd, part.rooms.filter((x) => dtoRoomOf({ units }, part, x.id)));
      if (!r) return null;
      return rnd() < 0.5 ? { op: 'room.rename', id: r.id, label: `Raum ${Math.floor(rnd() * 100)}` } : { op: 'room.rename', id: r.id, type: pick(rnd, ROOM_TYPES)!, label: 'Neu' };
    }
    case 'wall.move':
    case 'wall.nudge':
    case 'wall.depth': {
      const w = pick(rnd, part.walls.filter(editableOld));
      const chain = w ? wallChain(part, w.id) : null;
      if (!w || !chain) return null;
      let delta: number;
      if (kind === 'wall.move') delta = snapWallDelta(part, chain, range(rnd, -1.5, 1.5));
      else {
        const [lo, hi] = wallMoveRange(part, chain);
        const rawD = kind === 'wall.nudge' ? (rnd() < 0.5 ? -1 : 1) * (rnd() < 0.5 ? 0.25 : WALL_GRID_M) : range(rnd, -1, 1);
        const k = kind === 'wall.nudge' ? 10000 : 1000;
        delta = Math.round(Math.max(lo, Math.min(hi, rawD)) * k) / k;
      }
      return Math.abs(delta) < 0.0005 ? null : { op: 'wall.move', id: w.id, delta };
    }
    case 'wall.line': {
      // wie PlanSheet: ganze Wandlinie, wo der Wandgraph rechnet; Versatz gefangen bzw. begrenzt wie beim Ziehen und mit den Pfeiltasten
      if (!graphOk(ctx, part)) return null;
      const chains = part.walls.filter(editableOld).map((w) => wallChain(part, w.id, { line: true })).filter((c) => !!c?.line);
      const chain = pick(rnd, chains);
      if (!chain) return null;
      let delta: number;
      if (rnd() < 0.6) delta = snapWallDelta(part, chain, range(rnd, -1.5, 1.5));
      else { const [lo, hi] = wallMoveRange(part, chain); delta = Math.round(Math.max(lo, Math.min(hi, range(rnd, -1, 1))) * 1000) / 1000; }
      // übernommen nur, was greift (planEditor.push lehnt sonst ab: z. B. schräger Anschluss am Linienende, der weit gleiten müsste)
      return Math.abs(delta) < 0.0005 ? null : valid(ctx, { op: 'wall.move', id: chain.ax.w.id, delta, line: true });
    }
    case 'wall.core': {
      // Kernwand: wie PlanSheet ganze Linie (Wandgraph) bzw. mit Alt nur das Stück; Versatz gefangen bzw. begrenzt
      const w = pick(rnd, part.walls.filter((x) => x.kind === 'kern' && isEditableWall(x)));
      const line = graphOk(ctx, part) && rnd() < 0.7;
      const chain = w ? wallChain(part, w.id, { line }) : null;
      if (!w || !chain) return null;
      let delta: number;
      if (rnd() < 0.6) delta = snapWallDelta(part, chain, range(rnd, -1.5, 1.5));
      else { const [lo, hi] = wallMoveRange(part, chain); delta = Math.round(Math.max(lo, Math.min(hi, range(rnd, -1, 1))) * 1000) / 1000; }
      return Math.abs(delta) < 0.0005 ? null : valid(ctx, { op: 'wall.move', id: w.id, delta, ...(line ? { line } : {}) });
    }
    case 'wall.remove':
    case 'wall.clean': {
      const w = pick(rnd, part.walls.filter((x) => isRemovableWall(part, x.id)));
      if (!w) return null;
      // die Oberfläche speichert nur, was greift (planEditor.push): eine Wand, deren Löschen ein Loch ließe (beide Enden frei im
      // zusammengelegten Raum), lehnt removeWall ab
      const op: PlanOp = kind === 'wall.clean' ? { op: 'wall.remove', id: w.id, clean: true } : { op: 'wall.remove', id: w.id };
      return applyPlanOps(ctx.base, [...ctx.ops, op]).skipped ? null : op;
    }
    case 'room.remove': {
      // wie PlanSheet removeRoomSel: alle löschbaren Wände zum Nachbarn als Gruppe; übernommen nur, wenn alle greifen (pushGroup)
      const r = pick(rnd, part.rooms.filter((x) => x.unitId));
      const plan = r ? roomRemoval(part, r.id) : null;
      if (!plan || !('walls' in plan)) return null;
      const group = `g${ctx.ops.length + 1}:room`;
      const ops: PlanOp[] = plan.walls.map((id) => ({ op: 'wall.remove', id, clean: true, group }));
      return applyPlanOps(ctx.base, [...ctx.ops, ...ops]).skipped ? null : ops;
    }
    case 'wall.trim': {
      // wie PlanSheet (Endgriff im Band um die Achse): Spielraum je Ende, Zeiger längs der Achse (auch über den Spielraum hinaus und
      // nahe an Rauten), gefangen wie in der Oberfläche
      if (!graphOk(ctx, part)) return null;
      // (Spielraum je Ende baut den Graphen: nur für eine zufällige Innenwand)
      const w = pick(rnd, part.walls.filter((x) => x.kind === 'innen' && x.thickness > 0));
      const end = rnd() < 0.5 ? 'a' as const : 'b' as const;
      const c = w ? { w, end, range: wallTrimRange(part, w.id, end) } : null;
      if (!c || !c.range || c.range.max - c.range.min <= 1e-3) return null;
      const R = c.range;
      const st = pick(rnd, R.stops);
      // an Rauten knapp daneben (Fang); am Wandende bzw. an der nächsten Wand auch weiter davor – knapp davor rastet die Oberfläche seit
      // 22.11. wieder ein (kein Spalt unter der Mindestlichte, planDrawBind.ts snapWallTrim)
      const s = rnd() < 0.5 && st ? st.len + (st.kind === 'joint' ? range(rnd, -0.08, 0.08) : range(rnd, -1.5, 0.08)) : range(rnd, R.min - 0.3, R.max + 0.3);
      const off = range(rnd, -0.1, 0.1);
      const q: FpModelPt = [R.keep[0] + R.dir[0] * s - R.dir[1] * off, R.keep[1] + R.dir[1] * s + R.dir[0] * off];
      const kinds = new Set<SnapKind>(rnd() < 0.8 ? ['endpoint', 'grid'] : []);
      const r = snapWallTrim({ wallId: c.w.id, end: c.end, range: R }, q, { kinds, scale: 0.02 });
      return r.op ? valid(ctx, r.op) : null;
    }
    case 'room.removeAny': {
      // wie PlanSheet removeRoomSel: Nachbar aus der Auswahl (auch über Teilstücke), Gruppe; übernommen nur, wenn alle greifen
      const r = pick(rnd, part.rooms.filter((x) => x.unitId));
      const plan = r ? roomRemoval(part, r.id, { partial: true }) : null;
      if (!plan || !('options' in plan) || !plan.options) return null;
      const o = rnd() < 0.6 ? plan.options[0]! : pick(rnd, plan.options)!;
      const group = `g${ctx.ops.length + 1}:room`;
      const ops = o.ops.map((x) => ({ ...x, group }) as PlanOp);
      return applyPlanOps(ctx.base, [...ctx.ops, ...ops]).skipped ? null : ops;
    }
    case 'room.move':
    case 'room.swap': {
      // wie PlanSheet applyRoomCand: Kandidaten des Raums, eins gewählt, Operationen samt Einrichtung als Gruppe (pushGroup)
      // Räume mit (geometrischen) Zielen der gewünschten Art, dann nachgerechnet wie die Oberfläche
      const want = kind === 'room.move' ? 'move' : 'swap';
      const r = pick(rnd, part.rooms.filter((x) => x.unitId && roomMoveCandidates(part, units, x.id).candidates.some((c) => c.kind === want)));
      const plan = r ? roomDragPlan(ctx.base, ctx.ops, part, units, r.id) : null;
      const c = plan ? pick(rnd, plan.candidates.filter((x) => x.kind === (kind === 'room.move' ? 'move' : 'swap'))) : undefined;
      if (!plan || !c) return null;
      const group = `g${ctx.ops.length + 1}:${kind === 'room.move' ? 'roommove' : 'roomswap'}`;
      const ops = roomDragOps(ctx.base, ctx.ops, part, units, plan, c, (k, i) => newId(ctx, k === 'wall' ? 'nw' : 'nf', `room:${plan.source}:${c.target}:${k}:${i}`)).map((o) => ({ ...o, group }));
      if (!ops.length) return null;
      const res = applyPlanOps(ctx.base, [...ctx.ops, ...ops]);
      if (res.skipped) { roomOffered.push({ kind, ops, seq: [...ctx.ops] }); return null; }
      // Möbel entfallen nie: dieselben Kennungen vorher und nachher, keine Hinzufügungen bzw. Löschungen
      const ids = (ps: readonly FpModel[]) => ps.flatMap((p) => p.furniture.map((f) => f.id)).sort().join(',');
      // (gelockerter Tausch „zu klein“, 11.12.2026: was auch kleiner keinen Platz findet, entfällt, der Raum wird neu eingerichtet)
      if (!(c.kind === 'swap' && c.notes.includes('small')) && (ids(res.parts!) !== ids(parts) || ops.some((o) => o.op === 'furniture.remove' || o.op === 'furniture.add'))) { roomOffered.push({ kind: `${kind} Möbel`, ops, seq: [...ctx.ops] }); return null; }
      // Versetzen auf eine freie Lage: keine neuen Fehler an Möbeln der Wohnung (roomDragPlan rechnet das nach); Konfliktlagen dürfen neue
      // Befunde haben (Nutzerentscheidung 20.11.), die Möbelzahl prüft die Zeile oben
      if (kind === 'room.move' && !(c.kind === 'move' && c.conflict?.length)) {
        const uid = part.rooms.find((x) => x.id === plan.source)?.unitId ?? null;
        const p1 = res.parts![parts.indexOf(part)]!;
        const was = furnitureErrors(part, units, uid);
        const now = [...furnitureErrors(p1, res.variant.units, uid)].filter((k) => !was.has(k));
        if (now.length) { roomOffered.push({ kind: `${kind} Möbelfehler ${now.join(',')}`, ops, seq: [...ctx.ops] }); return null; }
      }
      return ops;
    }
    case 'wall.add': {
      const r = pick(rnd, part.rooms.filter((x) => x.unitId));
      const hit = r ? dtoRoomOf({ units }, part, r.id) : null;
      if (!r || !hit) return null;
      const L = hit.room.polygon.map((p) => toLocal(part.frame, p));
      let best = 0, deg = 0;
      for (let i = 0; i < L.length; i++) {
        const a = L[i]!, b = L[(i + 1) % L.length]!;
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len > best) { best = len; deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI; }
      }
      let angle = Math.round(((((deg + 90) % 180) + 180) % 180) * 1000) / 1000;
      if (rnd() < 0.4) angle = (angle + 90) % 180;
      const q = pointIn(rnd, L);
      const p = q ? snapWallInsert(part, units, r.id, angle, q) : null;
      if (!p) return null;
      const spec = { id: newId(ctx, 'nw', `wall:${r.id}`), roomId: r.id, p, angle, door: rnd() < 0.7 };
      return canAddWall(part, units, spec) ? { op: 'wall.add', ...spec } : null;
    }
    // ---- Wandgraph (Dok. 57 E2): wie die Werkzeuge in E3 sie erzeugen werden; gültig = angewandt ohne Überspringen ----
    case 'wall.draw': {
      const r = pick(rnd, part.rooms.filter((x) => x.unitId))!;
      const hit = r ? dtoRoomOf(ctx.res.variant, part, r.id) : null;
      if (!hit) return null;
      const L = hit.room.polygon.map((q) => toLocal(part.frame, q));
      const p = pointIn(rnd, L);
      if (!p) return null;
      const line = wallAddLine(part, { roomId: r.id, p, angle: Math.round(range(rnd, 0, 180) * 10) / 10 });
      if (!line) return null;
      // ganz durch den Raum (teilt ihn) oder frei endend
      const k = rnd() < 0.6 ? 1 : range(rnd, 0.4, 0.8);
      const b: [number, number] = [line.a[0] + (line.b[0] - line.a[0]) * k, line.a[1] + (line.b[1] - line.a[1]) * k];
      const op: PlanOp = { op: 'wall.draw', id: newId(ctx, 'nd', `draw:${r.id}`), a: [r4(line.a[0]), r4(line.a[1])], b: [r4(b[0]), r4(b[1])], door: rnd() < 0.5 };
      return valid(ctx, op);
    }
    case 'node.move': {
      const nodes = graphNodes(part).filter((n) => n.movable && n.walls.some((id) => part.walls.find((w) => w.id === id)?.kind === 'innen'));
      const n = pick(rnd, nodes);
      if (!n) return null;
      const id = n.walls.find((x) => part.walls.find((w) => w.id === x)?.kind === 'innen')!;
      const op: PlanOp = { op: 'node.move', id, p: [r4(n.p[0]), r4(n.p[1])], to: [r4(n.p[0] + range(rnd, -0.5, 0.5)), r4(n.p[1] + range(rnd, -0.5, 0.5))] };
      return valid(ctx, op);
    }
    case 'wall.split': {
      const w = pick(rnd, part.walls.filter((x) => x.kind === 'innen' && Math.hypot(x.b[0] - x.a[0], x.b[1] - x.a[1]) > 1));
      if (!w) return null;
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      return valid(ctx, { op: 'wall.split', id: w.id, t: r4(range(rnd, 0.3, len - 0.3)) });
    }
  }
}
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
/** Operation, die sich anwenden lässt (die Werkzeuge bieten nur solche an) */
function valid(ctx: Ctx, op: PlanOp): PlanOp | null {
  return applyPlanOps(ctx.base, [...ctx.ops, op]).skipped === 0 ? op : null;
}

// ---- Invarianten ----
const finiteDeep = (x: unknown, path = ''): string | null => {
  if (typeof x === 'number') return Number.isFinite(x) ? null : path;
  if (x && typeof x === 'object') {
    for (const [k, v] of Object.entries(x)) { const r = finiteDeep(v, `${path}.${k}`); if (r) return r; }
  }
  return null;
};
/** zwei Strecken schneiden sich echt (nicht an gemeinsamen Endpunkten) */
function properCross(a: PtM, b: PtM, c: PtM, d: PtM): boolean {
  const o = (p: PtM, q: PtM, r: PtM) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  const eps = 1e-9;
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}
function selfCrossing(poly: readonly PtM[]): boolean {
  const n = poly.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (properCross(poly[i]!, poly[(i + 1) % n]!, poly[j]!, poly[(j + 1) % n]!)) return true;
  }
  return false;
}
const unitSums = (v: FpVariant): Map<number, number> => new Map(v.units.map((u) => [u.index, u.rooms.reduce((s, r) => s + r.areaM2, 0)]));
const ring = (p: readonly PtM[]): Ring => p.map((q) => [q.x, q.y] as [number, number]);
const bboxHit = (a: readonly PtM[], b: readonly PtM[]): boolean => {
  const bx = (p: readonly PtM[]) => [Math.min(...p.map((q) => q.x)), Math.min(...p.map((q) => q.y)), Math.max(...p.map((q) => q.x)), Math.max(...p.map((q) => q.y))];
  const [a0, a1, a2, a3] = bx(a), [b0, b1, b2, b3] = bx(b);
  return a0! < b2! && b0! < a2! && a1! < b3! && b1! < a3!;
};
/** haben alle Räume an der Kette ein Polygon? (nachgebildete Fixtures: Räume ohne trennende Modellwand bleiben ohne) */
function sidesMapped(res: PlanEditResult, wallId: string, line = false): boolean {
  const part = res.parts!.find((p) => p.walls.some((w) => w.id === wallId))!;
  const ch = wallChain(part, wallId, { line });
  const m = mappedRooms(res);
  return !ch || ch.ids.every((id) => { const w = part.walls.find((x) => x.id === id)!; return [w.roomLeft, w.roomRight].every((r) => !r || m.has(r)); });
}
/** Fläche, um die sich Wohnungen beim Verschieben ändern dürfen: Bänder der angeschlossenen Wände über den Versatz */
function attachedBand(res: PlanEditResult, wallId: string, delta: number, line = false): number {
  const part = res.parts!.find((p) => p.walls.some((w) => w.id === wallId))!;
  const ch = wallChain(part, wallId, { line });
  // schief angeschlossene Wände (Knoten verschoben, Dok. 57 E2): Band um 1/sin(Winkel) breiter
  const sinTo = (w: { a: FpModelPt; b: FpModelPt }) => { const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1; return Math.max(0.2, Math.abs(((w.b[0] - w.a[0]) / l) * ch!.ax.ey - ((w.b[1] - w.a[1]) / l) * ch!.ax.ex)); };
  return ch ? ch.attached.reduce((s, a) => { const w = part.walls.find((x) => x.id === a.id); return s + (w ? w.thickness / sinTo(w) : 0); }, 0) * Math.abs(delta) * 1.5 : 0;
}
/** Kernwand verschoben: Streifen zwischen alter und neuer Lage (Kettenlänge samt Wandstärke × Versatz), sonst 0 */
function coreStrip(res: PlanEditResult, wallId: string, delta: number, line = false): number {
  const part = res.parts!.find((p) => p.walls.some((w) => w.id === wallId))!;
  const w = part.walls.find((x) => x.id === wallId)!;
  if (w.kind !== 'kern') return 0;
  const ch = wallChain(part, wallId, { line });
  return ch ? (ch.t1 - ch.t0 + w.thickness) * Math.abs(delta) : 0;
}
/**
 * Knoten verschieben: Fläche, die die Trenn- und (seit 28.11.2026 frei) Kern- und Schachtwände am Knoten zwischen Wohnungen bzw.
 * Wohnung und Treppenhaus überstreichen (Dreieck je Wand, fernes Ende fest)
 */
function nodeSwept(res: PlanEditResult, op: Extract<PlanOp, { op: 'node.move' }>): number {
  const part = res.parts!.find((p) => p.walls.some((w) => w.id === op.id));
  if (!part) return 0;
  const n = graphNodes(part).reduce<ReturnType<typeof graphNodes>[number] | null>((m, x) => (!m || Math.hypot(x.p[0] - op.p[0], x.p[1] - op.p[1]) < Math.hypot(m.p[0] - op.p[0], m.p[1] - op.p[1]) ? x : m), null);
  if (!n) return 0;
  const mv = [op.to[0] - n.p[0], op.to[1] - n.p[1]];
  return n.walls.reduce((s, id) => {
    const w = part.walls.find((x) => x.id === id);
    if (!w || (w.kind !== 'trenn' && w.kind !== 'kern' && w.kind !== 'schacht')) return s;
    const far = Math.hypot(w.a[0] - n.p[0], w.a[1] - n.p[1]) > Math.hypot(w.b[0] - n.p[0], w.b[1] - n.p[1]) ? w.a : w.b;
    return s + Math.abs((far[0] - n.p[0]) * mv[1]! - (far[1] - n.p[1]) * mv[0]!) / 2;
  }, 0);
}
/** wie nodeSwept, nur Kern- und Schachtwände (Fläche, die zwischen Wohnungen und Treppenhaus wechselt) */
function coreSwept(res: PlanEditResult, op: Extract<PlanOp, { op: 'node.move' }>): number {
  const part = res.parts!.find((p) => p.walls.some((w) => w.id === op.id));
  if (!part) return 0;
  const n = graphNodes(part).reduce<ReturnType<typeof graphNodes>[number] | null>((m, x) => (!m || Math.hypot(x.p[0] - op.p[0], x.p[1] - op.p[1]) < Math.hypot(m.p[0] - op.p[0], m.p[1] - op.p[1]) ? x : m), null);
  if (!n) return 0;
  const mv = [op.to[0] - n.p[0], op.to[1] - n.p[1]];
  return n.walls.reduce((s, id) => {
    const w = part.walls.find((x) => x.id === id);
    if (!w || (w.kind !== 'kern' && w.kind !== 'schacht')) return s;
    const far = Math.hypot(w.a[0] - n.p[0], w.a[1] - n.p[1]) > Math.hypot(w.b[0] - n.p[0], w.b[1] - n.p[1]) ? w.a : w.b;
    return s + Math.abs((far[0] - n.p[0]) * mv[1]! - (far[1] - n.p[1]) * mv[0]!) / 2;
  }, 0);
}
/** Modellräume, die über ihren Schildpunkt genau ein Raumpolygon finden */
function mappedRooms(res: PlanEditResult): Map<string, string> {
  const out = new Map<string, string>();
  for (const p of res.parts ?? []) for (const r of p.rooms) {
    if (!r.unitId) continue;
    const h = dtoRoomAt(res.variant.units, p.frame, r.at);
    if (h) out.set(r.id, `${h.ui}:${h.ri}`);
  }
  return out;
}

/** Zustand vergleichbar machen: Räume, Wände, Türen, Möbel; Zahlen auf `tol` gerundet */
function shape(res: PlanEditResult, tol: number): unknown {
  const R = (x: unknown): unknown => typeof x === 'number' ? Math.round(x / tol) * tol + 0 : Array.isArray(x) ? x.map(R) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, R(v)])) : x;
  return R({
    units: res.variant.units.map((u) => ({ index: u.index, rooms: u.rooms.map((r) => ({ type: r.type, label: r.label, areaM2: r.areaM2, polygon: canon(r.polygon) })) })),
    parts: res.parts?.map((p) => ({ walls: p.walls, rooms: p.rooms.map((r) => ({ ...r, at: undefined, wallIds: [...r.wallIds].sort() })), doors: p.doors, furniture: p.furniture, windows: p.windows }))
  });
}

/** Raumkennungen, auf die schon die Ausgangsfassung verweist, ohne dass es den Raum gibt (Treppenhaus u. ä.) */
let danglingInBase = new Set<string>();
/**
 * Eigenheiten der Ausgangsfassung, die die Schritt-Invarianten nicht anmahnen (schiefe Pläne des Generators): Raumpolygone, die sich
 * schon dort überdecken (Keil an der 84°-Ecke, 1,3 dm²), und Modellräume, deren Schildpunkte im selben Polygon liegen (Gebäudefuge)
 */
let overlapInBase = new Set<string>();
/** Polygone der Ausgangsfassung, die über ihre Wände hinausreichen (Polygon größer als die Modellfläche, Keil an der 84°-Ecke): um
 *  so viel dürfen neu abgeleitete Nachbarn sie überdecken */
let oversizeInBase = new Map<string, number>();
let sharedInBase = new Set<string>();
const polyKey = (p: readonly PtM[]): string => JSON.stringify(p);
function dangling(v: FpVariant): Set<string> {
  overlapInBase = new Set();
  for (const u of v.units) for (let i = 0; i < u.rooms.length; i++) for (let j = i + 1; j < u.rooms.length; j++) {
    const a = u.rooms[i]!.polygon, b = u.rooms[j]!.polygon;
    if (a.length < 3 || b.length < 3 || !bboxHit(a, b)) continue;
    const ov = polygonClipping.intersection([ring(a)], [ring(b)]).reduce((s, pg) => s + polyArea(pg[0]!.map(([x, y]) => ({ x, y }))), 0);
    if (ov >= 0.01) { overlapInBase.add(`${polyKey(a)}|${polyKey(b)}`); overlapInBase.add(`${polyKey(b)}|${polyKey(a)}`); }
  }
  sharedInBase = new Set();
  const m = mappedRooms({ variant: v, parts: v.model as FpModel[] } as PlanEditResult);
  oversizeInBase = new Map();
  for (const p of v.model as FpModel[]) for (const r of p.rooms) {
    const k = m.get(r.id);
    if (!k) continue;
    const [ui, ri] = k.split(':').map(Number);
    const dto = v.units[ui!]?.rooms[ri!];
    if (dto && polyArea(dto.polygon) - r.areaM2 > 0.1) oversizeInBase.set(polyKey(dto.polygon), polyArea(dto.polygon) - r.areaM2);
  }
  const byKey = new Map<string, string[]>();
  for (const [id, key] of m) byKey.set(key, [...(byKey.get(key) ?? []), id]);
  for (const ids of byKey.values()) if (ids.length > 1) for (const id of ids) sharedInBase.add(id);
  const out = new Set<string>();
  for (const p of v.model as FpModel[]) {
    const rooms = new Set(p.rooms.map((r) => r.id));
    const refs = [...p.walls.flatMap((w) => [w.roomLeft, w.roomRight]), ...p.doors.flatMap((d) => [...d.rooms, d.swingInto]), ...p.furniture.map((f) => f.roomId)];
    for (const id of refs) if (id && !rooms.has(id)) out.add(id);
  }
  return out;
}

/** Polygon ohne gerade durchlaufende Ecken, ab der kleinsten Ecke (für Vergleiche: gleiche Form, gleiche Darstellung) */
function canon(poly: readonly PtM[]): PtM[] {
  const p = simplify([...poly], 0.002);
  let k = 0;
  for (let i = 1; i < p.length; i++) if (p[i]!.x < p[k]!.x - 1e-6 || (Math.abs(p[i]!.x - p[k]!.x) <= 1e-6 && p[i]!.y < p[k]!.y)) k = i;
  return [...p.slice(k), ...p.slice(0, k)];
}

interface Stats { applied: Record<string, number>; rejected: Record<string, number>; unexpectedSkip: Record<string, number> }

function checkStep(base: FpVariant, before: PlanEditResult, after: PlanEditResult, op: PlanOp, ops: PlanOp[], where: string): void {
  // Raumpolygone
  for (const u of after.variant.units) {
    for (const r of u.rooms) {
      const w = `${where} Wohnung ${u.index} ${r.type}/${r.label}`;
      expect(r.polygon.length, w).toBeGreaterThanOrEqual(3);
      expect(finiteDeep(r.polygon), w).toBeNull();
      const a = polyArea(r.polygon);
      expect(a, w).toBeGreaterThan(0.05);
      expect(Math.abs(a - r.areaM2), `${w} Fläche ${r.areaM2} ≠ Polygon ${a}`).toBeLessThan(0.02);
      expect(selfCrossing(r.polygon), `${w} Polygon überschlägt sich`).toBe(false);
    }
  }
  expect(finiteDeep(after.parts), where).toBeNull();
  // Flächenbilanz je Wohnung: nur Wandbänder (Löschen +, Einfügen −) bzw. Trennwand (beide Wohnungen gegenläufig)
  const s0 = unitSums(before.variant), s1 = unitSums(after.variant);
  // Flächen des Generators weichen bis 0,02 m² vom Polygon ab (eigene Rundung); jeder neu berechnete Raum darf so viel springen
  // … und ein Raum, dessen Polygon der Variante anders geschnitten ist als die Modellfläche (Keil an der 84°-Ecke: 42,06 statt 41,05 m²),
  // springt beim Neuberechnen auf die Modellfläche (Wandgraph, planGraph/match.ts)
  const mapped0 = mappedRooms(before);
  const modelArea = new Map<string, number>();
  for (const p of before.parts ?? []) for (const r of p.rooms) { const k = mapped0.get(r.id); if (k) modelArea.set(k, r.areaM2); }
  // … und ein Raum eines Altplans mit Basisabweichung (Fläche des Generators passt nicht zu den Wänden, planGraph/match.ts) springt
  // beim ersten Eingriff auf die Fläche seiner Wände – um die vermerkte Abweichung (PlanEditResult.based, der Editor nennt sie)
  const based0 = new Set((before.based ?? []).map((b) => b.roomId));
  const basedNow = new Map<string, number>();
  for (const b of after.based ?? []) {
    const k = based0.has(b.roomId) ? undefined : mapped0.get(b.roomId);
    if (k) basedNow.set(k, Math.abs(b.base));
  }
  const recalc = (ix: number) => {
    const ui = before.variant.units.findIndex((u) => u.index === ix);
    const u0 = before.variant.units[ui], u1 = after.variant.units.find((u) => u.index === ix);
    if (!u0 || !u1) return 0;
    return u0.rooms.reduce((s, r, i) => {
      if (u1.rooms[i] === r) return s;
      const m = modelArea.get(`${ui}:${i}`);
      return s + 0.02 + (m !== undefined && Math.abs(m - r.areaM2) > 0.02 ? Math.abs(m - r.areaM2) : 0) + (basedNow.get(`${ui}:${i}`) ?? 0);
    }, 0) + Math.max(0, u1.rooms.length - u0.rooms.length) * 0.02;
  };
  /** vermerkte Basisabweichungen der Wohnung in diesem Schritt (Löschen, Einfügen: auch nach oben) */
  const basedIn = (ix: number) => { const ui = before.variant.units.findIndex((u) => u.index === ix); let t = 0; for (const [k, v] of basedNow) if (k.startsWith(`${ui}:`)) t += v; return t; };
  let total = 0, slack = 0;
  // Raum versetzen bzw. tauschen (Gruppe): Bilanz über die ganze Gruppe – neue Wände −, verschwundene +; Tauschen ändert keine Fläche
  const roomGroup = /:(roommove|roomswap)$/.exec(op.group ?? '')?.[1];
  const wallsOf = (r: PlanEditResult) => new Map(r.parts!.flatMap((p) => p.walls).map((w) => [w.id, w] as const));
  const bandOf = (ws: FpModel['walls']) => ws.reduce((sum, w) => sum + (Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) + w.thickness) * (w.thickness + 0.004), 0);
  // Wand kürzen (wall.trim, auch in der Gruppe „Raum löschen“): Bänder der geänderten Längen
  const groupOps = op.group ? ops.slice(ops.findIndex((o, k) => o.group === op.group && ops.slice(k).every((x) => x.group === op.group))) : [op];
  const trimmed = groupOps.some((o) => o.op === 'wall.trim');
  let trimBand = 0, trimCount = 0;
  if (trimmed) {
    const w0 = wallsOf(before), w1 = wallsOf(after);
    for (const id of new Set([...w0.keys(), ...w1.keys()])) {
      const a = w0.get(id), b = w1.get(id);
      const L = (w?: FpModel['walls'][number]) => (w ? Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) : 0);
      const dl = Math.abs(L(b) - L(a));
      if (dl < 1e-6) continue;
      const th = (a ?? b)!.thickness;
      trimBand += (dl + th) * (th + 0.004);
      trimCount++;
    }
  }
  for (const [ix, a1] of s1) {
    const d = a1 - (s0.get(ix) ?? 0);
    total += d;
    slack += recalc(ix);
    if (trimmed) {
      // Wand gekürzt bzw. verlängert (auch in „Raum löschen“): höchstens die Bänder der geänderten Wandlängen samt Köpfen
      expect(Math.abs(d), `${where} Fläche Wohnung ${ix} nach Kürzen`).toBeLessThanOrEqual(trimBand + 0.03 * Math.max(1, trimCount) + recalc(ix) + basedIn(ix));
    } else if (roomGroup === 'roomswap') {
      expect(Math.abs(d), `${where} Fläche Wohnung ${ix} ändert sich beim Tauschen`).toBeLessThan(1e-9);
    } else if (roomGroup === 'roommove') {
      const w0 = wallsOf(before), w1 = wallsOf(after);
      const added = [...w1.values()].filter((w) => !w0.has(w.id)), gone = [...w0.values()].filter((w) => !w1.has(w.id));
      expect(d, `${where} Fläche Wohnung ${ix} nach Versetzen`).toBeGreaterThanOrEqual(-(bandOf(added) + 0.03 * Math.max(1, added.length) + recalc(ix)));
      expect(d, `${where} Fläche Wohnung ${ix} nach Versetzen`).toBeLessThanOrEqual(bandOf(gone) + 0.03 * Math.max(1, gone.length) + recalc(ix));
    } else if (op.op === 'wall.move') {
      // nur um die Bänder der angeschlossenen Wände, die länger bzw. kürzer werden
      const w = before.parts!.flatMap((p) => p.walls).find((x) => x.id === op.id)!;
      if (w.kind === 'kern') expect(Math.abs(d), `${where} Fläche Wohnung ${ix} ändert sich beim Verschieben einer Kernwand um ${d}`).toBeLessThan(attachedBand(before, op.id, op.delta, op.line === true) + coreStrip(before, op.id, op.delta, op.line === true) + recalc(ix) + 0.02);
      if (w.kind === 'innen' && sidesMapped(before, op.id, op.line === true)) expect(Math.abs(d), `${where} Fläche Wohnung ${ix} ändert sich beim Verschieben einer Innenwand um ${d}`).toBeLessThan(attachedBand(before, op.id, op.delta, op.line === true) + recalc(ix) + 0.02);
    } else if (op.op === 'wall.remove') {
      // alle verschwundenen Wände (eine Gruppe „Raum löschen“, mitgenommene Wandreste): höchstens ihre Bänder
      const gone = before.parts!.flatMap((p) => p.walls).filter((x) => !after.parts!.some((p) => p.walls.some((y) => y.id === x.id)));
      const band = gone.reduce((sum, w) => sum + Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) * (w.thickness + 0.004), 0);
      expect(d, `${where} Fläche Wohnung ${ix} nach Löschen`).toBeGreaterThanOrEqual(-0.03 - recalc(ix));
      expect(d, `${where} Fläche Wohnung ${ix} nach Löschen`).toBeLessThanOrEqual(band + 0.03 * Math.max(1, gone.length) + basedIn(ix));
    } else if (op.op === 'wall.add') {
      const w = after.parts!.flatMap((p) => p.walls).find((x) => x.id === op.id)!;
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      expect(d, `${where} Fläche Wohnung ${ix} nach Einfügen`).toBeLessThanOrEqual(0.03 + basedIn(ix));
      expect(d, `${where} Fläche Wohnung ${ix} nach Einfügen`).toBeGreaterThanOrEqual(-(len * (w.thickness + 0.004) + 0.03 + recalc(ix)));
    } else if (op.op === 'wall.draw') {
      // neue Wand: Fläche nimmt höchstens um ihr Band ab (Kopf am freien Ende inklusive)
      const w = after.parts!.flatMap((p) => p.walls).find((x) => x.id === op.id)!;
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      expect(d, `${where} Fläche Wohnung ${ix} nach Zeichnen`).toBeLessThanOrEqual(0.03 + basedIn(ix));
      expect(d, `${where} Fläche Wohnung ${ix} nach Zeichnen`).toBeGreaterThanOrEqual(-((len + w.thickness) * (w.thickness + 0.004) + 0.03 + slack));
    } else if (op.op === 'node.move') {
      // Wände am Knoten drehen bzw. strecken sich: höchstens ihre Bänder über den Weg
      // … und an einem Trennwand-Knoten wandert die Wohnungsgrenze mit (Umriss folgt, graphMoveNode): je Trennwand höchstens das
      // überstrichene Dreieck zwischen den Wohnungen; die Summe über alle Wohnungen bleibt bei den Bändern (Prüfung unten)
      const dist = Math.hypot(op.to[0] - op.p[0], op.to[1] - op.p[1]);
      expect(Math.abs(d), `${where} Fläche Wohnung ${ix} nach Knoten verschieben`).toBeLessThan(dist * 0.6 + nodeSwept(before, op) + recalc(ix) + 0.05);
    } else expect(Math.abs(d), `${where} Fläche Wohnung ${ix} ändert sich bei ${op.op}`).toBeLessThan(1e-9);
  }
  // Kernwand: die Wohnungen geben den überstrichenen Streifen an das Treppenhaus ab bzw. bekommen ihn (Kettenlänge × Versatz)
  if (op.op === 'wall.move') expect(Math.abs(total), `${where} Gesamtfläche ändert sich beim Verschieben um ${total}`).toBeLessThan(attachedBand(before, op.id, op.delta, op.line === true) + coreStrip(before, op.id, op.delta, op.line === true) + slack + 0.01);
  // Kernwände rutschen nie (weiter) in Treppenlauf, Podest, Aufzug oder Schacht (Sperrflächen, parseFpModel). Der Generator zeichnet
  // die Flächen bis an die Wandachse (Laubengang): die halbe Wandstärke liegt schon in der Ausgangsfassung darin
  const inKeepOut = (res: PlanEditResult): Map<string, number> => {
    const out = new Map<string, number>();
    for (const p of res.parts ?? []) {
      for (const w of p.walls) {
        if (w.kind !== 'kern' || !p.keepOut?.length) continue;
        const l = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1, ex = (w.b[0] - w.a[0]) / l, ey = (w.b[1] - w.a[1]) / l, h = w.thickness / 2;
        const band: Ring = ([[0, -h], [l, -h], [l, h], [0, h]] as const).map(([t, o]) => [w.a[0] + ex * t - ey * o, w.a[1] + ey * t + ex * o] as [number, number]);
        let hit = 0;
        for (const k of p.keepOut) hit += polygonClipping.intersection([band], [k.map((q) => [q[0], q[1]] as [number, number])]).reduce((sum, pg) => sum + Math.abs(polyArea(pg[0]!.slice(0, -1).map(([x, y]) => ({ x, y })))), 0);
        out.set(w.id, hit);
      }
    }
    return out;
  };
  const keep0 = inKeepOut(before);
  for (const [id, hit] of inKeepOut(after)) expect(hit, `${where} Kernwand ${id} rutscht in eine Sperrfläche`).toBeLessThan((keep0.get(id) ?? 0) + 1e-3);
  // Kernknoten: die Fläche des Treppenhauses (keine Wohnung) wechselt mit – so viel, wie die Kernwände am Knoten überstreichen
  if (op.op === 'node.move') expect(Math.abs(total), `${where} Gesamtfläche ändert sich beim Knoten verschieben um ${total}`).toBeLessThan(Math.hypot(op.to[0] - op.p[0], op.to[1] - op.p[1]) * 0.6 + slack + 0.05 + coreSwept(before, op));
  // Räume einer Wohnung überlappen sich nicht
  for (const u of after.variant.units) {
    for (let i = 0; i < u.rooms.length; i++) for (let j = i + 1; j < u.rooms.length; j++) {
      const a = u.rooms[i]!.polygon, b = u.rooms[j]!.polygon;
      if (!bboxHit(a, b) || overlapInBase.has(`${polyKey(a)}|${polyKey(b)}`)) continue;
      const ov = polygonClipping.intersection([ring(a)], [ring(b)]).reduce((s, pg) => s + polyArea(pg[0]!.map(([x, y]) => ({ x, y }))), 0);
      const excess = Math.max(oversizeInBase.get(polyKey(a)) ?? 0, oversizeInBase.get(polyKey(b)) ?? 0);
      expect(ov, `${where} Wohnung ${u.index}: ${u.rooms[i]!.label} und ${u.rooms[j]!.label} überlappen`).toBeLessThan(0.01 + excess);
    }
  }
  // Modellräume finden ihr Polygon (Schildpunkt), eindeutig; was vorher gefunden wurde, bleibt gefunden
  const m0 = mappedRooms(before), m1 = mappedRooms(after);
  const exists = new Set((after.parts ?? []).flatMap((p) => p.rooms.map((r) => r.id)));
  for (const id of m0.keys()) if (exists.has(id)) expect(m1.has(id), `${where} Raum ${id} findet sein Polygon nicht mehr`).toBe(true);
  if (op.op === 'wall.add') expect(m1.has(`${op.id}.r`), `${where} neuer Raum ohne Polygon`).toBe(true);
  const seen = new Map<string, string>();
  for (const [id, key] of m1) {
    if (!(sharedInBase.has(id) && sharedInBase.has(seen.get(key) ?? ''))) expect(seen.get(key), `${where} Räume ${seen.get(key)} und ${id} teilen ein Polygon`).toBeUndefined();
    seen.set(key, id);
  }
  // Verweise: Wände/Türen/Möbel zeigen auf vorhandene Räume bzw. Wände (was in der Ausgangsfassung schon fehlte, zählt nicht)
  for (const p of after.parts ?? []) {
    const rooms = new Set(p.rooms.map((r) => r.id)), walls = new Set(p.walls.map((w) => w.id));
    const ok = (id: string | null | undefined) => !id || rooms.has(id) || danglingInBase.has(id);
    for (const w of p.walls) expect(ok(w.roomLeft) && ok(w.roomRight), `${where} Wand ${w.id} zeigt auf fehlenden Raum`).toBe(true);
    for (const d of p.doors) {
      expect(walls.has(d.wallId), `${where} Tür ${d.id} ohne Wand`).toBe(true);
      expect(ok(d.rooms[0]) && ok(d.rooms[1]) && ok(d.swingInto), `${where} Tür ${d.id} zeigt auf fehlenden Raum`).toBe(true);
    }
    for (const f of p.furniture) {
      expect(!f.refWallId || walls.has(f.refWallId), `${where} Möbel ${f.id} ohne Bezugswand`).toBe(true);
      expect(ok(f.roomId), `${where} Möbel ${f.id} in fehlendem Raum ${f.roomId}`).toBe(true);
    }
    for (const w of p.walls) expect(Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), `${where} Wand ${w.id} ohne Länge`).toBeGreaterThan(0.05);
  }
  // Prüfung, Zeichnung, Kennzahlen werfen nicht und bleiben endlich
  checkPlanEdit(after, ops);
  const dr = drawFromModel(base, { parts: after.parts!, touchedWalls: after.touchedWalls, removed: after.removed, catalog: after.catalog });
  expect(finiteDeep(dr), `${where} Zeichnung`).toBeNull();
  expect(finiteDeep(withEditedMetrics(after.variant, base).metrics), `${where} Kennzahlen`).toBeNull();
}
/** einen Schritt anwenden und prüfen; Fehler mit der Folge */
function step(base: FpVariant, before: PlanEditResult, ops: PlanOp[], tag: string): PlanEditResult {
  const op = ops[ops.length - 1]!;
  const where = `${tag} Schritt ${ops.length}: ${JSON.stringify(op)}`;
  let res: PlanEditResult;
  try { res = applyPlanOps(base, ops); } catch (e) { throw new Error(`${where} applyPlanOps wirft: ${(e as Error).stack}`); }
  // die Oberfläche hätte die Operation so angeboten: übersprungen heißt, sie wirkt nicht
  if (res.skipped > 0) throw new Error(`${where} gültige Operation übersprungen`);
  checkStep(base, before, res, op, ops, where);
  return res;
}
/** ganze Folge Schritt für Schritt prüfen; null oder die erste Fehlermeldung */
export function replay(base: FpVariant, ops: readonly PlanOp[]): string | null {
  let res = applyPlanOps(base, []);
  try {
    for (let k = 1; k <= ops.length; k++) res = step(base, res, ops.slice(0, k), '');
  } catch (e) { return (e as Error).message; }
  return null;
}
/** fehlschlagende Folge verkleinern: Operationen weglassen, solange derselbe Fehlerart bleibt */
function shrink(base: FpVariant, ops: readonly PlanOp[], fail: string): PlanOp[] {
  const kind = (m: string) => m.replace(/^.*?\}\]? ?/, '').replace(/[-\d.]+/g, '#').slice(0, 60);
  const want = kind(fail);
  let cur = [...ops];
  for (let changed = true; changed;) {
    changed = false;
    for (let i = cur.length - 2; i >= 0; i--) {
      const next = [...cur.slice(0, i), ...cur.slice(i + 1)];
      const m = replay(base, next);
      if (m && kind(m) === want && m.includes(`Schritt ${next.length}:`)) { cur = next; changed = true; }
    }
  }
  return cur;
}
function stepOrFail(base: FpVariant, before: PlanEditResult, ops: PlanOp[], tag: string): PlanEditResult {
  try { return step(base, before, ops, tag); } catch (e) {
    const msg = (e as Error).message;
    const min = shrink(base, ops, msg);
    throw new Error(`${msg}\nFolge (${ops.length}): ${JSON.stringify(ops)}\nverkleinert (${min.length}): ${JSON.stringify(min)}\n${replay(base, min)}`);
  }
}

/** erster Unterschied zweier Werte (Pfad) */
function firstDiff(a: unknown, b: unknown, path = '', tol = 0.005): string | null {
  if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol) return null;
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`, tol);
      if (d) return d;
    }
    return Array.isArray(a) === Array.isArray(b) && (!Array.isArray(a) || a.length === (b as unknown[]).length) ? null : `${path}: Länge/Art`;
  }
  return `${path}: ${JSON.stringify(a)?.slice(0, 300)} ≠ ${JSON.stringify(b)?.slice(0, 300)}`;
}
/** liefert compactOps(ops) ein anderes Ergebnis als ops? (Unterschied oder null) */
function compactFail(base: FpVariant, ops: readonly PlanOp[]): string | null {
  const rc = applyPlanOps(base, compactOps(ops));
  if (rc.skipped) return 'zusammengefasst übersprungen';
  return firstDiff(shape(applyPlanOps(base, ops), 1e-9), shape(rc, 1e-9));
}

/** eine Zufallsfolge: Schritte erzeugen, anwenden, prüfen; gibt die Folge zurück */
function runSequence(base: FpVariant, seed: number, stats: Stats, kinds: readonly Kind[] = OPS_BASE): PlanOp[] {
  const rnd = mulberry32(seed);
  const snapshot = JSON.stringify(base);
  const len = 10 + Math.floor(rnd() * 31);
  const ctx: Ctx = { base, res: applyPlanOps(base, []), ops: [] };
  const states: string[] = [JSON.stringify(shape(ctx.res, 1e-9))];
  let guard = 0;
  while (ctx.ops.length < len && guard++ < len * 8) {
    const kind = pick(rnd, kinds)!;
    const gen = genOp(rnd, ctx, kind);
    if (!gen) { stats.rejected[kind] = (stats.rejected[kind] ?? 0) + 1; continue; }
    // Gruppe (Raum löschen): Zwischenstände nur übernehmen, geprüft wird nach ihrer letzten Operation
    const group = Array.isArray(gen) ? gen : [gen];
    const ops = [...ctx.ops, ...group];
    for (let j = ctx.ops.length + 1; j < ops.length; j++) states.push(JSON.stringify(shape(applyPlanOps(base, ops.slice(0, j)), 1e-9)));
    const res = stepOrFail(base, ctx.res, ops, `[seed ${seed}]`);
    stats.applied[kind] = (stats.applied[kind] ?? 0) + 1;
    ctx.ops = ops;
    ctx.res = res;
    states.push(JSON.stringify(shape(res, 1e-9)));
  }
  const where = `[seed ${seed}] ${JSON.stringify(ctx.ops)}`;
  // Ausgangsfassung unverändert
  expect(JSON.stringify(base) === snapshot, `${where} Ausgangsfassung verändert`).toBe(true);
  // Deterministisch: dieselbe Folge noch einmal
  expect(JSON.stringify(shape(applyPlanOps(base, ctx.ops), 1e-9)), `${where} nicht deterministisch`).toBe(states[states.length - 1]);
  // Rückgängig: jedes Präfix ergibt genau den damaligen Zustand
  for (let k = 0; k < ctx.ops.length; k += 1 + Math.floor(rnd() * 4)) {
    expect(JSON.stringify(shape(applyPlanOps(base, ctx.ops.slice(0, k)), 1e-9)), `${where} Präfix ${k}`).toBe(states[k]);
  }
  // Zusammengefasst wie einzeln
  const cf = compactFail(base, ctx.ops);
  if (cf) {
    let min = [...ctx.ops];
    for (let changed = true; changed;) {
      changed = false;
      for (let i = min.length - 1; i >= 0; i--) {
        const next = [...min.slice(0, i), ...min.slice(i + 1)];
        if (applyPlanOps(base, next).skipped === 0 && compactFail(base, next)) { min = next; changed = true; }
      }
    }
    throw new Error(`${where} compactOps ändert das Ergebnis\nverkleinert: ${JSON.stringify(min)}\nzusammengefasst: ${JSON.stringify(compactOps(min))}\n${compactFail(base, min)}`);
  }
  // Übertragen auf dieselbe Fassung behält alles
  expect(transferOps(base, ctx.ops).dropped, `${where} transferOps`).toEqual([]);
  // Server rechnet dasselbe (gespeicherte Ausgangsfassung + zusammengefasste Operationen)
  const par = parityDiff(server.mod, base, ctx.ops);
  expect(par.diff, `${where} Server ≠ Browser (${server.from})`).toBeNull();
  parityStats.sequences++;
  if (par.ms > parityStats.maxMs) { parityStats.maxMs = par.ms; parityStats.maxOps = ctx.ops.length; }
  return ctx.ops;
}

describe('Fuzz: Zufallsfolgen gültiger Operationen', () => {
  for (const name of FIXTURES) {
    it(`${name}: ${SEQS * RUNS} Folgen à 10–40 Schritte`, () => {
      const base = deepFreeze(fixture(name));
      danglingInBase = dangling(base);
      const stats: Stats = { applied: {}, rejected: {}, unexpectedSkip: {} };
      const seed0 = [...name].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261);
      for (let s = 0; s < SEQS * RUNS; s++) runSequence(base, (seed0 + s * 7919) >>> 0, stats);
      if (process.env.FUZZ_STATS) console.log(name, JSON.stringify(stats));
      // jede Operationsart kommt vor (sonst prüft der Fuzz sie nicht)
      for (const k of ['furniture.move', 'furniture.add', 'door.move', 'door.flip', 'room.rename', 'wall.move']) expect(stats.applied[k] ?? 0, `${name} ${k}`).toBeGreaterThan(0);
    }, 120_000);
  }
});

// Wandgraph (Dok. 57 E2/E3): Folgen mit freien Wänden, Knoten und Teilungen – auch auf schiefen Plänen (84°-Ecke Stufe 1,
// Gebäudefuge, Stufen 2 und 4)
describe('Fuzz: Wandgraph-Operationen', () => {
  for (const name of ['planModel-zeile-neustadt', 'planModel-zeile-haus2', 'planModel-staging-848a', 'planModel-g3-block2-ecke-84grad', 'planModel-g3-block3-gebaeudefuge', 'planModel-gerade', 'planModel-stufe2', 'planModel-stufe4'] as const) {
    it(`${name}: ${SEQS * RUNS} Folgen à 10–40 Schritte`, () => {
      const base = deepFreeze(fixture(name));
      danglingInBase = dangling(base);
      const stats: Stats = { applied: {}, rejected: {}, unexpectedSkip: {} };
      const seed0 = [...name].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261) ^ 0x9e3779b9;
      for (let s = 0; s < SEQS * RUNS; s++) runSequence(base, (seed0 + s * 7919) >>> 0, stats, OPS);
      if (process.env.FUZZ_STATS) console.log(name, JSON.stringify(stats));
      for (const k of ['wall.draw', 'node.move', 'wall.split']) expect(stats.applied[k] ?? 0, `${name} ${k}`).toBeGreaterThan(0);
    }, 120_000);
  }
});

// Nutzerbefund 19.11. (Cotta): ganze Wandlinie verschieben, Wandreste mitnehmen, Raum löschen – auf den Plänen mit Wandgraph
describe('Fuzz: Wandlinie, Wandreste, Raum löschen', () => {
  for (const name of ['planModel-cotta', 'planModel-zeile-neustadt', 'planModel-zeile-haus2', 'planModel-alt-diele', 'planModel-staging-848a', 'planModel-laubengang', 'planModel-gerade', 'planModel-stufe2'] as const) {
    it(`${name}: ${SEQS * RUNS} Folgen à 10–40 Schritte`, () => {
      const base = deepFreeze(fixture(name));
      danglingInBase = dangling(base);
      const stats: Stats = { applied: {}, rejected: {}, unexpectedSkip: {} };
      const seed0 = [...name].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261) ^ 0x51ed27;
      for (let s = 0; s < SEQS * RUNS; s++) runSequence(base, (seed0 + s * 7919) >>> 0, stats, OPS_LINE);
      if (process.env.FUZZ_STATS) console.log(name, JSON.stringify(stats));
      for (const k of ['wall.line', 'room.remove']) expect(stats.applied[k] ?? 0, `${name} ${k}`).toBeGreaterThan(0);
    }, 180_000);
  }
});

// Nutzerbefund 20.11. (Cotta): Wand kürzen bzw. verlängern und Raum löschen über Teilstücke von Wänden
describe('Fuzz: Wand kürzen, Raum löschen über Wandstücke', () => {
  for (const name of ['planModel-cotta', 'planModel-zeile-neustadt', 'planModel-zeile-haus2', 'planModel-staging-848a', 'planModel-laubengang', 'planModel-stufe2'] as const) {
    it(`${name}: ${SEQS * RUNS} Folgen à 10–40 Schritte`, () => {
      const base = deepFreeze(fixture(name));
      danglingInBase = dangling(base);
      const stats: Stats = { applied: {}, rejected: {}, unexpectedSkip: {} };
      const seed0 = [...name].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261) ^ 0x7a11e6;
      for (let s = 0; s < SEQS * RUNS; s++) runSequence(base, (seed0 + s * 7919) >>> 0, stats, OPS_TRIM);
      if (process.env.FUZZ_STATS) console.log(name, JSON.stringify(stats));
      expect(stats.applied['wall.trim'] ?? 0, `${name} wall.trim`).toBeGreaterThan(0);
    }, 240_000);
  }
});

// Nutzerwunsch 22.11.: Kernwände des Treppenhauses verschieben (ganze Linie bzw. Stück), dazwischen alle anderen Wandoperationen;
// Staging 848a zusätzlich mit synthetischem Kern (Treppenlauf, Podest, Aufzug): die Kernwände bleiben aus den Sperrflächen
const rectM = (x0: number, y0: number, x1: number, y1: number): PtM[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const CORE_FIXTURES: Record<string, () => FpVariant> = {
  'planModel-staging-848a+kern': () => ({ ...fixture('planModel-staging-848a'), cores: [{ stair: rectM(10, 0.475, 12.5, 4.2), landing: rectM(9.75, 4.2, 14.625, 5.5), lift: rectM(12.75, 0.475, 14.625, 2.6) }] }),
  ...Object.fromEntries(['planModel-cotta', 'planModel-zeile-neustadt', 'planModel-gerade', 'planModel-stufe4', 'planModel-g3-block3-gebaeudefuge'].map((n) => [n, () => fixture(n)]))
};
describe('Fuzz: Kernwände verschieben', () => {
  for (const [name, load] of Object.entries(CORE_FIXTURES)) {
    it(`${name}: ${SEQS * RUNS} Folgen à 10–40 Schritte`, () => {
      const base = deepFreeze(load());
      danglingInBase = dangling(base);
      const stats: Stats = { applied: {}, rejected: {}, unexpectedSkip: {} };
      const seed0 = [...name].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261) ^ 0xc0e3;
      for (let s = 0; s < SEQS * RUNS; s++) runSequence(base, (seed0 + s * 7919) >>> 0, stats, OPS_CORE);
      if (process.env.FUZZ_STATS) console.log(name, JSON.stringify(stats));
      expect(stats.applied['wall.core'] ?? 0, `${name} wall.core`).toBeGreaterThan(0);
    }, 240_000);
  }
});

// Nutzerwunsch 20.11.: Raum versetzen bzw. tauschen – jede angebotene Lage greift, danach gelten alle Invarianten
describe('Fuzz: Raum versetzen und tauschen', () => {
  // (gerade: dort fand der Fuzz einen Fehler ohne Raum versetzen/tauschen – „bekannte Fehler (20.11.)“ unten)
  for (const name of ['planModel-cotta', 'planModel-zeile-neustadt', 'planModel-staging-848a', 'planModel-laubengang'] as const) {
    it(`${name}: ${SEQS * RUNS} Folgen à 10–40 Schritte`, () => {
      const base = deepFreeze(fixture(name));
      danglingInBase = dangling(base);
      const stats: Stats = { applied: {}, rejected: {}, unexpectedSkip: {} };
      const seed0 = [...name].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0, 2166136261) ^ 0x2a0c11;
      roomOffered.length = 0;
      for (let s = 0; s < SEQS * RUNS; s++) runSequence(base, (seed0 + s * 7919) >>> 0, stats, OPS_ROOM);
      if (process.env.FUZZ_STATS) console.log(name, JSON.stringify(stats));
      expect(roomOffered.map((x) => `${x.kind} ${JSON.stringify(x.seq)} + ${JSON.stringify(x.ops)}`), `${name}: angeboten, greift nicht`).toEqual([]);
      for (const k of ['room.move', 'room.swap']) expect(stats.applied[k] ?? 0, `${name} ${k}`).toBeGreaterThan(0);
    }, 240_000);
  }
});

// Minimale Folgen der gefundenen Fehler (Fuzz 18.11.2026): jede Folge besteht alle Schritt-Invarianten (replay) bzw. ergibt
// zusammengefasst dasselbe (compactFail). Gefunden mit dem Fuzz oben, verkleinert mit shrink().
describe('Fuzz-Regressionen (18.11.)', () => {
  const fx = new Map<string, FpVariant>();
  const base = (name: string) => {
    if (!fx.has(name)) fx.set(name, deepFreeze(fixture(name)));
    danglingInBase = dangling(fx.get(name)!);
    return fx.get(name)!;
  };
  const ok = (name: string, ops: PlanOp[]) => expect(replay(base(name), ops)).toBeNull();
  // Wohnungstüren als Innentüren: seit 19.11. hält die Wohnungstür die Kette auf (wallMoveRange, planAdjust), die gefundenen Folgen
  // gehen über sie hinweg – so prüfen sie weiter dasselbe Raumfolgen
  const inner = (name: string, doors: string[]) => {
    const v = structuredClone(fixture(name));
    for (const p of v.model as FpModel[]) for (const d of p.doors) if (doors.includes(d.id)) d.kind = 'innen';
    danglingInBase = dangling(v);
    return deepFreeze(v);
  };
  it('Raum greift um das Kettenende (offene Diele): verlängerte Anschlusswand schneidet ihn, Fläche stimmt', () => ok('planModel-zeile-neustadt', [{ op: 'wall.move', id: 'w33', delta: -1.5 }]));
  it('Raumkante läuft über beide Kettenenden: der Raum wächst mit (keine Ecke auf der Kette)', () => ok('planModel-gerade', [{ op: 'wall.move', id: 'w30', delta: -0.15 }]));
  it('schiefe Ecke (Stufe 4): Verschiebebereich ist begrenzt, die Wand wandert nicht durch den Raum', () => {
    const part = (base('planModel-stufe4').model as FpModel[])[0]!;
    const chain = wallChain(part, 'w21')!;
    expect(wallMoveRange(part, chain).every(Number.isFinite)).toBe(true);
    ok('planModel-stufe4', [{ op: 'wall.move', id: 'w21', delta: snapWallDelta(part, chain, -1.1875) }]);
  });
  it('frei stehendes Wandstück (Nachbarwände gelöscht): derselbe Raum auf beiden Seiten', () => ok('planModel-zeile-haus2', [{ op: 'wall.remove', id: 'w26' }, { op: 'wall.remove', id: 'w27' }, { op: 'wall.move', id: 'w29', delta: -0.25 }]));
  it('eingefügte Wand teilt die Seite einer Wand: auch der neue Raum folgt dem Verschieben', () => ok('planModel-zeile-haus2', [{ op: 'wall.add', id: 'nwgcpu8l', roomId: 'r19', p: [31.2644, 3.2999], angle: 0.003, door: true }, { op: 'wall.move', id: 'w52', delta: -0.25 }]));
  it('Raum greift nur am Ende um die Wand: er folgt der längeren Fläche', () => expect(replay(inner('planModel-zeile-haus2', ['d18']), [{ op: 'wall.move', id: 'w51', delta: 0.25 }, { op: 'wall.remove', id: 'w51' }, { op: 'wall.move', id: 'w52', delta: -0.5625 }])).toBeNull());
  it('gehaltene Anschlusswand, über die die Kette gewandert ist, folgt beim Zurückschieben (keine Lücke)', () => ok('planModel-stufe4', [{ op: 'wall.move', id: 'w21', delta: 0.2831 }, { op: 'wall.move', id: 'w21', delta: -1.1875 }, { op: 'wall.move', id: 'w21', delta: 1.2375 }]));
  it('verlängerte Anschlusswand schneidet auch einen dritten Raum (Kerbe unter der offenen Diele)', () => expect(replay(inner('planModel-zeile-neustadt', ['d5']), [{ op: 'wall.move', id: 'w34', delta: -0.5 }, { op: 'wall.move', id: 'w32', delta: -0.25 }])).toBeNull());
  it('… mit der Wohnungstür: die Diele bietet ihr nur 0,27 m, weiter lässt sich die Anschlusswand nicht verschieben', () => {
    const part = (base('planModel-zeile-neustadt').model as FpModel[])[0]!;
    expect(wallMoveRange(part, wallChain(part, 'w34')!)[0]).toBeCloseTo(-0.273, 3);
    ok('planModel-zeile-neustadt', [{ op: 'wall.move', id: 'w34', delta: -0.25 }, { op: 'wall.move', id: 'w32', delta: -0.25 }]);
  });
  it('mehrere Abzüge auf einmal (polygon-clipping 0.15): der überstrichene Streifen verschwindet nicht', () => ok('planModel-zeile-neustadt', [{ op: 'wall.move', id: 'w28', delta: 0.161 }]));
  it('Wand löschen nach Verschieben der Nachbarwand (polygon-clipping scheitert an fast gleichen Punkten)', () => ok('planModel-gerade', [{ op: 'wall.move', id: 'w35', delta: 0.267 }, { op: 'wall.remove', id: 'w34' }]));
  it('compactOps: hin und zurück bleibt getrennt, das gespeicherte Ergebnis gleicht dem angezeigten', () => {
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w45', delta: 0.732 }, { op: 'wall.move', id: 'w45', delta: -1 }];
    expect(compactOps(ops)).toHaveLength(2);
    expect(compactFail(base('planModel-zeile-neustadt'), ops)).toBeNull();
  });
  it('compactOps: neues Möbel verschoben = an der neuen Stelle hinzugefügt (der Raum folgt der Lage)', () => {
    expect(compactFail(base('planModel-zeile-neustadt'), [
      { op: 'furniture.add', id: 'nfwcrcru', type: 'kochinsel', w: 1.8, d: 0.9, t: 1.525, offset: 0.05, rotation: 0.001, refWallId: 'w41' },
      { op: 'furniture.move', id: 'nfwcrcru', t: 24.901, offset: 4.02, rotation: 0.001, refWallId: 'w1' }
    ])).toBeNull();
  });
  // FUZZ_RUNS=3 (19.11.)
  it('offene Raumgrenze hängt nach dem Verbinden nur noch an einer Wand: sie endet am Anschluss, kein Schlitz im Polygon (Stufe 4)', () => {
    ok('planModel-stufe4', [{ op: 'wall.remove', id: 'w22' }, { op: 'wall.add', id: 'nwp8iljp', roomId: 'r11', p: [-43.6589, -39.0646], angle: 8.316, door: true }, { op: 'wall.remove', id: 'w21' }, { op: 'wall.remove', id: 'w24' }]);
    const r = applyPlanOps(base('planModel-stufe4'), [{ op: 'wall.remove', id: 'w22' }, { op: 'wall.add', id: 'nwp8iljp', roomId: 'r11', p: [-43.6589, -39.0646], angle: 8.316, door: true }, { op: 'wall.remove', id: 'w21' }, { op: 'wall.remove', id: 'w24' }]);
    // w38 (Stärke 0) endet jetzt an der eingefügten Wand statt an der frei stehenden Wandgruppe w25/w23
    expect(r.parts![0]!.walls.find((w) => w.id === 'w38')!.b).toEqual([-42.6284, -38.914]);
  });
  it('Vorsatzschale geht mit ihrer Wand: kein Keil bleibt im Raum stehen und schneidet ihn durch (84°-Ecke)', () => {
    ok('planModel-g3-block2-ecke-84grad', [{ op: 'wall.move', id: 'w28', delta: 0.846 }, { op: 'wall.move', id: 'w29', delta: -0.25 }]);
    const b = base('planModel-g3-block2-ecke-84grad');
    const v0 = (b.model as FpModel[])[0]!.linings!.find((l) => l.id === 'v2')!;
    const v1 = applyPlanOps(b, [{ op: 'wall.move', id: 'w28', delta: 0.846 }]).parts![0]!.linings!.find((l) => l.id === 'v2')!;
    // um den Versatz quer zur Wand verschoben, Form unverändert
    for (let i = 0; i < v0.poly.length; i++) expect(Math.hypot(v1.poly[i]![0] - v0.poly[i]![0], v1.poly[i]![1] - v0.poly[i]![1])).toBeCloseTo(0.846, 2);
  });
  // seit 22.11. sind Diele und Flur im Modell ein Raum (planSharedRooms.ts): die Vorschau auf den Teilstücken des Editors
  // (editableParts) und applyPlanOps entscheiden gleich
  it('Wand einfügen an der Gebäudefuge (Diele und Flur in einem Polygon): Vorschau und applyPlanOps entscheiden gleich', () => {
    const b = base('planModel-g3-block3-gebaeudefuge');
    const parts = editableParts(b)!;
    const roomId = parts.some((p) => p.rooms.some((r) => r.id === 'r15')) ? 'r15' : parts.flatMap((p) => p.rooms).find((r) => r.type === 'DIELE' && r.unitId === (b.model as FpModel[]).flatMap((p) => p.rooms).find((x) => x.id === 'r15')!.unitId)!.id;
    const spec = { id: 'nw1bl3se5', roomId, p: [17.8101, 8.1345] as FpModelPt, angle: 179.999, door: true };
    const part = parts.find((p) => p.rooms.some((r) => r.id === roomId))!;
    expect(canAddWall(part, b.units, spec)).toBe(applyPlanOps(b, [{ op: 'wall.add', ...spec }]).skipped === 0);
  });
  it('Wand über den Schildpunkt des Flurs geschoben, der sein Polygon mit der Diele teilt (Gebäudefuge): er bleibt in diesem Polygon', () => {
    ok('planModel-g3-block3-gebaeudefuge', [{ op: 'wall.move', id: 'w35', delta: 1.4 }]);
  });
  it('Wand um ihre Stärke in eine Fläche ohne Raum geschoben, die zum Polygon der Diele gehört (Stufe 2): Polygonrechnung, Bilanz stimmt', () => {
    ok('planModel-stufe2', [{ op: 'wall.move', id: 'w40', delta: -0.25 }, { op: 'wall.move', id: 'w45', delta: 0.0994 }]);
  });
  it('verlängerte offene Grenze läuft genau durch den Schildpunkt: er wandert ins neue Polygon (Diele findet ihr Polygon)', () => ok('planModel-zeile-haus2', [{ op: 'wall.move', id: 'w45', delta: -0.898 }]));
  it('… ebenso beim Teilen eines Raums an der Gebäudefuge', () => ok('planModel-g3-block3-gebaeudefuge', [{ op: 'wall.add', id: 'nw1u4kqdo', roomId: 'r3', p: [9.2248, 10.0059], angle: 89.991, door: true }]));
  it('compactOps: Wand einfügen und wieder löschen hebt sich nicht auf (der Raum kommt aus den Wänden, nicht als Polygon des Generators)', () => {
    const ops: PlanOp[] = [{ op: 'wall.add', id: 'nwnciktd', roomId: 'r18', p: [-5.4006, -31.8068], angle: 119.792, door: false }, { op: 'wall.remove', id: 'nwnciktd' }];
    expect(compactOps(ops)).toHaveLength(2);
    expect(compactFail(base('planModel-g3-block2-ecke-84grad'), ops)).toBeNull();
  });
  it('Modellflächen auf mm²: hin und zurück verschieben lässt die Fläche stehen', () => {
    const b = base('planModel-gerade');
    const r = applyPlanOps(b, [{ op: 'wall.move', id: 'w30', delta: -0.25 }, { op: 'wall.move', id: 'w30', delta: 0.25 }]);
    const r0 = (b.model as FpModel[])[0]!.rooms.find((x) => x.id === 'r15')!;
    expect(r.parts![0]!.rooms.find((x) => x.id === 'r15')!.areaM2).toBeCloseTo(r0.areaM2, 2);
  });
});

// Gezielte Randfälle (Auftrag 18.11.): über alle Fixtures, jeweils mit den Schritt-Invarianten (replay)
describe('Randfälle', () => {
  const all = FIXTURES.map((name) => ({ name, base: deepFreeze(fixture(name)) }));
  const partOf = (b: FpVariant) => (b.model as FpModel[])[0]!;
  const run = (name: string, b: FpVariant, ops: PlanOp[]) => { danglingInBase = dangling(b); return replay(b, ops); };

  it('Ketten über reine Teilungsknoten (nach dem Löschen der Querwand): alle Wände der Kette wandern, Invarianten halten', () => {
    // in den Fixtures endet jede Kette an einem Anschluss; reine Teilungsknoten entstehen, wenn die Querwand am Knoten gelöscht ist
    let seen = 0;
    for (const { name, base } of all) {
      const part0 = partOf(base);
      for (const x of part0.walls.filter((y) => isRemovableWall(part0, y.id))) {
        const r0 = applyPlanOps(base, [{ op: 'wall.remove', id: x.id }]);
        if (r0.skipped) continue;
        const part = r0.parts![0]!;
        for (const w of part.walls.filter(isEditableWall)) {
          const c = wallChain(part, w.id);
          if (!c || c.ids.length < 2 || seen > 12) continue;
          const delta = snapWallDelta(part, c, 0.25) || snapWallDelta(part, c, -0.25);
          if (!delta) continue;
          seen++;
          const ops: PlanOp[] = [{ op: 'wall.remove', id: x.id }, { op: 'wall.move', id: w.id, delta }];
          expect(run(name, base, ops), `${name} ${x.id} ${w.id}`).toBeNull();
          const p1 = applyPlanOps(base, ops).parts![0]!;
          for (const id of c.ids) {
            const a = part.walls.find((y) => y.id === id)!, b = p1.walls.find((y) => y.id === id)!;
            expect(Math.abs(Math.hypot(b.a[0] - a.a[0], b.a[1] - a.a[1]) - Math.abs(delta)), `${name} ${id}`).toBeLessThan(1e-3);
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
  }, 20000);

  it('Wand löschen neben Türen und Fenstern: Türen auf der Wand entfallen, alle anderen Öffnungen bleiben unverändert', () => {
    for (const { name, base } of all) {
      const part = partOf(base);
      for (const w of part.walls.filter((x) => isRemovableWall(part, x.id))) {
        const ops: PlanOp[] = [{ op: 'wall.remove', id: w.id }];
        const res = applyPlanOps(base, ops);
        if (res.skipped) continue;
        expect(run(name, base, ops), `${name} ${w.id}`).toBeNull();
        const p = res.parts![0]!;
        expect(p.doors.some((d) => d.wallId === w.id), `${name} ${w.id}`).toBe(false);
        for (const d of part.doors.filter((x) => x.wallId !== w.id)) expect(p.doors.find((x) => x.id === d.id)?.t, `${name} ${d.id}`).toBe(d.t);
        for (const f of part.windows) expect(p.windows.find((x) => x.id === f.id)?.t, `${name} ${f.id}`).toBe(f.t);
      }
    }
  }, 20000);

  it('Möbel an gelöschten Wänden: neue Bezugswand, Lage unverändert', () => {
    for (const { name, base } of all) {
      const part = partOf(base);
      for (const w of part.walls.filter((x) => isRemovableWall(part, x.id) && part.furniture.some((f) => f.refWallId === x.id))) {
        const res = applyPlanOps(base, [{ op: 'wall.remove', id: w.id }]);
        if (res.skipped) continue;
        const p = res.parts![0]!;
        for (const f of part.furniture.filter((x) => x.refWallId === w.id)) {
          const g = p.furniture.find((x) => x.id === f.id)!;
          expect(g.refWallId && p.walls.some((x) => x.id === g.refWallId), `${name} ${f.id}`).toBe(true);
          const a = furnitureBack(part, f)!, b = furnitureBack(p, g)!;
          expect(Math.hypot(a[0] - b[0], a[1] - b[1]), `${name} ${f.id}`).toBeLessThan(2e-3);
        }
      }
    }
  });

  it('Wand einfügen in L- und Trapezräume (beide Richtungen, mehrere Lagen)', () => {
    let tried = 0;
    for (const { name, base } of all) {
      const part = partOf(base);
      for (const r of part.rooms.filter((x) => x.unitId)) {
        const hit = dtoRoomOf(base, part, r.id);
        if (!hit) continue;
        const L = hit.room.polygon.map((q) => toLocal(part.frame, q));
        const edges = L.map((a, i) => { const b = L[(i + 1) % L.length]!; return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI; });
        const skewed = edges.some((d) => Math.abs(((d % 90) + 90) % 90) > 1 && Math.abs(((d % 90) + 90) % 90) < 89 && edges.some((e) => Math.abs(Math.abs(e - d) % 180 - 90) > 1 && Math.abs(e - d) % 180 > 1));
        if (L.length < 6 && !skewed) continue; // nur L-förmige (≥ 6 Ecken) und trapezförmige Räume
        for (const angle of [edges[0]! + 90, edges[0]!]) {
          for (const k of [0.35, 0.65]) {
            const xs = L.map((q) => q[0]), ys = L.map((q) => q[1]);
            const q: FpModelPt = [Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) * k, Math.min(...ys) + (Math.max(...ys) - Math.min(...ys)) * k];
            const a = Math.round((((angle % 180) + 180) % 180) * 1000) / 1000;
            const p = snapWallInsert(part, base.units, r.id, a, q);
            const spec = p ? { id: `nwx${tried}`, roomId: r.id, p, angle: a, door: true } : null;
            if (!spec || !canAddWall(part, base.units, spec)) continue;
            tried++;
            expect(run(name, base, [{ op: 'wall.add', ...spec }]), `${name} ${r.id} ${a} ${k}`).toBeNull();
          }
        }
      }
    }
    expect(tried).toBeGreaterThan(5);
  }, 30_000); // braucht allein ~6 s

  it('Trennwand an der Kernwand: bis an die Grenze verschiebbar, darüber hinaus nicht; Kernwand bleibt stehen', () => {
    let seen = 0;
    for (const { name, base } of all) {
      const part = partOf(base);
      for (const w of part.walls.filter((x) => x.kind === 'trenn')) {
        const c = wallChain(part, w.id);
        if (!c || !c.locked.length || c.ids[0] !== w.id) continue;
        seen++;
        const [lo, hi] = wallMoveRange(part, c);
        for (const d of [lo, hi].filter((x) => Math.abs(x) > 0.01).map((x) => Math.round(x * 1000) / 1000 - Math.sign(x) * 0.001)) {
          expect(run(name, base, [{ op: 'wall.move', id: w.id, delta: d }]), `${name} ${w.id} ${d}`).toBeNull();
          const p = applyPlanOps(base, [{ op: 'wall.move', id: w.id, delta: d }]).parts![0]!;
          for (const l of c.locked) expect(p.walls.find((x) => x.id === l.id), `${name} ${l.id}`).toEqual(part.walls.find((x) => x.id === l.id));
        }
        expect(applyPlanOps(base, [{ op: 'wall.move', id: w.id, delta: hi + 0.1 }]).skipped, `${name} ${w.id}`).toBe(1);
        expect(applyPlanOps(base, [{ op: 'wall.move', id: w.id, delta: lo - 0.1 }]).skipped, `${name} ${w.id}`).toBe(1);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});

afterAll(() => {
  if (parityStats.sequences) console.log(`[Gleichlauf Server] ${parityStats.sequences} Folgen gleich (${server.from}); längste Nachrechnung ${parityStats.maxMs} ms bei ${parityStats.maxOps} Operationen`);
});

// Fuzz 20.11. („Raum versetzen und tauschen“, FUZZ_RUNS=5), Folgen ohne dessen Operationen
describe('Fuzz-Regressionen (20.11.)', () => {
  const ok = (name: string, ops: PlanOp[]) => { const b = deepFreeze(fixture(name)); danglingInBase = dangling(b); expect(replay(b, ops)).toBeNull(); };
  // „Raum löschen“ lässt w15/w16 als Wandreste stehen, w16 parallel versetzt (zuvor verschoben): der Wandgraph schloss die Lücke
  // zwischen ihren freien Enden schräg (Lückenschluss für Generatormodelle), teilte so das Schlafzimmer und lehnte das Verschieben
  // ab – im Rückfall auf die Polygonrechnung ging der überstrichene Streifen der Wandlinie verloren (planGraph/graph.ts)
  it('gerade: Wandlinie nach „Raum löschen“ – parallel versetzte Wandreste werden nicht verbunden, Fläche stimmt', () => ok('planModel-gerade', [{ op: 'wall.move', id: 'w16', delta: -0.25 }, { op: 'wall.remove', id: 'w18', clean: true, group: 'g29:room' }, { op: 'wall.move', id: 'w15', delta: 0.522, line: true }]));
  // Knoten an der Ecke zweier Wohnungstrennwände: die Wohnungsgrenze wandert mit (gewollt, graphMoveNode führt die Umrisse nach);
  // die Wohnungen tauschen das überstrichene Dreieck, die Summe bleibt bei den Wandbändern
  it('staging-848a: Trennwand-Knoten verschieben – Flächentausch zwischen den Wohnungen, Summe stimmt', () => ok('planModel-staging-848a', [{ op: 'node.move', id: 'w46', p: [20.5, 5.85], to: [20.7204, 5.4677] }]));
  // Wohnungstür über das Kettenende geschoben (Mitte schon jenseits der Wand): der Verschiebebereich nahm die Tür auf der falschen
  // Seite an und bot 0,53 m an, die planAdjust ablehnte (Zugang); jetzt zählt die Seite ihres Raums (planWall.ts wallMoveRange)
  it('zeile-neustadt: Wohnungstür über dem Kettenende – Bereich schließt aus, was das Nachführen ablehnt', () => {
    const pre: PlanOp[] = [{ op: 'wall.move', id: 'w49', delta: 0.273 }, { op: 'door.move', id: 'd19', t: 4.088 }];
    const b = fixture('planModel-zeile-neustadt');
    const part = applyPlanOps(b, pre).parts!.find((p) => p.walls.some((w) => w.id === 'w49'))!;
    const chain = wallChain(part, 'w49')!;
    const [lo, hi] = wallMoveRange(part, chain);
    expect(hi).toBeLessThan(0.001);
    expect(snapWallDelta(part, chain, 0.468)).toBe(0);
    expect(applyPlanOps(b, [...pre, { op: 'wall.move', id: 'w49', delta: 0.468 }]).skipped).toBe(1);
    ok('planModel-zeile-neustadt', [...pre, { op: 'wall.move', id: 'w49', delta: snapWallDelta(part, chain, lo) }]);
  });
  // Diele und Flur in einem Polygon (offene Grenze): nach Eingriffen gibt der Wandgraph die Räume nicht mehr wieder, das Löschen der
  // Wand zwischen Flur und Zimmer fiel auf die Polygonrechnung zurück und gab dem Zimmer das ganze Polygon samt Diele (Fuzz 20.11.,
  // Raum versetzen): die Polygonrechnung lehnt das ab wie der Wandgraph (planRoomEdit.ts removeWall)
  // seit 22.11. (planSharedRooms.ts): Flur und Diele sind ein Raum – das Löschen gelingt und rechnet sauber (vorher abgelehnt)
  it('cotta: Löschen an einem Raum, der sein Polygon mit der Diele teilt, gelingt (Räume zusammengeführt)', () => {
    const pre: PlanOp[] = [{op: 'wall.move', id: 'w20', delta: 1.375, line: true}, {op: 'room.set', id: 'r14', type: 'KUECHE', label: 'Küche', group: 'g4:roomswap'}, {op: 'room.set', id: 'r17', type: 'BAD', label: 'Bad', group: 'g4:roomswap'}, {op: 'furniture.move', id: 'm31', t: 2.2, offset: -0.05, rotation: 269.995, refWallId: 'w40', group: 'g4:roomswap'}, {op: 'furniture.move', id: 'm33', t: 2.975, offset: 0.05, rotation: 89.995, refWallId: 'w41', group: 'g4:roomswap'}, {op: 'furniture.move', id: 'm32', t: 1.325, offset: -0.05, rotation: 269.995, refWallId: 'w40', group: 'g4:roomswap'}, {op: 'wall.remove', id: 'w46', clean: true, group: 'g9:room'}, {op: 'wall.draw', id: 'nwdz1jbi', a: [11.8875, 4], b: [11.8875, 2.65], type: 'ABSTELL', label: 'Abstellraum', door: true, group: 'g10:roommove'}, {op: 'wall.draw', id: 'nwll7fzh', a: [12.875, 2.65], b: [11.8875, 2.65], type: 'ABSTELL', label: 'Abstellraum', group: 'g10:roommove'}, {op: 'room.set', id: 'r1', type: 'DIELE', label: 'Diele', group: 'g10:roommove'}, {op: 'wall.remove', id: 'w15', clean: true, group: 'g10:roommove'}, {op: 'wall.remove', id: 'w39', clean: true, group: 'g17:room'}];
    ok('planModel-cotta', pre);
    ok('planModel-cotta', [...pre, { op: 'wall.remove', id: 'w18' }]);
    expect(applyPlanOps(fixture('planModel-cotta'), [...pre, { op: 'wall.remove', id: 'w18' }]).skipped).toBe(0);
  });
});

// Fuzz 19.11. („Wandlinie, Wandreste, Raum löschen“): Fehler, die schon mit eb6a002 und nur mit den bisherigen Operationen bestanden
describe('Fuzz-Regressionen (19.11.)', () => {
  const ok = (name: string, ops: PlanOp[]) => { const b = deepFreeze(fixture(name)); danglingInBase = dangling(b); expect(replay(b, ops)).toBeNull(); };
  // Wandrest w26 steht nach dem Löschen von w32 frei im Raum: Loch, als Schlüsselloch an den Ring gehängt; der Steg liegt in der Flucht
  // der Wandfläche – seine Rückkehr fiel beim Bereinigen als gerade durchlaufende Ecke weg, der Ring überschlug sich (planGraph/sync.ts)
  it('zeile-haus2: Löschen neben einem Wandrest – Schlüsselloch-Steg bleibt, kein Überschlag', () => ok('planModel-zeile-haus2', [{ op: 'wall.remove', id: 'w29' }, { op: 'wall.move', id: 'w32', delta: -0.0625 }, { op: 'wall.remove', id: 'w27' }, { op: 'wall.remove', id: 'w32' }]));
  // Altplan: Wohnküche 30,90 m² (Generator), Wände 30,78 m² – unter 1 % ging das als Rundung durch und die Fläche sprang beim ersten
  // Eingriff unvermerkt um 12 dm²; jetzt Basisabweichung wie die Diele an derselben Grenze (planGraph/match.ts), vermerkt
  it('alt-diele: Verschieben – Sprung der Wohnküche auf die Fläche ihrer Wände ist als Basisabweichung vermerkt', () => {
    ok('planModel-alt-diele', [{ op: 'wall.move', id: 'w14', delta: 0.822 }]);
    const res = applyPlanOps(fixture('planModel-alt-diele'), [{ op: 'wall.move', id: 'w14', delta: 0.822 }]);
    expect(res.based).toEqual([{ roomId: 'r4', base: expect.closeTo(-0.12, 2) as unknown as number, op: 0 }]);
  });
  // FUZZ_RUNS=3: Löschen verbindet die Diele (Basisabweichung +10 dm²) mit dem Bad – die Fläche wächst um Wandband und Abweichung
  it('alt-diele: Löschen an der Diele – Zuwachs um die vermerkte Basisabweichung', () => ok('planModel-alt-diele', [{ op: 'wall.add', id: 'nwtuo6yh', roomId: 'r4', p: [6.125, 4.2517], angle: 90, door: true }, { op: 'wall.remove', id: 'w12' }]));
  // … auch wenn die Diele vorher schon beteiligt war, aber den Streifen der Wohnküche ganz abgab (Fläche blieb): vermerkt wird erst der
  // Sprung (planGraph/sync.ts)
  it('alt-diele: Basisabweichung vermerkt, wenn die Fläche springt, nicht schon beim Abgeben des Streifens', () => {
    const ops: PlanOp[] = [{ op: 'wall.draw', id: 'nd17tmz5y', a: [13.227, 0.35], b: [13.168, 2.95], door: true }, { op: 'wall.add', id: 'nwtuo6yh', roomId: 'r4', p: [6.125, 4.2517], angle: 90, door: true }, { op: 'wall.remove', id: 'w12' }];
    ok('planModel-alt-diele', ops);
    expect(applyPlanOps(fixture('planModel-alt-diele'), ops).based?.find((b) => b.roomId === 'r2')).toEqual({ roomId: 'r2', base: expect.closeTo(0.1, 1) as unknown as number, op: 2 });
  });
});
