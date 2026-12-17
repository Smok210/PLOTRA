/**
 * AP-6 (datensaetze-integration §1.3 Stufe 1, RFC 010 §4, RFC 011 D1–D4): thresholds from the SD v3 priors, s_size,
 * s_storage, bath quality in s_furn, kitchen checks, ring bonus, new design penalties.
 */
import { describe, expect, it } from 'vitest';
import type { DetailedUnit, ProfileView, ResolvedRoomPrior, Room, RuleReport, StorageOptions } from '@/model';
import { storageBalance } from '@/core';
import {
  makeDetailedFloorZ2, makeGenInput, makePlate25x13, makeProfileView, makeVariantZ2,
} from '../../test/fixtures/builders';
import { DESIGN_PENALTY, bayOpeningLength, computeMetrics, designQuality, kitchenChecks, roomPriorOf, terms } from './index';

describe('AP-6 thresholds', () => {
  it('s_shaft: sanitary full at ≤ 0,5 m and 0 from 2 m; kitchen / HWR full at ≤ 2 m, 0 at 6 m', () => {
    expect(terms.shaftPointScore(0.5)).toBe(1);
    expect(terms.shaftPointScore(1.25)).toBeCloseTo(0.5, 9);
    expect(terms.shaftPointScore(2)).toBe(0);
    expect(terms.shaftPointScore(1.9, 'kitchen')).toBe(1);
    expect(terms.shaftPointScore(4, 'kitchen')).toBeCloseTo(0.5, 9);
    expect(terms.shaftPointScore(6, 'hwr')).toBe(0);
    expect(terms.sShaft([{ d: 0.2, kind: 'sanitary' }, { d: 4, kind: 'kitchen' }], false)).toBeCloseTo(0.75, 9);
    expect(terms.sShaft([], false)).toBe(1);
  });

  it('s_circ: RFC 014 (U3b) steep curve 1 at c ≤ 0,08, 0 at c ≥ 0,16 – the SD v3 band stays for reference', () => {
    // Fixer round 1: thresholds from the shipped SD v3 priors, not from MSD (§6.2 L3 c) – still exported (realism)
    expect(terms.SDV3_CIRC_SHARE[3]).toEqual({ p50: 0.118, p90: 0.176 });
    expect(terms.circBand(3)).toEqual({ p50: 0.118 + terms.CIRC_PATH_OFFSET, p90: 0.176 + terms.CIRC_PATH_OFFSET });
    expect(terms.circBand(9)).toEqual(terms.circBand(5));
    for (const zi of [1, 2, 3, 4, 5]) {
      expect(terms.sCirc(terms.S_CIRC_FULL, zi)).toBe(1);
      expect(terms.sCirc(0.12, zi)).toBeCloseTo(0.5, 9);
      expect(terms.sCirc(terms.S_CIRC_ZERO, zi)).toBe(0);
    }
    // the SD v3 median 4 Zi (+ path strips) is no longer free: c = 0,144 ⇒ 0,2 (G5 critique c ≈ 0,146 ⇒ ≈ 0,18)
    expect(terms.sCirc(terms.circBand(4).p50, 4)).toBeCloseTo(0.2, 9);
    expect(terms.sCirc(0.146, 4)).toBeCloseTo(0.175, 9);
  });

  it('aspect band per type from soft/hard maxAspect and the SD v3 quantiles', () => {
    expect(terms.aspectBand('ZIMMER', { maxAspect: 1.6, maxAspectHard: 1.9 })).toEqual({ full: 1.6, zero: 1.9 });
    expect(terms.aspectBand('SCHLAFEN', { maxAspect: 1.6, maxAspectHard: 1.7 })).toEqual({ full: 1.6, zero: 1.7 });
    const bad = terms.aspectBand('BAD', { maxAspect: 2.0 });
    expect(bad.full).toBeCloseTo(1.62, 9);
    expect(bad.zero).toBeCloseTo(2.01, 9);
    const wc = terms.aspectBand('WC', { maxAspect: 2.0 });
    expect(wc.full).toBeCloseTo(1.81, 9);
    expect(wc.zero).toBeCloseTo(2.275, 9);
    expect(terms.aspectBand('ESSEN', null)).toEqual(terms.DEFAULT_ASPECT_BAND);
    const z = terms.aspectBand('ZIMMER', { maxAspect: 1.6, maxAspectHard: 1.9 });
    expect(terms.aspectScore(1.75, z)).toBeCloseTo(0.5, 9);
    expect(terms.aspectScore(1.9, z)).toBe(0);
    // SD v3 p90 lies at (or just below) the zero line, the median scores 1
    expect(terms.aspectScore(1.43, z)).toBe(1);
    expect(terms.sArModule([{ aspect: 1.75, band: z }, 1.0], [true])).toBeCloseTo(0.5 * 0.75 + 0.5, 9);
  });

  it('C-S4 ring is a bonus (0,66 without a day ring from 3 Zi), night ring halves', () => {
    expect(terms.ringBonus(3, 1, 0)).toBe(1);
    expect(terms.ringBonus(3, 0, 0)).toBeCloseTo(0.66, 9);
    expect(terms.ringBonus(2, 0, 0)).toBe(1);
    expect(terms.ringBonus(4, 1, 1)).toBeCloseTo(0.5, 9);
  });
});

