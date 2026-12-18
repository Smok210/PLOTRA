/**
 * Lärmkarten (Dok. 49 U1, UMW-L6–L8): Klassen-Parser, Antworten des UBA-Dienstes (aufgezeichnete Fixtures, nie Live-Dienste),
 * Abfrageplan (identify-Linie je Seite, Hauptverkehrs-Ebenen nur ohne Ballungsraum-Treffer, WMS-Punkte als Ersatzweg),
 * Gesamtzeitgrenze mit Teilergebnis, Eigenabschirmung (Hof, Rückseite; Orientierungswerte und DIN 4109-2 pauschal), La/LPB/Lnight,
 * Zeitgrenze und Wiederholung der Abfragen, Ausfall des Dienstes → Rückfall mit Grund, Rückfall ohne Kartenwerte im Grundriss-Dienst
 * (eigene Angaben des Nutzers bleiben).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyEnvironment, buildingFacades, buildingFootprints, clearEnvironmentCache, computeEnvironment, envQueryOf, noiseMapState } from '../src/lib/environment/index.js';
import {
  AGGLOMERATION_LAYER, DIN_SHIELDING_DB, MAP_THRESHOLD_DB, NOISE_LAYER_GROUPS, PROBES_MAX, PROBES_MIN, SHIELDING_DB, UBA_NOISE_ATTRIBUTION, classOfLpb, energySum, isJointEnd, laOfSide, levelsOfFeatures, lpbOfLa,
  belowThresholdNoise, coverageOfFeatures, noiseForFacades, parseNoiseClass, probeLine, probePoints, LINE_END_INSET_M,
} from '../src/lib/environment/noise.js';
import {
  arcgisIdentify, arcgisIdentifyUrl, getFeatureInfoUrl, lonLatToWebMercator, localToLonLat, parseArcgisIdentify, parseGeoJsonFeatureInfo, settleLimited, wmsGetFeatureInfo, WmsQueryError,
} from '../src/lib/environment/wmsQuery.js';
import { closeContext, createApp, createContext } from '../src/app.js';
import { addedEnvironmentValues, hasEnvironmentValues, setFloorplanOverride, withoutEnvironmentValues, type FloorplanModule } from '../src/lib/floorplans.js';
import { DEMO_EMAIL } from '../src/seed.js';
import type { EnvDeps, EnvQuery } from '../src/lib/environment/types.js';
import { toLocal, type LonLat } from '../src/lib/geo.js';

const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/environment/noise');
const fx = (name: string) => fs.readFileSync(path.join(FX, name), 'utf8');
const BLR = fx('ballungsraum-strasse-schiene.json');
const BLR_EDGE = fx('ballungsraum-klassengrenze.json');
const HLQ = fx('hauptverkehr-strasse-schiene.json');
const EMPTY = fx('leer.json');
const ID_BLR = fx('identify-ballungsraum-linie.json');
const ID_HLQ = fx('identify-hauptverkehr-linie.json');
const ID_EMPTY = fx('identify-leer.json');
const ID_ERR = fx('identify-fehler.json');
const REF: LonLat = [13.7358048, 51.0638099];

const res = (text: string, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => text });
const mercToLocal = (mx: number, my: number) => {
  const lon = (mx / 6378137) * (180 / Math.PI);
  const lat = (2 * Math.atan(Math.exp(my / 6378137)) - Math.PI / 2) * (180 / Math.PI);
  return toLocal([lon, lat], REF);
};
interface Asked { kind: 'linie' | 'punkt'; hlq: boolean; x: number; y: number; paths?: { x: number; y: number }[][] }
/** Abfrage lesen: identify (Linienzüge, Mitte) oder WMS-Punkt (Mitte der BBOX), Ebenengruppe; Projekt-Koordinaten */
function askOf(url: string): Asked {
  const u = new URL(url);
  if (u.pathname.endsWith('/identify')) {
    const g = JSON.parse(u.searchParams.get('geometry')!) as { paths: [number, number][][] };
    const paths = g.paths.map((p) => p.map(([x, y]) => mercToLocal(x, y)));
    const pts = paths.flat();
    const layers = u.searchParams.get('layers')!.replace(/^all:/, '');
    return { kind: 'linie', hlq: layers === NOISE_LAYER_GROUPS[1].restLayers.join(','), x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length, paths };
  }
  const [x0, y0, x1, y1] = u.searchParams.get('BBOX')!.split(',').map(Number) as [number, number, number, number];
  const p = mercToLocal((x0 + x1) / 2, (y0 + y1) / 2);
  return { kind: 'punkt', hlq: u.searchParams.get('QUERY_LAYERS') === NOISE_LAYER_GROUPS[1].wmsLayers.join(','), ...p };
}

/** Antwort der Ebene Ballungsraeume_BZ (2200): Fläche eines Ballungsraums mit kartiertem Straßenlärm (gekürzt, wie Leipzig 17.11.2026) */
const ID_AGGLO = JSON.stringify({
  results: [{ layerId: 2200, layerName: 'Ballungsraeume_BZ', attributes: { agglomerationName_localName: 'Leipzig', applicableSource: 'agglomerationRoad; agglomerationMajorRoad; agglomerationRailway' } }],
});
const isCoverageQuery = (url: string) => new URL(url).searchParams.get('layers') === `all:${AGGLOMERATION_LAYER}`;

/**
 * Ersatz-fetch: Antwort je Abfrage (Text, HTTP-Status, Fehler oder „hängt“); zählt Abfragen. Die Ballungsraum-Abfrage (Ebene 2200,
 * ein Punkt je Gebäude) zählt nicht mit; ihre Antwort: `coverage` (Standard: keine Fläche = außerhalb der Ballungsräume).
 */
function fakeDeps(answer: (a: Asked) => string | number | Error | 'hang', coverage: string | number = ID_EMPTY): EnvDeps & { urls: string[]; asked: Asked[]; coverageAsked: number } {
  const urls: string[] = [];
  const asked: Asked[] = [];
  const deps = {
    urls,
    asked,
    coverageAsked: 0,
    timeoutMs: 1000,
    fetch: (url: string, init?: { signal?: AbortSignal }) => {
      if (isCoverageQuery(url)) {
        deps.coverageAsked++;
        return Promise.resolve(typeof coverage === 'number' ? res('<html>Fehler</html>', coverage) : res(coverage));
      }
      urls.push(url);
      const q = askOf(url);
      asked.push(q);
      const a = answer(q);
      if (a === 'hang') return new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
      if (a instanceof Error) return Promise.reject(a);
      if (typeof a === 'number') return Promise.resolve(res('<html>Fehler</html>', a));
      return Promise.resolve(res(a));
    },
  };
  return deps;
}
/** Antwort nach Art: identify-Fixture bzw. WMS-Fixture der Gruppe */
const loud = (a: Asked) => (a.kind === 'linie' ? (a.hlq ? ID_HLQ : ID_BLR) : a.hlq ? HLQ : BLR);
const quiet = (a: Asked) => (a.kind === 'linie' ? ID_EMPTY : EMPTY);

