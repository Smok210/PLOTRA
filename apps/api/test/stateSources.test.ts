// Eignungsprofil Stufe 4 (Dok. 60, Anhang A.10): Denkmal je Land, Bergbau Sachsen, Störfall Hamburg/Saarland, Ländergrenzen. Antworten
// der Dienste live aufgenommen (test/fixtures/stateSources, urls.json: URL → Datei) – nie Live-Dienste in Tests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hazardsForProbes, plotProbes, polygonDistance } from '../src/lib/environment/hazards.js';
import type { EnvDeps } from '../src/lib/environment/types.js';
import { fromLocal, toLocal, type LonLat } from '../src/lib/geo.js';
import { stateAt, statesNear } from '../src/lib/germanStates.js';
import { quietSamplePoints } from '../src/lib/site/siteEnvironment.js';
import {
  MONUMENT_SERVICES, miningOf, monumentGfiUrl, monumentOf, parseStateFeatures, stateProbePoints, stateSourcesForPlot, touchesPlot, type StateFeature,
} from '../src/lib/site/stateSources.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/stateSources');
const URLS = JSON.parse(fs.readFileSync(path.join(DIR, 'urls.json'), 'utf8')) as Record<string, string>;
const CASES = (JSON.parse(fs.readFileSync(path.join(DIR, 'cases.json'), 'utf8')) as { cases: Case[] }).cases;
const fx = (name: string) => fs.readFileSync(path.join(DIR, name), 'utf8');

interface Case {
  name: string;
  at: LonLat;
  monument: { cls: string; names?: string[]; partial?: boolean } | null;
  mining?: string;
  operationM?: number;
  sources?: number;
  seveso?: { distanceM: number; name: string; guidanceDistanceM?: number } | null;
}

/** Antworten aus der Aufnahme; unbekannte URL = Netzfehler (der Test zeigt dann, dass sich die Abfrage geändert hat) */
function recorded(calls: string[] = [], override?: (url: string) => { ok: boolean; status: number; body: string } | null): EnvDeps {
  return {
    timeoutMs: 1000,
    fetch: async (url) => {
      calls.push(url);
      const o = override?.(url);
      if (o) return { ok: o.ok, status: o.status, text: async () => o.body };
      const f = URLS[url];
      if (!f) throw new Error(`keine Aufnahme für ${url.slice(0, 160)}`);
      return { ok: true, status: 200, text: async () => fx(f) };
    },
  };
}

/** Grundstück wie bei der Aufnahme: Quadrat 30 m um den Punkt, Messstellen wie in computePlotEnvironment */
function plotAt(c: LonLat, s = 30) {
  const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => fromLocal({ x: (x! * s) / 2, y: (y! * s) / 2 }, c));
  const loc = ring.map((p) => toLocal(p, c));
  return { ring, loc, probes: stateProbePoints({ x: 0, y: 0 }, quietSamplePoints(loc), c) };
}

describe('Ländergrenzen (BKG VG1000)', () => {
  it('Land am Punkt; Ausland null', () => {
    expect(stateAt([13.7358, 51.0638])).toBe('SN');
    expect(stateAt([9.9921, 53.5507])).toBe('HH');
    expect(stateAt([8.8073, 53.0758])).toBe('HB');
    expect(stateAt([13.4, 52.52])).toBe('BE');
    expect(stateAt([6.99, 49.235])).toBe('SL');
    expect(stateAt([16.37, 48.2])).toBeNull();
  });
  it('nahe der Grenze beide Länder (Puffer), im Landesinneren nur eines', () => {
    expect(statesNear([13.7358, 51.0638]).near).toEqual(['SN']);
    // Potsdam-Babelsberg an der Berliner Stadtgrenze
    const b = statesNear([13.1, 52.4], 3000);
    expect(b.near).toContain('BB');
    expect(b.near).toContain('BE');
  });
});

