/**
 * Eignungsprofil Stufe 5 (Dok. 60, ohne Markt): Profile Büro und Mischnutzung, Gewichte je Projekt (Normieren, Kürzen auf
 * Abweichungen), Gastronomie (Klassifikation, Ziel-Datei mit meta.gastro, Zählung bis 500 m Gehweg), Steigung auf den Alltagswegen
 * (künstliches Gelände, Terrarium-Kodierung, Brücken), Straßenanbindung und Erdgeschoss-Frequenz.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, describe, expect, it } from 'vitest';
import { localFrame } from '../src/lib/site/geo.js';
import type { SiteMap } from '../src/lib/site/mapTypes.js';
import { closeOsmDb, importGeojsonSeq, openOsmDb, osmHasGastro, osmIncomplete } from '../src/lib/site/osmDb.js';
import { classifyPoi } from '../src/lib/site/poi.js';
import {
  compactWeights,
  computeProfile,
  GASTRO_WALK_M,
  locationInputsFromSiteMap,
  nearestStreet,
  normalizeWeights,
  plotAccess,
  PROFILES,
  SUB_AREA_IDS,
  SUITABILITY_PROFILE_IDS,
  weightView,
  type SuitabilityInputs,
  type SuitabilityProfile,
} from '../src/lib/site/suitability.js';
import { gradientBounds, gradientInputsFromMap, GRADIENT_SOURCE } from '../src/lib/site/suitabilityStage5.js';
import { decodeTerrarium, heightSampler, lonLatToPixel, routeGrade, tileKey, tilesFor } from '../src/lib/site/terrain.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-stage5-'));
afterAll(() => {
  closeOsmDb();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const crit = (p: SuitabilityProfile, id: string) => p.subAreas.flatMap((a) => a.criteria).find((c) => c.id === id)!;
const area = (p: SuitabilityProfile, id: string) => p.subAreas.find((a) => a.id === id)!;
const ORIGIN: [number, number] = [13.75, 51.07];
const F = localFrame(ORIGIN);
const flat = (pts: { x: number; y: number }[]) => pts.flatMap((p) => [p.x, p.y]);

/* ------------------------------------------------------------------ */
/* Profile                                                             */
/* ------------------------------------------------------------------ */

describe('Profile Büro / Gewerbe und Mischnutzung', () => {
  it('fünf Profile; je Teilbereich und in der Gesamtnote Summe 100', () => {
    expect(SUITABILITY_PROFILE_IDS).toEqual(['family', 'compact', 'senior', 'office', 'mixed']);
    for (const id of SUITABILITY_PROFILE_IDS) {
      const p = PROFILES[id];
      for (const a of SUB_AREA_IDS) expect(p[a].reduce((s, d) => s + d.weight, 0), `${id}/${a}`).toBe(100);
      expect(SUB_AREA_IDS.reduce((s, a) => s + p.weights[a], 0)).toBe(100);
    }
  });
  it('Büro: ÖPNV-Knoten, Takt, Straßenanbindung, Gastronomie; Lärm nur tagsüber und schwach; kein Nachtlärm', () => {
    const o = PROFILES.office;
    expect(o.location.map((d) => d.id)).toEqual(expect.arrayContaining(['rail_tram', 'transit_frequency', 'stop', 'road_access', 'gastro', 'supermarket']));
    expect(o.environment.map((d) => d.id)).not.toContain('noise_lnight');
    expect(o.weights.environment).toBeLessThan(PROFILES.compact.weights.environment);
    expect(o.planning.find((d) => d.id === 'floor_area')!.curve!.at(-1)![0]).toBeGreaterThan(2);
  });
  it('Mischnutzung: Erdgeschoss-Frequenz, Gastronomie; Wohnprofile: Gastronomie nur kompakt, Steigung nur Senioren', () => {
    expect(PROFILES.mixed.location[0]).toMatchObject({ id: 'ground_floor', weight: 20 });
    expect(PROFILES.mixed.location.map((d) => d.id)).toContain('gastro');
    expect(PROFILES.compact.location.find((d) => d.id === 'gastro')?.weight).toBe(10);
    expect(PROFILES.family.location.map((d) => d.id)).not.toContain('gastro');
    expect(PROFILES.senior.location.find((d) => d.id === 'gradient')?.weight).toBe(10);
  });
});

