// Standardeinrichtung eines Raums nach der Wahl der Raumart (Nutzerwunsch 10.12.2026: „Wenn neue Räume angelegt werden, sollten sie
// nach Auswahl der Raumart ebenfalls eine Standardausstattung an Möbeln erhalten. Die Anordnung dafür sollte geprüft werden und nur die
// beste Anordnung erscheinen.“)
//
//   Programm   je Raumart eine oder mehrere Möbellisten (Schlafzimmer: Doppelbett und Schrank, Bad: WC, Waschtisch, Wanne bzw. Dusche …),
//              je Möbel Größen vom Wunsch abwärts (Katalog planFurniture.ts, Maße aus STELLMASSE wie der Generator)
//   Lagen      jedes Möbel mit der Rückseite an einer Raumkante (Schritt 0,125 m, Esstisch auch frei davor), ganz im Raum, ohne Überdeckung
//              mit Möbeln und Türaufschlägen
//   Prüfung    Bewegungsflächen und Stellflächen (checkClearances, Dok. 58) aller neuen Möbel zusammen; Strahlsuche über die Möbel, je
//              Stufe die besten Teilanordnungen. Bewertet: Fehler (schwer), fehlende Pflichtmöbel, kleinere Größen, ausgelassene Wahlmöbel
//   Ergebnis   nur die beste Anordnung (furniture.add je Möbel); null, wenn die Raumart keine Möbel hat oder nichts passt

import { fpWallPoint, type FpModel, type FpModelFurniture, type FpModelPt, type PtM } from './floorPlanDto.js';
import { furnitureRect, placeFurniture, rectsOverlap, type PlanOp } from './planEdit.js';
import { toLocal } from './planWall.js';
import { FURNITURE_CATALOG, type CatalogEntry } from './planFurniture.js';
import { checkClearances } from '@plotra/engine/clearances';

interface Item {
  /** Katalogschlüssel, Wunschgröße zuerst */
  keys: string[];
  /** darf fehlen (kleiner Abzug), sonst Pflicht */
  optional?: boolean;
  /** Abstände der Rückseite von der Wand (m); Esstisch steht frei */
  gaps?: number[];
}
const DINING_GAPS = [0.3, 0.5, 0.7];
const BED2 = ['bett-180', 'bett-160', 'bett-140'];
const WARDROBE = ['schrank-240', 'schrank-200', 'schrank-160', 'schrank-120', 'schrank-100'];
const KITCHEN = ['kueche-330', 'kueche-270', 'kueche-210'];