/** Zeile 30 × 12 m entlang x (Nordseite = links, Südseite = rechts) */
const row = () => ({
  id: 'b1',
  footprint: { type: 'polyline', width: 12 },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 }] },
});

/** geschlossener Blockrand 60 × 60 m (Mittellinie), vier Blöcke gegen den Uhrzeigersinn: links = Hof */
const ring = () => {
  const P = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }, { x: 0, y: 60 }];
  return {
    id: 'r1',
    footprint: { type: 'polyline', width: 12, points: [...P, P[0]] },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    detailing: { type: 'detailed', blocks: P.map((p, i) => ({ centerline: [p, P[(i + 1) % 4]!], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 })) },
  };
};

const query = (b: Record<string, unknown>): EnvQuery => ({ ref: REF, facades: buildingFacades(b), footprints: buildingFootprints(b), context: [], own: [] });

describe('UMW-L6 Klassen-Parser und Antworten des UBA-Dienstes', () => {
  it('Lärmpegelklassen: Klassenobergrenze als Pegel, offene Klasse > 75 mit 79 angesetzt, Unbekanntes null', () => {
    expect(parseNoiseClass('Lden6569')).toEqual({ metric: 'lden', lo: 65, hi: 69, open: false, db: 69 });
    expect(parseNoiseClass('Lnight5054')).toEqual({ metric: 'lnight', lo: 50, hi: 54, open: false, db: 54 });
    expect(parseNoiseClass('LdenGreaterThan75')).toEqual({ metric: 'lden', lo: 75, hi: 79, open: true, db: 79 });
    expect(parseNoiseClass('LnightGreaterThan70')?.db).toBe(74);
    for (const x of ['', 'Lden', 'Lden7065', 'foo', 42, null]) expect(parseNoiseClass(x)).toBeNull();
  });

  it('identify-Antwort mit der Klasse im Feld `category` (UBA-Dienst seit Dezember 2026) wird gelesen', () => {
    const text = JSON.stringify({ results: [
      { layerId: 5210, layerName: 'LK_BLR_rail_Den', value: 'Lden6569', attributes: { SHAPE: 'Polygon', OBJECTID: '3', category: 'Lden6569', source: 'railwaysInAgglomeration' } },
      { layerId: 5220, layerName: 'LK_BLR_rail_Night', value: 'Lnight6064', attributes: { SHAPE: 'Polygon', OBJECTID: '7', category: 'Lnight6064', source: 'railwaysInAgglomeration' } },
      { layerId: 4210, layerName: 'LK_BLR_road_Den', value: 'Lden7074', attributes: { category: 'Lden7074', source: 'roadsInAgglomeration' } },
    ] });
    const lv = levelsOfFeatures(parseArcgisIdentify(text));
    expect(lv.rail?.lden?.db).toBe(69);
    expect(lv.rail?.lnight?.db).toBe(64);
    expect(lv.road?.lden?.db).toBe(74);
  });

  it('WMS-Antwort lesen: je Quelle und Größe die höchste Klasse (an Klassengrenzen mehrere Flächen → die höhere)', () => {
    const blr = levelsOfFeatures(parseGeoJsonFeatureInfo(BLR));
    expect(blr.road?.lden?.db).toBe(69);
    expect(blr.road?.lnight?.db).toBe(59);
    expect(blr.rail?.lden?.db).toBe(64);
    expect(blr.rail?.lnight?.db).toBe(64);
    const edge = levelsOfFeatures(parseGeoJsonFeatureInfo(BLR_EDGE));
    expect(edge.rail?.lden?.db).toBe(74);
    expect(edge.rail?.lnight?.db).toBe(69);
    expect(edge.road).toBeUndefined();
    const hlq = levelsOfFeatures(parseGeoJsonFeatureInfo(HLQ));
    expect(hlq.rail?.lden?.db).toBe(69);
    expect(hlq.rail?.lnight?.db).toBe(64);
    expect(parseGeoJsonFeatureInfo(EMPTY)).toEqual([]);
  });

  it('identify-Antwort (Linie vor der Fassade): alle Klassenflächen entlang der Linie, je Quelle die höchste', () => {
    const blr = levelsOfFeatures(parseArcgisIdentify(ID_BLR));
    expect(blr.road?.lden?.db).toBe(74);
    expect(blr.road?.lnight?.db).toBe(64);
    expect(blr.rail?.lden?.db).toBe(74);
    expect(blr.rail?.lnight?.db).toBe(64);
    const hlq = levelsOfFeatures(parseArcgisIdentify(ID_HLQ));
    expect(hlq.road?.lden?.db).toBe(74);
    expect(hlq.rail?.lnight?.db).toBe(64);
    expect(parseArcgisIdentify(ID_EMPTY)).toEqual([]);
  });

  it('keine FeatureCollection bzw. Fehlermeldung des Dienstes → WmsQueryError (4xx dauerhaft)', () => {
    expect(() => parseGeoJsonFeatureInfo('<?xml version="1.0"?><ServiceExceptionReport/>')).toThrow(WmsQueryError);
    expect(() => parseGeoJsonFeatureInfo('{"type":"Feature"}')).toThrow(/FeatureCollection/);
    expect(() => parseArcgisIdentify(ID_ERR)).toThrow(/Fehler 400/);
    try {
      parseArcgisIdentify(ID_ERR);
    } catch (e) {
      expect(e).toMatchObject({ reason: 'http', permanent: true });
    }
    expect(() => parseArcgisIdentify('{"error":{"code":503,"message":"busy"}}')).toThrow(expect.objectContaining({ permanent: false }));
    expect(() => parseArcgisIdentify('<html/>')).toThrow(/kein JSON/);
  });

  it('URLs: GetFeatureInfo (WMS 1.3.0, EPSG:3857, geo+json) und identify (Linie, EPSG:3857, tolerance 0); Umrechnung lokal ↔ WGS84 ↔ Web-Mercator', () => {
    const at = localToLonLat({ x: 100, y: -50 }, REF);
    const back = toLocal(at, REF);
    expect(back.x).toBeCloseTo(100, 2);
    expect(back.y).toBeCloseTo(-50, 2);
    const m = lonLatToWebMercator(REF);
    expect(m.x).toBeCloseTo(1529062.8, 0);
    expect(m.y).toBeCloseTo(6632588.7, 0);
    const u = new URL(getFeatureInfoUrl({ url: 'https://example.invalid/WMSServer', layers: ['27', '26'], at: REF }));
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetFeatureInfo', CRS: 'EPSG:3857', QUERY_LAYERS: '27,26', INFO_FORMAT: 'application/geo+json', FEATURE_COUNT: '5', I: '1', J: '1' });
    const v = new URL(arcgisIdentifyUrl({ url: 'https://example.invalid/MapServer', layers: ['4210', '4220'], geometry: { paths: [[REF, localToLonLat({ x: 30, y: 0 }, REF)]] } }));
    expect(v.pathname).toBe('/MapServer/identify');
    expect(Object.fromEntries(v.searchParams)).toMatchObject({ geometryType: 'esriGeometryPolyline', sr: '3857', layers: 'all:4210,4220', tolerance: '0', returnGeometry: 'false', f: 'json' });
    const g = JSON.parse(v.searchParams.get('geometry')!) as { paths: number[][][] };
    expect(g.paths[0]![0]![0]).toBeCloseTo(m.x, 1);
    expect(g.paths[0]![1]![0]! - g.paths[0]![0]![0]!).toBeCloseTo(30 / Math.cos((REF[1] * Math.PI) / 180), 0);
  });
});

