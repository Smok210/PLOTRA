/**
 * Bebauungsplan-Steckbrief (Dok. 75 §3, Stufe 1), Datenvertrag lib/site/bplanTypes.ts:
 *
 *   GET /api/bplan/:projectId   → { record: BplanRecord | null }           (Leserecht)
 *   PUT /api/bplan/:projectId   ← BplanRecord → { record }                 (Schreibrecht)
 *   POST /api/bplan/:projectId/read            ← { fileIds } → { proposal }   (Schreibrecht; Stufe 2)
 *   GET  /api/bplan/:projectId/plan-documents  → { documents }                (Leserecht; Stufe 2)
 *   POST /api/bplan/:projectId/fetch-plan      ← { id } → { file }            (Schreibrecht; Stufe 2)
 *
 * Die Festsetzungen werden von Hand erfasst und je Baugebiet bestätigt. Planunterlagen kommen über den vorhandenen Upload
 * (POST /api/file-upload/upload) und werden hier nur mit ihrer Kennung vermerkt; die Adressen löst der Server beim Lesen auf.
 * Eine Unterlage, die aus dem Steckbrief entfernt wird, bleibt als Datei des Projekts erhalten.
 *
 * Stufe 2: `read` lässt Claude die Unterlagen lesen (lib/site/bplanRead.ts) und gibt Baugebiete als Vorschlag zurück – gespeichert
 * wird erst mit PUT, bestätigt erst vom Nutzer. Dieselben Unterlagen werden nur einmal gelesen (Tabelle bplan_reads).
 * `plan-documents` / `fetch-plan` holen den Plan vom Amt, wo ein Dienst ihn als PDF führt (lib/site/bplanFetch.ts: Hamburg, DiPlanPortal/München);
 * gesendet wird nur die Koordinate des Grundstücks.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { fromJson, PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import { nowIso, objectId, randomToken } from '../lib/ids.js';
import { renderPdfCrop, renderPdfPages } from '../lib/pdfPages.js';
import { createLimiter } from '../lib/rateLimit.js';
import { downloadPlan, planDocumentsAt, type PlanDocument } from '../lib/site/bplanFetch.js';
import { bplanAreasAt } from '../lib/site/planning.js';
import { siteDeps, sitePoint } from '../lib/site/index.js';
import type { PlanningHit } from '../lib/site/types.js';
import { BplanReadError, READ_REVISION, readBplan, type BplanReadResult, type ReadFile } from '../lib/site/bplanRead.js';
import { placeProposal, type PlaceDeps, type PlacementResult } from '../lib/site/bplanPlace.js';
import { detectWindows, type BuildingWindow } from '../lib/site/bplanWindows.js';
import { xplanFeaturesNear, type XplanResult } from '../lib/site/bplanXplan.js';
import { cachedSiteAnalysis } from '../lib/site/index.js';
import { resolvePlot } from '../lib/site/siteMap.js';
import { requireProject } from '../lib/permissions.js';
import {
  BPLAN_BUILDING_MODES,
  BPLAN_HOUSE_TYPES,
  BPLAN_HEIGHT_REFS,
  BPLAN_LAND_USES,
  BPLAN_LIMITS,
  BPLAN_ROOFS,
  BPLAN_STOREY_KINDS,
  type BplanFile,
  type BplanGeoref,
  type BplanRecord,
  type BplanShared,
  type BplanZone,
} from '../lib/site/bplanTypes.js';

const text = (max: number) => z.string().trim().max(max);
const ratio = (max: number) => z.number().finite().min(0).max(max);
const metres = z.number().finite().min(0).max(400);

const georefSchema = z
      .object({
        fileId: z.string().regex(/^[\w-]{1,64}$/),
        page: z.number().int().min(1).max(50),
        scale: z.number().min(100).max(5000),
        origin: z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]),
        ox: z.number().finite(),
        oy: z.number().finite(),
        rot: z.number().min(-10).max(10),
        k: z.number().min(0.9).max(1.1),
        sheet: z.object({ w: z.number().positive().max(20000), h: z.number().positive().max(20000) }).strict(),
        crop: z.object({ x: z.number().min(0).max(20000), y: z.number().min(0).max(20000), w: z.number().positive().max(20000), h: z.number().positive().max(20000) }).strict().optional(),
      })
      .strict();

const zoneSchema = z
  .object({
    id: z.string().regex(/^[\w-]{1,40}$/),
    name: text(BPLAN_LIMITS.name).min(1),
    origin: z.enum(['manual', 'read', 'xplan', 'shared']).default('manual'),
    confirmed: z.boolean().default(false),
    landUse: z.enum(BPLAN_LAND_USES).optional(),
    grz: ratio(1).optional(),
    gr: z.number().finite().min(0).max(1e6).optional(),
    gfz: ratio(20).optional(),
    gf: z.number().finite().min(0).max(1e7).optional(),
    bmz: ratio(60).optional(),
    storeys: z.number().int().min(1).max(80).optional(),
    storeysKind: z.enum(BPLAN_STOREY_KINDS).optional(),
    storeysMin: z.number().int().min(1).max(80).optional(),
    eavesM: metres.optional(),
    ridgeM: metres.optional(),
    heightM: metres.optional(),
    heightMinM: metres.optional(),
    heightRef: z.enum(BPLAN_HEIGHT_REFS).optional(),
    buildingMode: z.enum(BPLAN_BUILDING_MODES).optional(),
    houseTypes: z.enum(BPLAN_HOUSE_TYPES).optional(),
    roof: z.enum(BPLAN_ROOFS).optional(),
    roofPitch: text(20).optional(),
    buildingLines: z.boolean().optional(),
    note: text(BPLAN_LIMITS.note).optional(),
  })
  .strict();

const recordSchema = z
  .object({
    planName: text(200).optional(),
    stage: text(120).optional(),
    date: text(20).optional(),
    baunvo: text(20).optional(),
    zones: z.array(zoneSchema).max(BPLAN_LIMITS.zones),
    activeZoneId: z.string().max(40).optional(),
    consent: z
      .object({
        requestedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        participationDays: z.number().int().min(0).max(31).optional(),
        conditions: text(BPLAN_LIMITS.note).optional(),
      })
      .strict()
      .optional(),
    georef: georefSchema.optional(),
    windows: z
      .array(z.object({ ring: z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(3).max(BPLAN_LIMITS.windowPoints), area: z.number().min(0).max(1e6) }).strict())
      .max(BPLAN_LIMITS.windows)
      .optional(),
    /** Herkunft der Baufenster: 'xplan' = amtliche Geometrie (gilt ohne Planzeichnung), sonst aus der eingepassten Zeichnung */
    windowsOrigin: z.enum(['xplan', 'drawing']).optional(),
    files: z.array(z.object({ fileId: z.string().regex(/^[\w-]{1,64}$/), name: text(200).min(1) }).passthrough()).max(BPLAN_LIMITS.files),
  })
  .strip();

