// Inhalte aus dem Redaktionssystem (Keystatic): Blog, Glossar und Anbieterangaben unter apps/website/inhalt/.
// Kopfdaten in YAML, Text als MDX. Die MDX-Bausteine (Kasten, Grafik, Tabelle, Begriff, Artikel, Todo) werden hier
// zu statischem HTML im Stil der neuen Website.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { evaluate } from '@mdx-js/mdx';
import remarkGfm from 'remark-gfm';
import * as runtime from 'react/jsx-runtime';
import { createElement as h, Children, isValidElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

export const SPRACHEN = ['de', 'en'];
const ENTWUERFE = process.env.PLOTRA_ENTWUERFE === '1';

export const CLUSTER = {
  grundrisse: { de: { name: 'Parametrische Grundrisse', slug: 'parametrische-grundrisse', satz: 'Grundrisse auf Wohnungsebene: Regeln, Kennzahlen, Wohnungsmix.' }, en: { name: 'Parametric floor plans', slug: 'parametric-floor-plans', satz: 'Unit-level floor plans: rules, metrics and unit mix.' }, theme: 'blue', variant: 5 },
  baurecht: { de: { name: 'Baurecht', slug: 'baurecht', satz: 'BauGB, BauNVO, Landesbauordnungen und DIN-Normen für die frühe Planung.' }, en: { name: 'German building law', slug: 'german-building-law', satz: 'How German planning and building regulations shape early design.' }, theme: 'sage', variant: 2 },
  machbarkeit: { de: { name: 'Volumen- und Machbarkeitsstudie', slug: 'machbarkeitsstudie', satz: 'Was ein Grundstück trägt: Begriffe, Inhalte, Kosten, Ankauf.' }, en: { name: 'Massing and feasibility', slug: 'feasibility', satz: 'What a site can hold: terms, deliverables, costs and acquisition.' }, theme: 'night', variant: 0 },
  vergleiche: { de: { name: 'Vergleiche', slug: 'vergleiche', satz: 'Software für Bebauungs- und Grundrissstudien im Vergleich.' }, en: { name: 'Comparisons', slug: 'comparisons', satz: 'Software for massing and floor plan studies, compared.' }, theme: 'blue', variant: 3 },
  daten: { de: { name: 'Daten und Technik', slug: 'daten-und-technik', satz: 'Geodaten, XPlanung und wie Regeln zu Code werden.' }, en: { name: 'Data and technology', slug: 'data-and-technology', satz: 'Geodata, machine-readable plans and rules as code.' }, theme: 'night', variant: 4 },
  fallstudien: { de: { name: 'Fallstudien', slug: 'fallstudien', satz: 'Projekte durchgerechnet, mit allen Varianten.' }, en: { name: 'Case studies', slug: 'case-studies', satz: 'Projects worked through, with all variants.' }, theme: 'sage', variant: 1 },
};
export const CLUSTER_IDS = Object.keys(CLUSTER);

// Adressen der neuen Website (ohne führenden Schrägstrich, relativ zur Wurzel)
export const PFAD = {
  blog: (l) => (l === 'de' ? 'blog/' : 'en/blog/'),
  thema: (l, c) => (l === 'de' ? `blog/thema/${CLUSTER[c].de.slug}/` : `en/blog/topic/${CLUSTER[c].en.slug}/`),
  artikel: (l, slug) => `${PFAD.blog(l)}${slug}/`,
  feed: (l) => `${PFAD.blog(l)}feed.xml`,
  glossar: (l) => (l === 'de' ? 'glossar/' : 'en/glossary/'),
  begriff: (l, slug) => `${PFAD.glossar(l)}${slug}/`,
};

export function anker(text) {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/§/g, 'paragraf')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
const reinerText = (s) => s.replace(/<[^>]+>/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();

function zerlege(datei) {
  const roh = readFileSync(datei, 'utf8');
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(roh);
  if (!m) throw new Error(`${datei}: Frontmatter fehlt`);
  return { kopf: parse(m[1]) ?? {}, text: roh.slice(m[0].length) };
}
function fliesstext(text) {
  const zeilen = [];
  let code = false;
  for (const z of text.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').split('\n')) {
    if (/^\s*```/.test(z)) { code = !code; continue; }
    if (!code) zeilen.push(z);
  }
  return zeilen;
}
const zaehle = (zeilen) => zeilen.join(' ').replace(/<[^>]*>/g, ' ').replace(/[#|*_>`\-[\]()]/g, ' ').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const datum = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? ''));
const liste = (v) => (Array.isArray(v) ? v.map(String) : []);

export function datumText(lang, iso) {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// Bildadressen mit Inhaltskennung: plotra.ai lässt Bilder 24 h zwischenspeichern, neue Fassungen unter
// gleichem Dateinamen kämen sonst erst am nächsten Tag an
const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));
const kennung = new Map();
export function mitVersion(pfad) {
  if (!pfad || !pfad.startsWith('/') || pfad.includes('?')) return pfad;
  if (!kennung.has(pfad)) {
    const datei = join(PUBLIC, pfad.slice(1));
    kennung.set(pfad, existsSync(datei) ? createHash('md5').update(readFileSync(datei)).digest('hex').slice(0, 8) : '');
  }
  const v = kennung.get(pfad);
  return v ? `${pfad}?v=${v}` : pfad;
}

