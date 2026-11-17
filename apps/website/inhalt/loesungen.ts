/* Inhalte der drei Lösungsseiten: ein Satz, drei Situationen. Zahlen aus dem Beispielprojekt Leipziger Straße 1, Dresden. */

export type Lage = { titel: string; text: string };
export type Loesung = {
  slug: string;
  zeichen: string;
  titel: string;
  beschreibung: string;
  satz: string;
  bild: string;
  bildtext: string;
  lagen: Lage[];
  abschluss: string;
};

export const LOESUNGSSEITEN: Loesung[] = [
  {
    slug: 'architekturbueros',
    zeichen: 'buero',
    titel: 'Für Architekturbüros',
    beschreibung: 'PLOTRA für Architekturbüros: Akquise, Machbarkeitsstudie und Variantenvergleich mit dem Bauherrn.',
    satz: 'Vor dem ersten Termin wissen, was das Grundstück hergibt.',
    bild: '/img/start/szene-2-1600.jpg',
    bildtext: '3D-Szene aus PLOTRA: Blockrand auf dem Beispielgrundstück in Dresden',
    lagen: [
      { titel: 'Akquise', text: 'Zum Erstgespräch liegt ein Blatt auf dem Tisch: Baukörper, GFZ, Wohnungszahl.' },
      { titel: 'Machbarkeitsstudie', text: 'GFZ, GRZ, BGF, Wohnungsmix und Stellplätze aus einem Modell, die Abstandsflächen geprüft. Die Zahlen gehen als XLSX an den Bauherrn.' },
      { titel: 'Variantenvergleich', text: 'Blockrand gegen Zeilen, Zahl für Zahl nebeneinander. Die gewählte Variante geht als DXF oder 3DM ins CAD.' },
    ],
    abschluss: 'Prüfen Sie das nächste Grundstück Ihres Büros.',
  },
  {
    slug: 'projektentwicklung',
    zeichen: 'entwicklung',
    titel: 'Für Projektentwicklung',
    beschreibung: 'PLOTRA für die Projektentwicklung: Grundstücke früh einschätzen, Varianten durchspielen, mit Zahlen ins Gespräch gehen.',
    satz: 'Vor dem Ankauf wissen, was das Grundstück trägt.',
    bild: '/img/start/szene-4-1600.jpg',
    bildtext: '3D-Szene aus PLOTRA: ausgewerteter Blockrand mit Abstandsflächen auf dem Beispielgrundstück in Dresden',
    lagen: [
      { titel: 'Ankaufsprüfung', text: 'Adresse eingeben, Ziel-GFZ setzen: BGF und Wohnungszahl stehen, bevor ein Planer beauftragt ist.' },
      { titel: 'Variantenstudie', text: 'Dichte, Wohnungsmix und Stellplätze in mehreren Varianten. Im Beispiel: 108 Wohnungen im Blockrand, 90 in Zeilen.' },
      { titel: 'Abstimmung', text: 'Ein Blatt für Planer und Amt: Baukörper, Kennzahlen, Abstandsflächen.' },
    ],
    abschluss: 'Schätzen Sie Ihr nächstes Grundstück ein.',
  },
  {
    slug: 'stadtplanung-kommunen',
    zeichen: 'stadt',
    titel: 'Für Stadtplanung und Kommunen',
    beschreibung: 'PLOTRA für Stadtplanung und Kommunen: Dichte, Abstände und Varianten im Quartier prüfen und zeigen.',
    satz: 'Am Modell sehen, welche Dichte ein Grundstück verträgt.',
    bild: '/img/app/sonne.jpg',
    bildtext: 'PLOTRA: Schattenwurf des Blockrands im Quartier am 21. Juni um 18 Uhr',
    lagen: [
      { titel: 'Vorschläge einschätzen', text: 'Einen Vorschlag nachbauen und ablesen: Abstandsflächen, GRZ, GFZ, Geschosse, Schatten.' },
      { titel: 'Rahmen testen', text: 'Varianten mit unterschiedlicher Dichte nebeneinander, bevor Festsetzungen formuliert werden.' },
      { titel: 'Im Gremium zeigen', text: 'Vier Blätter je Variante mit Szene, Lageplan und Kennzahlen.' },
    ],
    abschluss: 'Prüfen Sie ein Grundstück aus Ihrem Quartier.',
  },
];
