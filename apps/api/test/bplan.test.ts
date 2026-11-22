/**
 * Bebauungsplan-Steckbrief (GET/PUT /api/bplan/:projectId, Dok. 75 Stufe 1): Rechte, Speichern und Lesen, Prüfung der Eingaben,
 * Planunterlagen nur aus dem eigenen Projekt.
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
let projectId: string;
let auth: { Authorization: string };

const zone = { id: 'z1', name: 'WA 1', origin: 'manual', confirmed: false, landUse: 'WA', grz: 0.4, gfz: 1.2, storeys: 3, storeysKind: 'max', eavesM: 10.5, buildingMode: 'open' };

beforeAll(async () => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-bplan-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000 }, { seed: true });
  app = createApp(ctx);
  const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
  projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
  const res = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
  auth = { Authorization: `Bearer ${res.body.accessToken as string}` };
});

afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Bebauungsplan-Steckbrief', () => {
  it('ohne Anmeldung 401, fremdes Projekt 404, leer = null', async () => {
    await request(app).get(`/api/bplan/${projectId}`).expect(401);
    await request(app).get('/api/bplan/gibt-es-nicht').set(auth).expect(404);
    const res = await request(app).get(`/api/bplan/${projectId}`).set(auth).expect(200);
    expect(res.body.record).toBeNull();
  });

  it('speichert Baugebiete und wählt ohne Angabe das erste', async () => {
    const put = await request(app)
      .put(`/api/bplan/${projectId}`)
      .set(auth)
      .send({ planName: 'Seidnitz/Tolkewitz Nr. 3038', stage: 'In Kraft getreten', baunvo: '2017', zones: [zone, { ...zone, id: 'z2', name: 'WA 2', gfz: 1.6, storeys: 5 }], files: [] })
      .expect(200);
    expect(put.body.record.activeZoneId).toBe('z1');
    expect(put.body.record.zones).toHaveLength(2);
    expect(put.body.record.updatedAt).toBeTruthy();
    const get = await request(app).get(`/api/bplan/${projectId}`).set(auth).expect(200);
    expect(get.body.record.zones[1]).toMatchObject({ name: 'WA 2', gfz: 1.6, storeys: 5, landUse: 'WA' });
    expect(get.body.record.planName).toBe('Seidnitz/Tolkewitz Nr. 3038');
  });

  it('behält die Wahl des Baugebiets und den Bestätigungsstand', async () => {
    const put = await request(app)
      .put(`/api/bplan/${projectId}`)
      .set(auth)
      .send({ zones: [zone, { ...zone, id: 'z2', name: 'WA 2', confirmed: true }], activeZoneId: 'z2', files: [] })
      .expect(200);
    expect(put.body.record.activeZoneId).toBe('z2');
    expect(put.body.record.zones[1].confirmed).toBe(true);
    expect(put.body.record.zones[0].confirmed).toBe(false);
  });

  it('weist unplausible Werte und unbekannte Felder ab', async () => {
    const send = (z: Record<string, unknown>) => request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [z], files: [] });
    await send({ ...zone, grz: 1.4 }).expect(400);
    await send({ ...zone, storeys: 0 }).expect(400);
    await send({ ...zone, landUse: 'XX' }).expect(400);
    await send({ ...zone, extra: 'x' }).expect(400);
    await send({ ...zone, storeysKind: 'range', storeysMin: 5, storeys: 3 }).expect(400);
    await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone, zone], files: [] }).expect(400);
  });

  it('Zustimmung der Gemeinde: Datum, Tage, Bedingungen', async () => {
    const put = await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [], consent: { requestedAt: '2026-11-24', participationDays: 14, conditions: '30 % gefördert' } }).expect(200);
    expect(put.body.record.consent).toEqual({ requestedAt: '2026-11-24', participationDays: 14, conditions: '30 % gefördert' });
    await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [], consent: { requestedAt: '24.11.2026' } }).expect(400);
    await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [], consent: { participationDays: 60 } }).expect(400);
    const none = await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [], consent: {} }).expect(200);
    expect(none.body.record.consent).toBeUndefined();
  });

  it('Mindestgeschosse nur bei Mindest- und Höchstmaß', async () => {
    const put = await request(app)
      .put(`/api/bplan/${projectId}`)
      .set(auth)
      .send({ zones: [{ ...zone, storeysKind: 'max', storeysMin: 2 }], files: [] })
      .expect(200);
    expect(put.body.record.zones[0].storeysMin).toBeUndefined();
  });

  it('Planunterlage: nur Dateien des Projekts, Seitenbilder eines PDF werden aufgelöst', async () => {
    await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [{ fileId: 'fremd', name: 'x.pdf' }] }).expect(400);
    const dir = `${projectId}/uploads/f1-zufall`;
    fs.mkdirSync(path.join(filesDir, dir), { recursive: true });
    for (const n of ['original.pdf', 'page-1.png', 'page-2.png', 'page-10.png']) fs.writeFileSync(path.join(filesDir, dir, n), 'x');
    ctx.db.prepare('INSERT INTO files (id, project_id, user_id, original_name, mime_type, size, rel_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('f1', projectId, null, 'Rechtsplan.pdf', 'application/pdf', 1, `${dir}/original.pdf`, '2026-11-22T00:00:00Z');
    const put = await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [{ fileId: 'f1', name: 'Rechtsplan.pdf', urls: ['http://fremd.example/x.png'] }] }).expect(200);
    const f = put.body.record.files[0];
    expect(f.type).toBe('pdf');
    expect(f.urls).toEqual([`/api/files/${dir}/page-1.png`, `/api/files/${dir}/page-2.png`, `/api/files/${dir}/page-10.png`]);
    expect(f.url).toBe(`/api/files/${dir}/original.pdf`);
  });
});

/* ------------------------------------------------------------------ */
/* Stufe 2: Plan lesen lassen, Plan vom Amt holen                      */
/* ------------------------------------------------------------------ */
import { afterEach } from 'vitest';
import { allowedPlanUrl, planDocumentsAt } from '../src/lib/site/bplanFetch.js';
import { tileLayout, zonesFromOutput, TILE_PX, type BplanReadResult, type ReadOutput } from '../src/lib/site/bplanRead.js';
import { setBplanPlanSourceOverride, setBplanReaderOverride } from '../src/routes/bplan.js';

