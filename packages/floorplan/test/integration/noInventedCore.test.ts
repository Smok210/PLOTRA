/**
 * Dok. 41: Mit Teilung erfindet der Generator nie einen Kern. Schiefer Eckblock wie auf Staging; die Teilung kommt
 * aus der Engine (planBlock, AF3_c_corner). Jedes Teilstück: keine Variante oder nur Varianten mit den Kernen der Teilung.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_BLOCK_PLAN_CONFIG, getVariants, planBlock } from '@plotra/engine';
import { IDENTITY_FRAME, blockToGenInputs, generate, initData, newCaches, resultToDTO } from '@/host';

describe('noInventedCore', () => {
  it('schiefer Eckblock: kein erfundener Kern', () => {
    const centerline = [{ x: -5.2, y: -22.1 }, { x: 0.5, y: -32.0 }, { x: 13.8, y: -22.4 }];
    const plan = planBlock({
      centerline, width: 13, typologyId: 'AF3_c_corner', variantId: '1', units: (getVariants('AF3_c_corner') as any[])[0].units,
      numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: Array(5).fill('apartments'),
      startGable: false, endGable: false, blockIndex: 0, buildingId: 'b', cfg: DEFAULT_BLOCK_PLAN_CONFIG,
    });
    expect(plan.teilung).toBeTruthy();
    initData();
    const block = {
      centerline, width: 13, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3,
      partyEnds: { start: true, end: true }, buildingRotationDeg: 0, teilung: plan.teilung,
    };
    const a = blockToGenInputs(block as never, { state: 'SN', effort: 'normal' });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.parts.length).toBeGreaterThan(0);
    for (const [i, part] of a.parts.entries()) {
      const r = generate(part.input, { caches: newCaches() });
      const nCores = part.input.fixedCores?.length ?? 0;
      const ids = r.rejections.map((x) => x.ruleId);
      const dto = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null });
      const xs = part.input.outline.outer.map((p: any) => p.x), ys = part.input.outline.outer.map((p: any) => p.y);
      console.log(`Teil ${i}: Umriss ${Math.max(...xs) - Math.min(...xs)}×${Math.max(...ys) - Math.min(...ys)} mm, Kerne ${nCores}, Felder ${(part.input.anchoredDivision?.fields ?? []).map((f: any) => f.unitType).join(',')}, Varianten ${r.variants.length}, Ablehnungen ${[...new Set(ids)].join(',')}, Hinweis: ${dto.notice_de}`);
      expect(ids).not.toContain('ANCHOR-FALLBACK');
      if (r.variants.length === 0) {
        expect(ids.some((x) => x === 'ANCHOR-NO-CORE' || x === 'ANCHOR-INCOMPATIBLE' || x === 'FIELD-NO-PLAN')).toBe(true);
      } else {
        expect(nCores).toBeGreaterThan(0);
        for (const v of r.variants) expect(v.floor.cores.length).toBe(nCores);
      }
    }
  }, 300000);
});
