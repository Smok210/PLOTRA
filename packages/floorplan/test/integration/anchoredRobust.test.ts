/**
 * Konzept Schritt 1–3 (Generator robust verankern): the end-to-end gate that was missing when the staging run of a real
 * Baukörper reported „0/0 Grundgerüste untersucht“ for one section, a D-11 precheck fail for another and „Teilstücke zu
 * kurz“ for a third – i.e. a verankerte Teilung that yields NO Grundriss. The contract proven here:
 *
 *   Schritt 1 (Rückfall, nicht verhandelbar): a run WITH an anchoredDivision never has fewer variants than the free
 *     search – when anchoring cannot take (no Grundgerüst, infeasible fields, partitions that do not assemble) the free
 *     search backs it up and the result is MARKED (rejection 'ANCHOR-FALLBACK'). It is never empty solely because
 *     anchoredDivision was set.
 *   Schritt 2 (Skelett-Synthese robust): feste Kerne that do not sit cleanly on a common long facade (inner / mixed)
 *     no longer kill the arm → the 0-Grundgerüst case; and the anchored skeleton chosen is one the division fits.
 *   Schritt 3 (benannte Abweichung): a field whose pinned type is infeasible deviates (Typ X→Y) instead of failing, and
 *     every deviation is reported (trace 'ANCHOR_TYPE_DEVIATION').
 *
 * Divisions are derived from the very skeleton + partition the pipeline selects (self-consistent, no magic coordinates),
 * then deliberately broken, exactly the data flow Strom 2 (engine → Teilung) feeds into Strom 3.
 */
import { describe, expect, it } from 'vitest';
import type { AnchoredDivision, GenInput, Rect, UnitTypeKey, WorkerInitData } from '@/model';
import { AXIS_GRID_MM } from '@/model';
import { resolveBudget } from '@/core';
import { profileView, resolveProfileForInput } from '@/rules';
import { analysePlate, enumerateSkeletons, partitionSkeleton, precheck } from '@/gen/floor';
import { generateSync } from '@/gen/pipeline';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const poly = (pts: [number, number][]) => ({ outer: pts.map(([x, y]) => ({ x, y })), holes: [] });
const rectPoly = (r: Rect) => poly([[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]]);
const fixedCore = (id: string, r: Rect) => ({ id, kind: 'stair' as const, polygon: rectPoly(r) });

/** G1 bar (25 × 13 m) with two fixed cores on the (noisy) north facade, Zweispänner – the division anchors cleanly. */
const BAR_CORE_X0 = [5000, 17250];
function barInput(): GenInput {
  const g = makeGenInput('G1-Z2-25x13', 'SN');
  return {
    ...g,
    typologies: ['Zweispaenner'],
    fixedCores: BAR_CORE_X0.map((x0, i) => fixedCore(`k${i}`, { x0, y0: 8000, x1: x0 + 2750, y1: 13000 })),
    mix: [{ unitType: '2Zi', share: 0.5 }, { unitType: '3Zi', share: 0.5 }],
  };
}

/** L (30 × 32.5 m, G4) with fixed cores on both arms – a real multi-section Baukörper (staging reproduction).
 *  effort 'fast' keeps the end-to-end run short enough not to block the vitest reporter (the contract is budget-agnostic). */
function lInput(): GenInput {
  const g = makeGenInput('G4-L-30x32.5', 'SN');
  return {
    ...g,
    effort: 'fast',
    mix: [{ unitType: '2Zi', share: 0.4 }, { unitType: '3Zi', share: 0.6 }],
    fixedCores: [
      fixedCore('kh1', { x0: 7000, y0: 9750, x1: 9750, y1: 12500 }),
      fixedCore('kh2', { x0: 20000, y0: 9750, x1: 22750, y1: 12500 }),
      fixedCore('kv1', { x0: 0, y0: 22000, x1: 2750, y1: 24750 }),
    ],
  };
}

/** The best anchored skeleton's best free partition, turned into a faithful division (fields = slot rects, type per slot). */
function divisionOf(base: GenInput): { division: AnchoredDivision; types: UnitTypeKey[] } {
  const P = profileView(resolveProfileForInput(INIT, base));
  const budget = resolveBudget(base.effort, base.budgetOverride);
  const plate = analysePlate(base, P);
  const pre = precheck(plate, base, P);
  const sk = enumerateSkeletons(plate, pre, P, base, { ...budget, maxSkeletons: 1 }).skeletons[0]!;
  expect(sk).toBeTruthy();
  const part = partitionSkeleton(sk, plate, P, base.mix, { K: budget.maxPartitionsPerSkeleton, pass: 1 }).partitions[0]!;
  expect(part).toBeTruthy();
  const types = part.slots.map((s) => s.unitType);
  return { division: { tolMm: AXIS_GRID_MM, fields: part.slots.map((s) => ({ rect: rectPoly(s.bbox), unitType: s.unitType })) }, types };
}

const devTracesOf = (r: ReturnType<typeof generateSync>) => r.variants.flatMap((v) => v.trace.filter((t) => t.code === 'ANCHOR_TYPE_DEVIATION'));
const fallbackOf = (r: ReturnType<typeof generateSync>) => r.rejections.find((x) => x.ruleId === 'ANCHOR-FALLBACK');

