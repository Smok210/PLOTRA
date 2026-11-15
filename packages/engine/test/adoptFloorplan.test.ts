/**
 * Grundriss → 3D und Kennzahlen (adoptFloorplan, Prüfung 15.11.2026): plant der Grundriss-Dienst eine Ersatzteilung oder frei, zeigen
 * 3D und Kennzahlen danach die Wohnungen und Kerne des Grundrisses.
 */
import { describe, expect, it } from 'vitest';
import { adoptFloorplan, buildingTotals, computeStatistics, generateOnParcel } from '../src/index.js';
import { pushPrism, triangulate } from '../src/adoptFloorplan.js';

const zone = (polygon: { x: number; y: number }[]) =>
  ({ id: 'zone-adopt', type: 'zone', footprint: { type: 'polygon', polygon }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' } }) as never;

const riegel = () => {
  const res = generateOnParcel({
    generativeZone: zone([{ x: -26, y: -9 }, { x: 26, y: -9 }, { x: 26, y: 9 }, { x: -26, y: 9 }]),
    inputs: { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, slabDepth: 9.5, laubengang: true } as never,
    seed: 1,
  });
  return res.plotraObjects.find((o: any) => o.type === 'building') as any;
};

const polyArea = (p: { x: number; y: number }[]) => Math.abs(p.reduce((s, a, i) => { const c = p[(i + 1) % p.length]!; return s + a.x * c.y - c.x * a.y; }, 0)) / 2;

describe('adoptFloorplan', () => {
  it('Ohrenschneiden: L-förmige Wohnung ergibt Dreiecke mit der Polygonfläche, Prisma geschlossen', () => {
    const L = [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 4 }, { x: 3, y: 4 }, { x: 3, y: 9 }, { x: 0, y: 9 }];
    const tris = triangulate(L);
    expect(tris).toHaveLength(4);
    const a = tris.reduce((s, [i, j, k]) => s + polyArea([L[i]!, L[j]!, L[k]!]), 0);
    expect(a).toBeCloseTo(8 * 4 + 3 * 5, 9);
    const mesh = { positions: [] as number[], indices: [] as number[] };
    // im Uhrzeigersinn übergeben: wird gedreht
    pushPrism(mesh, [...L].reverse(), 4, 7);
    expect(mesh.positions).toHaveLength(2 * 6 * 3);
    // 4 Boden- + 4 Deckeldreiecke + 6 Seitenflächen × 2
    expect(mesh.indices).toHaveLength((8 + 12) * 3);
    // jede Kante kommt in genau zwei Dreiecken vor (geschlossene Hülle)
    const edges = new Map<string, number>();
    for (let t = 0; t < mesh.indices.length; t += 3) {
      const q = mesh.indices.slice(t, t + 3);
      for (let e = 0; e < 3; e++) {
        const [u, v] = [q[e]!, q[(e + 1) % 3]!];
        const k = u < v ? `${u}-${v}` : `${v}-${u}`;
        edges.set(k, (edges.get(k) ?? 0) + 1);
      }
    }
    expect([...edges.values()].every((c) => c === 2)).toBe(true);
  });

  it('übernimmt Wohnungen, Typen, NIA und Kerne des Grundrisses in 3D und Kennzahlen; die Teilung bleibt', () => {
    const b = riegel();
    expect(b).toBeTruthy();
    const bl = b.detailing.blocks[0];
    const fields = bl.teilung.fields as { rects: { x: number; y: number }[][]; unitType: string }[];
    expect(fields.length).toBeGreaterThan(1);
    const before = buildingTotals(b);
    const aptFloors = new Set(b.detailing.meshDatas.filter((m: any) => m.properties.blockIndex === 0 && m.properties.type === 'apartment').map((m: any) => m.properties.floorIndex));
    // Grundriss mit einer Wohnung weniger: die ersten beiden Felder als eine 3-Zi-Wohnung (Rechteck über beide)
    const pts = [...fields[0]!.rects.flat(), ...fields[1]!.rects.flat()];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const merged = [{ x: Math.min(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.max(...ys) }, { x: Math.min(...xs), y: Math.max(...ys) }];
    const units = [{ unitType: '3Zi', polygon: merged }, ...fields.slice(2).map((f) => ({ unitType: '1Zi', polygon: f.rects[0]! }))];
    // Kern als Punkte von Treppe und Podest (Volumen = Hülle 2,6 × 5,5 m)
    const core = [{ x: 0, y: 0 }, { x: 2.6, y: 0 }, { x: 2.6, y: 3 }, { x: 0, y: 3 }, { x: 0, y: 3 }, { x: 2.6, y: 3 }, { x: 2.6, y: 5.5 }, { x: 0, y: 5.5 }, { x: 1.3, y: 2 }];
    const res = adoptFloorplan({ building: b, blocks: [{ blockIndex: 0, key: 'v1', units, cores: [core] }] });
    expect(res.success).toBe(true);
    const nb: any = res.plotraObjects[0];
    expect(nb.detailing.blocks[0].floorplanKey).toBe('v1');
    // Teilung (Eingabe des Grundriss-Dienstes) unverändert
    expect(nb.detailing.blocks[0].teilung).toEqual(bl.teilung);
    const apts = nb.detailing.meshDatas.filter((m: any) => m.properties.blockIndex === 0 && m.properties.type === 'apartment');
    expect(apts).toHaveLength(units.length * aptFloors.size);
    for (const f of aptFloors) {
      const here = apts.filter((m: any) => m.properties.floorIndex === f);
      expect(here.map((m: any) => m.properties.unitTypeName)).toEqual(['2-bed', ...fields.slice(2).map(() => 'Studio')]);
      expect(here.map((m: any) => m.properties.unitIndex)).toEqual(units.map((_, i) => i));
      expect(here[0].properties.netInternalArea).toBeCloseTo(polyArea(merged), 2);
    }
    // NIA der Geschosse und des Blocks folgen den Wohnungen
    const niaUnits = units.reduce((s, u) => s + polyArea(u.polygon), 0) * aptFloors.size;
    const otherNia = b.detailing.meshDatas.filter((m: any) => m.properties.type === 'NIA' && !(m.properties.blockIndex === 0 && aptFloors.has(m.properties.floorIndex))).reduce((s: number, m: any) => s + m.properties.netInternalArea, 0);
    const after = buildingTotals(nb);
    expect(after.nia).toBeCloseTo(otherNia + niaUnits, 1);
    expect(after.gfa).toBeCloseTo(before.gfa, 6);
    // Wohnungszahl in den Kennzahlen: eine je Geschoss weniger
    const count = (o: any) => computeStatistics([o]).find((s) => s.name === 'NUMBER_OF_APTS')!.value;
    expect(count(nb)).toBe(count(b) - aptFloors.size);
    // Kerne der freien Suche ersetzen die Treppenraum-Volumen des Blocks
    const stairs = nb.detailing.meshDatas.filter((m: any) => m.properties.blockIndex === 0 && m.properties.type === 'staircase');
    expect(stairs).toHaveLength(1);
    expect(stairs[0].properties.footprintArea).toBeCloseTo(2.6 * 5.5, 6);
    // Wohnungstrennwände aus den Umrissen
    const walls = nb.detailing.lineDatas.filter((l: any) => l.properties.blockIndex === 0 && l.properties.type === 'unit-separating-wall');
    expect(walls).toHaveLength(1);
    expect(walls[0].polylines).toHaveLength(units.length * aptFloors.size);
  });

  it('NIA aus der Wohnfläche des Grundrisses (WoFlV), GIA aus dem Umriss; Bruttofläche des Blocks bleibt', () => {
    const b = riegel();
    const fields = b.detailing.blocks[0].teilung.fields as { rects: { x: number; y: number }[][] }[];
    const units = fields.map((f, i) => ({ unitType: i === 0 ? '2Zi' : '1Zi', polygon: f.rects[0]!, woflvM2: 30 + i }));
    const aptFloors = new Set(b.detailing.meshDatas.filter((m: any) => m.properties.blockIndex === 0 && m.properties.type === 'apartment').map((m: any) => m.properties.floorIndex));
    const res = adoptFloorplan({ building: b, blocks: [{ blockIndex: 0, key: 'w', units }] });
    const nb: any = res.plotraObjects[0];
    const apts = nb.detailing.meshDatas.filter((m: any) => m.properties.blockIndex === 0 && m.properties.type === 'apartment');
    for (const m of apts) {
      const u = units[m.properties.unitIndex]!;
      expect(m.properties.netInternalArea).toBeCloseTo(u.woflvM2, 6);
      expect(m.properties.grossInternalArea).toBeCloseTo(polyArea(u.polygon), 2);
    }
    const niaFloor = units.reduce((s, u) => s + u.woflvM2, 0);
    for (const f of aptFloors) {
      const nia = nb.detailing.meshDatas.find((m: any) => m.properties.blockIndex === 0 && m.properties.type === 'NIA' && m.properties.floorIndex === f);
      if (nia) expect(nia.properties.netInternalArea).toBeCloseTo(niaFloor, 1);
    }
    const vol = (o: any) => o.detailing.meshDatas.find((m: any) => m.properties.blockIndex === 0 && m.properties.type === 'block-volume')!.properties;
    expect(vol(nb).grossInternalArea).toBe(vol(b).grossInternalArea);
    expect(buildingTotals(nb).gfa).toBeCloseTo(buildingTotals(b).gfa, 6);
  });

  it('ohne Wohnungen oder bei einem Block ohne Wohngeschosse: Baukörper unverändert, Hinweis', () => {
    const b = riegel();
    const res = adoptFloorplan({ building: b, blocks: [{ blockIndex: 0, key: 'x', units: [] }, { blockIndex: 9, key: 'y', units: [{ unitType: '1Zi', polygon: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }] }] }] });
    expect(res.messages).toHaveLength(2);
    expect((res.plotraObjects[0] as any).detailing.meshDatas).toEqual(b.detailing.meshDatas);
  });
});
