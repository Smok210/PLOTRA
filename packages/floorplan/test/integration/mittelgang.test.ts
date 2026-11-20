/**
 * Mittelgang der Engine (Dok. 63, 20.11.2026) im Pfad v2, Ende zu Ende wie im Betrieb: ein gerades Gebäude mit `mittelgang: [true]`
 * → regenerateBuilding (Giebelspänner-Abschnitte mit Flur, Kernseite nach der Engine) → je Abschnitt der Generator mit der verankerten
 * Teilung, bei Bedarf über die Ersatzteilungen (Teilung.alt, wie der Server höchstens drei). Jeder Abschnitt bekommt einen
 * regelkonformen Grundriss mit Flur und den Wohnungstypen der Teilung. Fälle aus dem festgelegten Bereich (Messreihe Dok. 63 §5.1).
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { blockToGenInputs, generate, newCaches } from '@/host';

const ZI: Record<string, string> = { Studio: '1Zi', '1-bed': '2Zi', '2-bed': '3Zi', '3-bed': '4Zi', '4-bed': '5Zi' };

const building = (len: number, depth: number) => {
  const b: any = {
    id: 'mg', type: 'building',
    footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: len, y: 0 }], width: depth, alignment: 'center', mittelgang: [true] },
    detailing: { type: 'basic', floors: [3, 3, 3, 3, 3].map((h) => ({ height: h, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
    transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
    targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: {},
  };
  const r: any = regenerateBuilding({ building: b, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
  expect(r.success).toBe(true);
  return r.plotraObjects[0].detailing.blocks as any[];
};

describe('Mittelgang der Teilung (v2), Ende zu Ende', () => {
  for (const [len, depth] of [[25, 16], [28, 18], [50, 15]] as const) {
    it(`${len} × ${depth} m: jeder Abschnitt plant mit Flur und den Typen der Teilung`, () => {
      const blocks = building(len, depth);
      for (const [k, bl] of blocks.entries()) {
        expect(bl.teilung.access).toBe('mittelgang');
        let hit: { t: any; v: any } | null = null;
        const tried: string[] = [];
        let i = 0;
        for (let t = bl.teilung; t && i < 4 && !hit; t = t.alt, i++) {
          const g: any = blockToGenInputs({ centerline: bl.centerline, width: depth, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3, teilung: t, partyEnds: { start: k > 0, end: k < blocks.length - 1 } } as never, { state: 'SN', effort: 'normal' });
          expect(g.parts[0].input.anchoredDivision?.access).toBe('Mittelgang');
          const r: any = generate(g.parts[0].input, { caches: newCaches() });
          const v = r.variants.find((x: any) => x.report.hard.length === 0);
          tried.push(`${t.fields.map((f: any) => f.unitType).join(',')}: ${r.variants.length} Varianten`);
          if (v) hit = { t, v };
        }
        expect(hit, `Abschnitt ${k + 1}: ${tried.join(' | ')}`).not.toBeNull();
        expect(hit!.v.floor.circulation.some((c: any) => c.kind === 'CORRIDOR')).toBe(true);
        expect(hit!.v.floor.units.map((u: any) => u.unitType).sort()).toEqual(hit!.t.fields.map((f: any) => ZI[f.unitType]).sort());
      }
    }, 600_000);
  }
});
