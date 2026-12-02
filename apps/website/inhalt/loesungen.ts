import type { SzenenArt } from '@/komponenten/seiten/SzenenBild';
/*
 * Inhalte der drei Lösungsseiten. Je Seite eine Hauptzeile in der Sprache der Zielgruppe, drei Situationen
 * aus deren Arbeit (je mit echter App-Aufnahme und den Werten dazu) und ein vertiefendes Stück.
 * Zahlen aus dem Beispielprojekt Leipziger Straße 1, Dresden (inhalt/beispiel.ts, PRODUCT.md).
 */

/** szene: Live-Szene der Website für diese Situation (komponenten/seiten/SzenenBild.tsx) */
export type Lage = { titel: string; text: string; szene: SzenenArt; alt: string; werte: [string, string][] };
export type Loesung = {
  slug: string;
  zeichen: string;
  titel: string;
  hauptzeile: string;
  beschreibung: string;
  satz: string;
  lagen: Lage[];
  /** Werteleiste: ein dunkles Band mit großen Werten aus dem Beispiel */
  /** Zahlen des Beispiels: eine Zeile = Kette, gleiche Größen = Vergleich, sonst Kacheln */
  leiste: { titel: string; grau?: string; satz: string; zeilen: { name: string; zusatz?: string; werte: [string, string][] }[] };
  /** passende Produktschritte (zeichen aus PRODUKT) */
  schritte: string[];
};

