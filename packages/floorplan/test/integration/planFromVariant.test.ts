/**
 * Muster aus Plan, Stufe 3 (Dok. 131): Wohnungen eines erzeugten Grundrisses (DTO, wie der Editor ihn hält) als Skizze und Feld.
 * Die Räume müssen die Achsflächen des Generators genau treffen; der Eingang liegt auch auf der Fläche einer Kerbe. Eine
 * Wohnung des Winkels wird über `planPatternFromPlan` zum Muster und im eigenen Feld wieder erzeugt.
 */
import { describe, expect, it } from 'vitest';
import { blockToGenInput, generate, planPatternFromPlan, planUnitSketches, resultToDTO, type BlockGeometry } from '@/host';

const area = (rs: readonly { x0: number; y0: number; x1: number; y1: number }[]) => rs.reduce((s, r) => s + (r.x1 - r.x0) * (r.y1 - r.y0), 0) / 1e6;
const WINKEL: BlockGeometry = { centerline: [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24, y: 24 }], width: 12.5, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 };

function plan(block: BlockGeometry) {
  const a = blockToGenInput(block, { state: 'SN', mix: { '1-bed': 1, '2-bed': 2, '3-bed': 1 }, effort: 'fast', nVariants: 4 });
  if (!a.ok) throw new Error('Eingabe');
  const r = generate(a.input);
  const v = resultToDTO(r, a.frame, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 1 }).variants[0]!;
  return { v, floor: r.variants.find((x) => x.resultHash === v.key)!.floor };
}

describe('Muster aus Plan: Wohnung aus dem Grundriss-DTO', () => {
  const w = plan(WINKEL);

  it('Winkel: jede Wohnung wird Skizze; Räume = Achsflächen des Generators (Schacht im Bad), Eingang gefunden', () => {
    expect(w.v.units.length).toBeGreaterThan(4);
    for (const [i, u] of w.floor.units.entries()) {
      const s = planUnitSketches(w.v, i + 1, w.v);
      expect(s.after.errors, `Wohnung ${i + 1}`).toEqual([]);
      const sk = s.after.sketch!;
      expect(sk.entry).toBeDefined();
      expect(sk.intents.some((x) => x.kind === 'entrance')).toBe(true);
      // Generator: Zimmer, Bad (inkl. Schacht in der Wohnung), Diele … in Achsmaßen
      for (const rm of u.rooms) {
        const mine = sk.rooms.find((x) => x.tag === rm.tag);
        expect(mine, `${i + 1}/${rm.tag}`).toBeDefined();
        expect(area(mine!.rects)).toBeCloseTo(area(rm.axisRects), 1);
      }
      // Vorher = Nachher im selben Rahmen
      expect(s.before?.sketch?.rooms).toEqual(sk.rooms);
      expect(s.after.field?.targetM2).toBeGreaterThan(30);
    }
  }, 120_000);

  it('Winkel, Wohnung 6: Muster aus dem Plan, im eigenen Feld wieder erzeugt, keine Änderungen gegenüber sich selbst', () => {
    const o = planPatternFromPlan({ after: w.v, before: w.v, unitIndex: 6, state: 'SN' });
    expect(o.errors).toEqual([]);
    expect(o.ok).toBe(true);
    expect(o.pattern?.id.startsWith('MU-2Zi-')).toBe(true);
    expect(o.reproduced).toBe(true);
    expect(o.changes).toEqual([]);
    expect(o.sketchAfter?.unitType).toBe('2Zi');
    expect(o.field?.variant).toBe('L-dual');
  }, 180_000);

  it('Fehler als Text: unbekannte Wohnung, kaputte Eingabe', () => {
    expect(planPatternFromPlan({ after: w.v, unitIndex: 99 }).errors[0]).toMatch(/nicht im Plan/);
    expect(planPatternFromPlan({ after: { units: [] }, unitIndex: 1 }).errors[0]).toMatch(/^Eingabe/);
  });
});
