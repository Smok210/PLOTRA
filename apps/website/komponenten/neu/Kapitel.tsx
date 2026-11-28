'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { APP_URL } from '@/inhalt/seiten';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { Einblenden, Titel, bewegungErlaubt, ScrollTrigger, useIsoLayoutEffect } from './Bewegung';
import { Mark, PfeilRechts } from './Marke';

/*
 * Schluss der Startseite: die Mappe für den nächsten Termin (fächert sich auf) und der KI-Assistent als Einstieg
 * (Vorbild framer.com: ein großes Eingabefeld, darunter Beispielanfragen). Werte aus inhalt/beispiel.ts.
 */

/* ---------- Mappe: geschlossen, der Deckel klappt auf, die sieben Blätter fächern sich ---------- */

const BLAETTER = [
  { datei: 'blatt-potenzial', titel: 'Grundstückspotenzial' },
  { datei: 'blatt-visualisierung', titel: 'Visualisierung' },
  { datei: 'blatt-flaechen', titel: 'Flächen und Wohnungen' },
  { datei: 'blatt-abstand', titel: 'Abstandsflächen' },
  { datei: 'blatt-grundriss', titel: 'Grundriss' },
  { datei: 'blatt-fassaden', titel: 'Fassadenansichten' },
  { datei: 'blatt-dichte', titel: 'Dichte und Freiraum' },
];
const klemm = (v: number) => Math.min(1, Math.max(0, v));
const ab = (q: number, a: number, b: number) => klemm((q - a) / (b - a));
const inOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function Mappe() {
  const spur = useRef<HTMLElement>(null);
  const buehne = useRef<HTMLDivElement>(null);
  const [p, setP] = useState(1);
  useIsoLayoutEffect(() => {
    const el = spur.current, st = buehne.current;
    if (!el || !st || !bewegungErlaubt()) return;
    const t = ScrollTrigger.create({
      trigger: el, start: 'top top', end: () => `+=${window.innerHeight * 1.6}`, pin: st,
      onUpdate: (s) => setP(Math.round(s.progress * 600) / 600), onRefresh: (s) => setP(s.progress),
    });
    return () => t.kill();
  }, []);
  const deckel = inOut(ab(p, 0.08, 0.36));
  const faecher = inOut(ab(p, 0.34, 0.82));
  const n = BLAETTER.length;
  return (
    <section ref={spur} id="mappe" className="mappe-neu" data-ton="hell" aria-labelledby="ma-titel">
      <div ref={buehne} className="ma-buehne">
        <div className="site-container site-container-wide ma-kopf">
          <Titel id="ma-titel" text="Eine Mappe für den nächsten Termin." className="ab-h2" />
          <div>
            <Einblenden><p className="ma-lead">Das Grundstücksexposé für Bauherr, Bank oder Planungsamt: sieben Blätter, aus der gewählten Variante gerechnet. Dazu die Dateien für die Weiterarbeit im Büro.</p></Einblenden>
          </div>
        </div>
        <div className="ma-tisch">
          <div className="ma-stapel">
            {BLAETTER.map((b, i) => {
              const m = i - (n - 1) / 2;
              const w = m * 6.5 * faecher;
              const hub = 0;
              const sicht = i === 0 ? 1 : ab(deckel, 0.6, 1);
              return (
                <figure key={b.datei} className="ma-fblatt" style={{ transform: `rotate(${w}deg) translateY(${hub - 6 * faecher}%)`, zIndex: i, opacity: sicht }}>
                  <img src={`/img/app-neu/${b.datei}.jpg`} width={1400} height={990} loading="lazy" alt={`Blatt ${i + 1} des Grundstücksexposés: ${b.titel}`} />
                  <figcaption style={{ opacity: ab(faecher, 0.7, 1) }}><b>{String(i + 1).padStart(2, '0')}</b>{b.titel}</figcaption>
                </figure>
              );
            })}
            <div className="ma-deckel" style={{ transform: `perspective(2200px) rotateX(${deckel * 172}deg)`, opacity: deckel > 0.97 ? 0 : 1 }} aria-hidden="true">
              <div className="ma-deckel-vorn">
                <Mark className="size-7" />
                <p className="ma-deckel-titel">Grundstücksexposé</p>
                <p className="ma-deckel-ort">{KENNZAHLEN.adresse}<br />Variante 1 · U-Form mit Hochpunkt</p>
                <p className="ma-deckel-fuss"><span>7 Blätter</span><span>A3 quer</span></p>
              </div>
            </div>
          </div>
        </div>
        <ul className="ma-formate" aria-label="Exportformate" style={{ opacity: 0.25 + 0.75 * ab(faecher, 0.6, 1) }}>
          {[['PDF', 'Exposé in A3 und A4'], ['DXF', 'Pläne fürs CAD'], ['3DM', 'Modell für Rhino'], ['XLSX', 'Flächen und Wohnungsmix']].map(([f, z]) => <li key={f}><b>{f}</b><span>{z}</span></li>)}
        </ul>
      </div>
    </section>
  );
}