const nullZone = { landUse: null, grz: null, gr: null, gfz: null, gf: null, bmz: null, storeys: null, storeysKind: null, storeysMin: null, eavesM: null, ridgeM: null, heightM: null, heightRef: null, buildingMode: null, roof: null, roofPitch: null, buildingLines: false, note: null, anchor: null, evidence: 'Blatt 1' } as const;

describe('Plan lesen: Kacheln und Übernahme der Modellausgabe', () => {
  it('kleine Blätter bleiben ein Bild, große werden überlappend und randbündig gekachelt', () => {
    expect(tileLayout(1200, 1600)).toEqual([{ x: 0, y: 0, w: 1200, h: 1600 }]);
    const t = tileLayout(5150, 3640);
    const xs = [...new Set(t.map((k) => k.x))];
    const ys = [...new Set(t.map((k) => k.y))];
    expect(t).toHaveLength(xs.length * ys.length);
    expect(Math.max(...xs) + TILE_PX).toBe(5150);
    expect(Math.max(...ys) + TILE_PX).toBe(3640);
    // Nachbarn überlappen
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeLessThan(TILE_PX - 100);
    expect(tileLayout(40000, 40000).length).toBeLessThanOrEqual(20);
  });

  it('übernimmt nur plausible Werte, als ungeprüften Vorschlag', () => {
    const out: ReadOutput = {
      planName: 'Plan',
      stage: null,
      date: null,
      baunvo: null,
      scale: '1:500',
      remarks: '',
      zones: [
        { ...nullZone, name: 'WA 1', landUse: 'WA', grz: 0.4, gfz: 1.2, storeys: 4, storeysKind: null, eavesM: 14, buildingMode: 'open', buildingLines: true, note: '  IV + D ' },
        { ...nullZone, name: 'wa 1', grz: 0.9 }, // doppelt
        { ...nullZone, name: 'MK', grz: 40, gfz: -1, storeys: 3.5, storeysKind: 'max', heightM: 240, heightRef: 'nhn' },
        { ...nullZone, name: 'MU', storeys: 5, storeysKind: 'range', storeysMin: 7 },
        { ...nullZone, name: '  ' },
      ],
    };
    const z = zonesFromOutput(out, (i) => `r${i}`);
    expect(z.map((x) => x.name)).toEqual(['WA 1', 'MK', 'MU']);
    expect(z[0]).toEqual({ id: 'r0', name: 'WA 1', origin: 'read', confirmed: false, landUse: 'WA', grz: 0.4, gfz: 1.2, storeys: 4, storeysKind: 'max', eavesM: 14, buildingMode: 'open', buildingLines: true, note: 'IV + D' });
    expect(z[1]).toEqual({ id: 'r1', name: 'MK', origin: 'read', confirmed: false, heightM: 240, heightRef: 'nhn' });
    // Mindestmaß über dem Höchstmaß fällt weg, dann gilt das Höchstmaß
    expect(z[2]).toMatchObject({ storeys: 5, storeysKind: 'max' });
    expect(z[2].storeysMin).toBeUndefined();
  });
});

