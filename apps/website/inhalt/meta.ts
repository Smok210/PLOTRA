/* Meta-Angaben für Blog und Glossar: Canonical, hreflang, OpenGraph, Twitter. */
import type { Metadata } from 'next';
import type { Sprache } from './blog';
import { TEXTE } from './texte';
import { WEBSITE_URL } from './seiten';

export const absolut = (pfad: string) => `${WEBSITE_URL}${pfad}`;
export const OG_BILD: Record<Sprache, string> = { de: '/og/plotra-de.png', en: '/og/plotra-en.png' };

type Angaben = {
  lang: Sprache;
  pfad: string;
  titel: string;
  beschreibung: string;
  /** Pfade der echten Gegenstücke je Sprache (nur wenn es sie gibt) */
  gegenstueck?: string;
  artikel?: { veroeffentlicht: string; aktualisiert: string; autor: string; schlagworte: string[] };
  noindex?: boolean;
  /** eigenes Vorschaubild (Pfad, 1200 × 630) und Beschreibung */
  bild?: { url: string; alt: string };
};

/**
 * Self-referencing Canonical. hreflang nur bei echtem Gegenstück; x-default zeigt dann auf die englische Fassung,
 * ohne Gegenstück auf die Seite selbst.
 */
export function meta({ lang, pfad, titel, beschreibung, gegenstueck, artikel, noindex, bild: eigenes }: Angaben): Metadata {
  const sprachen: Record<string, string> = { [lang]: pfad };
  if (gegenstueck) sprachen[lang === 'de' ? 'en' : 'de'] = gegenstueck;
  sprachen['x-default'] = gegenstueck ? (lang === 'en' ? pfad : gegenstueck) : pfad;

  const bild = { url: eigenes?.url ?? OG_BILD[lang], width: 1200, height: 630, alt: eigenes?.alt ?? 'PLOTRA' };
  return {
    title: titel,
    description: beschreibung,
    keywords: artikel?.schlagworte,
    alternates: {
      canonical: pfad,
      languages: sprachen,
      types: { 'application/rss+xml': [{ url: `/${lang}/blog/feed.xml`, title: `PLOTRA ${TEXTE[lang].blog}` }] },
    },
    openGraph: {
      type: artikel ? 'article' : 'website',
      siteName: 'PLOTRA',
      locale: TEXTE[lang].locale,
      url: pfad,
      title: titel,
      description: beschreibung,
      images: [bild],
      ...(artikel ? { publishedTime: artikel.veroeffentlicht, modifiedTime: artikel.aktualisiert, authors: [artikel.autor] } : {}),
    },
    twitter: { card: 'summary_large_image', title: titel, description: beschreibung, images: [bild.url] },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
  };
}
