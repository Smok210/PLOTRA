/**
 * Grundrisse für Staffelgeschosse (Dok. 118). Ein Staffelgeschoss des Geschossstapels (stack.ts, `{ type: 'staffel' }`) bekommt je
 * Hausabschnitt einen eigenen Lauf des Grundrissgenerators:
 *
 *  - Umriss: das zurückgesprungene Rechteck des Abschnitts (wie floorOutlines), als Mittellinie + Tiefe im Blockrahmen;
 *  - Kerne: genau die der Teilung des Regelgeschosses (Treppe und Aufzug stehen übereinander). Ragt ein Kern aus dem Rechteck (Kern an
 *    der Fassade, Staffel auf dieser Seite), gehört er trotzdem zum Geschoss – der Generator plant dann um den festen Kern
 *    (`cores` → BlockGeometry.staffel, der Adapter vereinigt Umriss und Kerne);
 *  - Teilung: Stufe A die Felder des Regelgeschosses, auf den Umriss beschnitten und zu weniger, größeren Wohnungen zusammengelegt
 *    (nur Spänner, Kerne im Rechteck); Stufe B (Teilung.alt) nur die Kerne, freie Suche des Generators.
 *
 * Gerade Abschnitte (zwei Mittellinienpunkte, gleiche Tiefe, ohne Gelenk, plastische Fassade, Knoten oder Eckkern) gehen als Rechteck
 * an den Generator (`mode` 'rect', Stufen A und B). Alle übrigen – Ecken, Knoten, Eckkerne, Gelenke, plastische Fassaden, Tiefe je
 * Schenkel – als Vieleck (`mode` 'poly'): Umriss = Staffelumriss des Abschnitts, freie Suche um die Kerne; Abschnitte ohne eigenen Kern
 * (kurze Stücke am Knoten, die das Regelgeschoss über den Kern des Nachbarn erschließt) gehören zum Vieleck dieses Nachbarn (`covers`).
 * Stapel nur aus Staffeloperationen.
 */
import polygonClipping from 'polygon-clipping';
import { add, dist, dot, ensureCCW, mul, norm, pointInPolygonTol, polygonArea, sub, type V } from './geometry.js';
import { mergeTeilungFields, sharedEdgeLength } from './handTeilung.js';
import { cornerFieldType } from './cornerDivision.js';
import { UNIT_SIZES } from './typologies.js';
import { blockOutline, floorOutlines, footprintOutline, opsForBlock, stackOps, staffelBaseTeilung, staffelKeepOp, staffelKeptEdges, staffelOnly, STAFFEL_MIN_ROOM_DEPTH, withCores } from './stack.js';
export { STAFFEL_MIN_ROOM_DEPTH };
import type { Teilung, TeilungField } from './floorplan.js';
import type { Building } from './types.js';
import type { StackOp } from './stack.js';
import { planBlock } from './floorplan.js';
import { getVariant } from './typologies.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from './defaults.js';
import { hasMitre } from './mitre.js';
import { fanDivision } from './fan.js';
import { FUGE_ID, unitTypeForArea } from './knot.js';

/** Abschnittsnummer des Staffelgeschosses: STAFFEL_BLOCK + Abschnitt (Grundriss-Auftrag, Bearbeitung), wie EG 1000 und UG 2000 */
export const STAFFEL_BLOCK = 3000;
export const isStaffelBlock = (blockIndex: number): boolean => blockIndex >= STAFFEL_BLOCK && blockIndex < STAFFEL_BLOCK + 1000;

/** kleinste Tiefe und Länge eines Staffelgeschosses mit Wohnungen (m) */
export const STAFFEL_MIN_DEPTH = 7.5;
export const STAFFEL_MIN_LENGTH = 6;
/** Wohnungen im Staffelgeschoss: Felder unter dieser Bruttofläche werden mit dem Nachbarn zusammengelegt (m²) */
const MIN_FIELD_M2 = 55;

/** Laubengang: Achsmaß zwischen Kernrückseite und zurückgesetzter Fassade, ab dem der Generator hinter dem Kern plant (2,20 m licht +
 *  Wände + Kernzuschlag; 10,5 m tiefer Laubengang: bis 2,35 m Rücksprung) */
const GALLERY_BEHIND_MIN = 3.05;
/** kleinste Wohnung als Feld (m² Achsmaß): 41 m² (3,75 × 11 m) plant der Generator, 37,5 m² (3,75 × 10 m) nicht */
const MIN_UNIT_GROSS_M2 = 40;
/** … und im größten Rechteck schmaler als diese Breite (m) */
const MIN_UNIT_WIDTH = 4;
/** Wohnfläche je m² Feld (Achsmaß): Wände und Schächte abgezogen – danach richtet sich der Wohnungstyp eines Felds */
const NET_SHARE = 0.82;
/** Wohnungstyp eines Felds nach seiner Nettofläche: der kleinste Typ, dessen Höchstfläche sie fasst. Zwischen zwei Spannen (46–51 m²)
 *  also der größere – als 1 Zi verwarf der Generator 46 und 49 m² (Fläche über der Höchstfläche), als 2 Zi plant er sie. */
function netType(grossM2: number): TeilungField['unitType'] {
  const net = grossM2 * NET_SHARE;
  const asc = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'] as const;
  return asc.find((u) => net <= UNIT_SIZES[u].max) ?? '4-bed';
}
/** größtes zusammengelegtes Feld (m² Achsmaß): die größte Wohnung (5 Zi) plus 10 % für Wände – die Felder zählen brutto */
const MERGE_MAX_M2 = UNIT_SIZES['4-bed'].max * 1.1;

/** Wohnungsmix des Staffelgeschosses: größere Wohnungen (Engine-Typen: 2-bed = 3 Zi, 3-bed = 4 Zi) */
export const STAFFEL_MIX: Record<string, number> = { '1-bed': 0.15, '2-bed': 0.45, '3-bed': 0.4 };
/** Mix kleiner Staffelgeschosse: je Kern weniger als STAFFEL_SMALL_M2 Wohnfläche – zwei große Wohnungen passen dort nicht */
export const STAFFEL_MIX_SMALL: Record<string, number> = { '1-bed': 0.6, '2-bed': 0.4 };
/** Bruttofläche je Kern (ohne Kerne, m²), unter der das Staffelgeschoss den kleinen Mix bekommt */
export const STAFFEL_SMALL_M2 = 175;
/** Wohnungsmix eines Staffelblocks nach seiner Fläche je Kern */
export function staffelMixFor(s: Pick<StaffelBlock, 'outline' | 'teilung'>): Record<string, number> {
  const n = Math.max(1, s.teilung.cores.length);
  const core = s.teilung.cores.reduce((a, k) => a + polygonArea(k.rect as V[]), 0);
  return (polygonArea(s.outline as V[]) - core) / n < STAFFEL_SMALL_M2 ? STAFFEL_MIX_SMALL : STAFFEL_MIX;
}

export interface StaffelBlock {
  /** Abschnitt des Gebäudes */
  blockIndex: number;
  /** Geschosse (ab 0 = EG) mit diesem Grundriss */
  floors: number[];
  /** Mittellinie und Tiefe des zurückgesprungenen Rechtecks (gebäudelokale m) */
  centerline: [V, V];
  width: number;
  /** Teilung des Staffelgeschosses (Stufe A mit Ersatz B in `alt`, oder gleich Stufe B) */
  teilung: Teilung;
  /** Kerne der Teilung, die über das Rechteck hinausragen (gebäudelokal); leer = alle im Rechteck */
  cores: V[][];
  /** Umriss des Geschosses (Rechteck bzw. Staffelumriss ∪ Kerne), gebäudelokal */
  outline: V[];
  /** 'rect': Rechteck im Blockrahmen (Mittellinie + Tiefe); 'poly': Vieleck `outline`, freie Suche um die Kerne */
  mode: 'rect' | 'poly';
  /** Vieleck: Geschossplatte ohne herausragende Kerne (Bezug von `party`; der Adapter setzt die Kerne selbst an) */
  plate?: V[];
  /** Kanten von `plate` (Index i = Kante i → i+1), die an einen höheren Abschnitt stoßen: Trennwand ohne Fenster */
  party: number[];
  /** weitere Abschnitte ohne eigenen Kern, deren Staffelgeschoss in diesem Grundriss liegt */
  covers: number[];
}

export interface StaffelSkip {
  blockIndex: number;
  reason: 'no-staffel' | 'shape' | 'no-teilung' | 'too-small' | 'stack' | 'covered' | 'fan-core' | 'core-ring' | 'corner-compact' | 'gallery-depth';
  reason_de: string;
}

export interface StaffelResult {
  blocks: StaffelBlock[];
  skipped: StaffelSkip[];
}