describe('UMW-L8 maßgeblicher Außenlärmpegel', () => {
  it('Straße und Schiene: Nachtregel, Schiene −5 dB, energetische Summe; LPB und Klasse', () => {
    // Straße Lden 69/Lnight 59: Differenz 10 → La 72; Schiene 69/64 → −5 dB → 64/59, Differenz 5 < 10 → 59 + 13 = 72
    const r = laOfSide({ road: { lden: 69, lnight: 59 }, rail: { lden: 69, lnight: 64 } })!;
    expect(r.perSource).toEqual({ road: 72, rail: 72 });
    expect(r.la).toBe(75);
    expect(r.lnight).toBe(65);
    expect(r.lden).toBe(72);
    expect(lpbOfLa(r.la)).toBe('V');
    expect(classOfLpb('V')).toBe('very_loud');
    expect([55, 60, 60.1, 65, 70, 75, 80, 80.1].map(lpbOfLa)).toEqual(['I', 'II', 'III', 'III', 'IV', 'V', 'VI', 'VII']);
    expect(classOfLpb('II')).toBe('quiet');
    expect(classOfLpb('III')).toBe('moderate');
    expect(classOfLpb('IV')).toBe('loud');
    expect(energySum([60, 60])).toBeCloseTo(63.01, 2);
    expect(laOfSide({})).toBeNull();
  });
});

type Detail = { kind: string; shielding: { kind: string; db: number } | null; sources: Record<string, { lden: number; lnight: number }>; din: { la: number; lpb: string; rwGesDb: number; minderungDb: number }; abfrage: string };
const det = (v: { detail?: unknown } | undefined) => v!.detail as Detail;

