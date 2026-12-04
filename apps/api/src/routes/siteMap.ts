/**
 * Standort-Tool (Dok. 59), Datenvertrag lib/site/mapTypes.ts:
 *
 *   GET  /api/site-map/:projectId            → SiteMapResponse (startet die Berechnung, wenn keine passende vorliegt)
 *   POST /api/site-map/:projectId/refresh    → { status } (neu rechnen, Ergebnis per Ereignis siteMapUpdated)
 *   PUT  /api/site-map/:projectId/edits      ← SiteMapEdits → { edits, version, merged } (Schreibrecht)
 *
 * Gleichzeitiges Bearbeiten: GET liefert `editsVersion`; PUT nimmt `?base=<version>` (die Fassung, auf der die gesendeten
 * Änderungen beruhen). Hat inzwischen jemand anderes gespeichert, führt der Server beide Stände je Element zusammen und antwortet
 * mit dem zusammengeführten Stand (merged: true) – der Browser übernimmt ihn. Ist die Basis zu alt: 409 mit { edits, version }.
 *
 * Alle drei nehmen `?scenario=<evaluationId>`: das Grundstück ist die Grundstücksgrenze dieses Szenarios (ohne Angabe: des
 * zuletzt bearbeiteten; ohne Grenze generative Zonen, zuletzt das Flurstück der Projektanlage). Änderungen kommen und gehen im
 * Rahmen (Bezugspunkt) des Plans, den die Antwort liefert.
 *
 * Gerechnet wird nur im eigenen Prozess aus eigenen Dateien (kein fremder Dienst). Der Plan ist groß (bis ~2 MB JSON) –
 * die Antwort geht gzip-komprimiert raus, wenn der Browser es annimmt.
 */
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import { requireProject } from '../lib/permissions.js';
import { createLimiter } from '../lib/rateLimit.js';
import type { SiteMapEdits, SiteMapResponse } from '../lib/site/mapTypes.js';
import type { LonLat } from '../lib/site/types.js';
import { EditsConflict, resolvePlot, saveSiteMapEdits, siteMapEdits, siteMapRunning, siteMapUnavailable, startSiteMap, storedSiteMap } from '../lib/site/siteMap.js';

/** Neuberechnungen je Nutzer und Stunde (jede kostet 1–2 s Rechenzeit im API-Prozess) */
const REFRESH_PER_HOUR = 30;
/** so lange wartet der GET-Abruf auf einen laufenden Lauf (ms), danach antwortet er mit status 'running' */
const WAIT_MS = 1500;
/** Antworten ab dieser Größe komprimieren (Byte) */
const GZIP_MIN = 1024;

/** Szenario aus der Anfrage (?scenario=); ungültig oder fehlend = null (dann das zuletzt bearbeitete) */
function scenarioOf(req: Request): string | null {
  const v = req.query.scenario;
  return typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : null;
}

/** Bezugspunkt aus der Anfrage (?origin=lon,lat); ungültig oder fehlend = null */
function originOf(req: Request): LonLat | null {
  const v = req.query.origin;
  if (typeof v !== 'string') return null;
  const [lon, lat] = v.split(',').map(Number);
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) return null;
  return [lon, lat];
}

/** Fassung, auf der die gesendeten Änderungen beruhen (?base=); fehlt bei älteren Browsern (dann gilt der gesendete Stand) */
function baseOf(req: Request): number | null {
  const v = req.query.base;
  if (typeof v !== 'string' || !/^\d{1,12}$/.test(v)) return null;
  return Number(v);
}