describe('Antworten lesen', () => {
  it('GeoJSON (ArcGIS-WMS, GeoServer), GML featureMember (deegree) und MapServer-GML', () => {
    const json = parseStateFeatures('{"type":"FeatureCollection","features":[{"type":"Feature","geometry":null,"properties":{"DESIGNATION":"Sachgesamtheit","SITENAME":"Kulturdenkmal Zwinger (Sachgesamtheit) [Sachgesamtheit Zwinger]"},"layerName":"Kulturdenkmale_Flaeche"}]}');
    expect(json).toEqual([{ layer: 'Kulturdenkmale_Flaeche', props: { DESIGNATION: 'Sachgesamtheit', SITENAME: 'Kulturdenkmal Zwinger (Sachgesamtheit) [Sachgesamtheit Zwinger]' } }]);
    const gml = parseStateFeatures('<FeatureCollection xmlns:gml="g"><gml:featureMember><app:einzeldenkmale fid="1"><app:d_5202>Rathaus &amp; Ratskeller</app:d_5202><app:typ>Einzeldenkmal</app:typ></app:einzeldenkmale></gml:featureMember></FeatureCollection>');
    expect(gml).toEqual([{ layer: 'einzeldenkmale', props: { d_5202: 'Rathaus & Ratskeller', typ: 'Einzeldenkmal' } }]);
    const ms = parseStateFeatures('<msGMLOutput><bga_layer><gml:name>x</gml:name><bga_feature><gml:boundedBy><gml:Box><gml:coordinates>1,2 3,4</gml:coordinates></gml:Box></gml:boundedBy><flaechentyp>Bauliche Gesamtanlage</flaechentyp></bga_feature></bga_layer></msGMLOutput>');
    expect(ms).toEqual([{ layer: 'bga', props: { flaechentyp: 'Bauliche Gesamtanlage' } }]);
    expect(parseStateFeatures('{"type":"FeatureCollection"}')).toEqual([]);
    expect(parseStateFeatures('<ServiceExceptionReport><ServiceException>x</ServiceException></ServiceExceptionReport>')).toBeNull();
    expect(parseStateFeatures('<html>Wartungsarbeiten</html>')).toBeNull();
  });

  it('Einordnung je Land: Einzeldenkmal = monument, Bereich = area', () => {
    const svc = (s: string) => MONUMENT_SERVICES.find((d) => d.state === s)!;
    const f = (layer: string, props: Record<string, string>): StateFeature => ({ layer, props });
    expect(svc('SN').classify(f('Kulturdenkmale_Flaeche', { DESIGNATION: 'Gartendenkmal', SITENAME: 'Kulturdenkmal Zwinger (Sachgesamtheit); Zwingerhof [Einzeldenkmal der Sachgesamtheit]' }))).toBe('monument');
    expect(svc('SN').classify(f('Kulturdenkmale_Flaeche', { DESIGNATION: 'Sachgesamtheit', SITENAME: 'Kulturdenkmal Zwinger [Sachgesamtheit Zwinger]' }))).toBe('area');
    expect(svc('ST').classify(f('Denkmalbereich', { Denkmaltyp: 'Denkmalbereich' }))).toBe('area');
    expect(svc('ST').classify(f('Baudenkmal', { Denkmaltyp: 'Baudenkmal' }))).toBe('monument');
    expect(svc('HE').classify(f('flaechendenkmal', { siteDesignation: 'flaechendenkmal', designationLegalDefinition: 'gesamtanlageHE' }))).toBe('area');
    expect(svc('HB').classify(f('ensembles', {}))).toBe('area');
    expect(svc('RP').classify(f('edm_flaechen', { flaechentyp: 'Einzeldenkmal' }))).toBe('monument');
    expect(svc('RP').classify(f('denkmalzonen', {}))).toBe('area');
    expect(svc('SL').classify(f('Baudenkmale', { text_1: 'Kappenstraße 14, Wohnhaus (Ensemblebestandteil im Ensemble X)' }))).toBe('area');
    expect(svc('SH').classify(f('ProtectedSite', { _href: '…/StateLegalDefinitionsDesignationRecordValue/denkmalbereichSH' }))).toBe('area');
    expect(svc('BB').classify(f('Denkmal-mit-Flaechencharakter', {}))).toBe('area');
    expect(svc('TH').classify(f('PS_alkis', { siteName: 'Altstadt', siteProtectionClassification: 'cultural' }))).toBe('area');
    expect(svc('TH').classify(f('PS_alkis', { siteName: 'Dom', siteProtectionClassification: 'cultural' }))).toBe('monument');
    expect(svc('TH').classify(f('PS_alkis', { siteName: 'Wald', siteProtectionClassification: 'natureConservation' }))).toBeNull();
  });

  it('Einzeldenkmal geht vor Bereich; kein Treffer bei teilweise erfasstem Dienst ist keine Aussage', () => {
    const sn = MONUMENT_SERVICES.find((d) => d.state === 'SN')!;
    const he = MONUMENT_SERVICES.find((d) => d.state === 'HE')!;
    const area = { layer: 'Kulturdenkmale_Flaeche', props: { DESIGNATION: 'Sachgesamtheit', SITENAME: 'Kulturdenkmal A [Sachgesamtheit A]' } };
    const single = { layer: 'Kulturdenkmale_Punkte', props: { DESIGNATION: 'Kulturdenkmal', SITENAME: 'Kulturdenkmal B [Wohnhaus]' } };
    expect(monumentOf([{ def: sn, features: [area, single] }]).cls).toBe('monument');
    expect(monumentOf([{ def: sn, features: [area] }])).toMatchObject({ cls: 'area', names: ['A'] });
    expect(monumentOf([{ def: he, features: [] }])).toMatchObject({ cls: 'none', partial: true });
    expect(monumentOf([{ def: sn, features: [] }]).partial).toBeUndefined();
  });

  it('Abfrage-URL: EPSG:3857 ±3 m (Saarland ±8 m), Brandenburg CRS:84', () => {
    const sn = new URL(monumentGfiUrl(MONUMENT_SERVICES.find((d) => d.state === 'SN')!.query as never, [13.7416, 51.0519]));
    expect(sn.searchParams.get('CRS')).toBe('EPSG:3857');
    const b = sn.searchParams.get('BBOX')!.split(',').map(Number);
    expect(b[2]! - b[0]!).toBeCloseTo(6, 3);
    expect(sn.searchParams.get('INFO_FORMAT')).toBe('application/geo+json');
    const sl = new URL(monumentGfiUrl(MONUMENT_SERVICES.find((d) => d.state === 'SL')!.query as never, [6.99, 49.23]));
    const bs = sl.searchParams.get('BBOX')!.split(',').map(Number);
    expect(bs[2]! - bs[0]!).toBeCloseTo(16, 3);
    const bb = new URL(monumentGfiUrl(MONUMENT_SERVICES.find((d) => d.state === 'BB')!.query as never, [12.5674, 52.4152]));
    expect(bb.searchParams.get('CRS')).toBe('CRS:84');
    expect(Number(bb.searchParams.get('BBOX')!.split(',')[0])).toBeCloseTo(12.5674, 3);
  });
});

