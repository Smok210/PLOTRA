/**
 * Chat-gesteuerte Generierung (Dok. 88): Skript-Sandbox, run_script mit Änderungssatz und Messbericht, Rückfragen,
 * Projektbrief, Varianten, Freigabe mit Probelauf, Iterationen und Wiederherstellen. Geskriptetes Modell, kein Netz.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { runInSandbox } from '../src/lib/agent/script/sandbox.js';
import { schemaToTs } from '../src/lib/agent/script/apiTypes.js';
import { normalizeScriptError } from '../src/lib/agent/script/scriptLog.js';
import { DEMO_EMAIL } from '../src/seed.js';
import { locateByPattern } from '../src/lib/agent/locate.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-agent-script-'));
  ctx = createContext(
    { dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', codePer15Min: 1e6, anthropicApiKey: null, loginPer15Min: 1e6, signupPerHour: 1e6, signupsPerNetPerDay: 1e6, computePerMinute: 1e6, chatPerMinute: 1e6 },
    { seed: true },
  );
  app = createApp(ctx);
});
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});
afterEach(() => {
  ctx.llm = undefined;
});

type Block = Record<string, any>;
interface Recorded {
  messages: { role: string; content: unknown }[];
  tools?: { name: string }[];
}
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

async function login() {
  const res = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  return res.body.accessToken as string;
}
async function scenario(token: string) {
  const projects = await request(app).get('/api/project').set(bearer(token)).expect(200);
  const projectId = projects.body[0]._id as string;
  const list = await request(app).get(`/api/evaluation/list/${projectId}`).set(bearer(token)).expect(200);
  const ev = await request(app).get(`/api/evaluation/${list.body[0]._id}`).set(bearer(token)).expect(200);
  return { projectId, evaluation: ev.body };
}
async function reset(token: string, evaluation: Block) {
  const now = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body;
  await request(app).patch(`/api/evaluation/${evaluation._id}`).set(bearer(token)).send({ plotraObjects: evaluation.plotraObjects, globalInputs: evaluation.config, expectedChecksum: now.checksum }).expect(200);
}
function scriptedLLM(turns: ((req: Recorded) => { content: Block[]; stop_reason: string })[]) {
  const requests: Recorded[] = [];
  let k = 0;
  return {
    requests,
    llm: {
      async turn(req: Recorded, onText: (t: string) => void) {
        requests.push(JSON.parse(JSON.stringify(req)));
        const next = turns[k++];
        if (!next) throw new Error('no scripted turn left');
        const out = next(req);
        for (const b of out.content) if (b.type === 'text') onText(String(b.text));
        return { id: `msg_${k}`, type: 'message', role: 'assistant', model: 'scripted', content: out.content, stop_reason: out.stop_reason, usage: {} } as never;
      },
    },
  };
}
async function sse(p: string, token: string, body: unknown) {
  const res = await request(app)
    .post(p)
    .set(bearer(token))
    .send(body)
    .buffer(true)
    .parse((r, cb) => {
      let data = '';
      r.on('data', (c: Buffer) => (data += c.toString()));
      r.on('end', () => cb(null, data));
    })
    .expect(200);
  return String(res.body)
    .split('\n\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l.replace(/^data: /, '')) as Block);
}
const toolResults = (req: Recorded) => (req.messages.at(-1)!.content as Block[]).filter((b) => b.type === 'tool_result');
const tool = (id: string, name: string, input: unknown) => ({ content: [{ type: 'tool_use', id, name, input }], stop_reason: 'tool_use' });
const done = (text = 'Fertig.') => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' });

/* ---------------- Sandbox ---------------- */

