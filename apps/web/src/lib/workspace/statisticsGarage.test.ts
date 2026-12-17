// Freifläche oberirdisch (Nutzer 17.12.2026): eine Tiefgarage unter dem Hof verbraucht keine Freifläche und keine Flächennutzung,
// oberirdische Stellplätze schon.
import { describe, expect, it } from 'vitest';
import { computeScenarioStatistics } from './statistics';
import { siteUse } from './report';

const rect = (w: number, h: number) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
const tf = { position: { x: 0, y: 0, z: 0 }, rotation: 0, scale: { x: 1, y: 1, z: 1 } };
const site = { id: 's', type: 'zone', footprint: { type: 'polygon', polygon: rect(100, 40) }, transformation: tf, properties: { type: 'site-boundary', isVisible: true } };
const parking = (id: string, type: string) => ({ id, type: 'parking', footprint: { type: 'polygon', polygon: rect(50, 40) }, transformation: tf, properties: { type, isVisible: true, areaPerParkingSpot: 25 } });

describe('Tiefgarage und Freifläche', () => {
  it('Tiefgarage zählt nicht als Parkfläche, die Freifläche bleibt', () => {
    const s = computeScenarioStatistics([site, parking('tg', 'underground-parking')] as never);
    expect(s.areas.parkingArea).toBe(0);
    expect(s.areas.undergroundParkingArea).toBeCloseTo(2000);
    expect(s.areas.openArea).toBeCloseTo(4000);
    expect(siteUse(s.areas).segments.map((x) => x.key)).toEqual(['open']);
  });

  it('oberirdischer Parkplatz verbraucht Freifläche', () => {
    const s = computeScenarioStatistics([site, parking('p', 'ground-parking')] as never);
    expect(s.areas.parkingArea).toBeCloseTo(2000);
    expect(s.areas.undergroundParkingArea).toBeUndefined();
    expect(s.areas.openArea).toBeCloseTo(2000);
  });
});
