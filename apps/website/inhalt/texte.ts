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
    kostenlos: 'Kostenlos testen',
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
    blogSatz: 'Articles on massing studies, feasibility and parametric floor plans – for architects, developers and municipalities.',
    blogBeschreibung: 'Articles on massing studies, feasibility studies and parametric floor plan generation: FAR, unit mix, net-to-gross and German building regulations explained.',
    alle: 'All',
    themen: 'Topics',
    seite: 'Page',
    weiter: 'Next',
    zurueck: 'Previous',
    seitenNav: 'Pages',
    keineArtikel: 'The first English articles are on their way.',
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
      `This article is not legal advice. Last reviewed: ${stand}. State law, local bylaws and zoning plans vary – the local building authority has the final say.`,
    glossar: 'Glossary',
    glossarTitel: 'Glossary',
    glossarSatz: 'Key terms from zoning, area calculation and floor plan design – with their German equivalents.',
    glossarBeschreibung: 'Glossary for massing and floor plan studies: FAR, site coverage, gross floor area, net-to-gross, unit mix and German terms like GRZ and Abstandsfläche explained.',
    imGlossar: 'All terms',
    begriffStand: 'Last reviewed',
    nurAndere: {
      artikel: 'This article is available in German only.',
      seite: 'This page is available in German only. Here is our English content.',
      zurueck: 'Read the German version',
    },
    feed: 'RSS feed',
    kostenlos: 'Try for free',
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