export function ladeInhalte(wurzel) {
  const artikel = [], begriffe = [];
  for (const lang of SPRACHEN) {
    const ordner = join(wurzel, 'blog', lang);
    if (existsSync(ordner)) for (const name of readdirSync(ordner).filter((n) => n.endsWith('.mdx')).sort()) {
      const { kopf: k, text } = zerlege(join(ordner, name));
      if (k.draft === true && !ENTWUERFE) continue;
      const zeilen = fliesstext(text), woerter = zaehle(zeilen);
      artikel.push({
        lang, text, slug: name.replace(/\.mdx$/, ''),
        title: String(k.title ?? ''), description: String(k.description ?? ''), lead: k.lead ? String(k.lead) : '',
        translationKey: String(k.translationKey ?? ''), cluster: CLUSTER[k.cluster] ? k.cluster : 'machbarkeit',
        publishedAt: datum(k.publishedAt), updatedAt: datum(k.updatedAt ?? k.publishedAt),
        readingTime: typeof k.readingTime === 'number' && k.readingTime > 0 ? k.readingTime : Math.max(1, Math.round(woerter / 200)),
        pillar: k.pillar === true, legal: k.legal === true, relatedPosts: liste(k.relatedPosts),
        faq: Array.isArray(k.faq) ? k.faq.filter((f) => f?.frage && f?.antwort) : [],
        cta: k.cta?.titel ? k.cta : null, image: k.image ? String(k.image) : '', imageAlt: k.imageAlt ? String(k.imageAlt) : '',
        keywords: [k.primaryKeyword, ...liste(k.secondaryKeywords)].filter(Boolean),
        toc: zeilen.map((z) => /^(#{2,3})\s+(.+?)\s*#*\s*$/.exec(z)).filter(Boolean).map((m) => { const t = reinerText(m[2]); return { id: anker(t), text: t, ebene: m[1].length }; }),
      });
    }
    const gordner = join(wurzel, 'glossar', lang);
    if (existsSync(gordner)) for (const name of readdirSync(gordner).filter((n) => n.endsWith('.mdx')).sort()) {
      const { kopf: k, text } = zerlege(join(gordner, name));
      if (k.draft === true && !ENTWUERFE) continue;
      begriffe.push({
        lang, text, slug: name.replace(/\.mdx$/, ''), term: String(k.term || k.title || ''), title: String(k.title ?? ''),
        description: String(k.description ?? ''), short: String(k.short ?? ''), translationKey: String(k.translationKey ?? ''),
        updatedAt: datum(k.updatedAt), legal: k.legal === true,
      });
    }
  }
  const neu = (a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.title.localeCompare(b.title);
  artikel.sort(neu);
  begriffe.sort((a, b) => a.term.localeCompare(b.term, a.lang));
  const recht = JSON.parse(readFileSync(join(wurzel, 'recht.json'), 'utf8'));
  return { artikel, begriffe, recht };
}

// ---------- MDX → HTML ----------
function textVon(kinder) {
  let s = '';
  Children.forEach(kinder, (k) => {
    if (typeof k === 'string' || typeof k === 'number') s += k;
    else if (isValidElement(k)) s += textVon(k.props.children);
  });
  return s;
}

/** Rendert den MDX-Text eines Artikels oder Begriffs. r = relativer Weg zur Wurzel. */
export async function renderMdx(eintrag, alle, r) {
  const { lang } = eintrag;
  const zuArtikel = (k) => alle.artikel.find((a) => a.lang === lang && a.translationKey === k);
  const zuBegriff = (k) => alle.begriffe.find((b) => b.lang === lang && b.translationKey === k);
  const bild = (src) => (src && src.startsWith('/') ? r + mitVersion(src).slice(1) : src);
  const Ueberschrift = (Tag) => ({ children }) => h(Tag, { id: anker(textVon(children)) }, children);
  const components = {
    h2: Ueberschrift('h2'),
    h3: Ueberschrift('h3'),
    table: ({ children }) => h('div', { className: 'art__table' }, h('table', null, children)),
    a: ({ href = '', children }) => {
      const intern = href.startsWith('/');
      const neuerWeg = (w) => w.replace(/^\/de\/blog\/thema\//, '/blog/thema/').replace(/^\/en\/blog\/thema\//, '/en/blog/topic/').replace(/^\/de\/(blog|glossar)\//, '/$1/').replace(/^\/loesungen\/stadtplanung-kommunen\//, '/kommunen/').replace(/^\/loesungen\//, '/').replace(/^\/en\/solutions\//, '/en/').replace(/^\/unternehmen\/kontakt\//, '/kontakt/');
      return h('a', { href: intern ? r + neuerWeg(href).slice(1) : href, ...(intern || href.startsWith('#') ? {} : { rel: 'noopener', target: '_blank' }) }, children);
    },
    img: ({ src, alt }) => h('img', { src: bild(src), alt: alt ?? '', loading: 'lazy', decoding: 'async' }),
    Kasten: ({ titel, children }) => h('aside', { className: 'art__box' }, titel ? h('p', { className: 'art__box-t' }, titel) : null, children),
    Grafik: ({ alt, bild: b, breite, hoehe, unterschrift, todo }) =>
      b
        ? h('figure', { className: 'art__fig' },
            h('a', { href: bild(b), target: '_blank', rel: 'noopener' }, h('img', { src: bild(b), alt, width: breite, height: hoehe, loading: 'lazy', decoding: 'async' })),
            unterschrift ? h('figcaption', null, unterschrift) : null)
        : ENTWUERFE ? h('figure', { className: 'art__fig art__fig--todo' }, h('p', null, 'TODO: Grafik – ', todo ?? alt)) : null,
    Tabelle: ({ children }) => h('div', { className: 'art__table' }, children),
    Begriff: ({ id, children }) => {
      const b = zuBegriff(id);
      return b ? h('a', { className: 'art__term', href: r + PFAD.begriff(lang, b.slug), title: b.short }, children ?? b.term) : h(Fragment, null, children);
    },
    Artikel: ({ k, children }) => {
      const a = zuArtikel(k);
      return a ? h('a', { href: r + PFAD.artikel(lang, a.slug) }, children ?? a.title) : h(Fragment, null, children);
    },
    Todo: ({ children }) => (ENTWUERFE ? h('mark', { className: 'art__todo' }, 'TODO: ', children) : null),
  };
  const { default: Inhalt } = await evaluate(eintrag.text, { ...runtime, remarkPlugins: [remarkGfm], baseUrl: import.meta.url });
  return renderToStaticMarkup(h(Inhalt, { components }));
}
