import { describe, expect, it } from 'vitest';
import type { PlanningLaw, SiteModel } from '@/model';
import {
  absArea, allowedSetbackArea, contextFigures, emptyProject, lawDefaults, lonLatToUtm, outsideArea, parseProject, potential,
  serializeProject, setbackRuleFor, sunPosition, union, utmToLonLat, wallSetbacks,
} from './index';

describe('crs', () => {
  it('Mittelmeridian am Äquator ⇒ E 500 000, N 0', () => {
    const r = lonLatToUtm(15, 0, 33);
    expect(r.x).toBeCloseTo(500000, 3);
    expect(r.y).toBeCloseTo(0, 3);
  });
  it('Hin- und Rückweg Dresden auf < 1 mm', () => {
    const r = lonLatToUtm(13.7357, 51.0638, 33);
    expect(r.x).toBeGreaterThan(411000);
    expect(r.x).toBeLessThan(413000);
    expect(r.y).toBeGreaterThan(5657000);
    expect(r.y).toBeLessThan(5660000);
    const b = utmToLonLat(r.x, r.y, 33);
    expect(Math.abs(b.lon - 13.7357) * 111000 * Math.cos((51 * Math.PI) / 180)).toBeLessThan(0.001);
    expect(Math.abs(b.lat - 51.0638) * 111000).toBeLessThan(0.001);
  });
  it('Meridiankonvergenz ≈ atan(tan Δλ · sin φ)', () => {
    const r = lonLatToUtm(13.7357, 51.0638, 33);
    const approx = (Math.atan(Math.tan(((13.7357 - 15) * Math.PI) / 180) * Math.sin((51.0638 * Math.PI) / 180)) * 180) / Math.PI;
    expect(r.convergenceDeg).toBeCloseTo(approx, 2);
  });
});

describe('sun', () => {
  it('Dresden 21.06. wahrer Mittag ≈ 62,4° Höhe, Süd', () => {
    const t = Date.UTC(2026, 5, 21, 11, 6);
    const p = sunPosition(t, 13.7357, 51.0638);
    expect(p.elevationDeg).toBeGreaterThan(61.8);
    expect(p.elevationDeg).toBeLessThan(63);
    expect(Math.abs(p.azimuthDeg - 180)).toBeLessThan(3);
  });
  it('nachts negative Höhe', () => {
    expect(sunPosition(Date.UTC(2026, 11, 21, 23, 0), 13.7, 51).elevationDeg).toBeLessThan(0);
  });
});

describe('setbacks', () => {
  const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  it('0,4 H mit Mindestmaß 3 m', () => {
    const s = wallSetbacks(sq, 10, setbackRuleFor('SN'));
    expect(s).toHaveLength(4);
    for (const w of s) expect(absArea(w.ring)).toBeCloseTo(40, 3);
    const low = wallSetbacks(sq, 5, setbackRuleFor('BY'));
    expect(low[0]!.depthM).toBe(3);
  });
  it('Abstandsfläche außerhalb des Grundstücks wird erkannt; Straße bis zur Mitte zulässig', () => {
    const site = [{ x: -5, y: -5 }, { x: 15, y: -5 }, { x: 15, y: 15 }, { x: -5, y: 15 }];
    const s = wallSetbacks(sq, 15, setbackRuleFor('SN')); // T = 6 m > 5 m Abstand
    const allowed = allowedSetbackArea(site, [], 0);
    expect(outsideArea(s[0]!.ring, allowed)).toBeGreaterThan(5);
    const withStreet = allowedSetbackArea(site, [0], 6); // Kante 0 = Südkante (y = -5)
    expect(outsideArea(s[0]!.ring, withStreet)).toBeLessThan(0.05);
  });
  it('Vereinigung zweier angrenzender Flurstücke', () => {
    const a = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    const b = [{ x: 10, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 10, y: 10 }];
    const u = union([a, b]);
    expect(u).toHaveLength(1);
    expect(absArea(u[0]!)).toBeCloseTo(200, 3);
  });
});

