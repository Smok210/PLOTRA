import { describe, expect, it } from 'vitest';
import { blockToGenInput, blockToGenInputs, blocksOfBuilding, planToBuilding, splitObliqueCorners, toMix, type BlockGeometry } from './adapter';
import type { FacadeTag } from '@/model';

const block = (centerline: { x: number; y: number }[], extra: Partial<BlockGeometry> = {}): BlockGeometry => ({
  centerline,
  width: 13,
  numberOfFloors: 5,
  firstFloorHeight: 4,
  floorHeight: 3,
  ...extra,
});
const SN = { state: 'SN' as const };

describe('blockToGenInput', () => {
  it('Riegel entlang +x: Rechteck gegen den Uhrzeigersinn, Nord 0°, Rückabbildung auf die Mittellinie', () => {
    const r = blockToGenInput(block([{ x: 10, y: 5 }, { x: 35, y: 5 }], { partyEnds: { end: true } }), SN);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Haustrennwand am Ende: Platte um PARTY_EXTEND_M (0,25 m) verlängert, die Zeichnung wird an der Grenze geschnitten
    expect(r.input.outline.outer).toEqual([{ x: 0, y: 0 }, { x: 25250, y: 0 }, { x: 25250, y: 13000 }, { x: 0, y: 13000 }]);
    expect(r.frame.cuts).toEqual([{ p: { x: 35, y: 5 }, n: { x: 1, y: 0 } }]);
    expect(r.input.northDeg).toBe(0);
    // Kante 1 = Endkappe (Trennwand zum Nachbarblock)
    expect(r.input.facadeTags).toEqual([{ edgeIndex: 1, tags: ['noWindows'] }]);
    expect(r.outlineM).toEqual([{ x: 10, y: -1.5 }, { x: 35.25, y: -1.5 }, { x: 35.25, y: 11.5 }, { x: 10, y: 11.5 }]);
    expect(r.input.building).toEqual({ storeys: 5, storeyHeight: 3000, slabThickness: 250, topFloorFFL: 13000 });
    expect(r.input.funding).toBe('free');
  });

  it('Laubengang der Teilung: die Längsseite mit der Galerie bekommt den Fassaden-Tag gallery', () => {
    const teilung = (y: number) => ({
      schema: 'plotra-teilung/1' as const, revision: 3, typologyId: 'LG4_a', variantId: '1', access: 'laubengang' as const,
      cores: [{ id: 'c0', kind: 'stair+lift' as const, rect: [{ x: 10, y }, { x: 15.125, y }, { x: 15.125, y: y + 1 }, { x: 10, y: y + 1 }] }],
      fields: [], galleries: [{ id: 'g0', rect: [{ x: 0.5, y }, { x: 29.5, y }, { x: 29.5, y: y + 1.35 }, { x: 0.5, y: y + 1.35 }] }],
    });
    const left = blockToGenInput(block([{ x: 0, y: 0 }, { x: 30, y: 0 }], { width: 10.5, teilung: teilung(3.4) }), SN);
    expect(left.ok && left.input.facadeTags).toEqual([{ edgeIndex: 2, tags: ['gallery'] }]);
    const right = blockToGenInput(block([{ x: 0, y: 0 }, { x: 30, y: 0 }], { width: 10.5, teilung: teilung(-4.75) }), SN);
    expect(right.ok && right.input.facadeTags).toEqual([{ edgeIndex: 0, tags: ['gallery'] }]);
  });

  it('Riegel entlang +y: Plan-+Y zeigt nach Westen (270°); Gebäudedrehung wird berücksichtigt', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 0, y: 20 }]), SN);
    expect(r.ok && r.input.northDeg).toBe(270);
    const r2 = blockToGenInput(block([{ x: 0, y: 0 }, { x: 20, y: 0 }], { buildingRotationDeg: 90 }), SN);
    expect(r2.ok && r2.input.northDeg).toBe(270);
  });

  it('Winkel (rechtwinkliger Knick): L-Umriss mit 6 Ecken, Fläche = zwei Arme minus Überlappung', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }], { width: 12 }), SN);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const o = r.input.outline.outer;
    expect(o).toHaveLength(6);
    let a2 = 0;
    for (let i = 0; i < o.length; i++) a2 += o[i]!.x * o[(i + 1) % o.length]!.y - o[(i + 1) % o.length]!.x * o[i]!.y;
    expect(a2 / 2 / 1e6).toBeCloseTo(26 * 12 + 14 * 12, 6);
    for (const p of o) {
      expect(p.x % 125).toBe(0);
      expect(p.y % 125).toBe(0);
    }
  });

  it('schiefer Knick (≈ 56°) wird als schräger Umriss übergeben, sehr spitzer abgewiesen', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 15 }]), SN);
    expect(r.ok && r.approximated).toBe(true);
    if (r.ok) expect(r.input.outline.outer).toHaveLength(6);
    const sharp = blockToGenInput(block([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 40, y: 3 }]), SN);
    expect(sharp.ok).toBe(false);
  });

  it('Seiten-Tags landen auf den Längsseiten', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 25, y: 0 }], { sideTags: { right: ['street'], left: ['court'] } }), SN);
    expect(r.ok && r.input.facadeTags).toEqual([{ edgeIndex: 0, tags: ['street'] }, { edgeIndex: 2, tags: ['court'] }]);
  });

  it('planToBuilding ist die Umkehrung des Blockrahmens', () => {
    const r = blockToGenInput(block([{ x: 3, y: 4 }, { x: 3 + 0.6 * 25, y: 4 + 0.8 * 25 }]), SN);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Mitte der Startkappe = erster Mittellinienpunkt
    const p = planToBuilding({ x: 0, y: 6500 }, r.frame);
    expect(p.x).toBeCloseTo(3, 2);
    expect(p.y).toBeCloseTo(4, 2);
  });
});