describe('Skript-Sandbox (QuickJS)', () => {
  const host = async (name: string, args: unknown[]) => (name === 'log' ? null : name === 'scene.stats' ? { gfa: 1 } : { name, args });

  it('kennt kein process, require, fetch, setTimeout oder import', async () => {
    const r = await runInSandbox('return [typeof process, typeof require, typeof fetch, typeof setTimeout, typeof __host, typeof scene, typeof geom];', host);
    expect(r.ok).toBe(true);
    expect(r.value).toEqual(['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'object', 'object']);
    const imp = await runInSandbox("import('fs')", host);
    expect(imp.ok).toBe(true); // dynamischer Import ergibt nur ein abgelehntes Promise – kein Modul-Loader
  });

  it('bricht Endlosschleifen nach der Rechenzeit ab', async () => {
    const r = await runInSandbox('while (true) {}', host, { cpuMs: 300 });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/computing time/);
  });

  it('bricht bei zu viel Speicher ab', async () => {
    const r = await runInSandbox('let s = "x".repeat(1e8); return s.length;', host, { memory: 16 * 1024 * 1024 });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/memory/);
    // wachsende Arrays: spätestens die Rechenzeit greift
    const g = await runInSandbox('const a = []; while (true) a.push(new Array(10000).fill(1.5));', host, { memory: 16 * 1024 * 1024, cpuMs: 1500 });
    expect(g.ok).toBe(false);
  });

  it('meldet Fehler mit Zeilennummer und wirft Host-Fehler als Ausnahme', async () => {
    const r = await runInSandbox('const a = 1;\nconst b = 2;\nnull.x;', host);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/line 3/);
    const h = await runInSandbox('try { build.custom({}) } catch (e) { return e.message }', async () => {
      throw new Error('build.custom: shape: Required');
    });
    expect(h.value).toBe('build.custom: shape: Required');
  });

  it('ist wiederholbar: Zufall und Datum sind fest', async () => {
    const code = 'return [Math.random(), Math.random(), Date.now(), new Date().getFullYear()];';
    const a = await runInSandbox(code, host, {}, 7);
    const b = await runInSandbox(code, host, {}, 7);
    expect(a.value).toEqual(b.value);
    expect((a.value as number[])[0]).not.toBe((a.value as number[])[1]);
  });

  it('Geometrie rechnet in der VM', async () => {
    const r = await runInSandbox(
      'const sq = geom.rect(0, 0, 10, 20); return [geom.area(sq), geom.centroid(sq), geom.bbox(geom.rotate(sq, 90)).width, geom.inside({x:1,y:1}, sq), geom.area(geom.offset(sq, 1)), geom.edges(sq)[0].faces, geom.distance({x:0,y:0}, geom.translate(sq, 30, 0))];',
      host,
    );
    expect(r.ok, r.error).toBe(true);
    const [a, c, w, inside, off, faces, d] = r.value as [number, { x: number; y: number }, number, boolean, number, string, number];
    expect(a).toBe(200);
    expect(c).toEqual({ x: 0, y: 0 });
    expect(w).toBeCloseTo(20, 6);
    expect(inside).toBe(true);
    expect(off).toBeCloseTo(12 * 22, 3);
    expect(faces).toBe('S');
    expect(d).toBeCloseTo(25, 6);
  });

  it('zu lange Skripte werden abgelehnt', async () => {
    const r = await runInSandbox('//' + 'x'.repeat(30000), host);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/too long/);
  });
});

describe('API-Doku aus den Schemas', () => {
  it('JSON-Schema → TypeScript', () => {
    const ts = schemaToTs({ type: 'object', properties: { a: { type: 'number', description: 'A' }, b: { type: 'array', items: { type: 'string', enum: ['x', 'y'] } } }, required: ['a'] });
    expect(ts).toContain('/** A */');
    expect(ts).toContain('a: number;');
    expect(ts).toContain('b?: Array<"x" | "y">;');
  });
});

/* ---------------- run_script über den Chat ---------------- */

