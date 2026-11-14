/**
 * Laubengang als Typologie der Engine (14.11.2026): Galerie an der Kernfassade, Laubengangkern, Wohnungen nebeneinander mit
 * Eingang von der Galerie; Teilung mit access/galleries (Revision 3); Auswahl über die Eingabe `laubengang`.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_PLAN_CONFIG, TEILUNG_REVISION, generateOnParcel, planBlock, sharedCoreDepth, sharedGalleryDepth } from '../src/index.js';
import { fitWidths, lgMinWidth } from '../src/laubengang.js';
import { LG_CORNER_LEG, segmentRun } from '../src/segmentation.js';
import { chooseFamily, isLaubengangId, laubengangFor } from '../src/typologies.js';

const CFG = DEFAULT_BLOCK_PLAN_CONFIG;
const section = (len: number, width: number, units: string[], flipped = false) =>
  planBlock({
    centerline: [{ x: 0, y: 0 }, { x: len, y: 0 }], width, typologyId: 'LG4_a', variantId: '1', units: units as never, numberOfFloors: 5,
    firstFloorHeight: 4, floorHeight: 3, floorFunctionIds: ['commercial', 'apartments', 'apartments', 'apartments', 'apartments'],
    startGable: true, endGable: true, blockIndex: 0, buildingId: 'b', cfg: CFG, flipped,
  });

describe('Laubengang', () => {
  it('Auswahl: gewählt bei 9,5–12 m, automatisch nur unter 11 m, abschaltbar', () => {
    expect(laubengangFor(10.5, true)).toBe(true);
    expect(laubengangFor(11.5, true)).toBe(true);
    expect(laubengangFor(12.5, true)).toBe(false);
    expect(laubengangFor(10, undefined)).toBe(true);
    expect(laubengangFor(11.5, undefined)).toBe(false);
    expect(laubengangFor(10, false)).toBe(false);
    expect(chooseFamily({ width: 10.5, length: 30, startGable: true, endGable: true, corner: false, laubengang: true })).toMatch(/^LG[2-6]_a$/);
    expect(isLaubengangId(chooseFamily({ width: 11.5, length: 30, startGable: true, endGable: true, corner: false }))).toBe(false);
  });

  it('Abschnitt: Galerie an der Kernfassade, Kern an der Galerie, jede Wohnung mit Eingang von der Galerie', () => {
    const p = section(30, 10.5, ['1-bed', 'Studio', '1-bed', 'Studio']);
    const t = p.teilung!;
    expect(t.access).toBe('laubengang');
    expect(t.revision).toBe(TEILUNG_REVISION);
    expect(TEILUNG_REVISION).toBeGreaterThanOrEqual(3);
    expect(t.galleries).toHaveLength(1);
    expect(t.cores).toHaveLength(1);
    const y0 = -10.5 / 2 + CFG.outerWallThickness;
    const gEnd = y0 + sharedGalleryDepth();
    const core = p.layout.cores[0]!;
    // Kern: von der Galeriefassade bis zur Tiefe des Laubengangkerns (Podest = Galerie)
    expect(core.y0).toBeCloseTo(y0, 6);
    expect(core.y1).toBeCloseTo(y0 + sharedCoreDepth('laubengang', 3, false), 6);
    for (const unit of p.layout.tiles) {
      // keine Kachel liegt in der Galerie, jede Wohnung hat ≥ 1,25 m Front an der Galerie
      for (const q of unit) expect(q.y0).toBeGreaterThanOrEqual(gEnd - 1e-6);
      const front = unit.filter((q) => Math.abs(q.y0 - gEnd) < 1e-6).reduce((s, q) => s + q.x1 - q.x0, 0);
      expect(front).toBeGreaterThanOrEqual(1.25);
    }
    // höchstens eine Wohnung umfasst das Stück hinter dem Kern (L-Feld)
    expect(p.layout.tiles.filter((u) => u.length > 1)).toHaveLength(1);
    // jede Wohnung trägt die Ampel der Laubengang-Messung
    for (const f of t.fields) expect(f.fit?.kind).toBe('gallery');
  });

  it('gespiegelt: Galerie und Kern auf der anderen Fassade', () => {
    const p = section(30, 11.5, ['1-bed', 'Studio', '1-bed', 'Studio'], true);
    const y1 = 11.5 / 2 - CFG.outerWallThickness;
    expect(p.layout.cores[0]!.y1).toBeCloseTo(y1, 6);
    const g = p.teilung!.galleries![0]!.rect;
    expect(Math.min(...g.map((q) => q.y))).toBeCloseTo(y1 - sharedGalleryDepth(), 3);
  });

  it('Galerie als eigene Fläche je Wohngeschoss, nicht als Wohnung und nicht in der NIA', () => {
    const p = section(30, 10.5, ['1-bed', 'Studio', '1-bed', 'Studio']);
    const gal = p.meshDatas.filter((m) => m.properties.type === 'gallery');
    expect(gal.map((m) => m.properties.floorIndex)).toEqual([1, 2, 3, 4]);
    expect(gal.every((m) => m.properties.unitTypeName === null && m.properties.netInternalArea === 0)).toBe(true);
    const apt = p.meshDatas.filter((m) => m.properties.type === 'apartment' && m.properties.floorIndex === 1);
    expect(apt).toHaveLength(4);
  });

  it('Mindestbreiten aus der Messung; Breitenverteilung hält Grenzen ein', () => {
    expect(lgMinWidth('2-bed', 'L', 10.5)).toBeNull();
    expect(lgMinWidth('1-bed', 'L', 10.5)).toBeGreaterThan(0);
    const r = fitWidths([2, 8, 10], [4, 4, 4], [9, 9, 9]);
    expect(r.short).toBe(0);
    expect(r.widths.reduce((a, b) => a + b, 0)).toBeCloseTo(20, 9);
    expect(Math.min(...r.widths)).toBeGreaterThanOrEqual(4 - 1e-9);
    expect(Math.max(...r.widths)).toBeLessThanOrEqual(9 + 1e-9);
    expect(fitWidths([5, 5], [6, 6]).short).toBeCloseTo(2, 9);
  });

  it('Segmentierung: Laubengang-Abschnitte bis 40 m, je ein Kern', () => {
    const segs = segmentRun([{ x: 0, y: 0 }, { x: 75, y: 0 }], false, 10.5, CFG, { start: true, end: true }, { laubengang: true })!;
    expect(segs.length).toBeGreaterThanOrEqual(2);
    for (const s of segs) {
      expect(isLaubengangId(s.typologyId)).toBe(true);
      expect(s.length).toBeLessThanOrEqual(40 + 1e-6);
    }
  });

  it('Riegel mit Laubengang-Option: alle geraden Abschnitte als Laubengang mit Galerie', () => {
    const zone = {
      id: 'zone-lg', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -40, y: -15 }, { x: 40, y: -15 }, { x: 40, y: 15 }, { x: -40, y: 15 }] },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' },
    } as never;
    const res = generateOnParcel({ generativeZone: zone, inputs: { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, slabDepth: 10.5, laubengang: true }, seed: 1 });
    const blocks = res.plotraObjects.filter((o) => o.type === 'building').flatMap((b: any) => b.detailing.blocks);
    expect(blocks.length).toBeGreaterThan(0);
    // Riegel unter 17,5 m (zu kurz für einen Laubengang-Abschnitt) bleiben ein Abschnitt ohne Teilung (freie Suche)
    const short = (bl: any) => bl.typologyId === 'Generic_straight' && Math.hypot(bl.centerline[1].x - bl.centerline[0].x, bl.centerline[1].y - bl.centerline[0].y) < 17.5;
    expect(blocks.filter((bl: any) => !short(bl)).length).toBeGreaterThan(0);
    for (const bl of blocks.filter((x: any) => !short(x))) {
      expect(isLaubengangId(bl.typologyId)).toBe(true);
      expect(bl.teilung?.access).toBe('laubengang');
      expect(bl.teilung?.galleries?.length).toBe(1);
    }
  });

  it('Laubengang über Eck unter 11 m Tiefe: Eckabschnitte mit langen Schenkeln, keine Reststücke unter 14 m', () => {
    const ring = [{ x: 0, y: 0 }, { x: 59.5, y: 0 }, { x: 59.5, y: 59.5 }, { x: 0, y: 59.5 }];
    const segs = segmentRun(ring, true, 10.5, CFG, undefined, { laubengang: true })!;
    const corners = segs.filter((s) => s.corner);
    expect(corners).toHaveLength(4);
    for (const c of corners) expect(c.length).toBeCloseTo(2 * LG_CORNER_LEG, 6);
    for (const s of segs.filter((x) => !x.corner)) {
      expect(s.length).toBeGreaterThanOrEqual(14 - 1e-6);
      expect(isLaubengangId(s.typologyId)).toBe(true);
    }
    // ohne Laubengang bleibt die Segmentierung der generischen Tiefe wie bisher
    const plain = segmentRun(ring, true, 10.5, CFG, undefined, {})!;
    expect(plain.filter((s) => s.corner).every((c) => Math.abs(c.length - 22.7) < 1e-6)).toBe(true);
  });

  it('kurzer Riegel unter 17,5 m bei 9,5 m Tiefe: ein Abschnitt statt zweier Stummel', () => {
    const segs = segmentRun([{ x: 0, y: 0 }, { x: 17, y: 0 }], false, 9.5, CFG, { start: true, end: true }, { laubengang: true })!;
    expect(segs).toHaveLength(1);
    expect(segs[0]!.length).toBeCloseTo(17, 6);
  });

  it('Galerie zur Nord- bzw. Lärmseite (A-08): im Blockrand zur Straße, am Südflügel nach Norden', () => {
    const zone = {
      id: 'zone-lg-ring', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -35, y: -35 }, { x: 35, y: -35 }, { x: 35, y: 35 }, { x: -35, y: 35 }] },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' },
    } as never;
    const res = generateOnParcel({ generativeZone: zone, inputs: { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: true, pointHouseBuildings: false, oDepth: 10.5, laubengang: true }, seed: 1 });
    const b: any = res.plotraObjects.find((o) => o.type === 'building');
    const lgBlocks = b.detailing.blocks.filter((bl: any) => bl.teilung?.access === 'laubengang');
    expect(lgBlocks.length).toBeGreaterThanOrEqual(4);
    const sides = lgBlocks.map((bl: any) => {
      const g = bl.teilung.galleries[0].rect;
      const gc = { x: g.reduce((a: number, q: any) => a + q.x, 0) / g.length, y: g.reduce((a: number, q: any) => a + q.y, 0) / g.length };
      const a = bl.centerline[0];
      const c = bl.centerline[bl.centerline.length - 1];
      const m = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 };
      const wing = Math.abs(m.x) > Math.abs(m.y) ? (m.x > 0 ? 'O' : 'W') : m.y > 0 ? 'N' : 'S';
      const out = Math.hypot(gc.x, gc.y) > Math.hypot(m.x, m.y);
      return { wing, out };
    });
    for (const s of sides) expect(s.out).toBe(s.wing !== 'S');
  });

  it('Blockrand 12 m: ohne planbare Laubengang-Variante wechselt der Abschnitt auf den Spänner; Ersatzteilung mit anderer Wohnungsfolge', () => {
    const ring = (depth: number) => {
      const zone = {
        id: 'zone-lg-12', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -35, y: -35 }, { x: 35, y: -35 }, { x: 35, y: 35 }, { x: -35, y: 35 }] },
        transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' },
      } as never;
      const res = generateOnParcel({ generativeZone: zone, inputs: { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: true, pointHouseBuildings: false, oDepth: depth, laubengang: true }, seed: 1 });
      return res.plotraObjects.filter((o) => o.type === 'building').flatMap((b: any) => b.detailing.blocks);
    };
    const straight12 = ring(12).filter((bl: any) => bl.centerline.length === 2);
    expect(straight12.length).toBeGreaterThan(0);
    for (const bl of straight12) {
      // Laubengang nur mit lauter planbaren Feldern, sonst Spänner
      if (bl.teilung?.access === 'laubengang') expect(bl.teilung.fields.every((f: any) => f.fit?.ok)).toBe(true);
      else expect(isLaubengangId(bl.typologyId)).toBe(false);
    }
    const lg = ring(10.5).filter((bl: any) => bl.teilung?.access === 'laubengang');
    const withAlt = lg.filter((bl: any) => bl.teilung.alt);
    expect(withAlt.length).toBeGreaterThan(0);
    for (const bl of withAlt) {
      expect(bl.teilung.alt.access).toBe('laubengang');
      expect(bl.teilung.alt.fields.map((f: any) => f.unitType).join()).not.toBe(bl.teilung.fields.map((f: any) => f.unitType).join());
    }
  });
});
