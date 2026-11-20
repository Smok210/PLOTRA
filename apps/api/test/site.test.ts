/**
 * Standortanalyse (Dok. 56 §4) und Bodenrichtwert-Auflösung (§1): Leser der Dienstantworten, Einordnung der OSM-Ziele,
 * Zeitreihe, planungsrechtlicher Hinweis, maßstabsgerechte Bildgröße. Antworten sind echten Abrufen vom 18.11.2026
 * nachgebildet – nie Live-Dienste im Testlauf.
 */
import { describe, expect, it } from 'vitest';
import { layerImageSize } from '../src/lib/layerImages.js';
import { parseEsriXml, parseFeatureInfo, parsePlain, wmsPartsOf } from '../src/lib/site/featureInfo.js';
import { changePerYear, landValueFromBe, landValueFromNw, landValueFromSn, landValuesAt } from '../src/lib/site/landValue.js';
import { analyseAccessibility, classifyPoi } from '../src/lib/site/poi.js';
import { planningHint, readableDetails, surroundingBuildings } from '../src/lib/site/planning.js';
import { bplanProbes, bplansAt, bplanSourcesAt } from '../src/lib/site/bplanSources.js';
import { parseGml, parseJson } from '../src/lib/site/featureInfo.js';
import { parseZensusInfo } from '../src/lib/site/zensus.js';
import { setDatasetYear } from '../src/lib/datasetYears.js';
import type { SiteDeps } from '../src/lib/site/types.js';

const SN_PLAIN = `GetFeatureInfo results:

Layer 'brw_bauland_2026'
  Feature 1330224:
    BODENRICHTWERT_TEXT = '150'
    ENTWICKLUNGSZUSTAND_TEXT = 'Baureifes Land'
    ERGAENZENDENUTZUNG_TEXT = ''
    BODENRICHTWERTNUMMER = '61261260'
    GA_POST_NAME = 'Gutachterausschuss für Grundstückswerte in der Landeshauptstadt Dresden'
    NUTZUNG_TEXT = 'gewerbliche Baufläche'
    STICHTAG_TXT = '01.01.2026'
    UMRECHNUNGSTABELLEN = 'www.landesvermessung.sachsen.de/fp/htdocs/doc.do?doc=x.pdf'
    VERFAHRENSZUSTAND_TEXT = ''
    BRZ_TEXT = 'beitragsfrei'
    WRGESCHOSSFLAECHENZAHL_TEXT = ''
`;

describe('GetFeatureInfo-Antworten lesen', () => {
  it('MapServer text/plain (BORIS Sachsen)', () => {
    const f = parsePlain(SN_PLAIN)!;
    expect(f).toHaveLength(1);
    expect(f[0]!.layer).toBe('brw_bauland_2026');
    expect(f[0]!.properties.BODENRICHTWERT_TEXT).toBe('150');
    expect(parsePlain('GetFeatureInfo results:\n\n  Search returned no results.')).toEqual([]);
    expect(parsePlain('<ServiceExceptionReport/>')).toBeNull();
  });

  it('ArcGIS text/xml (BORIS-NRW) und Geoportal-Sachsen-Hinweis „keine Sachinformationen“', () => {
    const xml = '<?xml version="1.0"?><FeatureInfoResponse xmlns="http://www.esri.com/wms"><FIELDS BRW="1940" STAG="2026-01-01" NUTA="MI" GFZ="2,1" ENTW="B" BEIT="1" GABE="Der Gutachterausschuss &amp; Co"/></FeatureInfoResponse>';
    const f = parseEsriXml(xml)!;
    expect(f[0]!.properties.GABE).toBe('Der Gutachterausschuss & Co');
    expect(parseFeatureInfo('An dieser Stelle konnten leider keine Sachinformationen gefunden werden!')).toEqual([]);
    expect(parseFeatureInfo('<html>Fehler</html>')).toBeNull();
  });

  it('Dienst und Layer aus der GetMap-Vorlage des Katalogs', () => {
    expect(wmsPartsOf('https://x.de/wms?service=WMS&request=GetMap&version=1.1.1&layers=a,b&bbox={bbox-epsg-3857}')).toEqual({ base: 'https://x.de/wms', layers: ['a', 'b'], version: '1.1.1' });
    expect(wmsPartsOf('https://x.de/MapServer/export?layers=show:0&f=image')).toBeNull();
  });
});