/** Lesevorgänge je Nutzer und Stunde (jeder kostet eine Modellanfrage mit vielen Bildern) */
const READS_PER_HOUR = 12;
/** geholte Pläne je Nutzer und Stunde */
const FETCHES_PER_HOUR = 20;
/** größte Unterlagen-Menge je Lesevorgang (Bytes) */
const READ_MAX_BYTES = 60 * 1024 * 1024;

type Reader = (files: ReadFile[], idOf: (i: number) => string) => Promise<BplanReadResult>;
type PlanSource = { documents(at: [number, number]): Promise<PlanDocument[]>; download(url: string): Promise<Buffer> };
let readerOverride: Reader | undefined;
let planAreasOverride: ((at: [number, number], layerIds: string[]) => Promise<PlanningHit[]>) | undefined;
/** Nur für Tests: Flächen der Planebenen statt Live-Dienste */
export function setBplanPlanAreasOverride(fn: typeof planAreasOverride): void {
  planAreasOverride = fn;
}
let planSourceOverride: PlanSource | undefined;
let placeDepsOverride: PlaceDeps | undefined;
let planKeyOverride: ((projectId: string) => { key: string; label: string } | null) | undefined;
/** Tests: Plan am Grundstück ohne Standortanalyse */
export const setBplanPlanKeyOverride = (f: typeof planKeyOverride): void => void (planKeyOverride = f);
let windowsOverride: ((pdf: Buffer, g: BplanGeoref) => Promise<BuildingWindow[]>) | undefined;
/** Tests: eingespielte Baufenster statt der Erkennung am PDF */
export const setBplanWindowsOverride = (f: typeof windowsOverride): void => void (windowsOverride = f);
/** Tests: eingespielte Flurstücke und Blattkanten statt Netz und PDF */
export const setBplanPlaceDepsOverride = (d: PlaceDeps | undefined): void => void (placeDepsOverride = d);
/** Tests: eingespielter Leser statt der Modellanfrage */
export const setBplanReaderOverride = (r: Reader | undefined): void => void (readerOverride = r);
let xplanOverride: ((at: [number, number]) => Promise<XplanResult>) | undefined;
/** Tests: eingespielte XPlanung-Festsetzungen statt des Netzes */
export const setBplanXplanOverride = (f: typeof xplanOverride): void => void (xplanOverride = f);
/** Tests: eingespielter Plan-Dienst statt des Netzes */
export const setBplanPlanSourceOverride = (s: PlanSource | undefined): void => void (planSourceOverride = s);

