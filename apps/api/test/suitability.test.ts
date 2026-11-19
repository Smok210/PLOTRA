/**
 * Eignungsprofil (Dok. 60, Stufe 1): Kurven, Datenbasis, Ausschlussgründe, Profilgewichte (rein, Fixtures) und die Route
 * GET/PUT /api/suitability (Standort-Plan aus Fixtures, Umweltdienste eingespielt – nie Live-Dienste in Tests).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import type { EnvSource } from '../src/lib/environment/types.js';
import { localFrame } from '../src/lib/site/geo.js';
import type { RawPlanFeatures } from '../src/lib/site/mapTypes.js';
import type { OsmElement } from '../src/lib/site/poi.js';
import { cachedSiteAnalysis, SITE_REVISION, sitePoint } from '../src/lib/site/index.js';
import { plotNoiseOf, setSiteEnvironmentDepsOverride } from '../src/lib/site/siteEnvironment.js';
import { setSiteMapDepsOverride } from '../src/lib/site/siteMap.js';
import {
  computeProfile,
  computeSuitability,
  curveScore,
  monumentClass,
  natureClass,
  PROFILES,
  SUITABILITY_PROFILE_IDS,
  waterZoneClass,
  type LocationInputs,
  type PlotEnvironment,
  type SuitabilityInputs,
  type SuitabilityMark,
  type SuitabilityProfile,
  type SuitabilityResponse,
} from '../src/lib/site/suitability.js';
import type { Planning, PlanningHit } from '../src/lib/site/types.js';
import { DEMO_EMAIL } from '../src/seed.js';

/* ------------------------------------------------------------------ */
/* Fixtures                                                           */
/* ------------------------------------------------------------------ */

const target = (length: number, name = 'Ziel') => ({ length, minutes: Math.max(1, Math.round(length / 80)), poiId: `n${length}`, name });

function location(over: Partial<LocationInputs> = {}): LocationInputs {
  return {
    nearest: {
      kita: target(400),
      primary_school: target(600),
      playground: target(250),
      park: target(300),
      supermarket: target(300),
      gp: target(400),
      pharmacy: target(400),
      doctor: target(800),
      rail: target(400),
      culture: target(800),
      carsharing: target(300),
    },
    stop: { net: 150, kind: 'tram', name: 'Markt' },
    supplyWithinWalk: 6,
    greenShare500: 0.3,
    radius: 1600,
    source: { id: 'site-map', name: 'OpenStreetMap, eigene Wegeberechnung' },
    ...over,
  };
}

const ok = (id: string): EnvSource => ({ id, name_de: id, attribution: '', ok: true });
const SN_SOURCES = ['hazards-bfg', 'hazards-sn-ueg', 'hazards-starkregen', 'hazards-radon', 'hazards-sn-stoerfall', 'uba-noise'].map(ok);

function environment(over: Partial<PlotEnvironment> = {}): PlotEnvironment {
  return {
    revision: 102,
    computedAt: new Date().toISOString(),
    hazards: { floodHQ100: false, floodHQextrem: false, floodDesignated: false, radon: { potential: 10, precautionArea: false } },
    noise: { lden: null, lnight: null, coverage: 'agglomeration', agglomeration: 'Dresden' },
    sources: SN_SOURCES,
    ...over,
  };
}

const CHECKED_ALL: Planning['checked'] = [
  { layerId: 'germany-protected-areas', layerName: 'Naturschutzgebiete (NSG, FFH, Vogelschutz)', ok: true },
  { layerId: 'germany-water-protection-areas-bfg', layerName: 'Wasserschutzgebiete', ok: true },
  { layerId: 'by-denkmal', layerName: 'Denkmäler Bayern', ok: true },
];
const hit = (layerId: string, label: string, sublayer?: string, details: { key: string; value: string }[] = []): PlanningHit => ({ layerId, layerName: layerId, group: 'protection', label, details, ...(sublayer ? { sublayer } : {}) });

