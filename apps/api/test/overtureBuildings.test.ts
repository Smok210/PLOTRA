import { describe, expect, it } from 'vitest';
import Pbf from 'pbf';
import { mergePieces, overtureGapBuildings, overtureHeight, ringAreaM2, tileFeatures, tilesFor } from '../src/lib/overtureBuildings.js';
import type { ContextBuilding } from '../src/lib/contextBuilder.js';

type Pt = [number, number];
const Z = 14;
const EXT = 4096;
const lonToX = (lon: number) => ((lon + 180) / 360) * 2 ** Z;
const latToY = (lat: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** Z;
};

interface Feat { props: Record<string, string | number | boolean>; ring: Pt[] }

/** minimale MVT-Kodierung (ein Layer „building“, nur Polygone) – genug für den Lesepfad */
function encodeTile(x: number, y: number, feats: Feat[]): Uint8Array {
  const keys: string[] = [];
  const values: (string | number | boolean)[] = [];
  const idx = <T,>(arr: T[], v: T) => {
    let i = arr.indexOf(v);
    if (i < 0) i = arr.push(v) - 1;
    return i;
  };
  const zig = (n: number) => (n << 1) ^ (n >> 31);
  const pbf = new Pbf();
  pbf.writeMessage(3, (_: unknown, p: Pbf) => {
    p.writeVarintField(15, 2);
    p.writeStringField(1, 'building');
    for (const f of feats) {
      p.writeMessage(2, (_2: unknown, q: Pbf) => {
        const tags: number[] = [];
        for (const [k, v] of Object.entries(f.props)) tags.push(idx(keys, k), idx(values, v));
        q.writePackedVarint(2, tags);
        q.writeVarintField(3, 3);
        // Ring in Kachelkoordinaten, im Uhrzeigersinn auf dem Bildschirm (Außenring in MVT)
        const pts = f.ring.map(([lon, lat]) => [Math.round((lonToX(lon) - x) * EXT), Math.round((latToY(lat) - y) * EXT)] as Pt);
        const geom: number[] = [];
        let cx = 0, cy = 0;
        geom.push((1 & 7) | (1 << 3), zig(pts[0]![0] - cx), zig(pts[0]![1] - cy));
        cx = pts[0]![0]; cy = pts[0]![1];
        geom.push((2 & 7) | ((pts.length - 1) << 3));
        for (const [px, py] of pts.slice(1)) {
          geom.push(zig(px - cx), zig(py - cy));
          cx = px; cy = py;
        }
        geom.push(7 & 7 | (1 << 3));
        q.writePackedVarint(4, geom);
      }, null);
    }
    for (const k of keys) p.writeStringField(3, k);
    for (const v of values)
      p.writeMessage(4, (_3: unknown, q: Pbf) => {
        if (typeof v === 'string') q.writeStringField(1, v);
        else if (typeof v === 'boolean') q.writeBooleanField(7, v);
        else q.writeDoubleField(3, v);
      }, null);
  }, null);
  return pbf.finish();
}

/** Rechteck [lon, lat] mit Seitenlängen in Metern um (lon, lat), Bildschirm-Uhrzeigersinn (Norden oben: NW → NE → SE → SW) */
const box = (lon: number, lat: number, wM: number, hM: number): Pt[] => {
  const dx = wM / (111320 * Math.cos((lat * Math.PI) / 180)), dy = hM / 110540;
  return [[lon, lat + dy], [lon + dx, lat + dy], [lon + dx, lat], [lon, lat]];
};

// Grenzen des Projekts: rund 400 × 300 m in Dresden
const W = 13.7330, S = 51.0620, E = 13.7385, N = 51.0647;
const bounds = [W, S, E, N];

