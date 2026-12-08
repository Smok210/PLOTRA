/**
 * Eckkern mit Laubengängen (Nutzer 29.11.2026: „Spänner-Treppenhaus in der Innenecke, von dem zwei Laubengänge von der Innenseite
 * abgehen“): eine Teilung mit `eckkern` wird nicht verankert und nicht in zwei gerade Stücke geteilt; der Generator plant den Winkel
 * mit seinen Skeletten „Laubengang ab Eckkern“ – zwei Laubengänge mit Außentreppe, jede Wohnung mit Tür an Galerie oder Podest.
 */
import { describe, expect, it } from 'vitest';
import type { GenInput, WorkerInitData } from '@/model';
import { blockToGenInputs, type BlockGeometry } from '@/host/adapter';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const P = (x: number, y: number) => ({ x: x * 1000, y: y * 1000 });

describe('Eckkern mit Laubengängen', () => {
  it('Adapter: Teilung mit eckkern → Wunsch an den Generator, nicht verankert, nicht geteilt', () => {
    const block = {
      centerline: [{ x: 0, y: 28 }, { x: 0, y: 0 }, { x: 28, y: 0 }], width: 11, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3,
      teilung: { schema: 'plotra-teilung/1', revision: 1, cores: [{ id: 'c0', kind: 'stair+lift', rect: [{ x: 0.5, y: 0.5 }, { x: 5.5, y: 0.5 }, { x: 5.5, y: 5.5 }, { x: 0.5, y: 5.5 }] }], fields: [], typologyId: 'LGE7_corner', variantId: '1', access: 'laubengang', eckkern: true, galleries: [] },
    } as unknown as BlockGeometry;
    const a = blockToGenInputs(block, { state: 'SN', effort: 'fast' });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.parts).toHaveLength(1);
    expect(a.parts[0]!.input.accessPreference).toBe('eckkernLaubengang');
    expect(a.parts[0]!.input.anchoredDivision).toBeUndefined();
    expect(a.parts[0]!.input.fixedCores).toBeUndefined();
  });

  it.skipIf(!PIPELINE_READY)('Generator: Winkel 30 × 30 m, 11 m tief – Eckkern, zwei Laubengänge, Außentreppe, jede Wohnung erschlossen', async () => {
    const { generateSync, resetDeriveMemo } = await import('@/gen/pipeline');
    const base = makeGenInput('G4-L-30x32.5', 'SN');
    const input = { ...base, outline: { outer: [P(0, 0), P(30, 0), P(30, 11), P(11, 11), P(11, 30), P(0, 30)] }, mix: [{ unitType: '1Zi', share: 0.3 }, { unitType: '2Zi', share: 0.5 }, { unitType: '3Zi', share: 0.2 }], building: { ...base.building, storeys: 4, topFloorFFL: 9000 }, effort: 'fast', nVariants: 3, accessPreference: 'eckkernLaubengang' } as GenInput;
    resetDeriveMemo();
    const r = generateSync(input, INIT);
    expect(r.variants.length).toBeGreaterThan(0);
    const v = r.variants[0]!;
    const key = v.decisionPath?.skeletonKey ?? '';
    expect(key.split('ab Eckkern').length - 1).toBe(2);
    expect(key).toMatch(/aussentreppe/);
    expect(v.floor.cores.length).toBe(2);
    expect(v.floor.circulation.filter((c) => c.kind === 'GALLERY').length).toBeGreaterThanOrEqual(2);
    for (const u of v.floor.units) expect(u.entranceDoorId).toBeTruthy();
    // ohne Wunsch: die üblichen Skelette (Spänner/Laubengang mit eigenen Kernen)
    expect(r.rejections.some((x) => x.ruleId === 'ACCESS-PREF')).toBe(true);
  }, 300_000);

  // Nutzer 29.11.2026 („der Laubengang sollte nicht ins Leere laufen, sondern an der Stirnseite eine Wohnung erschließen“): L 24 × 24 m,
  // Gelenk an den hohen Enden beider Arme (wie in der App) – beide Galerien enden vor einer Wohnung über die volle Tiefe, keine Außentreppe
  it.skipIf(!PIPELINE_READY)('Generator: Winkel 24 × 24 m, Gelenk an den Armenden – beide Galerien verkürzt, Endwohnung an der Stirnseite', async () => {
    const { generateSync, resetDeriveMemo } = await import('@/gen/pipeline');
    const base = makeGenInput('G4-L-30x32.5', 'SN');
    const input = { ...base, northDeg: 180, outline: { outer: [P(0, 13), P(13, 13), P(13, 0), P(24, 0), P(24, 24), P(0, 24)] }, mix: [{ unitType: '2Zi', share: 0.4 }, { unitType: '3Zi', share: 0.4 }, { unitType: '4Zi', share: 0.2 }], building: { ...base.building, storeys: 4, topFloorFFL: 9000 }, effort: 'fast', nVariants: 3, accessPreference: 'eckkernLaubengang' } as GenInput;
    resetDeriveMemo();
    const r = generateSync(input, INIT);
    expect(r.variants.length).toBeGreaterThan(0);
    const v = r.variants[0]!;
    const key = v.decisionPath?.skeletonKey ?? '';
    expect(key.split('ab Eckkern').length - 1).toBe(2);
    expect(key.split('|Ende').length - 1).toBe(2);
    expect(key).not.toMatch(/aussentreppe/);
    expect(v.score.G).toBe(1);
    for (const u of v.floor.units) expect(u.entranceDoorId).toBeTruthy();
  }, 300_000);
});
