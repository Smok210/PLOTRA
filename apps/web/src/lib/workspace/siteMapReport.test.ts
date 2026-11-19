import { describe, expect, it } from 'vitest';
import { DEFAULT_REPORT, dropLegacySheets, networkNearest, normalizeSheet, removeSheet, reportKey, reportOf, sameSheet, sheetFromState, upsertSheet } from './siteMapReport';
import type { MapRoute, ReportSheet, SiteMap } from './siteMapTypes';

const all = ['education', 'supply', 'mobility', 'leisure', 'green'] as ReportSheet['groups'];
const layers = ['planning', 'use', 'access', 'green', 'ground'] as ReportSheet['sheets'];
const sh = (p: Partial<ReportSheet>): ReportSheet => ({ view: 'reach', mode: 'walk', groups: all, sheets: layers, ...p });

describe('Planblätter im Bericht', () => {
  it('Grundauswahl, solange nie gewählt; [] heißt bewusst keine Blätter', () => {
    expect(reportOf({}).map(reportKey)).toEqual(['reach-walk', 'routes-walk', 'network']);
    expect(reportOf({ report: [] })).toEqual([]);
    expect(DEFAULT_REPORT).toHaveLength(3);
  });
  it('Schlüssel: Fortbewegung nur bei Erreichbarkeit und Wegen', () => {
    expect(reportKey(sh({ mode: 'bike' }))).toBe('reach-bike');
    expect(reportKey(sh({ view: 'network', mode: 'bike' }))).toBe('network');
    expect(normalizeSheet(sh({ view: 'layers', mode: 'bike' })).mode).toBe('walk');
  });
  it('ältere Blätter des entfallenen „Umgebungs-Scans“ werden nicht gezeigt und nie zurückgesendet', () => {
    const stored = [sh({ view: 'scan' }), sh({ view: 'network' })];
    expect(reportOf({ report: stored }).map(reportKey)).toEqual(['network']);
    const e = dropLegacySheets({ hidden: [], moved: {}, sketches: [], report: stored });
    expect(e.report?.map((s) => s.view)).toEqual(['network']);
    // ohne solche Blätter: dasselbe Objekt
    const clean = { hidden: [], moved: {}, sketches: [], report: [sh({})] };
    expect(dropLegacySheets(clean)).toBe(clean);
    expect(dropLegacySheets({ hidden: [], moved: {}, sketches: [] }).report).toBeUndefined();
  });
  it('Luftlinien-Ringe: nur bei der Erreichbarkeit, nur wenn an, zählen beim Vergleich', () => {
    expect(normalizeSheet(sh({ rings: true })).rings).toBe(true);
    expect('rings' in normalizeSheet(sh({ rings: false }))).toBe(false);
    expect('rings' in normalizeSheet(sh({ view: 'routes', rings: true }))).toBe(false);
    expect(sameSheet(sh({ rings: true }), sh({}))).toBe(false);
    expect(sameSheet(sh({ rings: false }), sh({}))).toBe(true);
    expect(sheetFromState('reach', 'walk', all, layers, true).rings).toBe(true);
    expect(sheetFromState('network', 'walk', all, layers, true).rings).toBeUndefined();
  });
  it('Reichweite zu Fuß und mit dem Rad stehen nebeneinander, sortiert nach Ansicht', () => {
    let list = upsertSheet([], sh({ view: 'network' }));
    list = upsertSheet(list, sh({ mode: 'bike' }));
    list = upsertSheet(list, sh({ mode: 'walk', groups: ['green', 'supply'] }));
    expect(list.map(reportKey)).toEqual(['reach-walk', 'reach-bike', 'network']);
    // Themen in fester Reihenfolge
    expect(list[0].groups).toEqual(['supply', 'green']);
  });
  it('gleicher Schlüssel ersetzt den Stand, Entfernen nach Schlüssel', () => {
    const a = upsertSheet([sh({})], sh({ groups: ['education'] }));
    expect(a).toHaveLength(1);
    expect(a[0].groups).toEqual(['education']);
    expect(removeSheet(a, 'reach-walk')).toEqual([]);
  });
  it('Vergleich und Stand der Bedienung', () => {
    expect(sameSheet(sh({ groups: ['green', 'supply'] }), sh({ groups: ['supply', 'green'] }))).toBe(true);
    expect(sameSheet(sh({}), sh({ groups: ['green'] }))).toBe(false);
    expect(sheetFromState('layers', 'bike', all, ['green', 'planning'])).toEqual({ view: 'layers', mode: 'walk', groups: all, sheets: ['planning', 'green'] });
  });
  it('doppelte gespeicherte Blätter werden zusammengefasst', () => {
    expect(reportOf({ report: [sh({}), sh({ groups: ['green'] })] })).toHaveLength(1);
  });
  it('Themen zählen nur bei Ansichten mit Zielen, Ebenen nur bei „Schichten“', () => {
    expect(sameSheet(sh({ view: 'network', groups: ['green'] }), sh({ view: 'network' }))).toBe(true);
    expect(sameSheet(sh({ view: 'reach', groups: ['green'] }), sh({ view: 'reach' }))).toBe(false);
    expect(sameSheet(sh({ view: 'reach', sheets: ['use'] }), sh({ view: 'reach' }))).toBe(true);
    expect(sameSheet(sh({ view: 'layers', sheets: ['use'] }), sh({ view: 'layers' }))).toBe(false);
  });
});

describe('Steckbrief: nächstes Ziel entlang des Netzes', () => {
  const route = (category: MapRoute['category'], poiId: string, length: number): MapRoute => ({ category, poiId, pts: [], length, air: length / 1.3, detour: 1.3, minutes: length / 80 });
  const map = {
    pois: [
      { id: 'w1', category: 'park', group: 'green', name: 'Palaisgarten', at: [100, 0], air: 239 },
      { id: 'w2', category: 'park', group: 'green', name: 'Palaispark', at: [0, 300], air: 280 },
      { id: 'n3', category: 'primary_school', group: 'education', at: [50, 50], air: 70 }
    ],
    reach: {
      walk: { routes: [route('park', 'w2', 354), route('primary_school', 'n3', 120)] },
      bike: { routes: [route('park', 'w1', 400)] }
    }
  } as unknown as SiteMap;

  it('Name und Entfernung gehören zum selben Ziel (Ziel der Route, nicht das luftliniennächste)', () => {
    const n = networkNearest(map, 'walk');
    expect(n.get('park')?.poi?.name).toBe('Palaispark');
    expect(n.get('park')?.route.length).toBe(354);
    // Ziel ohne Namen: kein fremder Name
    expect(n.get('primary_school')?.poi?.id).toBe('n3');
    expect(n.get('primary_school')?.poi?.name).toBeUndefined();
    expect(networkNearest(map, 'bike').get('park')?.poi?.name).toBe('Palaisgarten');
  });
  it('je Kategorie die kürzere Route; ohne Plan leer', () => {
    const twice = { ...map, reach: { ...map.reach, walk: { routes: [route('park', 'w2', 354), route('park', 'w1', 300)] } } } as unknown as SiteMap;
    expect(networkNearest(twice).get('park')?.poi?.name).toBe('Palaisgarten');
    expect(networkNearest(null).size).toBe(0);
  });
});
