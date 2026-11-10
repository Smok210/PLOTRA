/**
 * Bedingungs-Compiler (design/strategie-engine.md §5.1, Kritik Recht R11): Bedingungsbäume {all|any} über Klauseln
 * {f, op, v} werden zu reinen Funktionen über den Situationsmerkmalen. Jede Klausel ist 'wahr', 'falsch', 'knapp'
 * (numerisch, Grenze um höchstens δ verfehlt) oder 'unbekannt' (Merkmal null).
 *
 * δ = 10 % der Grenze, mindestens 0,25 m (Längen) bzw. 3° (Winkel) [ANNAHME §5.1]; Zählmerkmale (n_*, zimmer_de)
 * und kategoriale Merkmale kennen kein „knapp“. δ misst nur den Abstand zu KATALOGSCHWELLEN (R11), „eingeschränkt“ ist
 * eine Klasse (Fit 0,5) – nach der Größe von δ wird nie sortiert.
 */
import { fmtNum } from '@/core';
import type { CondClause, CondNode } from './catalog';

export type FeatureValue = number | boolean | string | null;
export type Features = Readonly<Record<string, FeatureValue>>;
export type ClauseStatus = 'wahr' | 'falsch' | 'knapp' | 'unbekannt';
export type Applicability = 'voll' | 'eingeschraenkt' | 'nicht';

export interface ClauseResult { f: string; op: string; v: unknown; value: FeatureValue; status: ClauseStatus }
export interface CondResult { status: Applicability; clauses: ClauseResult[]; /** first failing / near / unknown clause in words */ reason_de: string | null }

const NEAR_SHARE = 0.1;
const NEAR_MIN_M = 0.25;
const NEAR_MIN_DEG = 3;

/** Unit class of a feature key (decides δ and the German format). */
export function featureUnit(f: string): 'm' | 'deg' | 'm2' | 'count' | 'ratio' {
  if (f === 'zimmer_de' || f.startsWith('n_')) return 'count';
  if (f.endsWith('_deg')) return 'deg';
  if (f.endsWith('_m2')) return 'm2';
  if (f.endsWith('_m')) return 'm';
  return 'ratio';
}

/** Near-miss tolerance δ of a numeric bound (null: no near-miss for this feature). */
export function nearDelta(f: string, bound: number): number | null {
  const u = featureUnit(f);
  if (u === 'count') return null;
  const rel = NEAR_SHARE * Math.abs(bound);
  if (u === 'm') return Math.max(rel, NEAR_MIN_M);
  if (u === 'deg') return Math.max(rel, NEAR_MIN_DEG);
  return rel;
}

/** German short names of the features (rejection reasons, „Warum?“). */
export const FEATURE_DE: Readonly<Record<string, string>> = {
  geometry_class: 'Umrissklasse', lage: 'Lage', n_facade_sides: 'Fassadenseiten', facade_pair_angle_deg: 'Fassadenwinkel',
  depth_m: 'Tiefe', frontage_m: 'Front', bldg_depth_m: 'Gebäudetiefe', zimmer_de: 'Zimmerzahl', net_area_target_m2: 'Zielfläche',
  access_typology: 'Erschließung', facade_gallery_m: 'Fassade am Laubengang', is_access_terminal: 'Erschließungsende',
  entrance_facade_dist_m: 'Eingang–Fassade', rect_share: 'Rasteranteil', mrr_fill: 'Rechteckfüllung', mrr_aspect: 'Seitenverhältnis',
  n_acute_facade: 'spitze Fassadenwinkel', min_facade_angle_deg: 'kleinster Fassadenwinkel', n_obtuse_facade: 'stumpfe Fassadenknicke',
  kink_deflection_deg: 'Knickwinkel', n_reflex_obl_facade: 'schräge Innenknicke', reflex_corner_facade: 'konkave Gebäudeecke',
  n_curves_facade: 'Fassadenbögen', curved_len_m: 'Bogenlänge', curve_radius_m: 'Bogenradius', oblique_facade_m: 'schräge Fassade',
  skew_party_deg: 'Trennwandschiefe', n_local_grids: 'lokale Raster', day_facade_weight: 'Orientierung der besten Fassade',
  min_pair_weight: 'Orientierung des Fassadenpaars', best_corner_weight: 'Orientierung der besten Ecke', north_only: 'nur Nordfassaden',
  facade_surplus_m: 'Fassadenüberschuss', shaft_central: 'Schacht zentral', shaft_at_facade: 'Schacht an der Fassade',
  core_nonortho_m: 'schräge Kernkontur', bldg_form: 'Gebäudeform', obstacle_inside: 'Hindernis innen', head_slot: 'Kopflage',
  floor_role: 'Geschossrolle', funding: 'Förderprofil', no_walk_through: 'Durchgangszimmer-Regel', kitchen_mode: 'Küchenmodus',
  bf_required: 'Barrierefreiheit', kink_pos: 'Lage des Knicks', curve_side: 'Lage der Rundung',
};

