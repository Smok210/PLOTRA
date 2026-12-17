/**
 * Raumprogramm → Grundriss (Dok. 121 §8.4, Stufe N6): die Räume des Programms werden in die Zonen des Zonenplans (N2, Büro und
 * Gemeinbedarf) gelegt – Breiten auf dem Ausbauraster (halbe Achsen, wo die ganze Achse die Fläche um mehr als 5 % verfehlt),
 * Räume mit Tageslicht an der Fassade, die übrigen in die Mittelzone; kleine Räume teilen sich eine Achsgruppe in der Tiefe.
 * Wände, Türen, Fenster und Möbel macht der Büro-Grundriss (officeRooms.ts, N3) aus den vorgegebenen Zellen.
 *
 * Soll-Ist je Raum: Fläche (lichte Fläche aus Ring und Wandstärken) ±10 %, Tageslicht, „muss“-Kanten (gleiches Geschoss und Haus,
 * höchstens NEAR m voneinander – Tür an Tür oder gegenüber am Flur), „nicht“-Kanten (keine gemeinsame Wand).
 */
import { roomTypeOf, type Program, type ProgramRoom } from './program.js';
import { linearOrder } from './zoning.js';
import {
  INNER_WALL,
  OFFICE_GRID,
  OUTER_WALL,
  officeFloorLayout,
  officeZoneFrames,
  officeZonesOf,
  isHochhausMeshes,
  pointInRing,
  type OfficeLayout,
  type OfficeNeighbour,
  type OfficeRoomKind,
  type OfficeZoneFrame,
  type PlannedCell,
  type V,
} from './officeRooms.js';

/** Abstand (m), bis zu dem eine „muss“-Kante als erfüllt gilt (Tür an Tür oder gegenüber am Flur) */
export const PROGRAM_NEAR = 5;
/** Flächentoleranz je Raum */
export const PROGRAM_AREA_TOL = 0.1;

interface MeshLike { properties: { type: string; unitTypeName?: string; floorIndex: number; unitIndex?: number; blockIndex: number; officeForm?: string; useId?: string }; mesh: { positions: number[] } }

export interface ProgramBuildingIn {
  id: string;
  meshDatas: readonly MeshLike[];
}

export interface ProgramPlace {
  /** Raum-ID#Nr. (Nr. 1…anzahl) */
  key: string;
  roomId: string;
  nr: number;
  name: string;
  bereich: string;
  raumart?: string;
  soll: number;
  /** lichte Fläche im Plan; null = nicht untergebracht */
  ist: number | null;
  floor: number | null;
  buildingId: string | null;
  block: number | null;
  daylightNeed: boolean;
  daylight: boolean;
  areaOk: boolean;
  edgesOk: boolean;
  ok: boolean;
}

export interface ProgramEdgeCheck {
  id: string;
  a: string;
  b: string;
  staerke: 'muss' | 'soll' | 'nicht';
  ok: boolean;
  /** kleinster Abstand der Räume (m); null = nicht beide untergebracht oder verschiedene Geschosse/Häuser */
  distance: number | null;
}

export interface ProgramPlanResult {
  places: ProgramPlace[];
  edges: ProgramEdgeCheck[];
  /** Anteil der Räume, die Fläche, Tageslicht und ihre muss-Kanten erfüllen */
  share: number;
  areaShare: number;
  daylightShare: number;
  /** Anteil erfüllter muss-Kanten (1, wenn es keine gibt) */
  edgeShare: number;
  unplaced: string[];
  /** davon größer als jede Zone des Zonenplans (Saal braucht tieferen Baukörper oder eine Halle) */
  tooBig: string[];
  /** Grundrisse: Gebäude → Geschoss → Abschnitt */
  layouts: Map<string, Map<number, Map<number, OfficeLayout>>>;
}

// ── kleine Geometrie ──
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const len = (a: V) => Math.hypot(a.x, a.y);
const ringArea = (r: readonly V[]) => {
  let s = 0;
  for (let i = 0; i < r.length; i++) s += r[i]!.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * r[i]!.y;
  return Math.abs(s / 2);
};
const segDist = (p: V, a: V, b: V) => {
  const e = sub(b, a), L2 = dot(e, e);
  const t = L2 < 1e-12 ? 0 : Math.max(0, Math.min(1, dot(sub(p, a), e) / L2));
  return len(sub(p, { x: a.x + e.x * t, y: a.y + e.y * t }));
};
/** kleinster Abstand zweier Ringe (0 bei gemeinsamer Kante) */
export function ringDistance(A: readonly V[], B: readonly V[]): number {
  let d = Infinity;
  for (const p of A) for (let j = 0; j < B.length; j++) d = Math.min(d, segDist(p, B[j]!, B[(j + 1) % B.length]!));
  for (const p of B) for (let j = 0; j < A.length; j++) d = Math.min(d, segDist(p, A[j]!, A[(j + 1) % A.length]!));
  return d;
}
/** gemeinsame Kantenlänge zweier Ringe (gleiche Linie, Abstand < 0,15 m) */
function sharedLength(A: readonly V[], B: readonly V[]): number {
  let best = 0;
  for (let i = 0; i < A.length; i++) {
    const a0 = A[i]!, a1 = A[(i + 1) % A.length]!;
    const e = sub(a1, a0), L = len(e);
    if (L < 1e-6) continue;
    const d = { x: e.x / L, y: e.y / L };
    for (let j = 0; j < B.length; j++) {
      const b0 = B[j]!, b1 = B[(j + 1) % B.length]!;
      const c0 = d.x * (b0.y - a0.y) - d.y * (b0.x - a0.x), c1 = d.x * (b1.y - a0.y) - d.y * (b1.x - a0.x);
      if (Math.abs(c0) > 0.15 || Math.abs(c1) > 0.15) continue;
      const t0 = dot(sub(b0, a0), d), t1 = dot(sub(b1, a0), d);
      best = Math.max(best, Math.min(L, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1)));
    }
  }
  return best;
}

/** lichte Fläche eines Raums: Achsring minus halbe Wandstärken der Wände auf seinen Kanten */
export function clearArea(ring: readonly V[], walls: OfficeLayout['walls'], siblings: readonly (readonly V[])[] = []): number {
  let a = ringArea(ring);
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    const L = len(sub(q, p));
    if (L < 1e-6) continue;
    const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    // Kante zu einem anderen Teil desselben Raums: keine Wand
    if (siblings.some((sb) => sb.some((s0, k) => segDist(m, s0, sb[(k + 1) % sb.length]!) < 0.05))) continue;
    const w = walls.find((x) => segDist(m, x.a, x.b) < 0.05);
    a -= (L * (w ? w.t : INNER_WALL)) / 2;
  }
  return a;
}

