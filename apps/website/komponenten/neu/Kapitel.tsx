'use client';

import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { APP_URL } from '@/inhalt/seiten';
import { KENNZAHLEN, MIX_GROESSEN } from '@/inhalt/beispiel';
import { Titel, bewegungErlaubt } from './Bewegung';
import { PfeilRechts } from './Marke';
import { Szene } from './Modell';
import { blickFuer } from './geometrie';
import type { GBauteil } from './gebaeude-daten';

/*
 * Schluss der Startseite: die Ausgabe als Dateien mit Vorschau und der KI-Assistent als Einstieg
 * (Vorbild framer.com: ein großes Eingabefeld, darunter Beispielanfragen). Werte aus inhalt/beispiel.ts.
 */

/* ---------- Ausgabe: die Dateien mit Vorschau (ruhige Startseite, 29.11.2026) ----------
 * Links die vier Formate, rechts die Vorschau der gewählten Datei. Nichts läuft von selbst; ein Klick wechselt.
 * PDF: die Blätter des Beispiels (public/img/app-neu/blatt-*.jpg; die Zahl der Blätter ist variabel). DXF: der ganze Geschossplan des 1. OG aus den Vektordaten, hell.
 * 3DM: das Modell aus dem Einstieg mit plastischer Fassade (Modell.tsx, ruhig, ohne Maßketten).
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
  { id: 'pdf', format: 'PDF', name: 'Exposé', zeile: 'Präsentationsblätter in A3 oder A4' },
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
        <img src={`/img/app-neu/${b.datei}.jpg`} width={1400} height={990} alt={`Blatt ${b.titel} des Exposés`} />
      </figure>
      <div className="ex-seiten" role="group" aria-label="Blätter des Exposés">
        {BLAETTER.map((x, i) => (
          <button key={x.datei} type="button" aria-pressed={i === blatt} onClick={() => setBlatt(i)} title={x.titel}>
            <img src={`/img/app-neu/${x.datei}.jpg`} width={140} height={99} alt="" loading="lazy" />
            <span className="nur-vorlesen">Blatt {i + 1}: {x.titel}</span>
          </button>
        ))}
      </div>
      <p className="ex-fuss"><b>{String(blatt + 1).padStart(2, '0')}</b> {b.titel}</p>
    </div>
  );
}

/** DXF: der ganze Geschossplan des 1. OG aus den Vektordaten des Generators, hell wie ein CAD-Plan.
 * Der Generator rechnet jeden Bauteil für sich; zwischen den Umrissen bleiben Fugen von 0,3 bis 1,2 m, an der Ecke zwischen
 * Bauteil 2 und 3 sind sie um knapp 6° gegeneinander gedreht. Für die Darstellung wird jeder Bauteil starr an seinen Nachbarn
 * gelegt (vom mittleren Bauteil aus nach außen: drehen, bis die zugewandten Kanten parallel sind, dann bündig schieben).
 * So liegen die Trennwände aufeinander, ohne Fugenflächen oder doppelte Außenkanten. Daten beim ersten Öffnen nachgeladen. */
type Pt = [number, number];
type Matrix = [number, number, number, number, number, number]; // x' = a·x + c·y + e, y' = b·x + d·y + f
const EINHEIT: Matrix = [1, 0, 0, 1, 0, 0];
const anwenden = (m: Matrix, [x, y]: Pt): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const verketten = (n: Matrix, m: Matrix): Matrix => [
  n[0] * m[0] + n[2] * m[1], n[1] * m[0] + n[3] * m[1],
  n[0] * m[2] + n[2] * m[3], n[1] * m[2] + n[3] * m[3],
  n[0] * m[4] + n[2] * m[5] + n[4], n[1] * m[4] + n[3] * m[5] + n[5],
];
const segAbstand = (q: Pt, a: Pt, b: Pt) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy);
};
const polyAbstand = (q: Pt, P: Pt[]) => Math.min(...P.map((a, i) => segAbstand(q, a, P[(i + 1) % P.length])));
function zugewandteKante(P: Pt[], Q: Pt[]): [Pt, Pt] {
  let beste: [Pt, Pt] = [P[0], P[1]], d = Infinity;
  P.forEach((a, i) => {
    const b = P[(i + 1) % P.length];
    const dm = polyAbstand([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], Q);
    if (dm < d) { d = dm; beste = [a, b]; }
  });
  return beste;
}
/** Bewegung für B, damit seine zugewandte Kante bündig auf der von A liegt (A schon ausgerichtet) */
function anlegen(A: Pt[], B: Pt[]): Matrix {
  const [a1, a2] = zugewandteKante(A, B), [b1, b2] = zugewandteKante(B, A);
  let w = Math.atan2(a2[1] - a1[1], a2[0] - a1[0]) - Math.atan2(b2[1] - b1[1], b2[0] - b1[0]);
  while (w > Math.PI / 2) w -= Math.PI;
  while (w < -Math.PI / 2) w += Math.PI;
  const m: Pt = [(b1[0] + b2[0]) / 2, (b1[1] + b2[1]) / 2];
  const c = Math.cos(w), sn = Math.sin(w);
  const drehen: Matrix = [c, sn, -sn, c, m[0] - c * m[0] + sn * m[1], m[1] - sn * m[0] - c * m[1]];
  const ux = a2[0] - a1[0], uy = a2[1] - a1[1], l2 = ux * ux + uy * uy || 1;
  // Gleich tiefe Stöße (Regelfall): Kantenmitten aufeinander, damit beide Fassaden ohne Versatz durchlaufen; sonst nur senkrecht anschieben
  const gleichTief = Math.abs(Math.sqrt(l2) - Math.hypot(b2[0] - b1[0], b2[1] - b1[1])) < 1;
  const t = gleichTief ? 0.5 : ((m[0] - a1[0]) * ux + (m[1] - a1[1]) * uy) / l2;
  const p: Pt = [a1[0] + t * ux, a1[1] + t * uy];
  return verketten([1, 0, 0, 1, p[0] - m[0], p[1] - m[1]], drehen);
}
/** Bewegungen aller Bauteile in Reihenfolge der U-Form, vom mittleren aus nach beiden Seiten */
function ausrichten(umrisse: Pt[][]): Matrix[] {
  const n = umrisse.length, anker = Math.floor(n / 2);
  const m: Matrix[] = umrisse.map(() => EINHEIT);
  const lage = (i: number) => umrisse[i].map((q) => anwenden(m[i], q));
  for (let i = anker - 1; i >= 0; i--) m[i] = anlegen(lage(i + 1), umrisse[i]);
  for (let i = anker + 1; i < n; i++) m[i] = anlegen(lage(i - 1), umrisse[i]);
  return m;
}
const zuPunkte = (p: number[]): Pt[] => Array.from({ length: p.length / 2 }, (_, i) => [p[i * 2], p[i * 2 + 1]]);
const zug = (pts: Pt[], zu: boolean) => 'M' + pts.map((q) => `${q[0]} ${q[1]}`).join('L') + (zu ? 'Z' : '');

