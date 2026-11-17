/*
 * Inhalte der drei Lösungsseiten. Je Seite eine Hauptzeile in der Sprache der Zielgruppe, drei Situationen
 * aus deren Arbeit (je mit echter App-Aufnahme und den Werten dazu) und ein vertiefendes Stück.
 * Zahlen aus dem Beispielprojekt Leipziger Straße 1, Dresden (inhalt/beispiel.ts, PRODUCT.md).
 */

export type Bildquelle = { art: 'flaeche' | 'flaecheUi' | 'blatt' | 'szene'; name: string };
export type Lage = { titel: string; text: string; bild: Bildquelle; alt: string; werte: [string, string][] };
export type Loesung = {
  slug: string;
  zeichen: string;
  titel: string;
  hauptzeile: string;
  beschreibung: string;
  satz: string;
  lagen: Lage[];
  vertiefung: { stueck: 'laermregel' | 'vergleich' | 'sonne'; titel: string; satz: string };
  /** Werteleiste: ein dunkles Band mit großen Werten aus dem Beispiel */
  leiste: { titel: string; satz: string; zeilen: { name: string; zusatz?: string; werte: [string, string][] }[] };
  abschluss: string;
};

export const LOESUNGSSEITEN: Loesung[] = [
  {
    slug: 'architekturbueros',
    zeichen: 'buero',
    titel: 'Für Architekturbüros',
    hauptzeile: 'Die Machbarkeitsstudie vor dem Erstgespräch.',
    beschreibung: 'PLOTRA für Architekturbüros: Akquise, Machbarkeitsstudie und Grundrisse mit Wohnungsmix, geprüft nach Landesbauordnung, als Blatt für das Gespräch mit dem Bauherrn.',
    satz: 'Adresse eingeben, Baukörper generieren, Grundrisse prüfen. Im Beispiel stehen GFZ 3,08 und 108 Wohnungen auf einem Blatt.',
    lagen: [
      {
        titel: 'Akquise',
        text: 'Zum Erstgespräch liegt ein Blatt auf dem Tisch: Baukörper, GFZ, Wohnungszahl. Vier Blätter je Variante, A3 oder A4.',
        bild: { art: 'blatt', name: 'grundriss' },
        alt: 'PLOTRA, Präsentationsblatt 04 Grundriss mit Wohnungen nach Zimmerzahl und Tabelle der Wohnungen im 1. Obergeschoss',
        werte: [['Grundstück', '3.566 m²'], ['GFZ', '3,08'], ['Wohnungen', '108'], ['Blätter', '4 je Variante']],
      },
      {
        titel: 'Machbarkeitsstudie',
        text: 'GFZ, GRZ, BGF, Wohnungsmix und Stellplätze aus einem Modell, die Abstandsflächen geprüft. Die Zahlen gehen als XLSX an den Bauherrn.',
        bild: { art: 'flaeche', name: 'kennzahlen' },
        alt: 'PLOTRA im Schritt Auswerten: Blockrand mit violett umrandeten Abstandsflächen',
        werte: [['BGF', '10.965 m²'], ['NUF', '8.471 m²'], ['GRZ', '0,62'], ['Konfliktfläche', '0 m²']],
      },
      {
        titel: 'Entwurfsbeginn',
        text: 'Typengrundrisse je Hausabschnitt mit Wänden, Türen und Möbeln. Die gewählte Variante geht als DXF oder 3DM ins CAD.',
        bild: { art: 'flaeche', name: 'grundrisse' },
        alt: 'PLOTRA im Schritt Grundrisse: Geschossgrundriss des Blockrands im 3. Obergeschoss',
        werte: [['Wohnungen', '108'], ['Mittlere Größe', '62 m²'], ['Landesrecht', 'SächsBO'], ['Export', 'DXF, 3DM']],
      },
    ],
    vertiefung: { stueck: 'laermregel', titel: 'Der Straßenlärm entscheidet mit, wo geschlafen wird.', satz: 'Landesrecht aus dem Standort, Straßenlärm aus der Lärmkarte. Der Grundriss folgt beidem.' },
    leiste: {
      titel: 'Was auf dem Blatt zum Erstgespräch steht.',
      satz: 'Variante 1 des Beispiels, so wie sie Blatt 01 und 02 zeigen.',
      zeilen: [
        { name: 'Flächen', zusatz: 'Blockrand', werte: [['Grundstück', '3.566 m²'], ['GFZ', '3,08'], ['GRZ', '0,62'], ['BGF', '10.965 m²'], ['NUF', '8.471 m²']] },
        { name: 'Wohnungen', zusatz: 'nach Zimmern', werte: [['1 Zimmer', '24'], ['2 Zimmer', '44'], ['3 Zimmer', '36'], ['4 Zimmer', '4']] },
      ],
    },
    abschluss: 'Das nächste Erstgespräch mit Blatt.',
  },
  {
    slug: 'projektentwicklung',
    zeichen: 'entwicklung',
    titel: 'Für Projektentwicklung',
    hauptzeile: 'Vor dem Ankauf wissen, was das Grundstück trägt.',
    beschreibung: 'PLOTRA für die Projektentwicklung: Grundstücke früh einschätzen, BGF und Wohnungszahl je Bauform, Varianten im Vergleich.',
    satz: 'BGF, Wohnungszahl und Stellplätze für mehrere Bauformen, bevor ein Planer beauftragt ist.',
    lagen: [
      {
        titel: 'Ankaufsprüfung',
        text: 'Adresse eingeben, Ziel-GFZ setzen: BGF und Wohnungszahl stehen, bevor ein Planer beauftragt ist.',
        bild: { art: 'flaeche', name: 'generator' },
        alt: 'PLOTRA im Schritt Baukörper: generierter Blockrand auf dem Grundstück in Dresden',
        werte: [['Ziel-GFZ', '3,0'], ['Erreicht', '3,08'], ['BGF', '10.965 m²'], ['Wohnungen', '108']],
      },
      {
        titel: 'Variantenstudie',
        text: 'Dichte, Wohnungsmix und Stellplätze in mehreren Varianten. Im Beispiel: 108 Wohnungen im Blockrand, 90 in Zeilen.',
        bild: { art: 'szene', name: '2' },
        alt: '3D-Szene aus PLOTRA: Blockrand auf dem Beispielgrundstück in Dresden',
        werte: [['Blockrand', '108 Wohnungen'], ['Zeilen', '90 Wohnungen'], ['Stellplätze', '30 und 27']],
      },
      {
        titel: 'Abstimmung',
        text: 'Ein Blatt für Planer und Amt: Baukörper, Kennzahlen, Abstandsflächen.',
        bild: { art: 'blatt', name: 'grundriss' },
        alt: 'PLOTRA, Präsentationsblatt 04 Grundriss',
        werte: [['GFZ', '3,08'], ['GRZ', '0,62'], ['Abstandsflächen', '0 m² Konflikt']],
      },
    ],
    vertiefung: { stueck: 'vergleich', titel: 'Blockrand gegen Zeilen, Zahl für Zahl.', satz: 'Eine Variante ist Referenz, deutliche Abweichungen sind hervorgehoben.' },
    leiste: {
      titel: 'Von 3.566 m² Grundstück zu 8.471 m² Nutzfläche.',
      satz: 'Der Weg der Zahlen im Beispiel, ohne Planer und ohne Tabelle.',
      zeilen: [
        { name: 'Variante 1', zusatz: 'Blockrand', werte: [['Grundstück', '3.566 m²'], ['Ziel-GFZ', '3,0'], ['Erreicht', '3,08'], ['BGF', '10.965 m²'], ['NUF', '8.471 m²']] },
      ],
    },
    abschluss: 'Wie viel BGF steckt in Ihrem nächsten Grundstück?',
  },
  {
    slug: 'stadtplanung-kommunen',
    zeichen: 'stadt',
    titel: 'Für Stadtplanung und Kommunen',
    hauptzeile: 'Am Modell sehen, welche Dichte ein Grundstück verträgt.',
    beschreibung: 'PLOTRA für Stadtplanung und Kommunen: Dichte, Abstandsflächen und Schatten im Quartier prüfen, Varianten im Gremium zeigen.',
    satz: 'Abstandsflächen, GRZ, GFZ und Schatten für Varianten nebeneinander, an der echten Nachbarbebauung.',
    lagen: [
      {
        titel: 'Vorschläge einschätzen',
        text: 'Einen Vorschlag nachbauen und ablesen: Abstandsflächen, GRZ, GFZ, Geschosse.',
        bild: { art: 'flaeche', name: 'kennzahlen' },
        alt: 'PLOTRA im Schritt Auswerten: Blockrand mit Abstandsflächen im Quartier',
        werte: [['Abstandsflächen', '24 geprüft'], ['Konfliktfläche', '0 m²'], ['GRZ', '0,62'], ['GFZ', '3,08']],
      },
      {
        titel: 'Rahmen testen',
        text: 'Varianten mit unterschiedlicher Dichte nebeneinander, bevor Festsetzungen formuliert werden.',
        bild: { art: 'flaeche', name: 'generator' },
        alt: 'PLOTRA im Schritt Baukörper: Generator mit Ziel-GFZ, der Blockrand im Quartier',
        werte: [['Blockrand', 'GFZ 3,08, 5 Geschosse'], ['Zeilen', 'GFZ 2,50, 6 Geschosse'], ['Karten am Ort', '13']],
      },
      {
        titel: 'Im Gremium zeigen',
        text: 'Vier Blätter je Variante mit Szene, Lageplan und Kennzahlen.',
        bild: { art: 'szene', name: '4' },
        alt: '3D-Szene aus PLOTRA: ausgewerteter Blockrand im Quartier',
        werte: [['Blätter', '4 je Variante'], ['Format', 'A3 oder A4, PDF']],
      },
    ],
    vertiefung: { stueck: 'sonne', titel: '21. Juni, 18 Uhr: wohin der Schatten fällt.', satz: 'Schatten für jeden Tag und jede Stunde, auf die echte Nachbarbebauung.' },
    leiste: {
      titel: 'Zwei Dichten auf demselben Grundstück.',
      satz: 'Blockrand und Zeilen im Beispiel, nebeneinander gemessen.',
      zeilen: [
        { name: 'Variante 1', zusatz: 'Blockrand', werte: [['Geschosse', '5'], ['GFZ', '3,08'], ['GRZ', '0,62'], ['Konfliktfläche', '0 m²']] },
        { name: 'Variante 2', zusatz: 'Zeilen', werte: [['Geschosse', '6'], ['GFZ', '2,50'], ['BGF', '8.897 m²']] },
      ],
    },
    abschluss: 'Ein Grundstück aus dem Quartier reicht zum Ausprobieren.',
  },
];
