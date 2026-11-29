/*
 * Beispielstudie „Leipziger Straße 1, Dresden“ (Flurstücke 848/a, 849/a, 849), Variante 1, gerechnet am 27.11.2026
 * in der App: U-Form mit Höhenstaffelung IV bis VIII, Hochpunkt (VIII) an der Südostecke zur breiten Straße (Regel seit
 * 28.11.2026, Blätter neu aufgenommen), Gewerbe im Erdgeschoss, Tiefgarage. Werte nach den Blättern
 * „Grundstückspotenzial“, „Flächen und Wohnungen“, „Abstandsflächen“ (public/img/app-neu/blatt-*.jpg). Stellplätze nach der
 * Stellplatzsatzung Dresden mit ÖPNV-Minderung und zwei Carsharing-Plätzen (Generator mit parkingDemand, 28.11.2026).
 * Einzige Quelle für Startseite und Exportseite; Geometrie der Zeichnung in komponenten/neu/studie-daten.ts.
 */

/* Wohnungsmix (Blatt „Flächen und Wohnungen“): Zimmer, Anzahl, Anteil in Prozent, Farbe (apt-1 … apt-4 aus packages/marke). */
export const WOHNUNGSMIX: [string, number, number, string][] = [
  ['1 Zimmer', 7, 7, '#D3E1F4'],
  ['2 Zimmer', 43, 43, '#B0C9EB'],
  ['3 Zimmer', 39, 39, '#8AADDD'],
  ['4 Zimmer', 11, 11, '#6590CC'],
];

export const KENNZAHLEN = {
  adresse: 'Leipziger Straße 1, Dresden',
  flurstueck: '848/a +2',
  gemarkung: 'Neustadt',
  grundstueck: '3.566 m²',
  gfz: '2,97',
  grz: '0,57',
  bgf: '10.581 m²',
  nuf: '8.329 m²',
  nufAnteil: '79 %',
  wohnungen: '100',
  wohnungMittel: '67 m²',
  geschosse: 'IV–VIII',
  stellplaetze: '59',
  stellplatzBedarf: '46',
  abstandsflaechen: '18',
  bebaut: '2.031 m²',
  lage: '51,0638° N · 13,7358° O',
} as const;

/* Wohnungsmix mit mittlerer Größe: Typ, Anzahl, Anteil %, Ø m² */
const MITTLERE_GROESSE = ['45,3', '55,8', '75,7', '92,0'];
export const MIX_GROESSEN: [string, number, number, string][] = WOHNUNGSMIX.map(([typ, anzahl, anteil], i) => [typ.replace(' Zimmer', '-Zi.'), anzahl, anteil, MITTLERE_GROESSE[i]]);
/** größter Anteil im Mix: Bezug für die Balkenlängen */
export const MIX_MAX = Math.max(...WOHNUNGSMIX.map(([, , anteil]) => anteil));

/* Englische Fassung (29.11.2026): dieselben Werte im englischen Zahlenformat, Begriffe wie in der App (Quellsprache Englisch:
 * Plot, GFA, NIA, FAR, Units, Parking spots). */
export const KENNZAHLEN_EN: { [K in keyof typeof KENNZAHLEN]: string } = {
  adresse: 'Leipziger Straße 1, Dresden',
  flurstueck: '848/a +2',
  gemarkung: 'Neustadt',
  grundstueck: '3,566 m²',
  gfz: '2.97',
  grz: '0.57',
  bgf: '10,581 m²',
  nuf: '8,329 m²',
  nufAnteil: '79 %',
  wohnungen: '100',
  wohnungMittel: '67 m²',
  geschosse: 'IV–VIII',
  stellplaetze: '59',
  stellplatzBedarf: '46',
  abstandsflaechen: '18',
  bebaut: '2,031 m²',
  lage: '51.0638° N · 13.7358° E',
};
const MITTLERE_GROESSE_EN = ['45.3', '55.8', '75.7', '92.0'];
export const MIX_GROESSEN_EN: [string, number, number, string][] = WOHNUNGSMIX.map(([typ, anzahl, anteil], i) => [typ.replace(' Zimmer', '-room'), anzahl, anteil, MITTLERE_GROESSE_EN[i]]);
export const kennzahlen = (lang: 'de' | 'en') => (lang === 'en' ? KENNZAHLEN_EN : KENNZAHLEN);
export const mixGroessen = (lang: 'de' | 'en') => (lang === 'en' ? MIX_GROESSEN_EN : MIX_GROESSEN);
