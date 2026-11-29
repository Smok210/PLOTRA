/*
 * Blog und Glossar: Lader, Typen, Gruppen und Adressen.
 * Die Texte liegen als MDX in inhalt/blog/<sprache>/ und inhalt/glossar/<sprache>/.
 * Dateiname = Slug. Kopfdaten (Frontmatter) in YAML, siehe inhalt/blog/README.md.
 * Nur auf dem Server verwenden (liest Dateien beim Build).
 */
import { SEITENPAARE } from './sprache';
import fs from 'node:fs';
import path from 'node:path';
import type { ComponentType } from 'react';
import { parse } from 'yaml';

export type Sprache = 'de' | 'en';
export const SPRACHEN: Sprache[] = ['de', 'en'];
export const ANDERE: Record<Sprache, Sprache> = { de: 'en', en: 'de' };

/** Entwürfe (draft: true) erscheinen nur in der Entwicklung oder mit PLOTRA_ENTWUERFE=1 – und dann immer mit noindex. */
export const ENTWUERFE_SICHTBAR = process.env.NODE_ENV === 'development' || process.env.PLOTRA_ENTWUERFE === '1';

export const PRO_SEITE = 12;

/* ---------- Gruppen (Cluster) ---------- */

type ClusterText = { name: string; slug: string; satz: string };
export const CLUSTER = {
  grundrisse: {
    de: { name: 'Parametrische Grundrisse', slug: 'parametrische-grundrisse', satz: 'Grundrisse auf Wohnungsebene: Regeln, Kennzahlen, Wohnungsmix.' },
    en: { name: 'Parametric floor plans', slug: 'parametric-floor-plans', satz: 'Unit-level floor plans: rules, metrics and unit mix.' },
  },
  baurecht: {
    de: { name: 'Baurecht', slug: 'baurecht', satz: 'BauGB, BauNVO, Landesbauordnungen und DIN-Normen für die frühe Planung.' },
    en: { name: 'German building law', slug: 'german-building-law', satz: 'How German planning and building regulations shape early design.' },
  },
  machbarkeit: {
    de: { name: 'Volumen- und Machbarkeitsstudie', slug: 'machbarkeitsstudie', satz: 'Was ein Grundstück trägt: Begriffe, Inhalte, Kosten, Ankauf.' },
    en: { name: 'Massing and feasibility', slug: 'feasibility', satz: 'What a site can hold: terms, deliverables, costs and acquisition.' },
  },
  vergleiche: {
    de: { name: 'Vergleiche', slug: 'vergleiche', satz: 'Software für Bebauungs- und Grundrissstudien im Vergleich.' },
    en: { name: 'Comparisons', slug: 'comparisons', satz: 'Software for massing and floor plan studies, compared.' },
  },
  daten: {
    de: { name: 'Daten und Technik', slug: 'daten-und-technik', satz: 'Geodaten, XPlanung und wie Regeln zu Code werden.' },
    en: { name: 'Data and technology', slug: 'data-and-technology', satz: 'Geodata, machine-readable plans and rules as code.' },
  },
  fallstudien: {
    de: { name: 'Fallstudien', slug: 'fallstudien', satz: 'Projekte durchgerechnet, mit allen Varianten.' },
    en: { name: 'Case studies', slug: 'case-studies', satz: 'Projects worked through, with all variants.' },
  },
} satisfies Record<string, Record<Sprache, ClusterText>>;
export type ClusterId = keyof typeof CLUSTER;
export const CLUSTER_IDS = Object.keys(CLUSTER) as ClusterId[];

export const AUTOREN: Record<string, Record<Sprache, { name: string; rolle: string }>> = {
  plotra: {
    de: { name: 'PLOTRA-Redaktion', rolle: 'Architektur und Software' },
    en: { name: 'PLOTRA team', rolle: 'Architecture and software' },
  },
};

/* ---------- Adressen ---------- */