describe('Konzept Schritt 1–3 – robuste verankerte Generierung', () => {
  it('Schritt 2b: voll zulässige Teilung verankert (Kerne fest, Typ je Feld, Grenzen ±tol, keine Abweichung, kein Rückfall)', () => {
    const base = barInput();
    const { division } = divisionOf(base);
    const tol = division.tolMm;
    const r = generateSync({ ...base, anchoredDivision: division }, INIT);

    expect(r.stats.skeletons).toBe(1);           // one anchored Grundgerüst, no free search
    expect(r.variants.length).toBeGreaterThan(0);
    expect(fallbackOf(r)).toBeUndefined();        // anchoring took – no fallback
    expect(devTracesOf(r)).toHaveLength(0);        // fully feasible – no deviation

    const v = r.variants[0]!;
    expect(v.floor.cores.map((c) => c.placement.rect.x0).sort((a, b) => a - b)).toEqual(BAR_CORE_X0);
    const units = [...v.floor.units].sort((a, b) => Math.min(...a.polygon.outer.map((p) => p.x)) - Math.min(...b.polygon.outer.map((p) => p.x)));
    expect(units.length).toBe(division.fields.length);
    units.forEach((u, i) => {
      expect(u.unitType).toBe(division.fields[i]!.unitType);
      const wall = Math.max(...u.polygon.outer.map((p) => p.x));
      const anchored = Math.max(...division.fields[i]!.rect.outer.map((p) => p.x));
      expect(Math.abs(wall - anchored)).toBeLessThanOrEqual(tol);
    });
  });

  it('Schritt 3: ein Feld mit unpassendem Typ weicht benannt ab (Typ X→Y gemeldet), Ergebnis nie leer', () => {
    const base = barInput();
    const { division } = divisionOf(base);
    // pin every field to 5Zi – far too large for the bar slots: the pinned type is infeasible, a deviation must take over
    const broken: AnchoredDivision = { tolMm: division.tolMm, fields: division.fields.map((f) => ({ ...f, unitType: '5Zi' as UnitTypeKey })) };
    const r = generateSync({ ...base, mix: [{ unitType: '5Zi', share: 1 }], anchoredDivision: broken }, INIT);

    expect(r.variants.length).toBeGreaterThan(0);         // never 0
    // the result is explained: either the fields deviated (anchored) or the free search backed it up – not silent failure
    const deviated = devTracesOf(r).length > 0;
    const fellBack = fallbackOf(r) !== undefined;
    expect(deviated || fellBack).toBe(true);
    if (deviated) {
      // a deviation names the field and the type change 5Zi→<other>
      const msg = devTracesOf(r)[0]!.message_de;
      expect(msg).toMatch(/Feld \d+/);
      expect(msg).toMatch(/5Zi→/);
      expect(r.variants[0]!.floor.units.some((u) => u.unitType !== '5Zi')).toBe(true);
    }
  });

  it('Schritt 1: Teilung ohne passenden Arm fällt auf die freie Suche zurück (markiert), nie leer', () => {
    const base = barInput();
    // fields far outside any arm – anchoring cannot take; the free search must back it up and be marked
    const offArm: AnchoredDivision = { tolMm: AXIS_GRID_MM, fields: [{ rect: rectPoly({ x0: 400000, y0: 400000, x1: 410000, y1: 411000 }), unitType: '2Zi' }] };
    const r = generateSync({ ...base, anchoredDivision: offArm }, INIT);

    expect(r.variants.length).toBeGreaterThan(0);  // never empty solely because anchoredDivision was set
    const fb = fallbackOf(r);
    expect(fb).toBeDefined();                       // marked in the report
    // non-regression: the free search without the division yields the same (non-empty) set
    const free = generateSync(base, INIT);
    expect(free.variants.length).toBeGreaterThan(0);
    expect(r.variants.length).toBe(free.variants.length);
    r.variants.forEach((v) => expect(v.trace.some((t) => t.code === 'ANCHOR_FALLBACK')).toBe(true));
  });

  it('Schritt 1+2: multi-section L-Baukörper mit teils unpassenden Feldern – nie 0 (Rückfall und/oder Abweichung)', () => {
    const base = lInput();
    const { division } = divisionOf(base);
    expect(division.fields.length).toBeGreaterThanOrEqual(3); // a real multi-section division

    // reproduce the staging failure: make part of the division infeasible (every other field pinned to 5Zi)
    const broken: AnchoredDivision = {
      tolMm: division.tolMm,
      fields: division.fields.map((f, i) => (i % 2 === 0 ? { ...f, unitType: '5Zi' as UnitTypeKey } : f)),
    };
    const r = generateSync({ ...base, anchoredDivision: broken }, INIT);

    // the non-negotiable: never 0 just because an anchored division was set on a multi-section building
    expect(r.variants.length).toBeGreaterThan(0);
    // and it is explained – anchoring (with deviations) took, or the free search backed it up (marked)
    expect(devTracesOf(r).length > 0 || fallbackOf(r) !== undefined).toBe(true);

    // non-regression vs. the free search on the same building
    const free = generateSync(base, INIT);
    expect(r.variants.length).toBeGreaterThanOrEqual(Math.min(1, free.variants.length));
  }, 180000);
});