describe('Bodenrichtwerte', () => {
  it('Sachsen, Berlin, NRW in ein Format', () => {
    const sn = landValueFromSn(parsePlain(SN_PLAIN)![0]!, 2026)!;
    expect(sn).toMatchObject({ value: 150, year: 2026, stand: '01.01.2026', use: 'gewerbliche Baufläche', development: 'Baureifes Land', contribution: 'beitragsfrei', zone: '61261260' });
    expect(sn.link).toBe('https://www.landesvermessung.sachsen.de/fp/htdocs/doc.do?doc=x.pdf');
    const be = landValueFromBe({ layer: 'brw2026', properties: { 'Bodenrichtwert (in EURO/m²)': '7500.0', 'Art der Nutzung': 'M1 - Kerngebiet', Stichtag: '01.01.2026', 'Wertrelevante Geschossfläche': '4.5' } }, 2026)!;
    expect(be).toMatchObject({ value: 7500, use: 'M1 - Kerngebiet', wgfz: '4.5' });
    const nw = landValueFromNw(parseEsriXml('<FeatureInfoResponse><FIELDS BRW="1940" STAG="2026-01-01" NUTA="MI" GFZ="2,1" ENTW="B" BEIT="1"/></FeatureInfoResponse>')![0]!)!;
    expect(nw).toMatchObject({ value: 1940, year: 2026, stand: '01.01.2026', use: 'MI – gemischte Baufläche', wgfz: '2,1', development: 'Baureifes Land', contribution: 'beitragsfrei' });
  });

  it('Zeitreihe: Jahre ohne Beschluss fehlen, jährliche Änderung über die ganze Reihe', async () => {
    expect(changePerYear([{ year: 2019, value: 130 }, { year: 2026, value: 150 }])).toBeCloseTo(0.021, 3);
    expect(changePerYear([{ year: 2026, value: 150 }])).toBeUndefined();
    setDatasetYear('sn-brw', 2026);
    // Dresden beschließt alle zwei Jahre: in den übrigen Jahren liefert der Dienst „no results“
    const values: Record<number, string> = { 2019: '130', 2021: '140', 2022: '150', 2024: '150', 2026: '150' };
    const deps: SiteDeps = {
      timeoutMs: 1000,
      fetch: async (url) => {
        const y = Number(/boris_(\d{4})/.exec(url)![1]);
        const v = values[y];
        const text = v ? SN_PLAIN.replace(/2026/g, String(y)).replace("'150'", `'${v}'`) : 'GetFeatureInfo results:\n\n  Search returned no results.';
        return { ok: true, status: 200, text: async () => text };
      },
    };
    const lv = await landValuesAt(deps, [13.7357, 51.0637]);
    expect(lv.series.map((s) => s.year)).toEqual([2019, 2021, 2022, 2024, 2026]);
    expect(lv.current).toMatchObject({ value: 150, year: 2026 });
    expect(lv.changePa).toBeCloseTo(0.021, 3);
  });

  it('außerhalb von Sachsen, Berlin und NRW: kein Dienst', async () => {
    const deps: SiteDeps = { timeoutMs: 1000, fetch: async () => Promise.reject(new Error('kein Abruf erwartet')) };
    expect(await landValuesAt(deps, [11.576, 48.137])).toMatchObject({ unavailable: true, series: [] });
  });
});

