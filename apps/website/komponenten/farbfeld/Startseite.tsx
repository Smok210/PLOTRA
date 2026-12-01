'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, MotionConfig, motion, useInView, useMotionValueEvent, useReducedMotion, useScroll } from 'motion/react';
import { useKennzahlen, useSprache, useT } from '@/komponenten/sprache';
import { APP_URL } from '@/inhalt/seiten';
import { ExposeBlaetter } from '@/komponenten/neu/ExposeBlaetter';
import { ABLAUF_BUEHNE, AblaufSzene, Haken, VAR_EN, geschosse } from '@/komponenten/neu/Nahaufnahmen';
import { FLURSTUECKE, VARIANTEN_PRUEFUNG } from '@/komponenten/neu/ablauf-daten';
import { PARZELLE, UMGEBUNG, pfad, type P } from '@/komponenten/neu/geometrie';
import { GrundrissSzene } from '@/komponenten/neu/GrundrissSzenen';
import { GesamtPlan, WOHNUNG_FARBE, planLage } from '@/komponenten/neu/GesamtPlan';
import type { GBauteil } from '@/komponenten/neu/gebaeude-daten';
import { BLOCKRAND } from '@/komponenten/neu/geometrie';
import { GESCHOSS } from '@/komponenten/neu/grundriss-daten';
import { Erreichbarkeit, StandortKarten } from '@/komponenten/neu/Standort';
import { Abschluss } from '@/komponenten/neu/Kapitel';
import { Kornlicht } from './Kornlicht';

/*
 * Startseite der Marke „Farbfeld“ (12/2026), Dramaturgie nach Dok. 101 (Hektar, Synaps): erst zeigen, dann erklären, dann vertiefen.
 * Einstieg (App in Aktion) · Nutzen (drei Aussagen, Knopfzeile) · So funktioniert's (die fünf App-Schritte als Reiter) ·
 * Beschreiben oder einstellen · Varianten nebeneinander · Grundstück in Ebenen · Standort · Grundrisse (einzige Scroll-Erzählung) ·
 * Außerdem in PLOTRA · Export · Für wen und Start. Längenbudget 10.800 px bei 1440 × 900. Gelb nur für „Kostenlos starten“.
 * Bewegung ruhig: Eintritt nur Deckkraft und 8 px, keine Unschärfe; je Kapitel spielt eine Szene einmal ab, sonst steht alles.
 */

const AUS = [0.23, 1, 0.32, 1] as const;
const EIN = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 } };

function Flaeche({ ton, className = '', children }: { ton: 'salbei' | 'blau' | 'nebel' | 'tief'; className?: string; children: React.ReactNode }) {
  return (
    <div className={`ff-flaeche ff-flaeche--${ton} ff-korn ${className}`}>
      <div className="ff-feld" aria-hidden="true" />
      <Kornlicht radius={380} staerke={0.45} />
      <div className="ff-flaeche-inhalt">{children}</div>
    </div>
  );
}

function Kopf({ id, titel, grau, satz, mitte = true }: { id: string; titel: string; grau: string; satz?: string; mitte?: boolean }) {
  return (
    <div className={mitte ? 'ff-kopf' : 'ff-kopf ff-kopf--links'}>
      <h2 id={id} className="ff-titel">{titel} <span>{grau}</span></h2>
      {satz && <p className="ff-text">{satz}</p>}
    </div>
  );
}

/* Spielt eine Folge von Szenen einmal ab, sobald sie sichtbar ist. weiter=false: nur die gewählte, ohne weiterzuschalten. */
function useAbfolge(ref: React.RefObject<HTMLElement | null>, dauern: number[], weiter = true) {
  const ruhig = useReducedMotion() ?? false;
  const imBild = useInView(ref, { amount: 0.35 });
  const [index, setIndex] = useState(0);
  const [q, setQ] = useState(0);
  const [laeuft, setLaeuft] = useState(true);
  useEffect(() => {
    if (ruhig || !laeuft || !imBild) return;
    let raf = 0, start = 0;
    const lauf = (t: number) => {
      if (!start) start = t;
      const k = Math.min(1, (t - start) / dauern[index]);
      setQ(Math.round(k * 300) / 300);
      if (k < 1) { raf = requestAnimationFrame(lauf); return; }
      if (weiter && index < dauern.length - 1) { setIndex(index + 1); setQ(0); }
      else setLaeuft(false);
    };
    raf = requestAnimationFrame(lauf);
    return () => cancelAnimationFrame(raf);
  }, [index, laeuft, imBild, ruhig, dauern, weiter]);
  const springe = (i: number) => { setIndex(i); setQ(0); setLaeuft(true); };
  if (ruhig) return { index: weiter && laeuft && index === 0 ? dauern.length - 1 : index, q: 1, springe: (i: number) => { setIndex(i); setLaeuft(false); }, still: true };
  return { index, q, springe, still: false };
}

/* Reiter als ruhige Schaltflächen: die gewählte Szene trägt eine weiche Fläche, die beim Wechsel hinübergleitet. Kein Balken. */
function Reiter({ namen, aktiv, springe, hell = false, gruppe }: { namen: string[]; aktiv: number; springe: (i: number) => void; hell?: boolean; gruppe: string }) {
  return (
    <LayoutGroup id={gruppe}>
    <ol className={`ff-reiter ${hell ? 'ff-reiter--hell' : 'ff-reiter--dunkel'}`}>
      {namen.map((n, i) => (
        <li key={n}>
          <button type="button" aria-current={i === aktiv ? 'step' : undefined} onClick={() => springe(i)}>
            {i === aktiv && <motion.span layoutId="ff-reiter-wahl" className="ff-reiter-wahl" transition={{ type: 'spring', duration: 0.45, bounce: 0 }} />}
            <span className="ff-reiter-name">{n}</span>
          </button>
        </li>
      ))}
    </ol>
    </LayoutGroup>
  );
}

