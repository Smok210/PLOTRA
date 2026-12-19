import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { STAFFEL_BLOCK, STAFFEL_MIX, STAFFEL_MIX_SMALL } from '@plotra/engine/staffel';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { betterStage, byCoreMatch, onlySameCores, pinCoresToBelow, byShaftMatch, loadFloorplan, sameCoresAsBelow, planArea, staffelGap, staffelJobs, withBelowFieldsSkew, withoutBalconies } from '../src/lib/floorplans.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-staffel-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null }, { seed: true });
  app = createApp(ctx);
});
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

/** Riegel 40 × 13 m, 5 Geschosse, aus der Engine geteilt; Staffelgeschoss 2 m an `sides` */
function riegel(sides?: string[]): any {
  const basic = {
    id: 'stf',
    type: 'building',
    footprint: { type: 'polyline', points: [{ x: -20, y: 0 }, { x: 20, y: 0 }], width: 13, alignment: 'center' },
    detailing: { type: 'basic', floors: Array.from({ length: 5 }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) },
    properties: { isLocked: false, isVisible: true },
  };
  const g: any = regenerateBuilding({ building: basic, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any);
  const b = g.plotraObjects[0];
  b.properties = { ...b.properties, stack: [{ type: 'staffel', floors: 1, depth: 2, ...(sides ? { sides } : {}) }] };
  return b;
}

/** Achteck mit Fächerteilung (Kreuz/Windmühle), 6 Geschosse, Staffelgeschoss 2 m rundum */
function achteck(r: number): any {
  const polygon = Array.from({ length: 8 }, (_, i) => ({ x: r * Math.cos((Math.PI / 4) * i + Math.PI / 8), y: r * Math.sin((Math.PI / 4) * i + Math.PI / 8) }));
  const basic = {
    id: 'ach', type: 'building', footprint: { type: 'polygon', polygon },
    detailing: { type: 'basic', floors: Array.from({ length: 6 }, (_, i) => ({ height: i ? 3 : 4, functionId: i ? 'apartments' : 'commercial' })), niaToGfaRatio: 0.8 },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true },
  };
  const b: any = (regenerateBuilding({ building: basic, blockPlanGenerationParamsList: [], options: { changedParameter: 'unit_mix' } } as any) as any).plotraObjects[0];
  b.properties = { ...b.properties, stack: [{ type: 'staffel', floors: 1, depth: 2 }] };
  return b;
}

describe('Staffelgeschoss eines Solitärs (Dok. 118)', () => {
  it('Achteck Ø 26 m: je Wohnung des Staffelumrisses ein Block 3000 + Arm; Ø 22 m: mit Grund ohne Grundriss', async () => {
    const mod = (await loadFloorplan())!;
    const b = achteck(13);
    const r = staffelJobs(mod, { building: b }, mod.blocksOfBuilding(b), null, { state: 'SN' });
    expect(r.jobs.map((j) => j.blockIndex)).toEqual([STAFFEL_BLOCK, STAFFEL_BLOCK + 1, STAFFEL_BLOCK + 2, STAFFEL_BLOCK + 3]);
    for (const j of r.jobs) expect(j.settings['mix']).toEqual(STAFFEL_MIX);
    const s = achteck(11);
    const rs = staffelJobs(mod, { building: s }, mod.blocksOfBuilding(s), null, { state: 'SN' });
    expect(rs.jobs).toEqual([]);
    expect(rs.skipped.map((x) => x.blockIndex)).toEqual([STAFFEL_BLOCK]);
  });
});

