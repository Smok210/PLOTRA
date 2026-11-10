import fs from 'node:fs';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { Router } from 'express';
import helmet from 'helmet';
import { loadConfig, type AppConfig } from './config.js';
import { Realtime, type Ctx } from './context.js';
import { openDb } from './db.js';
import { enginePoolLoad, loadEngine } from './engine.js';
import { errorHandler, notFoundHandler } from './lib/errors.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { computeRouter } from './routes/compute.js';
import { floorplanRouter } from './routes/floorplans.js';
import { chargeCredits } from './lib/credits.js';
import { FloorplanService, loadFloorplan } from './lib/floorplans.js';
import { createLimiter, ipKey, rateLimit } from './lib/rateLimit.js';
import { evaluationRouter } from './routes/evaluation.js';
import { miscRouter, wmsProxy } from './routes/misc.js';
import { projectRouter } from './routes/project.js';
import { renderRouter } from './routes/render.js';
import { shareRouter } from './routes/share.js';
import { userRouter } from './routes/user.js';
import { seedDemo } from './seed.js';

export function createContext(overrides: Partial<AppConfig> = {}, opts: { seed?: boolean } = {}): Ctx {
  const cfg = loadConfig(overrides);
  const db = openDb(cfg.dbPath);
  const ctx: Ctx = { db, cfg, rt: new Realtime(), timers: new Set() };
  const empty = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n === 0;
  if ((opts.seed ?? cfg.seedOnStart) && empty) seedDemo(ctx);
  ctx.floorplans = new FloorplanService(ctx, { charge: (userId, amount, ref) => void chargeCredits(ctx, userId, amount, 'floor-plans', ref) });
  return ctx;
}

export function closeContext(ctx: Ctx) {
  for (const t of ctx.timers) clearTimeout(t);
  ctx.timers.clear();
  ctx.floorplans?.dispose();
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
  app.use(cors({ origin: ctx.cfg.corsOrigins, credentials: true }));
  app.use(express.json({ limit: '60mb' }));
  app.use(cookieParser());

  fs.mkdirSync(ctx.cfg.filesDir, { recursive: true });

  const api = Router();
  api.get('/health', async (_req, res) => {
    const engine = await loadEngine();
    const floorplan = await loadFloorplan();
    res.json({ status: 'ok', engine: engine ? 'available' : 'missing', floorplan: floorplan ? 'available' : 'missing', floorplanQueue: ctx.floorplans?.queueLength() ?? 0, enginePool: enginePoolLoad(), time: new Date().toISOString() });
  });
  api.use('/files', express.static(ctx.cfg.filesDir, { index: false, fallthrough: false, maxAge: '1h' }));
  api.get('/proxy/mapbox-layer/:layerId/*rest', wmsProxy(ctx));
  // Rate-Limits (429 + Retry-After): Anmeldung und Registrierung je IP, Agent je IP
  const login = createLimiter(ctx.cfg.loginPer15Min, 15 * 60 * 1000);
  const signup = createLimiter(ctx.cfg.signupPerHour, 60 * 60 * 1000);
  const chat = createLimiter(ctx.cfg.chatPerMinute, 60 * 1000);
  api.post('/auth/login', rateLimit(login, ipKey('login'), 'Too many login attempts. Please try again later.'));
  for (const p of ['/auth/signup', '/auth/send-reset-password-code', '/auth/send-confirmation-mail']) api.post(p, rateLimit(signup, ipKey('signup')));
  api.post('/chat/project/:projectId/messages', rateLimit(chat, ipKey('chat')));
  api.use(authRouter(ctx));
  api.use(userRouter(ctx));
  api.use(projectRouter(ctx));
  api.use(evaluationRouter(ctx));
  api.use(floorplanRouter(ctx));
  api.use(computeRouter(ctx));
  api.use(shareRouter(ctx));
  api.use(renderRouter(ctx));
  api.use(chatRouter(ctx));
  api.use(miscRouter(ctx));
  api.use(notFoundHandler);

  app.use('/api', api);
  // WMS proxy outside /api (/proxy/mapbox-layer/…)
  app.get('/proxy/mapbox-layer/:layerId/*rest', wmsProxy(ctx));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
