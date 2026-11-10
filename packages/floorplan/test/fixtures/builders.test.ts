import { describe, expect, it } from 'vitest';
import type { Rect } from '@/model';
import { UNIT_TYPE_KEYS } from '@/model';
import { ProfileMissingError, deriveSeed, stableStringify } from '@/core';
import {
  applyD4Rect, applyD4Side, areaMm2, containsRect, invertT, isRectilinear, overlapsAny, polygonArea, rectsUnionArea, ringArea2, sharedLength,
} from '@/geom';
import {
  GOLDEN_IDS, computeSyntax, makeCertifiedInstance3Zi, makeDerivation3Zi, makeDetailedFloorZ2, makeGenInput, makePlate25x13,
  makeProfileData, makeProfileView, makeRulesJson, makeSkeletonZ2, makeSlotContext3Zi, makeStateProfiles, makeVariantZ2,
} from './builders';

describe('builders are deterministic and plain data', () => {
  const all: [string, () => unknown][] = [
    ['makeGenInput', () => GOLDEN_IDS.map((id) => makeGenInput(id))],
    ['makeProfileData', () => makeProfileData('BY')],
    ['makePlate25x13', makePlate25x13],
    ['makeSkeletonZ2', makeSkeletonZ2],
    ['makeSlotContext3Zi', makeSlotContext3Zi],
    ['makeCertifiedInstance3Zi', makeCertifiedInstance3Zi],
    ['makeDerivation3Zi', makeDerivation3Zi],
    ['makeDetailedFloorZ2', makeDetailedFloorZ2],
    ['makeVariantZ2', makeVariantZ2],
  ];
  for (const [name, f] of all) {
    it(name, () => {
      const a = f();
      const b = f();
      expect(stableStringify(a)).toBe(stableStringify(b));
      expect(structuredClone(a)).toEqual(a);
      expect(JSON.parse(JSON.stringify(a))).toEqual(JSON.parse(stableStringify(a)));
      expect(a).not.toBe(b);
    });
  }
});

describe('makeGenInput', () => {
  it('golden inputs (module-contracts §8)', () => {
    for (const id of GOLDEN_IDS) {
      const g = makeGenInput(id, 'BY');
      expect(g.seed).toBe(20261030);
      expect(g.nVariants).toBe(15);
      expect(g.state).toBe('BY');
      expect(ringArea2(g.outline.outer)).toBeGreaterThan(0);
      expect(g.mix.reduce((a, m) => a + m.share, 0)).toBeCloseTo(1, 2);
      for (const m of g.mix) expect(UNIT_TYPE_KEYS).toContain(m.unitType);
    }
    expect(polygonArea(makeGenInput('G4-L-30x32.5').outline)).toBe(30000 * 12500 + 12500 * 20000);
    expect(makeGenInput('G6-IMPOSSIBLE').building.topFloorFFL).toBe(27000);
    expect(makeGenInput('G5-PH-22x22').building.topFloorFFL).toBe(15000);
    expect(makeGenInput('G1-Z2-25x13').facadeTags).toEqual([{ edgeIndex: 2, tags: ['noisy'] }]);
  });
});

