/*
 * Redaktionssystem der Website (Keystatic, Nutzer 27.11.2026): Blog und Glossar je Sprache als Formulare über den MDX-Dateien
 * in inhalt/. Keystatic schreibt dieselben Dateien (Kopfdaten in YAML, Text in MDX); die Website liest sie unverändert
 * (inhalt/blog.ts). Läuft lokal mit `npm run cms` → http://localhost:3000/keystatic. Der statische Export (npm run build)
 * enthält davon nichts: die Routen heißen *.cms.tsx und zählen nur mit PLOTRA_CMS=1 als Seiten (next.config.mjs).
 *
 * Später ohne Laptop im Browser bearbeiten: `storage` auf { kind: 'github', repo: 'org/repo' } umstellen, sobald das
 * Repository auf GitHub liegt – Felder und Dateien bleiben gleich.
 *
 * Neue Felder: unten in BLOG_FELDER bzw. GLOSSAR_FELDER ergänzen und in inhalt/blog.ts lesen. Neue Textbausteine: in
 * BAUSTEINE beschreiben (und wie bisher in komponenten/blog/Bausteine.tsx bauen).
 */
import { collection, config, fields, singleton } from '@keystatic/core';
import { block, mark, wrapper } from '@keystatic/core/content-components';

const SPRACHEN = { de: 'Deutsch', en: 'Englisch' } as const;
type Sprache = keyof typeof SPRACHEN;

/** Gruppen (Cluster) wie CLUSTER in inhalt/blog.ts */
const CLUSTER = [
  { label: 'Parametrische Grundrisse', value: 'grundrisse' },
  { label: 'Baurecht', value: 'baurecht' },
  { label: 'Volumen- und Machbarkeitsstudie', value: 'machbarkeit' },
  { label: 'Vergleiche', value: 'vergleiche' },
  { label: 'Daten', value: 'daten' },
  { label: 'Fallstudien', value: 'fallstudien' },
];

/** Bausteine im Text (komponenten/blog/Bausteine.tsx, Begriff/Artikel setzt die Artikelseite) */
const BAUSTEINE = {
  Kasten: wrapper({
    label: 'Kasten',
    description: 'Hervorgehobener Kasten mit Titel',
    schema: { titel: fields.text({ label: 'Titel' }) },
  }),
  Grafik: block({
    label: 'Grafik',
    description: 'Zeichnung mit Bildunterschrift (ohne Bild: Platzhalter)',
    schema: {
      // Pfad als Text: Keystatics Bildfeld legt Bilder je Artikel in Unterordnern ab, die Website hat sie flach unter /img/blog/
      bild: fields.text({ label: 'Bild', description: 'Pfad unter /img/blog/, z. B. /img/blog/abstand-aufsicht-de.svg (leer = Platzhalter)' }),
      breite: fields.integer({ label: 'Breite (px)', defaultValue: 1200 }),
      hoehe: fields.integer({ label: 'Höhe (px)' }),
      alt: fields.text({ label: 'Bildbeschreibung', multiline: true }),
      unterschrift: fields.text({ label: 'Bildunterschrift' }),
      todo: fields.text({ label: 'Noch offen (nur Platzhalter)' }),
    },
  }),
  Tabelle: wrapper({
    label: 'Tabelle mit Zahlenspalten',
    description: 'Richtet die genannten Spalten rechtsbündig aus (Tabelle hineinsetzen)',
    schema: { rechts: fields.text({ label: 'Rechtsbündige Spalten', description: 'Spaltennummern ab 1, z. B. 3,4' }) },
  }),
  Begriff: mark({
    label: 'Glossar-Link',
    icon: <span aria-hidden>G</span>,
    schema: { id: fields.text({ label: 'Begriff (translationKey)', description: 'z. B. grz' }) },
  }),
  Artikel: mark({
    label: 'Artikel-Link',
    icon: <span aria-hidden>A</span>,
    schema: { k: fields.text({ label: 'Artikel (translationKey)', description: 'z. B. volumenstudie-machbarkeitsstudie' }) },
  }),
  Todo: mark({
    label: 'Offene Prüfung',
    icon: <span aria-hidden>!</span>,
    className: 'todo',
    schema: {},
  }),
};