/** Möbelprogramme je Raumart (Alternativen; die beste Anordnung über alle gewinnt) */
export const FURNISH_PROGRAMMES: Readonly<Record<string, readonly (readonly Item[])[]>> = {
  SCHLAFEN: [
    [{ keys: BED2 }, { keys: WARDROBE }],
    [{ keys: ['bett-140', 'bett-90'] }, { keys: ['schrank-120', 'schrank-100', 'schrank-80'], optional: true }]
  ],
  // Hotelzimmer (Dok. 121, 16.12.2026): Doppelbett, Schreibtisch, Schrank, Sessel – nicht das Wohn-Schlafzimmer
  GASTZIMMER: [
    [{ keys: ['bett-180', 'bett-160', 'bett-140'] }, { keys: ['schreibtisch-120', 'schreibtisch-100'] }, { keys: ['schrank-120', 'schrank-100', 'schrank-80'] }, { keys: ['sessel'], optional: true }],
    [{ keys: ['bett-140', 'bett-90'] }, { keys: ['schreibtisch-100'], optional: true }, { keys: ['schrank-100', 'schrank-80'], optional: true }]
  ],
  ZIMMER: [[{ keys: ['bett-90'] }, { keys: ['schrank-120', 'schrank-100', 'schrank-80'] }, { keys: ['schreibtisch-120', 'schreibtisch-100'], optional: true }]],
  WOHNEN: [[{ keys: ['sofa-240', 'sofa-200', 'sofa-160'] }, { keys: ['tisch-4', 'tisch-2'], optional: true, gaps: DINING_GAPS }, { keys: ['sessel'], optional: true }]],
  WOHNKUECHE: [[{ keys: KITCHEN }, { keys: ['tisch-4', 'tisch-2'], gaps: DINING_GAPS }, { keys: ['sofa-200', 'sofa-160'], optional: true }]],
  KUECHE: [[{ keys: KITCHEN }, { keys: ['tisch-2'], optional: true, gaps: DINING_GAPS }]],
  ESSEN: [[{ keys: ['tisch-6', 'tisch-4', 'tisch-2'], gaps: DINING_GAPS }]],
  BAD: [
    [{ keys: ['badewanne'] }, { keys: ['wc'] }, { keys: ['waschtisch'] }, { keys: ['waschmaschine'], optional: true }],
    [{ keys: ['dusche-120', 'dusche-90'] }, { keys: ['wc'] }, { keys: ['waschtisch'] }, { keys: ['waschmaschine'], optional: true }],
    // enges Bad (nach Versetzen oder Tausch): kleine Dusche, Handwaschbecken statt Waschtisch, ohne Waschmaschine
    [{ keys: ['dusche-90', 'dusche-80'] }, { keys: ['wc'] }, { keys: ['waschtisch', 'handwaschbecken'] }]
  ],
  WC: [[{ keys: ['wc'] }, { keys: ['handwaschbecken'] }]],
  HWR: [[{ keys: ['waschmaschine'] }]],
  DIELE: [[{ keys: ['schrank-120', 'schrank-100', 'schrank-80'], optional: true }]],
  // Büro (Dok. 121, Nutzer 15.12.2026: Möbel je Zonenart)
  BUERO: [[{ keys: ['buerotisch-180', 'buerotisch-160', 'schreibtisch-120'] }, { keys: ['buerotisch-160', 'schreibtisch-120'], optional: true }, { keys: ['regal-100'], optional: true }]],
  BESPRECHUNG: [[{ keys: ['konferenz-10', 'konferenz-8', 'konferenz-6', 'konferenz-4'], gaps: [0.3, 0.6] }, { keys: ['sideboard-160'], optional: true }]],
  TEEKUECHE: [[{ keys: KITCHEN }, { keys: ['stehtisch'], optional: true, gaps: [0.9, 1.2] }]],
  COPY: [[{ keys: ['kopierer'] }, { keys: ['regal-200', 'regal-100'], optional: true }]],
  KOMBIZONE: [[{ keys: ['sitzgruppe'] }, { keys: ['fokusbox'], optional: true }, { keys: ['regal-200'], optional: true }]],
  // Foyer mit Empfang (Büro-EG, Hotel-Lobby, 15.12.2026)
  FOYER: [[{ keys: ['bartresen-240', 'bartresen-180'] }, { keys: ['sitzgruppe'], optional: true }, { keys: ['schrank-120', 'schrank-100'], optional: true }]]
};

const STEP_M = 0.125;
/** je Größe höchstens so viele Lagen mit der Prüfung der Bewegungsflächen bewerten (über die Raumkanten verteilt) */
const EVAL_PER_SIZE = 10;
/** Teilanordnungen je Stufe */
const BEAM = 4;
const W_ERROR = 100;
const W_MISSING = 1000;
const W_SIZE = 1;
const W_SKIP = 5;
/**
 * Nähe zur Tür (je m unter DOOR_NEAR_M, Mitte des Möbels zur Türmitte): Objekte an die Rückwand, die Fläche an der Tür bleibt frei
 * (Nutzer 11.12.2026: Dusche nicht neben die Tür, das verschenkt Bewegungsfläche)
 */
const W_DOOR = 2;
const DOOR_NEAR_M = 2;

interface State { placed: FpModelFurniture[]; score: number }

