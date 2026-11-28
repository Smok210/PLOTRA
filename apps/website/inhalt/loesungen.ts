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
};

export const LOESUNGSSEITEN: Loesung[] = [
  {
    slug: 'architekturbueros',
    zeichen: 'buero',
    titel: 'Für Architekturbüros',
    hauptzeile: 'Machbarkeit vor dem Erstgespräch.',
    beschreibung: 'PLOTRA für Architekturbüros: Akquise, Machbarkeitsstudie und Grundrisse mit Wohnungsmix, geprüft nach Bauordnung (Sachsen, Bayern, sonst MBO), als Blatt für das Gespräch mit dem Bauherrn.',
    satz: 'Adresse eingeben, Baukörper generieren, Grundrisse prüfen. Im Beispiel stehen GFZ 2,97 und 100 Wohnungen auf einem Blatt.',
    lagen: [
      {
        titel: 'Akquise',
        text: 'Zum Erstgespräch liegt ein Blatt auf dem Tisch: Baukörper, GFZ, Wohnungszahl. Sieben Blätter je Variante, A3 oder A4.',
        bild: { art: 'blatt', name: 'grundriss' },
        alt: 'PLOTRA, Blatt 05 Grundriss aus dem Grundstücksexposé: Geschoss der U-Form mit Wohnungen nach Zimmerzahl und Flächen',
        werte: [['Grundstück', '3.566 m²'], ['GFZ', '2,97'], ['Wohnungen', '100'], ['Blätter', '7 je Variante']],
      },
      {
        titel: 'Machbarkeitsstudie',
        text: 'GFZ, GRZ, BGF, Wohnungsmix und Stellplätze aus einem Modell, die Abstandsflächen geprüft. Die Zahlen gehen als XLSX an den Bauherrn.',
        bild: { art: 'flaeche', name: 'kennzahlen' },
        alt: 'PLOTRA im Schritt Auswerten: die U-Form mit gestrichelten Abstandsflächen',
        werte: [['BGF', '10.581 m²'], ['NUF', '8.327 m²'], ['GRZ', '0,57'], ['Abstandsflächen', '18 von 18']],
      },
      {
        titel: 'Entwurfsbeginn',
        text: 'Typengrundrisse je Hausabschnitt mit Wänden, Türen und Möbeln. Die gewählte Variante geht als DXF oder 3DM ins CAD.',
        bild: { art: 'flaeche', name: 'grundrisse' },
        alt: 'PLOTRA im Schritt Grundrisse: Geschossgrundriss der U-Form im 1. Obergeschoss',
        werte: [['Wohnungen', '100'], ['Mittlere Größe', '67 m²'], ['Landesrecht', 'SächsBO'], ['Export', 'DXF, 3DM']],
      },
    ],
    vertiefung: { stueck: 'laermregel', titel: 'Lärm steuert den Grundriss.', satz: 'Landesrecht aus dem Standort, im Beispiel die Sächsische Bauordnung, Straßenlärm aus der Lärmkarte. Der Grundriss folgt beidem.' },
    leiste: {
      titel: 'Was auf dem Blatt steht.',
      satz: 'Variante 1 des Beispiels, so wie sie die Blätter Grundstückspotenzial und Flächen zeigen.',
      zeilen: [
        { name: 'Flächen', zusatz: 'U-Form', werte: [['Grundstück', '3.566 m²'], ['GFZ', '2,97'], ['GRZ', '0,57'], ['BGF', '10.581 m²'], ['NUF', '8.327 m²']] },
        { name: 'Wohnungen', zusatz: 'nach Zimmern', werte: [['1 Zimmer', '7'], ['2 Zimmer', '43'], ['3 Zimmer', '39'], ['4 Zimmer', '11']] },
      ],
    },
  },
  {
    slug: 'projektentwicklung',
    zeichen: 'entwicklung',
    titel: 'Für Projektentwicklung',
    hauptzeile: 'Grundstücke früh einschätzen.',
    beschreibung: 'PLOTRA für die Projektentwicklung: Grundstücke früh einschätzen, BGF und Wohnungszahl je Bauform, Varianten im Vergleich.',
    satz: 'Vor dem Ankauf wissen, was das Grundstück trägt: BGF, Wohnungszahl und Stellplätze für mehrere Bauformen, bevor ein Planer beauftragt ist.',
    lagen: [
      {
        titel: 'Ankaufsprüfung',
        text: 'Adresse eingeben, Ziel-GFZ setzen: BGF und Wohnungszahl stehen, bevor ein Planer beauftragt ist.',
        bild: { art: 'flaeche', name: 'generator' },
        alt: 'PLOTRA im Schritt Baukörper: die generierte U-Form mit Hochpunkt auf dem Grundstück in Dresden',
        werte: [['Ziel-GFZ', '3,0'], ['Erreicht', '2,97'], ['BGF', '10.581 m²'], ['Wohnungen', '100']],
      },
      {
        titel: 'Variantenstudie',
        text: 'Dichte, Wohnungsmix und Stellplätze in mehreren Varianten. Im Beispiel: 100 Wohnungen in der U-Form, 99 in Zeilen.',
        bild: { art: 'szene', name: 'holz' },
        alt: '3D-Szene aus PLOTRA: die U-Form im Holzmodell auf dem Beispielgrundstück in Dresden',
        werte: [['U-Form', '100 Wohnungen'], ['Zeilen', '99 Wohnungen'], ['Stellplätze', '59 und 51']],
      },
      {
        titel: 'Abstimmung',
        text: 'Ein Blatt für Planer und Amt: Baukörper, Kennzahlen, Abstandsflächen.',
        bild: { art: 'blatt', name: 'grundriss' },
        alt: 'PLOTRA, Blatt 05 Grundriss aus dem Grundstücksexposé',
        werte: [['GFZ', '2,97'], ['GRZ', '0,57'], ['Abstandsflächen', '18 von 18']],
      },
    ],
    vertiefung: { stueck: 'vergleich', titel: 'Bauformen im Vergleich.', satz: 'Eine Variante ist Referenz, deutliche Abweichungen sind hervorgehoben.' },
    leiste: {
      titel: 'Vom Grundstück zur Nutzfläche.',
      satz: 'Von 3.566 m² Grundstück zu 8.327 m² Nutzfläche: der Weg der Zahlen im Beispiel, ohne Planer und ohne Tabelle.',
      zeilen: [
        { name: 'Variante 1', zusatz: 'U-Form', werte: [['Grundstück', '3.566 m²'], ['Ziel-GFZ', '3,0'], ['Erreicht', '2,97'], ['BGF', '10.581 m²'], ['NUF', '8.327 m²']] },
      ],
    },
  },
  {
    slug: 'stadtplanung-kommunen',
    zeichen: 'stadt',
    titel: 'Für Stadtplanung und Kommunen',
    hauptzeile: 'Dichte am Modell prüfen.',
    beschreibung: 'PLOTRA für Stadtplanung und Kommunen: Dichte, Abstandsflächen und Schatten im Quartier prüfen, Varianten im Gremium zeigen.',
    satz: 'Am Modell sehen, welche Dichte ein Grundstück verträgt: Abstandsflächen, GRZ, GFZ und Schatten für mehrere Varianten, an der echten Nachbarbebauung.',
    lagen: [
      {
        titel: 'Vorschläge einschätzen',
        text: 'Einen Vorschlag nachbauen und ablesen: Abstandsflächen, GRZ, GFZ, Geschosse.',
        bild: { art: 'flaeche', name: 'kennzahlen' },
        alt: 'PLOTRA im Schritt Auswerten: die U-Form mit Abstandsflächen im Quartier',
        werte: [['Abstandsflächen', '18 von 18'], ['Geschosse', 'IV–VIII'], ['GRZ', '0,57'], ['GFZ', '2,97']],
      },
      {
        titel: 'Rahmen testen',
        text: 'Varianten mit unterschiedlicher Dichte nebeneinander, bevor Festsetzungen formuliert werden.',
        bild: { art: 'flaeche', name: 'generator' },
        alt: 'PLOTRA im Schritt Baukörper: Generator mit Ziel-GFZ, die U-Form im Quartier',
        werte: [['U-Form', 'GFZ 2,97, IV–VIII'], ['Zeilen', 'GFZ 2,70, VI–VIII'], ['Karten am Ort', '13']],
      },
      {
        titel: 'Im Gremium zeigen',
        text: 'Sieben Blätter je Variante mit Szene, Lageplan, Abstandsflächen und Kennzahlen.',
        bild: { art: 'szene', name: 'weiss' },
        alt: '3D-Szene aus PLOTRA: die U-Form als Weißmodell im Quartier',
        werte: [['Blätter', '7 je Variante'], ['Format', 'A3 oder A4, PDF']],
      },
    ],
    vertiefung: { stueck: 'sonne', titel: 'Schatten im Quartier.', satz: 'Im Bild der 21. Juni um 18 Uhr. Schatten für jeden Tag und jede Stunde, auf die echte Nachbarbebauung.' },
    leiste: {
      titel: 'Zwei Dichten, ein Grundstück.',
      satz: 'U-Form und Zeilen im Beispiel, nebeneinander gemessen.',
      zeilen: [
        { name: 'Variante 1', zusatz: 'U-Form', werte: [['Geschosse', 'IV–VIII'], ['GFZ', '2,97'], ['GRZ', '0,57'], ['BGF', '10.581 m²']] },
        { name: 'Variante 2', zusatz: 'Zeilen', werte: [['Geschosse', 'VI–VIII'], ['GFZ', '2,70'], ['GRZ', '0,42'], ['BGF', '9.628 m²']] },
      ],
    },
  },
];
