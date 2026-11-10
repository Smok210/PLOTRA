/**
 * Adapter zwischen dem Baukörper-Modell der Engine (Block: Mittellinie in m, Tiefe, Geschosse – gebäudelokale
 * Koordinaten) und dem Grundrissgenerator (GenInput: rechtwinkliger Geschossumriss in mm, Fassaden-Tags, Nord).
 *
 * Blockrahmen: Ursprung im ersten Mittellinienpunkt, +x entlang des ersten Segments, +y nach links (Normale).
 * Der Umriss wird in diesem Rahmen achsparallel aufgebaut, auf das 125-mm-Raster gerundet und an (0, 0) verschoben.
 * `BlockFrame` bildet Generator-Koordinaten (Plan, mm) zurück auf gebäudelokale Meter ab.
 */
import type { FacadeTag, FacadeTagInput, FundingId, GenInput, MixTarget, Polygon, StateId, UnitTypeKey, Vec2 } from '@/model';
import { GRID_MM, MODEL_SCHEMA_VERSION } from '@/model';

/** Punkt in Metern (gebäudelokal, x Ost, y Nord bei Gebäudedrehung 0). */
export interface PtM { x: number; y: number }

/** Geometrie und Höhen eines Blocks, wie sie die Engine liefert (unabhängig vom Engine-Paket formuliert). */
export interface BlockGeometry {
  /** Mittellinie in m, gebäudelokal (Block.centerline) */
  centerline: PtM[];
  /** Gebäudetiefe in m (Footprint.width) */
  width: number;
  numberOfFloors: number;
  /** m */
  firstFloorHeight: number;
  /** m */
  floorHeight: number;
  /** Enden, an denen ein anderer Block anschließt (Trennwand ohne Fenster); Standard: freie Giebel */
  partyEnds?: { start?: boolean; end?: boolean };
  /** Fassaden-Tags je Längsseite: right = rechts der Laufrichtung (Strip y0), left = links (y1) */
  sideTags?: { right?: FacadeTag[]; left?: FacadeTag[] };
  /** Gebäudedrehung in Grad gegen den Uhrzeigersinn (Building.transformation.rotation), Standard 0 */
  buildingRotationDeg?: number;
}

/** Engine-Wohnungstypen → Zimmerzahl des Generators (Studio = 1 Zi, n-bed = n+1 Zi). */
export const ENGINE_UNIT_TO_ZI: Record<string, UnitTypeKey> = { Studio: '1Zi', '1-bed': '2Zi', '2-bed': '3Zi', '3-bed': '4Zi', '4-bed': '5Zi' };
export const ZI_TO_ENGINE_UNIT: Record<UnitTypeKey, string> = { '1Zi': 'Studio', '2Zi': '1-bed', '3Zi': '2-bed', '4Zi': '3-bed', '5Zi': '4-bed' };

export const DEFAULT_MIX: readonly MixTarget[] = [
  { unitType: '2Zi', share: 0.3 },
  { unitType: '3Zi', share: 0.4 },
  { unitType: '4Zi', share: 0.3 },
];

export interface ProjectSettings {
  state: StateId;
  funding?: FundingId;
  /** Anteile je Engine-Typ (Studio, 1-bed …) oder je Zimmerzahl; Summe beliebig (wird normiert) */
  mix?: Record<string, number>;
  seed?: number;
  effort?: GenInput['effort'];
  nVariants?: number;
  /** Sicherheitsbremse je Teiljob in ms (Server: großzügig, damit Ergebnisse reproduzierbar und cachebar bleiben) */
  safetyMs?: number;
}

/** Rückabbildung Generator-Plan (mm) → gebäudelokale Meter. */
export interface BlockFrame {
  origin: PtM;
  /** Einheitsvektor des Blockrahmens +x (gebäudelokal) */
  ex: PtM;
  /** Einheitsvektor des Blockrahmens +y (links der Laufrichtung) */
  ey: PtM;
  /** Verschiebung (m) zwischen Blockrahmen und Plan-Nullpunkt */
  shift: PtM;
}

export type AdapterResult =
  | { ok: true; input: GenInput; frame: BlockFrame; outlineM: PtM[] }
  | { ok: false; reason_de: string };

const EPS = 1e-6;
const sub = (a: PtM, b: PtM): PtM => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: PtM, b: PtM): number => a.x * b.x + a.y * b.y;
const len = (a: PtM): number => Math.hypot(a.x, a.y);
const unit = (a: PtM): PtM => {
  const l = len(a);
  return { x: a.x / l, y: a.y / l };
};
const snap = (mm: number): number => Math.round(mm / GRID_MM) * GRID_MM;

