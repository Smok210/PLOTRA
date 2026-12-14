import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/index.js';

/**
 * Stoß an Knicken ohne planbaren Eckabschnitt (Nutzer 13.12.2026, „alle Gebäude, auch selbstgezeichnete“): ein Flügel läuft durch bis
 * zur Außenfassade des anderen, der andere beginnt an seiner Innenfassade (Fuge mit Gehrung Drehung − 90°), die Strecke dort ist am
 * durchlaufenden Flügel verdeckt.
 */
type P = { x: number; y: number };
const arms = (lengths: number[], turns: number[]): P[] => {
  const out: P[] = [{ x: 0, y: 0 }];
  let a = 0;
  lengths.forEach((l, i) => {
    if (i > 0) a += ((turns[i - 1] ?? 0) * Math.PI) / 180;
    const p = out[out.length - 1]!;
    out.push({ x: p.x + l * Math.cos(a), y: p.y + l * Math.sin(a) });
  });
  return out;
};
const drawn = (points: P[], width = 12, alignment = 'center') => {
  const footprint = { type: 'polyline', points, width, alignment };
  const building = { id: 'gz', type: 'building', footprint, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4 : 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: {} };
  return regenerateBuilding({ building, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: footprint } } as never) as any;
};

describe('Stoß an Knicken ohne planbaren Eckabschnitt', () => {
  it('sehr spitzer Knick (Innenwinkel 55°, über 30° Abweichung): durchlaufender Flügel mit verdeckter Strecke, anstoßender mit Gehrung 35°', () => {
    const r = drawn(arms([30, 30], [125]));
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o: any) => o.type === 'building');
    expect(bs.length).toBe(2);
    const [t, s] = bs;
    // durchlaufend: bis zur Außenfassade des anderen (30 + 6/sin 55° − 6/tan 55° ≈ 33,1 m)
    expect(t.footprint.points.at(-1).x).toBeCloseTo(33.12, 1);
    expect(t.footprint.covered).toHaveLength(1);
    expect(t.footprint.joints).toBeUndefined();
    expect(s.footprint.joints.start).toBeCloseTo(35, 1);
    // Stirnseite des anstoßenden Flügels liegt auf der Innenfassade des durchlaufenden (y = 6)
    expect(s.footprint.points[0].y).toBeCloseTo(6, 2);
    expect(new Set(bs.map((b: any) => b.properties.complexId)).size).toBe(1);
    for (const b of bs) expect(b.detailing.blocks.every((bl: any) => bl.centerline.length === 2)).toBe(true);
  });

  it('Rechtsdrehung: Gehrung mit umgekehrtem Vorzeichen', () => {
    const r = drawn(arms([30, 30], [-125]));
    const bs = r.plotraObjects.filter((o: any) => o.type === 'building');
    expect(bs.length).toBe(2);
    expect(bs[1].footprint.joints.start).toBeCloseTo(-35, 1);
    expect(bs[1].footprint.points[0].y).toBeCloseTo(-6, 2);
  });

  it('spitzer Knick bis 60° Innenwinkel (Nutzer 13.12.2026): Eckabschnitt mit Ecktreppenhaus statt Stoß', () => {
    for (const turn of [105, -110, 120]) {
      const bs = drawn(arms([30, 30], [turn])).plotraObjects.filter((o: any) => o.type === 'building');
      expect(bs.length).toBe(1);
      expect(bs[0].detailing.blocks.some((bl: any) => bl.centerline.length === 3)).toBe(true);
    }
  });

  it('Z mit kurzem Mittelschenkel (25/20/25): statt „zu kurz“ ein Stoß', () => {
    const r = drawn(arms([25, 20, 25], [90, -90]));
    expect(r.success).toBe(true);
    const bs = r.plotraObjects.filter((o: any) => o.type === 'building');
    expect(bs.length).toBeGreaterThanOrEqual(2);
    expect(bs[0].footprint.covered?.length).toBe(1);
  });

  it('rechtwinklige Ecke mit planbarem Eckabschnitt bleibt ein Gebäude', () => {
    const r = drawn(arms([30, 25], [90]));
    const bs = r.plotraObjects.filter((o: any) => o.type === 'building');
    expect(bs.length).toBe(1);
    expect(bs[0].detailing.blocks.some((bl: any) => bl.centerline.length === 3)).toBe(true);
  });
});
