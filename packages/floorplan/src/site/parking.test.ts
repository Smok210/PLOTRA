import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PlanningLaw, Sourced } from '@/model';
import { blankSite, cleanRing, heightProfile, lawDefaults, parkingDemand, parseBoundary, withBoundary } from './index';

const S = <T,>(value: T, origin: 'daten' | 'nutzer' | 'annahme' = 'annahme'): Sourced<T> => ({ value, source: { origin, label_de: 't' } });
const law = (p: Partial<PlanningLaw>) => ({ parkingPerUnit: S(1), ...p }) as Pick<PlanningLaw, 'parkingPerUnit' | 'parkingStatute' | 'subsidizedShare' | 'transitReduction'>;

describe('Stellplatzschlüssel', () => {
  it('Leipzig staffelt nach Wohnfläche (≤ 50 m² 0,5, sonst 0,7) und rundet auf', () => {
    const d = parkingDemand(law({ parkingStatute: S('sn-leipzig') }), 'SN', [{ type: '1Zi', m2: 40 }, { type: '2Zi', m2: 60 }, { type: '3Zi', m2: 78 }]);
    expect(d.car).toBe(2); // 0,5 + 0,7 + 0,7 = 1,9 → 2
    expect(d.bike).toBe(6);
  });
  it('Dresden: geförderte Wohnungen 0,6, ÖPNV-Abschlag höchstens 30 %', () => {
    const units = Array.from({ length: 10 }, () => ({ type: '2Zi' as const, m2: 60 }));
    expect(parkingDemand(law({ parkingStatute: S('sn-dresden') }), 'SN', units).car).toBe(8);
    expect(parkingDemand(law({ parkingStatute: S('sn-dresden'), subsidizedShare: S(0.5) }), 'SN', units).car).toBe(7); // 5·0,8 + 5·0,6
    expect(parkingDemand(law({ parkingStatute: S('sn-dresden'), transitReduction: S(0.9) }), 'SN', units).car).toBe(6); // 8 · 0,7 = 5,6 → 6
  });
  it('Bayern ohne Satzung: Pauschalwert aus dem Baurecht als Annahme; eigene Eingabe geht vor', () => {
    const units = Array.from({ length: 4 }, () => ({ type: '3Zi' as const, m2: 80 }));
    expect(parkingDemand(law({ parkingPerUnit: S(0), parkingStatute: S(null) }), 'BY', units).car).toBe(0);
    expect(parkingDemand(law({ parkingPerUnit: S(1.5, 'nutzer'), parkingStatute: S('by-muenchen') }), 'BY', units).car).toBe(6);
  });
});

describe('Grenze zeichnen', () => {
  const site = blankSite('SN', 13.7373, 51.0504, 'Test', 'Dresden');
  it('leeres Grundstück trägt Satzung der Gemeinde und Vorzone', () => {
    const l = lawDefaults(site, null);
    expect(l.parkingStatute?.value).toBe('sn-dresden');
    expect(l.frontSetbackM?.value).toBe(3);
  });
  it('gezeichneter Umriss ersetzt das Baugrundstück und übernimmt Straßenkanten auf derselben Linie', () => {
    const s2 = withBoundary(site, [{ x: -20, y: -15 }, { x: 10, y: -15 }, { x: 10, y: 10 }, { x: -20, y: 10 }], { origin: 'nutzer', label_de: 't' });
    expect(s2.parcels[0]?.areaM2).toBe(750);
    expect(s2.streetEdges).toEqual([0]);
  });
  it('GeoJSON in WGS84 wird in lokale Meter umgerechnet', () => {
    const d = 0.0002;
    const gj = JSON.stringify({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[13.7373 - d, 51.0504 - d], [13.7373 + d, 51.0504 - d], [13.7373 + d, 51.0504 + d], [13.7373 - d, 51.0504 + d], [13.7373 - d, 51.0504 - d]]] } });
    const r = parseBoundary(gj, site);
    expect(r).toHaveLength(4);
    expect(Math.abs(r[0]!.x)).toBeLessThan(20);
    expect(cleanRing([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }])).toHaveLength(4);
  });
});

describe('Höhenprofil', () => {
  it('Traufe begrenzt die Vollgeschosse, Staffel darüber, wenn die Gebäudehöhe reicht', () => {
    const l = lawDefaults(blankSite('SN', 13.7, 51.05), null, { storeysMax: S(6), eavesMaxM: S(13), heightMaxM: S(17) });
    const h = heightProfile(l);
    expect(h.storeysFull).toBe(4); // (13 − 0,3) / 3 = 4,2
    expect(h.limitedBy).toBe('traufe');
    expect(h.stacked).toBe(true); // 12,3 + 3 ≤ 17
    expect(heightProfile({ ...l, heightMaxM: S(14) }).stacked).toBe(false);
  });
});

