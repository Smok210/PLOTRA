// Türen und Möbel nach Wand-Operationen abstimmen (Auftrag 19.11.: nachgeführte Türen schlugen vor Möbel auf, die nicht mitgerutscht
// waren; Möbel, die einer Wand nicht folgen konnten, blieben in der Wand). Teil der Anwendung der Operation (applyPlanOps) wie
// planAdjust.ts und planCarry.ts, damit Browser und Server-Nachrechnung (Dok. 57 E4) dasselbe ergeben – deterministisch, ohne Zufall.
//
// Reihenfolge in applyPlanOps: Möbel folgen der Wand (planCarry.ts) → Türen und Fenster nachführen (planAdjust.ts, mit doorFit von
// hier) → Schwenk freiräumen (clearDoorSwings) → Möbel aus den Wänden holen (settleFurniture) → blockierte Möbel umstellen
// (relocateBlocked).
//
//   Tür       Eine Lage ist frei, wenn die Tür dort keinen Befund an Möbeln erzeugt, den es vor der Operation nicht gab:
//             Möbel im Aufschlag bzw. zu nah an der Leibung (MOEBEL-TUER), Aufschlag über mehr als der halben Bewegungsfläche
//             (MOEBEL-TUERSCHWENK) und Möbel im Durchgang (lichte Breite × lichte Breite auf der Seite ohne Aufschlag, bei Schiebetüren
//             auf beiden Seiten). planAdjust nimmt die nächste freie Lage (vor der nächsten belegten).
//   Schwenk   Gibt es keine freie Lage, rückt das Möbel im Aufschlag bzw. Durchgang längs seiner Wand (Rückseite bleibt an der Wand),
//             bis die Tür frei ist – nur, wenn es dabei in kein Möbel, keine Wand und keinen Aufschlag gerät und im Raum bleibt
//             (wie planCarry.ts). Sonst bleibt der Befund.
//   Umstellen Steht ein Möbel nach dem Mitführen neu in einer Wand, sucht es (samt Gruppe, starr) eine Lage im selben Raum: zuerst
//             auf seiner Wand (nächste freie Stelle, Rückseite an der Wand), dann an einer anderen Wand des Raums, an der es nach
//             den Stell- und Bewegungsflächen (STELLMASSE/CLEARANCES, @plotra/engine/clearances) ohne neuen Befund steht – nächste
//             Lage zur bisherigen zuerst. Bleibt nichts frei, bleibt es stehen (Befund), gelöscht wird nie.

import { fpModelToBuilding, fpWallPoint, type FpModel, type FpModelDoor, type FpModelFurniture, type FpModelPt, type FpModelWall, type FpUnit, type PtM } from './floorPlanDto.js';
import { checkClearances, type ClearanceFinding, type CPart } from '@plotra/engine/clearances';
import { obstacles, overlapDepth, rectOf, swingRing, swingSide } from './planCarry.js';

type Ring = FpModelPt[];
/** Überdeckung, ab der ein Möbel im Aufschlag bzw. Durchgang steht (wie checkClearances MOEBEL-TUER) */
const DOOR_HIT_M = 0.01;
/** Raster der Suche (m) */
const STEP_M = 0.05;
/** Raumgrenze: Spiel wie MOEBEL-AUSSERHALB */
const ROOM_TOL_M = 0.03;
/** Suchweite um die Tür (m): Möbel, deren Befunde die Tür betreffen können */
const NEAR_M = 2.2;
/** Reichweite der Bewegungsflächen eines Nachbarmöbels (m): so weit um die Prüflinge zählen die übrigen Möbel */
const REACH_M = 2.5;
/** höchstens so viele volle Prüfungen (checkClearances) je Tür bzw. Möbelgruppe */
const MAX_FULL = 40;
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const normDeg = (d: number): number => r3(((d % 360) + 360) % 360);
const solid = (w: FpModelWall): boolean => w.kind !== 'virtuell' && w.thickness > 0;
const groupOf = (f: Pick<FpModelFurniture, 'id' | 'group'>): string => f.group ?? f.id;
const lenOf = (w: Pick<FpModelWall, 'a' | 'b'>): number => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);