const SKIP_DE: Record<StaffelSkip['reason'], string> = {
  'no-staffel': 'Dieser Abschnitt hat kein Staffelgeschoss.',
  shape: 'Der Umriss des Staffelgeschosses lässt sich nicht als ein zusammenhängendes Geschoss planen.',
  covered: 'Das Staffelgeschoss dieses Abschnitts gehört zum Grundriss des Nachbarabschnitts mit dem Treppenhaus.',
  'no-teilung': 'Der Abschnitt hat keine Wohnungsteilung.',
  'too-small': `Das Staffelgeschoss ist zu schmal oder zu kurz für Wohnungen (mindestens ${STAFFEL_MIN_DEPTH.toLocaleString('de-DE')} m tief und ${STAFFEL_MIN_LENGTH} m lang, neben dem Treppenhaus mindestens ${MIN_UNIT_WIDTH} m breit). Weniger tief oder an weniger Seiten zurücksetzen.`,
  'core-ring': `Um den Treppenkern bleiben im Staffelgeschoss auf keiner Seite ${STAFFEL_MIN_ROOM_DEPTH.toLocaleString('de-DE')} m Raumtiefe – zu wenig für Wohnräume. Weniger tief zurücksetzen, nur zwei gegenüberliegende Seiten zurücksetzen oder „Treppenhausseite bündig“ einschalten.`,
  'gallery-depth': `Laubengang: Hinter dem Treppenhaus bleiben im Staffelgeschoss weniger als ${GALLERY_BEHIND_MIN.toLocaleString('de-DE')} m – zu wenig für eine Wohnung. Weniger tief zurücksetzen.`,
  'corner-compact': 'Die Ecke des Staffelgeschosses ist zu kompakt: Der Treppenkern ragt in die Hofterrasse, und neben ihm bleiben nur kurze Schenkel ohne Erschließung. Die Hofseite nicht zurücksetzen oder weniger tief.',
  'fan-core': 'Der kleinere Umriss des Staffelgeschosses lässt sich nicht um dasselbe Treppenhaus in Wohnungen teilen.',
  stack: 'Grundrisse gibt es bisher nur für Staffelgeschosse ohne weitere Stapel-Operationen (Rücksprung, Auskragung, Drehung).',
};

const skip = (blockIndex: number, reason: StaffelSkip['reason']): StaffelSkip => ({ blockIndex, reason, reason_de: SKIP_DE[reason] });

/** Geschosse eines Abschnitts mit n Geschossen, die das Staffelgeschoss bilden (wie floorOutlines) */
export function staffelFloors(nFloors: number, floors: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < nFloors; k++) if (k >= nFloors - floors && k > 0) out.push(k);
  return out;
}

const onBoundary = (p: V, poly: V[], tol = 0.05): boolean =>
  poly.some((a, i) => {
    const b = poly[(i + 1) % poly.length]!;
    const ab = sub(b, a);
    const l2 = dot(ab, ab) || 1;
    const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
    return dist(p, add(a, mul(ab, t))) < tol;
  });

/** Rechteck im Blockrahmen (u längs, v quer) aus einem Polygon, oder null, wenn es keins ist */
function rectIn(poly: V[], o: V, ex: V, ey: V): { u0: number; u1: number; v0: number; v1: number } | null {
  const loc = poly.map((p) => ({ u: dot(sub(p, o), ex), v: dot(sub(p, o), ey) }));
  const u0 = Math.min(...loc.map((q) => q.u));
  const u1 = Math.max(...loc.map((q) => q.u));
  const v0 = Math.min(...loc.map((q) => q.v));
  const v1 = Math.max(...loc.map((q) => q.v));
  const tol = 0.02;
  const corner = (q: { u: number; v: number }) => (Math.abs(q.u - u0) < tol || Math.abs(q.u - u1) < tol) && (Math.abs(q.v - v0) < tol || Math.abs(q.v - v1) < tol);
  if (loc.length !== 4 || !loc.every(corner)) return null;
  return { u0, u1, v0, v1 };
}

const fieldArea = (f: TeilungField): number => f.rects.reduce((s, q) => s + polygonArea(q), 0);
/** Wohnungstyp an der Staffelecke nach der Nettofläche; der flache Riegel neben dem Kern wird 2 Zi statt 1 Zi (Nutzerskizze 17.12.2026) */
function cornerNetType(f: TeilungField): TeilungField['unitType'] {
  const t0 = netType(fieldArea(f));
  if (t0 === 'Studio' && fieldArea(f) >= STAFFEL_CORNER_2ZI_M2) return '1-bed';
  // L-Wohnung mit Zimmer im Streifen vor dem Kern: ab STAFFEL_CORNER_4ZI_M2 vier Zimmer, sonst wird die Wohnküche übergroß
  if (t0 === '2-bed' && f.rects.length > 1 && fieldArea(f) >= STAFFEL_CORNER_4ZI_M2) return '3-bed';
  return t0;
}

/** flaches Band: bis zu dieser Tiefe (m) gilt ein Feld als einseitiger Streifen am Flur (Nordband am Mittelflur 6,0 m, Südband
 *  8,3 m – die zusammengelegte 4-Zi-Wohnung 12,8 × 8,3 m bekam Diele + Flur von 22 m², drei Zimmer passen nicht an ihre Fassade) */
const FLAT_DEPTH_MAX_M = 9;
/** längster flacher Streifen einer Wohnung (m): länger braucht sie eine lange innenliegende Diele (Nutzer 18.12.2026) */
const FLAT_LEN_MAX_M = 12;
/** Tiefe eines Felds aus Rechteckkacheln (m): kürzeste Seite über alle Kacheln (ein schon zusammengelegtes Feld eines Bands hat
 *  mehrere Kacheln gleicher Tiefe); null bei Vielecken */
function shortSide(f: TeilungField): number | null {
  if (!f.rects.length || f.rects.some((q) => q.length !== 4)) return null;
  return Math.min(...f.rects.map((q) => Math.max(...[0, 1].map((i) => Math.min(dist(q[i]!, q[i + 1]!), dist(q[i + 1]!, q[(i + 2) % 4]!))))));
}
/**
 * Nutzer 18.12.2026 („lange, schmale, innenliegende Flure vermeiden … besonders bei dem Riegel die flache Nordwohnung“): zwei
 * Felder eines flachen Bands (Nordband am Mittelflur) nicht zu einer Wohnung über 12 m Länge zusammenlegen – die 18 × 6 m lange
 * Nordwohnung des Staffelgeschosses bekam eine Diele von 22 m²
 */
function flatMerge(a: TeilungField, b: TeilungField): boolean {
  const da = shortSide(a);
  const db = shortSide(b);
  if (da === null || db === null) return false;
  const d = Math.min(da, db);
  return d <= FLAT_DEPTH_MAX_M && Math.abs(da - db) < 0.5 && (fieldArea(a) + fieldArea(b)) / d > FLAT_LEN_MAX_M;
}

/** weniger, größere Wohnungen: kleinstes Feld mit seinem kleinsten Nachbarn am selben Kern zusammenlegen */
function mergeSmall(t: Teilung, n0: number, minFields = 2): Teilung {
  let cur = t;
  const target = Math.max(1, Math.ceil((n0 * 2) / 3));
  for (let guard = 0; guard < 20 && cur.fields.length > 1; guard++) {
    const fs = [...cur.fields].sort((a, b) => fieldArea(a) - fieldArea(b));
    if (cur.fields.length <= target && fieldArea(fs[0]!) >= MIN_FIELD_M2) break;
    // nie auf eine einzige Wohnung am Kern: dafür hat der Generator kein Grundgerüst (ANCHOR-INCOMPATIBLE, kleiner Riegel 12.12.2026)
    if (cur.fields.length <= minFields) break;
    let merged: Teilung | null = null;
    for (const a of fs) {
      const ns = cur.fields
        .filter((b) => b.id !== a.id && (b.coreId ?? null) === (a.coreId ?? null) && sharedEdgeLength(a, b) >= 1.5)
        .sort((x, y) => fieldArea(x) - fieldArea(y));
      for (const b of ns) {
        // nicht größer als die größte Wohnung (5 Zi). Bis 12.12.2026 lag die Grenze bei 4 Zi: die 4,35 m tiefe Mittelwohnung hinter dem
        // Kern blieb dann stehen und Stufe A scheiterte (Dreispänner 22 m: jetzt zwei 3-Zi-Wohnungen in 6 s statt Stufe B in 29 s)
        if (fieldArea(a) + fieldArea(b) > MERGE_MAX_M2) continue;
        if (flatMerge(a, b)) continue;
        const r = mergeTeilungFields(cur, a.id, b.id);
        if ('teilung' in r) {
          merged = r.teilung;
          break;
        }
      }
      if (merged) break;
    }
    if (!merged) break;
    cur = merged;
  }
  // Typ nach der Fläche des beschnittenen bzw. zusammengelegten Felds (wie die Eckteilung)
  const out: Teilung = { ...cur, fields: cur.fields.map((f) => ({ ...f, unitType: cornerFieldType(fieldArea(f)) })) };
  delete out.user;
  return out;
}

/** Stufe B: nur die Kerne – der Generator sucht die Wohnungen frei um die festen Kerne */
function coresOnly(t: Teilung): Teilung {
  const out: Teilung = { ...t, fields: [] };
  for (const k of ['alt', 'user', 'galleries', 'corridors', 'access', 'hochhausRoute', 'axisGrid', 'eckkern', 'knot', 'externalCores', 'noise'] as const) delete (out as unknown as Record<string, unknown>)[k];
  return out;
}

const ringOf = (r: readonly V[]): [number, number][] => ensureCCW([...r]).map((p) => [Math.round(p.x * 1e4) / 1e4, Math.round(p.y * 1e4) / 1e4]);