describe('toMix', () => {
  it('Engine-Typen → Zimmerzahl, normiert', () => {
    expect(toMix({ Studio: 1, '2-bed': 2, '3-bed': 1 })).toEqual([
      { unitType: '1Zi', share: 0.25 },
      { unitType: '3Zi', share: 0.5 },
      { unitType: '4Zi', share: 0.25 },
    ]);
  });
  it('leer → Standardmix', () => {
    expect(toMix(undefined).map((m) => m.unitType)).toEqual(['2Zi', '3Zi', '4Zi']);
  });
});

describe('blocksOfBuilding', () => {
  it('erkennt Trennwände an gemeinsamen Blockenden', () => {
    const mk = (cl: { x: number; y: number }[]) => ({ centerline: cl, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 });
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 13 },
      detailing: { type: 'detailed', blocks: [mk([{ x: 0, y: 0 }, { x: 20, y: 0 }]), mk([{ x: 20, y: 0 }, { x: 45, y: 0 }])] },
      transformation: { rotation: 0 },
    });
    expect(bs.map((b) => b.partyEnds)).toEqual([{ start: false, end: true }, { start: true, end: false }]);
    // offener Footprint: keine Lärmseite
    expect(bs.every((b) => b.sideTags === undefined)).toBe(true);
  });

  it('geschlossener Blockrand: Außenseite laut (Straße), Hofseite ruhig – unabhängig von der Laufrichtung', () => {
    const mk = (cl: { x: number; y: number }[]) => ({ centerline: cl, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 });
    const ring = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }, { x: 0, y: 0 }];
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 13, points: ring },
      // erster Block gegen den Uhrzeigersinn (Hof links), zweiter im Uhrzeigersinn (Hof rechts)
      detailing: { type: 'detailed', blocks: [mk([{ x: 0, y: 0 }, { x: 40, y: 0 }]), mk([{ x: 0, y: 0 }, { x: 0, y: 40 }])] },
      transformation: { rotation: 0 },
    });
    expect(bs[0]!.sideTags).toEqual({ left: ['court', 'quiet'], right: ['street', 'noisy'] });
    expect(bs[1]!.sideTags).toEqual({ left: ['street', 'noisy'], right: ['court', 'quiet'] });
  });
});

