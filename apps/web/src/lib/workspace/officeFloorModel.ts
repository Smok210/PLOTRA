// Bürogeschoss als bearbeitbarer Grundriss (Dok. 121 §7.4, Stufe N3): aus dem Zonenplan des Generators (N2, Raum-Meshes Work/Middle/
// Corridor) legt die Engine (officeRooms.ts) Zellen, Open Space, Nebenräume, Türen, Fenster und Arbeitsplätze an. Hier wird daraus je
// Abschnitt eine Variante mit Bauteilmodell – derselbe Editor (planEdit/planGraph), dieselbe DXF/IFC-Ausgabe wie bei Wohnungen.
//   – Rahmen = Gebäudekoordinaten (wie das UG, basementModel.ts),
//   – Räume aus den Flächen zwischen den Wänden (planGraph), Art aus dem Engine-Raum an derselben Stelle,
//   – Mieteinheiten (≤ 400 m²) als „Wohnungen“ des Modells, Wände zwischen zwei Einheiten sind Trennwände,
//   – Möbel (Tische, Stühle, Besprechungstisch, Teeküche, WC) mit Bezugswand und Symbolzeichnung.
// Gespeichert wird die Bearbeitung unter OFFICE_BLOCK + Abschnitt; sie gilt für alle gleichen Bürogeschosse des Abschnitts. Erdgeschoss,
// Staffelgeschoss und Geschosse des Raumprogramms haben eigene Nummern (groundBlock.ts officeBlockIndex).
import { officeBlockLayouts, type OfficeFitOut, type OfficeLayout, type OfficeRoomKind } from '@plotra/engine/officeRooms';
// Hotel und Wohnheim (Dok. 121, 15.12.2026): Zimmergrundrisse im selben Format, ohne Ausbau-Wahl
import { lodgingBlockLayouts, lodgingCorridorQuads } from '@plotra/engine/lodgingRooms';
import { houseBlockLayouts } from '@plotra/engine/houseRooms';
import { volumeLayout, type VolumeKind } from '@plotra/engine/volumeRooms';
import { volumeJob, volumeTick } from '../engine/volumeJobs.svelte';
import type { ProgramPlanResult } from '@plotra/engine/programPlan';
import { derivedKey } from './derivedKey';
import type { FpDraw, FpFinding, FpModel, FpModelDoor, FpModelFurniture, FpModelRoom, FpModelWall, FpModelWindow, FpUnit, FpVariant, PtM } from './floorPlanDto';
import { faceSeed, graphAndFaces, type Face } from '../planGraph/faces';
import { furnitureShapes } from './planFurniture';
import type { BuildingObject } from '../types';
import { officeBlockIndex } from './groundBlock';
import { officeFanBuilding, pinwheelFan, stackChangedBlocks, volumeBuilding } from './floorPlan';
import { officeFanLayouts } from '@plotra/engine/officeFan';

type Pt = [number, number];
type V = { x: number; y: number };

export const OFFICE_ROOM_TYPE: Record<OfficeRoomKind, string> = { single: 'BUERO', double: 'BUERO', open: 'BUERO', kombi: 'KOMBIZONE', meeting: 'BESPRECHUNG', kitchen: 'TEEKUECHE', copy: 'COPY', wc: 'WC', vorraum: 'FLUR', corridor: 'FLUR', storage: 'NEBENRAUM', program: 'NEBENRAUM', reserve: 'NEBENRAUM', guest: 'GASTZIMMER', student: 'ZIMMER', bath: 'BAD', service: 'NEBENRAUM', common: 'WOHNKUECHE', lobby: 'FOYER', breakfast: 'ESSEN' };
export const OFFICE_ROOM_LABEL: Record<OfficeRoomKind, string> = { single: 'Einzelbüro', double: 'Doppelbüro', open: 'Open Space', kombi: 'Kombizone', meeting: 'Besprechung', kitchen: 'Teeküche', copy: 'Kopie', wc: 'WC', vorraum: 'Vorraum', corridor: 'Flur', storage: 'Lager', program: 'Raum', reserve: 'Reserve', guest: 'Hotelzimmer', student: 'Apartment', bath: 'Bad', service: 'Etagenoffice', common: 'Gemeinschaftsraum', lobby: 'Lobby', breakfast: 'Frühstück' };
/** Raumtyp und Name eines Raums; Programmräume (N6) tragen Raumart und Namen aus dem Raumprogramm */
// Weg im reinen Open Space (engine openFlow): Farbe der offenen Fläche
const roomType = (r: OfficeLayout['rooms'][number]) => ((r as { openFlow?: boolean }).openFlow ? 'BUERO' : r.kind === 'program' ? (r.raumart === 'SANITAER' ? 'WC' : r.raumart ?? 'NEBENRAUM') : OFFICE_ROOM_TYPE[r.kind]);
const roomLabel = (r: OfficeLayout['rooms'][number]) => r.name ?? OFFICE_ROOM_LABEL[r.kind];

const r4 = (n: number) => Math.round(n * 10000) / 10000;
const P = (p: V): Pt => [r4(p.x), r4(p.y)];
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];
const len = (a: Pt) => Math.hypot(a[0], a[1]);
function pip(p: Pt, r: readonly (readonly number[])[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a[1]! > p[1] !== b[1]! > p[1] && p[0] < ((b[0]! - a[0]!) * (p[1] - a[1]!)) / (b[1]! - a[1]!) + a[0]!) inside = !inside;
  }
  return inside;
}
/** Lage von p zur Achse a→b: längs (m ab a) und quer (links positiv), Länge */
function onAxis(p: Pt, a: Pt, b: Pt): { t: number; off: number; L: number } {
  const d = sub(b, a), L = len(d) || 1;
  const ex = d[0] / L, ey = d[1] / L;
  const q = sub(p, a);
  return { t: q[0] * ex + q[1] * ey, off: -q[0] * ey + q[1] * ex, L };
}

