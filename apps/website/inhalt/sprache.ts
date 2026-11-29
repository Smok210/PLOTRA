/* Sprachen der Website und die Seitenpaare Deutsch ↔ Englisch (29.11.2026). Server- und clienttauglich. */
export type Sprache = 'de' | 'en';

/** w(lang)('Deutsch', 'English') für Server-Bausteine */
export const w = (lang: Sprache) => (de: string, en: string) => (lang === 'en' ? en : de);

/** Feste Seiten in beiden Sprachen; die Sprachwahl führt jeweils zum Gegenstück */
export const SEITENPAARE: [string, string][] = [
  ['/', '/en/'],
  ['/produkt/grundstueck/', '/en/product/plot/'],
  ['/produkt/baukoerper/', '/en/product/massing/'],
  ['/produkt/grundrisse/', '/en/product/floor-plans/'],
  ['/produkt/auswerten/', '/en/product/review/'],
  ['/produkt/export/', '/en/product/export/'],
  ['/loesungen/architekturbueros/', '/en/solutions/architects/'],
  ['/loesungen/projektentwicklung/', '/en/solutions/developers/'],
  ['/loesungen/stadtplanung-kommunen/', '/en/solutions/municipalities/'],
  ['/preise/', '/en/pricing/'],
  ['/unternehmen/kontakt/', '/en/contact/'],
];
