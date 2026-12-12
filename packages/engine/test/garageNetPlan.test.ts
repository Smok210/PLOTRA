// Konzept 114 (Nutzer 10.12. und 12.12.2026): Tiefgarage aus dem Gassennetz – erst Raster, Gassen und Kerne, dann die Rampe an der
// Straße, zuletzt der Umriss als Hülle
import { describe, expect, it } from 'vitest';
import { garageLayout, planGarageNet, NET_ARRANGEMENT, type StreetEdge } from '../src/garage';
import { polygonArea, pointInPolygon, type V } from '../src/geometry';

const rect = (x0: number, y0: number, x1: number, y1: number): V[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const props = { spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5, spotAngle: null, land: null };

describe('Tiefgarage aus dem Gassennetz (planGarageNet)', () => {
  // Grundstück 60 × 50 m, Straße an der Südseite; zwei Zeilen von 13 m Tiefe quer zur Straße mit je zwei Treppenhäusern, dazwischen
  // der Hof (26 m) – dort hat die Rampe ganz neben den Häusern Platz
  const zone = rect(0, 0, 60, 50);
  const streets: StreetEdge[] = [[{ x: 0, y: 0 }, { x: 60, y: 0 }, 8]];
  const parts = [rect(4, 3, 17, 47), rect(43, 3, 56, 47)];
  const cores = [rect(8, 12, 14, 15), rect(8, 34, 14, 37), rect(46, 12, 52, 15), rect(46, 34, 52, 37)];

  it('plant im Block der Häuser: Rampe an der Straße, Umriss im Grundstück mit wenigen Ecken, Bedarf gedeckt', { timeout: 300_000 }, () => {
    // Bedarf knapp unter dem, was der Block gibt: nichts zu kürzen
    const g = planGarageNet(zone, parts, cores, streets, 46, 2, props)!;
    expect(g).toBeTruthy();
    expect(g.hint).toBe(NET_ARRANGEMENT);
    expect(g.ramp).toBeTruthy();
    // Portal (ramp[0]–ramp[1]) höchstens 10 m hinter der Straße – davor liegt die Zufahrt im Freien (garageNet PORTAL_SET)
    expect((g.ramp![0]!.y + g.ramp![1]!.y) / 2).toBeLessThanOrEqual(10);
    expect(g.ramp![2]!.y).toBeGreaterThan(g.ramp![0]!.y);
    expect(g.levels).toBe(1);
    expect(g.spotsPerLevel).toBeGreaterThanOrEqual(46);
    expect(g.polygon.length).toBeLessThanOrEqual(12);
    for (const p of g.polygon) expect(p.x > -0.01 && p.x < 60.01 && p.y > -0.01 && p.y < 50.01).toBe(true);
    // die Häuser stehen ganz auf der Garage (ihre Außenwände laufen ins UG)
    for (const q of parts) { const cx = (q[0]!.x + q[2]!.x) / 2, cy = (q[0]!.y + q[2]!.y) / 2; for (const c of q) expect(pointInPolygon({ x: c.x + Math.sign(cx - c.x) * 0.05, y: c.y + Math.sign(cy - c.y) * 0.05 }, g.polygon)).toBe(true); }
    // im gespeicherten Umriss legt die App dasselbe Netz: gleiche Platzzahl, Rampe angeschlossen
    const l = garageLayout(g.polygon, g.cores, g.ramp, { ...props, arrangement: NET_ARRANGEMENT });
    expect(l.spots.length).toBe(g.spotsPerLevel);
    expect(l.rampLinked).not.toBe(false);
    expect(Math.abs(polygonArea(g.polygon))).toBeLessThanOrEqual(60 * 50 + 1);
  });

  // Nutzer 12.12.2026: „Ja, nach Bedarf“
  it('kürzt nach Bedarf: kleinere Garage, die den Bedarf auf einer Ebene deckt; nur ein Teil der Häuser liegt darauf', { timeout: 600_000 }, () => {
    const full = planGarageNet(zone, parts, cores, streets, 46, 2, props)!;
    const g = planGarageNet(zone, parts, cores, streets, 20, 2, props)!;
    expect(g).toBeTruthy();
    expect(g.levels).toBe(1);
    expect(g.limited).toBe(false);
    expect(g.spotsPerLevel).toBeGreaterThanOrEqual(20);
    expect(g.spotsPerLevel).toBeLessThan(full.spotsPerLevel);
    expect(Math.abs(polygonArea(g.polygon))).toBeLessThan(Math.abs(polygonArea(full.polygon)) * 0.9);
    expect(g.ramp).toBeTruthy();
    const l = garageLayout(g.polygon, g.cores, g.ramp, { ...props, arrangement: NET_ARRANGEMENT });
    expect(l.spots.length).toBe(g.spotsPerLevel);
    expect(l.rampLinked).not.toBe(false);
  });

  it('ohne Straße oder ohne Bedarf: keine Netz-Planung (die bisherige Planung gilt)', () => {
    expect(planGarageNet(zone, parts, cores, [], 30, 2, props)).toBeNull();
    expect(planGarageNet(zone, parts, cores, streets, 0, 2, props)).toBeNull();
  });

  it('reicht der Block nicht, plant das Netz im ganzen Grundstück oder auf mehr Ebenen', { timeout: 300_000 }, () => {
    const g = planGarageNet(zone, parts, cores, streets, 90, 2, props)!;
    expect(g).toBeTruthy();
    expect(g.spots).toBe(g.spotsPerLevel * g.levels);
    expect(g.limited).toBe(g.spots < 90);
    expect(g.levels).toBeLessThanOrEqual(2);
  });
});
