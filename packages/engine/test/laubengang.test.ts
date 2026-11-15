/**
 * Laubengang als Typologie der Engine (14.11.2026): Galerie an der Kernfassade, Laubengangkern, Wohnungen nebeneinander mit
 * Eingang von der Galerie; Teilung mit access/galleries (Revision 3); Auswahl über die Eingabe `laubengang`.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_PLAN_CONFIG, DEFAULT_UNIT_DISTRIBUTION, TEILUNG_REVISION, generateOnParcel, planBlock, regenerateBuilding, sharedCoreDepth, sharedGalleryDepth } from '../src/index.js';
import { lgCornerArmBOuter } from '../src/generate.js';
import { fitWidths, lgMinWidth, lgSectionPlannable } from '../src/laubengang.js';
import { assembleBuilding, segBlocksToSpecs } from '../src/building.js';
import { LG_SECTION_MIN, segmentRun, spaennerLegsPlannable } from '../src/segmentation.js';
import { lgSectionGreen } from '../src/lgGreen.js';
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
    for (const bl of blocks) {
      expect(isLaubengangId(bl.typologyId)).toBe(true);
      expect(bl.teilung?.access).toBe('laubengang');
      expect(bl.teilung?.galleries?.length).toBe(1);
    }
  });

  const ringZone = (id: string) =>
    ({
      id, type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -35, y: -35 }, { x: 35, y: -35 }, { x: 35, y: 35 }, { x: -35, y: 35 }] },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' },
    }) as never;
  const ring = (depth: number) => {
    const res = generateOnParcel({ generativeZone: ringZone(`zone-lg-${depth}`), inputs: { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: true, pointHouseBuildings: false, oDepth: depth, laubengang: true }, seed: 1 });
    const b: any = res.plotraObjects.find((o) => o.type === 'building');
    return { b, blocks: b.detailing.blocks as any[] };
  };
  /** Galerie zum Hof? (Schwerpunkt jeder Galerie näher am Ringmittelpunkt als das nächste Stück Mittellinie) */
  const courtSide = (b: any, bl: any): boolean[] =>
    bl.teilung.galleries.map((g: any) => {
      const c = { x: g.rect.reduce((a: number, q: any) => a + q.x, 0) / g.rect.length, y: g.rect.reduce((a: number, q: any) => a + q.y, 0) / g.rect.length };
      const ctr = { x: -b.transformation.position.x, y: -b.transformation.position.y };
      // nächster Punkt der Mittellinie des Blocks
      let best = { x: 0, y: 0 };
      let bd = Infinity;
      for (let i = 0; i + 1 < bl.centerline.length; i++) {
        const A = bl.centerline[i];
        const B = bl.centerline[i + 1];
        const d = { x: B.x - A.x, y: B.y - A.y };
        const t = Math.max(0, Math.min(1, ((c.x - A.x) * d.x + (c.y - A.y) * d.y) / (d.x * d.x + d.y * d.y)));
        const q = { x: A.x + d.x * t, y: A.y + d.y * t };
        const dd = Math.hypot(c.x - q.x, c.y - q.y);
        if (dd < bd) { bd = dd; best = q; }
      }
      return Math.hypot(c.x - ctr.x, c.y - ctr.y) < Math.hypot(best.x - ctr.x, best.y - ctr.y);
    });

  it('Laubengang-Ecke unter 11 m (Regel LG-2/LG-7): Stoß zweier gerader Abschnitte, Galerieseite je Arm nach Lärm und Himmelsrichtung', () => {
    const sq = [{ x: 0, y: 0 }, { x: 59.5, y: 0 }, { x: 59.5, y: 59.5 }, { x: 0, y: 59.5 }];
    for (const depth of [9.5, 10.5]) {
      const segs = segmentRun(sq, true, depth, CFG, undefined, { laubengang: true })!;
      // keine Eckabschnitte: nur gerade Laubengang-Abschnitte; je Ecke endet bzw. beginnt genau einer mit Giebel an der Außenecke
      expect(segs.filter((s) => s.corner)).toHaveLength(0);
      for (const s of segs) {
        expect(isLaubengangId(s.typologyId)).toBe(true);
        expect(s.centerline).toHaveLength(2);
      }
      const gableEnds = segs.flatMap((s) => [...(s.startGable ? [s.centerline[0]!] : []), ...(s.endGable ? [s.centerline[1]!] : [])]);
      expect(gableEnds).toHaveLength(4);
      for (const e of gableEnds) expect(sq.some((v) => Math.abs(Math.hypot(e.x - v.x, e.y - v.y) - depth / 2) < 1e-6)).toBe(true);
      // Abschnitte überdecken den Ring lückenlos (durchlaufender Arm bis zur Außenecke, stoßender ab dessen Hofseite)
      const total = segs.reduce((t, s) => t + s.length, 0);
      expect(total).toBeCloseTo(4 * 59.5, 6);
      // Regel LG-7: Nord- und Südflügel mit Galerie an der Straße (Wohnen/Schlafen ruhig zum Hof), Ost und West mit Galerie zum Hof –
      // die laufen an den Stoß-Ecken durch (Giebel an der Außenecke)
      for (const s of segs) {
        const dx = s.centerline[1]!.x - s.centerline[0]!.x;
        const horizontal = Math.abs(dx) > 1;
        expect(s.courtGallery).toBe(!horizontal);
        if (s.startGable || s.endGable) expect(s.courtGallery).toBe(true);
      }
      const { b, blocks } = ring(depth);
      expect(blocks.every((bl) => bl.centerline.length === 2 && bl.teilung?.access === 'laubengang' && bl.teilung.cores.length === 1)).toBe(true);
      // jede Teilung mit planbaren Feldern (Ampel), damit der Generator verankert plant
      for (const bl of blocks) expect(bl.teilung.fields.every((f: any) => f.fit?.ok !== false)).toBe(true);
      // Galerie liegt auf der Seite der Segmentierung: Ost/West zum Hof, Nord/Süd zur Straße
      for (const bl of blocks) {
        const horizontal = Math.abs(bl.centerline[1].x - bl.centerline[0].x) > 1;
        expect(courtSide(b, bl).every((c) => c === !horizontal)).toBe(true);
      }
    }
    // gedrehter Blockrand (45°): keine Seite liegt nach Norden, je Ecke trotzdem ein durchlaufender Arm mit Galerie zum Hof
    const c45 = Math.SQRT1_2;
    const rot = sq.map((p) => ({ x: (p.x - p.y) * c45, y: (p.x + p.y) * c45 }));
    const r45 = segmentRun(rot, true, 10, CFG, undefined, { laubengang: true })!;
    expect(r45.filter((s) => s.corner)).toHaveLength(0);
    expect(r45.filter((s) => s.startGable || s.endGable).every((s) => s.courtGallery)).toBe(true);
    // Nordrichtung des Rahmens zählt: um 90° gedrehter Norden tauscht die Flügel
    const east = segmentRun(sq, true, 10, CFG, undefined, { laubengang: true, north: { x: 1, y: 0 } })!;
    for (const s of east) expect(s.courtGallery).toBe(Math.abs(s.centerline[1]!.x - s.centerline[0]!.x) > 1);
    // schiefe Ecke (über LG_BUTT_MAX_DEG): bleibt ein Laubengang-Eckabschnitt
    const skew = segmentRun([{ x: 0, y: 0 }, { x: 59.5, y: 0 }, { x: 59.5 + 6, y: 59.5 }, { x: 0, y: 59.5 }], true, 10.5, CFG, undefined, { laubengang: true })!;
    expect(skew.filter((s) => s.corner).length).toBeGreaterThan(0);
    for (const c of skew.filter((s) => s.corner)) expect(c.typologyId).toMatch(/^LG[4-6]_corner$/);
    // Laubengang-Eckabschnitt im Gebäude (schiefer Blockrand): zuerst die verankerte Teilung (der Host-Adapter plant sie als Stoß zweier
    // gerader Teilstücke, Regel LG-2c), die freie Suche an der Galerie als letzte Stufe
    const sk = generateOnParcel({
      generativeZone: { id: 'zone-lg-skew', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -35, y: -30 }, { x: 35, y: -35 }, { x: 30, y: 35 }, { x: -32, y: 28 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' } } as never,
      inputs: { typology: 'perimeter', laubengang: true } as never, seed: 1,
    });
    const lgCorners = sk.plotraObjects.filter((o: any) => o.type === 'building').flatMap((o: any) => o.detailing.blocks).filter((bl: any) => /^LG[4-6]_corner$/.test(bl.typologyId));
    expect(lgCorners.length).toBeGreaterThan(0);
    for (const bl of lgCorners) {
      expect(bl.teilung.fields.length).toBeGreaterThan(0);
      expect(bl.teilung.cores).toHaveLength(2);
      expect(bl.teilung.galleries.length).toBe(2);
      let last = bl.teilung;
      while (last.alt) last = last.alt;
      expect(last.fields).toHaveLength(0);
      expect(last.galleries).toEqual(bl.teilung.galleries);
    }
    // zu kurzer Arm (unter LG_BUTT_MIN_ARM): kein Stoß
    const stub = segmentRun([{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: -55, y: 10 }], false, 10, CFG, undefined, { laubengang: true });
    expect(stub === null || stub.some((s) => s.corner)).toBe(true);
    // ohne Laubengang bleibt die Segmentierung der generischen Tiefe wie bisher
    const plain = segmentRun([{ x: 0, y: 0 }, { x: 59.5, y: 0 }, { x: 59.5, y: 59.5 }, { x: 0, y: 59.5 }], true, 10.5, CFG, undefined, {})!;
    expect(plain.filter((s) => s.corner).every((c) => Math.abs(c.length - 22.7) < 1e-6 && c.typologyId === 'Generic_straight')).toBe(true);
  });

  it('Regel LG-7a: schiefer Blockrand – jede Seite hat EINE Galerieseite, auch an den Laubengang-Eckabschnitten', () => {
    // Trapez 90 × 60 m (Ecken 80,5°/99,5°, Prüfung 15.11.2026): vorher lagen die Eckabschnitte fest am Hof und der gerade Abschnitt
    // dazwischen an der Straße – die Galerie wechselte im Flügel die Seite
    const zone = {
      id: 'zone-lg-trapez', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -45, y: -30 }, { x: 45, y: -30 }, { x: 35, y: 30 }, { x: -35, y: 30 }] },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' },
    } as never;
    const res = generateOnParcel({ generativeZone: zone, inputs: { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: true, pointHouseBuildings: false, oDepth: 10, laubengang: true } as never, seed: 1 });
    const b: any = res.plotraObjects.find((o: any) => o.type === 'building');
    const blocks = b.detailing.blocks as any[];
    const corners = blocks.filter((bl) => bl.centerline.length === 3);
    expect(corners.length).toBeGreaterThan(0);
    for (const c of corners) expect(c.typologyId).toMatch(/^LG[4-6]_corner$/);
    // Ringseiten der Mittellinie (geschlossen: letzter Punkt = erster)
    const ringPts = (b.footprint.points as { x: number; y: number }[]).slice(0, -1);
    const sideOf = (q: { x: number; y: number }): number => {
      let bi = 0;
      let bd = Infinity;
      ringPts.forEach((A, i) => {
        const B = ringPts[(i + 1) % ringPts.length]!;
        const d = { x: B.x - A.x, y: B.y - A.y };
        const t = Math.max(0, Math.min(1, ((q.x - A.x) * d.x + (q.y - A.y) * d.y) / (d.x * d.x + d.y * d.y)));
        const dd = Math.hypot(q.x - A.x - d.x * t, q.y - A.y - d.y * t);
        if (dd < bd) {
          bd = dd;
          bi = i;
        }
      });
      return bi;
    };
    const bySide = new Map<number, Set<boolean>>();
    let street = 0;
    for (const bl of blocks) {
      const court = courtSide(b, bl);
      bl.teilung.galleries.forEach((g: any, i: number) => {
        const c = { x: g.rect.reduce((a: number, q: any) => a + q.x, 0) / g.rect.length, y: g.rect.reduce((a: number, q: any) => a + q.y, 0) / g.rect.length };
        const k = sideOf(c);
        bySide.set(k, (bySide.get(k) ?? new Set()).add(court[i]!));
        if (!court[i]) street++;
      });
      // Eckabschnitt: der erste Arm läuft bis an die Außenecke, seine Galerie liegt am Hof
      if (bl.centerline.length === 3) expect(court[0]).toBe(true);
    }
    expect(bySide.size).toBe(4);
    for (const sides of bySide.values()) expect(sides.size).toBe(1);
    // die Seitenwahl nach Lärm und Besonnung greift auch an den Eckabschnitten (nicht alles zum Hof)
    expect(street).toBeGreaterThan(0);
    // Regel LG-7b (A-08): der Nordflügel (Seite y = 30) hat die Galerie an der Straße, Wohnen und Schlafen liegen zum Hof (Süden) –
    // vorher kippte die Schiefe die Belegung zur Hofgalerie am Nordflügel (5 Wohnungen je Geschoss nur nach Norden zur Straße)
    const northSide = ringPts.findIndex((A, i) => {
      const B = ringPts[(i + 1) % ringPts.length]!;
      return Math.abs(A.y - B.y) < 1e-6 && A.y > 0;
    });
    expect(northSide).toBeGreaterThanOrEqual(0);
    expect([...bySide.get(northSide)!]).toEqual([false]);
    // jeder Eckabschnitt mit lauter planbaren Feldern (der Host-Adapter plant ihn verankert als Stoß)
    for (const c of corners) expect(c.teilung.fields.every((f: any) => f.fit?.ok)).toBe(true);
  });

  it('Regel LG-7b/LG-2d: keine Wohnräume nach Norden zur Straße; ab 11 m Stoß statt nicht planbarer Spänner-Ecken', () => {
    // Viereck wie die Leipziger Zone (Prüfung 15.11.2026): 66/38/65/31 m, Ecken 84°/90°/90°/92°, Norden 35° gedreht. Die Stoß-Ecke
    // zwischen NNW- und ONO-Flügel verlangt an einem der beiden eine Hofgalerie; vorher lag sie am NNW-Flügel (Wohnräume 34° von
    // Norden an der Straße), bei 11,5 m blieben zwei Spänner-Ecken mit 15,5-m-Schenkeln ohne Grundriss
    const pts = [{ x: 0, y: 0 }, { x: -6.7, y: -66 }, { x: 31.2, y: -66 }, { x: 31.2, y: -1 }];
    const north = { x: 0.581, y: 0.814 };
    const ts = 1; // gegen den Uhrzeigersinn: Hof links
    const northStreet = (d: { x: number; y: number }, courtGallery: boolean) => {
      const nc = { x: -d.y * ts, y: d.x * ts };
      const living = courtGallery ? { x: -nc.x, y: -nc.y } : nc;
      // Nordsektor ±45°
      return courtGallery && living.x * north.x + living.y * north.y > Math.SQRT1_2;
    };
    const dir = (a: { x: number; y: number }, b: { x: number; y: number }) => {
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      return { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
    };
    for (const depth of [10, 11.5]) {
      const segs = segmentRun(pts, true, depth, CFG, undefined, { laubengang: true, north })!;
      expect(segs, `${depth}`).toBeTruthy();
      for (const s of segs) {
        if (!s.corner) expect(northStreet(dir(s.centerline[0]!, s.centerline[1]!), !!s.courtGallery), `${depth} ${s.typologyId}`).toBe(false);
        else if (s.lgArmBOuter !== undefined) {
          // zweiter Arm des Laubengang-Eckabschnitts: Hofgalerie, wenn nicht außen
          const cl = s.centerline;
          expect(northStreet(dir(cl[1]!, cl[2]!), !s.lgArmBOuter)).toBe(false);
        }
      }
      if (depth === 11.5) {
        // Spänner-Ecken nur mit Schenkeln, die der Generator plant; die übrigen Ecken sind Stöße (Giebel am durchlaufenden Arm)
        expect(segs.filter((s) => s.corner).every((s) => spaennerLegsPlannable(s.centerline, depth))).toBe(true);
        expect(segs.some((s) => !s.corner && (s.startGable || s.endGable))).toBe(true);
        expect(segs.filter((s) => !s.corner).every((s) => s.length >= LG_SECTION_MIN - 1e-6)).toBe(true);
      }
    }
    // ohne Rückfall (Ecken mit planbaren Schenkeln) bleibt der Blockrand ab 11 m bei Spänner-Ecken
    const sq = segmentRun([{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }], true, 11.5, CFG, undefined, { laubengang: true })!;
    expect(sq.filter((s) => s.corner)).toHaveLength(4);
    expect(sq.some((s) => s.startGable || s.endGable)).toBe(false);
  });

  const rectZone = (id: string, w: number, h: number) =>
    ({
      id, type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }] },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' },
    }) as never;
  const block80x60 = (depth: number) => {
    const res = generateOnParcel({ generativeZone: rectZone(`zone-lg-80x60-${depth}`, 80, 60), inputs: { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: true, pointHouseBuildings: false, oDepth: depth, laubengang: true }, seed: 1 });
    const b: any = res.plotraObjects.find((o) => o.type === 'building');
    return { b, blocks: b.detailing.blocks as any[] };
  };

  it('Regel LG-8c: planbar heißt grün in planBlock – Blockrand 80 × 60 m bei 11,5 m ohne freie Suche als erste Teilung', () => {
    // die Spannenrechnung meldete 25,85 m (zwischen zwei Spänner-Ecken) planbar, planBlock fand keine grüne Variante
    expect(lgSectionPlannable(25.85, 11.5, false, false)).toBe(true);
    expect(lgSectionGreen(25.85, 11.5, false, false, CFG)).toBe(false);
    expect(lgSectionGreen(25.95, 11.5, false, false, CFG)).toBe(true);
    const { blocks } = block80x60(11.5);
    const lg = blocks.filter((bl) => bl.teilung?.access === 'laubengang');
    expect(lg.length).toBeGreaterThanOrEqual(6);
    for (const bl of lg) {
      // erste Teilung verankert, alle Felder planbar (Ampel grün)
      expect(bl.teilung.fields.length).toBeGreaterThan(0);
      expect(bl.teilung.fields.every((f: any) => f.fit?.ok === true)).toBe(true);
      const L = Math.hypot(bl.centerline[1].x - bl.centerline[0].x, bl.centerline[1].y - bl.centerline[0].y);
      expect(lgSectionGreen(L, 11.5, false, false, CFG), `${L.toFixed(2)} m`).toBe(true);
    }
  });

  it('Regel LG-2f: Galerie an der Stoß-Ecke – überdeckter Abschnitt vor der Stirnwand höchstens 15 m (Stichflur) und zum Hof offen', () => {
    // MBO § 36 (3): notwendige Flure mit nur einer Fluchtrichtung höchstens 15 m. Vor der Stirnwand des stoßenden Arms ist die Galerie
    // des durchlaufenden Arms auf dessen Tiefe beidseitig geschlossen; sie muss in den offenen Teil der Galerie (zum Hof) münden
    for (const depth of [9.5, 10, 10.5]) {
      const { b, blocks } = block80x60(depth);
      const off = b.transformation.position;
      const foot = blocks.filter((bl) => bl.centerline.length === 2).map((bl) => {
        const [A, B] = bl.centerline;
        const L = Math.hypot(B.x - A.x, B.y - A.y);
        return { A, u: { x: (B.x - A.x) / L, y: (B.y - A.y) / L }, L };
      });
      const inside = (p: { x: number; y: number }, skip: number) =>
        foot.some((f, i) => {
          if (i === skip) return false;
          const dx = p.x - f.A.x;
          const dy = p.y - f.A.y;
          const t = dx * f.u.x + dy * f.u.y;
          const n = -dx * f.u.y + dy * f.u.x;
          return t > 0 && t < f.L && Math.abs(n) < depth / 2;
        });
      let covered = 0;
      blocks.forEach((bl, bi) => {
        for (const g of bl.teilung?.galleries ?? []) {
          const r = g.rect.map((q: any) => ({ x: q.x - off.x, y: q.y - off.y }));
          // lange Kanten der Galerie: die äußere (nicht an den Wohnungen) ist die offene Seite
          const e1 = [r[0], r[1]];
          const e2 = [r[3], r[2]];
          const len = Math.hypot(e1[1].x - e1[0].x, e1[1].y - e1[0].y);
          const mid = { x: (r[0].x + r[2].x) / 2, y: (r[0].y + r[2].y) / 2 };
          const c = bl.centerline;
          const cm = { x: (c[0].x + c[1].x) / 2, y: (c[0].y + c[1].y) / 2 };
          const open = Math.hypot((e1[0].x + e1[1].x) / 2 - cm.x, (e1[0].y + e1[1].y) / 2 - cm.y) > Math.hypot((e2[0].x + e2[1].x) / 2 - cm.x, (e2[0].y + e2[1].y) / 2 - cm.y) ? e1 : e2;
          const nrm = { x: (open[0].x + open[1].x) / 2 - mid.x, y: (open[0].y + open[1].y) / 2 - mid.y };
          const nl = Math.hypot(nrm.x, nrm.y) || 1;
          let run = 0;
          let longest = 0;
          let free = 0;
          // Probe 0,3 m vor der Außenkante des Baukörpers (Brüstung bzw. Außenwand der Galerie liegt dazwischen)
          const probe = (CFG.outerWallThickness ?? 0.5) + 0.3;
          const N = Math.ceil(len / 0.1);
          for (let k = 0; k < N; k++) {
            const t = (k + 0.5) / N;
            const p = { x: open[0].x + (open[1].x - open[0].x) * t + (nrm.x / nl) * probe, y: open[0].y + (open[1].y - open[0].y) * t + (nrm.y / nl) * probe };
            if (inside(p, bi)) {
              run += len / N;
              longest = Math.max(longest, run);
            } else {
              run = 0;
              free += len / N;
            }
          }
          if (longest > 0) covered++;
          expect(longest, `B${bi} ${depth} m`).toBeLessThanOrEqual(15);
          expect(longest).toBeLessThanOrEqual(depth + 0.5);
          // der übrige Teil der Galerie ist offen (Rauch zieht ab, der Fluchtweg führt in den offenen Gang)
          expect(free).toBeGreaterThan(len / 2);
        }
      });
      // geschlossener Blockrand: an jeder der vier Stoß-Ecken läuft eine Galerie vor einer Stirnwand vorbei
      expect(covered, `${depth} m`).toBeGreaterThanOrEqual(4);
    }
  });

  it('Regel LG-8b: jeder gerade Laubengang-Abschnitt hat eine planbare Länge – Spänner-Ecken geben Schenkellänge her oder nehmen sie auf', () => {
    // Leipziger Zone bei 11,5 m (Prüfung 15.11.2026): der SSO-Arm zwischen Spänner-Ecke und Stoß war 20,8 m lang – keine Wohnungsfolge
    // mit lauter planbaren Feldern (Lücke 19,5–21,5 m), die freie Suche plante drei 1-Zi-Wohnungen mit Wohnräumen bis 47 m²
    const pts = [{ x: -31.9, y: 20.2 }, { x: 1, y: -37.4 }, { x: 31.9, y: -15.4 }, { x: -6.1, y: 37.4 }];
    const w = 11.5;
    const segs = segmentRun(pts, true, w, CFG, undefined, { laubengang: true, north: { x: 0, y: 1 } })!;
    expect(segs).toBeTruthy();
    const straight = segs.filter((s) => !s.corner);
    expect(straight.length).toBeGreaterThan(4);
    for (const s of straight) expect(lgSectionPlannable(s.length, w, s.startGable, s.endGable), `${s.length.toFixed(2)} m`).toBe(true);
    // die Spänner-Ecken bleiben im gemessenen Fenster
    expect(segs.filter((s) => s.corner).every((s) => spaennerLegsPlannable(s.centerline, w))).toBe(true);
    // aufeinanderfolgende Blöcke stoßen an der Mittellinie aneinander (Längenverschiebung ohne Lücke)
    for (let i = 0; i + 1 < segs.length; i++) {
      const a = segs[i]!.centerline.at(-1)!;
      const b = segs[i + 1]!.centerline[0]!;
      if (segs[i]!.endGable || segs[i + 1]!.startGable) continue;
      expect(Math.hypot(a.x - b.x, a.y - b.y), `${i}`).toBeLessThan(1e-6);
    }
  });

  it('Regel LG-2e/LG-6a: schiefe Laubengang-Ecken mit längeren Schenkeln und mehreren Ersatzteilungen, alle mit planbaren Feldern', () => {
    // Trapez-Blockrand 80 × 60 m bei 10 m (Ecken 82°/98°): mit 20-m-Schenkeln lag an zwei Ecken kein Feld der zweiten Arme in der
    // gemessenen Spanne, mit nur einer Ersatzteilung fielen die Ecken auf die freie Suche (fast nur 1-Zi-Wohnungen)
    const z = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -40, y: -30 }, { x: 40, y: -30 }, { x: 32, y: 30 }, { x: -36, y: 30 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'z' } };
    const res = generateOnParcel({ generativeZone: z as never, inputs: { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: true, pointHouseBuildings: false, oDepth: 10, laubengang: true } as never, plotraObjects: [], seed: 1 });
    const b = res.plotraObjects.find((o: any) => o.type === 'building') as any;
    const corners = b.detailing.blocks.filter((bl: any) => bl.centerline.length === 3);
    expect(corners.length).toBe(4);
    for (const bl of corners) {
      const [a, k, c] = bl.centerline;
      // Schenkel 21 m (+ Rest der Seite), nicht 20 m
      expect(Math.min(Math.hypot(a.x - k.x, a.y - k.y), Math.hypot(c.x - k.x, c.y - k.y))).toBeGreaterThanOrEqual(21 - 1e-6);
      // Teilung und Ersatzteilungen: lauter planbare Felder, je andere Wohnungsfolge; am Ende die Galerie ohne Felder (freie Suche)
      const chain: any[] = [];
      for (let t = bl.teilung; t; t = t.alt) chain.push(t);
      const anchored = chain.filter((t) => t.fields.length);
      expect(anchored.length).toBeGreaterThanOrEqual(2);
      for (const t of anchored) expect(t.fields.every((f: any) => f.fit?.ok !== false)).toBe(true);
      expect(new Set(anchored.map((t) => t.fields.map((f: any) => f.unitType).join(','))).size).toBe(anchored.length);
      expect(chain.at(-1).fields).toHaveLength(0);
      expect(chain.length).toBeLessThanOrEqual(5);
    }
  });

  it('Laubengang-Eckabschnitt mit `flipped`: Galerie des zweiten Arms an der Außenseite, erster Arm unverändert', () => {
    const cl = [{ x: 0, y: 30 }, { x: 0, y: 0 }, { x: 30, y: 0 }];
    const plan = (flipped: boolean) =>
      planBlock({
        centerline: cl, width: 10.5, typologyId: 'LG5_corner', variantId: '8', units: ['Studio', '1-bed', '2-bed', '1-bed', 'Studio'] as never, numberOfFloors: 5,
        firstFloorHeight: 4, floorHeight: 3, floorFunctionIds: ['commercial', 'apartments', 'apartments', 'apartments', 'apartments'],
        startGable: false, endGable: false, blockIndex: 0, buildingId: 'b', cfg: CFG, flipped,
      }).teilung!;
    const inner = plan(false);
    const outer = plan(true);
    const cy = (g: { rect: { x: number; y: number }[] }) => g.rect.reduce((a, q) => a + q.y, 0) / g.rect.length;
    const cx = (g: { rect: { x: number; y: number }[] }) => g.rect.reduce((a, q) => a + q.x, 0) / g.rect.length;
    // erster Arm (x = 0, Hof bei x > 0): Galerie in beiden Fällen innen
    expect(cx(inner.galleries![0]!)).toBeGreaterThan(0);
    expect(cx(outer.galleries![0]!)).toBeGreaterThan(0);
    // zweiter Arm (y = 0, Hof bei y > 0): innen bzw. außen
    expect(cy(inner.galleries![1]!)).toBeGreaterThan(0);
    expect(cy(outer.galleries![1]!)).toBeLessThan(0);
    // Kern des zweiten Arms an seiner Galerie
    const coreY = (t: typeof inner) => t.cores.map((c) => c.rect.reduce((a, q) => a + q.y, 0) / c.rect.length).filter((y) => Math.abs(y) < 6);
    expect(coreY(outer).some((y) => y < 0)).toBe(true);
    expect(outer.fields.map((f) => f.unitType)).toEqual(inner.fields.map((f) => f.unitType));
  });

  it('Neuberechnen älterer Laubengang-Ecken (Teilung vor Revision 9 oder ohne Teilung): Galerie des zweiten Arms wie der Flügel', () => {
    // Prüfung 15.11.2026: vorher bekamen sie pauschal die Innenseite, die geraden Abschnitte des Flügels behielten ihre Seite
    const zone = {
      id: 'zone-lg-trapez2', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -45, y: -30 }, { x: 45, y: -30 }, { x: 35, y: 30 }, { x: -35, y: 30 }] },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' },
    } as never;
    const res = generateOnParcel({ generativeZone: zone, inputs: { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: true, pointHouseBuildings: false, oDepth: 10, laubengang: true } as never, seed: 1 });
    const b: any = res.plotraObjects.find((o: any) => o.type === 'building');
    const corners = (b.detailing.blocks as any[]).map((bl, i) => [bl, i] as const).filter(([bl]) => bl.centerline.length === 3);
    expect(corners.length).toBeGreaterThan(0);
    // mindestens eine Ecke mit der Galerie des zweiten Arms außen (Flügel mit Straßengalerie)
    expect(corners.some(([bl]) => bl.isFlipped === true)).toBe(true);
    for (const [bl, i] of corners) expect(lgCornerArmBOuter(b.detailing.blocks, i)).toBe(bl.isFlipped);
    // ältere Teilung mit falscher Seite bzw. ohne Teilung: das Neuberechnen stellt die Seite des Flügels her
    for (const mode of ['alt', 'ohne'] as const) {
      const old = JSON.parse(JSON.stringify(b));
      for (const [, i] of corners) {
        const bl = old.detailing.blocks[i];
        bl.isFlipped = !bl.isFlipped;
        if (mode === 'alt') bl.teilung.revision = 8;
        else delete bl.teilung;
      }
      const nb: any = regenerateBuilding({ building: old, options: {} }).plotraObjects[0];
      for (const [bl, i] of corners) expect(nb.detailing.blocks[i].isFlipped, `${mode} B${i}`).toBe(bl.isFlipped);
    }
  });

  it('Laubengang-Ecke: Eckwohnung am Giebel des ersten Arms, Galerie-Flächen in 3D an beiden Armen', () => {
    const cl = [{ x: 0, y: 30 }, { x: 0, y: 0 }, { x: 30, y: 0 }];
    const p = planBlock({
      centerline: cl, width: 10.5, typologyId: 'LG5_corner', variantId: '8', units: ['Studio', '1-bed', '2-bed', '1-bed', 'Studio'] as never, numberOfFloors: 5,
      firstFloorHeight: 4, floorHeight: 3, floorFunctionIds: ['commercial', 'apartments', 'apartments', 'apartments', 'apartments'],
      startGable: false, endGable: false, blockIndex: 0, buildingId: 'b', cfg: CFG,
    });
    const t = p.teilung!;
    expect(t.access).toBe('laubengang');
    expect(t.galleries).toHaveLength(2);
    expect(t.cores).toHaveLength(2);
    // Galerien an der Hofseite: Linksdrehung (Innenseite +x/+y vom Knick aus) – alle Galeriepunkte im Quadranten des Hofs
    for (const g of t.galleries!) for (const q of g.rect) expect(q.x).toBeGreaterThan(0 - 1e-6);
    // jeder Arm trägt mindestens eine Wohnung und einen Kern; je Wohngeschoss eine Galerie-Fläche über beide Arme
    const gal = p.meshDatas.filter((m) => m.properties.type === 'gallery');
    expect(gal.map((m) => m.properties.floorIndex)).toEqual([1, 2, 3, 4]);
    expect(gal[0]!.properties.grossInternalArea).toBeGreaterThan(1.5 * 30);
    for (const f of t.fields) expect(f.fit?.kind).toBe('gallery');
  });

  it('Regel LG-8: Abschnittszahl nach planbarer Teilung (43,8 m bei 11,5 m zwischen zwei Anschlüssen: drei statt zwei Abschnitte)', () => {
    expect(lgSectionPlannable(21.9, 11.5, false, false)).toBe(false);
    expect(lgSectionPlannable(14.6, 11.5, false, false)).toBe(true);
    // bei 10 m ist ein 14,6-m-Abschnitt zu kurz (2-Zi am Kern braucht dort mehr Fassade)
    expect(lgSectionPlannable(14.6, 10, false, false)).toBe(false);
    const segs = segmentRun([{ x: 0, y: 0 }, { x: 43.8, y: 0 }], false, 11.5, CFG, { start: false, end: false }, { laubengang: true })!;
    expect(segs).toHaveLength(3);
    for (const s of segs) expect(s.length).toBeCloseTo(14.6, 6);
    const ring = assembleBuilding({
      id: 'b', points: [{ x: 0, y: 0 }, { x: 43.8, y: 0 }], width: 11.5, firstFloorHeight: 4, floorHeight: 3, cfg: CFG,
      targetUnitDistribution: DEFAULT_UNIT_DISTRIBUTION, blocks: segBlocksToSpecs(segs, 5, (p) => p),
    });
    // jeder Abschnitt mit einem Kern und lauter planbaren Feldern (der Generator plant verankert, 3D zeigt dieselbe Teilung)
    for (const bl of (ring.building.detailing as { blocks?: any[] }).blocks ?? []) {
      expect(bl.teilung.cores).toHaveLength(1);
      expect(bl.teilung.fields.length).toBeGreaterThan(0);
      expect(bl.teilung.fields.every((f: any) => f.fit?.ok)).toBe(true);
    }
    // gleichmäßig planbar: keine Änderung (60 m → 2 × 30 m)
    expect(segmentRun([{ x: 0, y: 0 }, { x: 60, y: 0 }], false, 11.5, CFG, { start: false, end: false }, { laubengang: true })!.map((s) => s.length)).toEqual([30, 30]);
  });

  it('kurzer Riegel unter 17,5 m bei 9,5 m Tiefe: ein Abschnitt statt zweier Stummel', () => {
    const segs = segmentRun([{ x: 0, y: 0 }, { x: 17, y: 0 }], false, 9.5, CFG, { start: true, end: true }, { laubengang: true })!;
    expect(segs).toHaveLength(1);
    expect(segs[0]!.length).toBeCloseTo(17, 6);
    expect(isLaubengangId(segs[0]!.typologyId)).toBe(true);
  });

  it('Galerie in allen Flügeln auf derselben Seite (Regel LG-1): ab 11 m zur Straße, auch am Südflügel', () => {
    const { b, blocks } = ring(11.5);
    const lgBlocks = blocks.filter((bl) => bl.teilung?.access === 'laubengang');
    expect(lgBlocks.length).toBeGreaterThanOrEqual(4);
    for (const bl of lgBlocks) expect(courtSide(b, bl).some(Boolean)).toBe(false);
  });

  it('Blockrand 12 m: Laubengang bleibt Laubengang (kein Spänner-Wechsel); jede Laubengang-Teilung hat die Galerie ohne Felder als Rückfallebene', () => {
    const straight12 = ring(12).blocks.filter((bl) => bl.centerline.length === 2);
    expect(straight12.length).toBeGreaterThan(0);
    for (const bl of straight12) expect(bl.teilung?.access).toBe('laubengang');
    let red = 0;
    for (const depth of [10.5, 12]) {
      for (const bl of ring(depth).blocks.filter((x) => x.teilung?.access === 'laubengang')) {
        const chain = [bl.teilung];
        while (chain.at(-1).alt) chain.push(chain.at(-1).alt);
        const free = chain.filter((t: any) => !t.fields.length);
        // genau eine Stufe ist dieselbe Galerie ohne Kerne und Felder (freie Suche an der Galerieseite, Regel LG-6)
        expect(free).toHaveLength(1);
        expect(free[0].cores).toHaveLength(0);
        expect(free[0].access).toBe('laubengang');
        expect(free[0].galleries).toEqual(chain.find((t: any) => t.fields.length).galleries);
        const anchored = chain.filter((t: any) => t.fields.length);
        if (!bl.teilung.fields.length) {
          // keine Teilung mit lauter planbaren Feldern: die freie Suche zuerst, die verankerte (mit roter Ampel) danach
          red++;
          expect(anchored).toHaveLength(1);
          expect(anchored[0].fields.some((f: any) => f.fit && !f.fit.ok)).toBe(true);
        } else {
          // sonst die freie Suche zuletzt; eine Ersatzteilung mit Feldern hat eine andere Wohnungsfolge an derselben Galerie
          expect(chain.at(-1).fields).toHaveLength(0);
          for (const alt of anchored.slice(1)) expect(alt.fields.map((f: any) => f.unitType).join()).not.toBe(bl.teilung.fields.map((f: any) => f.unitType).join());
        }
      }
    }
    // bei 12 m trägt die Messung kein Feld mit dem Stück hinter dem Kern ohne Giebel: dort zuerst die freie Suche
    expect(red).toBeGreaterThan(0);
  });
});