describe('Zensus 2022', () => {
  it('Antwortzeilen: Felder, dann Werte; Dezimalkomma; Anteile in Prozent', () => {
    const text = [
      '@Bevölkerungszahl_100mEinwohner;OBJECTID_1;55;1469368;',
      '@Durchschnittliche_Nettokaltmiete_100mdurchschnMieteQM;DurchschnMieteQM_ZW_MWKS;OBJECTID_1;6,36;Null;1469368;',
      '@Durschnittsalter_100mDurchschnittsAlter;DurchschnittsAlter_ZW_MWKS;OBJECTID_1;29,3;Null;1469368;',
      '@AnteilUnter18_100mAnteilUnter18;AnteilUnter18_ZW_VZKS;OBJECTID_1;20;Null;1469368;',
      '@Leerstandsquote_100mLeerstQuote;LeerstQuote_ZW_VZKS;OBJECTID_1;10,9;Null;1469368;',
      '@Eigentuemerquote_100mEigentuemerquote;Eigentuemerquote_ZW_VZKS;OBJECTID_1;8,5;Null;1469368;',
      'No features found',
    ].join('\n');
    expect(parseZensusInfo(text)).toEqual({ population: 55, rentPerSqm: 6.36, meanAge: 29.3, shareUnder18: 0.2, vacancy: 0.109, ownerShare: 0.085 });
    expect(parseZensusInfo('No features found\nNo features found')).toEqual({});
  });
});

describe('Erreichbarkeit (OSM)', () => {
  it('Schularten aus isced:level bzw. Namen; Berufsschulen zählen nicht', () => {
    expect(classifyPoi({ amenity: 'school', name: '48. Grundschule' })).toBe('primary_school');
    expect(classifyPoi({ amenity: 'school', name: 'Gymnasium Dresden-Cotta' })).toBe('secondary_school');
    expect(classifyPoi({ amenity: 'school', 'isced:level': '2;3', name: 'Schulcampus' })).toBe('secondary_school');
    expect(classifyPoi({ amenity: 'school', name: 'Berufliches Gymnasium' })).toBeNull();
    expect(classifyPoi({ amenity: 'school', name: 'Sprachschule' })).toBeNull();
    expect(classifyPoi({ railway: 'tram_stop' })).toBe('tram');
    expect(classifyPoi({ railway: 'station', station: 'subway' })).toBe('rail');
  });

  it('Luftlinie, Zählung, doppelte Haltestellen, Park als Fläche mit Abstand zum Rand', () => {
    const at: [number, number] = [13.7357, 51.0637];
    const dLat = (m: number) => m / 111_195;
    const els = [
      { type: 'node' as const, id: 1, lat: at[1] + dLat(300), lon: at[0], tags: { amenity: 'kindergarten', name: 'Kita A' } },
      { type: 'node' as const, id: 2, lat: at[1] + dLat(800), lon: at[0], tags: { amenity: 'kindergarten', name: 'Kita B' } },
      // Haltestelle je Richtung doppelt erfasst
      { type: 'node' as const, id: 3, lat: at[1] + dLat(100), lon: at[0], tags: { highway: 'bus_stop', name: 'Antonstraße' } },
      { type: 'node' as const, id: 4, lat: at[1] + dLat(120), lon: at[0], tags: { highway: 'bus_stop', name: 'Antonstraße' } },
      // Park 100 × 100 m, Südkante 200 m nördlich
      {
        type: 'way' as const,
        id: 5,
        tags: { leisure: 'park', name: 'Palaisgarten' },
        geometry: [
          { lat: at[1] + dLat(200), lon: at[0] - 0.0007 },
          { lat: at[1] + dLat(200), lon: at[0] + 0.0007 },
          { lat: at[1] + dLat(300), lon: at[0] + 0.0007 },
          { lat: at[1] + dLat(300), lon: at[0] - 0.0007 },
          { lat: at[1] + dLat(200), lon: at[0] - 0.0007 },
        ],
      },
    ];
    const a = analyseAccessibility(at, els);
    const kita = a.topics.find((x) => x.category === 'kita')!;
    expect(kita.nearest?.name).toBe('Kita A');
    expect(kita.nearest?.distance).toBeCloseTo(300, -1);
    expect([kita.within500, kita.within1000]).toEqual([1, 2]);
    expect(a.topics.find((x) => x.category === 'bus')!.within500).toBe(1);
    const park = a.topics.find((x) => x.category === 'park')!.nearest!;
    expect(park.distance).toBeCloseTo(200, -1);
    expect(park.areaHa).toBeGreaterThan(0.9);
    expect(a.greenShare300).toBeGreaterThan(0);
  });
});