function backOf(part: FpModel, f: FpModelFurniture): FpModelPt | null {
  const w = f.refWallId ? part.walls.find((x) => x.id === f.refWallId) : undefined;
  return w ? fpWallPoint(w, f.t, f.offset) : null;
}
function ringOf(part: FpModel, f: FpModelFurniture): Ring | null {
  const b = backOf(part, f);
  return b ? rectOf(b, f.rotation, f.w, f.d) : null;
}
const centerOf = (r: readonly FpModelPt[]): FpModelPt => [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length];
/** Lage (t, Abstand) eines Punkts zur Wandachse */
function onWall(w: Pick<FpModelWall, 'a' | 'b'>, p: FpModelPt): { t: number; offset: number } {
  const len = lenOf(w) || 1;
  const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len, dx = p[0] - w.a[0], dy = p[1] - w.a[1];
  return { t: dx * ex + dy * ey, offset: -dx * ey + dy * ex };
}

/* ---------------- Räume ---------------- */

function inRing(p: PtM, ring: readonly PtM[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
function distToRing(p: PtM, ring: readonly PtM[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - ex * t, p.y - a.y - ey * t));
  }
  return best;
}
/** Raumpolygon (gebäudelokal) eines Modellraums: das Polygon, in dem sein Schildpunkt liegt */
function roomPoly(part: FpModel, units: readonly FpUnit[], roomId: string): readonly PtM[] | null {
  const r = part.rooms.find((x) => x.id === roomId);
  if (!r) return null;
  const p = fpModelToBuilding(part.frame, r.at);
  return units.flatMap((u) => u.rooms).find((x) => x.polygon.length >= 3 && inRing(p, x.polygon))?.polygon ?? null;
}
/** Polygon, in dem der Punkt (Modellrahmen) liegt */
function polyAt(part: FpModel, units: readonly FpUnit[], p: FpModelPt): readonly PtM[] | null {
  const b = fpModelToBuilding(part.frame, p);
  return units.flatMap((u) => u.rooms).find((x) => x.polygon.length >= 3 && inRing(b, x.polygon))?.polygon ?? null;
}
const ringInPoly = (part: FpModel, r: readonly FpModelPt[], poly: readonly PtM[]): boolean =>
  r.every((p) => { const b = fpModelToBuilding(part.frame, p); return inRing(b, poly) || distToRing(b, poly) <= ROOM_TOL_M; });

/* ---------------- Tür ↔ Möbel ---------------- */

/** Durchgang: lichte Breite × lichte Breite vor der Wandfläche auf der Seite ohne Aufschlag (Schiebetür: beide Seiten) */
function passRings(part: FpModel, d: FpModelDoor): Ring[] {
  if (d.kind === 'freisitz') return [];
  const w = part.walls.find((x) => x.id === d.wallId);
  if (!w) return [];
  const cw = d.clearWidth && d.clearWidth > 0 ? d.clearWidth : d.width;
  const e = w.thickness / 2, a = d.t - cw / 2, b = d.t + cw / 2;
  const box = (s: 1 | -1): Ring => [fpWallPoint(w, a, s * e), fpWallPoint(w, b, s * e), fpWallPoint(w, b, s * (e + cw)), fpWallPoint(w, a, s * (e + cw))];
  if (d.swing === 'sliding') return [box(1), box(-1)];
  return [box(swingSide(part, d, w) === 1 ? -1 : 1)];
}
/** Möbelgruppen im Aufschlag bzw. Durchgang einer Tür (nur Geometrie, schnell) */
function doorBlockers(part: FpModel, d: FpModelDoor): Set<string> {
  const zones = [swingRing(part, d), ...passRings(part, d)].filter((r): r is Ring => !!r);
  const out = new Set<string>();
  for (const f of part.furniture) {
    const r = ringOf(part, f);
    if (r && zones.some((z) => overlapDepth(r, z) > DOOR_HIT_M)) out.add(`P|${groupOf(f)}`);
  }
  return out;
}
/** Teilstück für die Prüfung um `c` im Umkreis `r`: nur die Wände (und ihre Öffnungen) in der Nähe, die Möbel `furniture` */
function localPart(part: FpModel, c: FpModelPt, r: number, furniture: FpModelFurniture[], doors: readonly FpModelDoor[] = part.doors): CPart {
  const walls = part.walls.filter((w) => segDist(c, w.a, w.b) <= r + w.thickness);
  const ids = new Set(walls.map((w) => w.id));
  return { ...part, walls, doors: doors.filter((d) => ids.has(d.wallId)), windows: part.windows.filter((x) => ids.has(x.wallId)), openings: (part.openings ?? []).filter((x) => ids.has(x.wallId)), furniture } as unknown as CPart;
}
function segDist(p: FpModelPt, a: FpModelPt, b: FpModelPt): number {
  const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - ex * t, p[1] - a[1] - ey * t);
}
/**
 * Möbel (samt ihren Gruppen), deren Mitte höchstens `r` (zuzüglich halber Diagonale) von `c` entfernt ist: Bewegungsflächen reichen
 * nicht weiter, die Prüfung braucht die übrigen nicht (checkClearances rechnet sonst die Flächen aller Möbel des Teilstücks)
 */
