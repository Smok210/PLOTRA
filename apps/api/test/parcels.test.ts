import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { StateCode } from '../src/lib/germanStates.js';
import { landUseText, PARCEL_PROVIDERS, parseGeosnFlurstuecke, alkisClassName, assignLandUse, hilucsName, parseNutzungFlurstueck, providerFor, providersFor, searchParcels, splitKennzeichen } from '../src/lib/parcels.js';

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

describe('parcels across Germany', () => {
  const fx = (name: string) => fs.readFileSync(path.join(__dirname, 'fixtures/parcels', name), 'utf8');
  // state → [sample response, centre of the sampled area (lon, lat), schema has land use / location]
  const cases: [StateCode, string, [number, number], { use?: boolean; location?: boolean; district?: boolean }][] = [
    ['BE', 'be.xml', [13.399, 52.517], { district: true }],
    ['BB', 'bb.xml', [13.059, 52.399], { location: true, district: true }],
    ['ST', 'st.xml', [11.636, 52.13], { use: true, location: true, district: true }],
    ['MV', 'mv.xml', [12.1395, 54.0895], { use: true, location: true, district: true }],
    ['NW', 'nw.xml', [6.958, 50.941], { use: true, location: true, district: true }],
    ['HE', 'he.xml', [8.682, 50.11], { location: true, district: true }],
    ['RP', 'rp.xml', [8.273, 49.999], { use: true, location: true, district: true }],
    ['SL', 'sl.xml', [6.996, 49.235], {}],
    ['BW', 'bw.xml', [9.182, 48.775], { district: true }],
    ['TH', 'th.xml', [11.03, 50.978], { use: true, location: true, district: true }],
    ['NI', 'ni.xml', [9.738, 52.374], {}],
    ['HB', 'hb.xml', [8.807, 53.076], { use: true, location: true, district: true }],
    ['HH', 'hh.xml', [9.993, 53.55], { use: true, location: true, district: true }],
    ['SH', 'sh.xml', [10.139, 54.323], {}]
  ];

  it.each(cases)('%s: parses the sample response into lon/lat parcels with number and area', (state, file, [lon, lat], has) => {
    const provider = PARCEL_PROVIDERS.find((p) => p.state === state)!;
    expect(provider).toBeDefined();
    const features = provider.parse!(fx(file));
    expect(features.length).toBeGreaterThanOrEqual(2);
    for (const f of features) {
      expect(f.id.startsWith(`${provider.id}:`)).toBe(true);
      const ring = f.geometry.coordinates[0][0];
      expect(ring.length).toBeGreaterThanOrEqual(4);
      expect(ring[0]).toEqual(ring[ring.length - 1]);
      expect(Math.abs(ring[0][0] - lon)).toBeLessThan(0.01);
      expect(Math.abs(ring[0][1] - lat)).toBeLessThan(0.01);
      expect(f.properties.number).toMatch(/^\d+(\/\d+)?$/);
      expect(f.properties.area).toBeGreaterThan(0);
      expect(f.properties.label).toContain(`Flurstück ${f.properties.number}`);
    }
    const some = (k: 'landUse' | 'location' | 'district') => features.some((f) => f.properties[k]);
    if (has.use) expect(some('landUse')).toBe(true);
    if (has.location) expect(some('location')).toBe(true);
    if (has.district) expect(some('district')).toBe(true);
  });

  it('has a provider for every state (Bavaria derived from the map image)', () => {
    const states = new Set(PARCEL_PROVIDERS.map((p) => p.state));
    expect([...states].sort()).toEqual(['BB', 'BE', 'BW', 'BY', 'HB', 'HE', 'HH', 'MV', 'NI', 'NW', 'RP', 'SH', 'SL', 'SN', 'ST', 'TH']);
    expect(providerFor([11.57, 48.13, 11.58, 48.14])?.id).toBe('de-by');
  });

  it('asks both states at a border and merges the answers', async () => {
    const bbox: [number, number, number, number] = [13.08, 52.415, 13.097, 52.426]; // Potsdam-Sacrow / Berlin-Kladow
    expect(providersFor(bbox).map((p) => p.state).sort()).toEqual(['BB', 'BE']);
    const r = await searchParcels(bbox, { fetchText: async (u) => (u.includes('berlin') ? fx('be.xml') : fx('bb.xml')) });
    expect(r.providers?.sort()).toEqual(['de-bb', 'de-be']);
    expect(r.features.some((f) => f.properties.provider === 'de-be')).toBe(true);
    expect(r.features.some((f) => f.properties.provider === 'de-bb')).toBe(true);
    expect(r.attribution).toMatch(/LGB.*·|·.*LGB/);
  });

  it('keeps the parcels of one state when the neighbour service fails', async () => {
    const bbox: [number, number, number, number] = [13.08, 52.415, 13.097, 52.4261];
    const r = await searchParcels(bbox, {
      fetchText: async (u) => {
        if (u.includes('berlin')) throw new Error('down');
        return fx('bb.xml');
      }
    });
    expect(r.providers).toEqual(['de-bb']);
    expect(r.features.length).toBeGreaterThan(0);
  });

  it('sends Thuringia its bbox in UTM 32', () => {
    const url = PARCEL_PROVIDERS.find((p) => p.id === 'de-th')!.url!([11.028, 50.976, 11.032, 50.98]);
    expect(url).toMatch(/BBOX=642\d{3}\.\d,5649\d{3}\.\d,642\d{3}\.\d,5649\d{3}\.\d,urn:ogc:def:crs:EPSG::25832/);
    expect(url).toContain('SRSNAME=urn:ogc:def:crs:EPSG::4258');
  });

  it('splits the Flurstückskennzeichen of INSPIRE parcels', () => {
    expect(splitKennzeichen('13224000401387______')).toEqual({ gemarkung: '2240', flur: '4', number: '1387' });
    expect(PARCEL_PROVIDERS.find((p) => p.id === 'de-mv')!.url!([12.138, 54.087, 12.142, 54.0895])).toMatch(/BBOX=3128\d\d\.\d,599\d{4}\.\d,3130\d\d\.\d,599\d{4}\.\d,urn:ogc:def:crs:EPSG::25833&SRSNAME=urn:ogc:def:crs:EPSG::25833/);
    expect(splitKennzeichen('101014002008190045__')).toEqual({ gemarkung: '1014', flur: '2', number: '819/45' });
    expect(splitKennzeichen('DE-xyz')).toEqual({});
  });

  it('joins the actual use sections to the parcel, largest first', () => {
    const sec = (kennz: string, use: string, d: number) =>
      `<wfs:member><NutzungFlurstueck><gml:Polygon><gml:exterior><gml:LinearRing><gml:posList>50 8 50 ${8 + d} ${50 + d} ${8 + d} ${50 + d} 8 50 8</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon><nutzart>${use}</nutzart><flstkennz>${kennz}</flstkennz></NutzungFlurstueck></wfs:member>`;
    const m = parseNutzungFlurstueck(sec('A', 'Wohnbaufläche', 0.0001) + sec('A', 'Straßenverkehr', 0.0003) + sec('B', 'Weg', 0.0001));
    expect(m.get('A')).toBe('Straßenverkehr, Wohnbaufläche');
    expect(m.get('B')).toBe('Weg');
  });

  it('names ALKIS classes and INSPIRE HILUCS codes in German', () => {
    expect(alkisClassName('AX_Strassenverkehr')).toBe('Straßenverkehr');
    expect(alkisClassName('AX_IndustrieUndGewerbeflaeche')).toBe('Industrie- und Gewerbefläche');
    expect(hilucsName('http://inspire.ec.europa.eu/codelist/HILUCSValue/4_1_1_RoadTransport')).toBe('Straßenverkehr');
    expect(hilucsName('http://inspire.ec.europa.eu/codelist/HILUCSValue/5_1_PermanentResidentialUse')).toBe('Wohnbaufläche');
    expect(hilucsName('http://inspire.ec.europa.eu/codelist/HILUCSValue/3_3_1_PublicAdministrationDefenceAndSocialSecurityServices')).toBe('Öffentliche Einrichtung');
    expect(hilucsName('http://inspire.ec.europa.eu/codelist/HILUCSValue/3_TertiaryProduction')).toBe('Handel und Dienstleistung');
  });

  it.each([
    ['BE', 'be-nutzung.xml'],
    ['BW', 'bw-nutzung.xml'],
    ['NI', 'ni-nutzung.xml'],
    ['SH', 'sh-nutzung.xml'],
    ['SL', 'sl-nutzung.xml']
  ])('%s: reads the land-use areas of the sample response', (state, file) => {
    const p = PARCEL_PROVIDERS.find((x) => x.state === state)!;
    const areas = p.useAreas!.parse(fx(file));
    expect(areas.length).toBeGreaterThanOrEqual(2);
    for (const a of areas) {
      expect(a.name).toMatch(/^[A-ZÄÖÜ]/);
      expect(a.polygons[0][0].length).toBeGreaterThanOrEqual(4);
    }
  });

  it('assigns the uses a parcel overlaps, largest share first', () => {
    const sq = (x0: number, y0: number, x1: number, y1: number) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]];
    const parcel = (polys: number[][][][]) => ({ type: 'Feature' as const, id: 't:1', geometry: { type: 'MultiPolygon' as const, coordinates: polys }, properties: { provider: 't', parcelId: '1', label: '1' } });
    const a = parcel([sq(0, 0, 10, 10)]);
    const b = parcel([sq(20, 0, 21, 10)]);
    assignLandUse([a, b], [
      { name: 'Wohnbaufläche', polygons: [sq(0, 0, 7, 10)] },
      { name: 'Straßenverkehr', polygons: [sq(7, 0, 30, 10)] }
    ]);
    expect(a.properties).toMatchObject({ landUse: 'Wohnbaufläche, Straßenverkehr' });
    expect(b.properties).toMatchObject({ landUse: 'Straßenverkehr' });
  });
});