describe('Anbieter Lärm mit eingespielten Antworten', () => {
  it('Zeile: Nordseite laut (identify-Linie), Südseite ohne Kartenwert → Rückseite (orientierend −10, DIN −5 dB); Hauptverkehrs-Ebenen nur an Seiten ohne Treffer', async () => {
    // laut nur vor der Nordfassade (Linie bei y = 9), sonst nichts kartiert
    const deps = fakeDeps((a) => (a.y > 7 ? loud(a) : quiet(a)));
    const r = await noiseForFacades(query(row()), deps);
    expect(r.sources.map((s) => s.ok)).toEqual([true, true]);
    expect(r.sources[0]!.attribution).toBe(UBA_NOISE_ATTRIBUTION);
    // je Seite eine identify-Abfrage, keine WMS-Punkte; Hauptverkehr nur an Süd- und Stirnseiten (Ballungsraum leer)
    expect(deps.asked.every((a) => a.kind === 'linie')).toBe(true);
    expect(deps.asked.filter((a) => !a.hlq)).toHaveLength(4);
    expect(deps.asked.filter((a) => a.hlq).map((a) => a.y > 7)).toEqual([false, false, false]);
    // Linie vor der Nordfassade: 3 m vor der Fassade, je Ende 8 m von der Ecke eingerückt (30 m → 14 m)
    const north = deps.asked.find((a) => !a.hlq && a.y > 7)!;
    expect(north.paths).toHaveLength(1);
    expect(north.paths![0]![0]!.y).toBeCloseTo(9, 1);
    expect(Math.abs(north.paths![0]![1]!.x - north.paths![0]![0]!.x)).toBeCloseTo(30 - 2 * LINE_END_INSET_M, 1);
    const sn = r.value![0]!.sideNoise!;
    // Nordseite: Straße 74/64 → La 77; Schiene 74/64 − 5 → 69/59 → 72; Summe 78,2 dB; Lnight 64 ⊕ 64 = 67; Lden 77
    expect(sn.left).toMatchObject({ levelDbA: 78.2, levelNightDbA: 67, levelDenDbA: 77, lpb: 'VI', class: 'very_loud' });
    expect(sn.left!.source_de).toContain('Lärmkarte UBA 2022');
    expect(sn.left!.source_de).toContain('nicht nach DIN 4109');
    expect(sn.left!.detail).toMatchObject({ kind: 'exposed', shielding: null, note_de: 'orientierend, ersetzt kein Gutachten', abfrage: 'linie' });
    // ungeschirmte Seite: DIN-Werte = Orientierungswerte; R′w,ges = 78,2 − 30 → 49
    expect(det(sn.left).din).toMatchObject({ la: 78.2, lpb: 'VI', rwGesDb: 49, minderungDb: 0 });
    // Südseite: Karte leer → min(54, 74 − 10) = 54 bzw. min(49, 64 − 10) = 49 je Quelle (DIN: min(54, 69), min(49, 59) – gleich)
    expect(det(sn.right)).toMatchObject({ kind: 'exposed', shielding: { kind: 'rueckseite', db: -SHIELDING_DB.rueckseite } });
    expect(det(sn.right).sources.road).toMatchObject({ lden: 54, lnight: 49 });
    // Straße 54/49: Differenz 5 < 10 → 49 + 13 = 62; Schiene −5 → 49/44 → 57; Summe 63,2 dB = LPB III (Nachtregel, konservativ)
    expect(sn.right!.levelDbA).toBe(63.2);
    expect(sn.right!.class).toBe('moderate');
    expect(sn.right!.levelNightDbA).toBe(52);
    expect(det(sn.right).din).toMatchObject({ la: 63.2, lpb: 'III', rwGesDb: 34, minderungDb: -DIN_SHIELDING_DB.rueckseite });
    // Stirnseiten: Karte leer → lauteste Längsseite − 3 dB, höchstens Schwelle − 1
    expect(det(sn.start)).toMatchObject({ shielding: { kind: 'stirnseite', db: -3 } });
    expect(det(sn.start).sources.rail!.lden).toBe(54);
  });

  it('geschlossener Ring: Hofseiten nie abgefragt; Hof = Außenseite desselben Blocks − 20 dB (orientierend) bzw. − 10 dB (DIN 4109-2); Hauptverkehr nicht gefragt', async () => {
    const b = ring();
    // Block 0 (Südseite, Außenlinie bei y = −9) laut aus beiden Ebenen-Fixtures; die übrigen Außenseiten leiser (WMS-Klassen 69/59)
    const deps = fakeDeps((a) => (a.y < -7 ? ID_BLR : a.hlq ? ID_HLQ : '{"results":[{"layerName":"LK_BLR_road_Den","attributes":{"Lärmpegelklasse":"Lden6569"}},{"layerName":"LK_BLR_road_Night","attributes":{"Lärmpegelklasse":"Lnight5559"}}]}'));
    const r = await noiseForFacades(query(b), deps);
    // kein Abfragepunkt im Hof (Innenfläche 6 < x,y < 54)
    for (const a of deps.asked) for (const p of a.paths!.flat()) expect(p.x > 6 && p.x < 54 && p.y > 6 && p.y < 54, `Hofpunkt ${p.x},${p.y}`).toBe(false);
    expect(deps.asked).toHaveLength(4);
    expect(deps.asked.some((a) => a.hlq)).toBe(false);
    expect(r.value).toHaveLength(4);
    const b0 = r.value![0]!.sideNoise!;
    expect(b0.right!.levelDbA).toBe(78.2);
    const hof0 = b0.left!;
    expect(det(hof0)).toMatchObject({ kind: 'hof', shielding: { kind: 'hof', db: -20 }, abfrage: 'keine (Hofseite)' });
    // orientierend: Straße 54/44 → 57, Schiene 54/44 − 5 → 49/39 → 52 → 58,2 dB (LPB II, ruhig); Lnight 44 ⊕ 44 = 47
    expect(hof0).toMatchObject({ levelDbA: 58.2, lpb: 'II', class: 'quiet', levelNightDbA: 47 });
    expect(hof0.source_de).toContain('Hofseite -20 dB');
    // DIN 4109-2 4.4.5.1 (Innenhof −10 dB): Straße 64/54 → 67, Schiene 59/49 → 62 → 68,2 dB, LPB IV, R′w,ges 39 dB
    expect(det(hof0).din).toMatchObject({ la: 68.2, lpb: 'IV', rwGesDb: 39, minderungDb: -10 });
    // Hof von Block 2 bezieht sich auf dessen leisere Außenseite (Straße 69/59 → 49/39), nicht auf die lauteste des Gebäudes
    const hof2 = r.value![2]!.sideNoise!.left!;
    expect(det(hof2).sources.road).toMatchObject({ lden: 49, lnight: 39 });
    expect(det(hof2).sources.rail).toBeUndefined();
    for (const be of r.value!) {
      // Stöße zwischen den Blöcken sind keine Fassaden
      expect(be.sideNoise!.start).toBeUndefined();
      expect(be.sideNoise!.end).toBeUndefined();
    }
  });

  it('nichts kartiert, Karte hat geantwortet: der Kartenwert gilt – jede Fassade „ruhig“ (unter der Kartierungsschwelle), keine Annahme (Nutzer 17.11.2026)', async () => {
    const deps = fakeDeps(quiet);
    const r = await noiseForFacades(query(ring()), deps);
    expect(r.sources.every((s) => s.ok)).toBe(true);
    // außerhalb der Ballungsräume: beide Ebenengruppen je Seite, eine Ballungsraum-Abfrage je Gebäude
    expect(deps.asked.filter((a) => a.hlq)).toHaveLength(4);
    expect(deps.coverageAsked).toBe(1);
    expect(r.noise).toEqual({ state: 'map', coverage: 'major-sources', facades: 4, answered: 4, belowThreshold: 4 });
    expect(r.value).toHaveLength(4);
    for (const be of r.value!) {
      for (const side of ['left', 'right'] as const) {
        const v = be.sideNoise![side]!;
        // Klasse ruhig, kein erfundener Pegel (54/49 dB ergäbe La 62 dB = LPB III „mäßig“ – für den Generator lärmbelastet)
        expect(v.class).toBe('quiet');
        expect(v.levelDbA).toBeUndefined();
        expect(v.levelNightDbA).toBeUndefined();
        expect(v.lpb).toBeUndefined();
        expect(v.detail).toMatchObject({ unmapped: true, belowThresholdDb: { lden: MAP_THRESHOLD_DB.lden, lnight: MAP_THRESHOLD_DB.lnight }, coverage: 'major-sources' });
        // Herkunft nennt die Einschränkung außerhalb der Ballungsräume; ≤ 200 Zeichen (der Generator-Host verwirft längere Texte)
        expect(v.source_de).toMatch(/unter 55 dB Lden \/ 50 dB Lnight; außerhalb der Ballungsräume sind nur Hauptverkehrsstraßen erfasst/);
        expect(v.source_de!.length).toBeLessThanOrEqual(200);
      }
      expect(be.sideNoise!.left!.detail).toMatchObject({ kind: 'hof' });
      expect(be.sideNoise!.right!.detail).toMatchObject({ kind: 'exposed', abfrage: 'linie' });
    }
    const notes = r.notes_de!.join(' ');
    expect(notes).toMatch(/an 4 von 4 Außenfassaden zeigt die Lärmkarte nichts.*unter der Kartierungsschwelle \(Lden < 55 dB, Lnight < 50 dB\), keine angenommene laute Straße/);
    expect(notes).toMatch(/außerhalb der kartierten Ballungsräume.*nur Hauptverkehrsstraßen/);
    expect(notes).not.toMatch(/bisherigen Annahmen/);
  });

  it('nichts kartiert im Ballungsraum: Herkunft nennt den Ballungsraum, kein Hinweis auf nicht erfasste Straßen', async () => {
    const r = await noiseForFacades(query(row()), fakeDeps(quiet, ID_AGGLO));
    expect(r.noise).toMatchObject({ state: 'map', coverage: 'agglomeration', agglomeration: 'Leipzig', belowThreshold: 4 });
    const v = r.value![0]!.sideNoise!.left!;
    expect(v.class).toBe('quiet');
    expect(v.source_de).toBe('Lärmkarte UBA 2022: nicht kartiert – unter 55 dB Lden / 50 dB Lnight (Ballungsraum Leipzig, Straßenlärm flächig kartiert)');
    expect(r.notes_de!.join(' ')).not.toMatch(/außerhalb der/);
    // Flächenabfrage: Ballungsraum nur mit kartiertem Straßenlärm; ohne Fläche oder ohne Straße „nur Hauptlärmquellen“
    expect(coverageOfFeatures([])).toEqual({ coverage: 'major-sources' });
    expect(coverageOfFeatures([{ layer: 'Ballungsraeume_BZ', properties: { agglomerationName_localName: 'X', applicableSource: 'agglomerationMajorRoad; agglomerationRailway' } }])).toEqual({ coverage: 'major-sources' });
  });

  it('Ballungsraum-Abfrage scheitert: Lärmwerte bleiben, Lage „unbekannt“ mit Hinweis; Treffer der Ballungsraum-Ebenen belegen den Ballungsraum', async () => {
    const leer = await noiseForFacades(query(row()), fakeDeps(quiet, 503), { retries: 0 });
    expect(leer.noise).toMatchObject({ state: 'map', coverage: 'unknown', belowThreshold: 4 });
    expect(leer.value![0]!.sideNoise!.right!.class).toBe('quiet');
    expect(leer.notes_de!.join(' ')).toMatch(/ließ sich nicht abfragen.*nur Hauptverkehrsstraßen/);
    const laut = await noiseForFacades(query(row()), fakeDeps((a) => (a.y > 7 ? loud(a) : quiet(a)), 503), { retries: 0 });
    expect(laut.noise).toMatchObject({ state: 'map', coverage: 'agglomeration', belowThreshold: 0 });
  });

  it('eine Seite ohne Antwort: dort kein Wert (Rückfall), die beantworteten Seiten ohne Kartierung sind „ruhig“; Stand „partial“', async () => {
    // Nordseite (Linie bei y = 9) scheitert auf beiden Wegen, alle anderen Seiten antworten leer
    const r = await noiseForFacades(query(row()), fakeDeps((a) => (a.y > 7 ? 503 : quiet(a))), { retries: 0 });
    expect(r.noise).toMatchObject({ state: 'partial', facades: 4, answered: 3, belowThreshold: 3 });
    const sn = r.value![0]!.sideNoise!;
    expect(sn.left).toBeUndefined();
    expect(sn.right!.class).toBe('quiet');
    expect(sn.start!.class).toBe('quiet');
    expect(r.notes_de!.join(' ')).toMatch(/1 von 4 Außenfassaden ohne vollständige Kartenabfrage – dort gilt als Rückfall die Annahme/);
    // Hofseiten ohne Bezugswert bleiben offen, solange nicht alle Außenfassaden beantwortet sind
    const ringR = await noiseForFacades(query(ring()), fakeDeps((a) => (a.y < -7 ? 503 : quiet(a))), { retries: 0 });
    expect(ringR.noise!.state).toBe('partial');
    for (const be of ringR.value!) expect(be.sideNoise!.left).toBeUndefined();
  });

  it('Kartenwert „ruhig“ in Teilung und Generator: nicht laut, nicht „keine Daten“ – die Annahme „Straße laut“ entfällt', async () => {
    const v = belowThresholdNoise('exposed', { coverage: 'major-sources' });
    const { detail: _d, ...plain } = v;
    void _d;
    const engine = (await import('@plotra/engine')) as unknown as {
      sleepNoiseLevel: (v: unknown) => string | null;
      blockNoisePlan: (sn: unknown) => { loud: string; gableQuiet: boolean[] } | null;
    };
    // Teilung (UMW-L12): 'ok' (nicht laut) statt null (keine Angabe); beide Seiten ruhig → Regel greift nicht
    expect(engine.sleepNoiseLevel(plain)).toBe('ok');
    expect(engine.sleepNoiseLevel(undefined)).toBeNull();
    expect(engine.blockNoisePlan({ left: plain, right: plain })).toBeNull();
    // laute Straße gegenüber einer Seite ohne Kartierung: die ruhige Seite zählt als ruhiger, die Giebel als ruhig
    const plan = engine.blockNoisePlan({ left: { levelDbA: 75, levelNightDbA: 64 }, right: plain, start: plain, end: plain });
    expect(plan).toMatchObject({ loud: 'left', gableQuiet: [true, true] });
    // Generator: die Straßenseite im Blockrand (Tags street/noisy) bekommt die Klasse ruhig; ohne Kartenwert gälte das Tag (laut)
    const fp = (await import('@plotra/floorplan')) as unknown as {
      blockToGenInput: (b: unknown, p: unknown) => { ok: boolean; input?: { environment?: { facadeNoise?: { edgeIndex: number; class?: string; levelDbA?: number }[] } } };
    };
    const block = { centerline: [{ x: 0, y: 0 }, { x: 25, y: 0 }], width: 12, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, sideTags: { right: ['street', 'noisy'], left: ['court', 'quiet'] } };
    const mit = fp.blockToGenInput({ ...block, sideNoise: { right: plain, left: plain } }, { state: 'SN', streetNoise: 'very_loud' });
    expect(mit.ok).toBe(true);
    expect(mit.input!.environment!.facadeNoise).toEqual([
      { edgeIndex: 0, class: 'quiet', source_de: v.source_de },
      { edgeIndex: 2, class: 'quiet', source_de: v.source_de },
    ]);
    const ohne = fp.blockToGenInput(block, { state: 'SN' });
    expect(ohne.input!.environment?.facadeNoise).toBeUndefined();
  });

  it('identify scheitert: Ersatzweg WMS an 3–5 Stützpunkten je Abschnitt', async () => {
    const deps = fakeDeps((a) => (a.kind === 'linie' ? 500 : a.y > 7 ? loud(a) : quiet(a)));
    const r = await noiseForFacades(query(row()), deps, { retries: 0 });
    expect(r.sources.map((s) => s.ok)).toEqual([true, true]);
    const pts = deps.asked.filter((a) => a.kind === 'punkt' && !a.hlq);
    // Längsseiten 30 m: je 5 Punkte, Stirnseiten 12 m: je 3 Punkte
    expect(pts.filter((a) => a.y > 7)).toHaveLength(5);
    expect(pts).toHaveLength(5 + 5 + 3 + 3);
    const sn = r.value![0]!.sideNoise!;
    // WMS-Fixture: Straße 69/59, Schiene 64/64 → La 75 (siehe UMW-L8)
    expect(sn.left).toMatchObject({ levelDbA: 75, levelNightDbA: 65 });
    expect(det(sn.left).abfrage).toBe('punkte');
  });

  it('Ausfall des Dienstes: keine Werte, Quelle mit Grund; computeEnvironment speichert nicht, applyEnvironment lässt das Gebäude unverändert', async () => {
    clearEnvironmentCache();
    const deps = fakeDeps(() => 503);
    const r = await noiseForFacades(query(row()), deps, { retries: 1 });
    expect(r.value).toBeUndefined();
    expect(r.sources.every((s) => !s.ok)).toBe(true);
    expect(r.sources[0]!.reason_de).toMatch(/HTTP 503.*Ersatz WMS: HTTP 503.*Dienst nicht erreichbar, Rückfall auf die Annahme \(Straße laut bzw. Angabe von Hand\)/);
    // Rückfall klar ausgewiesen: Stand „nicht abrufbar“, kein Kartenwert „ruhig“
    expect(r.noise).toMatchObject({ state: 'unavailable', answered: 0, belowThreshold: 0 });
    expect(r.notes_de!.join(' ')).toMatch(/Lärmkarte nicht abrufbar – Rückfall auf die Annahme/);
    expect(r.sources[1]!.reason_de).toMatch(/nicht abgefragt \(Ballungsraum-Ebenen ohne Antwort\)/);
    // je Abfrage 1 + 1 Wiederholung (identify je Seite, dann WMS je Stützpunkt); ohne Ballungsraum-Antwort kein Hauptverkehr
    expect(deps.urls.length).toBe(2 * new Set(deps.urls).size);
    expect(deps.asked.some((a) => a.hlq)).toBe(false);
    const b = row();
    const env = await computeEnvironment(envQueryOf({ context_buildings: '[]' }, REF, b), fakeDeps(() => new Error('ECONNREFUSED')));
    // ohne Lärmwerte; die Besonnung (U2) rechnet lokal und braucht keinen Dienst
    for (const blk of env.blocks) expect(blk.sideNoise).toBeUndefined();
    expect(env.sources.some((s) => !s.ok && /Netzfehler/.test(s.reason_de ?? ''))).toBe(true);
    expect(applyEnvironment(b, { ...env, blocks: [] })).toEqual(b);
  });

  it('teilweiser Ausfall: Seite ohne Antwort der Hauptverkehrs-Ebenen bleibt ohne Wert (keine Unterschätzung), Hinweis', async () => {
    const r = await noiseForFacades(query(row()), fakeDeps((a) => (a.hlq && a.y < 7 ? 500 : a.y > 7 ? loud(a) : quiet(a))), { retries: 0 });
    expect(r.sources[0]!.ok).toBe(true);
    expect(r.sources[1]!.ok).toBe(false);
    expect(r.notes_de!.join(' ')).toMatch(/ohne vollständige Kartenabfrage/);
    const sn = r.value![0]!.sideNoise!;
    expect(sn.left!.levelDbA).toBe(78.2);
    // Südseite ohne vollständige Abfrage: kein Kartenwert, keine Rückseitenableitung
    expect(sn.right).toBeUndefined();
  });

  it('Gesamtzeitgrenze: hängende Abfragen werden abgebrochen, beantwortete Seiten liefern ein Teilergebnis', async () => {
    const deps = fakeDeps((a) => (a.y > 7 ? loud(a) : 'hang'));
    const t0 = Date.now();
    const r = await noiseForFacades(query(row()), deps, { budgetMs: 80, retries: 3 });
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(r.notes_de!.join(' ')).toMatch(/Zeitgrenze 0 s erreicht.*Teilergebnis/);
    expect(r.sources[0]!.ok).toBe(false);
    expect(r.sources[0]!.reason_de).toMatch(/abgebrochen/);
    const sn = r.value![0]!.sideNoise!;
    expect(sn.left!.levelDbA).toBe(78.2);
    expect(sn.right).toBeUndefined();
    // nach dem Abbruch kein Ersatzweg und keine Wiederholung
    expect(deps.asked.some((a) => a.kind === 'punkt')).toBe(false);
    expect(deps.asked).toHaveLength(4);
  });

  it('Werte gelangen über applyEnvironment in die Blockdaten (ohne Herleitung), eigene Angabe hat Vorrang', async () => {
    clearEnvironmentCache();
    const b = row();
    (b.detailing.blocks[0] as Record<string, unknown>)['sideNoise'] = { right: { class: 'moderate', source_de: 'manuell' } };
    const env = await computeEnvironment(envQueryOf({ context_buildings: '[]' }, REF, b), fakeDeps((a) => (a.y > 7 ? loud(a) : quiet(a))));
    const out = applyEnvironment(b, env) as ReturnType<typeof row>;
    const sn = (out.detailing.blocks[0] as Record<string, unknown>)['sideNoise'] as Record<string, Record<string, unknown>>;
    expect(sn['right']).toEqual({ class: 'moderate', source_de: 'manuell' });
    expect(sn['left']).toMatchObject({ levelDbA: 78.2, levelNightDbA: 67, levelDenDbA: 77, lpb: 'VI' });
    expect(sn['left']!['detail']).toBeUndefined();
  });

  it('Abfragelinie und Stützpunkte: 3 m vor der Fassade, nicht in eigenen Baukörpern; 3–5 Punkte je Abschnitt; Stöße sind keine Fassade', () => {
    const b = row();
    const f = buildingFacades(b);
    const left = f.find((s) => s.side === 'left')!;
    const pts = probePoints(left, buildingFootprints(b));
    expect(pts.length).toBe(PROBES_MAX);
    for (const p of pts) expect(p.y).toBeCloseTo(9, 6);
    expect(probePoints(f.find((s) => s.side === 'start')!, buildingFootprints(b)).length).toBe(PROBES_MIN);
    const line = probeLine(left, buildingFootprints(b));
    expect(line).toHaveLength(1);
    expect(line[0]![0]!.y).toBeCloseTo(9, 6);
    // Enden von den Gebäudeecken eingerückt (Nutzer 18.12.2026): die Klasse der Straßenseite greift um die Ecke und machte Rückseiten laut
    const lenL = Math.hypot(left.b.x - left.a.x, left.b.y - left.a.y);
    const along = (p: { x: number; y: number }) => ((p.x - left.a.x) * (left.b.x - left.a.x) + (p.y - left.a.y) * (left.b.y - left.a.y)) / lenL;
    expect(Math.min(along(line[0]![0]!), along(line[0]![1]!))).toBeGreaterThanOrEqual(Math.min(LINE_END_INSET_M, 0.3 * lenL) - 1e-6);
    expect(lenL - Math.max(along(line[0]![0]!), along(line[0]![1]!))).toBeGreaterThanOrEqual(Math.min(LINE_END_INSET_M, 0.3 * lenL) - 1e-6);
    // Winkel: die Linie vor der Innenseite endet am anderen Flügel (keine Abfrage im eigenen Baukörper)
    const l = { ...row(), footprint: { type: 'polyline', width: 12 }, detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }], numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 }] } };
    const lf = buildingFacades(l);
    const own = buildingFootprints(l);
    for (const s of lf) for (const [a, c] of probeLine(s, own)) for (const p of [a, c]) expect(own.some((poly) => poly.length > 2 && inside(poly, p))).toBe(false);
    // Stoß an der Ecke des Rings (Stirnseitenmitten fallen zusammen) bzw. an der Längsseite eines anderen Blocks: keine Fassade
    const rf = buildingFacades(ring());
    for (const e of rf.filter((s) => s.side === 'start' || s.side === 'end')) expect(isJointEnd(e, rf)).toBe(true);
    const t = { ...row(), detailing: { type: 'detailed', blocks: [row().detailing.blocks[0]!, { centerline: [{ x: 15, y: 6 }, { x: 15, y: 30 }], numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 }] } };
    const tf = buildingFacades(t);
    expect(isJointEnd(tf.find((s) => s.blockIndex === 1 && s.side === 'start')!, tf)).toBe(true);
    expect(isJointEnd(tf.find((s) => s.blockIndex === 1 && s.side === 'end')!, tf)).toBe(false);
    expect(isJointEnd(tf.find((s) => s.blockIndex === 0 && s.side === 'start')!, tf)).toBe(false);
  });
});

