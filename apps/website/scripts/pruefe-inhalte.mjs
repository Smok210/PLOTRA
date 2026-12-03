#!/usr/bin/env node
/*
 * Prüft Blogartikel und Glossar (inhalt/blog, inhalt/glossar) und listet offene Punkte.
 *   node scripts/pruefe-inhalte.mjs            Prüfung, Exit-Code 1 bei Fehlern
 *   node scripts/pruefe-inhalte.mjs --bericht  zusätzlich Markdown-Bericht nach stdout (TODOs, fehlende Links, Wortzahlen)
 *   node scripts/pruefe-inhalte.mjs --json     Ergebnis als JSON nach stdout (Seite „Veröffentlichen“ der Redaktion)
 * Fehler: Pflichtfelder, Slug, Datumsangaben, H1 im Text, doppelte Keywords/Titel, kaputte interne Links.
 * Warnungen: Länge der Meta-Description, Keyword-Platzierung, Umfang, FAQ-Zahl, fehlender CTA.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const WURZEL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const INHALT = path.join(WURZEL, 'inhalt');
const SPRACHEN = ['de', 'en'];
const CLUSTER = ['grundrisse', 'baurecht', 'machbarkeit', 'vergleiche', 'daten', 'fallstudien'];
const FUNNEL = ['TOFU', 'MOFU', 'BOFU'];
const BERICHT = process.argv.includes('--bericht');
const JSON_AUSGABE = process.argv.includes('--json');

const fehler = [];
const warnungen = [];
const todos = [];
const fehlendeArtikel = [];
const fehlendeBegriffe = [];

const rel = (p) => path.relative(WURZEL, p);
/** Meldungen auch strukturiert (Datei getrennt) für --json */
const fehlerListe = [];
const warnListe = [];
const F = (datei, text) => (fehler.push(`${rel(datei)}: ${text}`), fehlerListe.push({ datei: rel(datei), text }));
const W = (datei, text) => (warnungen.push(`${rel(datei)}: ${text}`), warnListe.push({ datei: rel(datei), text }));
/** Meldung ohne einzelne Datei (z. B. doppelte Schlüssel) */
const G = (text) => (fehler.push(text), fehlerListe.push({ datei: null, text }));

function anker(text) {
  return text.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/§/g, 'paragraf').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
