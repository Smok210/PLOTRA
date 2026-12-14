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

  it('Teilblatt einer Collage: Ausschnitt als eigenes Bild des Projekts', async () => {
    // kleinstes gültiges PDF: eine leere Seite 400 × 200 pt
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] >>'];
    let pdf = '%PDF-1.4\n';
    const offs: number[] = [];
    objs.forEach((o, i) => {
      offs.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const xref = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const dir = `${projectId}/uploads/f2-zufall`;
    fs.mkdirSync(path.join(filesDir, dir), { recursive: true });
    fs.writeFileSync(path.join(filesDir, dir, 'original.pdf'), pdf);
    ctx.db.prepare('INSERT INTO files (id, project_id, user_id, original_name, mime_type, size, rel_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run('f2', projectId, null, 'Collage.pdf', 'application/pdf', pdf.length, `${dir}/original.pdf`, '2026-12-14T00:00:00Z');
    const georef = { fileId: 'f2', page: 1, scale: 500, origin: [13.74, 51.05], ox: 10, oy: 10, rot: 0, k: 1, sheet: { w: 400, h: 200 } };
    await request(app).post(`/api/bplan/${projectId}/panel`).set(auth).send({ georef }).expect(400);
    const r = await request(app).post(`/api/bplan/${projectId}/panel`).set(auth).send({ georef: { ...georef, crop: { x: 300, y: 0, w: 100, h: 50 } } }).expect(200);
    expect(r.body.name).toBe('Collage (Ausschnitt).png');
    const row = ctx.db.prepare('SELECT mime_type, rel_path FROM files WHERE id = ?').get(r.body.fileId) as { mime_type: string; rel_path: string };
    expect(row.mime_type).toBe('image/png');
    const png = fs.readFileSync(path.join(filesDir, row.rel_path));
    // Seitenverhältnis des Ausschnitts (2:1)
    expect(png.readUInt32BE(16)).toBe(2 * png.readUInt32BE(20));
  });
});

/* ------------------------------------------------------------------ */
/* Stufe 2: Plan lesen lassen, Plan vom Amt holen                      */
/* ------------------------------------------------------------------ */
import { afterEach } from 'vitest';
import { allowedPlanUrl, downloadPlan, inGeometry, pageLinks, PLAN_PROVIDERS, planDocumentsAt, type PlanDocument, type PlanProvider } from '../src/lib/site/bplanFetch.js';
import { tileLayout, zonesFromOutput, TILE_PX, type BplanReadResult, type ReadOutput } from '../src/lib/site/bplanRead.js';
import { areaBriefs, planBriefs, samePlanName, setBplanPlanSourceOverride, setBplanXplanOverride, setBplanReaderOverride } from '../src/routes/bplan.js';

const nullZone = { landUse: null, grz: null, gr: null, gfz: null, gf: null, bmz: null, storeys: null, storeysKind: null, storeysMin: null, eavesM: null, ridgeM: null, heightM: null, heightMinM: null, heightRef: null, buildingMode: null, houseTypes: null, roof: null, roofPitch: null, buildingLines: false, note: null, anchor: null, evidence: 'Blatt 1' } as const;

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
        { ...nullZone, name: 'MK', grz: 40, gfz: -1, storeys: 3.5, storeysKind: 'max', heightM: 240, heightMinM: 240, heightRef: 'nhn' },
        { ...nullZone, name: 'MU', storeys: 5, storeysKind: 'range', storeysMin: 7 },
        { ...nullZone, name: 'MI 1', heightM: 161.5, heightMinM: 148, heightRef: 'nhn', houseTypes: 'single-double' },
        { ...nullZone, name: 'SO', heightMinM: 13.5 },
        { ...nullZone, name: '  ' },
      ],
    };
    const z = zonesFromOutput(out, (i) => `r${i}`);
    expect(z.map((x) => x.name)).toEqual(['WA 1', 'MK', 'MU', 'MI 1', 'SO']);
    // Höhenspanne nur als echte Spanne unter dem Höchstmaß; die Hausform wird übernommen
    expect(z[3]).toMatchObject({ heightM: 161.5, heightMinM: 148, heightRef: 'nhn', houseTypes: 'single-double' });
    expect(z[4].heightMinM).toBeUndefined();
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
    expect(await planDocumentsAt([9.73, 52.37], fake)).toEqual([]); // Hannover: kein Dienst mit Unterlagen
    expect(calls).toBe(1);
  });
});

