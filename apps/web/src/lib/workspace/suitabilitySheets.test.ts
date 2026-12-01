import { describe, expect, it } from 'vitest';
import {
  annexSources,
  keyFacts,
  keyStatements,
  licenceCredits,
  locationHeadline,
  marketBars,
  marketCredit,
  overviewHeadline,
  planningSentence,
  quality,
  riskHeadline,
  riskRows,
  topCriteria
} from './suitabilitySheets';
import type { CriterionId, CriterionUnit, SuitabilityChecklistItem, SuitabilityCriterion, SuitabilityMarket, SuitabilityProfile, SubAreaId, SuitabilitySubArea } from './suitabilityTypes';

// Testfall nach dem Dresdner Beispielprojekt (Stand 20.11.2026, Profil Familie)
const c = (id: CriterionId, weight: number, score: number | null, p: Partial<SuitabilityCriterion> = {}): SuitabilityCriterion => ({
  id,
  weight,
  defaultWeight: weight,
  inputWeight: weight,
  unit: 'm' as CriterionUnit,
  value: 500,
  score,
  points: score === null ? null : (score * weight) / 100,
  maxPoints: score === null ? null : weight,
  source: null,
  ...p
});
const sub = (id: SubAreaId, weight: number, score: number | null, criteria: SuitabilityCriterion[]): SuitabilitySubArea => ({ id, weight, defaultWeight: weight, inputWeight: weight, score, dataBasis: 1, provisional: false, criteria });

function dresden(): SuitabilityProfile {
  return {
    id: 'family',
    score: null,
    dataBasis: 0.96,
    customWeights: false,
    blocks: [{ reason: 'exclusion', criterion: 'flood' }],
    subAreas: [
      sub('location', 35, 72, [
        c('kita', 20, 33, { value: 933, target: { poiId: 'a', name: 'Kita Sonnenschein', minutes: 12 } }),
        c('primary_school', 15, 43, { value: 1110 }),
        c('school_route', 10, null, { unit: 'count', value: null, missing: 'no-crossing-data' }),
        c('playground', 10, 77, { value: 379 }),
        c('park', 10, 94, { value: 354 }),
        c('supermarket', 15, 100, { value: 410 }),
        c('stop', 10, 100, { value: 73 }),
        c('transit_frequency', 5, 100, { unit: 'perhour', value: 119, source: { id: 'gtfs', name: 'gtfs.de, Deutschland-Feed (Daten: DELFI e.V.), CC BY 4.0 – Abfahrten werktags 7–9 Uhr' } }),
        c('gp', 5, 92, { value: 718, source: { id: 'osm', name: 'OpenStreetMap, eigene Wegeberechnung' } })
      ]),
      sub('environment', 30, 48, [
        c('noise_lden', 25, 14, { unit: 'db', value: 77, sides: { loud: { value: 77, score: 0 }, quiet: { value: 69.4, score: 30 }, loudShare: 0.5 } }),
        c('noise_lnight', 30, 23, { unit: 'db', value: 70.2, sides: { loud: { value: 70.2, score: 0 }, quiet: { value: 60.2, score: 46 }, loudShare: 0.5 } }),
        c('green_share', 25, 72, { unit: 'share', value: 0.23 }),
        c('sun_march', 10, 100, { unit: 'share', value: 1 }),
        c('sun_winter', 10, 100, { unit: 'share', value: 0.99 })
      ]),
      sub('risks', 20, 63, [
        c('flood', 30, 0, { unit: 'class', value: null, valueClass: 'designated', exclusion: { kind: 'found', checked: false } }),
        c('heavy_rain', 15, 100, { unit: 'depth', value: 0.05 }),
        c('radon', 10, 48, { unit: 'index', value: 68.7 }),
        c('nature', 10, 100, { unit: 'class', value: null, valueClass: 'none' }),
        c('contamination', 5, null, { unit: 'class', value: null, missing: 'not-available', exclusion: { kind: 'missing', checked: false } })
      ]),
      sub('planning', 15, 95, [
        c('planning_basis', 25, 85, { unit: 'class', value: null, valueClass: 'inner' }),
        c('floor_area', 15, 91, { unit: 'ratio', value: 1.06, note: { gfa: 4200, units: 48 } }),
        c('access', 20, 100, { unit: 'class', value: null, valueClass: 'local' })
      ])
    ]
  };
}
const checklist: SuitabilityChecklistItem[] = [
  { id: 'soil', group: 'ground', status: 'open' },
  { id: 'contamination', group: 'authorities', status: 'open', criterion: 'contamination', blocksWhenOpen: true }
];
const market: SuitabilityMarket = {
  figures: [
    { id: 'rent', unit: 'eur_sqm', value: 6.36, km: 10.66, compare: [{ level: 'region', value: 7.2 }, { level: 'germany', value: 7.28 }], source: null },
    { id: 'vacancy', unit: 'share', value: 0, km: 0.109, compare: [{ level: 'region', value: 0.038 }], source: null }
  ],
  sources: [
    { id: 'zensus2022', name: 'Zensus 2022', attribution: '© Statistische Ämter des Bundes und der Länder, Zensus 2022', license: 'Datenlizenz Deutschland – Namensnennung 2.0', stand: '15.05.2022' },
    { id: 'inkar', name: 'BBSR INKAR 2025', attribution: '© BBSR Bonn 2025, INKAR 2025 (www.inkar.de); Auszug: Kreiswerte, gerundet', license: 'Datenlizenz Deutschland – Namensnennung 2.0' }
  ]
};

