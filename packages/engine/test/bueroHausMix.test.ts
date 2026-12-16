import { describe, expect, it } from 'vitest';
import { assignUses } from '../src/useMix.js';

// Nutzer 16.12.2026: Bürohaus mit eigener Tiefe im Ensemble behält die Büronutzung, auch abseits der Straße
describe('feste Nutzung im Mix', () => {
  const mix = [{ use: 'apartments', share: 0.55 }, { use: 'office', share: 0.45 }];
  it('festes Bürohaus im Hof bleibt Büro, das Straßenhaus Wohnen', () => {
    const uses = assignUses([{ gfa: 4000, exposure: 1, point: false }, { gfa: 3500, exposure: 0, point: false, fixed: 'office' }], mix);
    expect(uses).toEqual(['apartments', 'office']);
  });
  it('gierige Vergabe (viele Häuser) hält die feste Nutzung', () => {
    const hs = Array.from({ length: 13 }, (_, i) => ({ gfa: 1000, exposure: i === 12 ? 0 : 0.5, point: false, ...(i === 12 ? { fixed: 'office' } : {}) }));
    expect(assignUses(hs, mix)[12]).toBe('office');
  });
});
