'use client';

import { useRef, useState } from 'react';
import { motion, useReducedMotion as useMotionReduziert } from 'motion/react';
import { APP_URL } from '@/inhalt/seiten';
import { Adressfeld } from './Adressfeld';
import { KENNZAHLEN, MIX_GROESSEN, MIX_MAX } from '@/inhalt/beispiel';
import { TARIFE } from '@/inhalt/tarife';
import { zahl } from './geometrie';
import { Einblenden, Titel, bewegungErlaubt, gsap, useIsoLayoutEffect } from './Bewegung';
import { Haken, PfeilRechts } from './Marke';
import { Clip } from './Clip';
import { CLIPS } from '@/inhalt/clips';

/*
 * Kapitel der Startseite nach den Funktionen (Konzept 86). Reihenfolge und Grund:
 * Aussage (hell) · Grundriss (hell, Beweis 1) · Baurecht (dunkel, Beweis 2) ·
 * Mappe (Frost) · Für wen (hell) · Preise (dunkel) · Abschluss (dunkel).
 * Alle Werte aus inhalt/beispiel.ts (Leipziger Straße 1, Variante 1, Blätter vom 27.11.2026).
 */

/* ---------- Aussage: ein Satz, der sich beim Lesen einfärbt, darunter der Plankopf der Studie ---------- */

const AUSSAGE_A = 'Wie viel passt auf dieses Grundstück?';
const AUSSAGE_B = 'PLOTRA rechnet es in Minuten durch: Baukörper, Wohnungen, Abstandsflächen und Grundrisse bis zum Möbel.';

export function Aussage() {
  const ref = useRef<HTMLParagraphElement>(null);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el || !bewegungErlaubt()) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(el.querySelectorAll('.aus-b'), { color: 'var(--aus-leise)' }, {
        color: 'var(--ink)', stagger: 0.08, ease: 'none',
        scrollTrigger: { trigger: el, start: 'top 75%', end: 'bottom 45%', scrub: true },
      });
    }, el);
    return () => ctx.revert();
  }, []);
  const felder: [string, string][] = [
    ['Flurstück', KENNZAHLEN.flurstueck], ['Grundstück', KENNZAHLEN.grundstueck], ['GFZ', KENNZAHLEN.gfz],
    ['BGF', KENNZAHLEN.bgf], ['Wohnungen', KENNZAHLEN.wohnungen], ['Abstandsflächen', `${KENNZAHLEN.abstandsflaechen} von ${KENNZAHLEN.abstandsflaechen}`],
  ];
  return (
    <section className="aussage" aria-label="Was PLOTRA rechnet">
      <div className="site-container">
        <p ref={ref} className="aussage-satz">
          <span>{AUSSAGE_A}</span>{' '}
          {AUSSAGE_B.split(' ').map((w, i) => <span key={i} className="aus-b">{w} </span>)}
        </p>
        <Einblenden>
          <dl className="plankopf-zeile">
            {felder.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
          <p className="plankopf-fuss">Beispielstudie {KENNZAHLEN.adresse} · Variante 1</p>
        </Einblenden>
      </div>
    </section>
  );
}

/* ---------- Grundriss: der echte, möblierte Plan, der sich beim Scrollen wie aus dem Plotter zeichnet ---------- */

// Punkte in Prozent von public/img/app-neu/grundriss-plan.jpg (1. OG, Westflügel um den Kern; jede Wohnung vollständig)
const ANMERKUNGEN: { x: number; y: number; text: string; seite: 'l' | 'r' }[] = [
  { x: 74, y: 49.2, text: 'Kern mit Treppe und Aufzug', seite: 'l' },
];