export const LOESUNGSSEITEN: Loesung[] = [
  {
    slug: 'architekturbueros',
    zeichen: 'buero',
    titel: 'Für Architekturbüros',
    hauptzeile: 'Machbarkeit vor dem Erstgespräch.',
    beschreibung: 'PLOTRA für Architekturbüros: Baukörper und möblierte Grundrisse mit Wohnungsmix, vorgeprüft nach Bauordnung (Sachsen, Bayern, sonst MBO), als Machbarkeitsstudie für das Bauherrengespräch.',
    satz: 'PLOTRA generiert Baukörper und möblierte Grundrisse und prüft sie gegen die Landesbauordnung vor. Im Beispiel stehen GFZ 2,97 und 100 Wohnungen auf einem Blatt.',
    lagen: [
      {
        titel: 'Akquise',
        text: 'Zum Erstgespräch liegt ein Blatt auf dem Tisch: Baukörper, GFZ, Wohnungszahl. Das Exposé je Variante in A3 oder A4.', szene: 'plan',
        alt: 'PLOTRA, Blatt 05 Grundriss aus dem Grundstücksexposé: Geschoss der U-Form mit Wohnungen nach Zimmerzahl und Flächen',
        werte: [['Grundstück', '3.566 m²'], ['GFZ', '2,97'], ['Wohnungen', '100'], ['Format', 'A3 oder A4']],
      },
      {
        titel: 'Machbarkeitsstudie',
        text: 'GFZ, GRZ, BGF, Wohnungsmix und Stellplätze aus einem Modell, Abstandsflächen geprüft. Die Zahlen gehen als XLSX an den Bauherrn.', szene: 'tabelle',
        alt: 'PLOTRA im Schritt Auswerten: die U-Form mit gestrichelten Abstandsflächen',
        werte: [['BGF', '10.581 m²'], ['NUF', '8.327 m²'], ['GRZ', '0,57'], ['Abstandsflächen', '18 von 18']],
      },
      {
        titel: 'Entwurfsbeginn',
        text: 'Möblierte Typengrundrisse je Hausabschnitt. Die gewählte Variante geht als DXF oder 3DM ins CAD.', szene: 'grundriss',
        alt: 'PLOTRA im Schritt Grundrisse: Geschossgrundriss der U-Form im 1. Obergeschoss',
        werte: [['Wohnungen', '100'], ['Mittlere Größe', '67 m²'], ['Landesrecht', 'SächsBO'], ['Export', 'DXF, 3DM']],
      },
    ],
    leiste: {
      titel: 'Das Beispiel in Zahlen.',
      grau: 'Variante 1, U-Form.',
      satz: 'Wie sie im Exposé steht: Flächen und Wohnungen der Leipziger Straße 1.',
      zeilen: [
        { name: 'Flächen', zusatz: 'U-Form', werte: [['Grundstück', '3.566 m²'], ['GFZ', '2,97'], ['GRZ', '0,57'], ['BGF', '10.581 m²'], ['NUF', '8.327 m²']] },
        { name: 'Wohnungen', zusatz: 'nach Zimmern', werte: [['1 Zimmer', '7'], ['2 Zimmer', '43'], ['3 Zimmer', '39'], ['4 Zimmer', '11']] },
      ],
    },
    schritte: ['grundrisse', 'auswerten', 'export'],
  },
  {
    slug: 'projektentwicklung',
    zeichen: 'entwicklung',
    titel: 'Für Projektentwicklung',
    hauptzeile: 'Wissen, was ein Grundstück trägt.',
    beschreibung: 'PLOTRA für die Projektentwicklung: BGF, Wohnungszahl und Stellplätze je Bauform vor dem Ankauf, Varianten im Vergleich.',
    satz: 'BGF, Wohnungszahl und Stellplätze für mehrere Bauformen, vor dem Ankauf und bevor ein Planer beauftragt ist.',
    lagen: [
      {
        titel: 'Ankaufsprüfung',
        text: 'Aus Adresse und Ziel-GFZ generiert PLOTRA den Baukörper, samt BGF und Wohnungszahl.', szene: 'modell',
        alt: 'PLOTRA im Schritt Baukörper: die generierte U-Form mit Hochpunkt auf dem Grundstück in Dresden',
        werte: [['Ziel-GFZ', '3,0'], ['Erreicht', '2,97'], ['BGF', '10.581 m²'], ['Wohnungen', '100']],
      },
      {
        titel: 'Variantenstudie',
        text: 'Dichte, Wohnungsmix und Stellplätze in mehreren Varianten. Im Beispiel: 100 Wohnungen in der U-Form, 99 in Zeilen.', szene: 'varianten',
        alt: '3D-Szene aus PLOTRA: die U-Form im Holzmodell auf dem Beispielgrundstück in Dresden',
        werte: [['U-Form', '100 Wohnungen'], ['Zeilen', '99 Wohnungen'], ['Stellplätze', '59 und 51']],
      },
      {
        titel: 'Abstimmung',
        text: 'Ein Blatt für Planer und Amt: Baukörper, Kennzahlen, Abstandsflächen.', szene: 'plan',
        alt: 'PLOTRA, Blatt 05 Grundriss aus dem Grundstücksexposé',
        werte: [['GFZ', '2,97'], ['GRZ', '0,57'], ['Abstandsflächen', '18 von 18']],
      },
    ],
    leiste: {
      titel: 'Vom Grundstück zur Nutzfläche.',
      grau: 'Der Weg der Zahlen.',
      satz: 'Leipziger Straße 1, Variante 1 als U-Form: von der Grundstücksfläche über die Dichte bis zur Nutzfläche.',
      zeilen: [
        { name: 'Variante 1', zusatz: 'U-Form', werte: [['Grundstück', '3.566 m²'], ['Ziel-GFZ', '3,0'], ['Erreicht', '2,97'], ['BGF', '10.581 m²'], ['NUF', '8.327 m²']] },
      ],
    },
    schritte: ['baukoerper', 'auswerten', 'grundstueck'],
  },
  {
    slug: 'stadtplanung-kommunen',
    zeichen: 'stadt',
    titel: 'Für Stadtplanung und Kommunen',
    hauptzeile: 'Dichte am Modell prüfen.',
    beschreibung: 'PLOTRA für Stadtplanung und Kommunen: Dichte, Abstandsflächen und Schatten im Quartier prüfen, Varianten im Gremium zeigen.',
    satz: 'Abstandsflächen, GRZ, GFZ und Schatten für mehrere Varianten, an der echten Nachbarbebauung.',
    lagen: [
      {
        titel: 'Vorschläge einschätzen',
        text: 'Vorschlag nachbauen und ablesen: Abstandsflächen, GRZ, GFZ, Geschosse.', szene: 'wohnungen',
        alt: 'PLOTRA im Schritt Auswerten: die U-Form mit Abstandsflächen im Quartier',
        werte: [['Abstandsflächen', '18 von 18'], ['Geschosse', 'IV–VIII'], ['GRZ', '0,57'], ['GFZ', '2,97']],
      },
      {
        titel: 'Rahmen testen',
        text: 'Varianten mit unterschiedlicher Dichte nebeneinander, bevor Festsetzungen formuliert werden.', szene: 'varianten',
        alt: 'PLOTRA im Schritt Baukörper: Generator mit Ziel-GFZ, die U-Form im Quartier',
        werte: [['U-Form', 'GFZ 2,97, IV–VIII'], ['Zeilen', 'GFZ 2,70, VI–VIII'], ['Karten am Ort', '13']],
      },
      {
        titel: 'Im Gremium zeigen',
        text: 'Das Exposé je Variante mit Szene, Lageplan, Abstandsflächen und Kennzahlen.', szene: 'modell',
        alt: '3D-Szene aus PLOTRA: die U-Form als Weißmodell im Quartier',
        werte: [['Format', 'A3 oder A4, PDF']],
      },
    ],
    leiste: {
      titel: 'Zwei Dichten, ein Grundstück.',
      grau: 'Nebeneinander gemessen.',
      satz: 'U-Form und Zeilen auf demselben Grundstück. Abweichungen zur U-Form sind hervorgehoben.',
      zeilen: [
        { name: 'Variante 1', zusatz: 'U-Form', werte: [['Geschosse', 'IV–VIII'], ['GFZ', '2,97'], ['GRZ', '0,57'], ['BGF', '10.581 m²']] },
        { name: 'Variante 2', zusatz: 'Zeilen', werte: [['Geschosse', 'VI–VIII'], ['GFZ', '2,70'], ['GRZ', '0,42'], ['BGF', '9.628 m²']] },
      ],
    },
    schritte: ['baukoerper', 'grundstueck', 'auswerten'],
  },
];

