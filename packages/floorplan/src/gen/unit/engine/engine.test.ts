import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { GuillotineTree, LinearConstraint, Rect } from '@/model';
import { GRID_MM } from '@/model';
import { applyD4Rect, areaMm2, overlapsAny } from '@/geom';
import { makeProfileView, makeSlotContext3Zi } from '../../../../test/fixtures/builders';
import { ctxZ2 } from '../__tests__/helpers';
import { anchorPlacements } from './anchor';
import { buildConstraints } from './constraints';
import { flexKid } from './extents';
import { flexSolve, type FlexKid } from './flex';
import { frameOf } from './frame';
import { compileGuard, type GuardEnv } from './guards';
import { repairContacts } from './repair';
import { roomGeomCost } from './roomCost';
import { typeOfTag } from './tags';
import { buildGuillotine, carveVoids, pLeaf, pLeaves, toModelTree, toTopo, cutValues, topoFromModel } from './tree';

const P = makeProfileView('SN');

describe('guards', () => {
  const ctx = ctxZ2('3Zi');
  const env = (w: number, h: number): GuardEnv => ({
    ctx,
    box: { w, h, touches: (s) => s === 'S', touchesLabel: (k) => k === 'FACADE' },
    P: { m: (k) => (k === 'law.window.ratio' ? 0.125 : Number.NaN) },
  });
  it('wertet Vergleiche, Logik, ctx-Felder und P.m aus', () => {
    expect(compileGuard("ctx.depth >= 10.5 && box.touches('S')")(env(3, 4))).toBe(true);
    expect(compileGuard("ctx.unitType == '3Zi' && !(box.w < 2)")(env(3, 4))).toBe(true);
    expect(compileGuard("box.touchesLabel('ENTRY') || P.m('law.window.ratio') * 8 == 1")(env(3, 4))).toBe(true);
    expect(compileGuard("ctx.dual && ctx.entrySide == 'W'")(env(3, 4))).toBe(true); // entry E is mirrored to W
    expect(compileGuard('ctx.rooms - 1 > 2')(env(1, 1))).toBe(false);
    expect(compileGuard('')(env(1, 1))).toBe(true);
  });
  it('wirft bei Syntaxfehlern und unbekannten Bezeichnern (kein eval)', () => {
    expect(() => compileGuard('box.w >')).toThrow();
    expect(() => compileGuard("process.exit(1)")).toThrow();
    expect(() => compileGuard('ctx.secret')).toThrow();
    expect(() => compileGuard("box.touches('X')")).toThrow();
  });
});

describe('flexSolve', () => {
  const kid = (o: Partial<FlexKid>): FlexKid => ({ min: 1000, pref: 2000, max: null, rest: false, grow: 1, shrink: 1, snapAxis: false, w: 1, ...o });
  it('Σ Größen = L, Grenzen auf dem 125er-Raster, Minima eingehalten (Property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ min: fc.integer({ min: 4, max: 30 }), extra: fc.integer({ min: 0, max: 20 }), rest: fc.boolean() }), { minLength: 1, maxLength: 5 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 124 }),
        (spec, slack, origin) => {
          const kids = spec.map((s) => kid({ min: s.min * 125, pref: (s.min + s.extra) * 125, rest: s.rest }));
          const L = kids.reduce((a, k) => a + k.min, 0) + slack * 125 + 250;
          const sols = flexSolve(kids, L, [], origin);
          for (const sol of sols) {
            expect(sol.sizes.reduce((a, b) => a + b, 0)).toBe(L);
            let p = origin;
            sol.sizes.slice(0, -1).forEach((z, i) => {
              p += z;
              expect(((p % GRID_MM) + GRID_MM) % GRID_MM).toBe(0);
              expect(z).toBeGreaterThanOrEqual((kids[i] as FlexKid).min);
            });
          }
          expect(sols.length).toBeLessThanOrEqual(3);
        },
      ),
      { numRuns: 200 },
    );
  });
  it('unlösbar ⇒ []', () => {
    expect(flexSolve([kid({ min: 3000 }), kid({ min: 3000 })], 5000, [], 0)).toEqual([]);
    expect(flexSolve([kid({ min: 1000, max: 2000 })], 5000, [], 0)).toEqual([]);
  });
  it('Achsraster-Alternative, wenn ein Schnitt ≤ 250 mm neben einer Achse liegt', () => {
    const sols = flexSolve([kid({ min: 2000, pref: 4900, max: 4900, snapAxis: true }), kid({ min: 2000, rest: true })], 10000, [3750, 5000], 0);
    expect(sols[0]?.sizes[0]).toBe(4875);
    expect(sols.some((s) => s.sizes[0] === 5000)).toBe(true);
  });
  it('flexKid übersetzt Meter in mm und hebt das Minimum auf die Teilbaum-Ausdehnung', () => {
    expect(flexKid({ min: 1.2, pref: 2.4, max: 3.0 }, 1500)).toMatchObject({ min: 1500, pref: 2400, max: 3000, rest: false });
  });
});