/* Ein Fenster der App mit wechselnder Szene (Überblenden nur zwischen verschiedenen Bühnen) */
function AppFenster({ buehne, children, titel }: { buehne: string; children: React.ReactNode; titel: string }) {
  return (
    <div className="ff-app">
      <div className="ff-app-leiste" aria-hidden="true"><span className="ff-app-punkte"><i /><i /><i /></span><span>{titel}</span></div>
      <div className="ff-app-bild" aria-hidden="true">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.div key={buehne} className="ff-app-ebene" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4, ease: 'easeOut' }}>
            {children}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ---------- 1 Vom Grundstück zum Grundriss ---------- */

const HERO_SZENEN = [0, 1, 4];
const HERO_DAUER = [3600, 3900, 5100];

function Hero() {
  const t = useT();
  const fenster = useRef<HTMLDivElement>(null);
  const { index, q, springe, still } = useAbfolge(fenster, HERO_DAUER);
  const szene = HERO_SZENEN[index];
  return (
    <section className="ff-hero" aria-labelledby="ff-h1">
      <div className="ff-hero-text">
        <motion.h1 id="ff-h1" {...EIN} transition={{ duration: 0.5, ease: AUS }}>
          {t('Vom Grundstück', 'From plot')} <span>{t('zum Grundriss.', 'to potential.')}</span>
        </motion.h1>
        <motion.p {...EIN} transition={{ duration: 0.5, ease: AUS, delay: 0.08 }}>
          {t('Baukörper, möblierte Grundrisse und Kennzahlen aus einer Adresse, geprüft nach Landesbauordnung.', 'Massing, furnished floor plans and statistics from one address, checked against state building law.')}
        </motion.p>
        <motion.div className="ff-knoepfe" {...EIN} transition={{ duration: 0.5, ease: AUS, delay: 0.16 }}>
          <a className="ff-knopf ff-knopf--gelb" href={APP_URL}>{t('Kostenlos starten', 'Start for free')}</a>
          <a className="ff-knopf ff-knopf--leise" href="#so-funktionierts">{t('So funktioniert\'s', 'How it works')}</a>
        </motion.div>
      </div>
      <motion.div ref={fenster} className="ff-hero-flaeche" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8, ease: 'easeOut', delay: 0.2 }}>
        <Flaeche ton="tief">
          <AppFenster buehne={ABLAUF_BUEHNE(szene)} titel="Leipziger Straße 1, Dresden">
            <div className={`nh-szene nh-ablauf-${szene}`}><AblaufSzene i={szene} q={q} still={still} /></div>
          </AppFenster>
          <Reiter hell gruppe="hero" namen={[t('Adresse eingeben', 'Enter address'), t('Flurstücke wählen', 'Choose parcels'), t('Varianten vergleichen', 'Compare scenarios')]} aktiv={index} springe={springe} />
        </Flaeche>
      </motion.div>
    </section>
  );
}

/* ---------- 2 Nutzen: drei Aussagen mit echten Einblicken, darunter die Knopfzeile ---------- */

function Knopfzeile() {
  const t = useT();
  return (
    <div className="ff-knoepfe">
      <a className="ff-knopf ff-knopf--gelb" href={APP_URL}>{t('Kostenlos starten', 'Start for free')}</a>
      <a className="ff-knopf ff-knopf--leise" href="#so-funktionierts">{t('So funktioniert\'s', 'How it works')}</a>
    </div>
  );
}

function Nutzen() {
  const t = useT();
  const K = useKennzahlen();
  const ref = useRef<HTMLUListElement>(null);
  const sichtbar = useInView(ref, { once: true, amount: 0.3 });
  // ein Streifen des 1. OG: fünf Wohnungen nebeneinander, Breite nach Wohnfläche
  const streifen = GESCHOSS.slice(0, 5);
  const spalten = [
    {
      titel: t('Zahlen aus der Geometrie', 'Numbers from the geometry'),
      satz: t('BGF, Nutzfläche, Wohnungen und Stellplätze rechnet PLOTRA aus dem Modell.', 'PLOTRA computes GFA, usable area, units and parking spots from the model.'),
      bild: (
        <dl className="ff-nutzen-zahlen">
          <div><dt>{t('BGF', 'GFA')}</dt><dd>{K.bgf}</dd></div>
          <div><dt>{t('Wohnungen', 'Units')}</dt><dd>{K.wohnungen}</dd></div>
          <div><dt>{t('GFZ', 'FAR')}</dt><dd>{K.gfz}</dd></div>
          <div><dt>{t('Nutzfläche', 'Usable area')}</dt><dd>{K.nuf}</dd></div>
        </dl>
      ),
    },
    {
      titel: t('Geprüft nach Landesrecht', 'Checked against state law'),
      satz: t('Abstandsflächen, Rettungswege und Stellplätze nach der Bauordnung Ihres Landes.', 'Setback areas, escape routes and parking spots under the building code of your state.'),
      bild: (
        <ul className="ff-nutzen-pruef">
          <li><Haken /><span>{t('Abstandsflächen', 'Setback areas')}</span><b>{K.abstandsflaechen} {t('von', 'of')} {K.abstandsflaechen}</b></li>
          <li><Haken /><span>{t('Rettungsweg', 'Escape route')}</span><b>{t('21,7 von 35 m', '21.7 of 35 m')}</b></li>
          <li><Haken /><span>{t('Stellplätze', 'Parking spots')}</span><b>{K.stellplaetze} · {t('Bedarf', 'need')} {K.stellplatzBedarf}</b></li>
        </ul>
      ),
    },
    {
      titel: t('Grundrisse mit Möbeln', 'Floor plans with furniture'),
      satz: t('Wohnungen, Wände, Türen und Möbel in jedem Geschoss.', 'Units, walls, doors and furniture on every floor.'),
      bild: (
        <div className="ff-nutzen-streifen">
          {streifen.map((w, i) => (
            <span key={i} style={{ flexGrow: w.m2, background: WOHNUNG_FARBE[w.zi - 1] }}>
              <b>{w.zi} {t('Zi.', 'rm')}</b><em>{w.m2} m²</em>
            </span>
          ))}
        </div>
      ),
    },
  ];
  return (
    <section className="ff-kapitel ff-nutzen" aria-labelledby="ff-nu">
      <div className="ff-wrap">
        <Kopf id="ff-nu" titel={t('Wie viel passt', 'How much fits')} grau={t('auf das Grundstück?', 'on the plot?')} />
        <ul ref={ref} className="ff-nutzen-spalten">
          {spalten.map((s, i) => (
            <motion.li key={s.titel} initial={{ opacity: 0, y: 8 }} animate={sichtbar ? { opacity: 1, y: 0 } : undefined} transition={{ duration: 0.5, ease: AUS, delay: i * 0.08 }}>
              <div className="ff-nutzen-bild" aria-hidden="true">{s.bild}</div>
              <h3>{s.titel}</h3>
              <p>{s.satz}</p>
            </motion.li>
          ))}
        </ul>
        <Knopfzeile />
      </div>
    </section>
  );
}