describe('Staffelgeschoss im Grundriss-Auftrag (Dok. 118)', () => {
  it('staffelJobs: je geradem Abschnitt ein Block 3000 + Abschnitt mit Staffelmaßen, Mix und Trennwand-Enden des Regelgeschosses', async () => {
    const mod = (await loadFloorplan())!;
    expect(mod).toBeTruthy();
    const b = riegel(['S']);
    const geoms = mod.blocksOfBuilding(b);
    const r = staffelJobs(mod, { building: b }, geoms, null, { state: 'SN' });
    expect(r.jobs.length).toBeGreaterThan(0);
    for (const j of r.jobs) {
      expect(j.blockIndex).toBeGreaterThanOrEqual(STAFFEL_BLOCK);
      const g0 = geoms[j.blockIndex - STAFFEL_BLOCK]!;
      expect(j.geom.width).toBeCloseTo(g0.width - 2, 3);
      expect(j.geom['partyEnds']).toEqual(g0['partyEnds']);
      expect([STAFFEL_MIX, STAFFEL_MIX_SMALL]).toContainEqual(j.settings['mix']);
      expect(j.settings['state']).toBe('SN');
    }
    // ohne Staffel: nichts
    const plain = { ...b, properties: { ...b.properties, stack: [] } };
    expect(staffelJobs(mod, { building: plain }, geoms, null, {}).jobs).toEqual([]);
  });

  it('Treppenhausseite bündig: der Generator erfährt, dass es ein Staffelgeschoss ist (schmalere Hinterzone, Dok. 119)', async () => {
    const mod = (await loadFloorplan())!;
    const b = riegel();
    b.properties.stack = [{ type: 'staffel', floors: 1, depth: 2, keepCoreSide: true }];
    const geoms = mod.blocksOfBuilding(b);
    const r = staffelJobs(mod, { building: b }, geoms, null, { state: 'SN' });
    expect(r.jobs.length).toBeGreaterThan(0);
    for (const j of r.jobs) {
      // nur eine Längsseite springt zurück: 13 − 2 m
      expect(j.geom.width).toBeCloseTo(geoms[j.blockIndex - STAFFEL_BLOCK]!.width - 2, 3);
      const a = mod.blockToGenInputs(j.geom, { state: 'SN' });
      expect(a.ok).toBe(true);
      if (a.ok) expect((a.parts[0]!.input as { staffelFloor?: boolean }).staffelFloor).toBe(true);
    }
    // Regelgeschoss: ohne das Kennzeichen
    const a0 = mod.blockToGenInputs(geoms[0]!, { state: 'SN' });
    if (a0.ok) expect((a0.parts[0]!.input as { staffelFloor?: boolean }).staffelFloor).toBeUndefined();
  });

  it('withoutBalconies: Balkone entfallen in Wohnungsliste und Bauteilmodell samt Wohnflächenanteil, Loggien bleiben', () => {
    const plan = { schema: 's', buildingId: 'b', blockIndex: STAFFEL_BLOCK, notice_de: null, attribution: null, variants: [{
      units: [{ index: 1, woflvM2: 80, freisitze: [{ kind: 'balcony', polygon: [], areaM2: 1.88 }] }, { index: 2, woflvM2: 60, freisitze: [{ kind: 'loggia', polygon: [], areaM2: 3 }] }],
      model: [{ balconies: [{ id: 'b1', kind: 'balcony' }, { id: 'b2', kind: 'loggia' }], doors: [{ id: 'd1', kind: 'freisitz' }] }],
    }] } as never;
    const v = withoutBalconies(plan).variants[0] as any;
    expect(v.units[0].freisitze).toEqual([]);
    expect(v.units[0].woflvM2).toBeCloseTo(78.12, 2);
    expect(v.units[1]).toEqual((plan as any).variants[0].units[1]);
    expect(v.model[0].balconies).toEqual([{ id: 'b2', kind: 'loggia' }]);
    // die Fenstertür bleibt: sie führt auf die Dachterrasse
    expect(v.model[0].doors).toEqual([{ id: 'd1', kind: 'freisitz' }]);
  });

  it('zu tiefer Rücksprung: Block mit Grund statt Grundriss', async () => {
    const mod = (await loadFloorplan())!;
    const b = riegel();
    // Kernseite bleibt bündig (Nutzerregel 13.12.2026): erst 6 m Rücksprung an der Gegenseite lassen zu wenig Tiefe (13 − 6 = 7 m)
    b.properties.stack = [{ type: 'staffel', floors: 1, depth: 6 }];
    const r = staffelJobs(mod, { building: b }, mod.blocksOfBuilding(b), null, {});
    expect(r.jobs).toEqual([]);
    expect(r.skipped.length).toBeGreaterThan(0);
    expect(r.skipped[0]!.reason_de).toMatch(/schmal|kurz/);
  });

  it.skipIf(!process.env.REAL_FLOORPLAN)('echter Generator: Ecke bis 15 m Tiefe wird geplant, ab 16 m nennt sie den Grund (Belichtung)', async () => {
    const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 500 WHERE id = ?").run(userId);
    const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
    const corner = async (width: number) => {
      const basic = { id: `eck${width}`, type: 'building', footprint: { type: 'polyline', points: [{ x: 0, y: -30 }, { x: 0, y: 0 }, { x: 34, y: 0 }], width, alignment: 'center' }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
      const building = regenerateBuilding({ building: basic as never }).plotraObjects[0] as any;
      const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building, effort: 'fast' }).expect(202);
      let job = r.body;
      while (job.status === 'queued' || job.status === 'running') {
        await new Promise((res) => setTimeout(res, 500));
        job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body;
      }
      const bi = building.detailing.blocks.findIndex((k: any) => k.centerline.length === 3);
      return job.blocks.find((b: any) => b.blockIndex === bi);
    };
    // bis 15 m Tiefe wächst der Eckkern mit (Dok. 119, 13.12.2026); 14 m bleibt wie bisher
    for (const width of [14, 15]) expect((await corner(width)).plan?.variants?.length ?? 0, `Tiefe ${width}`).toBeGreaterThan(0);
    const deep = await corner(16);
    expect(deep.plan?.variants?.length ?? 0).toBe(0);
    expect(`${deep.plan?.notice_de ?? ''} ${deep.reason ?? ''}`).toMatch(/zu wenig Fensterfläche/);
  }, 900_000);

  it.skipIf(!process.env.REAL_FLOORPLAN)('echter Generator: Staffelgeschoss bekommt Wohnungen im zurückgesprungenen Umriss', async () => {
    const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 500 WHERE id = ?").run(userId);
    const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
    const building = riegel(['S']);
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building, effort: 'fast' }).expect(202);
    let job = r.body;
    while (job.status === 'queued' || job.status === 'running') {
      await new Promise((res) => setTimeout(res, 500));
      job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body;
    }
    const st = job.blocks.filter((b: any) => b.blockIndex >= STAFFEL_BLOCK);
    // Gegenprobe: das Regelgeschoss behält seine Balkone
    expect(job.blocks.filter((b: any) => b.blockIndex < STAFFEL_BLOCK).some((b: any) => (b.plan?.variants?.[0]?.units ?? []).some((u: any) => (u.freisitze ?? []).some((f: any) => f.kind === 'balcony')))).toBe(true);
    expect(st.length).toBeGreaterThan(0);
    for (const b of st) {
      const v = b.plan?.variants?.[0];
      // Bad über dem Bad (Nutzer 12.12.2026): die Schächte des Regelgeschosses, die im zurückgesetzten Umriss liegen, stehen im
      // Staffelgeschoss an derselben Stelle
      const mid = (r: any[]) => ({ x: r.reduce((q, c) => q + c.x, 0) / r.length, y: r.reduce((q, c) => q + c.y, 0) / r.length });
      const below = job.blocks.find((x: any) => x.blockIndex === b.blockIndex - STAFFEL_BLOCK).plan.variants[0];
      const oy = v.outline.map((p: any) => p.y), ox = v.outline.map((p: any) => p.x);
      const keep = (below.shafts as any[][]).filter((r) => r.every((c) => c.x > Math.min(...ox) + 0.05 && c.x < Math.max(...ox) - 0.05 && c.y > Math.min(...oy) + 0.05 && c.y < Math.max(...oy) - 0.05));
      expect(keep.length).toBeGreaterThan(0);
      // (Schächte dürfen entfallen, wo die Wohnung darüber anders geschnitten ist; seit „Kerne in allen Geschossen gleich“ (Nutzer
      // 13.12.2026) geht der gleiche Kern vor – im Abschnitt 2 dieses Riegels hat keine Variante mit gleichem Kern mehr als 2 von 4)
      const same = keep.filter((r) => (v.shafts as any[][]).some((q) => Math.hypot(mid(q).x - mid(r).x, mid(q).y - mid(r).y) < 0.3)).length;
      expect(same).toBeGreaterThanOrEqual(Math.max(1, Math.ceil(keep.length / 2)));
      expect(v?.units?.length ?? 0).toBeGreaterThan(0);
      // Südseite 2 m zurück: kein Punkt des Plans südlicher als −6,5 + 2 m (Toleranz Raster)
      const ys = v.outline.map((p: any) => p.y);
      expect(Math.min(...ys)).toBeGreaterThan(-4.5 - 0.2);
      expect(b.plan.blockIndex).toBe(b.blockIndex);
      // keine einzelnen Balkone im Staffelgeschoss (Nutzer 12.12.2026): weder in der Wohnungsliste noch im Bauteilmodell
      for (const x of b.plan.variants) {
        expect(x.units.flatMap((u: any) => u.freisitze ?? []).filter((f: any) => f.kind === 'balcony')).toEqual([]);
        expect((x.model ?? []).flatMap((m: any) => m.balconies ?? []).filter((f: any) => f.kind === 'balcony')).toEqual([]);
      }
    }
  }, 1_200_000);
});

