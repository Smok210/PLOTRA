'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion, useInView, useMotionValueEvent, useReducedMotion, useScroll } from 'motion/react';
import { useSprache, useT } from '@/komponenten/sprache';
import { ExposeBlaetter } from '@/komponenten/neu/ExposeBlaetter';
import { ABLAUF_BUEHNE, AblaufSzene } from '@/komponenten/neu/Nahaufnahmen';
import { GrundrissSzene } from '@/komponenten/neu/GrundrissSzenen';
import { GesamtPlan, WOHNUNG_FARBE, planLage } from '@/komponenten/neu/GesamtPlan';
import type { GBauteil } from '@/komponenten/neu/gebaeude-daten';
import { BLOCKRAND } from '@/komponenten/neu/geometrie';
import { GESCHOSS } from '@/komponenten/neu/grundriss-daten';
import { StandortKarten } from '@/komponenten/neu/Standort';
import { Abschluss } from '@/komponenten/neu/Kapitel';
import { Kornlicht } from './Kornlicht';

/*
 * Startseite der Marke „Farbfeld“ (12/2026), in Kapiteln kuratiert:
 * 1 Vom Grundstück zum Grundriss (App-Demo: Adresse, Flurstücke, Varianten) · 2 Ein Satz statt eines Formulars (Assistent) ·
 * 3 Grundrisse bis zum Möbel als Scroll-Erzählung (Geschoss, Rettungswege, Wohnung, im Plan ändern) ·
 * 4 Standort · 6 Export · Für wen · Einstieg. Abwechselnd breit (Überschrift mittig) und geteilt (Text neben der Fläche).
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
function Reiter({ namen, aktiv, springe, hell = false }: { namen: string[]; aktiv: number; springe: (i: number) => void; hell?: boolean }) {
  return (
    <ol className={`ff-reiter ${hell ? 'ff-reiter--hell' : ''}`}>
      {namen.map((n, i) => (
        <li key={n}>
          <button type="button" aria-current={i === aktiv ? 'step' : undefined} onClick={() => springe(i)}>
            {i === aktiv && <motion.span layoutId="ff-reiter-wahl" className="ff-reiter-wahl" transition={{ type: 'spring', duration: 0.45, bounce: 0 }} />}
            <span className="ff-reiter-name">{n}</span>
          </button>
        </li>
      ))}
    </ol>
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
          <a className="ff-knopf ff-knopf--voll" href="#assistent">{t('Kostenlos starten', 'Start for free')}</a>
          <a className="ff-knopf ff-knopf--leise" href="#grundrisse">{t('Grundrisse ansehen', 'See floor plans')}</a>
        </motion.div>
      </div>
      <motion.div ref={fenster} className="ff-hero-flaeche" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.8, ease: 'easeOut', delay: 0.2 }}>
        <Flaeche ton="tief">
          <AppFenster buehne={ABLAUF_BUEHNE(szene)} titel="Leipziger Straße 1, Dresden">
            <div className={`nh-szene nh-ablauf-${szene}`}><AblaufSzene i={szene} q={q} still={still} /></div>
          </AppFenster>
          <Reiter hell namen={[t('Adresse eingeben', 'Enter address'), t('Flurstücke wählen', 'Choose parcels'), t('Varianten vergleichen', 'Compare scenarios')]} aktiv={index} springe={springe} />
        </Flaeche>
      </motion.div>
    </section>
  );
}

/* ---------- 2 Ein Satz statt eines Formulars ---------- */

const ASSISTENT_DAUER = [4800, 4800];

function Assistent() {
  const t = useT();
  const bild = useRef<HTMLDivElement>(null);
  const { index, q, still } = useAbfolge(bild, ASSISTENT_DAUER);
  const szene = index + 2;
  return (
    <section className="ff-kapitel ff-geteilt" id="ablauf" aria-labelledby="ff-as">
      <div className="ff-wrap ff-geteilt-raster">
        <Kopf mitte={false} id="ff-as" titel={t('Ein Satz', 'One sentence')} grau={t('statt eines Formulars.', 'instead of a form.')}
          satz={t('Beschreiben Sie das Vorhaben in eigenen Worten. Der Assistent kennt Grundstück und Planungsrecht, fragt nach und ändert nur mit Ihrer Freigabe.',
            'Describe the project in your own words. The assistant knows the plot and planning law, asks back and only changes things with your approval.')} />
        <div ref={bild}>
          <Flaeche ton="salbei">
            {/* die Szene bringt ihr eigenes Chatfenster mit: kein zweiter Rahmen */}
            <div className="ub-bild ff-szene-frei" aria-hidden="true">
              <AnimatePresence initial={false} mode="popLayout">
                <motion.div key={szene} className="ff-app-ebene" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4, ease: 'easeOut' }}>
                  <div className={`nh-szene nh-ablauf-${szene}`}><AblaufSzene i={szene} q={q} still={still} /></div>
                </motion.div>
              </AnimatePresence>
            </div>
          </Flaeche>
        </div>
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

function FuerWen() {
  const t = useT();
  const en = useSprache() === 'en';
  const ziele = en
    ? [['Architects', '/en/solutions/architects/'], ['Developers', '/en/solutions/developers/'], ['Municipalities', '/en/solutions/municipalities/']]
    : [['Architekturbüros', '/loesungen/architekturbueros/'], ['Projektentwicklung', '/loesungen/projektentwicklung/'], ['Kommunen', '/loesungen/stadtplanung-kommunen/']];
  return (
    <section className="ff-fuer" aria-label={t('Für wen', 'Who it is for')}>
      <div className="ff-wrap">
        <p>{t('Für', 'For')}</p>
        <ul>{ziele.map(([n, h]) => <li key={h}><a href={h}>{n}</a></li>)}</ul>
      </div>
    </section>
  );
}

export function FarbfeldStart() {
  return (
    <MotionConfig reducedMotion="user">
      <div className="ff">
        <Hero />
        <Assistent />
        <Grundrisse />
        <Standort />
        <Export />
        <FuerWen />
        <div className="ff-einstieg"><Abschluss /></div>
      </div>
    </MotionConfig>
  );
}