/* ---------- 3 So funktioniert's: die fünf Schritte der App als Reiter, eine Bühne ---------- */

const SCHRITT_DAUER = [5200, 4400, 6400, 4200, 3600];

function SchrittBild({ i, q, still }: { i: number; q: number; still: boolean }) {
  if (i === 0) return <div className="nh-szene nh-ablauf-1"><AblaufSzene i={1} q={q} still={still} /></div>;
  if (i === 1) return <div className="ff-ablauf-mitte"><div className="st2-bild"><div className="nh-szene"><Erreichbarkeit q={q} /></div></div></div>;
  if (i === 2) return <div className="nh-szene nh-ablauf-4"><AblaufSzene i={4} q={q} still={still} /></div>;
  if (i === 3) return <div className="ff-ablauf-mitte"><div className="kl-bild ff-ablauf-plan"><div className="nh-szene nh-grundrisse-2"><GrundrissSzene i={2} q={q} still={still} /></div></div></div>;
  return <div className="ff-ablauf-mitte"><div className="ff-blatt ff-ablauf-blatt"><ExposeBlaetter blatt={3} /></div></div>;
}

function SoFunktionierts() {
  const t = useT();
  const fenster = useRef<HTMLDivElement>(null);
  const { index, q, springe, still } = useAbfolge(fenster, SCHRITT_DAUER);
  const schritte = [
    { name: t('Grundstück', 'Site'), satz: t('Sie geben eine Adresse ein und klicken die Flurstücke an. PLOTRA zeigt Grenze und Fläche.', 'Enter an address and click the parcels. PLOTRA shows the boundary and the area.') },
    { name: t('Standort', 'Location'), satz: t('Karten zeigen, was in 5, 10 und 15 Minuten zu Fuß erreichbar ist, und wo die nächste Haltestelle liegt.', 'Maps show what is within 5, 10 and 15 minutes on foot and where the nearest stop is.') },
    { name: t('Baukörper', 'Massing'), satz: t('Sie beschreiben das Vorhaben oder stellen es ein. PLOTRA rechnet Varianten mit Kennzahlen.', 'Describe the project or set it up yourself. PLOTRA calculates scenarios with their statistics.') },
    { name: t('Grundrisse', 'Floor plans'), satz: t('Aus der Wohnungsteilung rechnet PLOTRA möblierte Grundrisse, die Sie im Plan ändern können.', 'From the unit layout PLOTRA computes furnished floor plans that you can change in the plan.') },
    { name: t('Auswerten', 'Review'), satz: t('Kennzahlen stehen neben Ihren Zielen. Von hier aus erstellen Sie Mappe und Exporte.', 'Statistics sit next to your targets. From here you create the brochure and exports.') },
  ];
  return (
    <section className="ff-kapitel ff-ablauf" id="so-funktionierts" aria-labelledby="ff-sf">
      <div className="ff-wrap">
        <Flaeche ton="blau" className="ff-flaeche--ablauf">
          <div className="ff-kopf ff-kopf--hell">
            <h2 id="ff-sf" className="ff-titel">{t('So funktioniert\'s.', 'How it works.')} <span>{t('In fünf Schritten.', 'In five steps.')}</span></h2>
          </div>
          <Reiter hell gruppe="ablauf" namen={schritte.map((s) => s.name)} aktiv={index} springe={springe} />
          <AnimatePresence initial={false} mode="wait">
            <motion.p key={index} className="ff-ablauf-satz" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} aria-live="polite">
              {schritte[index].satz}
            </motion.p>
          </AnimatePresence>
          <div ref={fenster} className="ff-ablauf-fenster">
            <AppFenster buehne={`s${index}`} titel="Leipziger Straße 1, Dresden">
              <SchrittBild i={index} q={q} still={still} />
            </AppFenster>
          </div>
        </Flaeche>
      </div>
    </section>
  );
}

