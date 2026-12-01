/**
 * Stilbibliothek der Fassadengestaltung (Dok. 76 §16): gespeicherte Gestaltungen je Nutzer, je Projekt (alle Mitglieder) oder je
 * Büro (gleicher Firmenname und gleiche geschäftliche E-Mail-Domain, wie beim Lernen – lib/learning.ts officeOf), dazu
 * „Stil aus Referenzfoto“: Claude schlägt aus einem Fassadenfoto eine Gestaltung vor.
 */
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS, fromJson, toJson } from '../db.js';
import { authOf, requireAuth, type UserRow } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import { storedDesignSchema } from '../lib/facadeDesign.js';
import { FacadePhotoError, photoMediaType, readFacadePhoto, type FacadePhotoMedia, type FacadePhotoResult } from '../lib/facadePhoto.js';
import { nowIso, objectId } from '../lib/ids.js';
import { officeOf } from '../lib/learning.js';
import { requireProject } from '../lib/permissions.js';
import { createLimiter } from '../lib/rateLimit.js';
import { objectIdSchema, parse } from '../lib/validate.js';

const SCOPES = ['user', 'project', 'office'] as const;
type Scope = (typeof SCOPES)[number];
/** Stile je Bereich (Nutzer, Projekt, Büro) */
export const FACADE_STYLE_LIMIT = 40;
/** Referenzfoto: höchstens so viele Bytes (nach dem Dekodieren) */
export const FACADE_PHOTO_MAX_BYTES = 8_000_000;