export const PFAD = {
  blog: (l: Sprache) => `/${l}/blog/`,
  seite: (l: Sprache, n: number) => (n <= 1 ? `/${l}/blog/` : `/${l}/blog/seite/${n}/`),
  thema: (l: Sprache, c: ClusterId) => `/${l}/blog/thema/${CLUSTER[c][l].slug}/`,
  artikel: (l: Sprache, slug: string) => `/${l}/blog/${slug}/`,
  feed: (l: Sprache) => `/${l}/blog/feed.xml`,
  /** Vorschaubild (OpenGraph, Twitter, JSON-LD) je Artikel, 1200 × 630 PNG */
  ogArtikel: (l: Sprache, slug: string) => `/og/blog/${l}/${slug}.png`,
  glossar: (l: Sprache) => (l === 'de' ? '/de/glossar/' : '/en/glossary/'),
  begriff: (l: Sprache, slug: string) => `${l === 'de' ? '/de/glossar/' : '/en/glossary/'}${slug}/`,
};

/* ---------- Typen ---------- */

export type Faq = { frage: string; antwort: string };
export type Aufruf = { titel: string; text: string; knopf: string; ziel?: 'app' | 'kontakt' };
export type Ueberschrift = { id: string; text: string; ebene: 2 | 3 };

export type Artikel = {
  lang: Sprache;
  slug: string;
  title: string;
  description: string;
  translationKey: string;
  primaryKeyword: string;
  secondaryKeywords: string[];
  cluster: ClusterId;
  funnel: 'TOFU' | 'MOFU' | 'BOFU';
  publishedAt: string;
  updatedAt: string;
  author: string;
  readingTime: number;
  pillar: boolean;
  relatedPosts: string[];
  draft: boolean;
  /** Rechtsartikel: zeigt den Hinweis „keine Rechtsberatung, Stand, Bauaufsicht fragen“. */
  legal: boolean;
  faq: Faq[];
  cta?: Aufruf;
  /** Ein Satz unter der Überschrift; fehlt er, steht dort die description. */
  lead?: string;
  /** Titelbild (SVG/PNG unter /img/blog/), Karte und Artikelkopf */
  image?: string;
  imageAlt?: string;
  ueberschriften: Ueberschrift[];
  woerter: number;
};

export type Begriff = {
  lang: Sprache;
  slug: string;
  /** kurze Form für Listen und Links, z. B. „GRZ“ */
  term: string;
  title: string;
  description: string;
  /** ein Satz Definition für die Übersicht */
  short: string;
  translationKey: string;
  updatedAt: string;
  legal: boolean;
  draft: boolean;
  woerter: number;
};

/* ---------- Hilfen ---------- */

/** Anker aus Überschriftentext: Kleinbuchstaben, Umlaute ausgeschrieben, sonst Bindestriche. */
export function anker(text: string): string {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/§/g, 'paragraf')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Markdown/MDX einer Zeile auf reinen Text reduzieren (für Inhaltsverzeichnis und Anker). */
export function reinerText(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const WURZEL = path.join(process.cwd(), 'inhalt');

function zerlege(datei: string): { kopf: Record<string, unknown>; text: string } {
  const roh = fs.readFileSync(datei, 'utf8');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(roh);
  if (!m) throw new Error(`${datei}: Frontmatter fehlt`);
  return { kopf: (parse(m[1]) ?? {}) as Record<string, unknown>, text: roh.slice(m[0].length) };
}

/** Text ohne Codeblöcke, Kommentare und Tags, für Wortzahl und Überschriften. */
function fliesstext(text: string): string[] {
  const zeilen: string[] = [];
  let imCode = false;
  for (const z of text.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').split('\n')) {
    if (/^\s*```/.test(z)) { imCode = !imCode; continue; }
    if (!imCode) zeilen.push(z);
  }
  return zeilen;
}

function zaehleWoerter(zeilen: string[]): number {
  const t = zeilen.join(' ').replace(/<[^>]*>/g, ' ').replace(/[#|*_>`\-[\]()]/g, ' ');
  return t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

function ueberschriftenAus(zeilen: string[]): Ueberschrift[] {
  const liste: Ueberschrift[] = [];
  for (const z of zeilen) {
    const m = /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(z);
    if (!m) continue;
    const text = reinerText(m[2]);
    liste.push({ id: anker(text), text, ebene: m[1].length as 2 | 3 });
  }
  return liste;
}

const datum = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? ''));
const liste = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);

/* ---------- Artikel ---------- */

/* Zwischenspeicher nur im Build; in der Entwicklung erscheinen neue Dateien sofort. */
const CACHE = process.env.NODE_ENV === 'production';
let artikelCache: Artikel[] | null = null;