const reinerText = (s) => s.replace(/<[^>]+>/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
const norm = (s) => reinerText(String(s)).toLowerCase().replace(/[-–]/g, ' ');

function lies(datei) {
  const roh = fs.readFileSync(datei, 'utf8');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(roh);
  if (!m) { F(datei, 'Frontmatter fehlt'); return null; }
  let kopf;
  try { kopf = parse(m[1]) ?? {}; } catch (e) { F(datei, `Frontmatter kein gültiges YAML: ${e.message}`); return null; }
  const vorZeilen = roh.slice(0, m[0].length).split('\n').length - 1;
  return { kopf, text: roh.slice(m[0].length), vorZeilen };
}

/** Zeilen ohne Codeblöcke, mit Zeilennummer in der Datei */
function zeilen(text, versatz) {
  const out = [];
  let code = false;
  text.split('\n').forEach((z, i) => {
    if (/^\s*```/.test(z)) { code = !code; return; }
    if (!code) out.push({ z, nr: i + 1 + versatz });
  });
  return out;
}
const woerter = (zs) => zs.map((x) => x.z).join(' ').replace(/\{\/\*[\s\S]*?\*\/\}/g, ' ').replace(/<[^>]*>/g, ' ').replace(/[#|*_>`\-[\]()]/g, ' ')
  .split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const datumOk = (v) => (v instanceof Date && !Number.isNaN(v.getTime())) || /^\d{4}-\d{2}-\d{2}$/.test(String(v));
const iso = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function sammle(art) {
  const liste = [];
  for (const lang of SPRACHEN) {
    const ordner = path.join(INHALT, art, lang);
    if (!fs.existsSync(ordner)) continue;
    for (const name of fs.readdirSync(ordner).sort()) {
      if (!name.endsWith('.mdx')) continue;
      const datei = path.join(ordner, name);
      const r = lies(datei);
      if (!r) continue;
      liste.push({ lang, slug: name.replace(/\.mdx$/, ''), datei, ...r, zeilen: zeilen(r.text, r.vorZeilen) });
    }
  }
  return liste;
}

const artikel = sammle('blog');
const begriffe = sammle('glossar');

/* ---------- Glossar ---------- */
for (const b of begriffe) {
  const k = b.kopf;
  for (const feld of ['term', 'title', 'short', 'description', 'translationKey', 'updatedAt']) if (k[feld] === undefined || k[feld] === '') F(b.datei, `Pflichtfeld „${feld}“ fehlt`);
  if (!SLUG.test(b.slug)) F(b.datei, `Dateiname/Slug „${b.slug}“ ist kein Kleinbuchstaben-Slug`);
  if (k.updatedAt !== undefined && !datumOk(k.updatedAt)) F(b.datei, 'updatedAt ist kein Datum (JJJJ-MM-TT)');
  const d = String(k.description ?? '');
  if (d && (d.length < 140 || d.length > 160)) W(b.datei, `Meta-Description hat ${d.length} Zeichen (Ziel 140–160)`);
  const n = woerter(b.zeilen);
  if (n < 150 || n > 400) W(b.datei, `Glossar-Eintrag hat ${n} Wörter (Ziel 150–400)`);
  b.woerter = n;
}
for (const lang of SPRACHEN) {
  const keys = begriffe.filter((b) => b.lang === lang).map((b) => b.kopf.translationKey);
  for (const k of new Set(keys)) if (keys.filter((x) => x === k).length > 1) G(`Glossar ${lang}: translationKey „${k}“ mehrfach`);
}

/* ---------- Artikel ---------- */
const PFLICHT = ['title', 'description', 'translationKey', 'primaryKeyword', 'cluster', 'funnel', 'publishedAt', 'updatedAt', 'author'];
for (const a of artikel) {
  const k = a.kopf;
  for (const feld of PFLICHT) if (k[feld] === undefined || k[feld] === '') F(a.datei, `Pflichtfeld „${feld}“ fehlt`);
  if (k.slug !== undefined && k.slug !== a.slug) F(a.datei, `Frontmatter-slug „${k.slug}“ weicht vom Dateinamen ab`);
  if (k.lang !== undefined && k.lang !== a.lang) F(a.datei, `lang „${k.lang}“ passt nicht zum Ordner ${a.lang}`);
  if (!SLUG.test(a.slug)) F(a.datei, `Slug „${a.slug}“ ist kein Kleinbuchstaben-Slug`);
  if (k.cluster && !CLUSTER.includes(k.cluster)) F(a.datei, `cluster „${k.cluster}“ unbekannt (${CLUSTER.join(', ')})`);
  if (k.funnel && !FUNNEL.includes(k.funnel)) F(a.datei, `funnel „${k.funnel}“ unbekannt`);
  for (const feld of ['publishedAt', 'updatedAt']) if (k[feld] !== undefined && !datumOk(k[feld])) F(a.datei, `${feld} ist kein Datum (JJJJ-MM-TT)`);
  if (k.publishedAt && k.updatedAt && iso(k.updatedAt) < iso(k.publishedAt)) F(a.datei, 'updatedAt liegt vor publishedAt');
  for (const feld of ['secondaryKeywords', 'relatedPosts', 'faq']) if (k[feld] !== undefined && !Array.isArray(k[feld])) F(a.datei, `${feld} muss eine Liste sein`);
  if (a.zeilen.some(({ z }) => /^#\s/.test(z))) F(a.datei, 'H1 („# “) im Text – die einzige H1 ist der Titel aus dem Frontmatter');

  const d = String(k.description ?? '');
  if (d && (d.length < 140 || d.length > 160)) W(a.datei, `Meta-Description hat ${d.length} Zeichen (Ziel 140–160)`);

  // Haupt-Keyword: Titel, erster Absatz, eine H2, Slug, Description
  const kw = norm(k.primaryKeyword ?? '');
  if (kw && !k.draft) {
    const teile = kw.split(/\s+/).filter((w) => w.length > 2);
    const enthaelt = (s) => teile.every((w) => norm(s).includes(w));
    const h2 = a.zeilen.filter(({ z }) => /^##\s/.test(z)).map(({ z }) => z);
    const erster = a.zeilen.map(({ z }) => z).join('\n').split(/\n\s*\n/).find((p) => p.trim() && !/^\s*[#<|]/.test(p.trim())) ?? '';
    if (!enthaelt(k.title ?? '')) W(a.datei, `Haupt-Keyword „${k.primaryKeyword}“ nicht im Titel`);
    if (!enthaelt(erster)) W(a.datei, `Haupt-Keyword „${k.primaryKeyword}“ nicht im ersten Absatz`);
    if (!h2.some(enthaelt)) W(a.datei, `Haupt-Keyword „${k.primaryKeyword}“ in keiner H2`);
    if (!enthaelt(d)) W(a.datei, `Haupt-Keyword „${k.primaryKeyword}“ nicht in der Meta-Description`);
    const slugWorte = a.slug.split('-');
    const kwSlug = anker(k.primaryKeyword).split('-').filter((w) => w.length > 2);
    if (!kwSlug.some((w) => slugWorte.includes(w))) W(a.datei, `Slug „${a.slug}“ enthält kein Wort des Haupt-Keywords`);
  }

  // Umfang
  const n = woerter(a.zeilen);
  a.woerter = n;
  if (!k.draft) {
    const [min, max] = k.pillar ? [700, 1600] : [350, 1000];
    if (n < min || n > max) W(a.datei, `${n} Wörter (Ziel ${min}–${max}${k.pillar ? ', Hauptseite' : ''})`);
    if (!k.cta) W(a.datei, 'kein cta (kontextueller Handlungsaufruf) im Frontmatter');
    if (Array.isArray(k.faq) && k.faq.length && (k.faq.length < 3 || k.faq.length > 5)) W(a.datei, `${k.faq.length} FAQ-Fragen (Ziel 3–5)`);
    if (k.cluster === 'baurecht' && k.legal !== true) W(a.datei, 'Baurechtsartikel ohne legal: true (Rechtshinweis)');
  }
  if (Array.isArray(k.faq)) k.faq.forEach((f, i) => { if (!f?.frage || !f?.antwort) F(a.datei, `faq[${i}] braucht frage und antwort`); });
  if (k.cta && (!k.cta.titel || !k.cta.text || !k.cta.knopf)) F(a.datei, 'cta braucht titel, text und knopf');

  // doppelte Überschriften-Anker
  const ids = a.zeilen.filter(({ z }) => /^#{2,3}\s/.test(z)).map(({ z }) => anker(reinerText(z.replace(/^#+\s*/, ''))));
  for (const id of new Set(ids)) if (ids.filter((x) => x === id).length > 1) W(a.datei, `Überschrift-Anker „#${id}“ doppelt`);
}

// Eindeutigkeit je Sprache: ein Artikel pro Haupt-Keyword, keine gleichen Titel, translationKey einmal
for (const lang of SPRACHEN) {
  const eigene = artikel.filter((a) => a.lang === lang);
  for (const feld of ['primaryKeyword', 'title', 'translationKey']) {
    const werte = eigene.map((a) => norm(a.kopf[feld] ?? '')).filter(Boolean);
    for (const w of new Set(werte)) if (werte.filter((x) => x === w).length > 1) G(`Blog ${lang}: ${feld} „${w}“ kommt mehrfach vor (${eigene.filter((a) => norm(a.kopf[feld] ?? '') === w).map((a) => a.slug).join(', ')})`);
  }
}
// Gegenstücke sollten in derselben Gruppe liegen
for (const a of artikel) {
  const g = artikel.find((b) => b.lang !== a.lang && b.kopf.translationKey === a.kopf.translationKey);
  if (g && g.kopf.cluster !== a.kopf.cluster && a.lang === 'de') W(a.datei, `Gegenstück ${rel(g.datei)} liegt in anderer Gruppe (${g.kopf.cluster})`);
}

/* ---------- Links und TODOs (Artikel und Glossar) ---------- */
const sichtbar = (x) => x.kopf.draft !== true;
const artikelKeys = (lang) => new Set(artikel.filter((a) => a.lang === lang && sichtbar(a)).map((a) => a.kopf.translationKey));
const begriffKeys = (lang) => new Set(begriffe.filter((b) => b.lang === lang).map((b) => b.kopf.translationKey));
const CLUSTER_SLUGS = {
  de: ['parametrische-grundrisse', 'baurecht', 'machbarkeitsstudie', 'vergleiche', 'daten-und-technik', 'fallstudien'],
  en: ['parametric-floor-plans', 'german-building-law', 'feasibility', 'comparisons', 'data-and-technology', 'case-studies'],
};
const bekanntePfade = new Set(['/', '/preise/', '/impressum/', '/datenschutz/', '/agb/', '/de/blog/', '/en/blog/', '/de/glossar/', '/en/glossary/']);
for (const a of artikel) bekanntePfade.add(`/${a.lang}/blog/${a.slug}/`);
for (const b of begriffe) bekanntePfade.add(`${b.lang === 'de' ? '/de/glossar/' : '/en/glossary/'}${b.slug}/`);
for (const lang of SPRACHEN) for (const s of CLUSTER_SLUGS[lang]) bekanntePfade.add(`/${lang}/blog/thema/${s}/`);
const seitenTs = fs.readFileSync(path.join(INHALT, 'seiten.ts'), 'utf8');
for (const m of seitenTs.matchAll(/href: '([^']+)'/g)) bekanntePfade.add(m[1]);

for (const x of [...artikel, ...begriffe]) {
  const ak = artikelKeys(x.lang);
  const bk = begriffKeys(x.lang);
  for (const { z, nr } of x.zeilen) {
    for (const m of z.matchAll(/<Artikel\s+k="([^"]+)"[^>]*>([^<]*)/g)) if (!ak.has(m[1])) fehlendeArtikel.push({ datei: rel(x.datei), nr, key: m[1], text: m[2] });
    for (const m of z.matchAll(/<Begriff\s+id="([^"]+)"[^>]*>([^<]*)/g)) if (!bk.has(m[1])) fehlendeBegriffe.push({ datei: rel(x.datei), nr, key: m[1], text: m[2] });
    for (const m of z.matchAll(/\]\((\/[^)#\s]*)(#[^)\s]*)?\)/g)) {
      const p = m[1].endsWith('/') || m[1].includes('.') ? m[1] : `${m[1]}/`;
      if (!bekanntePfade.has(p)) F(x.datei, `Zeile ${nr}: interner Link ${m[1]} zeigt auf keine bekannte Seite`);
    }
    for (const m of z.matchAll(/bild="([^"]+)"/g)) if (!fs.existsSync(path.join(WURZEL, 'public', m[1]))) F(x.datei, `Zeile ${nr}: Bild ${m[1]} fehlt in public/`);
    if (/<Grafik(?![^>]*bild=)[^>]*>/.test(z)) W(x.datei, `Zeile ${nr}: Grafik ohne Bild (Platzhalter)`);
    for (const m of z.matchAll(/<Todo>([\s\S]*?)<\/Todo>|TODO:\s*([^<}\n]*)/g)) todos.push({ datei: rel(x.datei), nr, text: (m[1] ?? m[2]).trim() });
  }
  if (x.kopf.image && !fs.existsSync(path.join(WURZEL, 'public', String(x.kopf.image)))) F(x.datei, `Titelbild ${x.kopf.image} fehlt in public/`);
  if (x.kopf.image && !String(x.kopf.imageAlt ?? '').trim()) W(x.datei, 'Titelbild ohne Bildbeschreibung (imageAlt)');
  if (!x.kopf.image && x.kopf.title && !x.kopf.term && !x.kopf.draft) W(x.datei, 'kein Titelbild (image) im Frontmatter');
  if (x.kopf.relatedPosts) for (const k of x.kopf.relatedPosts) if (!ak.has(k)) fehlendeArtikel.push({ datei: rel(x.datei), nr: 'relatedPosts', key: k, text: '' });
}

/* ---------- Ausgabe ---------- */
if (JSON_AUSGABE) {
  console.log(JSON.stringify({
    anzahl: { artikel: artikel.length, begriffe: begriffe.length },
    fehler: fehlerListe,
    warnungen: warnListe,
    todos,
    fehlendeArtikel,
    fehlendeBegriffe,
  }));
  process.exit(fehler.length ? 1 : 0);
}
const zeile = (s) => console.log(s);
if (BERICHT) {
  zeile('# Inhaltsbericht\n');
  zeile('## Artikel\n');
  zeile('| Sprache | Slug | Gruppe | Wörter | Status |');
  zeile('|---|---|---|---:|---|');
  for (const a of artikel) zeile(`| ${a.lang} | ${a.slug} | ${a.kopf.cluster} | ${a.woerter} | ${a.kopf.draft ? 'Entwurf' : 'veröffentlicht'} |`);
  zeile(`\nGlossar: ${begriffe.filter((b) => b.lang === 'de').length} Begriffe DE, ${begriffe.filter((b) => b.lang === 'en').length} Begriffe EN.\n`);
  zeile('## Offene TODOs\n');
  if (!todos.length) zeile('Keine.');
  for (const t of todos) zeile(`- \`${t.datei}:${t.nr}\` – TODO: ${t.text}`);
  zeile('\n## Links auf Artikel, die es noch nicht gibt\n');
  if (!fehlendeArtikel.length) zeile('Keine.');
  for (const f of fehlendeArtikel) zeile(`- \`${f.datei}:${f.nr}\` → \`${f.key}\`${f.text ? ` („${f.text}“)` : ''}`);
  zeile('\n## Links auf Glossarbegriffe, die es noch nicht gibt\n');
  if (!fehlendeBegriffe.length) zeile('Keine.');
  for (const f of fehlendeBegriffe) zeile(`- \`${f.datei}:${f.nr}\` → \`${f.key}\`${f.text ? ` („${f.text}“)` : ''}`);
  zeile('');
}
for (const w of warnungen) console.error(`Warnung  ${w}`);
for (const f of fehler) console.error(`FEHLER   ${f}`);
console.error(`\n${artikel.length} Artikel, ${begriffe.length} Glossar-Einträge geprüft: ${fehler.length} Fehler, ${warnungen.length} Warnungen, ${todos.length} TODOs, ${fehlendeArtikel.length} Links auf fehlende Artikel, ${fehlendeBegriffe.length} auf fehlende Begriffe.`);
process.exit(fehler.length ? 1 : 0);
