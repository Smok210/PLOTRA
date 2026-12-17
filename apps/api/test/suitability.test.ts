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
import { noiseForPlot, plotNoiseOf, quietSamplePoints, quietSide, setSiteEnvironmentDepsOverride } from '../src/lib/site/siteEnvironment.js';
import { setSiteMapDepsOverride } from '../src/lib/site/siteMap.js';
import { setMarketDepsOverride } from '../src/lib/site/market.js';
import { fakeMarketFetch } from './fixtures/market.js';
import {
  checklistItems,
  computeProfile,
  computeSuitability,
  curveScore,
  plotAccess,
  plotShape,
  monumentClass,
  natureClass,
  PROFILES,
  SUITABILITY_PROFILE_IDS,
  waterZoneClass,
  type ChecklistEntry,
  type ChecklistItemId,
  type CriterionId,
  type LocationInputs,
  type PlotEnvironment,
  type PlotShape,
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
      gastro: target(120, 'Café Prag'),
    },
    stop: { net: 150, kind: 'tram', name: 'Markt' },
    supplyWithinWalk: 6,
    gastroWithinWalk: 10,
    mainRoad: { distance: 0, name: 'Bautzner Straße' },
    axesAtPlot: 1,
    greenShare500: 0.3,
    access: { frontage: 70, mainFrontage: 60, mainStreet: 'Bautzner Straße', cls: 'local', street: 'Hauptstraße', byClass: { local: 30, arterial: 60 } },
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

const PLOT_SQUARE: PlotShape = { area: 1600, compactness: 1, width: 40, depth: 40, minAngle: 90 };
function inputs(over: Partial<SuitabilityInputs> = {}): SuitabilityInputs {
  return {
    location: location(),
    environment: environment(),
    planning: { hits: [], checked: CHECKED_ALL, hint: { paragraph: '34', reason: '' } },
    plot: PLOT_SQUARE,
    massing: { gfa: 2400, far: 1.5, grz: 0.4, units: 30 },
    // Stufe 3: gute Werte (offenes Grundstück, keine Querung, dichter Takt)
    sun: { revision: 1, march: { meanHours: 9, share: 0.95, minHours: 4, freeHours: 10.7 }, winter: { meanHours: 4.5, share: 0.8, minHours: 2, freeHours: 5.8 }, points: 64, spacing: 5, buildings: 10, onPlot: 0, basis: 'context', ms: 1 },
    schoolRoute: { school: { poiId: 'n600', name: 'Grundschule', length: 600, minutes: 8 }, crossings: [], secured: 0, unsecured: 0, source: { id: 'school-route', name: 'OSM' } },
    transit: { perHour: { bus: 12, tram: 18, subway: 0, rail: 10, other: 0 }, lines: { tram: ['7', '8'] }, stops: 3, refDate: '2026-11-19', method: 'isochrone', source: { id: 'gtfs', name: 'gtfs.de' } },
    // Stufe 5: flache Wege
    gradient: { targets: [{ category: 'gp', poiId: 'n400', name: 'Praxis', length: 400, minutes: 5, maxGrade: 1.5, climb: 2 }], window: 50, source: { id: 'terrain', name: 'AWS Terrain Tiles' } },
    ...over,
  };
}