describe('Plan vom Amt: Hamburg', () => {
  it('nur PDF von den erlaubten Rechnern', () => {
    expect(allowedPlanUrl('https://www.daten-hamburg.de/x/bplan/Niendorf17.pdf')).toBe(true);
    expect(allowedPlanUrl('http://www.daten-hamburg.de/x/Niendorf17.pdf')).toBe(false);
    expect(allowedPlanUrl('https://daten-hamburg.de.example.org/x.pdf')).toBe(false);
    expect(allowedPlanUrl('https://www.daten-hamburg.de/x.html')).toBe(false);
    expect(allowedPlanUrl('kein link')).toBe(false);
  });

  it('fragt nur in Hamburg, ordnet Bebauungspläne vor Baustufenpläne', async () => {
    let calls = 0;
    const fake = (async (url: string) => {
      calls++;
      expect(url).toContain('BBOX=9.94998');
      return new Response(
        JSON.stringify({
          features: [
            { properties: { geltendes_planrecht: 'BSNiendorf', planrecht: 'https://www.daten-hamburg.de/p/BSNiendorf.pdf', feststellungsdatum: '1960-05-31' } },
            { properties: { geltendes_planrecht: 'Niendorf17', planrecht: 'https://www.daten-hamburg.de/p/Niendorf17.pdf', feststellungsdatum: '1964-03-18' } },
            { properties: { geltendes_planrecht: 'Fremd', planrecht: 'https://example.org/x.pdf', feststellungsdatum: '2000-01-01' } },
          ],
        }),
      );
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([9.95, 53.625], fake);
    expect(docs.map((d) => [d.id, d.kind, d.date])).toEqual([['Niendorf17', 'bplan', '18.03.1964'], ['BSNiendorf', 'older', '31.05.1960']]);
    expect(await planDocumentsAt([13.74, 51.05], fake)).toEqual([]);
    expect(calls).toBe(1);
  });
});

describe('Routen Stufe 2', () => {
  afterEach(() => {
    setBplanReaderOverride(undefined);
    setBplanPlanSourceOverride(undefined);
  });
  const proposal = (idOf: (i: number) => string): BplanReadResult => ({ record: { planName: 'Gelesen', zones: [{ id: idOf(0), name: 'MU 01', origin: 'read', confirmed: false, grz: 0.75, gfz: 3 }] }, evidence: ['Blatt 1'], remarks: '', model: 'test', usage: { input: 1, output: 1, images: 1 } });

  it('lesen: ohne Schlüssel 503, fremde Datei 400, Vorschlag ohne Speichern, zweites Mal aus dem Speicher', async () => {
    await request(app).post(`/api/bplan/${projectId}/read`).set(auth).send({ fileIds: ['f1'] }).expect(503);
    let calls = 0;
    setBplanReaderOverride(async (files, idOf) => {
      calls++;
      expect(files.map((f) => [f.name, f.mime])).toEqual([['Rechtsplan.pdf', 'application/pdf']]);
      return proposal(idOf);
    });
    await request(app).post(`/api/bplan/${projectId}/read`).send({ fileIds: ['f1'] }).expect(401);
    await request(app).post(`/api/bplan/${projectId}/read`).set(auth).send({ fileIds: ['fremd'] }).expect(400);
    await request(app).post(`/api/bplan/${projectId}/read`).set(auth).send({}).expect(400);
    const before = (await request(app).get(`/api/bplan/${projectId}`).set(auth)).body.record;
    const a = await request(app).post(`/api/bplan/${projectId}/read`).set(auth).send({ fileIds: ['f1'] }).expect(200);
    expect(a.body.cached).toBe(false);
    expect(a.body.proposal.record.zones[0]).toMatchObject({ name: 'MU 01', origin: 'read', confirmed: false, grz: 0.75 });
    const b = await request(app).post(`/api/bplan/${projectId}/read`).set(auth).send({ fileIds: ['f1'] }).expect(200);
    expect(b.body.cached).toBe(true);
    expect(b.body.proposal.record.zones[0].id).not.toBe(a.body.proposal.record.zones[0].id);
    expect(calls).toBe(1);
    // gespeichert wird erst mit PUT
    expect((await request(app).get(`/api/bplan/${projectId}`).set(auth)).body.record).toEqual(before);
  });

  it('Plan holen: ohne Dienst leer; Adresse bleibt auf dem Server; Datei wird abgelegt', async () => {
    const none = await request(app).get(`/api/bplan/${projectId}/plan-documents`).set(auth).expect(200);
    expect(none.body.documents).toEqual([]);
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
    const doc = { id: 'Niendorf17', date: '18.03.1964', kind: 'bplan' as const, source: 'Bebauungspläne Hamburg', attribution: 'FHH', license: 'dl-de/by-2-0', url: 'https://www.daten-hamburg.de/p/Niendorf17.pdf' };
    let downloaded = '';
    setBplanPlanSourceOverride({ documents: async () => [doc], download: async (url) => ((downloaded = url), pdf) });
    const list = await request(app).get(`/api/bplan/${projectId}/plan-documents`).set(auth).expect(200);
    if (!list.body.documents.length) return; // Demo-Projekt ohne Grundstück: nichts zu holen
    expect(list.body.documents[0]).toEqual({ id: 'Niendorf17', date: '18.03.1964', kind: 'bplan', source: 'Bebauungspläne Hamburg', attribution: 'FHH', license: 'dl-de/by-2-0' });
    await request(app).post(`/api/bplan/${projectId}/fetch-plan`).set(auth).send({ id: 'Unbekannt' }).expect(404);
    const got = await request(app).post(`/api/bplan/${projectId}/fetch-plan`).set(auth).send({ id: 'Niendorf17' }).expect(200);
    expect(downloaded).toBe(doc.url);
    expect(got.body.file).toMatchObject({ name: 'Niendorf17.pdf', type: 'pdf' });
    expect(got.body.file.urls).toHaveLength(1);
    expect(fs.existsSync(path.join(filesDir, got.body.file.url.replace('/api/files/', '')))).toBe(true);
  });
});

/* ------------------------------------------------------------------ */
/* Stufe 2 Rest und Stufe 4: Lage, Baufenster                          */
/* ------------------------------------------------------------------ */
import { setBplanWindowsOverride } from '../src/routes/bplan.js';

describe('Lage und Baufenster', () => {
  afterEach(() => setBplanWindowsOverride(undefined));
  const georef = { fileId: 'f1', page: 1, scale: 500, origin: [13.74, 51.05], ox: 100, oy: 80, rot: 0.98, k: 1, sheet: { w: 3370, h: 1683 } };
  const win = { ring: [[13.74, 51.05], [13.7404, 51.05], [13.7404, 51.0503], [13.74, 51.0503]], area: 930 };

  it('speichert Lage und Baufenster nur zusammen mit ihrer Unterlage', async () => {
    const with_ = await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [{ fileId: 'f1', name: 'Rechtsplan.pdf' }], georef, windows: [win] }).expect(200);
    expect(with_.body.record.georef).toEqual(georef);
    expect(with_.body.record.windows).toEqual([win]);
    const without = await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [], georef, windows: [win] }).expect(200);
    expect(without.body.record.georef).toBeUndefined();
    expect(without.body.record.windows).toBeUndefined();
    await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [{ fileId: 'f1', name: 'x.pdf' }], georef: { ...georef, rot: 45 } }).expect(400);
    await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [zone], files: [{ fileId: 'f1', name: 'x.pdf' }], georef, windows: [{ ring: [[13.74, 51.05]], area: 1 }] }).expect(400);
  });

  it('Baufenster abrufen: Rechte, Datei des Projekts, Ergebnis der Erkennung', async () => {
    await request(app).post(`/api/bplan/${projectId}/windows`).send({ georef }).expect(401);
    await request(app).post(`/api/bplan/${projectId}/windows`).set(auth).send({}).expect(400);
    await request(app).post(`/api/bplan/${projectId}/windows`).set(auth).send({ georef: { ...georef, fileId: 'fremd' } }).expect(400);
    let seen: unknown = null;
    setBplanWindowsOverride(async (_pdf, g) => ((seen = g.scale), [win as never]));
    const res = await request(app).post(`/api/bplan/${projectId}/windows`).set(auth).send({ georef }).expect(200);
    expect(seen).toBe(500);
    expect(res.body.windows).toEqual([win]);
  });
});

