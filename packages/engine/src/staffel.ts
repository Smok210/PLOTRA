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
 * Erste Stufe: gerade Abschnitte (zwei Mittellinienpunkte, gleiche Tiefe, ohne Gelenk, plastische Fassade, Knoten oder Eckkern) und
 * Stapel nur aus Staffeloperationen. Andere Abschnitte bleiben ein Baukörper ohne Wohnungen und nennen den Grund.
 */
import { add, dist, dot, ensureCCW, mul, norm, polygonArea, sub, type V } from './geometry.js';
import { mergeTeilungFields, sharedEdgeLength } from './handTeilung.js';
import { blockOutline, floorOutlines, stackOps, staffelOnly, withCores } from './stack.js';
import type { Teilung, TeilungField } from './floorplan.js';
import type { Building } from './types.js';
import { hasMitre } from './mitre.js';

/** Abschnittsnummer des Staffelgeschosses: STAFFEL_BLOCK + Abschnitt (Grundriss-Auftrag, Bearbeitung), wie EG 1000 und UG 2000 */
export const STAFFEL_BLOCK = 3000;
export const isStaffelBlock = (blockIndex: number): boolean => blockIndex >= STAFFEL_BLOCK && blockIndex < STAFFEL_BLOCK + 1000;

/** kleinste Tiefe und Länge eines Staffelgeschosses mit Wohnungen (m) */
export const STAFFEL_MIN_DEPTH = 7.5;
export const STAFFEL_MIN_LENGTH = 6;
/** Wohnungen im Staffelgeschoss: Felder unter dieser Bruttofläche werden mit dem Nachbarn zusammengelegt (m²) */
const MIN_FIELD_M2 = 55;

/** Wohnungsmix des Staffelgeschosses: größere Wohnungen (Engine-Typen: 2-bed = 3 Zi, 3-bed = 4 Zi) */
export const STAFFEL_MIX: Record<string, number> = { '1-bed': 0.15, '2-bed': 0.45, '3-bed': 0.4 };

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
  /** Umriss des Geschosses (Rechteck ∪ Kerne), gebäudelokal */
  outline: V[];
}

export interface StaffelSkip {
  blockIndex: number;
  reason: 'no-staffel' | 'shape' | 'no-teilung' | 'too-small' | 'stack';
  reason_de: string;
}

export interface StaffelResult {
  blocks: StaffelBlock[];
  skipped: StaffelSkip[];
}

const SKIP_DE: Record<StaffelSkip['reason'], string> = {
  'no-staffel': 'Dieser Abschnitt hat kein Staffelgeschoss.',
  shape: 'Staffelgeschosse bekommen bisher nur in geraden Abschnitten Grundrisse (keine Ecke, kein Gelenk, keine plastische Fassade).',
  'no-teilung': 'Der Abschnitt hat keine Wohnungsteilung.',
  'too-small': `Das Staffelgeschoss ist zu schmal oder zu kurz für Wohnungen (mindestens ${STAFFEL_MIN_DEPTH.toLocaleString('de-DE')} m tief und ${STAFFEL_MIN_LENGTH} m lang).`,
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

/** Feld auf ein Rechteck im Blockrahmen beschneiden (Kacheln sind im Blockrahmen achsparallel); null, wenn fast nichts bleibt */
function clipField(f: TeilungField, o: V, ex: V, ey: V, r: { u0: number; u1: number; v0: number; v1: number }): TeilungField | null {
  const P = (u: number, v: number): V => add(o, add(mul(ex, u), mul(ey, v)));
  const rects = f.rects.flatMap((rc) => {
    const loc = rc.map((p) => ({ u: dot(sub(p, o), ex), v: dot(sub(p, o), ey) }));
    const u0 = Math.max(r.u0, Math.min(...loc.map((q) => q.u)));
    const u1 = Math.min(r.u1, Math.max(...loc.map((q) => q.u)));
    const v0 = Math.max(r.v0, Math.min(...loc.map((q) => q.v)));
    const v1 = Math.min(r.v1, Math.max(...loc.map((q) => q.v)));
    if (u1 - u0 < 0.6 || v1 - v0 < 0.6) return [];
    return [[P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)]];
  });
  const area = rects.reduce((s, q) => s + polygonArea(q), 0);
  if (!rects.length || area < 6) return null;
  const out: TeilungField = { ...f, rects };
  delete out.upType;
  return out;
}

