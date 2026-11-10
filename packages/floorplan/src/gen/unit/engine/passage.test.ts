/**
 * EV-PASSAGE in the unit engine with the real slot walls (PassFrame, Phase E Integrator round 1): thicker party/core
 * walls are subtracted as blocked bands, not by moving whole rect sides (G4/BY: a Diele side touching a notch only on
 * part of its length was moved as a whole and cut the Diele into disconnected pieces – every layout failed).
 */
import { describe, expect, it } from 'vitest';
import type { DoorIntent } from '@/model';
import { makeProfileView } from '../../../../test/fixtures/builders';
import { unitParams } from './params';
import { type PassFrame, unitPassage } from './passage';

const params = unitParams(makeProfileView('BY'));

// G4/BY slot (canonical frame, wall-axis rects): the Diele runs past a 0,25-m wall pier (void) on its west side
const rooms = [
  { tag: 'd', type: 'DIELE' as const, rects: [{ x0: 0, y0: 5175, x1: 4525, y1: 5650 }, { x0: 250, y0: 5650, x1: 4525, y1: 6900 }, { x0: 0, y0: 6900, x1: 4525, y1: 7175 }] },
  { tag: 'z1', type: 'ZIMMER' as const, rects: [{ x0: 0, y0: 0, x1: 2775, y1: 5175 }] },
  { tag: 'hwr', type: 'ABSTELL' as const, rects: [{ x0: 4525, y0: 5175, x1: 7900, y1: 7175 }] },
];
const intents: DoorIntent[] = [
  { kind: 'entrance', a: 'd', b: 'EXT' } as DoorIntent,
  { kind: 'door', a: 'd', b: 'z1' } as DoorIntent,
  { kind: 'door', a: 'd', b: 'hwr' } as DoorIntent,
];
const entry = { side: 'N' as const, c: 7175, lo: 0, hi: 1375 };
const frame: PassFrame = {
  box: { x0: 0, y0: 0, x1: 7900, y1: 11800 },
  voids: [{ x0: 0, y0: 7175, x1: 1375, y1: 11800 }, { x0: 0, y0: 5650, x1: 250, y1: 6900 }],
  facades: [{ side: 'E', c: 7900, lo: 0, hi: 11800, gallery: false }, { side: 'S', c: 0, lo: 0, hi: 7900, gallery: false }],
};

describe('unitPassage mit PassFrame', () => {
  it('Wandpfeiler an einem Teil der Dielenseite trennt die Diele nicht', () => {
    expect(unitPassage(rooms, intents, entry, params)?.ok).toBe(true);
    expect(unitPassage(rooms, intents, entry, params, undefined, frame)?.ok).toBe(true);
  });

  it('dicke Kernwand an einem schmalen Dielenarm wird abgezogen', () => {
    // a 1,05-m arm beside the core (void west): passes on axis rects, fails with the core wall band
    const arm = [{ tag: 'd', type: 'DIELE' as const, rects: [{ x0: 1375, y0: 1000, x1: 2425, y1: 7175 }] }, { tag: 'z1', type: 'ZIMMER' as const, rects: [{ x0: 1375, y0: 0, x1: 4000, y1: 1000 }] }];
    const ints: DoorIntent[] = [{ kind: 'entrance', a: 'd', b: 'EXT' } as DoorIntent, { kind: 'door', a: 'd', b: 'z1' } as DoorIntent];
    const fr: PassFrame = { box: frame.box, voids: [{ x0: 0, y0: 1000, x1: 1375, y1: 11800 }], facades: frame.facades };
    const e = { side: 'N' as const, c: 7175, lo: 1375, hi: 2425 };
    const bare = unitPassage(arm, ints, e, params);
    const real = unitPassage(arm, ints, e, params, undefined, fr);
    expect(bare?.ok).toBe(true);
    expect(real?.ok).toBe(params.halfParty - Math.ceil(params.wall / 2) <= 1050 - (params.passage.clear + params.wall) ? true : false);
  });
});
