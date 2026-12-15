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
vi.mock('../lib/workspace/effectivePlans.svelte', () => {
  const effectivePlans = (o: { id: string }) => (fx.plans[o.id] ?? []).map((p) => ({ ...p, base: p.variant, plan: null, frozenOnly: false }));
  return { effectivePlans, plansOnFloor: effectivePlans, staffelPlans: () => [], hasEdits: () => false };
});
import Host from './__test__/PlanSheetHost.svelte';
import { plan } from '../lib/workspace/planState.svelte';
import { groundFloorOf } from '../lib/workspace/groundFloorOf';
import { EG_BLOCK, groundFloorVariants, upperCoreOp } from '../lib/workspace/groundFloorModel';
import { groundFloorDrawing } from '../lib/workspace/groundFloorDraw';
import { outerWallThickness } from '../lib/workspace/outerWall';
import { parseFpModel } from '../lib/workspace/floorPlanDto';
import { graphMismatches } from '../lib/workspace/planGraphOps';
import { applyPlanOps } from '../lib/workspace/planEdit';
import { wallChain, wallMoveRange } from '../lib/workspace/planWall';
import { drawFromModel } from '../lib/workspace/planModelDraw';
import { floorPlanFiles, type FloorPlanGround } from '../lib/export/dxfPlan';
const ringArea = (r: { x: number; y: number }[]) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j]!.x * r[i]!.y - r[i]!.x * r[j]!.y; return a / 2; };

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
      // Einheiten mit Namen statt Wohnungstyp (Nutzer 10.12.2026: „die, die sich anwählen lassen, heißen alle 1 Zi“)
      expect(variant.units.every((u) => !!u.name && !/Zi/.test(u.name))).toBe(true);
      expect(variant.units.some((u) => u.name === 'Allgemeinflächen')).toBe(true);
      // Umriss der Einheit umfasst alle ihre Räume
      for (const u of variant.units) expect(Math.abs(ringArea(u.polygon))).toBeGreaterThanOrEqual(u.rooms.reduce((s, r) => s + r.areaM2, 0) * 0.98);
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

  it('Kern verschiebbar (über das Regelgeschoss), Gewerbe über das Haus durchnummeriert, Raumnummern eindeutig', () => {
    const vs = groundFloorVariants(gp, plans, outerWallThickness(plans));
    const names: string[] = [];
    const nos: number[] = [];
    for (const { blockIndex, variant } of vs) {
      const p = parseFpModel(variant)![0]!;
      const core = p.walls.filter((w) => w.kind === 'kern');
      expect(core.length).toBeGreaterThan(0);
      // Kernwände verschiebbar (Nutzer 13.12.2026): die Operation gilt der gleichliegenden Kernwand des Regelgeschosses darüber
      expect(core.some((w) => w.fixed)).toBe(false);
      const up = plans.find((x) => x.blockIndex === blockIndex - EG_BLOCK)!.variant;
      const op = upperCoreOp(variant, up, { op: 'core.move', id: core[0]!.id, delta: 0.25 });
      expect(op && op.op === 'core.move' && parseFpModel(up)![0]!.walls.some((w) => w.kind === 'kern' && w.id === op.id)).toBe(true);
      for (const u of variant.units) { if (u.name?.startsWith('Gewerbe')) names.push(u.name); nos.push(u.no!); }
    }
    expect(names).toEqual(names.map((_, i) => `Gewerbe ${i + 1}`));
    expect(new Set(nos).size).toBe(nos.length);
    // DXF des EG aus diesen Varianten: Gewerbe statt der Wohnungen des Regelgeschosses
    const eg = (g: FloorPlanGround | null) => floorPlanFiles(b, { floors: [0], label: (x) => x, detail: plans, basement: null, ground: g })[0]!.data;
    const dxf = eg((_, f) => (f === 0 ? vs : null));
    expect(dxf).toContain('Gewerbe 1');
    expect(dxf).toContain('A-WAND-AUSSEN-SCHRAFF');
    expect(eg(null)).not.toContain('Gewerbe 1');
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
    // keine Kurznamen mehr im Plan und in der Leiste (Nutzer 10.12.2026)
    expect(body).not.toContain('ref-marks');
    expect(body).not.toContain('Short names');
  });

  it('„Alle Häuser“ im EG zeigt das EG, nicht das Obergeschoss', () => {
    const n = fx.objects.filter((o) => o.type === 'building').length;
    if (n < 2) return;
    plan.buildingId = null;
    plan.floor = 0;
    const body = render(Host, { props: { ws: { objects: fx.objects, panelOpen: false, selected: null, readOnly: false, contextBuildings: { entities: [] }, referencePoint: null, unitAreaSpans: [], divisionMeshes: new Map(), projectId: 'p', evaluationId: 'e' } as never } }).body;
    expect(body).toContain('aria-label="Gewerbe 1');
    expect(body).toContain('aria-label="Allgemeinflächen');
  });
});
