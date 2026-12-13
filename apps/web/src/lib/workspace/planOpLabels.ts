// Lesbare Beschreibung der Bearbeitungen eines Abschnitts (Änderungsliste in der Editor-Karte, Autonomlauf 18.11.2026).
// Jede Operation wird gegen den Stand unmittelbar davor beschrieben, damit auch eingefügte Räume, Türen und Möbel Namen haben.

import { applyPlanOps, dtoRoomOf, partOfRoom, type PlanOp } from './planEdit';
import type { FpModel, FpVariant } from './floorPlanDto';
import { FURNITURE_CATALOG } from './planFurniture';
import { RESIZABLE } from './planFurnitureResize';
import { faceAt, graphAndFaces } from '../planGraph/faces';
import { aiGroup, changeRange, groupKind } from './planEditor.svelte';

/** Übersetzungsschlüssel mit Werten; ein Wert kann selbst ein Schlüssel sein (Möbelname) */
export interface OpText { key: string; values?: Record<string, string | number | OpText> }
export interface OpLabel { index: number; op: PlanOp; text: OpText }
/** Eintrag der Änderungsliste: eine Operation oder eine ganze Gruppe ab `index` (`count` Operationen) */
/** ai: Schritt des Assistenten (Gruppe g<n>:ai…, Dok. 113) */
export interface ChangeLabel { index: number; count: number; text: OpText; ai?: boolean }

const FALLBACK_FURNITURE: OpText = { key: 'Furniture' };

/** Möbelname aus dem Katalog: genaue Größe, sonst die erste Größe derselben Art ohne Maß */
export function furnitureText(type: string, w?: number, d?: number): OpText {
  const exact = w !== undefined && d !== undefined ? FURNITURE_CATALOG.find((x) => x.type === type && Math.abs(x.w - w) < 0.005 && Math.abs(x.d - d) < 0.005) : undefined;
  const any = exact ?? FURNITURE_CATALOG.find((x) => x.type === type);
  if (!any) return FALLBACK_FURNITURE;
  if (exact) return { key: exact.name, ...(exact.values ? { values: exact.values } : {}) };
  // ohne passende Größe: Name mit den tatsächlichen Maßen (cm), damit kein falsches Maß erscheint
  if (!any.values) return { key: any.name };
  const values: Record<string, number> = { ...any.values };
  if ('w' in values && w !== undefined) values.w = Math.round(w * 100);
  if ('d' in values && d !== undefined) values.d = Math.round(d * 100);
  return { key: any.name, values };
}

const roomLabel = (v: Pick<FpVariant, 'units'>, parts: readonly FpModel[], roomId: string | null | undefined): string | null => {
  if (!roomId) return null;
  const part = partOfRoom(parts, roomId);
  return part ? dtoRoomOf(v, part, roomId)?.room.label ?? null : null;
};