function inputs(over: Partial<SuitabilityInputs> = {}): SuitabilityInputs {
  return { location: location(), environment: environment(), planning: { hits: [], checked: CHECKED_ALL }, ...over };
}

/** Altlasten fehlen immer (keine Quelle): als geprüft markiert, damit eine Gesamtnote möglich ist */
const CONTAMINATION_CHECKED = new Map([['contamination', { kind: 'missing', at: '2026-11-19T10:00:00Z', by: 'Demo' } as SuitabilityMark]] as const);

const area = (p: SuitabilityProfile, id: string) => p.subAreas.find((a) => a.id === id)!;
const crit = (p: SuitabilityProfile, id: string) => p.subAreas.flatMap((a) => a.criteria).find((c) => c.id === id)!;

/* ------------------------------------------------------------------ */
/* Kurven und Tabellen                                                */
/* ------------------------------------------------------------------ */

describe('Kurven', () => {
  const c = [[600, 100], [1500, 0]] as const;
  it('stückweise linear, außerhalb waagrecht', () => {
    expect(curveScore(c, 0)).toBe(100);
    expect(curveScore(c, 600)).toBe(100);
    expect(curveScore(c, 1050)).toBe(50);
    expect(curveScore(c, 1500)).toBe(0);
    expect(curveScore(c, 9999)).toBe(0);
  });
  it('mehrere Stützpunkte, steigende Kurven', () => {
    const lden = PROFILES.family.environment.find((d) => d.id === 'noise_lden')!.curve!;
    expect(curveScore(lden, 55)).toBe(100);
    expect(curveScore(lden, 62.5)).toBe(60);
    expect(curveScore(lden, 80)).toBe(0);
    const supply = PROFILES.compact.location.find((d) => d.id === 'supply_mix')!.curve!;
    expect(curveScore(supply, 3)).toBe(50);
  });
  it('Gewichte je Teilbereich summieren sich auf 100, Teilbereiche in der Gesamtnote ebenso', () => {
    for (const id of SUITABILITY_PROFILE_IDS) {
      const p = PROFILES[id];
      for (const a of ['location', 'environment', 'risks'] as const) expect(p[a].reduce((s, d) => s + d.weight, 0)).toBe(100);
      expect(p.weights.location + p.weights.environment + p.weights.risks).toBe(100);
    }
  });
  it('Profile unterscheiden sich: kompakt gewichtet Lage stärker, Senioren haben Arzt und Apotheke', () => {
    expect(PROFILES.compact.weights.location).toBeGreaterThan(PROFILES.family.weights.location);
    expect(PROFILES.family.location.map((d) => d.id)).toContain('primary_school');
    expect(PROFILES.senior.location.map((d) => d.id)).toEqual(expect.arrayContaining(['gp', 'pharmacy']));
    expect(PROFILES.compact.location.map((d) => d.id)).not.toContain('kita');
  });
});

/* ------------------------------------------------------------------ */
/* Datenbasis und Gesamtnote                                          */
/* ------------------------------------------------------------------ */

