// Plan vervollständigen (Nutzerwunsch 10.12.2026: „Entwickle weitere Funktionen für die Grundrissbearbeitung“): was nach dem Umbau
// eines Grundrisses typischerweise fehlt, in einem Schritt ergänzen – in fester Reihenfolge, jede Stufe auf dem Stand der vorigen:
//
//   Türen      Räume ohne Zugang von der Wohnungstür (RAUM-ZUGANG) und gefangene Zimmer (RAUM-DURCHGANG) erhalten eine Tür in einer
//              Innenwand zu einem erreichbaren Raum, bevorzugt Flur/Diele, dann Wohnräume, nie durch Zimmer, Bad oder Abstellraum.
//              Lage längs der Wand: frei von Möbeln auf beiden Seiten (Türflügel), sonst möglichst nah an der Mitte.
//   Fenster    Aufenthaltsräume ohne Fenster bzw. mit weniger als einem Achtel Fensterfläche (RAUM-FENSTER, RAUM-BELICHTUNG):
//              zuerst vorhandene Fenster verbreitern (Raster 0,25 m), dann neue Fenster in den Außenwänden des Raums
//   Möbel      leere Räume mit Möbelprogramm erhalten die beste geprüfte Standardeinrichtung (planFurnish.ts)
//
// Ergebnis: Operationen für einen Bearbeitungsschritt (eine Gruppe) und die Zahlen je Stufe; was nicht lösbar war, bleibt als Rest.

import type { FpModel, FpModelFurniture, FpModelPt, FpModelWall, FpVariant } from './floorPlanDto.js';
import { fpWallPoint } from './floorPlanDto.js';
import { applyPlanOps, dtoRoomOf, freeDoorT, furnitureRect, reachableRooms, rectsOverlap, type PlanOp } from './planEdit.js';
import { HABITABLE, WINDOW_GRID_M, WINDOW_MAX_M, WINDOW_RATIO, clampWindowT, placeNewWindow, roomBeside, roomDaylight, windowPartner } from './planOpening.js';
import { NEW_DOOR } from './planRoomEdit.js';
import { furnishRoom, suggestRoomType, FURNISH_PROGRAMMES } from './planFurnish.js';
import { tidyFurniture } from './planRoomDrag.js';
import { FURNITURE_CATALOG } from './planFurniture.js';
import { checkClearances } from '@plotra/engine/clearances';

const FURNITURE_TYPE = new Map(FURNITURE_CATALOG.map((c) => [c.key, c.type]));

export type CompleteStep = 'doors' | 'windows' | 'furnish';
export const COMPLETE_STEPS: readonly CompleteStep[] = ['doors', 'windows', 'furnish'];

export interface CompleteOptions {
  /** neue Kennung: Art (Präfix) und eindeutiger Bezug */
  newId: (prefix: string, seed: string) => string;
  /** nur diese Räume (Modellkennungen); fehlt = alle Wohnungsräume des Abschnitts */
  only?: ReadonlySet<string>;
  steps?: readonly CompleteStep[];
}

export interface CompleteResult {
  ops: PlanOp[];
  doors: number;
  windows: { added: number; widened: number };
  furnished: number;
  /** offene Befunde danach: Räume ohne Zugang, zu dunkle Aufenthaltsräume */
  left: { access: string[]; light: string[] };
}

/** Raumarten, durch die eine neue Tür führen darf (Erschließung), mit Vorrang (kleiner = besser) */
const PASS_RANK: Readonly<Record<string, number>> = { FLUR: 0, DIELE: 0, WOHNEN: 1, ESSEN: 1, WOHNKUECHE: 1, KUECHE: 2 };
const PRIVATE = new Set(['SCHLAFEN', 'ZIMMER']);
const STEP_M = 0.125;
/** Runden je Stufe (jede Runde wendet die bisherigen Operationen neu an) */
const MAX_ROUNDS = 12;

const wallLen = (w: FpModelWall): number => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);

