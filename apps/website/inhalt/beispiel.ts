/* Werte des Beispielprojekts „Leipziger Straße 1, Dresden“ (Variante 1, Blockrand), so wie die App und ihre Blätter sie zeigen. */

export type Zeile = [string, string];
export type Szenenschritt = { name: string; href: string; zeilen: Zeile[]; bild?: boolean };

/* Die vier Zustände der Szene: Reihenfolge wie die Bilder public/img/start/szene-1 bis szene-4. */
export const SZENEN: Szenenschritt[] = [
  { name: 'Grundstück', href: '/produkt/grundstueck/', zeilen: [['Fläche', '3.566 m²'], ['Flurstücke', '3'], ['Karten', 'Lärm, Hochwasser']] },
  { name: 'Baukörper', href: '/produkt/baukoerper/', zeilen: [['Bauform', 'Blockrand'], ['Geschosse', '5'], ['BGF', '10.965 m²']] },
  { name: 'Grundrisse', href: '/produkt/grundrisse/', bild: true, zeilen: [['Wohnungen', '1 bis 4 Zimmer'], ['Landesbauordnung', 'geprüft']] },
  { name: 'Auswerten', href: '/produkt/auswerten/', zeilen: [['GFZ', '3,08'], ['GRZ', '0,62'], ['Abstandsflächen', 'in Ordnung']] },
];

/* Wohnungsmix der Variante 1 nach Blatt 02: Zimmer, Anzahl, Anteil in Prozent, Farbe. */
export const WOHNUNGSMIX: [string, number, number, string][] = [
  ['1 Zimmer', 24, 22, '#E6E0F4'],
  ['2 Zimmer', 44, 41, '#C9BEE6'],
  ['3 Zimmer', 36, 33, '#9C8AD0'],
  ['4 Zimmer', 4, 4, '#5B4BA3'],
];

/* Kennwert, Variante 1, Balkenlänge in Prozent, Variante 2, Balkenlänge. Die Längen stehen im Verhältnis der Werte. */
export const VERGLEICH: [string, string, number, string, number][] = [
  ['GFZ', '3,08', 100, '2,50', 81],
  ['BGF', '10.965 m²', 100, '8.897 m²', 81],
];