describe('Einordnung', () => {
  it('ab 70 gut, ab 50 mittel, darunter schwach; ohne Note keine', () => {
    expect([quality(70), quality(69), quality(50), quality(49), quality(null)]).toEqual(['good', 'medium', 'medium', 'weak', null]);
  });
});

describe('Kernaussagen aus den Beiträgen der Kriterien', () => {
  it('Pluspunkt: größter Beitrag über der Mitte; Schwäche: größter verschenkter Beitrag ohne Ausschlusskriterien', () => {
    const k = keyFacts(dresden(), checklist);
    // Supermarkt 35 % × 15 % × (100 − 50) = 2,6 Punkte schlägt Grünanteil 30 % × 25 % × 22 = 1,65
    expect(k.plus?.c.id).toBe('supermarket');
    // Lärm nachts 30 % × 30 % × 77 = 6,9 Punkte; Hochwasser (Note 0) zählt als Ausschlussgrund nicht als Schwäche
    expect(k.weakness?.c.id).toBe('noise_lnight');
  });
  it('offene Prüfung: ungeprüfter Ausschlussgrund vor fehlender Auskunft vor Prüfliste', () => {
    const p = dresden();
    expect(keyFacts(p, checklist).check).toMatchObject({ kind: 'exclusion', c: { id: 'flood' } });
    p.subAreas[2]!.criteria[0]!.exclusion!.checked = true;
    expect(keyFacts(p, checklist).check).toMatchObject({ kind: 'missing-info', c: { id: 'contamination' } });
    expect(keyFacts(p, [{ id: 'easements', group: 'legal', status: 'problem' }, ...checklist]).check).toMatchObject({ kind: 'checklist-problem', item: { id: 'easements' } });
    p.subAreas[2]!.criteria[4]!.exclusion!.checked = true;
    // danach fehlende Daten mit dem größten Gewicht (Schulweg), erst dann offene Prüflistenpunkte
    expect(keyFacts(p, [{ id: 'soil', group: 'ground', status: 'open' }]).check).toMatchObject({ kind: 'missing-data', c: { id: 'school_route' } });
  });
  it('ohne Schwächen unter 60 keine Schwäche, ohne Noten ab 60 kein Pluspunkt', () => {
    const p = dresden();
    for (const s of p.subAreas) for (const x of s.criteria) if (x.score !== null) x.score = 80;
    expect(keyFacts(p).weakness).toBeNull();
    for (const s of p.subAreas) for (const x of s.criteria) if (x.score !== null) x.score = 55;
    expect(keyFacts(p).plus).toBeNull();
  });
  it('drei Aussagen mit Wert; die offene Prüfung zum Ausschlussgrund ist als Problem markiert', () => {
    const ks = keyStatements(dresden(), checklist);
    expect(ks.map((k) => k.kind)).toEqual(['plus', 'weakness', 'check']);
    expect(ks[1]!.value).toMatch(/70[.,]2 \/ 60[.,]2 dB\(A\)/);
    expect(ks[2]).toMatchObject({ problem: true });
    expect(ks[2]!.value).toMatch(/designated flood area/);
  });
});

describe('Überschriften als Aussage', () => {
  it('Blatt 1: Lage, größte Schwäche – wichtigste Prüfung', () => {
    expect(overviewHeadline(dresden(), checklist)).toBe('Good location, loud street – clarify Flooding');
  });
  it('Blatt 1 ohne Schwäche und ohne offene Prüfung: nur die Lage', () => {
    const p = dresden();
    for (const s of p.subAreas) for (const x of s.criteria) {
      if (x.score !== null) x.score = 90;
      delete x.exclusion;
      delete x.missing;
      if (x.score === null) x.score = 90;
    }
    expect(overviewHeadline(p, [])).toBe('Good location');
  });
  it('Blatt 2: Alltagswege und schwächste Umweltgröße', () => {
    expect(locationHeadline(dresden())).toBe('Short everyday routes, loud street');
    const p = dresden();
    p.subAreas[1] = sub('environment', 30, 85, [c('noise_lnight', 30, 80), c('green_share', 25, 90)]);
    p.subAreas[0]!.score = 45;
    expect(locationHeadline(p)).toBe('Long everyday routes, quiet and green');
  });
  it('Blatt 3: Befund der Risiken und Miete gegen den Bund', () => {
    expect(riskHeadline(dresden(), checklist, market)).toBe('Clarify Flooding at the site, rents above the German average');
    const p = dresden();
    p.subAreas[2]!.criteria[0]!.exclusion!.checked = true;
    // Befund geprüft: genannt, nicht „kein Ausschlussgrund“
    expect(riskHeadline(p, checklist)).toBe('Exclusion reason checked: Flooding');
    p.subAreas[2]!.criteria[0]!.exclusion = undefined;
    p.subAreas[2]!.criteria[0]!.score = 100;
    expect(riskHeadline(p, checklist)).toMatch(/^No exclusion reason found, contaminated land information still missing$/);
  });
});

