/**
 * Kostenvergleich des Assistenten: dieselbe Chat-Folge (echte Werkzeuge, Demo-Projekt im Speicher) gegen mehrere
 * Modelle. Kostet echtes Geld auf dem Anthropic-Key (ein Lauf ≈ wenige Cent je Modell).
 *   ENGINE_WORKERS=0 npx tsx scripts/agent-compare.ts [modell …]
 * Ausgabe: Antworten, Werkzeugaufrufe, Tokens (davon aus dem Cache) und Kosten je Modell.
 */
import { closeContext, createContext } from '../src/app.js';
import { claudeMessage, type Part } from '../src/lib/agent/agent.js';
import { claudeLLM, type AgentLLM } from '../src/lib/agent/llm.js';
import { getUserByEmail } from '../src/lib/domain.js';
import { requireProject } from '../src/lib/permissions.js';
import { DEMO_EMAIL } from '../src/seed.js';

/** $ pro 1 Mio. Tokens: Eingabe, Ausgabe; Cache lesen 0,05× (Opus/Sonnet laut Preisliste), Cache schreiben 1,25× */
const PRICES: Record<string, { in: number; out: number; read: number }> = {
  'claude-opus-5-5': { in: 4, out: 20, read: 0.2 },
  'claude-sonnet-5-5': { in: 2, out: 10, read: 0.1 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, read: 0.01 },
};

const PROMPTS = [
  'Was steht auf dem Grundstück und wie hoch ist die GFZ?',
  'Erstelle in der Zone einen Wohnblock mit 4-5 Geschossen im Regelfall und einem Hochpunkt mit 9 Geschossen zur südöstlichen Ecke hin. Tiefgarage mit 0,6 Stellplätzen je WE, GFZ 1,6.',
  'Gib dem höchsten Gebäude ein Satteldach mit 35° und prüfe dann die Abstandsflächen.',
  'Wie groß ist die BGF jetzt und wie viele Stellplätze hat die Tiefgarage?',
];

const key = process.env.ANTHROPIC_API_KEY ?? createContext({ dbPath: ':memory:' }).cfg.anthropicApiKey;
if (!key) throw new Error('ANTHROPIC_API_KEY fehlt (.env.local)');
const models = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PRICES);

for (const model of models) {
  const ctx = createContext({ dbPath: ':memory:', offlineLayers: true, seedPassword: 'demo-password-123' }, { seed: true });
  const user = getUserByEmail(ctx, DEMO_EMAIL)!;
  const projectId = (ctx.db.prepare('SELECT id FROM projects LIMIT 1').get() as { id: string }).id;
  const evaluationId = (ctx.db.prepare('SELECT id FROM evaluations WHERE project_id = ? LIMIT 1').get(projectId) as { id: string }).id;
  const access = requireProject(ctx, user.id, projectId);

  const sum = { in: 0, read: 0, write: 0, out: 0, steps: 0 };
  const base = claudeLLM(key, model);
  const llm: AgentLLM = {
    async turn(req, onText, signal) {
      const msg = await base.turn(req, onText, signal);
      const u = msg.usage;
      sum.in += u.input_tokens;
      sum.read += u.cache_read_input_tokens ?? 0;
      sum.write += u.cache_creation_input_tokens ?? 0;
      sum.out += u.output_tokens;
      sum.steps++;
      return msg;
    },
  };

  console.log(`\n================ ${model} ================`);
  const t0 = Date.now();
  for (const prompt of PROMPTS) {
    const parts: Part[] = await claudeMessage(
      { ctx, llm, user, access, evaluationId, selection: [], mode: 'accept-edits', lang: 'de', messageId: 'cmp', send: () => {} },
      prompt,
    );
    console.log(`\n> ${prompt}`);
    for (const p of parts) {
      if (p.type === 'tool') console.log(`  [${p.name}: ${p.status}]`);
      if (p.type === 'text') console.log(p.text.trim().split('\n').map((l) => '  ' + l).join('\n'));
    }
  }
  const pr = PRICES[model] ?? { in: 0, out: 0, read: 0 };
  const usd = (sum.in * pr.in + sum.read * pr.read + sum.write * pr.in * 1.25 + sum.out * pr.out) / 1e6;
  console.log(
    `\n[summe] ${model}: ${sum.steps} Aufrufe, Eingabe ${sum.in} + Cache gelesen ${sum.read} + Cache geschrieben ${sum.write}, Ausgabe ${sum.out} → ${usd.toFixed(3)} $, ${((Date.now() - t0) / 1000).toFixed(0)} s`,
  );
  closeContext(ctx);
}
process.exit(0);