/** leere Zeichenketten nicht speichern */
const clean = <T extends Record<string, unknown>>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined)) as T;

export function bplanRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/bplan', requireAuth(ctx));

  /** Adressen der Unterlage aus der Dateitabelle: Seitenbilder eines PDF (page-N.png neben dem Original) bzw. das Bild */
  function resolveFile(projectId: string, f: { fileId: string; name: string }): BplanFile | null {
    const row = ctx.db.prepare('SELECT rel_path, mime_type FROM files WHERE id = ? AND project_id = ?').get(f.fileId, projectId) as { rel_path: string; mime_type: string | null } | undefined;
    if (!row) return null;
    const url = `/api/files/${row.rel_path}`;
    if (row.mime_type !== 'application/pdf') return { fileId: f.fileId, name: f.name, type: 'image', url, urls: [url] };
    const dir = path.posix.dirname(row.rel_path);
    let pages: string[] = [];
    try {
      pages = fs
        .readdirSync(path.join(ctx.cfg.filesDir, dir))
        .filter((n) => /^page-\d+\.png$/.test(n))
        .sort((a, b) => Number(a.slice(5, -4)) - Number(b.slice(5, -4)));
    } catch {
      /* Verzeichnis fehlt: nur das Original anbieten */
    }
    return { fileId: f.fileId, name: f.name, type: 'pdf', url, urls: pages.map((n) => `/api/files/${dir}/${n}`) };
  }

  function load(projectId: string): BplanRecord | null {
    const row = ctx.db.prepare('SELECT data, updated_at FROM site_bplan WHERE project_id = ?').get(projectId) as { data: string; updated_at: string } | undefined;
    if (!row) return null;
    const rec = fromJson<BplanRecord | null>(row.data, null);
    if (!rec) return null;
    return { ...rec, zones: rec.zones ?? [], files: (rec.files ?? []).map((f) => resolveFile(projectId, f)).filter((f): f is BplanFile => !!f), updatedAt: row.updated_at };
  }

  /* ---------------- Teilen bestätigter Werte (Entscheidung 9.1) ---------------- */

  /** Kennung des Plans am Grundstück: Dienst und Bezeichnung laut Standortanalyse; null ohne Plan aus einem Dienst */
  function planKey(projectId: string): { key: string; label: string } | null {
    if (planKeyOverride) return planKeyOverride(projectId);
    const hit = cachedSiteAnalysis(ctx, projectId, null)?.planning?.hits.find((h) => !!h.status && h.share !== 'part');
    const label = hit?.label.trim();
    if (!hit || !label) return null;
    return { key: crypto.createHash('sha256').update(`${hit.layerId}|${label.toLowerCase().replace(/\s+/g, ' ')}`).digest('hex').slice(0, 32), label };
  }
  function sharedFor(projectId: string): BplanShared | null {
    const k = planKey(projectId);
    if (!k) return null;
    const row = ctx.db.prepare('SELECT data, updated_at FROM bplan_shared WHERE plan_key = ?').get(k.key) as { data: string; updated_at: string } | undefined;
    const data = row && fromJson<Omit<BplanShared, 'updatedAt'> | null>(row.data, null);
    return data?.zones?.length ? { ...data, updatedAt: row!.updated_at } : null;
  }
  /** bestätigte Baugebiete für den Plan ablegen: ohne Notiz (kann Projektbezug haben), ohne Kennungen des Projekts */
  function share(projectId: string, rec: BplanRecord, userId: string): void {
    const k = planKey(projectId);
    const zones = rec.zones.filter((z) => z.confirmed);
    if (!k || !zones.length) return;
    const data: Omit<BplanShared, 'updatedAt'> = {
      planName: rec.planName,
      stage: rec.stage,
      date: rec.date,
      baunvo: rec.baunvo,
      zones: zones.map(({ note: _note, ...z }, i): BplanZone => ({ ...z, id: `s${i + 1}`, origin: 'shared', confirmed: false })),
    };
    ctx.db
      .prepare('INSERT INTO bplan_shared (plan_key, plan_label, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT(plan_key) DO UPDATE SET plan_label = excluded.plan_label, data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by')
      .run(k.key, k.label, JSON.stringify(data), nowIso(), userId);
  }

  r.get('/bplan/:projectId', (req, res) => {
    const projectId = req.params.projectId as string;
    requireProject(ctx, authOf(req).user.id, projectId);
    res.setHeader('Cache-Control', 'no-store');
    const record = load(projectId);
    // Angebot nur, solange im Projekt noch keine Baugebiete erfasst sind
    res.json({ record, shared: record?.zones.length ? null : sharedFor(projectId) });
  });

  r.put('/bplan/:projectId', (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const parsed = recordSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, 'Invalid zoning record.', { issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) });
    const body = parsed.data;
    const ids = new Set(body.zones.map((z) => z.id));
    if (ids.size !== body.zones.length) throw new HttpError(400, 'Zone ids must be unique.');
    for (const z of body.zones) {
      if (z.storeysKind === 'range' && z.storeysMin !== undefined && z.storeys !== undefined && z.storeysMin > z.storeys) throw new HttpError(400, 'Minimum storeys exceed the maximum.');
      if (z.heightMinM !== undefined && (z.heightM === undefined || z.heightMinM > z.heightM)) throw new HttpError(400, 'The lowest height needs a building height and must not exceed it.');
    }
    for (const f of body.files) {
      if (!ctx.db.prepare('SELECT 1 FROM files WHERE id = ? AND project_id = ?').get(f.fileId, projectId)) throw new HttpError(400, 'Unknown file.');
    }
    const rec: BplanRecord = clean({
      planName: body.planName,
      stage: body.stage,
      date: body.date,
      baunvo: body.baunvo,
      zones: body.zones.map((z) => clean({ ...z, storeysMin: z.storeysKind === 'range' ? z.storeysMin : undefined })),
      // ohne gültige Wahl gilt das erste Baugebiet
      activeZoneId: body.activeZoneId && ids.has(body.activeZoneId) ? body.activeZoneId : body.zones[0]?.id,
      files: body.files.map((f) => ({ fileId: f.fileId, name: f.name })),
      consent: body.consent && Object.keys(clean(body.consent)).length ? clean(body.consent) : undefined,
      // die Lage gilt nur, solange ihre Unterlage im Steckbrief ist
      georef: body.georef && body.files.some((f) => f.fileId === body.georef?.fileId) ? body.georef : undefined,
      // Baufenster aus der Zeichnung gelten nur mit ihrer Lage; amtliche aus XPlanung (Dok. 121) brauchen keine Zeichnung
      windows: body.windows?.length && (body.windowsOrigin === 'xplan' || (body.georef && body.files.some((f) => f.fileId === body.georef?.fileId))) ? body.windows : undefined,
      windowsOrigin: body.windows?.length && body.windowsOrigin === 'xplan' ? ('xplan' as const) : undefined,
    });
    ctx.db
      .prepare('INSERT INTO site_bplan (project_id, data, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by')
      .run(projectId, JSON.stringify(rec), nowIso(), user.id);
    share(projectId, rec, user.id);
    res.json({ record: load(projectId) });
  });

  /* ---------------- Stufe 2: Plan lesen lassen ---------------- */

  const readsPerHour = createLimiter(READS_PER_HOUR, 60 * 60 * 1000);
  const fetchesPerHour = createLimiter(FETCHES_PER_HOUR, 60 * 60 * 1000);
  const running = new Set<string>();

  r.post('/bplan/:projectId/read', async (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const body = z.object({ fileIds: z.array(z.string().regex(/^[\w-]{1,64}$/)).min(1).max(BPLAN_LIMITS.files) }).safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'fileIds is required.');
    const reader: Reader | null = readerOverride ?? (ctx.cfg.anthropicApiKey ? (files, idOf) => readBplan({ apiKey: ctx.cfg.anthropicApiKey as string, model: ctx.cfg.bplanModel, files, idOf }) : null);
    if (!reader) throw new HttpError(503, 'Reading plans is not set up on this server.');

    const files: ReadFile[] = [];
    let bytes = 0;
    for (const id of [...new Set(body.data.fileIds)]) {
      const row = ctx.db.prepare('SELECT original_name, mime_type, rel_path FROM files WHERE id = ? AND project_id = ?').get(id, projectId) as { original_name: string; mime_type: string | null; rel_path: string } | undefined;
      if (!row) throw new HttpError(400, 'Unknown file.');
      let data: Buffer;
      try {
        data = fs.readFileSync(path.join(ctx.cfg.filesDir, row.rel_path));
      } catch {
        throw new HttpError(400, 'The file is no longer available.');
      }
      bytes += data.length;
      if (bytes > READ_MAX_BYTES) throw new HttpError(413, 'The plan documents are too large to read in one pass.');
      files.push({ name: row.original_name, mime: row.mime_type ?? 'application/pdf', data });
    }

    // dieselben Unterlagen (Inhalt), dasselbe Modell, dieselbe Fassung des Auftrags: Ergebnis aus dem Speicher, ohne Kosten
    const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
    const hash = sha(Buffer.from(files.map((f) => sha(f.data)).sort().join('|')));
    const key = `${READ_REVISION}:${readerOverride ? 'test' : ctx.cfg.bplanModel}:${hash}`;
    // zufällig: zwei Lesungen im selben Augenblick dürfen nie dieselbe Kennung vergeben
    const idOf = () => `r${randomToken(9).replace(/[^\w-]/g, '')}`;
    const cached = fromJson<BplanReadResult | null>((ctx.db.prepare('SELECT data FROM bplan_reads WHERE key = ?').get(key) as { data: string } | undefined)?.data, null);
    /** Blatt einpassen und das Baugebiet am Grundstück vorschlagen; scheitert still (dann wählt der Nutzer) */
    const place = async (proposal: BplanReadResult): Promise<PlacementResult | null> => {
      const plot = resolvePlot(ctx, projectId, typeof req.query.scenario === 'string' && /^[\w-]{1,64}$/.test(req.query.scenario) ? req.query.scenario : null);
      if (!plot || (ctx.cfg.offlineLayers && !placeDepsOverride)) return null;
      try {
        const t0 = Date.now();
        const p = await placeProposal({ proposal, files, fileIds: [...new Set(body.data.fileIds)], plot: plot.plot, origin: plot.origin, deps: placeDepsOverride });
        console.log(`[bplan-place] ${p.trusted ? 'eingepasst' : `ohne Lage (${p.reason})`}${p.quality ? ` kontrast=${p.quality.contrast} kante=${p.quality.onEdge} zweit=${p.quality.runnerUp}` : ''} ${Date.now() - t0} ms`);
        return p;
      } catch (err) {
        console.warn('[bplan-place] fehlgeschlagen', (err as Error).message);
        return null;
      }
    };
    if (cached) {
      // neue Kennungen: der Vorschlag kann mehrfach in denselben Steckbrief übernommen werden
      cached.record.zones = cached.record.zones.map((z) => ({ ...z, id: idOf() }));
      res.json({ proposal: cached, cached: true, placement: await place(cached) });
      return;
    }

    if (running.has(projectId)) throw new HttpError(409, 'The plan is already being read.');
    const limit = readsPerHour.hit(user.id);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      throw new HttpError(429, 'Hourly limit for reading plans reached.', { retryAfter: limit.retryAfterSec });
    }
    running.add(projectId);
    try {
      const proposal = await reader(files, idOf);
      ctx.db.prepare('INSERT OR REPLACE INTO bplan_reads (key, data, created_at) VALUES (?, ?, ?)').run(key, JSON.stringify(proposal), nowIso());
      res.json({ proposal, cached: false, placement: await place(proposal) });
    } catch (err) {
      if (err instanceof BplanReadError) throw new HttpError(err.status, err.message);
      throw err;
    } finally {
      running.delete(projectId);
    }
  });

  /* ---------------- Stufe 2: Plan vom Amt holen ---------------- */

  const planSource = (): PlanSource | null => planSourceOverride ?? (ctx.cfg.offlineLayers ? null : { documents: (at) => planDocumentsAt(at), download: (url) => downloadPlan(url) });
  const scenarioOf = (sc: unknown): string | null => (typeof sc === 'string' && /^[\w-]{1,64}$/.test(sc) ? sc : null);

  /** Bezugspunkt der Abfragen: das Grundstück, ohne gewähltes Flurstück die Mitte des Geländes */
  const pointOf = (projectId: string, scenario: unknown): [number, number] | null => {
    const origin = resolvePlot(ctx, projectId, scenarioOf(scenario))?.origin;
    if (origin) return [origin[0], origin[1]];
    const row = ctx.db.prepare('SELECT context_bounds, property FROM projects WHERE id = ?').get(projectId) as { context_bounds: string; property: string | null } | undefined;
    return row ? sitePoint(row) : null;
  };

  // Zeichnerische Festsetzungen aus XPlanung (Dok. 121 §3.1) im Umkreis des Grundstücks; leer, wo kein Dienst sie führt
  r.get('/bplan/:projectId/xplan', async (req, res) => {
    const projectId = req.params.projectId as string;
    requireProject(ctx, authOf(req).user.id, projectId);
    const at = pointOf(projectId, req.query.scenario);
    res.setHeader('Cache-Control', 'no-store');
    if (!at || (ctx.cfg.offlineLayers && !xplanOverride)) return void res.json({ service: null, plans: [], features: [] });
    try {
      res.json(await (xplanOverride ?? ((p: [number, number]) => xplanFeaturesNear(p, { radiusM: 300 })))(at));
    } catch {
      res.json({ service: null, plans: [], features: [], unavailable: true });
    }
  });

  r.get('/bplan/:projectId/plan-documents', async (req, res) => {
    const projectId = req.params.projectId as string;
    requireProject(ctx, authOf(req).user.id, projectId);
    const src = planSource();
    const at = pointOf(projectId, req.query.scenario);
    res.setHeader('Cache-Control', 'no-store');
    if (!src || !at) return void res.json({ documents: [] });
    try {
      // die Adresse bleibt auf dem Server: der Browser nennt beim Holen nur die Kennung
      res.json({ documents: (await src.documents(at)).map(({ url: _url, ...d }) => d) });
    } catch {
      res.json({ documents: [], unavailable: true });
    }
  });

  // Steckbrief am Klickpunkt der 3D-Ansicht (Dok. 75 §21/§22): nur Pläne, die eine eingeblendete Planebene an dieser Stelle als
  // Fläche zeigt. Der Browser nennt die sichtbaren Ebenen; ohne Treffer in einer davon bleibt die Antwort leer. Unterlagen
  // der Abrufdienste kommen dazu, wenn sie zu einem dieser Pläne gehören. Nur im Umkreis des Projekts (5 km).
  r.get('/bplan/:projectId/plans-at', async (req, res) => {
    const projectId = req.params.projectId as string;
    requireProject(ctx, authOf(req).user.id, projectId);
    const q = z.object({ lon: z.coerce.number().min(5).max(16), lat: z.coerce.number().min(47).max(56), layers: z.string().regex(/^[\w-]{1,48}(,[\w-]{1,48}){0,7}$/) }).safeParse(req.query);
    if (!q.success) throw new HttpError(400, 'lon, lat and layers are required.');
    const src = planSource();
    // Bezugspunkt: das Grundstück, ohne gewähltes Flurstück die Mitte des Geländes – die Planebene ist auch dann anklickbar
    const near = pointOf(projectId, req.query.scenario);
    res.setHeader('Cache-Control', 'no-store');
    if (!src || !near) return void res.json({ plans: [] });
    const at: [number, number] = [q.data.lon, q.data.lat];
    const km = Math.hypot((at[0] - near[0]) * 111.32 * Math.cos((at[1] * Math.PI) / 180), (at[1] - near[1]) * 110.57);
    if (km > 5) throw new HttpError(400, 'The point lies too far from the project.');
    const areas = await (planAreasOverride ?? ((p, ids) => bplanAreasAt(siteDeps(), ctx.cfg, p, ids)))(at, q.data.layers.split(','));
    const docs = await src.documents(at).catch(() => [] as PlanDocument[]);
    res.json({ plans: clickBriefs(areas, planBriefs(docs)) });
  });

  r.post('/bplan/:projectId/fetch-plan', async (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const body = z.object({ id: z.string().min(1).max(200) }).safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'id is required.');
    const src = planSource();
    const at = pointOf(projectId, req.query.scenario);
    if (!src || !at) throw new HttpError(404, 'No plan document is available for this plot.');
    const limit = fetchesPerHour.hit(user.id);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      throw new HttpError(429, 'Hourly limit for fetching plans reached.', { retryAfter: limit.retryAfterSec });
    }
    let doc: PlanDocument | undefined;
    let data: Buffer;
    let pages: Buffer[];
    try {
      doc = (await src.documents(at)).find((d) => d.id === body.data.id);
      if (!doc) throw new HttpError(404, 'No plan document is available for this plot.');
      data = await src.download(doc.url);
      pages = await renderPdfPages(data);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, 'The plan could not be fetched from the authority.');
    }
    if (!pages.length) throw new HttpError(502, 'The plan could not be fetched from the authority.');
    // Ablage wie beim Upload (routes/misc.ts): zufälliges Verzeichnis, Original + ein Bild je Seite
    const fileId = objectId();
    const dir = path.posix.join(projectId, 'uploads', `${fileId}-${randomToken(18)}`);
    const rel = path.posix.join(dir, 'original.pdf');
    fs.mkdirSync(path.join(ctx.cfg.filesDir, dir), { recursive: true });
    fs.writeFileSync(path.join(ctx.cfg.filesDir, rel), data);
    pages.forEach((png, i) => fs.writeFileSync(path.join(ctx.cfg.filesDir, dir, `page-${i + 1}.png`), png));
    // Dateiname aus dem Namen der Unterlage, ohne Zeichen, die in Pfaden oder Kopfzeilen stören
    const name = `${(doc.name ?? doc.id).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Plan'}.pdf`;
    ctx.db.prepare('INSERT INTO files (id, project_id, user_id, original_name, mime_type, size, rel_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(fileId, projectId, user.id, name, 'application/pdf', data.length, rel, nowIso());
    res.json({ file: resolveFile(projectId, { fileId, name }), document: { id: doc.id, name: doc.name, plan: doc.plan, part: doc.part, date: doc.date, source: doc.source, attribution: doc.attribution, license: doc.license } });
  });

  /* ---------------- Stufe 4: Baufenster aus der Planzeichnung ---------------- */

  /* ---------------- Teilblatt einer Collage als Plangrundlage ---------------- */

  /**
   * Nur der passende Ausschnitt (georef.crop) als eigenes Bild: bei Collagen aus mehreren Scans liegen die anderen Teilblätter
   * versetzt und gehören nicht unter den Entwurf. Ergebnis ist eine Bilddatei des Projekts wie ein Upload.
   */
  r.post('/bplan/:projectId/panel', async (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const body = z.object({ georef: georefSchema }).safeParse(req.body);
    if (!body.success || !body.data.georef.crop) throw new HttpError(400, 'georef with crop is required.');
    const g = body.data.georef as BplanGeoref;
    const row = ctx.db.prepare('SELECT original_name, mime_type, rel_path FROM files WHERE id = ? AND project_id = ?').get(g.fileId, projectId) as { original_name: string; mime_type: string | null; rel_path: string } | undefined;
    if (!row) throw new HttpError(400, 'Unknown file.');
    if (row.mime_type !== 'application/pdf') throw new HttpError(422, 'Only PDF plans can be cut.');
    let png: Buffer | null;
    try {
      png = await renderPdfCrop(fs.readFileSync(path.join(ctx.cfg.filesDir, row.rel_path)), g.page, g.crop!);
    } catch {
      png = null;
    }
    if (!png) throw new HttpError(422, 'The plan drawing could not be cut.');
    const fileId = objectId();
    const dir = path.posix.join(projectId, 'uploads', `${fileId}-${randomToken(18)}`);
    const rel = path.posix.join(dir, 'original.png');
    fs.mkdirSync(path.join(ctx.cfg.filesDir, dir), { recursive: true });
    fs.writeFileSync(path.join(ctx.cfg.filesDir, rel), png);
    const name = `${row.original_name.replace(/\.pdf$/i, '').slice(0, 110)} (Ausschnitt).png`;
    ctx.db.prepare('INSERT INTO files (id, project_id, user_id, original_name, mime_type, size, rel_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(fileId, projectId, user.id, name, 'image/png', png.length, rel, nowIso());
    res.json({ fileId, name });
  });

  r.post('/bplan/:projectId/windows', async (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const body = z.object({ georef: georefSchema }).safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'georef is required.');
    const g = body.data.georef as BplanGeoref;
    const row = ctx.db.prepare('SELECT mime_type, rel_path FROM files WHERE id = ? AND project_id = ?').get(g.fileId, projectId) as { mime_type: string | null; rel_path: string } | undefined;
    if (!row) throw new HttpError(400, 'Unknown file.');
    if (row.mime_type !== 'application/pdf') throw new HttpError(422, 'Building windows can only be found in PDF plans.');
    const limit = fetchesPerHour.hit(user.id);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      throw new HttpError(429, 'Hourly limit reached.', { retryAfter: limit.retryAfterSec });
    }
    let pdf: Buffer;
    try {
      pdf = fs.readFileSync(path.join(ctx.cfg.filesDir, row.rel_path));
    } catch {
      throw new HttpError(400, 'The file is no longer available.');
    }
    try {
      const t0 = Date.now();
      const windows = await (windowsOverride ?? detectWindows)(pdf, g);
      console.log(`[bplan-windows] ${windows.length} Fenster ${Date.now() - t0} ms`);
      res.json({ windows: windows.slice(0, BPLAN_LIMITS.windows).map((w) => ({ ring: w.ring.slice(0, BPLAN_LIMITS.windowPoints), area: w.area })) });
    } catch {
      throw new HttpError(422, 'The plan drawing could not be analysed.');
    }
  });

  return r;
}

