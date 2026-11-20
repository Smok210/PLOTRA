/**
 * Gezeichnete Gebäude (Dok. 63): ein einfaches Liniengebäude wird beim ersten Teilen detailliert und behält dabei seine
 * gezeichneten Geschosse, Höhen und Nutzungen; Längenänderung und Erschließungswahl je Gebäude laufen über regenerateBuilding.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '../src/index.js';

const basicLine = (len: number, width: number, floors = 4, extra: Record<string, unknown> = {}) => ({
  id: 'g1',
  type: 'building',
  footprint: { type: 'polyline', points: [{ x: -len / 2, y: 0 }, { x: len / 2, y: 0 }], width, alignment: 'center', ...extra },
  detailing: {
    type: 'basic',
    floors: Array.from({ length: floors }, (_, i) => ({ height: i === 0 ? 3.5 : 2.9, functionId: i === 0 ? 'commercial' : 'apartments' })),
    niaToGfaRatio: 0.8,
    roof: { type: 'flat' },
  },
  transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
  targets: { targetUnitDistribution: { ...structuredClone(DEFAULT_UNIT_DISTRIBUTION) } },
  properties: { isLocked: false, isVisible: true },
});

const regen = (b: any, options: Record<string, unknown> = { changedParameter: 'unit_mix' }) =>
  regenerateBuilding({ building: b, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options } as any);

describe('gezeichnete Gebäude', () => {
  it('behält Geschosse, Höhen und Nutzungen des einfachen Gebäudes', () => {
    const r = regen(basicLine(55, 13, 4));
    expect(r.success).toBe(true);
    const d: any = (r.plotraObjects[0] as any).detailing;
    expect(d.type).toBe('detailed');
    expect(d.blocks.length).toBeGreaterThan(1);
    for (const bl of d.blocks) {
      expect(bl.numberOfFloors).toBe(4);
      expect(bl.firstFloorHeight).toBeCloseTo(3.5);
      expect(bl.floorHeight).toBeCloseTo(2.9);
      expect(bl.floorFunctionIds[0]).toBe('commercial');
      expect(bl.teilung, bl.typologyId).toBeTruthy();
    }
  });

  it('Länge ändern schneidet die Abschnitte neu zu und hält die Geschosse', () => {
    const first: any = regen(basicLine(55, 13, 5)).plotraObjects[0];
    const longer = { ...first.footprint, points: [first.footprint.points[0], { x: first.footprint.points[1].x + 25, y: first.footprint.points[1].y }] };
    const r = regen(first, { editedFootprint: longer, changedParameter: 'reference_line' });
    expect(r.success).toBe(true);
    const d: any = (r.plotraObjects[0] as any).detailing;
    const len = d.blocks.reduce((s: number, bl: any) => s + Math.hypot(bl.centerline[1].x - bl.centerline[0].x, bl.centerline[1].y - bl.centerline[0].y), 0);
    expect(len).toBeCloseTo(80, 0);
    expect(d.blocks.every((bl: any) => bl.numberOfFloors === 5)).toBe(true);
  });

  it('Erschließung je Gebäude: Laubengang an allen Seiten bzw. Spänner', () => {
    const lg: any = regen(basicLine(60, 11, 4, { laubengang: [true] })).plotraObjects[0];
    expect(lg.detailing.blocks.every((bl: any) => /^LG/.test(bl.typologyId))).toBe(true);
    const sp: any = regen(basicLine(60, 11, 4, { laubengang: [false] })).plotraObjects[0];
    expect(sp.detailing.blocks.some((bl: any) => /^LG/.test(bl.typologyId))).toBe(false);
  });

  it('zu kurze Linie: kein Ergebnis, Gebäude bleibt einfach', () => {
    const r = regen(basicLine(8, 13, 4));
    expect(r.success).toBe(false);
  });
});

describe('Mittelgang (Dok. 63)', () => {
  it('gerades Gebäude 50 × 16 m: Giebelspänner-Abschnitte mit Flur, Kern an der Fassade, Felder an Flur oder Kern', () => {
    const r = regen(basicLine(50, 16, 5, { mittelgang: [true] }));
    expect(r.success).toBe(true);
    const b: any = r.plotraObjects[0];
    expect(b.footprint.mittelgang).toEqual([true]);
    const blocks = b.detailing.blocks;
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    for (const bl of blocks) {
      expect(bl.typologyId).toMatch(/^MG\d_a$/);
      const t = bl.teilung;
      expect(t.access).toBe('mittelgang');
      expect(t.cores).toHaveLength(1);
      expect(t.corridors).toHaveLength(1);
      expect(t.fields.length).toBeGreaterThanOrEqual(4);
      expect(bl.numberOfFloors).toBe(5);
    }
    // die meisten Felder liegen im Flächenband ihres Typs
    const all = blocks.flatMap((bl: any) => bl.teilung.fields);
    expect(all.filter((f: any) => f.fit?.ok).length / all.length).toBeGreaterThan(0.8);
  });

  it('Mittelgang außerhalb 15–18,5 m Tiefe oder an Ecken wirkt nicht', () => {
    const shallow: any = regen(basicLine(60, 12, 4, { mittelgang: [true] })).plotraObjects[0];
    expect(shallow.detailing.blocks.some((bl: any) => /^MG/.test(bl.typologyId))).toBe(false);
  });

  it('Länge außerhalb des Mittelgangs (15 m, 80 m): Teilung ohne Mittelgang mit Hinweis', () => {
    for (const L of [15, 23, 80]) {
      const r: any = regen(basicLine(L, 16, 4, { mittelgang: [true] }));
      expect(r.success).toBe(true);
      expect(r.plotraObjects[0].detailing.blocks.some((bl: any) => /^MG/.test(bl.typologyId))).toBe(false);
      expect(r.messages.map((m: any) => m.message).join(' ')).toMatch(/central corridor/);
    }
  });
});