describe('splitObliqueCorners', () => {
  it('schiefe Ecke (80°) → zwei gerade Teilstücke, die sich an der inneren Ecke berühren', () => {
    const a = (80 * Math.PI) / 180;
    const b = block([{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 22 + 24 * Math.cos(a), y: 24 * Math.sin(a) }], { width: 12.5 });
    const parts = splitObliqueCorners(b);
    expect(parts).toHaveLength(2);
    for (const p of parts) expect(p.centerline).toHaveLength(2);
    expect(parts[0]!.partyEnds).toEqual({ start: false, end: true });
    expect(parts[1]!.partyEnds).toEqual({ start: true, end: false });
    // erstes Teilstück endet vor dem Knick (innere Ecke liegt links, bei x < 22)
    expect(parts[0]!.centerline[1]!.x).toBeLessThan(22);
    // 80° liegt 10° neben 90° (≤ MAX_SKEW_DEG): blockToGenInputs teilt nicht mehr, sondern plant rechtwinklig + Rückdrehung
    const r = blockToGenInputs(b, SN);
    expect(r.ok && r.split).toBe(false);
    if (r.ok) {
      expect(r.skewed).toBe(true);
      expect(r.parts).toHaveLength(1);
      expect(r.parts[0]!.skew).toHaveLength(1);
      expect(r.parts[0]!.approximated).toBe(false);
    }
    // 70° (20° daneben) wird weiterhin geteilt
    const a70 = (70 * Math.PI) / 180;
    const b70 = block([{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 22 + 24 * Math.cos(a70), y: 24 * Math.sin(a70) }], { width: 12.5 });
    const r70 = blockToGenInputs(b70, SN);
    expect(r70.ok && r70.split).toBe(true);
    if (r70.ok) for (const p of r70.parts) expect(p.approximated).toBe(false);
  });
  it('rechtwinklige Ecke bleibt ein Winkel und gilt nicht als geteilt', () => {
    const b = block([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }]);
    expect(splitObliqueCorners(b)).toEqual([b]);
    const r = blockToGenInputs(b, SN);
    expect(r.ok && r.split).toBe(false);
  });
  it('Rückfall „alle Ecken teilen“: rechtwinkliger Winkel → zwei Arme, Eckquadrat frei', () => {
    const b = block([{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 22, y: 22 }], { width: 12 });
    const r = blockToGenInputs(b, { ...SN, splitCorners: 'all' });
    expect(r.ok && r.split).toBe(true);
    if (!r.ok) return;
    expect(r.parts).toHaveLength(2);
    const parts = splitObliqueCorners(b, true);
    expect(parts[0]!.centerline[1]).toEqual({ x: 16, y: 0 });
    expect(parts[1]!.centerline[0]).toEqual({ x: 22, y: 6 });
  });
  it('kurzes Reststück an einem flachen schiefen Knick fällt weg und wird als geteilt gemeldet', () => {
    const b = block([{ x: 0, y: 0 }, { x: 25, y: 0 }, { x: 29, y: 3 }]);
    const r = blockToGenInputs(b, SN);
    expect(r.ok && r.split).toBe(true);
    if (r.ok) expect(r.parts).toHaveLength(1);
  });
});