const fmtM = (m: number): string => (Math.round(Math.abs(m) * 100) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function describe(op: PlanOp, v: FpVariant, parts: readonly FpModel[]): OpText {
  const furniture = (id: string) => parts.flatMap((p) => p.furniture).find((f) => f.id === id);
  const wall = (id: string) => parts.flatMap((p) => p.walls).find((w) => w.id === id);
  const doorRooms = (id: string) => {
    const d = parts.flatMap((p) => p.doors).find((x) => x.id === id);
    const w = d ? wall(d.wallId) : undefined;
    return w ? betweenText(w.roomLeft, w.roomRight) : null;
  };
  const betweenText = (a: string | null | undefined, b: string | null | undefined): OpText | null => {
    const la = roomLabel(v, parts, a);
    const lb = roomLabel(v, parts, b);
    if (la && lb) return { key: '{a} and {b}', values: { a: la, b: lb } };
    return la || lb ? { key: '{a}', values: { a: (la ?? lb)! } } : null;
  };
  const windowRoom = (id: string): OpText | null => {
    const w = parts.flatMap((p) => p.windows).find((x) => x.id === id);
    const r = roomLabel(v, parts, w?.roomId);
    return r ? { key: '{a}', values: { a: r } } : null;
  };
  const withPlace = (key: string, keyAt: string, place: OpText | null): OpText => (place ? { key: keyAt, values: { place } } : { key });

  switch (op.op) {
    case 'furniture.move': {
      const f = furniture(op.id);
      return { key: 'Moved {item}', values: { item: f ? furnitureText(f.type, f.w, f.d) : FALLBACK_FURNITURE } };
    }
    case 'furniture.remove': {
      const f = furniture(op.id);
      return { key: 'Removed {item}', values: { item: f ? furnitureText(f.type, f.w, f.d) : FALLBACK_FURNITURE } };
    }
    case 'furniture.add':
      return { key: 'Added {item}', values: { item: furnitureText(op.type, op.w, op.d) } };
    case 'furniture.swap': {
      const f = furniture(op.id);
      // Länge am Ende gezogen (gleiche Art und Tiefe, planFurnitureResize.ts)
      if (f && f.type === op.type && Math.abs(f.d - op.d) < 0.005 && RESIZABLE[op.type]) return { key: 'Changed length of {item} to {w} cm', values: { item: furnitureText(f.type, f.w, f.d), w: Math.round(op.w * 100) } };
      return { key: 'Replaced {from} with {to}', values: { from: f ? furnitureText(f.type, f.w, f.d) : FALLBACK_FURNITURE, to: furnitureText(op.type, op.w, op.d) } };
    }
    case 'door.move': return withPlace('Moved door', 'Moved door ({place})', doorRooms(op.id));
    case 'door.flip': return withPlace('Changed door swing', 'Changed door swing ({place})', doorRooms(op.id));
    case 'door.remove': return withPlace('Removed door', 'Removed door ({place})', doorRooms(op.id));
    case 'door.add': {
      const w = wall(op.wallId);
      return withPlace('Added door', 'Added door ({place})', w ? betweenText(w.roomLeft, w.roomRight) : null);
    }
    case 'room.rename':
    case 'room.set': {
      const from = roomLabel(v, parts, op.id);
      if (op.label !== undefined) return from && from !== op.label ? { key: 'Renamed {from} to {to}', values: { from, to: op.label } } : { key: 'Renamed room to {to}', values: { to: op.label } };
      return from ? { key: 'Changed room type of {from}', values: { from } } : { key: 'Changed room type' };
    }
    case 'core.move': return { key: 'Moved stairwell' };
    case 'shaft.move': return { key: 'Moved shaft' };
    case 'wall.move': {
      const w = wall(op.id);
      const place = w ? betweenText(w.roomLeft, w.roomRight) : null;
      if (w?.kind === 'trenn') return { key: 'Moved party wall by {d} m', values: { d: fmtM(op.delta) } };
      return place ? { key: 'Moved wall by {d} m ({place})', values: { d: fmtM(op.delta), place } } : { key: 'Moved wall by {d} m', values: { d: fmtM(op.delta) } };
    }
    case 'wall.remove': {
      const w = wall(op.id);
      return withPlace('Removed wall', 'Removed wall ({place})', w ? betweenText(w.roomLeft, w.roomRight) : null);
    }
    case 'wall.add': {
      const r = roomLabel(v, parts, op.roomId);
      return r ? { key: 'Split {room} with a new wall', values: { room: r } } : { key: 'Added wall' };
    }
    case 'wall.draw': {
      // Raum an der Mitte der Wand (vor der Operation)
      const m: [number, number] = [(op.a[0] + op.b[0]) / 2, (op.a[1] + op.b[1]) / 2];
      const part = parts.find((p) => p.rooms.length);
      const r = part ? faceAt(graphAndFaces(part.walls).faces, m) : null;
      const room = r && part ? part.rooms.find((x) => faceAt([r], x.at)) : undefined;
      const label = room ? roomLabel(v, parts, room.id) : null;
      return label ? { key: 'Drew a wall ({place})', values: { place: { key: '{a}', values: { a: label } } } } : { key: 'Drew a wall' };
    }
    case 'wall.split': {
      const w = wall(op.id);
      return withPlace('Split wall', 'Split wall ({place})', w ? betweenText(w.roomLeft, w.roomRight) : null);
    }
    case 'wall.trim': {
      const w = wall(op.id);
      const len = w ? Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) : null;
      const shorter = len === null || op.len < len;
      return withPlace(shorter ? 'Shortened wall' : 'Lengthened wall', shorter ? 'Shortened wall ({place})' : 'Lengthened wall ({place})', w ? betweenText(w.roomLeft, w.roomRight) : null);
    }
    case 'node.move': {
      const w = wall(op.id);
      return withPlace('Moved wall end', 'Moved wall end ({place})', w ? betweenText(w.roomLeft, w.roomRight) : null);
    }
    case 'nodes.move': return { key: 'Moved {n} wall ends together', values: { n: String(op.pts.length) } };
    case 'window.move': return withPlace('Moved window', 'Moved window ({place})', windowRoom(op.id));
    case 'window.resize': return windowRoom(op.id) ? { key: 'Window width {w} m ({place})', values: { w: fmtM(op.width), place: windowRoom(op.id)! } } : { key: 'Window width {w} m', values: { w: fmtM(op.width) } };
    case 'window.remove': return withPlace('Removed window', 'Removed window ({place})', windowRoom(op.id));
    case 'window.add': {
      const w = wall(op.wallId);
      return withPlace('Added window', 'Added window ({place})', w ? betweenText(w.roomLeft, w.roomRight) : null);
    }
    case 'balcony.move': return { key: 'Moved balcony' };
    case 'balcony.set': return { key: op.kind === 'loggia' ? 'Balcony turned into a loggia' : 'Loggia turned into a balcony' };
    case 'window.set':
      if (op.frenchDoor !== undefined) return withPlace(op.frenchDoor ? 'Changed window to French door' : 'Changed French door to window', op.frenchDoor ? 'Changed window to French door ({place})' : 'Changed French door to window ({place})', windowRoom(op.id));
      return withPlace('Changed sill height', 'Changed sill height ({place})', windowRoom(op.id));
    case 'door.set':
      if (op.swing === 'sliding' && op.width !== undefined) return doorRooms(op.id) ? { key: 'Sliding door, width {w} m ({place})', values: { w: fmtM(op.width), place: doorRooms(op.id)! } } : { key: 'Sliding door, width {w} m', values: { w: fmtM(op.width) } };
      if (op.swing === 'sliding') return withPlace('Changed door to sliding door', 'Changed door to sliding door ({place})', doorRooms(op.id));
      if (op.width !== undefined) return doorRooms(op.id) ? { key: 'Door width {w} m ({place})', values: { w: fmtM(op.width), place: doorRooms(op.id)! } } : { key: 'Door width {w} m', values: { w: fmtM(op.width) } };
      return withPlace('Changed door', 'Changed door ({place})', doorRooms(op.id));
    case 'door.rehost': return withPlace('Moved door to another wall', 'Moved door to another wall ({place})', doorRooms(op.id));
    default:
      return { key: 'Other change' };
  }
}

