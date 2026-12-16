import fs from 'node:fs';
import { recoverLearningGates } from './lib/learning.js';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router } from 'express';
import helmet from 'helmet';
import { loadConfig, type AppConfig } from './config.js';
import { Realtime, type Ctx } from './context.js';
import { openDb } from './db.js';
import { enginePoolLoad, loadEngine } from './engine.js';
import { replayPoolLoad } from './lib/planReplay.js';
import { bearer, verifyJwt } from './lib/auth.js';
import { errorHandler, HttpError, notFoundHandler } from './lib/errors.js';
import { recordServerError } from './lib/serverErrors.js';
import { metricsMiddleware } from './lib/metrics.js';
import { newsletterRouter } from './routes/newsletter.js';
import { wartelisteRouter } from './routes/warteliste.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { computeRouter } from './routes/compute.js';
import { environmentRouter } from './routes/environment.js';
import { siteRouter } from './routes/site.js';
import { siteMapRouter } from './routes/siteMap.js';
import { suitabilityRouter } from './routes/suitability.js';
import { bplanRouter } from './routes/bplan.js';
import { programRouter } from './routes/program.js';
import { floorplanRouter } from './routes/floorplans.js';
import { chargeCredits } from './lib/credits.js';
import { FloorplanService, loadFloorplan } from './lib/floorplans.js';
import { createLimiter, ipKey, rateLimit } from './lib/rateLimit.js';
import { evaluationRouter } from './routes/evaluation.js';
import { miscRouter, wmsProxy } from './routes/misc.js';
import { planEditRouter } from './routes/planEdits.js';
import { learningRouter } from './routes/learning.js';
import { adminRouter } from './routes/admin.js';
import { projectTransferRouter } from './routes/projectTransfer.js';
import { projectRouter } from './routes/project.js';
import { orthoRouter } from './routes/ortho.js';
import { terrainRouter } from './routes/terrain.js';
import { renderRouter } from './routes/render.js';
import { facadeStylesRouter } from './routes/facadeStyles.js';
import { shareRouter } from './routes/share.js';
import { userRouter } from './routes/user.js';
import { seedDemo } from './seed.js';
import { zensusDbSelfCheck, zensusDbStatus } from './lib/site/zensusDb.js';

export function createContext(overrides: Partial<AppConfig> = {}, opts: { seed?: boolean } = {}): Ctx {
  const cfg = loadConfig(overrides);
  const db = openDb(cfg.dbPath);
  const ctx: Ctx = { db, cfg, rt: new Realtime(), timers: new Set() };
  const empty = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n === 0;
  if ((opts.seed ?? cfg.seedOnStart) && empty) seedDemo(ctx);
  ctx.floorplans = new FloorplanService(ctx, { charge: (userId, amount, ref) => void chargeCredits(ctx, userId, amount, 'floor-plans', ref) });
  // vom Neustart unterbrochene Probeläufe des Lernens als verworfen markieren
  recoverLearningGates(ctx);
  pruneSessions(ctx);
  const daily = setInterval(() => pruneSessions(ctx), 24 * 3600_000);
  daily.unref();
  ctx.timers.add(daily);
  return ctx;
}

/** Datensparsamkeit: abgelaufene oder beendete Sitzungen (mit IP und Browser) nach 30 Tagen löschen */
export function pruneSessions(ctx: Ctx): number {
  const cutoff = Date.now() - 30 * 86400_000;
  return ctx.db
    .prepare('DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)')
    .run(cutoff, new Date(cutoff).toISOString()).changes;
}

export function closeContext(ctx: Ctx) {
  for (const t of ctx.timers) clearTimeout(t);
  ctx.timers.clear();
  ctx.floorplans?.dispose();
  ctx.suitabilityQueue?.dispose();
  ctx.rt.io?.close();
  ctx.db.close();
}