describe('Datenbasis, Gesamtnote', () => {
  it('alle Daten gut (Bayern mit Denkmaldaten): volle Noten, Gesamtnote nach Profil', () => {
    const inp = inputs({ environment: environment({ sources: [...SN_SOURCES.filter((s) => s.id !== 'hazards-sn-ueg'), ok('hazards-by-ueg')] }) });
    const all = computeSuitability(inp, CONTAMINATION_CHECKED);
    const fam = all.family;
    expect(area(fam, 'location').score).toBe(100);
    expect(area(fam, 'environment').score).toBe(100);
    // Altlasten fehlen (5 von 100): Teilnote aus den übrigen, Datenbasis 95 %
    expect(area(fam, 'risks').dataBasis).toBeCloseTo(0.95, 3);
    expect(area(fam, 'risks').score).toBe(100);
    expect(fam.blocks).toEqual([]);
    expect(fam.score).toBe(100);
    expect(area(fam, 'planning')).toMatchObject({ later: true, score: null, weight: 0 });
  });

  it('fehlende Werte werden aus der Gewichtung genommen und benannt; Beiträge summieren sich zur Teilnote', () => {
    const inp = inputs({ environment: environment({ noise: undefined, sources: SN_SOURCES.map((s) => (s.id === 'uba-noise' ? { ...s, ok: false, reason_de: 'HTTP 500' } : s)) }) });
    const fam = computeProfile('family', inp, CONTAMINATION_CHECKED);
    const env = area(fam, 'environment');
    expect(crit(fam, 'noise_lden')).toMatchObject({ score: null, points: null, missing: 'service-failed' });
    // nur Grün mit Daten (35 von 100) → vorläufig, Note = Grün allein
    expect(env.dataBasis).toBeCloseTo(0.35, 3);
    expect(env.provisional).toBe(true);
    expect(env.score).toBe(100);
    expect(fam.blocks).toContainEqual({ reason: 'provisional', subArea: 'environment' });
    expect(fam.score).toBeNull();
    const loc = area(fam, 'location');
    const sum = loc.criteria.reduce((s, c) => s + (c.points ?? 0), 0);
    expect(Math.round(sum)).toBe(loc.score);
  });

  it('Lage: Ziel außerhalb des Ausschnitts ist ein echter Wert (Note 0), kein fehlender', () => {
    const loc = location();
    delete loc.nearest.kita;
    const fam = computeProfile('family', inputs({ location: loc }), CONTAMINATION_CHECKED);
    expect(crit(fam, 'kita')).toMatchObject({ value: null, valueClass: 'none-in-area', score: 0 });
    expect(area(fam, 'location').dataBasis).toBe(1);
    expect(area(fam, 'location').score).toBe(80);
  });

  it('Lärm unter der Kartierungsschwelle: volle Note mit Kennzeichen; laute Straße zieht ab', () => {
    const quiet = computeProfile('family', inputs(), CONTAMINATION_CHECKED);
    expect(crit(quiet, 'noise_lden')).toMatchObject({ value: 55, below: true, score: 100 });
    const loud = computeProfile('family', inputs({ environment: environment({ noise: { lden: 70, lnight: 60, coverage: 'agglomeration' } }) }), CONTAMINATION_CHECKED);
    expect(crit(loud, 'noise_lden').score).toBe(20);
    expect(crit(loud, 'noise_lnight').score).toBe(40);
    // kompakt rechnet Lärm milder
    const compact = computeProfile('compact', inputs({ environment: environment({ noise: { lden: 70, lnight: 60, coverage: 'agglomeration' } }) }), CONTAMINATION_CHECKED);
    expect(crit(compact, 'noise_lden').score).toBeGreaterThan(crit(loud, 'noise_lden').score!);
  });

  it('Gesamtnote ist der gewichtete Mittelwert der Teilnoten des Profils', () => {
    const inp = inputs({ environment: environment({ noise: { lden: 65, lnight: 55, coverage: 'agglomeration' } }) });
    for (const id of SUITABILITY_PROFILE_IDS) {
      const p = computeProfile(id, inp, CONTAMINATION_CHECKED);
      const w = PROFILES[id].weights;
      const expected = Math.round((w.location * area(p, 'location').score! + w.environment * area(p, 'environment').score! + w.risks * area(p, 'risks').score!) / 100);
      expect(p.score).toBe(expected);
    }
  });

  it('ohne Umweltdaten (abgeschaltet): Umwelt vorläufig, Hochwasser und Störfall fehlen → nicht bewertbar', () => {
    const p = computeProfile('family', inputs({ environment: null, environmentMissing: 'service-off' }));
    expect(crit(p, 'flood').missing).toBe('service-off');
    expect(p.blocks).toEqual(expect.arrayContaining([{ reason: 'missing', criterion: 'flood' }, { reason: 'missing', criterion: 'seveso' }, { reason: 'missing', criterion: 'contamination' }, { reason: 'provisional', subArea: 'environment' }]));
    expect(p.score).toBeNull();
  });

  it('Hochwasser-Rückfall: Punktabfrage der Standortanalyse, wenn die Umweltdaten fehlen', () => {
    const planning = { hits: [], checked: [...CHECKED_ALL, { layerId: 'saxony-flood-zones', layerName: 'Überschwemmungsgebiete Sachsen', ok: true }] };
    const p = computeProfile('family', inputs({ environment: null, environmentMissing: 'service-off', planning }));
    expect(crit(p, 'flood')).toMatchObject({ valueClass: 'none', score: 100 });
    expect(crit(p, 'flood').source?.id).toBe('planning-flood');
  });
});

