// Soll-Ist-Vergleich (Dok. 75 §4.1): Festsetzungen eines Baugebiets bzw. Rahmen der Umgebung gegen den Entwurf.
// Reine Funktionen (ohne Svelte, testbar). Die App zeigt nur die Abweichung; sie wertet nicht, ob sie zulässig ist.
import type { BplanZone } from './bplanTypes';
import type { Flat } from './siteMapTypes';

/** Kennwerte des Entwurfs (Statistik der Variante) */
export interface DesignFigures {
  siteArea?: number;
  /** überbaute Fläche (m²) und Geschossfläche (m²) */
  builtArea?: number;
  gfa?: number;
  grz?: number;
  gfz?: number;
  /** höchste Geschosszahl und kleinste Geschosszahl der Gebäude */
  storeysMax?: number;
  storeysMin?: number;
  /** größte Gebäudehöhe (m) */
  heightMax?: number;
  /** größte Grundfläche eines Gebäudes (m²) */
  footprintMax?: number;
  /** Anteil der Gebäudegrundflächen innerhalb der Baufenster (0..1); fehlt ohne übernommene Baufenster */
  windowShare?: number;
}

export type CompareKey = 'grz' | 'gr' | 'gfz' | 'gf' | 'storeys' | 'eaves' | 'ridge' | 'height' | 'footprint' | 'window';
/** kept: eingehalten · over: überschritten · under: unterschritten (Mindestmaß, zwingend) · open: Entwurfswert fehlt */
export type CompareState = 'kept' | 'over' | 'under' | 'open';

export interface CompareRow {
  key: CompareKey;
  /** Höchstmaß (bzw. zwingender Wert) und – bei Spannen – Mindestmaß */
  target: number;
  targetMin?: number;
  /** zwingend: jede Abweichung zählt */
  mandatory?: boolean;
  actual?: number;
  /** Abweichung in der Einheit des Werts (positiv = über dem Höchstmaß, negativ = unter dem Mindestmaß) und in Prozent des Solls */
  delta?: number;
  deltaPct?: number;
  state: CompareState;
  unit: '' | 'm' | 'm²' | '%';
  decimals: number;
}

/** Rundungsrauschen (z. B. GRZ 0,4004 gegen 0,40) nicht als Abweichung melden */
const EPS: Record<CompareRow['unit'], number> = { '': 0.005, m: 0.05, 'm²': 0.5, '%': 0.5 };

function row(key: CompareKey, unit: CompareRow['unit'], decimals: number, target: number, actual: number | undefined, opts: { min?: number; mandatory?: boolean } = {}): CompareRow {
  const base: CompareRow = { key, target, unit, decimals, state: 'open', ...(opts.min !== undefined ? { targetMin: opts.min } : {}), ...(opts.mandatory ? { mandatory: true } : {}) };
  if (actual === undefined || !Number.isFinite(actual)) return base;
  const eps = key === 'storeys' ? 0 : EPS[unit];
  let delta = 0;
  if (actual > target + eps) delta = actual - target;
  else if (opts.mandatory && actual < target - eps) delta = actual - target;
  else if (opts.min !== undefined && actual < opts.min - eps) delta = actual - opts.min;
  const ref = delta < 0 && opts.min !== undefined && !opts.mandatory ? opts.min : target;
  return { ...base, actual, delta, deltaPct: ref > 0 ? (delta / ref) * 100 : undefined, state: delta > 0 ? 'over' : delta < 0 ? 'under' : 'kept' };
}