const NONE = new Map<CriterionId, SuitabilityMark>();
/** Altlasten fehlen immer (keine Quelle): Altlastenauskunft in der Prüfliste geprüft, damit eine Gesamtnote möglich ist */
const CL = new Map<ChecklistItemId, ChecklistEntry>([['contamination', { status: 'checked', at: '2026-11-19T10:00:00Z', by: 'Demo' }]]);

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
      for (const a of ['location', 'environment', 'risks', 'planning'] as const) expect(p[a].reduce((s, d) => s + d.weight, 0)).toBe(100);
      expect(p.weights.location + p.weights.environment + p.weights.risks + p.weights.planning).toBe(100);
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
    const all = computeSuitability(inp, NONE, CL);
    const fam = all.family;
    expect(area(fam, 'location').score).toBe(100);
    expect(area(fam, 'environment').score).toBe(100);
    // Altlasten und Bergbau (Stufe 4: nur Sachsen) fehlen (je 5 von 100): Teilnote aus den übrigen, Datenbasis 90 %
    expect(area(fam, 'risks').dataBasis).toBeCloseTo(0.9, 3);
    expect(area(fam, 'risks').score).toBe(100);
    // Planungsrecht: § 34 (85) mit Gewicht 25, alles andere 100 → 96
    expect(area(fam, 'planning')).toMatchObject({ score: 96, weight: 15, dataBasis: 1, provisional: false });
    expect(fam.blocks).toEqual([]);
    expect(fam.score).toBe(99);
  });

  it('fehlende Werte werden aus der Gewichtung genommen und benannt; Beiträge summieren sich zur Teilnote', () => {
    const inp = inputs({ environment: environment({ noise: undefined, sources: SN_SOURCES.map((s) => (s.id === 'uba-noise' ? { ...s, ok: false, reason_de: 'HTTP 500' } : s)) }) });
    const fam = computeProfile('family', inp, NONE, CL);
    const env = area(fam, 'environment');
    expect(crit(fam, 'noise_lden')).toMatchObject({ score: null, points: null, missing: 'service-failed' });
    // nur Grün und Besonnung mit Daten (25 + 10 + 10 von 100) → vorläufig, Note = Grün und Besonnung
    expect(env.dataBasis).toBeCloseTo(0.45, 3);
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
    const fam = computeProfile('family', inputs({ location: loc }), NONE, CL);
    expect(crit(fam, 'kita')).toMatchObject({ value: null, valueClass: 'none-in-area', score: 0 });
    expect(area(fam, 'location').dataBasis).toBe(1);
    expect(area(fam, 'location').score).toBe(80);
  });

  it('Lärm unter der Kartierungsschwelle: volle Note mit Kennzeichen; laute Straße zieht ab', () => {
    const quiet = computeProfile('family', inputs(), NONE, CL);
    expect(crit(quiet, 'noise_lden')).toMatchObject({ value: 55, below: true, score: 100 });
    const loud = computeProfile('family', inputs({ environment: environment({ noise: { lden: 70, lnight: 60, coverage: 'agglomeration' } }) }), NONE, CL);
    expect(crit(loud, 'noise_lden').score).toBe(20);
    expect(crit(loud, 'noise_lnight').score).toBe(40);
    // kompakt rechnet Lärm milder
    const compact = computeProfile('compact', inputs({ environment: environment({ noise: { lden: 70, lnight: 60, coverage: 'agglomeration' } }) }), NONE, CL);
    expect(crit(compact, 'noise_lden').score).toBeGreaterThan(crit(loud, 'noise_lden').score!);
  });

  it('Gesamtnote ist der gewichtete Mittelwert der Teilnoten des Profils', () => {
    const inp = inputs({ environment: environment({ noise: { lden: 65, lnight: 55, coverage: 'agglomeration' } }) });
    for (const id of SUITABILITY_PROFILE_IDS) {
      const p = computeProfile(id, inp, NONE, CL);
      const w = PROFILES[id].weights;
      const expected = Math.round((w.location * area(p, 'location').score! + w.environment * area(p, 'environment').score! + w.risks * area(p, 'risks').score! + w.planning * area(p, 'planning').score!) / 100);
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

  it('Überschwemmungsgebiete der übrigen Länder (Dok. 128 §C2): Treffer = festgesetzt, Antwort ohne Treffer klärt HQ100', () => {
    const hit: PlanningHit = { layerId: 'ni-uesg', layerName: 'Überschwemmungsgebiete Niedersachsen', group: 'environment', label: 'Leine (Landeshauptstadt Hannover)', details: [] };
    const ok = { layerId: 'ni-uesg', layerName: 'Überschwemmungsgebiete Niedersachsen', ok: true };
    // Umweltdaten: BfG sieht HQ100, kein Landesdienst (floodDesignated offen)
    const env = environment({ hazards: { floodHQ100: true, floodHQextrem: true, radon: { potential: 10, precautionArea: false } } });
    expect(crit(computeProfile('family', inputs({ environment: env })), 'flood').valueClass).toBe('hq100-open');
    const des = computeProfile('family', inputs({ environment: env, planning: { hits: [hit], checked: [...CHECKED_ALL, ok] } }));
    expect(crit(des, 'flood')).toMatchObject({ valueClass: 'designated', score: 0 });
    expect(crit(des, 'flood').source?.name).toContain('Leine');
    const clear = computeProfile('family', inputs({ environment: env, planning: { hits: [], checked: [...CHECKED_ALL, ok] } }));
    expect(crit(clear, 'flood').valueClass).toBe('hq100');
    // Rückfall ohne Umweltdaten
    const fb = computeProfile('family', inputs({ environment: null, environmentMissing: 'service-off', planning: { hits: [{ ...hit, layerId: 'hh-uesg' }], checked: [...CHECKED_ALL, { ...ok, layerId: 'hh-uesg' }] } }));
    expect(crit(fb, 'flood')).toMatchObject({ valueClass: 'designated', source: { id: 'planning-flood' } });
  });
});

/* ------------------------------------------------------------------ */
/* Ausschlussgründe                                                   */
/* ------------------------------------------------------------------ */

describe('Ausschlussgründe', () => {
  it('festgesetztes Überschwemmungsgebiet: Befund sperrt die Gesamtnote, bis er geprüft ist', () => {
    const inp = inputs({ environment: environment({ hazards: { floodHQ100: true, floodHQextrem: true, floodDesignated: true, radon: { potential: 10, precautionArea: false } } }) });
    const p = computeProfile('family', inp, NONE, CL);
    expect(crit(p, 'flood')).toMatchObject({ valueClass: 'designated', score: 0, exclusion: { kind: 'found', checked: false } });
    expect(p.blocks).toEqual([{ reason: 'exclusion', criterion: 'flood' }]);
    expect(p.score).toBeNull();
    const marks = new Map(NONE, CL);
    marks.set('flood', { kind: 'found', at: '2026-11-19T11:00:00Z', by: 'Demo' });
    const q = computeProfile('family', inp, marks, CL);
    expect(crit(q, 'flood').exclusion).toMatchObject({ kind: 'found', checked: true, checkedBy: 'Demo' });
    expect(q.blocks).toEqual([]);
    // der Befund zählt in der Teilnote weiter (Note 0, Gewicht 30)
    expect(area(q, 'risks').score).toBeLessThan(80);
    expect(q.score).not.toBeNull();
  });

  it('HQ100 ohne Landesdienst: Festsetzung unbekannt → Ausschlussgrund zur Prüfung; mit Landesdienst „nicht festgesetzt“ nur Abzug', () => {
    const open = computeProfile('family', inputs({ environment: environment({ hazards: { floodHQ100: true, floodHQextrem: true }, sources: SN_SOURCES.filter((s) => s.id !== 'hazards-sn-ueg') }) }), NONE, CL);
    expect(crit(open, 'flood')).toMatchObject({ valueClass: 'hq100-open', exclusion: { kind: 'found' } });
    const area100 = computeProfile('family', inputs({ environment: environment({ hazards: { floodHQ100: true, floodHQextrem: true, floodDesignated: false } }) }), NONE, CL);
    expect(crit(area100, 'flood')).toMatchObject({ valueClass: 'hq100', score: 15 });
    expect(crit(area100, 'flood').exclusion).toBeUndefined();
    const extreme = computeProfile('family', inputs({ environment: environment({ hazards: { floodHQ100: false, floodHQextrem: true, floodDesignated: false } }) }), NONE, CL);
    expect(crit(extreme, 'flood')).toMatchObject({ valueClass: 'extreme', score: 60 });
  });

  it('eine Markierung gilt nur für ihre Art (geprüftes Fehlen deckt keinen späteren Befund)', () => {
    const marks = new Map(NONE, CL);
    marks.set('flood', { kind: 'missing', at: '2026-11-19T11:00:00Z' });
    const inp = inputs({ environment: environment({ hazards: { floodHQ100: true, floodDesignated: true } }) });
    const p = computeProfile('family', inp, marks, CL);
    expect(crit(p, 'flood').exclusion).toMatchObject({ kind: 'found', checked: false });
    expect(p.blocks).toContainEqual({ reason: 'exclusion', criterion: 'flood' });
  });

  it('Störfall: unter 200 m Ausschlussgrund, darüber Kurve; außerhalb Sachsens fehlt er (nicht bewertbar)', () => {
    const near = computeProfile('family', inputs({ environment: environment({ hazards: { ...environment().hazards, seveso: { distanceM: 150 } } }) }), NONE, CL);
    expect(crit(near, 'seveso')).toMatchObject({ value: 150, score: 0, exclusion: { kind: 'found', checked: false } });
    const mid = computeProfile('family', inputs({ environment: environment({ hazards: { ...environment().hazards, seveso: { distanceM: 850 } } }) }), NONE, CL);
    expect(crit(mid, 'seveso')).toMatchObject({ score: 50 });
    expect(crit(mid, 'seveso').exclusion).toBeUndefined();
    const none = computeProfile('family', inputs(), NONE, CL);
    expect(crit(none, 'seveso')).toMatchObject({ valueClass: 'none', score: 100 });
    const elsewhere = computeProfile('family', inputs({ environment: environment({ sources: SN_SOURCES.filter((s) => s.id !== 'hazards-sn-stoerfall') }) }), NONE, CL);
    expect(crit(elsewhere, 'seveso')).toMatchObject({ missing: 'not-in-state', exclusion: { kind: 'missing', checked: false } });
    expect(elsewhere.blocks).toContainEqual({ reason: 'missing', criterion: 'seveso' });
  });

  it('Denkmal: ohne Landesdienst fehlt er (Sachsen) → nicht bewertbar, bis die Prüfung bestätigt ist', () => {
    const planning = { hits: [], checked: CHECKED_ALL.filter((c) => c.layerId !== 'by-denkmal') };
    const p = computeProfile('family', inputs({ planning }), NONE, CL);
    expect(crit(p, 'monument')).toMatchObject({ missing: 'not-in-state', exclusion: { kind: 'missing', checked: false } });
    expect(p.blocks).toEqual([{ reason: 'missing', criterion: 'monument' }]);
    const marks = new Map(NONE, CL);
    marks.set('monument', { kind: 'missing', at: '2026-11-19T11:00:00Z' });
    expect(computeProfile('family', inputs({ planning }), marks, CL).score).not.toBeNull();
  });

  it('Stufe 4 – Denkmal aus Landesdiensten am Grundstück: Einzeldenkmal sperrt, Bereich Abzug, teilweise erfasst ohne Treffer fehlt', () => {
    const planning = { hits: [], checked: CHECKED_ALL.filter((c) => c.layerId !== 'by-denkmal') };
    const src = [...SN_SOURCES, ok('denkmal-sn')];
    const mon = computeProfile('family', inputs({ planning, environment: environment({ sources: src, monument: { cls: 'monument', names: ['Frauenkirche'], sourceIds: ['denkmal-sn'] } }) }), NONE, CL);
    expect(crit(mon, 'monument')).toMatchObject({ valueClass: 'monument', score: 0, note: { name: 'Frauenkirche' }, exclusion: { kind: 'found', checked: false } });
    expect(crit(mon, 'monument').source?.id).toBe('denkmal-sn');
    const area = computeProfile('family', inputs({ planning, environment: environment({ sources: src, monument: { cls: 'area', sourceIds: ['denkmal-sn'] } }) }), NONE, CL);
    expect(crit(area, 'monument')).toMatchObject({ valueClass: 'area', score: 50 });
    expect(area.blocks).toEqual([]);
    const he = [...SN_SOURCES, ok('denkmal-he')];
    const partial = computeProfile('family', inputs({ planning, environment: environment({ sources: he, monument: { cls: 'none', partial: true, sourceIds: ['denkmal-he'] } }) }), NONE, CL);
    expect(crit(partial, 'monument')).toMatchObject({ missing: 'partial-coverage', exclusion: { kind: 'missing', checked: false } });
    const failed = computeProfile('family', inputs({ planning, environment: environment({ sources: [...SN_SOURCES, { ...ok('denkmal-sn'), ok: false }] }) }), NONE, CL);
    expect(crit(failed, 'monument')).toMatchObject({ missing: 'service-failed' });
  });

  it('Stufe 4 – Störfall: Achtungsabstand laut Land (Saarland) ist Ausschlussgrund; Hamburg/Saarland wie Sachsen', () => {
    const sl = SN_SOURCES.filter((s) => s.id !== 'hazards-sn-stoerfall').concat(ok('hazards-sl-stoerfall'));
    const inside = computeProfile('family', inputs({ environment: environment({ sources: sl, hazards: { ...environment().hazards, seveso: { distanceM: 400, guidanceDistanceM: 625, name: 'STEAG' } } }) }), NONE, CL);
    expect(crit(inside, 'seveso')).toMatchObject({ value: 400, note: { name: 'STEAG', guidance: 625 }, exclusion: { kind: 'found' } });
    expect(crit(inside, 'seveso').source?.id).toBe('hazards-sl-stoerfall');
    const outside = computeProfile('family', inputs({ environment: environment({ sources: sl, hazards: { ...environment().hazards, seveso: { distanceM: 700, guidanceDistanceM: 625 } } }) }), NONE, CL);
    expect(crit(outside, 'seveso').exclusion).toBeUndefined();
    const hh = SN_SOURCES.filter((s) => s.id !== 'hazards-sn-stoerfall').concat({ ...ok('hazards-hh-stoerfall'), ok: false });
    expect(crit(computeProfile('family', inputs({ environment: environment({ sources: hh }) }), NONE, CL), 'seveso')).toMatchObject({ missing: 'service-failed' });
  });

  it('Stufe 4 – Bergbau Sachsen: Hohlraum und Baubeschränkung sperren, Betrieb/Bewilligung Abzug; außerhalb fehlt er ohne Sperre', () => {
    const src = [...SN_SOURCES, ok('mining-sn-hohlraum'), ok('mining-sn-berechtsam'), ok('mining-sn-bergaufsicht')];
    const at = (mining: PlotEnvironment['mining']) => computeProfile('family', inputs({ environment: environment({ sources: src, mining }) }), NONE, CL);
    expect(crit(at({ cls: 'cavity', names: ['Gebiet mit unterirdischen Hohlräumen (SächsHohlrVO)'] }), 'mining')).toMatchObject({ score: 0, exclusion: { kind: 'found', checked: false } });
    expect(crit(at({ cls: 'restriction' }), 'mining')).toMatchObject({ score: 20, exclusion: { kind: 'found' } });
    expect(crit(at({ cls: 'operation', operationM: 120 }), 'mining')).toMatchObject({ score: 50, note: { operationM: 120 } });
    expect(crit(at({ cls: 'operation' }), 'mining').exclusion).toBeUndefined();
    expect(crit(at({ cls: 'permit' }), 'mining')).toMatchObject({ score: 70 });
    expect(crit(at({ cls: 'none' }), 'mining')).toMatchObject({ valueClass: 'none', score: 100, weight: 5 });
    const elsewhere = computeProfile('family', inputs(), NONE, CL);
    expect(crit(elsewhere, 'mining')).toMatchObject({ missing: 'not-in-state' });
    expect(crit(elsewhere, 'mining').exclusion).toBeUndefined();
    expect(elsewhere.blocks).toEqual([]);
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
    const nsg = computeProfile('senior', inputs({ planning: { hits: [hit('germany-protected-areas', 'Elbhänge', 'Naturschutzgebiete')], checked: CHECKED_ALL } }), NONE, CL);
    expect(crit(nsg, 'nature')).toMatchObject({ valueClass: 'nsg', exclusion: { kind: 'found', checked: false } });
    const ffh = computeProfile('senior', inputs({ planning: { hits: [hit('germany-protected-areas', 'Elbtal', 'Fauna_Flora_Habitat_Gebiete')], checked: CHECKED_ALL } }), NONE, CL);
    expect(crit(ffh, 'nature')).toMatchObject({ valueClass: 'natura2000', score: 40 });
    expect(ffh.blocks).toEqual([]);
  });

  it('Radonvorsorgegebiet deckelt die Note', () => {
    const p = computeProfile('family', inputs({ environment: environment({ hazards: { floodHQ100: false, floodDesignated: false, radon: { potential: 15, precautionArea: true } } }) }), NONE, CL);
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

describe('Lärm: ruhige Seite (Stufe 2)', () => {
  const S = (x: number, y: number, lden: number | null, lnight: number | null) => ({ p: { x, y }, lden, lnight });
  it('leiseste Messstelle auf der von der lautesten abgewandten Hälfte; beide Werte von derselben Stelle', () => {
    // Straße im Süden (y = −20), Hof im Norden; eine leise Stelle direkt neben der lautesten zählt nicht (vordere Hälfte)
    const samples = [S(0, -20, 77, 70), S(5, -18, 55, 48), S(20, 0, 67, 60), S(-20, 0, 67, 60), S(0, 20, 59, 52), S(15, 20, 62, 54)];
    expect(quietSide(samples)).toEqual({ lden: 59, lnight: 52, distanceM: 40, samples: 6 });
  });
  it('unter der Kartierungsschwelle ist leiser als jeder Wert; zu wenige Antworten → keine Aussage', () => {
    expect(quietSide([S(0, 0, 70, 60), S(30, 0, null, null), S(30, 5, 56, 50), null])).toMatchObject({ lden: null, lnight: null });
    expect(quietSide([S(0, 0, 70, 60), null, S(30, 0, 60, 50)])).toBeNull();
  });
  it('Messstellen rundum, 3 m innen, 8 bis 16 Stück', () => {
    const sq = [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: -20, y: 20 }];
    const pts = quietSamplePoints(sq);
    expect(pts).toHaveLength(11);
    for (const p of pts) expect(Math.min(20 - Math.abs(p.x), 20 - Math.abs(p.y))).toBeGreaterThanOrEqual(2);
    expect(quietSamplePoints(sq.map((p) => ({ x: p.x * 10, y: p.y * 10 })))).toHaveLength(16);
  });
  it('Note: Familie/Senioren 40 % laut + 60 % ruhig, kompakt 60/40; ruhige Seite nie lauter als die lauteste Stelle', () => {
    const env = environment({ noise: { lden: 70, lnight: 60, coverage: 'agglomeration', quiet: { lden: 55, lnight: 50, distanceM: 40, samples: 11 } } });
    const fam = computeProfile('family', inputs({ environment: env }), NONE, CL);
    // Lden laut 70 → 20, ruhig 55 → 100: 0,4 × 20 + 0,6 × 100 = 68
    expect(crit(fam, 'noise_lden')).toMatchObject({ value: 70, score: 68, sides: { loud: { value: 70, score: 20 }, quiet: { value: 55, score: 100 }, loudShare: 0.4 } });
    // Lnight laut 60 → 40, ruhig 50 → 100: 76
    expect(crit(fam, 'noise_lnight').score).toBe(76);
    expect(crit(fam, 'noise_lnight').note?.quietDistance).toBe(40);
    const compact = computeProfile('compact', inputs({ environment: env }), NONE, CL);
    // kompakt Lden 70 → 45, ruhig 100: 0,6 × 45 + 0,4 × 100 = 67
    expect(crit(compact, 'noise_lden')).toMatchObject({ score: 67, sides: { loudShare: 0.6 } });
    const odd = computeProfile('family', inputs({ environment: environment({ noise: { lden: 60, lnight: 50, coverage: 'agglomeration', quiet: { lden: 65, lnight: 55, distanceM: 30, samples: 9 } } }) }), NONE, CL);
    expect(crit(odd, 'noise_lden').sides?.quiet.value).toBe(60);
    // ältere Stände ohne ruhige Seite: nur die laute Seite, gekennzeichnet
    const old = computeProfile('family', inputs({ environment: environment({ noise: { lden: 70, lnight: 60, coverage: 'agglomeration' } }) }), NONE, CL);
    expect(crit(old, 'noise_lden')).toMatchObject({ score: 20, note: { quietMissing: 1 } });
    expect(crit(old, 'noise_lden').sides).toBeUndefined();
  });
  it('noiseForPlot: Linie für die lauteste Stelle, Punktabfragen für die ruhige Seite', async () => {
    const ring: [number, number][] = [ll(-20, -20), ll(20, -20), ll(20, 20), ll(-20, 20)];
    const cls = (y: number) => (y < -10 ? ['Lden7074', 'Lnight6064'] : y < 10 ? ['Lden6064', 'Lnight5054'] : ['Lden5559', 'Lnight5054']);
    const fetch = (url: string) => {
      const u = new URL(url);
      const body = (o: unknown) => Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(JSON.stringify(o)) });
      if (u.searchParams.get('layers') === 'all:2200') return body({ results: [{ layerName: 'Ballungsraeume_BZ', attributes: { applicableSource: 'agglomerationRoad', agglomerationName_localName: 'Dresden' } }] });
      const g = JSON.parse(u.searchParams.get('geometry')!) as { x?: number; y?: number; paths?: unknown };
      // Punkt: y in Web-Mercator → lokale Lage über die Breite (Süden laut)
      const [d, n] = g.paths ? cls(-20) : cls(localY(g.y!));
      return body({ results: [{ layerName: 'LK_BLR_road_Den', attributes: { 'Lärmpegelklasse': d } }, { layerName: 'LK_BLR_road_Night', attributes: { 'Lärmpegelklasse': n } }] });
    };
    const n = await noiseForPlot(ring, { fetch, timeoutMs: 2000 });
    expect(n).toMatchObject({ lden: 74, lnight: 64, coverage: 'agglomeration', quiet: { lden: 59, lnight: 54 } });
    expect(n.quiet!.distanceM).toBeGreaterThan(25);
  });
});

/* ------------------------------------------------------------------ */
/* Planungsrecht und Baupotenzial (Stufe 2)                           */
/* ------------------------------------------------------------------ */

describe('Zuschnitt', () => {
  it('Rechteck: Rechteckigkeit 1, Mindestbreite und Tiefe, 90°; Vermessungsknick zählt nicht als Ecke', () => {
    const r = plotShape([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 10.2 }, { x: 30.2, y: 10.4 }, { x: 30, y: 20 }, { x: 0, y: 20 }]);
    expect(r).toMatchObject({ compactness: expect.closeTo(1, 1), width: 20, depth: 30, minAngle: 90 });
    expect(r!.area).toBeGreaterThan(599);
  });
  it('Dreieck mit spitzem Winkel und L-Form mit geringer Rechteckigkeit', () => {
    const tri = plotShape([{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 20 }])!;
    expect(tri.minAngle).toBe(18);
    expect(tri.compactness).toBeCloseTo(0.5, 2);
    expect(tri.width).toBeCloseTo(19, 0);
    const l = plotShape([{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 10 }, { x: 10, y: 10 }, { x: 10, y: 40 }, { x: 0, y: 40 }])!;
    expect(l.compactness).toBeCloseTo(700 / 1600, 2);
    expect(l.minAngle).toBe(90);
    expect(plotShape([{ x: 0, y: 0 }, { x: 1, y: 0 }])).toBeNull();
  });
});

describe('Erschließung', () => {
  const sq = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }];
  const line = (pts: [number, number][]) => pts.map(([x, y]) => ({ x, y }));
  it('Straßenfront: Achse vor der Grenze, nach außen; Straße hinter dem Grundstück zählt nicht', () => {
    const a = plotAccess(sq, [
      { pts: line([[-50, -8], [100, -8]]), cls: 'residential', name: 'Lindenweg' },
      // Hauptstraße 40 m nördlich – zu weit
      { pts: line([[-50, 70], [100, 70]]), cls: 'primary', name: 'Leipziger Straße' },
      // Fußweg zählt nicht
      { pts: line([[-3, -50], [-3, 80]]), cls: 'path' },
    ]);
    expect(a).toMatchObject({ frontage: 40, cls: 'local', street: 'Lindenweg' });
  });
  it('Zufahrt: Anliegerstraße vor Hauptstraße; nur Hauptstraße → arterial; nichts → none', () => {
    const both = plotAccess(sq, [
      { pts: line([[-50, -20], [100, -20]]), cls: 'primary', name: 'Leipziger Straße' },
      { pts: line([[48, -50], [48, 80]]), cls: 'residential', name: 'Seitenweg' },
    ]);
    expect(both.cls).toBe('local');
    expect(both.byClass).toEqual({ arterial: 40, local: 30 });
    expect(both.frontage).toBe(70);
    expect(plotAccess(sq, [{ pts: line([[-50, -20], [100, -20]]), cls: 'secondary' }])).toMatchObject({ cls: 'arterial', frontage: 40 });
    expect(plotAccess(sq, [{ pts: line([[-50, -200], [100, -200]]), cls: 'residential' }])).toMatchObject({ cls: 'none', frontage: 0 });
  });
  it('Note: Familie bewertet Hauptstraßen-Zufahrt niedriger als kompakt; ohne Plan fehlt sie', () => {
    const loc = location({ access: { frontage: 12, cls: 'arterial', byClass: { arterial: 12 } } });
    const fam = computeProfile('family', inputs({ location: loc }), NONE, CL);
    const compact = computeProfile('compact', inputs({ location: loc }), NONE, CL);
    expect(crit(fam, 'access')).toMatchObject({ valueClass: 'arterial', score: 50 });
    expect(crit(compact, 'access').score).toBe(80);
    // 12 m Front: 6 → 30, 15 → 80 → 63
    expect(crit(fam, 'frontage')).toMatchObject({ value: 12, score: 63 });
    const none = computeProfile('family', inputs({ location: null, locationMissing: 'no-site-map' }), NONE, CL);
    expect(crit(none, 'frontage')).toMatchObject({ missing: 'no-site-map', score: null });
  });
});