describe('Staffelgeschoss: Reihenfolge der Varianten nach den Schächten von unten', () => {
  const sq = (x: number, y: number) => [{ x, y }, { x: x + 0.5, y }, { x: x + 0.5, y: y + 0.5 }, { x, y: y + 0.5 }];
  const below = [sq(0, 0), sq(0, 5), sq(0, 10)];
  it('regelkonform zuerst, darunter die meisten weitergeführten Schächte; Rangnummern bleiben am Platz', () => {
    const vs = [
      { key: 'a', rank: 1, conform: true, shafts: [sq(0, 0)] },
      { key: 'b', rank: 2, conform: false, shafts: below },
      { key: 'c', rank: 3, conform: true, shafts: [sq(0.1, 0), sq(0, 5.1), sq(0, 10)] },
      { key: 'd', rank: 4, conform: true, shafts: [sq(0, 0), sq(3, 3)] },
    ];
    const out = byShaftMatch(vs, below);
    expect(out.map((v) => v.key)).toEqual(['c', 'a', 'd', 'b']);
    expect(out.map((v) => v.rank)).toEqual([1, 2, 3, 4]);
  });

  it('bei gleich vielen Schächten: Bad/WC am Schacht vor Bad fern vom Schacht (C-H8, 13.12.2026)', () => {
    const far = { severity: 'warning', title: 'Nassräume am Schacht', refs: ['C-H8'] };
    const other = { severity: 'warning', title: 'Seitenverhältnis je Raum', refs: ['B-02'] };
    const vs = [
      { key: 'a', rank: 1, conform: true, shafts: [sq(0, 0)], findings: [far, far, other] },
      { key: 'b', rank: 2, conform: true, shafts: [sq(0, 0)], findings: [other, other] },
      { key: 'c', rank: 3, conform: true, shafts: [sq(0, 0), sq(0, 5)], findings: [far] },
    ];
    expect(byShaftMatch(vs, below).map((v) => v.key)).toEqual(['c', 'b', 'a']);
  });
});