describe('Geometrie am Grundstück', () => {
  const c: LonLat = [10, 53.5];
  const { loc, probes } = plotAt(c, 40);
  const probesLoc = probes.map((p) => toLocal(p, c));
  const sq = (cx: number, cy: number, s: number): LonLat[] => [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([x, y]) => fromLocal({ x: cx + (x! * s) / 2, y: cy + (y! * s) / 2 }, c));
  it('Fläche mit Messstelle oder Ecke innen berührt; Nachbar an der gemeinsamen Grenze nicht', () => {
    expect(touchesPlot([sq(0, 0, 10)], loc, probesLoc, c)).toBe(true);
    expect(touchesPlot([sq(12, 12, 6)], loc, probesLoc, c)).toBe(true);
    // Nachbarhaus östlich, Westkante genau auf der Grenze (x = 20)
    expect(touchesPlot([sq(30, 0, 20)], loc, probesLoc, c)).toBe(false);
    expect(touchesPlot([sq(30, 0, 20)], loc, probesLoc, c, 5)).toBe(true);
    expect(touchesPlot([[fromLocal({ x: 5, y: 5 }, c)]], loc, probesLoc, c)).toBe(true);
  });
  it('Abstand Fläche ↔ Grundflächen (Saarland-Störfall): 0 bei Überlappung, sonst Kantenabstand', () => {
    const plot = [loc];
    expect(polygonDistance(sq(0, 0, 10).map((p) => toLocal(p, c)), plot)).toBe(0);
    expect(polygonDistance(sq(60, 0, 20).map((p) => toLocal(p, c)), plot)).toBeCloseTo(30, 0);
  });
});