/* ------------------------------------------------------------------ */
/* Ausschlussgründe                                                   */
/* ------------------------------------------------------------------ */

describe('Ausschlussgründe', () => {
  it('festgesetztes Überschwemmungsgebiet: Befund sperrt die Gesamtnote, bis er geprüft ist', () => {
    const inp = inputs({ environment: environment({ hazards: { floodHQ100: true, floodHQextrem: true, floodDesignated: true, radon: { potential: 10, precautionArea: false } } }) });
    const p = computeProfile('family', inp, CONTAMINATION_CHECKED);
    expect(crit(p, 'flood')).toMatchObject({ valueClass: 'designated', score: 0, exclusion: { kind: 'found', checked: false } });
    expect(p.blocks).toEqual([{ reason: 'exclusion', criterion: 'flood' }]);
    expect(p.score).toBeNull();
    const marks = new Map(CONTAMINATION_CHECKED);
    marks.set('flood', { kind: 'found', at: '2026-11-19T11:00:00Z', by: 'Demo' });
    const q = computeProfile('family', inp, marks);
    expect(crit(q, 'flood').exclusion).toMatchObject({ kind: 'found', checked: true, checkedBy: 'Demo' });
    expect(q.blocks).toEqual([]);
    // der Befund zählt in der Teilnote weiter (Note 0, Gewicht 30)
    expect(area(q, 'risks').score).toBeLessThan(80);
    expect(q.score).not.toBeNull();
  });

  it('HQ100 ohne Landesdienst: Festsetzung unbekannt → Ausschlussgrund zur Prüfung; mit Landesdienst „nicht festgesetzt“ nur Abzug', () => {
    const open = computeProfile('family', inputs({ environment: environment({ hazards: { floodHQ100: true, floodHQextrem: true }, sources: SN_SOURCES.filter((s) => s.id !== 'hazards-sn-ueg') }) }), CONTAMINATION_CHECKED);
    expect(crit(open, 'flood')).toMatchObject({ valueClass: 'hq100-open', exclusion: { kind: 'found' } });
    const area100 = computeProfile('family', inputs({ environment: environment({ hazards: { floodHQ100: true, floodHQextrem: true, floodDesignated: false } }) }), CONTAMINATION_CHECKED);
    expect(crit(area100, 'flood')).toMatchObject({ valueClass: 'hq100', score: 15 });
    expect(crit(area100, 'flood').exclusion).toBeUndefined();
    const extreme = computeProfile('family', inputs({ environment: environment({ hazards: { floodHQ100: false, floodHQextrem: true, floodDesignated: false } }) }), CONTAMINATION_CHECKED);
    expect(crit(extreme, 'flood')).toMatchObject({ valueClass: 'extreme', score: 60 });
  });

  it('eine Markierung gilt nur für ihre Art (geprüftes Fehlen deckt keinen späteren Befund)', () => {
    const marks = new Map(CONTAMINATION_CHECKED);
    marks.set('flood', { kind: 'missing', at: '2026-11-19T11:00:00Z' });
    const inp = inputs({ environment: environment({ hazards: { floodHQ100: true, floodDesignated: true } }) });
    const p = computeProfile('family', inp, marks);
    expect(crit(p, 'flood').exclusion).toMatchObject({ kind: 'found', checked: false });
    expect(p.blocks).toContainEqual({ reason: 'exclusion', criterion: 'flood' });
  });

  it('Störfall: unter 200 m Ausschlussgrund, darüber Kurve; außerhalb Sachsens fehlt er (nicht bewertbar)', () => {
    const near = computeProfile('family', inputs({ environment: environment({ hazards: { ...environment().hazards, seveso: { distanceM: 150 } } }) }), CONTAMINATION_CHECKED);
    expect(crit(near, 'seveso')).toMatchObject({ value: 150, score: 0, exclusion: { kind: 'found', checked: false } });
    const mid = computeProfile('family', inputs({ environment: environment({ hazards: { ...environment().hazards, seveso: { distanceM: 850 } } }) }), CONTAMINATION_CHECKED);
    expect(crit(mid, 'seveso')).toMatchObject({ score: 50 });
    expect(crit(mid, 'seveso').exclusion).toBeUndefined();
    const none = computeProfile('family', inputs(), CONTAMINATION_CHECKED);
    expect(crit(none, 'seveso')).toMatchObject({ valueClass: 'none', score: 100 });
    const elsewhere = computeProfile('family', inputs({ environment: environment({ sources: SN_SOURCES.filter((s) => s.id !== 'hazards-sn-stoerfall') }) }), CONTAMINATION_CHECKED);
    expect(crit(elsewhere, 'seveso')).toMatchObject({ missing: 'not-in-state', exclusion: { kind: 'missing', checked: false } });
    expect(elsewhere.blocks).toContainEqual({ reason: 'missing', criterion: 'seveso' });
  });

  it('Denkmal: ohne Landesdienst fehlt er (Sachsen) → nicht bewertbar, bis die Prüfung bestätigt ist', () => {
    const planning = { hits: [], checked: CHECKED_ALL.filter((c) => c.layerId !== 'by-denkmal') };
    const p = computeProfile('family', inputs({ planning }), CONTAMINATION_CHECKED);
    expect(crit(p, 'monument')).toMatchObject({ missing: 'not-in-state', exclusion: { kind: 'missing', checked: false } });
    expect(p.blocks).toEqual([{ reason: 'missing', criterion: 'monument' }]);
    const marks = new Map(CONTAMINATION_CHECKED);
    marks.set('monument', { kind: 'missing', at: '2026-11-19T11:00:00Z' });
    expect(computeProfile('family', inputs({ planning }), marks).score).not.toBeNull();
  });

  it('Altlasten fehlen immer: ohne Markierung keine Gesamtnote', () => {
    const p = computeProfile('family', inputs());
    expect(crit(p, 'contamination')).toMatchObject({ missing: 'not-available', exclusion: { kind: 'missing', checked: false } });
    expect(p.blocks).toEqual([{ reason: 'missing', criterion: 'contamination' }]);
  });

  it('Schutzgebiete, Wasserschutz, Denkmal aus den Treffern der Standortanalyse', () => {
    expect(natureClass([hit('germany-protected-areas', 'Elbhänge', 'Naturschutzgebiete')])).toBe('nsg');
    expect(natureClass([hit('germany-protected-areas', 'Elbtal', 'Fauna_Flora_Habitat_Gebiete')])).toBe('natura2000');
    expect(waterZoneClass([hit('w', 'WSG Hosterwitz', undefined, [{ key: 'ZONE', value: 'Zone III' }])])).toBe('zone-3');
    expect(waterZoneClass([hit('w', 'WSG Hosterwitz', undefined, [{ key: 'Schutzzone', value: 'Zone II' }])])).toBe('zone-1-2');
    expect(waterZoneClass([hit('w', 'WSG Hosterwitz')])).toBe('zone-unknown');
    expect(monumentClass([hit('be-denkmal', 'Wohnanlage', 'e_denkmalbereich_ensemble')])).toBe('area');
    expect(monumentClass([hit('by-denkmal', 'Wohnhaus', 'einzeldenkmalO')])).toBe('monument');
    const nsg = computeProfile('senior', inputs({ planning: { hits: [hit('germany-protected-areas', 'Elbhänge', 'Naturschutzgebiete')], checked: CHECKED_ALL } }), CONTAMINATION_CHECKED);
    expect(crit(nsg, 'nature')).toMatchObject({ valueClass: 'nsg', exclusion: { kind: 'found', checked: false } });
    const ffh = computeProfile('senior', inputs({ planning: { hits: [hit('germany-protected-areas', 'Elbtal', 'Fauna_Flora_Habitat_Gebiete')], checked: CHECKED_ALL } }), CONTAMINATION_CHECKED);
    expect(crit(ffh, 'nature')).toMatchObject({ valueClass: 'natura2000', score: 40 });
    expect(ffh.blocks).toEqual([]);
  });

  it('Radonvorsorgegebiet deckelt die Note', () => {
    const p = computeProfile('family', inputs({ environment: environment({ hazards: { floodHQ100: false, floodDesignated: false, radon: { potential: 15, precautionArea: true } } }) }), CONTAMINATION_CHECKED);
    expect(crit(p, 'radon')).toMatchObject({ value: 15, valueClass: 'precaution', score: 40 });
  });
});