describe('s_furn bath part (D3)', () => {
  it('bath quality 1,50 → 1,70 m; BF minimum above the quality width ⇒ 1', () => {
    expect(terms.bathQuality(1.5, 1.5, 1.7)).toBe(0);
    expect(terms.bathQuality(1.6, 1.5, 1.7)).toBeCloseTo(0.5, 9);
    expect(terms.bathQuality(1.9, 1.5, 1.7)).toBe(1);
    expect(terms.bathQuality(2.1, 2.1, 1.7)).toBe(1);
    expect(terms.bathQuality(1.5, 1.5, undefined)).toBe(1);
  });
  it('0,55 beds + 0,35 living/kitchen + 0,10 bath, renormalised over present parts', () => {
    expect(terms.sFurn([3], [true], [0])).toBeCloseTo(0.9, 9);
    expect(terms.sFurn([3], [false], [1])).toBeCloseTo(0.65, 9);
    expect(terms.sFurn([], [true], [0])).toBeCloseTo(0.35 / 0.45, 9);
    expect(terms.sFurn([3, 0], [true, false])).toBeCloseTo(0.5, 9); // without baths as before (0,6/0,4 ≈ 0,55/0,35)
    expect(terms.sFurn([], [], [])).toBe(1);
  });
});

describe('s_size (RFC 010 §4)', () => {
  it('area-weighted Gauss likelihood in log space, σ ≥ 0,05, neutral without priors', () => {
    expect(terms.sSize([])).toBe(1);
    expect(terms.sSize([{ area: 12, target: 12, sigmaLn: 0.15 }])).toBe(1);
    const one = terms.sSize([{ area: 12 * Math.exp(0.15), target: 12, sigmaLn: 0.15 }]);
    expect(one).toBeCloseTo(Math.exp(-0.5), 9);
    const two = terms.sSize([{ area: 30, target: 30, sigmaLn: 0.3 }, { area: 10, target: 5, sigmaLn: 0.01 }]);
    const z = Math.log(2) / 0.05;
    expect(two).toBeCloseTo((30 * 1 + 10 * Math.exp(-(z * z) / 2)) / 40, 9);
    // symmetric in log space: half and double the target score the same
    expect(terms.sSize([{ area: 6, target: 12, sigmaLn: 0.3 }])).toBeCloseTo(terms.sSize([{ area: 24, target: 12, sigmaLn: 0.3 }]), 9);
  });
});