describe('Regelwerk Umweltfaktoren: Lärm- und Windschnittstelle', () => {
  it('sideNoise je Seite wird zu environment.facadeNoise der Kanten (Stirnseite an Trennwand ohne Angabe), windFromDeg durchgereicht', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 25, y: 0 }], {
      partyEnds: { end: true },
      sideNoise: { right: { levelDbA: 72, source_de: 'Lärmkarte' }, left: { lpb: 'II' }, end: { class: 'loud' }, start: { class: 'moderate' } },
    }), { ...SN, windFromDeg: 240 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.input.environment).toEqual({
      facadeNoise: [{ edgeIndex: 0, levelDbA: 72, source_de: 'Lärmkarte' }, { edgeIndex: 2, lpb: 'II' }, { edgeIndex: 3, class: 'moderate' }],
      windFromDeg: 240,
    });
  });

  it('streetNoise (Projekteinstellung der App) gilt für Seiten mit Tag street ohne eigene Lärmangabe', () => {
    const tags = { right: ['street', 'noisy'] as FacadeTag[], left: ['court', 'quiet'] as FacadeTag[] };
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 25, y: 0 }], { sideTags: tags }), { ...SN, streetNoise: 'very_loud' });
    expect(r.ok && r.input.environment).toEqual({ facadeNoise: [{ edgeIndex: 0, class: 'very_loud', source_de: 'Projekteinstellung Straßenlärm' }] });
    // eigene Lärmangabe der Seite (Lärmkarte) hat Vorrang
    const k = blockToGenInput(block([{ x: 0, y: 0 }, { x: 25, y: 0 }], { sideTags: tags, sideNoise: { right: { levelDbA: 66 } } }), { ...SN, streetNoise: 'very_loud' });
    expect(k.ok && k.input.environment).toEqual({ facadeNoise: [{ edgeIndex: 0, levelDbA: 66 }] });
    // ohne Straßenseite (kein Blockrand) keine Wirkung
    const o = blockToGenInput(block([{ x: 0, y: 0 }, { x: 25, y: 0 }]), { ...SN, streetNoise: 'loud' });
    expect(o.ok && o.input.environment).toBeUndefined();
  });

  it('ohne Lärm- und Winddaten kein environment (Eingabe und Cache-Schlüssel wie vorher)', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 25, y: 0 }], { sideTags: { right: ['street', 'noisy'], left: ['court', 'quiet'] } }), SN);
    expect(r.ok && r.input.environment).toBeUndefined();
  });

  it('leicht schiefe Ecke behält die Lärmseite und meldet den Rückfall; skewNoise false plant ohne Lärmangaben', () => {
    const a = (84 * Math.PI) / 180;
    const b = block([{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 22 + 24 * Math.cos(a), y: 24 * Math.sin(a) }], {
      width: 12.5, sideTags: { right: ['street', 'noisy'], left: ['court', 'quiet'] }, sideNoise: { right: { levelDbA: 70 } },
    });
    const r = blockToGenInputs(b, SN);
    expect(r.ok && r.skewed).toBe(true);
    if (!r.ok) return;
    expect(r.quietRetry).toBe(true);
    const tags = r.parts[0]!.input.facadeTags ?? [];
    expect(tags.some((t) => t.tags.includes('noisy'))).toBe(true);
    expect(r.parts[0]!.input.environment?.facadeNoise?.length).toBeGreaterThan(0);
    const q = blockToGenInputs(b, { ...SN, skewNoise: false });
    expect(q.ok && q.skewed).toBe(true);
    if (!q.ok) return;
    expect(q.quietRetry).toBeUndefined();
    expect((q.parts[0]!.input.facadeTags ?? []).some((t) => t.tags.includes('noisy') || t.tags.includes('quiet'))).toBe(false);
    expect(q.parts[0]!.input.environment).toBeUndefined();
  });
});

describe('Lärmkarten-Schnittstelle am Gebäude: Block.sideNoise', () => {
  it('blocksOfBuilding übernimmt gültige Lärmwerte je Seite, verwirft ungültige; bis in environment.facadeNoise', () => {
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 13 },
      detailing: {
        type: 'detailed',
        blocks: [
          { centerline: [{ x: 0, y: 0 }, { x: 25, y: 0 }], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, sideNoise: { right: { levelDbA: 68, source_de: 'Lärmkarte Straße' }, left: { lpb: 'IX', class: 'leise' }, end: { levelDbA: 'laut' } } },
          { centerline: [{ x: 40, y: 0 }, { x: 65, y: 0 }], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, sideNoise: 'laut' },
        ],
      },
      transformation: { rotation: 0 },
    });
    expect(bs[0]!.sideNoise).toEqual({ right: { levelDbA: 68, source_de: 'Lärmkarte Straße' } });
    expect(bs[1]!.sideNoise).toBeUndefined();
    const r = blockToGenInput(bs[0]!, { state: 'SN' });
    expect(r.ok && r.input.environment).toEqual({ facadeNoise: [{ edgeIndex: 0, levelDbA: 68, source_de: 'Lärmkarte Straße' }] });
  });
});
