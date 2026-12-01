/**
 * Grundrisse aus dem Chat (start_floor_plans / get_floor_plans): Prüfungen vor dem Start, Startbitte an die App, Warten auf den
 * Auftrag und Zusammenfassung der Varianten.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { clearFloorPlanRequests, shapeKey, variantSummary } from '../src/lib/agent/floorPlanTools.js';
import { toolByName } from '../src/lib/agent/registry.js';
import type { ToolCtx } from '../src/lib/agent/tools.js';

type Obj = Record<string, any>;

const detailed = (id: string, name: string, x = 0): Obj => ({
  id,
  type: 'building',
  properties: { name },
  footprint: { type: 'polyline', points: [{ x, y: 0 }, { x: x + 30, y: 0 }], width: 12 },
  transformation: { rotation: 0 },
  detailing: { type: 'detailed', blocks: [{ centerline: [{ x, y: 0 }, { x: x + 30, y: 0 }], numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 }] },
});
const volume: Obj = { id: 'v1', type: 'building', properties: { name: 'Volumen' }, footprint: { type: 'polygon', polygon: [] }, detailing: { type: 'volume', height: 10 } };

const variant = (over: Obj = {}): Obj => ({
  key: 'v1',
  rank: 1,
  grade: 'A',
  conform: true,
  metrics: { bgfM2: 410.26, wohnflaecheM2: 301.44, effizienz: 0.7349, wohnungen: 5, mix: { '2Z': 3, '3Z': 2 } },
  findings: [
    { severity: 'warning', title: 'Abstellraum', message: 'klein', refs: [] },
    { severity: 'hard', title: 'Rettungsweg', message: 'zu lang', refs: [] },
  ],
  units: [{ unitType: '2Z', woflvM2: 58.41, persons: 2, rooms: [{ label: 'Wohnen', areaM2: 24.04 }] }],
  ...over,
});

interface FakeJob {
  id: string;
  userId: string;
  projectId: string;
  buildingId: string;
  status: string;
  createdAt: string;
  adoptBase?: Obj;
  blocks: Obj[];
}

function setup(opts: { plan?: string; credits?: number; objects?: Obj[]; jobs?: FakeJob[] } = {}) {
  const objects = opts.objects ?? [detailed('b1', 'Haus A'), detailed('b2', 'Haus B', 50), volume];
  const jobs = opts.jobs ?? [];
  const events: Obj[] = [];
  const user = { id: 'u1', plan_type: opts.plan ?? 'STUDIO', credits_free: 0, credits_license: opts.credits ?? 100, credits_license_max: 100, credits_free_day: 'x' };
  const service = {
    latestFor: (u: string, p: string, b: string) => jobs.filter((j) => j.userId === u && j.projectId === p && j.buildingId === b).sort((a, c) => (a.createdAt < c.createdAt ? 1 : -1))[0],
    view: (j: FakeJob) => ({ id: j.id, status: j.status, buildingId: j.buildingId, createdAt: j.createdAt, finishedAt: null, position: 1, error: null, progress: null, settings: { state: 'SN', noiseSource: 'map', windFromDeg: 240 }, blocks: j.blocks }),
  };
  const ev = { id: 'e1', project_id: 'p1', plotra_objects: JSON.stringify(objects) };
  const t = {
    ctx: {
      cfg: { floorplanCost: 2, freeMonthlyCredits: 0 },
      floorplans: service,
      db: { prepare: (sql: string) => ({ get: () => (sql.includes('FROM users') ? user : ev), run: () => undefined }) },
    },
    user,
    access: { project: { id: 'p1' } },
    evaluationId: 'e1',
    lang: 'de',
    onFloorPlans: (e: Obj) => events.push(e),
  } as unknown as ToolCtx;
  return { t, events, jobs };
}

const start = toolByName('start_floor_plans')!;
const read = toolByName('get_floor_plans')!;

afterEach(() => clearFloorPlanRequests());

describe('start_floor_plans', () => {
  it('asks the app to calculate every detailed building, skips volumes', async () => {
    const { t, events } = setup();
    const out = (await start.run(start.schema.parse({}), t)) as Obj;
    expect(events).toEqual([{ evaluationId: 'e1', buildingIds: ['b1', 'b2'], effort: 'normal' }]);
    expect(out.started.map((b: Obj) => b.name)).toEqual(['Haus A', 'Haus B']);
    expect(out.creditsPerBuilding).toBe(2);
  });

  it('accepts names, reports volumes as skipped', async () => {
    const { t, events } = setup();
    const out = (await start.run(start.schema.parse({ buildingIds: ['haus b', 'v1'], effort: 'fast' }), t)) as Obj;
    expect(events[0]).toMatchObject({ buildingIds: ['b2'], effort: 'fast' });
    expect(out.skipped[0].id).toBe('v1');
  });

  it('finds unnamed buildings by the label the app shows ("Haus 2")', async () => {
    const a = detailed('b1', '');
    const b = detailed('b2', '', 50);
    const { t, events } = setup({ objects: [a, volume, b] });
    const out = (await start.run(start.schema.parse({ buildingIds: ['Haus 3'] }), t)) as Obj;
    expect(events[0]).toMatchObject({ buildingIds: ['b2'] });
    expect(out.started).toEqual([{ id: 'b2', name: 'Haus 3' }]);
    (t as { lang: string }).lang = 'en';
    await start.run(start.schema.parse({ buildingIds: ['haus 1'] }), t);
    expect(events[1]).toMatchObject({ buildingIds: ['b1'] });
  });

  it('refuses without Studio plan, without credits and for volumes only', async () => {
    await expect(start.run(start.schema.parse({}), setup({ plan: 'FREE' }).t)).rejects.toThrow(/Studio plan/);
    await expect(start.run(start.schema.parse({}), setup({ credits: 1 }).t)).rejects.toThrow(/Not enough credits/);
    await expect(start.run(start.schema.parse({ buildingIds: ['v1'] }), setup().t)).rejects.toThrow(/only detailed buildings/);
    await expect(start.run(start.schema.parse({ buildingIds: ['nope'] }), setup().t)).rejects.toThrow(/not found/);
  });

  it('is a write tool with a German approval text naming buildings and credits', () => {
    const { t } = setup();
    expect(start.kind).toBe('write');
    expect(start.describe!(start.schema.parse({ buildingIds: ['b1'] }), t)).toBe('Detaillierte Grundrisse berechnen für Haus A – kostet 2 Credits je Gebäude (nur bei Erfolg)');
  });
});

describe('get_floor_plans', () => {
  it('summarises the best variant per section and marks changed buildings as outdated', async () => {
    const b1 = detailed('b1', 'Haus A');
    const moved = detailed('b2', 'Haus B', 50);
    const jobs: FakeJob[] = [
      { id: 'j1', userId: 'u1', projectId: 'p1', buildingId: 'b1', status: 'done', createdAt: '2026-11-29T10:00:00.000Z', adoptBase: b1, blocks: [{ blockIndex: 0, status: 'done', plan: { variants: [variant(), variant({ rank: 2, grade: 'B' })], notice_de: null } }] },
      { id: 'j2', userId: 'u1', projectId: 'p1', buildingId: 'b2', status: 'done', createdAt: '2026-11-29T10:00:00.000Z', adoptBase: detailed('b2', 'Haus B', 40), blocks: [{ blockIndex: 0, status: 'unsupported', reason: 'Knick nicht rechtwinklig', plan: null }] },
    ];
    const { t } = setup({ objects: [b1, moved], jobs });
    const out = (await read.run(read.schema.parse({}), t)) as Obj;
    const [a, b] = out.buildings;
    expect(a.status).toBe('done');
    expect(a.outdated).toBeUndefined();
    expect(a.sections[0].variants).toBe(2);
    expect(a.sections[0].best).toMatchObject({ grade: 'A', conform: true, unitsPerFloor: 5, efficiency: 0.73, livingAreaPerFloorM2: 301.4, violations: ['Rettungsweg: zu lang'], warnings: 1 });
    expect(a.sections[0].others[0]).toMatchObject({ rank: 2, grade: 'B' });
    expect(b.outdated).toBe(true);
    expect(b.sections[0]).toMatchObject({ status: 'unsupported', reason: 'Knick nicht rechtwinklig', variants: 0 });
    expect(out.note).toBeUndefined();
  });

  it('waits for a started calculation until it has finished', async () => {
    const { t, jobs } = setup();
    await start.run(start.schema.parse({ buildingIds: ['b1'] }), t);
    // die App legt den Auftrag kurz danach an, er ist nach ~3 s fertig
    setTimeout(() => jobs.push({ id: 'j9', userId: 'u1', projectId: 'p1', buildingId: 'b1', status: 'running', createdAt: new Date().toISOString(), blocks: [] }), 500);
    setTimeout(() => {
      jobs[0]!.status = 'done';
      jobs[0]!.blocks = [{ blockIndex: 0, status: 'done', plan: { variants: [variant()], notice_de: null } }];
    }, 3000);
    const now = (await read.run(read.schema.parse({ buildingIds: ['b1'] }), t)) as Obj;
    expect(now.buildings[0].status).toBe('starting');
    expect(now.note).toMatch(/Still calculating/);
    const later = (await read.run(read.schema.parse({ buildingIds: ['b1'], waitSeconds: 10, details: true }), t)) as Obj;
    expect(later.buildings[0].status).toBe('done');
    expect(later.buildings[0].sections[0].best.units[0]).toMatchObject({ type: '2Z', livingAreaM2: 58.4, rooms: ['Wohnen 24 m²'] });
    expect(later.note).toBeUndefined();
  }, 15_000);

  it('high-rise: core, route and failed checks', () => {
    const s = variantSummary(variant({ hochhaus: { core: 'K2-F2', route: 'sprinkler', built: true, topFloorM: 31.5, checks: [{ title: 'Sicherheitstreppenraum', status: 'fail' }, { title: 'Lobby', status: 'pass' }] } }));
    expect(s.highRise).toEqual({ core: 'K2-F2', route: 'sprinkler', built: true, topFloorM: 31.5, failedChecks: ['Sicherheitstreppenraum'] });
  });

  it('shape key ignores the division but not position or floors', () => {
    const a = detailed('b1', 'A');
    const withDivision = { ...a, detailing: { ...a.detailing, blocks: [{ ...a.detailing.blocks[0], teilung: { fields: [1] } }] } };
    expect(shapeKey(withDivision)).toBe(shapeKey(a));
    const higher = { ...a, detailing: { ...a.detailing, blocks: [{ ...a.detailing.blocks[0], numberOfFloors: 6 }] } };
    expect(shapeKey(higher)).not.toBe(shapeKey(a));
  });
});