/* ------------------------------------------------------------------ */
/* Gewichte                                                            */
/* ------------------------------------------------------------------ */

describe('Gewichte je Projekt (Entscheidung B)', () => {
  it('normieren: ganze Zahlen, Summe genau 100, größte Reste; Summe 0 → alle 0', () => {
    expect(normalizeWeights([1, 1, 1])).toEqual([34, 33, 33]);
    expect(normalizeWeights([30, 15, 10, 15, 15, 10, 10, 10])).toEqual([26, 13, 9, 13, 13, 9, 9, 8]);
    expect(normalizeWeights([0, 0])).toEqual([0, 0]);
    expect(normalizeWeights([20, 0, 80])).toEqual([20, 0, 80]);
  });
  it('weightView: Standard ohne Anpassung; Anpassung normiert, ungültige Einträge und Ebenen mit Summe 0 fallen zurück', () => {
    expect(weightView('family').custom).toBe(false);
    const v = weightView('office', { subAreas: { environment: 0 }, criteria: { gastro: 45, noise_lden: 0, green_share: 0, sun_march: 0, sun_winter: 0, kita: 50 } as never });
    expect(v.custom).toBe(true);
    expect(v.def.weights.environment).toBe(0);
    expect(SUB_AREA_IDS.reduce((s, a) => s + v.def.weights[a], 0)).toBe(100);
    // Umwelt: alle 0 → Standard
    expect(v.def.environment.map((d) => d.weight)).toEqual(PROFILES.office.environment.map((d) => d.weight));
    expect(v.def.location.find((d) => d.id === 'gastro')!.weight).toBe(Math.round((45 * 100) / 130));
    expect(compactWeights('office', { criteria: { gastro: 15, stop: 10, rail_tram: 25 } })).toEqual({ criteria: { rail_tram: 25 } });
    expect(compactWeights('office', { criteria: { gastro: 15 } })).toBeNull();
  });
  it('Profil mit Anpassung: Kennzeichen, Teilbereich mit Gewicht 0 sperrt nicht als „vorläufig“, Ausschlussgründe sperren weiter', () => {
    const inp: SuitabilityInputs = { location: null, locationMissing: 'no-site-map', environment: null, environmentMissing: 'service-off', planning: null, planningMissing: 'service-off' };
    const p = computeProfile('family', inp, new Map(), new Map(), { subAreas: { location: 0, environment: 0 } });
    expect(p.customWeights).toBe(true);
    expect(area(p, 'location')).toMatchObject({ weight: 0, defaultWeight: 35, inputWeight: 0, provisional: true });
    expect(p.blocks).not.toContainEqual({ reason: 'provisional', subArea: 'location' });
    expect(p.blocks).toContainEqual({ reason: 'missing', criterion: 'flood' });
  });
});

/* ------------------------------------------------------------------ */
/* Gastronomie                                                         */
/* ------------------------------------------------------------------ */

/** kleiner Standort-Plan: Grundstück 40 × 40 m, Ziele mit vorgegebener Netzentfernung */
function miniMap(pois: { id: string; category: string; net: number; name?: string }[], streets: SiteMap['base']['streets'] = []): SiteMap {
  const plot = [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: -20, y: 20 }];
  return {
    revision: 5,
    computedAt: '',
    base: { origin: ORIGIN, radius: 1600, plot: flat(plot), streets, rail: [], water: [], green: [], buildings: [], trees: [] } as unknown as SiteMap['base'],
    pois: pois.map((p) => ({ id: p.id, category: p.category, group: 'leisure', at: [p.net, 0], air: p.net, ...(p.name ? { name: p.name } : {}) })) as SiteMap['pois'],
    reach: {
      walk: {
        mode: 'walk',
        speedKmh: 4.8,
        isochrones: [],
        routes: pois.map((p) => ({ category: p.category, poiId: p.id, pts: [20, 0, p.net + 20, 0], length: p.net, air: p.net, detour: 1, minutes: p.net / 80 })),
        poiNet: Object.fromEntries(pois.map((p) => [p.id, p.net])),
      },
    } as unknown as SiteMap['reach'],
    structure: { axes: [], nodes: [], transit: { lines: [], stops: [] }, corridors: [], barriers: [], bridges: [], facts: { axesAtPlot: 1, nodesIn10min: 0, corridorsWithin400: 0 } },
    layers: { useShare500: {} as never, greenShare500: 0.2 },
    sources: [{ id: 'osm', name: 'OpenStreetMap', attribution: '', license: '', url: '' }],
  } as unknown as SiteMap;
}

