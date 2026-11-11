/**
 * Konzept Schritt 2b (Generator verankern, 29_umsetzung_schritt_1_2.md Strom 3): with GenInput.anchoredDivision the
 * generator stops its free search and plans only WITHIN the given division – fixed cores (via GenInput.fixedCores),
 * every field boundary only within ±tolMm of the anchored party wall, and a fixed unit type per field. Without
 * anchoredDivision the behaviour is unchanged (no regression; the golden suite is the wider guard).
 *
 * The division is derived from the very skeleton + partition the anchored pipeline selects (enumerateSkeletons capped
 * to one Grundgerüst, then its best partitionSkeleton result), so the test is self-consistent and not tied to magic
 * coordinates: it is exactly the data flow Strom 2 (engine → Teilung) feeds into Strom 3.
 */
import { describe, expect, it } from 'vitest';
import type { AnchoredDivision, GenInput, Rect, WorkerInitData } from '@/model';
import { AXIS_GRID_MM } from '@/model';
import { resolveBudget } from '@/core';
import { profileView, resolveProfileForInput } from '@/rules';
import { analysePlate, enumerateSkeletons, partitionSkeleton, precheck } from '@/gen/floor';
import { projectAnchor } from '@/gen/floor/segmentDP';
import { generateSync } from '@/gen/pipeline';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const poly = (pts: [number, number][]) => ({ outer: pts.map(([x, y]) => ({ x, y })), holes: [] });
/** fixed stair core on the north facade of the 25 × 13 m bar (plan mm), x0 = u-start along the arm */
const core = (id: string, x0: number) => ({ id, kind: 'stair' as const, polygon: poly([[x0, 8000], [x0 + 2750, 8000], [x0 + 2750, 13000], [x0, 13000]]) });
const rectPoly = (r: Rect) => poly([[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]]);
const CORE_X0 = [5000, 17250];

/** G1-Riegel (25 × 13 m, northDeg 0 ⇒ plan == LOCAL) with two fixed cores, Zweispänner. */
function baseInput(): GenInput {
  const g = makeGenInput('G1-Z2-25x13', 'SN');
  return {
    ...g,
    typologies: ['Zweispaenner'],
    fixedCores: [core('k1', CORE_X0[0] as number), core('k2', CORE_X0[1] as number)],
    mix: [{ unitType: '2Zi', share: 0.5 }, { unitType: '3Zi', share: 0.5 }],
  };
}

/** The single anchored skeleton + its best partition, turned into a Teilung (fields = slot rects, type per slot). */
function divisionFor(base: GenInput): AnchoredDivision {
  const P = profileView(resolveProfileForInput(INIT, base));
  const budget = resolveBudget(base.effort, base.budgetOverride);
  const plate = analysePlate(base, P);
  const pre = precheck(plate, base, P);
  const sk = enumerateSkeletons(plate, pre, P, base, { ...budget, maxSkeletons: 1 }).skeletons[0];
  expect(sk).toBeTruthy();
  const part = partitionSkeleton(sk!, plate, P, base.mix, { K: budget.maxPartitionsPerSkeleton, pass: 1 }).partitions[0];
  expect(part).toBeTruthy();
  return { tolMm: AXIS_GRID_MM, fields: part!.slots.map((s) => ({ rect: rectPoly(s.bbox), unitType: s.unitType })) };
}

describe('Konzept Schritt 2b – verankerte Teilung', () => {
  it('projectAnchor projiziert die Feldgrenzen auf die Armachse (walls = Feld-u1, Typ je Feld)', () => {
    const base = baseInput();
    const P = profileView(resolveProfileForInput(INIT, base));
    const budget = resolveBudget(base.effort, base.budgetOverride);
    const plate = analysePlate(base, P);
    const pre = precheck(plate, base, P);
    const sk = enumerateSkeletons(plate, pre, P, base, { ...budget, maxSkeletons: 1 }).skeletons[0]!;
    const part = partitionSkeleton(sk, plate, P, base.mix, { K: budget.maxPartitionsPerSkeleton, pass: 1 }).partitions[0]!;
    const division: AnchoredDivision = { tolMm: AXIS_GRID_MM, fields: part.slots.map((s) => ({ rect: rectPoly(s.bbox), unitType: s.unitType })) };

    const anchor = projectAnchor(sk, plate, P, division);
    expect(anchor).not.toBeNull();
    // walls are the field right boundaries (arm u) in slot order; the type per field is carried through unchanged
    expect(anchor!.wallsMm).toEqual(part.slots.map((s) => s.bbox.x1));
    expect(anchor!.typeByField).toEqual(part.slots.map((s) => s.unitType));
    expect(anchor!.tolMm).toBe(AXIS_GRID_MM);
    expect(anchor!.typeByField.length).toBeGreaterThanOrEqual(2); // a real bar block: several fields
  });

  it('verankert: ein Skelett, Kerne fest, Grenzen innerhalb ±tol, Typ je Feld eingehalten', () => {
    const base = baseInput();
    const division = divisionFor(base);
    const tol = division.tolMm;

    const r = generateSync({ ...base, anchoredDivision: division }, INIT);

    // only ONE Grundgerüst is explored (free search switched off)
    expect(r.stats.skeletons).toBe(1);
    expect(r.variants.length).toBeGreaterThan(0);

    const v = r.variants[0]!;

    // cores sit at the fixed u-positions (the depth/kind is re-seated by the baustein; the along-arm start is fixed)
    const coreX0 = v.floor.cores.map((c) => c.placement.rect.x0).sort((a, b) => a - b);
    expect(coreX0).toEqual(CORE_X0);

    // one unit per field, in field order; every party wall within ±tol of the anchored boundary; type pinned per field
    const units = [...v.floor.units].sort((a, b) => Math.min(...a.polygon.outer.map((p) => p.x)) - Math.min(...b.polygon.outer.map((p) => p.x)));
    expect(units.length).toBe(division.fields.length);
    units.forEach((u, i) => {
      expect(u.unitType).toBe(division.fields[i]!.unitType);
      const wall = Math.max(...u.polygon.outer.map((p) => p.x));
      const anchored = Math.max(...division.fields[i]!.rect.outer.map((p) => p.x));
      expect(Math.abs(wall - anchored)).toBeLessThanOrEqual(tol);
    });
  });

  it('ohne Teilung: unverändertes Verhalten (freie Suche, deterministisch)', () => {
    const base = baseInput();
    const a = generateSync(base, INIT);
    const b = generateSync(base, INIT);

    // free search explores several Grundgerüste – strictly more than the single anchored one
    expect(a.stats.skeletons).toBeGreaterThan(1);
    // deterministic: two free runs are identical (no regression / §7 guarantee)
    expect(a.variants.map((v) => v.resultHash)).toEqual(b.variants.map((v) => v.resultHash));

    const anchored = generateSync({ ...base, anchoredDivision: divisionFor(base) }, INIT);
    expect(anchored.stats.skeletons).toBeLessThan(a.stats.skeletons);
  });
});