/** äußerer Rand einer Menge von Flächen eines ebenen Graphen: Kanten, die nur eine Fläche hat, zu Ringen verkettet; der größte Ring */
export function outerRing(rings: readonly (readonly Pt[])[]): Pt[] {
  const key = (p: Pt) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
  const count = new Map<string, number>();
  const edges: [Pt, Pt][] = [];
  for (const r of rings)
    for (let i = 0; i < r.length; i++) {
      const a = r[i]!, b = r[(i + 1) % r.length]!;
      if (key(a) === key(b)) continue;
      const k = [key(a), key(b)].sort().join('|');
      count.set(k, (count.get(k) ?? 0) + 1);
      edges.push([a, b]);
    }
  const free = edges.filter(([a, b]) => count.get([key(a), key(b)].sort().join('|')) === 1);
  const from = new Map<string, [Pt, Pt][]>();
  for (const e of free) from.set(key(e[0]), [...(from.get(key(e[0])) ?? []), e]);
  const used = new Set<[Pt, Pt]>();
  let best: Pt[] = [];
  let bestA = 0;
  for (const e0 of free) {
    if (used.has(e0)) continue;
    const ring: Pt[] = [];
    let e: [Pt, Pt] | undefined = e0;
    while (e && !used.has(e)) {
      used.add(e);
      ring.push(e[0]);
      e = (from.get(key(e[1])) ?? []).find((x) => !used.has(x));
    }
    let A = 0;
    for (let i = 0; i < ring.length; i++) A += cross(ring[i]!, ring[(i + 1) % ring.length]!);
    if (Math.abs(A) > bestA) (bestA = Math.abs(A)), (best = ring);
  }
  return best;
}

const FRAME: FpModel['frame'] = { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } };

/** Variante eines Abschnitts aus seiner Raumaufteilung; null, wenn keine Räume entstehen */
export function officeVariant(lay: OfficeLayout, block: number, buildingKey: string): FpVariant | null {
  const walls0: FpModelWall[] = lay.walls.map((w, i) => ({ id: `w${i + 1}`, a: P(w.a), b: P(w.b), thickness: w.t, kind: w.kind, tragend: w.kind === 'aussen' || w.kind === 'kern' }));
  if (!walls0.some((w) => w.kind === 'aussen' || w.kind === 'kern')) return null;
  const { faces } = graphAndFaces(walls0 as never);
  type R = { f: Face; seed: Pt; k: number | null; core: boolean };
  const rs: R[] = [];
  for (const f of faces) {
    if (f.area < 0.3) continue;
    const seed = faceSeed(f) as Pt;
    const k = lay.rooms.findIndex((r) => pip(seed, r.ring.map((p) => [p.x, p.y])));
    rs.push({ f, seed, k: k >= 0 ? k : null, core: k < 0 });
  }
  if (!rs.some((r) => r.k !== null)) return null;
  // Mieteinheiten des Abschnitts, durchnummeriert
  const unitNo = new Map<number, number>();
  for (const r of rs) if (r.k !== null) { const u = lay.rooms[r.k]!.unit; if (!unitNo.has(u)) unitNo.set(u, unitNo.size + 1); }
  const rooms: FpModelRoom[] = [];
  const roomOf = new Map<R, string>();
  rs.forEach((r, i) => {
    const id = `r${i + 1}`;
    roomOf.set(r, id);
    const er = r.k !== null ? lay.rooms[r.k]! : null;
    rooms.push({ id, type: er ? roomType(er) : 'LANDING', unitId: er ? `u${unitNo.get(er.unit)}` : null, wallIds: r.f.wallIds, at: [r4(r.seed[0]), r4(r.seed[1])], areaM2: Math.round(r.f.area * 1000) / 1000 });
  });
  const faceSide = (w: FpModelWall, side: 1 | -1): R | undefined => {
    const d = sub(w.b, w.a), L = len(d) || 1;
    const m: Pt = [(w.a[0] + w.b[0]) / 2 - (d[1] / L) * side * (w.thickness / 2 + 0.05), (w.a[1] + w.b[1]) / 2 + (d[0] / L) * side * (w.thickness / 2 + 0.05)];
    return rs.find((r) => r.f.wallIds.includes(w.id) && pip(m, r.f.axis));
  };
  const unitOfRoom = (id: string | undefined) => (id ? rooms.find((x) => x.id === id)?.unitId : undefined);
  const walls: FpModelWall[] = walls0.map((w) => {
    const L = faceSide(w, 1), Rr = faceSide(w, -1);
    const lid = L ? roomOf.get(L) : undefined, rid = Rr ? roomOf.get(Rr) : undefined;
    const lu = unitOfRoom(lid), ru = unitOfRoom(rid);
    const kind = w.kind === 'innen' && lu && ru && lu !== ru ? 'trenn' : w.kind;
    const unitId = w.kind === 'innen' && lu && lu === ru ? lu : undefined;
    return { ...w, kind, ...(kind === 'trenn' ? { thickness: Math.max(w.thickness, 0.15) } : {}), ...(lid ? { roomLeft: lid } : {}), ...(rid ? { roomRight: rid } : {}), ...(unitId ? { unitId } : {}) };
  });
  const roomAt = (p: Pt) => { const r = rs.find((x) => pip(p, x.f.axis)); return r ? roomOf.get(r)! : null; };
  /** Wand, deren Achse durch p läuft und zur Richtung dir parallel ist */
  const wallAt = (p: Pt, dir: Pt | null, pred: (w: FpModelWall) => boolean) => {
    let best: { w: FpModelWall; t: number; L: number; d: number } | null = null;
    for (const w of walls) {
      if (!pred(w)) continue;
      const q = onAxis(p, w.a, w.b);
      if (q.t < -0.05 || q.t > q.L + 0.05) continue;
      if (dir && Math.abs(cross(dir, sub(w.b, w.a))) / (len(dir) * q.L) > 0.05) continue;
      const d = Math.abs(q.off);
      if (d < w.thickness / 2 + 0.15 && (!best || d < best.d)) best = { w, t: q.t, L: q.L, d };
    }
    return best;
  };

  const windows: FpModelWindow[] = [];
  for (const x of lay.windows) {
    const hit = wallAt(P(x.at), P(x.dir), (w) => w.kind === 'aussen');
    if (!hit) continue;
    const t = Math.min(Math.max(hit.t, x.width / 2 + 0.05), hit.L - x.width / 2 - 0.05);
    // Glasfassade (Felder je 1,35-m-Modul, Brüstung 15 cm, Glas 2,60 m)
    if (windows.some((o) => o.wallId === hit.w.id && Math.abs(o.t - t) < Math.min(o.width, x.width) / 2)) continue;
    const d = sub(hit.w.b, hit.w.a), L = len(d);
    const inside: Pt = [hit.w.a[0] + (d[0] / L) * t - (d[1] / L) * 0.4, hit.w.a[1] + (d[1] / L) * t + (d[0] / L) * 0.4];
    const inside2: Pt = [hit.w.a[0] + (d[0] / L) * t + (d[1] / L) * 0.4, hit.w.a[1] + (d[1] / L) * t - (d[0] / L) * 0.4];
    windows.push({ id: `f${windows.length + 1}`, wallId: hit.w.id, t: r4(t), width: x.width, height: 2.6, sill: 0.15, roomId: roomAt(inside) ?? roomAt(inside2), frenchDoor: false });
  }
  const doors: FpModelDoor[] = [];
  for (const x of lay.doors) {
    const hit = wallAt(P(x.at), P(x.dir), (w) => w.kind !== 'aussen' && w.kind !== 'virtuell');
    if (!hit || hit.L < x.width + 0.2) continue;
    const t = Math.min(Math.max(hit.t, x.width / 2 + 0.1), hit.L - x.width / 2 - 0.1);
    if (doors.some((o) => o.wallId === hit.w.id && Math.abs(o.t - t) < (o.width + x.width) / 2 + 0.1)) continue;
    const into = roomAt(P(x.into));
    doors.push({
      id: `t${doors.length + 1}`, wallId: hit.w.id, t: r4(t), width: x.width, height: 2.135, clearWidth: r4(x.width - 0.075), clearHeight: 2.06,
      hinge: 'a', swing: 'in', swingInto: into, kind: hit.w.kind === 'kern' ? 'treppenhaus' : 'innen', rooms: [hit.w.roomLeft ?? null, hit.w.roomRight ?? null]
    } as FpModelDoor);
  }
  // Möbel: Bezugswand = nächste feste Wand, deren Achse den Rückpunkt überdeckt (Lage längs und quer dazu)
  const furniture: FpModelFurniture[] = [];
  const drawing: FpDraw[] = [];
  lay.furniture.forEach((x, i) => {
    const back = P(x.back);
    let ref: { w: FpModelWall; t: number; off: number } | null = null;
    for (const w of walls) {
      if (w.kind === 'virtuell' || w.thickness <= 0) continue;
      const q = onAxis(back, w.a, w.b);
      if (q.t < 0 || q.t > q.L) continue;
      if (!ref || Math.abs(q.off) < Math.abs(ref.off)) ref = { w, t: q.t, off: q.off };
    }
    const roomId = roomAt(P(x.at));
    if (!ref || !roomId) return;
    const id = `m${i + 1}`;
    furniture.push({ id, type: x.type, roomId, refWallId: ref.w.id, t: r4(ref.t), offset: r4(ref.off), rotation: r4(x.rotation), w: x.w, d: x.d });
    const rad = (x.rotation * Math.PI) / 180;
    const c = Math.cos(rad), s = Math.sin(rad);
    for (const sh of furnitureShapes(x.type, x.w, x.d)) drawing.push({ s: 'furniture', k: sh.closed ? 'poly' : 'line', e: id, p: sh.p.map(([u, v]) => ({ x: r4(back[0] + c * u - s * v), y: r4(back[1] + s * u + c * v) })) });
  });

  // Kernmuster (engine officeCore.ts): Treppe, Podeste, Aufzüge, Vorraum, WC, Schacht als Kernzeichnung (PlanCoreShapes)
  const M = (p: { x: number; y: number }): PtM => ({ x: r4(p.x), y: r4(p.y) });
  // Wände im Kern (Treppenraum feuerbeständig, Schächte) weiß mit Kontur wie die übrigen Wände (Nutzer 16.12.2026); Türen und Bewegungsflächen nur als Linien
  const CORE_STYLE: Record<string, FpDraw['s']> = { basis: 'coreBase', vorraum: 'gap', schacht: 'shaft', wand: 'coreWall', treppe: 'escape' };
  // erst alle Flächen, dann Linien und Beschriftungen: der weiße Vorraum deckte sonst die Treppenraumtür zu (Nutzer 16.12.2026:
  // „es fehlen die Türen vom Treppenraum zum Vorraum“)
  for (const fit of lay.coreFits ?? [])
    for (const it of fit.items) if (it.ring.length >= 3) drawing.push({ s: CORE_STYLE[it.kind] ?? 'core', k: 'poly', p: it.ring.map(M) });
  for (const fit of lay.coreFits ?? [])
    for (const it of fit.items) {
      for (const l of it.lines ?? []) drawing.push({ s: 'core', k: 'line', p: l.map(M) });
      if (it.label) {
        const c = it.ring.reduce((q, p) => ({ x: q.x + p.x / it.ring.length, y: q.y + p.y / it.ring.length }), { x: 0, y: 0 });
        drawing.push({ s: 'label', k: 'text', t: it.label, p: [M(c)] });
      }
    }

  const model: FpModel = { frame: FRAME, walls, doors, windows, openings: [], furniture, balconies: [], rooms, wallsFromModel: true };
  const ring = (r: readonly Pt[]): PtM[] => r.map((p) => ({ x: r4(p[0]), y: r4(p[1]) }));
  const units: FpUnit[] = [];
  for (const [u, no] of unitNo) {
    const mine = rs.filter((r) => r.k !== null && lay.rooms[r.k]!.unit === u);
    const fr = mine.map((r) => { const er = lay.rooms[r.k!]!; return { type: roomType(er), label: roomLabel(er), areaM2: Math.round(r.f.area * 100) / 100, polygon: ring(r.f.clear.length ? r.f.clear : r.f.axis) }; });
    const outline = mine.reduce((a, b) => (b.f.area > a.f.area ? b : a)).f.axis as Pt[];
    const wp = [...new Set(mine.map((r) => r.k!))].reduce((s, k) => s + lay.rooms[k]!.workplaces, 0);
    units.push({ index: no, unitType: '1Zi', name: `Mieteinheit ${block + 1}.${no}`, woflvM2: Math.round(fr.reduce((s, r) => s + r.areaM2, 0) * 100) / 100, persons: wp, polygon: ring(outline), rooms: fr, freisitze: [] });
  }
  // Umriss = äußerer Rand aller Flächen (nicht das achsparallele Rechteck um die Wände: das deckte bei Winkeln und gedrehten
  // Abschnitten Nachbarabschnitte weiß ab)
  const outline: PtM[] = ring(outerRing(rs.map((r) => r.f.axis as Pt[])));
  // Kennzahlen und ASR-Befunde aus dem Generator (Parität Wohnen: Planblatt zeigt Fläche, Einheiten und Befunde, nicht 0 / „A“)
  const nuf = Math.round(units.reduce((t, u) => t + u.woflvM2, 0) * 100) / 100;
  const bgf = Math.round(Math.abs(outline.reduce((t, p, i) => { const q = outline[(i + 1) % outline.length]!; return t + p.x * q.y - q.x * p.y; }, 0)) / 2 * 100) / 100;
  const findings: FpFinding[] = lay.findings.map((f) => {
    const id = rs.find((r) => r.k === f.room);
    const refs = id ? [roomOf.get(id)!] : [];
    const [title, message, hard] = OFFICE_FINDING[f.kind] ?? [String(f.kind), String(f.kind), false];
    return { severity: hard ? 'hard' : 'warning', category: f.kind === 'noAccess' || f.kind === 'unitNoCore' ? 'law' : 'norm', title, message, refs };
  });
  return {
    key: derivedKey(`buero:${buildingKey}:${block}`, model),
    rank: 1,
    aborted: false,
    outline,
    ...(lay.columns?.length ? { columns: lay.columns.map((c) => c.map((p) => ({ x: r4(p.x), y: r4(p.y) }))) } : {}),
    units,
    walls: [],
    doors: [],
    windows: [],
    cores: [],
    shafts: [],
    circulation: [],
    drawing,
    metrics: { bgfM2: bgf, wohnflaecheM2: nuf, effizienz: bgf > 0 ? Math.round((nuf / bgf) * 1000) / 1000 : 0, wohnungen: units.length, mix: {} },
    grade: findings.some((f) => f.severity === 'hard') ? 'C' : findings.length ? 'B' : 'A',
    findings,
    conform: !findings.some((f) => f.severity === 'hard'),
    model: [model]
  };
}