/** Vereinigung mehrerer Vielecke zu einem Ring (null, wenn sie zerfällt oder ein Loch hat) */
function unionRing(polys: readonly (readonly V[])[]): V[] | null {
  const ps = polys.filter((q) => q.length >= 3);
  if (!ps.length) return null;
  try {
    // Splitter (Schlitze und Löcher unter 0,05 m² an schiefen Fugen, Rundungsreste) zählen nicht; sonst noch einmal auf 5 mm gerastert
    const A = (r: [number, number][]) => Math.abs(polygonArea(r.map(([x, y]) => ({ x, y }))));
    const clean = (u: [number, number][][][]) => u.map((pg) => pg.filter((r, k) => k === 0 || A(r) >= 0.05)).filter((pg) => A(pg[0]!) >= 0.05);
    const snap = (r: [number, number][]): [number, number][] => r.map(([x, y]) => [Math.round(x * 200) / 200, Math.round(y * 200) / 200]);
    let u = clean(polygonClipping.union([ringOf(ps[0]!)], ...ps.slice(1).map((q) => [ringOf(q)])));
    if (u.length !== 1 || u[0]!.length !== 1) u = clean(polygonClipping.union([snap(ringOf(ps[0]!))], ...ps.slice(1).map((q) => [snap(ringOf(q))])));
    if (u.length !== 1 || u[0]!.length !== 1) return null;
    const pts = u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x, y }));
    // kollineare und doppelte Punkte entfernen
    const out: V[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i - 1 + pts.length) % pts.length]!;
      const b = pts[i]!;
      const c = pts[(i + 1) % pts.length]!;
      const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (dist(a, b) < 1e-3 || Math.abs(cr) < 1e-4 * Math.max(1, dist(a, b) * dist(b, c))) continue;
      out.push(b);
    }
    return out.length >= 3 ? ensureCCW(out) : null;
  } catch {
    return null;
  }
}

/** Fläche des Kerns außerhalb des Vielecks (m²) */
function outsideArea(core: readonly V[], poly: readonly V[]): number {
  try {
    const d = polygonClipping.difference([ringOf(core)], [ringOf(poly)]);
    return d.reduce((s, pg) => s + polygonArea(pg[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))), 0);
  } catch {
    return core.every((p) => pointInPolygonTol(p, poly as V[])) ? 0 : polygonArea(core as V[]);
  }
}

/** gemeinsame Kantenlänge zweier Vielecke (m) */
function sharedLength(a: readonly V[], b: readonly V[]): number {
  let s = 0;
  a.forEach((p, i) => {
    const q = a[(i + 1) % a.length]!;
    if (onBoundary(mul(add(p, q), 0.5), b as V[], 0.05) && onBoundary(p, b as V[], 0.05) && onBoundary(q, b as V[], 0.05)) s += dist(p, q);
  });
  return s;
}

/** Feld an der Staffelecke ab dieser Fläche (m² Achsmaß) als 2 Zi statt 1 Zi (Nutzerskizze 17.12.2026: 2 Zi im 4 m tiefen Riegel) */
const STAFFEL_CORNER_2ZI_M2 = 48;
/** L-Feld an der Staffelecke ab dieser Fläche (m² Achsmaß) als 4 Zi statt 3 Zi (Neustadt 17.12.2026: 3 Zi mit 102 m² und 57 m² Wohnküche) */
const STAFFEL_CORNER_4ZI_M2 = 92;
/** Streifen zwischen Kern und Fassade bis zu dieser Tiefe (m) trägt keine eigene Wohnung – er wird an der Kernmitte geteilt */
const CORE_STRIP_MAX_DEPTH = 4.5;

/**
 * Staffelecke (Nutzer 17.12.2026, Skizze): „Das schmale Stück zwischen Kern und Fassade werden Zimmer. Die Wohnungsgrenze verläuft
 * daher irgendwo in der Mitte des Kerns.“ Ein Feld aus einer Kachel, höchstens CORE_STRIP_MAX_DEPTH tief, das mit einer Langseite am
 * Kern liegt, wird quer zu seiner Länge durch die Kernmitte geteilt; jede Hälfte geht an die Wohnung, an die sie mit ihrer Stirn stößt.
 * Fehlt einer Hälfte der Nachbar, bleibt das Feld (mergeSmall legt es wie bisher zusammen).
 */
export function splitCoreStrips(fields: TeilungField[], cores: readonly (readonly V[])[]): TeilungField[] {
  let out = fields.map((f) => ({ ...f, rects: [...f.rects] }));
  const touch = (h: V[], g: TeilungField) => sharedEdgeLength({ rects: [h] } as never, g);
  for (const f0 of fields) {
    for (const r of f0.rects) {
      if (r.length !== 4) continue;
      const e0 = sub(r[1]!, r[0]!), e1 = sub(r[2]!, r[1]!);
      const l0 = Math.hypot(e0.x, e0.y), l1 = Math.hypot(e1.x, e1.y);
      const depth = Math.min(l0, l1), len = Math.max(l0, l1);
      if (depth > CORE_STRIP_MAX_DEPTH || len < 2 * depth) continue;
      const d = mul(l0 >= l1 ? e0 : e1, 1 / len);
      const n = { x: -d.y, y: d.x };
      const iv = (ps: readonly V[], ax: V) => [Math.min(...ps.map((p) => dot(p, ax))), Math.max(...ps.map((p) => dot(p, ax)))] as const;
      // Kern an der Langseite: längs mindestens 2 m gemeinsam, quer höchstens eine Wand Abstand (die Felder enden vor der Kernwand)
      const core = cores.find((c) => {
        const [a0, a1] = iv(r, d), [b0, b1] = iv(c, d), [m0, m1] = iv(r, n), [k0, k1] = iv(c, n);
        return Math.min(a1, b1) - Math.max(a0, b0) >= 2 && Math.max(k0 - m1, m0 - k1) <= 0.4 && Math.max(k0 - m1, m0 - k1) >= -0.05;
      });
      if (!core) continue;
      const c = mul(core.reduce((s, p) => add(s, p), { x: 0, y: 0 }), 1 / core.length);
      // die Kernmitte muss im Streifen liegen (sonst endet der Streifen am Kern und gehört ganz zu einer Wohnung)
      const ts = r.map((p) => dot(sub(p, c), d));
      if (Math.min(...ts) > -1 || Math.max(...ts) < 1) continue;
      const half = (sign: 1 | -1): V[] => {
        const h: V[] = [];
        for (let i = 0; i < r.length; i++) {
          const p = r[i]!, q = r[(i + 1) % r.length]!;
          const sp = sign * dot(sub(p, c), d), sq = sign * dot(sub(q, c), d);
          if (sp >= -1e-9) h.push(p);
          if ((sp > 1e-9 && sq < -1e-9) || (sp < -1e-9 && sq > 1e-9)) h.push(add(p, mul(sub(q, p), sp / (sp - sq))));
        }
        return h.map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }));
      };
      const parts = [half(1), half(-1)];
      if (parts.some((h) => h.length < 4 || polygonArea(h) < 4)) continue;
      const f = out.find((g) => g.id === f0.id)!;
      const rest: TeilungField = { ...f, rects: f.rects.filter((q) => q !== r) };
      // je Hälfte: bei der eigenen Wohnung, wenn sie an deren übrige Kacheln stößt, sonst an die Wohnung an ihrer Stirn
      const owner = parts.map((h) => {
        if (rest.rects.length && touch(h, rest) >= 1.5) return f;
        return out.filter((g) => g !== f && touch(h, g) >= 1.5).sort((x, y) => touch(h, y) - touch(h, x))[0];
      });
      if (!owner[0] || !owner[1] || owner[0] === owner[1]) continue;
      out = out.map((g) => {
        const add2 = parts.filter((_, k) => owner[k] === g);
        if (g === f) return { ...g, rects: [...rest.rects, ...add2] };
        return add2.length ? { ...g, rects: [...g.rects, ...add2] } : g;
      });
    }
  }
  return out.filter((g) => g.rects.length);
}

/**
 * Vieleck → achsparallele Rechtecke im Rahmen (ex, ey) um o: Streifen zwischen den u-Werten der Ecken, je Streifen die v-Intervalle im
 * Vieleck, gleiche Intervalle benachbarter Streifen zusammengelegt. Schräge Kanten: null (nur rechtwinklige Umrisse).
 */
