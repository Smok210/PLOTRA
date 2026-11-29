'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { Schrittfolge, type Schritt } from './Schrittfolge';
import { AblaufSzene } from './Nahaufnahmen';
import { GrundrissSzene } from './GrundrissSzenen';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { GESCHOSS } from './grundriss-daten';

const MAX_WEG = Math.max(...GESCHOSS.map((w) => w.l)).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/*
 * Ablauf und Grundriss-Kapitel der Startseite (ruhige Fassung, 29.11.2026):
 * - Ablauf ist ein Überblick in drei großen Karten (Vorbild Snaptrude „How it works“): Grundstück, Vorhaben, Varianten.
 *   Jede Szene spielt einmal ab, sobald ihre Karte sichtbar ist; reduzierte Bewegung zeigt das Endbild. Kein Anhalten beim Scrollen.
 * - Das Grundriss-Kapitel beginnt mit „Varianten vergleichen“ (vorher letzter Schritt des Ablaufs, den sonst kein Kapitel zeigt).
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

/** Überblick: drei Karten aus den fünf Schritten des Ablaufs, Texte aus deren Sätzen */
const UEBERBLICK = [
  { name: 'Grundstück wählen', szene: 1, beschreibung: ABLAUF[1].beschreibung,
    satz: `Adresse oder Flurstück genügt. Drei Klicks in der Karte: Aus 848/a, 849/a und 849 wird ein Grundstück mit ${KENNZAHLEN.grundstueck}.` },
  { name: 'Vorhaben beschreiben', szene: 3, beschreibung: `${ABLAUF[2].beschreibung} ${ABLAUF[3].beschreibung}`,
    satz: 'In eigenen Worten. Was offen ist, fragt der Assistent nach; geändert wird nur mit Ihrer Freigabe.' },
  { name: 'Varianten vergleichen', szene: 4, beschreibung: ABLAUF[4].beschreibung, satz: ABLAUF[4].satz },
];

/** Szene einmal abspielen (q 0 → 1), sobald die Karte zur Hälfte sichtbar ist; versetzt je Karte */
function useEinmalAbspielen(ref: React.RefObject<HTMLElement | null>, verzoegerung: number, dauer = 2600) {
  const ruhig = useReducedMotion() ?? false;
  const [q, setQ] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (ruhig || !el) return;
    setQ(0);
    let raf = 0, start = 0, timer = 0;
    const lauf = (t: number) => {
      if (!start) start = t;
      const k = Math.min(1, (t - start) / dauer);
      setQ(Math.round(k * 300) / 300);
      if (k < 1) raf = requestAnimationFrame(lauf);
    };
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      timer = window.setTimeout(() => { raf = requestAnimationFrame(lauf); }, verzoegerung);
    }, { threshold: 0.5 });
    io.observe(el);
    return () => { io.disconnect(); clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [ref, verzoegerung, dauer, ruhig]);
  return { q, still: ruhig };
}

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
  return (
    <section id="ablauf" className="ueberblick" data-ton="hell" aria-labelledby="ablauf-titel">
      <div className="site-container site-container-wide">
        <div className="ub-kopf">
          <h2 id="ablauf-titel" className="ub-titel">Von der Adresse <span>zur geprüften Variante.</span></h2>
          <p className="ub-lead">Am Beispiel Leipziger Straße 1 in Dresden, mit echten Kataster- und Planungsdaten.</p>
        </div>
        <ol className="ub-karten">
          {UEBERBLICK.map((k, i) => <UeberblickKarte key={k.name} i={i} {...k} />)}
        </ol>
      </div>
    </section>
  );
}

/** Grundriss-Kapitel: Varianten vergleichen, dann die vier Grundriss-Schritte */
const KAPITEL_GRUNDRISSE: Schritt[] = [ABLAUF[4], ...GRUNDRISSE];

export function Grundrisse() {
  return (
    <Schrittfolge id="grundrisse" ton="hell" titel={`${KENNZAHLEN.wohnungen} Wohnungen, ${KENNZAHLEN.wohnungen} Grundrisse.`}
      lead={<p>Generiert, möbliert und nach Bauordnung geprüft. Was nicht passt, ändern Sie im Plan. <a href="/produkt/grundrisse/">Mehr zu Grundrissen</a></p>}
      schritte={KAPITEL_GRUNDRISSE} grund="hell" weg={0.8}
      szene={(i, q, still) => (i === 0 ? <AblaufSzene i={4} q={q} still={still} /> : <GrundrissSzene i={i - 1} q={q} still={still} />)} />
  );
}
