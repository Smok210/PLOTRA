/** RFC 014 U4 (Referenzmodus, WP-E9): unit tests of gen/reference on synthetic data (no library file needed). */
import { afterEach, describe, expect, it } from 'vitest';
import type { DeriveResult, UnitDerivation } from '@/model';
import { GRID_MM } from '@/model';
import { makeCertifiedInstance3Zi, makeProfileView, makeSlotContext3Zi } from '../../../test/fixtures/builders';
import {
  axisMap, classOf, clusterEdges, countsCompatible, decodeReferenceLibrary, deriveReference, instanceInfo, lageOf, matchInstance, orientations,
  orientUnit, rasterise, referenceLibrary, referenceMemoTag, retrieve, ReferenceLibraryError, setReferenceLibrary, slotView, toRef, toReferenceRecord,
  withReferences,
} from './index';
import { contacts, entryContacts, refCounts, repairEntrance, type RefRoomView } from './match';
import type { Grouped } from './adapt';

const TYPES = ['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'KUECHE', 'KOCHNISCHE', 'SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER', 'DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL', 'X'];
const T = (t: string) => TYPES.indexOf(t);
/** rectangle ring in 50-mm units */
const rect = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];

/** a 3-Zi reference unit 9 × 12 m (50-mm units): Diele in the middle column with the door at the bottom */
function unit3(id: string, zi = 3, area = 72) {
  return {
    i: id, s: 4711, p: 1, z: zi, a: area, qu: 90, w: 180, d: 240, fs: [0, 240, 180, 240], cs: [180, 0, 0, 0], e: [80, 0], er: 0,
    r: [
      [T('DIELE'), ...rect(60, 0, 120, 180)],
      [T('SCHLAFEN'), ...rect(0, 0, 60, 120)],
      [T('ZIMMER'), ...rect(0, 120, 60, 180)],
      [T('BAD'), ...rect(120, 0, 180, 60)],
      [T('ABSTELL'), ...rect(120, 60, 180, 120)],
      [T('WOHNEN'), 120, 120, 180, 120, 180, 240, 60, 240, 60, 180, 120, 180],
      [T('KUECHE'), ...rect(0, 180, 60, 240)],
    ],
    sh: [rect(170, 0, 180, 10)], dr: [[0, 1, 80], [0, 2, 80], [0, 3, 80], [0, 4, 80], [0, 5, 90]], f: { lage: 'dreiseitig', nfs: 3, acc: 'Zweispänner', gcl: 'orthogonal', efd: 2 },
  };
}

function file(units: unknown[]) {
  return { schema: 'bkgh-reference-library/1', internalOnly: true, quantMm: 50, roomTypes: TYPES, attribution_de: 'test', holdoutSalt: 'bkgh-holdout/1', counts: {}, units };
}

afterEach(() => setReferenceLibrary(null));

describe('gen/reference – library', () => {
  it('decodes the compact file (mm, room types, doors) and refuses other schemas or a missing internalOnly flag', () => {
    const lib = decodeReferenceLibrary(file([unit3('3CSD:4711:b'), unit3('3CSD:4711:a'), unit3('3CSD:1:x', 2, 50)]));
    expect(lib.units.map((u) => u.id)).toEqual(['3CSD:1:x', '3CSD:4711:a', '3CSD:4711:b']);
    const u = lib.units[1]!;
    expect([u.W, u.D, u.zimmer, u.unitType]).toEqual([9000, 12000, 3, '3Zi']);
    expect(u.rooms[0]).toMatchObject({ type: 'DIELE', bbox: { x0: 3000, y0: 0, x1: 6000, y1: 9000 }, area: 27e6 });
    expect(u.doors[4]).toEqual([0, 5, 900]);
    expect(lib.byZimmer.get(3)?.length).toBe(2);
    expect(toReferenceRecord(u)).toMatchObject({ id: '3CSD:4711:a', dataset: '3CSD', siteId: 4711, unitType: '3Zi' });
    expect(decodeReferenceLibrary(file([unit3('3CSD:4711:a')])).version).toBe(decodeReferenceLibrary(file([unit3('3CSD:4711:a')])).version);
    expect(() => decodeReferenceLibrary({ ...file([]), schema: 'x' })).toThrow(ReferenceLibraryError);
    expect(() => decodeReferenceLibrary({ ...file([]), internalOnly: false })).toThrow(ReferenceLibraryError);
  });

  it('memo tag: empty with the option off, carries the library version with the option on', () => {
    expect(referenceMemoTag({ referenceMode: false })).toBe('');
    expect(referenceMemoTag({ referenceMode: true })).toBe('|ref:none');
    const lib = decodeReferenceLibrary(file([unit3('3CSD:4711:a')]));
    setReferenceLibrary(lib);
    expect(referenceLibrary()).toBe(lib);
    expect(referenceMemoTag({ referenceMode: true })).toBe(`|ref:${lib.version}`);
  });
});