describe('Planungsrecht: nur ein Hinweis', () => {
  const hit = (sublayer: string, label: string) => ({ layerId: 'be-bplan', layerName: 'Bebauungspläne Berlin', group: 'planning' as const, label, details: [], sublayer });
  it('festgesetzter B-Plan → § 30; sonst nach Bebauung der Umgebung', () => {
    expect(planningHint([hit('b_bp_fs', 'I-200')], false, 3).paragraph).toBe('30');
    expect(planningHint([hit('a_bp_iv', 'I-201')], false, 12)).toMatchObject({ paragraph: '34' });
    expect(planningHint([hit('a_bp_iv', 'I-201')], false, 12).reason).toContain('§ 33');
    expect(planningHint([], true, 1).paragraph).toBe('35');
    expect(planningHint([], true, 5).paragraph).toBe('unknown');
    // ohne Gebäudedaten (Projekt gerade angelegt) keine Aussage – nicht „Außenbereich“
    expect(planningHint([], true, null)).toMatchObject({ paragraph: 'unknown', noBuildingData: true });
  });
  it('Gebäude der Umgebung: Abstand zum Grundstücksrand, ohne Daten null', () => {
    // Grundstück 200 m × 40 m (Ost–West) um den Bezugspunkt; ein Haus 30 m östlich des Rands (130 m vom Schwerpunkt), eins 300 m entfernt
    const at: [number, number] = [13.7, 51.06];
    const mx = 1 / (111_195 * Math.cos((51.06 * Math.PI) / 180)), my = 1 / 111_195;
    const box = (x: number, y: number, w: number, h: number): [number, number][] => [[at[0] + (x - w) * mx, at[1] + (y - h) * my], [at[0] + (x + w) * mx, at[1] + (y - h) * my], [at[0] + (x + w) * mx, at[1] + (y + h) * my], [at[0] + (x - w) * mx, at[1] + (y + h) * my]];
    const house = (x: number, y: number) => ({ parts: [{ footprints: [[box(x, y, 5, 5)]] }] });
    const context = [house(130, 0), house(400, 0)];
    expect(surroundingBuildings(at, context, { plot: box(0, 0, 100, 20) })).toBe(1);
    expect(surroundingBuildings(at, context)).toBe(0); // ohne Ring: 100 m um den Bezugspunkt
    expect(surroundingBuildings(at, [])).toBeNull();
  });
  it('Bebauungsplan-Dienste: Stand aus den Attributen, Teilfläche, vollständiger Stadtdienst vor dem Landesdienst', async () => {
    const at: [number, number] = [13.7358, 51.0638];
    expect(bplanSourcesAt(at).map((s) => s.id)).toEqual(['dd-bplan', 'dd-vbplan', 'sn-rapis-bplan']);
    expect(bplanSourcesAt([11.57, 48.14])).toEqual([]); // München: kein angebundener Dienst
    const plot: [number, number][] = [[13.735, 51.0635], [13.7366, 51.0635], [13.7366, 51.0641], [13.735, 51.0641]];
    expect(bplanProbes(at, plot)).toHaveLength(5);
    const fc = (props: Record<string, string>[]) => JSON.stringify({ type: 'FeatureCollection', features: props.map((properties) => ({ type: 'Feature', properties })) });
    let n = 0;
    const deps = {
      timeoutMs: 1000,
      fetch: async (url: string) => {
        const text = url.includes('NodeId=489')
          ? // erste Abfrage = Schwerpunkt: Plan im Verfahren; an den Randstellen zusätzlich ein Plan in Kraft
            fc(n++ === 0 ? [{ name1: 'Neustadt Nr. 47', verf_nr: '3093', plan_stand: 'Öffentliche Auslegung' }] : [{ name1: 'Neustadt Nr. 39', verf_nr: '357 B', plan_stand: 'In Kraft getreten', ab_dat: '11.06.2020 00:00:00', verfahrensartdetail: '§ 30 Abs. 1 BauGB' }])
          : url.includes('NodeId=759')
            ? fc([])
            : '<FeatureInfoResponse><FIELDS NAME="BPlan RAPIS" STATUS="rechtskräftig"/></FeatureInfoResponse>';
        return { ok: true, status: 200, text: async () => text };
      },
    };
    const r = await bplansAt(deps, at, plot);
    expect(r.coverage).toBe('complete');
    expect(r.hits.map((h) => [h.layerId, h.label, h.status, h.share])).toEqual([
      ['dd-bplan', 'Neustadt Nr. 47 (3093)', 'in-progress', 'site'],
      ['dd-bplan', 'Neustadt Nr. 39 (357 B)', 'in-force', 'part'],
    ]);
    expect(r.hits[1]!.details).toContainEqual({ key: 'in Kraft seit', value: '11.06.2020' });
    // Auslegung ist kein festgesetzter Plan; der Plan in Kraft erfasst nur einen Teil → Einordnung nach der Umgebung, beides genannt
    const hint = planningHint(r.hits, false, 19, r.coverage);
    expect(hint.paragraph).toBe('34');
    expect(hint.reason).toContain('§ 33');
    expect(hint.reason).toContain('Teil des Grundstücks');
    expect(planningHint([{ ...r.hits[1]!, share: 'site' }], false, 19, 'complete').paragraph).toBe('30');
    // Teilabdeckung: kein Treffer ist keine Aussage
    expect(planningHint([], false, 19, 'partial').reason).toContain('nicht vollständig');
  });
  it('Antwortformate: leere FeatureCollection ohne features (deegree), GML-FeatureCollection (Thüringen)', () => {
    expect(parseJson('{ "type": "FeatureCollection" }')).toEqual([]);
    const gml = '<wfs:FeatureCollection xmlns:kommunal="k"><gml:featureMember><kommunal:komm_bp><kommunal:Name>Wohnquartier Nord</kommunal:Name><kommunal:Rechtsstand_Beschreibung>Inkraftgetreten</kommunal:Rechtsstand_Beschreibung><kommunal:geom><gml:Polygon><gml:posList>1 2 3 4</gml:posList></gml:Polygon></kommunal:geom></kommunal:komm_bp></gml:featureMember></wfs:FeatureCollection>';
    expect(parseGml(gml)).toEqual([{ layer: '', properties: { Name: 'Wohnquartier Nord', Rechtsstand_Beschreibung: 'Inkraftgetreten' } }]);
    expect(parseGml('<wfs:FeatureCollection></wfs:FeatureCollection>')).toEqual([]);
  });
  it('lesbare Eigenschaften ohne technische Felder', () => {
    expect(readableDetails({ OBJECTID: '1', Shape: 'Polygon', planname: 'I-200', url: 'https://x', festsetzung: 'WA' }).map((d) => d.key)).toEqual(['planname', 'festsetzung']);
  });
});