interface StyleRow {
  id: string;
  scope: Scope;
  scope_key: string;
  name: string;
  design: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

type PhotoReader = (image: Buffer, mediaType: FacadePhotoMedia) => Promise<FacadePhotoResult>;
let photoReaderOverride: PhotoReader | undefined;
/** Tests: eingespielter Leser statt der Modellanfrage */
export const setFacadePhotoReaderOverride = (r: PhotoReader | undefined): void => void (photoReaderOverride = r);

const photoLimiter = createLimiter(20, 3600_000);
/** Tests: Zähler zurücksetzen */
export const resetFacadePhotoLimiter = (): void => photoLimiter.reset();

export function facadeStylesRouter(ctx: Ctx): Router {
  const r = Router();
  r.use('/facade-styles', requireAuth(ctx));

  /** Büro des Nutzers; null, wenn er keines hat (kein Firmenname oder Freemail-Adresse) */
  const office = (user: UserRow) => {
    const o = officeOf(user);
    return o.key.startsWith('office:') ? o : null;
  };
  const toJsonStyle = (row: StyleRow, user: UserRow) => ({
    id: row.id,
    scope: row.scope,
    name: row.name,
    design: fromJson<Record<string, unknown>>(row.design, {}),
    updatedAt: row.updated_at,
    /** löschen und überschreiben: eigene Stile immer, geteilte nur der, der sie angelegt hat */
    mine: row.created_by === user.id,
  });
  const list = (scope: Scope, key: string) =>
    ctx.db.prepare('SELECT * FROM facade_styles WHERE scope = ? AND scope_key = ? ORDER BY name COLLATE NOCASE').all(scope, key) as StyleRow[];

  /** Stile des Nutzers, seines Büros und – mit `projectId` – des Projekts */
  r.get('/facade-styles', (req, res) => {
    const { user } = authOf(req);
    const q = parse(z.object({ projectId: objectIdSchema.optional() }), req.query);
    if (q.projectId) requireProject(ctx, user.id, q.projectId);
    const o = office(user);
    res.json({
      own: list('user', user.id).map((x) => toJsonStyle(x, user)),
      project: q.projectId ? list('project', q.projectId).map((x) => toJsonStyle(x, user)) : [],
      office: o ? list('office', o.key).map((x) => toJsonStyle(x, user)) : [],
      officeName: o?.label ?? null,
    });
  });

  /** Stil speichern; ein vorhandener Stil gleichen Namens im selben Bereich wird überschrieben (geteilte nur vom Urheber) */
  r.post('/facade-styles', (req, res) => {
    const { user } = authOf(req);
    const body = parse(
      z.object({ name: z.string().trim().min(1).max(60), scope: z.enum(SCOPES), projectId: objectIdSchema.optional(), design: storedDesignSchema }).strict(),
      req.body,
    );
    let key: string;
    if (body.scope === 'user') key = user.id;
    else if (body.scope === 'project') {
      if (!body.projectId) throw new HttpError(400, 'projectId is required for a project style.');
      requireProject(ctx, user.id, body.projectId, PERMISSIONS.CREATE_EVALUATION);
      key = body.projectId;
    } else {
      const o = office(user);
      if (!o) throw new HttpError(409, 'Office styles need a company name and a business e-mail address in your profile.');
      key = o.key;
    }
    const existing = ctx.db.prepare('SELECT * FROM facade_styles WHERE scope = ? AND scope_key = ? AND name = ? COLLATE NOCASE').get(body.scope, key, body.name) as StyleRow | undefined;
    const now = nowIso();
    if (existing) {
      if (existing.created_by !== user.id) throw new HttpError(409, 'A shared style with this name already exists. Please choose another name.');
      ctx.db.prepare('UPDATE facade_styles SET name = ?, design = ?, updated_at = ? WHERE id = ?').run(body.name, toJson(body.design), now, existing.id);
      return res.json(toJsonStyle({ ...existing, name: body.name, design: toJson(body.design), updated_at: now }, user));
    }
    const n = (ctx.db.prepare('SELECT COUNT(*) AS n FROM facade_styles WHERE scope = ? AND scope_key = ?').get(body.scope, key) as { n: number }).n;
    if (n >= FACADE_STYLE_LIMIT) throw new HttpError(409, 'The style library is full. Please delete a style first.');
    const row: StyleRow = { id: objectId(), scope: body.scope, scope_key: key, name: body.name, design: toJson(body.design), created_by: user.id, created_at: now, updated_at: now };
    ctx.db
      .prepare('INSERT INTO facade_styles (id, scope, scope_key, name, design, created_by, created_at, updated_at) VALUES (@id, @scope, @scope_key, @name, @design, @created_by, @created_at, @updated_at)')
      .run(row);
    res.status(201).json(toJsonStyle(row, user));
  });

  r.delete('/facade-styles/:id', (req, res) => {
    const { user } = authOf(req);
    const row = ctx.db.prepare('SELECT * FROM facade_styles WHERE id = ?').get(req.params.id) as StyleRow | undefined;
    // fremde Stile nicht verraten: wie nicht vorhanden
    if (!row || row.created_by !== user.id) throw new HttpError(404, 'Style not found');
    ctx.db.prepare('DELETE FROM facade_styles WHERE id = ?').run(row.id);
    res.json({ success: true });
  });

  /** Stil aus Referenzfoto: Vorschlag einer Gestaltung, nichts wird gespeichert */
  r.post('/facade-styles/from-photo', async (req, res) => {
    const { user } = authOf(req);
    const body = parse(z.object({ image: z.string().min(100).max(12_000_000) }).strict(), req.body);
    const image = Buffer.from(body.image.replace(/^data:image\/[a-z+]+;base64,/i, ''), 'base64');
    if (image.length > FACADE_PHOTO_MAX_BYTES) throw new HttpError(413, 'The photo is too large. Please use an image of up to 8 MB.');
    const mediaType = photoMediaType(image);
    if (!mediaType) throw new HttpError(400, 'Please use a PNG, JPEG or WebP image.');
    const reader: PhotoReader | null =
      photoReaderOverride ??
      (ctx.cfg.anthropicApiKey ? (img, mt) => readFacadePhoto({ apiKey: ctx.cfg.anthropicApiKey as string, model: ctx.cfg.facadeModel, image: img, mediaType: mt }) : null);
    if (!reader) throw new HttpError(503, 'Reading reference photos is not set up on this server.');
    const hit = photoLimiter.hit(user.id);
    if (!hit.ok) throw new HttpError(429, 'Too many photos in a short time. Please try again later.', { retryAfter: hit.retryAfterSec });
    try {
      res.json(await reader(image, mediaType));
    } catch (err) {
      if (err instanceof FacadePhotoError) throw new HttpError(err.status, err.message);
      throw err;
    }
  });

  return r;
}