function inside(poly: readonly { x: number; y: number }[], p: { x: number; y: number }): boolean {
  let r = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const c = poly[j]!;
    if (a.y > p.y !== c.y > p.y && p.x < ((c.x - a.x) * (p.y - a.y)) / (c.y - a.y) + a.x) r = !r;
  }
  return r;
}

describe('Abfragen: Zeitgrenze, Wiederholung, Parallelität', () => {
  const q = { url: 'https://example.invalid/WMSServer', layers: ['27'], at: REF };

  it('Wiederholung nach HTTP 503, dann Erfolg; 4xx ohne Wiederholung', async () => {
    let n = 0;
    const ok = await wmsGetFeatureInfo({ timeoutMs: 1000, fetch: async () => (++n === 1 ? res('', 503) : res(BLR)) }, q, { retries: 2 });
    expect(n).toBe(2);
    expect(ok.length).toBe(4);
    let m = 0;
    await expect(wmsGetFeatureInfo({ timeoutMs: 1000, fetch: async () => (m++, res('', 404)) }, q, { retries: 2 })).rejects.toMatchObject({ reason: 'http' });
    expect(m).toBe(1);
  });

  it('identify: Fehlermeldung 400 des Dienstes (HTTP 200) ohne Wiederholung, 503 mit', async () => {
    const iq = { url: 'https://example.invalid/MapServer', layers: ['4210'], geometry: { point: REF } } as const;
    let n = 0;
    await expect(arcgisIdentify({ timeoutMs: 1000, fetch: async () => (n++, res(ID_ERR)) }, iq, { retries: 2 })).rejects.toMatchObject({ reason: 'http', permanent: true });
    expect(n).toBe(1);
    let m = 0;
    const out = await arcgisIdentify({ timeoutMs: 1000, fetch: async () => (++m < 3 ? res('{"error":{"code":503,"message":"busy"}}') : res(ID_BLR)) }, iq, { retries: 2 });
    expect(m).toBe(3);
    expect(out.length).toBe(11);
  });

  it('Zeitgrenze je Versuch: hängende Antwort → timeout nach allen Versuchen; Abbruch von außen sofort', async () => {
    let n = 0;
    const hang: EnvDeps['fetch'] = (_u, init) => {
      n++;
      return new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
    };
    await expect(wmsGetFeatureInfo({ timeoutMs: 20, fetch: hang }, q, { retries: 1 })).rejects.toMatchObject({ reason: 'timeout' });
    expect(n).toBe(2);
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 10);
    n = 0;
    await expect(wmsGetFeatureInfo({ timeoutMs: 5000, fetch: hang }, q, { retries: 3, signal: ac.signal })).rejects.toMatchObject({ reason: 'aborted' });
    expect(n).toBe(1);
  });

  it('settleLimited: höchstens n gleichzeitig, Ergebnisse in Eingabereihenfolge', async () => {
    let active = 0;
    let peak = 0;
    const tasks = Array.from({ length: 9 }, (_, i) => async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      if (i === 4) throw new Error('x');
      return i;
    });
    const out = await settleLimited(tasks, 3);
    expect(peak).toBe(3);
    expect(out.map((o) => (o.status === 'fulfilled' ? o.value : 'E'))).toEqual([0, 1, 2, 3, 'E', 5, 6, 7, 8]);
  });
});

