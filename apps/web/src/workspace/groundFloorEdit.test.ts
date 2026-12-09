// EG bearbeiten wie die Obergeschosse (Nutzer 09.12.2026), Prüfstand Neustadt 848/a: je Gewerbe-Abschnitt eine Variante mit
// Bauteilmodell (groundFloorModel.ts) – Räume aus den Wänden, Graph fähig, Wände verschiebbar; das Grundrissblatt zeigt das EG mit
// Raumnamen, Stützen und ohne Abfangträger; die EG-Fenster sparen die Außenwand über die ganze Dicke aus.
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
import { groundFloorOf } from '../lib/workspace/groundFloorOf';
import { EG_BLOCK, groundFloorVariants } from '../lib/workspace/groundFloorModel';
import { groundFloorDrawing } from '../lib/workspace/groundFloorDraw';
import { outerWallThickness } from '../lib/workspace/outerWall';
import { parseFpModel } from '../lib/workspace/floorPlanDto';
import { graphMismatches } from '../lib/workspace/planGraphOps';
import { applyPlanOps } from '../lib/workspace/planEdit';
import { wallChain, wallMoveRange } from '../lib/workspace/planWall';
import { drawFromModel } from '../lib/workspace/planModelDraw';

const bid = Object.keys(fx.plans)[0]!;
const b = fx.objects.find((o) => o.id === bid)!;
const plans = fx.plans[bid]!;
const gp = groundFloorOf(b, fx.objects as never, plans)!;

describe('EG Neustadt 848/a als bearbeitbarer Grundriss', () => {
  it('je Abschnitt eine Variante: Räume mit Namen, Treppenraum, Graph fähig, Wände verschiebbar', () => {
    const vs = groundFloorVariants(gp, plans, outerWallThickness(plans));
    expect(vs.map((x) => x.blockIndex)).toEqual(gp.blocks.map((g) => EG_BLOCK + g.blockIndex!));
    let moved = 0, tried = 0;
    for (const { variant } of vs) {
      const p = parseFpModel(variant)![0]!;
      expect(graphMismatches(p, variant.units)).toEqual([]);
      expect(p.rooms.filter((r) => r.type === 'GEWERBE').length).toBeGreaterThan(0);
      expect(p.rooms.some((r) => r.type === 'LANDING' && r.areaM2 > 20)).toBe(true);
      expect(p.rooms.filter((r) => r.type === 'GEWERBE').every((r) => r.areaM2 < 200)).toBe(true);
      expect(variant.units.flatMap((u) => u.rooms).every((r) => r.label.length > 0)).toBe(true);
      const D = drawFromModel(variant)!;
      expect(D.walls.length).toBeGreaterThan(p.walls.length);
      expect(D.windows.length).toBe(p.windows.length);
      for (const w of p.walls.filter((x) => x.kind === 'innen' || x.kind === 'trenn')) {
        const c = wallChain(p, w.id, { line: false });
        if (!c) continue;
        const [lo, hi] = wallMoveRange(p, c);
        const d = hi > 0.3 ? 0.3 : lo < -0.3 ? -0.3 : 0;
        if (!d) continue;
        tried++;
        if (!applyPlanOps(variant, [{ op: 'wall.move', id: w.id, delta: d }]).skipped) moved++;
      }
    }
    expect(tried).toBeGreaterThan(15);
    expect(moved / tried).toBeGreaterThan(0.9);
  });

  it('EG-Fenster sparen die Außenwand über die ganze Dicke aus', () => {
    const drw = groundFloorDrawing(gp, plans, outerWallThickness(plans));
    const cuts = drw.windows.map((w) => (w as { cut?: unknown[] }).cut);
    expect(cuts.length).toBeGreaterThan(20);
    expect(cuts.every((c) => Array.isArray(c) && c.length === 4)).toBe(true);
  });

  it('Grundrissblatt im EG: Raumnamen und Stützen, keine Abfangträger', () => {
    plan.buildingId = bid;
    plan.floor = 0;
    const body = render(Host, { props: { ws: { objects: fx.objects, panelOpen: false, selected: null, readOnly: false, contextBuildings: { entities: [] }, referencePoint: null, unitAreaSpans: [], divisionMeshes: new Map(), projectId: 'p', evaluationId: 'e' } as never } }).body;
    expect(body).not.toContain('NaN');
    expect(body).toContain('Gewerbe 1');
    expect(body).toContain('Eingangshalle');
    expect(body).not.toContain('Transfer beam');
  });
});
