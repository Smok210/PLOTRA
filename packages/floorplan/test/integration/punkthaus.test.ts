/**
 * Punkthaus der Baukörper-Engine (Nutzer 17.11.2026, Staging Projekt Cotta, Haus 2: „Kein Grundgerüst trägt die Teilung dieses
 * Abschnitts"): Kern innen mittig, vier Wohnungen als Windmühle. Ende-zu-Ende wie der Server: Engine → Teilung → Generator (v2).
 * Jedes Punkthaus (17 m, 18 m; 18 m auch mit 2- und 3-Zi je zur Hälfte) bekommt einen regelkonformen Grundriss mit dem
 * unveränderten Kern und den vier Feldern der Teilung.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { generateOnParcel } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, newCaches, resetDeriveMemo } from '@/host';

const zone = {
  id: 'zone-punkt', type: 'zone',
  footprint: { type: 'polygon', polygon: [{ x: -15, y: -15 }, { x: 15, y: -15 }, { x: 15, y: 15 }, { x: -15, y: 15 }] },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' },
};
const base = { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: true, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 5 };
const halfHalf = { targetDistribution: [{ name: 'Studio', percentage: 0 }, { name: '1-bed', percentage: 50 }, { name: '2-bed', percentage: 50 }, { name: '3-bed', percentage: 0 }, { name: '4-bed', percentage: 0 }] };

const CASES: [string, Record<string, unknown>][] = [
  ['18 m (19 × 18 m)', { ...base, pointHouseVariant: 'pointHouse18m' }],
  ['18 m, Mix 2-/3-Zi je zur Hälfte (gemeldeter Fall)', { ...base, pointHouseVariant: 'pointHouse18m', targetUnitDistribution: halfHalf }],
  ['17 m (18 × 17 m)', { ...base, pointHouseVariant: 'pointHouse17m' }],
];

describe('Punkthaus der Teilung: Windmühle um den innenliegenden Kern', () => {
  for (const [name, inputs] of CASES) {
    it(name, () => {
      const result = generateOnParcel({ generativeZone: zone as never, inputs: inputs as never, plotraObjects: [], seed: 1 });
      const buildings = result.plotraObjects.filter((o: { type: string }) => o.type === 'building');
      expect(buildings.length).toBe(1);
      const blocks = blocksOfBuilding(buildings[0] as never);
      expect(blocks.length).toBe(1);
      const g = blockToGenInputs(blocks[0]!, { state: 'SN', effort: 'normal' });
      expect(g.ok).toBe(true);
      if (!g.ok) return;
      expect(g.parts.length).toBe(1);
      const input = g.parts[0]!.input;
      // Teilung der Engine: ein Kern innen (Eckkern mit Stichflur, 6,75 m breit), vier Felder
      expect(input.fixedCores?.length).toBe(1);
      expect(input.anchoredDivision?.fields.length).toBe(4);
      const cx = input.fixedCores![0]!.polygon.outer.map((p) => p.x);
      const cy = input.fixedCores![0]!.polygon.outer.map((p) => p.y);
      const core = { x0: Math.min(...cx), y0: Math.min(...cy), x1: Math.max(...cx), y1: Math.max(...cy) };
      expect(core.x1 - core.x0).toBe(6750);
      resetDeriveMemo();
      const r = generate({ ...input, pipeline: 'v2' }, { caches: newCaches() });
      const ids = r.rejections.map((x) => x.ruleId);
      expect(ids).not.toContain('ANCHOR-INCOMPATIBLE');
      expect(ids).not.toContain('ANCHOR-FALLBACK');
      expect(ids).not.toContain('FIELD-NO-PLAN');
      const conform = r.variants.filter((v) => v.report.hard.length === 0);
      expect(conform.length, r.rejections.filter((x) => /^(ANCHOR|FIELD)/.test(x.ruleId)).map((x) => x.message_de).join(' ; ')).toBeGreaterThan(0);
      for (const v of r.variants) {
        // der Kern der Teilung bleibt, wo er ist (nie an die Fassade verlegt, kein erfundener Kern)
        expect(v.floor.cores.length).toBe(1);
        const c = v.floor.cores[0]!.placement.rect;
        expect([c.x0, c.y0, c.x1, c.y1]).toEqual([core.x0, core.y0, core.x1, core.y1]);
        // vier Wohnungen mit den Typen der Teilung
        expect(v.floor.units.map((u) => u.unitType).sort()).toEqual(input.anchoredDivision!.fields.map((f) => f.unitType).sort());
      }
    }, 300000);
  }
});
