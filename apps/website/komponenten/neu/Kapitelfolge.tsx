'use client';

import { Schrittfolge, type Schritt } from './Schrittfolge';
import { ABLAUF_BUEHNE, AblaufSzene } from './Nahaufnahmen';
import { GrundrissSzene } from './GrundrissSzenen';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { GESCHOSS } from './grundriss-daten';

const MAX_WEG = Math.max(...GESCHOSS.map((w) => w.l)).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/*
 * Die zwei Schrittfolgen der Startseite: der Ablauf von der Adresse bis zu den Varianten und das Grundriss-Kapitel.
 * Szenen in Nahaufnahmen.tsx und GrundrissSzenen.tsx, Daten aus der App (ablauf-daten.ts, grundriss-daten.ts).
 */

const ABLAUF: Schritt[] = [
  { name: 'Adresse eingeben', satz: 'Adresse oder Flurstücksnummer eingeben. Kataster, Nachbargebäude und Bäume aus dem Baumkataster kommen mit.',
    beschreibung: 'Suchfeld mit „Leipziger Straße 1, Dresden“, darunter die Vorschläge; der erste wird gewählt.' },
  { name: 'Flurstücke wählen', satz: `Die Flurstücke in der Karte anklicken. Aus 848/a, 849/a und 849 wird ein Grundstück mit ${KENNZAHLEN.grundstueck}.`,
    beschreibung: `Katasterkarte; die Flurstücke 848/a, 849/a und 849 werden gewählt, zusammen ${KENNZAHLEN.grundstueck}.` },
  { name: 'Vorhaben beschreiben', satz: 'Das Vorhaben in eigenen Worten an den Assistenten schreiben. Grundstück und Planungsrecht kennt er schon.',
    beschreibung: 'Eingabe: rund 100 Wohnungen, Gewerbe im Erdgeschoss, Tiefgarage. Der Assistent liest die Variante und fragt nach Höhe und Dichte.' },
  { name: 'Rückfragen beantworten', satz: 'Was sich nicht ableiten lässt, fragt der Assistent nach. Am Projekt ändert er erst etwas, wenn Sie es freigeben.',
    beschreibung: 'Antwort: Hochpunkt bis VIII Geschosse, GFZ etwa 3,0. Freigabe „Erlauben“, dann „Zone bebauen“ für fünf Bauformen und „Abstandsflächen prüfen“.' },
  { name: 'Varianten vergleichen', satz: 'Fünf Bauformen auf demselben Grundstück, jede gegen die Abstandsflächen geprüft. Weiter geht es mit der, die passt.',
    beschreibung: 'Punkthäuser, Zeilen, Winkel, Blockrand und U-Form mit Hochpunkt erscheinen nacheinander mit Wohnungszahl, GFZ und Abstandsflächen; die U-Form wird gewählt.' },
];

const GRUNDRISSE: Schritt[] = [
  { name: 'Geschoss prüfen', satz: 'Das 1. OG mit 24 Wohnungen. Für jede ist der Rettungsweg bis zum Treppenhaus gemessen.',
    beschreibung: `1. Obergeschoss der U-Form mit 24 Wohnungen nach Zimmerzahl; Rettungswege zeichnen sich, der längste misst ${MAX_WEG} m bei zulässigen 35 m.` },
  { name: 'Grundrisse rechnen', satz: 'Jede Wohnung bekommt Wände, Türen, Fenster und Möbel und wird nach der Sächsischen Bauordnung geprüft.',
    beschreibung: 'Der Grundriss von Bauteil 1 zeichnet sich: vier Wohnungen mit zwei und drei Zimmern, möbliert und beschriftet.' },
  { name: 'Wohnung wählen', satz: 'Eine Wohnung anklicken. Zimmerzahl, Wohnfläche und die einzelnen Räume stehen daneben.',
    beschreibung: 'Wohnung 1 wird gewählt: 3 Zimmer, 75,5 m² Wohnfläche, Räume mit Flächen; Klick auf „Bearbeiten“.' },
  { name: 'Per Drag & Drop ändern', satz: 'Türen, Wände und Möbel lassen sich im Plan verschieben. Flächen und Bewegungsflächen rechnen dabei mit.',
    beschreibung: 'Wohnung 1 im Editor: Die Tür des Hauswirtschaftsraums (4,64 m²) wird von der Diele an die Wand zur Wohnküche gezogen; die Öffnung wandert um die Ecke, an der neuen Stelle schlägt die Tür ins HWR. Danach das Bett: Die Bewegungsflächen von 0,70 m erscheinen; zu nah an der Außenwand wird die Fläche rot.' },
];

export function Ablauf() {
  return (
    <Schrittfolge id="ablauf" ton="hell" titel="So entsteht die Studie zur Leipziger Straße 1."
      lead={<p>Fünf Schritte in der App, mit den echten Daten des Beispiels: Kataster, Planungsrecht, fünf Bauformen und ihre Abstandsflächen.</p>}
      schritte={ABLAUF} buehnenSchluessel={ABLAUF_BUEHNE} szene={(i, q, still) => <AblaufSzene i={i} q={q} still={still} />} />
  );
}

export function Grundrisse() {
  return (
    <Schrittfolge id="grundrisse" ton="hell" titel={`Für jede der ${KENNZAHLEN.wohnungen} Wohnungen ein Grundriss.`}
      lead={<p>Die App teilt jedes Geschoss in Wohnungen und zeichnet sie möbliert. Was nicht passt, ändern Sie direkt im Plan. <a href="/produkt/grundrisse/">Grundrisse im Detail</a></p>}
      schritte={GRUNDRISSE} szene={(i, q, still) => <GrundrissSzene i={i} q={q} still={still} />} />
  );
}
