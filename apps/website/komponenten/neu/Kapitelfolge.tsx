'use client';

import { useRef } from 'react';
import { AblaufSzene } from './Nahaufnahmen';
import { useEinmalAbspielen } from './abspielen';
import { GrundrissSzene } from './GrundrissSzenen';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { useKennzahlen, useSprache, useT } from '../sprache';
import { GESCHOSS } from './grundriss-daten';

const MAX = Math.max(...GESCHOSS.map((w) => w.l));
const MAX_WEG = MAX.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const MAX_WEG_EN = MAX.toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/*
 * Ablauf und Grundriss-Kapitel der Startseite (ruhige Fassung, 29.11.2026):
 * - Ablauf ist ein Überblick in drei großen Karten (Vorbild Snaptrude „How it works“): Grundstück, Vorhaben, Varianten.
 *   Jede Szene spielt einmal ab, sobald ihre Karte sichtbar ist; reduzierte Bewegung zeigt das Endbild. Kein Anhalten beim Scrollen.
 * - „Varianten vergleichen“ steht nur im Überblick (dritte Karte), nicht noch einmal im Grundriss-Kapitel.
 * - Grundrisse als Kapitel nach dem Vorbild Linear: ein großes Bild, das sich einmal zeichnet, darunter drei Merkmale. Kein Umschalten.
 * Szenen in Nahaufnahmen.tsx und GrundrissSzenen.tsx, Daten aus der App (ablauf-daten.ts, grundriss-daten.ts).
 */

type Schritt = { name: string; satz: string; beschreibung: string };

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

/** Überblick: drei Karten aus den fünf Schritten des Ablaufs, Texte aus deren Sätzen */
const UEBERBLICK = [
  { name: 'Grundstück wählen', szene: 1, beschreibung: ABLAUF[1].beschreibung,
    satz: `Adresse eingeben, Flurstücke anklicken. Kataster, Nachbargebäude und Bäume laden mit; aus 848/a, 849/a und 849 werden ${KENNZAHLEN.grundstueck}.` },
  { name: 'Vorhaben beschreiben', szene: 3, beschreibung: `${ABLAUF[2].beschreibung} ${ABLAUF[3].beschreibung}`,
    satz: 'In eigenen Worten, etwa „rund 100 Wohnungen, Gewerbe im Erdgeschoss“. Der Assistent fragt nach und ändert nur mit Ihrer Freigabe.' },
  { name: 'Varianten vergleichen', szene: 4, beschreibung: ABLAUF[4].beschreibung, satz: 'Fünf Bauformen, jede gegen die Abstandsflächen geprüft. Sie wählen eine, PLOTRA rechnet weiter.' },
];

/** Englische Fassung des Überblicks (Begriffe der App) */
const UEBERBLICK_EN = [
  { name: 'Choose the plot', szene: 1, beschreibung: 'Cadastral map; parcels 848/a, 849/a and 849 are selected, together 3,566 m².',
    satz: 'Enter an address, click the parcels. Cadastre, neighbouring buildings and trees load with them; 848/a, 849/a and 849 become 3,566 m².' },
  { name: 'Describe the project', szene: 3, beschreibung: 'Input: around 100 units, commercial on the ground floor, underground garage. The assistant reads the scenario and asks about height and density. Answer: high point up to VIII floors, FAR around 3.0. Approval, then “Build zone” for five building types and “Check setback areas”.',
    satz: 'In your own words, such as “around 100 units, commercial on the ground floor”. The assistant asks follow-up questions and only changes things with your approval.' },
  { name: 'Compare scenarios', szene: 4, beschreibung: 'Point houses, rows, L-shape, perimeter block and U-shape with high point appear one after another with units, FAR and setback areas; the U-shape is selected.',
    satz: 'Five building types, each checked against the setback areas. You choose one, PLOTRA keeps calculating.' },
];

function UeberblickKarte({ i, name, satz, beschreibung, szene }: { i: number; name: string; satz: string; beschreibung: string; szene: number }) {
  const bild = useRef<HTMLDivElement>(null);
  const { q, still } = useEinmalAbspielen(bild, i * 260);
  return (
    <li className="ub-karte">
      <div ref={bild} className="ub-bild" aria-hidden="true">
        <div className={`nh-szene nh-ablauf-${szene}`}><AblaufSzene i={szene} q={q} still={still} /></div>
      </div>
      <div className="ub-text">
        <h3 className="ub-name"><span className="ub-nr">{i + 1}</span>{name}</h3>
        <p className="ub-satz">{satz}</p>
        <p className="nur-vorlesen">{beschreibung}</p>
      </div>
    </li>
  );
}