describe('Planungsrecht und Baupotenzial', () => {
  it('§ 35 (Außenbereich): Ausschlussgrund „Bebaubarkeit klären“, bis geprüft', () => {
    const inp = inputs({ planning: { hits: [], checked: CHECKED_ALL, hint: { paragraph: '35', reason: '' } } });
    const p = computeProfile('family', inp, NONE, CL);
    expect(crit(p, 'planning_basis')).toMatchObject({ valueClass: 'outer', score: 0, exclusion: { kind: 'found', checked: false } });
    expect(p.blocks).toEqual([{ reason: 'exclusion', criterion: 'planning_basis' }]);
    const marks = new Map<CriterionId, SuitabilityMark>([['planning_basis', { kind: 'found', at: '2026-11-19T12:00:00Z' }]]);
    expect(computeProfile('family', inp, marks, CL).score).toEqual(expect.any(Number));
    const b = computeProfile('family', inputs({ planning: { hits: [], checked: CHECKED_ALL, hint: { paragraph: '30', reason: '' } } }), NONE, CL);
    expect(crit(b, 'planning_basis')).toMatchObject({ valueClass: 'b-plan', score: 100 });
    expect(crit(b, 'planning_basis').exclusion).toBeUndefined();
  });
  it('ohne Baukörper: GFZ fehlt („noch kein Baukörper“), aus der Gewichtung genommen', () => {
    const p = computeProfile('family', inputs({ massing: null }), NONE, CL);
    expect(crit(p, 'floor_area')).toMatchObject({ missing: 'no-massing', score: null });
    expect(area(p, 'planning')).toMatchObject({ dataBasis: 0.85, provisional: false });
    expect(p.score).toEqual(expect.any(Number));
  });
  it('GFZ-Kurven je Profil: kompakt rechnet dichter', () => {
    const inp = inputs({ massing: { gfa: 1600, far: 1.0 } });
    expect(crit(computeProfile('family', inp, NONE, CL), 'floor_area').score).toBe(87);
    expect(crit(computeProfile('compact', inp, NONE, CL), 'floor_area').score).toBe(45);
    expect(crit(computeProfile('senior', inp, NONE, CL), 'floor_area').score).toBe(70);
    expect(crit(computeProfile('family', inp, NONE, CL), 'floor_area').note).toMatchObject({ gfa: 1600 });
  });
  it('Gewichte: vier Teilbereiche; Planungsrecht 15 / 20 / 15', () => {
    expect(PROFILES.family.weights).toEqual({ location: 35, environment: 30, risks: 20, planning: 15 });
    expect(PROFILES.compact.weights).toEqual({ location: 45, environment: 15, risks: 20, planning: 20 });
    expect(PROFILES.senior.weights).toEqual({ location: 40, environment: 25, risks: 20, planning: 15 });
    expect(PROFILES.compact.planning.find((d) => d.id === 'floor_area')!.weight).toBe(25);
  });
});