/* ---------- 4 Beschreiben oder einstellen: Assistent und Generator als zwei Wege zum selben Baukörper ---------- */

const ASSISTENT_DAUER = [4800, 4800];
const U_FORM = VARIANTEN_PRUEFUNG.find((v) => v.name === 'U-Form mit Hochpunkt') ?? VARIANTEN_PRUEFUNG[VARIANTEN_PRUEFUNG.length - 1];

/* Generator mit den Vorgaben der Beispielstudie (wie im Gespräch: Hochpunkt bis VIII, GFZ etwa 3,0, Gewerbe im EG, Tiefgarage) */
function Generator() {
  const t = useT();
  const zeilen: [string, string][] = [
    [t('Bauform', 'Building type'), t('U-Form mit Hochpunkt', 'U-shape with high point')],
    [t('Geschosse', 'Floors'), 'IV–VIII'],
    [t('Ziel-GFZ', 'Target FAR'), t('3,0', '3.0')],
    [t('Erdgeschoss', 'Ground floor'), t('Gewerbe', 'Commercial')],
    [t('Stellplätze', 'Parking'), t('Tiefgarage', 'Underground garage')],
  ];
  return (
    <div className="ff-gen">
      <p className="ff-gen-kopf"><b>{t('Generator', 'Generator')}</b><span>Leipziger Straße 1 · {t('Variante 1', 'Scenario 1')}</span></p>
      <dl>
        {zeilen.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl>
      <p className="ff-gen-label">{t('Wohnungsmix', 'Unit mix')}</p>
      <div className="ff-gen-mix">
        {U_FORM.mix.map((n, i) => <span key={i} style={{ flexGrow: n, background: WOHNUNG_FARBE[i] }}>{n}</span>)}
      </div>
      <p className="ff-gen-legende">{[1, 2, 3, 4].map((z) => <span key={z}><i style={{ background: WOHNUNG_FARBE[z - 1] }} />{z} {t('Zi.', 'rm')}</span>)}</p>
      <span className="ff-gen-knopf">{t('Varianten rechnen', 'Calculate scenarios')}</span>
    </div>
  );
}

function BeschreibenEinstellen() {
  const t = useT();
  const bild = useRef<HTMLDivElement>(null);
  const [modus, setModus] = useState(0);
  const { index, q, still } = useAbfolge(bild, ASSISTENT_DAUER);
  const szene = index + 2;
  return (
    <section className="ff-kapitel ff-geteilt" id="beschreiben" aria-labelledby="ff-be">
      <div className="ff-wrap ff-geteilt-raster">
        <div>
          <Kopf mitte={false} id="ff-be" titel={t('Beschreiben', 'Describe it')} grau={t('oder einstellen.', 'or set it up.')}
            satz={t('Sagen Sie PLOTRA in einem Satz, was Sie vorhaben. Oder stellen Sie Geschosse, Bauform und Wohnungsmix im Generator selbst ein.',
              'Tell PLOTRA in one sentence what you have in mind. Or set floors, building type and unit mix yourself in the generator.')} />
          <Reiter gruppe="modus" namen={[t('Mit PLOTRA', 'With PLOTRA'), t('Im Generator', 'In the generator')]} aktiv={modus} springe={setModus} />
        </div>
        <div ref={bild}>
          <Flaeche ton="nebel">
            <div className="ub-bild ff-szene-frei" aria-hidden="true">
              <AnimatePresence initial={false} mode="popLayout">
                <motion.div key={modus === 0 ? `a${szene}` : 'gen'} className="ff-app-ebene" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease: 'easeOut' }}>
                  {modus === 0
                    ? <div className={`nh-szene nh-ablauf-${szene}`}><AblaufSzene i={szene} q={q} still={still} /></div>
                    : <Generator />}
                </motion.div>
              </AnimatePresence>
            </div>
          </Flaeche>
        </div>
      </div>
    </section>
  );
}

/* ---------- 5 Varianten nebeneinander: die fünf Bauformen der Beispielstudie, sortierbar ---------- */

type Pruefvariante = (typeof VARIANTEN_PRUEFUNG)[number];
const SORTIERUNG: ((a: Pruefvariante, b: Pruefvariante) => number)[] = [
  (a, b) => b.we - a.we,
  (a, b) => b.gfz - a.gfz,
  (a, b) => a.grz - b.grz,
];

function VariantenBild({ v }: { v: Pruefvariante }) {
  return (
    <svg viewBox="-50 -52 100 100" aria-hidden="true">
      <path d={pfad(PARZELLE)} className="nh-v-parzelle" />
      {v.abstand.map((a, i) => <path key={`a${i}`} d={pfad(a)} className="nh-v-abstand" />)}
      {v.bloecke.map((b, i) => <path key={i} d={pfad(b.p)} className="nh-v-block" style={{ fill: `color-mix(in oklab, var(--graphit) ${12 + (b.g / 8) * 46}%, #fff)` }} />)}
    </svg>
  );
}