describe('run_script (Dok. 88)', () => {
  it('legt drei Gebäude in einem Aufruf an, speichert einmal und meldet eine Iteration', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const code = `
const z = scene.zones()[0];
const b = geom.bbox(z.polygon);
const ids = [];
for (let i = 0; i < 3; i++) {
  const r = build.custom({ zoneId: z.id, shape: { type: 'rectangle', length: 12, depth: 12 }, floors: 4 + i,
    position: { east: b.minX + 14 + i * 20, north: (b.minY + b.maxY) / 2 }, rotation: 0, replaceExisting: true });
  ids.push(r.id);
}
log('angelegt', ids.length);
return { ids, stats: scene.stats() };`;
    let out: Block = {};
    let api = '';
    const s = scriptedLLM([
      () => tool('tu_a', 'read_api_types', { module: 'build' }),
      (req) => {
        api = String(toolResults(req)[0].content);
        return tool('tu_s', 'run_script', { title: 'Drei Punkthäuser', code, expect: { buildings: { min: 3 }, maxHeight: 30 } });
      },
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error, String(r.content)).toBeUndefined();
        out = JSON.parse(String(r.content));
        return done();
      },
    ]);
    ctx.llm = s.llm as never;
    expect(s.requests.length).toBe(0);
    const before = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body;
    const events = await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Drei Punkthäuser nebeneinander', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(s.requests[0].tools!.map((t) => t.name)).toEqual(expect.arrayContaining(['run_script', 'read_api_types', 'ask_user', 'set_brief', 'create_variant']));
    expect(api).toContain('CustomBuildingInput');
    expect(out.saved).toBe(true);
    expect(out.result.ids).toHaveLength(3);
    expect(out.log).toEqual(['angelegt 3']);
    expect(out.report.added).toBeGreaterThanOrEqual(3);
    expect(out.report.after.buildings).toBeGreaterThanOrEqual(3);
    expect(out.report.expectations.every((e: Block) => e.ok)).toBe(true);
    const after = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body;
    expect(after.version ?? 0).toBeGreaterThanOrEqual(before.version ?? 0);
    const saved = (after.plotraObjects as Block[]).filter((o) => out.result.ids.includes(o.id));
    expect(saved.map((o) => o.detailing.floors.length).sort()).toEqual([4, 5, 6]);
    // Iteration: Karte im Stream, im Verlauf abrufbar
    const it = events.find((e) => e.type === 'tool' && e.tool.type === 'iteration')?.tool as Block;
    expect(it).toBeDefined();
    expect(it.title).toBe('Script: Drei Punkthäuser');
    expect(it.plan.buildings.filter((b: Block) => b.status === 'new')).toHaveLength(3);
    expect(it.after.buildings).toBe(out.report.after.buildings);
    const list = (await request(app).get(`/api/chat/project/${projectId}/iterations`).set(bearer(token)).expect(200)).body.iterations as Block[];
    expect(list.at(-1)!.id).toBe(it.iterationId);
    // Wiederherstellen: Stand davor
    await request(app).post(`/api/chat/project/${projectId}/iterations/${it.iterationId}/restore`).set(bearer(token)).send({ which: 'before' }).expect(200);
    const restored = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body;
    expect((restored.plotraObjects as Block[]).some((o) => out.result.ids.includes(o.id))).toBe(false);
    await reset(token, evaluation);
  });

  it('build.planUnits: per Skript gesetzte Zeile bekommt Wohnungen (Typengrundrisse)', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const code = `const z = scene.zones()[0];
const r = build.custom({ zoneId: z.id, shape: { type: 'rectangle', length: 36, depth: 12.5 }, floors: 4, groundFloorUse: 'apartments', replaceExisting: true });
const p = build.planUnits(r.id, { oneBed: 30, twoBed: 50, threeBed: 20 });
return { id: r.id, plan: p.results[0], units: p.scenario.units, b: scene.building(r.id).detailing };`;
    let out: Block = {};
    const s = scriptedLLM([
      () => tool('tu_s', 'run_script', { title: 'Zeile mit Wohnungen', code }),
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error, String(r.content)).toBeUndefined();
        out = JSON.parse(String(r.content));
        return done();
      },
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'x', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(out.result.plan.ok).toBe(true);
    expect(out.result.b).toBe('detailed (with unit plans)');
    expect(out.result.units).toBeGreaterThan(0);
    expect(out.report.after.units).toBeGreaterThan(0);
    await reset(token, evaluation);
  });

  it('alles oder nichts: scheitert ein Aufruf, wird nichts gespeichert – Meldung mit Zeile', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const before = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body;
    const code = `const z = scene.zones()[0];
build.custom({ zoneId: z.id, shape: { type: 'rectangle', length: 10, depth: 10 }, floors: 3, replaceExisting: true });
build.custom({ zoneId: z.id, shape: { type: 'rectangle', length: 900, depth: 10 }, floors: 3 });`;
    let err = '';
    const s = scriptedLLM([
      () => tool('tu_s', 'run_script', { title: 'Zu groß', code }),
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error).toBe(true);
        err = String(r.content);
        return done();
      },
    ]);
    ctx.llm = s.llm as never;
    const events = await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'x', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(err).toMatch(/Script failed: build\.custom: .*(length|leaves the zone).*line 3/s);
    expect(err).toMatch(/Nothing was saved/);
    const after = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body;
    expect(after.checksum).toBe(before.checksum);
    expect(events.some((e) => e.type === 'tool' && e.tool.type === 'iteration')).toBe(false);
  });

  it('build.custom im Skript ergibt dasselbe Gebäude wie create_custom_building', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const zone = (evaluation.plotraObjects as Block[]).find((o) => o.type === 'zone')!;
    const input = { zoneId: zone.id, shape: { type: 'lShape', length: 30, width: 24, depth: 11 }, floors: 5, stack: [{ type: 'staffel', floors: 1, depth: 2 }], replaceExisting: true };
    let viaTool: Block = {};
    let viaScript: Block = {};
    const s = scriptedLLM([
      () => tool('tu_c', 'create_custom_building', input),
      (req) => {
        viaTool = JSON.parse(String(toolResults(req)[0].content));
        return tool('tu_s', 'run_script', { title: 'gleich', code: `build.remove(${JSON.stringify(viaTool.building.id)}); return build.custom(${JSON.stringify(input)});` });
      },
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error, String(r.content)).toBeUndefined();
        viaScript = JSON.parse(String(r.content)).result;
        return done();
      },
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'x', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(viaScript.gfa).toBe(viaTool.gfa);
    expect(viaScript.height).toBe(viaTool.height);
    expect(viaScript.rotation).toBe(viaTool.rotation);
    expect(viaScript.building.position).toEqual(viaTool.building.position);
    await reset(token, evaluation);
  });

  it('Freigabe: Probelauf mit Skizze in der Karte, „Erlauben“ speichert', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const before = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body;
    const code = `const z = scene.zones()[0]; build.custom({ zoneId: z.id, shape: { type: 'circle', diameter: 18 }, floors: 8, replaceExisting: true });`;
    const s = scriptedLLM([() => tool('tu_s', 'run_script', { title: 'Rundbau', code }), () => done('Gespeichert.')]);
    ctx.llm = s.llm as never;
    const events = await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Rundbau', context: { evaluationId: evaluation._id }, mode: 'ask-for-approval' });
    const approval = events.find((e) => e.type === 'tool' && e.tool.type === 'approval')!.tool as Block;
    expect(approval.description).toBe('Script: Rundbau');
    expect(approval.preview.ok).toBe(true);
    expect(approval.preview.summary).toMatch(/new/);
    expect(approval.preview.plan.buildings.some((b: Block) => b.status === 'new')).toBe(true);
    // Probelauf hat nichts gespeichert
    expect((await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body.checksum).toBe(before.checksum);
    const ev2 = await sse(`/api/chat/project/${projectId}/approve`, token, { approvalId: approval.approvalId, mode: 'ask-for-approval', context: { evaluationId: evaluation._id } });
    expect(ev2.some((e) => e.type === 'tool' && e.tool.type === 'iteration')).toBe(true);
    expect((await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body.checksum).not.toBe(before.checksum);
    await reset(token, evaluation);
  });

  it('ein Skript, das schon im Probelauf scheitert, kommt ohne Freigabekarte als Fehler zurück', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    let err = '';
    const s = scriptedLLM([
      () => tool('tu_s', 'run_script', { title: 'kaputt', code: 'scene.nope();' }),
      (req) => {
        err = String(toolResults(req)[0].content);
        return done();
      },
    ]);
    ctx.llm = s.llm as never;
    const events = await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'x', context: { evaluationId: evaluation._id }, mode: 'ask-for-approval' });
    expect(events.some((e) => e.type === 'tool' && e.tool.type === 'approval')).toBe(false);
    expect(err).toMatch(/not a function|nope/);
  });
});