const text = (label: string, description?: string, multiline = false) => fields.text({ label, description, multiline });
/** Pflichtfeld, optional mit Längenbereich (SEO: Titel und Beschreibung) */
const pflicht = (label: string, description?: string, o: { multiline?: boolean; min?: number; max?: number } = {}) =>
  fields.text({ label, description, multiline: o.multiline, validation: { isRequired: true, length: { min: o.min ?? 1, max: o.max } } });
/** Schlüssel: Kleinbuchstaben, Ziffern, Bindestriche */
const schluessel = (label: string, description?: string) =>
  fields.text({ label, description, validation: { isRequired: true, pattern: { regex: /^[a-z0-9]+(-[a-z0-9]+)*$/, message: 'Nur Kleinbuchstaben, Ziffern und Bindestriche' } } });
const liste = (label: string, description?: string) =>
  fields.array(fields.text({ label: 'Eintrag' }), { label, description, itemLabel: (p) => p.value || 'leer' });

const BLOG_FELDER = (lang: Sprache) => ({
  title: fields.slug({
    name: { label: 'Titel (H1)', description: 'Enthält das Haupt-Keyword; höchstens 100 Zeichen (in Suchergebnissen sichtbar sind etwa 60)', validation: { length: { min: 10, max: 100 } } },
    slug: { label: 'Adresse (Dateiname)', description: 'Kleinbuchstaben und Bindestriche, aus dem Haupt-Keyword' },
  }),
  description: pflicht('Beschreibung', 'Meta-Description für Suchmaschinen, 140–160 Zeichen', { multiline: true, min: 120, max: 170 }),
  lead: text('Vorspann', 'Optional: ein Satz unter der Überschrift (sonst die Beschreibung)', true),
  translationKey: schluessel('Übersetzungsschlüssel', 'Verbindet DE und EN, sprachneutral, z. B. volumenstudie-machbarkeitsstudie'),
  primaryKeyword: pflicht('Haupt-Keyword'),
  secondaryKeywords: liste('Weitere Keywords'),
  cluster: fields.select({ label: 'Gruppe', options: CLUSTER, defaultValue: 'machbarkeit' }),
  funnel: fields.select({
    label: 'Phase',
    options: [
      { label: 'TOFU – Einstieg', value: 'TOFU' },
      { label: 'MOFU – Vergleich', value: 'MOFU' },
      { label: 'BOFU – Entscheidung', value: 'BOFU' },
    ],
    defaultValue: 'TOFU',
  }),
  publishedAt: fields.date({ label: 'Veröffentlicht am', defaultValue: { kind: 'today' } }),
  updatedAt: fields.date({ label: 'Aktualisiert am', defaultValue: { kind: 'today' } }),
  author: fields.select({ label: 'Autor', options: [{ label: lang === 'de' ? 'PLOTRA-Redaktion' : 'PLOTRA team', value: 'plotra' }], defaultValue: 'plotra' }),
  readingTime: fields.integer({ label: 'Lesezeit (Min.)', description: 'Leer lassen: aus der Wortzahl' }),
  pillar: fields.checkbox({ label: 'Hauptseite der Gruppe' }),
  draft: fields.checkbox({ label: 'Entwurf', description: 'Nur in Entwicklung und Vorschau sichtbar, nie in Sitemap und Feed' }),
  legal: fields.checkbox({ label: 'Rechtshinweis zeigen', description: 'Keine Rechtsberatung, Stand = Aktualisiert am' }),
  image: fields.text({
    label: 'Titelbild',
    description: 'Pfad 16:9 unter /img/blog/, z. B. /img/blog/titel-residualwert.svg',
    validation: { pattern: { regex: /^$|^\/img\/[\w./-]+\.(svg|png|jpe?g|webp)$/, message: 'Pfad wie /img/blog/titel-….svg' } },
  }),
  imageAlt: text('Bildbeschreibung Titelbild', 'Mit Haupt-Keyword, sachlich; Pflicht, wenn ein Titelbild gesetzt ist'),
  relatedPosts: liste('Verwandte Artikel', 'translationKeys'),
  cta: fields.object(
    {
      titel: text('Titel', 'Leer lassen: Standard-Aufruf'),
      text: text('Text', undefined, true),
      knopf: text('Knopf'),
      ziel: fields.select({ label: 'Ziel', options: [{ label: 'App', value: 'app' }, { label: 'Kontakt', value: 'kontakt' }], defaultValue: 'app' }),
    },
    { label: 'Aufruf am Ende' },
  ),
  faq: fields.array(fields.object({ frage: text('Frage'), antwort: text('Antwort', undefined, true) }), {
    label: 'Häufige Fragen',
    description: '3–5 Fragen → FAQ-Abschnitt und FAQPage-Schema',
    itemLabel: (p) => p.fields.frage.value || 'Frage',
  }),
  content: fields.mdx({ label: 'Text', extension: 'mdx', components: BAUSTEINE }),
});