/** Winkelbau 24 + 30 m, 13 m tief, 5 Geschosse; Staffelgeschoss 2 m, Treppenhausseite bündig */
function winkel(): any {
  const basic = {
    id: 'wnk',
    type: 'building',
    footprint: { type: 'polyline', points: [{ x: 0, y: -24 }, { x: 0, y: 0 }, { x: 30, y: 0 }], width: 13, alignment: 'center' },
    detailing: { type: 'basic', floors: Array.from({ length: 5 }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) },
    properties: { isLocked: false, isVisible: true },
  };
  const g: any = regenerateBuilding({ building: basic } as any);
  const b = g.plotraObjects[0];
  b.properties = { ...b.properties, stack: [{ type: 'staffel', floors: 1, depth: 2, keepCoreSide: true }] };
  return b;
}

describe('Staffelgeschoss am Winkelbau: kein ausgelassener Schenkel', () => {
  const st = (conform: boolean, share: number, area?: number) => ({ conform, share, noise: null, ...(area ? { area } : {}) });
  it('betterStage: ein Plan, der Fläche auslässt, schlägt den vollständigen nicht – auch mit kleinerem Erschließungsanteil', () => {
    expect(betterStage(st(true, 0.1, 170), st(true, 0.2, 225))).toBe(false);
    expect(betterStage(st(true, 0.2, 225), st(true, 0.1, 170))).toBe(true);
    // gleiche Fläche (Toleranz): wie bisher der kleinere Anteil
    expect(betterStage(st(true, 0.1, 222), st(true, 0.2, 225))).toBe(true);
    // regelkonform bleibt vor der Fläche
    expect(betterStage(st(false, 0.1, 225), st(true, 0.2, 170))).toBe(false);
    // ohne Flächenangabe wie bisher
    expect(betterStage(st(true, 0.1), st(true, 0.2, 225))).toBe(true);
    expect(planArea({ variants: [{ outline: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }] }] } as never)).toBeCloseTo(12, 6);
    expect(planArea(undefined)).toBe(0);
  });

  it.skipIf(!process.env.REAL_FLOORPLAN)('echter Generator: der Eckabschnitt des Staffelgeschosses beplant auch den Schenkel', async () => {
    const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 500 WHERE id = ?").run(userId);
    const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
    const building = winkel();
    const corner = building.detailing.blocks.findIndex((k: any) => k.centerline.length === 3);
    expect(corner).toBeGreaterThanOrEqual(0);
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building, effort: 'fast' }).expect(202);
    let job = r.body;
    while (job.status === 'queued' || job.status === 'running') {
      await new Promise((res) => setTimeout(res, 500));
      job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body;
    }
    const b = job.blocks.find((x: any) => x.blockIndex === STAFFEL_BLOCK + corner);
    const v = b.plan.variants[0];
    // Staffelumriss der Ecke: Rechteck 15,8 × 11 m am Kern + Schenkel 11 × 4,8 m ≈ 227 m²; ohne Schenkel 174 m²
    expect(planArea(b.plan)).toBeGreaterThan(210);
    expect(v.outline.length).toBeGreaterThan(4);
    expect(v.units.length).toBe(3);
  }, 1_200_000);
});

