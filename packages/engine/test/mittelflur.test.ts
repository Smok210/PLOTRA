/** Mittelflur als Erschließung im Generator (Nutzer 27.11.2026): gerade Riegel bekommen Tiefe 15–18,5 m und den Mittelgang */
import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/index.js';

const zone = (polygon: { x: number; y: number }[]) =>
  ({ id: 'zone-mg', type: 'zone', footprint: { type: 'polygon', polygon }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' } }) as never;
const run = (extra: Record<string, unknown>) =>
  generateOnParcel({
    generativeZone: zone([{ x: -30, y: -12 }, { x: 30, y: -12 }, { x: 30, y: 12 }, { x: -30, y: 12 }]),
    inputs: { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, ...extra } as never,
    seed: 1,
  }).plotraObjects.filter((o: any) => o.type === 'building') as any[];

describe('Mittelflur im Generator', () => {
  it('Riegel mit Mittelgang (Tiefe im Band, footprint.mittelgang, Teilung access mittelgang)', () => {
    const bs = run({ mittelgang: true });
    expect(bs.length).toBeGreaterThan(0);
    const mg = bs.filter((b) => b.footprint?.mittelgang?.[0] === true);
    expect(mg.length).toBeGreaterThan(0);
    for (const b of mg) {
      expect(b.footprint.width).toBeGreaterThanOrEqual(15);
      expect(b.footprint.width).toBeLessThanOrEqual(18.5);
      expect(b.detailing.blocks.some((bl: any) => bl.teilung?.access === 'mittelgang' || /^MG/.test(bl.typologyId ?? ''))).toBe(true);
    }
  });
  it('ohne Wahl: kein Mittelgang', () => {
    expect(run({}).some((b) => b.footprint?.mittelgang)).toBe(false);
  });
});
