import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS, fromJson, toJson } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { isMapLayer, layerCatalog, layersAt, PLANS, timeZoneAt } from '../lib/catalog.js';
import { CONTRACTS } from '../lib/defaults.js';
import { HttpError } from '../lib/errors.js';
import { nowIso, objectId, randomToken, sha256 } from '../lib/ids.js';
import { placeholderPng } from '../lib/png.js';
import { renderPdfPages } from '../lib/pdfPages.js';
import { looksLikeProgram, pdfTableRows } from '../lib/pdfTable.js';
import { programPdfEstimate } from './program.js';
import { layerLegends } from '../lib/layerLegends.js';
import { fetchLayerImage, writeLayerFile } from '../lib/layerImages.js';
import { nextStackIndex, preloadProjectLayers, preloadState, projectLayerStatuses, renderStaticLayer, repairLayerImages } from '../lib/layerPreload.js';
import { requireProject } from '../lib/permissions.js';
import { pdfPlanInfo } from '../lib/planInfo.js';
import { MAX_BBOX_DEG, providerFor, searchParcels, type Bbox } from '../lib/parcels.js';
import { setBavarianCacheDir } from '../lib/parcelsRaster.js';
import { parse } from '../lib/validate.js';
import { createContactRequest } from '../lib/contactRequests.js';
import { AUDIENCE_PLANS } from '../lib/adminSystem.js';

/** Demo-Anfrage (Seite /book-demo) */
const demoRequest = z.object({
  company: z.string().max(200).optional(),
  phone: z.string().max(60).optional(),
  message: z.string().trim().min(3).max(2000),
  preferred: z.string().max(200).optional(),
});

const P = PERMISSIONS;
const num = (v: unknown) => (v === undefined || v === '' ? undefined : Number(v));