function rectsOf(polys: V[][], o: V, ex: V, ey: V): V[][] | null {
  const loc = polys.map((pg) => pg.map((p) => ({ u: dot(sub(p, o), ex), v: dot(sub(p, o), ey) })));
  for (const pg of loc) for (let i = 0; i < pg.length; i++) {
    const a = pg[i]!, b = pg[(i + 1) % pg.length]!;
    if (Math.abs(a.u - b.u) > 0.01 && Math.abs(a.v - b.v) > 0.01) return null;
  }
  const us = [...new Set(loc.flat().map((q) => Math.round(q.u * 1000) / 1000))].sort((a, b) => a - b);
  const P = (u: number, v: number): V => add(o, add(mul(ex, u), mul(ey, v)));
  const strips: { u0: number; u1: number; iv: [number, number][] }[] = [];
  for (let k = 0; k + 1 < us.length; k++) {
    const u0 = us[k]!, u1 = us[k + 1]!;
    if (u1 - u0 < 0.01) continue;
    const um = (u0 + u1) / 2;
    const vs: number[] = [];
    for (const pg of loc) for (let i = 0; i < pg.length; i++) {
      const a = pg[i]!, b = pg[(i + 1) % pg.length]!;
      if (Math.abs(a.v - b.v) > 0.01) continue; // nur Kanten längs u schneiden die Senkrechte
      if ((a.u - um) * (b.u - um) < 0) vs.push(a.v);
    }
    vs.sort((a, b) => a - b);
    const iv: [number, number][] = [];
    for (let i = 0; i + 1 < vs.length; i += 2) if (vs[i + 1]! - vs[i]! > 0.01) iv.push([vs[i]!, vs[i + 1]!]);
    strips.push({ u0, u1, iv });
  }
  const out: V[][] = [];
  let open: { u0: number; u1: number; v0: number; v1: number }[] = [];
  for (const st of strips) {
    const next: typeof open = [];
    for (const [v0, v1] of st.iv) {
      const o2 = open.find((r) => Math.abs(r.u1 - st.u0) < 0.01 && Math.abs(r.v0 - v0) < 0.01 && Math.abs(r.v1 - v1) < 0.01);
      if (o2) {
        o2.u1 = st.u1;
        next.push(o2);
        open = open.filter((r) => r !== o2);
      } else next.push({ u0: st.u0, u1: st.u1, v0, v1 });
    }
    for (const r of open) out.push([P(r.u0, r.v0), P(r.u1, r.v0), P(r.u1, r.v1), P(r.u0, r.v1)]);
    open = next;
  }
  for (const r of open) out.push([P(r.u0, r.v0), P(r.u1, r.v0), P(r.u1, r.v1), P(r.u0, r.v1)]);
  return out;
}

/** Abstand der Felder der Teilung von der Außenwand (Außenkante → Feld, m), wie die Teilung des Regelgeschosses */
const FIELD_INSET_M = 0.5;

/**
 * Innenraum des Staffelgeschosses für die Felder: das Vieleck ohne einen Streifen FIELD_INSET_M an jeder zurückgesprungenen Kante (die
 * nicht auf dem Umriss des Regelgeschosses `regel` liegt) – dort steht jetzt die Außenwand. Kanten auf dem alten Umriss behalten den
 * Abstand, den die Felder schon haben.
 */
function fieldSpace(poly: V[], regel: readonly V[][]): [number, number][][][] {
  const strips: [number, number][][][] = [];
  const pc = ensureCCW([...poly]);
  pc.forEach((p, i) => {
    const q = pc[(i + 1) % pc.length]!;
    const m = mul(add(p, q), 0.5);
    if (regel.some((o) => onBoundary(m, o, 0.05))) return;
    const d = norm(sub(q, p));
    const n = mul({ x: -d.y, y: d.x }, FIELD_INSET_M); // innen (gegen den Uhrzeigersinn)
    strips.push([ringOf([sub(p, mul(d, FIELD_INSET_M)), add(q, mul(d, FIELD_INSET_M)), add(add(q, mul(d, FIELD_INSET_M)), n), add(sub(p, mul(d, FIELD_INSET_M)), n)])]);
  });
  try {
    return strips.length ? polygonClipping.difference([ringOf(pc)], ...strips) : [[ringOf(pc)]];
  } catch {
    return [[ringOf(pc)]];
  }
}

/**
 * größtes achsparalleles Rechteck (Rahmen o/ex/ey) in einem konvexen Vieleck mit einer schrägen Kante – genähert: die Hülle des Vielecks,
 * an einer Seite so weit eingerückt, dass alle Ecken innen liegen. null, wenn weniger als 60 % der Fläche bleiben (dann ist es kein
 * angeschnittenes Rechteck, sondern eine andere Form).
 */
function innerRect(poly: readonly V[], o: V, ex: V, ey: V): V[][] | null {
  const loc = poly.map((p) => ({ u: dot(sub(p, o), ex), v: dot(sub(p, o), ey) }));
  const u0 = Math.min(...loc.map((q) => q.u)), u1 = Math.max(...loc.map((q) => q.u));
  const v0 = Math.min(...loc.map((q) => q.v)), v1 = Math.max(...loc.map((q) => q.v));
  const P = (u: number, v: number): V => add(o, add(mul(ex, u), mul(ey, v)));
  const inside = (u: number, v: number) => {
    // konvex: Punkt links aller Kanten (Umlaufsinn egal – Vorzeichen gleich)
    // Abstand zur Kante mit Vorzeichen; 1 cm Toleranz (die Schnittpunkte sind auf 0,1 mm gerundet)
    const sg = Math.sign(loc.reduce((s0, a, i) => { const b = loc[(i + 1) % loc.length]!; return s0 + a.u * b.v - b.u * a.v; }, 0)) || 1;
    for (let i = 0; i < loc.length; i++) {
      const a = loc[i]!, b = loc[(i + 1) % loc.length]!;
      const l = Math.hypot(b.u - a.u, b.v - a.v);
      if (l < 1e-6) continue;
      const c = ((b.u - a.u) * (v - a.v) - (b.v - a.v) * (u - a.u)) / l;
      if (c * sg < -0.01) return false;
    }
    return true;
  };
  const ok = (a: number, b: number, c: number, d: number) => inside(a, c) && inside(b, c) && inside(b, d) && inside(a, d);
  const area = (u1 - u0) * (v1 - v0);
  let best: [number, number, number, number] | null = null;
  // je Seite einrücken, bis die vier Ecken innen liegen (2 cm Schritte)
  for (const side of [0, 1, 2, 3]) {
    let r: [number, number, number, number] = [u0, u1, v0, v1];
    for (let k = 0; k < 400 && !ok(...r); k++) {
      if (side === 0) r = [r[0] + 0.02, r[1], r[2], r[3]];
      else if (side === 1) r = [r[0], r[1] - 0.02, r[2], r[3]];
      else if (side === 2) r = [r[0], r[1], r[2] + 0.02, r[3]];
      else r = [r[0], r[1], r[2], r[3] - 0.02];
      if (r[1] - r[0] < 0.6 || r[3] - r[2] < 0.6) break;
    }
    if (!ok(...r)) continue;
    const a = (r[1] - r[0]) * (r[3] - r[2]);
    if (!best || a > (best[1] - best[0]) * (best[3] - best[2])) best = r;
  }
  if (!best || (best[1] - best[0]) * (best[3] - best[2]) < 0.6 * area) return null;
  const [a, b, c, d] = best;
  return [[P(a, c), P(b, c), P(b, d), P(a, d)]];
}

/** Feld auf den Innenraum beschneiden (Rechtecke im Rahmen); null, wenn fast nichts bleibt oder es nicht rechtwinklig ist */
function clipFieldPoly(f: TeilungField, space: [number, number][][][], o: V, ex: V, ey: V): TeilungField | null {
  let parts: V[][] = [];
  try {
    for (const rc of f.rects) {
      const r = polygonClipping.intersection([ringOf(rc)], space);
      for (const pg of r) parts.push(pg[0]!.slice(0, -1).map(([x, y]) => ({ x, y })));
    }
  } catch {
    return null;
  }
  parts = parts.filter((q) => polygonArea(q) > 0.5);
  if (!parts.length) return null;
  const big = (q: V[]) => {
    const a = q[0]!, b = q[1]!, c = q[2]!;
    return dist(a, b) >= 0.6 && dist(b, c) >= 0.6;
  };
  let rects = rectsOf(parts, o, ex, ey)?.filter(big);
  // schiefe Ecke (Dok. 130 Stufe 1): die Felder des zweiten Schenkels liegen im Rahmen ihres Arms, nicht des ersten – dann jedes
  // Rechteck des Felds in seinem eigenen Rahmen zuschneiden (an der Ecke 84°/103° blieben sonst nur die Felder des ersten Schenkels)
  if (!rects?.length) {
    const own: V[][] = [];
    for (const rc of f.rects) {
      if (rc.length < 3) return null;
      const e = norm(sub(rc[1]!, rc[0]!));
      const n = { x: -e.y, y: e.x };
      let ps: V[][] = [];
      try {
        for (const pg of polygonClipping.intersection([ringOf(rc)], space)) ps.push(pg[0]!.slice(0, -1).map(([x, y]) => ({ x, y })));
      } catch {
        return null;
      }
      ps = ps.filter((q) => polygonArea(q) > 0.5);
      if (!ps.length) continue;
      // Gehrungsstück der schiefen Ecke: schon im Regelgeschoss ein Viereck statt eines Rechtecks (der Generator nimmt es dort an)
      const quadSrc = !rectsOf([rc as V[]], rc[0]!, e, n);
      for (const q of ps) {
        // schräg angeschnitten (zurückgesprungene Fassade des anderen Schenkels): beschnittenes Viereck wie an der Gehrung, sonst größtes
        // inneres Rechteck (der Keil an der Fassade entfällt); ein unbrauchbares Teilstück fällt allein weg, nicht das ganze Feld
        const r = rectsOf([q], rc[0]!, e, n) ?? (quadSrc && q.length === 4 ? [q] : null) ?? innerRect(q, rc[0]!, e, n);
        if (r) own.push(...r.filter(big));
      }
    }
    rects = own;
  }
  if (!rects?.length) return null;
  const area = rects.reduce((sum, q) => sum + polygonArea(q), 0);
  if (area < 6) return null;
  const out: TeilungField = { ...f, rects };
  delete out.upType;
  return out;
}

