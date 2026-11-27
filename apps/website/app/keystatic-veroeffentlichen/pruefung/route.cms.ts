/*
 * Inhaltsprüfung für die Redaktion (nur mit PLOTRA_CMS=1): führt scripts/pruefe-inhalte.mjs --json aus – dieselbe Prüfung,
 * die vor dem Veröffentlichen läuft – und hängt an jede Meldung den Link zum Eintrag in Keystatic.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

type Meldung = { datei: string | null; text: string };
type Verweis = { datei: string; nr: number | string; key: string; text: string };

/** inhalt/blog/de/slug.mdx → Keystatic-Adresse und lesbarer Name */
function eintrag(datei: string | null) {
  const m = datei ? /^inhalt\/(blog|glossar)\/(de|en)\/(.+)\.mdx$/.exec(datei) : null;
  if (!m) return { name: datei ?? 'Allgemein', link: null };
  const sammlung = `${m[1]}${m[2] === 'de' ? 'De' : 'En'}`;
  return { name: `${m[1] === 'blog' ? 'Blog' : 'Glossar'} ${m[2].toUpperCase()}: ${m[3]}`, link: `/keystatic/collection/${sammlung}/item/${m[3]}` };
}

export function GET() {
  const r = spawnSync(process.execPath, [path.join(process.cwd(), 'scripts', 'pruefe-inhalte.mjs'), '--json'], {
    cwd: process.cwd(),
    encoding: 'utf8',
    timeout: 60_000,
    maxBuffer: 20 * 1024 * 1024,
  });
  let j: { anzahl: { artikel: number; begriffe: number }; fehler: Meldung[]; warnungen: Meldung[]; todos: Verweis[]; fehlendeArtikel: Verweis[]; fehlendeBegriffe: Verweis[] };
  try {
    j = JSON.parse(r.stdout);
  } catch {
    return Response.json({ fehler: `Prüfung nicht lesbar: ${(r.stderr || r.error?.message || '').slice(0, 400)}` }, { status: 500 });
  }
  const mit = <T extends { datei: string | null }>(l: T[]) => l.map((x) => ({ ...x, ...eintrag(x.datei) }));
  return Response.json(
    {
      zeit: new Date().toISOString(),
      anzahl: j.anzahl,
      fehler: mit(j.fehler),
      warnungen: mit(j.warnungen),
      todos: mit(j.todos),
      fehlendeLinks: mit([...j.fehlendeArtikel.map((v) => ({ ...v, art: 'Artikel' })), ...j.fehlendeBegriffe.map((v) => ({ ...v, art: 'Begriff' }))]),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
