// Arbeitsmodi Stufe 2 (Dok. 61): Eignung für die Projektübersicht im Hintergrund – Warteschlange mit falschen Läufen, Veraltet-Regel,
// Einreihen beim Listenabruf (nur mit Grundstück, ein Lauf je Projekt, Mindestabstand), Berichtsvorlage: report_chosen
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { insertEvaluation, insertProject } from '../src/lib/domain.js';
import type { SuitabilitySummary } from '../src/lib/projectFigures.js';
import { SUITABILITY_REVISION } from '../src/lib/site/suitabilityTypes.js';
import { queueOverviewSuitability, SuitabilityQueue, suitabilityStale, type SuitabilityJob } from '../src/lib/suitabilityBackground.js';
import { DEMO_EMAIL } from '../src/seed.js';

const summary = (over: Partial<SuitabilitySummary> = {}): SuitabilitySummary => ({
  profile: 'family',
  score: 71,
  blocks: { exclusion: 0, checklist: 0, missing: 0, provisional: 0 },
  customWeights: false,
  status: 'ready',
  openChecks: 0,
  problemChecks: 0,
  transitPerHour: 12,
  noiseLden: 58,
  greenShare: 0.2,
  computedAt: '2026-11-20T10:00:00.000Z',
  revision: SUITABILITY_REVISION,
  ...over,
});

/** Lauf, der erst auf Zuruf endet */
function deferredRunner() {
  const started: SuitabilityJob[] = [];
  const finish: (() => void)[] = [];
  const run = (job: SuitabilityJob) =>
    new Promise<void>((ok) => {
      started.push({ ...job });
      finish.push(ok);
    });
  return { started, finish, run };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('Veraltet-Regel der Kurzform', () => {
  const now = Date.parse('2026-11-20T10:05:00.000Z');
  it('fehlt, andere Rechenfassung, hängender Lauf, Variante später geändert → neu rechnen', () => {
    expect(suitabilityStale(null, null, now)).toBe(true);
    expect(suitabilityStale(summary(), null, now)).toBe(false);
    expect(suitabilityStale(summary({ revision: undefined }), null, now)).toBe(true);
    expect(suitabilityStale(summary({ revision: SUITABILITY_REVISION - 1 }), null, now)).toBe(true);
    // „wird berechnet“: 5 min alt noch nicht, 11 min alt schon
    expect(suitabilityStale(summary({ status: 'running' }), null, now)).toBe(false);
    expect(suitabilityStale(summary({ status: 'running' }), null, now + 6 * 60_000)).toBe(true);
    expect(suitabilityStale(summary(), { updatedAt: '2026-11-20T09:00:00.000Z' }, now)).toBe(false);
    expect(suitabilityStale(summary(), { updatedAt: '2026-11-20T10:01:00.000Z' }, now)).toBe(true);
  });
});

describe('Warteschlange', () => {
  it('Gleichzeitigkeit 1, ein Eintrag je Projekt (neueste Variante zählt), Mindestabstand, Obergrenze', async () => {
    let t = 0;
    const r = deferredRunner();
    const q = new SuitabilityQueue(r.run, { concurrency: 1, retryMs: 1000, max: 2, now: () => t });
    const job = (projectId: string, scenarioId: string | null = null): SuitabilityJob => ({ projectId, scenarioId, userId: 'u', canStartAnalysis: false });
    expect(q.enqueue(job('a'))).toBe('queued');
    expect(q.enqueue(job('b', 's1'))).toBe('queued');
    expect(q.enqueue(job('b', 's2'))).toBe('pending'); // wartet schon: Variante aktualisiert
    expect(q.enqueue(job('a'))).toBe('pending'); // läuft
    expect(q.enqueue(job('c'))).toBe('queued');
    expect(q.enqueue(job('d'))).toBe('full'); // b und c warten (max 2)
    expect(r.started.map((j) => j.projectId)).toEqual(['a']);
    expect(q.size).toEqual({ waiting: 2, running: 1 });
    expect(q.pending('b')).toBe(true);

    r.finish[0]!();
    await tick();
    await tick();
    expect(r.started.map((j) => j.projectId)).toEqual(['a', 'b']);
    expect(r.started[1]!.scenarioId).toBe('s2');
    // a ist fertig, aber im Mindestabstand
    expect(q.pending('a')).toBe(false);
    expect(q.enqueue(job('a'))).toBe('throttled');
    t = 1500;
    expect(q.enqueue(job('a'))).toBe('queued');
    r.finish[1]!();
    await tick();
    await tick();
    r.finish[2]!();
    await tick();
    await tick();
    r.finish[3]!();
    await q.idle();
    expect(r.started.map((j) => j.projectId)).toEqual(['a', 'b', 'c', 'a']);
  });

  it('Gleichzeitigkeit 2 (höchstens 2), Fehler eines Laufs stoppt die Schlange nicht', async () => {
    let running = 0;
    let peak = 0;
    const onError = vi.fn();
    const q = new SuitabilityQueue(
      async (job) => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 5));
        running--;
        if (job.projectId === 'p2') throw new Error('Dienst antwortet nicht');
      },
      { concurrency: 5, onError },
    );
    expect(q.concurrency).toBe(2);
    for (const id of ['p1', 'p2', 'p3', 'p4']) q.enqueue({ projectId: id, scenarioId: null, userId: 'u', canStartAnalysis: false });
    await q.idle();
    expect(peak).toBe(2);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0].projectId).toBe('p2');
  });

  it('nach dispose keine neuen Läufe', async () => {
    const run = vi.fn(async () => {});
    const q = new SuitabilityQueue(run);
    q.dispose();
    expect(q.enqueue({ projectId: 'x', scenarioId: null, userId: 'u', canStartAnalysis: false })).toBe('disabled');
    await tick();
    expect(run).not.toHaveBeenCalled();
  });
});

