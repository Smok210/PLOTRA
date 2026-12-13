import { describe, expect, it } from 'vitest';
import { followRamp, nearestSnap, rampSnapsOf, type RampSite } from './garageRamp';

// Garage 30 × 60 m, Straße an der Nordkante (y = 60), ein Kern in der Mitte
const site: RampSite = {
  outline: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 60 }, { x: 0, y: 60 }],
  cores: [[{ x: 12, y: 28 }, { x: 18, y: 28 }, { x: 18, y: 34 }, { x: 12, y: 34 }]],
  buildings: [],
  width: 6.5,
  props: {},
  streets: [[{ x: -10, y: 60 }, { x: 40, y: 60 }]] as never,
  drives: []
};

describe('Rampe einrasten (Nutzer 13.12.2026)', () => {
  const snaps = rampSnapsOf(site);
  it('zulässige Lagen: nur an der Straße, keine doppelt, keine mit Hindernis', () => {
    expect(snaps.length).toBeGreaterThan(2);
    for (const s of snaps) {
      expect(followRamp(site, s.centre)?.problem ?? null).toBeNull();
      // Portal an der Straße: die Rampe reicht bis nahe an y = 60 (Längsrampe an der Seitenwand: bis 1 m davor)
      expect(Math.max(...s.ramp.map((p) => p.y))).toBeGreaterThan(58.5);
    }
    expect(new Set(snaps.map((s) => `${s.parallel}${Math.round(s.centre.x * 2)}:${Math.round(s.centre.y * 2)}`)).size).toBe(snaps.length);
  });
  it('unzulässige Zeigerlage (Südwand, keine Straße) → nächste zulässige Lage', () => {
    const p = { x: 15, y: 3 };
    expect(followRamp(site, p)?.problem).toBeTruthy();
    const sn = nearestSnap(snaps, p)!;
    expect(sn).toBeTruthy();
    const d = Math.hypot(sn.centre.x - p.x, sn.centre.y - p.y);
    for (const s of snaps) expect(Math.hypot(s.centre.x - p.x, s.centre.y - p.y)).toBeGreaterThanOrEqual(d - 1e-9);
  });
});
