import { describe, expect, it } from 'vitest';
import { blockToGenInput, blockToGenInputs, blocksOfBuilding, laubengangCornerParts, planToBuilding, splitObliqueCorners, toMix, type BlockGeometry } from './adapter';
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
    // Haustrennwand am Ende: Platte um PARTY_EXTEND_M (0,375 m, Dok. 82) verlängert, die Zeichnung wird an der Grenze geschnitten
    expect(r.input.outline.outer).toEqual([{ x: 0, y: 0 }, { x: 25375, y: 0 }, { x: 25375, y: 13000 }, { x: 0, y: 13000 }]);
    expect(r.frame.cuts).toEqual([{ p: { x: 35, y: 5 }, n: { x: 1, y: 0 } }]);
    expect(r.input.northDeg).toBe(0);
    // Kante 1 = Endkappe (Trennwand zum Nachbarblock)
    expect(r.input.facadeTags).toEqual([{ edgeIndex: 1, tags: ['noWindows'] }]);
    expect(r.outlineM).toEqual([{ x: 10, y: -1.5 }, { x: 35.375, y: -1.5 }, { x: 35.375, y: 11.5 }, { x: 10, y: 11.5 }]);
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

  // schiefe Ecke (98° innen, Prüfung 15.11.2026): zweiter Arm um 8° weniger gedreht; Felder/Kern/Galerie des zweiten Arms in dessen Rahmen
  // (s längs ab dem Knick, t nach links = Hof); das erste Feld beginnt schräg vor der Hofseite des ersten Arms (s = 4 statt 5,25)
  const skewTeilung = (galleryOuter: boolean) => {
    const d = (82 * Math.PI) / 180;
    const dB = { x: Math.cos(d), y: Math.sin(d) };
    const L = { x: -dB.y, y: dB.x };
    const P = (s: number, t: number) => ({ x: 20 + dB.x * s + L.x * t, y: dB.y * s + L.y * t });
    const R = (s0: number, t0: number, s1: number, t1: number) => [P(s0, t0), P(s1, t0), P(s1, t1), P(s0, t1)];
    const gT: [number, number] = galleryOuter ? [-5.25, -3.75] : [3.75, 5.25];
    const fT: [number, number] = galleryOuter ? [-3.75, 5.25] : [-5.25, 3.75];
    return {
      cl: [{ x: 0, y: 0 }, { x: 20, y: 0 }, P(40, 0)],
      dB,
      teilung: {
        ...teilung,
        cores: [teilung.cores[0]!, { id: 'c1', kind: 'stair+lift' as const, rect: R(30, galleryOuter ? -3.75 : 0.75, 33, galleryOuter ? -0.75 : 3.75) }],
        fields: [teilung.fields[0]!, teilung.fields[1]!, { id: 'f2', unitType: 'Studio', rects: [R(4, fT[0], 20, fT[1])] }, { id: 'f3', unitType: '1-bed', rects: [R(20, fT[0], 40, fT[1])] }],
        galleries: [teilung.galleries[0]!, { id: 'g1', rect: R(5.25, gT[0], 40, gT[1]) }],
      },
    };
  };

  it('schief (98°): Zurückdrehen je Teilstück, Felder auf ihr Teilstück zugeschnitten, Reserve nur im ersten Arm', () => {
    const { cl, teilung: t } = skewTeilung(false);
    const r = laubengangCornerParts(block(cl, { width: 10.5, teilung: t as never, sideTags: { left: ['court'], right: ['street'] } as never }))!;
    expect(r).not.toBeNull();
    expect(r.bends).toHaveLength(1);
    const [a, b] = r.parts as [BlockGeometry, BlockGeometry];
    // Lärmseite bleibt in der schiefen Ecke (Umweltfaktoren, wie blockToGenInputs; Rückfall ohne sie über skewNoise false), je
    // Teilstück ein Kern
    for (const p of r.parts) {
      expect(p.sideTags).toEqual({ left: ['court'], right: ['street'] });
      expect(p.teilung!.cores).toHaveLength(1);
      expect(p.teilung!.galleries).toHaveLength(1);
    }
    // rechtwinklige Fassung: der zweite Arm beginnt an der Hofseite des ersten, kein Feldpunkt liegt davor (Keil abgeschnitten)
    const b0 = b.centerline[0]!;
    const b1 = b.centerline[1]!;
    const len = Math.hypot(b1.x - b0.x, b1.y - b0.y);
    const db = { x: (b1.x - b0.x) / len, y: (b1.y - b0.y) / len };
    expect(Math.abs(db.x * (a.centerline[1]!.x - a.centerline[0]!.x) + db.y * (a.centerline[1]!.y - a.centerline[0]!.y))).toBeLessThan(1e-6);
    for (const f of b.teilung!.fields) for (const ring of f.rects) for (const q of ring) expect((q.x - b0.x) * db.x + (q.y - b0.y) * db.y).toBeGreaterThan(-1e-6);
    const a1 = a.centerline[1]!;
    const da = { x: a1.x - a.centerline[0]!.x, y: a1.y - a.centerline[0]!.y };
    for (const f of a.teilung!.fields) for (const ring of f.rects) for (const q of ring) expect((q.x - a1.x) * da.x + (q.y - a1.y) * da.y).toBeLessThan(1e-6);
    // blockToGenInputs: beide Teilstücke mit Knickdaten zum Zurückdrehen; die Reserve auf die Mindestmaße nur im ersten Arm (nur
    // dessen Eckquadrat wird verzogen, der zweite Arm dreht starr)
    const g = blockToGenInputs(block(cl, { width: 10.5, teilung: t as never }), SN);
    expect(g.ok && g.skewed).toBe(true);
    if (!g.ok) return;
    expect(g.parts).toHaveLength(2);
    for (const p of g.parts) expect(p.skew).toHaveLength(1);
    expect(g.parts[0]!.input.options?.skewRoomMinScale ?? 1).toBeGreaterThan(1);
    expect(g.parts[1]!.input.options?.skewRoomMinScale).toBeUndefined();
    // Gelenkdaten an den Generator nur mit skewChains (Standard aus: Eingaben wie zuvor)
    for (const p of g.parts) expect(p.input.skewJoints).toBeUndefined();
    const gk = blockToGenInputs(block(cl, { width: 10.5, teilung: t as never }), { ...SN, skewChains: true });
    expect(gk.ok).toBe(true);
    if (!gk.ok) return;
    for (const p of gk.parts) {
      expect(p.input.skewJoints).toHaveLength(1);
      const j = p.input.skewJoints![0]!;
      expect(Math.abs(j.intoA.x * j.intoB.x + j.intoA.y * j.intoB.y)).toBeLessThan(1e-9);
      expect(j.spanU).toBe(10500);
    }
  });

  it('schief mit Lärmseite: zuerst mit Lärmangaben (quietRetry), skewNoise false plant beide Teilstücke ohne; skewReserve false ohne Reserve', () => {
    const { cl, teilung: t } = skewTeilung(false);
    const b = block(cl, { width: 10.5, teilung: t as never, sideTags: { left: ['court', 'quiet'], right: ['street', 'noisy'] } });
    const g = blockToGenInputs(b, SN);
    expect(g.ok && g.skewed).toBe(true);
    if (!g.ok) return;
    expect(g.quietRetry).toBe(true);
    expect(g.reserved).toBe(true);
    expect(g.parts.some((p) => (p.input.facadeTags ?? []).some((x) => x.tags.includes('noisy')))).toBe(true);
    const q = blockToGenInputs(b, { ...SN, skewNoise: false, skewReserve: false });
    if (!q.ok) throw new Error('kein Teilstück');
    expect(q.quietRetry).toBeUndefined();
    expect(q.reserved).toBeUndefined();
    for (const p of q.parts) {
      expect((p.input.facadeTags ?? []).some((x) => x.tags.includes('noisy') || x.tags.includes('quiet'))).toBe(false);
      expect(p.input.options?.skewRoomMinScale).toBeUndefined();
      // die Galerie-Seite bleibt markiert
      expect(p.input.facadeTags?.filter((x) => x.tags.includes('gallery'))).toHaveLength(1);
    }
  });

  it('Tiefe je Schenkel: erster Arm reicht um die halbe Tiefe des zweiten über den Knick, zweiter beginnt hinter der Hofseite des ersten', () => {
    const r = laubengangCornerParts(block(cl, { width: 10.5, widths: [10.5, 9.5], teilung: teilung as never }))!;
    expect(r).not.toBeNull();
    const [a, b] = r.parts as [BlockGeometry, BlockGeometry];
    expect(a.centerline[1]).toEqual({ x: 24.75, y: 0 });
    expect(b.centerline[0]).toEqual({ x: 20, y: 5.25 });
    expect([a.width, a.widths]).toEqual([10.5, [10.5]]);
    expect([b.width, b.widths]).toEqual([9.5, [9.5]]);
    const g = blockToGenInputs(block(cl, { width: 10.5, widths: [10.5, 9.5], teilung: teilung as never }), SN);
    expect(g.ok && g.parts.length).toBe(2);
  });

  it('Stoß an einen anders tiefen Nachbarblock: Trennwand nach dessen Tiefe (blocksOfBuilding)', () => {
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 10 },
      detailing: {
        type: 'detailed',
        blocks: [
          { centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], widths: [12], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 },
          { centerline: [{ x: 20, y: 6 }, { x: 20, y: 30 }], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 },
        ],
      },
      transformation: { rotation: 0 },
    });
    expect(bs[1]!.partyEnds).toEqual({ start: true, end: false });
  });

  it('Galerie des zweiten Arms an der Außenseite (Regel LG-7a): sein Teilstück trägt den Galerie-Tag auf der anderen Längsseite', () => {
    const side = (outer: boolean) => {
      const { cl, teilung: t } = skewTeilung(outer);
      const g = blockToGenInputs(block(cl, { width: 10.5, teilung: t as never }), SN);
      if (!g.ok) throw new Error('kein Teilstück');
      return g.parts.map((p) => p.input.facadeTags?.find((x) => x.tags.includes('gallery'))?.edgeIndex);
    };
    const inner = side(false);
    const outer = side(true);
    // erster Arm unverändert (Hof links: Kante 2), zweiter Arm links (2) bzw. rechts (0)
    expect(inner).toEqual([2, 2]);
    expect(outer).toEqual([2, 0]);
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
    // 70° (20° daneben) wird weiterhin geteilt (Knotenmodul für stumpfe Ecken abgeschaltet, Dok. 69 §11)
    const a70 = (70 * Math.PI) / 180;
    const b70 = block([{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 22 + 24 * Math.cos(a70), y: 24 * Math.sin(a70) }], { width: 12.5 });
    const r70 = blockToGenInputs(b70, SN);
    expect(r70.ok && r70.split).toBe(true);
    if (r70.ok) for (const p of r70.parts) expect(p.approximated).toBe(false);
  });
  // abgeschaltet bis zum Knotenmodul mit Kern im Keil (Dok. 69 §11): MAX_OBTUSE_SKEW_DEG = 12
  it.skip('Knotenmodul: stumpfe Ecke 120° wird rechtwinklig geplant und zurückgedreht, nicht geteilt', () => {
    const a = (60 * Math.PI) / 180;
    const b = block([{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 22 + 24 * Math.cos(a), y: 24 * Math.sin(a) }], { width: 12.5 });
    const r = blockToGenInputs(b, SN);
    expect(r.ok && !r.split && r.skewed).toBe(true);
    if (r.ok) expect(r.parts[0]!.skew?.[0]?.delta ?? 0).toBeCloseTo(-Math.PI / 6, 3);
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

describe('Umwelt-Schnittstelle am Gebäude (Dok. 49): Block.sideSun, Building.environment.hazards', () => {
  it('blocksOfBuilding übernimmt gültige Besonnung je Seite und Standortgefahren, verwirft ungültige; bis in GenInput.environment', () => {
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 13 },
      detailing: {
        type: 'detailed',
        blocks: [
          {
            centerline: [{ x: 0, y: 0 }, { x: 25, y: 0 }], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3,
            sideSun: { right: { hours21Mar: 6.5, hours17Jan: 2, vscPct: 31, source_de: 'Sonnenrechnung' }, left: { hours21Mar: 40 }, end: { vscPct: 12 } },
          },
        ],
      },
      environment: { hazards: { floodHQ100: true, floodDepthM: 0.8, heavyRainDepthM: 'tief', radon: { potential: 40 }, seveso: { distanceM: -1 }, sources_de: ['BfG'] } },
      transformation: { rotation: 0 },
    });
    expect(bs[0]!.sideSun).toEqual({ right: { hours21Mar: 6.5, hours17Jan: 2, vscPct: 31, source_de: 'Sonnenrechnung' }, end: { vscPct: 12 } });
    expect(bs[0]!.hazards).toEqual({ floodHQ100: true, floodDepthM: 0.8, radon: { potential: 40 }, sources_de: ['BfG'] });
    const r = blockToGenInput(bs[0]!, { state: 'SN' });
    expect(r.ok && r.input.environment).toEqual({
      facadeSun: [{ edgeIndex: 0, hours21Mar: 6.5, hours17Jan: 2, vscPct: 31, source_de: 'Sonnenrechnung' }, { edgeIndex: 1, vscPct: 12 }],
      hazards: { floodHQ100: true, floodDepthM: 0.8, radon: { potential: 40 }, sources_de: ['BfG'] },
    });
  });

  it('Gefahren je Block (Paket U3): Hochwasser/Starkregen aus hazards.blocks am Baukörper, Radon/Störfall für das Gebäude', () => {
    const cl = (y: number) => [{ x: 0, y }, { x: 25, y }];
    const bs = blocksOfBuilding({
      footprint: { type: 'polyline', width: 13 },
      detailing: { type: 'detailed', blocks: [0, 40, 80].map((y) => ({ centerline: cl(y), numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 })) },
      environment: {
        hazards: {
          floodHQ100: true, floodHQextrem: true, floodDesignated: true, heavyRainDepthM: 0.4, radon: { potential: 68.7, precautionArea: false }, seveso: { distanceM: 2664 },
          blocks: [
            { blockIndex: 0, floodHQ100: true, floodHQextrem: true, floodDesignated: true, heavyRainDepthM: 0.4 },
            { blockIndex: 1, floodHQ100: false, floodHQextrem: true, heavyRainDepthM: 0.06 },
          ],
        },
      },
      transformation: { rotation: 0 },
    });
    const site = { radon: { potential: 68.7, precautionArea: false }, seveso: { distanceM: 2664 } };
    expect(bs[0]!.hazards).toEqual({ floodHQ100: true, floodHQextrem: true, floodDesignated: true, heavyRainDepthM: 0.4, ...site });
    expect(bs[1]!.hazards).toEqual({ floodHQ100: false, floodHQextrem: true, heavyRainDepthM: 0.06, ...site });
    // Block ohne Eintrag: Hochwasser/Starkregen nicht bekannt
    expect(bs[2]!.hazards).toEqual(site);
  });

  it('ohne Umweltangaben bleibt GenInput.environment unverändert leer', () => {
    const r = blockToGenInput(block([{ x: 0, y: 0 }, { x: 25, y: 0 }]), SN);
    expect(r.ok && r.input.environment).toBeUndefined();
  });
});