describe('Staffelgeschoss: Fläche ohne Wohnung wird gemeldet', () => {
  const sq = (w: number, h: number) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  const plan = (o: { x: number; y: number }[]) => ({ schema: 'plotra-floorplan/1', buildingId: 'b', blockIndex: 3001, variants: [{ outline: o }], notice_de: null, attribution: null }) as never;
  // L-Umriss 276 m² (15 m tiefer Winkel, Formenmatrix 13.12.2026), beplant nur das Rechteck 17,125 × 13 m
  const L = [{ x: 0, y: 4.125 }, { x: 4.125, y: 4.125 }, { x: 4.125, y: 0 }, { x: 17.125, y: 0 }, { x: 17.125, y: 17.125 }, { x: 0, y: 17.125 }];
  it('Lücke über der Toleranz: gerundete Quadratmeter; voller Plan, gerader Abschnitt und Abschnitt ohne Plan: null', () => {
    const geom = { centerline: [], width: 13, staffel: { cores: [], outline: L } } as never;
    expect(staffelGap(geom, plan(sq(17.125, 13)))).toBe(54);
    expect(staffelGap(geom, plan(L))).toBeNull();
    expect(staffelGap({ centerline: [], width: 13 } as never, plan(sq(17.125, 13)))).toBeNull();
    expect(staffelGap(geom, { schema: 'x', buildingId: 'b', blockIndex: 3001, variants: [], notice_de: null, attribution: null } as never)).toBeNull();
  });
});