const fieldArea = (f: TeilungField): number => f.rects.reduce((s, q) => s + polygonArea(q), 0);

/** weniger, größere Wohnungen: kleinstes Feld mit seinem kleinsten Nachbarn am selben Kern zusammenlegen */
function mergeSmall(t: Teilung, n0: number): Teilung {
  let cur = t;
  const target = Math.max(1, Math.ceil((n0 * 2) / 3));
  for (let guard = 0; guard < 20 && cur.fields.length > 1; guard++) {
    const fs = [...cur.fields].sort((a, b) => fieldArea(a) - fieldArea(b));
    if (cur.fields.length <= target && fieldArea(fs[0]!) >= MIN_FIELD_M2) break;
    let merged: Teilung | null = null;
    for (const a of fs) {
      const ns = cur.fields
        .filter((b) => b.id !== a.id && (b.coreId ?? null) === (a.coreId ?? null) && sharedEdgeLength(a, b) >= 1.5)
        .sort((x, y) => fieldArea(x) - fieldArea(y));
      for (const b of ns) {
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
  const out: Teilung = { ...cur };
  delete out.user;
  return out;
}

/** Stufe B: nur die Kerne – der Generator sucht die Wohnungen frei um die festen Kerne */
function coresOnly(t: Teilung): Teilung {
  const out: Teilung = { ...t, fields: [] };
  for (const k of ['alt', 'user', 'galleries', 'corridors', 'access', 'hochhausRoute', 'axisGrid', 'eckkern'] as const) delete (out as unknown as Record<string, unknown>)[k];
  return out;
}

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
  d.blocks.forEach((bl, bi) => {
    const floors = staffelFloors(bl.numberOfFloors, st.floors);
    if (!floors.length) return out.skipped.push(skip(bi, 'no-staffel'));
    const t = bl.teilung;
    if (!t || !t.cores.length) return out.skipped.push(skip(bi, 'no-teilung'));
    const w0 = bl.widths?.[0] ?? width;
    if (bl.centerline.length !== 2 || bl.relief?.length || hasMitre(bl.mitre) || t.knot || t.eckkern || t.externalCores?.length || (bl.widths ?? []).some((w) => Math.abs(w - w0) > 0.01))
      return out.skipped.push(skip(bi, 'shape'));
    const others = outlines.filter((_, j) => j !== bi);
    const fixed = (a: V, c: V) => others.some((o) => onBoundary(mul(add(a, c), 0.5), o));
    // derselbe Umriss wie in 3D und Kennzahlen (stackParts), ohne die Kerne
    const r = floorOutlines(outlines[bi]!, bl.numberOfFloors, [st], rot, fixed);
    const poly = r.polygons[floors[0]!];
    if (!poly) return out.skipped.push(skip(bi, 'too-small'));
    const [c0, c1] = bl.centerline as [V, V];
    const ex = norm(sub(c1, c0));
    const ey = { x: -ex.y, y: ex.x };
    const rc = rectIn(ensureCCW(poly), c0, ex, ey);
    if (!rc) return out.skipped.push(skip(bi, 'shape'));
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
    const stageB = coresOnly(t);
    let teilung: Teilung = stageB;
    // Stufe A: Spänner mit Kernen im Rechteck – Felder des Regelgeschosses beschnitten und zusammengelegt
    if (!out1.length && !t.access) {
      const fields = t.fields.map((f) => clipField(f, c0, ex, ey, rc)).filter((f): f is TeilungField => !!f);
      if (fields.length) {
        const a = mergeSmall({ ...t, fields }, fields.length);
        const clean: Teilung = { ...a };
        for (const k of ['alt', 'axisGrid'] as const) delete (clean as unknown as Record<string, unknown>)[k];
        teilung = { ...clean, alt: stageB };
      }
    }
    out.blocks.push({ blockIndex: bi, floors, centerline, width: rc.v1 - rc.v0, teilung, cores: out1, outline: out1.length ? withCores(rect, out1) : rect });
  });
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
    const nb = { ...bl, centerline: s.centerline.map((p) => ({ ...p })), widths: [s.width], teilung: s.teilung, staffelCores: s.cores } as typeof bl & { staffelCores: V[][] };
    delete nb.floorplanKey;
    delete nb.staffelPlanKey;
    return nb;
  });
  return { building: { ...b, detailing: { ...det, blocks } }, blocks: r.blocks, skipped: r.skipped };
}
