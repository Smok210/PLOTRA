import { describe, expect, it } from 'vitest';
import { AXIS_GRID_MM } from '@/model';
import { blockToGenInput, ENGINE_UNIT_TO_ZI, planToBuilding, type BlockFrame, type BlockGeometry, type PtM } from './adapter';
import { buildingToPlan, splitTeilung, teilungToAnchored, type Teilung } from './teilung';

/** Gerader Riegel entlang +x; liefert einen echten BlockFrame des Adapters. */
const bar = (extra: Partial<BlockGeometry> = {}): BlockGeometry => ({
  centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }],
  width: 13,
  numberOfFloors: 5,
  firstFloorHeight: 4,
  floorHeight: 3,
  ...extra,
});

/** Plan-mm-Rechteck in gebäude-lokale Meter (wie es die Engine schreibt). */
const toBuilding = (rectMm: { x: number; y: number }[], frame: BlockFrame): PtM[] => rectMm.map((p) => planToBuilding(p, frame));

/** Baut eine einfache Teilung (1 Kern, 2 Felder) aus Plan-mm-Rechtecken, in Gebäude-Metern (Engine-Form). */
function simpleTeilung(frame: BlockFrame): Teilung {
  const coreMm = [{ x: 12000, y: 0 }, { x: 15000, y: 0 }, { x: 15000, y: 4000 }, { x: 12000, y: 4000 }];
  // Feld A: zwei Kacheln (L-förmig) → Hüllrechteck x 0..12000, y 0..13000
  const fieldA1 = [{ x: 0, y: 0 }, { x: 12000, y: 0 }, { x: 12000, y: 4000 }, { x: 0, y: 4000 }];
  const fieldA2 = [{ x: 0, y: 4000 }, { x: 6000, y: 4000 }, { x: 6000, y: 13000 }, { x: 0, y: 13000 }];
  const fieldB = [{ x: 15000, y: 0 }, { x: 30000, y: 0 }, { x: 30000, y: 13000 }, { x: 15000, y: 13000 }];
  return {
    schema: 'plotra-teilung/1',
    revision: 1,
    cores: [{ id: 'c0', rect: toBuilding(coreMm, frame), kind: 'stair+lift' }],
    fields: [
      { id: 'f0', coreId: 'c0', unitType: '2-bed', rects: [toBuilding(fieldA1, frame), toBuilding(fieldA2, frame)], nominalAreaM2: 76 },
      { id: 'f1', coreId: 'c0', unitType: '3-bed', rects: [toBuilding(fieldB, frame)], nominalAreaM2: 88 },
    ],
    typologyId: 'AF2_cm',
    variantId: '2',
  };
}