export function createApp(ctx: Ctx) {
  const app = express();
  app.set('trust proxy', ctx.cfg.trustProxy);
  app.set('etag', 'weak');

  // Helmet header set (helmet v4-style defaults)
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          baseUri: ["'self'"],
          blockAllMixedContent: [],
          fontSrc: ["'self'", 'https:', 'data:'],
          frameAncestors: ["'self'"],
          imgSrc: ["'self'", 'data:'],
          objectSrc: ["'none'"],
          scriptSrc: ["'self'"],
          scriptSrcAttr: ["'none'"],
          styleSrc: ["'self'", 'https:', "'unsafe-inline'"],
          upgradeInsecureRequests: ctx.cfg.cookieSecure ? [] : null,
        },
      },
      strictTransportSecurity: { maxAge: 15552000, includeSubDomains: true },
      xFrameOptions: { action: 'sameorigin' },
      referrerPolicy: { policy: 'no-referrer' },
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: false,
      crossOriginResourcePolicy: false,
      originAgentCluster: false,
    }),
  );
  app.use((_req, res, next) => {
    res.setHeader('Expect-CT', 'max-age=0');
    next();
  });
  // Newsletter-Anmeldung von der Website (andere Adresse, ohne Cookies) – vor der allgemeinen CORS-Regel
  app.use('/api/newsletter', cors({ origin: [...ctx.cfg.newsletterOrigins, ...ctx.cfg.corsOrigins], credentials: false, methods: ['POST'] }));
  app.use('/api/warteliste', cors({ origin: [...ctx.cfg.newsletterOrigins, ...ctx.cfg.corsOrigins], credentials: false, methods: ['POST'] }));
  app.use(cors({ origin: ctx.cfg.corsOrigins, credentials: true }));
  // große Bodies (Szenarien mit Geometrie) nur mit gültigem Access-Token; ohne Anmeldung höchstens 1 MB
  const jsonSmall = express.json({ limit: '1mb' });
  const jsonLarge = express.json({ limit: '60mb' });
  app.use((req, res, next) => {
    const token = bearer(req);
    let signed = false;
    if (token) {
      try {
        verifyJwt(token, ctx.cfg.jwtSecret);
        signed = true;
      } catch {
        /* ungültig → kleines Limit; die Route antwortet ohnehin 401 */
      }
    }
    (signed ? jsonLarge : jsonSmall)(req, res, next);
  });
  app.use(cookieParser());

  fs.mkdirSync(ctx.cfg.filesDir, { recursive: true });

  const api = Router();
  // Leistungsdaten der letzten Stunde (Verwaltung · System), vor allen Routen
  api.use(metricsMiddleware);
  api.get('/health', async (_req, res) => {
    const engine = await loadEngine();
    const floorplan = await loadFloorplan();
    // Zensus-Datenbank: Zustand ohne Zugangsdaten; stößt einmal je Prozess eine Prüfabfrage an (Ergebnis beim nächsten Aufruf)
    zensusDbSelfCheck(ctx);
    res.json({ status: 'ok', engine: engine ? 'available' : 'missing', floorplan: floorplan ? 'available' : 'missing', floorplanQueue: ctx.floorplans?.queueLength() ?? 0, enginePool: enginePoolLoad(), replayPool: replayPoolLoad(), zensusDb: zensusDbStatus(ctx), time: new Date().toISOString() });
  });
  // Hochgeladene und erzeugte Dateien: nur Bilder und PDF, in einer Sandbox ohne Skripte (gleiche Origin wie die App)
  api.use('/files', (req, res, next) => {
    if (!/\.(png|jpe?g|pdf|ifc|obj)$/i.test(req.path)) throw new HttpError(404, 'Not found');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (/\.pdf$/i.test(req.path)) res.setHeader('Content-Disposition', 'attachment');
    // 3D-Modelle (IFC, OBJ): nur als Daten für die App, nie als Seite darstellen
    if (/\.(ifc|obj)$/i.test(req.path)) {
      res.setHeader('Content-Disposition', 'attachment');
      res.type('application/octet-stream');
    }
    next();
  });
  api.use('/files', express.static(ctx.cfg.filesDir, { index: false, fallthrough: false, maxAge: '1h', dotfiles: 'deny' }));
  api.get('/proxy/mapbox-layer/:layerId/*rest', wmsProxy(ctx));
  // Rate-Limits (429 + Retry-After): Anmeldung und Registrierung je IP, Agent je IP
  const login = createLimiter(ctx.cfg.loginPer15Min, 15 * 60 * 1000);
  const signup = createLimiter(ctx.cfg.signupPerHour, 60 * 60 * 1000);
  const chat = createLimiter(ctx.cfg.chatPerMinute, 60 * 1000);
  api.post('/auth/login', rateLimit(login, ipKey('login'), 'Too many login attempts. Please try again later.'));
  for (const p of ['/auth/signup', '/auth/send-reset-password-code', '/auth/send-confirmation-mail']) api.post(p, rateLimit(signup, ipKey('signup')));
  // Codes (6 Ziffern) und E-Mail-Prüfung: je IP begrenzt; zusätzlich höchstens 5 Fehlversuche je Code (routes/auth.ts)
  const codes = createLimiter(ctx.cfg.codePer15Min, 15 * 60 * 1000);
  for (const p of ['/auth/confirm-email', '/auth/reset-password']) api.patch(p, rateLimit(codes, ipKey('code')));
  api.post('/auth/validate-email', rateLimit(codes, ipKey('validate')));
  // E-Mail-Adresse ändern: Passwortprüfung + Mail je IP wie die Anmeldung, Code wie die übrigen Codes
  api.post('/user/email', rateLimit(login, ipKey('email-change')));
  api.patch('/user/email', rateLimit(codes, ipKey('code')));
  api.post('/chat/project/:projectId/messages', rateLimit(chat, ipKey('chat')));
  api.use(authRouter(ctx));
  api.use(userRouter(ctx));
  api.use(projectTransferRouter(ctx));
  api.use(projectRouter(ctx));
  api.use(orthoRouter(ctx));
  api.use(terrainRouter(ctx));
  api.use(evaluationRouter(ctx));
  api.use(floorplanRouter(ctx));
  api.use(environmentRouter(ctx));
  api.use(siteRouter(ctx));
  api.use(siteMapRouter(ctx));
  api.use(suitabilityRouter(ctx));
  api.use(bplanRouter(ctx));
  api.use(programRouter(ctx));
  api.use(planEditRouter(ctx));
  api.use(newsletterRouter(ctx));
  api.use(wartelisteRouter(ctx));
  api.use(adminRouter(ctx));
  api.use(learningRouter(ctx));
  api.use(computeRouter(ctx));
  api.use(shareRouter(ctx));
  api.use(renderRouter(ctx));
  api.use(facadeStylesRouter(ctx));
  api.use(chatRouter(ctx));
  api.use(miscRouter(ctx));
  api.use(notFoundHandler);

  app.use('/api', api);
  // WMS proxy outside /api (/proxy/mapbox-layer/…)
  app.get('/proxy/mapbox-layer/:layerId/*rest', wmsProxy(ctx));
  app.use(notFoundHandler);
  app.locals.errorSink = (err: unknown, req: express.Request) => recordServerError(ctx, err, req);
  app.use(errorHandler);
  return app;
}