export interface FurnishResult { ops: Extract<PlanOp, { op: 'furniture.add' }>[]; errors: number; missing: number }

/**
 * Standardeinrichtung für den Raum `roomId` (Polygon `poly`, gebäudelokal) mit der Raumart `type`: beste Anordnung als furniture.add je
 * Möbel. `newId(k)` gibt die Kennung des k-ten neuen Möbels.
 */
export function furnishRoom(part: FpModel, poly: readonly PtM[], type: string, newId: (k: number) => string): FurnishResult | null {
  const progs = FURNISH_PROGRAMMES[type];
  if (!progs?.length || poly.length < 3) return null;
  const L = poly.map((p) => toLocal(part.frame, p));
  const inPoly = (p: FpModelPt, eps = 0.03): boolean => {
    let c = false;
    for (let i = 0, j = L.length - 1; i < L.length; j = i++) {
      const a = L[i]!, b = L[j]!;
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    if (c) return true;
    return L.some((a, i) => { const b = L[(i + 1) % L.length]!; const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)); return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t) <= eps; });
  };
  const roomIds = new Set(part.rooms.filter((r) => inPoly(r.at, 0)).map((r) => r.id));
  // Hindernisse: vorhandene Möbel im Raum und die Aufschläge der Türen an seinen Wänden
  const obstacles: FpModelPt[][] = [];
  for (const o of part.furniture) {
    const r = furnitureRect(part, o);
    if (r && r.some((p) => inPoly(p, 0.05))) obstacles.push(r);
  }
  for (const dr of part.doors) {
    const wall = part.walls.find((x) => x.id === dr.wallId);
    if (!wall || !(dr.rooms.some((r) => r && roomIds.has(r)) || roomIds.has(dr.swingInto ?? ''))) continue;
    const h = wall.thickness / 2;
    for (const side of [1, -1]) obstacles.push([fpWallPoint(wall, dr.t - dr.width / 2, side * h), fpWallPoint(wall, dr.t + dr.width / 2, side * h), fpWallPoint(wall, dr.t + dr.width / 2, side * (h + dr.width)), fpWallPoint(wall, dr.t - dr.width / 2, side * (h + dr.width))]);
  }
  const roomId = [...roomIds][0] ?? '';
  const doorAt: FpModelPt[] = part.doors.flatMap((dr) => {
    const wall = part.walls.find((x) => x.id === dr.wallId);
    return wall && dr.rooms.some((r) => r && roomIds.has(r)) ? [fpWallPoint(wall, dr.t, 0)] : [];
  });
  const nearDoor = (f: FpModelFurniture): number => {
    const r = furnitureRect(part, f);
    if (!r || !doorAt.length || !(type === 'BAD' || type === 'WC')) return 0;
    const c: FpModelPt = [(r[0]![0] + r[2]![0]) / 2, (r[0]![1] + r[2]![1]) / 2];
    return Math.max(0, DOOR_NEAR_M - Math.min(...doorAt.map((q) => Math.hypot(q[0] - c[0], q[1] - c[1])))) * W_DOOR;
  };

  /** gültige Lagen eines Möbels (Größe e) bei den schon gestellten `placed`, über die Raumkanten verteilt */
  const slots = (e: CatalogEntry, gaps: readonly number[], placed: readonly FpModelFurniture[], id: string): FpModelFurniture[] => {
    const taken = placed.map((f) => furnitureRect(part, f)).filter((r): r is FpModelPt[] => !!r);
    const out: FpModelFurniture[] = [];
    for (let i = 0; i < L.length; i++) {
      const a = L[i]!, b = L[(i + 1) % L.length]!;
      const ex = b[0] - a[0], ey = b[1] - a[1], len = Math.hypot(ex, ey);
      if (len < e.w) continue;
      const ux = ex / len, uy = ey / len;
      const mid: FpModelPt = [a[0] + ex / 2, a[1] + ey / 2];
      const left = inPoly([mid[0] - uy * 0.1, mid[1] + ux * 0.1], 0);
      const nx = left ? -uy : uy, ny = left ? ux : -ux;
      const deg = (Math.atan2(left ? uy : -uy, left ? ux : -ux) * 180) / Math.PI;
      for (const gap of gaps) for (let s = e.w / 2; s <= len - e.w / 2 + 1e-6; s += STEP_M) {
        const foot: FpModelPt = [a[0] + ux * s + nx * gap, a[1] + uy * s + ny * gap];
        const probe: FpModelFurniture = { id, type: e.type, roomId, refWallId: null, t: 0, offset: 0, rotation: deg, w: e.w, d: e.d };
        const pl = placeFurniture(part, probe, foot, deg, { faceSnap: gap === 0 });
        if (!pl.refWallId) continue;
        const f: FpModelFurniture = { ...probe, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId };
        const r = furnitureRect(part, f);
        if (!r || !r.every((q) => inPoly(q)) || obstacles.some((o) => rectsOverlap(r, o, 0.01)) || taken.some((o) => rectsOverlap(r, o, 0.01))) continue;
        out.push(f);
      }
    }
    // gleichmäßig über alle Lagen verteilt (Ecken und Mitten jeder Kante kommen dran)
    if (out.length <= EVAL_PER_SIZE) return out;
    const pick: FpModelFurniture[] = [];
    for (let k = 0; k < EVAL_PER_SIZE; k++) pick.push(out[Math.floor((k * out.length) / EVAL_PER_SIZE)]!);
    // dazu die Ecklagen (erste und letzte Lage jeder Kante)
    return [...new Map([...pick, out[0]!, out[out.length - 1]!].map((f) => [`${f.refWallId}:${f.t.toFixed(2)}:${f.offset.toFixed(2)}`, f])).values()];
  };
  // Prüfmodell nur mit dem, was die neuen Möbel betrifft (Möbel, Türen, Fenster des Raums): dieselben Befunde, rund 15× schneller
  const walls = new Set(part.rooms.filter((r) => roomIds.has(r.id)).flatMap((r) => r.wallIds));
  const slim: FpModel = {
    ...part,
    furniture: part.furniture.filter((o) => roomIds.has(o.roomId) || !!furnitureRect(part, o)?.some((p) => inPoly(p, 0.05))),
    doors: part.doors.filter((d) => walls.has(d.wallId) || d.rooms.some((r) => !!r && roomIds.has(r))),
    windows: part.windows.filter((w) => walls.has(w.wallId) || (!!w.roomId && roomIds.has(w.roomId)))
  };
  const errorsOf = (placed: readonly FpModelFurniture[]): number => {
    if (!placed.length) return 0;
    const probe: FpModel = { ...slim, furniture: [...slim.furniture, ...placed] };
    return checkClearances(probe, { subjects: new Set(placed.map((f) => f.id)) }).filter((x) => x.severity === 'error').length;
  };

  type Best = { placed: FpModelFurniture[]; score: number; errors: number; missing: number; door: number };
  const doorOf = (placed: readonly FpModelFurniture[]): number => placed.reduce((t, f) => t + nearDoor(f), 0);
  // Bad/WC: einmal mit Abzug für Türnähe, einmal ohne (der Abzug darf die Strahlsuche nicht von fehlerfreien Anordnungen abbringen);
  // gewählt wird nach fehlenden Pflichtmöbeln, Fehlern, dann Türnähe
  const wet = doorAt.length > 0 && (type === 'BAD' || type === 'WC');
  let best: Best | null = null;
  for (const doorOn of wet ? [true, false] : [false]) {
  let pass: Best | null = null;
  for (const prog of progs) {
    // eine Anordnung ohne Fehler und ohne fehlendes Pflichtmöbel reicht (Programme stehen nach Vorrang): spart die Ersatzprogramme
    if (pass && !pass.errors && !pass.missing) break;
    let beam: (State & { missing: number })[] = [{ placed: [], score: 0, missing: 0 }];
    prog.forEach((item, k) => {
      const id = newId(k);
      const next: (State & { missing: number })[] = [];
      for (const st of beam) {
        const base = st.score - errorsOf(st.placed) * W_ERROR;
        let any = false;
        item.keys.forEach((key, si) => {
          const e = FURNITURE_CATALOG.find((x) => x.key === key);
          if (!e) return;
          for (const f of slots(e, item.gaps ?? [0], st.placed, id)) {
            const placed = [...st.placed, f];
            next.push({ placed, score: base + errorsOf(placed) * W_ERROR + si * W_SIZE + (doorOn ? nearDoor(f) : 0), missing: st.missing });
            any = true;
          }
        });
        // auslassen: Wahlmöbel mit kleinem Abzug (lieber weglassen als mit Fehler stellen), Pflichtmöbel nur, wenn nichts passt
        if (item.optional) next.push({ ...st, score: st.score + W_SKIP });
        else if (!any) next.push({ ...st, score: st.score + W_MISSING, missing: st.missing + 1 });
      }
      next.sort((x, y) => x.score - y.score);
      beam = next.slice(0, BEAM);
    });
    const top = beam[0];
    if (top && (!pass || top.score < pass.score)) pass = { placed: top.placed, score: top.score, errors: errorsOf(top.placed), missing: top.missing, door: doorOf(top.placed) };
  }
  if (pass && (!best || pass.missing < best.missing || (pass.missing === best.missing && (pass.errors < best.errors || (pass.errors === best.errors && pass.door < best.door - 1e-6))))) best = pass;
  }
  if (!best?.placed.length) return null;
  return {
    ops: best.placed.map((f) => ({ op: 'furniture.add' as const, id: f.id, type: f.type, w: f.w, d: f.d, t: f.t, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId })),
    errors: best.errors,
    missing: best.missing
  };
}