describe('Staffelgeschoss: Kerne wie im Regelgeschoss (Nutzer 13.12.2026)', () => {
  const sq = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const ref = [{ stair: sq(-6.15, -2.18, 3.75, 3.12), lift: sq(-4.9, 0.94, 2.5, 2) }];
  const same = { key: 'a', aborted: false, rank: 0, conform: true, cores: [{ stair: sq(-6.15, -2.18, 3.75, 3.12), landing: [], lift: sq(-4.9, 0.94, 2.5, 2) }] };
  // gespiegelt: Aufzug unten, Treppe oben
  const mirrored = { key: 'b', aborted: false, rank: 1, conform: true, cores: [{ stair: sq(-6.15, -0.56, 3.5, 2.75), landing: [], lift: sq(-5.4, -2.18, 2.75, 1.62) }] };
  const plan = (v: object) => ({ variants: [v] }) as never;
  it('sameCoresAsBelow: Treppe und Aufzug an derselben Stelle; ohne Bezug undefined', () => {
    expect(sameCoresAsBelow(plan(same), ref)).toBe(true);
    expect(sameCoresAsBelow(plan(mirrored), ref)).toBe(false);
    expect(sameCoresAsBelow(plan(same), undefined)).toBeUndefined();
    expect(sameCoresAsBelow(plan({ ...same, cores: [] }), ref)).toBeUndefined();
  });
  it('betterStage: gleicher Kern schlägt anderen Kern, auch mit kleinerem Erschließungsanteil oder regelkonform', () => {
    const a = { conform: true, share: 0.2, noise: null, area: 400, sameCores: true };
    expect(betterStage({ conform: true, share: 0.1, noise: null, area: 400, sameCores: false }, a)).toBe(false);
    expect(betterStage({ conform: true, share: 0.1, noise: null, area: 400, sameCores: false }, { ...a, conform: false })).toBe(false);
    expect(betterStage(a, { conform: true, share: 0.1, noise: null, area: 400, sameCores: false })).toBe(true);
    // ohne Angabe: wie bisher
    expect(betterStage({ conform: true, share: 0.1, noise: null, area: 400 }, { conform: true, share: 0.2, noise: null, area: 400 })).toBe(true);
  });
  it('byCoreMatch: Varianten mit den Kernen von unten zuerst, Rangnummern bleiben am Platz', () => {
    const out = byCoreMatch([mirrored, same] as never[], ref) as { key: string; rank: number }[];
    expect(out.map((v) => v.key)).toEqual(['a', 'b']);
    expect(out.map((v) => v.rank)).toEqual([1, 0]);
  });
});

describe('Treppen und Aufzüge in allen Geschossen exakt gleich (Nutzer 17.12.2026)', () => {
  const sq = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const ref = [{ stair: sq(0, 0, 2.6, 5.6), lift: sq(2.6, 0, 2.2, 2.4) }];
  const v = (stair: { x: number; y: number }[], lift?: { x: number; y: number }[]) => ({ cores: [{ stair, ...(lift ? { lift } : {}) }] }) as never;
  it('nur Varianten mit Treppe und Aufzug exakt wie darunter; 2,8 m oder 20 cm daneben fallen weg, Eckenreihenfolge egal', () => {
    const same = v([...sq(0, 0, 2.6, 5.6)].reverse(), sq(2.6, 0, 2.2, 2.4));
    const moved = v(sq(0, 2.8, 2.6, 5.6), sq(2.6, 2.8, 2.2, 2.4));
    const nudged = v(sq(0.2, 0, 2.6, 5.6), sq(2.6, 0, 2.2, 2.4));
    const turned = v(sq(0, 0, 5.6, 2.6), sq(2.6, 0, 2.2, 2.4));
    expect(onlySameCores([moved, same, nudged, turned], ref)).toEqual([same]);
    expect(onlySameCores([moved], ref)).toEqual([]);
    // ohne Kerne im Plan (Kern außerhalb des Staffelumrisses) oder ohne Bezug: bleibt
    expect(onlySameCores([{ cores: [] } as never], ref).length).toBe(1);
    expect(onlySameCores([moved], undefined).length).toBe(1);
  });
});

