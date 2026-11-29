'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { APP_URL } from '@/inhalt/seiten';
import { KENNZAHLEN, MIX_GROESSEN } from '@/inhalt/beispiel';
import { Titel, bewegungErlaubt } from './Bewegung';
import { PfeilRechts } from './Marke';

/*
 * Schluss der Startseite: die Ausgabe als Dateien mit Vorschau und der KI-Assistent als Einstieg
 * (Vorbild framer.com: ein großes Eingabefeld, darunter Beispielanfragen). Werte aus inhalt/beispiel.ts.
 */

/* ---------- Ausgabe: die Dateien mit Vorschau (ruhige Startseite, 29.11.2026) ----------
 * Links die vier Formate, rechts die Vorschau der gewählten Datei. Nichts läuft von selbst; ein Klick wechselt.
 * PDF: die sieben Blätter (public/img/app-neu/blatt-*.jpg). DXF: der Geschossplan aus der App als Linienzeichnung auf dunklem
 * Grund wie im CAD (grundriss-plan.jpg, umgefärbt). 3DM: das weiße Modell aus der App (darstellung-weiss.jpg, Ausschnitt).
 * XLSX: Wohnungsmix und Kennzahlen aus inhalt/beispiel.ts. */

const BLAETTER = [
  { datei: 'blatt-potenzial', titel: 'Grundstückspotenzial' },
  { datei: 'blatt-visualisierung', titel: 'Visualisierung' },
  { datei: 'blatt-flaechen', titel: 'Flächen und Wohnungen' },
  { datei: 'blatt-abstand', titel: 'Abstandsflächen' },
  { datei: 'blatt-grundriss', titel: 'Grundriss' },
  { datei: 'blatt-fassaden', titel: 'Fassadenansichten' },
  { datei: 'blatt-dichte', titel: 'Dichte und Freiraum' },
];

const DATEIEN = [
  { id: 'pdf', format: 'PDF', name: 'Exposé', zeile: 'Sieben Blätter in A3 oder A4' },
  { id: 'dxf', format: 'DXF', name: 'Pläne', zeile: 'Grundrisse fürs CAD' },
  { id: '3dm', format: '3DM', name: 'Modell', zeile: 'Baukörper für Rhino' },
  { id: 'xlsx', format: 'XLSX', name: 'Flächen', zeile: 'Flächen und Wohnungsmix' },
] as const;
type DateiId = (typeof DATEIEN)[number]['id'];

function VorschauPdf() {
  const [blatt, setBlatt] = useState(0);
  const b = BLAETTER[blatt];
  return (
    <div className="ex-pdf">
      <figure className="ex-blatt">
        <img src={`/img/app-neu/${b.datei}.jpg`} width={1400} height={990} alt={`Blatt ${blatt + 1} von ${BLAETTER.length} des Exposés: ${b.titel}`} />
      </figure>
      <div className="ex-seiten" role="group" aria-label="Blätter des Exposés">
        {BLAETTER.map((x, i) => (
          <button key={x.datei} type="button" aria-pressed={i === blatt} onClick={() => setBlatt(i)} title={x.titel}>
            <img src={`/img/app-neu/${x.datei}.jpg`} width={140} height={99} alt="" loading="lazy" />
            <span className="nur-vorlesen">Blatt {i + 1}: {x.titel}</span>
          </button>
        ))}
      </div>
      <p className="ex-fuss"><b>{String(blatt + 1).padStart(2, '0')}</b> {b.titel}<span>{blatt + 1} / {BLAETTER.length}</span></p>
    </div>
  );
}

function VorschauDxf() {
  return (
    <div className="ex-cad">
      <img src="/img/app-neu/grundriss-plan.jpg" width={1220} height={1340} loading="lazy" alt="Geschossplan 1. Obergeschoss, Westflügel, als Linienzeichnung wie im CAD: Wände, Türen, Möbel und Raumflächen" />
      <p className="ex-fuss ex-fuss--dunkel"><b>1. OG</b> Westflügel · Wände, Türen, Fenster, Möbel</p>
    </div>
  );
}

