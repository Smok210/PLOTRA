/**
 * Realer Testfall Leipziger 1 mit Lärmkarte (Regel UMW-L12) über die API mit @plotra/floorplan: der Server teilt nach Lärm neu
 * (eigene Lärmwerte je Blockseite am Gebäude, ohne Umweltdienst), der Generator rechnet alle 8 Blöcke mit der Rückfallkette.
 * Schreibt die Kennzahlen fest: jeder Block bekommt einen Grundriss. Die Teilung nach Lärm hat je Geschoss 5 Wohnungen mit Schlafraum
 * nur an der Straße (B0 1, B1 2, B4 1, B5 1 – B0/B5 mit einer Wohnung mehr, Mix zugunsten des Schallschutzes verlassen, Nutzerentscheid
 * 16.11.2026; siehe packages/engine/test/noiseDivision.test.ts). B5 bekommt mit 5 Wohnungen keinen Grundriss; der Dienst plant die
 * Ersatzteilung mit gehaltenem Mix und gibt das Gebäude mit dieser Teilung zurück (Prüfung 17.11.2026): danach je Geschoss 6
 * (B5 wieder 2), Teilung und Grundriss haben dieselbe Wohnungszahl. Der Regelbericht nennt sie unter UMW-L12.
 * Dauert mehrere Minuten, deshalb nur mit REAL_FLOORPLAN=1. Voraussetzung: dist von packages/engine und packages/floorplan gebaut.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PASSWORD = 'demo-password-123';
let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let filesDir: string;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-fp-noise-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null }, { seed: true });
  app = createApp(ctx);
});
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

type Rec = Record<string, unknown>;

describe.skipIf(!process.env.REAL_FLOORPLAN)('Leipziger 1 mit Lärmkarte: Teilung nach Lärm und Grundrisse', () => {
  it('alle 8 Blöcke mit Grundriss; Teilung 5, nach Übernahme der Ersatzteilung 6 Wohnungen je Geschoss mit Schlafraum nur an der Straße, im Regelbericht unter UMW-L12', async () => {
    const fx = JSON.parse(fs.readFileSync(new URL('../../../packages/engine/test/fixtures/leipziger1-laerm.json', import.meta.url), 'utf8')) as { env: Rec };
    const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO', credits_license = 50 WHERE id = ?").run(userId);
    const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
    const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
    const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building: fx.env, effort: 'normal' }).expect(202);
    // der Server hat nach Lärm neu geteilt und gibt das Gebäude zurück
    const blocks = (r.body.building?.detailing?.blocks ?? []) as { teilung?: { fields: unknown[]; noise?: { loudOnlyBedroomUnits?: number; mixLeft?: unknown } } }[];
    expect(blocks).toHaveLength(8);
    expect(blocks.map((b) => b.teilung?.noise?.loudOnlyBedroomUnits ?? 0)).toEqual([1, 2, 0, 0, 1, 1, 0, 0]);
    expect(blocks.map((b) => (b.teilung?.noise?.mixLeft ? 1 : 0))).toEqual([1, 0, 0, 0, 0, 1, 0, 0]);
    let job = r.body;
    while (job.status === 'queued' || job.status === 'running') {
      await new Promise((res) => setTimeout(res, 1000));
      job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body;
    }
    expect(job.status).toBe('done');
    const jb = job.blocks as { blockIndex: number; status: string; teilungAlt?: number; plan: { variants: { aborted: boolean; units: unknown[]; findings: { refs: string[] }[] }[] } | null }[];
    // Nutzervorgabe: kein Block ohne Grundriss
    for (const b of jb) {
      expect(['done', 'cached'], `Block ${b.blockIndex}`).toContain(b.status);
      expect(b.plan?.variants.some((v) => !v.aborted && v.units.length > 0), `Block ${b.blockIndex}`).toBe(true);
    }
    // Wohnungen je Geschoss im ersten Plan je Block (B0/B5: 5 = Teilung mit einer Wohnung mehr geplant, 4 = Rückfall auf die Teilung
    // mit gehaltenem Mix)
    console.log('Wohnungen je Block (erste Variante):', jb.map((b) => `${b.blockIndex}:${b.plan?.variants[0]?.units.length ?? 0}`).join(' '));
    // genutzte Ersatzteilung übernommen: die Teilung jedes Blocks hat so viele Wohnungen wie sein Grundriss
    type NB = { teilung?: { fields: unknown[]; noise?: { loudOnlyBedroomUnits?: number; loudBedrooms?: number; befund_de?: string; mixLeft?: { maxPp?: number } } } };
    const adopted = (job.building?.detailing?.blocks ?? []) as NB[];
    expect(adopted).toHaveLength(8);
    // B5: die Teilung mit gehaltenem Mix (Stufe 1) – unter planbaren Stufen entscheidet bei Lärm zuerst die Lärmregel (2 statt 4
    // Schlafräume ohne Fenster zur ruhigen Seite gegenüber der Teilung ohne Lärm), erst dann die Erschließung
    expect(jb.find((b) => b.blockIndex === 5)?.teilungAlt).toBe(1);
    console.log('Ersatzteilung je Block:', jb.map((b) => `${b.blockIndex}:${b.teilungAlt ?? 0}`).join(' '), 'größte Mixabweichung B0:', adopted[0]?.teilung?.noise?.mixLeft?.maxPp);
    expect(job.teilungAdopted).toEqual([5]);
    for (const b of jb) expect(adopted[b.blockIndex]!.teilung!.fields.length, `Block ${b.blockIndex}`).toBe(b.plan!.variants[0]!.units.length);
    expect(adopted.map((b) => b.teilung?.noise?.loudOnlyBedroomUnits ?? 0)).toEqual([1, 2, 0, 0, 1, 2, 0, 0]);
    expect(adopted.map((b) => (b.teilung?.noise?.mixLeft ? 1 : 0))).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    expect(adopted[5]!.teilung!.noise!.befund_de).toContain('Grundriss aus der Ersatzteilung');
    expect(adopted[5]!.teilung!.noise!.loudBedrooms).toBe(2);
    // Mixangabe von B0 nach der Übernahme neu gerechnet (vorher 19,1 Pp mit B5 zu fünft)
    const maxPp = adopted[0]!.teilung!.noise!.mixLeft!.maxPp!;
    expect(maxPp).toBeCloseTo(15.3, 1);
    expect(adopted[0]!.teilung!.noise!.befund_de).toContain(`größte Abweichung ${String(maxPp).replace('.', ',')} Pp`);
    // Regelbericht: die Eckmodule mit Wohnungen nur an der Straße haben einen Befund UMW-L12 (Ergebnis der Teilung am Grundriss)
    const l12 = jb.filter((b) => b.plan?.variants[0]?.findings.some((f) => f.refs.includes('UMW-L12'))).map((b) => b.blockIndex);
    expect(l12.length).toBeGreaterThan(0);
    for (const i of l12) expect([0, 1, 4, 5]).toContain(i);
  }, 1_800_000);
});