describe('Lärm am Grundstücksrand', () => {
  it('energetische Summe der Quellen (Klassenobergrenzen); ohne Kartierung null', () => {
    const lv = { road: { lden: { metric: 'lden' as const, lo: 70, hi: 74, open: false, db: 74 }, lnight: { metric: 'lnight' as const, lo: 60, hi: 64, open: false, db: 64 } }, rail: { lden: { metric: 'lden' as const, lo: 70, hi: 74, open: false, db: 74 } } };
    const n = plotNoiseOf(lv, { coverage: 'agglomeration', agglomeration: 'Dresden' });
    expect(n.lden).toBeCloseTo(77, 0);
    expect(n.lnight).toBe(64);
    expect(plotNoiseOf({}, { coverage: 'major-sources' })).toMatchObject({ lden: null, lnight: null, coverage: 'major-sources' });
  });
});

/* ------------------------------------------------------------------ */
/* Route                                                              */
/* ------------------------------------------------------------------ */

const ORIGIN: [number, number] = [13.74, 51.05];
const frame = localFrame(ORIGIN);
const ll = (x: number, y: number): [number, number] => {
  const p = frame.from({ x, y });
  return [Math.round(p[0] * 1e7) / 1e7, Math.round(p[1] * 1e7) / 1e7];
};
const PLOT: [number, number][] = [ll(-20, -20), ll(20, -20), ll(20, 20), ll(-20, 20)];