/**
 * Mittellinie und Tiefe je Schenkel des Staffelgeschosses aus dessen Vieleck (ohne Kerne): je Segment der Mittellinie des
 * Regelgeschosses die beiden Längskanten des Vielecks (parallel, überlappend, innerhalb der alten Tiefe) – deren Mitte ist die neue
 * Mittellinie, deren Abstand die Tiefe; Knicke = Schnitt benachbarter Linien, Enden = Stirnkanten. null, wenn eine Seite fehlt.
 */
export function staffelCenterline(poly: readonly V[], cl: readonly V[], widths: readonly number[]): { centerline: V[]; widths: number[] } | null {
  const lines: { p: V; d: V; w: number }[] = [];
  const pc = ensureCCW([...poly]);
  for (let i = 0; i + 1 < cl.length; i++) {
    const a = cl[i]!;
    const d = norm(sub(cl[i + 1]!, a));
    const n = { x: -d.y, y: d.x };
    const len = dist(a, cl[i + 1]!);
    const h = (widths[Math.min(i, widths.length - 1)] ?? widths[0]!) / 2;
    let vR = Infinity;
    let vL = -Infinity;
    pc.forEach((p, k) => {
      const q = pc[(k + 1) % pc.length]!;
      const e = sub(q, p);
      const el = Math.hypot(e.x, e.y);
      if (el < 0.3 || Math.abs(e.x * n.x + e.y * n.y) / el > 0.01) return; // nur Längskanten
      const u0 = Math.min(dot(sub(p, a), d), dot(sub(q, a), d));
      const u1 = Math.max(dot(sub(p, a), d), dot(sub(q, a), d));
      if (Math.min(u1, len + h) - Math.max(u0, -h) < 0.5) return;
      const v = dot(sub(p, a), n);
      if (Math.abs(v) > h + 0.05) return;
      if (v < 0) vR = Math.min(vR, v);
      else vL = Math.max(vL, v);
    });
    if (!Number.isFinite(vR) || !Number.isFinite(vL) || vL - vR < 3) return null;
    lines.push({ p: add(a, mul(n, (vL + vR) / 2)), d, w: vL - vR });
  }
  if (!lines.length) return null;
  const X = (l1: { p: V; d: V }, l2: { p: V; d: V }): V | null => {
    const den = l1.d.x * l2.d.y - l1.d.y * l2.d.x;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((l2.p.x - l1.p.x) * l2.d.y - (l2.p.y - l1.p.y) * l2.d.x) / den;
    return add(l1.p, mul(l1.d, t));
  };
  // Enden: Projektion des Vielecks auf die erste bzw. letzte Linie (Stirnkanten)
  const first = lines[0]!;
  const last = lines[lines.length - 1]!;
  const pts: V[] = [add(first.p, mul(first.d, Math.min(...pc.map((p) => dot(sub(p, first.p), first.d)))))];
  for (let i = 1; i < lines.length; i++) {
    const x = X(lines[i - 1]!, lines[i]!);
    if (!x) return null;
    pts.push(x);
  }
  pts.push(add(last.p, mul(last.d, Math.max(...pc.map((p) => dot(sub(p, last.p), last.d))))));
  return { centerline: pts.map((p) => ({ x: Math.round(p.x * 1e4) / 1e4, y: Math.round(p.y * 1e4) / 1e4 })), widths: lines.map((l) => Math.round(l.w * 1e4) / 1e4) };
}

/**
 * Teilung des Staffelgeschosses mit den Regeln des Regelgeschosses (Eckmodul, Spänner …): planBlock mit Typologie und Variante des
 * Abschnitts auf Mittellinie und Tiefe des Staffelgeschosses. Gilt nur, wenn die Kerne dort liegen, wo die Kerne des Regelgeschosses
 * stehen (die Treppe läuft durch) – probiert werden beide Seiten (flipped) und beide Laufrichtungen; gerade Abschnitte rücken den Kern
 * an seine Stelle (coreAt).
 */
export function virtualTeilung(b: Pick<Building, 'detailing'>, bi: number, geom: { centerline: V[]; widths: number[] }, gables: { start: boolean; end: boolean }, cores: readonly V[][], only?: readonly number[]): Teilung | null {
  const d = b.detailing;
  if (d.type !== 'detailed') return null;
  const bl = d.blocks[bi]!;
  let units: string[];
  try {
    units = getVariant(bl.typologyId, bl.variantId).units as string[];
  } catch {
    return null;
  }
  if (!units.length) return null;
  const c = (r0: readonly V[]) => ({ x: r0.reduce((s0, p) => s0 + p.x, 0) / r0.length, y: r0.reduce((s0, p) => s0 + p.y, 0) / r0.length });
  const matches = (t: Teilung | undefined): t is Teilung =>
    // höchstens zwei Rechtecke je Feld: ein U um den Eckkern (zwei Wohnungen an der Ecke) kann der Generator nicht übernehmen
    !!t && t.fields.length > 0 && t.fields.every((f) => f.rects.length <= 2) && t.cores.length === cores.length &&
    t.cores.every((k) => cores.some((o) => dist(c(k.rect), c(o)) <= 0.3 && Math.abs(polygonArea(k.rect) - polygonArea(o as V[])) <= 0.1 * polygonArea(o as V[])));
  const w0 = geom.widths[0]!;
  const tries: { cl: V[]; ws: number[]; g: { start: boolean; end: boolean }; flipped: boolean }[] = [];
  const rev = { cl: [...geom.centerline].reverse(), ws: [...geom.widths].reverse(), g: { start: gables.end, end: gables.start } };
  for (const flipped of [!!bl.isFlipped, !bl.isFlipped]) {
    tries.push({ cl: geom.centerline, ws: geom.widths, g: gables, flipped });
    tries.push({ ...rev, flipped });
  }
  // Wohnungszahl: zuerst eine weniger als im Regelgeschoss (kleinerer Umriss, größere Wohnungen), dann gleich viele; die Typen legt die
  // Eckteilung nach der Feldfläche fest
  // Eckabschnitt (Mittellinie mit Knick): zuerst gleich viele – zwei Wohnungen hieße eine U-förmige um den Eckkern, die kein Grundgerüst trägt
  // (bei vier Wohnungen im Regelgeschoss zuerst drei)
  const counts = geom.centerline.length > 2 ? (units.length > 3 ? [units.length - 1, units.length] : [units.length, units.length - 1]) : [units.length - 1, units.length];
  const lists = (only ?? counts).filter((k) => k >= 2).map((k) => Array.from({ length: k }, (_, i) => (i % 3 === 0 ? '3-bed' : '2-bed')));
  for (const ul of lists) for (const tr of tries) {
    // gerade Spänner: Kernmitte längs der Mittellinie wie im Regelgeschoss
    const coreAt = tr.cl.length === 2 && cores.length === 1 ? dot(sub(c(cores[0]!), tr.cl[0]!), norm(sub(tr.cl[1]!, tr.cl[0]!))) : undefined;
    try {
      const pr = planBlock({
        centerline: tr.cl,
        width: tr.ws[0] ?? w0,
        ...(tr.ws.some((w) => Math.abs(w - (tr.ws[0] ?? w0)) > 1e-6) ? { widths: tr.ws } : {}),
        typologyId: bl.typologyId,
        variantId: bl.variantId,
        units: ul as never,
        numberOfFloors: bl.numberOfFloors,
        firstFloorHeight: bl.firstFloorHeight,
        floorHeight: bl.floorHeight,
        floorFunctionIds: bl.floorFunctionIds,
        startGable: tr.g.start,
        endGable: tr.g.end,
        blockIndex: bi,
        buildingId: 'staffel',
        cfg: DEFAULT_BLOCK_PLAN_CONFIG,
        flipped: tr.flipped,
        ...(coreAt !== undefined ? { coreAt } : {}),
      });
      if (matches(pr.teilung) && !pr.cornerViolations) return pr.teilung;
    } catch {
      /* nächste Fassung */
    }
  }
  return null;
}

/**
 * letzte Ersatzteilung bei herausragendem Treppenkern: nur Kerne, auf den Umriss des Staffelgeschosses zugeschnitten (der Teil vor der
 * Fassade steht auf der Terrasse und bleibt im Plan außen vor). null, wenn kein Kern herausragt oder ein Kern fast ganz draußen liegt.
 */
function clippedCores(t: Teilung, poly: readonly V[]): Teilung | null {
  let changed = false;
  const cores: Teilung['cores'] = [];
  for (const k of t.cores) {
    if (outsideArea(k.rect, poly) <= 0.05) {
      cores.push({ ...k });
      continue;
    }
    let r: [number, number][] | undefined;
    try {
      r = polygonClipping.intersection([ringOf(k.rect)], [ringOf(poly)])[0]?.[0];
    } catch {
      return null;
    }
    if (!r || r.length < 4) return null;
    const rect = ensureCCW(r.slice(0, -1).map(([x, y]) => ({ x, y })));
    if (polygonArea(rect) < 0.5 * polygonArea(k.rect as V[])) return null;
    cores.push({ ...k, rect });
    changed = true;
  }
  return changed ? { ...coresOnly(t), cores } : null;
}

/** kleinste Fläche eines Staffelvielecks mit Wohnungen (m²) */
const STAFFEL_MIN_POLY_M2 = 40;