/**
 * Raum neu einrichten: alle Möbel des Raums (Hauptmöbel samt Gruppe) entfernen und die beste Standardeinrichtung der Raumart setzen;
 * null, wenn die Raumart kein Programm hat oder nichts passt.
 */
export function refurnishRoom(part: FpModel, poly: readonly PtM[], roomId: string, type: string, newId: (k: number) => string): (FurnishResult & { removed: number; all: PlanOp[] }) | null {
  const inRoom = part.furniture.filter((f) => f.roomId === roomId);
  // Hauptmöbel samt Gruppe; dazu jedes Stück im Raum, dessen Hauptmöbel in einem anderen Raum steht (sonst blieb z. B. ein WC aus der
  // Gruppe der Dusche des Nachbarraums stehen – zwei WCs nach dem Tausch, Nutzerbefund 11.12.2026)
  const isMain = (f: FpModelFurniture): boolean => f.group === undefined || f.group === f.id || !part.furniture.some((m) => m.id === f.group);
  const inRoomIds = new Set(inRoom.map((f) => f.id));
  const mains = inRoom.filter((f) => isMain(f) || !inRoomIds.has(f.group!));
  const gone = new Set(mains.flatMap((m) => [m.id, ...part.furniture.filter((x) => x.group === m.id).map((x) => x.id)]));
  const res = furnishRoom({ ...part, furniture: part.furniture.filter((f) => !gone.has(f.id)) }, poly, type, newId);
  if (!res) return null;
  const removals: PlanOp[] = mains.map((m) => ({ op: 'furniture.remove', id: m.id }));
  return { ...res, removed: mains.length, all: [...removals, ...res.ops] };
}