function around(part: FpModel, furniture: readonly FpModelFurniture[], c: FpModelPt, r: number): FpModelFurniture[] {
  const groups = new Set<string>();
  for (const f of furniture) {
    const q = ringOf(part, f);
    if (!q) continue;
    const m = centerOf(q);
    if (Math.hypot(m[0] - c[0], m[1] - c[1]) <= r + Math.hypot(f.w, f.d) / 2) groups.add(groupOf(f));
  }
  return furniture.filter((f) => groups.has(groupOf(f)));
}
/** Befunde einer Tür an Möbeln (Prüfung des Editors): MOEBEL-TUER und MOEBEL-TUERSCHWENK mit dieser Tür als zweitem Bauteil */
function doorFindings(part: FpModel, d: FpModelDoor, furniture: readonly FpModelFurniture[] = part.furniture): Set<string> {
  const out = new Set<string>();
  const w = part.walls.find((x) => x.id === d.wallId);
  if (!w) return out;
  const c = fpWallPoint(w, d.t);
  const subjects = new Set(around(part, furniture, c, NEAR_M).map((f) => f.id));
  if (!subjects.size) return out;
  const local = around(part, furniture, c, NEAR_M + REACH_M);
  const p = localPart(part, c, NEAR_M + 2 * REACH_M, local, part.doors.map((x) => (x.id === d.id ? d : x)));
  for (const f of checkClearances(p, { subjects })) {
    if ((f.code === 'MOEBEL-TUER' || f.code === 'MOEBEL-TUERSCHWENK') && f.other === d.id) out.add(`${f.code}|${f.id}|${f.zone ?? ''}`);
  }
  return out;
}
/** alle Konflikte einer Tür mit Möbeln (Geometrie und Prüfung) */
const doorConflicts = (part: FpModel, d: FpModelDoor): Set<string> => new Set([...doorBlockers(part, d), ...doorFindings(part, d)]);
const isNew = (now: ReadonlySet<string>, was: ReadonlySet<string>): string[] => [...now].filter((k) => !was.has(k));

/**
 * Prüfer für planAdjust (placeDoor): ist die Tür in dieser Lage frei von Möbeln, d. h. ohne Konflikt, den es vor der Operation
 * (`prior`: Teilstück vorher) an dieser Tür nicht gab? Volle Prüfungen höchstens MAX_FULL je Tür.
 */