/**
 * Staffelgeschosse eines Gebäudes mit eigenem Grundriss: je geeignetem Abschnitt Umriss, Geschosse und Teilung. null ohne
 * Staffelgeschoss (oder für nicht detaillierte Gebäude).
 */
export function staffelBlocks(b: Pick<Building, 'footprint' | 'detailing' | 'properties' | 'transformation'>): StaffelResult | null {
  const d = b.detailing;
  if (d.type !== 'detailed' || !d.blocks.length) return null;
  const ops = stackOps(b);
  const st = ops.find((o) => o.type === 'staffel');
  if (!st || st.type !== 'staffel') return null;
  const out: StaffelResult = { blocks: [], skipped: [] };
  if (!staffelOnly(ops)) {
    d.blocks.forEach((_, bi) => out.skipped.push(skip(bi, 'stack')));
    return out;
  }
  const rot = b.transformation?.rotation ?? 0;
  const width = b.footprint.type === 'polyline' ? b.footprint.width : 13;
  const outlines = d.blocks.map((bl) => blockOutline(bl, width));
  /** Staffelumriss je Abschnitt (ohne Kerne) und dessen Geschosse */
  const polyOf: (V[] | null)[] = [];
  const floorsOf: number[][] = [];
  const pending: { bi: number; poly: V[]; floors: number[]; t: Teilung }[] = [];
  const coreless: { bi: number; poly: V[]; floors: number[]; t: Teilung }[] = [];
  d.blocks.forEach((bl, bi) => {
    // Staffel je Abschnitt (Dok. 126, `blocks`): Abschnitte ohne eigene Staffel haben kein Staffelgeschoss
    const stB = opsForBlock(ops, bi).find((o): o is Extract<StackOp, { type: 'staffel' }> => o.type === 'staffel');
    if (!stB) {
      floorsOf[bi] = [];
      polyOf[bi] = null;
      return out.skipped.push(skip(bi, 'no-staffel'));
    }
    const st = stB;
    const floors = staffelFloors(bl.numberOfFloors, st.floors);
    floorsOf[bi] = floors;
    polyOf[bi] = null;
    if (!floors.length) return out.skipped.push(skip(bi, 'no-staffel'));
    // leere erste Teilung (kurzer Laubengang LG2_a 16 m: Variante passt nicht, Kern und Felder stehen in `alt`): die erste
    // Stufe der Kette nehmen, die einen Kern trägt – so plant auch das Regelgeschoss (12.12.2026)
    const t = staffelBaseTeilung(bl.teilung);
    if (!t) return out.skipped.push(skip(bi, 'no-teilung'));
    const others = outlines.filter((_, j) => j !== bi);
    const party = (a: V, c: V) => others.some((o) => onBoundary(mul(add(a, c), 0.5), o));
    // Kern an der Fassade: immer bündig (Nutzerregel 13.12.2026, staffelKeepOp)
    const keepOp = staffelKeepOp(st, outlines[bi]!, t, party);
    const keepCore = keepOp ? staffelKeptEdges(outlines[bi]!, t, keepOp, rot, party) : (t as { knot?: unknown }).knot ? () => true : null;
    const fixed = keepCore ? (a: V, c: V) => party(a, c) || keepCore(a, c) : party;
    // derselbe Umriss wie in 3D und Kennzahlen (stackParts), ohne die Kerne
    const r = floorOutlines(outlines[bi]!, bl.numberOfFloors, [st], rot, fixed);
    const poly = r.polygons[floors[0]!];
    if (!poly || poly.length < 3 || polygonArea(poly) < 1) return out.skipped.push(skip(bi, 'too-small'));
    polyOf[bi] = ensureCCW(poly);
    // alle Kanten stehen (Trennwände, bündige Seiten, Knotenmodul): das Geschoss ist das Regelgeschoss, dessen Grundriss gilt weiter
    const base = ensureCCW(outlines[bi]!);
    if (Math.abs(polygonArea(polyOf[bi]!) - polygonArea(base)) < 0.01 && polyOf[bi]!.every((p) => onBoundary(p, base, 1e-3))) {
      polyOf[bi] = null;
      return out.skipped.push(skip(bi, 'no-staffel'));
    }
    const w0 = bl.widths?.[0] ?? width;
    const straight = bl.centerline.length === 2 && !bl.relief?.length && !hasMitre(bl.mitre) && !t.knot && !t.eckkern && !t.externalCores?.length && !(bl.widths ?? []).some((w) => Math.abs(w - w0) > 0.01);
    // Fugenabschnitt B eines Knotens (eine durchgesteckte Wohnung am Treppenhaus im Keil): dieselbe Wohnung im zurückgesetzten Rechteck
    const f0 = t.fields[0];
    if (bl.typologyId === FUGE_ID && !t.knot && !t.cores.length && t.externalCores?.length && t.fields.length === 1 && f0 && bl.centerline.length === 2) {
      const [c0, c1] = bl.centerline as [V, V];
      const ex = norm(sub(c1, c0));
      const ey = { x: -ex.y, y: ex.x };
      const rc = rectIn(polyOf[bi]!, c0, ex, ey);
      if (rc && rc.v1 - rc.v0 >= STAFFEL_MIN_DEPTH - 1e-6 && rc.u1 - rc.u0 >= STAFFEL_MIN_LENGTH - 1e-6) {
        const P = (u: number, v: number): V => add(c0, add(mul(ex, u), mul(ey, v)));
        const vm = (rc.v0 + rc.v1) / 2;
        const rect = [P(rc.u0, rc.v0), P(rc.u1, rc.v0), P(rc.u1, rc.v1), P(rc.u0, rc.v1)];
        // Typ nach der Fläche wie fugeTeilung (knot.ts)
        const unitType = unitTypeForArea((rc.u1 - rc.u0 - 0.35) * (rc.v1 - rc.v0 - 0.7) * 0.85);
        const teilung: Teilung = { ...t, fields: [{ ...f0, unitType, rects: [rect], nominalAreaM2: UNIT_SIZES[unitType].nominal }] };
        for (const k of ['alt', 'user', 'axisGrid', 'noise', 'sun'] as const) delete (teilung as unknown as Record<string, unknown>)[k];
        delete teilung.fields[0]!.upType;
        out.blocks.push({ blockIndex: bi, floors, centerline: [P(rc.u0, vm), P(rc.u1, vm)], width: rc.v1 - rc.v0, teilung, cores: [], outline: rect, mode: 'rect', party: [], covers: [] });
        return;
      }
    }
    if (!t.cores.length) return void coreless.push({ bi, poly: polyOf[bi]!, floors, t });
    if (straight) {
      const [c0, c1] = bl.centerline as [V, V];
      const ex = norm(sub(c1, c0));
      const ey = { x: -ex.y, y: ex.x };
      const rc = rectIn(polyOf[bi]!, c0, ex, ey);
      if (rc) {
        if (rc.v1 - rc.v0 < STAFFEL_MIN_DEPTH - 1e-6 || rc.u1 - rc.u0 < STAFFEL_MIN_LENGTH - 1e-6) return out.skipped.push(skip(bi, 'too-small'));
        const P = (u: number, v: number): V => add(c0, add(mul(ex, u), mul(ey, v)));
        const vm = (rc.v0 + rc.v1) / 2;
        const centerline: [V, V] = [P(rc.u0, vm), P(rc.u1, vm)];
        const rect = [P(rc.u0, rc.v0), P(rc.u1, rc.v0), P(rc.u1, rc.v1), P(rc.u0, rc.v1)];
        const tol = 0.02;
        const inside = (c: V[]) => c.every((p) => {
          const u = dot(sub(p, c0), ex);
          const v = dot(sub(p, c0), ey);
          return u >= rc.u0 - tol && u <= rc.u1 + tol && v >= rc.v0 - tol && v <= rc.v1 + tol;
        });
        const out1 = t.cores.filter((c) => !inside(c.rect)).map((c) => c.rect.map((p) => ({ ...p })));
        // Kern ringsum innen und überall zu nah an der Fassade (Punkthaus rundum zurückgesetzt): kein Raum für Wohnräume
        const ring = t.cores.length === 1 && !out1.length ? (() => {
          const loc = t.cores[0]!.rect.map((p) => ({ u: dot(sub(p, c0), ex), v: dot(sub(p, c0), ey) }));
          const gaps = [Math.min(...loc.map((q) => q.u)) - rc.u0, rc.u1 - Math.max(...loc.map((q) => q.u)), Math.min(...loc.map((q) => q.v)) - rc.v0, rc.v1 - Math.max(...loc.map((q) => q.v))];
          return gaps.every((g) => g > 0.3 && g < STAFFEL_MIN_ROOM_DEPTH);
        })() : false;
        if (ring) return out.skipped.push(skip(bi, 'core-ring'));
        if (t.access && t.cores.length) {
          const cv = t.cores.flatMap((c) => c.rect.map((p) => dot(sub(p, c0), ey)));
          const coreDepth = Math.min(Math.max(...cv), rc.v1) - Math.max(Math.min(...cv), rc.v0);
          if (rc.v1 - rc.v0 - coreDepth < GALLERY_BEHIND_MIN - 1e-6) return out.skipped.push(skip(bi, 'gallery-depth'));
        }
        const stageC = out1.length ? clippedCores(t, rect) : null;
        const stageB: Teilung = { ...coresOnly(t), ...(stageC ? { alt: stageC } : {}) };
        let teilung: Teilung = stageB;
        // Stufe A: Spänner – Felder des Regelgeschosses auf den Innenraum beschnitten und zusammengelegt
        if (!t.access) {
          const space = fieldSpace(rect, [outlines[bi]!]);
          const fields = t.fields.map((f) => clipFieldPoly(f, space, c0, ex, ey)).filter((f): f is TeilungField => !!f);
          if (fields.length) {
            const a = mergeSmall({ ...t, fields }, fields.length);
            const clean: Teilung = { ...a };
            for (const k of ['alt', 'axisGrid'] as const) delete (clean as unknown as Record<string, unknown>)[k];
            teilung = { ...clean, alt: stageB };
          }
        } else {
          // Laubengang: Felder des Regelgeschosses beschnitten, Wohnungstyp nach der verbleibenden Fläche. Ohne Felder fand die freie
          // Suche am kurzen Laubengang (16 m, Kern mittig) nichts (A-04), mit ihnen in unter 1 s (12.12.2026)
          const space = fieldSpace(rect, [outlines[bi]!]);
          const fields = t.fields.map((f) => clipFieldPoly(f, space, c0, ex, ey)).filter((f): f is TeilungField => !!f);
          if (fields.length) {
            const clean: Teilung = { ...mergeSmall({ ...t, fields }, fields.length) };
            for (const k of ['alt', 'axisGrid'] as const) delete (clean as unknown as Record<string, unknown>)[k];
            teilung = { ...clean, alt: stageB };
          }
        }
        // zwei Wohnungen beiderseits des Kerns, eine davon unter MIN_UNIT_GROSS_M2: Sie lässt sich weder zusammenlegen noch verschieben
        // (Querkern 12 × 10 m bei 3 m Rücksprung: 3,75 × 10 m) – Grund statt Generatorlauf ohne Ergebnis
        const narrow = (f: TeilungField): boolean => {
          if (fieldArea(f) >= MIN_UNIT_GROSS_M2) return false;
          // größtes Rechteck des Felds (der Rest ist der Streifen vor dem Kern)
          const big = [...f.rects].sort((x, y) => polygonArea(y as V[]) - polygonArea(x as V[]))[0]!;
          const us = big.map((p) => dot(sub(p, c0), ex));
          const vs = big.map((p) => dot(sub(p, c0), ey));
          return Math.min(Math.max(...us) - Math.min(...us), Math.max(...vs) - Math.min(...vs)) < MIN_UNIT_WIDTH;
        };
        if (!t.access && teilung.fields.length === 2 && teilung.fields.some(narrow)) return out.skipped.push(skip(bi, 'too-small'));
        out.blocks.push({ blockIndex: bi, floors, centerline, width: rc.v1 - rc.v0, teilung, cores: out1, outline: out1.length ? withCores(rect, out1) : rect, mode: 'rect', party: [], covers: [] });
        return;
      }
    }
    pending.push({ bi, poly: polyOf[bi]!, floors, t });
  });
  /** Ende eines Abschnitts stößt an einen anderen Abschnitt (kein Giebel) */
  const isJoint = (bi: number, end: 'start' | 'end'): boolean => {
    const cl = d.blocks[bi]!.centerline;
    const p = end === 'start' ? cl[0]! : cl[cl.length - 1]!;
    return outlines.some((o, j) => j !== bi && onBoundary(p, o, 0.05));
  };
  // Abschnitte ohne eigenen Kern: zum Abschnitt, dessen Kern sie im Regelgeschoss erschließt (sonst längste gemeinsame Kante)
  const covers = new Map<number, number[]>();
  for (const c of coreless) {
    const ext = new Set((c.t.externalCores ?? []).map((k) => k.id));
    const cands = d.blocks
      .map((bl, j) => ({ j, bl }))
      .filter(({ j, bl }) => j !== c.bi && polyOf[j] && (bl.teilung?.cores.length ?? 0) > 0 && floorsOf[j]!.join() === c.floors.join())
      .map(({ j, bl }) => ({ j, own: bl.teilung!.cores.some((k) => ext.has(k.id)), len: sharedLength(c.poly, polyOf[j]!) }))
      .filter((x) => x.len >= 1.5)
      .sort((x, y) => Number(y.own) - Number(x.own) || y.len - x.len);
    const o = cands[0];
    if (!o) {
      out.skipped.push(skip(c.bi, 'no-teilung'));
      continue;
    }
    covers.set(o.j, [...(covers.get(o.j) ?? []), c.bi]);
    // ein gerades Rechteck mit angehängtem Stück wird zum Vieleck
    const ri = out.blocks.findIndex((x) => x.blockIndex === o.j && x.mode === 'rect');
    if (ri >= 0) {
      out.blocks.splice(ri, 1);
      pending.push({ bi: o.j, poly: polyOf[o.j]!, floors: floorsOf[o.j]!, t: d.blocks[o.j]!.teilung! });
    }
  }
  for (const pd of pending.sort((x, y) => x.bi - y.bi)) {
    const cov = covers.get(pd.bi) ?? [];
    const pt = pd.t;
    const merged = unionRing([pd.poly, ...cov.map((j) => polyOf[j]!)]);
    if (!merged) {
      out.skipped.push(skip(pd.bi, 'shape'));
      for (const j of cov) out.skipped.push(skip(j, 'shape'));
      continue;
    }
    if (polygonArea(merged) < STAFFEL_MIN_POLY_M2) {
      out.skipped.push(skip(pd.bi, 'too-small'));
      for (const j of cov) out.skipped.push(skip(j, 'too-small'));
      continue;
    }
    // Kerne, die über den Staffelumriss ragen, gehören zum Geschoss (die Treppe läuft durch)
    const outCores = pt.cores.filter((c) => outsideArea(c.rect, merged) > 0.05).map((c) => c.rect.map((p) => ({ ...p })));
    const outline = outCores.length ? (unionRing([merged, ...outCores]) ?? merged) : merged;
    // Trennwände: Kanten auf dem Umriss eines anderen Abschnitts, der bis in dieses Geschoss reicht
    const top = pd.floors[0]!;
    const walls = d.blocks
      .map((bl, j) => ({ bl, j }))
      .filter(({ bl, j }) => j !== pd.bi && !cov.includes(j) && bl.numberOfFloors > top)
      .map(({ j }) => outlines[j]!);
    const party = merged.flatMap((p, i) => {
      const q = merged[(i + 1) % merged.length]!;
      const m = mul(add(p, q), 0.5);
      return walls.some((o) => onBoundary(m, o, 0.08)) ? [i] : [];
    });
    // Stufe A: Felder des Regelgeschosses (auch der angehängten Abschnitte) auf das Vieleck beschnitten, in Rechtecke im Rahmen des
    // ersten Segments zerlegt und zusammengelegt; Stufe B: freie Suche um die Kerne
    const cl = d.blocks[pd.bi]!.centerline;
    const ex = norm(sub(cl[1]!, cl[0]!));
    const ey = { x: -ex.y, y: ex.x };
    const stageC = outCores.length ? clippedCores(pt, merged) : null;
    const stageB: Teilung = { ...coresOnly(pt), ...(stageC ? { alt: stageC } : {}) };
    let teilung: Teilung = stageB;
    // Stufe A1: Teilung nach den Regeln des Regelgeschosses für die Staffelgeometrie (ohne angehängte Abschnitte, Kerne unverändert)
    const blk = d.blocks[pd.bi]!;
    const geo = !cov.length && !outCores.length ? staffelCenterline(merged, blk.centerline, blk.widths?.length ? blk.widths : [width]) : null;
    const vt = geo ? virtualTeilung(b, pd.bi, geo, { start: !isJoint(pd.bi, 'start'), end: !isJoint(pd.bi, 'end') }, pt.cores.map((k) => k.rect)) : null;
    // kompakte Ecke mit herausragendem Kern: Schenkel neben dem Eckquadrat kürzer als die Tiefe – der Generator findet dort keine Arme
    // (Matrix 11.12.2026: Winkel rundum 2 m zurückgesetzt, Schenkel 6,9 m bei 9 m Tiefe)
    if (!vt && outCores.length && blk.centerline.length === 3) {
      const g = staffelCenterline(merged, blk.centerline, blk.widths?.length ? blk.widths : [width]);
      const stub = g ? Math.min(dist(g.centerline[0]!, g.centerline[1]!) - g.widths[1]! / 2, dist(g.centerline[1]!, g.centerline[2]!) - g.widths[0]! / 2) : Infinity;
      if (g && stub < Math.max(...g.widths)) {
        out.skipped.push(skip(pd.bi, 'corner-compact'));
        continue;
      }
    }
    // zwei oder mehr Felder unter MIN_FIELD_M2 (kompakte Ecke 13 × 16 m: 47/68/48 m²): so viele Wohnungen trägt das Geschoss nicht –
    // der Generator suchte 13–27 s vergeblich. Dann gleich die freie Suche um die Kerne (Stufe B: zwei große Wohnungen; Nutzer
    // 12.12.2026: im Staffelgeschoss dürfen auch wenige große Wohnungen liegen)
    if (vt) {
      // Typen der Eckteilung nach dem Achsmaß; bei zwei oder mehr kleinen Feldern (kompakte Ecke 13 × 16 m: 47/68/48 m²) zuerst nach der
      // Nettofläche (1 Zi statt 2 Zi) – mit den Achsmaß-Typen suchte der Generator dort 13–27 s vergeblich. Die andere Fassung ist Ersatz.
      const strip = (x: Teilung): Teilung => {
        const c: Teilung = { ...x, cores: pt.cores.map((k) => ({ ...k })) };
        for (const k of ['alt', 'axisGrid', 'noise', 'sun', 'user'] as const) delete (c as unknown as Record<string, unknown>)[k];
        return c;
      };
      // Staffelecke: der flache Streifen zwischen Kern und Fassade geht halb an jede Nachbarwohnung (Zimmer, Nutzer 17.12.2026)
      if (cl.length > 2) vt.fields = splitCoreStrips(vt.fields, pt.cores.map((k) => k.rect));
      const gross = strip(vt);
      // Staffelecke (Nutzerskizze 17.12.2026): der flache Riegel neben dem Kern ist eine 2-Zi-Wohnung (Wohnküche | Bad | Schlafen), kein 1 Zi
      const net = strip({ ...vt, fields: vt.fields.map((f) => ({ ...f, unitType: cl.length > 2 ? cornerNetType(f) : netType(fieldArea(f)), nominalAreaM2: fieldArea(f) * NET_SHARE })) });
      const same = gross.fields.every((f, k) => f.unitType === net.fields[k]!.unitType);
      // zuerst nach der Nettofläche (trifft an Ecken häufiger; Achsmaß-Typen kosteten an der schiefen Ecke 13 s ohne Ergebnis)
      const [first, second] = [net, gross];
      // Ecke: als letzter Ersatz eine Wohnung mehr (frei stehende schiefe Ecke mit Rücksprung an zwei Seiten: drei Felder ließen einen
      // 3,75 m breiten Streifen neben dem Kern an der oberen Wohnung, vier Felder plant der Generator in 1 s)
      const vt2 = cl.length > 2 && geo ? virtualTeilung(b, pd.bi, geo, { start: !isJoint(pd.bi, 'start'), end: !isJoint(pd.bi, 'end') }, pt.cores.map((k) => k.rect), [vt.fields.length + 1]) : null;
      const more = vt2 && vt2.fields.length > vt.fields.length ? strip({ ...vt2, fields: vt2.fields.map((f) => ({ ...f, unitType: netType(fieldArea(f)), nominalAreaM2: fieldArea(f) * NET_SHARE })) }) : null;
      const tail: Teilung = more ? { ...more, alt: stageB } : stageB;
      teilung = { ...first, alt: same ? tail : { ...second, alt: tail } };
    } else if (!pt.access) {
      const src = [pt, ...cov.map((j) => d.blocks[j]!.teilung!)];
      const space = fieldSpace(merged, [pd.bi, ...cov].map((j) => outlines[j]!));
      const fields = src.flatMap((tt, k) => tt.fields.map((f) => clipFieldPoly(k ? { ...f, id: `${f.id}-s${cov[k - 1]}` } : f, space, cl[0]!, ex, ey))).filter((f): f is TeilungField => !!f);
      if (fields.length) {
        // Ecke: der flache Streifen zwischen Kern und Fassade geht halb an jede Nachbarwohnung (Zimmer, Nutzer 17.12.2026)
        const split = cl.length > 2 ? splitCoreStrips(fields, pt.cores.map((k) => k.rect)) : fields;
        // Ecke: nicht unter drei Felder (sonst U um den Eckkern), Typ nach der Nettofläche
        const a0 = mergeSmall({ ...coresOnly(pt), fields: split }, split.length, cl.length > 2 ? 3 : 2);
        const a: Teilung = cl.length > 2 ? { ...a0, fields: a0.fields.map((f) => ({ ...f, unitType: cornerNetType(f), nominalAreaM2: fieldArea(f) * NET_SHARE })) } : a0;
        teilung = { ...a, alt: stageB };
      }
    }
    out.blocks.push({ blockIndex: pd.bi, floors: pd.floors, centerline: [{ ...cl[0]! }, { ...cl[cl.length - 1]! }], width: d.blocks[pd.bi]!.widths?.[0] ?? width, teilung, cores: outCores, outline, plate: merged, mode: 'poly', party, covers: cov });
    for (const j of cov) out.skipped.push(skip(j, 'covered'));
  }
  out.blocks.sort((x, y) => x.blockIndex - y.blockIndex);
  return out;
}