/* Grenzen für Änderungen: Skizzen und verschobene Elemente bleiben klein */
const coord = z.number().finite().min(-10_000).max(10_000);
const flat = z.array(coord).max(4000).refine((a) => a.length % 2 === 0, 'odd coordinate count');
const id = z.string().min(1).max(80).regex(/^[\w.~:-]+$/);
const editsSchema = z
  .object({
    hidden: z.array(id).max(500),
    moved: z.record(id, flat).refine((m) => Object.keys(m).length <= 300, 'too many moved elements'),
    sketches: z
      .array(
        z.object({
          id,
          kind: z.enum(['arrow', 'line', 'area', 'text']),
          pts: flat.refine((a) => a.length >= 2, 'empty sketch'),
          text: z.string().max(300).optional(),
          tone: z.enum(['accent', 'green', 'ink']),
        }),
      )
      .max(400),
    // Planblätter im Bericht (je Ansicht und Fortbewegung höchstens eins, also wenige)
    report: z
      .array(
        z
          .object({
            // 'scan' nur noch für ältere gespeicherte Stände (der Browser sendet ihn nicht mehr, s. mapTypes.ts ReportView)
            view: z.enum(['reach', 'routes', 'network', 'layers', 'scan']),
            mode: z.enum(['walk', 'bike']),
            groups: z.array(z.enum(['education', 'supply', 'mobility', 'leisure', 'green'])).max(5),
            sheets: z.array(z.enum(['planning', 'heights', 'use', 'access', 'transit', 'reach', 'supply', 'green', 'water', 'barriers', 'ground'])).max(11),
            rings: z.boolean().optional(),
          })
          .strict(),
      )
      .max(10)
      .optional(),
  })
  .strict();

/** komprimierte Antworten der letzten Abrufe (Schlüssel: Projekt + Stand von Plan und Änderungen) */
const gzCache = new Map<string, Buffer>();
const GZ_CACHE_MAX = 16;