export function doorFit(part: FpModel, prior: FpModel | null): (d: FpModelDoor) => boolean {
  const was = new Map<string, Set<string>>();
  const full = new Map<string, number>();
  const before = (id: string): Set<string> => {
    let s = was.get(id);
    if (!s) {
      const d0 = prior?.doors.find((x) => x.id === id);
      s = d0 && prior ? doorConflicts(prior, d0) : new Set<string>();
      was.set(id, s);
    }
    return s;
  };
  return (d) => {
    const b = before(d.id);
    if (isNew(doorBlockers(part, d), b).length) return false;
    const n = full.get(d.id) ?? 0;
    if (n >= MAX_FULL) return false;
    full.set(d.id, n + 1);
    return !isNew(doorFindings(part, d), b).length;
  };
}

/**
 * Hat die Operation an der Tür einen Konflikt mit Möbeln ausgelöst, wo vorher (`prior`: Teilstück vorher) keiner war? Nur Türen, die
 * es vorher auf derselben Wand in derselben Breite gab (mitgewandert, planAdjust.ts slideDoors).
 */
export function doorTriggered(part: FpModel, prior: FpModel | null): (d: FpModelDoor) => boolean {
  return (d) => {
    const d0 = prior?.doors.find((x) => x.id === d.id);
    if (!d0 || !prior || d0.wallId !== d.wallId || Math.abs(d0.width - d.width) > 1e-6) return false;
    if (sameAround(part, d, prior, d0) || !doorConflicts(part, d).size) return false;
    return !doorConflicts(prior, d0).size;
  };
}

/** Überdeckung, ab der sich zwei Aufschläge bzw. ein Aufschlag und eine Wand treffen (wie planCarry.ts HIT_M) */
const SWING_HIT_M = 0.01;
/**
 * Prüfer für Anschlag- und Aufschlagwechsel (planAdjust.ts turnDoors), zusätzlich zu doorFit: der Aufschlag der Tür trifft keinen
 * Aufschlag einer anderen Tür und keine Wand (außer ihrer eigenen), die er vor der Operation (`prior`) nicht traf.
 */
export function swingClear(part: FpModel, prior: FpModel | null): (d: FpModelDoor) => boolean {
  let bands: Bands | null = null;
  return (d) => {
    const ring = swingRing(part, d);
    if (!ring) return true;
    const d0 = prior?.doors.find((x) => x.id === d.id);
    const r0 = d0 && prior ? swingRing(prior, d0) : null;
    for (const x of part.doors) {
      if (x.id === d.id) continue;
      const q = swingRing(part, x);
      if (!q || overlapDepth(ring, q) <= SWING_HIT_M) continue;
      const x0 = prior?.doors.find((y) => y.id === x.id);
      const q0 = x0 && prior ? swingRing(prior, x0) : null;
      if (!r0 || !q0 || overlapDepth(r0, q0) <= SWING_HIT_M) return false;
    }
    const hits = wallHits((bands ??= wallBands(part)).filter((o) => o.wall !== d.wallId), [ring]);
    if (!hits.size) return true;
    const had = r0 && prior ? wallHits(wallBands(prior).filter((o) => hits.has(o.wall!)), [r0]) : new Set<string>();
    return [...hits].every((w) => had.has(w));
  };
}

/**
 * Schwenk freiräumen: Möbel, die nach dem Nachführen neu im Aufschlag bzw. Durchgang der Türen `doorIds` stehen (oder neu einen
 * Befund an ihnen haben), rücken längs ihrer Wand, bis die Tür frei ist (siehe oben). Gibt die Zahl der bewegten Möbel zurück.
 */
export function clearDoorSwings(part: FpModel, units: readonly FpUnit[], prior: FpModel | null, doorIds: readonly string[]): number {
  let count = 0;
  let bands: Bands | null = null;
  for (const id of [...doorIds].sort()) {
    const d = part.doors.find((x) => x.id === id);
    if (!d) continue;
    const d0 = prior?.doors.find((x) => x.id === id);
    if (d0 && prior && sameAround(part, d, prior, d0)) continue;
    // ohne Konflikt jetzt kein neuer (die Lage vorher erst rechnen, wenn es einen gibt)
    const now = doorConflicts(part, d);
    if (!now.size) continue;
    const was = d0 && prior ? doorConflicts(prior, d0) : new Set<string>();
    const fresh = isNew(now, was);
    if (!fresh.length) continue;
    const groups = [...new Set(fresh.map((k) => { const f = part.furniture.find((x) => x.id === k.split('|')[1]); return f ? groupOf(f) : k.split('|')[1]!; }))].sort();
    for (const g of groups) count += shoveGroup(part, units, d, g, was, bands ??= wallBands(part));
  }
  return count;
}

