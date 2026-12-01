/**
 * Eigene Wohnungsmuster des Büros (Nutzer 29.11.2026) end to end: ein freigegebenes Muster geht über GenInput.options.customPatterns
 * in die Bibliothek der Berechnung und wird für Wohnungen gewählt. Muster: Kopie des Handmusters, das der Generator ohne eigene Muster
 * für G1/SN wählt, mit kleinerem prior (bevorzugt) und eigener Kennung KI-…
 */
import { describe, expect, it } from 'vitest';
import type { GenResult, UnitPattern, WorkerInitData } from '@/model';
import { resolveProjectOptions } from '@/core';
import { HAND_LIBRARY } from '@/gen/unit';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

/** Kennungen der angewandten Muster je Wohnung (Unit.patternId) */
const patternsUsed = (r: GenResult): string[] => r.variants.flatMap((v) => v.floor.units.map((u) => u.patternId));

describe.skipIf(!PIPELINE_READY)('eigene Wohnungsmuster end to end', () => {
  it('ein freigegebenes Muster wird in der Berechnung gewählt; ohne bleibt das Ergebnis wie bisher', async () => {
    const { generateSync, resetDeriveMemo } = await import('@/gen/pipeline');
    const base = makeGenInput('G1-Z2-25x13', 'SN');
    resetDeriveMemo();
    const off = generateSync(base, INIT);
    const used = patternsUsed(off);
    const handId = used.find((id) => HAND_LIBRARY.some((p) => p.id === id));
    expect(handId, `Handmuster in G1 (gefunden: ${used.join(', ')})`).toBeTruthy();
    const hand = HAND_LIBRARY.find((p) => p.id === handId)!;
    const mine: UnitPattern = { ...structuredClone(hand), id: `KI-${hand.unitTypes[0]}-e2etest1`, prior: hand.prior - 0.5, source_de: 'Eigenes Muster des Büros (Test)' };
    resetDeriveMemo();
    const on = generateSync({ ...base, options: resolveProjectOptions({ ...(base.options ?? {}), customPatterns: [mine] }) }, INIT);
    expect(on.variants.length).toBeGreaterThan(0);
    expect(patternsUsed(on)).toContain(mine.id);
    expect(patternsUsed(off).some((id) => id.startsWith('KI-'))).toBe(false);
  }, 300_000);
});