// ── Raumarten → Zelle ──
function cellKind(raumart: string | undefined): { kind: OfficeRoomKind; furnish: PlannedCell['furnish'] } {
  switch (raumart) {
    case 'BUERO':
      return { kind: 'program', furnish: 'desks' };
    case 'BESPRECHUNG':
    case 'PERSONAL':
      return { kind: 'program', furnish: 'meeting' };
    case 'SPEISEN':
      return { kind: 'program', furnish: 'dining' };
    case 'LAGER':
    case 'ARCHIV':
      return { kind: 'program', furnish: 'storage' };
    case 'COPY':
      return { kind: 'program', furnish: 'copy' };
    case 'FOYER':
      return { kind: 'program', furnish: 'foyer' };
    case 'TEEKUECHE':
    case 'KUECHE':
      return { kind: 'program', furnish: 'kitchen' };
    case 'SANITAER':
      return { kind: 'program', furnish: 'wc' };
    default:
      return { kind: 'program', furnish: 'none' };
  }
}

const needsDaylight = (r: ProgramRoom) => r.tageslicht ?? roomTypeOf(r.raumart)?.tageslicht ?? false;

interface ZoneState {
  building: string;
  block: number;
  frame: OfficeZoneFrame;
  u: number;
  cells: PlannedCell[];
  /** freie Hälfte einer geteilten Achsgruppe */
  half: { u0: number; u1: number; front: boolean } | null;
  /** belegte Längen (u-Intervalle, volle Tiefe oder Achsgruppe) */
  used: [number, number][];
  /** Knickraum am Eckkern (Dok. 125 §18.9): nur ein dunkler Raum über die ganze Zone */
  knot?: boolean;
}

interface Inst {
  key: string;
  room: ProgramRoom;
  nr: number;
  area: number;
  day: boolean;
}

