import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/planModel-laubengang.json';
import { parseFpModel, type FpVariant } from './floorPlanDto';
import { applyPlanOps } from './planEdit';
import { freisitzAreas } from './adoptPlan';
import { variantLoggias } from './loggiaDraw';
import { facadeLayout } from '../scene/facade3d';
import { snapLoggia } from '@plotra/planedit/planBalcony';

const base = fixture as unknown as FpVariant;

describe('Balkon → Loggia: 3D, Zeichnung und Kennzahlen folgen', () => {
  const part = parseFpModel(base)![0]!;
  const b = part.balconies.find((x) => x.kind === 'balcony' && x.facadeWallId && snapLoggia(part, x, x.t))!;
  const s = snapLoggia(part, b, b.t)!;
  const res = applyPlanOps(base, [{ op: 'balcony.set', id: b.id, kind: 'loggia', t: s.t, width: s.width, depth: s.depth }]);
  const sum = (v: FpVariant) => v.units.reduce((a, u) => { const f = freisitzAreas(u); return { open: a.open + (f.openM2 ?? 0), recess: a.recess + (f.recessM2 ?? 0) }; }, { open: 0, recess: 0 });

  it('greift und zeichnet die Loggia im Grundriss', () => {
    expect(res.skipped).toBe(0);
    const d = variantLoggias(res.variant);
    expect(d).toHaveLength(1);
    expect(d[0]!.walls.length).toBeGreaterThan(0);
  });
  it('3D: Rücksprung statt Balkon, keine Öffnung in der Fassade hinter der Loggia', () => {
    const before = facadeLayout(base), after = facadeLayout(res.variant);
    expect(after.freisitze.filter((f) => f.kind === 'loggia').length).toBe(before.freisitze.filter((f) => f.kind === 'loggia').length + 1);
    expect(after.openings.length).toBeLessThan(before.openings.length);
  });
  it('Kennzahlen: Loggia zählt zur BGF Sonderfall und geht von der BGF Regelfall ab', () => {
    const a = sum(base), z = sum(res.variant);
    expect(z.recess - a.recess).toBeCloseTo(s.width * s.depth, 1);
    expect(z.open).toBeGreaterThan(0);
    // Wohnfläche: der Raum verliert mehr, als die Loggia anteilig bringt
    const wf = (v: FpVariant) => v.units.reduce((k, u) => k + (u.woflvM2 ?? 0), 0);
    expect(wf(res.variant)).toBeLessThan(wf(base));
  });
});

describe('Teil-Loggia: 3D zeigt Einschnitt und Auskragung', () => {
  const part = parseFpModel(base)![0]!;
  const b = part.balconies.find((x) => x.kind === 'balcony' && x.facadeWallId && snapLoggia(part, x, x.t))!;
  const s = snapLoggia(part, b, b.t)!;
  const res = applyPlanOps(base, [{ op: 'balcony.set', id: b.id, kind: 'loggia', t: s.t, width: s.width, depth: 0.8, project: 1 }]);

  it('Loggia ohne Brüstung in der Fassadenebene, davor eine offene Platte so tief wie die Auskragung', () => {
    expect(res.skipped).toBe(0);
    const l = facadeLayout(res.variant);
    const lg = l.freisitze.filter((f) => f.kind === 'loggia' && f.open);
    expect(lg).toHaveLength(1);
    const pr = l.freisitze.filter((f) => f.kind === 'balcony' && f.open);
    expect(pr).toHaveLength(1);
    expect(pr[0]!.depth).toBeCloseTo(1, 2);
    expect(pr[0]!.a.x).toBeCloseTo(lg[0]!.a.x, 3);
    expect(pr[0]!.a.y).toBeCloseTo(lg[0]!.a.y, 3);
    expect(lg[0]!.depth).toBeCloseTo(0.8, 2);
  });
});

describe('Schräge Loggia: Zeichnung, 3D und Prüfung folgen (Nutzer 13.12.)', () => {
  const part = parseFpModel(base)![0]!;
  const b = part.balconies.find((x) => x.kind === 'balcony' && x.facadeWallId && snapLoggia(part, x, x.t))!;
  const s = snapLoggia(part, b, b.t)!;
  const res = applyPlanOps(base, [{ op: 'balcony.set', id: b.id, kind: 'loggia', t: s.t, width: s.width, depth: s.depth, skew: [0, 0, 0, 0.5] }]);

  it('Zeichnung mit schräger Rückwand und Eckgriffen, 3D-Boden als Umriss, Freisitz als gewollt schräg markiert', () => {
    expect(res.skipped).toBe(0);
    const d = variantLoggias(res.variant)[0]!;
    expect(d.corners.map((c) => c.edge)).toEqual(['ca', 'cb']);
    expect(d.edges.some((e) => e.edge === 'ca') && d.edges.some((e) => e.edge === 'cb')).toBe(true);
    expect(d.areaM2).toBeCloseTo(s.width * (s.depth + 0.25), 1);
    const l = facadeLayout(res.variant);
    const lg = l.freisitze.find((f) => f.kind === 'loggia' && f.floor);
    expect(lg?.floor).toHaveLength(4);
    expect(lg!.depth).toBeCloseTo(s.depth + 0.25, 2);
    expect(res.variant.units.some((u) => (u.freisitze ?? []).some((f) => f.slanted))).toBe(true);
  });
});
