/**
 * Kennzahlen mit Merkspeicher (Performance 09.12.2026): je Objektliste genau eine Engine-Rechnung, gleichzeitige Anfragen teilen sie,
 * das Ergebnis ist das der Engine.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setEngineOverride } from '../src/engine.js';
import { cachedStatistics, clearStatisticsCache, computeStatisticsCached } from '../src/lib/statistics.js';

afterEach(() => {
  setEngineOverride(undefined);
  clearStatisticsCache();
});

describe('computeStatisticsCached', () => {
  it('rechnet je Objektliste einmal und teilt gleichzeitige Anfragen', async () => {
    let calls = 0;
    setEngineOverride({
      computeStatistics: async (objects: unknown[]) => {
        calls++;
        await new Promise((r) => setTimeout(r, 20));
        return [{ name: 'N', value: objects.length }];
      },
    });
    const a = [{ id: 'a', type: 'building' }];
    const b = [{ id: 'a', type: 'building' }, { id: 'b', type: 'parking' }];
    expect(cachedStatistics(a)).toBeUndefined();
    const [r1, r2] = await Promise.all([computeStatisticsCached(a), computeStatisticsCached(structuredClone(a))]);
    expect(calls).toBe(1);
    expect(r1).toEqual([{ name: 'N', value: 1 }]);
    expect(r2).toBe(r1);
    expect(cachedStatistics(a)).toBe(r1);
    expect(await computeStatisticsCached(b)).toEqual([{ name: 'N', value: 2 }]);
    expect(calls).toBe(2);
  });

  it('merkt Fehler nicht', async () => {
    let calls = 0;
    setEngineOverride({ computeStatistics: () => { calls++; throw new Error('kaputt'); } });
    expect(await computeStatisticsCached([{ id: 'x' }])).toBeNull();
    expect(await computeStatisticsCached([{ id: 'x' }])).toBeNull();
    expect(calls).toBe(2);
  });
});