/**
 * Rettungsweg und Stichflur des Abschnitts (Generator, Meshes `escapeRoute`/`deadEnd`) als Befund auf dem Planblatt – wie die
 * Wohnungen (Parität, 16.12.2026): Lauflänge bis zum Treppenraum ≤ 35 m (MBO § 35 Abs. 2), Stichflur ≤ 15 m (MBeVO § 6)
 */
function withRouteFindings(v: FpVariant, md: readonly { properties?: { blockIndex?: number; escapeRoute?: number; deadEnd?: number } }[], bi: number): FpVariant {
  let route = 0, stich = 0;
  for (const m of md) {
    const p = m.properties;
    if (!p || (p.blockIndex ?? -1) !== bi) continue;
    route = Math.max(route, p.escapeRoute ?? 0);
    stich = Math.max(stich, p.deadEnd ?? 0);
  }
  const add: FpFinding[] = [];
  if (route > 35 + 1e-6) add.push({ severity: 'hard', category: 'law', title: 'Rettungsweg zu lang', message: `Rettungsweg ${Math.round(route)} m bis zum Treppenraum – höchstens 35 m (MBO § 35 Abs. 2).`, refs: [] });
  if (stich > 15 + 1e-6) add.push({ severity: 'warning', category: 'law', title: 'Stichflur zu lang', message: `Stichflur ${Math.round(stich)} m – höchstens 15 m bis zu einer Richtung mit zwei Fluchtwegen (MBeVO § 6).`, refs: [] });
  if (!add.length) return v;
  const findings = [...v.findings, ...add];
  return { ...v, findings, grade: findings.some((f) => f.severity === 'hard') ? 'C' : 'B', conform: !findings.some((f) => f.severity === 'hard') };
}

/** Befunde der Büroplanung (ASR A1.2, A3.4, MBO § 36): Titel, Text, harter Befund */
const OFFICE_FINDING: Record<OfficeLayout['findings'][number]['kind'], [string, string, boolean]> = {
  noSight: ['Sichtverbindung fehlt', 'Arbeitsraum ohne Fenster nach außen (ASR A3.4).', false],
  asrArea: ['Grundfläche zu klein', 'Weniger als 8 m² für den ersten und 6 m² für jeden weiteren Arbeitsplatz (ASR A1.2).', false],
  roomArea: ['Zimmer zu klein', 'Zimmer ohne Bad unter der Mindestfläche: Wohnheim 12 m² (VwV StuWo), Hotel 12 m² (Hotelklassifizierung).', false],
  asrMove: ['Bewegungsfläche zu klein', 'Am Arbeitsplatz fehlen 1,50 m² Bewegungsfläche mit 1,00 m Tiefe (ASR A1.2).', false],
  noAccess: ['Raum nicht erreichbar', 'Der Raum hat keinen Zugang vom Flur.', true],
  unitNoCore: ['Kein Treppenraum', 'Die Mieteinheit erreicht keinen Treppenraum über einen notwendigen Flur (MBO § 36).', true]
};

const cache = new WeakMap<object, Map<string, { blockIndex: number; variant: FpVariant }[] | null>>();
const progCache = new WeakMap<ProgramPlanResult, Map<string, { blockIndex: number; variant: FpVariant }[] | null>>();
/**
 * Bürogeschoss eines Gebäudes als bearbeitbare Grundrisse: je Abschnitt mit Zonenplan eine Variante (OFFICE_BLOCK + Abschnitt);
 * null, wenn das Geschoss keinen Büro-Zonenplan hat (Wohnungen, Gewerbe, Hotel …) oder die Meshes fehlen.
 */