/**
 * Raumart-Vorschlag für einen neuen Raum (Nutzerwunsch 10.12.2026): aus Fläche, Fenstern und dem, was der Wohnung noch fehlt.
 * Ohne Fenster: Abstellraum, WC bzw. Bad (fehlt der Wohnung eines); mit Fenster: Küche (fehlt eine), Schlafzimmer (fehlt eines, ab 12 m²),
 * sonst Zimmer ab 8 m², darunter Arbeits-/Abstellraum. null ohne sinnvollen Vorschlag.
 */
export function suggestRoomType(part: FpModel, roomId: string): string | null {
  const room = part.rooms.find((r) => r.id === roomId);
  if (!room?.unitId) return null;
  const a = room.areaM2;
  const walls = new Set(room.wallIds);
  const lit = part.windows.some((w) => w.roomId === roomId || (!w.roomId && walls.has(w.wallId)));
  const others = new Set(part.rooms.filter((r) => r.unitId === room.unitId && r.id !== roomId).map((r) => r.type));
  const has = (...ts: string[]) => ts.some((x) => others.has(x));
  // Raumfolge (Nutzer 11.12.2026: „Betritt man eine Wohnung, ist dies zunächst die Diele oder der Flur, nicht der Hauswirtschaftsraum“)
  const hall = hallTypeOf(part, roomId);
  if (hall) return hall;
  if (!lit) {
    if (a < 1.5) return null;
    if (!has('BAD') && a >= 3.5) return 'BAD';
    if (!has('WC') && has('BAD') && a >= 1.5 && a < 3) return 'WC';
    if (!has('HWR', 'ABSTELL') || a < 3.5) return 'ABSTELL';
    return a >= 4 ? 'HWR' : 'ABSTELL';
  }
  if (!has('KUECHE', 'WOHNKUECHE') && a >= 5) return a >= 20 && !has('WOHNEN') ? 'WOHNKUECHE' : 'KUECHE';
  if (!has('WOHNEN', 'WOHNKUECHE') && a >= 16) return 'WOHNEN';
  if (!has('SCHLAFEN') && a >= 12) return 'SCHLAFEN';
  if (a >= 8) return 'ZIMMER';
  if (!has('BAD') && a >= 3.5) return 'BAD';
  return a >= 4 ? 'ABSTELL' : null;
}