/** Vergleich mit den Festsetzungen eines Baugebiets; nur Zeilen für erfasste Festsetzungen */
export function compareZone(zone: BplanZone, d: DesignFigures): CompareRow[] {
  const out: CompareRow[] = [];
  if (zone.grz !== undefined) out.push(row('grz', '', 2, zone.grz, d.grz));
  else if (zone.gr !== undefined) out.push(row('gr', 'm²', 0, zone.gr, d.builtArea));
  if (zone.gfz !== undefined) out.push(row('gfz', '', 2, zone.gfz, d.gfz));
  else if (zone.gf !== undefined) out.push(row('gf', 'm²', 0, zone.gf, d.gfa));
  if (zone.storeys !== undefined) {
    const kind = zone.storeysKind ?? 'max';
    // zwingend: weder mehr noch weniger; maßgeblich ist das Gebäude, das am weitesten abweicht
    if (kind === 'mandatory') {
      const far = d.storeysMax !== undefined && d.storeysMax !== zone.storeys ? d.storeysMax : (d.storeysMin ?? d.storeysMax);
      out.push(row('storeys', '', 0, zone.storeys, far, { mandatory: true }));
    } else if (kind === 'range' && zone.storeysMin !== undefined) {
      const actual = d.storeysMax !== undefined && d.storeysMax > zone.storeys ? d.storeysMax : d.storeysMin !== undefined && d.storeysMin < zone.storeysMin ? d.storeysMin : d.storeysMax;
      out.push(row('storeys', '', 0, zone.storeys, actual, { min: zone.storeysMin }));
    } else out.push(row('storeys', '', 0, zone.storeys, d.storeysMax));
  }
  // Der Entwurf kennt eine Gebäudehöhe (Flachdach: Traufe = Oberkante). Jede festgesetzte Höhe wird dagegen gestellt.
  if (zone.eavesM !== undefined) out.push(row('eaves', 'm', 1, zone.eavesM, d.heightMax));
  if (zone.ridgeM !== undefined) out.push(row('ridge', 'm', 1, zone.ridgeM, d.heightMax));
  if (zone.heightM !== undefined) out.push(row('height', 'm', 1, zone.heightM, d.heightMax));
  // überbaubare Fläche: der Entwurf soll ganz im Baufenster liegen (Mindestmaß 100 %, mit Toleranz für die Erkennung)
  if (d.windowShare !== undefined) {
    const share = Math.round(d.windowShare * 100);
    out.push(share >= WINDOW_OK_PCT ? { key: 'window', target: 100, actual: share, delta: 0, deltaPct: 0, state: 'kept', unit: '%', decimals: 0 } : { key: 'window', target: 100, actual: share, delta: share - 100, deltaPct: share - 100, state: 'under', unit: '%', decimals: 0 });
  }
  return out;
}

/** ab diesem Anteil gilt der Entwurf als im Baufenster (die erkannten Fenster sind ringsum knapp einen Meter kleiner) */
export const WINDOW_OK_PCT = 97;

export const deviations = (rows: CompareRow[]): number => rows.filter((r) => r.state === 'over' || r.state === 'under').length;

/* ------------------------------------------------------------------ */
/* Umgebung (§ 34 BauGB): Baublock und gegenüberliegende Straßenseite  */
/* ------------------------------------------------------------------ */

export interface SurroundingsInput {
  plot: Flat;
  buildings: { ring: Flat; levels?: number }[];
  streets: { pts: Flat; cls: string; bridge?: boolean; tunnel?: boolean }[];
}

export interface Surroundings {
  /** Gebäude im Vergleichsraum, davon im Baublock und gegenüber */
  count: number;
  sameBlock: number;
  opposite: number;
  /** Gebäude mit Geschossangabe und deren Spanne */
  withLevels: number;
  /** Geschosszahl je Gebäude mit Angabe (für die Verteilung im Blatt „Nachbarschaft“) */
  levels?: number[];
  storeysMin?: number;
  storeysMax?: number;
  storeysMedian?: number;
  /** Grundfläche je Gebäude (m²) */
  footprintMin?: number;
  footprintMax?: number;
  footprintMedian?: number;
}