/**
 * Gebäude, wie es der Grundrissdienst für die Staffelgeschosse braucht: dieselben Abschnitte, deren Mittellinie, Tiefe und Teilung
 * die des Staffelgeschosses sind (übrige Angaben wie Lärm und Besonnung bleiben). `staffelCores` je Abschnitt = herausragende Kerne.
 * Abschnitte ohne Staffelgrundriss behalten ihre Geometrie; welche gelten, steht in `blocks`.
 */
export function staffelPlanBuilding(b: Building): { building: Building; blocks: StaffelBlock[]; skipped: StaffelSkip[] } | null {
  const r = staffelBlocks(b);
  if (!r || b.detailing.type !== 'detailed') return null;
  const det = b.detailing;
  const blocks = det.blocks.map((bl, bi) => {
    const s = r.blocks.find((x) => x.blockIndex === bi);
    if (!s) return bl;
    if (s.mode === 'poly') {
      // Vieleck: Rahmen und Mittellinie des Regelgeschosses, Umriss und Trennwände vom Staffelgeschoss (Adapter staffelOutline)
      const nb = { ...bl, teilung: s.teilung, staffelCores: s.cores, staffelOutline: (s.plate ?? s.outline).map((p) => ({ ...p })), staffelParty: [...s.party] } as typeof bl & { staffelCores: V[][]; staffelOutline: V[]; staffelParty: number[] };
      delete nb.floorplanKey;
      delete nb.staffelPlanKey;
      delete nb.relief;
      delete nb.mitre;
      return nb;
    }
    const nb = { ...bl, centerline: s.centerline.map((p) => ({ ...p })), widths: [s.width], teilung: s.teilung, staffelCores: s.cores } as typeof bl & { staffelCores: V[][] };
    delete nb.floorplanKey;
    delete nb.staffelPlanKey;
    return nb;
  });
  return { building: { ...b, detailing: { ...det, blocks } }, blocks: r.blocks, skipped: r.skipped };
}

