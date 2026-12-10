// UG bearbeiten (Nutzer 10.12.2026: „Im Untergeschoss lässt sich gar nichts bearbeiten“), Grundgerüst basementModel.ts auf dem
// Prüfstand Neustadt 848/a: 1. UG als Variante mit Bauteilmodell – Graph fähig, Wände der Nebenräume verschiebbar, Einheiten
// Tiefgarage/Nebenräume/Schleusen, Türen; das Grundrissblatt zeigt das UG mit Editor statt des UG-Blatts.
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import type { BuildingObject } from '../lib/types';
import type { FpVariant } from '../lib/workspace/floorPlanDto';

vi.setConfig({ testTimeout: 180_000 });
const fx = JSON.parse(readFileSync(new URL('../lib/workspace/__fixtures__/neustadt-848a-eg-ug.json', import.meta.url), 'utf8')) as { objects: BuildingObject[]; plans: Record<string, { blockIndex: number; variant: FpVariant }[]> };
vi.mock('../lib/workspace/effectivePlans.svelte', () => ({ effectivePlans: (o: { id: string }) => (fx.plans[o.id] ?? []).map((p) => ({ ...p, base: p.variant, plan: null, frozenOnly: false })), hasEdits: () => false }));
import Host from './__test__/PlanSheetHost.svelte';
import { plan } from '../lib/workspace/planState.svelte';
import { basementPlansOf, UG_BLOCK } from '../lib/workspace/basementModel';
import { parseFpModel } from '../lib/workspace/floorPlanDto';
import { graphMismatches } from '../lib/workspace/planGraphOps';
import { applyPlanOps } from '../lib/workspace/planEdit';
import { wallChain, wallMoveRange } from '../lib/workspace/planWall';
import { drawFromModel } from '../lib/workspace/planModelDraw';

const bid = Object.keys(fx.plans)[0]!;
const b = fx.objects.find((o) => o.id === bid)!;
const plansOf = (o: BuildingObject) => fx.plans[o.id] ?? [];

describe('UG Neustadt 848/a als bearbeitbarer Grundriss', () => {
  it('1. UG: Graph fähig, Einheiten, Türen, Wände der Nebenräume verschiebbar; tiefere Ebenen bleiben Anzeige', () => {
    const u = basementPlansOf(b, fx.objects as never, plansOf, 1)!;
    expect(u.variants.map((x) => x.blockIndex)).toEqual([UG_BLOCK]);
    expect(basementPlansOf(b, fx.objects as never, plansOf, 2)).toBeNull();
    const v = u.variants[0]!.variant;
    const p = parseFpModel(v)![0]!;
    expect(graphMismatches(p, v.units)).toEqual([]);
    expect(v.units.map((x) => x.name)).toEqual(['Tiefgarage', 'Nebenräume', 'Schleusen']);
    expect(p.rooms.filter((r) => r.type === 'SCHLEUSE' && r.unitId).length).toBe(u.lv.rooms.filter((r) => r.kind === 'airlock').length);
    expect(p.doors.length).toBeGreaterThan(5);
    expect(drawFromModel(v)!.walls.length).toBeGreaterThan(50);
    let tried = 0, moved = 0;
    for (const w of p.walls.filter((x) => x.kind === 'innen' || x.kind === 'trenn')) {
      const c = wallChain(p, w.id, { line: false });
      if (!c) continue;
      const [lo, hi] = wallMoveRange(p, c);
      const d = hi > 0.3 ? 0.3 : lo < -0.3 ? -0.3 : 0;
      if (!d) continue;
      tried++;
      if (!applyPlanOps(v, [{ op: 'wall.move', id: w.id, delta: d }]).skipped) moved++;
    }
    expect(tried).toBeGreaterThan(20);
    expect(moved).toBe(tried);
    // Kerne und Räume der Nachbarhäuser bleiben fest
    expect(p.walls.filter((w) => w.kind === 'kern').length).toBe(0);
  });

  it('Grundrissblatt im 1. UG: Tiefgarage, Schleuse, Rampe', () => {
    plan.buildingId = bid;
    plan.floor = -1;
    const body = render(Host, { props: { ws: { objects: fx.objects, panelOpen: false, selected: null, readOnly: false, contextBuildings: { entities: [] }, referencePoint: null, unitAreaSpans: [], divisionMeshes: new Map(), projectId: 'p', evaluationId: 'e' } as never } }).body;
    expect(body).not.toContain('NaN');
    expect(body).toContain('Tiefgarage');
    expect(body).toContain('Schleuse');
  });
});
