/**
 * Händische Wohnungsteilung (Nutzer 03.12.2026): Teilen, Zusammenlegen, Typ setzen – und Wohnungsvolumen aus der Teilung, auch nach
 * der Neuberechnung des Baukörpers.
 */
import { describe, expect, it } from 'vitest';
import {
  applyTeilungVolumes,
  fieldArea,
  fieldOutline,
  generateOnParcel,
  mergeTeilungFields,
  moveTeilungBoundaries,
  regenerateBuilding,
  setTeilungFieldType,
  sharedEdgeLength,
  splitTeilungField,
  unitTypeForArea,
  type Teilung,
} from '../src/index.js';

const R = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const xsOf = (t: Teilung, id: string) => t.fields.find((f) => f.id === id)!.rects.map((r) => [Math.min(...r.map((p) => p.x)), Math.max(...r.map((p) => p.x))]);

// Zeile längs x: f0 0–8, f1 8–14 (L aus zwei Kacheln um den Kern 12–14 / 6–10), Tiefe 10 m
const teilung = (): Teilung => ({
  schema: 'plotra-teilung/1',
  revision: 1,
  cores: [{ id: 'c0', rect: R(14, 0, 17, 10), kind: 'stair' }],
  fields: [
    { id: 'f0', coreId: 'c0', unitType: '2-bed', rects: [R(0, 0, 8, 10)], nominalAreaM2: 76, fit: { ok: true, kind: 'dual', widthM: 8, depthM: 10, range: [7, 9] } },
    { id: 'f1', coreId: 'c0', unitType: '1-bed', rects: [R(8, 0, 14, 6), R(8, 6, 12, 10)], nominalAreaM2: 60 },
  ],
  typologyId: 't',
  variantId: '1',
});

describe('Teilen, Zusammenlegen, Typ', () => {
  it('teilt ein Feld quer zur Abschnittsrichtung in zwei Wohnungen mit Fassade; Typen nach Fläche, Vorgabe markiert', () => {
    const r = splitTeilungField(teilung(), 'f0', { x: 1, y: 0 });
    expect('error' in r).toBe(false);
    if ('error' in r) return;
    expect(r.fields).toEqual(['f0', 'f0.2']);
    expect(xsOf(r.teilung, 'f0')).toEqual([[0, 4]]);
    expect(xsOf(r.teilung, 'f0.2')).toEqual([[4, 8]]);
    // 40 m² brutto × 0,8 = 32 m² → Studio
    expect(r.teilung.fields.find((f) => f.id === 'f0')!.unitType).toBe('Studio');
    expect(r.teilung.fields.map((f) => f.id)).toEqual(['f0', 'f0.2', 'f1']);
    expect(r.teilung.user).toEqual({ source: 'plan-edit', fields: ['f0', 'f0.2'] });
    expect(r.teilung.fields[0]!.fit).toBeUndefined();
  });

  it('teilt auch ein L-Feld: Kacheln werden an der Schnittlinie getrennt', () => {
    const r = splitTeilungField(teilung(), 'f1', { x: 1, y: 0 }, { minWidth: 1, legs: false });
    if ('error' in r) throw new Error(r.error);
    expect(xsOf(r.teilung, 'f1')).toEqual([[8, 11], [8, 11]]);
    expect(xsOf(r.teilung, 'f1.2')).toEqual([[11, 14], [11, 12]]);
    expect(fieldArea(r.teilung.fields.find((f) => f.id === 'f1')!) + fieldArea(r.teilung.fields.find((f) => f.id === 'f1.2')!)).toBeCloseTo(52, 6);
  });

  it('L-Feld: ein Schnitt, der einem Teil nur einen 1 m schmalen Hals ließe, rückt an die Kachelkante (Nutzer 11.12.2026)', () => {
    // Schnitt bei 11 m: f1.2 wäre 11–14 unten plus 11–12 oben (Hals 1 m) – der Generator plant das nicht; die Kante bei 12 m trennt sauber
    const r = splitTeilungField(teilung(), 'f1', { x: 1, y: 0 }, { minWidth: 1 });
    if ('error' in r) throw new Error(r.error);
    expect(xsOf(r.teilung, 'f1')).toEqual([[8, 12], [8, 12]]);
    expect(xsOf(r.teilung, 'f1.2')).toEqual([[12, 14]]);
  });

  it('zu schmale Teile werden abgelehnt', () => {
    expect(splitTeilungField(teilung(), 'f1', { x: 1, y: 0 }, { ratio: 0.2 })).toEqual({ error: 'too-small' });
    expect(splitTeilungField(teilung(), 'nix', { x: 1, y: 0 })).toEqual({ error: 'not-found' });
  });

  it('legt benachbarte Wohnungen zusammen; nicht benachbarte nicht', () => {
    const t = teilung();
    expect(sharedEdgeLength(t.fields[0]!, t.fields[1]!)).toBeCloseTo(10, 6);
    const r = mergeTeilungFields(t, 'f0', 'f1');
    if ('error' in r) throw new Error(r.error);
    expect(r.teilung.fields.map((f) => f.id)).toEqual(['f0']);
    expect(fieldArea(r.teilung.fields[0]!)).toBeCloseTo(132, 6);
    expect(r.teilung.fields[0]!.unitType).toBe('4-bed');
    const outline = fieldOutline(r.teilung.fields[0]!)!;
    expect(outline.length).toBe(6);
    const far = { ...t, fields: [t.fields[0]!, { ...t.fields[1]!, id: 'f2', rects: [R(20, 0, 26, 10)] }] };
    expect(mergeTeilungFields(far, 'f0', 'f2')).toEqual({ error: 'not-adjacent' });
  });

  it('Typ setzen', () => {
    const r = setTeilungFieldType(teilung(), 'f1', '3-bed');
    if ('error' in r) throw new Error(r.error);
    expect(r.teilung.fields[1]!.unitType).toBe('3-bed');
    expect(r.teilung.fields[1]!.nominalAreaM2).toBe(88);
    expect(r.teilung.user?.fields).toEqual(['f1']);
  });

  it('Typ nach Wohnfläche', () => {
    expect(unitTypeForArea(30)).toBe('Studio');
    expect(unitTypeForArea(60)).toBe('1-bed');
    expect(unitTypeForArea(75)).toBe('2-bed');
    // Überschneidung 2-/3-Zi (80–84 m²): nächste Nenngröße
    expect(unitTypeForArea(83)).toBe('3-bed');
    expect(unitTypeForArea(140)).toBe('4-bed');
  });
});