/**
 * Flure der Nachbarhäuser desselben Verbunds (Winkel aus zwei Häusern, Kennung `<id>~<n>`; Nutzer 15.12.2026): dort endet der Flur
 * nicht an einer Außenwand, er läuft über die Fuge durch; die Fugenwand mit Rauchschutztür gehört dem Haus mit der kleineren Kennung
 */
function lodgingAdjacent(b: BuildingObject, floor: number, objects?: readonly unknown[]): { quad: V[]; draw: boolean }[] {
  if (!objects?.length || typeof lodgingCorridorQuads !== 'function') return [];
  const base = b.id.split('~')[0];
  const out: { quad: V[]; draw: boolean }[] = [];
  for (const o of objects as BuildingObject[]) {
    if (!o || o === b || o.type !== 'building' || o.id === b.id || o.id.split('~')[0] !== base || o.detailing?.type !== 'detailed') continue;
    const md = o.detailing.meshDatas as unknown as Parameters<typeof lodgingCorridorQuads>[0] | undefined;
    if (!md?.length) continue;
    for (const quad of lodgingCorridorQuads(md, floor)) out.push({ quad, draw: b.id < o.id });
  }
  return out;
}
const adjKey = (adj: readonly { quad: V[]; draw: boolean }[]) => (adj.length ? JSON.stringify(adj.map((a) => [a.draw ? 1 : 0, ...a.quad.flatMap((q) => [Math.round(q.x * 100), Math.round(q.y * 100)])])) : '');
/**
 * `objects`: alle Objekte der Variante – für Hotel/Wohnheim im Verbund (Flur läuft über die Fuge zum Nachbarhaus)
 */