describe('makeProfileView (stub over the real JSON files)', () => {
  it('SN vs BY values per §6', () => {
    const sn = makeProfileView('SN');
    const by = makeProfileView('BY');
    expect(sn.get('law.rescueWindow').minClearWidth).toBe(0.9);
    expect(by.get('law.rescueWindow').minClearWidth).toBe(0.6);
    expect(sn.get('law.openWalkwayDeadEnd15m')).toBe(true);
    expect(by.get('law.openWalkwayDeadEnd15m')).toBe(false);
    expect(sn.get('law.landingBeforeDoor').required).toBe(true);
    expect(by.get('law.barrierFree').oneThirdIfElevator).toBe(true);
    expect(sn.get('law.deviationProcedure')).toMatch(/§ 67 SächsBO/);
    expect(by.prov('law.deviationProcedure').ref).toBe('Art. 63 BayBO');
    expect(by.get('law.window.deviation')).toBeNull();
    expect(sn.get('law.window.ratio')).toBe(0.125);
    expect(sn.mm('law.escape.maxDistance')).toBe(35000);
    expect(sn.mm('law.stair.minFlightWidth')).toBe(1000);
    expect(sn.get('funding.caps')?.byPersons['3']).toBe(75);
    expect(by.get('funding.caps')?.byRoomsPersons['3-4']).toBe(75);
    expect(by.get('funding.secondWcFromRooms')).toBe(4);
    expect(sn.get('funding.secondWcFromRooms')).toBeNull();
    expect(makeProfileView('SN', 'standard', 'free').get('funding.caps')).toBeNull();
    expect(sn.data.gaps).toEqual([]);
    expect(sn.data.hash).not.toBe(by.data.hash);
  });
  it('room() applies the mode', () => {
    expect(makeProfileView('SN').room('BAD').effMinWidth).toBe(1.5); // RFC 011 D3
    expect(makeProfileView('SN', 'BF').room('BAD').effMinWidth).toBe(2.1);
  });
  it('provenance, refs, missing keys', () => {
    const sn = makeProfileView('SN');
    const p = sn.prov('law.rescueWindow');
    expect(p.source).toBe('state');
    expect(p.verified).toBe(true);
    expect(p.chain[0]?.layerId).toBe('state-profiles.SN');
    expect(sn.prov('law.stair.geometry').verified).toBe(false);
    expect(sn.refs(['law.window.ratio'])[0]).toMatchObject({ key: 'law.window.ratio', verified: true, source: 'common' });
    expect(sn.has('law.rescueWindow')).toBe(true);
  });
  it('track() records reads and hashes the subset', () => {
    const t = makeProfileView('SN').track('slotContext');
    t.get('law.window.ratio');
    t.tryGet('design.rooms');
    t.get('law.window.ratio');
    expect(t.reads()).toEqual(['design.rooms', 'law.window.ratio']);
    const t2 = makeProfileView('BY').track('slotContext');
    t2.get('law.window.ratio');
    t2.get('design.rooms');
    expect(t2.subsetHash()).toBe(t.subsetHash()); // same values in SN and BY
    const t3 = makeProfileView('BY').track('slotContext');
    t3.get('law.rescueWindow');
    const t4 = makeProfileView('SN').track('slotContext');
    t4.get('law.rescueWindow');
    expect(t3.subsetHash()).not.toBe(t4.subsetHash());
    expect(t.stage).toBe('slotContext');
  });
  it('get() of an absent key throws ProfileMissingError', () => {
    const v = makeProfileView('SN');
    const data = v.data;
    const saved = data.params['law.gk'];
    delete data.params['law.gk'];
    expect(() => v.get('law.gk')).toThrow(ProfileMissingError);
    expect(v.tryGet('law.gk')).toBeUndefined();
    data.params['law.gk'] = saved;
  });
  it('raw data builders', () => {
    expect(makeRulesJson().roomTypes.WOHNEN.minArea).toBe(14);
    expect(makeStateProfiles().SN['rescueWindow']?.verified).toBe(true);
  });
});