describe('Wohnungsvolumen aus der händischen Teilung', () => {
  it('unveränderte Teilung: dieselben Wohnungsvolumen wie die der Engine (bis an die Außenkante)', () => {
    const b = riegel();
    for (let bi = 0; bi < b.detailing.blocks.length; bi++) {
      if (!b.detailing.blocks[bi].teilung?.fields?.length) continue;
      const pick = (bb: any) => new Map(apts(bb, bi).map((m: any) => [`${m.properties.floorIndex}|${m.properties.unitIndex}`, m]));
      const before = pick(b);
      const now = applyTeilungVolumes(structuredClone(b), bi) as any;
      const after = pick(now);
      expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
      let sa = 0, sb = 0;
      for (const [k, m] of after as Map<string, any>) {
        const o = (before as Map<string, any>).get(k);
        expect(m.properties.unitTypeName).toBe(o.properties.unitTypeName);
        // Umriss gleich (bis an die Außenkante); Flächen über den Faktor des Abschnitts – je Wohnung ±10 % (die Engine zieht Wände je Wohnung ab), in Summe gleich
        const bbox = (mm: any) => { const p = mm.mesh.positions; const xs = p.filter((_: number, i: number) => i % 3 === 0), ys = p.filter((_: number, i: number) => i % 3 === 1); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map((v) => Math.round(v * 100) / 100); };
        expect(bbox(m)).toEqual(bbox(o));
        expect(m.properties.netInternalArea).toBeGreaterThan(o.properties.netInternalArea * 0.9);
        expect(m.properties.netInternalArea).toBeLessThan(o.properties.netInternalArea * 1.1);
        sa += m.properties.netInternalArea;
        sb += o.properties.netInternalArea;
      }
      expect(sa).toBeCloseTo(sb, 0);
    }
  });

  const zone = { id: 'zone-ht', type: 'zone', footprint: { type: 'polygon', polygon: R(-26, -9, 26, 9) }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' } };
  const riegel = () => {
    const res = generateOnParcel({
      generativeZone: zone as never,
      inputs: { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 4 } as never,
      seed: 1,
    });
    return res.plotraObjects.find((o: { type: string }) => o.type === 'building') as any;
  };
  const apts = (b: any, bi: number) => b.detailing.meshDatas.filter((m: any) => m.properties.blockIndex === bi && m.properties.type === 'apartment');

  it('geteiltes Feld: je Wohngeschoss eine Wohnung mehr – sofort und nach der Neuberechnung (Neuladen)', () => {
    const b = riegel();
    const bi = b.detailing.blocks.findIndex((bl: any) => bl.teilung?.fields.length >= 2);
    const t0: Teilung = b.detailing.blocks[bi].teilung;
    const before = apts(b, bi);
    const floors = new Set(before.map((m: any) => m.properties.floorIndex)).size;
    expect(floors).toBeGreaterThan(0);
    // längste Kachel quer zur Abschnittsrichtung teilen
    const cl = b.detailing.blocks[bi].centerline;
    const dir = { x: cl[1].x - cl[0].x, y: cl[1].y - cl[0].y };
    const big = [...t0.fields].sort((x, y) => fieldArea(y) - fieldArea(x))[0]!;
    const r = splitTeilungField(t0, big.id, dir, { minWidth: 1 });
    if ('error' in r) throw new Error(r.error);
    const edited = structuredClone(b);
    edited.detailing.blocks[bi].teilung = r.teilung;
    const now = applyTeilungVolumes(edited, bi) as any;
    expect(apts(now, bi).length).toBe(floors * r.teilung.fields.length);
    expect(now.detailing.blocks[bi].floorplanKey).toBeUndefined();
    // Volumen eines Geschosses: dieselbe Bruttofläche wie vor dem Teilen (bis an die Außenkante, nicht nur die Felder)
    const floorGia = (bb: any) => { const l = apts(bb, bi); const f = l[0].properties.floorIndex; return l.filter((m: any) => m.properties.floorIndex === f).reduce((s: number, m: any) => s + m.properties.grossInternalArea, 0); };
    expect(floorGia(now)).toBeCloseTo(floorGia(b), 1);
    // Neuberechnung ohne Geometrieänderung (Neuladen: hydrateMeshes) – die Volumen folgen weiter der Teilung
    const res = regenerateBuilding({ building: edited, options: { changedParameter: 'detailing' } } as never);
    const nb = res.plotraObjects[0] as any;
    expect(nb.detailing.blocks[bi].teilung).toEqual(r.teilung);
    expect(apts(nb, bi).length).toBe(floors * r.teilung.fields.length);
    expect(new Set(apts(nb, bi).map((m: any) => m.properties.unitTypeName))).toEqual(new Set(r.teilung.fields.map((f) => f.unitType)));
  });

  it('verschobene Grenze: Volumen folgen der neuen Kante', () => {
    const b = riegel();
    const bi = b.detailing.blocks.findIndex((bl: any) => bl.teilung?.fields.length >= 2);
    const t0: Teilung = b.detailing.blocks[bi].teilung;
    const xs = (f: Teilung['fields'][number]) => f.rects.flat().map((p) => p.x);
    const ys = (f: Teilung['fields'][number]) => f.rects.flat().map((p) => p.y);
    const pair = t0.fields.flatMap((fa) => t0.fields.filter((fb) => fb !== fa && Math.abs(Math.max(...xs(fa)) - Math.min(...xs(fb))) < 1e-6).map((fb) => [fa, fb] as const))[0]!;
    const [fa, fb] = pair;
    const shared = Math.max(...xs(fa));
    const y0 = Math.max(Math.min(...ys(fa)), Math.min(...ys(fb))), y1 = Math.min(Math.max(...ys(fa)), Math.max(...ys(fb)));
    const moved = moveTeilungBoundaries(t0, [{ a: { x: shared, y: y0 }, b: { x: shared, y: y1 }, offset: -1 }]);
    expect(moved.moved.length).toBe(2);
    const edited = structuredClone(b);
    edited.detailing.blocks[bi].teilung = moved.teilung;
    const nb = applyTeilungVolumes(edited, bi) as any;
    const ia = moved.teilung.fields.findIndex((f) => f.id === fa.id);
    const m = apts(nb, bi).find((x: any) => x.properties.unitIndex === ia);
    const mx = Math.max(...m.mesh.positions.filter((_: number, i: number) => i % 3 === 0));
    expect(mx).toBeCloseTo(shared + 1, 3);
  });
});