/** Tür samt Aufschlag, Durchgang und Möbeln im Umkreis wie vor der Operation (dann kann kein neuer Befund an ihr entstehen)? */
function sameAround(part: FpModel, d: FpModelDoor, prior: FpModel, d0: FpModelDoor): boolean {
  const zones = (p: FpModel, x: FpModelDoor): Ring[] => [swingRing(p, x), ...passRings(p, x)].filter((r): r is Ring => !!r);
  const z1 = zones(part, d), z0 = zones(prior, d0);
  const same = (a: readonly FpModelPt[] | null, b: readonly FpModelPt[] | null): boolean => !!a && !!b && a.length === b.length && a.every((p, i) => Math.abs(p[0] - b[i]![0]) < 1e-6 && Math.abs(p[1] - b[i]![1]) < 1e-6);
  if (z1.length !== z0.length || !z1.every((r, i) => same(r, z0[i]!))) return false;
  const w = part.walls.find((x) => x.id === d.wallId);
  if (!w) return false;
  const near = around(part, part.furniture, fpWallPoint(w, d.t), NEAR_M + REACH_M);
  return near.every((f) => { const f0 = prior.furniture.find((x) => x.id === f.id); return !!f0 && same(ringOf(part, f), ringOf(prior, f0)); })
    && around(prior, prior.furniture, fpWallPoint(w, d.t), NEAR_M + REACH_M).every((f) => near.some((x) => x.id === f.id));
}

/** eine Möbelgruppe längs der Wand ihres Hauptmöbels verschieben, bis die Tür `d` frei ist; Zahl der bewegten Möbel */
function shoveGroup(part: FpModel, units: readonly FpUnit[], d: FpModelDoor, g: string, was: ReadonlySet<string>, bands: Bands): number {
  const members = part.furniture.filter((f) => groupOf(f) === g);
  const main = members.find((f) => f.id === g) ?? members[0];
  if (!main) return 0;
  const R0 = members.map((f) => ringOf(part, f));
  if (R0.some((r) => !r)) return 0;
  const rings = R0 as Ring[];
  const poly = roomPoly(part, units, main.roomId) ?? polyAt(part, units, centerOf(rings[0]!));
  if (!poly) return 0;
  const rad = (main.rotation * Math.PI) / 180;
  const u: FpModelPt = [Math.cos(rad), Math.sin(rad)];
  const ids = new Set(members.map((f) => f.id));
  const obs = [...obstacles(part, (f) => (ids.has(f.id) ? null : ringOf(part, f)), false).items.filter((o) => o.group !== g), ...bands];
  const doorZones = [swingRing(part, d), ...passRings(part, d)].filter((r): r is Ring => !!r);
  const shift = (r: Ring, s: number): Ring => r.map((p) => [p[0] + u[0] * s, p[1] + u[1] * s]);
  const steps: number[] = [];
  for (let k = 1; k * STEP_M <= 3 + 1e-9; k++) steps.push(r3(k * STEP_M), r3(-k * STEP_M));
  let full = 0;
  for (const s of steps) {
    const R1 = rings.map((r) => shift(r, s));
    if (R1.some((r) => doorZones.some((z) => overlapDepth(r, z) > DOOR_HIT_M))) continue;
    // nie in ein anderes Möbel, eine Wand oder einen Aufschlag, in den es vorher nicht ragte
    if (obs.some((o) => R1.some((r, i) => overlapDepth(r, o.ring) > o.tol && !(overlapDepth(rings[i]!, o.ring) > o.tol)))) continue;
    if (!R1.every((r) => ringInPoly(part, r, poly))) continue;
    if (++full > MAX_FULL) break;
    const moved = members.map((f) => movedBy(part, f, [u[0] * s, u[1] * s]));
    const furniture = part.furniture.map((f) => moved.find((m) => m.id === f.id) ?? f);
    if (isNew(doorFindings(part, d, furniture), was).some((k) => ids.has(k.split('|')[1]!))) continue;
    for (const m of moved) Object.assign(members.find((f) => f.id === m.id)!, { t: m.t, offset: m.offset });
    return members.length;
  }
  return 0;
}
/** Möbel um v verschoben (Bezugswand bleibt) */
function movedBy(part: FpModel, f: FpModelFurniture, v: FpModelPt): FpModelFurniture {
  const w = part.walls.find((x) => x.id === f.refWallId)!;
  const b = backOf(part, f)!;
  const q = onWall(w, [b[0] + v[0], b[1] + v[1]]);
  return { ...f, t: r4(q.t), offset: r4(q.offset) };
}