export function GesamtPlan({ bauteile }: { bauteile: (GBauteil | null)[] | null }) {
  const id = useId().replace(/:/g, '');
  const liste = useMemo(() => (bauteile ?? []).filter((b): b is GBauteil => !!b), [bauteile]);
  const bewegung = useMemo(() => ausrichten(liste.map((b) => b.umriss as Pt[])), [liste]);
  if (!liste.length) return <svg viewBox="0 0 10 10" aria-hidden="true" className="ex-plan" />;
  const alle = liste.flatMap((b, i) => b.umriss.map((q) => anwenden(bewegung[i], q as Pt)));
  const xs = alle.map((q) => q[0]), ys = alle.map((q) => q[1]), rand = 1.5;
  const box = { x: Math.min(...xs) - rand, y: Math.min(...ys) - rand, w: Math.max(...xs) - Math.min(...xs) + 2 * rand, h: Math.max(...ys) - Math.min(...ys) + 2 * rand };
  return (
    <svg viewBox={`${box.x} ${box.y} ${box.w} ${box.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true" className="ex-plan">
      <defs>{liste.map((bt, i) => <clipPath key={i} id={`${id}-bt${i}`}><path d={zug(bt.umriss as Pt[], true)} /></clipPath>)}</defs>
      {liste.map((bt, i) => (
        <g key={bt.key ?? i} transform={`matrix(${bewegung[i].join(' ')})`}>
          <path d={zug(bt.umriss as Pt[], true)} className="ex-plan-grund" />
          <g clipPath={`url(#${id}-bt${i})`}>
            {bt.zeichnung.map((st, j) => {
              if (st.s.startsWith('wall') && st.k === 'l') return null;
              const cls = st.s.startsWith('wall') ? 'pl-wand' : `pl-${st.s}`;
              return <path key={j} d={zug(zuPunkte(st.p), st.k === 'p')} className={`${cls} ${st.k === 'l' ? 'pl-linie' : ''}`} />;
            })}
          </g>
        </g>
      ))}
    </svg>
  );
}

function VorschauDxf() {
  const [bauteile, setBauteile] = useState<(GBauteil | null)[] | null>(null);
  useEffect(() => {
    let aus = false;
    import('./gebaeude-daten').then((m) => { if (!aus) setBauteile(m.BAUTEILE); });
    return () => { aus = true; };
  }, []);
  return (
    <div className="ex-cad">
      <div className="ex-cad-blatt" role="img" aria-label="Geschossplan 1. Obergeschoss, alle Bauteile der U-Form: Wände, Fenster, Türen und Möbel als Linienzeichnung">
        <GesamtPlan bauteile={bauteile} />
      </div>
      <p className="ex-fuss"><b>1. OG</b> alle Bauteile · Wände, Türen, Fenster, Möbel</p>
    </div>
  );
}

const BLICK_MODELL = blickFuer(0);

function Vorschau3dm() {
  return (
    <div className="ex-modell">
      <div className="ex-modell-szene">
        <Szene p={1} fassade={1} blick={BLICK_MODELL} still masse={false} label={`Modell der Variante 1: U-Form mit Hochpunkt, ${KENNZAHLEN.geschosse} Geschosse, Fenster, Schaufenster im Erdgeschoss und Balkone, mit der Nachbarbebauung`} />
      </div>
      <p className="ex-fuss ex-fuss--dunkel"><b>Variante 1</b> U-Form mit Hochpunkt · {KENNZAHLEN.geschosse} Geschosse · Fassade mit Fenstern und Balkonen</p>
    </div>
  );
}

export function VorschauXlsx() {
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

/** Ausgabe-Fenster: links die vier Dateien, rechts die Vorschau (Startseite und Produktseite Export) */
export function AusgabeFenster() {
  const [datei, setDatei] = useState<DateiId>('pdf');
  return (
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
  );
}

export function Mappe() {
  return (
    <section id="mappe" className="dateien-ausgabe" data-ton="hell" aria-labelledby="ma-titel">
      <div className="site-container site-container-wide">
        <div className="ub-kopf">
          <h2 id="ma-titel" className="ub-titel">Fertig für den nächsten Termin. <span>Und für die Weiterarbeit.</span></h2>
          <p className="ub-lead">Ein Exposé in A3 oder A4, dazu Pläne fürs CAD, das Modell für Rhino und die Flächentabelle.</p>
        </div>
        <AusgabeFenster />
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
