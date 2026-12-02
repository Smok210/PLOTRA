/* Feste Beschriftungen von Blog, Glossar, Kopf- und Fußzeile je Sprache. */
import type { Sprache } from './blog';

export const TEXTE = {
  de: {
    locale: 'de_DE',
    datumsformat: 'de-DE',
    start: 'Startseite',
    blog: 'Blog',
    blogTitel: 'Blog',
    blogSatz: 'Fachartikel zu Bebauungsstudie, Baurecht und parametrischen Grundrissen – für Architektur, Projektentwicklung und Kommunen.',
    blogBeschreibung: 'Fachartikel zu Volumenstudie, Machbarkeitsstudie, Baurecht und parametrischen Grundrissen: GRZ, GFZ, Abstandsflächen und Wohnungsmix verständlich erklärt.',
    alle: 'Alle',
    themen: 'Themen',
    seite: 'Seite',
    weiter: 'Weiter',
    zurueck: 'Zurück',
    seitenNav: 'Seiten',
    keineArtikel: 'Hier erscheinen bald die ersten Artikel.',
    lesezeit: (n: number) => `${n} Min. Lesezeit`,
    veroeffentlicht: 'Veröffentlicht',
    aktualisiert: 'Aktualisiert',
    von: 'von',
    inhalt: 'Inhalt',
    faq: 'Häufige Fragen',
    verwandt: 'Weiterlesen',
    hauptseite: 'Übersichtsartikel',
    zurHauptseite: 'Zum Übersichtsartikel',
    entwurf: 'Entwurf – nicht veröffentlicht',
    rechtshinweis: (stand: string) =>
      `Dieser Artikel ist keine Rechtsberatung. Stand: ${stand}. Landesrecht, Satzungen und Bebauungspläne weichen im Einzelfall ab – verbindlich ist die Auskunft der zuständigen Bauaufsichtsbehörde.`,
    glossar: 'Glossar',
    glossarTitel: 'Glossar',
    glossarSatz: 'Die wichtigsten Begriffe aus Bebauungsplan, Flächenberechnung und Grundrissplanung, kurz erklärt.',
    glossarBeschreibung: 'Glossar für Bebauungsstudie und Grundrissplanung: GRZ, GFZ, BGF, NUF, Abstandsfläche, Baugrenze, Gebäudeklasse, Wohnungsmix und mehr – kurz erklärt.',
    imGlossar: 'Alle Begriffe',
    begriffStand: 'Stand',
    nurAndere: {
      artikel: 'Dieser Artikel ist nur auf Englisch verfügbar.',
      seite: 'Diese Seite ist nur auf Englisch verfügbar.',
      zurueck: 'Englische Fassung lesen',
    },
    feed: 'RSS-Feed',
    kostenlos: 'Kostenlos starten',
    anmelden: 'Anmelden',
    demo: 'Demo-Termin vereinbaren',
    sprache: 'Sprache',
    brotkrumen: 'Brotkrumen',
  },
  en: {
    locale: 'en_US',
    datumsformat: 'en-GB',
    start: 'Home',
    blog: 'Blog',
    blogTitel: 'Blog',
    blogSatz: 'Massing, floor plans and building codes, explained for architects, developers and municipalities.',
    blogBeschreibung: 'Massing studies, generative floor plans and German building codes explained: FAR, site coverage, unit mix, net-to-gross.',
    alle: 'All',
    themen: 'Topics',
    seite: 'Page',
    weiter: 'Next',
    zurueck: 'Previous',
    seitenNav: 'Pages',
    keineArtikel: 'English articles are on their way.',
    lesezeit: (n: number) => `${n} min read`,
    veroeffentlicht: 'Published',
    aktualisiert: 'Updated',
    von: 'by',
    inhalt: 'Contents',
    faq: 'Frequently asked questions',
    verwandt: 'Read next',
    hauptseite: 'Guide',
    zurHauptseite: 'Go to the guide',
    entwurf: 'Draft – not published',
    rechtshinweis: (stand: string) =>
      `Not legal advice. Last reviewed: ${stand}. State law, bylaws and zoning plans vary; the local building authority decides.`,
    glossar: 'Glossary',
    glossarTitel: 'Glossary',
    glossarSatz: 'Zoning, area and floor plan terms, with their German equivalents.',
    glossarBeschreibung: 'Massing and floor plan terms explained: FAR, site coverage, gross floor area, net-to-gross, unit mix, plus German terms like GRZ and Abstandsfläche.',
    imGlossar: 'All terms',
    begriffStand: 'Last reviewed',
    nurAndere: {
      artikel: 'This article is in German only.',
      seite: 'This page is in German only. Our English articles are below.',
      zurueck: 'Read the German version',
    },
    feed: 'RSS feed',
    kostenlos: 'Start for free',
    anmelden: 'Sign in',
    demo: 'Book a demo',
    sprache: 'Language',
    brotkrumen: 'Breadcrumb',
  },
} as const;

export function texte(lang: Sprache) {
  return TEXTE[lang];
}

export function datumText(lang: Sprache, iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(TEXTE[lang].datumsformat, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