/* ---------------- blockierte Möbel umstellen ---------------- */

/** Wandbänder (wie planCarry.ts) */
const wallBands = (part: FpModel) => obstacles(part, () => null).items.filter((o) => o.wall);
type Bands = ReturnType<typeof wallBands>;
/** Wände, in die eine der Lagen ragt */
function wallHits(bands: Bands, rings: readonly Ring[]): Set<string> {
  const out = new Set<string>();
  const box = (r: readonly FpModelPt[]) => [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))];
  const rb = rings.map(box);
  for (const o of bands) {
    const ob = box(o.ring);
    if (rings.some((r, i) => rb[i]![0]! < ob[2]! && rb[i]![2]! > ob[0]! && rb[i]![1]! < ob[3]! && rb[i]![3]! > ob[1]! && overlapDepth(r, o.ring) > o.tol)) out.add(o.wall!);
  }
  return out;
}
const findingKey = (f: ClearanceFinding): string => `${f.code}|${f.id}|${f.zone ?? ''}`;
/** Befunde der Stell- und Bewegungsflächen einer Gruppe (Fehler, dazu der Türaufschlag über der Bewegungsfläche) */
function groupFindings(part: FpModel, furniture: readonly FpModelFurniture[], ids: ReadonlySet<string>): Set<string> {
  const own = furniture.filter((f) => ids.has(f.id)).map((f) => ringOf(part, f)).filter((r): r is Ring => !!r);
  if (!own.length) return new Set();
  const c = centerOf(own.flat());
  const reach = Math.max(...own.flat().map((p) => Math.hypot(p[0] - c[0], p[1] - c[1]))) + REACH_M;
  const p = localPart(part, c, reach + REACH_M, around(part, furniture, c, reach));
  return new Set(checkClearances(p, { subjects: ids }).filter((f) => f.severity !== 'hint' || f.code === 'MOEBEL-TUERSCHWENK').map(findingKey));
}

/**
 * Möbel, die nach dem Mitführen neu in einer Wand stehen (vor der Operation `prior` nicht), im selben Raum umstellen (siehe oben).
 * Gibt die Zahl der umgestellten Möbel zurück.
 */
export function relocateBlocked(part: FpModel, units: readonly FpUnit[], prior: FpModel | null, touched: readonly string[]): number {
  if (!prior) return 0;
  let count = 0;
  const bands = wallBands(part);
  // neu in eine Wand geraten kann ein Möbel nur durch die geänderten Wände (Mitführen und settleFurniture gehen in keine andere)
  const tw = new Set(touched);
  const hitBands = bands.filter((o) => tw.has(o.wall!));
  if (!hitBands.length) return 0;
  for (const g of [...new Set(part.furniture.map(groupOf))].sort()) {
    const members = part.furniture.filter((f) => groupOf(f) === g);
    const R = members.map((f) => ringOf(part, f));
    if (R.some((r) => !r)) continue;
    const hits = wallHits(hitBands, R as Ring[]);
    if (!hits.size) continue;
    const pm = prior.furniture.filter((f) => groupOf(f) === g);
    const P0 = pm.map((f) => ringOf(prior, f));
    if (pm.length !== members.length || P0.some((r) => !r)) continue;
    const had = wallHits(wallBands(prior).filter((o) => hits.has(o.wall!)), P0 as Ring[]);
    if ([...hits].every((w) => had.has(w))) continue;
    if (relocateGroup(part, units, prior, g, members, R as Ring[], bands)) count += members.length;
  }
  return count;
}