function VariantenVergleich() {
  const t = useT();
  const en = useSprache() === 'en';
  const [sortierung, setSortierung] = useState(0);
  const liste = useMemo(() => [...VARIANTEN_PRUEFUNG].sort(SORTIERUNG[sortierung]), [sortierung]);
  const zahl = (x: number) => x.toLocaleString(en ? 'en-GB' : 'de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <section className="ff-kapitel" id="varianten" aria-labelledby="ff-va">
      <div className="ff-wrap">
        <Flaeche ton="salbei" className="ff-flaeche--varianten">
          <Kopf id="ff-va" titel={t('Varianten nebeneinander,', 'Scenarios side by side,')} grau={t('in Ihrer Rangfolge.', 'in your order.')}
            satz={t('Jede Variante mit denselben Kennzahlen. Sie wählen, wonach sortiert wird.', 'Every scenario with the same statistics. You choose what they are sorted by.')} />
          <Reiter gruppe="sortierung" namen={[t('nach Wohnungen', 'by units'), t('nach GFZ', 'by FAR'), t('nach Freifläche', 'by open space')]} aktiv={sortierung} springe={setSortierung} />
          <ol className="ff-var-liste">
            {liste.map((v, i) => (
              <motion.li layout key={v.name} className={`ff-var ${i === 0 ? 'ist-erst' : ''}`} transition={{ type: 'spring', duration: 0.5, bounce: 0 }}>
                <span className="ff-var-rang">{i + 1}</span>
                <div className="ff-var-bild"><VariantenBild v={v} /></div>
                <p className="ff-var-name">{en ? VAR_EN[v.name]?.[0] ?? v.name : v.name}</p>
                <dl className="ff-var-werte">
                  <div><dt>{t('Wohnungen', 'Units')}</dt><dd>{v.we}</dd></div>
                  <div><dt>{t('GFZ', 'FAR')}</dt><dd>{zahl(v.gfz)}</dd></div>
                  <div><dt>{t('GRZ', 'Site coverage')}</dt><dd>{zahl(v.grz)}</dd></div>
                  <div><dt>{t('Geschosse', 'Floors')}</dt><dd>{geschosse(v)}</dd></div>
                </dl>
                <p className="ff-var-pruef"><Haken />{v.flaechen - v.verstoesse} {t('von', 'of')} {v.flaechen} {t('Abstandsflächen', 'setback areas')}</p>
              </motion.li>
            ))}
          </ol>
        </Flaeche>
      </div>
    </section>
  );
}

/* ---------- 6 Das Grundstück in allen Ebenen: Kataster, B-Plan, Umwelt, eigener Plan als Stapel ---------- */

// Lageplan isometrisch: x' = (x − y) · cos 30°, y' = (x + y) · sin 30°
const ISO = 'matrix(0.866 0.5 -0.866 0.5 0 0)';
const EBENE_ABSTAND = 54;
const EBENE_RAHMEN = 'M-96 -66H96V62H-96Z';

function EbeneInhalt({ i }: { i: number }) {
  if (i === 0) return (
    <>
      {FLURSTUECKE.map((f) => <path key={f.nr} d={pfad(f.p)} className={`ff-eb-flur ${f.wahl ? 'ist-wahl' : ''}`} />)}
      <path d={pfad(PARZELLE)} className="ff-eb-grenze" />
    </>
  );
  if (i === 1) return (
    <>
      <path d="M-90 -60H90V56H-90Z" className="ff-eb-bplan-feld" />
      <path d={pfad(PARZELLE.map(([x, y]): P => [x * 1.25, y * 1.25]))} className="ff-eb-baugrenze" />
      <path d={pfad(PARZELLE)} className="ff-eb-grenze ff-eb-grenze--leise" />
    </>
  );
  if (i === 2) return (
    <>
      <path d="M-96 18L96 -40V-12L-96 46Z" className="ff-eb-laerm ff-eb-laerm--1" />
      <path d="M-96 28L96 -30V-22L-96 36Z" className="ff-eb-laerm ff-eb-laerm--2" />
      <circle cx="-58" cy="-38" r="26" className="ff-eb-wasser" />
      <path d={pfad(PARZELLE)} className="ff-eb-grenze ff-eb-grenze--leise" />
    </>
  );
  return (
    <>
      {UMGEBUNG.map((k, n) => <path key={n} d={pfad(k.fp)} className="ff-eb-plan" />)}
      <path d={pfad(PARZELLE)} className="ff-eb-grenze ff-eb-grenze--leise" />
    </>
  );
}

function EbenenStapel({ aktiv }: { aktiv: number }) {
  return (
    <svg viewBox="-150 -100 300 330" className="ff-eb-svg" aria-hidden="true">
      <defs>
        <clipPath id="ff-eb-clip"><path d={EBENE_RAHMEN} /></clipPath>
        <pattern id="ff-eb-schraffur" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V6" className="ff-eb-schraffur-linie" /></pattern>
      </defs>
      {[3, 2, 1, 0].map((i) => (
        <motion.g key={i} initial={false} animate={{ y: i * EBENE_ABSTAND + (i > aktiv ? 22 : 0), opacity: i === aktiv ? 1 : 0.42 }} transition={{ type: 'spring', duration: 0.5, bounce: 0 }}>
          <g transform={ISO}>
            <path d={EBENE_RAHMEN} className={`ff-eb-ebene ${i === aktiv ? 'ist-an' : ''}`} />
            <g clipPath="url(#ff-eb-clip)"><EbeneInhalt i={i} /></g>
          </g>
        </motion.g>
      ))}
    </svg>
  );
}