/* ---------------- Rückfragen, Brief, Varianten ---------------- */

describe('Rückfragen, Projektbrief und Varianten (Dok. 88)', () => {
  it('ask_user pausiert, die Antworten kommen als Werkzeugergebnis; Brief und neue Variante als Karten', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const questions = [
      { id: 'density', header: 'Dichte', question: 'Welche Dichte?', options: [{ label: 'GFZ 1,2', description: 'locker' }, { label: 'GFZ 2,0' }], recommended: 0 },
      { id: 'parking', question: 'Stellplätze?', options: [{ label: 'Tiefgarage' }, { label: 'oberirdisch' }] },
    ];
    let answers: Block = {};
    const s = scriptedLLM([
      () => {
        return tool('tu_q', 'ask_user', { intro: 'Zwei Fragen', questions });
      },
      (req) => {
        const r = toolResults(req)[0];
        expect(r.tool_use_id).toBe('tu_q');
        answers = JSON.parse(String(r.content)).answers;
        // keine doppelte Textnachricht neben den Antworten
        expect((req.messages.at(-1)!.content as Block[]).filter((b) => b.type === 'text')).toHaveLength(1);
        return tool('tu_b', 'set_brief', { title: 'Wohnen am Park', summary: 'Locker, mit Tiefgarage.', decisions: [{ topic: 'Dichte', value: 'GFZ 1,2', source: 'user' }, { topic: 'Grundstück', value: '4.017 m²', source: 'site' }], variants: [{ name: 'B', idea: 'Punkthäuser' }] });
      },
      () => tool('tu_v', 'create_variant', { name: 'Variante B – Punkthäuser' }),
      () => tool('tu_s', 'run_script', { title: 'Punkthaus', code: `const z = scene.zones()[0]; return build.custom({ zoneId: z.id, shape: { type: 'rectangle', length: 16, depth: 16 }, floors: 6 }).id;` }),
      (req) => {
        const r = toolResults(req)[0];
        expect(r.is_error, String(r.content)).toBeUndefined();
        return done('Zwei Varianten.');
      },
    ]);
    ctx.llm = s.llm as never;
    const first = await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Wohnungen am Park', context: { evaluationId: evaluation._id }, mode: 'ask-for-approval', intake: true });
    expect(JSON.stringify(s.requests[0].messages.at(-1)!.content)).toContain('Opening request');
    const q = first.find((e) => e.type === 'tool' && e.tool.type === 'question')!.tool as Block;
    expect(q.questions).toHaveLength(2);
    expect(q.status).toBe('pending');
    expect(s.requests).toHaveLength(1);

    const second = await sse(`/api/chat/project/${projectId}/messages`, token, {
      content: 'Dichte: GFZ 1,2 · Stellplätze: Tiefgarage',
      context: { evaluationId: evaluation._id },
      mode: 'ask-for-approval',
      answers: { density: 'GFZ 1,2', parking: 'Tiefgarage' },
      questionId: q.id,
    });
    expect(answers).toEqual({ density: 'GFZ 1,2', parking: 'Tiefgarage' });
    const brief = second.find((e) => e.type === 'tool' && e.tool.type === 'brief')!.tool as Block;
    expect(brief.brief.decisions[1].source).toBe('site');
    const variant = second.find((e) => e.type === 'tool' && e.tool.type === 'variant')!.tool as Block;
    expect(variant.name).toBe('Variante B – Punkthäuser');
    expect(second.find((e) => e.type === 'navigate')!.evaluationId).toBe(variant.evaluationId);
    // create_variant ohne Freigabe; das Skript danach braucht eine – und läuft auf der neuen Variante
    const approval = second.find((e) => e.type === 'tool' && e.tool.type === 'approval')!.tool as Block;
    await sse(`/api/chat/project/${projectId}/approve`, token, { approvalId: approval.approvalId, mode: 'ask-for-approval', context: { evaluationId: evaluation._id } });
    const nv = (await request(app).get(`/api/evaluation/${variant.evaluationId}`).set(bearer(token)).expect(200)).body;
    expect(nv.name).toBe('Variante B – Punkthäuser');
    expect((nv.plotraObjects as Block[]).filter((o) => o.type === 'building')).toHaveLength(1);
    // Ausgangsvariante unverändert
    const orig = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body;
    expect(orig.checksum).toBe(evaluation.checksum);
    // die Frage-Karte ist im gespeicherten Chat beantwortet
    const hist = (await request(app).get(`/api/chat/project/${projectId}`).set(bearer(token))).body.messages as Block[];
    const qp = hist.flatMap((m) => m.parts as Block[]).find((p) => p.type === 'question')!;
    expect(qp.status).toBe('answered');
    expect(qp.answers).toEqual({ density: 'GFZ 1,2', parking: 'Tiefgarage' });
    await request(app).delete(`/api/evaluation/${variant.evaluationId}`).set(bearer(token));
  });

  it('eine neue Nachricht statt der Karten beantwortet die Frage nicht', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    let res: Block = {};
    const s = scriptedLLM([
      () => tool('tu_q', 'ask_user', { questions: [{ id: 'a', question: 'A?', options: [{ label: '1' }, { label: '2' }] }] }),
      (req) => {
        res = toolResults(req)[0];
        return done();
      },
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'x', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Lieber etwas anderes', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(res.is_error).toBe(true);
    expect(String(res.content)).toMatch(/wrote a message instead/);
  });
});