function town(): { raw: RawPlanFeatures; elements: OsmElement[] } {
  const raw: RawPlanFeatures = { buildings: [], ways: [], rail: [], water: [], waterLines: [], green: [], trees: [], osmDate: '2026-11-15' };
  let id = 1;
  const c = Array.from({ length: 9 }, (_, i) => -400 + i * 100);
  for (const y of c) for (let i = 1; i < c.length; i++) raw.ways.push({ id: id++, pts: [ll(c[i - 1]!, y), ll(c[i]!, y)], cls: 'residential', foot: true, bike: true });
  for (const x of c) for (let i = 1; i < c.length; i++) raw.ways.push({ id: id++, pts: [ll(x, c[i - 1]!), ll(x, c[i]!)], cls: 'residential', foot: true, bike: true });
  const sq = (cx: number, cy: number, h: number) => [ll(cx - h, cy - h), ll(cx + h, cy - h), ll(cx + h, cy + h), ll(cx - h, cy + h)];
  raw.green.push({ ring: sq(-150, -150, 45), kind: 'park', name: 'Stadtpark' });
  const node = (oid: number, x: number, y: number, tags: Record<string, string>): OsmElement => {
    const [lon, lat] = ll(x, y);
    return { type: 'node', id: oid, lon, lat, tags };
  };
  return {
    raw,
    elements: [node(1, 100, 30, { highway: 'bus_stop', name: 'Rathaus' }), node(2, -200, 100, { amenity: 'kindergarten', name: 'Kita Sonnenschein' }), node(3, 5, 300, { shop: 'supermarket', name: 'Markt' })],
  };
}

