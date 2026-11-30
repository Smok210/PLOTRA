/**
 * Nutzer 29.11.2026: 2-Zi-Muster des Assistenten für die flachen Endfelder am Flurring des Punkthochhauses. Die Engine plant dort
 * 1 Zi und markiert das Feld (TeilungField.upType 2 Zi); mit einem freigegebenen 2-Zi-Muster des Büros hebt der Adapter das Feld an,
 * der Generator nimmt dort nur Grundrisse aus eigenen Mustern und plant ohne einen solchen wieder 1 Zi. Das Muster
 * (__fixtures__/ki-2zi-endfeld-flurring.json) hat der Assistent mit design_unit_pattern entworfen (scripts/agent-muster-endfeld.ts).
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { generateOnParcel } from '@plotra/engine';
import { benchCustomPattern, blockToGenInputs, blocksOfBuilding, generate, newCaches, resetDeriveMemo } from '@/host';
import pats from './__fixtures__/ki-2zi-endfeld-flurring.json';

const zone = (h: number) => ({
  id: 'zone-hh', type: 'zone',
  footprint: { type: 'polygon', polygon: [{ x: -h, y: -h }, { x: h, y: -h }, { x: h, y: h }, { x: -h, y: h }] },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' },
});

function plan(customPatterns: unknown[]) {
  const result = generateOnParcel({ generativeZone: zone(25) as never, inputs: { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: true, averageNumberOfFloorsMin: 10, averageNumberOfFloorsMax: 10, maxHeight: 80 } as never, plotraObjects: [], seed: 1 });
  const b = result.plotraObjects.find((o: { type: string }) => o.type === 'building');
  const bl = blocksOfBuilding(b as never)[0]!;
  const g = blockToGenInputs(bl, { state: 'SN', effort: 'normal', customPatterns } as never);
  expect(g.ok).toBe(true);
  if (!g.ok) throw new Error('kein Generator-Input');
  const input = g.parts[0]!.input;
  resetDeriveMemo();
  const r = generate({ ...input, pipeline: 'v2' }, { caches: newCaches() });
  const v = r.variants.find((x) => x.report.hard.length === 0);
  return { bl, input, v };
}

describe('Punkthochhaus: 2 Zi im flachen Endfeld mit eigenem Muster', () => {
  it('Prüfstand des Assistenten: Feldart „flach am Flurring“, je Feldgröße gelungen oder mit Grund', () => {
    const b = benchCustomPattern((pats as any)[0], 'SN');
    expect(b.passes).toBe(true);
    const flur = b.sizes.find((s) => s.variant === 'single-flur')!;
    expect(flur.ok).toContain('9,375 × 6');
    expect(flur.failed.map((f) => f.size)).toContain('9,375 × 5,375');
  });

  it('ohne eigenes Muster (Nutzer 30.11.2026: eingebaut für alle Büros): das 5,5 m tiefe Endfeld wird 2 Zi, das 5,4 m tiefe bleibt 1 Zi', () => {
    const { bl, input, v } = plan([]);
    const ends = (bl as any).teilung.fields.filter((f: any) => f.upType === '1-bed');
    expect(ends.length).toBe(2);
    expect(input.anchoredDivision!.fields.filter((f) => f.fallbackType === '1Zi').length).toBe(2);
    expect(input.options?.upgradeOnlyPatterns).toEqual(['KI-2Zi-HH-ENDFELD']);
    expect(v, 'regelkonforme Variante').toBeTruthy();
    const two = v!.floor.units.filter((u) => u.unitType === '2Zi');
    expect(two.filter((u: any) => String(u.patternId ?? u.derivation?.patternId) === 'KI-2Zi-HH-ENDFELD').length).toBe(1);
    expect(v!.floor.units.filter((u) => u.unitType === '1Zi').length).toBe(1);
    // das eingebaute Muster nur im angehobenen Feld
    const builtinUnits = v!.floor.units.filter((u: any) => String(u.patternId ?? u.derivation?.patternId) === 'KI-2Zi-HH-ENDFELD');
    expect(builtinUnits.length).toBe(1);
  });

  it('mit dem Muster des Assistenten: das 5,5 m tiefe Endfeld wird 2 Zi, das 5,4 m tiefe fällt auf 1 Zi zurück', () => {
    const { input, v } = plan(pats as unknown[]);
    expect(input.anchoredDivision!.fields.filter((f) => f.fallbackType === '1Zi').length).toBe(2);
    expect(v, 'regelkonforme Variante').toBeTruthy();
    const own = v!.floor.units.filter((u: any) => String(u.patternId ?? u.derivation?.patternId).startsWith('KI-'));
    expect(own.length).toBe(1);
    expect(own[0]!.unitType).toBe('2Zi');
    expect(v!.floor.units.filter((u) => u.unitType === '1Zi').length).toBe(1);
  });
});
