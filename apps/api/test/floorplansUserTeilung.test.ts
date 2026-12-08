/**
 * Dok. 52 E5: Teilung mit Vorgabe des Nutzers (verschobene Wohnungstrennwand aus dem Grundriss-Editor) über die Route
 * POST /api/compute/floor-plans bis in die Generator-Eingabe. Echte Engine (Teilung nach Lärm, Regel UMW-L12) und echter Host-Adapter
 * von @plotra/floorplan (blocksOfBuilding, blockToGenInputs); nur der Rechenlauf ist ersetzt und merkt sich seine Eingaben.
 * Erwartet: die neue Feldgrenze steht in GenInput.anchoredDivision, auch wenn der Server das Gebäude vorher nach Lärm neu teilt.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { setFloorplanOverride, type FloorplanModule } from '../src/lib/floorplans.js';
import { setFloorplanEnvironmentOverride } from '../src/routes/floorplans.js';
import type { SiteEnvironment } from '../src/lib/environment/index.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
type Rec = Record<string, unknown>;
type Pt = { x: number; y: number };
type Teilung = { fields: { id: string; rects: Pt[][] }[]; user?: { fields: string[] } };

const inputs: Rec[] = [];
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;
let env: SiteEnvironment | null = null;

async function engine() {
  return (await import('@plotra/engine')) as unknown as {
    createDetailedBuilding: (r: unknown) => { plotraObjects: Rec[] };
    moveTeilungBoundaries: (t: unknown, moves: { a: Pt; b: Pt; offset: number }[]) => { teilung: Teilung; moved: string[] };
  };
}
const real = async () => (await import('@plotra/floorplan')) as unknown as FloorplanModule;

const blocksOf = (b: Rec) => (b['detailing'] as { blocks: Rec[] }).blocks;

/** gemeinsame Kante zweier Felder (gleiche Gerade, überlappend) – eine Wohnungsgrenze */
function sharedEdge(t: Teilung): { a: Pt; b: Pt } | null {
  const edges = t.fields.flatMap((f) => f.rects.flatMap((r) => r.map((p, i) => ({ id: f.id, p, q: r[(i + 1) % r.length]! }))));
  for (const e of edges) {
    for (const o of edges) {
      if (o.id === e.id) continue;
      const vert = Math.abs(e.p.x - e.q.x) < 1e-6 && Math.abs(o.p.x - o.q.x) < 1e-6 && Math.abs(e.p.x - o.p.x) < 1e-6;
      const hor = Math.abs(e.p.y - e.q.y) < 1e-6 && Math.abs(o.p.y - o.q.y) < 1e-6 && Math.abs(e.p.y - o.p.y) < 1e-6;
      const k = vert ? 'y' : hor ? 'x' : null;
      if (!k) continue;
      const lo = Math.max(Math.min(e.p[k], e.q[k]), Math.min(o.p[k], o.q[k]));
      const hi = Math.min(Math.max(e.p[k], e.q[k]), Math.max(o.p[k], o.q[k]));
      if (hi - lo > 2) return vert ? { a: { x: e.p.x, y: lo }, b: { x: e.p.x, y: hi } } : { a: { x: lo, y: e.p.y }, b: { x: hi, y: e.p.y } };
    }
  }
  return null;
}

/** Straße außen laut, Hof leiser (wie noiseTeilung.test.ts): der Server teilt den Ring vor den Grundrissen nach Lärm neu */
function envOf(b: Rec): SiteEnvironment {
  const blocks = blocksOf(b);
  const pts = blocks.flatMap((bl) => bl['centerline'] as Pt[]);
  const c = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  return {
    revision: 1,
    sources: [],
    notes_de: [],
    blocks: blocks.map((bl, i) => {
      const [a, q] = bl['centerline'] as Pt[];
      const m = { x: (a!.x + q!.x) / 2, y: (a!.y + q!.y) / 2 };
      const outer = (q!.x - a!.x) * (c.y - m.y) - (q!.y - a!.y) * (c.x - m.x) > 0 ? 'right' : 'left';
      const inner = outer === 'left' ? 'right' : 'left';
      return { blockIndex: i, sideNoise: { [outer]: { levelNightDbA: 66, levelDbA: 76, source_de: 'Test' }, [inner]: { levelNightDbA: 46, levelDbA: 56, source_de: 'Test' } } };
    }),
  } as SiteEnvironment;
}

