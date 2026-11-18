import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { FpVariant } from './floorPlanDto';
import { applyPlanOps } from './planEdit';
import { planMetrics, unitWoflv, withEditedMetrics } from './planMetrics';

const base = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const withMetrics = (v: FpVariant): FpVariant => ({ ...v, metrics: { bgfM2: 400, wohnflaecheM2: 284.48, effizienz: 0.71, wohnungen: 6, mix: { '1Zi': 6 } } });

describe('Kennzahlen bearbeiteter Grundrisse (WoFlV wie im Generator und auf dem Server)', () => {
  it('ohne Ausgangsfassung: Räume ohne Schacht/Freisitz plus angerechnete Freisitze (gleiche Werte wie apps/api planCheck)', () => {
    const u = { rooms: [{ type: 'WOHNEN', label: 'Wohnen', areaM2: 20, polygon: [] }, { type: 'SCHACHT', label: 'S', areaM2: 0.5, polygon: [] }], freisitze: [{ kind: 'balcony' as const, polygon: [], areaM2: 1.5 }] };
    expect(unitWoflv(u)).toBe(21.5);
    // Räume + Freisitze der echten Variante treffen die Wohnfläche des Generators auf ±0,02 m² (Rundung)
    for (const x of base.units) expect(Math.abs(unitWoflv(x) - x.woflvM2)).toBeLessThanOrEqual(0.02);
  });

  it('unbearbeitet: Wohnflächen der Ausgangsfassung unverändert', () => {
    const m = planMetrics(base, base);
    expect(m.units.map((u) => u.woflvM2)).toEqual(base.units.map((u) => u.woflvM2));
    expect(m.units.every((u) => u.deltaM2 === 0)).toBe(true);
    expect(m.wohnungen).toBe(6);
    expect(m.mix).toEqual({ '1Zi': 6 });
    expect(m.effizienz).toBeNull();
  });

  it('Wand Bad | Wohnen verschoben: Raumflächen ändern sich, die Wohnung behält ihre Summe bis auf die Wandfläche, andere Wohnungen bleiben', () => {
    const res = applyPlanOps(base, [{ op: 'wall.move', id: 'w28', delta: -0.5 }]);
    const m = planMetrics(res.variant, base);
    const changed = res.variant.units.filter((u, i) => u.rooms.some((r, k) => r.areaM2 !== base.units[i]!.rooms[k]!.areaM2));
    expect(changed).toHaveLength(1);
    const ui = base.units.indexOf(base.units.find((u) => u.index === changed[0]!.index)!);
    const roomsDelta = changed[0]!.rooms.reduce((s, r) => s + r.areaM2, 0) - base.units[ui]!.rooms.reduce((s, r) => s + r.areaM2, 0);
    expect(m.units[ui]!.woflvM2).toBeCloseTo(base.units[ui]!.woflvM2 + roomsDelta, 2);
    expect(m.units[ui]!.deltaM2).toBeCloseTo(roomsDelta, 2);
    // innen verschoben: Fläche wandert zwischen Bad und Wohnen, die Summe bleibt (bis auf Rundung)
    expect(Math.abs(roomsDelta)).toBeLessThan(0.05);
    m.units.forEach((u, i) => { if (i !== ui) expect(u.woflvM2).toBe(base.units[i]!.woflvM2); });
  });

  it('withEditedMetrics: units[].woflvM2 und metrics neu, BGF/Note/Befunde bleiben', () => {
    const b = { ...withMetrics(base), grade: 'B' as const, findings: [] };
    const shrunk = { ...b, units: b.units.map((u) => (u.index !== 2 ? u : { ...u, rooms: u.rooms.map((r) => (r.type === 'WOHNEN' ? { ...r, areaM2: r.areaM2 - 3 } : r)) })) };
    const v = withEditedMetrics(shrunk, b);
    const u2 = v.units.find((u) => u.index === 2)!;
    expect(u2.woflvM2).toBeCloseTo(b.units.find((u) => u.index === 2)!.woflvM2 - 3, 2);
    expect(v.metrics.wohnflaecheM2).toBeCloseTo(284.48 - 3, 2);
    expect(v.metrics.bgfM2).toBe(400);
    expect(v.metrics.effizienz).toBeCloseTo((284.48 - 3) / 400, 2);
    expect(v.metrics.wohnungen).toBe(6);
    expect(v.grade).toBe('B');
    // unveränderte Wohnungen bleiben dieselben Objekte
    expect(v.units.find((u) => u.index === 1)).toBe(shrunk.units.find((u) => u.index === 1));
  });
});