describe('Kartenbild maßstabsgerecht (Dok. 56 §1)', () => {
  it('beschriftete Ebene: 1,5 px je Geländemeter statt 4096 px; ohne Angabe unverändert', () => {
    // Staging-Projekt Dresden: 567 × 567 m Gelände (Mercator-Breite / cos(51°))
    const bbox = [1528779.56, 6632305.49, 1529346.03, 6632871.96];
    const s = layerImageSize({ pxPerMeter: 1.5 }, bbox, 4096, 4096);
    expect(s.width).toBeGreaterThan(500);
    expect(s.width).toBeLessThan(560);
    expect(s.width).toBe(s.height);
    expect(layerImageSize({}, bbox, 4096, 4096)).toEqual({ width: 4096, height: 4096 });
    // großes Gelände: nie über die angefragte Größe
    expect(layerImageSize({ pxPerMeter: 2 }, [0, 0, 4000, 2000], 4096, 2048)).toEqual({ width: 4096, height: 2048 });
  });
});

describe('alte 4096-px-Bilder beschrifteter Ebenen (Dok. 56 §1)', () => {
  it('werden einmalig maßstabsgerecht ersetzt, andere Ebenen bleiben', async () => {
    const { default: fs } = await import('node:fs');
    const { default: os } = await import('node:os');
    const { default: path } = await import('node:path');
    const { createContext, closeContext } = await import('../src/app.js');
    const { placeholderPng } = await import('../src/lib/png.js');
    const { repairLayerImages } = await import('../src/lib/layerPreload.js');
    const { pngSize } = await import('../src/lib/layerImages.js');
    const filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-repair-'));
    const ctx = createContext({ dbPath: ':memory:', filesDir, cookieSecure: false, offlineLayers: false, anthropicApiKey: null }, { seed: true });
    const realFetch = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (url: string) => {
      urls.push(String(url));
      const w = Number(/width=(\d+)/i.exec(String(url))?.[1] ?? 256);
      const body = placeholderPng(w, w, [120, 0, 0], 255);
      return new Response(new Uint8Array(body), { status: 200, headers: { 'content-type': 'image/png' } });
    }) as typeof fetch;
    try {
      const project = ctx.db.prepare('SELECT id FROM projects LIMIT 1').get() as { id: string };
      const user = ctx.db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string };
      const bbox = [1528779.56, 6632305.49, 1529346.03, 6632871.96];
      const add = (id: string, layer: string) => {
        const rel = `project-layers/${project.id}/${id}.png`;
        fs.mkdirSync(path.join(filesDir, path.dirname(rel)), { recursive: true });
        fs.writeFileSync(path.join(filesDir, rel), placeholderPng(4096, 4096, [255, 255, 255], 0));
        const now = new Date().toISOString();
        ctx.db
          .prepare(`INSERT INTO project_layers (id, project_id, layer_id, mode, bbox, width, height, is_visible, opacity, sort_order, image_path, imported_at, created_by, created_at, updated_at) VALUES (?, ?, ?, 'static', ?, 4096, 4096, 1, 0.7, 0, ?, ?, ?, ?, ?)`)
          .run(id, project.id, layer, JSON.stringify(bbox), rel, now, user.id, now, now);
      };
      add('a1', 'sn-brw');
      add('a2', 'germany-road-noise-lden');
      expect(await repairLayerImages(ctx, project.id)).toBe(1);
      const brw = ctx.db.prepare('SELECT image_path, is_visible, opacity FROM project_layers WHERE id = ?').get('a1') as { image_path: string; is_visible: number; opacity: number };
      expect(pngSize(fs.readFileSync(path.join(filesDir, brw.image_path)))!.width).toBeLessThan(600);
      expect([brw.is_visible, brw.opacity]).toEqual([1, 0.7]);
      expect(urls.some((u) => u.includes('boris_2026'))).toBe(true);
      // Lärm (ohne pxPerMeter) unverändert; zweiter Aufruf tut nichts
      expect((ctx.db.prepare('SELECT image_path FROM project_layers WHERE id = ?').get('a2') as { image_path: string }).image_path).toContain('a2.png');
      expect(await repairLayerImages(ctx, project.id)).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
      closeContext(ctx);
      fs.rmSync(filesDir, { recursive: true, force: true });
    }
  });
});