/** eingespielte Antworten der Umweltdienste: überall „kein Treffer“ (Sachsen), Lärmkarte Straße 60–64 dB Lden */
function fakeEnvFetch(url: string): Promise<{ ok: boolean; status: number; text(): Promise<string> }> {
  const body = (s: string) => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(s) });
  if (url.includes('datahub.uba.de')) {
    if (url.includes('all%3A2200')) return body(JSON.stringify({ results: [{ layerName: 'Ballungsraeume_BZ', attributes: { applicableSource: 'agglomerationRoad', agglomerationName_localName: 'Dresden' } }] }));
    if (url.includes('all%3A4210')) return body(JSON.stringify({ results: [{ layerName: 'LK_BLR_road_Den', attributes: { 'Lärmpegelklasse': 'Lden6064' } }, { layerName: 'LK_BLR_road_Night', attributes: { 'Lärmpegelklasse': 'Lnight5054' } }] }));
    return body(JSON.stringify({ results: [] }));
  }
  if (url.includes('bafg.de')) return body('<FeatureInfoResponse></FeatureInfoResponse>');
  if (url.includes('imis.bfs.de') && url.includes('radonpotential')) return body(JSON.stringify({ features: [{ properties: { grp_pb_: 30 } }] }));
  return body(JSON.stringify({ features: [] }));
}