// Die Recherche-Daten liegen außerhalb des Repos (PLOTRA_RESEARCH_DIR); ohne sie wird der Abgleich übersprungen.
const RESEARCH_DIR = process.env.PLOTRA_RESEARCH_DIR ?? resolve(__dirname, '../../../research');
const STELLPLATZ_JSON = resolve(RESEARCH_DIR, 'stellplatzschluessel.json');

describe.skipIf(!existsSync(STELLPLATZ_JSON))('Abgleich mit der Recherche', () => {
  it('parkingData.ts entspricht research/stellplatzschluessel.json', async () => {
    const { readFileSync } = await import('node:fs');
    const j = JSON.parse(readFileSync(STELLPLATZ_JSON, 'utf8')) as { stand: string; municipalities: { id: string; car: unknown }[]; states: Record<string, { defaultCarPerUnit: number | null }> };
    const { PARKING_STATUTE_DATA, STATE_PARKING_DATA, PARKING_DATA_STAND } = await import('./parkingData');
    expect(PARKING_DATA_STAND).toBe(j.stand);
    expect(PARKING_STATUTE_DATA.map((p) => p.id)).toEqual(j.municipalities.map((m) => m.id));
    for (const m of j.municipalities) expect(PARKING_STATUTE_DATA.find((p) => p.id === m.id)?.car).toEqual(m.car);
    for (const [k, v] of Object.entries(j.states)) expect(STATE_PARKING_DATA[k]?.defaultCarPerUnit).toBe(v.defaultCarPerUnit);
  });
  it('Nürnberg staffelt nach Größe, Frankfurt ohne Pflicht bis 14 WE', () => {
    const big = [{ type: '4Zi' as const, m2: 110 }, { type: '2Zi' as const, m2: 60 }];
    expect(parkingDemand(law({ parkingStatute: S('by-nuernberg') }), 'BY', big).car).toBe(3);
    const ten = Array.from({ length: 10 }, () => ({ type: '2Zi' as const, m2: 60 }));
    expect(parkingDemand(law({ parkingStatute: S('he-frankfurt') }), 'HE', ten).car).toBe(0);
  });
});

describe('Vorzone folgt der Bauflucht', () => {
  it('Nachbarn an der Straßenkante ⇒ Vorzone 0 m (abgeleitet), ohne Nachbarn 3 m', async () => {
    const { frontSetbackDefault } = await import('./law');
    const base = blankSite('SN', 13.7, 51.05); // Kante 0 = Südkante y = −15, Straße
    const nb = (id: string, x0: number) => ({ id, footprint: [{ x: x0, y: -15 }, { x: x0 + 12, y: -15 }, { x: x0 + 12, y: -3 }, { x: x0, y: -3 }], heightM: 15, groundZ: 0, lod: 'LoD2' as const, onSite: false, demolish: false, source: { origin: 'daten' as const, label_de: 't' } });
    const site = { ...base, buildings: [nb('a', -40), nb('b', 25)] };
    expect(frontSetbackDefault(site)).toMatchObject({ value: 0, source: { origin: 'abgeleitet' } });
    expect(frontSetbackDefault(base).value).toBe(3);
  });
});

describe('Grenze aus DXF', () => {
  it('größte geschlossene LWPOLYLINE in UTM bzw. lokalen Metern', () => {
    const site = blankSite('SN', 13.7373, 51.0504);
    const lw = (pts: number[][]) => ['0', 'LWPOLYLINE', '8', 'GRENZE', '90', String(pts.length), '70', '1', ...pts.flatMap(([x, y]) => ['10', String(x), '20', String(y)])];
    const dxf = ['0', 'SECTION', '2', 'ENTITIES', ...lw([[0, 0], [5, 0], [5, 5]]), ...lw([[-10, -10], [20, -10], [20, 15], [-10, 15]]), '0', 'ENDSEC', '0', 'EOF'].join('\n');
    const r = parseBoundary(dxf, site);
    expect(r).toHaveLength(4);
    expect(Math.round(Math.abs(r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]!; return a + p.x * q.y - q.x * p.y; }, 0) / 2))).toBe(750);
    const o = site.origin;
    const dxfUtm = ['0', 'SECTION', '2', 'ENTITIES', ...lw([[o.x, o.y], [o.x + 10, o.y], [o.x + 10, o.y + 10], [o.x, o.y + 10]]), '0', 'ENDSEC'].join('\n');
    expect(parseBoundary(dxfUtm, site)[0]).toEqual({ x: 0, y: 0 });
  });
});
