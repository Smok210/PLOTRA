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
import { applyPlanOps, dtoRoomOf, roomAtFurniture, freeDoorT, furnitureRect, reachableRooms, rectsOverlap, type PlanOp } from './planEdit.js';
import { HABITABLE, WINDOW_GRID_M, WINDOW_MAX_M, WINDOW_RATIO, clampWindowT, placeNewWindow, roomBeside, roomDaylight, windowPartner } from './planOpening.js';
import { NEW_DOOR } from './planRoomEdit.js';
import { furnishRoom, hallTypeOf, refurnishRoom, suggestRoomType, FURNISH_PROGRAMMES, HALL_TYPES } from './planFurnish.js';
/** Raumarten, die autoFinish nach der Raumfolge zur Diele bzw. zum Flur macht (Nebenräume ohne eigene Nutzung) */
const HALL_FROM: ReadonlySet<string> = new Set(['HWR', 'ABSTELL']);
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
const PRIVATE = new Set(['SCHLAFEN', 'ZIMMER', 'GASTZIMMER']);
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
function pickDoors(part: FpModel, units: FpVariant['units'], room: string, to: ReadonlyMap<string, number>): DoorPick[] {
  const rects = part.furniture.map((f) => ({ f, r: furnitureRect(part, f) })).filter((x): x is { f: FpModelFurniture; r: FpModelPt[] } => !!x.r);
  const all: DoorPick[] = [];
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
      all.push({ wallId: w.id, t, score });
    }
  }
  return all.sort((a, b) => a.score - b.score);
}
/** so viele Türlagen je Raum mit der Prüfung der Möbel (checkClearances) nachrechnen */
const DOOR_TRY_MAX = 6;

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
          const picks = to.size ? pickDoors(part, cur.variant.units, r.id, to) : [];
          if (!picks.length) { failed.add(r.id); continue; }
          // die beste Lage, an der kein Möbel in Aufschlag oder Bewegungsfläche der neuen Tür steht (sonst die erste)
          const nid = id('nd', r.id);
          let pick = picks[0]!;
          for (const c of picks.slice(0, DOOR_TRY_MAX)) {
            const t = applyPlanOps(base, [...ops, ...out, { op: 'door.add', id: nid, wallId: c.wallId, t: c.t }]);
            const tp = t.parts?.find((p) => p.walls.some((w) => w.id === c.wallId));
            if (!tp || !tp.doors.some((d) => d.id === nid)) continue;
            if (!checkClearances(tp).some((x) => x.severity === 'error' && x.other === nid)) { pick = c; break; }
          }
          out.push({ op: 'door.add', id: nid, wallId: pick.wallId, t: pick.t });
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