describe('s_storage (RFC 011, D1)', () => {
  it('s = min(1, counted/target) on the shared balance (core/storage: ABSTELL + (HWR − Geräte) + niches + cellar)', () => {
    const f = terms.DEFAULT_STORAGE_FACTORS;
    const appl = terms.DEFAULT_HWR_APPLIANCE_M2;
    const rooms = [{ type: 'ABSTELL', areaNet: 3 }, { type: 'ABSTELL', variant: 'HWR', areaNet: 1.72 }, { type: 'BAD', areaNet: 5 }];
    const b = storageBalance(rooms, 0.5, { targetM2: 5, cellarM2: 0, countNiches: true }, f, undefined, appl);
    expect(b.countedM2).toBeCloseTo(4.5, 9);
    expect(b.inUnitM2).toBeCloseTo(5.22, 9);
    expect(terms.sStorage(b)).toBeCloseTo(0.9, 9);
    expect(terms.sStorage(storageBalance(rooms, 0.5, { targetM2: 5, cellarM2: 0, countNiches: false }, f, undefined, appl))).toBeCloseTo(0.8, 9);
    const cellar = storageBalance([{ type: 'ABSTELL', areaNet: 1 }], 0, { targetM2: 5, cellarM2: 6, countNiches: true }, f);
    expect(terms.sStorage(cellar)).toBe(1);
    expect(cellar.inUnitM2).toBe(1);
    expect(terms.sStorage(undefined)).toBe(1);
    expect(terms.sStorage({ countedM2: 0, targetM2: 0 })).toBe(1);
  });
});

describe('design penalties (RFC 011)', () => {
  it('EV-STORAGE, EV-HWR, EV-KUECHE-* lower Q per unit', () => {
    const w = (ruleId: string) => ({ ...(makeVariantZ2().report.warnings[0] ?? {}), ruleId, status: 'fail', severity: 'warning' }) as RuleReport['warnings'][number];
    for (const id of ['EV-STORAGE', 'EV-HWR', 'EV-KUECHE-ZONE', 'EV-KUECHE-GESCHLOSSEN']) expect(DESIGN_PENALTY[id]).toBeGreaterThan(0);
    expect(designQuality({ hard: [], warnings: [w('EV-STORAGE'), w('EV-KUECHE-ZONE')] }, 2)).toBeCloseTo(1 - (DESIGN_PENALTY['EV-STORAGE']! + DESIGN_PENALTY['EV-KUECHE-ZONE']!) / 2, 9);
  });
});

// ---------------------------------------------------------------------------------------------------------------------

const R = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });

function metricsOf(opts?: { storage?: Partial<StorageOptions>; kitchenMode?: 'auto' | 'wohnkueche' | 'geschlossen' }, P: ProfileView = makeProfileView('SN'), mutate?: (u: DetailedUnit) => void) {
  const v = makeVariantZ2();
  const df = makeDetailedFloorZ2();
  if (mutate) for (const u of df.units) mutate(u);
  const ug = Object.fromEntries(v.floor.units.map((u) => [u.id, u.graphs]));
  const input = { ...makeGenInput('G1-Z2-25x13', 'SN'), ...(opts ? { options: opts } : {}) };
  return { df, m: computeMetrics({ input, plate: makePlate25x13(), floor: df, unitGraphs: ug, floorGraph: v.floor.floorGraph, escape: [], pairTerms: {} }, P) };
}