interface Pose { back: FpModelPt; rotation: number }
function relocateGroup(part: FpModel, units: readonly FpUnit[], prior: FpModel, g: string, members: FpModelFurniture[], R: Ring[], bands: Bands): boolean {
  const main = members.find((f) => f.id === g) ?? members[0]!;
  const pMain = prior.furniture.find((f) => f.id === main.id);
  const roomId = pMain?.roomId || main.roomId;
  const poly = roomPoly(part, units, roomId);
  if (!poly) return false;
  const back0 = backOf(part, main);
  if (!back0) return false;
  const c0 = pMain ? centerOf(ringOf(prior, pMain) ?? R[0]!) : centerOf(R[0]!);
  const ids = new Set(members.map((f) => f.id));
  // Glieder relativ zum Hauptmöbel (Rückseite, Drehung)
  const rel = members.map((f) => ({ f, back: backOf(part, f)!, rotation: f.rotation }));
  const poseAt = (back: FpModelPt, rotation: number): Pose[] => {
    const dr = ((rotation - main.rotation) * Math.PI) / 180, c = Math.cos(dr), s = Math.sin(dr);
    return rel.map((m) => {
      const vx = m.back[0] - back0[0], vy = m.back[1] - back0[1];
      return { back: [back[0] + c * vx - s * vy, back[1] + s * vx + c * vy], rotation: m.rotation + (rotation - main.rotation) };
    });
  };
  const ringsAt = (ps: Pose[]): Ring[] => ps.map((q, i) => rectOf(q.back, q.rotation, members[i]!.w, members[i]!.d));
  const obs = [...obstacles(part, (f) => (ids.has(f.id) ? null : ringOf(part, f)), false).items.filter((o) => o.group !== g), ...bands];
  const cheap = (rs: Ring[]): boolean => rs.every((r) => ringInPoly(part, r, poly)) && !obs.some((o) => rs.some((r) => overlapDepth(r, o.ring) > o.tol));
  // Befunde vorher (in der Lage vor der Operation): die dürfen bleiben
  const priorIds = new Set(prior.furniture.filter((f) => groupOf(f) === g).map((f) => f.id));
  const was = groupFindings(prior, prior.furniture, priorIds);

  // Kandidaten: Rückseite an einer Wandfläche des Raums, Drehung zur Fläche; erst die eigene Wand (nächste Stelle), dann die übrigen
  // (nächste Lage zur bisherigen Mitte)
  const own = ownWall(prior, pMain ?? main);
  type Cand = { wall: FpModelWall; side: 1 | -1; t: number; key: number; poses: Pose[] };
  const cands: { own: Cand[]; other: Cand[] } = { own: [], other: [] };
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
  const bx = [Math.min(...xs) - 0.5, Math.max(...xs) + 0.5], by = [Math.min(...ys) - 0.5, Math.max(...ys) + 0.5];
  for (const w of part.walls) {
    if (!solid(w)) continue;
    const len = lenOf(w);
    if (!(len > 0)) continue;
    const pa = fpModelToBuilding(part.frame, w.a), pb = fpModelToBuilding(part.frame, w.b);
    if (Math.max(pa.x, pb.x) < bx[0]! || Math.min(pa.x, pb.x) > bx[1]! || Math.max(pa.y, pb.y) < by[0]! || Math.min(pa.y, pb.y) > by[1]!) continue;
    const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len;
    for (const side of [1, -1] as const) {
      const n: FpModelPt = [-ey * side, ex * side];
      const rotation = normDeg((Math.atan2(-n[0], n[1]) * 180) / Math.PI);
      const off = side * (w.thickness / 2);
      // die Fläche grenzt an den Raum (eine Probe knapp davor liegt im Polygon)
      let faces = false;
      for (let t = 0.1; t < len - 0.05 && !faces; t += 0.25) { const q = fpModelToBuilding(part.frame, fpWallPoint(w, t, off + side * 0.05)); faces = inRing(q, poly); }
      if (!faces) continue;
      const isOwn = own !== null && own.id === w.id && own.side === side;
      const tNow = onWall(w, back0).t;
      for (let k = Math.ceil(main.w / 2 / STEP_M); k * STEP_M <= len - main.w / 2 + 1e-9; k++) {
        const t = r3(k * STEP_M);
        const poses = poseAt(fpWallPoint(w, t, off), rotation);
        const rs = ringsAt(poses);
        if (!cheap(rs)) continue;
        const c = centerOf(rs[members.indexOf(main)]!);
        (isOwn ? cands.own : cands.other).push({ wall: w, side, t, poses, key: isOwn ? Math.abs(t - tNow) : Math.hypot(c[0] - c0[0], c[1] - c0[1]) });
      }
    }
  }
  const order = (a: Cand, b: Cand) => a.key - b.key || (a.wall.id < b.wall.id ? -1 : a.wall.id > b.wall.id ? 1 : 0) || a.side - b.side || a.t - b.t;
  let full = 0;
  for (const list of [cands.own.sort(order), cands.other.sort(order)]) {
    for (const c of list) {
      if (++full > MAX_FULL) return false;
      const moved = members.map((f, i) => withPose(part, f, c.poses[i]!, f === main ? c.wall : null));
      const furniture = part.furniture.map((f) => moved.find((m) => m.id === f.id) ?? f);
      const now = groupFindings(part, furniture, ids);
      if ([...now].some((k) => !was.has(k))) continue;
      for (const m of moved) Object.assign(members.find((f) => f.id === m.id)!, { refWallId: m.refWallId, t: m.t, offset: m.offset, rotation: m.rotation });
      return true;
    }
  }
  return false;
}
/** Wand und Seite, an deren Fläche die Rückseite des Möbels steht (5 cm Spiel, Drehung zur Fläche ± 15°) */
function ownWall(part: FpModel, f: FpModelFurniture): { id: string; side: 1 | -1 } | null {
  const b = backOf(part, f);
  if (!b) return null;
  const rad = (f.rotation * Math.PI) / 180, dv: FpModelPt = [-Math.sin(rad), Math.cos(rad)];
  let best: { id: string; side: 1 | -1; gap: number } | null = null;
  for (const w of part.walls) {
    if (!solid(w)) continue;
    const len = lenOf(w);
    if (!(len > 0)) continue;
    const q = onWall(w, b);
    if (q.t < -0.05 || q.t > len + 0.05) continue;
    const side: 1 | -1 = q.offset >= 0 ? 1 : -1;
    const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len;
    if ((dv[0] * -ey + dv[1] * ex) * side < Math.cos((15 * Math.PI) / 180)) continue;
    const gap = Math.abs(Math.abs(q.offset) - w.thickness / 2);
    if (gap <= 0.05 && (!best || gap < best.gap)) best = { id: w.id, side, gap };
  }
  return best ? { id: best.id, side: best.side } : null;
}
/** Möbel in der Lage `q`; das Hauptmöbel bezieht sich auf die Wand, an der es steht, Glieder behalten ihre Bezugswand */
function withPose(part: FpModel, f: FpModelFurniture, q: Pose, wall: FpModelWall | null): FpModelFurniture {
  const w = wall ?? part.walls.find((x) => x.id === f.refWallId)!;
  const p = onWall(w, q.back);
  return { ...f, refWallId: w.id, t: r4(p.t), offset: r4(p.offset), rotation: normDeg(q.rotation) };
}
