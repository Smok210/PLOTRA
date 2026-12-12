/**
 * Großes Punkthaus mit Flurring unter der Hochhausgrenze (Nutzer 11.12.2026, Engine typologies.isBigPointBlock; Referenz „Bauen mit
 * Holz“ Teilprojekt 1: Punkthaus 27 × 27 m mit notwendigem Flur, 6–7 Wohnungen): Kern + Flurring, Wohnungen in Bändern davor, dahinter
 * und an den Seiten – der Generator plant es mit dem gewöhnlichen Kern (skeleton.ts flurRing).
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { blocksOfBuilding } from '@/host';
import { planServerChain } from '../integration/serverChain';

function line(L: number, W: number) {
  return { id: 'h', type: 'building', footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: L, y: 0 }], width: W, alignment: 'center' }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
}

describe('Großes Punkthaus mit Flurring', () => {
  for (const [L, W] of [[32, 22], [24, 24], [28, 24]] as const)
    it(`${L} × ${W} m, 5 Geschosse: ein Abschnitt, Flurring, alle Wohnungen geplant`, () => {
      const r = regenerateBuilding({ building: line(L, W), blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'reference_line' } } as never) as unknown as { plotraObjects: any[] };
      const b = r.plotraObjects[0];
      expect(b.detailing.blocks).toHaveLength(1);
      expect(b.detailing.blocks[0].teilung.access).toBe('flur');
      const gs = blocksOfBuilding(b);
      expect(gs).toHaveLength(1);
      const sc = planServerChain(gs[0]!, 0);
      expect(sc.plan).not.toBeNull();
      expect(sc.conform).toBe(true);
      expect(sc.plan!.variants[0]!.units.length).toBeGreaterThanOrEqual(6);
    }, 600_000);
});
