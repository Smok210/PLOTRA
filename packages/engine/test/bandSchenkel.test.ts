import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_PLAN_CONFIG, planBlock } from '../src/index.js';

/**
 * Nutzer 14.12.2026, Leipziger 1 U: Abschnitt 4-Zi | Kern mit 2-Zi davor | 3-Zi als L um das Band. Das Band war nach der Sollfläche der
 * 2-Zi so lang, dass der 3-Zi an der freien Fassade nur ein 3,5 m schmaler Schenkel blieb (Wohnzimmer zu klein), und die 2-Zi konnte
 * größer werden als die 3-Zi. Jetzt: Schenkel mindestens 4,2 m, solange die 2-Zi über ihrer Untergrenze bleibt; L nie kleiner als das Band.
 */
const cfg = DEFAULT_BLOCK_PLAN_CONFIG;
const plan = (W: number, L: number, startGable: boolean) =>
  planBlock({
    centerline: [{ x: 0, y: 0 }, { x: L, y: 0 }], width: W, typologyId: 'AF3_a', variantId: '1', units: ['3-bed', '1-bed', '2-bed'],
    numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: ['apartments', 'apartments', 'apartments', 'apartments'],
    startGable, endGable: false, blockIndex: 0, buildingId: 't', cfg,
  });

describe('Band vor dem Kern gibt für den Schenkel der L-Wohnung ab', () => {
  for (const [W, L] of [[11.5, 26], [12, 24], [12, 25], [12.5, 22], [13, 22]] as const)
    for (const sg of [true, false])
      it(`${W} m tief, ${L} m lang${sg ? ', Giebel' : ''}: Schenkel ≥ 4,2 m, 3-Zi ≥ 2-Zi, Typen bleiben`, () => {
        const r = plan(W, L, sg);
        const tiles = r.layout.tiles;
        const area = tiles.map((ts) => ts.reduce((a, p) => a + (p.x1 - p.x0) * (p.y1 - p.y0), 0));
        const lUnit = tiles[2]!;
        expect(lUnit).toHaveLength(2);
        expect(Math.min(...lUnit.map((p) => p.x1 - p.x0))).toBeGreaterThanOrEqual(4.2 - 1e-6);
        expect(area[2]!).toBeGreaterThan(area[1]!);
        expect(r.teilung!.fields.map((f) => f.unitType)).toEqual(['3-bed', '1-bed', '2-bed']);
      });
});
