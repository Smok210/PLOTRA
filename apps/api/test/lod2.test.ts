import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { LOD2_PARTS_REV, parseLod2Building, buildingBlocks, buildingDate, fromUtm33, gmlFromZip, gridTiles, lod2Tiles, looksLikeCityGml, parseInspireBuilding, parseLod2Buildings, toUtm, toUtm33 } from '../src/lib/lod2.js';
import { lod2Attribution, lod2CitiesFor, lod2StatesFor } from '../src/lib/lod2Providers.js';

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
  it('keeps building parts without GroundSurface (tower spire) and stacked parts at their height (Garnisonkirche, 01.12.2026)', () => {
    const [x, y] = toUtm33(13.7595, 51.0745);
    const g = 135;
    const ground = (x0: number, y0: number, z: number, w = 6) => [[x0, y0, z], [x0 + w, y0, z], [x0 + w, y0 + w, z], [x0, y0 + w, z]];
    const wallSet = (x0: number, y0: number, z0: number, z1: number, w = 6) => [
      [[x0, y0, z0], [x0 + w, y0, z0], [x0 + w, y0, z1], [x0, y0, z1]],
      [[x0 + w, y0, z0], [x0 + w, y0 + w, z0], [x0 + w, y0 + w, z1], [x0 + w, y0, z1]],
      [[x0 + w, y0 + w, z0], [x0, y0 + w, z0], [x0, y0 + w, z1], [x0 + w, y0 + w, z1]],
      [[x0, y0 + w, z0], [x0, y0, z0], [x0, y0, z1], [x0, y0 + w, z1]],
    ];
    const surf = (kind: string, pts: number[][]) => `<bldg:boundedBy><bldg:${kind}><gml:Polygon>${ring(pts)}</gml:Polygon></bldg:${kind}></bldg:boundedBy>`;
    // Teil 1: Turmschaft am Boden (mit GroundSurface) 0–30 m; Teil 2: aufgesetztes Geschoss mit GroundSurface auf 30 m (bis 40 m);
    // Teil 3: Helm ohne GroundSurface 40–77 m
    const part1 = surf('GroundSurface', ground(x, y, g)) + wallSet(x, y, g, g + 30).map((w) => surf('WallSurface', w)).join('');
    const part2 = surf('GroundSurface', ground(x, y, g + 30)) + wallSet(x, y, g + 30, g + 40).map((w) => surf('WallSurface', w)).join('');
    const part3 = [[[x, y, g + 40], [x + 6, y, g + 40], [x + 3, y + 3, g + 77]], [[x + 6, y, g + 40], [x + 6, y + 6, g + 40], [x + 3, y + 3, g + 77]], [[x + 6, y + 6, g + 40], [x, y + 6, g + 40], [x + 3, y + 3, g + 77]], [[x, y + 6, g + 40], [x, y, g + 40], [x + 3, y + 3, g + 77]]].map((t) => surf('RoofSurface', t)).join('');
    const body = `<bldg:Building gml:id="KIRCHE"><bldg:function>31001_3041</bldg:function>
<bldg:consistsOfBuildingPart><bldg:BuildingPart gml:id="P1">${part1}</bldg:BuildingPart></bldg:consistsOfBuildingPart>
<bldg:consistsOfBuildingPart><bldg:BuildingPart gml:id="P2">${part2}</bldg:BuildingPart></bldg:consistsOfBuildingPart>
<bldg:consistsOfBuildingPart><bldg:BuildingPart gml:id="P3">${part3}</bldg:BuildingPart></bldg:consistsOfBuildingPart>
</bldg:Building>`;
    const b = parseLod2Building(body, 33)!;
    expect(b.partsRev).toBe(LOD2_PARTS_REV);
    expect(b.parts.length).toBe(3);
    const lowest = b.parts.map((p) => Math.min(...p.lod2.surfaces.flatMap((sf) => sf.ring.filter((_, i) => i % 3 === 2))));
    const highest = b.parts.map((p) => p.height);
    expect(lowest[0]).toBeCloseTo(0, 1);
    // aufgesetztes Geschoss bleibt auf 30 m statt auf den Boden zu rutschen
    expect(lowest[1]).toBeCloseTo(30, 1);
    expect(highest[1]).toBeCloseTo(40, 1);
    // Helm ohne GroundSurface: übernommen, von 40 bis 77 m, Grundriss aus der untersten Kante
    expect(lowest[2]).toBeCloseTo(40, 1);
    expect(highest[2]).toBeCloseTo(77, 1);
    expect(b.parts[2].footprints[0][0].length).toBe(5);
  });

  it('UTM 33 round trip and tile names (2 km, even km)', () => {
    const [x, y] = toUtm33(13.7358, 51.0638);
    expect(x).toBeCloseTo(411415, -1);
    const [lon, lat] = fromUtm33(x, y);
    expect(lon).toBeCloseTo(13.7358, 7);
    expect(lat).toBeCloseTo(51.0638, 7);
    expect(lod2Tiles([13.733, 51.062, 13.738, 51.065])).toEqual(['410_5656']);
    expect(lod2StatesFor([13.73, 51.06, 13.74, 51.07]).map((p) => p.state)).toEqual(['SN']);
    expect(lod2StatesFor([9.9, 53.5, 10.0, 53.6]).map((p) => p.state)).toContain('HH');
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

  it('grids: 1/2 km, odd-easting origin (Baden-Württemberg)', () => {
    // Stuttgart centre → BW tile 513_5402 (odd E), München → BY 690_5334, Köln → NW 356_5645
    expect(gridTiles([9.179, 48.775, 9.181, 48.777], 32, 2, [1, 0])).toEqual([[513, 5402]]);
    expect(gridTiles([11.574, 48.136, 11.576, 48.138], 32, 2)).toEqual([[690, 5334]]);
    expect(gridTiles([6.957, 50.94, 6.959, 50.942], 32, 1)).toEqual([[356, 5645]]);
  });

  it('state lookup per bounds, both states near a border', () => {
    const states = (b: number[]) => lod2StatesFor(b).map((p) => p.state).sort();
    expect(states([11.57, 48.13, 11.58, 48.14])).toEqual(['BY']);
    expect(states([13.40, 52.51, 13.41, 52.52])).toEqual(['BE']);
    // Berlin/Brandenburg border at Teltow
    expect(states([13.27, 52.395, 13.29, 52.405])).toEqual(['BB', 'BE']);
    expect(states([2.35, 48.85, 2.36, 48.86])).toEqual([]);
  });

  it('files without per-building envelopes, ground from the lowest ground surface, parts with own surfaces', () => {
    const [x, y] = toUtm(9.735, 52.375, 32);
    const g = 55;
    const sq = (z: number) => [[x, y, z], [x + 10, y, z], [x + 10, y + 8, z], [x, y + 8, z]];
    const gml = `<core:CityModel><gml:boundedBy><gml:Envelope><gml:lowerCorner>0 0 0</gml:lowerCorner><gml:upperCorner>9e6 9e6 999</gml:upperCorner></gml:Envelope></gml:boundedBy>
<core:cityObjectMember><bldg:Building gml:id="DENI1"><bldg:function>31001_1000</bldg:function>
<bldg:consistsOfBuildingPart><bldg:BuildingPart gml:id="P1"><bldg:roofType>1000</bldg:roofType>
<bldg:boundedBy><bldg:GroundSurface><gml:Polygon>${ring(sq(g))}</gml:Polygon></bldg:GroundSurface></bldg:boundedBy>
<bldg:boundedBy><bldg:RoofSurface><gml:Polygon>${ring(sq(g + 12))}</gml:Polygon></bldg:RoofSurface></bldg:boundedBy>
<bldg:lod2Solid><gml:Solid><gml:exterior><gml:CompositeSurface><gml:surfaceMember xlink:href="#poly1"/></gml:CompositeSurface></gml:exterior></gml:Solid></bldg:lod2Solid>
</bldg:BuildingPart></bldg:consistsOfBuildingPart></bldg:Building></core:cityObjectMember></core:CityModel>`;
    const bs = parseLod2Buildings(gml, [9.73, 52.37, 9.74, 52.38], 32);
    expect(bs.map((b) => b.gmlId)).toEqual(['DENI1']);
    expect(bs[0]!.parts).toHaveLength(1);
    expect(bs[0]!.parts[0]!.height).toBeCloseTo(12, 2);
    expect(bs[0]!.parts[0]!.lod2.roofType).toBe('1000');
    expect(parseLod2Buildings(gml, [9.0, 52.0, 9.01, 52.01], 32)).toHaveLength(0);
  });

  it('Bayern: ground height from HoeheGrund', () => {
    const [x, y] = toUtm(11.575, 48.137, 32);
    const b = building('BY1', x, y).replace(/<gen:doubleAttribute name="BodenHoehe"><gen:value>113<\/gen:value><\/gen:doubleAttribute>/, '<gen:stringAttribute name="HoeheGrund"><gen:value>110</gen:value></gen:stringAttribute>');
    const bs = parseLod2Buildings(`<CityModel>${b}</CityModel>`, [11.57, 48.13, 11.58, 48.14], 32);
    // roof top 113 + 9 = 122 over ground 110
    expect(bs[0]!.parts[0]!.height).toBeCloseTo(12, 2);
  });

  it('Dresden city model: ground from H_DGM, municipality key, city source and licence note', () => {
    const [x, y] = toUtm33(13.738, 51.05);
    const b = building('DESNALK0test', x, y).replace(
      /<gen:doubleAttribute name="BodenHoehe"><gen:value>113<\/gen:value><\/gen:doubleAttribute>/,
      '<gen:stringAttribute name="Gemeindeschluessel"><gen:value>14612000</gen:value></gen:stringAttribute><gen:stringAttribute name="H_DGM"><gen:value>111.5</gen:value></gen:stringAttribute>',
    );
    const [bd] = parseLod2Buildings(`<CityModel>${b}</CityModel>`, [13.73, 51.04, 13.75, 51.06], 33);
    expect(bd!.ags).toBe('14612000');
    // roof top 113 + 9 = 122 over ground 111.5
    expect(bd!.parts[0]!.height).toBeCloseTo(10.5, 2);
    const dresden = [13.735, 51.048, 13.74, 51.051];
    expect(lod2CitiesFor(dresden, lod2StatesFor(dresden)).map((c) => c.city)).toEqual(['DD']);
    const leipzig = [12.37, 51.33, 12.38, 51.34];
    expect(lod2CitiesFor(leipzig, lod2StatesFor(leipzig))).toEqual([]);
    expect(lod2Attribution([{ source: 'lod2', state: 'SN', city: 'DD' }, { source: 'lod2', state: 'SN' }])).toEqual([
      '3D-Stadtmodell LoD2 © Landeshauptstadt Dresden, Amt für Geodaten und Kataster, dl-de/by-2-0',
      '3D-Stadtmodell LoD2 © GeoSN, dl-de/by-2-0',
    ]);
  });

  it('newest building date from creationDate, Grundrissaktualitaet and LetzteAenderung', () => {
    expect(buildingDate('<core:creationDate>2024-05-24</core:creationDate><gen:stringAttribute name="Grundrissaktualitaet"><gen:value>2025-07-25</gen:value></gen:stringAttribute>')).toBe('2025-07-25');
    expect(buildingDate('<gen:stringAttribute name="LetzteAenderung"> <gen:value>2024-06-12</gen:value></gen:stringAttribute>')).toBe('2024-06-12');
    expect(buildingDate('<bldg:measuredHeight>3</bldg:measuredHeight>')).toBeUndefined();
  });

  it('cuts buildings out of arbitrary chunks', async () => {
    const [x, y] = toUtm33(13.7358, 51.0638);
    const text = `<core:CityModel>${building('A', x, y)}${building('B', x + 20, y)}</core:CityModel>`;
    async function* chunks() {
      for (let i = 0; i < text.length; i += 37) yield text.slice(i, i + 37);
    }
    const ids: string[] = [];
    for await (const b of buildingBlocks(chunks())) ids.push(b.match(/gml:id="([^"]+)"/)![1]!);
    expect(ids).toEqual(['A', 'B']);
  });

  it('recognises maintenance pages as no CityGML', () => {
    expect(looksLikeCityGml('<?xml version="1.0"?><core:CityModel>')).toBe(true);
    expect(looksLikeCityGml('<!DOCTYPE html><html><body>Dienst nicht verfügbar')).toBe(false);
    expect(looksLikeCityGml('<html>Massendownload-Datei ist veraltet')).toBe(false);
  });

  it('INSPIRE BU-core3d (lat lon h): walls by normal, ground as footprint, heights above ground', () => {
    const lat = 50.11, lon = 8.68, dLat = 8 / 110540, dLon = 10 / (111320 * Math.cos((lat * Math.PI) / 180));
    const pl = (pts: number[][]) => `<gml:surfaceMember><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList>${[...pts, pts[0]!].flat().join(' ')}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon></gml:surfaceMember>`;
    const z0 = 100;
    const ground = [[lat, lon, z0], [lat + dLat, lon, z0], [lat + dLat, lon + dLon, z0], [lat, lon + dLon, z0]];
    const roof = ground.map(([a, b]) => [a!, b!, z0 + 15]);
    const wall = [[lat, lon, z0], [lat, lon + dLon, z0], [lat, lon + dLon, z0 + 15], [lat, lon, z0 + 15]];
    const body = `<bu-core3d:Building gml:id="Building_DEHE1"><bu-base:currentUse xlink:href="http://inspire.ec.europa.eu/codelist/CurrentUseValue/residential"/><bu-core3d:geometry3DLoD2><gml:MultiSurface>${pl(ground)}${pl(roof)}${pl(wall)}</gml:MultiSurface></bu-core3d:geometry3DLoD2></bu-core3d:Building>`;
    const b = parseInspireBuilding(body)!;
    expect(b.gmlId).toBe('Building_DEHE1');
    expect(b.function).toBe('residential');
    expect(b.parts[0]!.height).toBeCloseTo(15, 2);
    expect(b.parts[0]!.footprints).toHaveLength(1);
    expect(b.parts[0]!.lod2.surfaces.map((s) => s.t).sort()).toEqual(['r', 'w']);
    // lon first in the output rings
    expect(b.parts[0]!.lod2.surfaces[0]!.ring[0]).toBeCloseTo(lon, 5);
    expect(parseLod2Buildings(`<wfs:FeatureCollection><wfs:member>${body}</wfs:member></wfs:FeatureCollection>`, [8.67, 50.1, 8.69, 50.12], 32)).toHaveLength(1);
  });
});