function site(): SiteModel {
  const ring = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }];
  const nb = (id: string, x: number, y: number, h: number) => ({
    id, footprint: [{ x, y }, { x: x + 20, y }, { x: x + 20, y: y + 12 }, { x, y: y + 12 }], groundZ: 110, heightM: h + 3, eavesM: h,
    storeys: Math.round(h / 3), lod: 'LoD2' as const, onSite: false, source: { origin: 'daten' as const, label_de: 'Test' },
  });
  return {
    id: 't', name: 'Test', crs: 'EPSG:25833', origin: { x: 412000, y: 5658000 }, lonLat: { lon: 13.73, lat: 51.06 }, convergenceDeg: -1,
    state: 'SN', municipality: 'Dresden', parcels: [], boundary: ring,
    buildings: [nb('a', -30, 0, 15), nb('b', 70, 10, 18), nb('c', 10, 50, 12), nb('d', 20, -25, 15)], sources: [],
  };
}

describe('law + potential', () => {
  it('§ 34 aus der Umgebung, sonst § 17 BauNVO', () => {
    const s = site();
    const fig = contextFigures(s, 100);
    expect(fig.buildingCount).toBe(4);
    expect(fig.eavesFrameM).toBeCloseTo(16.65, 2);
    const law = lawDefaults(s, fig);
    expect(law.storeysMax.source.origin).toBe('abgeleitet');
    expect(law.storeysMax.value).toBe(6);
    expect(law.parkingPerUnit.value).toBe(0.8);
    const lawNo = lawDefaults({ ...s, buildings: [] }, contextFigures({ ...s, buildings: [] }));
    expect(lawNo.grz.value).toBe(0.4);
    expect(lawNo.grz.source.origin).toBe('annahme');
  });
  it('Potential: GR = GRZ · A, Wohnungen aus WF', () => {
    const s = site();
    const law: PlanningLaw = lawDefaults({ ...s, buildings: [] }, null);
    const p = potential(s, law);
    expect(p.siteAreaM2).toBeCloseTo(2400, 3);
    expect(p.grMaxM2).toBeCloseTo(960, 3);
    expect(p.gfMaxM2).toBeCloseTo(2880, 3);
    expect(p.units).toBeGreaterThan(20);
    expect(p.mix.reduce((a, m) => a + m.count, 0)).toBe(p.units);
  });
});

describe('projectFile', () => {
  it('Speichern und Laden ergibt dasselbe Projekt', () => {
    const p = { ...emptyProject('Test', '2026-11-06T10:00:00Z', '0.1.0'), site: site(), law: lawDefaults(site(), null) };
    const r = parseProject(serializeProject(p, '2026-11-06T11:00:00Z'));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.project.site?.boundary).toEqual(p.site.boundary);
      expect(r.project.savedAt).toBe('2026-11-06T11:00:00Z');
    }
  });
  it('fehlerhafte Datei ⇒ Meldung', () => {
    expect(parseProject('{').ok).toBe(false);
    const r = parseProject(JSON.stringify({ schema: 'bkgh-project/1', name: 1 }));
    expect(r.ok).toBe(false);
  });
});

import { facadeSamples, sunHours } from './index';
describe('sunHours', () => {
  const box = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
  it('Südfassade frei: mehr Sonne als Nordfassade; Verschattung durch hohen Nachbarn im Süden', () => {
    const day = Date.UTC(2026, 2, 21);
    const s = sunHours(facadeSamples(box, 1, 3), [], day, 13.7, 51.05, 0);
    const south = s.filter((x) => x.n.y < -0.9), north = s.filter((x) => x.n.y > 0.9);
    const avg = (a: typeof s) => a.reduce((t, x) => t + x.hours, 0) / a.length;
    expect(avg(south)).toBeGreaterThan(8);
    expect(avg(north)).toBeLessThan(2);
    const wall = [{ x: -10, y: -20 }, { x: 30, y: -20 }, { x: 30, y: -15 }, { x: -10, y: -15 }];
    const s2 = sunHours(facadeSamples(box, 1, 3), [{ ring: wall, z0: 0, h: 40 }], day, 13.7, 51.05, 0);
    expect(avg(s2.filter((x) => x.n.y < -0.9))).toBeLessThan(avg(south) - 3);
  });
});
