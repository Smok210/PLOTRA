// Fassadenregeln (Planimetric-Idee, Dok. 85 §3): Öffnungen nach Muster abwandeln – „Balkon an jeder 2. Achse, versetzt“, „Loggia im
// obersten Geschoss“, „keine Fenster an den Enden“. Eine Regel = Aktion + Ziel (welche Geschosse / Achsen) + Muster über Achse und
// Geschoss. Sie wirkt auf die Wohnöffnungen (Fenster, Fenstertüren, Glastüren) – aus dem Grundriss wie aus dem Achsraster der
// Proxy-Fassade (facade3d.ts proxyLayout); Schaufenster, Hauseingänge und Treppenhausfenster bleiben. Die letzte zutreffende Regel
// gewinnt. Alles deterministisch: „zufällig“ ist ein fester Hash aus Startwert, Fassadenlinie, Achse und Geschoss.
//
// Achsen: je Fassadenlinie (gleiche Normale und Flucht) die Öffnungen nach ihrer Lage von links nach rechts (von außen gesehen),
// nahe beieinander liegende Mitten (< 0,3 m) bilden eine Achse. Geschoss 0 = Erdgeschoss.
import type { PtM } from '../workspace/floorPlanDto';

export type RuleAction = 'balcony' | 'loggia' | 'bay' | 'winterGarden' | 'french' | 'window' | 'none';
export const RULE_ACTIONS: readonly RuleAction[] = ['balcony', 'loggia', 'bay', 'winterGarden', 'french', 'window', 'none'];
export const RULE_ACTION_LABEL: Readonly<Record<RuleAction, string>> = { balcony: 'Balcony', loggia: 'Loggia', bay: 'Bay window', winterGarden: 'Winter garden', french: 'French window', window: 'Window', none: 'No opening' };

export type RuleTarget = 'all' | 'ground' | 'typical' | 'top' | 'ends';
export const RULE_TARGETS: readonly RuleTarget[] = ['all', 'ground', 'typical', 'top', 'ends'];
export const RULE_TARGET_LABEL: Readonly<Record<RuleTarget, string>> = { all: 'All floors', ground: 'Ground floor', typical: 'Typical floors', top: 'Top floor', ends: 'Building ends' };

export type RulePattern = 'all' | 'alternate' | 'checker' | 'everyN' | 'rowsN' | 'stagger' | 'random';
export const RULE_PATTERNS: readonly RulePattern[] = ['all', 'alternate', 'checker', 'everyN', 'rowsN', 'stagger', 'random'];
export const RULE_PATTERN_LABEL: Readonly<Record<RulePattern, string>> = {
  all: 'Every axis',
  alternate: 'Every other axis',
  checker: 'Checkerboard',
  everyN: 'Every n-th axis',
  rowsN: 'Every n-th floor',
  stagger: 'Staggered',
  random: 'Random'
};
/** Muster mit Schrittweite n */
export const patternHasN = (p: RulePattern): boolean => p === 'everyN' || p === 'rowsN' || p === 'stagger';

export interface FacadeRule {
  id: string;
  action: RuleAction;
  target: RuleTarget;
  pattern: RulePattern;
  /** Schrittweite (everyN, rowsN, stagger), 2–12 */
  n?: number;
  /** Versatz des Musters (Achsen bzw. Geschosse), 0 … n−1 */
  offset?: number;
  /** Anteil der Treffer bei „zufällig“, 0–1 */
  share?: number;
  /** Startwert bei „zufällig“ */
  seed?: number;
  /** ausgeschaltet = false */
  on?: boolean;
}

/** Zelle des Rasters: Achse auf ihrer Fassadenlinie und Geschoss */
export interface RuleCell {
  axis: number;
  axes: number;
  row: number;
  rows: number;
  /** Kennung der Fassadenlinie (für „zufällig“) */
  line: string;
}

const clampInt = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);

/** gespeicherte Regeln prüfen (fremde Daten): höchstens 12, nur gültige Werte */
export function cleanRules(v: unknown): FacadeRule[] {
  if (!Array.isArray(v)) return [];
  const out: FacadeRule[] = [];
  for (const r of v as FacadeRule[]) {
    if (!r || typeof r !== 'object' || !RULE_ACTIONS.includes(r.action) || !RULE_TARGETS.includes(r.target) || !RULE_PATTERNS.includes(r.pattern)) continue;
    const q: FacadeRule = { id: String(r.id ?? `r${out.length}`).slice(0, 40), action: r.action, target: r.target, pattern: r.pattern };
    if (patternHasN(r.pattern)) {
      q.n = clampInt(r.n, 2, 12, 2);
      q.offset = clampInt(r.offset, 0, q.n - 1, 0);
    } else if (r.pattern === 'alternate' || r.pattern === 'checker') q.offset = clampInt(r.offset, 0, 1, 0);
    if (r.pattern === 'random') {
      q.share = typeof r.share === 'number' && Number.isFinite(r.share) ? Math.min(1, Math.max(0, r.share)) : 0.3;
      q.seed = clampInt(r.seed, 0, 99999, 1);
    }
    if (r.on === false) q.on = false;
    out.push(q);
    if (out.length >= 12) break;
  }
  return out;
}