describe('Z2 geometry fixtures', () => {
  it('plate and skeleton are consistent', () => {
    const plate = makePlate25x13();
    const sk = makeSkeletonZ2();
    const arm = plate.arms[0]!;
    expect([arm.length, arm.depth]).toEqual([24300, 12300]);
    expect(isRectilinear(plate.innerLocal)).toBe(true);
    const core = sk.cores[0]!;
    expect(containsRect(arm.rect, core.rect)).toBe(true);
    expect(containsRect(core.rect, core.landing)).toBe(true);
    expect(applyD4Rect(core.transform, { x0: 0, y0: 0, x1: core.baustein.w, y1: core.baustein.d })).toEqual(core.rect);
    expect(applyD4Rect(core.transform, core.baustein.landing)).toEqual(core.landing);
    expect(plate.facades.map((f) => f.outwardAzimuth)).toEqual([180, 90, 0, 270]);
  });
  it('slot context: voids in box, labels sorted, seed from cacheKey, canonical entry on S', () => {
    const ctx = makeSlotContext3Zi();
    for (const v of ctx.voids) expect(containsRect(ctx.box, v)).toBe(true);
    const keys = ctx.labels.map((l) => l.kind);
    expect([...keys].sort()).toEqual(keys);
    expect(ctx.seed).toBe(deriveSeed(20261030, ctx.cacheKey));
    expect(applyD4Side(ctx.toCanonical.d4, ctx.entry.side)).toBe('S');
    const boxC = applyD4Rect(ctx.toCanonical, ctx.box);
    expect([boxC.x0, boxC.y0]).toEqual([0, 0]);
    expect(ctx.labels.filter((l) => l.kind === 'ENTRY')[0]?.interval).toEqual(ctx.entry.interval);
  });
  it('derivation: guillotine leaves tile box minus voids (canonical frame)', () => {
    const ctx = makeSlotContext3Zi();
    const d = makeDerivation3Zi();
    const leaves = Object.values(d.tree.nodes).filter((n) => n.kind === 'leaf');
    const rooms = leaves.filter((n) => n.tag);
    const voids = ctx.voids.map((v) => applyD4Rect(ctx.toCanonical, v));
    const box = applyD4Rect(ctx.toCanonical, ctx.box);
    expect(overlapsAny(leaves.map((l) => l.rect))).toBe(false);
    expect(rectsUnionArea(leaves.map((l) => l.rect))).toBe(areaMm2(box));
    expect(rectsUnionArea(rooms.map((l) => l.rect))).toBe(areaMm2(box) - voids.reduce((a, v) => a + areaMm2(v), 0));
    // cut children share the cut line
    for (const n of Object.values(d.tree.nodes)) {
      if (n.kind !== 'cut') continue;
      const [lo, hi] = n.children!.map((id) => d.tree.nodes[id]!.rect) as [Rect, Rect];
      const cut = d.cuts.find((c) => c.id === n.cutVarId)!;
      expect(cut.axis).toBe(n.axis);
      if (n.axis === 'x') expect([lo.x1, hi.x0]).toEqual([cut.value, cut.value]);
      else expect([lo.y1, hi.y0]).toEqual([cut.value, cut.value]);
      expect(cut.lo).toBeLessThan(cut.value);
      expect(cut.hi).toBeGreaterThan(cut.value);
    }
    const back = invertT(ctx.toCanonical);
    expect(applyD4Rect(back, box)).toEqual(ctx.box);
    for (const r of d.rooms) expect(r.rects.length).toBeLessThanOrEqual(2);
  });
  it('certified instance: Diele hub, depth ≤ 3, syntax metrics', () => {
    const inst = makeCertifiedInstance3Zi();
    expect(inst.mergePattern).toBe('k+e|w');
    expect(inst.depthByNode['d']).toBe(1);
    expect(Math.max(...Object.values(inst.depthByNode))).toBeLessThanOrEqual(3);
    expect(inst.baselineSyntax.cyclomatic).toBe(0);
    // ring k=7, TD=9 ⇒ MD = 1.5 (Regelwerk test case)
    const ring = computeSyntax(
      ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ id, type: 'ZIMMER' as const })),
      [['a', 'b'], ['a', 'c'], ['a', 'd'], ['b', 'e'], ['c', 'f'], ['d', 'g']].map(([a, b]) => ({ a: a!, b: b! })),
      'a',
    );
    expect(ring.perNode['a']?.TD).toBe(9);
    expect(ring.perNode['a']?.MD).toBe(1.5);
  });
  it('detailed floor: rooms do not overlap, doors sit on shared walls, ids unique', () => {
    const f = makeDetailedFloorZ2();
    expect(f.units.length).toBe(2);
    const ids = new Set<string>();
    for (const u of f.units) {
      const rects = u.rooms.flatMap((r) => r.axisRects);
      expect(overlapsAny(rects)).toBe(false);
      const shaft = f.shafts.find((s) => s.servesSlotIds.includes(u.slotId))!;
      expect(rects.some((r) => areaMm2(r) > 0 && overlapsAny([r, shaft.rect]))).toBe(false);
      expect(polygonArea(u.polygon)).toBe(rectsUnionArea(rects));
      for (const d of u.doors) {
        if (d.kind !== 'interior') continue;
        const a = u.rooms.find((r) => r.id === d.between[0])!;
        const b = u.rooms.find((r) => r.id === d.between[1])!;
        const len = Math.max(...a.axisRects.flatMap((x) => b.axisRects.map((y) => sharedLength(x, y))));
        expect(len).toBeGreaterThanOrEqual(d.roughWidth + 200);
      }
      for (const r of u.rooms) if (r.habitable) expect(r.facadeIds.length).toBeGreaterThan(0);
      for (const r of u.rooms) if (r.habitable) expect(u.windows.some((w) => w.roomId === r.id)).toBe(true);
      for (const x of [...u.rooms, ...u.doors, ...u.windows, ...u.walls]) {
        expect(ids.has(x.id)).toBe(false);
        ids.add(x.id);
      }
    }
    const [u0, u1] = f.units;
    expect(u0!.rooms.map((r) => r.areaNet)).toEqual(u1!.rooms.map((r) => r.areaNet));
    expect(f.instanceByUnit['unit:0']?.id).toBe(u0!.instanceId);
  });
  it('variant: complete, hashes stable', () => {
    const v = makeVariantZ2();
    expect(v.resultHash).toMatch(/^[0-9a-f]{16}$/);
    expect(v.floor.units.every((u) => u.graphs.fidelity.equalToCertified)).toBe(true);
    expect(v.report.warnings.map((f) => f.ruleId)).toContain('FOE-FLAECHE');
    expect(v.report.conformLabel).toBe('plausibel');
    expect(v.score.S).toBeGreaterThan(0);
    expect(v.score.S).toBeLessThanOrEqual(1);
    expect(Object.keys(v.score.terms).length).toBe(16); // + s_size (RFC 010), s_storage (RFC 011)
    expect(v.metrics.totalUnits).toBe(2);
    expect(v.floor.floorGraph.coreDegrees['core:0']).toBe(2);
  });
});
