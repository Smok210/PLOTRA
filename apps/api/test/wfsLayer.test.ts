import { describe, expect, it } from 'vitest';
import { parseWfs, renderShapes, utmWarp, wfsBbox, wfsUrl, type WfsSpec } from '../src/lib/wfsLayer.js';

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

  it('ArcGIS-Ebene: Abfrage als GeoJSON im Ausschnitt statt WFS', () => {
    const spec: WfsSpec = { base: 'https://x/FeatureServer/0', typeNames: '', version: '2.0.0', crs: 'EPSG:4326', arcgis: true, style: {} };
    const u = new URL(wfsUrl(spec, bbox));
    expect(u.pathname).toBe('/FeatureServer/0/query');
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ where: '1=1', geometryType: 'esriGeometryEnvelope', inSR: '3857', outSR: '4326', f: 'geojson' });
    const [x0] = u.searchParams.get('geometry')!.split(',').map(Number);
    expect(x0).toBeCloseTo(bbox[0]! - 12, 3);
  });

  it('UTM-Kartenbild: die Ecken des Ausschnitts landen auf den Ecken des Zielbilds', () => {
    // Saarland, 3 km: Quelle ist das UTM-Rechteck um den gedrehten Ausschnitt
    const [sx, sy] = merc(7.0, 49.3);
    const box = [sx - 1500, sy - 1500, sx + 1500, sy + 1500];
    const w = utmWarp(32, box, 1000, 1000);
    expect(w.utm[2] - w.utm[0]).toBeGreaterThan(1950); // Meter am Boden: 3000 m Mercator ≈ 1956 m bei 49,3°
    expect(w.utm[2] - w.utm[0]).toBeLessThan(2100);
    const [a, b, c, d, e, f] = w.m;
    const to = (x: number, y: number) => [a * x + c * y + e, b * x + d * y + f];
    // Mitte des Quellbilds = Mitte des Ausschnitts
    const mid = to(w.sw / 2, w.sh / 2);
    expect(Math.abs(mid[0]! - 500)).toBeLessThan(1);
    expect(Math.abs(mid[1]! - 500)).toBeLessThan(1);
    // westlich des Mittelmeridians ist das Bild gegen den Uhrzeigersinn gedreht: b ≠ 0, aber klein
    expect(Math.abs(b)).toBeGreaterThan(0.005);
    expect(Math.abs(b)).toBeLessThan(0.05);
  });

  it('meldet Ausnahmen des Dienstes als Fehler', () => {
    const spec: WfsSpec = { base: 'https://x', typeNames: 't', version: '2.0.0', crs: 'EPSG:4326', style: {} };
    expect(() => parseWfs(spec, '<ows:ExceptionReport><ows:Exception/></ows:ExceptionReport>')).toThrow();
  });
});