export function officePlansOf(b: BuildingObject, floor: number, plan?: ProgramPlanResult | null, objects?: readonly unknown[]): { blockIndex: number; variant: FpVariant }[] | null {
  if (officeFanBuilding(b, floor)) {
    // alle Einheiten in einem Abschnitt: die Trennwand gehört beiden Seiten, Ziehen verschiebt beide Räume (Browserprüfung 16.12.2026:
    // je Einheit ein Abschnitt ließ beim Verschieben eine Lücke im Nachbarn)
    const v = officeVariant(mergedFan(officeFanLayoutsOf(b)), 0, b.id);
    return v ? [{ blockIndex: officeBlockIndex(0, floor, floor === 0), variant: v }] : null;
  }
  if (volumeBuilding(b)) {
    const lays = volumeLayoutsOf(b, floor);
    const vs = [...lays].flatMap(([bi, lay]) => { const v = officeVariant(lay, bi, b.id); return v ? [{ blockIndex: officeBlockIndex(bi, floor, true), variant: v }] : []; });
    return vs.length ? vs : null;
  }
  const md = b.detailing.type === 'detailed' ? (b.detailing.meshDatas as unknown as object[] | undefined) : undefined;
  if (!md?.length) return null;
  // Raumprogramm (N6): dessen Grundrisse, wo es dieses Geschoss belegt
  const prog = plan?.layouts.get(b.id)?.get(floor);
  if (prog?.size) {
    let pp = progCache.get(plan!);
    if (!pp) progCache.set(plan!, (pp = new Map()));
    const k = `${b.id}:${floor}`;
    if (!pp.has(k)) {
      const vs = [...prog].flatMap(([bi, lay]) => { const v = officeVariant(lay, bi, b.id); return v ? [{ blockIndex: officeBlockIndex(bi, floor, true), variant: v }] : []; });
      pp.set(k, vs.length ? vs : null);
    }
    return pp.get(k)!;
  }
  // Ausbau Zellen/Open Space (Blockrand-Referenz Dok. 121): gleiche Struktur, andere Belegung
  const fit = officeFitOutOf(b);
  // Staffelgeschoss/Rücksprung (Geschossstapel): Umriss je Abschnitt; die Meshes tragen den Regelgrundriss
  const changed = stackChangedBlocks(b, floor);
  const outline = changed.size ? new Map([...changed].map(([bi, r]) => [bi, r.map(([x, y]) => ({ x, y }))])) : undefined;
  const pairs = lodgingMixOf(b), group = lodgingGroupOf(b);
  const adj = lodgingAdjacent(b, floor, objects);
  const key = `${floor}:${fit ? JSON.stringify(fit) : ''}:${outline ? JSON.stringify([...changed]) : ''}:${pairs}:${group}:${adjKey(adj)}`;
  let per = cache.get(md);
  if (!per) cache.set(md, (per = new Map()));
  if (per.has(key)) return per.get(key)!;
  let out: { blockIndex: number; variant: FpVariant }[] | null = null;
  try {
    let lays = officeBlockLayouts(md as never, floor, fit, outline);
    if (!lays.size) lays = lodgingLayouts(md, floor, outline, pairs, adj, group);
    if (!lays.size) lays = houseLayouts(b, md, floor);
    const vs = [...lays].flatMap(([bi, lay]) => { const v = officeVariant(lay, bi, b.id); return v ? [{ blockIndex: officeBlockIndex(bi, floor, floor === 0 || !!outline?.has(bi)), variant: withRouteFindings(v, md as never, bi) }] : []; });
    out = vs.length ? vs : null;
  } catch {
    out = null;
  }
  per.set(key, out);
  return out;
}
/** Büro-Punkthaus (officeFan.ts): Büroeinheiten der Fächerteilung, gemerkt je Teilung */
const fanCache = new WeakMap<object, Map<number, OfficeLayout>>();
function officeFanLayoutsOf(b: BuildingObject): Map<number, OfficeLayout> {
  const fan = pinwheelFan(b);
  if (!fan) return new Map();
  let m = fanCache.get(fan);
  if (!m) {
    try { m = officeFanLayouts(fan as never); } catch { m = new Map(); }
    fanCache.set(fan, m);
  }
  return m;
}
/** Einheiten des Punkthauses als eine Raumaufteilung; die unsichtbaren Gegenwände der Trennwände entfallen (die Wand zeichnet die andere Einheit) */
function mergedFan(m: Map<number, OfficeLayout>): OfficeLayout {
  const all = [...m.values()];
  return {
    rooms: all.flatMap((L) => L.rooms), walls: all.flatMap((L) => L.walls.filter((w) => w.kind !== 'virtuell')), doors: all.flatMap((L) => L.doors),
    windows: all.flatMap((L) => L.windows), furniture: all.flatMap((L) => L.furniture), findings: all.flatMap((L) => L.findings),
    workplaces: all.reduce((t, L) => t + L.workplaces, 0),
  } as OfficeLayout;
}
/** Parkhaus, Technik, Halle (volumeRooms.ts): ein Plan je Geschoss aus dem Umriss, gemerkt je Umriss und Nutzung */
const volumeCache = new Map<string, OfficeLayout | null>();
function volumeLayoutsOf(b: BuildingObject, floor: number): Map<number, OfficeLayout> {
  if (b.footprint.type !== 'polygon' || b.detailing.type !== 'basic') return new Map();
  const fl = b.detailing.floors;
  const kind = fl[floor]?.functionId as VolumeKind | undefined;
  if (!kind) return new Map();
  const key = `${JSON.stringify(b.footprint.polygon)}:${kind}:${floor}:${fl.length}`;
  // Parkdecks (Garagenlöser, Sekunden) im Hintergrund; die Ableitung hängt am Eintreffen (volumeTick)
  if (kind === 'parking' && !volumeCache.has(key)) {
    volumeTick();
    const r = volumeJob({ key, poly: b.footprint.polygon, kind, floor, floors: fl.length });
    if (r === undefined) return new Map();
    if (r !== 'local') { volumeCache.set(key, r); }
  }
  if (!volumeCache.has(key)) {
    if (volumeCache.size > 200) volumeCache.delete(volumeCache.keys().next().value!);
    let lay: OfficeLayout | null = null;
    try { lay = volumeLayout(b.footprint.polygon, kind, floor, fl.length); } catch { lay = null; }
    volumeCache.set(key, lay);
  }
  const lay = volumeCache.get(key);
  return lay ? new Map([[0, lay]]) : new Map();
}
/** Kennzahl eines Nichtwohnhauses je Geschoss für die Häuserliste (Prüfung 15.12.2026: dort stand „0 WE“): Häuser, Zimmer oder Arbeitsplätze und Nutzfläche */
const figuresCache = new WeakMap<object, Map<number, { n: number; kind: 'houses' | 'rooms' | 'workplaces'; nia: number } | null>>();
export function planFloorFigures(b: BuildingObject, floor: number): { n: number; kind: 'houses' | 'rooms' | 'workplaces' | 'spaces' | 'areas'; nia: number } | null {
  if (officeFanBuilding(b, floor)) {
    const all = [...officeFanLayoutsOf(b).values()];
    return { n: all.reduce((t, L) => t + L.workplaces, 0), kind: 'workplaces', nia: Math.round(all.flatMap((L) => L.rooms).reduce((t, r) => t + r.area, 0)) };
  }
  if (volumeBuilding(b)) {
    const lay = volumeLayoutsOf(b, floor).get(0);
    if (!lay) return { n: 0, kind: 'areas', nia: 0 };
    const spaces = lay.furniture.filter((m) => m.type === 'stellplatz').length;
    return { n: spaces || lay.rooms.length, kind: spaces ? 'spaces' : 'areas', nia: Math.round(lay.rooms.filter((r) => r.raumart !== 'LANDING' && r.raumart !== 'RAMPE').reduce((t, r) => t + r.area, 0)) };
  }
  const md = b.detailing.type === 'detailed' ? (b.detailing.meshDatas as unknown as object[] | undefined) : undefined;
  if (!md?.length) return null;
  let per = figuresCache.get(md);
  if (!per) figuresCache.set(md, (per = new Map()));
  if (per.has(floor)) return per.get(floor)!;
  let out: { n: number; kind: 'houses' | 'rooms' | 'workplaces'; nia: number } | null = null;
  try {
    const area = (r: readonly V[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;
    let lays = officeBlockLayouts(md as never, floor, officeFitOutOf(b));
    let kind: 'houses' | 'rooms' | 'workplaces' = 'workplaces';
    if (!lays.size) { lays = lodgingLayouts(md, floor, undefined, lodgingMixOf(b), [], lodgingGroupOf(b)); kind = 'rooms'; }
    if (!lays.size) { lays = houseLayouts(b, md, floor); kind = 'houses'; }
    if (lays.size) {
      const all = [...lays.values()];
      const rooms = all.flatMap((L) => L.rooms);
      const n = kind === 'workplaces' ? all.reduce((t, L) => t + L.workplaces, 0) : kind === 'rooms' ? rooms.filter((r) => r.kind === 'guest' || r.kind === 'student').length : new Set(rooms.map((r) => r.unit)).size;
      out = { n, kind, nia: Math.round(rooms.filter((r) => r.kind !== 'corridor').reduce((t, r) => t + area(r.ring), 0)) };
    }
  } catch {
    out = null;
  }
  per.set(floor, out);
  return out;
}
/** Reihen-/Einfamilienhaus (Nutzung 'house', unabhängige Prüfung 15.12.2026): Hausgrundrisse je Abschnitt dieser Nutzung */
function houseLayouts(b: BuildingObject, md: object[], floor: number): Map<number, OfficeLayout> {
  const blocks = (b.detailing.type === 'detailed' ? b.detailing.blocks ?? [] : []).flatMap((bl, bi) => ((bl as { floorFunctionIds?: string[] }).floorFunctionIds?.[floor] === 'house' ? [bi] : []));
  return blocks.length ? houseBlockLayouts(md as never, floor, blocks) : new Map();
}
/** Zimmermix Hotel/Wohnheim (`properties.lodgingMix`, 16.12.2026): Anteil der Zimmer, die paarweise Suiten bzw. Zweier-Apartments werden */
export const lodgingMixOf = (b: BuildingObject): number => {
  const v = (b.properties as { lodgingMix?: unknown }).lodgingMix;
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(0.6, v)) : 0;
};
/** Wohnheim als Flurgemeinschaft (`properties.lodgingGroup`, 15.12.2026): Zimmer je Gruppenküche (3–12), 0 = Apartments mit Pantry */
export const lodgingGroupOf = (b: BuildingObject): number => {
  const v = (b.properties as { lodgingGroup?: unknown }).lodgingGroup;
  return typeof v === 'number' && Number.isFinite(v) && v >= 3 ? Math.min(12, Math.round(v)) : 0;
};
/** Zimmergrundrisse mit Zimmermix (der vierte Parameter fehlt in älteren Engine-Ständen – dann ohne Mix) */
const lodgingLayouts = (md: object[], floor: number, outline: ReadonlyMap<number, readonly V[]> | undefined, pairs: number, adj: readonly { quad: V[]; draw: boolean }[] = [], group = 0): Map<number, OfficeLayout> =>
  (lodgingBlockLayouts as unknown as (m: never, f: number, o?: ReadonlyMap<number, readonly V[]>, mix?: { pairs?: number; group?: number }, a?: readonly { quad: V[]; draw: boolean }[]) => Map<number, OfficeLayout>)(md as never, floor, outline, pairs || group ? { ...(pairs ? { pairs } : {}), ...(group ? { group } : {}) } : undefined, adj.length ? adj : undefined);
/** Zimmergrundrisse eines Hotel-/Wohnheimhauses über alle Geschosse (Raumprogramm Beherbergung, 16.12.2026); leer ohne Zimmermodule */
export function lodgingFloorLayouts(b: BuildingObject, objects?: readonly unknown[]): { floor: number; block: number; layout: OfficeLayout }[] {
  const md = b.detailing.type === 'detailed' ? (b.detailing.meshDatas as unknown as { properties: { floorIndex?: number } }[] | undefined) : undefined;
  if (!md?.length) return [];
  const pairs = lodgingMixOf(b), group = lodgingGroupOf(b);
  const floors = [...new Set(md.map((m) => m.properties.floorIndex).filter((f): f is number => typeof f === 'number' && f >= 0))].sort((a, c) => a - c);
  const out: { floor: number; block: number; layout: OfficeLayout }[] = [];
  for (const floor of floors) {
    const changed = stackChangedBlocks(b, floor);
    const outline = changed.size ? new Map([...changed].map(([bi, r]) => [bi, r.map(([x, y]) => ({ x, y }))])) : undefined;
    for (const [block, layout] of lodgingLayouts(md, floor, outline, pairs, lodgingAdjacent(b, floor, objects), group)) out.push({ floor, block, layout });
  }
  return out;
}
/** Ausbau der Bürogeschosse (`properties.officeFitOut`): je Mieteinheit oder `*` für alle Zellenbüros bzw. Open Space */
export const officeFitOutOf = (b: BuildingObject): OfficeFitOut | undefined => {
  const v = b.properties.officeFitOut;
  return v && typeof v === 'object' ? (v as OfficeFitOut) : undefined;
};
/** Arbeitsplätze eines Bürogeschosses (Summe der Varianten) */
export const officeWorkplaces = (vs: readonly { variant: FpVariant }[]): number => vs.reduce((s, v) => s + v.variant.units.reduce((t, u) => t + u.persons, 0), 0);

/**
 * Prüfung der Büro- bzw. Beherbergungsgrundrisse eines Hauses über alle Geschosse (Dok. 121, 16.12.2026; wie die Befunde der
 * Wohngrundrisse): Arbeitsplätze bzw. Zimmer und je Befundart die Zahl (ASR A1.2 Grundfläche, A1.2 Bewegungsfläche, A3.4
 * Sichtverbindung, Zugang, Einheit ohne Treppenhaus). null ohne Zonenplan/Zimmermodule.
 */
export interface PlanCheckSummary { workplaces: number; rooms: number; floors: number; findings: Partial<Record<OfficeLayout['findings'][number]['kind'], number>> }
const checkCache = new WeakMap<object, Map<string, PlanCheckSummary | null>>();
export function planCheckSummary(b: BuildingObject): PlanCheckSummary | null {
  const md = b.detailing.type === 'detailed' ? (b.detailing.meshDatas as unknown as { properties: { floorIndex?: number } }[] | undefined) : undefined;
  if (!md?.length) return null;
  const fit = officeFitOutOf(b);
  const stack = JSON.stringify((b.properties as { stack?: unknown }).stack ?? null);
  const pairs = lodgingMixOf(b);
  const key = `${fit ? JSON.stringify(fit) : ''}:${stack}:${pairs}`;
  let per = checkCache.get(md);
  if (!per) checkCache.set(md, (per = new Map()));
  if (per.has(key)) return per.get(key)!;
  const floors = [...new Set(md.map((m) => m.properties.floorIndex).filter((f): f is number => typeof f === 'number' && f >= 0))].sort((a, c) => a - c);
  const out: PlanCheckSummary = { workplaces: 0, rooms: 0, floors: 0, findings: {} };
  try {
    for (const floor of floors) {
      const changed = stackChangedBlocks(b, floor);
      const outline = changed.size ? new Map([...changed].map(([bi, r]) => [bi, r.map(([x, y]) => ({ x, y }))])) : undefined;
      let lays = officeBlockLayouts(md as never, floor, fit, outline);
      if (!lays.size) lays = lodgingLayouts(md, floor, outline, pairs);
      if (!lays.size) continue;
      out.floors++;
      for (const L of lays.values()) {
        out.workplaces += L.workplaces;
        out.rooms += L.rooms.filter((r) => r.kind === 'guest' || r.kind === 'student').length;
        for (const f of L.findings) out.findings[f.kind] = (out.findings[f.kind] ?? 0) + 1;
      }
    }
  } catch {
    per.set(key, null);
    return null;
  }
  const res = out.floors ? out : null;
  per.set(key, res);
  return res;
}

/** Variante des ganzen Hauses (Parität Wohnen: gerankte Varianten): Ausbau (Büro) bzw. Zimmermix (Beherbergung) mit Kennzahlen */
export interface PlanVariantRank {
  /** Büro: 'auto' | 'cells' | 'open'; Beherbergung: Zimmermix 0 / 0,2 / 0,4 */
  value: string | number;
  workplaces: number;
  rooms: number;
  hard: number;
  findings: number;
  rank: number;
}
const HARD_KINDS = new Set(['noAccess', 'unitNoCore']);
/**
 * Varianten eines Büro- bzw. Hotel-/Wohnheimhauses gerankt (16.12.2026, wie die Wohnvarianten): zuerst ohne harte Befunde (Zugang,
 * Treppenraum), dann wenige Befunde (ASR A1.2/A3.4), dann viele Arbeitsplätze bzw. Zimmer. null ohne Grundrisse.
 */
/** Eigenschaften des Hauses mit einer Variante (Ausbau bzw. Zimmermix), wahlweise nur für einen Flügel */
function withVariant(b: BuildingObject, v: string | number, office: boolean, wing?: string): BuildingObject {
  const props = { ...(b.properties as Record<string, unknown>) };
  if (office && wing) {
    const fit: Record<string, string> = { ...(officeFitOutOf(b) ?? {}) };
    if (v === 'auto') delete fit[`w:${wing}`];
    else fit[`w:${wing}`] = v as string;
    delete props.officeFitOut;
    if (Object.keys(fit).length) props.officeFitOut = fit;
  } else if (office) {
    delete props.officeFitOut;
    if (v !== 'auto') props.officeFitOut = { '*': v };
  } else if (v === 'group') {
    // Flurgemeinschaft: Einzelzimmer, je 6 Zimmer eine Gruppenküche
    delete props.lodgingMix;
    props.lodgingGroup = 6;
  } else {
    delete props.lodgingMix;
    delete props.lodgingGroup;
    if (v) props.lodgingMix = v;
  }
  return { ...b, properties: props } as BuildingObject;
}

/**
 * Schematischer Grundriss einer Variante (Baukörper-Panel, Parität zu den Teilungsvorschlägen der Wohnungen, 15.12.2026): Räume und
 * Kerne eines Regelgeschosses (erstes Obergeschoss, sonst Erdgeschoss) in Gebäudekoordinaten, Raumart als Code für die Raumfarben.
 */
export interface PlanSketch { rooms: { ring: Pt[]; code: string }[]; cores: Pt[][]; bbox: [number, number, number, number]; /** Arbeitsplätze bzw. Zimmer im gezeigten Geschoss */ workplaces: number; units: number }
const sketchCache = new WeakMap<object, Map<string, PlanSketch | null>>();
export function planVariantSketch(b: BuildingObject, v: string | number): PlanSketch | null {
  const md = b.detailing.type === 'detailed' ? (b.detailing.meshDatas as unknown as { properties: { floorIndex?: number } }[] | undefined) : undefined;
  if (!md?.length) return null;
  const office = typeof v === 'string' && v !== 'group';
  const key = `${v}:${JSON.stringify((b.properties as { stack?: unknown }).stack ?? null)}`;
  let per = sketchCache.get(md);
  if (!per) sketchCache.set(md, (per = new Map()));
  if (per.has(key)) return per.get(key)!;
  const vb = withVariant(b, v, office);
  const floors = [...new Set(md.map((m) => m.properties.floorIndex).filter((f): f is number => typeof f === 'number' && f >= 0))].sort((a, c) => a - c);
  let res: PlanSketch | null = null;
  try {
    for (const floor of [...floors.filter((f) => f === 1), ...floors.filter((f) => f !== 1)]) {
      const lays = office ? officeBlockLayouts(md as never, floor, officeFitOutOf(vb)) : lodgingLayouts(md, floor, undefined, lodgingMixOf(vb), [], lodgingGroupOf(vb));
      if (!lays.size) continue;
      const rooms: PlanSketch['rooms'] = [];
      const cores: Pt[][] = [];
      for (const L of lays.values()) {
        for (const r of L.rooms) rooms.push({ ring: r.ring.map((p) => [p.x, p.y] as Pt), code: (r as { openFlow?: boolean }).openFlow ? 'BUERO' : OFFICE_ROOM_TYPE[r.kind] ?? 'NEBENRAUM' });
        for (const c of L.coreFits ?? []) {
          const base = c.items.find((i) => i.kind === 'basis');
          for (const it of base ? [base] : c.items) if (it.ring.length > 2) cores.push(it.ring.map((p) => [p.x, p.y] as Pt));
        }
      }
      const xs = [...rooms.flatMap((r) => r.ring), ...cores.flat()].map((p) => p[0]);
      const ys = [...rooms.flatMap((r) => r.ring), ...cores.flat()].map((p) => p[1]);
      if (!xs.length) continue;
      const all = [...lays.values()];
      res = { rooms, cores, bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], workplaces: all.reduce((t, L) => t + L.workplaces, 0), units: all.reduce((t, L) => t + L.rooms.filter((r) => r.kind === 'guest' || r.kind === 'student').length, 0) };
      break;
    }
  } catch {
    res = null;
  }
  per.set(key, res);
  return res;
}