/** Kantengewicht zweier Räume bzw. Bereiche */
function weights(p: Program, groupOf: (id: string) => string | undefined): (a: string, b: string) => number {
  const w = new Map<string, number>();
  for (const e of p.edges) {
    const a = groupOf(e.a), b = groupOf(e.b);
    if (!a || !b || a === b) continue;
    const k = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    w.set(k, (w.get(k) ?? 0) + (e.staerke === 'muss' ? 3 : e.staerke === 'soll' ? 1 : -3));
  }
  return (a, b) => w.get(a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`) ?? 0;
}

/**
 * Breite und lichte Fläche für eine Zielfläche bei lichter Tiefe `clearD`: ganze Achsen, wenn sie die Fläche auf 5 % treffen, sonst
 * halbe (8 %), sonst Viertelachsen – kleine Räume verfehlen auf ganzen Achsen sonst die ±10 %
 */
function fitWidth(target: number, clearD: number, grid: number, minW: number): { w: number; ist: number } {
  const q = grid / 4;
  let best: { w: number; ist: number; err: number } | null = null;
  const kMin = Math.max(4, Math.ceil(minW / q - 1e-6));
  const kMax = Math.max(kMin, Math.ceil((target / Math.max(0.5, clearD) + INNER_WALL) / q) + 4);
  for (let k = kMin; k <= kMax; k++) {
    const w = k * q;
    const ist = (w - INNER_WALL) * clearD;
    const pen = k % 4 === 0 ? 0 : k % 2 === 0 ? 0.03 : 0.06;
    const err = Math.abs(ist / target - 1) + pen;
    if (!best || err < best.err) best = { w, ist, err };
  }
  return { w: best!.w, ist: best!.ist };
}

/**
 * Legt die Räume des Programms in die Zonenpläne der Gebäude (Geschoss je Raum aus der Stapelung `floorOf`) und prüft Soll-Ist.
 */
export function planProgram(p: Program, buildings: readonly ProgramBuildingIn[], floorOf: Record<string, number>, grid = OFFICE_GRID): ProgramPlanResult {
  // zwei Läufe: der zweite gleicht die Zielflächen um das Verhältnis geschätzte/gemessene lichte Fläche aus (Kern- und Außenwände an
  // den Zonenenden, Wandstärken der Nachbarn)
  const first = planOnce(p, buildings, floorOf, grid, new Map());
  const r1 = evaluate(p, first.layouts, first.unplaced, first.tooBig);
  const corr = new Map<string, number>();
  for (const x of r1.places) {
    const pred = first.predicted.get(x.key);
    if (pred && x.ist) corr.set(x.key, Math.max(0.8, Math.min(1.25, pred / x.ist)));
  }
  const second = planOnce(p, buildings, floorOf, grid, corr);
  const r2 = evaluate(p, second.layouts, second.unplaced, second.tooBig);
  return r2.share >= r1.share ? r2 : r1;
}

function planOnce(p: Program, buildings: readonly ProgramBuildingIn[], floorOf: Record<string, number>, grid: number, corr: ReadonlyMap<string, number>) {
  const predicted = new Map<string, number>();
  const layouts = new Map<string, Map<number, Map<number, OfficeLayout>>>();
  const unplaced: string[] = [];
  const floors = [...new Set(p.rooms.map((r) => floorOf[r.id]).filter((f): f is number => f !== undefined))].sort((a, b) => a - b);
  const bereichOfRoom = new Map(p.rooms.map((r) => [r.id, r.bereich]));
  const RES = { kind: 'reserve' as const, furnish: 'none' as const, name: 'Reserve' };

  const floorCtx = (floor: number) => {
    // Zonen aller Gebäude dieses Geschosses
    const perBuilding: { b: ProgramBuildingIn; blocks: { bi: number; zones: ReturnType<typeof officeZonesOf>; nb: OfficeNeighbour[] }[] }[] = [];
    const states: ZoneState[] = [];
    for (const b of buildings) {
      const blocks = [...new Set(b.meshDatas.filter((m) => m.properties.type === 'room' && m.properties.floorIndex === floor && m.properties.officeForm).map((m) => m.properties.blockIndex))].sort((a, c) => a - c);
      if (!blocks.length) continue;
      // ein Nutzer (das Programm): Mieteinheiten des Zonenplans entfallen, Türen und Säle dürfen über ihre Grenzen
      const per = new Map(
        blocks.map((bi) => {
          const zc = officeZonesOf(b.meshDatas, floor, [bi]);
          return [bi, { zones: zc.zones.map((z) => ({ ...z, unit: bi * 1000 })), cores: zc.cores, columns: zc.columns, sanitary: zc.sanitary, lifts: zc.lifts, annex: zc.annex }] as const;
        }),
      );
      const entry: (typeof perBuilding)[number] = { b, blocks: [] };
      for (const bi of blocks) {
        const own = per.get(bi)!;
        const nb: OfficeNeighbour[] = [];
        for (const [bj, o] of per) {
          if (bj === bi) continue;
          for (const z of o.zones) nb.push({ quad: z.quad, draw: bi < bj });
          for (const c of o.cores) nb.push({ quad: c, draw: false });
        }
        // Aufsatz des Eckkerns (Schacht): Nachbar mit Wand
        for (const [bj, o] of per) for (const a of o.annex) nb.push({ quad: a, draw: bj === bi });
        entry.blocks.push({ bi, zones: own, nb });
        const frames = officeZoneFrames(own.zones, own.cores, nb);
        // Reihenfolge längs des Abschnitts (Projektion auf die Richtung der längsten Zone), Mieteinheiten nacheinander
        const ref = frames.reduce<OfficeZoneFrame | null>((m, f) => (!m || f.L > m.L ? f : m), null);
        if (!ref) continue;
        const o = ref.at(0, 0), ex = sub(ref.at(1, 0), o);
        const pos = (f: OfficeZoneFrame) => dot(sub(f.at(f.L / 2, f.D / 2), o), ex);
        frames.sort((a, c) => a.unit - c.unit || pos(a) - pos(c));
        // Knickraum am Eckkern (Dok. 125 §18.9): eigene Zone für höchstens einen dunklen Raum (Server, Lager), sonst Nebenraum
        const knotQ = own.zones.filter((z) => (z as { knot?: boolean }).knot).map((z) => z.quad);
        for (const frame of frames) states.push({ building: b.id, block: bi, frame, u: 0, cells: [], half: null, used: [], ...(knotQ.some((q) => pointInRing(frame.at(frame.L / 2, frame.D / 2), q)) ? { knot: true } : {}) });
      }
      perBuilding.push(entry);
    }

    // Räume dieses Geschosses in Bereichsreihenfolge (gespeichertes Blocking, sonst nach Kanten); im Bereich bilden muss-Kanten Gruppen,
    // deren Räume reihum folgen (Gruppenraum 1, WC 1, Gruppenraum 2, WC 2 …)
    const rooms = p.rooms.filter((r) => floorOf[r.id] === floor);
    const bereiche = [...new Set(rooms.map((r) => r.bereich))];
    const saved = p.blocking?.[String(floor)]?.order ?? [];
    const order = saved.length ? [...saved.filter((x) => bereiche.includes(x)), ...bereiche.filter((x) => !saved.includes(x))] : linearOrder(bereiche, weights(p, (id) => bereichOfRoom.get(id)));
    const inst: Inst[] = [];
    const mk = (r: ProgramRoom, n: number): Inst => {
      const key = `${r.id}#${n}`;
      return { key, room: r, nr: n, area: r.flaecheM2 * (corr.get(key) ?? 1), day: needsDaylight(r) };
    };
    for (const be of order) {
      const ids = rooms.filter((r) => r.bereich === be).map((r) => r.id);
      const ro = linearOrder(ids, weights(p, (id) => (ids.includes(id) ? id : undefined)));
      const root = new Map(ro.map((id) => [id, id]));
      const find = (x: string): string => (root.get(x) === x ? x : find(root.get(x)!));
      for (const e of p.edges) if (e.staerke === 'muss' && root.has(e.a) && root.has(e.b)) root.set(find(e.a), find(e.b));
      const done = new Set<string>();
      for (const id of ro) {
        const g = find(id);
        if (done.has(g)) continue;
        done.add(g);
        const members = ro.filter((x) => find(x) === g).map((x) => p.rooms.find((r) => r.id === x)!);
        const max = Math.max(...members.map((r) => Math.round(r.anzahl)));
        for (let n = 1; n <= max; n++) for (const r of members) if (n <= Math.round(r.anzahl)) inst.push(mk(r, n));
      }
    }

    const work = states.filter((z) => z.frame.kind !== 'Corridor' && !z.knot);
    const knotZones = states.filter((z) => z.knot);
    /** dunkler Raum, dessen Fläche den ganzen Knickraum trifft */
    const tryKnot = (it: Inst): boolean => {
      if (it.day) return false;
      for (const z of knotZones) {
        const f = z.frame, clearD = f.D - INNER_WALL;
        // ganz (ein Raum) oder halbiert quer zur Flurseite (zwei Räume, beide am Flur)
        const opts: [number, number][] = z.cells.length ? (z.u < f.L - 1e-6 ? [[z.u, f.L]] : []) : [[0, f.L], [0, f.L / 2]];
        for (const [u0, u1] of opts) {
          const ist = (u1 - u0 - INNER_WALL) * clearD;
          if (Math.abs(ist / it.area - 1) > PROGRAM_AREA_TOL) continue;
          z.cells.push({ ...cellBase(it), u0, u1, v0: 0, v1: f.D });
          z.used.push([u0, u1]);
          z.u = u1;
          placedAt.set(it.key, { z, centre: f.at((u0 + u1) / 2, f.D / 2) });
          predicted.set(it.key, ist);
          return true;
        }
      }
      return false;
    };
    const dayZones = work.filter((z) => z.frame.onFacade && z.frame.kind === 'Work');
    const innerZones = work.filter((z) => !dayZones.includes(z));
    const ptr = new Map<ZoneState[], number>([[dayZones, 0], [innerZones, 0]]);
    const free = (z: ZoneState, u0: number, u1: number) => u0 >= -1e-6 && u1 <= z.frame.L + 1e-6 && !z.used.some(([a, b]) => u0 < b - 1e-6 && u1 > a + 1e-6);
    /** erste freie Lage ab dem Füllzeiger */
    const slot = (z: ZoneState, w: number): number | null => {
      let u = z.u;
      for (let guard = 0; guard < 50; guard++) {
        if (u + w > z.frame.L + 1e-6) return null;
        const hit = z.used.find(([a, b]) => u < b - 1e-6 && u + w > a + 1e-6);
        if (!hit) return u;
        u = hit[1];
      }
      return null;
    };
    /** zusammenhängende freie Länge am Füllzeiger */
    const freeRun = (z: ZoneState): { u: number; len: number } | null => {
      let u = z.u;
      for (let guard = 0; guard < 50; guard++) {
        const hit = z.used.find(([a, b]) => u >= a - 1e-6 && u < b - 1e-6);
        if (!hit) break;
        u = hit[1];
      }
      if (u >= z.frame.L - 1e-6) return null;
      const next = Math.min(z.frame.L, ...z.used.filter(([a]) => a > u + 1e-6).map(([a]) => a));
      return { u, len: next - u };
    };
    const target = new Map<string, { z: ZoneState; area: number; clearD: number }>();
    const placedAt = new Map<string, { z: ZoneState; centre: V }>();
    const take = (z: ZoneState, c: PlannedCell, full: boolean) => {
      z.cells.push(c);
      if (full) z.used.push([c.u0, c.u1]);
    };

    const cellBase = (it: Inst) => {
      const { kind, furnish } = cellKind(it.room.raumart);
      return { kind, furnish, ref: it.key, name: it.room.name, ...(it.room.raumart ? { raumart: it.room.raumart } : {}) };
    };
    /** versucht eine Zone; true wenn untergebracht */
    const tryZone = (z: ZoneState, it: Inst): boolean => {
      const f = z.frame;
      const front = f.onFacade ? OUTER_WALL / 2 : INNER_WALL / 2;
      const clearD = f.D - front - INNER_WALL / 2;
      const base = cellBase(it);
      const full = fitWidth(it.area, clearD, grid, 1.35);
      const errFull = Math.abs(full.ist / it.area - 1);
      // kleine Räume: halbe Tiefe, wenn die volle Tiefe die Fläche verfehlt oder schmaler als 1,8 m würde
      if ((full.w < 1.8 || errFull > PROGRAM_AREA_TOL) && f.D >= 4.2) {
        const hD = f.D / 2;
        const clearFront = hD - front - INNER_WALL / 2, clearBack = hD - INNER_WALL;
        // freie Hälfte einer vorhandenen Achsgruppe
        if (z.half && (!it.day || (z.half.front && f.onFacade))) {
          const cd = z.half.front ? clearFront : clearBack;
          const ist = (z.half.u1 - z.half.u0 - INNER_WALL) * cd;
          if (Math.abs(ist / it.area - 1) <= PROGRAM_AREA_TOL) {
            z.cells.push({ ...base, u0: z.half.u0, u1: z.half.u1, v0: z.half.front ? 0 : hD, v1: z.half.front ? hD : f.D });
            placedAt.set(it.key, { z, centre: f.at((z.half.u0 + z.half.u1) / 2, z.half.front ? hD / 2 : hD * 1.5) });
            predicted.set(it.key, ist);
            z.half = null;
            return true;
          }
        }
        const useFront = it.day && f.onFacade;
        const h = fitWidth(it.area, useFront ? clearFront : clearBack, grid, 1.35);
        const u = slot(z, h.w);
        if (Math.abs(h.ist / it.area - 1) < errFull && u !== null) {
          if (z.half) z.cells.push({ ...RES, u0: z.half.u0, u1: z.half.u1, v0: z.half.front ? 0 : hD, v1: z.half.front ? hD : f.D });
          z.cells.push({ ...base, u0: u, u1: u + h.w, v0: useFront ? 0 : hD, v1: useFront ? hD : f.D });
          z.used.push([u, u + h.w]);
          z.half = { u0: u, u1: u + h.w, front: !useFront };
          placedAt.set(it.key, { z, centre: f.at(u + h.w / 2, useFront ? hD / 2 : hD * 1.5) });
          predicted.set(it.key, h.ist);
          z.u = u + h.w;
          return true;
        }
      }
      // volle Tiefe nur, wenn sie die Fläche trifft (kleine Räume sonst in eine andere Zone)
      if (errFull > PROGRAM_AREA_TOL && !(f.D < 4.2 && full.ist < it.area)) return false;
      // nie ein Schlauch unter 1,8 m über die volle Tiefe (Müllraum 1,5 × 5,7 m ohne Platz für ein Regal): dann eine andere Zone
      if (full.w < 1.8 && f.D >= 4.2) return false;
      let u = slot(z, full.w);
      let w = full.w, ist = full.ist;
      if (u === null) {
        // Rest der Zone: Raum innerhalb der Toleranz schmaler (bis 92 % der Fläche), damit keine Restlänge verloren geht
        const run = freeRun(z);
        const wMin = (it.area * 0.92) / clearD + INNER_WALL;
        if (!run || run.len < wMin || run.len >= full.w) return false;
        u = run.u;
        w = run.len;
        ist = (w - INNER_WALL) * clearD;
      }
      take(z, { ...base, u0: u, u1: u + w, v0: 0, v1: f.D }, true);
      target.set(it.key, { z, area: it.area, clearD });
      placedAt.set(it.key, { z, centre: f.at(u + w / 2, f.D / 2) });
      predicted.set(it.key, ist);
      z.u = u + w;
      return true;
    };
    const tryTrack = (track: ZoneState[], it: Inst): boolean => {
      let k = ptr.get(track) ?? 0;
      // Zone am Zeiger, deren Rest für keinen Raum mehr reicht, abschließen
      while (k < track.length && slot(track[k]!, grid) === null) k++;
      ptr.set(track, k);
      for (let j = k; j < track.length; j++) if (tryZone(track[j]!, it)) return true;
      return false;
    };

    // Saal über die Gebäudetiefe: Arbeitszone + Flur + gegenüberliegende Arbeitszone auf derselben Länge, bevorzugt am Flurende
    const local = (z: ZoneState, pt: V) => {
      const o = z.frame.at(0, 0), ex = sub(z.frame.at(1, 0), o), n = sub(z.frame.at(0, 1), o);
      return { u: dot(sub(pt, o), ex), v: dot(sub(pt, o), n) };
    };
    const inside = (z: ZoneState, pt: V) => {
      const l = local(z, pt);
      return l.u > -0.05 && l.u < z.frame.L + 0.05 && l.v > -0.05 && l.v < z.frame.D + 0.05;
    };
    const tryHall = (it: Inst): boolean => {
      let best: { score: number; parts: { z: ZoneState; u0: number; u1: number }[]; ist: number } | null = null;
      for (const A of dayZones) {
        if (!A.frame.corridorBack) continue;
        const same = states.filter((z) => z !== A && z.building === A.building && z.block === A.block);
        // gegenüberliegende Fassadenzone auf der Normalen: Gebäudetiefe
        const far = (u: number) => {
          for (let v = A.frame.D + 0.2; v < 45; v += 0.3) {
            const pt = A.frame.at(u, v);
            const z = same.find((x) => inside(x, pt));
            if (!z) return null;
            if (z.frame.onFacade && z.frame.kind === 'Work') return { z, depth: Math.abs(local(z, A.frame.at(u, 0)).v) };
          }
          return null;
        };
        for (const end of [1, 0] as const) {
          // Gebäudetiefe an diesem Ende
          const probe = far(end ? Math.max(0, A.frame.L - 1) : Math.min(A.frame.L, 1));
          if (!probe) continue;
          if (probe.depth - OUTER_WALL < A.frame.D + 1) continue;
          // Länge wachsen lassen, bis die Fläche reicht: der Saal greift über Flur und Gegenseite und darf dort Kerne umgreifen
          // (Kern an der Fassade gegenüber – die Teile links und rechts davon gehören zum Saal)
          let prev: { parts: { z: ZoneState; u0: number; u1: number }[]; est: number } | null = null;
          for (let L = 2.7; L <= A.frame.L + 1e-6; L += grid / 4) {
            const s0 = end ? A.frame.L - L : 0, s1 = end ? A.frame.L : L;
            if (!free(A, s0, s1)) break;
            const hit = new Set<ZoneState>();
            for (let u = s0 + 0.2; u <= s1 - 0.2 + 1e-6; u += 0.4)
              for (let v = A.frame.D + 0.2; v < probe.depth - 0.2; v += 0.3) {
                const z = same.find((x) => inside(x, A.frame.at(u, v)));
                if (z) hit.add(z);
              }
            if (!hit.has(probe.z)) continue;
            const parts: { z: ZoneState; u0: number; u1: number }[] = [{ z: A, u0: s0, u1: s1 }];
            let ok = true;
            for (const z of hit) {
              const a = local(z, A.frame.at(s0, 0)).u, b = local(z, A.frame.at(s1, 0)).u;
              const u0 = Math.max(0, Math.min(a, b)), u1 = Math.min(z.frame.L, Math.max(a, b));
              if (u1 - u0 < 0.3) continue;
              if (!free(z, u0, u1)) { ok = false; break; }
              // ein Rest unter einer Achse am Zonenende fällt dem Saal zu (sonst bliebe ein unbrauchbarer Streifen)
              parts.push({ z, u0: u0 < 1.35 ? 0 : u0, u1: z.frame.L - u1 < 1.35 ? z.frame.L : u1 });
            }
            if (!ok) break;
            // lichte Fläche geschätzt: Teile minus halbe Außenwand an den Fassaden und halbe Innenwand rundum
            const sum = parts.reduce((t, x) => t + (x.u1 - x.u0) * x.z.frame.D, 0);
            const fac = parts.filter((x) => x.z.frame.onFacade && x.z.frame.kind === 'Work').reduce((t, x) => t + (x.u1 - x.u0), 0);
            const est = sum - (fac * OUTER_WALL) / 2 - (INNER_WALL / 2) * (2 * probe.depth + Math.max(0, 2 * L - fac / 2));
            if (est < it.area * (1 - PROGRAM_AREA_TOL / 2)) { prev = { parts, est }; continue; }
            const pick = prev && Math.abs(prev.est / it.area - 1) < Math.abs(est / it.area - 1) && prev.est >= it.area * (1 - PROGRAM_AREA_TOL) ? prev : { parts, est };
            const corrs = pick.parts.filter((x) => x.z.frame.kind === 'Corridor');
            // am Flurende schneidet der Saal den Flur nicht; rechteckige Säle (ohne Kern darin) vor umgreifenden
            const atEnd = corrs.every((x) => x.u0 < 0.3 || x.u1 > x.z.frame.L - 0.3);
            const rect = pick.parts.filter((x) => x.z !== A).every((x) => Math.abs(x.u1 - x.u0 - L) < 0.5);
            const score = (atEnd ? 10 : 0) + (rect ? 1 : 0) - Math.abs(pick.est / it.area - 1);
            if (!best || score > best.score) best = { score, ist: pick.est, parts: pick.parts };
            break;
          }
        }
      }
      if (!best) return false;
      const base = cellBase(it);
      for (const { z, u0, u1 } of best.parts) take(z, { ...base, furnish: z.frame.kind === 'Work' ? base.furnish : 'none', u0, u1, v0: 0, v1: z.frame.D, joined: true }, true);
      predicted.set(it.key, best.ist);
      return true;
    };

    // muss-Partner schon untergebracht: zuerst Zonen desselben Abschnitts nahe am Partner
    const partners = new Map<string, string[]>();
    for (const e of p.edges)
      if (e.staerke === 'muss') {
        partners.set(e.a, [...(partners.get(e.a) ?? []), e.b]);
        partners.set(e.b, [...(partners.get(e.b) ?? []), e.a]);
      }
    const tryPartner = (it: Inst): boolean => {
      const near = (partners.get(it.room.id) ?? []).flatMap((id) => [...placedAt.entries()].filter(([k]) => k.split('#')[0] === id).map(([, v]) => v));
      if (!near.length) return false;
      // gleicher Nummer zuerst (Gruppenraum 2 ↔ WC 2)
      const pref = near.find((x) => [...placedAt.entries()].some(([k, v]) => v === x && k.endsWith(`#${it.nr}`))) ?? near[near.length - 1]!;
      const cands = work
        .filter((z) => z.building === pref.z.building && z.block === pref.z.block && (!it.day || dayZones.includes(z)))
        .map((z) => ({ z, d: Math.hypot(z.frame.at(z.u, z.frame.D / 2).x - pref.centre.x, z.frame.at(z.u, z.frame.D / 2).y - pref.centre.y) }))
        .filter((x) => x.d <= PROGRAM_NEAR + 8)
        .sort((a, b) => a.d - b.d);
      for (const { z } of cands) if (tryZone(z, it)) return true;
      return false;
    };
    /** großer Raum über aneinanderstoßende Zonen gleicher Tiefe längs der Fassade (Rest am Ende der einen, Anfang der nächsten) */
    const trySpan = (it: Inst): boolean => {
      for (const A of dayZones) {
        const f = A.frame;
        const clearD = f.D - OUTER_WALL / 2 - INNER_WALL / 2;
        const w = fitWidth(it.area, clearD, grid, 2.7).w;
        const run = freeRun(A);
        if (!run || Math.abs(run.u + run.len - f.L) > 1e-6 || run.len >= w) continue;
        const parts: { z: ZoneState; u0: number; u1: number }[] = [{ z: A, u0: run.u, u1: f.L }];
        let got = run.len, cur = A;
        for (let guard = 0; guard < 3 && got < w - 1e-6; guard++) {
          const pt = cur.frame.at(cur.frame.L + 0.3, cur.frame.D / 2);
          const B = dayZones.find((z) => z !== cur && z.building === A.building && z.block === A.block && !parts.some((x) => x.z === z) && Math.abs(z.frame.D - f.D) < 0.2 && inside(z, pt));
          if (!B) break;
          // B läuft gleich oder gegen die Richtung von A
          const l0 = local(B, cur.frame.at(cur.frame.L, cur.frame.D / 2)).u;
          const fwd = l0 < B.frame.L / 2;
          const need = w - got;
          const take0 = fwd ? 0 : Math.max(0, B.frame.L - need), take1 = fwd ? Math.min(B.frame.L, need) : B.frame.L;
          if (!free(B, take0, take1)) break;
          parts.push({ z: B, u0: take0, u1: take1 });
          got += take1 - take0;
          if (!fwd) break;
          cur = B;
        }
        if (got < w - 0.05) continue;
        const base = cellBase(it);
        for (const { z, u0, u1 } of parts) take(z, { ...base, u0, u1, v0: 0, v1: z.frame.D, joined: true }, true);
        predicted.set(it.key, (got - INNER_WALL) * clearD);
        placedAt.set(it.key, { z: A, centre: f.at(f.L, f.D / 2) });
        return true;
      }
      return false;
    };
    const tracks = (it: Inst) => {
      const first = it.day ? dayZones : innerZones.length ? innerZones : dayZones;
      return [first, first === dayZones ? innerZones : dayZones] as const;
    };
    const tryAny = (it: Inst) => tryTrack(tracks(it)[0], it) || tryTrack(tracks(it)[1], it) || tryHall(it) || (it.area >= 40 && trySpan(it));
    /** große Räume: die Zone, in der nach dem Raum am wenigsten Länge übrig bleibt */
    const bestFit = (it: Inst): boolean => {
      for (const track of tracks(it)) {
        let pick: { z: ZoneState; rest: number } | null = null;
        for (const z of track) {
          const f = z.frame;
          const clearD = f.D - (f.onFacade ? OUTER_WALL / 2 : INNER_WALL / 2) - INNER_WALL / 2;
          const w = fitWidth(it.area, clearD, grid, 1.35).w;
          const u = slot(z, w);
          if (u === null) continue;
          const rest = (freeRun(z)?.len ?? 0) - w;
          if (!pick || rest < pick.rest) pick = { z, rest };
        }
        if (pick && tryZone(pick.z, it)) return true;
      }
      return false;
    };
    const place = (): Inst[] => {
      const left: Inst[] = [];
      // große Räume, die in keine Zone passen, zuerst als Säle; dann alle in Reihenfolge
      const zoneMax = Math.max(0, ...dayZones.map((z) => (z.frame.L - INNER_WALL) * (z.frame.D - OUTER_WALL / 2 - INNER_WALL / 2)));
      const halls = new Set<string>();
      for (const it of [...inst].sort((a, b) => b.area - a.area)) if (it.area > zoneMax * 0.9 && tryHall(it)) halls.add(it.key);
      // große Räume (ab 40 m²) vor den übrigen in die am besten passende Zone, damit kleine Räume die langen Zonen nicht zerteilen
      // muss-Partner (unter 40 m²) gleich nach ihrem großen Raum, bevor der nächste große Raum die Nachbarzonen belegt
      for (const it of [...inst].sort((a, b) => b.area - a.area))
        if (!halls.has(it.key) && it.area >= 40 && (bestFit(it) || tryHall(it) || trySpan(it))) {
          halls.add(it.key);
          for (const o of inst)
            if (!halls.has(o.key) && o.area < 40 && o.nr === it.nr && (partners.get(o.room.id) ?? []).includes(it.room.id) && tryPartner(o)) halls.add(o.key);
        }
      // muss-Partner der großen Räume gleich daneben (Wickelraum am Gruppenraum, Geräteraum an der Halle): im Skelettbau teilen Knoten
      // und Kerne die Zonen, später fände der Partner neben dem großen Raum keinen Platz mehr
      for (const it of inst)
        if (!halls.has(it.key) && it.area < 40 && (partners.get(it.room.id) ?? []).some((id) => inst.some((o) => o.room.id === id && o.area >= 40 && halls.has(o.key))) && tryPartner(it)) halls.add(it.key);
      for (const it of inst) {
        if (halls.has(it.key)) continue;
        if (tryPartner(it) || tryAny(it) || tryKnot(it)) continue;
        left.push(it);
      }
      return left;
    };

    /** Lücke [a, b] durch Verbreitern der Nachbarzellen (volle Tiefe, je bis +8 % der Fläche) schließen */
    const absorb = (z: ZoneState, a: number, b: number): boolean => {
      const before = z.cells.find((c) => Math.abs(c.u1 - a) < 1e-6 && c.v0 < 1e-6 && Math.abs(c.v1 - z.frame.D) < 1e-6 && c.ref && !c.joined);
      const after = z.cells.find((c) => Math.abs(c.u0 - b) < 1e-6 && c.v0 < 1e-6 && Math.abs(c.v1 - z.frame.D) < 1e-6 && c.ref && !c.joined);
      const room = (c: PlannedCell | undefined) => {
        const t = c?.ref ? target.get(c.ref) : undefined;
        return t ? Math.max(0, (t.area * 1.08) / t.clearD + INNER_WALL - (c!.u1 - c!.u0)) : 0;
      };
      const gap = b - a, rb = room(before), ra = room(after);
      if (rb + ra < gap - 1e-6) return false;
      const gb = Math.min(rb, gap);
      if (before && gb > 0) { before.u1 += gb; predicted.set(before.ref!, (predicted.get(before.ref!) ?? 0) + gb * target.get(before.ref!)!.clearD); }
      if (after && gap - gb > 1e-6) { after.u0 -= gap - gb; predicted.set(after.ref!, (predicted.get(after.ref!) ?? 0) + (gap - gb) * target.get(after.ref!)!.clearD); }
      return true;
    };
    // Reste als Reserve (Flure: Rest bleibt Flur), Grundrisse je Abschnitt
    const finish = () => {
    for (const z of states) {
      const corridor = z.frame.kind === 'Corridor';
      if (corridor && !z.cells.length) continue;
      if (z.half) z.cells.push({ ...RES, u0: z.half.u0, u1: z.half.u1, v0: z.half.front ? 0 : z.frame.D / 2, v1: z.half.front ? z.frame.D / 2 : z.frame.D });
      const iv = [...z.used].sort((a, b) => a[0] - b[0]);
      let u = 0;
      const gaps: [number, number][] = [];
      for (const [a, b] of iv) {
        if (a > u + 1e-6) gaps.push([u, a]);
        u = Math.max(u, b);
      }
      if (z.frame.L > u + 1e-6) gaps.push([u, z.frame.L]);
      for (const [a, b] of gaps) {
        if (corridor) z.cells.push({ kind: 'corridor', u0: a, u1: b, v0: 0, v1: z.frame.D });
        else if (absorb(z, a, b)) continue;
        else if (b - a > 0.6 || !z.cells.length) z.cells.push({ ...RES, u0: a, u1: b, v0: 0, v1: z.frame.D });
        else {
          // schmaler Rest: eine angrenzende Zelle über die volle Tiefe verlängern (keine kleinen Räume aufblähen), sonst Reserve
          const full = (c: PlannedCell) => c.v0 < 1e-6 && Math.abs(c.v1 - z.frame.D) < 1e-6 && !c.joined;
          const big = (c: PlannedCell) => !c.ref || (target.get(c.ref)?.area ?? 0) >= 20;
          const touch = (c: PlannedCell) => full(c) && (Math.abs(c.u1 - a) < 1e-6 || Math.abs(c.u0 - b) < 1e-6);
          // ohne großen Nachbarn nimmt ihn auch ein kleiner Raum: ein Streifen unter 0,6 m (Skelettraster am Giebel) ist nie ein Raum
          const nbC = z.cells.filter((c) => touch(c) && big(c)).sort((x, y) => y.u1 - y.u0 - (x.u1 - x.u0))[0] ?? z.cells.filter(touch).sort((x, y) => y.u1 - y.u0 - (x.u1 - x.u0))[0];
          if (nbC && Math.abs(nbC.u1 - a) < 1e-6) nbC.u1 = b;
          else if (nbC) nbC.u0 = a;
          else z.cells.push({ ...RES, u0: a, u1: b, v0: 0, v1: z.frame.D });
        }
      }
    }
    for (const { b, blocks } of perBuilding) {
      for (const { bi, zones, nb } of blocks) {
        const cells = new Map<number, PlannedCell[]>();
        for (const z of states) if (z.building === b.id && z.block === bi && z.cells.length) cells.set(z.frame.src, z.cells);
        const lay = officeFloorLayout(zones.zones, zones.cores, grid, nb, cells, [], zones.sanitary, undefined, undefined, false, false, isHochhausMeshes(b.meshDatas), zones.lifts);
        if (zones.columns?.length) lay.columns = zones.columns;
        if (!lay.rooms.length) continue;
        if (!layouts.has(b.id)) layouts.set(b.id, new Map());
        const byFloor = layouts.get(b.id)!;
        if (!byFloor.has(floor)) byFloor.set(floor, new Map());
        byFloor.get(floor)!.set(bi, lay);
      }
    }
    };
    /** muss-Kanten über Tausch nachbessern: Raum gegen einen gleich großen Nachbarn des Partners tauschen */
    const cellRing = (z: ZoneState, c: PlannedCell): V[] => [z.frame.at(c.u0, c.v0), z.frame.at(c.u1, c.v0), z.frame.at(c.u1, c.v1), z.frame.at(c.u0, c.v1)];
    const repair = () => {
      const all = () => states.flatMap((z) => z.cells.filter((c) => c.ref && !c.joined).map((c) => ({ z, c })));
      const muss = p.edges.filter((e) => e.staerke === 'muss' && !e.vorschlag);
      const inMuss = new Set(muss.flatMap((e) => [e.a, e.b]));
      const idOf = (c: PlannedCell) => c.ref!.split('#')[0]!;
      const fullD = (z: ZoneState, c: PlannedCell) => c.v0 < 1e-6 && Math.abs(c.v1 - z.frame.D) < 1e-6;
      const fits = (key: string, z: ZoneState, c: PlannedCell) => {
        const t = target.get(key);
        if (!t || !fullD(z, c)) return false;
        const clearD = z.frame.D - (z.frame.onFacade ? OUTER_WALL / 2 : INNER_WALL / 2) - INNER_WALL / 2;
        return Math.abs(((c.u1 - c.u0 - INNER_WALL) * clearD) / t.area - 1) <= PROGRAM_AREA_TOL;
      };
      const dayOk = (key: string, z: ZoneState) => {
        const r = p.rooms.find((x) => x.id === key.split('#')[0]);
        return !r || !needsDaylight(r) || dayZones.includes(z);
      };
      for (const e of muss) {
        const cs = all();
        const A = cs.filter((x) => idOf(x.c) === e.a), B = cs.filter((x) => idOf(x.c) === e.b);
        if (!A.length || !B.length) continue;
        const dist = (x: { z: ZoneState; c: PlannedCell }, y: { z: ZoneState; c: PlannedCell }) => (x.z.building === y.z.building ? ringDistance(cellRing(x.z, x.c), cellRing(y.z, y.c)) : Infinity);
        if (A.some((a) => B.some((b) => dist(a, b) <= PROGRAM_NEAR - 0.3))) continue;
        let done = false;
        for (const [mov, fix] of [[A, B], [B, A]] as const) {
          for (const m of mov) {
            if (done) break;
            const cands = cs
              .filter((x) => !inMuss.has(idOf(x.c)) && fix.some((f) => dist(x, f) <= PROGRAM_NEAR - 0.3))
              .filter((x) => fits(m.c.ref!, x.z, x.c) && fits(x.c.ref!, m.z, m.c) && dayOk(m.c.ref!, x.z) && dayOk(x.c.ref!, m.z));
            const x = cands[0];
            if (!x) continue;
            const keys = ['ref', 'name', 'raumart', 'kind', 'furnish'] as const;
            const a = { ...m.c }, b = { ...x.c };
            const mc = m.c as unknown as Record<string, unknown>, xc = x.c as unknown as Record<string, unknown>;
            for (const k of keys) {
              delete mc[k];
              delete xc[k];
              if (b[k] !== undefined) mc[k] = b[k];
              if (a[k] !== undefined) xc[k] = a[k];
            }
            const ist = (z: ZoneState, c: PlannedCell) => (c.u1 - c.u0 - INNER_WALL) * (z.frame.D - (z.frame.onFacade ? OUTER_WALL / 2 : INNER_WALL / 2) - INNER_WALL / 2);
            predicted.set(m.c.ref!, ist(m.z, m.c));
            predicted.set(x.c.ref!, ist(x.z, x.c));
            done = true;
          }
          if (done) break;
        }
      }
    };
    const maxRoom = Math.max(0, ...dayZones.map((z) => (z.frame.L - INNER_WALL) * (z.frame.D - OUTER_WALL / 2 - INNER_WALL / 2)));
    return { floor, place, tryAny, finish, repair, maxRoom };
  };
  const ctxs = floors.map(floorCtx);
  // Überlauf eines Geschosses (Stapelung über dem Platz): in die nächstgelegenen Geschosse mit Platz
  const left = ctxs.map((ctx) => ({ ctx, items: ctx.place() }));
  for (const { ctx, items } of left) {
    for (const it of items) {
      const others = ctxs.filter((c) => c !== ctx).sort((a, b) => Math.abs(a.floor - ctx.floor) - Math.abs(b.floor - ctx.floor) || b.floor - a.floor);
      if (!others.some((c) => c.tryAny(it))) unplaced.push(it.key);
    }
  }
  for (const ctx of ctxs) {
    ctx.repair();
    ctx.finish();
  }
  const maxRoom = Math.max(0, ...ctxs.map((c) => c.maxRoom));
  const tooBig = unplaced.filter((k) => (p.rooms.find((r) => r.id === k.split('#')[0])?.flaecheM2 ?? 0) > maxRoom * (1 + PROGRAM_AREA_TOL));
  // Räume ohne Geschoss in der Stapelung
  for (const r of p.rooms) if (floorOf[r.id] === undefined) for (let n = 1; n <= Math.max(0, Math.round(r.anzahl)); n++) unplaced.push(`${r.id}#${n}`);
  return { layouts, unplaced, predicted, tooBig };
}