function Ebenen() {
  const t = useT();
  const [aktiv, setAktiv] = useState(0);
  const ebenen = [
    { name: t('Kataster', 'Cadastre'), satz: t('Grenzen und Fläche kommen aus dem Kataster (ALKIS). Mehrere Flurstücke lassen sich zu einem Grundstück zusammenlegen.', 'Boundaries and area come from the cadastre (ALKIS). Several parcels can be merged into one plot.') },
    { name: t('B-Plan', 'Zoning plan'), satz: t('Bebauungspläne der Umgebung blenden Sie als Ebene über der Karte ein.', 'Show the zoning plans of the surroundings as a layer over the map.') },
    { name: t('Umwelt', 'Environment'), satz: t('Umweltkarten wie Lärm, Hochwasser und Schutzgebiete legen Sie dazu.', 'Add environmental maps such as noise, flooding and protected areas.') },
    { name: t('Eigener Plan', 'Your own plan'), satz: t('Laden Sie einen Plan als PDF oder CAD hoch, passen Sie ihn maßstäblich ein und zeichnen Sie daran entlang.', 'Upload a plan as PDF or CAD, fit it to scale and draw along it.') },
  ];
  return (
    <section className="ff-kapitel ff-geteilt ff-geteilt--gespiegelt" id="grundstueck" aria-labelledby="ff-eb">
      <div className="ff-wrap ff-geteilt-raster">
        <div className="ff-eb-bild">
          <EbenenStapel aktiv={aktiv} />
        </div>
        <div>
          <Kopf mitte={false} id="ff-eb" titel={t('Das Grundstück', 'The plot')} grau={t('in allen Ebenen.', 'in every layer.')}
            satz={t('Blenden Sie Kataster, Bebauungspläne, Umweltkarten und Ihren eigenen Plan über dem Grundstück ein.', 'Show cadastre, zoning plans, environmental maps and your own plan over the plot.')} />
          <Reiter gruppe="ebenen" namen={ebenen.map((e) => e.name)} aktiv={aktiv} springe={setAktiv} />
          <AnimatePresence initial={false} mode="wait">
            <motion.p key={aktiv} className="ff-text ff-eb-satz" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
              {ebenen[aktiv].satz}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}

/* ---------- 9 Außerdem in PLOTRA: Kacheln für alles ohne eigenen Abschnitt ---------- */

function Werkzeuge() {
  const t = useT();
  const kacheln: { titel: string; satz: string; art: 'gross' | 'hell' | 'feld' }[] = [
    { titel: t('Umgebung in 3D', 'Surroundings in 3D'), satz: t('Gebäude aus LoD2, Gelände aus DGM1. IFC- und OBJ-Modelle setzen Sie georeferenziert ein.', 'Buildings from LoD2, terrain from DGM1. Place IFC and OBJ models with their georeference.'), art: 'gross' },
    { titel: t('Sonne und Belichtung', 'Sun and daylight'), satz: t('Schattenwurf und Belichtung für Datum und Uhrzeit Ihrer Wahl.', 'Shadows and daylight for the date and time you choose.'), art: 'hell' },
    { titel: t('Fassaden', 'Facades'), satz: t('Fensterraster und Fassadenformate je Bauteil.', 'Window grids and facade formats for each building part.'), art: 'hell' },
    { titel: t('Erdgeschoss und Keller', 'Ground floor and basement'), satz: t('Gewerbe oder Wohnungen im Erdgeschoss, darunter Keller und Tiefgarage.', 'Commercial or housing on the ground floor, with basement and underground garage below.'), art: 'hell' },
    { titel: t('Visualisierung', 'Visualisation'), satz: t('Ein Bild des Modells für den Termin.', 'An image of the model for the meeting.'), art: 'feld' },
  ];
  const ref = useRef<HTMLUListElement>(null);
  const sichtbar = useInView(ref, { once: true, amount: 0.25 });
  return (
    <section className="ff-kapitel ff-werkzeuge" aria-labelledby="ff-wz">
      <div className="ff-wrap">
        <Kopf id="ff-wz" titel={t('Außerdem', 'Also')} grau={t('in PLOTRA.', 'in PLOTRA.')} />
        <ul ref={ref} className="ff-kacheln">
          {kacheln.map((k, i) => (
            <motion.li key={k.titel} className={`ff-kachel ff-kachel--${k.art}`} initial={{ opacity: 0, y: 8 }} animate={sichtbar ? { opacity: 1, y: 0 } : undefined} transition={{ duration: 0.5, ease: AUS, delay: i * 0.06 }}>
              {k.art !== 'hell' && <div className="ff-feld" aria-hidden="true" />}
              <h3>{k.titel}</h3>
              <p>{k.satz}</p>
            </motion.li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ---------- Scroll-Erzählung (Vorbild retool.com): Schritte laufen am Text vorbei, das Bild steht daneben still ---------- */

/* Fortschritt über alle Schritte: aktiver Schritt und q (0–1) innerhalb des Schritts, damit Szenen mit dem Scrollen laufen */
function useSchritte(ref: React.RefObject<HTMLElement | null>, n: number) {
  const ruhig = useReducedMotion() ?? false;
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.62', 'end 0.62'] });
  const [p, setP] = useState(0);
  useMotionValueEvent(scrollYProgress, 'change', (v) => setP(Math.round(v * 500) / 500));
  const x = Math.min(n - 0.0001, Math.max(0, p * n));
  const aktiv = Math.floor(x);
  // die Szene ist fertig, bevor der nächste Schritt kommt: das letzte Viertel steht still
  const q = ruhig ? 1 : Math.min(1, (x - aktiv) / 0.75);
  return { aktiv, q, still: ruhig };
}

type Schritt = { titel: string; wert?: string; text: string; mehr?: React.ReactNode };

function Erzaehlung({ id, klasse = '', kopf, schritte, bild, rahmen }: {
  id?: string; klasse?: string; kopf: React.ReactNode; schritte: Schritt[];
  bild: (aktiv: number, q: number, still: boolean) => React.ReactNode; rahmen: (inhalt: React.ReactNode) => React.ReactNode;
}) {
  const liste = useRef<HTMLOListElement>(null);
  const { aktiv, q, still } = useSchritte(liste, schritte.length);
  return (
    <section className={`ff-kapitel ff-erz ${klasse}`} id={id}>
      <div className="ff-wrap ff-erz-raster">
        <div className="ff-erz-kopf">{kopf}</div>
        <div className="ff-erz-bild">
          <div className="ff-erz-haft">
            {rahmen(
              <div className="ff-erz-buehne" aria-hidden="true">
                <AnimatePresence initial={false} mode="popLayout">
                  <motion.div key={aktiv} className="ff-erz-ebene" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease: 'easeOut' }}>
                    {bild(aktiv, q, still)}
                  </motion.div>
                </AnimatePresence>
              </div>,
            )}
          </div>
        </div>
        <ol ref={liste} className="ff-erz-schritte">
          {schritte.map((s, i) => (
            <li key={s.titel} className="ff-erz-schritt" data-aktiv={i === aktiv}>
              <h3>{s.titel}</h3>
              {s.wert && <p className="ff-erz-wert">{s.wert}</p>}
              <p className="ff-erz-text">{s.text}</p>
              {s.mehr}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ---------- 3 Grundrisse bis zum Möbel ---------- */

/* Wohnungsmix des 1. OG der U-Form aus denselben Daten wie der Plan */
const MIX = [1, 2, 3, 4].map((zi) => {
  const w = GESCHOSS.filter((x) => x.zi === zi);
  return { zi, anzahl: w.length, m2: w.length ? Math.round(w.reduce((s, x) => s + x.m2, 0) / w.length) : 0 };
}).filter((x) => x.anzahl > 0);

function Mix() {
  const t = useT();
  return (
    <ul className="ff-mix">
      {MIX.map((m) => (
        <li key={m.zi}><i style={{ background: WOHNUNG_FARBE[m.zi - 1] }} /><span>{m.zi} {t('Zimmer', m.zi === 1 ? 'room' : 'rooms')}</span><b>{m.anzahl}</b><em>Ø {m.m2} m²</em></li>
      ))}
    </ul>
  );
}

/* Detaillierte Grundrisse für das ganze Geschoss, wie in der App aus den Wohnungsumrissen gerechnet */
function Generieren({ bauteile, q }: { bauteile: GBauteil[] | null; q: number }) {
  // im selben Rahmen und an derselben Stelle wie die Rettungsweg-Zeichnung davor, damit der Plan dort weiterwächst
  return <div className="ff-erz-papier"><div className="ff-erz-geschoss"><GesamtPlan bauteile={bauteile} aufbau={q} /></div></div>;
}

/* Plandaten (nachgeladen) und Lage der Abschnitte wie im Detailplan: Rettungswege und Grundrisse liegen so deckungsgleich */
function usePlan() {
  const [bauteile, setBauteile] = useState<GBauteil[] | null>(null);
  useEffect(() => {
    let aus = false;
    import('@/komponenten/neu/gebaeude-daten').then((m) => { if (!aus) setBauteile(m.BAUTEILE.filter((b): b is GBauteil => !!b)); });
    return () => { aus = true; };
  }, []);
  const lage = useMemo(() => (bauteile && bauteile.length === BLOCKRAND.length ? planLage(bauteile) : undefined), [bauteile]);
  return { bauteile, lage };
}

/* Vier Schritte wie in der App: Geschoss mit Abschnitten, Kernen und Rettungswegen · Detailgrundriss mit Möbeln · eine Wohnung · im Plan ändern */
function Grundrisse() {
  const t = useT();
  const { bauteile, lage } = usePlan();
  const schritte: Schritt[] = [
    { titel: t('Abschnitte teilen, Kerne setzen', 'Sections and cores'), wert: t('21,7 von 35 m', '21.7 of 35 m'), text: t(`Der Baukörper wird in Abschnitte mit je einem Treppenraum geteilt, so dass jeder Rettungsweg unter 35 m bleibt. ${GESCHOSS.length} Wohnungen im 1. Obergeschoss, nach Ihrem Mix.`, `The building is split into sections, each with its own staircase, so that every escape route stays below 35 m. ${GESCHOSS.length} units on the first floor, to your mix.`), mehr: <Mix /> },
    { titel: t('Grundrisse generieren', 'Generate floor plans'), text: t('Aus den Wohnungsumrissen rechnet PLOTRA Abschnitt für Abschnitt Wände, Türen, Fenster und Möbel, geprüft nach Landesbauordnung.', 'From the unit outlines PLOTRA computes walls, doors, windows and furniture section by section, checked against state building law.') },
    { titel: t('Jede Wohnung im Detail', 'Every unit in detail'), text: t('Ein Klick zeigt Zimmer, Wohnfläche und jeden Raum mit seiner Fläche.', 'One click shows rooms, floor area and every room with its size.') },
    { titel: t('Im Plan ändern', 'Change it in the plan'), text: t('Wand verschieben, Räume zusammenlegen: Flächen und Prüfungen rechnen sofort mit.', 'Move a wall, merge rooms: areas and checks update right away.') },
  ];
  return (
    <Erzaehlung id="grundrisse" klasse="ff-erz--grundrisse" schritte={schritte}
      kopf={<Kopf mitte={false} id="ff-gr" titel={t('Grundrisse', 'Floor plans')} grau={t('bis zum Möbel.', 'down to the furniture.')} />}
      rahmen={(inhalt) => <Flaeche ton="nebel" className="ff-flaeche--erz">{inhalt}</Flaeche>}
      bild={(aktiv, q, still) => aktiv === 0
        ? <div className="ff-erz-papier"><div className="kl-bild ff-plan-szene"><div className="nh-szene nh-grundrisse-0"><GrundrissSzene i={0} q={q} still={still} lage={lage} /></div></div></div>
        : aktiv === 1 ? <Generieren bauteile={bauteile} q={still ? 1 : q} />
        : <div className="kl-bild ff-erz-szene"><div className={`nh-szene nh-grundrisse-${aktiv}`}><GrundrissSzene i={aktiv} q={q} still={still} /></div></div>} />
  );
}

/* ---------- 5 Standort, 6 Export, Für wen ---------- */

function Standort() {
  const t = useT();
  return (
    <section className="ff-kapitel ff-standort" id="standort" aria-labelledby="ff-st">
      <Flaeche ton="blau" className="ff-flaeche--randlos">
        <div className="ff-wrap">
          <div className="ff-standort-kopf">
            <h2 id="ff-st" className="ff-titel">{t('Der Standort', 'The location')} <span>{t('rechnet mit.', 'counts.')}</span></h2>
            <p className="ff-text">{t('Stellplatzsatzung, Fahrplan und Wegenetz aus öffentlichen Daten.', 'Parking bylaw, timetable and path network from public data.')}</p>
          </div>
          <div className="ff-standort-karten"><StandortKarten /></div>
          <p className="ff-quellen">{t('Daten', 'Data')}: {t('OpenStreetMap-Mitwirkende', 'OpenStreetMap contributors')}, {t('Landeshauptstadt Dresden', 'City of Dresden')}, BORIS Sachsen, {t('Zensus 2022', 'Census 2022')}, {t('Fahrplan', 'timetable')} gtfs.de/DELFI e.V. (CC BY 4.0).</p>
        </div>
      </Flaeche>
    </section>
  );
}

function Export() {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const sichtbar = useInView(ref, { once: true, amount: 0.3 });
  const formate: [string, string, string][] = [['PDF', 'Exposé A3 oder A4', 'Brochure A3 or A4'], ['DXF', 'Pläne fürs CAD', 'Drawings for CAD'], ['3DM', 'Modell für Rhino', 'Model for Rhino'], ['XLSX', 'Flächen und Mix', 'Areas and mix']];
  return (
    <section className="ff-kapitel ff-export" id="export" aria-labelledby="ff-ex">
      <div className="ff-wrap ff-export-raster">
        <div>
          <Kopf mitte={false} id="ff-ex" titel={t('Fertig', 'Ready')} grau={t('für den nächsten Termin.', 'for the next meeting.')} />
          <ul className="ff-formate-gross">
            {formate.map(([k, de, en], i) => (
              <motion.li key={k} initial={{ opacity: 0, y: 8 }} animate={sichtbar ? { opacity: 1, y: 0 } : undefined} transition={{ duration: 0.5, ease: AUS, delay: 0.1 + i * 0.06 }}>
                <b>{k}</b><span>{t(de, en)}</span>
              </motion.li>
            ))}
          </ul>
        </div>
        <div ref={ref} className="ff-export-tisch">
          {[0, 3].map((blatt, i) => (
            <motion.div key={blatt} className="ff-blatt" initial={{ opacity: 0, y: 8 }} animate={sichtbar ? { opacity: 1, y: 0 } : undefined} transition={{ duration: 0.5, ease: AUS, delay: i * 0.1 }}>
              <ExposeBlaetter blatt={blatt} />
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* Für wen und Start in einem Abschnitt: die Zielgruppe wählt den Satz über dem Eingabefeld */
function FuerWenStart() {
  const t = useT();
  const en = useSprache() === 'en';
  const [i, setI] = useState(0);
  const ziele = [
    { name: t('Architekturbüros', 'Architects'), href: en ? '/en/solutions/architects/' : '/loesungen/architekturbueros/',
      satz: t('Der Bauherr fragt: „Wie viel geht da drauf?“ Mit PLOTRA bringen Sie Studie, Grundrisse und Mappe ins Erstgespräch.', 'The client asks: “How much fits on it?” With PLOTRA you bring the study, floor plans and brochure to the first meeting.') },
    { name: t('Projektentwicklung', 'Developers'), href: en ? '/en/solutions/developers/' : '/loesungen/projektentwicklung/',
      satz: t('Vor dem Ankauf sehen Sie, wie viele Wohnungen das Grundstück trägt, mit Stellplätzen und Prüfung nach Landesrecht.', 'Before you buy, you see how many units the plot can carry, with parking spots and a check against state law.') },
    { name: t('Kommunen', 'Municipalities'), href: en ? '/en/solutions/municipalities/' : '/loesungen/stadtplanung-kommunen/',
      satz: t('Rechnen Sie Baulücken und Bebauungspläne durch, bevor ein Vorhaben auf dem Tisch liegt.', 'Test vacant plots and zoning plans before a project lands on your desk.') },
  ];
  return (
    <div className="ff-einstieg">
      <Abschluss oben={
        <div className="ff-fuer-oben">
          <Reiter gruppe="fuer" namen={ziele.map((z) => z.name)} aktiv={i} springe={setI} />
          <AnimatePresence initial={false} mode="wait">
            <motion.p key={i} className="ff-fuer-satz" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
              {ziele[i].satz} <a href={ziele[i].href}>{t('Mehr dazu', 'Read more')}</a>
            </motion.p>
          </AnimatePresence>
        </div>
      } />
    </div>
  );
}

export function FarbfeldStart() {
  return (
    <MotionConfig reducedMotion="user">
      <div className="ff">
        <Hero />
        <Nutzen />
        <SoFunktionierts />
        <BeschreibenEinstellen />
        <VariantenVergleich />
        <Ebenen />
        <Standort />
        <Grundrisse />
        <Werkzeuge />
        <Export />
        <FuerWenStart />
      </div>
    </MotionConfig>
  );
}