/**
 * Staffelgeschoss eines Solitärs mit Windmühlen- bzw. Kreuzteilung (Vieleck, Rundbau; detailing 'basic' mit `fan`): die Fächerteilung
 * des Staffelumrisses mit dem Mix des Staffelgeschosses – nur, wenn sie wieder Windmühle/Kreuz mit Armen ist und ihr Kern dort liegt, wo
 * der Kern des Regelgeschosses steht (die Treppe läuft durch). Das Gebäude für den Grundrissdienst trägt Umriss und Teilung des
 * Staffelgeschosses; seine Arme (Wohnungen) werden als Blöcke STAFFEL_BLOCK + Arm geplant. null ohne Staffel oder ohne Fächer.
 */
export function staffelFanBuilding(b: Building): { building: Building; floors: number[]; skipped: StaffelSkip[] } | null {
  const d = b.detailing;
  if (d.type !== 'basic') return null;
  const fan = (d as { fan?: { layout?: string; core: V[]; units: { arm?: unknown }[] } }).fan;
  if (!fan || (fan.layout !== 'pinwheel' && fan.layout !== 'cross')) return null;
  const ops = stackOps(b);
  const st = ops.find((o) => o.type === 'staffel');
  if (!st || st.type !== 'staffel') return null;
  const n = d.floors.length;
  const floors = staffelFloors(n, st.floors);
  if (!floors.length) return null;
  if (!staffelOnly(ops)) return { building: b, floors, skipped: [skip(0, 'stack')] };
  const base = footprintOutline(b.footprint);
  if (base.length < 3) return null;
  const top = floorOutlines(base, n, ops, b.transformation?.rotation ?? 0).polygons[floors[0]!];
  if (!top || top.length < 3 || polygonArea(top) < STAFFEL_MIN_POLY_M2) return { building: b, floors, skipped: [skip(0, 'too-small')] };
  const mix = (['Studio', '1-bed', '2-bed', '3-bed', '4-bed'] as const).map((name) => ({ name, percentage: Math.round((STAFFEL_MIX[name] ?? 0) * 100) }));
  let sf: ReturnType<typeof fanDivision> = null;
  try {
    sf = fanDivision(top, mix, d.floors.map((f) => f.height), { preferFour: true });
  } catch {
    sf = null;
  }
  const c = (r0: readonly V[]) => ({ x: r0.reduce((a, p) => a + p.x, 0) / r0.length, y: r0.reduce((a, p) => a + p.y, 0) / r0.length });
  const ok =
    !!sf && (sf.layout === 'pinwheel' || sf.layout === 'cross') && sf.units.every((u) => (u as { arm?: unknown }).arm) &&
    dist(c(sf.core), c(fan.core)) <= 0.3 && Math.abs(polygonArea(sf.core) - polygonArea(fan.core)) <= 0.1 * polygonArea(fan.core);
  if (!ok) return { building: b, floors, skipped: [skip(0, 'fan-core')] };
  const building: Building = { ...b, footprint: { type: 'polygon', polygon: top.map((p) => ({ ...p })) } as Building['footprint'], detailing: { ...d, fan: sf } as Building['detailing'] };
  return { building, floors, skipped: [] };
}