describe('gen/reference – band map', () => {
  it('clusters edges, keeps the ends and the order', () => {
    expect(clusterEdges([100, 3000, 3100, 6000, 8950], 9000)).toEqual([0, 3050, 6000, 9000]);
  });

  it('maps bands monotonically onto the slot, snaps inner edges to 125 mm, service bands keep their size', () => {
    const m = axisMap([0, 3000, 4500, 9000], [false, true, false], 0, 10050);
    expect(m.slot[0]).toBe(0);
    expect(m.slot[m.slot.length - 1]).toBe(10050);
    for (let i = 1; i + 1 < m.slot.length; i++) expect((m.slot[i] as number) % GRID_MM).toBe(0);
    for (let i = 1; i < m.slot.length; i++) expect(m.slot[i]!).toBeGreaterThan(m.slot[i - 1]!);
    // the rigid (service) band 3000…4500 keeps ≈ 1,5 m, the flexible ones take the extra 1,05 m
    expect(Math.abs(m.slot[2]! - m.slot[1]! - 1500)).toBeLessThanOrEqual(GRID_MM);
    expect(m.flex).toBeGreaterThan(1);
    expect(toRef(m, 0)).toBe(0);
    expect(toRef(m, 10050)).toBe(9000);
    expect(toRef(m, m.slot[1]!)).toBeCloseTo(3000, 6);
  });

  it('lage of the facade sides', () => {
    expect([lageOf([]), lageOf(['S']), lageOf(['S', 'N']), lageOf(['S', 'W']), lageOf(['S', 'W', 'N']), lageOf(['S', 'E', 'N', 'W'])]).toEqual(['innen', 'einseitig', 'durchgesteckt', 'Ecke', 'dreiseitig', 'allseitig']);
  });
});

describe('gen/reference – retrieval and rasterisation', () => {
  it('retrieves only units of the slot room count, deterministically, with the entrance on the slot entry side', () => {
    const ctx = makeSlotContext3Zi();
    const lib = decodeReferenceLibrary(file([unit3('3CSD:4711:a'), unit3('3CSD:4711:b'), unit3('3CSD:1:x', 2, 50)]));
    const s = slotView(ctx);
    const a = retrieve(lib, s, undefined, 8);
    const b = retrieve(lib, s, undefined, 8);
    expect(a.map((x) => x.unit.id)).toEqual(b.map((x) => x.unit.id));
    expect(a.every((x) => x.unit.zimmer === 3)).toBe(true);
    for (const o of orientations(lib.units[1]!, s)) expect(o.d4 >= 0 && o.d4 < 8).toBe(true);
    expect(orientations(lib.units[1]!, s).length).toBe(2);
    for (const x of a) expect(x.similarity).toBeGreaterThan(0);
  });

  it('rasterises a reference into the slot box: every cell outside the voids carries a room, the room programme survives', () => {
    const ctx = makeSlotContext3Zi();
    const lib = decodeReferenceLibrary(file([unit3('3CSD:4711:a')]));
    const u = lib.units[0]!;
    const o = orientations(u, slotView(ctx))[0]!;
    const grid = rasterise(orientUnit(u, o), ctx.box, ctx.voids);
    expect(grid.xs[0]).toBe(ctx.box.x0);
    expect(grid.xs[grid.xs.length - 1]).toBe(ctx.box.x1);
    const labels = new Set(grid.labels.flat());
    for (const k of [0, 1, 2, 3, 5, 6]) expect(labels.has(k), `Raum ${k}`).toBe(true);
    for (let j = 0; j < grid.labels.length; j++) for (let i = 0; i < grid.labels[j]!.length; i++) {
      const cx = (grid.xs[i]! + grid.xs[i + 1]!) / 2;
      const cy = (grid.ys[j]! + grid.ys[j + 1]!) / 2;
      const inVoid = ctx.voids.some((v) => cx > v.x0 && cx < v.x1 && cy > v.y0 && cy < v.y1);
      expect(grid.labels[j]![i]! >= 0, `Zelle ${i},${j}`).toBe(!inVoid);
    }
  });
});