describe('computeMetrics with options and priors', () => {
  it('storage balance from the default options (on, target 3 m², Nutzer 17.12.2026); off ⇒ no balance, s_storage 1', () => {
    const { df, m } = metricsOf();
    const u0 = m.units['unit:0']!;
    const abst = df.units[0]!.rooms.filter((r) => r.type === 'ABSTELL').reduce((a, r) => a + r.areaNet, 0);
    expect(u0.storage).toBeDefined();
    expect(u0.storage!.targetM2).toBe(3);
    expect(u0.storage!.roomM2).toBeCloseTo(abst, 4);
    expect(u0.terms.s_storage).toBeCloseTo(Math.min(1, abst / 3), 8);
    const off = metricsOf({ storage: { enabled: false } }).m.units['unit:0']!;
    expect(off.storage).toBeUndefined();
    expect(off.terms.s_storage).toBe(1);
    const big = metricsOf({ storage: { targetM2: 20, cellarM2: 2 } }).m.units['unit:0']!;
    expect(big.terms.s_storage).toBeCloseTo((abst + 2) / 20, 6);
  });

  it('an HWR counts with its area minus the appliances and is a wet point of the shaft term', () => {
    const { df, m } = metricsOf(undefined, makeProfileView('SN'), (u) => {
      for (const r of u.rooms) if (r.type === 'ABSTELL') (r as Room).variant = 'HWR';
    });
    const u0 = m.units['unit:0']!;
    const a = df.units[0]!.rooms.find((r) => r.type === 'ABSTELL')!;
    expect(u0.storage!.hwrM2).toBeCloseTo(a.areaNet, 4);
    // Fixer round 2 (rules.json 1.1.2): an HWR counts with its area minus the appliance footprint (2 × 0,6 × 0,6 m)
    expect(u0.storage!.countedM2).toBeCloseTo(a.areaNet - 0.72 + u0.storage!.nicheM2, 2);
    expect(u0.shaftDistances[a.id]).toBeDefined();
  });

  it('s_size is 1 without priors and < 1 with priors off target (plain data or ProfileView.roomPrior)', () => {
    const base = makeProfileView('SN');
    expect(metricsOf(undefined, base).m.units['unit:0']!.terms.s_size).toBe(1);
    const { df } = metricsOf();
    const rooms = df.units[0]!.rooms;
    const zimmer = rooms.find((r) => r.type === 'ZIMMER')!;
    const prior = (type: ResolvedRoomPrior['type'], target: number): ResolvedRoomPrior => ({ type, zi: 3, targetM2: target, capM2: target * 1.2, widthM: 2.4, sigmaLn: 0.15, provenance_de: 'Test' });
    const onTarget: ProfileView = { ...base, data: { ...base.data, priors: { hash: 'h', provenance_de: 'p', attribution_de: 'a', rooms: [prior('ZIMMER', zimmer.areaNet)] } } };
    expect(roomPriorOf(onTarget, 'ZIMMER', 3)?.targetM2).toBe(zimmer.areaNet);
    expect(roomPriorOf(onTarget, 'ZIMMER', 7)?.zi).toBe(3); // Zi clamped to the range of the type
    expect(roomPriorOf(onTarget, 'BAD', 3)).toBeNull();
    expect(metricsOf(undefined, onTarget).m.units['unit:0']!.terms.s_size).toBeCloseTo(1, 9);
    const off: ProfileView = { ...base, roomPrior: (t, zi) => (t === 'ZIMMER' ? { ...prior('ZIMMER', zimmer.areaNet * Math.exp(0.15)), zi } : null) };
    expect(metricsOf(undefined, off).m.units['unit:0']!.terms.s_size).toBeCloseTo(Math.exp(-0.5), 6);
    // a storage room is not pulled back to the small Swiss median while the option asks for 3 m²
    const abst = rooms.find((r) => r.type === 'ABSTELL')!;
    const swiss: ProfileView = { ...base, roomPrior: (t, zi) => (t === 'ABSTELL' ? { ...prior('ABSTELL', 2.1), zi, sigmaLn: 0.55 } : null) };
    const withOpt = metricsOf(undefined, swiss).m.units['unit:0']!.terms.s_size!;
    const withoutOpt = metricsOf({ storage: { enabled: false } }, swiss).m.units['unit:0']!.terms.s_size!;
    expect(withOpt).toBeGreaterThan(withoutOpt);
    expect(withOpt).toBeCloseTo(terms.sizeLikelihood({ area: abst.areaNet, target: 3, sigmaLn: 0.55 }), 6);
  });

  it('kitchen mode: a merged kitchen without bay fails in "wohnkueche" and – Phase C Fixer 2 – in "auto" from 3 Zi', () => {
    const r = metricsOf({ kitchenMode: 'auto' });
    const auto = r.m.units['unit:0']!.terms.s_furn!;
    const wk = metricsOf({ kitchenMode: 'wohnkueche' }).m.units['unit:0']!.terms.s_furn!;
    const geschlossen = metricsOf({ kitchenMode: 'geschlossen' }).m.units['unit:0']!.terms.s_furn!;
    expect(geschlossen).toBeLessThanOrEqual(auto);
    const zi = Number.parseInt(makeDetailedFloorZ2().units[0]!.unitType, 10);
    if (zi >= 3) expect(auto).toBe(wk); // the same failed check (baySeparable) as in "wohnkueche"
    else expect(auto).toBeGreaterThan(wk);
  });
});