describe('Weiterentwicklung (Dok. 88 §13): Wiederherstellen melden, Straßen, Vorschläge, Fehlerprotokoll', () => {
  const userText = (req: Recorded) => (req.messages.at(-1)!.content as Block[]).filter((b) => b.type === 'text').map((b) => String(b.text)).join('\n');

  it('Wiederherstellen wird dem Modell in der nächsten Nachricht einmal gemeldet; Vorschläge als Knöpfe', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const code = `const z = scene.zones()[0];
const r = build.custom({ zoneId: z.id, shape: { type: 'rectangle', length: 12, depth: 12 }, floors: 4, replaceExisting: true });
return r.id;`;
    const s = scriptedLLM([
      () => tool('tu_s', 'run_script', { title: 'Ein Punkthaus', code }),
      () => tool('tu_n', 'suggest_next_steps', { report: 'Ein Punkthaus mit 4 Geschossen steht, GFZ und Wohnungen siehe Zahlen.', suggestions: [{ label: 'Höher', prompt: 'Mach das Punkthaus 2 Geschosse höher.' }, { label: 'Wohnungen', prompt: 'Plane die Wohnungen.' }] }),
      // nach Bericht und Knöpfen endet die Antwort ohne weiteren Modellaufruf
      () => done('Verstanden.'),
      () => done('Ok.'),
    ]);
    ctx.llm = s.llm as never;
    const events = await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Ein Punkthaus', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    const sug = events.find((e) => e.type === 'tool' && e.tool.type === 'suggestions')?.tool as Block;
    expect(sug.suggestions.map((x: Block) => x.label)).toEqual(['Höher', 'Wohnungen']);
    // der Bericht erscheint als Antworttext vor den Knöpfen (Live-Test 28.11.2026)
    expect(events.some((e) => e.type === 'delta' && String(e.text).includes('Ein Punkthaus mit 4 Geschossen steht'))).toBe(true);
    const it = events.find((e) => e.type === 'tool' && e.tool.type === 'iteration')?.tool as Block;
    // gespeicherter Verlauf enthält die Vorschläge (Anzeige nach dem Neuladen)
    const hist = (await request(app).get(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200)).body;
    expect(JSON.stringify(hist)).toContain('Mach das Punkthaus 2 Geschosse höher.');
    await request(app).post(`/api/chat/project/${projectId}/iterations/${it.iterationId}/restore`).set(bearer(token)).send({ which: 'before' }).expect(200);
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Was hat sich geändert?', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    const note = userText(s.requests[2]);
    expect(note).toMatch(/Restored by the user since your last reply/);
    expect(note).toMatch(/BEFORE iteration \d+ "Script: Ein Punkthaus" – that change is undone/);
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Danke', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(userText(s.requests[3])).not.toMatch(/Restored by the user/);
    await reset(token, evaluation);
  });

  it('Straßen mit Namen erscheinen in get_scenario und in scene.zones()', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const objs = JSON.parse(JSON.stringify(evaluation.plotraObjects)) as Block[];
    const zone = objs.find((o) => o.type === 'zone' && (o.footprint?.polygon?.length ?? 0) >= 3)!;
    const n = zone.footprint.polygon.length;
    zone.properties.streetHalfWidths = Array.from({ length: n }, (_, k) => (k === 0 ? 6 : 0));
    zone.properties.streetNames = Array.from({ length: n }, (_, k) => (k === 0 ? 'Teststraße' : k === 1 ? 'Kartenweg' : null));
    const now = (await request(app).get(`/api/evaluation/${evaluation._id}`).set(bearer(token))).body;
    await request(app).patch(`/api/evaluation/${evaluation._id}`).set(bearer(token)).send({ plotraObjects: objs, globalInputs: evaluation.config, expectedChecksum: now.checksum }).expect(200);
    let scen = '';
    let streets: Block[] = [];
    const s = scriptedLLM([
      () => tool('tu_g', 'get_scenario', {}),
      (req) => {
        scen = String(toolResults(req)[0].content);
        return tool('tu_s', 'run_script', { title: 'Straßen lesen', code: `return scene.zones().find(z => z.id === ${JSON.stringify(zone.id)}).streets;`, dryRun: true });
      },
      (req) => {
        streets = JSON.parse(String(toolResults(req)[0].content)).result;
        return done();
      },
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Wo sind die Straßen?', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(scen).toContain('Teststraße');
    expect(scen).toMatch(/side \(edge 1, [\d.]+ m\): Kartenweg \(map only\)/);
    expect(streets[0]).toMatchObject({ edge: 0, name: 'Teststraße', halfWidth: 6 });
    expect(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']).toContain(streets[0]!.faces);
    expect(s.requests[0].messages.length).toBeGreaterThan(0);
    await reset(token, evaluation);
  });

  it('gescheiterte Skripte werden je Fehlerart gezählt; der API-Überblick zeigt die gepflegten Hinweise', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    ctx.db.prepare('DELETE FROM agent_script_errors').run();
    let overview = '';
    const bad = (k: number) => `const z = scene.zones()[0];\nbuild.custom({ zoneId: z.id, shape: { type: 'rectangle', length: ${900 + k}, depth: 10 }, floors: 3 });`;
    const s = scriptedLLM([
      () => tool('tu_o', 'read_api_types', { module: 'overview' }),
      (req) => {
        overview = String(toolResults(req)[0].content);
        return tool('tu_1', 'run_script', { title: 'Zu lang A', code: bad(1) });
      },
      () => tool('tu_2', 'run_script', { title: 'Zu lang B', code: bad(2), dryRun: true }),
      () => done(),
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'x', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(overview).toMatch(/Known pitfalls/);
    expect(overview).toMatch(/geom\.inside/);
    const rows = ctx.db.prepare('SELECT * FROM agent_script_errors').all() as Block[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ count: 2, dry_runs: 1, api_version: '1', sample_title: 'Zu lang B' });
    expect(rows[0]!.pattern).not.toMatch(/\d/);
  });

  it('Fehlerart ohne Zahlen, ids und Namen', () => {
    expect(normalizeScriptError('build.custom: The building overlaps the existing building 0294a581-03d5-49e3-9d3f-cf2de6fa8459 at 12.5 m')).toBe('build.custom: The building overlaps the existing building <id> at # m');
    expect(normalizeScriptError("scene.building: no building 'abc' (line 4)")).toBe('scene.building: no building "…" (line #)');
  });
});

describe('leere Antworten des Modells', () => {
  it('werden nicht gespeichert; die nächste Anfrage enthält keine leere Assistenten-Nachricht', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const s = scriptedLLM([
      () => ({ content: [], stop_reason: 'end_turn' }),
      (req) => {
        expect(req.messages.every((m) => !(m.role === 'assistant' && Array.isArray(m.content) && m.content.length === 0))).toBe(true);
        return done();
      },
    ]);
    ctx.llm = s.llm as never;
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'x', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'y', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(s.requests).toHaveLength(2);
  });

  // Live-Test 28.11.2026: nach Bericht und Knöpfen schrieb das Modell den Bericht noch einmal
  it('nach Bericht und Knöpfen endet die Antwort; die nächste Nachricht geht normal weiter', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    const s = scriptedLLM([
      () => tool('tu_n', 'suggest_next_steps', { report: 'Bericht: alles erledigt, nichts offen.', suggestions: [{ label: 'Weiter', prompt: 'Mach weiter.' }] }),
      () => done('Weiter geht es.'),
    ]);
    ctx.llm = s.llm as never;
    const ev = await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'x', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(s.requests).toHaveLength(1);
    expect(ev.filter((e) => e.type === 'delta').map((e) => String(e.text)).join('')).toContain('Bericht: alles erledigt');
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'y', context: { evaluationId: evaluation._id }, mode: 'accept-edits' });
    expect(s.requests).toHaveLength(2);
  });
});