/** Abbildung Plan-mm → gebäudelokale m. */
export function planToBuilding(p: Vec2, f: BlockFrame): PtM {
  const u = p.x / 1000 + f.shift.x;
  const v = p.y / 1000 + f.shift.y;
  return { x: round3(f.origin.x + f.ex.x * u + f.ey.x * v), y: round3(f.origin.y + f.ex.y * u + f.ey.y * v) };
}
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Normiert einen Mix (Engine-Typen oder Zimmerzahlen) auf MixTarget[]; leer → DEFAULT_MIX. */
export function toMix(mix: Record<string, number> | undefined): MixTarget[] {
  if (!mix) return DEFAULT_MIX.map((m) => ({ ...m }));
  const acc = new Map<UnitTypeKey, number>();
  for (const [k, v] of Object.entries(mix)) {
    const zi = (ENGINE_UNIT_TO_ZI[k] ?? (/^[1-5]Zi$/.test(k) ? (k as UnitTypeKey) : null));
    if (!zi || !(v > 0)) continue;
    acc.set(zi, (acc.get(zi) ?? 0) + v);
  }
  const total = [...acc.values()].reduce((s, v) => s + v, 0);
  if (!(total > 0)) return DEFAULT_MIX.map((m) => ({ ...m }));
  return [...acc.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([unitType, v]) => ({ unitType, share: Math.round((v / total) * 1000) / 1000 }));
}

/** Entfernt doppelte und kollineare Mittellinienpunkte. */
function simplify(cl: PtM[]): PtM[] {
  const pts: PtM[] = [];
  for (const p of cl) if (!pts.length || len(sub(p, pts[pts.length - 1]!)) > 1e-3) pts.push(p);
  const out: PtM[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    if (i > 0 && i < pts.length - 1) {
      const d0 = unit(sub(p, pts[i - 1]!));
      const d1 = unit(sub(pts[i + 1]!, p));
      if (Math.abs(d0.x * d1.y - d0.y * d1.x) < 1e-3 && dot(d0, d1) > 0) continue;
    }
    out.push(p);
  }
  return out;
}

/**
 * Block → GenInput. Unterstützt Mittellinien mit rechtwinkligen Knicken (Riegel, Winkel, U); schiefe Knicke
 * liefern `ok: false` (dann bleibt der Block bei der einfachen Wohnungsaufteilung der Engine).
 */