export function miscRouter(ctx: Ctx): Router {
  const r = Router();
  const auth = requireAuth(ctx);

  /* ---------------- contracts / notifications ---------------- */

  r.get('/contract/terms-of-use', (_req, res) => res.json(CONTRACTS['terms-of-use']));
  r.get('/contract/privacy-policy', (_req, res) => res.json(CONTRACTS['privacy-policy']));

  r.get('/notification', auth, (req, res) => {
    const now = nowIso();
    const plan = authOf(req).user.plan_type;
    const rows = ctx.db
      .prepare(
        `SELECT * FROM notifications WHERE (active_from IS NULL OR active_from <= ?) AND (active_until IS NULL OR active_until > ?)
         ORDER BY created_at DESC`,
      )
      .all(now, now) as { id: string; level: string; message: string; action: string | null; active_from: string | null; active_until: string | null; audience: string | null }[];
    // Zielgruppe nach Tarif (Verwaltung · Mitteilungen)
    const fuerMich = rows.filter((n) => {
      const plaene = AUDIENCE_PLANS[(n.audience ?? 'all') as keyof typeof AUDIENCE_PLANS];
      return !plaene || plaene.includes(plan);
    });
    res.json(
      fuerMich.map((n) => ({ _id: n.id, level: n.level, message: n.message, action: fromJson(n.action, null), activeFrom: n.active_from, activeUntil: n.active_until })),
    );
  });

  r.get('/public/landing-demo', (_req, res) => {
    void res;
    throw new HttpError(404, 'No landing demo project is configured.');
  });

  /* ---------------- mapbox / geodata ---------------- */

  r.get('/mapbox/layer', auth, (req, res) => {
    res.json(layersAt(ctx.cfg, num(req.query.longitude), num(req.query.latitude)).filter((l) => isMapLayer(l.layerId)));
  });

  /**
   * Legenden der Kartenebenen (Nutzer 17.11.2026): ?layerIds=a,b,… → LayerLegend[]. Nur Ebenen aus dem Katalog (die Anfrage nennt
   * Ids, nie eine URL); der Server holt die Legende aus dem Dienst der Ebene und speichert sie zwischen (lib/layerLegends.ts).
   */
  r.get('/mapbox/layer-legend', auth, async (req, res) => {
    const ids = String(req.query.layerIds ?? '')
      .split(',')
      .map((x) => x.trim())
      .filter((x) => /^[a-z0-9-]{1,80}$/i.test(x))
      .slice(0, 60);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.json(await layerLegends(ctx.cfg, ids));
  });

  r.get('/mapbox/time-zone', auth, (req, res) => {
    const lon = num(req.query.longitude);
    const lat = num(req.query.latitude);
    if (lon === undefined || lat === undefined || !Number.isFinite(lon) || !Number.isFinite(lat)) {
      throw new HttpError(400, 'longitude and latitude are required');
    }
    res.json(timeZoneAt(lon, lat));
  });

  r.get('/mapbox/style-preview-image', auth, (req, res) => {
    const w = num(req.query.width) ?? 85;
    const h = num(req.query.height) ?? 85;
    const satellite = /ckou4xl1u|satellite/i.test(String(req.query.styleId ?? ''));
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(placeholderPng(w, h, satellite ? [96, 118, 92] : [226, 228, 230]));
  });

  r.get('/property-search', auth, (_req, res) => res.json([]));
  // cadastral parcels for site selection (open ALKIS/INSPIRE services of the states; Bavaria derived from the open
  // Parzellarkarte, tiles cached next to the files – see lib/parcels.ts, lib/parcelsRaster.ts)
  setBavarianCacheDir(path.join(path.dirname(ctx.cfg.filesDir), 'parcels-by'));
  r.get('/property-search/parcels', auth, async (req, res) => {
    const bbox = String(req.query.bbox ?? '')
      .split(',')
      .map(Number);
    if (bbox.length !== 4 || bbox.some((v) => !Number.isFinite(v)) || bbox[0] >= bbox[2] || bbox[1] >= bbox[3]) {
      throw new HttpError(400, 'bbox must be minLon,minLat,maxLon,maxLat');
    }
    if (bbox[2] - bbox[0] > MAX_BBOX_DEG || bbox[3] - bbox[1] > MAX_BBOX_DEG) throw new HttpError(400, 'bbox is too large – zoom in');
    const provider = typeof req.query.provider === 'string' && req.query.provider ? req.query.provider : undefined;
    if (ctx.cfg.offlineLayers) {
      res.json({ type: 'FeatureCollection', features: [], provider: providerFor(bbox as Bbox, provider)?.id ?? null });
      return;
    }
    try {
      res.json(await searchParcels(bbox as Bbox, { provider }));
    } catch (e) {
      throw new HttpError(502, `Parcels could not be loaded: ${(e as Error).message}`);
    }
  });

  /* ---------------- billing (FREE plan only) ---------------- */

  const notAvailable = (what: string) => () => {
    throw new HttpError(501, `${what} is not available yet (no Stripe integration).`);
  };
  r.get('/billing/plans', auth, (_req, res) => res.json(PLANS));
  r.get('/public/billing/plans', (_req, res) => res.json(PLANS));
  r.get('/billing/stripe-subscriptions', auth, (_req, res) => res.json([]));
  r.get('/billing/coupons', auth, (_req, res) => res.json([]));
  r.get('/billing/payment-history', auth, (_req, res) => res.json([]));
  r.get('/billing/upcoming-invoice', auth, () => {
    throw new HttpError(404, 'No upcoming invoice');
  });
  r.get('/billing/payment-methods', auth, () => {
    throw new HttpError(404, 'No payment methods');
  });
  r.get('/billing/portal', auth, notAvailable('The billing portal'));
  r.post('/billing/checkout', auth, notAvailable('Checkout'));
  r.post('/billing/change-tier', auth, notAvailable('Changing the plan'));
  r.post('/billing/change-tier/preview', auth, notAvailable('Changing the plan'));
  r.delete('/billing/change-tier', auth, notAvailable('Changing the plan'));
  r.post('/billing/request-enterprise', auth, (req, res) => {
    // gespeichert (Verwaltung · Anfragen) und an MAIL_CONTACT gemeldet
    createContactRequest(ctx, authOf(req).user, 'enterprise');
    res.json({ success: true });
  });
  r.post('/contact/demo', auth, (req, res) => {
    res.json({ success: true, ...createContactRequest(ctx, authOf(req).user, 'demo', parse(demoRequest, req.body)) });
  });

  const billingAccount = (req: Request) => {
    const { user } = authOf(req);
    return {
      _id: sha256(`billing:${user.id}`).slice(0, 24),
      ownerId: user.id,
      ownerEmail: user.email,
      planType: user.plan_type,
      licenses: [],
      subscriptions: [],
      stripeCustomerId: null,
    };
  };
  r.get('/billing-account', auth, (req, res) => res.json(billingAccount(req)));
  r.get('/billing-account/fetch-or-create', auth, (req, res) => res.json(billingAccount(req)));
  r.get('/billing-account/own-license', auth, () => {
    throw new HttpError(404, 'No license assigned');
  });
  for (const p of ['assign-license', 'revoke-license', 'cancel-license', 'resume-license', 'confirm-update/:invoiceId', 'abort-update/:invoiceId']) {
    r.patch(`/billing-account/${p}`, auth, notAvailable('License management'));
  }
  r.post('/billing-account/create-update-preview-invoice', auth, notAvailable('License management'));

  /* ---------------- API keys ---------------- */

  r.post('/api-key', auth, (req, res) => {
    const { user } = authOf(req);
    const body = parse(
      z.object({ name: z.string().min(1).max(100), canWrite: z.boolean(), expiresInDays: z.number().int().min(1).max(3650).optional() }),
      req.body,
    );
    const key = `hk_${crypto.randomBytes(24).toString('base64url')}`;
    const id = objectId();
    const scopes = body.canWrite ? ['mcp:read', 'mcp:write'] : ['mcp:read'];
    const expiresAt = body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 86400_000).toISOString() : null;
    const createdAt = nowIso();
    ctx.db
      .prepare('INSERT INTO api_keys (id, user_id, name, prefix, key_hash, scopes, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, user.id, body.name, key.slice(0, 10), sha256(key), toJson(scopes), expiresAt, createdAt);
    res.status(201).json({ apiKeyId: id, name: body.name, scopes, prefix: key.slice(0, 10), key, expiresAt, lastUsedAt: null, createdAt });
  });

  r.get('/api-key', auth, (req, res) => {
    const rows = ctx.db
      .prepare('SELECT * FROM api_keys WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at DESC')
      .all(authOf(req).user.id) as { id: string; name: string; prefix: string; scopes: string; expires_at: string | null; last_used_at: string | null; created_at: string }[];
    res.json(
      rows.map((k) => ({
        apiKeyId: k.id,
        name: k.name,
        prefix: k.prefix,
        scopes: fromJson(k.scopes, []),
        expiresAt: k.expires_at,
        lastUsedAt: k.last_used_at,
        createdAt: k.created_at,
      })),
    );
  });

  r.delete('/api-key/:keyId', auth, (req, res) => {
    const info = ctx.db
      .prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL')
      .run(nowIso(), req.params.keyId, authOf(req).user.id);
    if (info.changes === 0) throw new HttpError(404, 'API key not found');
    res.json({ success: true });
  });

  /* ---------------- file upload + references ---------------- */

  /**
   * PNG, JPEG oder PDF an den Magic Bytes erkennen; 3D-Modelle (Nutzer 01.12.2026): IFC an der STEP-Kopfzeile, OBJ als Text mit
   * Eckpunktzeilen („v x y z“) und Endung .obj
   */
  function sniffUpload(b: Buffer, name = ''): { ext: 'png' | 'jpg' | 'pdf' | 'ifc' | 'obj'; mime: string } | null {
    const head = b.subarray(0, 64).toString('latin1').replace(/^\uFEFF/, '').trimStart();
    if (head.startsWith('ISO-10303-21;')) return { ext: 'ifc', mime: 'application/x-step' };
    if (/\.obj$/i.test(name)) {
      const txt = b.subarray(0, 256 * 1024).toString('latin1');
      // nur Text (keine Steuerzeichen außer Zeilenumbruch/Tab) und mindestens ein Eckpunkt
      if (!/[\x00-\x08\x0e-\x1f]/.test(txt) && /^v\s+-?[\d.]/m.test(txt)) return { ext: 'obj', mime: 'model/obj' };
    }
    if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', mime: 'image/png' };
    if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
    if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return { ext: 'pdf', mime: 'application/pdf' };
    return null;
  }

  // 3D-Modelle (IFC) sind größer als Pläne
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 150 * 1024 * 1024 } });
  /** Upload → {fileId, originalFileName, type, urls[]}: one image URL per PDF page (rendered server-side) or the image itself. */
  r.post('/file-upload/upload', auth, upload.single('file'), async (req, res) => {
    const { user } = authOf(req);
    const projectId = String((req.body as Record<string, unknown>)?.projectId ?? '');
    requireProject(ctx, user.id, projectId, P.UPDATE_PROJECT);
    const file = req.file;
    if (!file) throw new HttpError(400, 'file is required');
    // Typ aus den ersten Bytes, nicht aus der Angabe des Browsers; Dateiname vom Server (keine .html/.svg/.js)
    const kind = sniffUpload(file.buffer, file.originalname);
    if (!kind) throw new HttpError(400, 'Invalid file type. Please upload a PNG, JPEG, or PDF file.');
    const isModel = kind.ext === 'ifc' || kind.ext === 'obj';
    if (!isModel && file.size > 50 * 1024 * 1024) throw new HttpError(413, 'File too large');
    const fileId = objectId();
    // zufälliges Verzeichnis: Dateien sind ohne Anmeldung abrufbar (img-src), also darf der Pfad nicht erratbar sein
    const dir = path.posix.join(projectId, 'uploads', `${fileId}-${randomToken(18)}`);
    const rel = path.posix.join(dir, `original.${kind.ext}`);
    fs.mkdirSync(path.join(ctx.cfg.filesDir, dir), { recursive: true });
    fs.writeFileSync(path.join(ctx.cfg.filesDir, rel), file.buffer);
    const isPdf = kind.mime === 'application/pdf';
    let urls = [`/api/files/${rel}`];
    if (isPdf) {
      let pages: Buffer[];
      try {
        pages = await renderPdfPages(file.buffer);
      } catch {
        fs.rmSync(path.join(ctx.cfg.filesDir, dir), { recursive: true, force: true });
        throw new HttpError(400, 'The PDF could not be read.');
      }
      if (!pages.length) throw new HttpError(400, 'The PDF has no pages.');
      urls = pages.map((png, i) => {
        const pr = path.posix.join(dir, `page-${i + 1}.png`);
        fs.writeFileSync(path.join(ctx.cfg.filesDir, pr), png);
        return `/api/files/${pr}`;
      });
    }
    ctx.db
      .prepare('INSERT INTO files (id, project_id, user_id, original_name, mime_type, size, rel_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(fileId, projectId, user.id, file.originalname, kind.mime, file.size, rel, nowIso());
    // Raumprogramm (Dok. 121 §8.1): Text der PDF als Tabelle, wenn sie danach aussieht (kostenlos); sonst bietet der Browser die KI-Lesung an
    let program: { table: string[][] | null; aiCredits: number | null } | undefined;
    if (isPdf) {
      let table: string[][] | null = null;
      try {
        const rows = await pdfTableRows(file.buffer);
        if (looksLikeProgram(rows)) table = rows;
      } catch {
        table = null;
      }
      program = { table, aiCredits: programPdfEstimate(ctx, urls.length) };
    }
    res.json({ fileId, originalFileName: file.originalname, type: isModel ? 'model' : isPdf ? 'pdf' : 'image', ...(isModel ? { format: kind.ext } : {}), urls, url: urls[0], mimeType: kind.mime, size: file.size, ...(program ? { program } : {}) });
  });

  interface RefRow {
    id: string;
    project_id: string;
    file_id: string;
    original_file_name: string;
    name: string;
    type: string;
    page_number: number;
    coordinates: string | null;
    is_locked: number;
    is_visible: number;
    opacity: number;
    stack_index: number;
    created_at: string;
    updated_at: string;
  }
  const refJson = (row: RefRow) => {
    const f = ctx.db.prepare('SELECT rel_path, mime_type FROM files WHERE id = ?').get(row.file_id) as { rel_path: string; mime_type: string } | undefined;
    const imageUrl = !f ? null : f.mime_type === 'application/pdf' ? `/api/files/${path.posix.dirname(f.rel_path)}/page-${Math.max(1, row.page_number)}.png` : `/api/files/${f.rel_path}`;
    return {
      _id: row.id,
      projectId: row.project_id,
      fileId: row.file_id,
      fileUrl: f ? `/api/files/${f.rel_path}` : null,
      imageUrl,
      originalFileName: row.original_file_name,
      name: row.name,
      type: row.type,
      pageNumber: row.page_number,
      coordinates: fromJson(row.coordinates, null),
      isLocked: row.is_locked === 1,
      isVisible: row.is_visible === 1,
      opacity: row.opacity,
      stackIndex: row.stack_index,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  };
  const loadRef = (req: Request, id: string) => {
    const row = ctx.db.prepare('SELECT * FROM project_references WHERE id = ?').get(id) as RefRow | undefined;
    if (!row) throw new HttpError(404, 'Reference not found');
    requireProject(ctx, authOf(req).user.id, row.project_id, P.UPDATE_PROJECT);
    return row;
  };

  r.post('/reference', auth, (req, res) => {
    const { user } = authOf(req);
    const body = parse(
      z.object({
        projectId: z.string(),
        fileId: z.string(),
        originalFileName: z.string(),
        name: z.string().min(1).max(200),
        type: z.enum(['image', 'pdf']),
        pageNumber: z.number().int().min(1),
      }),
      req.body,
    );
    requireProject(ctx, user.id, body.projectId, P.UPDATE_PROJECT);
    if (!ctx.db.prepare('SELECT 1 FROM files WHERE id = ? AND project_id = ?').get(body.fileId, body.projectId)) {
      throw new HttpError(404, 'File not found');
    }
    const id = objectId();
    const now = nowIso();
    // One stack shared with the map layers: a new reference goes on top.
    const top = ctx.db
      .prepare(
        `SELECT MAX(m) AS m FROM (SELECT COALESCE(MAX(sort_order), -1) AS m FROM project_layers WHERE project_id = ?
           UNION ALL SELECT COALESCE(MAX(stack_index), -1) FROM project_references WHERE project_id = ?)`,
      )
      .get(body.projectId, body.projectId) as { m: number };
    ctx.db
      .prepare(
        `INSERT INTO project_references (id, project_id, file_id, original_file_name, name, type, page_number, stack_index, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, body.projectId, body.fileId, body.originalFileName, body.name, body.type, body.pageNumber, (top.m ?? -1) + 1, now, now);
    // no projectUpdated broadcast: overlays live in the scenario document and sync via evaluation saves
    res.json(refJson(ctx.db.prepare('SELECT * FROM project_references WHERE id = ?').get(id) as RefRow));
  });

  r.patch('/reference/:referenceId', auth, (req, res) => {
    const row = loadRef(req, req.params.referenceId as string);
    const body = parse(
      z.object({
        name: z.string().min(1).max(200).optional(),
        coordinates: z.array(z.array(z.number()).length(2)).length(5, 'coordinates must be a valid quadrilateral (5 coordinate pairs forming a closed polygon)').optional(),
        isLocked: z.boolean().optional(),
        isVisible: z.boolean().optional(),
        opacity: z.number().min(0).max(1).optional(),
        stackIndex: z.number().int().min(0).optional(),
      }),
      req.body,
    );
    ctx.db
      .prepare(
        `UPDATE project_references SET name = ?, coordinates = ?, is_locked = ?, is_visible = ?, opacity = ?, stack_index = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        body.name ?? row.name,
        body.coordinates ? toJson(body.coordinates) : row.coordinates,
        body.isLocked === undefined ? row.is_locked : body.isLocked ? 1 : 0,
        body.isVisible === undefined ? row.is_visible : body.isVisible ? 1 : 0,
        body.opacity ?? row.opacity,
        body.stackIndex ?? row.stack_index,
        nowIso(),
        row.id,
      );
    res.json(refJson(ctx.db.prepare('SELECT * FROM project_references WHERE id = ?').get(row.id) as RefRow));
  });

  /** Planangaben für Einpassen und Einmessen (PDF: Blattgröße, Maßstab aus dem Text, Fangpunkte); je Seite zwischengespeichert */
  r.get('/reference/:referenceId/plan-info', auth, async (req, res) => {
    const row = loadRef(req, req.params.referenceId as string);
    const f = ctx.db.prepare('SELECT rel_path, mime_type FROM files WHERE id = ?').get(row.file_id) as { rel_path: string; mime_type: string } | undefined;
    if (!f || f.mime_type !== 'application/pdf') return res.json({ sheet: null, scale: null, snap: [] });
    const page = Math.max(1, row.page_number);
    const cache = path.join(ctx.cfg.filesDir, path.posix.dirname(f.rel_path), `page-${page}.info2.json`);
    if (fs.existsSync(cache)) return res.type('application/json').send(fs.readFileSync(cache));
    let info;
    try {
      info = await pdfPlanInfo(fs.readFileSync(path.join(ctx.cfg.filesDir, f.rel_path)), page);
    } catch {
      info = null;
    }
    const body = JSON.stringify(info ?? { sheet: null, scale: null, snap: [] });
    try {
      fs.writeFileSync(cache, body);
    } catch {
      // ohne Zwischenspeicher weiter
    }
    res.type('application/json').send(body);
  });

  r.delete('/reference/:referenceId', auth, (req, res) => {
    const row = loadRef(req, req.params.referenceId as string);
    ctx.db.prepare('DELETE FROM project_references WHERE id = ?').run(row.id);
    // "This will permanently delete the uploaded file from the project." → drop the file once nothing references it
    const stillUsed = ctx.db.prepare('SELECT 1 FROM project_references WHERE file_id = ?').get(row.file_id);
    const f = ctx.db.prepare('SELECT rel_path FROM files WHERE id = ?').get(row.file_id) as { rel_path: string } | undefined;
    if (!stillUsed && f) {
      fs.rmSync(path.join(ctx.cfg.filesDir, path.posix.dirname(f.rel_path)), { recursive: true, force: true });
      ctx.db.prepare('DELETE FROM files WHERE id = ?').run(row.file_id);
    }
    res.json({ success: true });
  });

  /* ---------------- project layers (mechanism: raw/map_layers_findings.md) ---------------- */

  interface LayerRow {
    id: string;
    project_id: string;
    layer_id: string;
    mode: string;
    bbox: string | null;
    width: number | null;
    height: number | null;
    is_visible: number;
    opacity: number;
    sort_order: number;
    image_path: string | null;
    imported_at: string | null;
    created_at: string;
    updated_at: string;
  }
  /** Response shape for GET /project-layer/:projectId. */
  const layerJson = (row: LayerRow) => {
    const cat = layerCatalog(ctx.cfg).find((l) => l.layerId === row.layer_id);
    const base = {
      _id: row.id,
      projectId: row.project_id,
      layerId: row.layer_id,
      layerName: cat?.layerName ?? row.layer_id,
      layerDataSource: cat?.layerDataSource ?? '',
      category: cat?.metadata.category ?? 'Other',
      importedAt: row.imported_at ?? row.created_at,
      isVisible: row.is_visible === 1,
      opacity: row.opacity,
      stackIndex: row.sort_order,
      metadata: cat?.metadata,
      // Zeichen der Ebene (Farbe, Text) – der Standort-Plan zeigt sie in seiner Legende
      legendClasses: cat?.legend?.classes?.map((c) => ({ color: c.color, label: c.label })) ?? [],
      // false: Ebene wurde aus dem Katalog genommen (Dienst defekt/entfernt) – die Oberfläche bietet nur noch „Entfernen“ an
      available: !!cat,
    };
    if (row.mode === 'live') return { ...base, type: 'live', serviceUrl: cat?.serviceUrl };
    return {
      ...base,
      bbox: fromJson(row.bbox, null),
      width: row.width,
      height: row.height,
      type: row.mode,
      imageUrl: row.image_path ? `/api/files/${row.image_path}?v=${encodeURIComponent(row.imported_at ?? '')}` : null,
    };
  };
  const layersOf = (projectId: string) =>
    (ctx.db.prepare('SELECT * FROM project_layers WHERE project_id = ? ORDER BY sort_order, created_at').all(projectId) as LayerRow[])
      .filter((r) => isMapLayer(r.layer_id))
      .map(layerJson);
  const loadLayer = (req: Request, id: string, perm: string = P.UPDATE_PROJECT) => {
    const row = ctx.db.prepare('SELECT * FROM project_layers WHERE id = ?').get(id) as LayerRow | undefined;
    if (!row) throw new HttpError(404, 'Layer not found');
    requireProject(ctx, authOf(req).user.id, row.project_id, perm);
    return row;
  };
  const layersChanged = (projectId: string) => ctx.rt.toProject(projectId, 'projectLayersUpdated', projectId);
  const bboxSchema = z.array(z.number()).length(4);
  const staticReq = z.object({ bbox: bboxSchema, width: z.number().int().min(1).max(8192), height: z.number().int().min(1).max(8192) });

  const renderStatic = (layer: ReturnType<typeof layerCatalog>[number], projectId: string, rowId: string, req: z.infer<typeof staticReq>) =>
    renderStaticLayer(ctx, layer, projectId, rowId, req);

  r.post('/project-layer', auth, async (req, res) => {
    const { user } = authOf(req);
    const body = parse(
      z.object({ projectId: z.string().min(1), layerId: z.string().min(1), bbox: bboxSchema.optional(), width: z.number().int().min(1).max(8192).optional(), height: z.number().int().min(1).max(8192).optional() }),
      req.body,
    );
    requireProject(ctx, user.id, body.projectId, P.UPDATE_PROJECT);
    const cat = layerCatalog(ctx.cfg).find((l) => l.layerId === body.layerId);
    if (!cat) throw new HttpError(404, 'Layer not found in catalogue');
    if (!cat.isLive && (!body.bbox || !body.width || !body.height)) throw new HttpError(400, 'bbox, width and height are required for static layers');
    const existing = ctx.db.prepare('SELECT id FROM project_layers WHERE project_id = ? AND layer_id = ?').get(body.projectId, body.layerId) as { id: string } | undefined;
    if (existing) throw new HttpError(409, 'Layer is already part of the project');
    const id = objectId();
    const now = nowIso();
    let rel: string | null = null;
    let warning: string | undefined;
    if (!cat.isLive) ({ rel, warning } = await renderStatic(cat, body.projectId, id, body as z.infer<typeof staticReq>));
    // Stack index: new layers go on top (highest index), shared stack with uploaded references.
    const max = nextStackIndex(ctx, body.projectId) - 1;
    ctx.db
      .prepare(
        `INSERT INTO project_layers (id, project_id, layer_id, mode, bbox, width, height, is_visible, opacity, sort_order, image_path, imported_at, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, body.projectId, body.layerId, cat.isLive ? 'live' : 'static', cat.isLive ? null : toJson(body.bbox), body.width ?? null, body.height ?? null, cat.defaultOpacity ?? 1, max + 1, rel, now, user.id, now, now);
    layersChanged(body.projectId);
    res.json({ layer: layerJson(ctx.db.prepare('SELECT * FROM project_layers WHERE id = ?').get(id) as LayerRow), ...(warning ? { warning } : {}) });
  });

  r.post('/project-layer/reorder', auth, (req, res) => {
    const { user } = authOf(req);
    const body = parse(z.object({ projectId: z.string().min(1), orderedIds: z.array(z.string()) }), req.body);
    requireProject(ctx, user.id, body.projectId, P.UPDATE_PROJECT);
    const upd = ctx.db.prepare('UPDATE project_layers SET sort_order = ?, updated_at = ? WHERE id = ? AND project_id = ?');
    const updRef = ctx.db.prepare('UPDATE project_references SET stack_index = ? WHERE id = ? AND project_id = ?');
    ctx.db.transaction(() =>
      body.orderedIds.forEach((id, i) => {
        upd.run(i, nowIso(), id, body.projectId);
        updRef.run(i, id, body.projectId);
      }),
    )();
    layersChanged(body.projectId);
    res.send('OK');
  });

  /**
   * 256-px thumbnails for every non-live catalogue layer at the project's terrain bbox, cached per project (lib/layerPreload.ts).
   * Startet außerdem das Vorladen aller Ebenen mit Daten im Hintergrund (Dok. 56 §3), sofern der Nutzer es nicht abgeschaltet hat.
   */
  r.get('/project-layer/previews/:projectId', auth, async (req, res) => {
    const projectId = req.params.projectId as string;
    const access = requireProject(ctx, authOf(req).user.id, projectId);
    const out = await projectLayerStatuses(ctx, projectId);
    if (!out) return void res.json([]);
    if (access.permissions.includes(P.UPDATE_PROJECT)) {
      void preloadProjectLayers(ctx, projectId, authOf(req).user.id, () => layersChanged(projectId));
      // alte 4096-px-Bilder beschrifteter Ebenen einmalig maßstabsgerecht ersetzen (Dok. 56 §1)
      void repairLayerImages(ctx, projectId, () => layersChanged(projectId));
    }
    res.json([
      ...out.layers.map((l) => {
        const st = out.status[l.layerId] ?? 'unknown';
        return { layerId: l.layerId, imageUrl: st === 'data' ? `/api/files/${out.dir}/${l.layerId}.png` : null, status: st };
      }),
      // Grundkarte unter den Vorschaubildern der Ebenenliste (gleicher Ausschnitt), kein Katalogeintrag
      ...(out.backdrop ? [{ layerId: '_backdrop', imageUrl: `/api/files/${out.backdrop}`, status: 'backdrop' }] : []),
    ]);
  });

  /** Stand des Vorladens: { running, total, done } (null: kein Lauf) */
  r.get('/project-layer/preload/:projectId', auth, (req, res) => {
    requireProject(ctx, authOf(req).user.id, req.params.projectId as string);
    res.json(preloadState(req.params.projectId as string));
  });

  r.post('/project-layer/:layerId/refresh', auth, async (req, res) => {
    const row = loadLayer(req, req.params.layerId as string);
    const cat = layerCatalog(ctx.cfg).find((l) => l.layerId === row.layer_id);
    if (!cat) throw new HttpError(404, 'Layer not found in catalogue');
    const body = parse(staticReq, req.body);
    const now = nowIso();
    let warning: string | undefined;
    if (row.mode !== 'live') {
      const out = await renderStatic(cat, row.project_id, row.id, body);
      warning = out.warning;
      if (out.rel) {
        if (row.image_path) fs.rmSync(path.join(ctx.cfg.filesDir, row.image_path), { force: true });
        ctx.db.prepare('UPDATE project_layers SET bbox = ?, width = ?, height = ?, image_path = ?, imported_at = ?, updated_at = ? WHERE id = ?').run(toJson(body.bbox), body.width, body.height, out.rel, now, now, row.id);
      }
    } else ctx.db.prepare('UPDATE project_layers SET imported_at = ?, updated_at = ? WHERE id = ?').run(now, now, row.id);
    layersChanged(row.project_id);
    res.json({ layer: layerJson(ctx.db.prepare('SELECT * FROM project_layers WHERE id = ?').get(row.id) as LayerRow), ...(warning ? { warning } : {}) });
  });

  /**
   * Kartenbild einer Projektebene für einen größeren Ausschnitt (Standort-Plan, Ansicht „Schichten“: das ganze
   * 10-Minuten-Gebiet statt nur des 3D-Ausschnitts). bbox in EPSG:3857; höchstens AREA_MAX_M je Kante und nur rund um den
   * gespeicherten Ausschnitt der Ebene. Das Bild wird nicht gespeichert, nur kurz im Speicher gehalten.
   */
  const AREA_MAX_M = 9000;
  const areaCache = new Map<string, { at: number; png: Buffer | null }>();
  r.get('/project-layer/:layerId/area', auth, async (req, res) => {
    const row = loadLayer(req, req.params.layerId as string, P.READ_PROJECT);
    const cat = layerCatalog(ctx.cfg).find((l) => l.layerId === row.layer_id);
    if (!cat || cat.isLive) throw new HttpError(404, 'Layer not found in catalogue');
    const bbox = String(req.query.bbox ?? '').split(',').map(Number);
    const own = fromJson<number[] | null>(row.bbox, null);
    if (bbox.length !== 4 || bbox.some((v) => !Number.isFinite(v)) || bbox[2]! <= bbox[0]! || bbox[3]! <= bbox[1]!) throw new HttpError(400, 'bbox is required.');
    const [x0, y0, x1, y1] = bbox as [number, number, number, number];
    if (x1 - x0 > AREA_MAX_M || y1 - y0 > AREA_MAX_M) throw new HttpError(400, 'The area is too large.');
    // nur rund um das Projekt: der Ausschnitt muss den gespeicherten der Ebene schneiden
    if (!own || own.length !== 4 || x1 < own[0]! || x0 > own[2]! || y1 < own[1]! || y0 > own[3]!) throw new HttpError(400, 'The area lies outside the project.');
    const key = `${row.layer_id}|${bbox.map((v) => Math.round(v / 10)).join(',')}`;
    let hit = areaCache.get(key);
    if (!hit || Date.now() - hit.at > 3600_000) {
      const k = 1280 / Math.max(x1 - x0, y1 - y0);
      const img = await fetchLayerImage(cat, bbox, Math.max(16, Math.round((x1 - x0) * k)), Math.max(16, Math.round((y1 - y0) * k)), ctx.cfg, 20_000);
      hit = { at: Date.now(), png: img && /png/i.test(img.contentType) ? img.buffer : null };
      if (areaCache.size >= 24) areaCache.delete(areaCache.keys().next().value as string);
      areaCache.set(key, hit);
    }
    if (!hit.png) throw new HttpError(404, 'No image for this area.');
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.send(hit.png);
  });

  r.post('/project-layer/:layerId/state', auth, (req, res) => {
    // Sichtbarkeit/Deckkraft gelten für alle Projektmitglieder → nur mit Schreibrecht
    const row = loadLayer(req, req.params.layerId as string, P.UPDATE_PROJECT);
    const body = parse(z.object({ isVisible: z.boolean(), opacity: z.number().min(0).max(1) }), req.body);
    ctx.db.prepare('UPDATE project_layers SET is_visible = ?, opacity = ?, updated_at = ? WHERE id = ?').run(body.isVisible ? 1 : 0, body.opacity, nowIso(), row.id);
    res.send('OK');
  });

  /** GET /project-layer/:id – id is the project id, lists the project's layers. */
  r.get('/project-layer/:id', auth, (req, res) => {
    requireProject(ctx, authOf(req).user.id, req.params.id as string);
    res.json(layersOf(req.params.id as string));
  });

  r.delete('/project-layer/:id', auth, (req, res) => {
    const row = loadLayer(req, req.params.id as string);
    ctx.db.prepare('DELETE FROM project_layers WHERE id = ?').run(row.id);
    if (row.image_path) fs.rmSync(path.join(ctx.cfg.filesDir, row.image_path), { force: true });
    layersChanged(row.project_id);
    res.json({ success: true });
  });

  return r;
}

/** WMS proxy (/proxy/mapbox-layer/:layerId/<path>): forwards to the layer's upstream with a browser UA, transparent tile on failure. */
export function wmsProxy(ctx: Ctx) {
  const transparent = placeholderPng(256, 256, [0, 0, 0], 0);
  return async (req: Request, res: Response) => {
    const id = req.params.layerId as string;
    const upstream = ctx.cfg.wmsUpstream[id];
    if (!upstream) throw new HttpError(404, 'Unknown layer');
    const prefix = `/proxy/mapbox-layer/${id}/`;
    const at = req.originalUrl.indexOf(prefix);
    const rest = at >= 0 ? req.originalUrl.slice(at + prefix.length) : '';
    if (/\.\.|^\/|:\/\//.test(rest)) throw new HttpError(400, 'Invalid path');
    try {
      const r = await fetch(`${upstream}/${rest}`, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130 Safari/537.36' }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`upstream ${r.status}`);
      // nur Bilder durchreichen (gleiche Origin wie die App – kein HTML/SVG/JS vom Fremdserver)
      const type = (r.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      if (!/^image\/(png|jpeg|gif|webp)$/.test(type)) throw new Error(`upstream type ${type}`);
      res.setHeader('Content-Type', type);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(Buffer.from(await r.arrayBuffer()));
    } catch {
      res.setHeader('Content-Type', 'image/png');
      res.send(transparent);
    }
  };
}