describe('guillotine tree, carving, model conversion', () => {
  const box: Rect = { x0: 0, y0: 0, x1: 6000, y1: 4000 };
  it('buildGuillotine + carveVoids: Blätter decken die Box ohne Überlappung, Leerblatt = Schacht', () => {
    const pieces = [pLeaf({ x0: 0, y0: 0, x1: 2000, y1: 4000 }, 'b', 'BAD', 'r'), pLeaf({ x0: 2000, y0: 0, x1: 6000, y1: 4000 }, 'w', 'WOHNEN', 'r')];
    const t = buildGuillotine(box, pieces, 'x', 'test');
    const carved = carveVoids(t, [{ x0: 2000, y0: 3000, x1: 2600, y1: 4000 }]);
    const leaves = pLeaves(carved);
    expect(overlapsAny(leaves.map((l) => l.rect))).toBe(false);
    expect(leaves.reduce((a, l) => a + areaMm2(l.rect), 0)).toBe(areaMm2(box));
    expect(leaves.filter((l) => l.tag === '').map((l) => l.rect)).toEqual([{ x0: 2000, y0: 3000, x1: 2600, y1: 4000 }]);
    const topo = toTopo(carved, box, [{ x0: 2000, y0: 3000, x1: 2600, y1: 4000 }]);
    expect(topo.cuts.filter((c) => c.fixed).length).toBeGreaterThan(0);
  });
  it('toModelTree ∘ topoFromModel erhält die Geometrie, auch unter D4', () => {
    const pieces = [pLeaf({ x0: 0, y0: 0, x1: 2500, y1: 4000 }, 's', 'SCHLAFEN', 'r'), pLeaf({ x0: 2500, y0: 0, x1: 6000, y1: 1500 }, 'd', 'DIELE', 'r'), pLeaf({ x0: 2500, y0: 1500, x1: 6000, y1: 4000 }, 'w', 'WOHNEN', 'r')];
    const topo = toTopo(buildGuillotine(box, pieces, 'x', 't'), box, []);
    for (const d4 of [0, 1, 4, 7] as const) {
      const t = { d4, tx: d4 % 2 ? 4000 : 6000, ty: d4 === 1 || d4 === 7 ? 0 : 0 };
      const m = toModelTree(topo, cutValues(topo), t);
      const back = topoFromModel(m.tree, m.cuts, typeOfTag);
      const m2 = toModelTree(back.topo, back.vals, { d4: 0, tx: 0, ty: 0 });
      const leafRects = (tr: GuillotineTree) => Object.values(tr.nodes).filter((n) => n.kind === 'leaf').map((n) => `${n.tag}:${JSON.stringify(n.rect)}`).sort();
      expect(leafRects(m2.tree)).toEqual(leafRects(m.tree));
      const mapped = pieces.map((p) => `${p.k === 'leaf' ? p.tag : ''}:${JSON.stringify(applyD4Rect(t, p.rect))}`).sort();
      expect(leafRects(m.tree)).toEqual(mapped);
    }
  });
});

