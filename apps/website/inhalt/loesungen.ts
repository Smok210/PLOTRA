/* Inhalte der drei Lösungsseiten. „schritte“ nennt die Piktogramm-Namen aus dem Seitenbaum. */

export type Lage = { titel: string; text: string; schritte: string[] };
export type Loesung = {
  slug: string;
  zeichen: string;
  titel: string;
  beschreibung: string;
  satz: string;
  bild: string;
  bildtext: string;
  lagenTitel: string;
  lagenSatz: string;
  lagen: Lage[];
  abschluss: [string, string, string]; // Text vor, hervorgehobenes Wort, Text nach
};

export const LOESUNGSSEITEN: Loesung[] = [
  {
    slug: 'architekturbueros',
    zeichen: 'buero',
    titel: 'Für Architekturbüros',
    beschreibung: 'PLOTRA für Architekturbüros: Akquise, Machbarkeitsstudie und Variantenvergleich mit dem Bauherrn.',
    satz: 'Sie sollen früh sagen können, was auf einem Grundstück möglich ist, und es dem Bauherrn zeigen.',
    bild: '/img/iso-variante-c.svg',
    bildtext: 'Isometrie: geplante Baukörper in U-Form mit Hof auf einem fiktiven Grundstück zwischen Bestandsgebäuden',
    lagenTitel: 'Drei Situationen aus dem Büroalltag',
    lagenSatz: 'In allen dreien geht es um dieselbe Frage: Was geht auf diesem Grundstück, und woran lässt es sich zeigen.',
    lagen: [
      { titel: 'Akquise', text: 'Für ein Erstgespräch oder eine Bewerbung braucht es eine erste Aussage: Baukörper auf dem Grundstück, die Kennzahlen dazu und ein Blatt zum Mitgeben.', schritte: ['grundstueck', 'baukoerper'] },
      { titel: 'Machbarkeitsstudie', text: 'GFZ, GRZ, BGF, Wohnungsmix und Stellplätze nachweisen. Abstandsflächen, Brandschutz und die Festsetzungen des B-Plans prüfen. Die Zahlen gehen als Tabelle an den Bauherrn.', schritte: ['baukoerper', 'grundrisse', 'auswerten'] },
      { titel: 'Variantenvergleich mit dem Bauherrn', text: 'Varianten nebeneinanderlegen und anhand der Kennzahlen besprechen. Die gewählte Variante geht als Geometrie in das eigene CAD.', schritte: ['auswerten', 'export'] },
    ],
    abschluss: ['Prüfen Sie das nächste ', 'Grundstück', ' Ihres Büros mit PLOTRA.'],
  },
  {
    slug: 'projektentwicklung',
    zeichen: 'entwicklung',
    titel: 'Für Projektentwicklung',
    beschreibung: 'PLOTRA für die Projektentwicklung: Grundstücke früh einschätzen, Varianten durchspielen, mit Zahlen ins Gespräch gehen.',
    satz: 'Sie müssen früh wissen, was ein Grundstück trägt, bevor Sie es ankaufen oder weiterplanen.',
    bild: '/img/plan-isometrie.svg',
    bildtext: 'Isometrie: drei geplante Baukörper mit Hof auf einem fiktiven Grundstück zwischen Bestandsgebäuden',
    lagenTitel: 'Drei Situationen aus der Entwicklung',
    lagenSatz: 'Jedes Mal braucht es eine belastbare erste Zahl, lange bevor ein Entwurf vorliegt.',
    lagen: [
      { titel: 'Ankaufsprüfung', text: 'Vor dem Ankauf klären, wie viel BGF und wie viele Wohnungen auf dem Grundstück möglich sind.', schritte: ['grundstueck', 'baukoerper', 'auswerten'] },
      { titel: 'Variantenstudie', text: 'Dichte, Wohnungsmix und Stellplätze in Varianten durchspielen und die Kennzahlen als Tabelle weitergeben.', schritte: ['baukoerper', 'grundrisse', 'auswerten'] },
      { titel: 'Abstimmung mit Planern und Behörden', text: 'Mit einem Blatt in das Gespräch gehen: Baukörper, Kennzahlen, Abstandsflächen und der Abgleich mit den Festsetzungen des B-Plans.', schritte: ['auswerten', 'export'] },
    ],
    abschluss: ['Schätzen Sie Ihr nächstes ', 'Grundstück', ' mit PLOTRA ein.'],
  },
  {
    slug: 'stadtplanung-kommunen',
    zeichen: 'stadt',
    titel: 'Für Stadtplanung und Kommunen',
    beschreibung: 'PLOTRA für Stadtplanung und Kommunen: Dichte, Abstände und Varianten im Quartier prüfen und zeigen.',
    satz: 'Sie beurteilen, welche Dichte und welche Baukörper ein Grundstück im Quartier verträgt.',
    bild: '/img/iso-variante-b.svg',
    bildtext: 'Isometrie: zwei geplante Zeilen mit Hof auf einem fiktiven Grundstück zwischen Bestandsgebäuden',
    lagenTitel: 'Drei Situationen aus der Planung',
    lagenSatz: 'Am Modell lässt sich nachvollziehen, was Zahlen allein nicht zeigen.',
    lagen: [
      { titel: 'Vorschläge einschätzen', text: 'Einen Vorschlag am Modell nachvollziehen: Abstandsflächen, GRZ, GFZ und Geschossigkeit gegen die Festsetzungen.', schritte: ['baukoerper', 'auswerten'] },
      { titel: 'Rahmen für ein Grundstück testen', text: 'Varianten mit unterschiedlicher Dichte nebeneinanderlegen, bevor Festsetzungen formuliert werden.', schritte: ['grundstueck', 'baukoerper', 'auswerten'] },
      { titel: 'Im Gremium zeigen', text: 'Präsentationsblätter mit Isometrie, Lageplan und Kennzahlen für Ausschuss und Öffentlichkeit.', schritte: ['export'] },
    ],
    abschluss: ['Prüfen Sie ein ', 'Grundstück', ' aus Ihrem Quartier mit PLOTRA.'],
  },
];