/** Straßen, die einen Baublock begrenzen (Fuß- und Radwege, Treppen, Zufahrten teilen ihn nicht) */
const BLOCK_STREETS = new Set(['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'pedestrian']);
/** gegenüberliegende Straßenseite: höchstens so weit vom Grundstück (m) */
export const OPPOSITE_MAX_M = 60;
/** Baublock: höchstens so weit vom Grundstück (m) – große Blöcke nicht bis ans Ende werten */
export const BLOCK_MAX_M = 150;
/** Nebengebäude (Garagen, Schuppen) prägen den Rahmen nicht */
export const MIN_FOOTPRINT_M2 = 40;

type P = [number, number];
const pts = (f: Flat): P[] => {
  const out: P[] = [];
  for (let i = 0; i + 1 < f.length; i += 2) out.push([f[i], f[i + 1]]);
  return out;
};
const area = (r: P[]): number => {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const [x1, y1] = r[i];
    const [x2, y2] = r[(i + 1) % r.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
};
const centroid = (r: P[]): P => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
function nearestOnRing(p: P, ring: P[]): { at: P; d: number } {
  let best: { at: P; d: number } = { at: ring[0], d: Infinity };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    const q: P = [a[0] + t * dx, a[1] + t * dy];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < best.d) best = { at: q, d };
  }
  return best;
}
const inside = (p: P, ring: P[]): boolean => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const cross = (a: P, b: P, c: P, d: P): boolean => {
  const o = (p: P, q: P, r: P) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
};
const median = (v: number[]): number | undefined => {
  if (!v.length) return undefined;
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * Rahmen der Umgebung: Gebäude im selben Baublock (die Verbindung zum Grundstück kreuzt keine Straße) und auf der
 * gegenüberliegenden Straßenseite (kreuzt genau eine Straße, höchstens OPPOSITE_MAX_M entfernt). Gebäude auf dem Grundstück
 * selbst und Nebengebäude unter MIN_FOOTPRINT_M2 zählen nicht.
 */
export function surroundingsOf(input: SurroundingsInput): Surroundings | null {
  const plot = pts(input.plot);
  if (plot.length < 3) return null;
  const segs: [P, P][] = [];
  const names: number[] = [];
  input.streets.forEach((s, si) => {
    if (!BLOCK_STREETS.has(s.cls) || s.bridge || s.tunnel) return;
    const p = pts(s.pts);
    for (let i = 0; i + 1 < p.length; i++) {
      segs.push([p[i], p[i + 1]]);
      names.push(si);
    }
  });
  const levels: number[] = [];
  const foot: number[] = [];
  let sameBlock = 0;
  let opposite = 0;
  for (const b of input.buildings) {
    const ring = pts(b.ring);
    if (ring.length < 3) continue;
    const a = area(ring);
    if (a < MIN_FOOTPRINT_M2) continue;
    const c = centroid(ring);
    if (inside(c, plot)) continue;
    const near = nearestOnRing(c, plot);
    if (near.d > BLOCK_MAX_M) continue;
    // Zahl der gekreuzten Straßen (ein Straßenzug zählt einmal, auch wenn mehrere seiner Abschnitte gekreuzt werden)
    const hit = new Set<number>();
    segs.forEach(([p, q], i) => cross(c, near.at, p, q) && hit.add(names[i]));
    if (hit.size === 0) sameBlock++;
    else if (hit.size === 1 && near.d <= OPPOSITE_MAX_M) opposite++;
    else continue;
    foot.push(a);
    if (b.levels !== undefined && b.levels >= 1) levels.push(Math.round(b.levels));
  }
  const count = sameBlock + opposite;
  if (!count) return { count: 0, sameBlock: 0, opposite: 0, withLevels: 0 };
  return {
    count,
    sameBlock,
    opposite,
    withLevels: levels.length,
    levels: [...levels].sort((a, b) => a - b),
    ...(levels.length ? { storeysMin: Math.min(...levels), storeysMax: Math.max(...levels), storeysMedian: median(levels) } : {}),
    footprintMin: Math.min(...foot),
    footprintMax: Math.max(...foot),
    footprintMedian: median(foot),
  };
}

/** Vergleich mit dem Rahmen der Umgebung: Geschosszahl und Grundfläche je Gebäude (Maß der baulichen Nutzung nach § 34) */
export function compareSurroundings(s: Surroundings, d: DesignFigures): CompareRow[] {
  const out: CompareRow[] = [];
  if (s.storeysMax !== undefined) out.push(row('storeys', '', 0, s.storeysMax, d.storeysMax, { min: s.storeysMin }));
  if (s.footprintMax !== undefined) out.push(row('footprint', 'm²', 0, s.footprintMax, d.footprintMax));
  // nur das Überschreiten des Rahmens zählt hier als Abweichung; kleinere Gebäude fügen sich ein
  return out.map((r) => (r.state === 'under' ? { ...r, state: 'kept', delta: 0, deltaPct: 0 } : r));
}

/* ------------------------------------------------------------------ */
/* Baufenster: Anteil des Entwurfs innerhalb                           */
/* ------------------------------------------------------------------ */

const distToRing = (p: P, ring: P[]): number => nearestOnRing(p, ring).d;

/**
 * Anteil der Gebäudegrundflächen, der in einem Baufenster liegt (0..1). Abgetastet im Raster von `step` Metern; ein Punkt
 * zählt auch, wenn er höchstens `tol` Meter neben einem Fenster liegt (Linienstärke und Erkennung). Ohne Gebäude: undefined.
 */
export function windowShare(buildings: P[][], windows: P[][], step = 1, tol = 1): number | undefined {
  let all = 0;
  let inWin = 0;
  for (const b of buildings) {
    if (b.length < 3) continue;
    const xs = b.map((p) => p[0]);
    const ys = b.map((p) => p[1]);
    for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) {
      for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) {
        const p: P = [x, y];
        if (!inside(p, b)) continue;
        all++;
        if (windows.some((w) => inside(p, w) || distToRing(p, w) <= tol)) inWin++;
      }
    }
  }
  return all ? inWin / all : undefined;
}
