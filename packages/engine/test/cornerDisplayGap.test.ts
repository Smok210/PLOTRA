import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_PLAN_CONFIG, planBlock } from '../src/index.js';
import { bottomTriangles, boundaryRings, ringArea } from '../src/basement.js';

/**
 * Eckmodul, Darstellung der Wohnungen (Demo Dresden, Haus 1, 26.11.2026): Wohnungsflächen und Treppenhaus eines Geschosses füllen den
 * Abschnittsumriss lückenlos. Vorher endete das Feld neben dem Eckkern an der Kernlinie (w/2 − 0,125 m, CORE_FLUSH_INSET), das Feld des
 * zweiten Arms begann erst an der Innenfassade w/2 – ein 0,125 m breiter Streifen ohne Wohnung von der Außenfassade bis zum Kern
 * (Plan: Spalt zwischen den Wohnungsumrissen; 3D: zwei Linien dicht nebeneinander an der Ecke).
 */
const cfg = { ...DEFAULT_BLOCK_PLAN_CONFIG, outerWallThickness: 0.5, coreSeparatingWallThickness: 0.3, shaftWallThickness: 0.3, unitSeparatingWallThickness: 0.2, landingDepth: 2 };

function coverage(typologyId: string, la: number, lb: number, flipped: boolean, startGable: boolean) {
  const r = planBlock({
    centerline: [{ x: 0, y: 0 }, { x: la, y: 0 }, { x: la, y: lb }], width: 13, typologyId, variantId: '1',
    units: ['1-bed', '2-bed', 'Studio', '1-bed'], numberOfFloors: 2, firstFloorHeight: 4, floorHeight: 3,
    floorFunctionIds: ['commercial', 'apartments'], startGable, endGable: false, blockIndex: 0, buildingId: 't', cfg, flipped,
  });
  const area = (m: (typeof r.meshDatas)[number]) => boundaryRings(bottomTriangles(m.mesh.positions, m.mesh.indices)).reduce((s, g) => s + Math.abs(ringArea(g)), 0);
  const vol = r.meshDatas.find((m) => m.properties.type === 'block-volume')!;
  const parts = r.meshDatas.filter((m) => m.mesh?.positions?.length && ((m.properties.type === 'apartment' && m.properties.floorIndex === 1) || m.properties.type === 'staircase'));
  return { block: area(vol), units: parts.reduce((s, m) => s + area(m), 0) };
}

describe('Eckmodul: Wohnungsumrisse füllen den Abschnitt (kein Streifen an der Ecke)', () => {
  // Maße wie Demo Dresden, Haus 1: Schenkel 11,99/11,35 m (AF3_c_corner) und 11,35/11,35 m (AF3_cm_corner), Tiefe 13 m
  for (const [typ, la, lb, sg] of [['AF3_c_corner', 11.99, 11.35, true], ['AF3_cm_corner', 11.35, 11.35, false], ['AF3_c_corner', 14, 12.5, false]] as const)
    for (const flipped of [true, false])
      it(`${typ} ${la}/${lb} m${flipped ? ', gespiegelt' : ''}`, () => {
        const c = coverage(typ, la, lb, flipped, sg);
        expect(c.units).toBeCloseTo(c.block, 2);
      });
});
