import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { landUseText, parseGeosnFlurstuecke, providerFor, searchParcels } from '../src/lib/parcels.js';

const gml = fs.readFileSync(path.join(__dirname, 'fixtures/geosn_flurstuecke.xml'), 'utf8');

describe('GeoSN ALKIS parcels', () => {
  it('converts GML 3.2 (EPSG:4258, lat/lon) into GeoJSON MultiPolygons with lon/lat order', () => {
    const f = parseGeosnFlurstuecke(gml);
    expect(f).toHaveLength(3);
    for (const p of f) {
      expect(p.id).toMatch(/^de-sn:DESNALK/);
      expect(p.geometry.type).toBe('MultiPolygon');
      const [lon, lat] = p.geometry.coordinates[0][0][0];
      expect(lon).toBeGreaterThan(13.7);
      expect(lon).toBeLessThan(13.8);
      expect(lat).toBeGreaterThan(51);
      expect(lat).toBeLessThan(51.1);
      const ring = p.geometry.coordinates[0][0];
      expect(ring[0]).toEqual(ring[ring.length - 1]);
      expect(p.properties.parcelId).toMatch(/^14\d{4}/);
      expect(p.properties.label).toMatch(/Flurstück \d+/);
      expect(p.properties.area).toBeGreaterThan(0);
    }
    expect(f[0].properties).toMatchObject({ district: 'Altstadt I', number: '3256/3', area: 1155, landUse: 'Wohnbaufläche' });
    // interior rings are kept
    expect(f.some((p) => p.geometry.coordinates[0].length > 1)).toBe(true);
  });

  it('drops area numbers from the land-use text', () => {
    expect(landUseText('Wohnbaufläche;0.00|Industrie- und Gewerbefläche / Industrie und Gewerbe;96012')).toBe('Industrie- und Gewerbefläche / Industrie und Gewerbe');
    expect(landUseText('Straßenverkehr;42|Wohnbaufläche;1113')).toBe('Wohnbaufläche, Straßenverkehr');
    expect(landUseText('Wohnbaufläche;1155')).toBe('Wohnbaufläche');
  });

  it('chooses the provider by coverage', () => {
    expect(providerFor([13.73, 51.04, 13.74, 51.05])?.id).toBe('de-sn');
    expect(providerFor([18.05, 59.32, 18.08, 59.34])).toBeNull();
  });

  it('builds the WFS request with lat/lon bbox order and caches the result', async () => {
    const urls: string[] = [];
    const fetchText = async (u: string) => {
      urls.push(u);
      return gml;
    };
    const bbox: [number, number, number, number] = [13.734, 51.048, 13.742, 51.051];
    const a = await searchParcels(bbox, { fetchText });
    const b = await searchParcels(bbox, { fetchText });
    expect(a.features).toHaveLength(3);
    expect(b.features).toHaveLength(3);
    expect(a.attribution).toMatch(/GeoSN/);
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('TYPENAMES=ave:Flurstueck');
    expect(urls[0]).toContain('BBOX=51.048,13.734,51.051,13.742,urn:ogc:def:crs:EPSG::4258');
  });
});
