// Raumprogramm (Dok. 121 N4): PDF mit KI lesen. Die Datei ist schon hochgeladen (/file-upload/upload); die kostenlose Textlesung
// kommt mit dem Upload zurück. Hier nur der kostenpflichtige Weg: Credits = Token-Kosten × Aufschlag ÷ Wert eines Credits (Festlegung E).
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import type { Ctx } from '../context.js';
import { PERMISSIONS } from '../db.js';
import { authOf, requireAuth } from '../lib/auth.js';
import { chargeCredits, getCredits } from '../lib/credits.js';
import { HttpError } from '../lib/errors.js';
import { requireProject } from '../lib/permissions.js';
import { estimateProgramPdfUsd, ProgramPdfRefused, readProgramPdf } from '../lib/agent/programPdf.js';

const BODY = z.object({ projectId: z.string().min(1), fileId: z.string().min(1) });

/** Credits für einen KI-Lauf (aufgerundet, mindestens 1) */
export const programPdfCredits = (ctx: Ctx, usd: number) => Math.max(1, Math.ceil((usd * ctx.cfg.renderCostMargin) / ctx.cfg.creditValueUsd - 1e-9));

/** Schätzung für die Anzeige „Mit KI lesen (~N Credits)“; null ohne API-Schlüssel */
export const programPdfEstimate = (ctx: Ctx, pages: number): number | null => (ctx.cfg.anthropicApiKey ? programPdfCredits(ctx, estimateProgramPdfUsd(pages, ctx.cfg.agentModel)) : null);

export function programRouter(ctx: Ctx): Router {
  const r = Router();
  const auth = requireAuth(ctx);

  r.post('/program/read-pdf', auth, async (req, res) => {
    const { user } = authOf(req);
    const body = BODY.safeParse(req.body);
    if (!body.success) throw new HttpError(400, 'projectId and fileId are required');
    const { projectId, fileId } = body.data;
    requireProject(ctx, user.id, projectId, PERMISSIONS.UPDATE_PROJECT);
    if (!ctx.cfg.anthropicApiKey) throw new HttpError(503, 'Reading with AI is not available.');
    const f = ctx.db.prepare('SELECT rel_path, mime_type FROM files WHERE id = ? AND project_id = ?').get(fileId, projectId) as { rel_path: string; mime_type: string } | undefined;
    if (!f || f.mime_type !== 'application/pdf') throw new HttpError(404, 'File not found');
    const pdf = fs.readFileSync(path.join(ctx.cfg.filesDir, f.rel_path));
    const pages = fs.readdirSync(path.join(ctx.cfg.filesDir, path.posix.dirname(f.rel_path))).filter((n) => /^page-\d+\.png$/.test(n)).length || 1;
    // vorab: reicht das Guthaben für die Schätzung? Sonst der übliche 461 aus chargeCredits
    const estimate = programPdfCredits(ctx, estimateProgramPdfUsd(pages, ctx.cfg.agentModel));
    const before = getCredits(ctx, user.id);
    if (before.free + before.license < estimate) chargeCredits(ctx, user.id, estimate, 'program-pdf', fileId);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 180_000);
    try {
      const out = await readProgramPdf({ apiKey: ctx.cfg.anthropicApiKey, model: ctx.cfg.agentModel, pdf, signal: ctrl.signal });
      // abrechnen nach echten Kosten; reicht das Guthaben nicht ganz, wird das Verfügbare abgebucht (die Arbeit ist getan)
      const now = getCredits(ctx, user.id);
      const credits = Math.min(programPdfCredits(ctx, out.costUsd), now.free + now.license);
      if (credits > 0) chargeCredits(ctx, user.id, credits, 'program-pdf', fileId);
      res.json({ rows: out.rows, credits, model: out.model });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (e instanceof ProgramPdfRefused) throw new HttpError(422, 'The AI declined to read this document.');
      console.log(`[program-pdf] ${(e as Error).name}: ${(e as Error).message}`);
      throw new HttpError(502, 'The PDF could not be read with AI.');
    } finally {
      clearTimeout(timer);
    }
  });

  return r;
}
