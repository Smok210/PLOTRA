/**
 * Bebauungsplan-Steckbrief (Dok. 75 §3, Stufe 1), Datenvertrag lib/site/bplanTypes.ts:
 *
 *   GET /api/bplan/:projectId   → { record: BplanRecord | null }           (Leserecht)
 *   PUT /api/bplan/:projectId   ← BplanRecord → { record }                 (Schreibrecht)
 *
 * Die Festsetzungen werden von Hand erfasst und je Baugebiet bestätigt. Planunterlagen kommen über den vorhandenen Upload
 * (POST /api/file-upload/upload) und werden hier nur mit ihrer Kennung vermerkt; die Adressen löst der Server beim Lesen auf.
 * Eine Unterlage, die aus dem Steckbrief entfernt wird, bleibt als Datei des Projekts erhalten.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { fromJson, PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import { nowIso } from '../lib/ids.js';
import { requireProject } from '../lib/permissions.js';
import {
  BPLAN_BUILDING_MODES,
  BPLAN_HEIGHT_REFS,
  BPLAN_LAND_USES,
  BPLAN_LIMITS,
  BPLAN_ROOFS,
  BPLAN_STOREY_KINDS,
  type BplanFile,
  type BplanRecord,
} from '../lib/site/bplanTypes.js';

const text = (max: number) => z.string().trim().max(max);
const ratio = (max: number) => z.number().finite().min(0).max(max);
const metres = z.number().finite().min(0).max(400);

const zoneSchema = z
  .object({
    id: z.string().regex(/^[\w-]{1,40}$/),
    name: text(BPLAN_LIMITS.name).min(1),
    origin: z.enum(['manual', 'read', 'xplan']).default('manual'),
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
    heightRef: z.enum(BPLAN_HEIGHT_REFS).optional(),
    buildingMode: z.enum(BPLAN_BUILDING_MODES).optional(),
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
    files: z.array(z.object({ fileId: z.string().regex(/^[\w-]{1,64}$/), name: text(200).min(1) }).passthrough()).max(BPLAN_LIMITS.files),
  })
  .strip();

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

  r.get('/bplan/:projectId', (req, res) => {
    const projectId = req.params.projectId as string;
    requireProject(ctx, authOf(req).user.id, projectId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ record: load(projectId) });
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
    });
    ctx.db
      .prepare('INSERT INTO site_bplan (project_id, data, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by')
      .run(projectId, JSON.stringify(rec), nowIso(), user.id);
    res.json({ record: load(projectId) });
  });

  return r;
}