/** Alle Artikel beider Sprachen, auch Entwürfe. Für Seiten: `artikel()` verwenden. */
export function alleArtikel(): Artikel[] {
  if (artikelCache) return artikelCache;
  const ergebnis: Artikel[] = [];
  for (const lang of SPRACHEN) {
    const ordner = path.join(WURZEL, 'blog', lang);
    if (!fs.existsSync(ordner)) continue;
    for (const name of fs.readdirSync(ordner).filter((n) => n.endsWith('.mdx')).sort()) {
      const { kopf: k, text } = zerlege(path.join(ordner, name));
      const zeilen = fliesstext(text);
      const woerter = zaehleWoerter(zeilen);
      ergebnis.push({
        lang,
        slug: name.replace(/\.mdx$/, ''),
        title: String(k.title ?? ''),
        description: String(k.description ?? ''),
        translationKey: String(k.translationKey ?? ''),
        primaryKeyword: String(k.primaryKeyword ?? ''),
        secondaryKeywords: liste(k.secondaryKeywords),
        cluster: k.cluster as ClusterId,
        funnel: (k.funnel as Artikel['funnel']) ?? 'TOFU',
        publishedAt: datum(k.publishedAt),
        updatedAt: datum(k.updatedAt ?? k.publishedAt),
        author: String(k.author ?? 'plotra'),
        readingTime: typeof k.readingTime === 'number' && k.readingTime > 0 ? k.readingTime : Math.max(1, Math.round(woerter / 200)),
        pillar: k.pillar === true,
        relatedPosts: liste(k.relatedPosts),
        draft: k.draft === true,
        legal: k.legal === true,
        // Redaktionssystem (keystatic.config.tsx) schreibt leere Felder als leere Texte: leere Fragen und ein Aufruf ohne Titel entfallen
        faq: Array.isArray(k.faq) ? (k.faq as Faq[]).filter((f) => f?.frage && f?.antwort) : [],
        cta: (k.cta as Aufruf | undefined)?.titel ? (k.cta as Aufruf) : undefined,
        lead: k.lead ? String(k.lead) : undefined,
        image: k.image ? String(k.image) : undefined,
        imageAlt: k.imageAlt ? String(k.imageAlt) : undefined,
        ueberschriften: ueberschriftenAus(zeilen),
        woerter,
      });
    }
  }
  if (CACHE) artikelCache = ergebnis;
  return ergebnis;
}

const neuesteZuerst = (a: Artikel, b: Artikel) => b.publishedAt.localeCompare(a.publishedAt) || a.title.localeCompare(b.title);

/** Sichtbare Artikel einer Sprache, neueste zuerst. */
export function artikel(lang: Sprache, cluster?: ClusterId): Artikel[] {
  return alleArtikel()
    .filter((a) => a.lang === lang && (ENTWUERFE_SICHTBAR || !a.draft) && (!cluster || a.cluster === cluster))
    .sort(neuesteZuerst);
}

export function findeArtikel(lang: Sprache, slug: string): Artikel | undefined {
  return artikel(lang).find((a) => a.slug === slug);
}

/** Sichtbarer Artikel zu einem translationKey in einer Sprache. */
export function artikelZuSchluessel(lang: Sprache, key: string): Artikel | undefined {
  return artikel(lang).find((a) => a.translationKey === key);
}

export function gegenstueck(a: Artikel): Artikel | undefined {
  return artikelZuSchluessel(ANDERE[a.lang], a.translationKey);
}

/** Verwandte Artikel: zuerst die aus relatedPosts, dann die Hauptseite der Gruppe, dann weitere der Gruppe. */
export function verwandte(a: Artikel, anzahl = 3): Artikel[] {
  const gleich = artikel(a.lang).filter((b) => b.slug !== a.slug);
  const gewaehlt = a.relatedPosts.map((k) => gleich.find((b) => b.translationKey === k)).filter((b): b is Artikel => !!b);
  const rest = gleich.filter((b) => b.cluster === a.cluster && !gewaehlt.includes(b)).sort((x, y) => Number(y.pillar) - Number(x.pillar));
  return [...gewaehlt, ...rest].slice(0, anzahl);
}