export function planVariantRanking(b: BuildingObject, wing?: string): PlanVariantRank[] | null {
  const base = planCheckSummary(b);
  if (!base) return null;
  const office = base.workplaces > 0;
  const cur = lodgingMixOf(b);
  // Beherbergung: feste Stufen und der aktuelle Mix (z. B. aus dem Raumprogramm)
  const values: (string | number)[] = office ? ['auto', 'cells', 'open'] : [...new Set([0, cur, 0.2, 0.4])].sort((x, y) => x - y);
  // Wohnheim: Flurgemeinschaft als weitere Variante
  if (!office && b.detailing.type === 'detailed' && ((b.detailing.blocks ?? []) as { floorFunctionIds?: string[] }[]).some((bl) => bl.floorFunctionIds?.includes('student'))) values.push('group');
  const out: Omit<PlanVariantRank, 'rank'>[] = [];
  for (const v of values) {
    const s = planCheckSummary(withVariant(b, v, office, wing));
    if (!s) continue;
    const all = Object.entries(s.findings);
    out.push({ value: v, workplaces: s.workplaces, rooms: s.rooms, hard: all.filter(([k]) => HARD_KINDS.has(k)).reduce((t, [, n]) => t + (n ?? 0), 0), findings: all.reduce((t, [, n]) => t + (n ?? 0), 0) });
  }
  const sorted = [...out].sort((a, c) => a.hard - c.hard || a.findings - c.findings || (office ? c.workplaces - a.workplaces : c.rooms - a.rooms));
  return out.map((x) => ({ ...x, rank: sorted.indexOf(x) + 1 }));
}