function fmtVal(f: string, v: unknown): string {
  if (typeof v === 'number') {
    const u = featureUnit(f);
    if (u === 'count') return String(v);
    if (u === 'deg') return `${fmtNum(v, 0)}°`;
    if (u === 'm2') return `${fmtNum(v, 1)} m²`;
    if (u === 'm') return `${fmtNum(v, 2)} m`;
    return fmtNum(v, 2);
  }
  if (typeof v === 'boolean') return v ? 'ja' : 'nein';
  if (Array.isArray(v)) return v.map((x) => fmtVal(f, x)).join(' | ');
  return String(v);
}

const OP_DE: Record<string, string> = { ge: '<', gt: '≤', le: '>', lt: '≥', eq: '≠', is: '≠', in: '∉', nin: '∈' };

/** German phrase of a failing / near / unknown clause: „Front 6,80 m < 7,50 m“. */
export function clausePhrase(c: ClauseResult): string {
  const name = FEATURE_DE[c.f] ?? c.f;
  if (c.status === 'unbekannt') return `${name} nicht bestimmbar`;
  const near = c.status === 'knapp' ? ' (knapp)' : '';
  if (c.op === 'between') {
    const [lo, hi] = c.v as [number, number];
    return `${name} ${fmtVal(c.f, c.value)} außerhalb ${fmtVal(c.f, lo)}–${fmtVal(c.f, hi)}${near}`;
  }
  if (c.op === 'in' || c.op === 'nin') return `${name} „${fmtVal(c.f, c.value)}“ ${OP_DE[c.op]} {${(c.v as unknown[]).map((x) => fmtVal(c.f, x)).join(', ')}}${near}`;
  return `${name} ${fmtVal(c.f, c.value)} ${OP_DE[c.op] ?? '≠'} ${fmtVal(c.f, c.v)}${near}`;
}

/** German phrase of a satisfied clause (used in the „weil …“ sentence): „Tiefe 16,00 m“. */
export function matchedPhrase(c: ClauseResult): string {
  return `${FEATURE_DE[c.f] ?? c.f} ${fmtVal(c.f, c.value)}`;
}

function numStatus(f: string, x: number, ok: boolean, bounds: number[], dist: (b: number) => number): ClauseStatus {
  if (ok) return 'wahr';
  for (const b of bounds) {
    const d = nearDelta(f, b);
    if (d !== null && dist(b) <= d + 1e-9) return 'knapp';
  }
  void x;
  return 'falsch';
}

export function evalClause(c: CondClause, features: Features): ClauseResult {
  const value = features[c.f] ?? null;
  const r = (status: ClauseStatus): ClauseResult => ({ f: c.f, op: c.op, v: c.v, value, status });
  if (value === null || value === undefined) return r('unbekannt');
  switch (c.op) {
    case 'in':
      return r(Array.isArray(c.v) && c.v.includes(value) ? 'wahr' : 'falsch');
    case 'nin':
      return r(Array.isArray(c.v) && !c.v.includes(value) ? 'wahr' : 'falsch');
    case 'is':
      return r(value === c.v ? 'wahr' : 'falsch');
    case 'eq':
      if (typeof value === 'number' && typeof c.v === 'number') {
        const v = c.v;
        return r(numStatus(c.f, value, value === v, [v], (b) => Math.abs(value - b)));
      }
      return r(value === c.v ? 'wahr' : 'falsch');
    default: {
      if (typeof value !== 'number') return r(typeof value === 'boolean' ? 'falsch' : 'unbekannt');
      if (c.op === 'between') {
        const [lo, hi] = c.v as [number, number];
        return r(numStatus(c.f, value, value >= lo && value <= hi, [value < lo ? lo : hi], (b) => Math.abs(value - b)));
      }
      const v = c.v as number;
      const ok = c.op === 'ge' ? value >= v : c.op === 'gt' ? value > v : c.op === 'le' ? value <= v : value < v;
      return r(numStatus(c.f, value, ok, [v], (b) => Math.abs(value - b)));
    }
  }
}

type Node3 = 'wahr' | 'falsch' | 'offen';

function evalNode(n: CondNode, features: Features, out: ClauseResult[]): Node3 {
  if ('all' in n) {
    const rs = n.all.map((c) => evalNode(c, features, out));
    return rs.includes('falsch') ? 'falsch' : rs.includes('offen') ? 'offen' : 'wahr';
  }
  if ('any' in n) {
    const rs = n.any.map((c) => evalNode(c, features, out));
    return rs.includes('wahr') ? 'wahr' : rs.includes('offen') ? 'offen' : 'falsch';
  }
  const c = evalClause(n, features);
  out.push(c);
  return c.status === 'wahr' ? 'wahr' : c.status === 'falsch' ? 'falsch' : 'offen';
}

/** Three-valued applicability of a condition tree (§5.1): voll / eingeschränkt (knapp oder unbekannt) / nicht. */
export function evalCondition(n: CondNode, features: Features): CondResult {
  const clauses: ClauseResult[] = [];
  const s = evalNode(n, features, clauses);
  const status: Applicability = s === 'wahr' ? 'voll' : s === 'offen' ? 'eingeschraenkt' : 'nicht';
  const pick = status === 'nicht' ? clauses.find((c) => c.status === 'falsch') : status === 'eingeschraenkt' ? clauses.find((c) => c.status === 'knapp' || c.status === 'unbekannt') : undefined;
  return { status, clauses, reason_de: pick ? clausePhrase(pick) : null };
}