describe('kitchen checks (D4)', () => {
  const unit = (): DetailedUnit => structuredClone(makeDetailedFloorZ2().units[0]!);

  it('opening of a bay inside a merged room', () => {
    // bay 3 × 2,5 m at the left of a 8 × 2,5 m strip: one interior side of 2,5 m
    expect(bayOpeningLength(R(0, 0, 3000, 2500), [R(0, 0, 8000, 2500)])).toBe(2500);
    // L-shape: bay is its own axis rect sharing 2,4 m with the dining rect
    expect(bayOpeningLength(R(0, 0, 3000, 2400), [R(0, 0, 3000, 2400), R(3000, 0, 7000, 4000)])).toBe(2400);
  });

  it('merged kitchen with a separable bay passes; too wide an opening fails', () => {
    const u = unit();
    const k = u.rooms.find((r) => r.mergedTags.includes('k'))!;
    const box = k.axisRects[0]!;
    const w = { ...(u.windows[0] ?? { id: 'win:t', wallId: 'w', roughWidth: 1135, roughHeight: 1385, sill: 900, azimuth: 180, isRescue: false, isFrenchDoor: false, onGallery: false }), roomId: k.id, center: { x: box.x0, y: box.y0 + 1200 } };
    u.windows = [w];
    const H = 2400;
    k.axisRects = [R(box.x0, box.y0, box.x0 + 3000, box.y0 + H), R(box.x0 + 3000, box.y0, box.x0 + 8000, box.y0 + 4000)];
    k.bays = [{ tag: 'k', type: 'KUECHE', rect: k.axisRects[0]! }];
    const ok = kitchenChecks(u, 'wohnkueche').filter((c) => c.roomId === k.id);
    expect(ok.map((c) => c.id).sort()).toEqual(['bayArea', 'bayOpening', 'bayWindow']);
    expect(ok.every((c) => c.pass)).toBe(true);
    k.axisRects = [R(box.x0, box.y0, box.x0 + 8000, box.y0 + 4000)];
    k.bays = [{ tag: 'k', type: 'KUECHE', rect: R(box.x0, box.y0, box.x0 + 2000, box.y0 + 4000) }];
    const wide = kitchenChecks(u, 'wohnkueche').filter((c) => c.roomId === k.id);
    expect(wide.find((c) => c.id === 'bayOpening')!.pass).toBe(false); // 4,0 m > 2,5 m
    expect(wide.find((c) => c.id === 'bayArea')!.pass).toBe(true);
    expect(kitchenChecks(u, 'geschlossen').some((c) => c.id === 'modeMatch' && !c.pass)).toBe(true);
  });

  it('closed kitchen: daylight and minimum area; 1 Zi (Kochnische) has no checks', () => {
    const u = unit();
    const k = u.rooms.find((r) => r.mergedTags.includes('k'))!;
    k.mergedTags = ['k'];
    k.areaNet = 7;
    u.openings = u.openings.filter((o) => !o.between.includes(k.id));
    u.doors = [...u.doors, { ...u.doors.find((d) => d.kind === 'interior')!, id: 'door:k', between: [u.rooms.find((r) => r.type === 'DIELE')!.id, k.id] }];
    u.windows = u.windows.filter((w) => w.roomId !== k.id);
    const c = kitchenChecks(u, 'auto').filter((x) => x.roomId === k.id);
    expect(c.find((x) => x.id === 'closedArea')!.pass).toBe(true);
    expect(c.find((x) => x.id === 'closedDaylight')!.pass).toBe(false);
    expect(kitchenChecks(u, 'wohnkueche').some((x) => x.id === 'modeMatch' && !x.pass)).toBe(true);
    expect(kitchenChecks({ ...u, unitType: '1Zi' }, 'wohnkueche')).toEqual([]);
  });
});
