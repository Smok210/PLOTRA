import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildingObject } from '../types';
import type { FpPlan, FpVariant } from './floorPlanDto';

const base = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const variant: FpVariant = { ...base, cores: [], metrics: { bgfM2: 400, wohnflaecheM2: 284.48, effizienz: 0.71, wohnungen: 6, mix: { '1Zi': 6 } }, grade: 'B', findings: [] };
const plan = { schema: 'plotra-floorplan/1', buildingId: 'b1', blockIndex: 0, variants: [variant], notice_de: null, attribution: null } as FpPlan;
const selected = { list: [{ blockIndex: 0, plan, variant }] };

// berechneter Plan (Grundrissdienst) ohne Netz: ein Abschnitt mit der echten Variante
vi.mock('./detailedPlans.svelte', () => ({ detailedPlans: { selected: () => selected.list } }));

const { effectivePlans, hasEdits } = await import('./effectivePlans.svelte');
const { alignRoomPolygons } = await import('@plotra/planedit/planGraph/align');
// Raumgrenzen auf den Modellwänden (zwischengespeichert: immer dieselbe Variante)
const shown = alignRoomPolygons(variant);
const { planEditor } = await import('./planEditor.svelte');
const { adoptionBlocks, planKey } = await import('./adoptPlan');
const b = { id: 'b1' } as BuildingObject;

describe('wirksamer Plan (effectivePlans) für 3D, Kennzahlen und Export', () => {
  beforeEach(async () => {
    selected.list = [{ blockIndex: 0, plan, variant }];
    await planEditor.connect('p', 's', null);
  });

  it('ohne Bearbeitung: der berechnete Plan, ohne Bearbeitungsstand', () => {
    const [x] = effectivePlans(b);
    expect(x).toMatchObject({ blockIndex: 0, edited: false, editKey: '' });
    expect(x!.variant).toBe(shown);
    expect(effectivePlans(b)[0]!.variant).toBe(shown);
  });

  it('bearbeitet: gespeicherter Stand mit neu berechneten Wohnflächen; Vorschau beim Ziehen zählt nicht; Schlüssel mit Bearbeitungsstand', () => {
    planEditor.begin('b1', 0, variant);
    planEditor.push('b1', 0, { op: 'wall.move', id: 'w28', delta: -0.5 });
    const [x] = effectivePlans(b);
    expect(x!.edited).toBe(true);
    expect(x!.editKey).toMatch(/^e/);
    expect(x!.base.key).toBe(variant.key);
    // Raumflächen geändert, Wohnflächen und Summen folgen; Note bleibt die der Ausgangsfassung
    const changed = x!.variant.units.findIndex((u, i) => u.rooms.some((r, k) => r.areaM2 !== variant.units[i]!.rooms[k]!.areaM2));
    expect(changed).toBeGreaterThanOrEqual(0);
    const sum = (u: FpVariant['units'][number]) => u.rooms.reduce((s, r) => s + r.areaM2, 0);
    expect(x!.variant.units[changed]!.woflvM2).toBeCloseTo(variant.units[changed]!.woflvM2 + sum(x!.variant.units[changed]!) - sum(variant.units[changed]!), 2);
    expect(x!.variant.metrics.wohnflaecheM2).toBeCloseTo(x!.variant.units.reduce((s, u) => s + u.woflvM2, 0), 2);
    expect(x!.variant.grade).toBe('B');
    // Vorschau: wirksamer Plan unverändert
    planEditor.setPreview('b1', 0, { op: 'wall.move', id: 'w28', delta: -0.2 });
    expect(effectivePlans(b)[0]!.editKey).toBe(x!.editKey);
    planEditor.setPreview('b1', 0, null);
    // 3D-Übernahme: Schlüssel mit Bearbeitungsstand → nach jedem Schritt neu
    expect(planKey(x!.plan, x!.variant, x!.editKey)).toBe(`0:${variant.key}:${x!.editKey}`);
    planEditor.push('b1', 0, { op: 'wall.move', id: 'w28', delta: 0.1 });
    expect(effectivePlans(b)[0]!.editKey).not.toBe(x!.editKey);
  });

  it('eingefroren: ohne berechneten Plan gilt die Ausgangsfassung mit Bearbeitung', () => {
    planEditor.begin('b1', 0, variant);
    planEditor.push('b1', 0, { op: 'wall.move', id: 'w28', delta: -0.5 });
    selected.list = [];
    const [x] = effectivePlans(b);
    expect(x).toMatchObject({ edited: true, frozenOnly: true });
    expect(x!.editKey).toMatch(/^e/);
  });

  it('alles rückgängig: ohne berechneten Plan bleibt die Ausgangsfassung sichtbar, nicht als bearbeitet', () => {
    planEditor.begin('b1', 0, variant);
    planEditor.push('b1', 0, { op: 'wall.move', id: 'w28', delta: -0.5 });
    planEditor.undo('b1', 0);
    selected.list = [];
    const [x] = effectivePlans(b);
    expect(x).toMatchObject({ edited: false, frozenOnly: true });
    expect(x!.variant.key).toBe(variant.key);
    expect(hasEdits('b1')).toBe(false);
  });

  it('3D: übernommene Wohnflächen sind die neu berechneten; derselbe Stand wird nicht erneut übernommen', () => {
    planEditor.begin('b1', 0, variant);
    planEditor.push('b1', 0, { op: 'wall.move', id: 'w28', delta: -0.5 });
    const eff = effectivePlans(b);
    const key = planKey(eff[0]!.plan, eff[0]!.variant, eff[0]!.editKey);
    const building = { id: 'b1', detailing: { type: 'detailed', blocks: [{ floorplanKey: planKey(plan, variant) }] } } as unknown as BuildingObject;
    const todo = adoptionBlocks(building, eff);
    expect(todo).toHaveLength(1);
    expect(todo[0]!.key).toBe(key);
    expect(todo[0]!.units.map((u) => u.woflvM2)).toEqual(eff[0]!.variant.units.map((u) => u.woflvM2));
    const done = { id: 'b1', detailing: { type: 'detailed', blocks: [{ floorplanKey: key }] } } as unknown as BuildingObject;
    expect(adoptionBlocks(done, eff)).toHaveLength(0);
  });
});
