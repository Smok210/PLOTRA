// Grundrissbibliothek pro Wohnung: Anfrage, Zwischenspeicher, Übernahme in den Plan (Variantenwahl) und übernommene Anordnungen
import { describe, expect, it, vi } from 'vitest';
import type { BuildingObject } from '../types';
import type { FpJob, FpUnit, FpVariant } from './floorPlanDto';
import { detailedPlans } from './detailedPlans.svelte';
import { requestKey, swapsAfter, unitAlternatives, type FpUnitAlternatives } from './unitAlternatives.svelte';

const unit = (index: number, rooms: [string, number][]): FpUnit => ({ index, unitType: '2Zi', woflvM2: rooms.reduce((s, r) => s + r[1], 0), persons: 2, polygon: [{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 8 }], rooms: rooms.map(([type, areaM2]) => ({ type, label: type, areaM2, polygon: [] })), freisitze: [] });
const variant = (key: string, u1: [string, number][] = [['WOHNEN', 20]]): FpVariant =>
  ({ key, rank: 1, aborted: false, outline: [], units: [unit(1, u1), unit(2, [['WOHNEN', 22]])], walls: [], doors: [], windows: [], cores: [], shafts: [], circulation: [], drawing: [], metrics: { bgfM2: 100, wohnflaecheM2: 42, effizienz: 0.4, wohnungen: 2, mix: { '2Zi': 2 } }, grade: 'B', findings: [], conform: true }) as unknown as FpVariant;

const building = { id: 'b1', type: 'building', footprint: { type: 'polyline', width: 12, points: [] }, transformation: { rotation: 0 }, detailing: { type: 'detailed', blocks: [] }, properties: {} } as unknown as BuildingObject;

function withJob(variants: FpVariant[]) {
  const job = { id: 'job1', status: 'done', buildingId: 'b1', createdAt: '', finishedAt: '', cost: 0, progress: null, position: 0, error: null, blocks: [{ blockIndex: 0, status: 'done', reason: null, plan: { schema: 'plotra-floorplan/1', buildingId: 'b1', blockIndex: 0, variants, notice_de: null, attribution: null } }] } as unknown as FpJob;
  detailedPlans.entries['b1'] = { job, signature: detailedPlans.signatureOf(building), choice: {}, error: null };
}

describe('Grundrissbibliothek pro Wohnung', () => {
  it('Schlüssel der Anfrage unabhängig von der Reihenfolge der Übernahmen; eine Übernahme je Wohnung', () => {
    const r = { jobId: 'j', blockIndex: 0, variantIndex: 1, unitIndex: 3 };
    expect(requestKey({ ...r, swaps: [{ unitIndex: 2, id: 'a' }, { unitIndex: 1, id: 'b' }] })).toBe(requestKey({ ...r, swaps: [{ unitIndex: 1, id: 'b' }, { unitIndex: 2, id: 'a' }] }));
    expect(requestKey({ ...r, swaps: [] })).not.toBe(requestKey({ ...r, unitIndex: 4, swaps: [] }));
    expect(swapsAfter([{ unitIndex: 2, id: 'a' }, { unitIndex: 1, id: 'b' }], 2, 'c')).toEqual([{ unitIndex: 1, id: 'b' }, { unitIndex: 2, id: 'c' }]);
  });

  it('lädt einmal je Anfrage; Fehler bleibt stehen, bis neu versucht wird', async () => {
    const req = { jobId: 'j-load', blockIndex: 0, variantIndex: 0, unitIndex: 1, swaps: [] };
    const data: FpUnitAlternatives = { schema: 'plotra-unit-alternatives/1', blockIndex: 0, variantIndex: 0, variantKey: 'v', unitIndex: 1, reason_de: null, alternatives: [] };
    const fail = vi.fn().mockRejectedValue(new Error('Netz weg'));
    await unitAlternatives.load(req, false, fail);
    expect(unitAlternatives.of(req)).toEqual({ status: 'error', error: 'Netz weg' });
    const ok = vi.fn().mockResolvedValue(data);
    await unitAlternatives.load(req, false, ok);
    expect(ok).not.toHaveBeenCalled();
    await unitAlternatives.load(req, true, ok);
    expect(ok).toHaveBeenCalledWith('j-load', { blockIndex: 0, variantIndex: 0, unitIndex: 1 });
    expect(unitAlternatives.of(req)).toEqual({ status: 'done', data });
    await unitAlternatives.load(req, true, ok);
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it('übernehmen: Blockvariante der Alternative wird gewählt, ihre Herkunft bestimmt die nächste Anfrage', () => {
    const v0 = variant('v0');
    const v1 = variant('v1');
    withJob([v0, v1]);
    detailedPlans.choose('b1', 0, 1);
    expect(detailedPlans.alternativesBase(building, 0)).toMatchObject({ jobId: 'job1', variantIndex: 1, swaps: [] });

    const alt = variant('v1+alt', [['WOHNEN', 14], ['SCHLAFEN', 12]]);
    const i = detailedPlans.adoptVariant('b1', 0, alt, 1, [{ unitIndex: 1, id: 'd7' }]);
    expect(i).toBe(2);
    const sel = detailedPlans.selected(building);
    expect(sel[0]!.variant.key).toBe('v1+alt');
    expect(sel[0]!.variant.units[0]!.rooms.map((r) => r.type)).toEqual(['WOHNEN', 'SCHLAFEN']);
    // nächste Anfrage: Variante des Servers 1 mit der übernommenen Anordnung
    expect(detailedPlans.alternativesBase(building, 0)).toMatchObject({ variantIndex: 1, swaps: [{ unitIndex: 1, id: 'd7' }] });
    // dieselbe Variante noch einmal: keine Kopie, nur gewählt
    detailedPlans.choose('b1', 0, 0);
    expect(detailedPlans.adoptVariant('b1', 0, alt, 1, [{ unitIndex: 1, id: 'd7' }])).toBe(2);
    expect(detailedPlans.entries['b1']!.job!.blocks[0]!.plan!.variants).toHaveLength(3);
    // zurück zur Variante des Servers: ohne Übernahmen
    detailedPlans.choose('b1', 0, 0);
    expect(detailedPlans.alternativesBase(building, 0)).toMatchObject({ variantIndex: 0, swaps: [] });
  });

  it('ohne fertiges, aktuelles Ergebnis keine Anfrage', () => {
    withJob([variant('v0')]);
    detailedPlans.entries['b1']!.job = { ...detailedPlans.entries['b1']!.job!, status: 'running' };
    expect(detailedPlans.alternativesBase(building, 0)).toBeNull();
    withJob([variant('v0')]);
    detailedPlans.entries['b1']!.signature = 'alt';
    expect(detailedPlans.alternativesBase(building, 0)).toBeNull();
  });
});