describe('Einstieg per Chat und Hilfe in der App (Dok. 88 §14)', () => {
  const userText = (req: Recorded) => (req.messages.at(-1)!.content as Block[]).filter((b) => b.type === 'text').map((b) => String(b.text)).join('\n');

  it('Ort aus der Beschreibung über Muster: Adresse mit PLZ, Ort, Flurstück und Gemarkung', () => {
    expect(locateByPattern('Wohnhof mit 60 WE, 5 Geschosse, Wilsdruffer Straße 10, 01067 Dresden').query).toBe('Wilsdruffer Straße 10, 01067 Dresden');
    expect(locateByPattern('Punkthäuser an der Hauptstr. 12a in Leipzig').query).toBe('Hauptstr. 12a, Leipzig');
    const p = locateByPattern('Mehrfamilienhaus auf Flurstück 2523/19, Gemarkung Altstadt I');
    expect(p.parcel).toBe('2523/19');
    expect(p.district).toBe('Altstadt I');
    expect(p.query).toBe('Altstadt I');
    expect(locateByPattern('Reihenhäuser mit Gärten, 2 Geschosse').source).toBe('none');
    expect(locateByPattern('Blockrand mit Innenhof 5 Geschosse').source).toBe('none');
  });

  it('POST /chat/locate antwortet ohne Projekt und ohne Modell (Muster)', async () => {
    const token = await login();
    ctx.llm = scriptedLLM([]).llm as never;
    const r = await request(app).post('/api/chat/locate').set(bearer(token)).send({ text: 'Ein Wohnhaus in der Bautzner Straße 5, 01099 Dresden' }).expect(200);
    expect(r.body).toMatchObject({ query: 'Bautzner Straße 5, 01099 Dresden', source: 'pattern' });
    await request(app).post('/api/chat/locate').set(bearer(token)).send({ text: '' }).expect(400);
    await request(app).post('/api/chat/locate').send({ text: 'x' }).expect(401);
  });

  it('B-Plan-Steckbrief steht im Kontext und in get_zoning_plan; die Auswahl kommt mit Namen', async () => {
    const token = await login();
    const { projectId, evaluation } = await scenario(token);
    await request(app).delete(`/api/chat/project/${projectId}`).set(bearer(token)).expect(200);
    await request(app)
      .put(`/api/bplan/${projectId}`)
      .set(bearer(token))
      .send({ planName: 'B-Plan 357', zones: [{ id: 'z1', name: 'WA 1', origin: 'read', confirmed: false, landUse: 'WA', grz: 0.4, gfz: 1.2, storeys: 4, storeysKind: 'max' }], activeZoneId: 'z1', files: [] })
      .expect(200);
    const s = scriptedLLM([() => tool('tu_z', 'get_zoning_plan', {}), () => done('Gelesen.')]);
    ctx.llm = s.llm as never;
    const sel = evaluation.plotraObjects[0];
    await sse(`/api/chat/project/${projectId}/messages`, token, { content: 'Zu „Haus 1“: wie hoch ist es?', context: { evaluationId: evaluation._id, selection: [{ id: sel.id, type: sel.type, name: 'Haus "1"' }] }, mode: 'read-only' });
    const first = userText(s.requests[0]);
    expect(first).toMatch(/Zoning plan record "B-Plan 357": 1 zone\(s\); applicable to the site: "WA 1" \(NOT yet confirmed/);
    expect(first).toMatch(/GRZ 0\.4, GFZ 1\.2, max\. 4 full storeys/);
    expect(first).toContain(`${sel.type} ${sel.id} "Haus  1"`);
    const res = JSON.parse(String(toolResults(s.requests[1])[0].content));
    expect(res.record.zones[0]).toMatchObject({ name: 'WA 1', gfz: 1.2, confirmed: false });
    expect(res.record.applicableZoneId).toBe('z1');
    await request(app).put(`/api/bplan/${projectId}`).set(bearer(token)).send({ zones: [], files: [] }).expect(200);
  });
});