describe('eigene OSM-Datei (Dok. 56 §7)', () => {
  it('Import der osmium-GeoJSON-Folge, Abfrage im Umkreis, gleiche Auswertung wie Overpass', async () => {
    const { default: fs } = await import('node:fs');
    const { default: os } = await import('node:os');
    const { default: path } = await import('node:path');
    const { Readable } = await import('node:stream');
    const { importGeojsonSeq, osmElementsAround, closeOsmDb } = await import('../src/lib/site/osmDb.js');
    const at: [number, number] = [13.7357, 51.0637];
    const dLat = (m: number) => m / 111_195;
    const RS = '\u001e';
    const feat = (geometry: unknown, properties: Record<string, unknown>) => RS + JSON.stringify({ type: 'Feature', geometry, properties });
    const sq = (cx: number, cy: number, half: number) => [[[cx - half, cy - half], [cx + half, cy - half], [cx + half, cy + half], [cx - half, cy + half], [cx - half, cy - half]]];
    const lines = [
      feat({ type: 'Point', coordinates: [at[0], at[1] + dLat(300)] }, { '@type': 'node', amenity: 'kindergarten', name: 'Kita A', 'addr:street': 'nicht gespeichert' }),
      feat({ type: 'Point', coordinates: [at[0], at[1] + dLat(450)] }, { '@type': 'node', amenity: 'doctors', name: 'Praxis Allgemeinmedizin Dr. B' }),
      feat({ type: 'Point', coordinates: [at[0], at[1] + dLat(200)] }, { '@type': 'node', amenity: 'doctors', name: 'Zahnarztpraxis C' }),
      // Schulgelände als Fläche → Punktziel in der Mitte
      feat({ type: 'Polygon', coordinates: sq(at[0] + 0.004, at[1], 0.0005) }, { '@type': 'way', amenity: 'school', name: '48. Grundschule' }),
      // Park 1 ha (Ziel + Grün), kleine Rasenfläche (nur Grün), winzige Fläche (entfällt)
      feat({ type: 'Polygon', coordinates: sq(at[0], at[1] - dLat(250), 0.0007) }, { '@type': 'way', leisure: 'park', name: 'Palaisgarten' }),
      feat({ type: 'Polygon', coordinates: sq(at[0] + 0.001, at[1], 0.0002) }, { '@type': 'way', landuse: 'grass' }),
      feat({ type: 'Polygon', coordinates: sq(at[0] - 0.001, at[1], 0.00003) }, { '@type': 'way', landuse: 'grass' }),
      feat({ type: 'LineString', coordinates: [[at[0] - 0.01, at[1] + dLat(600)], [at[0] + 0.01, at[1] + dLat(600)]] }, { '@type': 'way', waterway: 'river', name: 'Elbe' }),
      // weit weg: nicht im Umkreis
      feat({ type: 'Point', coordinates: [at[0] + 0.5, at[1]] }, { '@type': 'node', shop: 'supermarket', name: 'Fern' }),
      'kaputt{',
    ];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-osm-'));
    const file = path.join(dir, 'pois.sqlite');
    try {
      const stats = await importGeojsonSeq(Readable.from(lines.map((l) => l + '\n')), file, { osmDate: '2026-11-18' });
      expect(stats).toMatchObject({ pois: 4, lines: 1, skipped: 1 });
      expect(stats.areas).toBe(2);
      const got = osmElementsAround(file, at, 1500)!;
      expect(got.meta.osmDate).toBe('2026-11-18');
      expect(got.elements.some((e) => e.tags?.name === 'Fern')).toBe(false);
      expect(JSON.stringify(got.elements)).not.toContain('nicht gespeichert');
      const a = analyseAccessibility(at, got.elements);
      const top = (c: string) => a.topics.find((x) => x.category === c)!;
      expect(top('kita').nearest?.name).toBe('Kita A');
      expect(top('gp').nearest?.name).toBe('Praxis Allgemeinmedizin Dr. B');
      expect(top('doctor').nearest).toBeUndefined(); // Zahnarzt zählt nicht
      expect(top('primary_school').nearest?.name).toBe('48. Grundschule');
      expect(top('park').nearest?.name).toBe('Palaisgarten');
      expect(top('water').nearest?.name).toBe('Elbe');
      expect(a.greenShare300).toBeGreaterThan(0);
    } finally {
      closeOsmDb();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
