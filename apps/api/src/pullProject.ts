// Projekt vom Server in die lokale Entwicklungsumgebung holen (Nutzer 02.12.2026: remote arbeiten, ohne Passwort).
//
//   npm run pull-project -w apps/api                      Projekte auf dem Server auflisten
//   npm run pull-project -w apps/api -- <Id|Namensteil>   Projekt holen und dem lokalen Demo-Konto zuordnen
//   npm run pull-project -w apps/api -- --file x.json     Export-Datei einspielen
//   Optionen: --as <E-Mail> (lokales Konto, Standard demo@plotra.local), --url <Server>
//
// Zugang: lesender API-Schlüssel des Servers (Einstellungen → API-Schlüssel, ohne Schreibrecht) in .env.local als
// PLOTRA_REMOTE_KEY=hk_… ; Server in PLOTRA_REMOTE_URL (Standard https://app.plotra.ai). Der Schlüssel wird nie ausgegeben.
import fs from 'node:fs';
import { readEnvLocal } from './config.js';
import { getUserByEmail } from './lib/domain.js';
import { importProject } from './lib/projectTransfer.js';
import { DEMO_EMAIL } from './seed.js';

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const file = opt('--file');
const as = opt('--as') ?? DEMO_EMAIL;
const base = (opt('--url') ?? process.env.PLOTRA_REMOTE_URL ?? readEnvLocal('PLOTRA_REMOTE_URL') ?? 'https://app.plotra.ai').replace(/\/+$/, '');
const query = args.join(' ').trim();

async function remote(path: string): Promise<unknown> {
  const key = process.env.PLOTRA_REMOTE_KEY ?? readEnvLocal('PLOTRA_REMOTE_KEY');
  if (!key) throw new Error('PLOTRA_REMOTE_KEY fehlt (lesender API-Schlüssel des Servers in .env.local)');
  const res = await fetch(`${base}/api${path}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
  if (res.status === 401) throw new Error(`${base}: API-Schlüssel abgelehnt (gesperrt, abgelaufen oder ohne Leserecht)`);
  if (res.status === 404 && path === '/project-export') throw new Error(`${base} kennt den Projekt-Export noch nicht (Server-Stand zu alt)`);
  if (!res.ok) throw new Error(`${base}/api${path}: HTTP ${res.status}`);
  return res.json();
}

type Listed = { id: string; name: string; city: string | null; district: string | null; updated_at: string };

async function main() {
  let bundle: unknown;
  if (file) bundle = JSON.parse(fs.readFileSync(file, 'utf8'));
  else {
    const list = (await remote('/project-export')) as Listed[];
    if (!query) {
      for (const p of list) console.log(`${p.id}  ${p.name}${p.city ? ` (${[p.city, p.district].filter(Boolean).join(', ')})` : ''}  ${p.updated_at.slice(0, 10)}`);
      return;
    }
    const q = query.toLowerCase();
    const hits = list.filter((p) => p.id === query || `${p.name} ${p.city ?? ''} ${p.district ?? ''}`.toLowerCase().includes(q));
    if (hits.length !== 1) {
      console.error(hits.length ? `Mehrdeutig – bitte Id angeben:\n${hits.map((p) => `  ${p.id}  ${p.name}`).join('\n')}` : `Kein Projekt passt zu „${query}“`);
      process.exitCode = 1;
      return;
    }
    console.log(`[pull] ${hits[0]!.name} von ${base}`);
    bundle = await remote(`/project-export/${hits[0]!.id}`);
  }
  const { createContext, closeContext } = await import('./app.js');
  const ctx = createContext({}, { seed: true });
  try {
    const user = getUserByEmail(ctx, as);
    if (!user) throw new Error(`lokales Konto ${as} fehlt (npm run seed -w apps/api)`);
    const r = importProject(ctx, user.id, bundle);
    console.log(`[pull] eingespielt als Projekt ${r.projectId} für ${as}: ${r.evaluations} Varianten, ${r.floorplanEdits} Grundriss-Bearbeitungen`);
  } finally {
    closeContext(ctx);
  }
}

main().catch((e) => {
  console.error(`[pull] ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
});
