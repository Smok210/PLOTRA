/*
 * Veröffentlichen aus der Redaktion (nur mit PLOTRA_CMS=1 und CMS_PUBLISH_SCRIPT, d. h. im Redaktionsdienst auf dem Server):
 * GET = Stand (läuft, letzte Ausgabe), POST = starten. Das Skript (deploy/cms/publish.sh der App) prüft, baut und lädt hoch.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';

const LOG = '/tmp/veroeffentlichen.log';
const LOCK = '/tmp/veroeffentlichen.lock';

function stand() {
  const log = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8') : '';
  const ergebnis = /ERGEBNIS: (.+)\s*$/.exec(log)?.[1] ?? null;
  return {
    eingerichtet: !!process.env.CMS_PUBLISH_SCRIPT,
    laeuft: fs.existsSync(LOCK),
    ergebnis,
    zeit: fs.existsSync(LOG) ? fs.statSync(LOG).mtime.toISOString() : null,
    log: log.split('\n').slice(-80).join('\n'),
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