export function Grundriss() {
  const ref = useRef<HTMLDivElement>(null);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el || !bewegungErlaubt()) return;
    const ctx = gsap.context(() => {
      gsap.fromTo('.pl-plan img', { clipPath: 'inset(0 100% 0 0)' }, {
        clipPath: 'inset(0 0% 0 0)', ease: 'none',
        scrollTrigger: { trigger: '.pl-plan', start: 'top 80%', end: 'center 45%', scrub: 0.6 },
      });
      gsap.from('.pl-anmerkung', { autoAlpha: 0, y: 8, stagger: 0.18, duration: 0.6, ease: 'expo.out', scrollTrigger: { trigger: '.pl-plan', start: 'center 60%', once: true } });
      gsap.from('.pl-mix i', { scaleX: 0, transformOrigin: '0 50%', stagger: 0.08, duration: 1, ease: 'expo.out', scrollTrigger: { trigger: '.pl-mix', start: 'top 85%', once: true } });
    }, el);
    return () => ctx.revert();
  }, []);
  return (
    <section id="grundrisse" className="grundriss" aria-labelledby="pl-titel">
      <div ref={ref} className="site-container site-container-wide">
        <div className="pl-kopf">
          <Titel id="pl-titel" text={`${KENNZAHLEN.wohnungen} Wohnungen. Jede mit Wänden, Türen und Möbeln.`} className="ab-h2" />
          <Einblenden className="pl-lead">
            <p>Nicht nur Volumen: PLOTRA zeichnet jedes Geschoss bis zum Möbel und prüft es nach Landesbauordnung und Förderrichtlinie. Ändern Sie eine Wand, rechnet die Studie sofort nach.</p>
          </Einblenden>
        </div>
        <div className="pl-raster">
          <figure className="pl-plan">
            <img src="/img/app-neu/grundriss-plan.jpg" width={1220} height={1340} loading="lazy"
              alt="Möblierter Grundriss im 1. Obergeschoss, Westflügel: Wohnungen mit Wohnküchen, Schlafräumen, Bädern und Dielen um einen Kern mit Treppe und Aufzug" />
            {ANMERKUNGEN.map((a) => (
              <span key={a.text} className={`pl-anmerkung pl-anmerkung--${a.seite}`} style={{ left: `${a.x}%`, top: `${a.y}%` }}>
                <i aria-hidden="true" />{a.text}
              </span>
            ))}
            <figcaption>1. OG, Westflügel · aus der App, Farben an die Website angepasst</figcaption>
          </figure>
          <aside className="pl-seite">
            <h3>Wohnungsmix</h3>
            <table className="pl-mix">
              <thead><tr><th scope="col">Typ</th><th scope="col">Anzahl</th><th scope="col">Ø Fläche</th></tr></thead>
              <tbody>
                {MIX_GROESSEN.map(([typ, anzahl, anteil, flaeche]) => (
                  <tr key={typ}>
                    <th scope="row">{typ}</th>
                    <td><span className="pl-mix-wert">{anzahl}</span><span className="pl-mix-balken"><i style={{ width: `${(anteil / MIX_MAX) * 100}%` }} /></span></td>
                    <td>{flaeche} m²</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="pl-fakten">
              <li><Haken className="size-3.5" />Geprüft nach SächsBO, BayBO oder MBO</li>
              <li><Haken className="size-3.5" />Schlafräume zur ruhigen Seite, nach Lärmkarte</li>
              <li><Haken className="size-3.5" />Wohnungsmix als Ziel vorgeben, PLOTRA teilt die Geschosse</li>
            </ul>
            <a className="pl-link" href="/produkt/grundrisse/">Grundrisse im Detail</a>
          </aside>
        </div>
      </div>
    </section>
  );
}

/* ---------- Baurecht: Abstandsfläche als Schnitt, mit Geschossen zum Ausprobieren ---------- */

const GRENZE_M = 8; // Abstand der Außenwand zur Nachbargrenze im vereinfachten Beispiel
const EG_M = 4; // Geschosshöhen wie in der Beispielstudie: Erdgeschoss 4 m (Gewerbe), darüber 3 m
const OG_M = 3;

/*
 * Prüfprotokoll: Regeln, die PLOTRA rechnet (Regelcodes der Grundrissprüfung, packages/floorplan LBO-*,
 * Stellplätze nach Ortssatzung in packages/engine/parkingDemand.ts). Werte der Beispielstudie aus der App:
 * 18 von 18 Abstandsflächen, VIII Geschosse mit 4 m + 6 × 3 m = 22,0 m Fußbodenhöhe, Rechtsprüfung der Grundrisse bestanden.
 */
const PROTOKOLL: { regel: string; wert: string; ergebnis: string }[] = [
  { regel: 'Abstandsflächen', wert: '0,4 H, mindestens 3 m, an jeder Wand', ergebnis: `${KENNZAHLEN.abstandsflaechen} von ${KENNZAHLEN.abstandsflaechen}` },
  { regel: 'Hochhausgrenze', wert: 'Fußboden oberstes Geschoss 22,0 m, Grenze 22 m', ergebnis: 'kein Hochhaus' },
  { regel: 'Rettungswege', wert: 'Höchstens 35 m bis zur Treppe, zweiter Rettungsweg', ergebnis: 'eingehalten' },
  { regel: 'Treppen und Aufzug', wert: 'Lauf, Steigung, Podest vor der Tür, Aufzugspflicht', ergebnis: 'eingehalten' },
  { regel: 'Wohnungen', wert: 'Belichtung, Bad, Küche, Abstellraum, lichte Höhe', ergebnis: 'eingehalten' },
  { regel: 'Stellplätze', wert: 'Satzung der Gemeinde, Minderung für ÖPNV und Carsharing', ergebnis: `${KENNZAHLEN.stellplaetze} in der Tiefgarage` },
  { regel: 'Lärm', wert: 'Schlafräume zur ruhigen Seite, nach Lärmkarte', ergebnis: 'berücksichtigt' },
];

export function Baurecht() {
  const [geschosse, setGeschosse] = useState(5);
  const liste = useRef<HTMLOListElement>(null);
  useIsoLayoutEffect(() => {
    const el = liste.current;
    if (!el || !bewegungErlaubt()) return;
    // Zeile für Zeile abgehakt, wie ein Protokoll, das gerade durchläuft
    const ctx = gsap.context(() => {
      gsap.from('li', { autoAlpha: 0, x: -10, stagger: 0.09, duration: 0.5, ease: 'expo.out', scrollTrigger: { trigger: el, start: 'top 80%', once: true } });
      gsap.from('.ba-haken', { scale: 0, stagger: 0.09, delay: 0.25, duration: 0.45, ease: 'back.out(2.4)', scrollTrigger: { trigger: el, start: 'top 80%', once: true } });
    }, el);
    return () => ctx.revert();
  }, []);
  const ruhig = useMotionReduziert();
  const feder = ruhig ? { duration: 0 } : { type: 'spring' as const, stiffness: 220, damping: 30 };
  const H = EG_M + (geschosse - 1) * OG_M;
  const T = Math.max(0.4 * H, 3);
  const ueber = T - GRENZE_M;
  // Zeichnung: 1 m = 9 Einheiten; Boden bei y = 250, Wand bei x = 150
  const S = 9;
  const boden = 250;
  const wand = 200;
  const fmt = (v: number) => zahl(v, 2);
  return (
    <section id="baurecht" className="baurecht korn" data-ton="dunkel" aria-labelledby="ba-titel">
      <div className="site-container site-container-wide ba-raster">
        <div className="ba-text">
          <Titel id="ba-titel" text="Deutsches Baurecht, eingebaut." className="ab-h2" />
          <Einblenden>
            <p className="ba-lead">PLOTRA prüft jeden Entwurf und jeden Grundriss nach der Landesbauordnung des Grundstücks, hier der SächsBO. Mehr als 25 Regeln, von der Abstandsfläche bis zum Podest vor der Wohnungstür.</p>
          </Einblenden>
          <div className="ba-protokoll">
            <p className="ba-protokoll-kopf"><span>Prüfprotokoll</span><span>Variante 1 · SächsBO</span></p>
            <ol ref={liste}>
              {PROTOKOLL.map((r) => (
                <li key={r.regel}>
                  <Haken className="ba-haken size-3.5" />
                  <span className="ba-regel">{r.regel}</span>
                  <span className="ba-wert">{r.wert}</span>
                  <span className="ba-ergebnis">{r.ergebnis}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
        <figure className="ba-schnitt">
          <svg viewBox="0 0 470 300" role="img" aria-label={`Schnitt: Wandhöhe ${fmt(H)} m, Abstandsfläche ${fmt(T)} m, Grenze in ${GRENZE_M} m`}>
            <line x1="40" y1={boden} x2="450" y2={boden} className="ba-boden" />
            {/* Nachbargrenze */}
            <line x1={wand + GRENZE_M * S} y1={boden + 18} x2={wand + GRENZE_M * S} y2="40" className="ba-grenze" />
            <text x={wand + GRENZE_M * S + 6} y="52" className="ba-klein">Grenze</text>
            {/* Abstandsfläche auf dem Boden */}
            <motion.rect y={boden - 6} height="6" x={wand} className={ueber > 0 ? 'ba-flaeche ba-flaeche--zu-tief' : 'ba-flaeche'}
              initial={false} animate={{ width: T * S }} transition={feder} />
            {/* Gebäude */}
            <motion.rect x={wand - 90} width="90" className="ba-haus" initial={false} animate={{ y: boden - H * S, height: H * S }} transition={feder} />
            {Array.from({ length: geschosse - 1 }, (_, i) => (
              <line key={i} x1={wand - 90} x2={wand} y1={boden - (EG_M + i * OG_M) * S} y2={boden - (EG_M + i * OG_M) * S} className="ba-geschoss" />
            ))}
            {/* Maß H */}
            <motion.line x1={wand - 108} x2={wand - 108} y2={boden} className="ba-mass" initial={false} animate={{ y1: boden - H * S }} transition={feder} />
            <text x={wand - 114} y={boden - (H * S) / 2} className="ba-masstext" textAnchor="end">H {fmt(H)} m</text>
            {/* Maß T */}
            <motion.line y1={boden + 16} y2={boden + 16} x1={wand} className="ba-mass" initial={false} animate={{ x2: wand + T * S }} transition={feder} />
            <text x={wand + (T * S) / 2} y={boden + 34} className="ba-masstext" textAnchor="middle">T = 0,4 H = {fmt(T)} m</text>
          </svg>
          <div className="ba-regler">
            <label htmlFor="ba-geschosse">Geschosse</label>
            <input id="ba-geschosse" aria-valuetext={`${geschosse} Geschosse`} type="range" min={3} max={8} step={1} value={geschosse} onChange={(e) => setGeschosse(Number(e.target.value))} />
            <output htmlFor="ba-geschosse">{geschosse}</output>
          </div>
          <p className={`ba-urteil ${ueber > 0 ? 'ist-konflikt' : ''}`} aria-live="polite">
            {ueber > 0 ? `Abstandsfläche reicht ${fmt(ueber)} m über die Grenze.` : `Abstandsfläche liegt auf dem Grundstück, ${fmt(-ueber)} m Luft.`}
          </p>
          <figcaption>Vereinfachtes Beispiel: Wandhöhe = 4,00 m Erdgeschoss + 3,00 m je weiteres Geschoss, Grenze 8 m vor der Wand. In der App prüft PLOTRA jede Wand des Entwurfs.</figcaption>
        </figure>
      </div>
    </section>
  );
}

/* ---------- Mappe: die echten Blätter der Beispielstudie als Galerie, beim Scrollen seitwärts ---------- */

// Blätter des Grundstücksexposés (Variante 1, 27.11.2026); Blautöne in Salbei umgefärbt. Ohne Deckblatt.
const BLAETTER = [
  { datei: 'blatt-potenzial', titel: 'Grundstückspotenzial', satz: 'Dichte, Flächennutzung, Gelände' },
  { datei: 'blatt-visualisierung', titel: 'Visualisierung', satz: 'Modell im Stadtraum mit Kennzahlen' },
  { datei: 'blatt-flaechen', titel: 'Flächen und Wohnungen', satz: 'BGF bis NUF, Wohnungsmix, Parken' },
  { datei: 'blatt-abstand', titel: 'Abstandsflächen', satz: '18 Flächen, Tiefen, Konflikte' },
  { datei: 'blatt-grundriss', titel: 'Grundriss', satz: 'Geschoss mit Wohnungen und Flächen' },
  { datei: 'blatt-fassaden', titel: 'Fassadenansichten', satz: 'Vier Ansichten, Fensteranteil, Material' },
  { datei: 'blatt-dichte', titel: 'Dichte und Freiraum', satz: 'Wohndichte und Freiflächen mit Orientierungswerten' },
];

export function Mappe() {
  const spur = useRef<HTMLElement>(null);
  const band = useRef<HTMLDivElement>(null);
  useIsoLayoutEffect(() => {
    const el = spur.current;
    const b = band.current;
    if (!el || !b || !bewegungErlaubt()) return;
    const mm = gsap.matchMedia();
    mm.add('(min-width: 1024px)', () => {
      const weg = () => Math.max(0, b.scrollWidth - window.innerWidth);
      const tw = gsap.to(b, {
        x: () => -weg(), ease: 'none',
        scrollTrigger: { trigger: el, start: 'top top', end: () => `+=${weg()}`, pin: true, scrub: 0.5, invalidateOnRefresh: true },
      });
      // jedes Blatt richtet sich auf, während es in die Mitte fährt
      gsap.utils.toArray<HTMLElement>('.ma-blatt', b).forEach((f) => {
        gsap.fromTo(f, { rotate: 1.6, y: 18 }, { rotate: 0, y: 0, ease: 'none',
          scrollTrigger: { trigger: f, containerAnimation: tw, start: 'left right', end: 'center center', scrub: true } });
      });
      return () => tw.scrollTrigger?.kill();
    });
    return () => mm.revert();
  }, []);
  return (
    <section ref={spur} id="mappe" className="mappe" aria-labelledby="ma-titel">
      <div className="site-container site-container-wide ma-kopf">
        <Titel id="ma-titel" text="Eine Mappe voller Analysen. Für den nächsten Termin." className="ab-h2" />
        <div>
          <Einblenden><p className="ma-lead">Das Grundstücksexposé für Bauherr, Bank oder Planungsamt, Blatt für Blatt aus der Variante gerechnet. Dazu die Dateien zur Weiterarbeit im Büro.</p></Einblenden>
          <ul className="ma-formate" aria-label="Exportformate">
            {[['PDF', 'A3 und A4'], ['DXF', 'CAD'], ['3DM', 'Rhino'], ['XLSX', 'Flächen und Mix']].map(([f, z]) => <li key={f}><b>{f}</b><span>{z}</span></li>)}
          </ul>
        </div>
      </div>
      <div ref={band} className="ma-band" tabIndex={0} aria-label="Blätter der Beispielstudie">
        {BLAETTER.map((x, k) => (
          <figure key={x.datei} className="ma-blatt">
            <img src={`/img/app-neu/${x.datei}.jpg`} width={1400} height={990} loading="lazy"
              alt={`Blatt ${k + 1}, ${x.titel}: ${x.satz}`} />
            <figcaption><b>{String(k + 1).padStart(2, '0')}</b><span>{x.titel}</span><small>{x.satz}</small></figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

/* ---------- Für wen: vier Leser, je ein konkreter Nutzen ---------- */

const LESER = [
  { wer: 'Architekturbüros', was: 'Zum Erstgespräch liegt ein geprüftes Blatt auf dem Tisch: Baukörper, GFZ und Wohnungszahl.', href: '/loesungen/architekturbueros/', link: 'Für Büros' },
  { wer: 'Projektentwicklung', was: 'Grundstücke vor dem Ankauf einschätzen. Varianten mit BGF, Wohnungen und Stellplätzen vergleichen.', href: '/loesungen/projektentwicklung/', link: 'Für Entwickler' },
  { wer: 'Ämter und Kommunen', was: 'Dichte und Abstände im Quartier prüfen, bevor ein Antrag kommt. Jede Karte mit Quelle.', href: '/loesungen/stadtplanung-kommunen/', link: 'Für Kommunen' },
  { wer: 'Studium und Lehre', was: 'Ein Projekt mit Grundstück, Baukörper und Kennzahlen im Tarif Free. Ohne Installation, im Browser.', href: APP_URL, link: 'Kostenlos testen' },
];

export function FuerWen() {
  return (
    <section id="fuer-wen" className="fuer-wen" aria-labelledby="le-titel">
      <div className="site-container">
        <Titel id="le-titel" text="Für alle, die früh wissen müssen, was geht." className="ab-h2 le-h2" />
        <ul className="le-liste">
          {LESER.map((l) => (
            <li key={l.wer}>
              <a href={l.href}>
                <span className="le-wer">{l.wer}</span>
                <span className="le-was">{l.was}</span>
                <span className="le-link">{l.link}<PfeilRechts className="size-4" /></span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ---------- Preise: wie /preise/, nur die Eckdaten ---------- */

export function Preise() {
  return (
    <section id="preise" className="preise korn" data-ton="dunkel" aria-labelledby="pr-titel">
      <div className="site-container">
        <div className="pr-kopf">
          <Titel id="pr-titel" text="Kostenlos anfangen. Bezahlen, wenn es ernst wird." className="ab-h2" />
          <p className="pr-lead">Credits bezahlen die Rechenarbeit: Generieren, Grundrisse, Renderings. <a href="/preise/">Alle Leistungen im Vergleich</a></p>
        </div>
        <div className="pr-tabelle">
          {TARIFE.map((t) => (
            <div key={t.name} className={`pr-spalte ${t.pro ? 'ist-hervor' : ''}`}>
              <p className="pr-name">{t.name}{t.pro && <span>mit Grundrissen</span>}</p>
              <p className="pr-preis">{t.preis}{t.preis.endsWith('€') && <small> / Monat</small>}</p>
              <ul>{t.punkte.map((x) => <li key={x}><Haken className="size-3.5" />{x}</li>)}</ul>
              <a href={t.href} className={`pr-knopf ${t.pro ? 'pr-knopf--haupt' : ''}`}>{t.knopf}</a>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------- Abschluss ---------- */

export function Abschluss() {
  const ref = useRef<HTMLDivElement>(null);
  useIsoLayoutEffect(() => {
    const el = ref.current;
    if (!el || !bewegungErlaubt()) return;
    // Das Modell richtet sich beim Hereinscrollen auf, wie ein Bildschirm, der aufgeklappt wird
    const ctx = gsap.context(() => {
      gsap.fromTo(el, { rotateX: 14, y: 60, scale: 0.94 }, {
        rotateX: 0, y: 0, scale: 1, ease: 'none',
        scrollTrigger: { trigger: el, start: 'top bottom', end: 'top 35%', scrub: 0.6 },
      });
    }, el);
    return () => ctx.revert();
  }, []);
  return (
    <section className="schluss korn" data-ton="dunkel" aria-labelledby="sl-titel">
      <div className="schluss-licht" aria-hidden="true" />
      <div className="site-container schluss-innen">
        <Titel id="sl-titel" text="Ihr Grundstück. Ihre Studie. Heute." className="sl-h2" />
        <Adressfeld id="adresse-unten" className="sl-eingabe" />
        <p className="sl-fuss">Tarif Free: ein Projekt, 50 Credits im Monat.</p>
      </div>
      <div className="site-container site-container-wide sl-buehne">
        <div ref={ref} className="sl-app">
          <Clip clip={CLIPS.abschluss} />
        </div>
      </div>
    </section>
  );
}