/** Fläche, die ein Türflügel der Breite `width` bei `t` auf der Seite `side` überstreicht (Quadrat vor der Wandfläche) */
function leafRect(w: FpModelWall, t: number, width: number, side: 1 | -1): FpModelPt[] {
  const h = width / 2, o = side * (w.thickness / 2), e = side * (w.thickness / 2 + width);
  return [fpWallPoint(w, t - h, o), fpWallPoint(w, t + h, o), fpWallPoint(w, t + h, e), fpWallPoint(w, t - h, e)];
}

interface DoorPick { wallId: string; t: number; score: number }

/** beste Lage für eine Tür zwischen `room` und einem der Räume `to` (Rang je Raum): Innenwand, Pfeiler frei, Flügel ohne Möbel */
function pickDoor(part: FpModel, units: FpVariant['units'], room: string, to: ReadonlyMap<string, number>): DoorPick | null {
  const rects = part.furniture.map((f) => ({ f, r: furnitureRect(part, f) })).filter((x): x is { f: FpModelFurniture; r: FpModelPt[] } => !!x.r);
  let best: DoorPick | null = null;
  for (const w of part.walls) {
    if (w.kind !== 'innen') continue;
    const other = w.roomLeft === room ? w.roomRight : w.roomRight === room ? w.roomLeft : null;
    // roomLeft/roomRight fehlen bei manchen Wänden: dann entscheidet die Lage (roomBeside)
    if (other !== null && other !== undefined && !to.has(other)) continue;
    const len = wallLen(w);
    if (len < NEW_DOOR.width + 0.3) continue;
    const seen = new Set<number>();
    for (let t0 = NEW_DOOR.width / 2 + 0.12; t0 <= len - NEW_DOOR.width / 2 - 0.12 + 1e-6; t0 += STEP_M) {
      const t = freeDoorT(part, w.id, NEW_DOOR.width, t0);
      if (t === null || seen.has(Math.round(t * 1000))) continue;
      seen.add(Math.round(t * 1000));
      const l = roomBeside(part, units, w.id, t, 1), r = roomBeside(part, units, w.id, t, -1);
      const far = l === room ? r : r === room ? l : null;
      if (!far || !to.has(far)) continue;
      // Möbel im Schwenkbereich: je Seite die überdeckten Möbel (schwer), dazu Rang des Zielraums und Abstand von der Wandmitte
      let hits = 0;
      for (const side of [1, -1] as const) {
        const leaf = leafRect(w, t, NEW_DOOR.width, side);
        hits += rects.filter((x) => rectsOverlap(leaf, x.r, 0.02)).length;
      }
      const score = hits * 100 + to.get(far)! * 10 + Math.abs(t - len / 2);
      if (!best || score < best.score) best = { wallId: w.id, t, score };
    }
  }
  return best;
}

/** nächster Schritt für die Belichtung des Raums: Fenster verbreitern oder ein neues setzen; null, wenn nichts mehr geht */
function lightOp(part: FpModel, units: FpVariant['units'], roomId: string, newId: () => string): { op: PlanOp; added: boolean } | null {
  const dl = roomDaylight(part, roomId);
  const need = WINDOW_RATIO * dl.areaM2 - dl.windowM2;
  // 1. vorhandene Fenster des Raums (ohne Balkontür) um eine Rasterstufe verbreitern – das mit dem größten möglichen Zuwachs
  const own = part.windows.filter((f) => f.roomId === roomId && !windowPartner(part, f) && !f.frenchDoor);
  let wide: { op: PlanOp; gain: number } | null = null;
  for (const f of own) {
    for (let k = Math.ceil(need / (f.height * WINDOW_GRID_M)); k >= 1; k--) {
      const width = Math.round((f.width + k * WINDOW_GRID_M) * 1000) / 1000;
      if (width > WINDOW_MAX_M + 1e-6) continue;
      const t = clampWindowT(part, f, f.t, width);
      if (t === null) continue;
      const gain = k * WINDOW_GRID_M * f.height;
      if (!wide || gain > wide.gain) wide = { op: { op: 'window.resize', id: f.id, width, t }, gain };
      break;
    }
  }
  if (wide) return { op: wide.op, added: false };
  // 2. neues Fenster, Breite nach dem Fehlbetrag (übliche Höhe 1,385 m)
  const width = Math.min(WINDOW_MAX_M, Math.max(1, Math.ceil(Math.max(need, 0.5) / 1.385 / WINDOW_GRID_M) * WINDOW_GRID_M));
  const spot = placeNewWindow(part, units, roomId, null, width);
  return spot ? { op: { op: 'window.add', id: newId(), wallId: spot.wallId, t: spot.t, width: spot.width }, added: true } : null;
}