describe('gen/reference – instance matching', () => {
  /** 3 × 4 cells of 3 m: Diele in the middle column, door on S between x 3,5 and 5,0 m */
  function grid(): { g: Grouped; rooms: RefRoomView[] } {
    const cells = [
      ['r1', 'r0', 'r3'],
      ['r1', 'r0', 'r4'],
      ['r2', 'r0', 'r5'],
      ['r6', 'r5', 'r5'],
    ];
    const g: Grouped = { xs: [0, 3000, 6000, 9000], ys: [0, 3000, 6000, 9000, 12000], cells };
    const types = ['DIELE', 'SCHLAFEN', 'ZIMMER', 'BAD', 'ABSTELL', 'WOHNEN', 'KUECHE'] as const;
    const area: Record<string, number> = {};
    for (const row of cells) for (const c of row) area[c] = (area[c] ?? 0) + 9e6;
    const rooms = types.map((t, k) => ({ id: `r${k}`, type: t, cls: classOf(t), area: area[`r${k}`] ?? 0 }));
    return { g, rooms };
  }
  const line = { side: 'S' as const, lo: 3500, hi: 5000, c: 0 };

  it('maps the reference rooms onto the certified 3-Zi instance (Diele at the door, kitchen open to Wohnen)', () => {
    const { g, rooms } = grid();
    const info = instanceInfo(makeCertifiedInstance3Zi());
    expect(countsCompatible(info, refCounts(rooms))).toBe(true);
    const c = contacts(g);
    const m = matchInstance(info, { rooms, grid: g, pair: c.pair, entry: entryContacts(g, line), entryLine: line, doors: new Set(), minDoor: 1000, minOpen: 900, minEntry: 900 });
    expect(m).not.toBeNull();
    expect(m!.cells[0]).toEqual(['s', 'd', 'b']);
    expect(m!.cells[3]).toEqual(['k+e', 'w', 'w']);
  });

  it('refuses the instance when a contract door has no shared wall (bath away from the Diele)', () => {
    const { g, rooms } = grid();
    // the bath moves to the far corner: it touches only the Wohnen
    g.cells[0] = ['r1', 'r0', 'r4'];
    g.cells[3] = ['r6', 'r5', 'r3'];
    const c = contacts(g);
    const why = new Map<string, number>();
    const m = matchInstance(instanceInfo(makeCertifiedInstance3Zi()), { rooms, grid: g, pair: c.pair, entry: entryContacts(g, line), entryLine: line, doors: new Set(), minDoor: 1000, minOpen: 900, minEntry: 900, why });
    expect(m).toBeNull();
    expect([...why.keys()].join(' ')).toMatch(/b|s/);
  });

  it('entrance repair extends the Diele to the entry interval', () => {
    const { g } = grid();
    g.cells[0] = ['r1', 'r1', 'r3'];
    expect(repairEntrance(g, line, 'r0')).toBeGreaterThan(0);
    expect(g.cells[0]![1]).toBe('r0');
  });
});

describe('gen/reference – derivation and merge', () => {
  it('no candidates with the option off or without a library', () => {
    const ctx = makeSlotContext3Zi();
    const P = makeProfileView('SN');
    const cert = { bindings: [], instancesByType: { '3Zi': [makeCertifiedInstance3Zi()] } } as never;
    const budget = { maxSkeletons: 12, maxPartitionsPerSkeleton: 6, maxExpansionsPerContext: 20000, maxRepairNodes: 4096, maxPolishSweeps: 60, derivationsPerContext: 3, floorBeam: 6, safetyMs: 15000 };
    expect(deriveReference(ctx, cert, P, budget, { referenceMode: true } as never, undefined, null).derivations).toEqual([]);
    const lib = decodeReferenceLibrary(file([unit3('3CSD:4711:a')]));
    expect(deriveReference(ctx, cert, P, budget, { referenceMode: false } as never, undefined, lib).derivations).toEqual([]);
  });

  it('withReferences: identity without references, else merged by cost then id; flagged references only without clean base layouts', () => {
    const d = (id: string, cost: number, terms: Record<string, number> = {}) => ({ id, cost, costTerms: terms }) as unknown as UnitDerivation;
    const base: DeriveResult = { derivations: [d('b1', 2), d('b2', 3)], rejections: [], stats: { expansions: 0, memoHits: 0, patternsTried: 0, repairNodes: 0, budgetExhausted: false } };
    expect(withReferences(base, { derivations: [], rejections: [], retrieved: 0, adapted: 0 })).toBe(base);
    const merged = withReferences(base, { derivations: [d('r1', 2.5), d('r0', 1)], rejections: [], retrieved: 2, adapted: 2 });
    expect(merged.derivations.map((x) => x.id)).toEqual(['r0', 'b1', 'r1', 'b2']);
    const flagged = withReferences(base, { derivations: [d('rf', 1, { 'fx2:diele': 0 })], rejections: [], retrieved: 1, adapted: 1 });
    expect(flagged.derivations.map((x) => x.id)).toEqual(['b1', 'b2']);
  });
});