export function blockToGenInput(block: BlockGeometry, project: ProjectSettings): AdapterResult {
  const cl = simplify(block.centerline);
  if (cl.length < 2) return { ok: false, reason_de: 'Mittellinie zu kurz' };
  if (!(block.width > 3)) return { ok: false, reason_de: 'Gebäudetiefe unter 3 m' };
  const ex = unit(sub(cl[1]!, cl[0]!));
  const ey = { x: -ex.y, y: ex.x };
  // Mittellinie im Blockrahmen
  const loc = cl.map((p) => {
    const d = sub(p, cl[0]!);
    return { x: dot(d, ex), y: dot(d, ey) };
  });
  // Segmentrichtungen müssen achsparallel sein (Toleranz ≈ 0,5°)
  const dirs: PtM[] = [];
  for (let i = 0; i < loc.length - 1; i++) {
    const d = unit(sub(loc[i + 1]!, loc[i]!));
    if (Math.abs(d.x) > EPS && Math.abs(d.y) > EPS && Math.min(Math.abs(d.x), Math.abs(d.y)) > 0.009) {
      return { ok: false, reason_de: `Knick an Punkt ${i + 1} ist nicht rechtwinklig` };
    }
    dirs.push(Math.abs(d.x) >= Math.abs(d.y) ? { x: Math.sign(d.x), y: 0 } : { x: 0, y: Math.sign(d.y) });
  }
  const h = block.width / 2;
  const left = (d: PtM): PtM => ({ x: -d.y, y: d.x });
  const offset = (i: number, s: 1 | -1): PtM => {
    const nIn = i > 0 ? left(dirs[i - 1]!) : null;
    const nOut = i < dirs.length ? left(dirs[i]!) : null;
    const m = nIn && nOut ? { x: nIn.x + nOut.x, y: nIn.y + nOut.y } : (nIn ?? nOut)!;
    const p = loc[i]!;
    return { x: p.x + s * h * m.x, y: p.y + s * h * m.y };
  };
  const right = loc.map((_, i) => offset(i, -1));
  const leftPts = loc.map((_, i) => offset(i, 1)).reverse();
  const ringM = [...right, ...leftPts];
  // Orientierung: gegen den Uhrzeigersinn (Fläche > 0), sonst Abbruch (Selbstüberschneidung)
  let area2 = 0;
  for (let i = 0; i < ringM.length; i++) {
    const a = ringM[i]!;
    const b = ringM[(i + 1) % ringM.length]!;
    area2 += a.x * b.y - b.x * a.y;
  }
  if (!(area2 > 0)) return { ok: false, reason_de: 'Umriss überschneidet sich' };
  const minX = Math.min(...ringM.map((p) => p.x));
  const minY = Math.min(...ringM.map((p) => p.y));
  const outer: Vec2[] = ringM.map((p) => ({ x: snap((p.x - minX) * 1000), y: snap((p.y - minY) * 1000) }));
  const outline: Polygon = { outer };

  // Kanten: 0 … m−1 rechte Seite, m Endkappe, m+1 … 2m linke Seite, 2m+1 Anfangskappe
  const m = loc.length - 1;
  const facadeTags: FacadeTagInput[] = [];
  const push = (edgeIndex: number, tags: readonly FacadeTag[] | undefined) => {
    if (tags?.length) facadeTags.push({ edgeIndex, tags: [...tags] });
  };
  for (let i = 0; i < m; i++) push(i, block.sideTags?.right);
  push(m, block.partyEnds?.end ? ['noWindows'] : undefined);
  for (let i = m + 1; i <= 2 * m; i++) push(i, block.sideTags?.left);
  push(2 * m + 1, block.partyEnds?.start ? ['noWindows'] : undefined);

  // Nord: Azimut (im Uhrzeigersinn ab Nord) der Plan-+Y-Richtung in Weltkoordinaten
  const rot = ((block.buildingRotationDeg ?? 0) * Math.PI) / 180;
  const wy = { x: ey.x * Math.cos(rot) - ey.y * Math.sin(rot), y: ey.x * Math.sin(rot) + ey.y * Math.cos(rot) };
  const northDeg = Math.round((((Math.atan2(wy.x, wy.y) * 180) / Math.PI + 360) % 360) * 10) / 10;

  const storeys = Math.max(1, Math.round(block.numberOfFloors));
  const storeyHeight = Math.round(block.floorHeight * 1000);
  const topFloorFFL = storeys <= 1 ? 0 : Math.round(block.firstFloorHeight * 1000) + (storeys - 2) * storeyHeight;
  const input: GenInput = {
    schemaVersion: MODEL_SCHEMA_VERSION,
    outline,
    northDeg,
    ...(facadeTags.length ? { facadeTags } : {}),
    state: project.state,
    funding: project.funding ?? 'free',
    mode: 'standard',
    building: { storeys, storeyHeight, slabThickness: 250, topFloorFFL },
    mix: toMix(project.mix),
    preset: 'Default',
    nVariants: project.nVariants ?? 10,
    seed: project.seed ?? 20261110,
    effort: project.effort ?? 'normal',
    exploration: false,
    ...(project.safetyMs ? { budgetOverride: { safetyMs: project.safetyMs } } : {}),
  };
  const frame: BlockFrame = { origin: { ...cl[0]! }, ex, ey, shift: { x: minX, y: minY } };
  return { ok: true, input, frame, outlineM: outer.map((p) => planToBuilding(p, frame)) };
}

/** Minimale Form eines Engine-Gebäudes (Building mit detailing 'detailed'), unabhängig vom Engine-Paket. */
export interface EngineBuildingLike {
  footprint: { type: string; width?: number };
  detailing: { type: string; blocks?: { centerline: PtM[]; numberOfFloors: number; firstFloorHeight: number; floorHeight: number; typologyId?: string }[] };
  transformation?: { rotation?: number };
}

/**
 * Blöcke eines Engine-Gebäudes als BlockGeometry. Ein Blockende, das mit dem Ende eines anderen Blocks
 * zusammenfällt (≤ 0,5 m), gilt als Trennwand zum Nachbarblock (keine Fenster).
 */
export function blocksOfBuilding(b: EngineBuildingLike): BlockGeometry[] {
  const blocks = b.detailing.type === 'detailed' ? (b.detailing.blocks ?? []) : [];
  const width = b.footprint.width;
  if (!width) return [];
  const ends = blocks.map((bl) => [bl.centerline[0]!, bl.centerline[bl.centerline.length - 1]!] as const);
  const touches = (p: PtM, self: number): boolean => ends.some((e, j) => j !== self && (len(sub(e[0], p)) <= 0.5 || len(sub(e[1], p)) <= 0.5));
  return blocks.map((bl, i) => ({
    centerline: bl.centerline.map((p) => ({ x: p.x, y: p.y })),
    width,
    numberOfFloors: bl.numberOfFloors,
    firstFloorHeight: bl.firstFloorHeight,
    floorHeight: bl.floorHeight,
    partyEnds: { start: touches(ends[i]![0], i), end: touches(ends[i]![1], i) },
    buildingRotationDeg: b.transformation?.rotation ?? 0,
  }));
}