const dark = (part: FpModel, roomId: string): boolean => {
  const dl = roomDaylight(part, roomId);
  return dl.windowM2 < WINDOW_RATIO * dl.areaM2 - 1e-3;
};

/**
 * Plan vervollständigen auf dem Stand `base` + `ops` (ein Abschnitt): Türen, Belichtung, Möbel. Liefert nur neue Operationen; die
 * Stufen sehen jeweils das Ergebnis der vorigen (applyPlanOps je Runde).
 */
export function completePlan(base: FpVariant, ops: readonly PlanOp[], opts: CompleteOptions): CompleteResult {
  const steps = new Set(opts.steps ?? COMPLETE_STEPS);
  const out: PlanOp[] = [];
  const res: CompleteResult = { ops: out, doors: 0, windows: { added: 0, widened: 0 }, furnished: 0, left: { access: [], light: [] } };
  let cur = applyPlanOps(base, ops);
  if (!cur.parts) return res;
  const reapply = () => { cur = applyPlanOps(base, [...ops, ...out]); return !!cur.parts; };
  const inScope = (id: string) => !opts.only || opts.only.has(id);
  let serial = 0;
  const id = (prefix: string, seed: string) => opts.newId(prefix, `complete:${seed}:${serial++}`);

  // ---- Türen ----
  if (steps.has('doors')) {
    const failed = new Set<string>();
    for (let round = 0; round < MAX_ROUNDS; round++) {
      let did = false;
      for (const part of cur.parts!) {
        const reached = reachableRooms(part);
        if (!reached) continue;
        const direct = reachableRooms(part, PRIVATE)!;
        for (const r of part.rooms) {
          if (!r.unitId || !inScope(r.id) || failed.has(r.id)) continue;
          const cut = !reached.has(r.id), trapped = !cut && PRIVATE.has(r.type) && !direct.has(r.id);
          if (!cut && !trapped) continue;
          // Ziel: erreichbare Erschließungs- bzw. Wohnräume derselben Wohnung (bei gefangenen Zimmern direkt erreichbar)
          const to = new Map<string, number>();
          for (const x of part.rooms) {
            const rank = PASS_RANK[x.type];
            if (rank === undefined || x.unitId !== r.unitId || x.id === r.id) continue;
            if ((trapped ? direct : reached).has(x.id)) to.set(x.id, rank);
          }
          const pick = to.size ? pickDoor(part, cur.variant.units, r.id, to) : null;
          if (!pick) { failed.add(r.id); continue; }
          out.push({ op: 'door.add', id: id('nd', r.id), wallId: pick.wallId, t: pick.t });
          res.doors++;
          did = true;
          break; // eine Tür je Runde und Teil: die nächste sieht die neue Erreichbarkeit
        }
        if (did) break;
      }
      if (!did || !reapply()) break;
    }
  }

  // ---- Fenster ----
  if (steps.has('windows')) {
    const failed = new Set<string>();
    for (let round = 0; round < MAX_ROUNDS * 2; round++) {
      let did = false;
      outer: for (const part of cur.parts!) {
        for (const r of part.rooms) {
          if (!r.unitId || !HABITABLE.has(r.type) || !inScope(r.id) || failed.has(r.id) || !dark(part, r.id)) continue;
          const step = lightOp(part, cur.variant.units, r.id, () => id('nw', r.id));
          if (!step) { failed.add(r.id); continue; }
          out.push(step.op);
          if (step.added) res.windows.added++;
          else res.windows.widened++;
          did = true;
          break outer;
        }
      }
      if (!did || !reapply()) break;
    }
  }

  // ---- Möbel ----
  if (steps.has('furnish')) {
    const adds: PlanOp[] = [];
    for (const part of cur.parts!) {
      for (const r of part.rooms) {
        if (!r.unitId || !inScope(r.id) || !FURNISH_PROGRAMMES[r.type] || part.furniture.some((f) => f.roomId === r.id)) continue;
        const poly = dtoRoomOf(cur.variant, part, r.id)?.room.polygon;
        if (!poly) continue;
        const f = furnishRoom(part, poly, r.type, (k) => id('nf', `${r.id}:${k}`));
        if (!f?.ops.length) continue;
        let keep = f.ops;
        // außer in engen Bädern nur Möbel ohne Fehler der Bewegungsflächen (lieber eines weniger als ein Befund)
        if (f.errors && !WET_ROOMS.has(r.type)) {
          const added = keep.map((o): FpModelFurniture => ({ id: o.id, type: FURNITURE_TYPE.get(o.type) ?? o.type, roomId: r.id, refWallId: o.refWallId ?? null, t: o.t, offset: o.offset, rotation: o.rotation, w: o.w, d: o.d }));
          const bad = new Set(checkClearances({ ...part, furniture: [...part.furniture, ...added] }, { subjects: new Set(added.map((x) => x.id)) }).filter((x) => x.severity === 'error').map((x) => x.id));
          keep = keep.filter((o) => !bad.has(o.id));
          if (!keep.length) continue;
        }
        adds.push(...keep);
        res.furnished++;
      }
    }
    if (adds.length) { out.push(...adds); reapply(); }
  }

  // ---- Rest ----
  for (const part of cur.parts ?? []) {
    const reached = reachableRooms(part);
    for (const r of part.rooms) {
      if (!r.unitId || !inScope(r.id)) continue;
      if (reached && !reached.has(r.id)) res.left.access.push(r.id);
      if (HABITABLE.has(r.type) && dark(part, r.id)) res.left.light.push(r.id);
    }
  }
  return res;
}