export interface PlanBrief {
  name: string;
  date?: string;
  kind: PlanDocument['kind'];
  /** Plan im Verfahren (Entwurf), noch nicht in Kraft */
  draft: boolean;
  /** Verfahrensstand im Wortlaut, wenn der Dienst ihn nennt */
  stage?: string;
  source: string;
  attribution: string;
  license: string;
  documents: { id: string; name: string; part?: PlanDocument['part'] }[];
}

const plainName = (v: string): string => v.toLowerCase().replace(/[^a-z0-9äöüß]+/g, '');
const planNumbers = (v: string): string[] => [...v.toLowerCase().matchAll(/\d+(?:[.,]\d+)?(?:\s?[a-z]\b)?/g)].map((m) => m[0].replace(/\s/g, '').replace(',', '.'));
/** Bezeichnen zwei Namen denselben Plan? Gemeinsame Nummer (mindestens drei Zeichen) oder ein Name enthält den anderen. */
export function samePlanName(a: string, b: string): boolean {
  const pa = plainName(a);
  const pb = plainName(b);
  if (pa.length >= 4 && pb.length >= 4 && (pa.includes(pb) || pb.includes(pa))) return true;
  const nb = new Set(planNumbers(b).filter((n) => n.length >= 3));
  return planNumbers(a).some((n) => nb.has(n));
}

