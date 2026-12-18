/**
 * Ende-zu-Ende über die Server-Schnittstelle: Engine-Block → GenInput → Generator → FloorPlanDTO.
 * Prüft, dass Riegel, Winkel und Punkthaus Grundrisse liefern, die Geometrie im Gebäuderahmen liegt und das DTO
 * keine internen Felder enthält.
 */
import { describe, expect, it } from 'vitest';
import { blockToGenInput, generate, resultToDTO, type BlockGeometry, type PtM } from '@/host';

const CASES: [string, BlockGeometry][] = [
  ['Riegel 25 × 13', { centerline: [{ x: -12.5, y: 0 }, { x: 12.5, y: 0 }], width: 13, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 }],
  ['Winkel 24 + 24 × 12,5', { centerline: [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24, y: 24 }], width: 12.5, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 }],
  ['Punkthaus 22 × 22', { centerline: [{ x: 0, y: 11 }, { x: 22, y: 11 }], width: 22, numberOfFloors: 6, firstFloorHeight: 3, floorHeight: 3 }],
];

// "patternId" ist seit 18.12.2026 erlaubt: die Wohnung trägt ihr Bibliotheksmuster, damit das Staffelgeschoss mit dem Muster der
// Wohnung darunter plant (apps/api withBelowUnits); Trace, Kosten und Regelkennungen bleiben draußen
const FORBIDDEN = ['"trace"', '"decisionPath"', '"instanceId"', '"derivationId"', '"provenance"', '"weights"', '"terms"', '"graphs"', '"ruleId"'];

function bbox(pts: PtM[]) {
  return { x0: Math.min(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), x1: Math.max(...pts.map((p) => p.x)), y1: Math.max(...pts.map((p) => p.y)) };
}

describe('Server-Schnittstelle: Block → Grundriss-DTO', () => {
  for (const [name, block] of CASES) {
    it(name, () => {
      const a = blockToGenInput(block, { state: 'SN', mix: { '1-bed': 1, '2-bed': 2, '3-bed': 1 }, effort: 'fast', nVariants: 10 });
      expect(a.ok).toBe(true);
      if (!a.ok) return;
      const r = generate(a.input);
      const dto = resultToDTO(r, a.frame, { buildingId: 'b1', blockIndex: 0, attribution: null, maxVariants: 3 });
      expect(dto.variants.length, dto.notice_de ?? '').toBeGreaterThan(0);
      const box = bbox(a.outlineM);
      const tol = 2.5; // Freisitze (Balkone) dürfen vor der Fassade liegen
      for (const v of dto.variants) {
        expect(v.units.length).toBeGreaterThan(0);
        for (const u of v.units) {
          expect(u.rooms.length).toBeGreaterThan(1);
          for (const room of u.rooms)
            for (const p of room.polygon) {
              expect(p.x).toBeGreaterThanOrEqual(box.x0 - 0.01);
              expect(p.x).toBeLessThanOrEqual(box.x1 + 0.01);
              expect(p.y).toBeGreaterThanOrEqual(box.y0 - 0.01);
              expect(p.y).toBeLessThanOrEqual(box.y1 + 0.01);
            }
          for (const f of u.freisitze) for (const p of f.polygon) expect(p.x).toBeGreaterThanOrEqual(box.x0 - tol);
        }
        expect(v.walls.length).toBeGreaterThan(0);
        expect(v.windows.length).toBeGreaterThan(0);
        expect(v.metrics.wohnungen).toBe(v.units.length);
      }
      const json = JSON.stringify(dto);
      for (const k of FORBIDDEN) expect(json.includes(k), `DTO enthält ${k}`).toBe(false);
    }, 600_000);
  }
});