/** passt eines der Kennzeichen aus If-None-Match (auch schwach, W/) zu `etag`? */
export function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const bare = etag.replace(/^W\//, '');
  return header.split(',').some((t) => {
    const v = t.trim();
    return v === '*' || v.replace(/^W\//, '') === bare;
  });
}

/**
 * Antwort senden. Mit `cacheKey` (Stand von Plan und Änderungen) bekommt sie ein ETag, und der Browser fragt beim nächsten Abruf
 * mit If-None-Match nach (`private, no-cache`) – unverändert antwortet der Server 304 ohne Inhalt, statt den ganzen Plan
 * (~1,5 MB, gzip ~0,4 MB) bei jedem Schrittwechsel erneut zu schicken. Ohne Schlüssel: nicht zwischenspeichern.
 */
function send(req: Request, res: Response, body: string, cacheKey?: string) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Vary', 'Accept-Encoding');
  const accepts = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  const gzip = accepts && body.length >= GZIP_MIN;
  if (cacheKey) {
    // je Kodierung ein eigenes Kennzeichen (gleicher Inhalt, anderer Byte-Strom)
    const etag = `"sm-${crypto.createHash('sha1').update(cacheKey).digest('base64url').slice(0, 22)}${gzip ? '-gz' : ''}"`;
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('ETag', etag);
    if (etagMatches(req.headers['if-none-match'], etag)) {
      res.status(304).end();
      return;
    }
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
  if (!gzip) {
    // res.end statt res.send: Express soll kein eigenes ETag rechnen
    res.setHeader('Content-Length', String(Buffer.byteLength(body)));
    res.end(body);
    return;
  }
  let gz = cacheKey ? gzCache.get(cacheKey) : undefined;
  if (!gz) {
    gz = zlib.gzipSync(body, { level: 6 });
    if (cacheKey) {
      gzCache.set(cacheKey, gz);
      if (gzCache.size > GZ_CACHE_MAX) gzCache.delete(gzCache.keys().next().value!);
    }
  }
  res.setHeader('Content-Encoding', 'gzip');
  res.setHeader('Content-Length', String(gz.length));
  res.end(gz);
}

export function siteMapRouter(ctx: Ctx): Router {
  const r = Router();
  const perHour = createLimiter(REFRESH_PER_HOUR, 60 * 60 * 1000);
  r.use('/site-map', requireAuth(ctx));

  r.get('/site-map/:projectId', async (req, res) => {
    const projectId = req.params.projectId as string;
    requireProject(ctx, authOf(req).user.id, projectId);
    // Leserechte genügen auch zum Anstoßen: gerechnet wird lokal, ohne fremde Dienste; je Projekt und Grundstück höchstens ein Lauf
    const plot = resolvePlot(ctx, projectId, scenarioOf(req));
    let stored = storedSiteMap(ctx, projectId, plot);
    if (plot && !stored?.current && !siteMapRunning(projectId, plot) && !siteMapUnavailable(projectId, plot)) {
      const job = startSiteMap(ctx, projectId, false, plot);
      await Promise.race([job, new Promise<void>((ok) => setTimeout(ok, WAIT_MS))]);
      stored = storedSiteMap(ctx, projectId, plot);
    }
    // Änderungen im Rahmen des gelieferten Plans (der vorige bleibt während einer Neuberechnung sichtbar)
    const { edits, updatedAt: editsAt, version: editsVersion } = siteMapEdits(ctx, projectId, stored?.origin ?? plot?.origin);
    const running = siteMapRunning(projectId, plot);
    const reason = stored?.current || running ? null : siteMapUnavailable(projectId, plot);
    const status: SiteMapResponse['status'] = running ? 'running' : stored?.current ? 'ready' : reason ? 'unavailable' : stored ? 'ready' : 'unavailable';
    const head: Omit<SiteMapResponse, 'map'> = { status, edits, editsVersion, ...(status === 'unavailable' ? { reason: reason ?? 'error' } : {}) };
    const json = JSON.stringify(head);
    const body = stored ? `${json.slice(0, -1)},"map":${stored.data}}` : `${json.slice(0, -1)},"map":null}`;
    send(req, res, body, stored ? `${projectId}|${plot?.hash ?? ''}|${stored.updatedAt}|${editsAt ?? ''}|${editsVersion}|${status}|${reason ?? ''}` : undefined);
  });

  r.post('/site-map/:projectId/refresh', (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const limit = perHour.hit(user.id);
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      throw new HttpError(429, 'Hourly limit for site map refreshes reached.', { retryAfter: limit.retryAfterSec });
    }
    const plot = resolvePlot(ctx, projectId, scenarioOf(req));
    if (!plot) {
      res.json({ status: 'unavailable', reason: 'no-plot' });
      return;
    }
    void startSiteMap(ctx, projectId, true, plot);
    res.json({ status: 'running' });
  });

  r.put('/site-map/:projectId/edits', (req, res) => {
    const { user } = authOf(req);
    const projectId = req.params.projectId as string;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    const parsed = editsSchema.safeParse(req.body);
    if (!parsed.success) throw new HttpError(400, `Invalid site map edits: ${parsed.error.issues[0]?.message ?? 'shape'}`);
    const edits = parsed.data as SiteMapEdits;
    // Rahmen: derselbe Plan, den GET für dieses Szenario liefert
    const plot = resolvePlot(ctx, projectId, scenarioOf(req));
    // ?origin=lon,lat: Bezugspunkt, in dem der Browser gezeichnet hat (Szenariowechsel mit offenen Änderungen); sonst der aktuelle Plan
    const origin = originOf(req) ?? storedSiteMap(ctx, projectId, plot)?.origin ?? plot?.origin ?? null;
    let saved: ReturnType<typeof saveSiteMapEdits>;
    try {
      saved = saveSiteMapEdits(ctx, projectId, edits, origin, baseOf(req));
    } catch (e) {
      if (e instanceof EditsConflict) throw new HttpError(409, 'Site map edits were changed by someone else; reload them.', { edits: e.current.edits, version: e.current.version });
      throw e;
    }
    // eigenes, leichtes Ereignis für Mitbearbeitende (nicht 'siteMapUpdated': das lädt den ganzen Plan neu). `origin`: Rahmen der
    // Punkte – wer einen Plan mit anderem Bezugspunkt zeigt (andere Variante), lädt die Änderungen neu statt sie zu übernehmen
    ctx.rt.toProject(projectId, 'siteMapEditsUpdated', { projectId, by: user.id, edits: saved.edits, origin, version: saved.version });
    res.json({ edits: saved.edits, version: saved.version, merged: saved.merged });
  });

  return r;
}
