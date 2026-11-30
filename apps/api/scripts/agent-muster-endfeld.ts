/**
 * Nutzer 29.11.2026: der Assistent entwirft das 2-Zi-Muster für die flachen Endfelder des Punkthochhauses (echte Werkzeuge,
 * Demo-Projekt im Speicher; kostet echtes Geld auf dem Anthropic-Key). Ausgabe: Antwort, Werkzeugaufrufe, gespeicherte Muster als JSON.
 *   ENGINE_WORKERS=0 npx tsx scripts/agent-muster-endfeld.ts [modell] > out.txt
 */
import { writeFileSync } from 'node:fs';
import { closeContext, createContext } from '../src/app.js';
import { claudeMessage, type Part } from '../src/lib/agent/agent.js';
import { claudeLLM } from '../src/lib/agent/llm.js';
import { getUserByEmail } from '../src/lib/domain.js';
import { requireProject } from '../src/lib/permissions.js';
import { DEMO_EMAIL } from '../src/seed.js';

const PROMPT = process.env.PROMPT ?? `Entwirf bitte ein eigenes 2-Zimmer-Wohnungsmuster für die flachen Endfelder neben dem Flurring im Punkthochhaus (Kern K2-F2). Das Feld: rund 9,4 m lang an der Fassade und nur 5,0–5,5 m tief, eine einzige Fassade an der Längsseite, gegenüber über die ganze Länge der Flur, an dem der Eingang liegt (Lage frei wählbar), links und rechts Trennwände zu den Nachbarwohnungen, ein Paarschacht 0,25 × 1,25 m an einer Trennwand direkt hinter dem Flur. Bisher plant der Generator dort nur 1-Zimmer-Wohnungen, weil kein 2-Zi-Muster in die geringe Tiefe passt (Schlafzimmer unter 14 m²). Idee: Wohnküche und Schlafzimmer nebeneinander an der Fassade, Bad, Diele und Abstellraum als schmale Zone am Flur. Prüfe es auf dem Prüfstand (Feldart „einseitig flach am Flurring“) und bessere nach, bis es dort ableitbar ist. Nicht freigeben – nur als Entwurf speichern.`;

const model = process.argv[2] ?? 'claude-sonnet-5-5';
const ctx = createContext({ dbPath: ':memory:', offlineLayers: true, seedPassword: 'demo-password-123' }, { seed: true });
const key = process.env.ANTHROPIC_API_KEY ?? ctx.cfg.anthropicApiKey;
if (!key) throw new Error('ANTHROPIC_API_KEY fehlt');
ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO' WHERE email = ?").run(DEMO_EMAIL);
const user = getUserByEmail(ctx, DEMO_EMAIL)!;
const projectId = (ctx.db.prepare('SELECT id FROM projects LIMIT 1').get() as { id: string }).id;
const evaluationId = (ctx.db.prepare('SELECT id FROM evaluations WHERE project_id = ? LIMIT 1').get(projectId) as { id: string }).id;
const access = requireProject(ctx, user.id, projectId);
const llm = claudeLLM(key, model);
const log: string[] = [];
const t0 = Date.now();
const parts: Part[] = await claudeMessage({ ctx, llm, user, access, evaluationId, selection: [], mode: 'accept-edits', lang: 'de', messageId: 'muster', send: () => {} }, PROMPT);
for (const p of parts) {
  if (p.type === 'tool') log.push(`[${p.name}: ${p.status}] ${JSON.stringify((p as any).input ?? '').slice(0, 4000)}\n  → ${JSON.stringify((p as any).result ?? (p as any).output ?? '').slice(0, 2500)}`);
  if (p.type === 'text') log.push(p.text.trim());
}
const rows = ctx.db.prepare('SELECT * FROM unit_patterns').all();
writeFileSync(process.env.OUT ?? 'muster-endfeld.json', JSON.stringify(rows, null, 1));
console.log(log.join('\n\n'));
console.log(`\n${model}: ${((Date.now() - t0) / 1000).toFixed(0)} s, ${rows.length} Muster gespeichert`);
closeContext(ctx);
process.exit(0);