/** FNV-1a mit Durchmischung → [0, 1) (wie proxyHash in facade3d.ts; hier eigenständig, damit das Modul ohne three auskommt) */
export function ruleHash(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Trifft das Ziel der Regel die Zelle? (Erdgeschoss, Regelgeschosse, oberstes Geschoss, Achsen an den Enden der Fassadenlinie) */
export function targetMatches(target: RuleTarget, c: RuleCell): boolean {
  switch (target) {
    case 'all':
      return true;
    case 'ground':
      return c.row === 0;
    case 'top':
      return c.row === c.rows - 1 && c.rows > 1;
    case 'typical':
      return c.row > 0 && c.row < c.rows - 1;
    case 'ends':
      return c.axis === 0 || c.axis === c.axes - 1;
  }
}

/** Trifft das Muster der Regel die Zelle? */
export function patternMatches(r: Pick<FacadeRule, 'pattern' | 'n' | 'offset' | 'share' | 'seed'>, c: RuleCell): boolean {
  const off = r.offset ?? 0;
  const n = Math.max(2, r.n ?? 2);
  switch (r.pattern) {
    case 'all':
      return true;
    case 'alternate':
      return mod(c.axis - off, 2) === 0;
    case 'checker':
      return mod(c.axis + c.row - off, 2) === 0;
    case 'everyN':
      return mod(c.axis - off, n) === 0;
    case 'rowsN':
      return mod(c.row - off, n) === 0;
    case 'stagger':
      // jede n-te Achse, je Geschoss um eine Achse weiter (Diagonale); n = 2 entspricht dem Schachbrett
      return mod(c.axis - c.row - off, n) === 0;
    case 'random':
      return ruleHash(`${r.seed ?? 1}|${c.line}|${c.axis}|${c.row}`) < (r.share ?? 0.3);
  }
}

/** Aktion für eine Zelle: die letzte eingeschaltete Regel, deren Ziel und Muster zutreffen; null = keine Regel */
export function ruleActionAt(rules: readonly FacadeRule[], c: RuleCell): RuleAction | null {
  let act: RuleAction | null = null;
  for (const r of rules) if (r.on !== false && targetMatches(r.target, c) && patternMatches(r, c)) act = r.action;
  return act;
}

/**
 * Achsen der Öffnungen eines Abschnitts: je Öffnung die Fassadenlinie (Normale und Flucht, auf 0,25 m gerundet), die Achse auf ihr
 * (von außen gesehen links → rechts), die Zahl der Achsen der Linie und der Abstand zur nächsten Achse (`gap`, sonst Infinity).
 */
export function openingAxes(openings: readonly { a: PtM; b: PtM; n: PtM }[]): { line: string; axis: number; axes: number; gap: number }[] {
  const info = openings.map((o) => {
    const nl = Math.hypot(o.n.x, o.n.y) || 1;
    const n = { x: o.n.x / nl, y: o.n.y / nl };
    const c = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
    // von außen gesehen nach rechts: Normale um −90° gedreht
    const r = { x: n.y, y: -n.x };
    const ang = Math.round((Math.atan2(n.y, n.x) * 180) / Math.PI / 2) * 2;
    const line = `${mod(ang, 360)}@${Math.round((c.x * n.x + c.y * n.y) / 0.25)}`;
    return { line, s: c.x * r.x + c.y * r.y };
  });
  const byLine = new Map<string, number[]>();
  for (const i of info) (byLine.get(i.line) ?? byLine.set(i.line, []).get(i.line)!).push(i.s);
  const axesOf = new Map<string, number[]>();
  for (const [k, ss] of byLine) {
    const sorted = [...ss].sort((a, b) => a - b);
    const centers: number[] = [];
    for (const s of sorted) if (!centers.length || s - centers[centers.length - 1]! > 0.3) centers.push(s);
    axesOf.set(k, centers);
  }
  return info.map((i) => {
    const centers = axesOf.get(i.line)!;
    let best = 0;
    centers.forEach((c, k) => {
      if (Math.abs(c - i.s) < Math.abs(centers[best]! - i.s)) best = k;
    });
    // Abstand zur nächsten Achse der Linie (Breite für Balkon und Loggia)
    const gap = Math.min(best > 0 ? centers[best]! - centers[best - 1]! : Infinity, best + 1 < centers.length ? centers[best + 1]! - centers[best]! : Infinity);
    return { line: i.line, axis: best, axes: centers.length, gap };
  });
}

let ruleSeq = 0;
/** neue Regel mit eindeutiger Kennung */
export function newRule(partial: Partial<FacadeRule> = {}): FacadeRule {
  return { id: `r${Date.now().toString(36)}${(ruleSeq++).toString(36)}`, action: 'balcony', target: 'typical', pattern: 'alternate', ...partial };
}