const WET_ROOMS = new Set(['BAD', 'WC']);
const KITCHEN_ROOMS = new Set(['KUECHE', 'WOHNKUECHE', 'WOHNEN', 'ESSEN']);
/** Raumarten, in denen ein Möbeltyp stehen darf (fehlt = überall) */
const FURNITURE_ROOMS: Readonly<Record<string, ReadonlySet<string>>> = {
  wc: WET_ROOMS, waschtisch: WET_ROOMS, handwaschbecken: WET_ROOMS, dusche: WET_ROOMS, badewanne: WET_ROOMS,
  waschmaschine: new Set(['BAD', 'HWR', 'KUECHE', 'WOHNKUECHE', 'ABSTELL']),
  kuechenzeile: KITCHEN_ROOMS, kochinsel: KITCHEN_ROOMS,
  'bett-einzel': new Set(['SCHLAFEN', 'ZIMMER', 'WOHNEN']), 'bett-doppel': new Set(['SCHLAFEN', 'ZIMMER', 'WOHNEN'])
};

export interface AutoFinishOptions {
  newId: (prefix: string, seed: string) => string;
  /** Name einer Raumart in der Sprache der Oberfläche (für neue Räume, die ihre Art selbst bekommen) */
  labelOf: (type: string) => string;
  /** neu entstandene Räume bekommen die vorgeschlagene Raumart (nach Fläche, Fenstern und dem, was der Wohnung fehlt) */
  retypeNew?: boolean;
}