describe('constraints + repair', () => {
  it('repariert eine zu schmale Tür durch Verschieben eines Schnitts und meldet die bindende Gruppe', () => {
    const tree: GuillotineTree = {
      rootId: 'n0',
      nodes: {
        n0: { id: 'n0', kind: 'cut', rect: { x0: 0, y0: 0, x1: 6000, y1: 4000 }, axis: 'x', cutVarId: 'c0', children: ['n1', 'n2'] },
        n1: { id: 'n1', kind: 'leaf', rect: { x0: 0, y0: 0, x1: 3000, y1: 4000 }, tag: 'd' },
        n2: { id: 'n2', kind: 'leaf', rect: { x0: 3000, y0: 0, x1: 6000, y1: 4000 }, tag: 'w' },
      },
    };
    const cuts = [{ id: 'c0', axis: 'x' as const, value: 3000, lo: 1000, hi: 5000, depth: 0 }];
    const cons: LinearConstraint[] = [
      { id: 'a', group: 'minWidth', ruleId: 'B2-MINWIDTH', coeffs: { c0: 1 }, constant: 0, rhs: 3375, hard: true, tags: ['d'] },
      { id: 'b', group: 'minWidth', ruleId: 'B2-MINWIDTH', coeffs: { c0: -1 }, constant: 6000, rhs: 2000, hard: true, tags: ['w'] },
    ];
    const r = repairContacts(tree, cuts, cons, 1024);
    expect(r.ok).toBe(true);
    expect(r.cuts[0]?.value).toBe(3375);
    expect(r.movedL1).toBe(375);
    const bad = repairContacts(tree, cuts, [...cons, { id: 'c', group: 'door', ruleId: 'C-H3', coeffs: {}, constant: 0, rhs: 1000, hard: true, tags: ['d', 'w'] }], 1024);
    expect(bad.ok).toBe(false);
    expect(bad.binding?.group).toBe('door');
    expect(bad.binding?.message_de).toMatch(/Tür/);
  });
  it('buildConstraints liefert Mindestbreiten, Eingang und Fensterbedarf für eine Fixture-Ableitung', () => {
    const ctx = ctxZ2('2Zi', 7500);
    const tree: GuillotineTree = {
      rootId: 'n0',
      nodes: {
        n0: { id: 'n0', kind: 'cut', rect: { x0: 0, y0: 0, x1: 7500, y1: 12300 }, axis: 'y', cutVarId: 'c0', children: ['n1', 'n2'] },
        n1: { id: 'n1', kind: 'leaf', rect: { x0: 0, y0: 0, x1: 7500, y1: 6500 }, tag: 'w' },
        n2: { id: 'n2', kind: 'leaf', rect: { x0: 0, y0: 6500, x1: 7500, y1: 12300 }, tag: 'd' },
      },
    };
    const cons = buildConstraints(tree, [{ id: 'c0', axis: 'y', value: 6500, lo: 5000, hi: 8000, depth: 0 }], [{ a: 'd', b: 'EXT', kind: 'entrance' }], ctx, P);
    expect(cons.some((c) => c.group === 'minWidth')).toBe(true);
    expect(cons.some((c) => c.group === 'facadeWindow' && c.tags.includes('w'))).toBe(true);
    expect(cons.some((c) => c.group === 'entrance')).toBe(true);
  });
});

describe('roomGeomCost / anchorPlacements (kanonischer Rahmen)', () => {
  it('Aufenthaltsraum ohne Fassade ⇒ harte Ablehnung, mit Fassade ⇒ Kosten', () => {
    const ctx = ctxZ2('3Zi');
    const inner = roomGeomCost('SCHLAFEN', { x0: 2000, y0: 4000, x1: 6000, y1: 8000 }, ctx, P);
    expect(inner.ok).toBe(false);
    if (!inner.ok) expect(inner.rejection.ruleId).toBe('LBO-AUFENTHALT-FASSADE');
    const ok = roomGeomCost('SCHLAFEN', { x0: 0, y0: 0, x1: 4000, y1: 4000 }, ctx, P);
    expect(ok.ok).toBe(true);
    const narrow = roomGeomCost('SCHLAFEN', { x0: 0, y0: 0, x1: 2000, y1: 7000 }, ctx, P);
    expect(narrow.ok || narrow.rejection.ruleId).toBe('B2-MINWIDTH');
  });
  it('anchorPlacements: Diele am Eingang der Fixture (über die Kerbe hinweg)', () => {
    const ctx = makeSlotContext3Zi();
    const f = frameOf(ctx, 'canon');
    const k = (min: number, pref: number, rest = false): FlexKid => ({ min, pref, max: null, rest, grow: 1, shrink: 1, snapAxis: false, w: 1 });
    const pls = anchorPlacements('entry', f.box, ctx, k(1400, 1800), k(1700, 2400));
    expect(pls.length).toBeGreaterThan(0);
    expect(pls.length).toBeLessThanOrEqual(4);
  });
});