beforeAll(async () => {
  const fp = await real();
  const stub: FloorplanModule = {
    ...fp,
    createServerGenerator: () => ({
      generate: (input: unknown) => {
        inputs.push(input as Rec);
        return { result: Promise.resolve({ variants: [], stats: { safetyBrakeHit: false } }), onProgress: () => () => {}, cancel: () => {} };
      },
      dispose: () => {},
    }) as never,
    resultToDTO: (_r, _f, c) => ({ schema: 'plotra-floorplan/1', buildingId: c.buildingId, blockIndex: c.blockIndex, notice_de: 'kein Grundriss', attribution: c.attribution, variants: [] }) as never,
    combinePlans: (plans, c) => ({ ...plans[0]!, buildingId: c.buildingId, blockIndex: c.blockIndex }) as never,
    placeDTO: <T,>(d: T): T => d,
  };
  setFloorplanOverride(stub);
  setFloorplanEnvironmentOverride(async () => env);
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-fp-user-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000 }, { seed: true });
  app = createApp(ctx);
});

afterAll(() => {
  closeContext(ctx);
  setFloorplanOverride(undefined);
  setFloorplanEnvironmentOverride(undefined);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Teilung mit Vorgabe des Nutzers bis in die Generator-Eingabe (Dok. 52 E5)', () => {
  it('verschobene Grenze steht in anchoredDivision, auch nach der Teilung nach Lärm; andere Blöcke werden neu geteilt', async () => {
    const e = await engine();
    const fp = await real();
    const DIST = { targetDistribution: [{ name: 'Studio', percentage: 0 }, { name: '1-bed', percentage: 40 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 20 }] };
    const b = e.createDetailedBuilding({
      footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 66, y: 0 }, { x: 66, y: 52 }, { x: 0, y: 52 }, { x: 0, y: 0 }], width: 13, alignment: 'center' },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      buildingSpecification: { targetUnitDistribution: DIST, startIsGable: false, endIsGable: false, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, isClosed: true },
      seed: 3,
    }).plotraObjects[0]!;
    // gerader Abschnitt mit einer Wohnungsgrenze
    const bi = blocksOf(b).findIndex((bl) => (bl['centerline'] as Pt[]).length === 2 && !!sharedEdge(bl['teilung'] as Teilung));
    expect(bi).toBeGreaterThanOrEqual(0);
    const t0 = blocksOf(b)[bi]!['teilung'] as Teilung;
    const edge = sharedEdge(t0)!;
    const moved = e.moveTeilungBoundaries(t0, [{ ...edge, offset: 0.5 }]);
    expect(moved.moved.length).toBe(2);
    const edited = structuredClone(b);
    blocksOf(edited)[bi]!['teilung'] = moved.teilung;

    // erwartete Eingabe: der Host-Adapter auf dem bearbeiteten Block (gleiche Projekteinstellungen wie der Dienst sind hier egal:
    // verglichen werden nur Kerne und Felder)
    const anchored = (g: Rec) => {
      const r = fp.blockToGenInputs(fp.blocksOfBuilding(g)[bi]!, { state: 'SN', effort: 'normal' });
      if (!r.ok) throw new Error(r.reason_de);
      return (r.parts[0]!.input as { anchoredDivision: { fields: { rect: unknown }[] } }).anchoredDivision.fields.map((f) => f.rect);
    };
    const want = anchored(edited);
    expect(want).not.toEqual(anchored(b));

    const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 50 WHERE id = ?").run(userId);
    const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    const h = { Authorization: `Bearer ${login.body.accessToken as string}` };

    env = envOf(b);
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: edited, effort: 'fast', blockIndex: bi }).expect(202);
    // der Server hat nach Lärm neu geteilt (andere Blöcke) – die Vorgabe des Nutzers bleibt unverändert
    expect(r.body.building).toBeDefined();
    const nb = blocksOf(r.body.building as Rec);
    expect(nb[bi]!['teilung']).toEqual(moved.teilung);
    expect(nb.some((bl, i) => i !== bi && (bl['teilung'] as { noise?: unknown }).noise)).toBe(true);
    for (let i = 0; i < 100 && !inputs.length; i++) await new Promise((res) => setTimeout(res, 10));
    expect(inputs.length).toBeGreaterThan(0);
    const got = (inputs[0] as { anchoredDivision: { fields: { rect: unknown }[] } }).anchoredDivision.fields.map((f) => f.rect);
    expect(got).toEqual(want);
  }, 120_000);
});