/** Je Fläche der Planebene ein Steckbrief; Unterlagen nur, wenn ein Abrufdienst denselben Plan führt */
export function areaBriefs(areas: PlanningHit[], withDocs: PlanBrief[]): PlanBrief[] {
  const out: PlanBrief[] = [];
  for (const a of areas) {
    if (out.some((b) => samePlanName(b.name, a.label))) continue;
    const detail = (k: RegExp) => a.details.find((d) => k.test(d.key))?.value;
    const docs = withDocs.find((b) => samePlanName(b.name, a.label));
    const draft = a.status ? a.status === 'in-progress' : /verfahren|aufstellung|entwurf|auslegung/i.test(`${a.sublayer ?? ''} ${detail(/stand|status/i) ?? ''}`);
    const stage = detail(/^stand$/i);
    out.push({ name: a.label, date: docs?.date ?? detail(/in kraft seit|rechtskr|festsetz|datum/i)?.match(/\d{2}\.\d{2}\.\d{4}/)?.[0], kind: docs?.kind ?? 'bplan', draft, ...(draft && stage && !/^im verfahren$/i.test(stage) ? { stage } : {}), source: docs?.source ?? a.layerName, attribution: docs?.attribution ?? '', license: docs?.license ?? '', documents: draft ? [] : (docs?.documents ?? []) });
  }
  return out;
}

