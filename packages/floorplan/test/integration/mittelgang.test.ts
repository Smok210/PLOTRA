/**
 * Mittelgang der Engine (Dok. 63, 20.11.2026) im Pfad v2: ein Mittelgang-Abschnitt aus planBlock (Kern an der Fassade, Flur in der
 * Tiefenmitte, Endwohnungen über Flur- und Südband, einseitige Flurwohnungen) wird mit der Teilung geplant – Giebelspänner-Gerüst
 * (RFC 022), Wohnungstypen der Teilung, jede Wohnungstür an Flur oder Podest.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_BLOCK_PLAN_CONFIG, planBlock } from '@plotra/engine';
import { blockToGenInputs, generate, newCaches } from '@/host';

const ZI: Record<string, string> = { Studio: '1Zi', '1-bed': '2Zi', '2-bed': '3Zi', '3-bed': '4Zi', '4-bed': '5Zi' };

const sectionPlan = (len: number, depth: number, typologyId: string, units: string[], gables: [boolean, boolean]) =>
  planBlock({
    centerline: [{ x: 0, y: 0 }, { x: len, y: 0 }], width: depth, typologyId, variantId: '1', units: units as never, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3,
    floorFunctionIds: Array(5).fill('apartments'), startGable: gables[0], endGable: gables[1], blockIndex: 0, buildingId: 'mg', cfg: DEFAULT_BLOCK_PLAN_CONFIG,
  }) as any;
const genInput = (len: number, depth: number, teilung: any, gables: [boolean, boolean]) => {
  const g = blockToGenInputs({ centerline: [{ x: 0, y: 0 }, { x: len, y: 0 }], width: depth, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3, teilung, partyEnds: { start: !gables[0], end: !gables[1] } } as never, { state: 'SN', effort: 'normal' });
  if (!g.ok) throw new Error(g.reason_de);
  return g.parts[0]!.input;
};

describe('Mittelgang der Teilung (v2)', () => {
  const cases: [number, number, string, string[], [boolean, boolean]][] = [
    [30, 16, 'MG7_a', ['2-bed', '1-bed', 'Studio', 'Studio', 'Studio', '1-bed', '2-bed'], [true, true]],
    [27, 16, 'MG6_a', ['1-bed', '1-bed', 'Studio', 'Studio', '1-bed', '1-bed'], [false, false]],
  ];
  for (const [len, depth, typ, units, gables] of cases) {
    it(`${len} × ${depth} m ${typ}, Giebel ${gables.join('/')}: Giebelspänner mit Flur, Typen der Teilung, Türen an Flur oder Podest`, () => {
      const plan = sectionPlan(len, depth, typ, units, gables);
      expect(plan.teilung.access).toBe('mittelgang');
      // wie der Server (floorplans.ts): Teilung, sonst die Ersatzteilungen der Kette (höchstens drei)
      const chain: any[] = [];
      for (let t = plan.teilung; t && chain.length < 4; t = t.alt) chain.push(t);
      expect(chain.length).toBeGreaterThan(1);
      let hit: { t: any; v: any } | null = null;
      const tried: string[] = [];
      for (const t of chain) {
        const input = genInput(len, depth, t, gables);
        expect(input.anchoredDivision?.access).toBe('Mittelgang');
        const r = generate(input, { caches: newCaches() });
        const v = r.variants.find((x: any) => x.report.hard.length === 0);
        tried.push(`${t.fields.map((f: any) => f.unitType).join(',')}: ${r.variants.length} Varianten`);
        if (v) {
          hit = { t, v };
          break;
        }
      }
      expect(hit, tried.join('\n')).not.toBeNull();
      const fl: any = hit!.v.floor;
      expect(fl.circulation.some((c: any) => c.kind === 'CORRIDOR')).toBe(true);
      expect(fl.units.map((u: any) => u.unitType).sort()).toEqual(hit!.t.fields.map((f: any) => ZI[f.unitType]).sort());
      console.log(`${len}×${depth} Giebel ${gables}`, 'Kette', chain.indexOf(hit!.t), 'units', fl.units.map((u: any) => u.unitType).join(','));
    }, 300_000);
  }
});