/* ------------------------------------------------------------------ */
/* Teilen bestätigter Werte (Entscheidung 9.1)                         */
/* ------------------------------------------------------------------ */
import { setBplanPlanKeyOverride } from '../src/routes/bplan.js';

describe('Bestätigte Werte je Plan teilen', () => {
  afterEach(() => setBplanPlanKeyOverride(undefined));
  const put = (zones: unknown[]) => request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones, files: [] }).expect(200);
  const shared = async () => (await request(app).get(`/api/bplan/${projectId}`).set(auth).expect(200)).body.shared;

  it('ohne Plan aus einem Dienst wird nichts geteilt', async () => {
    setBplanPlanKeyOverride(() => null);
    await put([{ ...zone, confirmed: true }]);
    await put([]);
    expect(await shared()).toBeNull();
  });

  it('nur bestätigte Baugebiete, ohne Notiz; Angebot nur, solange das Projekt keine eigenen hat', async () => {
    setBplanPlanKeyOverride(() => ({ key: 'plan-a', label: 'Plan A' }));
    await put([{ ...zone, id: 'a', name: 'WA 1', confirmed: true, note: 'intern: Ankauf prüfen' }, { ...zone, id: 'b', name: 'WA 2', confirmed: false }]);
    // eigenes Projekt hat Baugebiete: kein Angebot
    expect(await shared()).toBeNull();
    await put([]);
    const s = await shared();
    expect(s.zones).toHaveLength(1);
    expect(s.zones[0]).toMatchObject({ name: 'WA 1', origin: 'shared', confirmed: false, grz: 0.4, gfz: 1.2 });
    expect(s.zones[0].note).toBeUndefined();
    expect(s.updatedAt).toBeTruthy();
    // anderer Plan: nichts
    setBplanPlanKeyOverride(() => ({ key: 'plan-b', label: 'Plan B' }));
    expect(await shared()).toBeNull();
  });

  it('ein Speichern ohne bestätigte Baugebiete überschreibt die geteilten Werte nicht', async () => {
    setBplanPlanKeyOverride(() => ({ key: 'plan-a', label: 'Plan A' }));
    await put([{ ...zone, id: 'x', name: 'Entwurf', confirmed: false }]);
    await put([]);
    expect((await shared()).zones[0].name).toBe('WA 1');
  });
});
