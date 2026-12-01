'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { APP_URL } from '@/inhalt/seiten';
import { useKennzahlen, useMix, useSprache, useT, useZahl } from '../sprache';
import { Titel, bewegungErlaubt } from './Bewegung';
import { PfeilRechts } from './Marke';
import { Szene } from './Modell';
import { blickFuer } from './geometrie';
import type { GBauteil } from './gebaeude-daten';
import { GesamtPlan, WOHNUNG_FARBE } from './GesamtPlan';
import { ExposeBlaetter, useBlattTitel } from './ExposeBlaetter';

export { GesamtPlan };

/*
 * Schluss der Startseite: die Ausgabe als Dateien mit Vorschau und der KI-Assistent als Einstieg
 * (Vorbild framer.com: ein großes Eingabefeld, darunter Beispielanfragen). Werte aus inhalt/beispiel.ts.
 */

/* ---------- Ausgabe: die Dateien mit Vorschau (ruhige Startseite, 29.11.2026) ----------
 * Links die vier Formate, rechts die Vorschau der gewählten Datei. Nichts läuft von selbst; ein Klick wechselt.
 * PDF: die Blätter des Beispiels als Vektorblätter aus den Studiendaten (ExposeBlaetter.tsx; die Zahl der Blätter ist variabel). DXF: der ganze Geschossplan des 1. OG aus den Vektordaten, hell.
 * 3DM: das Modell aus dem Einstieg mit plastischer Fassade (Modell.tsx, ruhig, ohne Maßketten).
 * XLSX: Wohnungsmix und Kennzahlen aus inhalt/beispiel.ts. */


const DATEIEN = [
  { id: 'pdf', format: 'PDF', name: 'Exposé', zeile: 'Präsentationsblätter in A3 oder A4', en: ['Site report', 'Presentation sheets in A3 or A4'] },
  { id: 'dxf', format: 'DXF', name: 'Pläne', zeile: 'Grundrisse fürs CAD', en: ['Plans', 'Floor plans for CAD'] },
  { id: '3dm', format: '3DM', name: 'Modell', zeile: 'Baukörper für Rhino', en: ['Model', 'Massing for Rhino'] },
  { id: 'xlsx', format: 'XLSX', name: 'Flächen', zeile: 'Flächen und Wohnungsmix', en: ['Areas', 'Areas and unit mix'] },
] as const;
type DateiId = (typeof DATEIEN)[number]['id'];