describe('Staffelgeschoss an schiefer Ecke: Kern exakt auf die Lage darunter (Nutzer 17.12.2026)', () => {
  const sq = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const ref = [{ stair: sq(10, 5, 2.6, 5), lift: sq(12.6, 5, 2, 2.4) }];
  const shift = (r: { x: number; y: number }[], dx: number, dy: number) => r.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  const variant = (dx: number) => ({
    key: 'v', outline: sq(0, 0, 30, 14),
    cores: [{ stair: shift(ref[0]!.stair, dx, 0.03), lift: shift(ref[0]!.lift, dx, 0.03) }],
    walls: [{ a: { x: 0, y: 0 }, b: { x: 30, y: 0 }, thicknessM: 0.35, kind: 'outer' }, { a: { x: 9.9 + dx, y: 4.9 }, b: { x: 9.9 + dx, y: 0.175 }, thicknessM: 0.125, kind: 'inner' }, { a: { x: 25, y: 7 }, b: { x: 28, y: 7 }, thicknessM: 0.125, kind: 'inner' }],
    model: [{ frame: { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 } }, walls: [{ id: 'w', a: [9.9 + dx, 4.9], b: [9.9 + dx, 0.175] }] }],
  });
  it('rückt einen Kern 5 cm daneben exakt auf die Ecken von unten: der Grundriss rückt starr mit, die Fassade bleibt (Nutzer 19.12.2026)', () => {
    const v = variant(0.05);
    expect(onlySameCores([v as never], ref)).toHaveLength(0);
    const p = pinCoresToBelow(v as never, ref) as unknown as ReturnType<typeof variant>;
    expect(onlySameCores([p as never], ref)).toHaveLength(1);
    expect(p.cores[0]!.stair).toEqual(ref[0]!.stair);
    // Wand am Kern zieht mit, ihr Fassadenende gleitet nur längs: sie bleibt senkrecht (keine schiefe Wand)
    expect(p.walls[1]!.a.x).toBeCloseTo(9.9, 3);
    expect(p.walls[1]!.b.x).toBeCloseTo(9.9, 3);
    expect(p.walls[1]!.b.y).toBeCloseTo(0.175, 3);
    expect(p.model[0]!.walls[0]!.a[0]).toBeCloseTo(9.9, 3);
    expect(p.walls[0]).toEqual(v.walls[0]);
    // eine Wand fern vom Kern rückt um denselben Betrag mit und behält ihre Richtung (früher lief das Feld weich aus und kippte Wände)
    expect(p.walls[2]!.a.x).toBeCloseTo(24.95, 3);
    expect(p.walls[2]!.b.x).toBeCloseTo(27.95, 3);
    expect(p.walls[2]!.a.y).toBeCloseTo(p.walls[2]!.b.y, 6);
    expect(p.model[0]!.frame).toEqual(v.model[0]!.frame);
  });
  it('ein Treppenhaus weiter als 15 cm daneben bleibt unzulässig', () => {
    const v = variant(0.4);
    expect(pinCoresToBelow(v as never, ref)).toBe(v);
  });
});

describe('Staffelgeschoss an schiefer Ecke: Teilung wie im Regelgeschoss (Neustadt Abschnitt 1, 19.12.2026)', () => {
  type XY = { x: number; y: number };
  const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/staffelSchiefeEckeNeustadt.json', import.meta.url), 'utf8')) as { staffel: never; below: never; belowUnits: unknown[] };
  const out = withBelowFieldsSkew(fx.staffel, fx.below, { units: fx.belowUnits } as never) as unknown as { teilung: { fields: { unitType: string; rects: XY[][]; below?: boolean }[]; alt?: unknown } };
  const outline = (fx.staffel as { staffel: { outline: XY[] } }).staffel.outline;
  const inside = (p: XY) => {
    let c = false;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
      const a = outline[i]!, b = outline[j]!;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  it('die vier Wohnungen darunter, an der Straße gekürzt; der 3,5 m flache Streifen geht an die 3-Zi-Wohnung (→ 4 Zi)', () => {
    expect(out).not.toBe(fx.staffel);
    expect(out.teilung.fields.map((f) => f.unitType)).toEqual(['3-bed', '1-bed', '1-bed']);
    expect(out.teilung.fields.every((f) => f.below === true)).toBe(true);
    expect(out.teilung.alt).toBeDefined();
  });
  it('jedes Feld liegt im Staffelumriss', () => {
    for (const f of out.teilung.fields) for (const r of f.rects) {
      const m = { x: r.reduce((s, p) => s + p.x, 0) / r.length, y: r.reduce((s, p) => s + p.y, 0) / r.length };
      expect(inside(m)).toBe(true);
    }
  });
  it('ohne Teilung darunter bleibt die Geometrie unverändert', () => {
    expect(withBelowFieldsSkew(fx.staffel, undefined, undefined)).toBe(fx.staffel);
  });
});
