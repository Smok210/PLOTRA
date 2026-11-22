import { describe, expect, it } from 'vitest';
import { parseWfs, renderShapes, wfsBbox, wfsUrl, type WfsSpec } from '../src/lib/wfsLayer.js';

const merc = (lon: number, lat: number) => [(6378137 * lon * Math.PI) / 180, 6378137 * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))] as const;
const [cx, cy] = merc(13.74, 51.05);
const bbox = [cx - 300, cy - 300, cx + 300, cy + 300];

describe('wfsLayer: Vektordienste als Kartenebene', () => {
  it('liest GeoJSON (lon,lat) und zeichnet die Fläche ins Bild', () => {
    const spec: WfsSpec = { base: 'https://x', typeNames: 't', version: '2.0.0', crs: 'EPSG:4326', style: { fill: '#ff0000', line: '#000000' } };
    const json = JSON.stringify({ type: 'FeatureCollection', features: [{ geometry: { type: 'Polygon', coordinates: [[[13.739, 51.049], [13.741, 51.049], [13.741, 51.051], [13.739, 51.051], [13.739, 51.049]]] } }] });
    const shapes = parseWfs(spec, json);
    expect(shapes).toHaveLength(1);
    const png = renderShapes(shapes, spec.style, bbox, 256, 256);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.length).toBeGreaterThan(300);
  });

  it('liest GML 3 mit posList in lat,lon (WFS 2.0, EPSG:4326) samt Loch', () => {
    const spec: WfsSpec = { base: 'https://x', typeNames: 't', version: '2.0.0', crs: 'EPSG:4326', latLon: true, outputFormat: '', style: { fill: '#00ff00' } };
    const gml = `<wfs:FeatureCollection><wfs:member><x:a><x:geom><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList srsDimension="2">51.049 13.739 51.049 13.741 51.051 13.741 51.051 13.739 51.049 13.739</gml:posList></gml:LinearRing></gml:exterior><gml:interior><gml:LinearRing><gml:posList>51.0495 13.7395 51.0495 13.7405 51.0505 13.7405 51.0495 13.7395</gml:posList></gml:LinearRing></gml:interior></gml:Polygon></x:geom></x:a></wfs:member></wfs:FeatureCollection>`;
    const shapes = parseWfs(spec, gml);
    expect(shapes).toHaveLength(1);
    expect(shapes[0]!.polys[0]).toHaveLength(2); // außen + Loch
    const [x, y] = shapes[0]!.polys[0]![0]![0]!;
    const [ex, ey] = merc(13.739, 51.049);
    expect(Math.abs(x - ex)).toBeLessThan(0.01);
    expect(Math.abs(y - ey)).toBeLessThan(0.01);
  });

  it('rechnet UTM (EPSG:25833) zurück und baut die BBOX-Abfrage', () => {
    const spec: WfsSpec = { base: 'https://x/wfs?map=a', typeNames: 'ns:t', version: '1.1.0', crs: 'EPSG:25833', outputFormat: '', style: { line: '#000000' } };
    // Hin- und Rückweg: die BBOX in UTM, ihre Ecke als GML zurückgelesen, muss auf den Ausschnitt fallen
    const [e0, n0] = wfsBbox(spec, bbox).split(',').map(Number) as [number, number];
    const shapes = parseWfs(spec, `<gml:featureMember><a><gml:LineString><gml:posList>${e0} ${n0} ${e0 + 10} ${n0 + 10}</gml:posList></gml:LineString></a></gml:featureMember>`);
    const [x, y] = shapes[0]!.lines[0]![0]!;
    expect(Math.abs(x - (bbox[0]! - 12))).toBeLessThan(30); // 2 % Rand, UTM-Kästchen um den Ausschnitt
    expect(Math.abs(y - (bbox[1]! - 12))).toBeLessThan(30);
    const u = wfsUrl(spec, bbox);
    expect(u).toContain('map=a&service=WFS');
    expect(u).toContain('typeName=ns%3At');
    expect(wfsBbox(spec, bbox)).toMatch(/^4\d{5}\.\d+,56\d{5}\.\d+,.*urn:ogc:def:crs:EPSG::25833$/);
  });

  it('meldet Ausnahmen des Dienstes als Fehler', () => {
    const spec: WfsSpec = { base: 'https://x', typeNames: 't', version: '2.0.0', crs: 'EPSG:4326', style: {} };
    expect(() => parseWfs(spec, '<ows:ExceptionReport><ows:Exception/></ows:ExceptionReport>')).toThrow();
  });
});