const GLOSSAR_FELDER = () => ({
  title: fields.slug({ name: { label: 'Titel' }, slug: { label: 'Adresse (Dateiname)' } }),
  term: pflicht('Begriff', 'Kurzform für Listen und Links, z. B. GRZ'),
  short: pflicht('Kurzdefinition', 'Ein Satz für die Übersicht', { multiline: true, max: 240 }),
  description: pflicht('Beschreibung', 'Meta-Description für Suchmaschinen, 140–160 Zeichen', { multiline: true, min: 100, max: 170 }),
  translationKey: schluessel('Übersetzungsschlüssel', 'Verbindet DE und EN, z. B. abstandsflaeche'),
  updatedAt: fields.date({ label: 'Aktualisiert am', defaultValue: { kind: 'today' } }),
  legal: fields.checkbox({ label: 'Rechtshinweis zeigen' }),
  draft: fields.checkbox({ label: 'Entwurf' }),
  content: fields.mdx({ label: 'Text', extension: 'mdx', components: BAUSTEINE }),
});

const blog = (lang: Sprache) =>
  collection({
    label: `Blog · ${SPRACHEN[lang]}`,
    path: `inhalt/blog/${lang}/*`,
    // Vorschau-Knopf im Editor: Seite so, wie sie veröffentlicht aussieht (app/keystatic-vorschau, auch Entwürfe)
    previewUrl: `/keystatic-vorschau/${lang}/blog/{slug}`,
    slugField: 'title',
    format: { contentField: 'content' },
    entryLayout: 'content',
    columns: ['title', 'publishedAt'],
    schema: BLOG_FELDER(lang),
  });
const glossar = (lang: Sprache) =>
  collection({
    label: `Glossar · ${SPRACHEN[lang]}`,
    path: `inhalt/glossar/${lang}/*`,
    // Vorschau-Knopf im Editor: Seite so, wie sie veröffentlicht aussieht (app/keystatic-vorschau, auch Entwürfe)
    previewUrl: `/keystatic-vorschau/${lang}/glossar/{slug}`,
    slugField: 'title',
    format: { contentField: 'content' },
    entryLayout: 'content',
    schema: GLOSSAR_FELDER(),
  });

/** Angaben für Impressum, Datenschutz und Kontakt (inhalt/recht.json, gelesen von inhalt/recht.ts) */
const anbieter = singleton({
  label: 'Anbieter und Rechtliches',
  path: 'inhalt/recht',
  format: { data: 'json' },
  schema: {
    name: pflicht('Name des Anbieters'),
    strasse: pflicht('Straße und Hausnummer'),
    ort: pflicht('PLZ und Ort'),
    land: pflicht('Land'),
    email: fields.text({
      label: 'E-Mail',
      description: 'Pflichtangabe im Impressum (§ 5 DDG); ohne E-Mail bricht das Veröffentlichen ab',
      validation: { isRequired: true, pattern: { regex: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, message: 'Gültige E-Mail-Adresse eingeben' } },
    }),
    telefon: text('Telefon', 'Optional'),
    ustId: text('USt-IdNr.', 'Optional'),
    stand: pflicht('Stand der Rechtstexte', 'z. B. November 2026'),
  },
});

export default config({
  storage: { kind: 'local' },
  ui: {
    brand: { name: 'PLOTRA Website' },
    navigation: { Blog: ['blogDe', 'blogEn'], Glossar: ['glossarDe', 'glossarEn'], Einstellungen: ['anbieter'] },
  },
  singletons: { anbieter },
  collections: {
    blogDe: blog('de'),
    blogEn: blog('en'),
    glossarDe: glossar('de'),
    glossarEn: glossar('en'),
  },
});