describe('Plan vom Amt: DiPlanPortal (München)', () => {
  const square = { type: 'MultiPolygon', coordinates: [[[[11.57, 48.134], [11.573, 48.134], [11.573, 48.136], [11.57, 48.136], [11.57, 48.134]], [[11.571, 48.1345], [11.572, 48.1345], [11.572, 48.135], [11.571, 48.135], [11.571, 48.1345]]]] };
  const plan = (id: string, title: string, spatial: unknown, documents: unknown[]) => ({ data: { attributes: { id, title, procedurePeriod: { endDate: '1971-08-20T00:00:00Z' }, maintainerNames: ['München, Landeshauptstadt (09162000)'], spatial, documents } } });
  const s3 = 'https://by.cockpit.diplanung.de/api/cockpit/s3/09162_000_BP684/dokumente';

  it('Punkt im Geltungsbereich, Löcher ausgenommen', () => {
    expect(inGeometry([11.5725, 48.1355], square)).toBe(true);
    expect(inGeometry([11.5715, 48.1347], square)).toBe(false);
    expect(inGeometry([11.58, 48.1355], square)).toBe(false);
    expect(inGeometry([11.5725, 48.1355], { type: 'Point', coordinates: [1, 2] })).toBe(false);
    expect(inGeometry([11.5725, 48.1355], null)).toBe(false);
  });

  it('nur Pläne am Punkt; Planteil vor Text; keine Vermerke, Archive oder fremden Rechner', async () => {
    const urls: string[] = [];
    const fake = (async (url: string) => {
      // der Kartendienst des Landes kennt hier keinen Plan: erst dann wird das DiPlanPortal gefragt
      if (url.includes('gdiserv.bayern.de')) return new Response('Search returned no results.');
      urls.push(url);
      if (url.includes('/plans/?')) return new Response(JSON.stringify({ data: [{ id: 'a1' }, { id: 'b2' }, { id: '../x' }] }));
      if (url.endsWith('/a1'))
        return new Response(
          JSON.stringify(
            plan('a1', 'Bebauungsplan Nr. 684 -  Singlspielerstraße', square, [
              { url: `${s3}/ID_1/t_SB_BP_Nr_684_Satzungstext.pdf`, title: 't_SB_BP_Nr_684_Satzungstext.pdf', pluDocType: 'unknown', format: 'PDF' },
              { url: `${s3}/ID_2/p_SB_BP_Nr_684_Planteil.pdf`, title: 'p_SB_BP_Nr_684_Planteil.pdf', pluDocType: 'planDrawing', format: 'PDF' },
              { url: `${s3}/ID_3/v_SB_BP_Nr_684_Verfahrensvermerke.pdf`, title: 'v_SB_BP_Nr_684_Verfahrensvermerke.pdf', pluDocType: 'otherDocuments', format: 'PDF' },
              { url: 'https://by.cockpit.diplanung.de/api/cockpit/verfahren/ID_4', title: 'Archiv', pluDocType: 'xplanArchive', format: 'ZIP' },
              { url: 'https://example.org/p_Planteil.pdf', title: 'p_Planteil.pdf', pluDocType: 'planDrawing', format: 'PDF' },
            ]),
          ),
        );
      // Rechteck trifft, Geltungsbereich nicht
      return new Response(JSON.stringify(plan('b2', 'Bebauungsplan Nr. 1', { type: 'Polygon', coordinates: [[[11.6, 48.2], [11.61, 48.2], [11.61, 48.21], [11.6, 48.2]]] }, [{ url: `${s3}/ID_9/p_Planteil.pdf`, title: 'p_Planteil.pdf', pluDocType: 'planDrawing', format: 'PDF' }])));
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([11.5725, 48.1355], fake);
    expect(urls[0]).toContain('&filter[bbox]=48.11550&');
    expect(urls[0]).toContain('&filter[bbox]=48.15550');
    expect(urls).toHaveLength(3); // die unzulässige Kennung wird nicht nachgeschlagen
    expect(docs.map((d) => [d.id, d.name, d.part, d.date, d.attribution])).toEqual([
      ['diplan:a1:1', 'Bebauungsplan Nr. 684 - Singlspielerstraße – Planteil', 'drawing', '20.08.1971', 'München, Landeshauptstadt'],
      ['diplan:a1:0', 'Bebauungsplan Nr. 684 - Singlspielerstraße – Text', 'text', '20.08.1971', 'München, Landeshauptstadt'],
    ]);
    expect(docs[0].plan).toBe('Bebauungsplan Nr. 684 - Singlspielerstraße');
    expect(allowedPlanUrl(docs[0].url)).toBe(true);
    expect(allowedPlanUrl('https://by.cockpit.diplanung.de.example.org/x.pdf')).toBe(false);
    expect(allowedPlanUrl('https://xby.cockpit.diplanung.de/x.pdf', PLAN_PROVIDERS.filter((p) => p.id === 'diplan'))).toBe(false);
  });

  it('antwortet der Dienst nicht, wirft die Abfrage; außerhalb Bayerns wird er nicht gefragt', async () => {
    let calls = 0;
    const down = (async () => (calls++, new Response('', { status: 503 }))) as unknown as typeof fetch;
    await expect(planDocumentsAt([11.5725, 48.1355], down)).rejects.toThrow();
    // Kartendienst des Landes und DiPlanPortal, nacheinander
    expect(calls).toBe(2);
    expect(await planDocumentsAt([9.73, 52.37], down)).toEqual([]); // Hannover: kein Dienst mit Unterlagen
    expect(calls).toBe(2);
  });
});

describe('Plan vom Amt: Berlin, Thüringen, Umleitungen', () => {
  it('Berlin: Planzeichnung je festgesetztem Plan, ganz ersetzte Pläne und fremde Rechner fallen weg', async () => {
    const fake = (async (url: string) => {
      expect(url).toContain('gdi.berlin.de');
      expect(url).toContain('TYPENAMES=bplan:b_bp_fs');
      return new Response(
        JSON.stringify({
          features: [
            { properties: { planid: '0101000B4a', planname: 'I-B4a', festsg_am: '2000-04-02', fsg_gvbl_n: 13, scan_www: 'https://mitte.gis-broker.de/bplaene/0101000B4a.pdf', grund_www: 'https://fbinter.stadt-berlin.de//ScansBPlan/Begruendungen/x.pdf' } },
            { properties: { planid: '05000VIII24a', planname: 'VIII-24a', festsg_am: '1969-09-23', scan_www: 'http://www.berlin.de/ba-spandau/plan.pdf' } },
            { properties: { planid: 'alt', planname: 'I-1', festsg_am: '1960-01-01', scan_www: 'https://www.berlin.de/alt.pdf', ersetztdurchvoll: 'I-B4a' } },
            { properties: { planid: 'intern', planname: 'X-1', festsg_am: '2001-01-01', scan_www: 'https://geointra2.ba-tk.verwalt-berlin.de/x.pdf' } },
          ],
        }),
      );
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([13.4132, 52.5219], fake);
    expect(docs.map((d) => [d.id, d.name, d.part, d.date, d.url])).toEqual([
      ['be:0101000B4a', 'Bebauungsplan I-B4a', 'drawing', '02.04.2000', 'https://mitte.gis-broker.de/bplaene/0101000B4a.pdf'],
      ['be:05000VIII24a', 'Bebauungsplan VIII-24a', 'drawing', '23.09.1969', 'https://www.berlin.de/ba-spandau/plan.pdf'],
    ]);
  });

  it('Thüringen: fragt in UTM 32, liest GML, nur Bebauungspläne in Kraft mit PDF im Landesdienst', async () => {
    const member = (id: number, f: Record<string, string>) => `<wfs:member><kommunal:komm_bp xmlns:kommunal="k" gml:id="ID_KOMMUNAL_KOMM_BP.${id}">${Object.entries(f).map(([k, v]) => `<kommunal:${k}>${v}</kommunal:${k}>`).join('')}<kommunal:GEOM><gml:Polygon/></kommunal:GEOM></kommunal:komm_bp></wfs:member>`;
    const base = { Gemeinde: 'Weimar', Planart_Beschreibung: 'Bebauungsplan', Rechtsstand_Beschreibung: 'Inkraftgetreten', Datum_Rechtskraft: '2014-03-22', Verantwortliche_Stelle: 'Stadtverwaltung Weimar' };
    const fake = (async (url: string) => {
      const m = /BBOX=([\d.]+),([\d.]+),([\d.]+),([\d.]+),urn:ogc:def:crs:EPSG::25832/.exec(url)!;
      // Weimar liegt bei rund 663.150 / 5.650.730
      expect(Math.abs((Number(m[1]) + Number(m[3])) / 2 - 663150)).toBeLessThan(3);
      expect(Math.abs((Number(m[2]) + Number(m[4])) / 2 - 5650730)).toBeLessThan(3);
      return new Response(
        `<wfs:FeatureCollection>${member(502, { ...base, Name: 'Bauhaus-Museum / Am  Weimarhallenpark &amp; Umfeld', Planunterlagen: 'https://www.geoproxy.geoportal-th.de/download-service/opendata/ko_we/BINST13.pdf' })}${member(7, { ...base, Name: 'Gestaltung', Planart_Beschreibung: 'Örtliche Bauvorschrift', Planunterlagen: 'https://www.geoproxy.geoportal-th.de/a.pdf' })}${member(8, { ...base, Name: 'Im Verfahren', Rechtsstand_Beschreibung: 'Aufstellungsbeschluss', Planunterlagen: 'https://www.geoproxy.geoportal-th.de/b.pdf' })}${member(9, { ...base, Gemeinde: 'Erfurt', Name: 'Seite der Stadt', Planunterlagen: 'https://www.erfurt.de/ef123456' })}</wfs:FeatureCollection>`,
      );
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([11.324463879845046, 50.9850102701846], fake);
    expect(docs.map((d) => [d.id, d.name, d.date, d.attribution])).toEqual([['th:502', 'Weimar – Bauhaus-Museum / Am Weimarhallenpark & Umfeld', '22.03.2014', '© GDI-Th, Stadtverwaltung Weimar']]);
  });

  it('Städte: Chemnitz, Kassel, Freiburg, Rostock – je nur geltende Pläne und Planunterlagen', async () => {
    const answer = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
    const c = await planDocumentsAt(
      [12.9214, 50.8323],
      answer({ features: [{ attributes: { VNR: '1993/022/01', TITEL_VERFAHREN: '"Stadtzentrum" Teil A', RECHTSKRAFT: '18.07.2012', STATUS: 'D', PLANZEICHNUNG: 'https://www-11.stadt-chemnitz.de/wss/x/1993_022_01.pdf' } }, { attributes: { VNR: '1992/085/00', TITEL_VERFAHREN: 'Aufgehoben', AUFHEBUNG: '01.06.2004', STATUS: 'E' } }] }),
    );
    expect(c.map((d) => [d.id, d.name, d.date])).toEqual([['c:1993/022/01', '1993/022/01 Stadtzentrum Teil A', '18.07.2012']]);
    const ks = await planDocumentsAt([9.4797, 51.3127], answer({ features: [{ attributes: { Name_Inter: 'II 7', Name: 'Sophienstraße', Nummer: 'II_7', Datum: -156556800000, PDF_KS: 'https://geoportal.kassel.de/Dokumente/pdf/bplan/II_7.pdf', PDF_KS_B: 'https://geoportal.kassel.de/Dokumente/pdf/bplan/Begruendung_II_7.pdf' } }] }));
    expect(ks.map((d) => [d.id, d.name, d.date, d.url])).toEqual([['ks:II_7', 'II 7 Sophienstraße', '15.01.1965', 'https://geoportal.kassel.de/Dokumente/pdf/bplan/II_7.pdf']]);
    let asked = '';
    const fr = await planDocumentsAt([7.8494, 47.9959], (async (url: string) => {
      asked = url;
      return new Response(
        JSON.stringify({
          features: [
            { properties: { plannr: '1-001', planbez: 'Baufluchtenplan "Altstadt"', status_enm: 'in Kraft', datum: '23.09.1956', ausfertigung_laden: 'https://geoportal.freiburg.de/files/bplandaten/1-001/BP_1-001_Ausfertigung.pdf', plan_laden_plus: 'https://geospatial/x' } },
            { properties: { plannr: '1-037', planbez: 'Bebauungsplan "Fußgängerbereich"', status_enm: 'in Kraft', datum: '25.10.1973', ausfertigung_laden: 'https://geoportal.freiburg.de/files/bplandaten/1-037/BP_1-037_Ausfertigung.pdf', text_laden: 'https://geoportal.freiburg.de/files/bplandaten/1-037/BP_1-037_Text.pdf' } },
          ],
        }),
      );
    }) as unknown as typeof fetch);
    expect(asked).toContain('BBOX=47.99588'); // Breite vor Länge
    expect(fr.map((d) => [d.id, d.part, d.kind])).toEqual([['fr:1-037:plan', 'drawing', 'bplan'], ['fr:1-037:text', 'text', 'bplan'], ['fr:1-001:plan', 'drawing', 'older']]);
    const hro = await planDocumentsAt([12.02045, 54.16768], answer({ features: [{ properties: { nummer: '01.GOLF.145_1', bezeichnung: 'Golfplatz, 1. Änderung', inkrafttretensdatum: '2006-11-29', downloads: 'https://bauleitplaene-mv.de/download/QBP_145.pdf;https://bauleitplaene-mv.de/download/01_GOLF_145_1AE-begr-355371.pdf' } }, { properties: { nummer: '01.GOLF.145_2', bezeichnung: 'nur Begründung', inkrafttretensdatum: '2012-12-12', downloads: 'https://bauleitplaene-mv.de/download/01_GOLF_145_2AE-begr-831673.pdf' } }] }));
    expect(hro.map((d) => [d.id, d.name, d.date])).toEqual([['hro:01.GOLF.145_1:0', '01.GOLF.145_1 Golfplatz, 1. Änderung', '29.11.2006']]);
  });

  it('NRW: nur Bebauungspläne in Kraft mit direktem PDF bei der Gemeinde', async () => {
    const base = { 'planTypeName.code': 1000, 'processStepGeneral.code': 4000, kommune: 'Köln', gkz: '05315000' };
    let asked = '';
    const fake = (async (url: string) => {
      if (!url.includes('ogc-api.nrw.de')) return new Response('<html>ohne Verweise</html>');
      asked = url;
      return new Response(
        JSON.stringify({
          features: [
            { properties: { ...base, nr: '67452.14.000.00', officialTitle: 'Groß St. Martin', validFrom: '2005-07-20', officialDocument: 'https://geoportal.stadt-koeln.de/pdf/bplan-public/67452.14.000.00.pdf' } },
            { properties: { ...base, kommune: 'Nottuln', gkz: '05558036', nr: '12', officialTitle: 'Seite des Dienstleisters', validFrom: '2001-01-01', officialDocument: 'https://www.o-sp.de/nottuln/plan?pid=74181' } },
            { properties: { ...base, 'processStepGeneral.code': 2000, nr: '9', officialTitle: 'Im Verfahren', officialDocument: 'https://geoportal.stadt-koeln.de/pdf/bplan-public/9.pdf' } },
            { properties: { ...base, 'planTypeName.code': 2000, nr: 'F1', officialTitle: 'Flächennutzungsplan', officialDocument: 'https://geoportal.stadt-koeln.de/pdf/f1.pdf' } },
          ],
        }),
      );
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([6.9603, 50.9375], fake);
    expect(asked).toContain('ogc-api.nrw.de');
    expect(asked).toContain('planTypeName.code=1000&processStepGeneral.code=4000');
    expect(docs.map((d) => [d.id, d.name, d.date, d.attribution])).toEqual([['nw:05315000:67452.14.000.00', 'Köln – 67452.14.000.00 Groß St. Martin', '20.07.2005', 'Köln, Bauleitplanung NRW']]);
  });

  it('Seiten mit Verweisen: Zeichnung vor Text, ohne Begründung, Entwürfe und Datenformate', () => {
    const html = `<a class='download' href='/download/bochum/184084'>Begründung</a> <a href='/download/bochum/184083'>Bebauungsplan Nr. 576 bIa</a>
      <a href="/download/bochum/314089">Textliche  <b>Festsetzungen</b></a> <a href='/download/bochum/385798'>Plan im Xplan-Format</a> <a href='/download/bochum/9'>Planentwurf</a>
      <a href='https://example.org/download/bochum/1'>fremd</a> <a href='/download/bochum/184083'>doppelt</a> <a href='/bochum/plan?pid=1'>Seite</a>`;
    const keep = (u: URL) => u.hostname === 'www.o-sp.de' && /^\/download\/[\w-]+\/\d+$/.test(u.pathname);
    expect(pageLinks(html, 'https://www.o-sp.de/bochum/plan?pid=33624', keep)).toEqual([
      { url: 'https://www.o-sp.de/download/bochum/184083', label: 'Bebauungsplan Nr. 576 bIa', part: 'drawing' },
      { url: 'https://www.o-sp.de/download/bochum/314089', label: 'Textliche Festsetzungen', part: 'text' },
    ]);
  });

  it('NRW: Seite des Dienstleisters wird gelesen; Essen und Aachen ohne „.pdf“ am Ende gelten', async () => {
    const base = { 'planTypeName.code': 1000, 'processStepGeneral.code': 4000 };
    const fake = (async (url: string) => {
      if (url.includes('ogc-api.nrw.de'))
        return new Response(
          JSON.stringify({
            features: [
              { properties: { ...base, kommune: 'Stadt Bochum', gkz: '05911000', nr: '_33624', officialTitle: '576 bI', validFrom: '1990-11-14', officialDocument: 'https://www.o-sp.de/bochum/plan?pid=33624' } },
              { properties: { ...base, kommune: 'Alsdorf', gkz: '05334004', nr: '205', officialTitle: 'Wasserturm', validFrom: '1997-12-19', officialDocument: 'https://geoportal.staedteregion-aachen.de/BPlan?bplan=bp_al_205_00' } },
              { properties: { ...base, kommune: 'Fremd', gkz: '05000000', nr: '1', officialTitle: 'Seite woanders', officialDocument: 'https://example.org/plan?pid=1' } },
            ],
          }),
        );
      expect(url).toBe('https://www.o-sp.de/bochum/plan?pid=33624');
      return new Response("<a href='/download/bochum/184083'>Bebauungsplan Nr. 576bI</a><a href='/download/bochum/184084'>Begründung</a>");
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([7.216, 51.482], fake);
    expect(docs.map((d) => [d.id, d.name, d.url])).toEqual([
      ['nw:05334004:205', 'Alsdorf – 205 Wasserturm', 'https://geoportal.staedteregion-aachen.de/BPlan?bplan=bp_al_205_00'],
      ['nw:05911000:_33624:0', 'Stadt Bochum – 33624 576 bI – Bebauungsplan Nr. 576bI', 'https://www.o-sp.de/download/bochum/184083'],
    ]);
    expect(allowedPlanUrl('https://www.o-sp.de/download/bochum/184083')).toBe(true);
    expect(allowedPlanUrl('https://www.o-sp.de/bochum/plan?pid=33624')).toBe(false);
    expect(allowedPlanUrl('https://wapps.essen.de/BauleitplanungExt/BauverfahrensplaeneDownload?ordnr=04/85&dateiname=Jahr_1985_B0485.pdf&ApiKey=x')).toBe(true);
    expect(allowedPlanUrl('https://wapps.essen.de/Anderes?dateiname=a.pdf')).toBe(false);
  });

  it('Dresden: Bebauungs- und Vorhabenpläne aus zwei Ebenen, Planblätter und Satzungstext – ohne Begründung und Amtsblatt', async () => {
    const asked: string[] = [];
    const link = (id: number, file: string) => `<a href='https://stadtplan.dresden.de/getimage/image.ashx?id=${id}&amp;k=1D4DC23B9763097B2F5D7D81A9E55F7D' target='_blank'>${file} </a>`;
    const fake = (async (url: string) => {
      asked.push(url);
      if (url.includes('TypeNames=cls:L354'))
        return new Response(
          `<wfs:FeatureCollection><wfs:member><cls:L354 gml:id="b"><cls:schluessel>3052</cls:schluessel><cls:verf_art>Bebauungsplan</cls:verf_art><cls:name1>Altstadt II Nr. 33</cls:name1><cls:plan_stand>Öffentliche Auslegung</cls:plan_stand><cls:ab_dat>2026-01-05T00:00:00</cls:ab_dat></cls:L354></wfs:member>
           <wfs:member><cls:L354 gml:id="a"><cls:schluessel>3038</cls:schluessel><cls:verf_art>Bebauungsplan</cls:verf_art><cls:name1>Dresden-Seidnitz/Tolkewitz</cls:name1><cls:name2>Kipsdorfer Straße</cls:name2><cls:plan_stand>In Kraft getreten</cls:plan_stand><cls:ab_dat>2025-07-03T00:00:00</cls:ab_dat></cls:L354></wfs:member></wfs:FeatureCollection>`,
        );
      if (url.includes('TypeNames=cls:L575')) return new Response(`<wfs:FeatureCollection><wfs:member><cls:L575 gml:id="c"><cls:schluessel>501</cls:schluessel><cls:verf_art>VE-Plan</cls:verf_art><cls:name1>Dresden-Altstadt I</cls:name1><cls:name2>World-Trade-Center</cls:name2><cls:plan_stand>In Kraft getreten</cls:plan_stand><cls:ab_dat>1993-01-08T00:00:00</cls:ab_dat></cls:L575></wfs:member></wfs:FeatureCollection>`);
      if (url.includes('id=3038&')) return new Response(`Downloads: ${link(1, '3038_0_Amtsbl.pdf')}${link(2, '3038_0_Begr.pdf')}${link(3, '3038_0_Bl1.pdf')}${link(4, '3038_0_Bl02.pdf')}${link(5, '3038_0_Bl2_Schnitte.pdf')}${link(6, '3038_0_Bl3.jpg')}`);
      if (url.includes('id=501&')) return new Response(`Downloads: ${link(7, '501_0.pdf')}${link(8, '501_0_Amtsbl.pdf')}${link(9, '501_0_Satzungstext.pdf')}${link(10, '501_0_zus_Erkl.pdf')}`);
      return new Response('Downloads: Es stehen keine Downloads zur Verfügung.');
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([13.8, 51.03], fake);
    expect(asked[0]).toContain('EPSG::25833');
    // nur Pläne in Kraft werden nachgeschlagen; jede Ebene mit ihrer Kennung im Themenstadtplan
    expect(asked.filter((u) => u.includes('detail_planen')).map((u) => /id=([\w.]+)&.*CARDOMAP_L_ID=(L\d+)/.exec(u)!.slice(1).join(' '))).toEqual(['3038 L1535', '501 L1544']);
    expect(docs.map((d) => [d.id, d.name, d.part, d.date])).toEqual([
      ['dd:3038:1', 'Dresden-Seidnitz/Tolkewitz – Kipsdorfer Straße (3038) – Blatt 1', 'drawing', '03.07.2025'],
      ['dd:3038:2', 'Dresden-Seidnitz/Tolkewitz – Kipsdorfer Straße (3038) – Blatt 2', 'drawing', '03.07.2025'],
      ['dd:3038:2-5', 'Dresden-Seidnitz/Tolkewitz – Kipsdorfer Straße (3038) – Blatt 2 Schnitte', 'drawing', '03.07.2025'],
      ['dd:501:plan', 'Dresden-Altstadt I – World-Trade-Center (VE-Plan 501) – Plan', 'drawing', '08.01.1993'],
      ['dd:501:text', 'Dresden-Altstadt I – World-Trade-Center (VE-Plan 501) – Satzungstext', 'text', '08.01.1993'],
    ]);
    expect(docs[0].url).toBe('https://stadtplan.dresden.de/getimage/image.ashx?id=3&k=1D4DC23B9763097B2F5D7D81A9E55F7D');
    expect(allowedPlanUrl(docs[0].url)).toBe(true);
    expect(allowedPlanUrl('https://stadtplan.dresden.de/getimage/image.ashx?id=1&k=zz')).toBe(false);
    expect(allowedPlanUrl('https://stadtplan.dresden.de/content.aspx?id=1&k=76048A177DDD10460BF8BAD260E72DCF')).toBe(false);
  });

  it('Dresden: Schlüssel mit Leerzeichen („357 B“) wird nachgeschlagen', async () => {
    const asked: string[] = [];
    const fake = (async (url: string) => {
      asked.push(url);
      if (url.includes('TypeNames=cls:L354')) return new Response(`<wfs:FeatureCollection><wfs:member><cls:L354 gml:id="a"><cls:schluessel>357 B</cls:schluessel><cls:verf_art>Bebauungsplan</cls:verf_art><cls:name1>Dresden-Neustadt Nr. 39</cls:name1><cls:plan_stand>In Kraft getreten</cls:plan_stand><cls:ab_dat>2020-06-11T00:00:00</cls:ab_dat></cls:L354></wfs:member><wfs:member><cls:L354 gml:id="x"><cls:schluessel>1&amp;k=2</cls:schluessel><cls:plan_stand>In Kraft getreten</cls:plan_stand></cls:L354></wfs:member></wfs:FeatureCollection>`);
      if (url.includes('TypeNames=cls:L575')) return new Response('<wfs:FeatureCollection />');
      if (url.includes('id=357%20B&')) return new Response(`<a href='https://stadtplan.dresden.de/getimage/image.ashx?id=2072493&amp;k=D5373CBA14F079FCE634EC72142B822B'>357B_0_Bl1.pdf </a>`);
      return new Response('');
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([13.7336, 51.063], fake);
    expect(docs.map((d) => [d.id, d.name, d.date])).toEqual([['dd:357 B:1', 'Dresden-Neustadt Nr. 39 (357 B) – Blatt 1', '11.06.2020']]);
    expect(asked.filter((u) => u.includes('detail_planen'))).toHaveLength(1);
  });

  it('Bayern: Kartenabfrage des Landes nennt die Planzeichnung direkt; eingestreutes HTML und doppelte Einträge stören nicht', async () => {
    const block = (id: string, more: string) => `--------------------------------------------\nplanname = Guggenberger See\nnummer = 2208\nstadt = Neutraubling\nplanid = ${id}\ninkrafttre = 1984-01-25\n${more}\n`;
    const asked: string[] = [];
    const fake = (async (url: string) => {
      asked.push(url);
      return new Response(`Results for FeatureType 'bp_plan_rechtskraft':\n${block('09375_2208', 'rechtssta = 4000\nscanurl = https://geoportal.landkreis-regensburg.de/dokumente/bplan/BPlan-2208.pdf\ntexturl = https://geoportal.landkreis-regensburg.de/dokumente/bplan/BPlan-2208.pdf')}${block('09375_2208', 'rechtssta = 4000\nscanurl = https://geoportal.landkreis-regensburg.de/dokumente/bplan/BPlan-2208.pdf')}<table><tr><td>fremd</td></tr></table>\n${block('09375_9', 'rechtssta = 2000\nscanurl = https://x.de/a.pdf')}${block('09375_7', 'rechtssta = 4000\nscanurl = http://x.de/a.pdf\ntexturl = https://10.0.0.1/t.pdf')}${block('09375_8', 'rechtssta = 4000\nscanurl = https://gemeinde.example.org/a.pdf\ntexturl = https://www.neutraubling.de/t.pdf')}`);
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([12.2216, 48.9787], fake);
    // nur der Kartendienst wird gefragt – das DiPlanPortal bleibt Rückfall
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('SRS=EPSG:3857');
    expect(docs.map((d) => [d.id, d.name, d.part, d.date, d.url])).toEqual([
      ['by:09375_2208:plan', 'Neutraubling – Guggenberger See (Nr. 2208) – Planteil', 'drawing', '25.01.1984', 'https://geoportal.landkreis-regensburg.de/dokumente/bplan/BPlan-2208.pdf'],
      ['by:09375_8:text', 'Neutraubling – Guggenberger See (Nr. 2208) – Text', 'text', '25.01.1984', 'https://www.neutraubling.de/t.pdf'],
    ]);
  });

  it('Sachsen-Anhalt: Verweise aus dem Textfeld, nur Pläne in Kraft und am Punkt', async () => {
    const sq = (x: number, y: number) => ({ type: 'Polygon', coordinates: [[[x, y], [x + 0.01, y], [x + 0.01, y + 0.01], [x, y + 0.01], [x, y]]] });
    const f = (nummer: string, rechtsstand: string, geometry: unknown) => ({ geometry, properties: { nummer, rechtsstand, name: `Hafenstr_150020000000_${nummer}`, hatGenerAttribut: '["portalname"="Hafenstraße / Sophienhafen"]["x"="y"]', inkrafttretensDatum: '2002-03-20', externeReferenz: `[https://st.xplanboxcloud.dataport.de/d/${nummer}_B.pdf | Begruendung][https://st.xplanboxcloud.dataport.de/d/${nummer}.pdf | Rechtsplan]`, texte: `[ | Externe Referenz: https://xplan2.geodatenportal.sachsen-anhalt.de/d/${nummer}_TF.pdf]` } });
    const fake = (async (url: string) => {
      expect(url).toContain('typeNames=xplan:BP_Plan');
      return new Response(JSON.stringify({ features: [f('Halle_BP_102', '4000', sq(11.95, 51.48)), f('Halle_BP_7', '2100', sq(11.95, 51.48)), f('Halle_BP_9', '4000', sq(12.5, 51.48))] }));
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([11.9547, 51.4839], fake);
    expect(docs.map((d) => [d.id, d.name, d.part, d.date, d.url])).toEqual([
      ['st:Halle_BP_102:plan', 'Hafenstraße / Sophienhafen (Halle BP 102) – Planteil', 'drawing', '20.03.2002', 'https://st.xplanboxcloud.dataport.de/d/Halle_BP_102.pdf'],
      ['st:Halle_BP_102:text', 'Hafenstraße / Sophienhafen (Halle BP 102) – Text', 'text', '20.03.2002', 'https://xplan2.geodatenportal.sachsen-anhalt.de/d/Halle_BP_102_TF.pdf'],
    ]);
  });

  it('Heilbronn (komm.one): Verweis als Objekt oder Liste, Begründung bleibt weg; Wiesbaden über die Planseite', async () => {
    const geometry = { type: 'Polygon', coordinates: [[[9.21, 49.13], [9.23, 49.13], [9.23, 49.15], [9.21, 49.15], [9.21, 49.13]]] };
    const ref = (typ: string, file: string) => ({ XP_SpezExterneReferenz: { referenzURL: `https://geodienste.komm.one/store/${file}`, typ, referenzName: 'Bebauungsplan mit Textteil' } });
    const hn = (async (url: string) => {
      expect(url).toContain('org.789.');
      return new Response(JSON.stringify({ features: [{ geometry, properties: { nummer: '07A/10', name: 'Wollhausplatz', rechtsstand: '4500', inkrafttretensDatum: '1973-04-19', externeReferenz: ref('9998', 'a.pdf') } }, { geometry, properties: { nummer: '01A/29', name: 'Altstadt', rechtsstand: '4000', externeReferenz: [ref('1010', 'b.pdf'), ref('1030', 'p.pdf'), ref('1030', 'x.zip')] } }, { geometry, properties: { nummer: '3', name: 'Entwurf', rechtsstand: '2000', externeReferenz: ref('1030', 'e.pdf') } }] }));
    }) as unknown as typeof fetch;
    expect((await planDocumentsAt([9.2195, 49.1392], hn)).map((d) => [d.id, d.date, d.url])).toEqual([
      ['hn:07A/10:0', '19.04.1973', 'https://geodienste.komm.one/store/a.pdf'],
      ['hn:01A/29:0', undefined, 'https://geodienste.komm.one/store/p.pdf'],
    ].sort((a, b) => (a[1] ? 0 : 1) - (b[1] ? 0 : 1)));
    const wi = (async (url: string) => {
      if (url.includes('geodata.o-sp.de/service/wiesbaden.cgi')) return new Response(JSON.stringify({ features: [{ properties: { name: '2020 / 01 Platter Straße', url: 'https://www.o-sp.de/wiesbaden/plan?pid=35714', rechtskraft_datum: '2020-09-08', aufhebung_datum: '' } }] }));
      if (url === 'https://www.o-sp.de/wiesbaden/plan?pid=35714') return new Response(`<a href='/download/wiesbaden/194608'><img src='/vorschau.jpg'></a><a class='download' title='Download Bebauungsplan' href='/download/wiesbaden/564453'>Bebauungsplan</a><a class='download' href='/download/wiesbaden/564455'>Begründung zum Bebauungsplan</a>`, { headers: { 'content-type': 'text/html' } });
      return new Response('{"features":[]}');
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([8.234, 50.0847], wi);
    expect(docs.map((d) => [d.id, d.source, d.url])).toEqual([['wi:35714:0', 'Bebauungspläne Wiesbaden', 'https://www.o-sp.de/download/wiesbaden/564453']]);
  });

  it('hängt ein Nachbardienst, kommen die Unterlagen des anderen nach kurzer Frist', async () => {
    const doc = (id: string): PlanDocument => ({ id, kind: 'bplan', source: 'S', attribution: 'A', license: 'L', url: `https://a.example.de/${id}.pdf` });
    const quick: PlanProvider = { id: 'q', bounds: [0, 0, 20, 60], hosts: ['a.example.de'], documentsAt: async () => [doc('q1')] };
    const hanging: PlanProvider = { id: 'h', bounds: [0, 0, 20, 60], hosts: ['a.example.de'], documentsAt: () => new Promise((r) => setTimeout(() => r([doc('h1')]), 8000)) };
    const later: PlanProvider = { id: 'l', bounds: [0, 0, 20, 60], hosts: ['a.example.de'], tier: 1, documentsAt: async () => [doc('l1')] };
    const t = Date.now();
    const docs = await planDocumentsAt([10, 50], fetch, 12_000, [hanging, quick, later]);
    expect(docs.map((d) => d.id)).toEqual(['q1']); // der hängende Dienst fehlt, die höhere Stufe wird nicht gefragt
    expect(Date.now() - t).toBeLessThan(5000);
    // ohne Unterlagen der ersten Stufe kommt die nächste
    const empty: PlanProvider = { ...quick, id: 'e', documentsAt: async () => [] };
    expect((await planDocumentsAt([10, 50], fetch, 12_000, [empty, later])).map((d) => d.id)).toEqual(['l1']);
  }, 10_000);

  it('Hessen: die Lage wird nachgerechnet; der Nutzungshinweis des Landkreises steht in der Lizenzzeile', async () => {
    const square = (x: number, y: number) => ({ type: 'MultiPolygon', coordinates: [[[[x, y], [x + 0.01, y], [x + 0.01, y + 0.01], [x, y + 0.01], [x, y]]]] });
    const f = (id: string, NAME: string, geometry: unknown, more: Record<string, string> = {}) => ({ id, geometry, properties: { TYP: 'Bebauungsplan', NAME, GEMEINDE: 'Hanau', RECHTSKR: '1988-10-19', PLAN_GES: `https://www.hanau.de/${id}.pdf`, ...more } });
    const fake = (async (url: string) => {
      expect(url).toContain('org.59.');
      return new Response(JSON.stringify({ features: [f('PLANUNG_64', '73 - Innenstadt', square(8.91, 50.13), { PLANTEXT: 'https://www.hanau.de/t64.pdf' }), f('PLANUNG_9', 'Woanders', square(8.95, 50.15)), f('PLANUNG_7', 'Vorbehalt', square(8.91, 50.13), { NUTZUNGSR: 'nur für nicht kommerzielle Zwecke', PLANTEXT: 'https://www.hanau.de/bas_kein_Hyperlink_vorhanden.pdf' }), f('PLANUNG_5', 'Satzung', square(8.91, 50.13), { TYP: 'Weitere Satzung' })] }));
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([8.917, 50.133], fake);
    expect(docs.map((d) => [d.id, d.part, d.date])).toEqual([['he:59:PLANUNG_64:plan', 'drawing', '19.10.1988'], ['he:59:PLANUNG_64:text', 'text', '19.10.1988'], ['he:59:PLANUNG_7:plan', 'drawing', '19.10.1988']]);
    expect(docs[0].license).toContain('Namensnennung');
    expect(docs[2].license).toContain('nicht kommerziell');
  });

  it('Stuttgart: jüngste Pläne zuerst, stadtweite Satzungen nach hinten', async () => {
    const row = (BPLAN_ID: string, NAME: string, JAHR: string, more: Record<string, string> = {}) => ({ properties: { BPLAN_ID, NAME, JAHR, AUSFERTIGUNG_URL: `https://geodienste.komm.one/store/attachments/buckets/org/152/${BPLAN_ID}/raw/ausfertigung.pdf`, ...more } });
    const fake = (async (url: string) => {
      expect(decodeURIComponent(url)).toContain('POINT(9.1722 48.774)');
      return new Response(JSON.stringify({ features: [row('1964_048', 'Sophienstraße 40', '1964'), row('2023_002', 'Kfz-Stellplatzsatzung', '2023'), row('2001_011', 'Rotebühlplatz', '2001', { TEXT_URL: 'https://geodienste.komm.one/store/x/raw/text.pdf' }), row('böse/id', 'x', '2020')] }));
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([9.1722, 48.774], fake);
    expect(docs.map((d) => [d.id, d.kind])).toEqual([['s:2001_011:plan', 'bplan'], ['s:2001_011:text', 'bplan'], ['s:1964_048:plan', 'bplan'], ['s:2023_002:plan', 'older']]);
    expect(docs[0].license).toContain('Vorbehalt');
  });

  it('Leipzig und Braunschweig: nur der Dateiname kommt aus dem Dienst, der Ordner steht fest', async () => {
    const leipzig = (async () => new Response(JSON.stringify({ features: [{ attributes: { objectid: 1108, bplan_nr: '392', bez_bplan: 'Wilhelm-Leuschner-Platz', link_pdf: 'BP_392.pdf', veroeff: 'BP_392_Begruendung.pdf' } }, { attributes: { objectid: 2, bplan_nr: '45.6', bez_bplan: 'x', link_pdf: '../../etc/BP.pdf' } }, { attributes: { objectid: 3, bplan_nr: '7', bez_bplan: 'ohne', link_pdf: null } }] }))) as unknown as typeof fetch;
    expect((await planDocumentsAt([12.3761, 51.3347], leipzig)).map((d) => [d.id, d.url])).toEqual([['l:392:1108', 'https://geodaten.leipzig.de/public/projekte/bebauungsplaene/pdf/BP_392.pdf']]);
    const bs = (async () => new Response(JSON.stringify({ features: [{ attributes: { BPLAN_NAME: 'IN220', DOKUMENT9: '_10/in220_a_10_2.pdf', DOKUMENT10: '_21/in220_VE_2.pdf', DOKUMENT12: '_DV/DV-IN220.pdf' } }, { attributes: { BPLAN_NAME: 'ME68', DOKUMENT9: '../x.pdf' } }] }))) as unknown as typeof fetch;
    expect((await planDocumentsAt([10.527, 52.264], bs)).map((d) => [d.id, d.url])).toEqual([
      ['bs:IN220:plan', 'https://geoportal.braunschweig.de/GIS_Docs/BPlankataster/_10/in220_a_10_2.pdf'],
      ['bs:IN220:ve', 'https://geoportal.braunschweig.de/GIS_Docs/BPlankataster/_21/in220_VE_2.pdf'],
    ]);
  });

  it('Regensburg: Dateiliste und Ordner aus dem Skript der Kartenantwort', async () => {
    const page = (folder: string) => `<h1>Bebauungsplan</h1><script>let plaene = "231 - Begründung.pdf;231 - Legende.pdf;231 - Plan (mit Unterschrift).pdf;231 - Satzung.pdf;231 - Verfahrensvermerke.pdf;231 - Notiz.txt"
      let filePath = "${folder}" +  "231/Dokumente/Rechtskraft/";</script><table><tr><th>Nummer:</th>\n<td>231</td></tr><tr><th>Planname:</th><td colspan="3">Burgweinting Nordwest I</td></tr><tr><th>Inkraftgetreten am:</th>\n<td colspan="3">07.01.2003</td></tr></table>`;
    const fake = (folder: string) => (async () => new Response(page(folder))) as unknown as typeof fetch;
    const docs = await planDocumentsAt([12.1354, 48.992], fake('https://mapservice.regensburg.de/daten/bebauungsplaene/'));
    expect(docs.map((d) => [d.id, d.part, d.date, d.url])).toEqual([
      ['r:231:plan', 'drawing', '07.01.2003', 'https://mapservice.regensburg.de/daten/bebauungsplaene/231/Dokumente/Rechtskraft/231%20-%20Plan%20(mit%20Unterschrift).pdf'],
      ['r:231:text', 'text', '07.01.2003', 'https://mapservice.regensburg.de/daten/bebauungsplaene/231/Dokumente/Rechtskraft/231%20-%20Satzung.pdf'],
    ]);
    expect(await planDocumentsAt([12.1354, 48.992], fake('https://example.org/'))).toEqual([]);
  });

  it('Bremen: Planzeichnung aus dem Dienst, sonst das feste Muster des Bauleitplan-Portals', async () => {
    const ref = (typ: string, url: string) => `<xplan:externeReferenz><xplan:XP_SpezExterneReferenz><xplan:referenzURL>${url}</xplan:referenzURL><xplan:typ>${typ}</xplan:typ></xplan:XP_SpezExterneReferenz></xplan:externeReferenz>`;
    const fake = (async (url: string) => {
      if (!url.includes('/wfs52?')) return new Response('<wfs:FeatureCollection/>');
      expect(url).toContain('BBOX=53.0790');
      return new Response(
        `<xplan:BP_Plan gml:id="XPLAN_BP_PLAN_a1"><xplan:name>Bebauungsplan 588</xplan:name><xplan:rechtsstand>4000</xplan:rechtsstand><xplan:inkrafttretensDatum>1966-02-04</xplan:inkrafttretensDatum>${ref('1010', 'https://hb.xplanboxcloud.dataport.de/d/21/begr_00588.pdf')}${ref('1030', 'https://hb.xplanboxcloud.dataport.de/d/21/bp_00588.pdf')}</xplan:BP_Plan>
         <xplan:BP_Plan gml:id="XPLAN_BP_PLAN_b2"><xplan:name>Bebauungsplan 2325</xplan:name><xplan:rechtsstand>4000</xplan:rechtsstand><xplan:inkrafttretensDatum>2007-07-20</xplan:inkrafttretensDatum>${ref('9999', 'https://www.bauleitplan.bremen.de/bplan.php?BP_NR=2325')}</xplan:BP_Plan>
         <xplan:BP_Plan gml:id="XPLAN_BP_PLAN_c3"><xplan:name>Bebauungsplan 9000</xplan:name><xplan:rechtsstand>2400</xplan:rechtsstand>${ref('1030', 'https://hb.xplanboxcloud.dataport.de/d/1/bp_09000.pdf')}</xplan:BP_Plan>`,
      );
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([8.8141, 53.0791], fake);
    expect(docs.map((d) => [d.id, d.date, d.url])).toEqual([
      ['hb:XPLAN_BP_PLAN_b2', '20.07.2007', 'https://www.bauleitplan.bremen.de/bplan/bp_02325.pdf'],
      ['hb:XPLAN_BP_PLAN_a1', '04.02.1966', 'https://hb.xplanboxcloud.dataport.de/d/21/bp_00588.pdf'],
    ]);
  });

  it('Saarland: Kartenabfrage als Text in Latin-1, Adressen auf https gehoben', async () => {
    const text = `GetFeatureInfo results:\n\nLayer 'Umringe_Merzig'\n  Feature 1154: \n    gid = '1154'\n    typ = 'BPlan'\n    name = 'Gewerbegebiet Süd'\n    nummer = '10042113_081_0_'\n    stadt = 'Kreisstadt Merzig'\n    rechtsst = '4000'\n    dat_ink = '2016-03-09'\n    plan_pdf = 'http://geoportal.saarland.de/bplan/Merzig/p.pdf'\n    textte_pdf = 'http://geoportal.saarland.de/bplan/Merzig/t.pdf'\n    begrue_pdf = ''\n  Feature 7: \n    gid = '7'\n    typ = 'FNP'\n    name = 'Flächennutzungsplan'\n    plan_pdf = 'http://geoportal.saarland.de/fnp.pdf'\n`;
    const fake = (async (url: string) => {
      expect(url).toContain('SRS=EPSG:25832');
      return new Response(Buffer.from(text, 'latin1'));
    }) as unknown as typeof fetch;
    const docs = await planDocumentsAt([6.64, 49.445], fake);
    expect(docs.map((d) => [d.id, d.name, d.part, d.date, d.url])).toEqual([
      ['sl:10042113_081_0_:plan', 'Kreisstadt Merzig – Gewerbegebiet Süd – Planteil', 'drawing', '09.03.2016', 'https://geoportal.saarland.de/bplan/Merzig/p.pdf'],
      ['sl:10042113_081_0_:text', 'Kreisstadt Merzig – Gewerbegebiet Süd – Text', 'text', '09.03.2016', 'https://geoportal.saarland.de/bplan/Merzig/t.pdf'],
    ]);
    // manche Gemeinden antworten in UTF-8
    const utf8 = (async () => new Response(Buffer.from(text, 'utf8'))) as unknown as typeof fetch;
    expect((await planDocumentsAt([6.64, 49.445], utf8))[0]!.name).toBe('Kreisstadt Merzig – Gewerbegebiet Süd – Planteil');
  });

  it('Steckbrief am Klickpunkt: Unterlagen je Plan, Verfahrensstand aus dem Namen gelöst', () => {
    const doc = (id: string, plan: string, more: Partial<PlanDocument> = {}): PlanDocument => ({ id, name: `${plan} – Blatt ${id}`, plan, kind: 'bplan', source: 'S', attribution: 'A', license: 'L', url: 'https://x/y.pdf', ...more });
    const briefs = planBriefs([doc('1', 'Seidnitz (3038)', { date: '03.07.2025', part: 'drawing' }), doc('2', 'Seidnitz (3038)'), doc('3', 'Neustadt Nr. 47 (3093, im Verfahren: Öffentliche Auslegung)')]);
    expect(briefs.map((b) => [b.name, b.draft, b.stage, b.date, b.documents.map((d) => d.id)])).toEqual([
      ['Seidnitz (3038)', false, undefined, '03.07.2025', ['1', '2']],
      ['Neustadt Nr. 47 (3093)', true, 'Öffentliche Auslegung', undefined, ['3']],
    ]);
    expect(JSON.stringify(briefs)).not.toContain('https://');
  });

  it('Steckbrief am Klickpunkt: nur Flächen der eingeblendeten Ebene, Unterlagen nur zum selben Plan, Entwürfe ohne Unterlagen', () => {
    const area = (label: string, status: 'in-force' | 'in-progress', details: { key: string; value: string }[] = []) => ({ layerId: 'dd-bplan', layerName: 'Bebauungspläne Dresden', group: 'planning' as const, label, details, status });
    const docs = planBriefs([
      { id: 'dd:3038:1', name: 'x – Blatt 1', plan: 'Dresden-Seidnitz/Tolkewitz – Kipsdorfer Straße (3038)', date: '03.07.2025', kind: 'bplan', source: 'Themenstadtplan Dresden', attribution: 'A', license: 'L', url: 'https://x/1.pdf' },
      { id: 'dd:606:1', name: 'y – Blatt 1', plan: 'Straßburger Platz (VB-Plan 606)', kind: 'bplan', source: 'S', attribution: 'A', license: 'L', url: 'https://x/2.pdf' },
    ]);
    const briefs = areaBriefs([area('Dresden-Seidnitz/Tolkewitz – Kipsdorfer Straße (3038)', 'in-force'), area('Dresden-Altstadt II Nr. 33 – Nicolaistraße (3052)', 'in-progress', [{ key: 'Stand', value: 'Öffentliche Auslegung' }]), area('Kipsdorfer Straße (3038)', 'in-force')], docs);
    expect(briefs.map((b) => [b.name, b.draft, b.stage, b.date, b.source, b.documents.map((d) => d.id)])).toEqual([
      ['Dresden-Seidnitz/Tolkewitz – Kipsdorfer Straße (3038)', false, undefined, '03.07.2025', 'Themenstadtplan Dresden', ['dd:3038:1']],
      ['Dresden-Altstadt II Nr. 33 – Nicolaistraße (3052)', true, 'Öffentliche Auslegung', undefined, 'Bebauungspläne Dresden', []],
    ]);
    expect(samePlanName('Testplan Neustadt Nr. 1', 'Dresden-Neustadt Nr. 47 (3093)')).toBe(false);
  });

  it('Laden folgt nur Umleitungen auf erlaubte Rechner', async () => {
    const pdf = Buffer.from('%PDF-1.4 x');
    const hops: string[] = [];
    const to = (target: string) =>
      (async (url: string) => {
        hops.push(url);
        return url.endsWith('/a.pdf') ? new Response(null, { status: 307, headers: { location: target } }) : new Response(pdf);
      }) as unknown as typeof fetch;
    expect((await downloadPlan('https://www.berlin.de/a.pdf', to('/ba/b.pdf'))).toString()).toBe('%PDF-1.4 x');
    expect(hops).toEqual(['https://www.berlin.de/a.pdf', 'https://www.berlin.de/ba/b.pdf']);
    await expect(downloadPlan('https://www.berlin.de/a.pdf', to('https://example.org/b.pdf'))).rejects.toThrow('not allowed');
    await expect(downloadPlan('https://www.berlin.de/a.pdf', to('https://www.berlin.de/a.pdf'))).rejects.toThrow('too many redirects');
    await expect(downloadPlan('https://www.berlin.de/c.pdf', (async () => new Response('<html>')) as unknown as typeof fetch)).rejects.toThrow('not a PDF');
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

  it('XPlanung-Festsetzungen: Leserecht, Ergebnis des Dienstes, Ausfall als leere Antwort', async () => {
    await request(app).get(`/api/bplan/${projectId}/xplan`).expect(401);
    const fake = { service: { id: 'st', name: 'XPlanung Sachsen-Anhalt' }, plans: ['Plan A'], features: [{ kind: 'boundary' as const, plan: 'Plan A', geometry: { type: 'LineString' as const, coordinates: [[11.96, 51.53], [11.97, 51.53]] } }] };
    let asked: [number, number] | null = null;
    setBplanXplanOverride(async (at) => ((asked = at), fake));
    const ok = await request(app).get(`/api/bplan/${projectId}/xplan`).set(auth).expect(200);
    expect(ok.body).toEqual(fake);
    expect(asked).not.toBeNull();
    setBplanXplanOverride(async () => {
      throw new Error('down');
    });
    const down = await request(app).get(`/api/bplan/${projectId}/xplan`).set(auth).expect(200);
    expect(down.body).toEqual({ service: null, plans: [], features: [], unavailable: true });
    setBplanXplanOverride(undefined);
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
    // benannte Unterlage: Dateiname aus dem Namen, ohne Pfadzeichen
    setBplanPlanSourceOverride({ documents: async () => [{ ...doc, id: 'diplan:a1:1', name: 'Bebauungsplan Nr. 684 - Sendlinger Str./Rosental – Planteil', plan: 'Bebauungsplan Nr. 684', part: 'drawing' as const }], download: async () => pdf });
    const named = await request(app).post(`/api/bplan/${projectId}/fetch-plan`).set(auth).send({ id: 'diplan:a1:1' }).expect(200);
    expect(named.body.file.name).toBe('Bebauungsplan Nr. 684 - Sendlinger Str. Rosental – Planteil.pdf');
    expect(named.body.document).toMatchObject({ id: 'diplan:a1:1', plan: 'Bebauungsplan Nr. 684', part: 'drawing' });
  });
});

describe('Steckbrief am Klickpunkt (Route)', () => {
  afterEach(() => setBplanPlanSourceOverride(undefined));

  it('antwortet auch ohne gewähltes Flurstück: Bezugspunkt ist dann die Mitte des Geländes', async () => {
    const row = ctx.db.prepare('SELECT context_bounds, property FROM projects WHERE id = ?').get(projectId) as { context_bounds: string; property: string | null };
    const b = JSON.parse(row.context_bounds) as number[];
    const at = [(b[0]! + b[2]!) / 2, (b[1]! + b[3]!) / 2];
    ctx.db.prepare('UPDATE projects SET property = NULL WHERE id = ?').run(projectId);
    try {
      const doc = { id: 'l:118.2:994', name: '118.2 Tangentenviereck-Ost', plan: '118.2 Tangentenviereck-Ost', part: 'drawing' as const, kind: 'bplan' as const, source: 'Bebauungspläne Leipzig', attribution: 'Stadt Leipzig', license: 'x', url: 'https://geodaten.leipzig.de/p/BP_118_2.pdf' };
      setBplanPlanSourceOverride({ documents: async () => [doc], download: async () => Buffer.alloc(0) });
      const res = await request(app).get(`/api/bplan/${projectId}/plans-at`).query({ lon: at[0], lat: at[1], layers: 'l-bplan' }).set(auth).expect(200);
      expect(res.body.plans).toHaveLength(1);
      expect(res.body.plans[0]).toMatchObject({ name: '118.2 Tangentenviereck-Ost', documents: [{ id: 'l:118.2:994' }] });
      // weit weg vom Projekt: abgelehnt
      await request(app).get(`/api/bplan/${projectId}/plans-at`).query({ lon: at[0]! + 0.2, lat: at[1], layers: 'l-bplan' }).set(auth).expect(400);
    } finally {
      ctx.db.prepare('UPDATE projects SET property = ? WHERE id = ?').run(row.property, projectId);
    }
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

  it('Höhenspanne und Hausform: gespeichert; der untere Wert braucht das Höchstmaß', async () => {
    const z2 = { ...zone, heightM: 14, heightMinM: 13.5, houseTypes: 'single-double' };
    const ok = await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [z2], files: [] }).expect(200);
    expect(ok.body.record.zones[0]).toMatchObject({ heightM: 14, heightMinM: 13.5, houseTypes: 'single-double' });
    await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [{ ...zone, heightM: 12, heightMinM: 13 }], files: [] }).expect(400);
    await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [{ ...zone, heightMinM: 13 }], files: [] }).expect(400);
    await request(app).put(`/api/bplan/${projectId}`).set(auth).send({ zones: [{ ...zone, houseTypes: 'villa' }], files: [] }).expect(400);
  });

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