describe('Gastronomie', () => {
  it('Klassifikation: Restaurant, Café, Imbiss, Bar, Kneipe; privat und Nachtclub nicht', () => {
    for (const a of ['restaurant', 'cafe', 'fast_food', 'bar', 'pub']) expect(classifyPoi({ amenity: a })).toBe('gastro');
    expect(classifyPoi({ amenity: 'restaurant', access: 'private' })).toBeNull();
    expect(classifyPoi({ amenity: 'nightclub' })).toBeNull();
  });

  it('Ziel-Datei: neuer Aufbau trägt meta.gastro und die Kategorie; ältere Datei ohne Eintrag gilt als unvollständig', async () => {
    const file = path.join(tmp, 'pois.sqlite');
    const line = (id: number, props: Record<string, string>) => `\u001e${JSON.stringify({ type: 'Feature', geometry: { type: 'Point', coordinates: [13.75, 51.07] }, properties: { '@type': 'node', '@id': id, ...props } })}`;
    const stats = await importGeojsonSeq(Readable.from([`${line(1, { amenity: 'cafe', name: 'Café Prag' })}\n${line(2, { amenity: 'nightclub' })}\n`]), file, { osmDate: '2026-11-19' });
    expect(stats.pois).toBe(1);
    const h = openOsmDb(file)!;
    expect(osmHasGastro(h.meta)).toBe(true);
    expect(osmIncomplete(h.meta)).toBe(false);
    expect(h.db.prepare("SELECT cat FROM features WHERE kind = 'poi'").all()).toEqual([{ cat: 'gastro' }]);
    expect(osmIncomplete({ version: '1', builtAt: '2026-11-18' })).toBe(true);
  });

  it('Zählung bis 500 m Gehweg, nächstes Ziel mit Name; Note aus der Anzahl', () => {
    const map = miniMap([
      { id: 'a', category: 'gastro', net: 80, name: 'Café Prag' },
      { id: 'b', category: 'gastro', net: 300 },
      { id: 'c', category: 'gastro', net: GASTRO_WALK_M },
      { id: 'd', category: 'gastro', net: 700 },
      { id: 'e', category: 'supermarket', net: 200 },
    ]);
    const loc = locationInputsFromSiteMap(map);
    expect(loc.gastroWithinWalk).toBe(3);
    expect(loc.nearest.gastro).toMatchObject({ length: 80, name: 'Café Prag' });
    const p = computeProfile('office', { location: loc, environment: null, planning: null });
    // Kurve 0 → 0, 1 → 30, 4 → 70, 10 → 100: drei Ziele = 57
    expect(crit(p, 'gastro')).toMatchObject({ value: 3, score: 57, target: { name: 'Café Prag' }, note: { walkM: 500, nearestM: 80 } });
    // Ziel-Datei ohne Gastronomie: fehlt mit Grund (nicht als null Lokale gerechnet)
    const q = computeProfile('office', { location: loc, environment: null, planning: null, gastroMissing: 'no-gastro-data' });
    expect(crit(q, 'gastro')).toMatchObject({ score: null, missing: 'no-gastro-data' });
  });
});

/* ------------------------------------------------------------------ */
/* Straßenanbindung, Erdgeschoss-Frequenz                              */
/* ------------------------------------------------------------------ */

