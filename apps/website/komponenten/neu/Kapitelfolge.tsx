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
  { name: 'Adresse eingeben', satz: 'Adresse oder Flurstück genügt. Kataster, Nachbargebäude und Baumbestand laden mit.',
    beschreibung: 'Suchfeld mit „Leipziger Straße 1, Dresden“, darunter die Vorschläge; der erste wird gewählt.' },
  { name: 'Flurstücke wählen', satz: `Drei Klicks in der Karte: Aus 848/a, 849/a und 849 wird ein Grundstück mit ${KENNZAHLEN.grundstueck}.`,
    beschreibung: `Katasterkarte; die Flurstücke 848/a, 849/a und 849 werden gewählt, zusammen ${KENNZAHLEN.grundstueck}.` },
  { name: 'Vorhaben beschreiben', satz: 'In eigenen Worten. Grundstück und Planungsrecht kennt der Assistent bereits.',
    beschreibung: 'Eingabe: rund 100 Wohnungen, Gewerbe im Erdgeschoss, Tiefgarage. Der Assistent liest die Variante und fragt nach Höhe und Dichte.' },
  { name: 'Rückfragen beantworten', satz: 'Was offen ist, fragt er nach. Geändert wird nur mit Ihrer Freigabe.',
    beschreibung: 'Antwort: Hochpunkt bis VIII Geschosse, GFZ etwa 3,0. Freigabe „Erlauben“, dann „Zone bebauen“ für fünf Bauformen und „Abstandsflächen prüfen“.' },
  { name: 'Varianten vergleichen', satz: 'Fünf Bauformen, jede gegen die Abstandsflächen geprüft. Sie wählen, PLOTRA rechnet weiter.',
    beschreibung: 'Punkthäuser, Zeilen, Winkel, Blockrand und U-Form mit Hochpunkt erscheinen nacheinander mit Wohnungszahl, GFZ und Abstandsflächen; die U-Form wird gewählt.' },
];

const GRUNDRISSE: Schritt[] = [
  { name: 'Geschoss prüfen', satz: '24 Wohnungen im 1. OG, für jede der Rettungsweg bis zum Treppenraum gemessen.',
    beschreibung: `1. Obergeschoss der U-Form mit 24 Wohnungen nach Zimmerzahl; Rettungswege zeichnen sich, der längste misst ${MAX_WEG} m bei zulässigen 35 m.` },
  { name: 'Grundrisse generieren', satz: 'Wände, Türen, Fenster und Möbel für jede Wohnung, geprüft nach Sächsischer Bauordnung.',
    beschreibung: 'Der Grundriss von Bauteil 1 zeichnet sich: vier Wohnungen mit zwei und drei Zimmern, möbliert und beschriftet.' },
  { name: 'Wohnung wählen', satz: 'Ein Klick zeigt Zimmer, Wohnfläche und jeden Raum.',
    beschreibung: 'Wohnung 1 wird gewählt: 3 Zimmer, 75,5 m² Wohnfläche, Räume mit Flächen; Klick auf „Bearbeiten“.' },
  { name: 'Per Drag & Drop ändern', satz: 'Türen, Wände und Möbel verschieben. Flächen und Bewegungsflächen rechnen mit.',
    beschreibung: 'Wohnung 1 im Editor: Die Tür des Hauswirtschaftsraums (4,64 m²) wird von der Diele an die Wand zur Wohnküche gezogen; die Öffnung wandert um die Ecke, an der neuen Stelle schlägt die Tür ins HWR. Danach das Bett: Die Bewegungsflächen von 0,70 m erscheinen; zu nah an der Außenwand wird die Fläche rot.' },
];

export function Ablauf() {
  return (
    <Schrittfolge id="ablauf" ton="hell" titel="Von der Adresse zur geprüften Variante."
      lead={<p>Am Beispiel Leipziger Straße 1 in Dresden, mit echten Kataster- und Planungsdaten.</p>}
      schritte={ABLAUF} buehnenSchluessel={ABLAUF_BUEHNE} szene={(i, q, still) => <AblaufSzene i={i} q={q} still={still} />} />
  );
}

export function Grundrisse() {
  return (
    <Schrittfolge id="grundrisse" ton="hell" titel={`${KENNZAHLEN.wohnungen} Wohnungen, ${KENNZAHLEN.wohnungen} Grundrisse.`}
      lead={<p>Generiert, möbliert und nach Bauordnung geprüft. Was nicht passt, ändern Sie im Plan. <a href="/produkt/grundrisse/">Mehr zu Grundrissen</a></p>}
      schritte={GRUNDRISSE} szene={(i, q, still) => <GrundrissSzene i={i} q={q} still={still} />} />
  );
}