/** alle Operationen beschreiben, jede gegen den Stand davor */
export function describeOps(base: FpVariant, ops: readonly PlanOp[]): OpLabel[] {
  const out: OpLabel[] = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!;
    // ein eingesetztes Fenster kennt seinen Raum erst danach (Außenwände tragen keine Räume)
    const at = op.op === 'window.add' ? applyPlanOps(base, ops.slice(0, i + 1)) : applyPlanOps(base, ops.slice(0, i));
    let text: OpText = at.parts ? describe(op, at.variant, at.parts) : { key: 'Other change' };
    if (op.op === 'window.add' && at.parts) {
      const w = at.parts.flatMap((p) => p.windows).find((x) => x.id === op.id);
      const r = roomLabel(at.variant, at.parts, w?.roomId);
      if (r) text = { key: 'Added window ({place})', values: { place: { key: '{a}', values: { a: r } } } };
    }
    out.push({ index: i, op, text });
  }
  return out;
}

/**
 * Einträge der Änderungsliste: Operationen einer Gruppe (gezeichneter Wandzug, Rechteck, Polygon) als ein Eintrag, benannt nach dem
 * Werkzeug, mit der Zahl der Wände und dem Raum der ersten Wand; ältere Gruppen ohne Werkzeug-Vermerk als Wandzug.
 */
export function describeChanges(base: FpVariant, ops: readonly PlanOp[]): ChangeLabel[] {
  const labels = describeOps(base, ops);
  const out: ChangeLabel[] = [];
  for (let i = 0; i < labels.length;) {
    const [, end] = changeRange(ops, i);
    const group = labels.slice(i, end);
    // eine einzelne Wand aus Rechteck bzw. Polygon (übrige Seiten auf bestehenden Wänden) heißt nach ihrem Werkzeug
    const tool = group.length === 1 ? groupKind(group[0]!.op.group) : null;
    const ai = aiGroup(group[0]!.op.group);
    // Schritte des Assistenten mit mehreren Operationen ohne Werkzeug: „n Änderungen in einem Schritt“ wie im Editor
    out.push({ index: i, count: group.length, ...(ai ? { ai } : {}), text: group.length === 1 && tool !== 'rect' && tool !== 'polygon' && tool !== 'room' && tool !== 'roommove' && tool !== 'roomswap' && tool !== 'absorb' && tool !== 'merge' && tool !== 'furnish' && tool !== 'tidy' && tool !== 'complete' ? group[0]!.text : groupText(group) });
    i = end;
  }
  return out;
}