export function Ablauf() {
  const t = useT();
  const karten = useSprache() === 'en' ? UEBERBLICK_EN : UEBERBLICK;
  return (
    <section id="ablauf" className="ueberblick" data-ton="hell" aria-labelledby="ablauf-titel">
      <div className="site-container site-container-wide">
        <div className="ub-kopf">
          <h2 id="ablauf-titel" className="ub-titel">{t('Drei Schritte.', 'Three steps.')} <span>{t('Eine geprüfte Variante.', 'One checked scenario.')}</span></h2>
          <p className="ub-lead">{t('Am Beispiel Leipziger Straße 1 in Dresden, mit echten Kataster- und Planungsdaten.', 'Using the example of Leipziger Straße 1 in Dresden, with real cadastral and planning data.')}</p>
        </div>
        <ol className="ub-karten">
          {karten.map((k, i) => <UeberblickKarte key={k.name} i={i} {...k} />)}
        </ol>
      </div>
    </section>
  );
}

/** Grundriss-Kapitel nach dem Vorbild Linear: Titel links, Satz rechts, ein großes Bild, darunter drei Merkmale */
export function Grundrisse() {
  const bild = useRef<HTMLDivElement>(null);
  const { q, still } = useEinmalAbspielen(bild, 0, 3000, 0.35);
  const t = useT();
  const en = useSprache() === 'en';
  const n = useKennzahlen().wohnungen;
  const weg = en ? MAX_WEG_EN : MAX_WEG;
  return (
    <section id="grundrisse" className="kapitel-linear" data-ton="hell" aria-labelledby="grundrisse-titel">
      <div className="site-container site-container-wide">
        <div className="ub-kopf">
          <h2 id="grundrisse-titel" className="ub-titel">{n} {t('Wohnungen,', 'units,')} <span>{n} {t('Grundrisse.', 'floor plans.')}</span></h2>
          <div className="kl-lead">
            <p>{t('Jede Wohnung generiert, möbliert und nach Landesbauordnung geprüft. Was nicht passt, ändern Sie direkt im Plan.', 'Every unit generated, furnished and checked against state building law. Whatever does not fit, you change directly in the plan.')}</p>
            <a href={en ? '/en/product/floor-plans/' : '/produkt/grundrisse/'} className="kl-mehr">{t('Mehr zu Grundrissen', 'More about floor plans')}<span aria-hidden="true"> →</span></a>
          </div>
        </div>
        <div className="kl-buehne">
          <div ref={bild} className="kl-bild" aria-hidden="true">
            <div className="nh-szene nh-grundrisse-1"><GrundrissSzene i={1} q={0.33 + 0.67 * q} still={still} /></div>
          </div>
          <p className="nur-vorlesen">{t(GRUNDRISSE[1].beschreibung, 'The floor plan of section 1 is drawn: four units with two and three rooms, furnished and labelled.')}</p>
        </div>
        <ul className="kl-merkmale">
          <li><h3>{t('Rettungswege gemessen', 'Escape routes measured')}</h3><p>{t(`24 Wohnungen im 1. OG, für jede der Rettungsweg bis zum Treppenraum. Der längste misst ${weg} m bei zulässigen 35 m.`, `24 units on the first floor, each with its escape route to the staircase. The longest is ${weg} m, 35 m are permitted.`)}</p></li>
          <li><h3>{t('Möbliert und geprüft', 'Furnished and checked')}</h3><p>{t('Wände, Türen, Fenster und Möbel für jede Wohnung, geprüft nach Sächsischer Bauordnung.', 'Walls, doors, windows and furniture for every unit, checked against the Saxon building code.')}</p></li>
          <li><h3>{t('Im Plan ändern', 'Change it in the plan')}</h3><p>{t('Türen, Wände und Möbel per Drag & Drop verschieben. Flächen und Bewegungsflächen rechnen mit.', 'Move doors, walls and furniture by drag and drop. Areas and clearances update as you go.')}</p></li>
        </ul>
      </div>
    </section>
  );
}