/** Raumarten der Erschließung in der Wohnung */
export const HALL_TYPES: ReadonlySet<string> = new Set(['DIELE', 'FLUR']);

/**
 * Erschließungsraum nach der Raumfolge: der Raum an der Wohnungstür ist die Diele (gibt es schon eine, der Flur); ein Raum ohne Fenster,
 * von dem aus drei oder mehr Räume der Wohnung über Türen bzw. Öffnungen erreicht werden, ist der Flur (fehlt eine Diele: die Diele).
 * null, wenn der Raum keiner ist.
 */
export function hallTypeOf(part: FpModel, roomId: string): 'DIELE' | 'FLUR' | null {
  const room = part.rooms.find((r) => r.id === roomId);
  if (!room?.unitId) return null;
  const others = part.rooms.filter((r) => r.unitId === room.unitId && r.id !== roomId);
  const otherHall = others.find((r) => r.type === 'DIELE');
  const mine = (rs: readonly (string | null)[]) => rs.includes(roomId);
  if (part.doors.some((d) => d.kind === 'wohnungseingang' && mine(d.rooms))) return otherHall ? 'FLUR' : 'DIELE';
  const walls = new Set(room.wallIds);
  const lit = part.windows.some((w) => w.roomId === roomId || (!w.roomId && walls.has(w.wallId)));
  if (lit) return null;
  const unitRooms = new Set(others.map((r) => r.id));
  const linked = new Set<string>();
  for (const d of [...part.doors.filter((x) => x.kind !== 'wohnungseingang'), ...(part.openings ?? [])]) {
    if (!mine(d.rooms)) continue;
    for (const x of d.rooms) if (x && x !== roomId && unitRooms.has(x)) linked.add(x);
  }
  if (linked.size < 3) return null;
  return others.some((r) => HALL_TYPES.has(r.type)) ? 'FLUR' : 'DIELE';
}