describe('Overture-Lückenfüller', () => {
  it('Höhe: Angabe, Geschosse, sonst Richtwert nach Fläche', () => {
    expect(overtureHeight({ height: 14.2 }, 200)).toBe(14.2);
    expect(overtureHeight({ num_floors: 4 }, 200)).toBe(12.5);
    expect(overtureHeight({}, 25)).toBe(3);
    expect(overtureHeight({}, 300)).toBe(9);
  });

  it('Kacheln der Grenzen (Zoom 14)', () => {
    expect(tilesFor(bounds).length).toBeGreaterThanOrEqual(1);
    expect(tilesFor(bounds).length).toBeLessThanOrEqual(4);
  });

  it('übernimmt nur Gebäude in Lücken: keine OSM-Geometrien, nichts Unterirdisches, nichts über vorhandenen Gebäuden', async () => {
    const [[tx, ty]] = tilesFor([13.734, 51.063, 13.734, 51.063]) as [[number, number]];
    const gap = box(13.7340, 51.0630, 20, 12);
    const covered = box(13.7360, 51.0630, 15, 10);
    const tile = encodeTile(tx, ty, [
      { props: { id: 'esri-1', '@geometry_source': 'Esri Community Maps', height: 11 }, ring: gap },
      { props: { id: 'osm-1', '@geometry_source': 'OpenStreetMap' }, ring: box(13.7350, 51.0635, 15, 10) },
      { props: { id: 'ml-1', '@geometry_source': 'Microsoft ML Buildings' }, ring: covered },
      { props: { id: 'tg-1', '@geometry_source': 'Esri Community Maps', is_underground: true }, ring: box(13.7345, 51.0625, 30, 20) }
    ]);
    // vorhandenes Umgebungsgebäude genau über „ml-1“ (ein ausgeblendetes zählt auch)
    const existing: ContextBuilding[] = [{ mapboxBuildingId: 1, parts: [{ footprints: [[covered.map(([x, y]) => [x, y])]], height: 9 }], heightDelta: 0, elevation: 0, hidden: true }];
    const out = await overtureGapBuildings(bounds, existing, async (x, y) => (x === tx && y === ty ? tile : null));
    expect(out).not.toBeNull();
    expect(out!.map((b) => b.overtureId)).toEqual(['esri-1']);
    const b = out![0]!;
    expect(b.source).toBe('overture');
    expect(b.overtureSource).toBe('Esri Community Maps');
    expect(b.parts[0]!.height).toBe(11);
    const area = ringAreaM2(b.parts[0]!.footprints[0]![0] as Pt[]);
    expect(area).toBeGreaterThan(200);
    expect(area).toBeLessThan(280);
  });

  it('Teilstücke an Kachelgrenzen werden zu einer Grundfläche vereinigt', () => {
    const a: Pt[][] = [[[0, 0], [2, 0], [2, 1], [0, 1]]];
    const b: Pt[][] = [[[1.5, 0], [4, 0], [4, 1], [1.5, 1]]];
    const m = mergePieces([a, b]);
    expect(m).toHaveLength(1);
    const xs = m[0]![0]!.map((p) => p[0]);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(4);
  });

  it('liest eine Kachel und gruppiert Gebäude über die ID', () => {
    const [[tx, ty]] = tilesFor([13.734, 51.063, 13.734, 51.063]) as [[number, number]];
    const t = encodeTile(tx, ty, [{ props: { id: 'x', '@geometry_source': 'Esri Community Maps' }, ring: box(13.734, 51.063, 10, 10) }]);
    const m = tileFeatures(t, tx, ty);
    expect([...m.keys()]).toEqual(['x']);
    const r = m.get('x')!.pieces[0]![0]!;
    expect(r[0]![0]).toBeCloseTo(13.734, 4);
    expect(r[0]![1]).toBeCloseTo(51.063 + 10 / 110540, 4);
  });

  it('Overture nicht erreichbar → null (später erneut versuchen)', async () => {
    const out = await overtureGapBuildings(bounds, [], async () => {
      throw new Error('offline');
    });
    expect(out).toBeNull();
  });
});
