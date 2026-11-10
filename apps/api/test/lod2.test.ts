import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { fromUtm33, gmlFromZip, inSaxony, lod2Tiles, parseLod2Buildings, toUtm33 } from '../src/lib/lod2.js';

const ring = (pts: number[][]) => `<gml:exterior><gml:LinearRing><gml:posList>${[...pts, pts[0]].flat().join(' ')}</gml:posList></gml:LinearRing></gml:exterior>`;

function building(id: string, x: number, y: number) {
  const g = 113;
  const base = [
    [x, y, g],
    [x + 10, y, g],
    [x + 10, y + 8, g],
    [x, y + 8, g],
  ];
  const roof1 = [
    [x, y, g + 6],
    [x + 10, y, g + 6],
    [x + 10, y + 4, g + 9],
    [x, y + 4, g + 9],
  ];
  const wall = [
    [x, y, g],
    [x + 10, y, g],
    [x + 10, y, g + 6],
    [x, y, g + 6],
  ];
  return `<bldg:Building gml:id="${id}"><gml:boundedBy><gml:Envelope><gml:lowerCorner>${x} ${y} ${g}</gml:lowerCorner><gml:upperCorner>${x + 10} ${y + 8} ${g + 9}</gml:upperCorner></gml:Envelope></gml:boundedBy>
<gen:doubleAttribute name="BodenHoehe"><gen:value>${g}</gen:value></gen:doubleAttribute><bldg:function>31001_1000</bldg:function><bldg:roofType>3100</bldg:roofType>
<bldg:boundedBy><bldg:GroundSurface><bldg:lod2MultiSurface><gml:Polygon>${ring(base)}</gml:Polygon></bldg:lod2MultiSurface></bldg:GroundSurface></bldg:boundedBy>
<bldg:boundedBy><bldg:WallSurface><gml:Polygon>${ring(wall)}</gml:Polygon></bldg:WallSurface></bldg:boundedBy>
<bldg:boundedBy><bldg:RoofSurface><gml:Polygon>${ring(roof1)}</gml:Polygon></bldg:RoofSurface></bldg:boundedBy>
</bldg:Building>`;
}

describe('LoD2 (GeoSN CityGML)', () => {
  it('UTM 33 round trip and tile names (2 km, even km)', () => {
    const [x, y] = toUtm33(13.7358, 51.0638);
    expect(x).toBeCloseTo(411415, -1);
    const [lon, lat] = fromUtm33(x, y);
    expect(lon).toBeCloseTo(13.7358, 7);
    expect(lat).toBeCloseTo(51.0638, 7);
    expect(lod2Tiles([13.733, 51.062, 13.738, 51.065])).toEqual(['410_5656']);
    expect(inSaxony([13.73, 51.06, 13.74, 51.07])).toBe(true);
    expect(inSaxony([9.9, 53.5, 10.0, 53.6])).toBe(false);
  });

  it('reads buildings inside the bounds with ground, wall and roof surfaces (z above ground)', () => {
    const [x, y] = toUtm33(13.7358, 51.0638);
    const gml = `<core:CityModel>${building('IN', x, y)}${building('OUT', x + 900, y)}</core:CityModel>`;
    const bs = parseLod2Buildings(gml, [13.733, 51.062, 13.738, 51.065]);
    expect(bs.map((b) => b.gmlId)).toEqual(['IN']);
    const p = bs[0].parts[0];
    expect(p.height).toBeCloseTo(9, 2);
    expect(p.lod2.roofType).toBe('3100');
    expect(p.lod2.surfaces.map((s) => s.t).sort()).toEqual(['r', 'w']);
    const roofZ = p.lod2.surfaces.find((s) => s.t === 'r')!.ring.filter((_, i) => i % 3 === 2);
    expect(Math.max(...roofZ)).toBeCloseTo(9, 2);
    expect(p.footprints[0][0].length).toBe(5);
    expect(bs[0].mapboxBuildingId).toBeGreaterThan(1e12);
  });

  it('extracts the .gml entry of a zip archive', () => {
    const content = Buffer.from('<core:CityModel/>');
    const data = zlib.deflateRawSync(content);
    const name = Buffer.from('a.gml');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0, 42);
    const cdStart = local.length + name.length + data.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(central.length + name.length, 12);
    eocd.writeUInt32LE(cdStart, 16);
    const zip = Buffer.concat([local, name, data, central, name, eocd]);
    expect(gmlFromZip(zip)).toBe('<core:CityModel/>');
  });
});