/* ---------- Abschluss: der KI-Assistent als Einstieg ---------- */

// Beispielanfragen aus der App (Assistent, Vorschläge je Modus)
const ANFRAGEN = [
  'Wie viel Wohnfläche passt auf das Grundstück?',
  'Sind die Abstandsflächen eingehalten?',
  'Soll ich eine Variante mit mehr Zweizimmerwohnungen rechnen?',
  'Erkläre BGF und Nutzungsfläche nach DIN 277',
];
const BEISPIELE = [
  'Leipziger Straße 1, Dresden: rund 100 Wohnungen, Gewerbe im Erdgeschoss …',
  'Rechne mir eine Variante mit Punkthäusern und GFZ 2,0 …',
  'Wie viele Stellplätze braucht das Projekt?',
];

function useTipper(an: boolean) {
  const [text, setText] = useState(BEISPIELE[0]);
  useEffect(() => {
    if (!an || !bewegungErlaubt()) return;
    let i = 0, k = 0, warten = 0;
    const id = window.setInterval(() => {
      const ziel = BEISPIELE[i];
      if (warten > 0) { warten--; return; }
      k++;
      if (k > ziel.length + 1) { i = (i + 1) % BEISPIELE.length; k = 0; warten = 4; setText(''); return; }
      setText(ziel.slice(0, k));
      if (k === ziel.length) warten = 38;
    }, 45);
    return () => window.clearInterval(id);
  }, [an]);
  return text;
}

export function Abschluss() {
  const ref = useRef<HTMLElement>(null);
  const [sichtbar, setSichtbar] = useState(false);
  const [wert, setWert] = useState('');
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setSichtbar(e.isIntersecting), { threshold: 0.3 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const platzhalter = useTipper(sichtbar && !wert);
  const absenden = (ev: FormEvent<HTMLFormElement>) => {
    const feld = ev.currentTarget.elements.namedItem('adresse') as HTMLTextAreaElement | null;
    if (feld && !feld.value.trim()) feld.value = KENNZAHLEN.adresse;
  };
  return (
    <section ref={ref} id="assistent" className="ki-schluss" data-ton="hell" aria-labelledby="ki-titel">
      <div className="ki-licht" aria-hidden="true" />
      <div className="site-container ki-innen">
        <Titel id="ki-titel" text="Sagen Sie PLOTRA, was Sie vorhaben." className="ki-h2" />
        <p className="ki-lead">Der Assistent kennt Ihr Projekt, rechnet nach, statt zu raten, und fragt, bevor er etwas ändert.</p>
        <form className="ki-feld" action={`${APP_URL}project/new`} method="get" onSubmit={absenden}>
          <label htmlFor="ki-eingabe" className="nur-vorlesen">Adresse oder Vorhaben</label>
          <textarea id="ki-eingabe" name="adresse" rows={3} value={wert} onChange={(e) => setWert(e.target.value)} placeholder={platzhalter || ' '} spellCheck={false} />
          <div className="ki-feld-fuss">
            <button type="submit">Kostenlos starten<PfeilRechts className="size-4" /></button>
          </div>
        </form>
        <ul className="ki-anfragen" aria-label="Beispielanfragen">
          {ANFRAGEN.map((a) => <li key={a}><button type="button" onClick={() => setWert(a)}>{a}</button></li>)}
        </ul>
        <p className="ki-fuss">Tarif Free: ein Projekt, 50 Credits im Monat. <a href="/preise/">Alle Tarife</a></p>
      </div>
    </section>
  );
}