export function hauptseite(lang: Sprache, cluster: ClusterId): Artikel | undefined {
  return artikel(lang, cluster).find((a) => a.pillar);
}

export function seitenzahl(anzahl: number): number {
  return Math.max(1, Math.ceil(anzahl / PRO_SEITE));
}

export async function ladeArtikelInhalt(a: Artikel): Promise<ComponentType<{ components?: Record<string, unknown> }>> {
  const modul = await import(`./blog/${a.lang}/${a.slug}.mdx`);
  return modul.default;
}

/* ---------- Glossar ---------- */

let begriffCache: Begriff[] | null = null;

export function alleBegriffe(): Begriff[] {
  if (begriffCache) return begriffCache;
  const ergebnis: Begriff[] = [];
  for (const lang of SPRACHEN) {
    const ordner = path.join(WURZEL, 'glossar', lang);
    if (!fs.existsSync(ordner)) continue;
    for (const name of fs.readdirSync(ordner).filter((n) => n.endsWith('.mdx')).sort()) {
      const { kopf: k, text } = zerlege(path.join(ordner, name));
      ergebnis.push({
        lang,
        slug: name.replace(/\.mdx$/, ''),
        term: String(k.term || k.title || ''),
        title: String(k.title ?? ''),
        description: String(k.description ?? ''),
        short: String(k.short ?? ''),
        translationKey: String(k.translationKey ?? ''),
        updatedAt: datum(k.updatedAt),
        legal: k.legal === true,
        draft: k.draft === true,
        woerter: zaehleWoerter(fliesstext(text)),
      });
    }
  }
  if (CACHE) begriffCache = ergebnis;
  return ergebnis;
}

export function begriffe(lang: Sprache): Begriff[] {
  return alleBegriffe()
    .filter((b) => b.lang === lang && (ENTWUERFE_SICHTBAR || !b.draft))
    .sort((a, b) => a.term.localeCompare(b.term, lang));
}

export function findeBegriff(lang: Sprache, slug: string): Begriff | undefined {
  return begriffe(lang).find((b) => b.slug === slug);
}

export function begriffZuSchluessel(lang: Sprache, key: string): Begriff | undefined {
  return begriffe(lang).find((b) => b.translationKey === key);
}

export async function ladeBegriffInhalt(b: Begriff): Promise<ComponentType<{ components?: Record<string, unknown> }>> {
  const modul = await import(`./glossar/${b.lang}/${b.slug}.mdx`);
  return modul.default;
}

/* ---------- Sprachwechsel ---------- */

/**
 * Ziel des Sprachumschalters für jede Blog- und Glossarseite einer Sprache.
 * Ohne Gegenstück: Blog-Übersicht der anderen Sprache mit Hinweis (?nur=…&von=…). Nie ein 404.
 */
export function sprachkarte(lang: Sprache): Record<string, string> {
  const andere = ANDERE[lang];
  const karte: Record<string, string> = {};
  const ohne = (pfad: string, typ: 'artikel' | 'seite') => `${PFAD.blog(andere)}?nur=${lang}&typ=${typ}&von=${encodeURIComponent(pfad)}`;

  for (const [de, en] of SEITENPAARE) karte[lang === 'de' ? de : en] = lang === 'de' ? en : de;
  karte[PFAD.blog(lang)] = PFAD.blog(andere);
  karte[PFAD.glossar(lang)] = PFAD.glossar(andere);
  for (let n = 2; n <= seitenzahl(artikel(lang).length); n++) karte[PFAD.seite(lang, n)] = PFAD.blog(andere);
  for (const c of CLUSTER_IDS) karte[PFAD.thema(lang, c)] = artikel(andere, c).length ? PFAD.thema(andere, c) : PFAD.blog(andere);
  for (const a of artikel(lang)) {
    const g = gegenstueck(a);
    karte[PFAD.artikel(lang, a.slug)] = g ? PFAD.artikel(andere, g.slug) : ohne(PFAD.artikel(lang, a.slug), 'artikel');
  }
  for (const b of begriffe(lang)) {
    const g = begriffZuSchluessel(andere, b.translationKey);
    karte[PFAD.begriff(lang, b.slug)] = g ? PFAD.begriff(andere, g.slug) : PFAD.glossar(andere);
  }
  return karte;
}