const KITCHEN_ROOMS = new Set(['KUECHE', 'WOHNKUECHE', 'WOHNEN', 'ESSEN', 'TEEKUECHE', 'ZIMMER', 'GASTZIMMER']);
// Büro und Beherbergung (Dok. 121): Arbeits- und Aufenthaltsräume, in denen Generator und Standardeinrichtung Tische und Sitzgruppen stellen
const OFFICE_SEATING = ['BUERO', 'KOMBIZONE', 'BESPRECHUNG', 'FOYER', 'TEEKUECHE', 'SPEISEN', 'GRUPPENRAUM'];
/** Raumarten, in denen ein Möbeltyp stehen darf (fehlt = überall) */
const FURNITURE_ROOMS: Readonly<Record<string, ReadonlySet<string>>> = {
  wc: WET_ROOMS, waschtisch: WET_ROOMS, handwaschbecken: WET_ROOMS, dusche: WET_ROOMS, badewanne: WET_ROOMS,
  waschmaschine: new Set(['BAD', 'HWR', 'KUECHE', 'WOHNKUECHE', 'ABSTELL']),
  kuechenzeile: KITCHEN_ROOMS, kochinsel: KITCHEN_ROOMS,
  'bett-einzel': new Set(['SCHLAFEN', 'ZIMMER', 'GASTZIMMER', 'WOHNEN']), 'bett-doppel': new Set(['SCHLAFEN', 'ZIMMER', 'GASTZIMMER', 'WOHNEN']),
  // Wohnmöbel nur in Wohn- und Aufenthaltsräumen (nach Tausch oder Versetzen stehen gebliebene Esstische im Schlafzimmer, Sofas im Abstellraum)
  esstisch: new Set(['WOHNEN', 'ESSEN', 'WOHNKUECHE', 'KUECHE', 'SPEISEN', 'TEEKUECHE', 'GRUPPENRAUM', 'BESPRECHUNG']),
  sofa: new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'ZIMMER']), sessel: new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'ZIMMER', 'SCHLAFEN', 'GASTZIMMER']),
  couchtisch: new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'ZIMMER']),
  ecksofa: new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'ZIMMER']), sitzgruppe: new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'ZIMMER', 'GASTZIMMER', ...OFFICE_SEATING]),
  bartresen: new Set([...KITCHEN_ROOMS, 'FOYER', 'SPEISEN']), nachttisch: new Set(['SCHLAFEN', 'ZIMMER', 'GASTZIMMER']),
  schreibtisch: new Set(['ZIMMER', 'SCHLAFEN', 'GASTZIMMER', 'WOHNEN', 'WOHNKUECHE', 'ESSEN', ...OFFICE_SEATING]),
  kleiderschrank: new Set(['SCHLAFEN', 'ZIMMER', 'GASTZIMMER', 'DIELE', 'FLUR', 'WOHNEN', 'ABSTELL'])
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
  // Räume, die der Schritt von der Wohnungstür abgeschnitten hat (eine Tür entfiel), gehören dazu: sie bekommen wieder einen Zugang
  for (const p of r1.parts) {
    const reached = reachableRooms(p);
    const p0 = r0.parts.find((q) => q.walls[0]?.id === p.walls[0]?.id);
    const reached0 = p0 ? reachableRooms(p0) : null;
    if (reached && reached0) for (const r of p.rooms) if (r.unitId && !reached.has(r.id) && reached0.has(r.id)) touched.add(r.id);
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
    // geänderte Räume, die nach der Raumfolge Diele bzw. Flur sind (Wohnungstür, Verteiler), aber als Abstell-/Hauswirtschaftsraum o. ä.
    // geführt werden (Wand gelöscht, Flur geteilt): umbenennen – Diele und Flur tauschen nicht untereinander
    const renamed = new Set(extra.map((o) => (o.op === 'room.rename' ? o.id : '')));
    for (const id of touched) {
      if (renamed.has(id) || typed.has(id)) continue;
      const part = r1.parts.find((p) => p.rooms.some((r) => r.id === id));
      const room = part?.rooms.find((r) => r.id === id);
      if (!part || !room || HALL_TYPES.has(room.type) || !HALL_FROM.has(room.type)) continue;
      const ty = hallTypeOf(part, id);
      if (ty) extra.push({ op: 'room.rename', id, type: ty, label: opts.labelOf(ty) });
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
  // reicht das Ordnen nicht (Bett ohne Seitenabstand im verkleinerten Zimmer): neu einrichten, wenn das weniger Fehler hat und kein
  // Pflichtmöbel fehlt
  const r3 = applyPlanOps(base, [...prev, ...next, ...extra]);
  for (const part of r3.parts ?? []) {
    for (const room of part.rooms) {
      if (!touched.has(room.id) || !FURNISH_PROGRAMMES[room.type]) continue;
      const mine = new Set(part.furniture.filter((f) => f.roomId === room.id).map((f) => f.id));
      if (!mine.size) continue;
      const now = checkClearances(part, { subjects: mine }).filter((x) => x.severity === 'error').length;
      if (!now) continue;
      // nur Räume, die der Schritt verschlechtert hat (gleiche Raumkennung vorher)
      const p0 = r0.parts.find((q) => q.rooms.some((r) => r.id === room.id));
      if (p0) {
        const mine0 = new Set(p0.furniture.filter((f) => f.roomId === room.id).map((f) => f.id));
        if (mine0.size && checkClearances(p0, { subjects: mine0 }).filter((x) => x.severity === 'error').length >= now) continue;
      }
      const poly = dtoRoomOf(r3.variant, part, room.id)?.room.polygon;
      if (!poly) continue;
      let k = 0;
      const re = refurnishRoom(part, poly, room.id, room.type, () => opts.newId('nf', `refurnish:${room.id}:${k++}`));
      // außer in Bädern nur eine fehlerfreie Einrichtung (sonst bleibt das Geordnete stehen)
      if (re && !re.missing && (re.errors ?? 0) < now && (WET_ROOMS.has(room.type) || !re.errors)) extra.push(...re.all);
    }
  }
  extra.push(...dropDuplicates(base, [...prev, ...next, ...extra], touched));
  extra.push(...fixDoorConflicts(base, [...prev, ...next, ...extra], touched));
  return extra;
}

/** Möbel, die je Raum nur einmal stehen (Nutzerbefund 11.12.2026: Bad mit zwei WCs nach dem Tausch) */
const SINGLE_TYPES = new Set(['wc', 'dusche', 'badewanne', 'waschtisch', 'handwaschbecken', 'kuechenzeile', 'kochinsel', 'waschmaschine', 'trockner']);

/**
 * Doppelte Einzelstücke in berührten Räumen entfernen: bleibt das zuletzt gesetzte Stück (furniture.add dieses Schritts), sonst das
 * erste; Mitglieder der Gruppe eines entfernten Stücks gehen mit.
 */
export function dropDuplicates(base: FpVariant, ops: readonly PlanOp[], touched: ReadonlySet<string>): PlanOp[] {
  const added = new Set(ops.filter((o) => o.op === 'furniture.add').map((o) => o.id));
  const out: PlanOp[] = [];
  const r = applyPlanOps(base, ops);
  for (const part of r.parts ?? []) {
    for (const room of part.rooms) {
      if (!touched.has(room.id)) continue;
      const by = new Map<string, FpModelFurniture[]>();
      // Raum nach der Lage (die gespeicherte Zuordnung kann nach einem Tausch noch auf den Nachbarn zeigen)
      for (const f of part.furniture) if (SINGLE_TYPES.has(f.type) && (roomAtFurniture(part, r.variant, f) ?? f.roomId) === room.id) by.set(f.type, [...(by.get(f.type) ?? []), f]);
      for (const fs of by.values()) {
        if (fs.length < 2) continue;
        const keep = [...fs].reverse().find((f) => added.has(f.id)) ?? fs[0]!;
        for (const f of fs) if (f !== keep) out.push({ op: 'furniture.remove', id: f.id });
      }
    }
  }
  return out;
}

/** Türlagen je Tür beim Lösen von Konflikten mit Möbeln höchstens nachrechnen */
const DOOR_FIX_TRIES = 16;

/**
 * Türen, in deren Aufschlag oder Bewegungsfläche ein Möbel eines berührten Raums steht (MOEBEL-TUER, Screenshot-Befund 10.12.2026
 * „Küchenzeile steht im Aufschlag einer Tür“): Anschlag bzw. Aufschlagrichtung wechseln oder die Tür auf ihrer Wand verschieben –
 * die Lage mit den wenigsten Möbelfehlern, ohne dass ein Raum seinen Zugang verliert. Liefert door.flip/door.move.
 */
export function fixDoorConflicts(base: FpVariant, ops: readonly PlanOp[], touched: ReadonlySet<string>): PlanOp[] {
  const out: PlanOp[] = [];
  let cur = applyPlanOps(base, ops);
  const stepDoors = new Set(ops.filter((o) => o.op.startsWith('door.') && 'id' in o).map((o) => (o as { id: string }).id));
  // geprüft werden nur Möbel der berührten Räume und der Räume an vom Schritt gesetzten Türen
  const scope = (p: FpModel): Set<string> => {
    const rooms = new Set(touched);
    for (const d of p.doors) if (stepDoors.has(d.id)) for (const r of d.rooms) if (r) rooms.add(r);
    return new Set(p.furniture.filter((f) => rooms.has(f.roomId)).map((f) => f.id));
  };
  const errs = (p: FpModel, subjects: Set<string>) => (subjects.size ? checkClearances(p, { subjects }).filter((x) => x.severity === 'error') : []);
  for (let round = 0; round < 4; round++) {
    let did = false;
    for (const part of cur.parts ?? []) {
      const subj = scope(part);
      if (!subj.size) continue;
      const e0 = errs(part, subj);
      const roomOfF = new Map(part.furniture.map((f) => [f.id, f.roomId]));
      // Türen am Rand berührter Räume bzw. vom Schritt gesetzte oder verschobene Türen zählen mit (Möbel im Nachbarraum)
      const near = (id: string) => { const d = part.doors.find((x) => x.id === id); return !!d && (stepDoors.has(id) || d.rooms.some((r) => !!r && touched.has(r))); };
      const doors = [...new Set(e0.filter((x) => x.code === 'MOEBEL-TUER' && x.other && (touched.has(roomOfF.get(x.id) ?? '') || near(x.other))).map((x) => x.other!))];
      const reach0 = reachableRooms(part)?.size ?? 0;
      for (const did0 of doors) {
        const d = part.doors.find((x) => x.id === did0);
        if (!d || d.kind === 'wohnungseingang' || d.swing === 'sliding') continue;
        const w = part.walls.find((x) => x.id === d.wallId);
        if (!w) continue;
        const cands: PlanOp[] = [];
        const other = d.rooms.find((r) => r && r !== d.swingInto) ?? null;
        cands.push({ op: 'door.flip', id: d.id, hinge: d.hinge === 'a' ? 'b' : 'a' });
        if (other) {
          cands.push({ op: 'door.flip', id: d.id, swingInto: other });
          cands.push({ op: 'door.flip', id: d.id, swingInto: other, hinge: d.hinge === 'a' ? 'b' : 'a' });
        }
        const len = wallLen(w), seen = new Set<number>([Math.round(d.t * 1000)]);
        const ts: number[] = [];
        for (let t0 = d.width / 2 + 0.12; t0 <= len - d.width / 2 - 0.12 + 1e-6; t0 += STEP_M) {
          const t = freeDoorT({ ...part, doors: part.doors.filter((x) => x.id !== d.id) }, w.id, d.width, t0);
          if (t === null || seen.has(Math.round(t * 1000))) continue;
          seen.add(Math.round(t * 1000)); ts.push(t);
        }
        ts.sort((a, b) => Math.abs(a - d.t) - Math.abs(b - d.t));
        for (const t of ts.slice(0, DOOR_FIX_TRIES - cands.length)) cands.push({ op: 'door.move', id: d.id, t });
        const n0 = e0.length;
        let best: { op: PlanOp; n: number } | null = null;
        for (const c of cands) {
          const r = applyPlanOps(base, [...ops, ...out, c]);
          if (r.skipped > cur.skipped) continue;
          const p = r.parts?.find((q) => q.doors.some((x) => x.id === d.id));
          if (!p || (reachableRooms(p)?.size ?? 0) < reach0) continue;
          const n = errs(p, subj).length;
          if (n < n0 && (!best || n < best.n)) best = { op: c, n };
          if (best && best.n === n0 - e0.filter((x) => x.other === d.id).length) break;
        }
        if (best) { out.push(best.op); did = true; break; }
      }
      if (did) break;
    }
    if (!did) break;
    cur = applyPlanOps(base, [...ops, ...out]);
  }
  return out;
}
