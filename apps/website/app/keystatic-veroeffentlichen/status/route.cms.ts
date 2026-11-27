/*
 * Veröffentlichen aus der Redaktion (nur mit PLOTRA_CMS=1 und CMS_PUBLISH_SCRIPT, d. h. im Redaktionsdienst auf dem Server):
 * GET = Stand (läuft, letzte Ausgabe), POST = starten. Das Skript (deploy/cms/publish.sh der App) prüft, baut und lädt hoch.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';

const LOG = '/tmp/veroeffentlichen.log';
const LOCK = '/tmp/veroeffentlichen.lock';

/** Git im Arbeitsordner der Website; leer bei Fehler (z. B. ohne Repository) */
function git(...args: string[]): string {
  try {
    // nur hinten kürzen: `git status --porcelain` beginnt mit einem Leerzeichen, wenn nur der Arbeitsstand geändert ist
    return execFileSync('git', args, { cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trimEnd();
  } catch {
    return '';
  }
}

/** Ein Pfad unter apps/website → lesbare Bezeichnung („Blog DE: abstandsflaechen…“) */
function bezeichnung(pfad: string): string {
  const p = pfad.replace(/^apps\/website\//, '');
  const m = /^inhalt\/(blog|glossar)\/(de|en)\/(.+)\.mdx$/.exec(p);
  if (m) return `${m[1] === 'blog' ? 'Blog' : 'Glossar'} ${m[2].toUpperCase()}: ${m[3]}`;
  if (p === 'inhalt/recht.json') return 'Anbieter und Rechtliches';
  if (p.startsWith('public/')) return `Datei: ${p.slice('public/'.length)}`;
  return `Programm: ${p}`;
}
const ART: Record<string, string> = { A: 'neu', M: 'geändert', D: 'gelöscht', R: 'umbenannt', '?': 'neu' };

/** Änderungen an Inhalten und Dateien seit dem letzten Veröffentlichen (Tag website-…), auch noch nicht gesicherte */
function aenderungen() {
  const tags = git('tag', '--list', 'website-*', '--sort=-creatordate', '--format=%(refname:short)|%(creatordate:iso-strict)|%(objectname:short)')
    .split('\n')
    .filter(Boolean)
    .slice(0, 10)
    .map((z) => {
      const [name, zeit, stand] = z.split('|');
      return { name, zeit, stand };
    });
  const basis = tags[0]?.name;
  const pfade = ['--', 'inhalt', 'public'];
  const liste = new Map<string, string>();
  if (basis)
    for (const z of git('diff', '--name-status', `${basis}`, ...pfade).split('\n').filter(Boolean)) {
      const [art, ...rest] = z.split('\t');
      liste.set(rest[rest.length - 1], ART[art[0]] ?? art);
    }
  for (const z of git('status', '--porcelain', ...pfade).split('\n').filter(Boolean)) {
    const pfad = z.slice(3).split(' -> ').pop()!;
    const art = z.slice(0, 2).trim();
    if (!liste.has(pfad)) liste.set(pfad, ART[art[0]] ?? 'geändert');
  }
  return {
    seit: tags[0] ?? null,
    veroeffentlichungen: tags,
    geaendert: [...liste].map(([pfad, art]) => ({ pfad, art, name: bezeichnung(pfad) })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function stand() {
  const log = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8') : '';
  const ergebnis = /ERGEBNIS: (.+)\s*$/.exec(log)?.[1] ?? null;
  return {
    eingerichtet: !!process.env.CMS_PUBLISH_SCRIPT,
    laeuft: fs.existsSync(LOCK),
    ergebnis,
    zeit: fs.existsSync(LOG) ? fs.statSync(LOG).mtime.toISOString() : null,
    log: log.split('\n').slice(-80).join('\n'),
    ...aenderungen(),
  };
}

export function GET() {
  return Response.json(stand(), { headers: { 'Cache-Control': 'no-store' } });
}

export function POST(req: Request) {
  // nur aus der Redaktionsseite derselben Adresse (Caddy schützt die Seite mit Passwort)
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== req.headers.get('host')) return new Response('Forbidden', { status: 403 });
  const skript = process.env.CMS_PUBLISH_SCRIPT;
  if (!skript) return Response.json({ ...stand(), fehler: 'Veröffentlichen ist hier nicht eingerichtet (nur im Redaktionsdienst auf dem Server).' }, { status: 501 });
  if (fs.existsSync(LOCK)) return Response.json({ ...stand(), fehler: 'Läuft bereits.' }, { status: 409 });
  const p = spawn('sh', [skript], { detached: true, stdio: 'ignore', env: process.env });
  p.unref();
  return Response.json({ ...stand(), laeuft: true });
}