/**
 * Automatik nach einem Bearbeitungsschritt (Nutzerziel 10.12.2026: „Alles sollte automatisch passieren … Plug and Play am Grundriss“):
 * Räume, die der Schritt `next` neu angelegt oder in Fläche bzw. Art geändert hat, werden vervollständigt – neue Räume bekommen eine
 * Raumart (retypeNew), dann Tür, Belichtung und Standardeinrichtung (completePlan) und ihre Möbel mit Abstandsfehlern eine bessere Lage
 * (tidyFurniture). Liefert nur die zusätzlichen Operationen (sie gehören in dieselbe Gruppe wie `next`, ein Rückgängig-Schritt).
 */
export function autoFinish(base: FpVariant, prev: readonly PlanOp[], next: readonly PlanOp[], opts: AutoFinishOptions): PlanOp[] {
  const r0 = applyPlanOps(base, prev);
  const r1 = applyPlanOps(base, [...prev, ...next]);
  if (!r0.parts || !r1.parts) return [];
  const before = new Map(r0.parts.flatMap((p) => p.rooms.map((r) => [r.id, r] as const)));
  const touched = new Set<string>();
  const fresh: string[] = [];
  for (const p of r1.parts) {
    for (const r of p.rooms) {
      if (!r.unitId) continue;
      const o = before.get(r.id);
      if (!o) { touched.add(r.id); fresh.push(r.id); }
      else if (Math.abs(o.areaM2 - r.areaM2) > 0.05 || o.type !== r.type) touched.add(r.id);
    }
  }
  if (!touched.size) return [];
  const extra: PlanOp[] = [];
  if (opts.retypeNew) {
    // Räume, deren Art der Schritt selbst festlegt (Werkzeug mit Raumart, Umbenennen), behalten sie
    const typed = new Set<string>();
    for (const o of next) {
      if ((o.op === 'room.rename' || o.op === 'room.set') && o.type) typed.add(o.id);
      if (o.op === 'wall.draw' && o.type) typed.add(o.id);
    }
    for (const id of fresh) {
      if (typed.has(id) || typed.has(id.replace(/\.r\d*$/, ''))) continue;
      const part = r1.parts.find((p) => p.rooms.some((r) => r.id === id))!;
      const room = part.rooms.find((r) => r.id === id)!;
      if (part.furniture.some((f) => f.roomId === id)) continue;
      const ty = suggestRoomType(part, id);
      if (ty && ty !== room.type) extra.push({ op: 'room.rename', id, type: ty, label: opts.labelOf(ty) });
    }
  }
  // Einrichtung, die nicht zur Raumart passt (Sanitärobjekte im Abstellraum, Küchenzeile im Schlafzimmer – nach Tausch oder Versetzen
  // stehen geblieben): fort; der Raum bekommt danach seine Standardeinrichtung
  const r1b = extra.length ? applyPlanOps(base, [...prev, ...next, ...extra]) : r1;
  for (const p of r1b.parts ?? []) {
    for (const f of p.furniture) {
      if (!touched.has(f.roomId) || (f.group !== undefined && f.group !== f.id && p.furniture.some((m) => m.id === f.group))) continue;
      const room = p.rooms.find((r) => r.id === f.roomId);
      const ok = FURNITURE_ROOMS[f.type];
      if (room && ok && !ok.has(room.type)) extra.push({ op: 'furniture.remove', id: f.id });
    }
  }
  const all = [...prev, ...next, ...extra];
  const done = completePlan(base, all, { newId: opts.newId, only: touched });
  extra.push(...done.ops);
  // Möbel der berührten Räume mit Abstandsfehlern an eine bessere Lage
  const r2 = applyPlanOps(base, [...all, ...done.ops]);
  for (const part of r2.parts ?? []) extra.push(...tidyFurniture(part, r2.variant.units, touched).ops);
  return extra;
}
