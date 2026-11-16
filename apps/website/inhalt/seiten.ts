/* Seitenbaum und Ziele der Knöpfe. Die Adressen von Website und App stehen nur hier. */

export const WEBSITE_URL = 'https://plotra.ai';

/**
 * Suchmaschinen-Freigabe. Solange false: noindex/nofollow per Meta-Tag und X-Robots-Tag, robots.txt ohne Sitemap.
 * Bei Freigabe zusätzlich die Zeile „X-Robots-Tag“ in public/.htaccess entfernen.
 */
export const SUCHMASCHINEN_FREIGEGEBEN = false;
export const APP_URL = 'https://app.plotra.ai/'; // „Kostenlos testen“
export const ANMELDEN_URL = 'https://app.plotra.ai/'; // „Anmelden“; eigenen Pfad eintragen, falls die App einen hat
export const KONTAKT_URL = '/unternehmen/kontakt/';

export type Eintrag = { name: string; zeichen?: string; zeile?: string; href: string };

export const PRODUKT: Eintrag[] = [
  { name: 'Grundstück', zeichen: 'grundstueck', zeile: 'Adresse oder Flurstück, Karte, Gelände, Umgebung', href: '/produkt/grundstueck/' },
  { name: 'Baukörper', zeichen: 'baukoerper', zeile: 'Generieren oder zeichnen, Bauformen, Parken', href: '/produkt/baukoerper/' },
  { name: 'Grundrisse', zeichen: 'grundrisse', zeile: 'Geschossplan aus der Wohnungsteilung', href: '/produkt/grundrisse/' },
  { name: 'Auswerten', zeichen: 'auswerten', zeile: 'Kennzahlen, Abstände, Brandschutz, B-Plan, Sonne', href: '/produkt/auswerten/' },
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
  { name: 'Beispielprojekte', href: '/ressourcen/beispielprojekte/' },
  { name: 'Hilfe und Anleitungen', href: '/ressourcen/hilfe/' },
  { name: 'Neuigkeiten', href: '/ressourcen/neuigkeiten/' },
];

export const UNTERNEHMEN: Eintrag[] = [
  { name: 'Über uns', href: '/unternehmen/ueber-uns/' },
  { name: 'Kontakt und Demo-Termin', href: KONTAKT_URL },
];

export const RECHT: Eintrag[] = [
  { name: 'Impressum', href: '/impressum/' },
  { name: 'Datenschutz', href: '/datenschutz/' },
  { name: 'AGB', href: '/agb/' },
];

/* Die vier Schritte in ihrer Reihenfolge, für Schrittleiste und „Davor / Danach“. */
export const SCHRITTE = PRODUKT.slice(0, 4);
