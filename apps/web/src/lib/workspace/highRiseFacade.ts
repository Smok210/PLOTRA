// Hochhaus und Fassade (Dok. 81 Phase E, Rest): was die Hochhausrichtlinie von der Fassade verlangt und was die gestaltete Fassade
// davon erfüllt.
//
// - Baustoffe (Nr. 3.1, 3.4, 3.5): Außenwände und Bekleidungen nichtbrennbar – Holzbekleidung ist im Hochhaus ausgeschlossen. Die
//   Fassaden-Oberfläche bietet die Holzstile und Holzwände dort nicht an; eine ältere Gestaltung mit Holz meldet das Blatt.
// - Zellenbauweise ohne Sprinkler (Nr. 8.1 Nr. 3): je Geschoss ein feuerbeständiger Wandstreifen von 1 m zwischen den Öffnungen
//   übereinander oder eine 1 m auskragende Platte. Gemessen an der Fassade aus dem Grundriss: von der Oberkante einer Öffnung bis zur
//   Unterkante der Öffnung im Geschoss darüber (gleiche Wandfläche, Überdeckung in der Breite). Ein Balkon oder Laubengang darüber,
//   der vor der ganzen Öffnungsbreite mindestens 1 m vorkragt, ersetzt den Streifen.

import { FACADE_STYLES, SCOPES, type ResolvedDesign } from '../scene/facadeDesign';
import type { FacadeRecord } from '../scene/facade3d';

/** Wandmaterialien aus Holz (brennbar) */
export const TIMBER_WALLS: ReadonlySet<string> = new Set(['timber', 'timber_grey']);
/** Stile mit Holzwand – im Hochhaus gesperrt */
export const TIMBER_STYLES: ReadonlySet<string> = new Set(FACADE_STYLES.filter((s) => TIMBER_WALLS.has(s.wall) || Object.values(s.preset?.scopes ?? {}).some((x) => !!x?.wall && TIMBER_WALLS.has(x.wall))).map((s) => s.id));

/** Holzwände einer Gestaltung (Gebäude, Zonen, Seiten) */
export function timberWallsOf(d: Pick<ResolvedDesign, 'wall' | 'scopes'>): string[] {
  const ws = [d.wall, ...SCOPES.flatMap((s) => (d.scopes[s]?.wall ? [d.scopes[s]!.wall!] : []))];
  return [...new Set(ws.filter((w) => TIMBER_WALLS.has(w)))];
}

/** Öffnungen, über und unter denen der Streifen gemessen wird (Türen ins Haus und Treppenhausfenster nicht) */
const CELL_OPENINGS: ReadonlySet<string> = new Set(['window', 'french', 'glassDoor', 'shop']);
/** Platte über der Öffnung zählt, wenn sie mindestens so weit vor der Rohbaukante liegt (m) */
const SLAB_REACH = 0.95;

type PtM = { x: number; y: number };
const dot = (p: PtM, q: PtM) => p.x * q.x + p.y * q.y;
const inRing = (p: PtM, r: readonly PtM[]): boolean => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};

export interface ParapetResult {
  /** gemessene Öffnungspaare übereinander */
  pairs: number;
  /** davon mit Streifen unter `need` und ohne Platte darüber */
  short: number;
  /** kleinster Streifen ohne Platte (m); null ohne Paar */
  min: number | null;
  /** kleinster Streifen überhaupt (m), auch wo eine Platte ihn ersetzt */
  minAny: number | null;
  /** Paare, die nur dank Balkon oder Laubengang erfüllt sind */
  bySlab: number;
}

/** Wandstreifen zwischen Öffnungen übereinander (Nr. 8.1 Nr. 3) an der Fassade aus dem Grundriss */
export function parapetCheck(rec: Pick<FacadeRecord, 'openings' | 'slabs'>, need = 1): ParapetResult {
  const os = rec.openings.filter((o) => CELL_OPENINGS.has(o.kind));
  let pairs = 0, short = 0, bySlab = 0;
  let min: number | null = null, minAny: number | null = null;
  for (const lo of os) {
    // Öffnung darüber: gleiche Wandebene, nächstes Geschoss, überdeckt in der Breite
    let gap = Infinity;
    for (const up of os) {
      if (up === lo || up.floorZ <= lo.floorZ + 0.5 || up.floorZ > lo.floorZ + 6) continue;
      if (dot(lo.n, up.n) < 0.995 || Math.abs(dot({ x: up.a.x - lo.a.x, y: up.a.y - lo.a.y }, lo.n)) > 0.08) continue;
      const s = dot({ x: up.a.x - lo.a.x, y: up.a.y - lo.a.y }, lo.u);
      if (Math.min(lo.L, s + up.L) - Math.max(0, s) < 0.1) continue;
      gap = Math.min(gap, up.z0 - lo.z1);
    }
    if (!Number.isFinite(gap)) continue;
    pairs++;
    minAny = minAny === null ? gap : Math.min(minAny, gap);
    if (gap >= need - 1e-6) continue;
    // Platte (Balkon, Laubengang) zwischen den Öffnungen, die vor der ganzen Breite mindestens 1 m vorkragt
    const probe = [0.1, 0.5, 0.9].map((f) => {
      const x = Math.min(lo.L - 0.05, Math.max(0.05, lo.L * f));
      return { x: lo.a.x + lo.u.x * x + lo.n.x * SLAB_REACH, y: lo.a.y + lo.u.y * x + lo.n.y * SLAB_REACH };
    });
    const slab = rec.slabs.some((sl) => sl.z >= lo.z1 - 0.05 && sl.z <= lo.z1 + gap + 0.6 && probe.every((p) => inRing(p, sl.ring)));
    if (slab) { bySlab++; continue; }
    short++;
    min = min === null ? gap : Math.min(min, gap);
  }
  return { pairs, short, min, minAny, bySlab };
}

export interface HighRiseFacadeCheck {
  /** Holzwände der Gestaltung */
  timber: string[];
  parapet: ParapetResult;
}

export function highRiseFacadeCheck(rec: Pick<FacadeRecord, 'openings' | 'slabs'>, design: Pick<ResolvedDesign, 'wall' | 'scopes'>, need = 1): HighRiseFacadeCheck {
  return { timber: timberWallsOf(design), parapet: parapetCheck(rec, need) };
}