function VorschauPdf() {
  const t = useT();
  const titel = useBlattTitel();
  const [blatt, setBlatt] = useState(0);
  return (
    <div className="ex-pdf">
      <figure className="ex-blatt" aria-label={t(`Blatt ${titel[blatt]} des Exposés`, `Sheet ${titel[blatt]} of the site report`)}>
        <ExposeBlaetter blatt={blatt} />
      </figure>
      <div className="ex-seiten" role="group" aria-label={t('Blätter des Exposés', 'Sheets of the site report')}>
        {titel.map((x, i) => (
          <button key={x} type="button" aria-pressed={i === blatt} onClick={() => setBlatt(i)}>
            <b>{String(i + 1).padStart(2, '0')}</b><span>{x}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function VorschauDxf() {
  const t = useT();
  const [bauteile, setBauteile] = useState<(GBauteil | null)[] | null>(null);
  useEffect(() => {
    let aus = false;
    import('./gebaeude-daten').then((m) => { if (!aus) setBauteile(m.BAUTEILE); });
    return () => { aus = true; };
  }, []);
  return (
    <div className="ex-cad">
      <div className="ex-cad-blatt" role="img" aria-label={t('Geschossplan 1. Obergeschoss, alle Bauteile der U-Form: Wände, Fenster, Türen und Möbel als Linienzeichnung', 'First floor plan, all sections of the U-shape: walls, windows, doors and furniture as a line drawing')}>
        <GesamtPlan bauteile={bauteile} />
      </div>
      <p className="ex-fuss"><b>{t('1. OG', '1st floor')}</b> {t('alle Bauteile · Wände, Türen, Fenster, Möbel', 'all sections · walls, doors, windows, furniture')}</p>
    </div>
  );
}

const BLICK_MODELL = blickFuer(0);

function Vorschau3dm() {
  const t = useT();
  const KENNZAHLEN = useKennzahlen();
  return (
    <div className="ex-modell">
      <div className="ex-modell-szene">
        <Szene p={1} fassade={1} blick={BLICK_MODELL} still masse={false} label={t(`Modell der Variante 1: U-Form mit Hochpunkt, ${KENNZAHLEN.geschosse} Geschosse, Fenster, Schaufenster im Erdgeschoss und Balkone, mit der Nachbarbebauung`, `Model of scenario 1: U-shape with high point, ${KENNZAHLEN.geschosse} floors, windows, shop windows on the ground floor and balconies, with the neighbouring buildings`)} />
      </div>
      <p className="ex-fuss ex-fuss--dunkel"><b>{t('Variante 1', 'Scenario 1')}</b> {t('U-Form mit Hochpunkt', 'U-shape with high point')} · {KENNZAHLEN.geschosse} {t('Geschosse · Fassade mit Fenstern und Balkonen', 'floors · facade with windows and balconies')}</p>
    </div>
  );
}

/* XLSX (30.11.2026): Abbild der Excel-Datei aus der App – Titel und Unterzeile, Graphit-Kopfzeile, feine Linien,
 * Wohnungstyp mit Farbquadrat, Summenzeile; unten die Blattreiter (Kennzahlen, Wohnungsmix, Wohnungen). */
type Blatt = 'kennzahlen' | 'mix' | 'wohnungen';
const BLAETTER: { id: Blatt; de: string; en: string }[] = [
  { id: 'kennzahlen', de: 'Kennzahlen', en: 'Key figures' },
  { id: 'mix', de: 'Wohnungsmix', en: 'Unit mix' },
  { id: 'wohnungen', de: 'Wohnungen', en: 'Units' },
];
const ROEMISCH = ['I', 'II', 'III', 'IV', 'V', 'VI'];
/** Wohnungstyp mit kleinem Farbquadrat in der Wohnungsfarbe */
const Typ = ({ zi, children }: { zi: number; children: string }) => (
  <span className="ex-typ"><i style={{ background: WOHNUNG_FARBE[Math.min(4, Math.max(0, zi - 1))] }} aria-hidden="true" />{children}</span>
);

export function VorschauXlsx() {
  const t = useT();
  const [bauteile, setBauteile] = useState<(GBauteil | null)[] | null>(null);
  useEffect(() => {
    let aus = false;
    import('./gebaeude-daten').then((m) => { if (!aus) setBauteile(m.BAUTEILE); });
    return () => { aus = true; };
  }, []);
  const en = useSprache() === 'en';
  const fmt = useZahl();
  const KENNZAHLEN = useKennzahlen();
  const MIX_GROESSEN = useMix();
  const [blatt, setBlatt] = useState<Blatt>('mix');
  const titel = BLAETTER.find((b) => b.id === blatt)!;
  const wohnungen = (bauteile ?? []).flatMap((b, i) => (b ? b.wohnungen.map((w) => ({ teil: i, ...w })) : []));
  const zi = (typ: string) => parseInt(typ, 10) || 1;
  return (
    <div className="ex-tabelle">
      <div className="ex-blattflaeche">
        <p className="ex-xl-titel">Leipziger Straße 1 – {t('Variante A', 'Scenario A')}</p>
        <p className="ex-xl-unter">{en ? titel.en : titel.de} · PLOTRA · {t('28. Nov. 2026', '28 Nov 2026')}</p>
        {blatt === 'mix' && (
          <table>
            <thead><tr><th scope="col">{t('Typ', 'Type')}</th><th scope="col">{t('Anzahl', 'Count')}</th><th scope="col">{t('Anteil', 'Share')}</th><th scope="col">{t('Ø Größe [m²]', 'Avg. size [m²]')}</th></tr></thead>
            <tbody>
              {MIX_GROESSEN.map(([typ, anzahl, anteil, groesse]) => (
                <tr key={typ}><td><Typ zi={zi(typ)}>{typ}</Typ></td><td>{anzahl}</td><td>{fmt(anteil, 1)} %</td><td>{groesse}</td></tr>
              ))}
            </tbody>
            <tfoot><tr><td>{t('Summe', 'Total')}</td><td>{KENNZAHLEN.wohnungen}</td><td>100 %</td><td>{KENNZAHLEN.wohnungMittel.replace(/\s*m²/, '')}</td></tr></tfoot>
          </table>
        )}
        {blatt === 'kennzahlen' && (
          <table className="ex-xl-kennzahlen">
            <thead><tr><th scope="col">{t('Kennzahl', 'Metric')}</th><th scope="col">{t('Wert', 'Value')}</th></tr></thead>
            <tbody>
              <tr className="ex-xl-abschnitt"><td colSpan={2}>{t('Flächen', 'Areas')}</td></tr>
              {[[t('Grundstück', 'Plot'), KENNZAHLEN.grundstueck], [t('BGF', 'GFA'), KENNZAHLEN.bgf], [t('NUF', 'NIA'), KENNZAHLEN.nuf], [t('Bebaute Fläche', 'Footprint area'), KENNZAHLEN.bebaut]].map(([k, v]) => <tr key={k}><td>{k}</td><td>{v}</td></tr>)}
              <tr className="ex-xl-abschnitt"><td colSpan={2}>{t('Kennwerte', 'Ratios')}</td></tr>
              {[[t('GFZ', 'FAR'), KENNZAHLEN.gfz], ['GRZ', KENNZAHLEN.grz], [t('NUF / BGF', 'NIA / GFA'), KENNZAHLEN.nufAnteil]].map(([k, v]) => <tr key={k}><td>{k}</td><td>{v}</td></tr>)}
              <tr className="ex-xl-abschnitt"><td colSpan={2}>{t('Mengen', 'Quantities')}</td></tr>
              {[[t('Wohnungen', 'Units'), KENNZAHLEN.wohnungen], [t('Stellplätze', 'Parking spots'), KENNZAHLEN.stellplaetze]].map(([k, v]) => <tr key={k}><td>{k}</td><td>{v}</td></tr>)}
            </tbody>
          </table>
        )}
        {blatt === 'wohnungen' && (
          <table>
            <thead><tr><th scope="col">{t('Bauteil', 'Section')}</th><th scope="col">{t('Geschoss', 'Floor')}</th><th scope="col">{t('Wohnung', 'Unit')}</th><th scope="col">{t('Typ', 'Type')}</th><th scope="col">{t('NUF [m²]', 'NIA [m²]')}</th></tr></thead>
            <tbody>
              {wohnungen.map((w) => (
                <tr key={`${w.teil}-${w.w}`}><td>{ROEMISCH[w.teil]}</td><td>{t('1. OG', '1st floor')}</td><td>{w.w}</td><td><Typ zi={w.zi}>{en ? `${w.zi}-room` : `${w.zi}-Zi.`}</Typ></td><td>{fmt(w.m2, 1)}</td></tr>
              ))}
            </tbody>
            <tfoot><tr><td>{t('Summe', 'Total')}</td><td /><td>{wohnungen.length}</td><td /><td>{fmt(wohnungen.reduce((a, w) => a + w.m2, 0), 1)}</td></tr></tfoot>
          </table>
        )}
      </div>
      <div className="ex-reiter" role="tablist" aria-label={t('Tabellenblätter', 'Sheets')}>
        {BLAETTER.filter((b) => b.id !== 'wohnungen' || wohnungen.length).map((b) => (
          <button key={b.id} type="button" role="tab" aria-selected={blatt === b.id} onClick={() => setBlatt(b.id)}>{en ? b.en : b.de}</button>
        ))}
      </div>
    </div>
  );
}

/** Ausgabe-Fenster: links die vier Dateien, rechts die Vorschau (Startseite und Produktseite Export) */
export function AusgabeFenster() {
  const t = useT();
  const en = useSprache() === 'en';
  const [datei, setDatei] = useState<DateiId>('pdf');
  return (
    <div className="ex-fenster">
      <ul className="ex-dateien" role="tablist" aria-label={t('Exportformate', 'Export formats')}>
        {DATEIEN.map((d) => (
          <li key={d.id} role="presentation">
            <button type="button" role="tab" id={`ex-${d.id}`} aria-selected={datei === d.id} aria-controls="ex-vorschau" onClick={() => setDatei(d.id)}>
              <span className={`ex-format ex-format--${d.id}`}>{d.format}</span>
              <span className="ex-name"><b>{en ? d.en[0] : d.name}</b><small>{en ? d.en[1] : d.zeile}</small></span>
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
  );
}

export function Mappe() {
  const t = useT();
  return (
    <section id="mappe" className="dateien-ausgabe" data-ton="hell" aria-labelledby="ma-titel">
      <div className="site-container site-container-wide">
        <div className="ub-kopf">
          <h2 id="ma-titel" className="ub-titel">{t('Fertig für den nächsten Termin.', 'Ready for the next meeting.')} <span>{t('Und für die Weiterarbeit.', 'And for the work after it.')}</span></h2>
          <p className="ub-lead">{t('Ein Exposé in A3 oder A4, dazu Pläne fürs CAD, das Modell für Rhino und die Flächentabelle.', 'A site report in A3 or A4, plus plans for CAD, the model for Rhino and the area table.')}</p>
        </div>
        <AusgabeFenster />
      </div>
    </section>
  );
}

/* ---------- Abschluss: der KI-Assistent als Einstieg ---------- */

// Beispielanfragen aus der App (Assistent, Vorschläge je Modus)
const ANFRAGEN = {
  de: ['Wie viel Wohnfläche passt auf das Grundstück?', 'Sind die Abstandsflächen eingehalten?', 'Soll ich eine Variante mit mehr Zweizimmerwohnungen rechnen?', 'Erkläre BGF und Nutzungsfläche nach DIN 277'],
  en: ['How much living area fits on the plot?', 'Are the setback areas met?', 'Should I calculate a scenario with more two-room units?', 'Explain GFA and usable floor area under DIN 277'],
};
const BEISPIELE_ALLE = {
  de: ['Leipziger Straße 1, Dresden: rund 100 Wohnungen, Gewerbe im Erdgeschoss …', 'Rechne mir eine Variante mit Punkthäusern und GFZ 2,0 …', 'Wie viele Stellplätze braucht das Projekt?'],
  en: ['Leipziger Straße 1, Dresden: around 100 units, commercial on the ground floor …', 'Calculate a scenario with point houses and FAR 2.0 …', 'How many parking spots does the project need?'],
};

function useTipper(an: boolean) {
  const BEISPIELE = BEISPIELE_ALLE[useSprache()];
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
  }, [an, BEISPIELE]);
  return text;
}

export function Abschluss({ oben }: { oben?: React.ReactNode } = {}) {
  const t = useT();
  const lang = useSprache();
  const KENNZAHLEN = useKennzahlen();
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
        {oben}
        <Titel id="ki-titel" text={t('Womit fangen Sie an?', 'Where do you start?')} className="ki-h2" />
        <p className="ki-lead">{t('Mit einer Adresse. Oder mit einem Satz zu Ihrem Vorhaben.', 'With an address. Or with one sentence about your project.')}</p>
        <form className="ki-feld" action={`${APP_URL}project/new`} method="get" onSubmit={absenden}>
          <label htmlFor="ki-eingabe" className="nur-vorlesen">{t('Adresse oder Vorhaben', 'Address or project')}</label>
          <textarea id="ki-eingabe" name="adresse" rows={3} value={wert} onChange={(e) => setWert(e.target.value)} placeholder={platzhalter || ' '} spellCheck={false} />
          <div className="ki-feld-fuss">
            <button type="submit">{t('Kostenlos starten', 'Start for free')}<PfeilRechts className="size-4" /></button>
          </div>
        </form>
        <ul className="ki-anfragen" aria-label={t('Beispielanfragen', 'Example requests')}>
          {ANFRAGEN[lang].map((a) => <li key={a}><button type="button" onClick={() => setWert(a)}>{a}</button></li>)}
        </ul>
        <p className="ki-fuss">{t('Tarif Free: ein Projekt, 50 Credits im Monat.', 'Free plan: one project, 50 credits per month.')} <a href={lang === 'en' ? '/en/pricing/' : '/preise/'}>{t('Alle Tarife', 'All plans')}</a></p>
      </div>
    </section>
  );
}