/**
 * Steckbriefe am Klickpunkt. Führt ein Abrufdienst hier Pläne mit Unterlagen, sind sie maßgeblich (verlässliche Namen); die
 * Flächen der Kartenebene ergänzen nur Pläne im Verfahren. Ohne Abrufdienst zählen allein die Flächen der Ebene.
 */
export function clickBriefs(areas: PlanningHit[], withDocs: PlanBrief[]): PlanBrief[] {
  if (!withDocs.length) return areaBriefs(areas, []);
  const extra = areaBriefs(areas, withDocs).filter((b) => b.draft && !withDocs.some((d) => samePlanName(d.name, b.name)));
  return [...withDocs, ...extra];
}

/** Unterlagen je Plan zusammenfassen (Reihenfolge der Dienste bleibt: Pläne in Kraft zuerst, jüngste vorn) */
export function planBriefs(docs: PlanDocument[]): PlanBrief[] {
  const out = new Map<string, PlanBrief>();
  for (const d of docs) {
    const full = d.plan ?? d.name ?? d.id;
    // „… (3093, im Verfahren: Öffentliche Auslegung)“ → Name mit Nummer, der Stand eigens
    const stage = /,\s*im Verfahren:\s*([^)]*)\)/i.exec(full)?.[1]?.trim();
    const name = full.replace(/,\s*im Verfahren:[^)]*\)/i, ')');
    let brief = out.get(name);
    if (!brief) {
      brief = { name, date: d.date, kind: d.kind, draft: /im Verfahren/i.test(full), ...(stage ? { stage } : {}), source: d.source, attribution: d.attribution, license: d.license, documents: [] };
      out.set(name, brief);
    }
    brief.documents.push({ id: d.id, name: d.name ?? d.id, part: d.part });
  }
  return [...out.values()];
}