describe('Grundriss-Dienst: Rückfall ohne Kartenwerte', () => {
  const g = { centerline: [{ x: 0, y: 0 }, { x: 1, y: 0 }], width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, sideTags: { left: ['street'] }, sideNoise: { left: { levelDbA: 70 } }, sideSun: { left: { hours21Mar: 3 } }, hazards: { floodHQ100: true } };

  it('ohne Nutzerangaben: entfernt nur die Umweltwerte (Tags und Geometrie bleiben)', () => {
    expect(hasEnvironmentValues(g)).toBe(true);
    const s = withoutEnvironmentValues(g);
    expect(hasEnvironmentValues(s)).toBe(false);
    expect(s).toEqual({ centerline: g.centerline, width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, sideTags: { left: ['street'] } });
    expect(g.sideNoise).toBeDefined();
  });

  it('mit Nutzerangaben: deren eigene Werte bleiben, nur die Kartenwerte fallen weg; ohne hinzugefügte Kartenwerte kein Rückfall', () => {
    const user = { ...g, sideNoise: { right: { class: 'moderate' } } };
    delete (user as Partial<typeof g>).sideSun;
    delete (user as Partial<typeof g>).hazards;
    const s = withoutEnvironmentValues(g, user);
    expect(s.sideNoise).toEqual({ right: { class: 'moderate' } });
    expect(s.sideSun).toBeUndefined();
    expect(s.hazards).toBeUndefined();
    expect(addedEnvironmentValues(g, user)).toBe(true);
    expect(addedEnvironmentValues(user, user)).toBe(false);
    expect(addedEnvironmentValues(g)).toBe(true);
    expect(addedEnvironmentValues({ centerline: g.centerline })).toBe(false);
  });
});

