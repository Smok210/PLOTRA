import { describe, expect, it } from 'vitest';
import { blockToGenInput, blockToGenInputs, blocksOfBuilding, laubengangCornerParts, planToBuilding, splitObliqueCorners, toMix, type BlockGeometry } from './adapter';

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

  it('Laubengang-Ecke: der Galerie-Tag folgt der Seite jeder Galerie an ihrem Arm (nicht dem Schwerpunkt aller Galerien)', () => {
    // Winkel +x, dann +y (Linksdrehung): Hofseite links. Galerie des ersten Arms an seiner linken Seite (y > 0), des zweiten an seiner
    // linken Seite (x < 20) – der gemeinsame Schwerpunkt läge im Rahmen des ersten Segments ebenfalls links, die Seite muss aber je
    // Arm stimmen, auch wenn der zweite Arm lang ist
    const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    const teilung = (g: { x: number; y: number }[][]) => ({
      schema: 'plotra-teilung/1' as const, revision: 6, typologyId: 'LG5_corner', variantId: '1', access: 'laubengang' as const,
      cores: [], fields: [], galleries: g.map((r, i) => ({ id: `g${i}`, rect: r })),
    });
    const cl = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 40 }];
    const inner = blockToGenInput(block(cl, { width: 10.5, teilung: teilung([rect(0, 3.4, 24.6, 4.9), rect(15.1, 5.25, 16.6, 40)]) }), SN);
    expect(inner.ok && inner.input.facadeTags?.filter((t) => t.tags.includes('gallery')).map((t) => t.edgeIndex)).toEqual([3, 4]);
    // dieselbe Ecke mit den Galerien außen (rechts der Laufrichtung): obwohl der zweite Arm den gemeinsamen Schwerpunkt nach
    // links (y > 0) zieht, gehört der Tag an die rechten Kanten 0 und 1
    const outer = blockToGenInput(block(cl, { width: 10.5, teilung: teilung([rect(0, -4.9, 25, -3.4), rect(23.4, 5.25, 24.9, 40)]) }), SN);
    expect(outer.ok && outer.input.facadeTags?.filter((t) => t.tags.includes('gallery')).map((t) => t.edgeIndex)).toEqual([0, 1]);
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

  it('Stoß (Laubengang-Ecke): Blockanfang auf der Längsseite eines anderen Blocks ist Trennwand, dessen Ende an der Außenecke nicht', () => {
    const mk = (cl: { x: number; y: number }[]) => ({ centerline: cl, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 });
    // Tiefe 10: ankommender Arm bis zur Außenecke (x = 45), abgehender beginnt an dessen Hofseite (y = 5)
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 10 },
      detailing: { type: 'detailed', blocks: [mk([{ x: 0, y: 0 }, { x: 45, y: 0 }]), mk([{ x: 40, y: 5 }, { x: 40, y: 35 }])] },
      transformation: { rotation: 0 },
    });
    expect(bs.map((b) => b.partyEnds)).toEqual([{ start: false, end: false }, { start: true, end: false }]);
    // ein Ende neben dem Block (über 0,5 m von der Längsseite) bleibt Giebel
    const free = blocksOfBuilding({
      footprint: { type: 'polyline', width: 10 },
      detailing: { type: 'detailed', blocks: [mk([{ x: 0, y: 0 }, { x: 45, y: 0 }]), mk([{ x: 40, y: 6 }, { x: 40, y: 35 }])] },
      transformation: { rotation: 0 },
    });
    expect(free[1]!.partyEnds).toEqual({ start: false, end: false });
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

describe('laubengangCornerParts (Regel LG-2c)', () => {
  const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  // Laubengang-Ecke der Engine: erster Arm +x bis zum Knick (20, 0), zweiter +y; Hof links (Linksdrehung), Galerien hofseitig, je Arm ein
  // Kern und Felder
  const teilung = {
    schema: 'plotra-teilung/1' as const, revision: 7, typologyId: 'LG5_corner', variantId: '1', access: 'laubengang' as const,
    cores: [
      { id: 'c0', kind: 'stair+lift' as const, rect: rect(6, 3.75, 9, 0) },
      { id: 'c1', kind: 'stair+lift' as const, rect: rect(12.25, 30, 15.25, 33) },
    ],
    fields: [
      { id: 'f0', unitType: '1-bed', rects: [rect(0, -5.25, 6, 3.75)] },
      { id: 'f1', unitType: '1-bed', rects: [rect(9, -5.25, 25.25, 3.75)] },
      { id: 'f2', unitType: 'Studio', rects: [rect(15.25, 5.25, 25.25, 20)] },
      { id: 'f3', unitType: '1-bed', rects: [rect(15.25, 20, 25.25, 40)] },
    ],
    galleries: [{ id: 'g0', rect: rect(0, 3.75, 25.25, 5.25) }, { id: 'g1', rect: rect(13.75, 5.25, 15.25, 40) }],
  };
  const cl = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 40 }];

  it('rechtwinklig: erster Arm bis zur Außenecke, zweiter beginnt an dessen Hofseite (Trennwand), je Teilstück Kern und Galerie', () => {
    const r = laubengangCornerParts(block(cl, { width: 10.5, teilung: teilung as never }))!;
    expect(r).not.toBeNull();
    expect(r.bends).toHaveLength(0);
    const [a, b] = r.parts as [BlockGeometry, BlockGeometry];
    expect(a.centerline).toEqual([{ x: 0, y: 0 }, { x: 25.25, y: 0 }]);
    expect(b.centerline).toEqual([{ x: 20, y: 5.25 }, { x: 20, y: 40 }]);
    expect(a.partyEnds).toEqual({ start: false, end: false });
    expect(b.partyEnds).toEqual({ start: true, end: false });
    for (const p of r.parts) {
      expect(p.teilung!.cores).toHaveLength(1);
      expect(p.teilung!.galleries!.length).toBeGreaterThan(0);
      expect(p.teilung!.fields.length).toBeGreaterThan(0);
    }
    // blockToGenInputs plant beide Teilstücke als gerade Laubengänge (je eine Galerie-Seite)
    const g = blockToGenInputs(block(cl, { width: 10.5, teilung: teilung as never }), SN);
    expect(g.ok && g.parts.length).toBe(2);
    if (g.ok) for (const p of g.parts) expect(p.input.facadeTags?.filter((t) => t.tags.includes('gallery'))).toHaveLength(1);
  });

  it('Spänner-Ecke (ohne Laubengang) und Rückfall „alle Ecken teilen“ bleiben unberührt', () => {
    expect(laubengangCornerParts(block(cl, { width: 10.5 }))).toBeNull();
    const g = blockToGenInputs(block(cl, { width: 10.5, teilung: teilung as never }), { ...SN, splitCorners: 'all' } as never);
    expect(g.ok && g.split).toBe(true);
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