describe('teilungToAnchored', () => {
  it('buildingToPlan ist die Umkehrung von planToBuilding', () => {
    const r = blockToGenInput(bar(), { state: 'SN' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const mm of [{ x: 0, y: 0 }, { x: 12000, y: 4000 }, { x: 30000, y: 13000 }]) {
      const back = buildingToPlan(planToBuilding(mm, r.frame), r.frame);
      expect(back.x).toBeCloseTo(mm.x, 3);
      expect(back.y).toBeCloseTo(mm.y, 3);
    }
  });

  it('Kerne → fixedCores (Plan-mm-Polygon, kind durchgereicht)', () => {
    const r = blockToGenInput(bar(), { state: 'SN' });
    if (!r.ok) throw new Error('adapter');
    const { fixedCores } = teilungToAnchored(simpleTeilung(r.frame), r.frame);
    expect(fixedCores).toHaveLength(1);
    expect(fixedCores[0]!.id).toBe('c0');
    expect(fixedCores[0]!.kind).toBe('stair+lift');
    expect(fixedCores[0]!.polygon.outer).toEqual([{ x: 12000, y: 0 }, { x: 15000, y: 0 }, { x: 15000, y: 4000 }, { x: 12000, y: 4000 }]);
  });

  it('Felder → anchoredDivision (Hüllrechteck Plan-mm, Typ via ENGINE_UNIT_TO_ZI, tolMm = AXIS_GRID_MM)', () => {
    const r = blockToGenInput(bar(), { state: 'SN' });
    if (!r.ok) throw new Error('adapter');
    const { anchoredDivision } = teilungToAnchored(simpleTeilung(r.frame), r.frame);
    expect(anchoredDivision.tolMm).toBe(AXIS_GRID_MM);
    expect(anchoredDivision.fields).toHaveLength(2);
    expect(anchoredDivision.fields.map((f) => f.unitType)).toEqual([ENGINE_UNIT_TO_ZI['2-bed'], ENGINE_UNIT_TO_ZI['3-bed']]);
    // Feld A: Hüllrechteck über beide Kacheln (x 0..12000, y 0..13000)
    expect(anchoredDivision.fields[0]!.rect.outer).toEqual([{ x: 0, y: 0 }, { x: 12000, y: 0 }, { x: 12000, y: 13000 }, { x: 0, y: 13000 }]);
    expect(anchoredDivision.fields[1]!.rect.outer).toEqual([{ x: 15000, y: 0 }, { x: 30000, y: 0 }, { x: 30000, y: 13000 }, { x: 15000, y: 13000 }]);
  });

  it('Vorgabe des Nutzers (Dok. 52 E5): nur die markierten Felder tragen user, ohne Vorgabe kein Schlüssel (Cache unverändert)', () => {
    const r = blockToGenInput(bar(), { state: 'SN' });
    if (!r.ok) throw new Error('adapter');
    const t = simpleTeilung(r.frame);
    expect(teilungToAnchored(t, r.frame).anchoredDivision.fields.every((f) => !('user' in f))).toBe(true);
    const { anchoredDivision } = teilungToAnchored({ ...t, user: { source: 'plan-edit', fields: ['f1'] } }, r.frame);
    expect(anchoredDivision.fields.map((f) => f.user ?? false)).toEqual([false, true]);
  });

  it('überspringt Felder mit unbekanntem Engine-Typ', () => {
    const r = blockToGenInput(bar(), { state: 'SN' });
    if (!r.ok) throw new Error('adapter');
    const t = simpleTeilung(r.frame);
    t.fields[0]!.unitType = 'penthouse'; // nicht in ENGINE_UNIT_TO_ZI
    const { anchoredDivision } = teilungToAnchored(t, r.frame);
    expect(anchoredDivision.fields).toHaveLength(1);
    expect(anchoredDivision.fields[0]!.unitType).toBe(ENGINE_UNIT_TO_ZI['3-bed']);
  });
});

describe('blockToGenInput mit Teilung', () => {
  it('ohne Teilung: fixedCores/anchoredDivision bleiben unbelegt (Verhalten wie bisher)', () => {
    const r = blockToGenInput(bar(), { state: 'SN' });
    if (!r.ok) throw new Error('adapter');
    expect(r.input.fixedCores).toBeUndefined();
    expect(r.input.anchoredDivision).toBeUndefined();
  });

  it('mit Teilung: Adapter setzt fixedCores + anchoredDivision', () => {
    const ref = blockToGenInput(bar(), { state: 'SN' });
    if (!ref.ok) throw new Error('adapter');
    const r = blockToGenInput(bar({ teilung: simpleTeilung(ref.frame) }), { state: 'SN' });
    if (!r.ok) throw new Error('adapter');
    expect(r.input.fixedCores).toHaveLength(1);
    expect(r.input.anchoredDivision?.fields).toHaveLength(2);
    expect(r.input.anchoredDivision?.tolMm).toBe(AXIS_GRID_MM);
  });
});

describe('splitTeilung mit Laubengang', () => {
  const rect = (x0: number, y0: number, x1: number, y1: number): PtM[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  // Winkel +x, dann +y; Teilstücke wie beim Teilen der Ecke (zwei gerade Arme)
  const parts: PtM[][] = [[{ x: 0, y: 0 }, { x: 14.75, y: 0 }], [{ x: 20, y: 5.25 }, { x: 20, y: 40 }]];
  const galleries = [{ id: 'g0', rect: rect(0, 3.4, 24.6, 4.9) }, { id: 'g1', rect: rect(15.1, 5.25, 16.6, 40) }];

  it('jede Galerie geht an das Teilstück ihres Arms', () => {
    const t: Teilung = {
      schema: 'plotra-teilung/1', revision: 6, typologyId: 'LG5_corner', variantId: '1', access: 'laubengang', galleries,
      cores: [{ id: 'c0', rect: rect(5, 0, 10, 4.9), kind: 'stair+lift' }, { id: 'c1', rect: rect(15.1, 20, 20, 25), kind: 'stair+lift' }],
      fields: [{ id: 'f0', coreId: 'c0', unitType: '1-bed', rects: [rect(0, -4.9, 5, 3.4)], nominalAreaM2: 60 }, { id: 'f1', coreId: 'c1', unitType: '1-bed', rects: [rect(16.6, 6, 24.9, 20)], nominalAreaM2: 60 }],
    };
    const [a, b] = splitTeilung(t, parts);
    expect(a!.galleries!.map((g) => g.id)).toEqual(['g0']);
    expect(b!.galleries!.map((g) => g.id)).toEqual(['g1']);
  });

  it('Teilung nur aus Galerien (Rückfallebene der freien Suche, Regel LG-6) bleibt je Teilstück eine solche', () => {
    const t: Teilung = { schema: 'plotra-teilung/1', revision: 6, typologyId: 'LG5_corner', variantId: '1', access: 'laubengang', galleries, cores: [], fields: [] };
    const out = splitTeilung(t, parts);
    expect(out.map((x) => x?.galleries?.map((g) => g.id))).toEqual([['g0'], ['g1']]);
    for (const x of out) {
      expect(x!.cores).toHaveLength(0);
      expect(x!.fields).toHaveLength(0);
    }
    // der Adapter verankert dann nichts: freie Suche mit dem Galerie-Tag
    const r = blockToGenInput(bar({ centerline: parts[0]!, width: 10.5, teilung: out[0]! }), { state: 'SN' });
    if (!r.ok) throw new Error('adapter');
    expect(r.input.anchoredDivision).toBeUndefined();
    expect(r.input.fixedCores).toBeUndefined();
    expect(r.input.facadeTags?.some((x) => x.tags.includes('gallery'))).toBe(true);
  });
});