describe('wichtigste Kriterien je Teilbereich', () => {
  it('nach Gewicht, bei Gleichstand das entschiedenere; ohne Daten nie', () => {
    const p = dresden();
    expect(topCriteria(p.subAreas[0]!).map((x) => x.id)).toEqual(['kita', 'supermarket', 'primary_school']);
    expect(topCriteria(p.subAreas[1]!).map((x) => x.id)).toEqual(['noise_lnight', 'noise_lden', 'green_share']);
    expect(topCriteria(p.subAreas[2]!, 5).map((x) => x.id)).not.toContain('contamination');
  });
  it('Gewicht 0 nimmt ein Kriterium heraus', () => {
    const s = sub('location', 35, 72, [c('kita', 0, 33), c('park', 10, 94)]);
    expect(topCriteria(s).map((x) => x.id)).toEqual(['park']);
  });
});

describe('Risiken, Planungsrecht, Markt', () => {
  it('Risiken mit Status, Befunde zuerst; Ausschlussgrund gekennzeichnet', () => {
    const rows = riskRows(dresden());
    expect(rows.map((r) => [r.c.id, r.status])).toEqual([
      ['flood', 'found'],
      ['radon', 'found'],
      ['contamination', 'missing'],
      ['heavy_rain', 'ok'],
      ['nature', 'ok']
    ]);
    expect(rows[0]!.exclusion).toBe(true);
    expect(rows[1]!.exclusion).toBe(false);
  });
  it('Planungsrecht in einem Satz', () => {
    expect(planningSentence(dresden())).toBe('§ 34: built-up area; the scenario reaches FAR 1.06 with 48 apartments.');
  });
  it('Mietvergleich: Grundstück, 1 km, Umgebung, Deutschland; Leerstand ohne Bundeswert', () => {
    expect(marketBars(market, 'rent')?.bars.map((b) => [b.level, b.value])).toEqual([
      ['plot', 6.36],
      ['km', 10.66],
      ['area', 7.2],
      ['germany', 7.28]
    ]);
    expect(marketBars(market, 'vacancy', false)?.bars.map((b) => b.level)).toEqual(['km', 'area']);
    expect(marketBars(undefined, 'rent')).toBeNull();
  });
});

describe('Quellen: Fußzeile und Anhang', () => {
  it('Lizenzpflichtige Kurzangaben bleiben: OSM, DELFI CC BY, BBSR und Zensus mit dl-de', () => {
    const p = dresden();
    const srcs = p.subAreas.flatMap((s) => s.criteria.map((x) => x.source));
    expect(licenceCredits(srcs, market.sources)).toEqual([
      '© OpenStreetMap contributors (ODbL)',
      'Data: DELFI e.V., CC BY 4.0',
      '© Statistische Ämter des Bundes und der Länder, Zensus 2022 (dl-de/by-2.0)',
      '© BBSR Bonn 2025, INKAR 2025 (dl-de/by-2.0)'
    ]);
    expect(licenceCredits([], [], { osm: true })).toEqual(['© OpenStreetMap contributors (ODbL)']);
    expect(marketCredit({ attribution: '© BKG (2026) dl-de/by-2-0, Datenquellen: https://x', license: 'Datenlizenz Deutschland – Namensnennung 2.0' })).toBe('© BKG (2026) (dl-de/by-2.0)');
  });
  it('Anhang: jede Quelle einmal, Marktquellen mit vollem Vermerk und Lizenz', () => {
    const list = annexSources([{ id: 'a', name: 'OSM', stand: '2026' }, { id: 'a', name: 'OSM' }, null], market.sources, ['Routes: own calculation']);
    expect(list.map((s) => s.name)).toEqual(['OSM', 'Zensus 2022', 'BBSR INKAR 2025', 'Routes: own calculation']);
    expect(list[2]!.detail).toContain('INKAR 2025 (www.inkar.de); Auszug');
    expect(list[2]!.detail).toContain('Datenlizenz Deutschland – Namensnennung 2.0');
  });
});