describe('Straßenanbindung und Erdgeschoss-Frequenz', () => {
  const plot = [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: -20, y: 20 }];
  it('Front an Hauptachsen: Hauptstraße voll, Sammelstraße halb; Name der Hauptachse', () => {
    const a = plotAccess(plot, [
      { pts: [{ x: -60, y: -30 }, { x: 60, y: -30 }], cls: 'primary', name: 'Bautzner Straße' },
      { pts: [{ x: 30, y: -60 }, { x: 30, y: 60 }], cls: 'tertiary', name: 'Seitenstraße' },
    ]);
    expect(a.mainFrontage).toBeGreaterThanOrEqual(58);
    expect(a.mainFrontage).toBeLessThanOrEqual(62);
    expect(a.mainStreet).toBe('Bautzner Straße');
    const loc = locationInputsFromSiteMap(miniMap([], [{ pts: flat([{ x: -60, y: -30 }, { x: 60, y: -30 }]), cls: 'primary', name: 'Bautzner Straße' }]));
    const p = computeProfile('mixed', { location: loc, environment: null, planning: null });
    // 40 m Front an der Hauptstraße: Kurve 30 → 80, 60 → 100
    expect(crit(p, 'ground_floor')).toMatchObject({ value: 40, score: 87, note: { arterial: 40, street: 'Bautzner Straße', axes: 1 } });
    expect(crit(computeProfile('office', { location: loc, environment: null, planning: null }), 'road_access')).toMatchObject({ value: 10, score: 99, note: { name: 'Bautzner Straße' } });
  });
  it('nächste Hauptstraße: Luftlinie vom Rand, auch über lange Stücke ohne nahen Stützpunkt; keine → Note 0', () => {
    expect(nearestStreet(plot, [{ pts: [{ x: -1000, y: 320 }, { x: 1000, y: 320 }], name: 'Ring' }])).toEqual({ distance: 300, name: 'Ring' });
    const p = computeProfile('office', { location: locationInputsFromSiteMap(miniMap([])), environment: null, planning: null });
    expect(crit(p, 'road_access')).toMatchObject({ valueClass: 'none-in-area', score: 0 });
  });
});

/* ------------------------------------------------------------------ */
/* Steigung                                                            */
/* ------------------------------------------------------------------ */

