/**
 * Adapter zwischen dem Baukörper-Modell der Engine (Block: Mittellinie in m, Tiefe, Geschosse – gebäudelokale
 * Koordinaten) und dem Grundrissgenerator (GenInput: rechtwinkliger Geschossumriss in mm, Fassaden-Tags, Nord).
 *
 * Blockrahmen: Ursprung im ersten Mittellinienpunkt, +x entlang des ersten Segments, +y nach links (Normale).
 * Der Umriss wird in diesem Rahmen achsparallel aufgebaut, auf das 125-mm-Raster gerundet und an (0, 0) verschoben.
 * `BlockFrame` bildet Generator-Koordinaten (Plan, mm) zurück auf gebäudelokale Meter ab.
 */
import { rectifyBends, type SkewBend } from './skew';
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
  /** Ecken teilen: nur schiefe (Standard) oder alle – Rückfall, wenn ein Winkel keine Variante liefert */
  splitCorners?: 'oblique' | 'all';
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
  | { ok: true; input: GenInput; frame: BlockFrame; outlineM: PtM[]; /** schiefe Knicke, vom Generator angenähert */ approximated: boolean }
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
 * Block → GenInput. Rechtwinklige Knicke (Riegel, Winkel, U) exakt; schiefe Knicke zwischen 30° und 150° werden als
 * schräger Umriss übergeben und vom Generator angenähert (`approximated`); spitzere/flachere liefern `ok: false`.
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
  // Segmentrichtungen: rechtwinklige Knicke werden exakt achsparallel geführt; schiefe Knicke (30°–150° Richtungs-
  // änderung) bleiben schräg – der Generator nähert sie rechtwinklig an und weist den Rest als Restfläche aus.
  const dirs: PtM[] = [];
  let oblique = false;
  for (let i = 0; i < loc.length - 1; i++) {
    const d = unit(sub(loc[i + 1]!, loc[i]!));
    const axial = Math.abs(d.x) <= EPS || Math.abs(d.y) <= EPS || Math.min(Math.abs(d.x), Math.abs(d.y)) <= 0.009;
    if (axial) dirs.push(Math.abs(d.x) >= Math.abs(d.y) ? { x: Math.sign(d.x), y: 0 } : { x: 0, y: Math.sign(d.y) });
    else {
      oblique = true;
      dirs.push(d);
    }
  }
  for (let i = 1; i < dirs.length; i++) {
    const a = dirs[i - 1]!;
    const b = dirs[i]!;
    if (Math.abs(a.x * b.y - a.y * b.x) < 0.5) return { ok: false, reason_de: `Knick an Punkt ${i + 1} ist zu spitz oder zu flach` };
  }
  const h = block.width / 2;
  const left = (d: PtM): PtM => ({ x: -d.y, y: d.x });
  /** Versatz um h nach links (s = 1) bzw. rechts (s = −1); an Knicken Gehrung: (n_in + n_out) / (1 + n_in·n_out) */
  const offset = (i: number, s: 1 | -1): PtM => {
    const nIn = i > 0 ? left(dirs[i - 1]!) : null;
    const nOut = i < dirs.length ? left(dirs[i]!) : null;
    const m = nIn && nOut ? (() => { const k = 1 + dot(nIn, nOut); return { x: (nIn.x + nOut.x) / k, y: (nIn.y + nOut.y) / k }; })() : (nIn ?? nOut)!;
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
  return { ok: true, input, frame, outlineM: outer.map((p) => planToBuilding(p, frame)), approximated: oblique };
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

/** Flügel: zusammenhängende Abschnitte eines Gebäudes, die gemeinsam gerechnet werden (Ecken im Ganzen). */
export interface Wing {
  geom: BlockGeometry;
  /** Indizes der Engine-Abschnitte (Block.index) in Reihenfolge */
  blocks: number[];
}

/**
 * Nutzer 11.11.2026: Die Baukörper-Engine teilt ein Gebäude in kurze Abschnitte (Eckstücke mit 5-m-Stummeln). Der
 * Generator rechnet besser im Ganzen: aufeinanderfolgende Abschnitte mit gleicher Geschosszahl und -höhe werden zu
 * einem Flügel verbunden (Mittellinien aneinandergehängt). Ein geschlossener Ring (Blockrand) wird an den beiden
 * Abschnittsgrenzen geteilt, die ihn in zwei möglichst gleich lange Flügel (U bzw. L) zerlegen.
 */
export function wingsOfBuilding(b: EngineBuildingLike): Wing[] {
  const bs = blocksOfBuilding(b);
  if (!bs.length) return [];
  const first = (g: BlockGeometry) => g.centerline[0]!;
  const last = (g: BlockGeometry) => g.centerline[g.centerline.length - 1]!;
  const joins = (a: BlockGeometry, c: BlockGeometry) => len(sub(last(a), first(c))) <= 0.5;
  const same = (a: BlockGeometry, c: BlockGeometry) =>
    a.numberOfFloors === c.numberOfFloors && Math.abs(a.firstFloorHeight - c.firstFloorHeight) < 1e-6 && Math.abs(a.floorHeight - c.floorHeight) < 1e-6;
  const chains: number[][] = [[0]];
  for (let i = 1; i < bs.length; i++) {
    const cur = chains[chains.length - 1]!;
    if (joins(bs[i - 1]!, bs[i]!) && same(bs[i - 1]!, bs[i]!)) cur.push(i);
    else chains.push([i]);
  }
  const closesRing = (ch: number[]) => ch.length > 2 && joins(bs[ch[ch.length - 1]!]!, bs[ch[0]!]!) && same(bs[ch[ch.length - 1]!]!, bs[ch[0]!]!);
  // Ring aus einer Kette: an zwei Grenzen teilen
  if (chains.length === 1 && closesRing(chains[0]!)) {
    const ch = chains[0]!;
    const L = ch.map((i) => polyLen(bs[i]!.centerline));
    const total = L.reduce((t, x) => t + x, 0);
    // Lage jeder Abschnittsgrenze auf dem Ring und Abstand zur nächsten Ecke: geschnitten wird möglichst mitten in den
    // Seiten (Schenkel der beiden U lang genug für eigene Kerne), bei gleichem Abstand möglichst ausgewogen
    const pos: number[] = [];
    let acc = 0;
    for (let k = 0; k < ch.length; k++) {
      pos.push(acc);
      acc += L[k]!;
    }
    const ring: PtM[] = [];
    for (const k of ch) for (const q of bs[k]!.centerline) if (!ring.length || len(sub(ring[ring.length - 1]!, q)) > 0.5) ring.push(q);
    const corners: number[] = [];
    {
      let a = 0;
      for (let k = 1; k < ring.length; k++) {
        const prev = ring[k - 1]!;
        const cur = ring[k]!;
        const next = ring[(k + 1) % ring.length]!;
        a += len(sub(cur, prev));
        const d1 = unit(sub(cur, prev));
        const d2 = unit(sub(next, cur));
        if (Math.abs(d1.x * d2.y - d1.y * d2.x) > 0.5) corners.push(a);
      }
      // Knick am Ringanfang (Ende → Anfang)
      const d1 = unit(sub(ring[0]!, ring[ring.length - 1]!));
      const d2 = unit(sub(ring[1]!, ring[0]!));
      if (Math.abs(d1.x * d2.y - d1.y * d2.x) > 0.5) corners.push(0);
    }
    const toCorner = (p: number) => Math.min(...corners.map((c) => Math.min(Math.abs(p - c), total - Math.abs(p - c))), Infinity);
    let best: [number, number] = [0, Math.floor(ch.length / 2)];
    let bestScore = -Infinity;
    for (let i = 0; i < ch.length; i++) {
      for (let j = i + 2; j < ch.length + (i > 0 ? i - 1 : 0); j++) {
        const jj = j % ch.length;
        let l1 = 0;
        for (let k = i; k !== jj; k = (k + 1) % ch.length) l1 += L[k]!;
        const score = Math.min(toCorner(pos[i]!), toCorner(pos[jj]!)) + 0.1 * Math.min(l1, total - l1);
        if (score > bestScore + 1e-6) {
          bestScore = score;
          best = [i, jj];
        }
      }
    }
    const [i, j] = best;
    const seq = (from: number, to: number) => {
      const out: number[] = [];
      for (let k = from; k !== to; k = (k + 1) % ch.length) out.push(ch[k]!);
      return out;
    };
    return [seq(i, j), seq(j, i)].map((idx) => ({ geom: mergeBlocks(idx.map((k) => bs[k]!), true, true), blocks: idx }));
  }
  // offene Kette, deren Ende an den Anfang der ersten anschließt (Ring, der von einem anderen Abschnitt unterbrochen wird)
  if (chains.length > 1) {
    const a = chains[chains.length - 1]!;
    const c = chains[0]!;
    if (joins(bs[a[a.length - 1]!]!, bs[c[0]!]!) && same(bs[a[a.length - 1]!]!, bs[c[0]!]!)) {
      chains[0] = [...a, ...c];
      chains.pop();
    }
  }
  return chains.map((idx) => {
    const parts = idx.map((k) => bs[k]!);
    return { geom: mergeBlocks(parts, parts[0]!.partyEnds?.start ?? false, parts[parts.length - 1]!.partyEnds?.end ?? false), blocks: idx };
  });
}

function polyLen(cl: PtM[]): number {
  let l = 0;
  for (let i = 1; i < cl.length; i++) l += len(sub(cl[i]!, cl[i - 1]!));
  return l;
}

/** Abschnitte zu einem Block: Mittellinien aneinander (gemeinsame Punkte einmal), Enden als Trennwand je nach Lage */
function mergeBlocks(parts: BlockGeometry[], startParty: boolean, endParty: boolean): BlockGeometry {
  const cl: PtM[] = [];
  for (const p of parts) for (const q of p.centerline) if (!cl.length || len(sub(cl[cl.length - 1]!, q)) > 0.5) cl.push({ ...q });
  return { ...parts[0]!, centerline: simplify(cl), partyEnds: { start: startParty, end: endParty } };
}

/**
 * Teilt einen Block an schiefen Knicken (nicht rechtwinklig) in gerade Teilstücke, die sich an der inneren Ecke
 * berühren; der Keil an der Außenecke bleibt frei. Rechtwinklige Knicke bleiben im Teilstück (Winkel-Grundrisse).
 * Die Trennstellen werden als Trennwand ohne Fenster markiert. Ohne schiefe Knicke: [block].
 */
export function splitObliqueCorners(block: BlockGeometry, all = false): BlockGeometry[] {
  const cl = simplify(block.centerline);
  if (cl.length < 3) return [block];
  const h = block.width / 2;
  const parts: BlockGeometry[] = [];
  let start: PtM = cl[0]!;
  let pts: PtM[] = [start];
  let startParty = block.partyEnds?.start ?? false;
  for (let k = 1; k < cl.length - 1; k++) {
    const p = cl[k]!;
    const dIn = unit(sub(p, cl[k - 1]!));
    const dOut = unit(sub(cl[k + 1]!, p));
    const cross = dIn.x * dOut.y - dIn.y * dOut.x;
    const cos = dot(dIn, dOut);
    const orthogonal = Math.abs(cos) < 0.0175; // ≈ 1°
    if ((orthogonal && !all) || Math.abs(cross) < 1e-6) {
      pts.push(p);
      continue;
    }
    // innere Ecke: Gehrungspunkt auf der Innenseite der Drehung (links bei Linksdrehung)
    const s = cross > 0 ? 1 : -1;
    const nIn = { x: -dIn.y, y: dIn.x };
    const nOut = { x: -dOut.y, y: dOut.x };
    const kk = 1 + dot(nIn, nOut);
    const inner = { x: p.x + (s * h * (nIn.x + nOut.x)) / kk, y: p.y + (s * h * (nIn.y + nOut.y)) / kk };
    const eIn = dot(sub(inner, p), dIn); // ≤ 0: Teilstück endet vor dem Knick
    const eOut = dot(sub(inner, p), dOut); // ≥ 0: nächstes beginnt nach dem Knick
    const end = { x: p.x + dIn.x * eIn, y: p.y + dIn.y * eIn };
    parts.push({ ...block, centerline: [...pts, end], partyEnds: { start: startParty, end: true } });
    start = { x: p.x + dOut.x * eOut, y: p.y + dOut.y * eOut };
    pts = [start];
    startParty = true;
  }
  if (!parts.length) return [block];
  pts.push(cl[cl.length - 1]!);
  parts.push({ ...block, centerline: pts, partyEnds: { start: startParty, end: block.partyEnds?.end ?? false } });
  // Teilstücke unter 6 m Länge tragen keinen Grundriss und bleiben frei
  return parts.filter((b) => len(sub(b.centerline[b.centerline.length - 1]!, b.centerline[0]!)) >= 6);
}

/** Block → ein oder mehrere Generator-Eingaben (schiefe Ecken geteilt, siehe splitObliqueCorners). */
export function blockToGenInputs(block: BlockGeometry, project: ProjectSettings): { ok: true; parts: (Extract<AdapterResult, { ok: true }> & { skew?: SkewBend[] })[]; split: boolean; skewed?: boolean } | { ok: false; reason_de: string } {
  // E5 (Nutzer 11.11.2026): leicht schiefe Knicke werden rechtwinklig gerechnet und danach zurückgedreht (Trapezwohnung)
  if (project.splitCorners !== 'all') {
    const r = rectifyBends(block);
    if (r) {
      const a = blockToGenInput(r.block, project);
      if (a.ok) return { ok: true, parts: [{ ...a, skew: r.bends }], split: false, skewed: true };
    }
  }
  const pieces = splitObliqueCorners(block, project.splitCorners === 'all');
  const parts: Extract<AdapterResult, { ok: true }>[] = [];
  for (const b of pieces) {
    const a = blockToGenInput(b, project);
    if (!a.ok) return a;
    parts.push(a);
  }
  if (!parts.length) return { ok: false, reason_de: 'Teilstücke zu kurz' };
  // geteilt auch dann, wenn ein kurzes Reststück an einem schiefen Knick weggelassen wurde
  const changed = pieces.length > 1 || pieces[0] !== block;
  return { ok: true, parts, split: changed };
}