function Vorschau3dm() {
  return (
    <div className="ex-modell">
      <img src="/img/app-neu/darstellung-weiss.jpg" width={1600} height={824} loading="lazy" alt="Baukörper der Variante 1 als weißes Modell mit der Nachbarbebauung" />
      <p className="ex-fuss"><b>Variante 1</b> U-Form mit Hochpunkt · {KENNZAHLEN.geschosse} Geschosse</p>
    </div>
  );
}

function VorschauXlsx() {
  const spalten = ['A', 'B', 'C', 'D'];
  return (
    <div className="ex-tabelle">
      <table>
        <thead><tr><th aria-hidden="true" />{spalten.map((c) => <th key={c} scope="col" aria-hidden="true">{c}</th>)}</tr></thead>
        <tbody>
          <tr className="ex-kopfzeile"><th scope="row">1</th><td>Wohnungstyp</td><td>Anzahl</td><td>Anteil</td><td>Ø Größe</td></tr>
          {MIX_GROESSEN.map(([typ, anzahl, anteil, groesse], i) => (
            <tr key={typ}><th scope="row">{i + 2}</th><td>{typ}</td><td>{anzahl}</td><td>{anteil} %</td><td>{groesse} m²</td></tr>
          ))}
          <tr className="ex-summe"><th scope="row">{MIX_GROESSEN.length + 2}</th><td>Summe</td><td>{KENNZAHLEN.wohnungen}</td><td>100 %</td><td>{KENNZAHLEN.wohnungMittel}</td></tr>
          <tr><th scope="row">{MIX_GROESSEN.length + 3}</th><td /><td /><td /><td /></tr>
          {[['BGF', KENNZAHLEN.bgf], ['NUF', KENNZAHLEN.nuf], ['GFZ', KENNZAHLEN.gfz], ['GRZ', KENNZAHLEN.grz], ['Stellplätze', KENNZAHLEN.stellplaetze]].map(([k, v], i) => (
            <tr key={k}><th scope="row">{MIX_GROESSEN.length + 4 + i}</th><td>{k}</td><td>{v}</td><td /><td /></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Mappe() {
  const [datei, setDatei] = useState<DateiId>('pdf');
  return (
    <section id="mappe" className="dateien-ausgabe" data-ton="hell" aria-labelledby="ma-titel">
      <div className="site-container site-container-wide">
        <div className="ub-kopf">
          <h2 id="ma-titel" className="ub-titel">Fertig für den nächsten Termin. <span>Und für die Weiterarbeit.</span></h2>
          <p className="ub-lead">Sieben Blätter als PDF in A3 oder A4. Für die Weiterarbeit DXF, 3DM und eine Flächentabelle.</p>
        </div>
        <div className="ex-fenster">
          <ul className="ex-dateien" role="tablist" aria-label="Exportformate">
            {DATEIEN.map((d) => (
              <li key={d.id} role="presentation">
                <button type="button" role="tab" id={`ex-${d.id}`} aria-selected={datei === d.id} aria-controls="ex-vorschau" onClick={() => setDatei(d.id)}>
                  <span className={`ex-format ex-format--${d.id}`}>{d.format}</span>
                  <span className="ex-name"><b>{d.name}</b><small>{d.zeile}</small></span>
                </button>
              </li>
            ))}
          </ul>
          <div id="ex-vorschau" className="ex-vorschau" role="tabpanel" aria-labelledby={`ex-${datei}`}>
            {datei === 'pdf' && <VorschauPdf />}
            {datei === 'dxf' && <VorschauDxf />}
            {datei === '3dm' && <Vorschau3dm />}
            {datei === 'xlsx' && <VorschauXlsx />}
          </div>
        </div>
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
        <Titel id="ki-titel" text="Womit fangen Sie an?" className="ki-h2" />
        <p className="ki-lead">Mit einer Adresse. Oder mit einem Satz zu Ihrem Vorhaben.</p>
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
