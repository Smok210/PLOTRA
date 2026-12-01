import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { loadFloorplan, withComplex } from '../src/lib/floorplans.js';
import { DEMO_EMAIL } from '../src/seed.js';
const PASSWORD = 'demo-password-123';
let ctx: Ctx; let app: ReturnType<typeof createApp>; let filesDir: string;
beforeAll(() => { filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-knoten-')); ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null }, { seed: true }); app = createApp(ctx); });
afterAll(() => { closeContext(ctx); fs.rmSync(filesDir, { recursive: true, force: true }); });

/** Winkel aus zwei 30-m-Schenkeln, 13 m tief, mit Innenwinkel `deg` (Knick im Ursprung) */
function winkel(deg: number) {
  const t = ((180 - deg) * Math.PI) / 180;
  const pts = [{ x: -30, y: 0 }, { x: 0, y: 0 }, { x: 30 * Math.cos(t), y: 30 * Math.sin(t) }];
  return { id: `kn${deg}`, type: 'building', footprint: { type: 'polyline', points: pts, width: 13 }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 3.5 : 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
}
const detailed = (deg: number): any => (regenerateBuilding({ building: winkel(deg), blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as any) as any).plotraObjects[0];

/** Dok. 70: stumpfe Ecke als Flügel – Fugenabschnitt – Keil – Fugenabschnitt – Flügel; der Keil trägt Eckkern und Eckwohnung */
it('Knotenmodul: Segmentierung und Generator-Eingaben', async () => {
  const mod = await loadFloorplan();
  if (!mod) return;
  for (const deg of [120, 135]) {
    const b = detailed(deg);
    const ids = b.detailing.blocks.map((x: any) => x.typologyId);
    expect(ids).toContain('KN_keil');
    expect(ids.filter((x: string) => x === 'KN_fuge')).toHaveLength(2);
    const geoms = mod.blocksOfBuilding(b).map((x, i) => withComplex(b, i, x));
    const ki = ids.indexOf('KN_keil');
    // Keil: eigener Kern außerhalb des Umrisses der Eckwohnung, ein Feld; Fugenabschnitte: externer Kern, Trennwände an beiden Enden
    const keil = mod.blockToGenInputs(geoms[ki]! as never, { state: 'SN' } as never) as any;
    expect(keil.ok).toBe(true);
    expect(keil.parts[0].input.fixedCores[0].external.own).toBe(true);
    for (const fi of [ki - 1, ki + 1]) {
      expect(geoms[fi]!.partyEnds).toEqual({ start: true, end: true });
      const fuge = mod.blockToGenInputs(geoms[fi]! as never, { state: 'SN' } as never) as any;
      expect(fuge.ok).toBe(true);
      expect(fuge.parts[0].input.fixedCores).toHaveLength(1);
      expect(fuge.parts[0].input.fixedCores[0].external).toBeTruthy();
      expect(fuge.parts[0].input.anchoredDivision.fields).toHaveLength(1);
    }
  }
});

/** Dok. 70 „fertig“: Winkel 2 × 30 m, 13 m tief, mit 120° und 135° – alle Abschnitte regelkonform (nur mit REAL_FLOORPLAN=1) */
it.skipIf(!process.env.REAL_FLOORPLAN)('Knotenmodul: Winkel 120° und 135° im echten Grundrissgenerator', async () => {
  const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 500 WHERE id = ?").run(userId);
  const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
  const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
  for (const deg of [120, 135]) {
    const building = detailed(deg);
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building, effort: 'fast' }).expect(202);
    let job = r.body;
    while (job.status === 'queued' || job.status === 'running') { await new Promise((res) => setTimeout(res, 500)); job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body; }
    expect(job.blocks).toHaveLength(building.detailing.blocks.length);
    for (const b of job.blocks) {
      const id = building.detailing.blocks[b.blockIndex].typologyId;
      expect(b.plan?.variants?.length ?? 0, `${deg}° Abschnitt ${b.blockIndex} (${id}): ${b.reason ?? b.plan?.notice_de ?? ''}`).toBeGreaterThan(0);
      expect(b.plan.variants[0].conform, `${deg}° Abschnitt ${b.blockIndex} (${id})`).toBe(true);
    }
    // Keil: Kern im Plan, Eckwohnung, Podest mit Verlängerung zu Flügel A (Dok. 70 §7); Fugenabschnitte: Wohnungstür am Treppenhaus
    const ki = building.detailing.blocks.findIndex((x: any) => x.typologyId === 'KN_keil');
    const kv = job.blocks.find((x: any) => x.blockIndex === ki).plan.variants[0];
    expect(kv.cores).toHaveLength(1);
    expect(kv.units).toHaveLength(1);
    // Podest (5,125 × 1,75 m) und kleine Podest-Verlängerung zur Tür der Fugenwohnung A
    const ring = (p: any[]) => Math.abs(p.reduce((s: number, q: any, i: number) => s + q.x * p[(i + 1) % p.length].y - p[(i + 1) % p.length].x * q.y, 0)) / 2;
    expect(kv.circulation.reduce((s: number, c: any) => s + ring(c.polygon), 0)).toBeGreaterThan(8.5);
    for (const fi of [ki - 1, ki + 1]) {
      const fv = job.blocks.find((x: any) => x.blockIndex === fi).plan.variants[0];
      expect(fv.cores).toHaveLength(0);
      expect(fv.units).toHaveLength(1);
      expect(fv.doors.some((d: any) => d.kind === 'entrance')).toBe(true);
    }
  }
}, 1_800_000);