describe('API /api/suitability', () => {
  const PASSWORD = 'demo-password-123';
  let ctx: Ctx;
  let app: ReturnType<typeof createApp>;
  let token: string;
  let filesDir: string;
  let projectId: string;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-suitability-'));
    ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', codePer15Min: 1e6, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6 }, { seed: true });
    app = createApp(ctx);
    token = (await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200)).body.accessToken;
    projectId = (await request(app).get('/api/project').set(auth()).expect(200)).body[0]._id;
    ctx.db.prepare("UPDATE evaluations SET plotra_objects = '[]' WHERE project_id = ?").run(projectId);
    ctx.db.prepare('UPDATE projects SET property = ? WHERE id = ?').run(JSON.stringify({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...PLOT, PLOT[0]]] }, properties: {} }), projectId);
    setSiteMapDepsOverride({ planFeatures: () => town().raw, osmElements: () => ({ elements: town().elements }), stamp: () => 'A' });
    setSiteEnvironmentDepsOverride({ fetch: fakeEnvFetch, timeoutMs: 2000 });
    // Standortanalyse mit beantworteten Schutzgebiets-Ebenen (ohne Dienste: offlineLayers)
    const p = ctx.db.prepare('SELECT context_bounds, property FROM projects WHERE id = ?').get(projectId) as { context_bounds: string; property: string };
    const at = sitePoint(p)!;
    const analysis = { revision: SITE_REVISION, at, computedAt: new Date().toISOString(), failed: [], sources: [], planning: { hits: [], checked: CHECKED_ALL.filter((c) => c.layerId !== 'by-denkmal'), hint: { paragraph: '34', reason: '' }, noBplanData: true } };
    ctx.db.prepare('INSERT OR REPLACE INTO site_analysis (project_id, revision, point, data, updated_at) VALUES (?, ?, ?, ?, ?)').run(projectId, SITE_REVISION, JSON.stringify(at), JSON.stringify(analysis), new Date().toISOString());
    expect(cachedSiteAnalysis(ctx, projectId)?.planning).toBeTruthy();
  });

  afterAll(() => {
    setSiteMapDepsOverride(undefined);
    setSiteEnvironmentDepsOverride(undefined);
    closeContext(ctx);
    fs.rmSync(filesDir, { recursive: true, force: true });
  });

  async function getReady(q = ''): Promise<SuitabilityResponse> {
    for (let i = 0; i < 40; i++) {
      const r = (await request(app).get(`/api/suitability/${projectId}${q}`).set(auth()).expect(200)).body as SuitabilityResponse;
      if (r.status !== 'running') return r;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw new Error('still running');
  }

  it('GET stößt Standort-Plan und Umweltdaten an und liefert alle drei Profile', async () => {
    const r = await getReady();
    expect(r.inputs).toEqual({ siteMap: 'ready', environment: 'ready', analysis: 'ready' });
    expect(r.profile).toBe('family');
    expect(Object.keys(r.profiles!)).toEqual(['family', 'compact', 'senior']);
    const fam = r.profiles!.family;
    expect(crit(fam, 'kita').target?.name).toBe('Kita Sonnenschein');
    expect(crit(fam, 'noise_lden')).toMatchObject({ value: 64, score: 51 });
    expect(crit(fam, 'flood')).toMatchObject({ valueClass: 'none', score: 100 });
    expect(crit(fam, 'radon')).toMatchObject({ value: 30 });
    // Sachsen: Denkmal und Altlasten fehlen → nicht bewertbar
    expect(fam.blocks).toEqual([{ reason: 'missing', criterion: 'monument' }, { reason: 'missing', criterion: 'contamination' }]);
    expect(fam.score).toBeNull();
  });

  it('PUT marks: geprüft hebt die Sperre auf (je Variante), zurücknehmen sperrt wieder', async () => {
    await request(app).put(`/api/suitability/${projectId}/marks`).set(auth()).send({ criterion: 'monument', kind: 'missing', checked: true }).expect(200);
    const r = (await request(app).put(`/api/suitability/${projectId}/marks`).set(auth()).send({ criterion: 'contamination', kind: 'missing', checked: true }).expect(200)).body as SuitabilityResponse;
    const fam = r.profiles!.family;
    expect(crit(fam, 'monument').exclusion).toMatchObject({ kind: 'missing', checked: true, checkedBy: expect.stringMatching(/\S/) });
    expect(fam.blocks).toEqual([]);
    expect(fam.score).toEqual(expect.any(Number));
    // andere Variante: eigene Markierungen
    const other = (await request(app).get(`/api/suitability/${projectId}?scenario=nicht-da`).set(auth()).expect(200)).body as SuitabilityResponse;
    expect(other.profiles!.family.blocks.length).toBeGreaterThan(0);
    const back = (await request(app).put(`/api/suitability/${projectId}/marks`).set(auth()).send({ criterion: 'monument', kind: 'missing', checked: false }).expect(200)).body as SuitabilityResponse;
    expect(back.profiles!.family.blocks).toEqual([{ reason: 'missing', criterion: 'monument' }]);
    await request(app).put(`/api/suitability/${projectId}/marks`).set(auth()).send({ criterion: 'nonsense', kind: 'missing', checked: true }).expect(400);
  });

  it('PUT profile speichert das Profil am Projekt', async () => {
    const r = (await request(app).put(`/api/suitability/${projectId}/profile`).set(auth()).send({ profile: 'senior' }).expect(200)).body as SuitabilityResponse;
    expect(r.profile).toBe('senior');
    expect((await getReady()).profile).toBe('senior');
    await request(app).put(`/api/suitability/${projectId}/profile`).set(auth()).send({ profile: 'office' }).expect(400);
  });

  it('ohne Anmeldung kein Zugriff', async () => {
    await request(app).get(`/api/suitability/${projectId}`).expect(401);
  });
});