function groupText(group: readonly OpLabel[]): OpText {
  const n = group.length;
  // Raum löschen: Ort aus der ersten Wand („Removed wall ({place})“, zwischen den beiden Räumen)
  if (groupKind(group[0]!.op.group) === 'room' && group[0]!.op.op === 'wall.remove') {
    const between = group[0]!.text.values?.place;
    return typeof between === 'object' ? { key: 'Removed a room ({place})', values: { place: between } } : { key: 'Removed a room' };
  }
  // Raum versetzen bzw. tauschen (planRoomDrag.ts): Name aus den Operationen (neuer Raum bzw. die beiden getauschten)
  const gk = groupKind(group[0]!.op.group);
  if (gk === 'roommove') {
    const draw = group.find((l) => l.op.op === 'wall.draw')?.op as Extract<PlanOp, { op: 'wall.draw' }> | undefined;
    return draw?.label ? { key: 'Moved a room ({room})', values: { room: draw.label } } : { key: 'Moved a room' };
  }
  if (gk === 'roomswap') {
    const sets = group.map((l) => l.op).filter((o): o is Extract<PlanOp, { op: 'room.set' }> => o.op === 'room.set');
    return sets.length === 2 && sets[0]!.label && sets[1]!.label ? { key: 'Swapped {a} and {b}', values: { a: sets[1]!.label, b: sets[0]!.label } } : { key: 'Swapped two rooms' };
  }
  // Raumart gewählt und eingerichtet (planFurnish.ts, Nutzer 10.12.2026)
  if (gk === 'furnish') {
    const set = group.find((l) => l.op.op === 'room.rename')?.op as Extract<PlanOp, { op: 'room.rename' }> | undefined;
    const n = group.filter((l) => l.op.op === 'furniture.add').length;
    return set?.label ? { key: 'Furnished {room} ({n} pieces)', values: { room: set.label, n } } : { key: 'Refurnished a room ({n} pieces)', values: { n } };
  }
  // Möbel ordnen (planRoomDrag.ts tidyFurniture)
  if (gk === 'tidy') return { key: 'Rearranged furniture ({n} moves)', values: { n: group.length } };
  // Plan vervollständigen (planComplete.ts)
  if (gk === 'complete') return { key: 'Completed the plan ({n} steps)', values: { n: group.length } };
  // Räume zusammengelegt (Mehrfachauswahl, Nutzer 9.12.2026)
  if (gk === 'merge') return { key: 'Joined rooms' };
  // Flurstreifen aufgenommen (planStripAbsorb.ts): Ort aus der gelöschten Raumwand („zwischen Flur und Wohnküche“)
  if (gk === 'absorb') {
    const rm = group.find((l) => l.op.op === 'wall.remove')?.text.values?.place;
    return typeof rm === 'object' ? { key: 'Extended a room to the wall ({place})', values: { place: rm } } : { key: 'Extended a room to the wall' };
  }
  if (!group.every((l) => l.op.op === 'wall.draw')) return { key: '{n} changes in one step', values: { n } };
  // Raum aus der Beschreibung der ersten Wand („Drew a wall ({place})“)
  const place = group.map((l) => l.text.values?.place).find((x): x is OpText => typeof x === 'object');
  const kind = groupKind(group[0]!.op.group) ?? 'wall';
  if (kind === 'rect') return place ? { key: 'Drew a rectangle ({place})', values: { place } } : { key: 'Drew a rectangle' };
  if (kind === 'polygon' && n === 1) return place ? { key: 'Drew a closed outline ({place})', values: { place } } : { key: 'Drew a closed outline' };
  if (kind === 'polygon') return place ? { key: 'Drew a closed outline ({n} walls, {place})', values: { n, place } } : { key: 'Drew a closed outline ({n} walls)', values: { n } };
  return place ? { key: 'Drew a chain of walls ({n} walls, {place})', values: { n, place } } : { key: 'Drew a chain of walls ({n} walls)', values: { n } };
}

/** Text mit einer Übersetzungsfunktion auflösen (verschachtelte Werte zuerst) */
export function renderOpText(text: OpText, tr: (key: string, values?: Record<string, string | number>) => string): string {
  const values: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(text.values ?? {})) values[k] = typeof v === 'object' ? renderOpText(v, tr) : v;
  return tr(text.key, values);
}