describe('Bergbau Sachsen: Klassen', () => {
  const f = (layer: string, props: Record<string, string> = {}): StateFeature => ({ layer, props });
  it('Hohlraum vor Baubeschränkung vor aktivem Betrieb vor Bewilligung; Erlaubnis zählt nicht', () => {
    expect(miningOf([f('unterirdischehohlraeume')], [], [], []).cls).toBe('cavity');
    expect(miningOf([], [f('Baubeschraenkungsgebiete', { feldname: 'Zwickau-Ost' })], [], [])).toMatchObject({ cls: 'restriction', names: ['Baubeschränkungsgebiet Zwickau-Ost'] });
    expect(miningOf([], [], [], [{ f: f('Hauptbetriebsplangrenzen', { status: 'Aktiv', betriebsna: 'Kiesgrube' }), d: 120 }])).toMatchObject({ cls: 'operation', operationM: 120 });
    expect(miningOf([], [], [], [{ f: f('Hauptbetriebsplangrenzen', { status: 'Eingestellt' }), d: 50 }]).cls).toBe('none');
    expect(miningOf([], [], [f('Bergbauberechtigungen', { kategorie: 'BWE', feldesname: 'Kaolin' })], [])).toMatchObject({ cls: 'permit', names: ['Bergwerkseigentum Kaolin'] });
    expect(miningOf([], [], [f('Bergbauberechtigungen', { kategorie: 'ERL', feldesname: 'Dresden-Heidenau' })], []).cls).toBe('none');
  });
});

describe('Landesdienste am Grundstück (Aufnahmen 19.11.2026)', () => {
  for (const c of CASES) {
    it(`${c.name}`, async () => {
      const { ring, loc, probes } = plotAt(c.at);
      const r = await stateSourcesForPlot(ring, probes, recorded());
      if (c.sources !== undefined) expect(r.sources).toHaveLength(c.sources);
      expect(r.sources.every((s) => s.ok)).toBe(true);
      if (c.monument === null) expect(r.monument).toBeUndefined();
      else {
        expect(r.monument?.cls).toBe(c.monument.cls);
        if (c.monument.names) expect(r.monument?.names).toEqual(c.monument.names);
        expect(!!r.monument?.partial).toBe(!!c.monument.partial);
      }
      if (c.mining) expect(r.mining?.cls).toBe(c.mining);
      else expect(r.mining).toBeUndefined();
      if (c.operationM !== undefined) expect(r.mining?.operationM).toBe(c.operationM);
      if (c.seveso !== undefined) {
        const hz = await hazardsForProbes(plotProbes(loc, c.at), c.at, recorded());
        if (c.seveso === null) {
          expect(hz.value?.seveso).toBeUndefined();
          expect(hz.sources.some((s) => /stoerfall/.test(s.id))).toBe(false);
        } else expect(hz.value?.seveso).toEqual(c.seveso);
      }
    });
  }

  it('Ausfall eines Denkmaldienstes: Quelle mit Grund, kein Ergebnis; Treffer anderer Dienste zählen weiter', async () => {
    const { ring, probes } = plotAt([13.7416, 51.0519]);
    const r = await stateSourcesForPlot(ring, probes, recorded([], (u) => (u.includes('iwms_gsz_schutzgebiete') ? { ok: false, status: 503, body: '' } : null)));
    expect(r.monument).toBeUndefined();
    expect(r.sources.find((s) => s.id === 'denkmal-sn')).toMatchObject({ ok: false, reason_de: 'HTTP 503' });
    expect(r.mining?.cls).toBe('none');
  });

  it('Wartungsseite statt Antwort gilt als Ausfall (nicht als „kein Denkmal“)', async () => {
    const { ring, probes } = plotAt([11.6346, 52.1247]);
    const r = await stateSourcesForPlot(ring, probes, recorded([], (u) => (u.includes('sachsen-anhalt') ? { ok: true, status: 200, body: '<html><body>Wartungsarbeiten</body></html>' } : null)));
    expect(r.monument).toBeUndefined();
    expect(r.sources[0]).toMatchObject({ id: 'denkmal-st', ok: false });
  });

  it('Bergbaudienst fällt aus: Bergbau fehlt, Denkmal bleibt', async () => {
    const { ring, probes } = plotAt([12.49, 50.72]);
    const r = await stateSourcesForPlot(ring, probes, recorded([], (u) => (u.includes('berechtsamskarte') ? { ok: false, status: 500, body: '' } : null)));
    expect(r.mining).toBeUndefined();
    expect(r.monument?.cls).toBe('none');
  });
});