/* Englische Lösungsseiten (29.11.2026), Begriffe wie in der App: plot, massing, scenario, FAR, GFA, NIA, setback areas. */
export const LOESUNGSSEITEN_EN: Loesung[] = [
  {
    slug: 'architects',
    zeichen: 'buero',
    titel: 'For architects',
    hauptzeile: 'Feasibility before the first meeting.',
    beschreibung: 'PLOTRA for architects: massing and furnished floor plans with unit mix, pre-checked against the German state building code, as a feasibility study for the client meeting.',
    satz: 'PLOTRA generates massing and furnished floor plans and pre-checks them against the German state building code (Germany only for now). In the example, FAR 2.97 and 100 units fit on one sheet.',
    lagen: [
      {
        titel: 'Acquisition',
        text: 'One sheet on the table at the first meeting: massing, FAR, number of units. A site report per scenario in A3 or A4.', szene: 'plan',
        alt: 'PLOTRA floor plan: the U-shaped storey with units by number of rooms and their areas',
        werte: [['Plot', '3,566 m²'], ['FAR', '2.97'], ['Units', '100'], ['Format', 'A3 or A4']],
      },
      {
        titel: 'Feasibility study',
        text: 'FAR, GRZ, GFA, unit mix and parking from one model, setback areas checked. The figures go to the client as XLSX.', szene: 'tabelle',
        alt: 'Spreadsheet with unit mix, GFA, NIA, FAR, GRZ and parking spots',
        werte: [['GFA', '10,581 m²'], ['NIA', '8,327 m²'], ['GRZ', '0.57'], ['Setback areas', '18 of 18']],
      },
      {
        titel: 'Start of design',
        text: 'Furnished typical floor plans per building section. The chosen scenario goes into CAD as DXF or 3DM.', szene: 'grundriss',
        alt: 'PLOTRA floor plan of the U-shape on the first floor',
        werte: [['Units', '100'], ['Average size', '67 m²'], ['State law', 'SächsBO'], ['Export', 'DXF, 3DM']],
      },
    ],
    leiste: {
      titel: 'The example in figures.',
      grau: 'Scenario 1, U-shape.',
      satz: 'As it appears in the site report: areas and units of Leipziger Straße 1.',
      zeilen: [
        { name: 'Areas', zusatz: 'U-shape', werte: [['Plot', '3,566 m²'], ['FAR', '2.97'], ['GRZ', '0.57'], ['GFA', '10,581 m²'], ['NIA', '8,327 m²']] },
        { name: 'Units', zusatz: 'by rooms', werte: [['1 room', '7'], ['2 rooms', '43'], ['3 rooms', '39'], ['4 rooms', '11']] },
      ],
    },
    schritte: ['grundrisse', 'auswerten', 'export'],
  },
  {
    slug: 'developers',
    zeichen: 'entwicklung',
    titel: 'For developers',
    hauptzeile: 'Know what a plot can carry.',
    beschreibung: 'PLOTRA for developers: GFA, number of units and parking per building type before the purchase, scenarios side by side.',
    satz: 'GFA, number of units and parking for several building types, before the purchase and before a planner is commissioned.',
    lagen: [
      {
        titel: 'Purchase check',
        text: 'From the address and a target FAR, PLOTRA generates the massing, including GFA and number of units.', szene: 'modell',
        alt: 'The generated U-shape with high point on the plot in Dresden',
        werte: [['Target FAR', '3.0'], ['Achieved', '2.97'], ['GFA', '10,581 m²'], ['Units', '100']],
      },
      {
        titel: 'Scenario study',
        text: 'Density, unit mix and parking in several scenarios. In the example: 100 units in the U-shape, 99 in rows.', szene: 'varianten',
        alt: 'Point houses, rows, L-shape, perimeter block and U-shape appear one after another with units, FAR and setback areas',
        werte: [['U-shape', '100 units'], ['Rows', '99 units'], ['Parking spots', '59 and 51']],
      },
      {
        titel: 'Coordination',
        text: 'One sheet for planners and the authority: massing, statistics, setback areas.', szene: 'plan',
        alt: 'PLOTRA floor plan of the whole storey',
        werte: [['FAR', '2.97'], ['GRZ', '0.57'], ['Setback areas', '18 of 18']],
      },
    ],
    leiste: {
      titel: 'From plot to usable area.',
      grau: 'How the figures add up.',
      satz: 'Leipziger Straße 1, scenario 1 as a U-shape: from the plot area through density to the net internal area.',
      zeilen: [
        { name: 'Scenario 1', zusatz: 'U-shape', werte: [['Plot', '3,566 m²'], ['Target FAR', '3.0'], ['Achieved', '2.97'], ['GFA', '10,581 m²'], ['NIA', '8,327 m²']] },
      ],
    },
    schritte: ['baukoerper', 'auswerten', 'grundstueck'],
  },
  {
    slug: 'municipalities',
    zeichen: 'stadt',
    titel: 'For urban planning and municipalities',
    hauptzeile: 'Test density on the model.',
    beschreibung: 'PLOTRA for urban planning and municipalities: check density, setback areas and shadows in the neighbourhood and show scenarios to committees.',
    satz: 'Setback areas, GRZ, FAR and shadows for several scenarios, against the real neighbouring buildings.',
    lagen: [
      {
        titel: 'Assess proposals',
        text: 'Rebuild a proposal and read off setback areas, GRZ, FAR and floors.', szene: 'wohnungen',
        alt: 'The U-shape in the neighbourhood, facades coloured by unit size',
        werte: [['Setback areas', '18 of 18'], ['Floors', 'IV–VIII'], ['GRZ', '0.57'], ['FAR', '2.97']],
      },
      {
        titel: 'Test a framework',
        text: 'Scenarios with different densities side by side, before regulations are drafted.', szene: 'varianten',
        alt: 'Building types with target FAR appear one after another in the neighbourhood',
        werte: [['U-shape', 'FAR 2.97, IV–VIII'], ['Rows', 'FAR 2.70, VI–VIII'], ['Maps on site', '13']],
      },
      {
        titel: 'Present to the committee',
        text: 'The site report per scenario with 3D view, site plan, setback areas and statistics.', szene: 'modell',
        alt: 'The U-shape as a white model in the neighbourhood',
        werte: [['Format', 'A3 or A4, PDF']],
      },
    ],
    leiste: {
      titel: 'Two densities, one plot.',
      grau: 'Measured side by side.',
      satz: 'U-shape and rows on the same plot. Differences from the U-shape are highlighted.',
      zeilen: [
        { name: 'Scenario 1', zusatz: 'U-shape', werte: [['Floors', 'IV–VIII'], ['FAR', '2.97'], ['GRZ', '0.57'], ['GFA', '10,581 m²']] },
        { name: 'Scenario 2', zusatz: 'Rows', werte: [['Floors', 'VI–VIII'], ['FAR', '2.70'], ['GRZ', '0.42'], ['GFA', '9,628 m²']] },
      ],
    },
    schritte: ['baukoerper', 'grundstueck', 'auswerten'],
  },
];