describe('Grundriss-Dienst: Block mit Kartenwerten ohne Plan → dieselbe Teilung ohne sie', () => {
  /** Ersatz-Generator: Eingaben mit Kartenwerten (Lnight) liefern keine Variante, ohne liefern sie eine; zeichnet die Lärmangaben auf */
  const calls: string[] = [];
  type G = { centerline: { x: number; y: number }[]; sideNoise?: Record<string, { levelNightDbA?: number }> };
  const mapped = (g: G) => Object.values(g.sideNoise ?? {}).some((v) => v.levelNightDbA !== undefined);
  const stub: FloorplanModule = {
    blocksOfBuilding: (b) => ((b as { detailing: { blocks: G[] } }).detailing.blocks ?? []).map((bl) => ({
      centerline: bl.centerline, width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, ...(bl.sideNoise ? { sideNoise: bl.sideNoise } : {}),
    })),
    blockToGenInputs: (g) => ({ ok: true, split: false, parts: [{ input: { g }, frame: {} }] }),
    combinePlans: (plans, c) => ({ ...plans[0]!, buildingId: c.buildingId, blockIndex: c.blockIndex, attribution: c.attribution }),
    createServerGenerator: () => ({
      generate: (input) => {
        const g = (input as { g: G }).g;
        const env = mapped(g);
        calls.push(`${env ? 'karte' : 'ohne'}:${JSON.stringify(g.sideNoise ?? {})}`);
        const result = new Promise<{ variants: unknown[]; stats: { safetyBrakeHit?: boolean } }>((r) => setTimeout(() => r({ variants: env ? [] : [{ k: 'ohne' }], stats: {} }), 2));
        return { result, onProgress: () => () => {}, cancel: () => {} };
      },
      dispose: () => {},
    }),
    resultToDTO: (r, _f, c) => ({ schema: 'plotra-floorplan/1', buildingId: c.buildingId, blockIndex: c.blockIndex, notice_de: r.variants.length ? null : 'kein Grundriss', attribution: c.attribution, variants: (r.variants as { k: string }[]).map((v) => ({ key: v.k, aborted: false, conform: true })) }),
    placeDTO: <T,>(dto: T): T => structuredClone(dto),
    attributionText: () => null,
    generatorVersion: () => 'test-env-fallback-2',
    IDENTITY_FRAME: {},
  };

  it('erst mit Kartenwerten (kein Plan), dann ohne sie – die eigene Angabe des Nutzers bleibt; ohne Kartenwerte kein Rückfall', async () => {
    setFloorplanOverride(stub);
    const filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-env-fallback-'));
    const ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: 'demo-password-123', cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000, floorplanJobsPerHour: 1000 }, { seed: true });
    try {
      createApp(ctx);
      const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
      ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 500 WHERE id = ?").run(userId);
      const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
      const svc = ctx.floorplans!;
      const run = async (building: Record<string, unknown>, userBuilding: Record<string, unknown>) => {
        calls.length = 0;
        const job = await svc.create({ userId, projectId, building, userBuilding, project: { state: 'SN' } });
        for (let i = 0; i < 300 && ['queued', 'running'].includes(svc.get(job.id)!.status); i++) await new Promise((r) => setTimeout(r, 10));
        return svc.get(job.id)!;
      };
      const blockOf = (sideNoise: unknown, x = 30) => ({ id: `e${x}`, type: 'building', footprint: { type: 'polyline', width: 12 }, detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x, y: 0 }], ...(sideNoise ? { sideNoise } : {}) }] } });
      const user = { right: { class: 'moderate', source_de: 'manuell' } };
      const job = await run(blockOf({ ...user, left: { levelDbA: 78.2, levelNightDbA: 67 } }), blockOf(user));
      expect(calls).toEqual([`karte:${JSON.stringify({ right: user.right, left: { levelDbA: 78.2, levelNightDbA: 67 } })}`, `ohne:${JSON.stringify({ right: user.right })}`]);
      expect(job.blocks[0]!.status).toBe('done');
      expect(job.blocks[0]!.plan!.variants.map((v) => v.key)).toEqual(['ohne']);
      // nur eigene Angaben (keine Kartenwerte hinzugefügt): kein Rückfall, sie bleiben
      const own = await run(blockOf(user, 31), blockOf(user, 31));
      expect(calls).toEqual([`ohne:${JSON.stringify({ right: user.right })}`]);
      expect(own.blocks[0]!.plan!.variants).toHaveLength(1);
    } finally {
      closeContext(ctx);
      setFloorplanOverride(undefined);
      fs.rmSync(filesDir, { recursive: true, force: true });
    }
  });
});