describe('Prüfliste Grundstück', () => {
  it('alle Punkte in fester Reihenfolge; Altlastenauskunft ist das Kriterium Altlasten', () => {
    const items = checklistItems(new Map());
    expect(items.map((i) => i.id)).toEqual(['soil', 'groundwater', 'easements', 'land_register', 'preemption', 'charges', 'water_supply', 'sewage', 'power', 'district_heating', 'telecom', 'contamination', 'ordnance']);
    expect(items.every((i) => i.status === 'open')).toBe(true);
    expect(items.find((i) => i.id === 'contamination')).toMatchObject({ criterion: 'contamination', blocksWhenOpen: true, group: 'authorities' });
    expect(items.find((i) => i.id === 'ordnance')!.blocksWhenOpen).toBeUndefined();
  });
  it('Status „Problem“ sperrt die Gesamtnote wie ein Ausschlussgrund; „geprüft“ oder „offen“ nicht', () => {
    const cl = new Map(CL);
    cl.set('soil', { status: 'problem', note: 'Auffüllung 4 m', at: '2026-11-19T12:00:00Z' });
    const p = computeProfile('family', inputs(), NONE, cl);
    expect(p.blocks).toEqual([{ reason: 'checklist', item: 'soil' }]);
    expect(p.score).toBeNull();
    cl.set('soil', { status: 'checked', at: '2026-11-19T12:00:00Z' });
    expect(computeProfile('family', inputs(), NONE, cl).blocks).toEqual([]);
  });
  it('Altlasten: nur die Prüfliste zählt (offen sperrt, geprüft hebt auf, Problem sperrt als Prüflistenpunkt); altes Häkchen zählt nicht', () => {
    const open = computeProfile('family', inputs(), NONE, new Map());
    expect(open.blocks).toEqual([{ reason: 'missing', criterion: 'contamination' }]);
    const legacy = new Map<CriterionId, SuitabilityMark>([['contamination', { kind: 'missing', at: '2026-11-19T10:00:00Z' }]]);
    expect(computeProfile('family', inputs(), legacy, new Map()).blocks).toEqual([{ reason: 'missing', criterion: 'contamination' }]);
    const checked = computeProfile('family', inputs(), NONE, CL);
    expect(crit(checked, 'contamination').exclusion).toMatchObject({ kind: 'missing', checked: true, checkedBy: 'Demo' });
    const problem = computeProfile('family', inputs(), NONE, new Map([['contamination', { status: 'problem', at: '2026-11-19T12:00:00Z' } as ChecklistEntry]]));
    expect(problem.blocks).toEqual([{ reason: 'checklist', item: 'contamination' }]);
    expect(crit(problem, 'contamination').exclusion?.checked).toBe(true);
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
/** Web-Mercator-y → lokale Nordlage (m) um ORIGIN */
function localY(my: number): number {
  const lat = (Math.atan(Math.exp(my / 6378137)) * 2 - Math.PI / 2) * (180 / Math.PI);
  return frame.to([ORIGIN[0], lat]).y;
}

function town(): { raw: RawPlanFeatures; elements: OsmElement[] } {
  const raw: RawPlanFeatures = { buildings: [], ways: [], rail: [], water: [], waterLines: [], green: [], trees: [], osmDate: '2026-11-15' };
  let id = 1;
  const c = Array.from({ length: 9 }, (_, i) => -400 + i * 100);
  for (const y of c) for (let i = 1; i < c.length; i++) raw.ways.push({ id: id++, pts: [ll(c[i - 1]!, y), ll(c[i]!, y)], cls: 'residential', foot: true, bike: true });
  for (const x of c) for (let i = 1; i < c.length; i++) raw.ways.push({ id: id++, pts: [ll(x, c[i - 1]!), ll(x, c[i]!)], cls: 'residential', foot: true, bike: true });
  // Stufe 5: Hauptstraße am Nordrand (Straßenanbindung)
  raw.ways.push({ id: id++, pts: [ll(-400, 400), ll(400, 400)], cls: 'secondary', name: 'Nordring', foot: true, bike: true });
  const sq = (cx: number, cy: number, h: number) => [ll(cx - h, cy - h), ll(cx + h, cy - h), ll(cx + h, cy + h), ll(cx - h, cy + h)];
  raw.green.push({ ring: sq(-150, -150, 45), kind: 'park', name: 'Stadtpark' });
  const node = (oid: number, x: number, y: number, tags: Record<string, string>): OsmElement => {
    const [lon, lat] = ll(x, y);
    return { type: 'node', id: oid, lon, lat, tags };
  };
  return {
    raw,
    elements: [
      node(1, 100, 30, { highway: 'bus_stop', name: 'Rathaus' }),
      node(2, -200, 100, { amenity: 'kindergarten', name: 'Kita Sonnenschein' }),
      node(3, 5, 300, { shop: 'supermarket', name: 'Markt' }),
      // Stufe 5: Gastronomie – zwei nah, eine weit weg, eine Kantine (privat, zählt nicht)
      node(4, 100, 100, { amenity: 'restaurant', name: 'Ristorante Roma' }),
      node(5, -100, 200, { amenity: 'cafe', name: 'Café Eck' }),
      node(6, 390, -390, { amenity: 'pub', name: 'Zur Ecke' }),
      node(7, 0, 100, { amenity: 'restaurant', name: 'Kantine', access: 'private' }),
    ],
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
  // Stufe 4: Denkmaldienst Sachsen fällt hier aus (Denkmal fehlt → Sperre „Denkmalauskunft fehlt“, wie vor Stufe 4 ohne Dienst)
  if (url.includes('iwms_gsz_schutzgebiete')) return Promise.resolve({ ok: false, status: 503, text: () => Promise.resolve('') });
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
    ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, zensusDbUser: null, zensusDbPassword: null, cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', codePer15Min: 1e6, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6 }, { seed: true });
    app = createApp(ctx);
    token = (await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200)).body.accessToken;
    projectId = (await request(app).get('/api/project').set(auth()).expect(200)).body[0]._id;
    ctx.db.prepare("UPDATE evaluations SET plotra_objects = '[]' WHERE project_id = ?").run(projectId);
    ctx.db.prepare('UPDATE projects SET property = ? WHERE id = ?').run(JSON.stringify({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...PLOT, PLOT[0]]] }, properties: {} }), projectId);
    setSiteMapDepsOverride({ planFeatures: () => town().raw, osmElements: () => ({ elements: town().elements }), stamp: () => 'A' });
    setSiteEnvironmentDepsOverride({ fetch: fakeEnvFetch, timeoutMs: 2000 });
    setMarketDepsOverride({ fetch: fakeMarketFetch, timeoutMs: 2000 });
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
    setMarketDepsOverride(undefined);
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
    // ein Umweltdienst (Denkmal Sachsen) fiel aus → Umweltdaten „failed“, die übrigen Werte zählen
    expect(r.inputs).toEqual({ siteMap: 'ready', environment: 'failed', analysis: 'ready' });
    expect(crit(r.profiles!.family, 'monument')).toMatchObject({ missing: 'service-failed' });
    expect(crit(r.profiles!.family, 'mining')).toMatchObject({ valueClass: 'none', score: 100 });
    expect(r.profile).toBe('family');
    expect(Object.keys(r.profiles!)).toEqual(['family', 'compact', 'senior', 'office', 'mixed']);
    const fam = r.profiles!.family;
    expect(crit(fam, 'kita').target?.name).toBe('Kita Sonnenschein');
    expect(crit(fam, 'noise_lden')).toMatchObject({ value: 64, score: 51 });
    expect(crit(fam, 'flood')).toMatchObject({ valueClass: 'none', score: 100 });
    expect(crit(fam, 'radon')).toMatchObject({ value: 30 });
    // Sachsen: Denkmal (Dienst ausgefallen) und Altlasten fehlen → nicht bewertbar
    expect(fam.blocks).toEqual([{ reason: 'missing', criterion: 'monument' }, { reason: 'missing', criterion: 'contamination' }]);
    expect(fam.score).toBeNull();
    // Stufe 3 ohne Plan-Datei mit Querungen, ohne Fahrplandatei, ohne Nachbargebäude: fehlt und ist benannt (nicht gut gerechnet)
    expect(crit(fam, 'transit_frequency')).toMatchObject({ score: null, missing: 'no-timetable' });
    expect(['no-crossing-data', 'no-answer']).toContain(crit(fam, 'school_route').missing);
    expect(crit(fam, 'sun_march')).toMatchObject({ score: null, missing: 'no-buildings' });
    // Markt (Entscheidung D): Kennzahlen ohne Note aus den Zensus-Zellen; Bodenrichtwert fehlt in der eingespielten Analyse – benannt
    expect(r.market?.figures.find((f) => f.id === 'rent')).toMatchObject({ value: 6.36, km: 10.66, compare: [{ level: 'region', value: 7.2 }, { level: 'germany', value: 7.28 }] });
    expect(r.market?.figures.find((f) => f.id === 'land_value')).toMatchObject({ value: null, missing: 'service-failed' });
    expect(r.market?.sources.map((s) => s.id)).toEqual(['zensus2022', 'inkar', 'bkg-vg250']);
    // Gemeinde/Kreis aus VG250 (eingespielt: Dresden); ohne Zugang zur Zensus-Datenbank benannt, INKAR-Kreiswerte aus der Datei
    expect(r.market?.area).toMatchObject({ district: { key: '14612', name: 'Dresden, Stadt' }, cityDistrict: true, compareMissing: 'no-access' });
    expect(r.market?.figures.find((f) => f.id === 'offer_rent')).toMatchObject({ scope: 'district', value: 9, note: { year: 2024 } });
    expect(JSON.stringify(r.profiles)).not.toMatch(/land_value|owner_share/);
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
    await request(app).put(`/api/suitability/${projectId}/profile`).set(auth()).send({ profile: 'retail' }).expect(400);
  });

  it('Planungsrecht in der Antwort: Zuschnitt aus dem Grundstück, Straßenfront aus dem Plan, § 34 aus der Standortanalyse', async () => {
    const r = await getReady();
    const fam = r.profiles!.family;
    expect(area(fam, 'planning').weight).toBe(15);
    expect(crit(fam, 'plot_width')).toMatchObject({ value: 40, score: 100 });
    expect(crit(fam, 'plot_angle')).toMatchObject({ value: 90 });
    expect(crit(fam, 'planning_basis')).toMatchObject({ valueClass: 'inner', score: 85 });
    // Straßen des Rasters laufen durch die Mitte (x = 0, y = 0) und berühren den Rand nur an vier Stellen
    expect(crit(fam, 'access').valueClass).toBe('local');
    expect(r.checklist).toHaveLength(13);
  });

  it('PUT checklist: Status und Notiz je Variante; „Problem“ sperrt; Altlasten-Häkchen und Prüfliste sind eine Stelle', async () => {
    // contamination wurde oben über /marks geprüft → steht in der Prüfliste
    let r = (await request(app).get(`/api/suitability/${projectId}`).set(auth()).expect(200)).body as SuitabilityResponse;
    expect(r.checklist.find((i) => i.id === 'contamination')).toMatchObject({ status: 'checked', updatedBy: expect.stringMatching(/\S/) });
    r = (await request(app).put(`/api/suitability/${projectId}/checklist`).set(auth()).send({ item: 'soil', status: 'problem', note: 'Auffüllung bis 4 m' }).expect(200)).body as SuitabilityResponse;
    expect(r.checklist.find((i) => i.id === 'soil')).toMatchObject({ status: 'problem', note: 'Auffüllung bis 4 m' });
    expect(r.profiles!.family.blocks).toContainEqual({ reason: 'checklist', item: 'soil' });
    // Status ändern ohne Notiz: Notiz bleibt
    r = (await request(app).put(`/api/suitability/${projectId}/checklist`).set(auth()).send({ item: 'soil', status: 'checked' }).expect(200)).body as SuitabilityResponse;
    expect(r.checklist.find((i) => i.id === 'soil')).toMatchObject({ status: 'checked', note: 'Auffüllung bis 4 m' });
    expect(r.profiles!.family.blocks).not.toContainEqual({ reason: 'checklist', item: 'soil' });
    // Altlastenauskunft über die Prüfliste wieder offen → Kriterium „Altlasten“ sperrt wieder
    r = (await request(app).put(`/api/suitability/${projectId}/checklist`).set(auth()).send({ item: 'contamination', status: 'open' }).expect(200)).body as SuitabilityResponse;
    expect(r.profiles!.family.blocks).toContainEqual({ reason: 'missing', criterion: 'contamination' });
    expect(ctx.db.prepare("SELECT COUNT(*) AS n FROM suitability_marks WHERE criterion = 'contamination'").get()).toEqual({ n: 0 });
    await request(app).put(`/api/suitability/${projectId}/checklist`).set(auth()).send({ item: 'roof', status: 'checked' }).expect(400);
    await request(app).put(`/api/suitability/${projectId}/checklist`).set(auth()).send({ item: 'soil', status: 'checked', note: 'x'.repeat(281) }).expect(400);
  });

  it('PUT report nimmt das Berichtsblatt am Projekt auf bzw. heraus', async () => {
    expect((await getReady()).report).toBe(false);
    const on = (await request(app).put(`/api/suitability/${projectId}/report`).set(auth()).send({ report: true }).expect(200)).body as SuitabilityResponse;
    expect(on.report).toBe(true);
    expect(on.profile).toBe('senior');
    const off = (await request(app).put(`/api/suitability/${projectId}/report`).set(auth()).send({ report: false }).expect(200)).body as SuitabilityResponse;
    expect(off.report).toBe(false);
  });

  it('Stufe 5: Gastronomie aus dem Plan (bis 500 m Gehweg, private Kantine zählt nicht), Straßenanbindung, Steigung ohne Netz fehlt', async () => {
    const r = await getReady();
    const office = r.profiles!.office;
    expect(crit(office, 'gastro')).toMatchObject({ value: 2, target: { name: 'Ristorante Roma' }, note: { walkM: 500 } });
    expect(crit(office, 'road_access').note).toMatchObject({ name: 'Nordring' });
    expect(crit(office, 'road_access').value).toBeGreaterThan(300);
    // offlineLayers: keine Terrain-Kacheln → fehlt mit Grund, nicht als „gut“ gerechnet
    expect(crit(r.profiles!.senior, 'gradient')).toMatchObject({ score: null, missing: 'service-off' });
    expect(crit(r.profiles!.mixed, 'ground_floor')).toMatchObject({ value: 0, score: 0 });
  });

  it('PUT weights (Entscheidung B): Eingabe je Ebene normiert auf 100, Kennzeichnung, Standard wiederherstellen', async () => {
    let r = (await request(app).put(`/api/suitability/${projectId}/weights`).set(auth()).send({ profile: 'senior', criteria: { gp: 30 }, subAreas: { risks: 0 } }).expect(200)).body as SuitabilityResponse;
    const sen = r.profiles!.senior;
    expect(sen.customWeights).toBe(true);
    expect(r.profiles!.family.customWeights).toBe(false);
    const loc = area(sen, 'location');
    expect(loc.criteria.reduce((s, c) => s + c.weight, 0)).toBe(100);
    // 30 von 115 Eingabepunkten = 26 %
    expect(crit(sen, 'gp')).toMatchObject({ inputWeight: 30, defaultWeight: 15, weight: 26 });
    expect(area(sen, 'risks')).toMatchObject({ weight: 0, inputWeight: 0, defaultWeight: 20 });
    expect(sen.subAreas.reduce((s, a) => s + a.weight, 0)).toBe(100);
    // Teilnote rechnet mit dem normierten Gewicht
    const sum = loc.criteria.reduce((s, c) => s + (c.points ?? 0), 0);
    expect(Math.round(sum)).toBe(loc.score);
    // Ausschlussgründe sperren auch mit Gewicht 0 (Denkmal-/Altlastenauskunft fehlt weiter)
    expect(sen.blocks.some((b) => b.reason === 'missing')).toBe(true);
    // weitere Änderung ergänzt, gespeichert bleibt nur, was vom Standard abweicht
    r = (await request(app).put(`/api/suitability/${projectId}/weights`).set(auth()).send({ profile: 'senior', subAreas: { risks: 20 } }).expect(200)).body as SuitabilityResponse;
    expect(area(r.profiles!.senior, 'risks').weight).toBe(20);
    expect(JSON.parse((ctx.db.prepare('SELECT weights FROM suitability_settings WHERE project_id = ?').get(projectId) as { weights: string }).weights)).toEqual({ senior: { criteria: { gp: 30 } } });
    expect((await getReady()).profiles!.senior.customWeights).toBe(true);
    // ungültig: fremdes Kriterium, außerhalb des Bereichs, alles 0
    await request(app).put(`/api/suitability/${projectId}/weights`).set(auth()).send({ profile: 'senior', criteria: { kita: 10 } }).expect(400);
    await request(app).put(`/api/suitability/${projectId}/weights`).set(auth()).send({ profile: 'senior', criteria: { gp: 101 } }).expect(400);
    await request(app).put(`/api/suitability/${projectId}/weights`).set(auth()).send({ profile: 'senior', subAreas: { location: 0, environment: 0, risks: 0, planning: 0 } }).expect(400);
    // Standard wiederherstellen
    r = (await request(app).put(`/api/suitability/${projectId}/weights`).set(auth()).send({ profile: 'senior', reset: true }).expect(200)).body as SuitabilityResponse;
    expect(r.profiles!.senior.customWeights).toBe(false);
    expect(crit(r.profiles!.senior, 'gp')).toMatchObject({ weight: 15, inputWeight: 15 });
    expect(ctx.db.prepare('SELECT weights FROM suitability_settings WHERE project_id = ?').get(projectId)).toEqual({ weights: null });
    // Standardwerte ausdrücklich gesetzt: keine Kennzeichnung
    r = (await request(app).put(`/api/suitability/${projectId}/weights`).set(auth()).send({ profile: 'office', criteria: { gastro: 15 } }).expect(200)).body as SuitabilityResponse;
    expect(r.profiles!.office.customWeights).toBe(false);
  });

  it('ohne Anmeldung kein Zugriff', async () => {
    await request(app).get(`/api/suitability/${projectId}`).expect(401);
  });
});