function evaluate(p: Program, layouts: ProgramPlanResult['layouts'], unplaced: string[], tooBig: string[]): ProgramPlanResult {
  // Ringe und lichte Flächen je Programmraum
  // Säle über mehrere Zonen: Teile mit gleichem Schlüssel zusammen (Fläche ohne Wand dazwischen)
  const info = new Map<string, { rings: V[][]; ist: number; window: boolean; building: string; floor: number; block: number }>();
  for (const [bid, byFloor] of layouts)
    for (const [floor, byBlock] of byFloor)
      for (const [block, lay] of byBlock)
        for (const r of lay.rooms) {
          if (!r.ref) continue;
          const sib = lay.rooms.filter((o) => o !== r && o.ref === r.ref).map((o) => o.ring);
          const x = info.get(r.ref) ?? { rings: [], ist: 0, window: false, building: bid, floor, block };
          x.rings.push(r.ring);
          x.ist += clearArea(r.ring, lay.walls, sib);
          x.window ||= r.window;
          info.set(r.ref, x);
        }

  const instOf = (id: string) => [...info.entries()].filter(([k]) => k.split('#')[0] === id).map(([, v]) => v);
  const ringsDist = (A: V[][], B: V[][]) => Math.min(...A.flatMap((a) => B.map((b) => ringDistance(a, b))));
  const edges: ProgramEdgeCheck[] = p.edges
    .filter((e) => !e.vorschlag)
    .map((e) => {
      const A = instOf(e.a), B = instOf(e.b);
      let d: number | null = null;
      for (const a of A) for (const b of B) if (a.building === b.building && a.floor === b.floor) d = Math.min(d ?? Infinity, ringsDist(a.rings, b.rings));
      const touch = A.some((a) => B.some((b) => a.building === b.building && a.floor === b.floor && a.rings.some((ra) => b.rings.some((rb) => sharedLength(ra, rb) > 0.5))));
      const ok = e.staerke === 'nicht' ? !touch : e.staerke === 'muss' ? d !== null && d <= PROGRAM_NEAR : true;
      return { id: e.id, a: e.a, b: e.b, staerke: e.staerke, ok, distance: d };
    });
  const badEdge = new Set<string>();
  // fehlt ein Ende ganz, zählt die Kante nur bei diesem (der untergebrachte Partner kann sie nicht erfüllen)
  for (const e of edges) {
    if (e.ok || e.staerke === 'soll') continue;
    const hasA = instOf(e.a).length > 0, hasB = instOf(e.b).length > 0;
    if (!hasA || hasB === hasA) badEdge.add(e.a);
    if (!hasB || hasB === hasA) badEdge.add(e.b);
  }

  const places: ProgramPlace[] = [];
  for (const r of p.rooms)
    for (let n = 1; n <= Math.max(0, Math.round(r.anzahl)); n++) {
      const key = `${r.id}#${n}`;
      const x = info.get(key);
      const need = needsDaylight(r);
      const areaOk = !!x && r.flaecheM2 > 0 && Math.abs(x.ist / r.flaecheM2 - 1) <= PROGRAM_AREA_TOL + 1e-9;
      const daylight = !!x?.window;
      const edgesOk = !badEdge.has(r.id);
      places.push({
        key,
        roomId: r.id,
        nr: n,
        name: r.name,
        bereich: r.bereich,
        ...(r.raumart ? { raumart: r.raumart } : {}),
        soll: r.flaecheM2,
        ist: x ? Math.round(x.ist * 10) / 10 : null,
        floor: x?.floor ?? null,
        buildingId: x?.building ?? null,
        block: x?.block ?? null,
        daylightNeed: need,
        daylight,
        areaOk,
        edgesOk,
        ok: !!x && areaOk && (!need || daylight) && edgesOk,
      });
    }
  const n = places.length || 1;
  const muss = edges.filter((e) => e.staerke === 'muss');
  return {
    places,
    edges,
    share: places.filter((x) => x.ok).length / n,
    areaShare: places.filter((x) => x.areaOk).length / n,
    daylightShare: places.filter((x) => !x.daylightNeed || x.daylight).length / n,
    edgeShare: muss.length ? muss.filter((e) => e.ok).length / muss.length : 1,
    unplaced,
    tooBig,
    layouts,
  };
}
