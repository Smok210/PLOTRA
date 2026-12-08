import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Ctx } from './context.js';
import { toJson } from './db.js';
import { hashPassword } from './lib/auth.js';
import { DEFAULT_GLOBAL_INPUTS, DEFAULT_MARKETING_CONSENT, DEFAULT_USER_SETTINGS } from './lib/defaults.js';
import { getUserByEmail, initialZone, insertEvaluation, insertProject } from './lib/domain.js';
import { nowIso, objectId } from './lib/ids.js';
import { recordAgreement } from './routes/auth.js';
import { freeCreditPeriod } from './lib/credits.js';

export const DEMO_EMAIL = 'demo@plotra.local';
export const DEMO_REFERENCE_POINT: [number, number] = [13.736234, 51.063757];
export const DEMO_CONTEXT_BOUNDS = [13.732734, 51.061557, 13.739734, 51.065957];

/** Demo user (FREE, 50 credits) + one project in Dresden with one scenario. Idempotent. */
export function seedDemo(ctx: Ctx) {
  if (getUserByEmail(ctx, DEMO_EMAIL)) return { created: false };
  const id = objectId();
  const now = nowIso();
  ctx.db.transaction(() => {
    ctx.db
      .prepare(
        `INSERT INTO users (id, email, password_hash, first_name, last_name, country, plan_type, email_confirmed, settings,
           marketing_consent, credits_free, credits_free_day, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'FREE', 1, ?, ?, 50, ?, ?, ?)`,
      )
      .run(
        id,
        DEMO_EMAIL,
        hashPassword(ctx.cfg.seedPassword),
        'Demo',
        'User',
        'Germany',
        toJson(DEFAULT_USER_SETTINGS),
        toJson(DEFAULT_MARKETING_CONSENT),
        freeCreditPeriod(),
        now,
        now,
      );
    recordAgreement(ctx, id);
    const project = insertProject(ctx, {
      creatorId: id,
      name: 'Demo Dresden',
      city: 'Dresden',
      district: 'Wilsdruffer Vorstadt',
      description: 'Demo project created by the seed script.',
      contextBounds: DEMO_CONTEXT_BOUNDS,
      contextStatus: 'READY',
    });
    insertEvaluation(ctx, {
      projectId: project.id,
      creatorId: id,
      name: 'Scenario 1',
      plotraObjects: [initialZone(null, DEMO_REFERENCE_POINT)],
      referencePoint: DEMO_REFERENCE_POINT,
      config: DEFAULT_GLOBAL_INPUTS,
    });
  })();
  console.log(`[seed] demo user ${DEMO_EMAIL} created (password from SEED_PASSWORD, default "demo-password-123")`);
  return { created: true, userId: id };
}

// CLI: npm run seed
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { createContext, closeContext } = await import('./app.js');
  const ctx = createContext({}, { seed: false });
  const r = seedDemo(ctx);
  if (!r.created) console.log(`[seed] demo user ${DEMO_EMAIL} already exists – nothing to do`);
  closeContext(ctx);
}
