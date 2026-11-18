import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { jobWithModelAreas, withModelAreas } from './planAreas';
import type { FpJob, FpVariant } from './floorPlanDto';

const fx = (name: string): FpVariant => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as FpVariant;

describe('Raumflächen aus dem Bauteilmodell (Dok. 56 G3)', () => {
  it('Block 2 (84,3°): Wohnen 41,05 m² aus dem Modell statt 42,06 m² aus dem Polygon; Wohnfläche und Kennzahlen folgen', () => {
    const v = fx('planModel-g3-block2-ecke-84grad');
    const n = withModelAreas(v);
    const rooms = (x: FpVariant) => x.units.flatMap((u) => u.rooms);
    expect(rooms(v).some((r) => r.areaM2 === 42.06)).toBe(true);
    expect(rooms(n).some((r) => r.areaM2 === 42.06)).toBe(false);
    expect(rooms(n).some((r) => r.areaM2 === 41.05)).toBe(true);
    const d = n.units.reduce((s, u) => s + u.woflvM2, 0) - v.units.reduce((s, u) => s + u.woflvM2, 0);
    const dr = rooms(n).reduce((s, r) => s + r.areaM2, 0) - rooms(v).reduce((s, r) => s + r.areaM2, 0);
    expect(d).toBeCloseTo(dr, 2);
    expect(n.metrics!.wohnflaecheM2 - v.metrics!.wohnflaecheM2).toBeCloseTo(dr, 2);
    // idempotent
    expect(withModelAreas(n)).toBe(n);
  });
  it('Block 3: ein Polygon mit zwei Modellräumen (Diele + Flur) bleibt, wie es ist', () => {
    const v = fx('planModel-g3-block3-gebaeudefuge');
    const n = withModelAreas(v);
    expect(n.units.flatMap((u) => u.rooms).filter((r) => r.areaM2 === 10.44)).toHaveLength(v.units.flatMap((u) => u.rooms).filter((r) => r.areaM2 === 10.44).length);
  });
  it('ohne Modell unverändert; Aufträge: Ergebnis und Zwischenstand je Abschnitt', () => {
    const v = fx('planModel-g3-block2-ecke-84grad');
    const bare = { ...v, model: undefined };
    expect(withModelAreas(bare)).toBe(bare);
    const job = { blocks: [{ blockIndex: 0, status: 'done', reason: null, plan: { schema: 's', buildingId: 'b', blockIndex: 0, variants: [v], notice_de: null, attribution: null }, preview: null }] } as unknown as FpJob;
    expect(jobWithModelAreas(job).blocks[0]!.plan!.variants[0]!.units.flatMap((u) => u.rooms).some((r) => r.areaM2 === 41.05)).toBe(true);
  });
});