let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-suitbg-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: 'demo-password-123', cookieSecure: false, offlineLayers: true, loginPer15Min: 1e6, computePerMinute: 1e6 }, { seed: true });
  app = createApp(ctx);
});
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

const zone = (type: string, h: number) => ({
  id: `${type}-${h}`,
  type: 'zone',
  footprint: { type: 'polygon', polygon: [[-h, -h], [h, -h], [h, h], [-h, h]].map(([x, y]) => ({ x, y })) },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { type, isVisible: true, isLocked: false },
});

describe('Einreihen beim Listenabruf', () => {
  it('nur mit Grundstück und veralteter Kurzform; ohne Grundstück übersprungen und gemerkt', () => {
    const demo = ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string };
    const withPlot = insertProject(ctx, { creatorId: demo.id, contextBounds: [13.73, 51.04, 13.75, 51.06], contextStatus: 'READY' });
    const ev = insertEvaluation(ctx, { projectId: withPlot.id, creatorId: demo.id, name: 'A', plotraObjects: [zone('site-boundary', 30)], referencePoint: [13.74, 51.05], config: {} });
    const noPlot = insertProject(ctx, { creatorId: demo.id, contextBounds: [13.73, 51.04, 13.75, 51.06], contextStatus: 'READY' });
    insertEvaluation(ctx, { projectId: noPlot.id, creatorId: demo.id, name: 'B', plotraObjects: [], referencePoint: [13.74, 51.05], config: {} });

    const r = deferredRunner();
    const q = new SuitabilityQueue(r.run);
    const scenario = { id: ev.id, updatedAt: '2026-11-20T09:00:00.000Z' } as never;
    // frische Kurzform: nichts zu tun
    expect(queueOverviewSuitability(ctx, demo.id, withPlot, { scenario, suitability: summary() }, q)).toBe(false);
    // fehlt: eingereiht mit der Variante der Übersicht, Ersteller darf die Standortanalyse anstoßen
    expect(queueOverviewSuitability(ctx, demo.id, withPlot, { scenario, suitability: null }, q)).toBe(true);
    expect(r.started).toEqual([{ projectId: withPlot.id, scenarioId: ev.id, userId: demo.id, canStartAnalysis: true }]);
    // zweiter Abruf während des Laufs: weiter „wird berechnet“, kein zweiter Lauf
    expect(queueOverviewSuitability(ctx, demo.id, withPlot, { scenario, suitability: null }, q)).toBe(true);
    expect(r.started).toHaveLength(1);
    // ohne Grundstück: kein Lauf, und im Mindestabstand nicht erneut geprüft
    expect(queueOverviewSuitability(ctx, demo.id, noPlot, { scenario: null, suitability: null }, q)).toBe(false);
    expect(q.throttled(noPlot.id)).toBe(true);
    expect(r.started).toHaveLength(1);
    // abgeschaltet (Tests, SUITABILITY_BACKGROUND=off)
    expect(queueOverviewSuitability(ctx, demo.id, withPlot, { scenario, suitability: null }, null)).toBe(false);
  });

  it('Liste meldet suitabilityPending, solange der Lauf wartet; Ereignis nach dem Ende lädt die Liste', async () => {
    const r = deferredRunner();
    ctx.suitabilityQueue = new SuitabilityQueue(async (job) => {
      await r.run(job);
      ctx.rt.toUser(job.userId, 'projectFiguresUpdated', { projectId: job.projectId });
    });
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: 'demo-password-123' }).expect(200);
    const token = login.body.accessToken as string;
    // Demo-Nutzer im Modus Entwicklung (Eignungsspalte)
    await request(app).patch('/api/user/settings').set({ Authorization: `Bearer ${token}` }).send({ mode: 'development' }).expect(200);
    const list = await request(app).get('/api/project').set({ Authorization: `Bearer ${token}` }).expect(200);
    const pending = list.body.filter((p: { figures?: { suitabilityPending?: boolean } }) => p.figures?.suitabilityPending);
    expect(pending.length).toBeGreaterThan(0);
    expect(r.started.length).toBe(1); // Gleichzeitigkeit 1
    // im Modus Entwurf: keine Eignungsspalten → nichts Neues eingereiht
    await request(app).patch('/api/user/settings').set({ Authorization: `Bearer ${token}` }).send({ mode: 'design' }).expect(200);
    const before = ctx.suitabilityQueue.size.waiting;
    await request(app).get('/api/project').set({ Authorization: `Bearer ${token}` }).expect(200);
    expect(ctx.suitabilityQueue.size.waiting).toBe(before);
    r.finish[0]!();
    await tick();
    expect(ctx.rt.log.some((l) => l.event === 'projectFiguresUpdated')).toBe(true);
    ctx.suitabilityQueue.dispose();
  });
});

describe('Berichtsvorlage: Eignungsblätter ausdrücklich gewählt', () => {
  it('reportChosen erst nach PUT /report', async () => {
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: 'demo-password-123' }).expect(200);
    const auth = { Authorization: `Bearer ${login.body.accessToken as string}` };
    const demo = ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string };
    const p = insertProject(ctx, { creatorId: demo.id, contextBounds: [13.73, 51.04, 13.75, 51.06], contextStatus: 'READY' });
    const a = await request(app).get(`/api/suitability/${p.id}`).set(auth).expect(200);
    expect(a.body.report).toBe(false);
    expect(a.body.reportChosen).toBe(false);
    await request(app).put(`/api/suitability/${p.id}/profile`).set(auth).send({ profile: 'senior' }).expect(200);
    const b = await request(app).get(`/api/suitability/${p.id}`).set(auth).expect(200);
    expect(b.body.reportChosen).toBe(false); // Profil ändern ist keine Wahl der Blätter
    const c = await request(app).put(`/api/suitability/${p.id}/report`).set(auth).send({ report: false }).expect(200);
    expect(c.body).toMatchObject({ report: false, reportChosen: true });
  });
});