describe('Steigung auf den Alltagswegen', () => {
  it('Terrarium-Kodierung und bilineare Abtastung über Kachelgrenzen', () => {
    // Höhe 100 m: R·256 + G + B/256 − 32768 = 100 → R = 128, G = 100
    expect(decodeTerrarium([128, 100, 0, 255], 1, 1)[0]).toBe(100);
    expect(decodeTerrarium([128, 100, 128], 1, 1, 3)[0]).toBe(100.5);
    // zwei Kacheln mit einer Rampe in x: Höhe = globale Pixelspalte
    const z = 14;
    const { px, py } = lonLatToPixel(ORIGIN, z);
    const tx = Math.floor(px / 256);
    const ty = Math.floor(py / 256);
    const ramp = (t: number) => Float32Array.from({ length: 256 * 256 }, (_, i) => t * 256 + (i % 256));
    const tiles = new Map([[tileKey(z, tx, ty), ramp(tx)], [tileKey(z, tx + 1, ty), ramp(tx + 1)]]);
    const h = heightSampler(tiles, z);
    expect(h(ORIGIN)).toBeCloseTo(px - 0.5, 3);
    // an der Kachelgrenze weiter linear
    const edge: [number, number] = [((((tx + 1) * 256) / 2 ** z / 256) * 360 - 180), ORIGIN[1]];
    expect(h(edge)).toBeCloseTo((tx + 1) * 256 - 0.5, 2);
    // Kachel fehlt: null
    expect(h([ORIGIN[0], ORIGIN[1] + 0.5])).toBeNull();
    expect(tilesFor([ORIGIN[0] - 0.001, ORIGIN[1] - 0.001, ORIGIN[0] + 0.001, ORIGIN[1] + 0.001], z).length).toBeGreaterThanOrEqual(1);
  });

  it('gleichmäßige Rampe 5 %: steilstes 50-m-Stück 5 %, Anstieg = Höhenunterschied', () => {
    const g = routeGrade([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }], (p) => p.x * 0.05)!;
    expect(g).toMatchObject({ maxGrade: 5, climb: 10, length: 300, from: 0, to: 10 });
  });

  it('kurzer Buckel: das 50-m-Fenster glättet; Rückweg zählt (Abstieg = Anstieg zurück)', () => {
    // 20 m mit 15 %, sonst flach → über 50 m höchstens 6 %
    const h = (p: { x: number }) => (p.x < 100 ? 0 : p.x < 120 ? (p.x - 100) * 0.15 : 3);
    const g = routeGrade([{ x: 0, y: 0 }, { x: 300, y: 0 }], h)!;
    expect(g.maxGrade).toBe(6);
    const down = routeGrade([{ x: 0, y: 0 }, { x: 300, y: 0 }], (p) => 30 - p.x * 0.1)!;
    expect(down).toMatchObject({ maxGrade: 10, climb: 30 });
  });

  it('Brücke: Geländemodell zeigt den Grund darunter – Stellen auf der Brücke werden linear überbrückt', () => {
    // Bahneinschnitt 8 m tief unter einer Brücke bei x = 140–160
    const h = (p: { x: number }) => (p.x > 130 && p.x < 170 ? -8 : 0);
    const raw = routeGrade([{ x: 0, y: 0 }, { x: 300, y: 0 }], h)!;
    expect(raw.maxGrade).toBeGreaterThan(10);
    const skip = (p: { x: number }) => p.x > 125 && p.x < 175;
    expect(routeGrade([{ x: 0, y: 0 }, { x: 300, y: 0 }], h, skip)).toMatchObject({ maxGrade: 0, climb: 0 });
    // ohne Höhen: keine Aussage
    expect(routeGrade([{ x: 0, y: 0 }, { x: 300, y: 0 }], () => null)).toBeNull();
  });

  it('aus dem Standort-Plan: Wege zu Hausarzt, Apotheke, Supermarkt, Haltestelle; maßgebend der steilste; Kurve 3 → 100, 6 → 50, 10 → 0', () => {
    const map = miniMap([
      { id: 'gp', category: 'gp', net: 300, name: 'Praxis' },
      { id: 'ph', category: 'pharmacy', net: 200 },
      { id: 'sm', category: 'supermarket', net: 400 },
      { id: 'bus', category: 'bus', net: 500 },
      { id: 'tram', category: 'tram', net: 150, name: 'Albertplatz' },
    ]);
    // Gelände: nach Osten 8 % (alle Wege laufen in x)
    const height = (ll: [number, number]) => F.to(ll).x * 0.08;
    const g = gradientInputsFromMap(map, height, GRADIENT_SOURCE())!;
    expect(g.targets.map((t) => t.category)).toEqual(['gp', 'pharmacy', 'supermarket', 'stop']);
    expect(g.targets.find((t) => t.category === 'stop')).toMatchObject({ poiId: 'tram', name: 'Albertplatz' });
    expect(g.targets[0]!.maxGrade).toBeCloseTo(8, 1);
    expect(gradientBounds(map)).not.toBeNull();
    const p = computeProfile('senior', { location: locationInputsFromSiteMap(map), environment: null, planning: null, gradient: g });
    expect(crit(p, 'gradient')).toMatchObject({ unit: 'percent', value: 8, score: 25, note: { window: 50, worst: 'gp' } });
    expect(crit(p, 'gradient').note!.grade_pharmacy).toBeCloseTo(8, 1);
    const flatP = computeProfile('senior', { location: null, environment: null, planning: null, gradient: { ...g, targets: g.targets.map((t) => ({ ...t, maxGrade: 2.5 })) } });
    expect(crit(flatP, 'gradient').score).toBe(100);
    // ohne Kacheln: fehlt mit Grund
    expect(crit(computeProfile('senior', { location: null, environment: null, planning: null, gradientMissing: 'service-failed' }), 'gradient')).toMatchObject({ score: null, missing: 'service-failed' });
  });
});
