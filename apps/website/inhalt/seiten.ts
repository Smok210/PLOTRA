/* Seitenbaum und Ziele der Knöpfe. Die Adressen von Website und App stehen nur hier. */

export const WEBSITE_URL = 'https://plotra.ai';

/**
 * Suchmaschinen-Freigabe. Solange false: noindex/nofollow per Meta-Tag und X-Robots-Tag, robots.txt ohne Sitemap.
 * Bei Freigabe zusätzlich die Zeile „X-Robots-Tag“ in public/.htaccess entfernen.
 */
export const SUCHMASCHINEN_FREIGEGEBEN = false;
export const APP_URL = 'https://app.plotra.ai/'; // „Kostenlos testen“
export const ANMELDEN_URL = 'https://app.plotra.ai/'; // „Anmelden“; eigenen Pfad eintragen, falls die App einen hat
export const REGISTRIEREN_URL = 'https://app.plotra.ai/signup'; // „Registrieren“ oben rechts im Kopf (App-Route /signup)
export const KONTAKT_URL = '/unternehmen/kontakt/';
/**
 * Newsletter-Anmeldung (Double-Opt-in) in der App-API. Solange die App nur auf Staging läuft, nimmt die Staging-API die
 * Anmeldungen an; mit dem Start von app.plotra.ai auf https://app.plotra.ai/api/newsletter umstellen.
 */
export const NEWSLETTER_API = 'https://staging.plotra.ai/api/newsletter';

export type Eintrag = { name: string; zeichen?: string; zeile?: string; href: string };

export const PRODUKT: Eintrag[] = [
  { name: 'Grundstück', zeichen: 'grundstueck', zeile: 'Adresse oder Flurstück, Umgebung, Karten', href: '/produkt/grundstueck/' },
  { name: 'Baukörper', zeichen: 'baukoerper', zeile: 'Generieren oder zeichnen, Bauformen, Parken', href: '/produkt/baukoerper/' },
  { name: 'Grundrisse', zeichen: 'grundrisse', zeile: 'Anpassbar, in Echtzeit geprüft', href: '/produkt/grundrisse/' },
  { name: 'Auswerten', zeichen: 'auswerten', zeile: 'Kennzahlen, Abstandsflächen, Sonne, Varianten', href: '/produkt/auswerten/' },
  { name: 'Export', zeichen: 'export', zeile: 'Präsentationsblätter und Dateien zur Weiterbearbeitung', href: '/produkt/export/' },
];

export const LOESUNGEN: Eintrag[] = [
  { name: 'Für Architekturbüros', zeichen: 'buero', zeile: 'Akquise, Machbarkeitsstudie, Variantenvergleich', href: '/loesungen/architekturbueros/' },
  { name: 'Für Projektentwicklung', zeichen: 'entwicklung', zeile: 'Grundstücke früh einschätzen', href: '/loesungen/projektentwicklung/' },
  { name: 'Für Stadtplanung und Kommunen', zeichen: 'stadt', zeile: 'Dichte und Abstände im Quartier prüfen', href: '/loesungen/stadtplanung-kommunen/' },
];

export const RESSOURCEN: Eintrag[] = [
  { name: 'Blog', href: '/de/blog/' },
  { name: 'Glossar', href: '/de/glossar/' },
];

export const UNTERNEHMEN: Eintrag[] = [
  { name: 'Kontakt und Demo-Termin', href: KONTAKT_URL },
];

export const RECHT: Eintrag[] = [
  { name: 'Impressum', href: '/impressum/' },
  { name: 'Datenschutz', href: '/datenschutz/' },
];

/* Die vier Schritte in ihrer Reihenfolge, für Schrittleiste und „Davor / Danach“. */
export const SCHRITTE = PRODUKT.slice(0, 4);

/* Englische Seiten (29.11.2026): Begriffe wie in der App (Plot, Massing, Floor plans, Review, Export). */
export const PRODUKT_EN: Eintrag[] = [
  { name: 'Plot', zeichen: 'grundstueck', zeile: 'Address or parcel, surroundings, maps', href: '/en/product/plot/' },
  { name: 'Massing', zeichen: 'baukoerper', zeile: 'Generate or draw, building types, parking', href: '/en/product/massing/' },
  { name: 'Floor plans', zeichen: 'grundrisse', zeile: 'Editable, checked in real time', href: '/en/product/floor-plans/' },
  { name: 'Review', zeichen: 'auswerten', zeile: 'Statistics, setback areas, sun, scenarios', href: '/en/product/review/' },
  { name: 'Export', zeichen: 'export', zeile: 'Presentation sheets and files for further work', href: '/en/product/export/' },
];
export const LOESUNGEN_EN: Eintrag[] = [
  { name: 'For architects', zeichen: 'buero', zeile: 'Acquisition, feasibility study, comparing scenarios', href: '/en/solutions/architects/' },
  { name: 'For developers', zeichen: 'entwicklung', zeile: 'Assess plots early', href: '/en/solutions/developers/' },
  { name: 'For urban planning and municipalities', zeichen: 'stadt', zeile: 'Check density and setbacks in the neighbourhood', href: '/en/solutions/municipalities/' },
];
export const KONTAKT_URL_EN = '/en/contact/';
export const produkt = (lang: 'de' | 'en') => (lang === 'en' ? PRODUKT_EN : PRODUKT);
export const loesungen = (lang: 'de' | 'en') => (lang === 'en' ? LOESUNGEN_EN : LOESUNGEN);
