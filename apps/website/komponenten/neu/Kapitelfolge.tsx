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
  { name: 'Adresse eingeben', satz: 'Adresse oder Flurstück eintippen. PLOTRA findet den Ort und lädt Kataster, Nachbarhäuser und Bäume.',
    beschreibung: 'Suchfeld mit „Leipziger Straße 1, Dresden“, darunter die Vorschläge; der erste wird gewählt.' },
  { name: 'Flurstücke wählen', satz: 'Die Flurstücke auf der Karte anklicken. Die Grenze des Grundstücks schließt sich daraus.',
    beschreibung: `Katasterkarte; die Flurstücke 848/a, 849/a und 849 werden gewählt, zusammen ${KENNZAHLEN.grundstueck}.` },
  { name: 'Vorhaben beschreiben', satz: 'Dem KI-Assistenten in einem Satz sagen, was entstehen soll. Er liest Grundstück und Planungsrecht mit.',
    beschreibung: 'Eingabe: rund 100 Wohnungen, Gewerbe im Erdgeschoss, Tiefgarage. Der Assistent liest die Variante und fragt nach Höhe und Dichte.' },
  { name: 'Rückfragen beantworten', satz: 'Der Assistent fragt, was er nicht weiß, und ändert das Projekt erst nach Ihrer Freigabe.',
    beschreibung: 'Antwort: Hochpunkt bis VIII Geschosse, GFZ etwa 3,0. Freigabe „Erlauben“, dann „Zone bebauen“ für fünf Bauformen und „Abstandsflächen prüfen“.' },
  { name: 'Varianten vergleichen', satz: 'Fünf Bauformen auf demselben Grundstück, jede mit geprüften Abstandsflächen. Eine wählen und weiterarbeiten.',
    beschreibung: 'Punkthäuser, Zeilen, Winkel, Blockrand und U-Form mit Hochpunkt erscheinen nacheinander mit Wohnungszahl, GFZ und Abstandsflächen; die U-Form wird gewählt.' },
];

const GRUNDRISSE: Schritt[] = [
  { name: 'Geschoss prüfen', satz: 'Jedes Geschoss ist in Wohnungen geteilt. Die Rettungswege bis zum Treppenraum sind gemessen.',
    beschreibung: `1. Obergeschoss der U-Form mit 24 Wohnungen nach Zimmerzahl; Rettungswege zeichnen sich, der längste misst ${MAX_WEG} m bei zulässigen 35 m.` },
  { name: 'Grundrisse rechnen', satz: 'Wände, Türen, Fenster und Möbel für jede Wohnung. Geprüft nach Landesbauordnung.',
    beschreibung: 'Der Grundriss von Bauteil 1 zeichnet sich: vier Wohnungen mit zwei und drei Zimmern, möbliert und beschriftet.' },
  { name: 'Wohnung wählen', satz: 'Eine Wohnung anklicken: Typ, Fläche und Räume auf einen Blick.',
    beschreibung: 'Wohnung 1 wird gewählt: 3 Zimmer, 75,7 m² Wohnfläche, Räume mit Flächen; Klick auf „Bearbeiten“.' },
  { name: 'Per Drag & Drop verbessern', satz: 'Wände ziehen, Möbel verschieben. Flächen rechnen mit, Hinweise und Bewegungsflächen prüfen jede Änderung.',
    beschreibung: 'Die Prüfung meldet: keine Abstellfläche, die Dielennische ist offen. Mit dem Wandwerkzeug wird eine Wand mit Tür eingezogen, aus der Nische wird ein Abstellraum mit 5,7 m², der Hinweis erlischt. Am Bett erscheinen die Bewegungsflächen von 0,70 m; zu nah an der Wand wird die Fläche rot.' },
];

export function Ablauf() {
  return (
    <Schrittfolge id="ablauf" ton="hell" titel="Von der Adresse zur fertigen Studie."
      lead={<p>Mit Grundrissen, vorgeprüft gegen die Landesbauordnung. Am Beispiel der Leipziger Straße 1 in Dresden.</p>}
      schritte={ABLAUF} buehnenSchluessel={ABLAUF_BUEHNE} szene={(i, q, still) => <AblaufSzene i={i} q={q} still={still} />} />
  );
}

export function Grundrisse() {
  return (
    <Schrittfolge id="grundrisse" ton="hell" titel={`${KENNZAHLEN.wohnungen} Wohnungen. Jede mit Grundriss.`}
      lead={<p>Erst das Geschoss, dann die Wohnung, dann Ihre Handschrift. <a href="/produkt/grundrisse/">Grundrisse im Detail</a></p>}
      schritte={GRUNDRISSE} szene={(i, q, still) => <GrundrissSzene i={i} q={q} still={still} />} />
  );
}
