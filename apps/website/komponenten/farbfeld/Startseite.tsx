'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion, useInView, useReducedMotion } from 'motion/react';
import { useKennzahlen, useSprache, useT } from '@/komponenten/sprache';
import { APP_URL, loesungen } from '@/inhalt/seiten';
import { TARIFE, TARIFE_EN } from '@/inhalt/tarife';
import { ExposeBlaetter } from '@/komponenten/neu/ExposeBlaetter';
import { ABLAUF_BUEHNE, AblaufSzene, Haken } from '@/komponenten/neu/Nahaufnahmen';
import { FLURSTUECKE, VARIANTEN_PRUEFUNG } from '@/komponenten/neu/ablauf-daten';
import { PARZELLE, blickFuer, pfad, type P } from '@/komponenten/neu/geometrie';
import { Szene } from '@/komponenten/neu/Modell';
import { GrundrissPlan, GrundrissSzene } from '@/komponenten/neu/GrundrissSzenen';
import { WOHNUNG_FARBE } from '@/komponenten/neu/GesamtPlan';
import { Abschluss } from '@/komponenten/neu/Kapitel';
import { Gruppe, Kachelwahl, Knopf, Liste, Marke, Marken, Panel, Regler, Reiter, Schalter, Segment, Zahlen, Zeile, Ziel } from '@/komponenten/ui';
import { Kornlicht } from './Kornlicht';
import { Clip, hatClip } from './Clip';
import type { ClipName } from '@/inhalt/clips';
import { DAUER_S, KURVE_AUS } from '@/komponenten/bewegung.gen';

/*
 * Startseite der Marke „Farbfeld“ (12/2026), Dramaturgie nach Dok. 101 (Hektar, Synaps): erst zeigen, dann erklären, dann vertiefen.
 * Nichts muss umgeschaltet werden, es gibt keine Schrittreiter: Einstieg (App-Demo spielt einmal: Adresse, Flurstücke, Assistent,
 * Varianten, und bleibt auf „Varianten“ stehen; Nutzer 02.12.2026: Szenen spielen einmal) · Nutzen (drei Aussagen) · So funktioniert's (fünf App-Schritte gleichzeitig als Bilder) · Werkzeuge (fünf Kacheln) ·
 * Export · Start. Alle Grafiken sind Code, nach dem Verhalten und der Optik der App (staging) nachgebaut.
 */

// eine Kurve „aus“ für App und Website (02.12.2026, vorher eigene .23/1/.32/1)
const AUS = KURVE_AUS;

/* Kornlicht nur im Hero (licht), 02.12.2026: eine Instanz statt sechs; das Korn selbst (.ff-korn) bleibt auf jeder Fläche */
function Flaeche({ ton, className = '', licht = false, children }: { ton: 'salbei' | 'blau' | 'nebel' | 'tief'; className?: string; licht?: boolean; children: React.ReactNode }) {
  return (
    <div className={`ff-flaeche ff-flaeche--${ton} ff-korn ${className}`}>
      <div className="ff-feld" aria-hidden="true" />
      {licht && <Kornlicht radius={380} staerke={0.45} />}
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

/* Spielt eine Folge von Szenen einmal ab, sobald sie sichtbar ist. weiter=false: nur die gewählte, ohne weiterzuschalten.
 * Fortschritt in Schritten von 1/40 und nur bei Änderung gesetzt (02.12.2026): weniger Neuzeichnen der Szenen.
 * laeuft: die Szene spielt gerade (Caret und Spinner blinken nur dann). */
function useAbfolge(ref: React.RefObject<HTMLElement | null>, dauern: number[], weiter = true, schleife = false) {
  const ruhig = useReducedMotion() ?? false;
  const imBild = useInView(ref, { amount: 0.35 });
  const [index, setIndex] = useState(0);
  const [q, setQ] = useState(0);
  const [laeuft, setLaeuft] = useState(true);
  const schluessel = dauern.join(',');
  useEffect(() => {
    if (ruhig || !laeuft || !imBild) return;
    const dauer = Number(schluessel.split(',')[index]);
    const anzahl = schluessel.split(',').length;
    let raf = 0, start = 0, zuletzt = -1;
    const lauf = (t: number) => {
      if (!start) start = t;
      const k = Math.min(1, (t - start) / dauer);
      const stufe = Math.round(k * 40) / 40;
      if (stufe !== zuletzt) { zuletzt = stufe; setQ(stufe); }
      if (k < 1) { raf = requestAnimationFrame(lauf); return; }
      if (weiter && index < anzahl - 1) { setIndex(index + 1); setQ(0); }
      else if (schleife) { setIndex(0); setQ(0); }
      else setLaeuft(false);
    };
    raf = requestAnimationFrame(lauf);
    return () => cancelAnimationFrame(raf);
  }, [index, laeuft, imBild, ruhig, schluessel, weiter, schleife]);
  const springe = (i: number) => { setIndex(i); setQ(0); setLaeuft(true); };
  if (ruhig) return { index: weiter && laeuft && index === 0 ? dauern.length - 1 : index, q: 1, springe: (i: number) => { setIndex(i); setLaeuft(false); }, still: true, laeuft: false };
  return { index, q, springe, still: false, laeuft: laeuft && imBild };
}

/* Ein Fenster der App mit wechselnder Szene (Überblenden nur zwischen verschiedenen Bühnen).
 * Wechsel (02.12.2026): 240 ms (DAUER_S.wechsel, vorher 0,3 s), Kurve „aus“, dazu 2 px Unschärfe ein/aus; reduzierte Bewegung nur Deckkraft (MotionConfig ist hier nicht gesetzt). */
function AppFenster({ buehne, children, titel }: { buehne: string; children: React.ReactNode; titel: string }) {
  const ruhig = useReducedMotion() ?? false;
  const aus = ruhig ? { opacity: 0 } : { opacity: 0, filter: 'blur(2px)' };
  const ein = ruhig ? { opacity: 1 } : { opacity: 1, filter: 'blur(0px)' };
  return (
    <div className="ff-app">
      <div className="ff-app-leiste" aria-hidden="true"><span className="ff-app-punkte"><i /><i /><i /></span><span>{titel}</span></div>
      <div className="ff-app-bild" aria-hidden="true">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.div key={buehne} className="ff-app-ebene" initial={aus} animate={ein} exit={aus} transition={{ duration: ruhig ? DAUER_S.bedien : DAUER_S.wechsel, ease: KURVE_AUS }}>
            {children}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

/* ---------- 1 Vom Grundstück zum Grundriss ---------- */

// Adresse · Flurstücke · Vorhaben mit dem KI-Assistenten beschreiben (Rückfragen, Freigabe, Bauformen rechnen) · Varianten
const HERO_SZENEN = [0, 1, 3, 4];
const HERO_DAUER = [3600, 3900, 6200, 5100];

function Hero() {
  const t = useT();
  const sprache = useSprache();
  const fenster = useRef<HTMLDivElement>(null);
  // einmal abspielen und auf der letzten Szene („Varianten“) stehen bleiben (Nutzer 02.12.2026)
  const { index, q, still, laeuft } = useAbfolge(fenster, HERO_DAUER, true, false);
  const szene = HERO_SZENEN[index];
  return (
    <section className="ff-hero" aria-labelledby="ff-h1">
      <div className="ff-hero-text">
        {/* Einblenden per CSS (.ff-ein), nicht per JavaScript: der Hero ist ab dem ersten Bild da, auch ohne Skript */}
        <h1 id="ff-h1" className="ff-ein">
          {t('Vom Grundstück', 'From plot')} <span>{t('zum Grundriss.', 'to potential.')}</span>
        </h1>
        <p className="ff-ein" style={{ ['--v' as string]: '80ms' }}>
          {t('Baukörper, möblierte Grundrisse und Kennzahlen aus einer Adresse, geprüft nach Landesbauordnung.', 'Massing, furnished floor plans and statistics from one address, checked against state building law in Germany.')}
        </p>
        <form className="ff-adresse ff-ein" action={`${APP_URL}project/new`} method="get" style={{ ['--v' as string]: '160ms' }}>
          <label htmlFor="ff-adresse" className="nur-vorlesen">{t('Adresse oder Flurstück', 'Address or parcel')}</label>
          <input id="ff-adresse" name="adresse" type="text" autoComplete="street-address" placeholder={t('Adresse oder Flurstück', 'Address or parcel')} />
          {/* englische Seite: App in Englisch öffnen (NewProject liest ?lang=, 02.12.2026) */}
          {sprache === 'en' && <input type="hidden" name="lang" value="en" />}
          <button type="submit">{t('Kostenlos starten', 'Start for free')}</button>
        </form>
        {/* nur unter 768 px sichtbar (farbfeld.css): geplant wird am Rechner */}
        <p className="ff-handy-hinweis ff-ein" style={{ ['--v' as string]: '200ms' }}>
          {t('Planen am Rechner – auf dem Handy können Sie sich schon registrieren.', 'Planning works best on a computer – you can sign up on your phone.')}
        </p>
      </div>
      <div ref={fenster} className="ff-hero-flaeche ff-ein ff-ein--blende" style={{ ['--v' as string]: '200ms' }}>
        <Flaeche ton="tief" licht>
          <AppFenster buehne={hatClip('hero') ? 'clip' : ABLAUF_BUEHNE(szene)} titel="Leipziger Straße 1, Dresden">
            <Clip name="hero" ersatz={<div className={`nh-szene nh-ablauf-${szene} ${laeuft ? '' : 'ist-fertig'}`}><AblaufSzene i={szene} q={q} still={still} /></div>} />
          </AppFenster>
        </Flaeche>
      </div>
    </section>
  );
}

/* ---------- 2 Nutzen: drei Aussagen mit echten Einblicken, darunter die Knopfzeile ---------- */

function Nutzen() {
  const t = useT();
  const K = useKennzahlen();
  const ref = useRef<HTMLUListElement>(null);
  const sichtbar = useInView(ref, { once: true, amount: 0.3 });
  const spalten = [
    {
      titel: t('Zahlen aus der Geometrie', 'Numbers from the geometry'),
      bild: (
        <Panel art="karte" titel={t('Kennzahlen', 'Statistics')}>
          <Zahlen werte={[{ wert: K.bgf.replace(' m²', ''), einheit: `m² ${t('BGF', 'GFA')}` }, { wert: K.wohnungen, einheit: t('Wohnungen', 'Units') }]} />
          <Ziel name={t('GFZ', 'FAR')} wert={K.gfz} ziel={t('Ziel 3,00', 'Target 3.00')} anteil={sichtbar ? 66 : 0} marken={[66.7]} />
        </Panel>
      ),
    },
    {
      titel: t('Geprüft nach Landesrecht', 'Checked against German state law'),
      bild: (
        <Panel art="karte" titel={t('Prüfungen', 'Checks')} zusatz="SächsBO">
          <Liste dunkel eintraege={[
            { zeichen: <Haken />, name: t('Abstandsflächen', 'Setback areas'), wert: `${K.abstandsflaechen}/${K.abstandsflaechen}` },
            { zeichen: <Haken />, name: t('Rettungsweg', 'Escape route'), wert: t('21,7 / 35 m', '21.7 / 35 m') },
            { zeichen: <Haken />, name: t('Stellplätze', 'Parking'), wert: `${K.stellplaetze} / ${K.stellplatzBedarf}` },
          ]} />
        </Panel>
      ),
    },
    {
      titel: t('Grundrisse mit Möbeln', 'Floor plans with furniture'),
      bild: <div className="ff-nk-plan ui-panel--karte"><GrundrissPlan /></div>,
    },
  ];
  return (
    <section className="ff-kapitel ff-nutzen" aria-labelledby="ff-nu">
      <div className="ff-wrap">
        <Kopf id="ff-nu" titel={t('Wie viel passt', 'How much fits')} grau={t('auf das Grundstück?', 'on the plot?')} />
        <ul ref={ref} className="ff-nutzen-spalten">
          {spalten.map((s, i) => (
            <motion.li key={s.titel} initial={{ opacity: 0, y: 8 }} animate={sichtbar ? { opacity: 1, y: 0 } : undefined} transition={{ duration: DAUER_S.flaeche, ease: AUS, delay: i * 0.08 }}>
              <div className="ff-nutzen-bild" aria-hidden="true">{s.bild}</div>
              <h3>{s.titel}</h3>
            </motion.li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ---------- 2b Belege: ruhige, prüfbare Fakten (Prüfrunde 4, 02.12.2026) ----------
 * Nur Angaben, die im Repo stehen: 16 Landesprofile (packages/floorplan/src/data/state-profiles.json: SN, BY und die 14 vom 29.11.2026,
 * jedes mit Fundstelle je Wert), Preise aus inhalt/tarife.ts, Datenquellen wie im Schritt Grundstück/Standort und unter „Werkzeuge“,
 * Einsatzfelder aus inhalt/seiten.ts. Keine Zitate, keine Logos. */
function Belege() {
  const t = useT();
  const en = useSprache() === 'en';
  const tarife = en ? TARIFE_EN : TARIFE;
  const free = tarife[0], pro = tarife[1];
  const felder = loesungen(en ? 'en' : 'de');
  return (
    <section className="ff-kapitel ff-belege" aria-labelledby="ff-bl">
      <div className="ff-wrap">
        <Kopf id="ff-bl" titel={t('Zum Nachprüfen.', 'Check for yourself.')} grau={t('Was hinter den Zahlen steht.', 'What is behind the numbers.')} />
        <ul className="ff-belege-liste">
          <li>
            <p className="ff-beleg-wert">16</p>
            <h3>{t('Landesbauordnungen', 'German state building codes')}</h3>
            <p>{t('Jedes Bundesland mit eigenem Regelprofil und Fundstelle je Wert. Die Baurechtsprüfung gilt nur für Deutschland.', 'Every German state with its own rule profile and a legal reference for each value. Building law checks cover Germany only.')}</p>
          </li>
          <li>
            <p className="ff-beleg-wert">{free.preis}</p>
            <h3>{t('zum Start', 'to start')}</h3>
            <p>{free.name}: {free.punkte[0]}, {free.punkte[1]}. {t(`${pro.name} für ${pro.preis} im Monat.`, `${pro.name} at ${pro.preis} per month.`)} <a href={en ? '/en/pricing/' : '/preise/'}>{t('Alle Preise', 'All prices')}</a></p>
          </li>
          <li>
            <p className="ff-beleg-wert">{t('Amtlich', 'Official')}</p>
            <h3>{t('Geodaten', 'Geodata')}</h3>
            <p>{t('ALKIS-Kataster, LoD2-Gebäude und Geländemodell DGM1, dazu Bebauungspläne, Lärm und Hochwasser.', 'ALKIS cadastre, LoD2 buildings and DGM1 terrain model, plus zoning plans, noise and flood risk.')}</p>
          </li>
          <li>
            <p className="ff-beleg-wert">{felder.length}</p>
            <h3>{t('Einsatzfelder', 'Use cases')}</h3>
            <ul className="ff-beleg-links">
              {felder.map((l) => <li key={l.href}><a href={l.href}>{l.name}</a></li>)}
            </ul>
          </li>
        </ul>
      </div>
    </section>
  );
}

/* ---------- 3 So funktioniert's: die fünf Schritte der App untereinander, Bild und Satz im Wechsel ---------- */

const SCHRITT_DAUER = [5200, 6400, 7200, 5200, 3600];

function SchrittBild({ i, q, still }: { i: number; q: number; still: boolean }) {
  return <Clip name={`ablauf-${i}` as `ablauf-${0 | 1 | 2 | 3 | 4}`} ersatz={<SchrittSzene i={i} q={q} still={still} />} />;
}

/* Grundstück wie im Schritt Grundstück der App: Flurstücke aus dem ALKIS, die drei gewählten färben sich nacheinander,
 * im Panel die Liste mit Fläche und die Summe. */
const GEWAEHLT = FLURSTUECKE.filter((f) => f.wahl);
function GrundstueckBild({ q }: { q: number }) {
  const t = useT();
  const zahl = (n: number) => n.toLocaleString(t('de-DE', 'en-GB'));
  const an = GEWAEHLT.map((_, i) => q > 0.15 + i * 0.2);
  const summe = GEWAEHLT.reduce((s, f, i) => s + (an[i] ? f.m2 : 0), 0);
  return (
    <div className="ff-ausw">
      <Panel art="seite" titel={t('Grundstück', 'Site')} zusatz="ALKIS Sachsen">
        <Segment optionen={[t('Flurstücke', 'Parcels'), t('Zeichnen', 'Draw'), t('Import', 'Import')]} />
        <Liste dunkel eintraege={GEWAEHLT.map((f, i) => ({ name: `${t('Flurstück', 'Parcel')} ${f.nr}`, wert: `${zahl(f.m2)} m²`, style: { opacity: an[i] ? 1 : 0.35 } }))} />
        <Zahlen werte={[{ wert: zahl(summe), einheit: t('m² Grundstück', 'm² site') }, { wert: an.filter(Boolean).length, einheit: t('Flurstücke', 'parcels') }]} />
      </Panel>
      <div className="ff-ausw-modell ff-gs-karte">
        <svg viewBox="-120 -80 240 160" aria-hidden="true">
          {FLURSTUECKE.map((f) => {
            const k = GEWAEHLT.indexOf(f);
            return <path key={f.nr} d={pfad(f.p)} className={`ff-gs-flur ${k >= 0 && an[k] ? 'ist-wahl' : ''}`} />;
          })}
          {an.every(Boolean) && <path d={pfad(PARZELLE)} className="ff-gs-grenze" />}
        </svg>
      </div>
    </div>
  );
}

function SchrittSzene({ i, q, still }: { i: number; q: number; still: boolean }) {
  if (i === 0) return <GrundstueckBild q={still ? 1 : q} />;
  if (i === 1) return <div className="ff-ablauf-ebenen"><EbenenBild q={still ? 1 : q} /></div>;
  if (i === 2) return (
    <div className="ff-ausw">
      <Generator />
      <div className="ff-ausw-modell ff-modell"><Szene p={1} fassade={0} blick={BLICK_NULL} still masse={false} label="" /></div>
    </div>
  );
  if (i === 3) return <div className="nh-szene nh-grundrisse-1"><GrundrissSzene i={1} q={q} still={still} /></div>;
  return <AuswertenBild q={q} />;
}

/* Auswerten wie in der App: links das Panel „Kennzahlen“ (große Zahlen, GFZ und GRZ gegen das Ziel), rechts das Modell.
 * Die Balken folgen hier q Bild für Bild: ohne eigenen Übergang (.ff-ausw--direkt, 02.12.2026). */
function AuswertenBild({ q }: { q: number }) {
  const t = useT();
  const K = useKennzahlen();
  const k = Math.min(1, q * 1.4);
  return (
    <div className="ff-ausw ff-ausw--direkt">
      <Panel art="seite" titel={t('Auswerten', 'Review')}>
        <Reiter optionen={[t('Kennzahlen', 'Statistics'), t('Sonne', 'Sun'), t('Bilder', 'Images')]} />
        <Zahlen werte={[
          { wert: K.bgf.replace(' m²', ''), einheit: `m² ${t('BGF', 'GFA')}` }, { wert: K.nuf.replace(' m²', ''), einheit: `m² ${t('NUF', 'NIA')}` },
          { wert: K.wohnungen, einheit: t('Wohnungen', 'Units') }, { wert: K.stellplaetze, einheit: t('Stellplätze', 'Parking') },
        ]} />
        <Ziel name={t('GFZ', 'FAR')} wert={K.gfz} ziel={t('Ziel 3,00', 'Target 3.00')} anteil={k * 66} marken={[66.7]} />
        <Ziel name="GRZ" wert={K.grz} ziel={t('Ziel 0,25–0,60', 'Target 0.25–0.60')} anteil={k * 57} marken={[25, 60]} />
      </Panel>
      <div className="ff-ausw-modell ff-modell"><Szene p={1} fassade={0} blick={BLICK_NULL} still masse={false} label="" /></div>
    </div>
  );
}

/* Schrittnummer als Teil des Titels (Prüfrunde 4, 02.12.2026): echte Reihenfolge 1–5, gleiche Schrift wie der Titel, nur leiser.
 * Die Nummer liest der Screenreader nicht doppelt vor – die <ol> zählt schon. */
function SchrittZeile({ i, name, satz }: { i: number; name: string; satz: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const { q, still } = useAbfolge(ref, [SCHRITT_DAUER[i]], false);
  const toene = ['nebel', 'salbei', 'blau', 'nebel', 'salbei'] as const;
  return (
    <li className={`ff-schritt ${i % 2 ? 'ff-schritt--rechts' : ''}`}>
      <div className="ff-schritt-text">
        <h3><span className="ff-schritt-nr" aria-hidden="true">{i + 1}</span>{name}</h3>
        <p>{satz}</p>
      </div>
      <div ref={ref} className="ff-schritt-bild">
        <Flaeche ton={toene[i]}>
          <AppFenster buehne={`s${i}`} titel="Leipziger Straße 1, Dresden"><SchrittBild i={i} q={q} still={still} /></AppFenster>
        </Flaeche>
      </div>
    </li>
  );
}

/* Die fünf App-Schritte untereinander, Bild und Text abwechselnd links und rechts; jede Szene spielt beim Hereinscrollen */
function SoFunktionierts() {
  const t = useT();
  const schritte = [
    [t('Grundstück', 'Site'), t('Flurstücke wählen. Grenzen und Fläche kommen aus dem Kataster.', 'Pick the parcels. Boundaries and area come from the cadastre.')],
    [t('Standort', 'Location'), t('Bebauungsplan, Lärm, Hochwasser, Gelände und Fußwege auf einer Karte.', 'Zoning plan, noise, flood risk, terrain and walking distances on one map.')],
    [t('Baukörper', 'Massing'), t('Bauform, Dichte und Geschosse einstellen. PLOTRA rechnet die Baukörper.', 'Set building type, density and floors. PLOTRA generates the massing.')],
    [t('Grundrisse', 'Floor plans'), t('Jedes Geschoss in Wohnungen geteilt, möbliert und geprüft.', 'Every floor split into units, furnished and checked.')],
    [t('Auswerten', 'Review'), t('Flächen, Wohnungen und Stellplätze gegen die Zielwerte.', 'Areas, units and parking against the targets.')],
  ];
  return (
    <section className="ff-kapitel ff-ablauf" id="so-funktionierts" aria-labelledby="ff-sf">
      <div className="ff-wrap">
        <Kopf id="ff-sf" titel={t('So funktioniert’s.', 'How it works.')} grau={t('In fünf Schritten.', 'In five steps.')} />
        <ol className="ff-schritte">{schritte.map(([n, s], i) => <SchrittZeile key={n} i={i} name={n} satz={s} />)}</ol>
      </div>
    </section>
  );
}

/* ---------- 4 Generator wie im Schritt Baukörper der App ---------- */

const U_FORM = VARIANTEN_PRUEFUNG.find((v) => v.name === 'U-Form mit Hochpunkt') ?? VARIANTEN_PRUEFUNG[VARIANTEN_PRUEFUNG.length - 1];

/* Generator wie im Schritt Baukörper der App (staging): Reiter Ziel · Regeln · Gestalt, Bauformen als Kacheln, GFZ-Regler,
 * Geschossbereich, Wohnungsmix, „Generieren“. Werte der Beispielstudie (GFZ 3,0, IV–VIII, Mix 7/43/39/11). */
const BAUFORMEN: [string, string, string][] = [
  ['Punkt', 'Point', 'M7 7h10v10H7z'], ['Zeile', 'Row', 'M4 10h16v4H4z'], ['L-Form', 'L-shape', 'M6 4v16h12v-4H10V4z'],
  ['U-Form', 'U-shape', 'M5 5v14h14V5h-4v10H9V5z'], ['O-Form', 'O-shape', 'M5 5h14v14H5zM9 9v6h6V9z'], ['Solitär', 'Solitaire', 'M9 4h6l5 5v6l-5 5H9l-5-5V9z'],
];
function Generator() {
  const t = useT();
  const en = useSprache() === 'en';
  return (
    <Panel art="seite" titel={t('Baukörper', 'Massing')} zusatz="3.566 m²">
      <Segment optionen={[t('Ziel', 'Target'), t('Regeln', 'Rules'), t('Gestalt', 'Form')]} />
      <Gruppe>{t('Bauformen', 'Building types')}</Gruppe>
      <Kachelwahl an={3} optionen={BAUFORMEN.map(([de, enName, d]) => ({ name: en ? enName : de, zeichen: d }))} />
      <div><Zeile name={t('GFZ', 'FAR')} wert={t('3,0', '3.0')} /><Regler bis={62} /></div>
      <div><Zeile name={t('Ø Geschosse', 'Avg. floors')} wert="IV–VIII" /><Regler von={38} bis={68} /></div>
      <div className="ui-mix">{U_FORM.mix.map((n, i) => <span key={i} style={{ flexGrow: n, background: WOHNUNG_FARBE[i] }}>{n} %</span>)}</div>
      <Knopf haupt voll>{t('Generieren', 'Generate')}</Knopf>
    </Panel>
  );
}

/* ---------- 6 Das Grundstück in allen Ebenen: Kataster, B-Plan, Umwelt, eigener Plan als Stapel ---------- */

// Lageplan isometrisch: x' = (x − y) · cos 30°, y' = (x + y) · sin 30°
const ISO = 'matrix(0.866 0.5 -0.866 0.5 0 0)';
const EBENE_ABSTAND = 30;
const EBENE_RAHMEN = 'M-96 -66H96V62H-96Z';
/* Elbe und Überflutungsfläche (vereinfacht, im Nordwesten des Ausschnitts) */
const ELBE = 'M-96 -40C-60 -52 -30 -66 -6 -66H-60C-74 -58 -86 -50 -96 -46Z';
const UEBERFLUTUNG = 'M-96 -22C-56 -34 -20 -52 8 -66H-12C-34 -58 -64 -44 -96 -36Z';
/* Straße an der Südostseite, Lärm in drei Pegeln */
const STRASSE = 'M-96 40L96 -6';

/* Ziele zu Fuß (vereinfacht): Punkte in Gruppen Mobilität, Versorgung, Grün, Bildung, Freizeit */
const ZIELE: [number, number, number][] = Array.from({ length: 34 }, (_, n) => {
  const w = n * 2.39996, r = 14 + ((n * 37) % 52);
  return [Math.round(Math.cos(w) * r * 13) / 10, Math.round(Math.sin(w) * r * 9) / 10, n % 5];
});

function EbeneInhalt({ i }: { i: number }) {
  if (i === 0) return (
    <>
      {FLURSTUECKE.map((f) => <path key={f.nr} d={pfad(f.p)} className={`ff-eb-flur ${f.wahl ? 'ist-wahl' : ''}`} />)}
      <path d={pfad(PARZELLE)} className="ff-eb-grenze" />
    </>
  );
  if (i === 1) return (
    <>
      <path d="M-96 -66H96V62H-96Z" className="ff-eb-bp-wa" />
      <path d="M30 -66H96V20L30 40Z" className="ff-eb-bp-mi" />
      <path d="M-96 20L-30 2V62H-96Z" className="ff-eb-bp-gruen" />
      <path d={STRASSE} className="ff-eb-bp-strasse" />
      <path d={pfad(PARZELLE.map(([x, y]): P => [x * 1.18, y * 1.18]))} className="ff-eb-baugrenze" />
      <text x="-60" y="-30" className="ff-eb-text">WA</text><text x="54" y="-30" className="ff-eb-text">MI</text>
      <path d={pfad(PARZELLE)} className="ff-eb-grenze ff-eb-grenze--leise" />
    </>
  );
  if (i === 2) return (
    <>
      {[34, 22, 12].map((b, n) => <path key={b} d={STRASSE} className={`ff-eb-laerm ff-eb-laerm--${n + 1}`} style={{ strokeWidth: b * 2 }} />)}
      <path d={STRASSE} className="ff-eb-bp-strasse" />
      <path d={pfad(PARZELLE)} className="ff-eb-grenze ff-eb-grenze--leise" />
    </>
  );
  if (i === 3) return (
    <>
      <path d={UEBERFLUTUNG} className="ff-eb-flut" />
      <path d={ELBE} className="ff-eb-wasser" />
      <path d={pfad(PARZELLE)} className="ff-eb-grenze ff-eb-grenze--leise" />
    </>
  );
  if (i === 5) return (
    <>
      {[66, 44, 24].map((r, n) => <circle key={r} cx={0} cy={0} r={r} className={`ff-eb-iso ff-eb-iso--${n + 1}`} />)}
      {ZIELE.map(([x, y, g], n) => <circle key={n} cx={x} cy={y} r={2.6} className={`ff-eb-ziel ff-eb-ziel--${g}`} />)}
      <path d={pfad(PARZELLE)} className="ff-eb-grenze" />
    </>
  );
  return (
    <>
      <path d={EBENE_RAHMEN} fill="url(#ff-eb-relief)" />
      {[0, 1, 2, 3, 4, 5].map((n) => <path key={n} d={`M-96 ${-50 + n * 20}C-40 ${-62 + n * 22} 20 ${-38 + n * 18} 96 ${-58 + n * 21}`} className="ff-eb-hoehe" />)}
      <path d={pfad(PARZELLE)} className="ff-eb-grenze ff-eb-grenze--leise" />
    </>
  );
}

function EbenenStapel({ aktiv }: { aktiv: number }) {
  const roh = useId().replace(/:/g, '');
  return (
    <svg viewBox="-150 -92 300 342" className="ff-eb-svg" aria-hidden="true">
      <defs>
        <clipPath id={`${roh}-c`}><path d={EBENE_RAHMEN} /></clipPath>
        <linearGradient id="ff-eb-relief" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#E6EBE4" /><stop offset="1" stopColor="#C9D3C6" /></linearGradient>
      </defs>
      {[5, 4, 3, 2, 1, 0].map((i) => (
        <motion.g key={i} initial={false} animate={{ y: i * EBENE_ABSTAND + (i > aktiv ? 14 : 0), opacity: i === aktiv || i === 0 ? 1 : 0.55 }} transition={{ type: 'spring', duration: DAUER_S.flaeche, bounce: 0 }}>
          <g transform={ISO}>
            <path d={EBENE_RAHMEN} className={`ff-eb-ebene ${i === aktiv ? 'ist-an' : ''}`} />
            <g clipPath={`url(#${roh}-c)`}><EbeneInhalt i={i} /></g>
          </g>
        </motion.g>
      ))}
    </svg>
  );
}

/* ---------- 6 Werkzeuge im Einzelnen: sechs Kacheln, je eine Aufnahme aus der App (bis dahin die nachgebaute Szene) ---------- */


/* Flache Funktionsgrafiken (statt der 3D-Szene, die beim Animieren zitterte): je ein vereinfachtes Panel der App plus ein
 * plakatives Diagramm. Bewegung nur über SVG-Pfade und CSS, gestartet beim Hereinscrollen; bei reduzierter Bewegung steht alles. */
const BLICK_NULL = blickFuer(0);

function useSichtbar() {
  const ref = useRef<HTMLDivElement>(null);
  const sichtbar = useInView(ref, { once: true, amount: 0.4 });
  const ruhig = useReducedMotion() ?? false;
  return { ref, an: sichtbar && !ruhig, ruhig };
}

/* U-Form der Beispielstudie als Piktogramm (Draufsicht, Norden oben) */
const U_PLAN = 'M74 50h52v42h-16V64H90v28H74z';

function SonneBild() {
  const t = useT();
  const { ref, an } = useSichtbar();
  const bahn = 'M158 70 A58 58 0 0 1 42 70';
  return (
    <div ref={ref} className={`ff-kachel-papier ff-fkt ${an ? 'ist-an' : ''}`}>
      <Panel art="seite" titel={t('Sonne', 'Sun')}>
        <Segment optionen={[t('Schatten', 'Shadows'), t('Stunden', 'Hours'), t('Himmel', 'Sky')]} />
        <p className="ui-leise">{t('21. März', '21 March')}</p>
        <Segment leise optionen={[t('Frühling', 'Spring'), t('Sommer', 'Summer'), t('Winter', 'Winter')]} />
        <Regler bis={50} wandert={an} />
      </Panel>
      <svg viewBox="0 0 200 140" className="ff-fkt-bild" aria-hidden="true">
        {/* Draufsicht, Norden oben: Sonne läuft von Ost über Süd nach West, der Schatten dreht gegenläufig nach Norden.
            Einmal in 4 s, dann steht sie im Westen (02.12.2026, vorher 6 s in Schleife) */}
        <circle cx="100" cy="70" r="58" className="ff-fkt-bahn" />
        <text x="100" y="8" className="ff-fkt-nord" textAnchor="middle">N</text>
        <g>
          <path d={U_PLAN} transform="translate(0 -22)" className="ff-fkt-schatten" />
          {an
            ? <animateTransform attributeName="transform" type="rotate" values="-80 100 70;80 100 70" dur="4s" repeatCount="1" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".45 0 .55 1" />
            : null}
        </g>
        <path d={U_PLAN} className="ff-fkt-haus" />
        <circle r="7" cx={an ? 0 : 100} cy={an ? 0 : 128} className="ff-fkt-sonne">
          {an && <animateMotion dur="4s" repeatCount="1" fill="freeze" path={bahn} calcMode="spline" keyTimes="0;1" keySplines=".45 0 .55 1" />}
        </circle>
      </svg>
    </div>
  );
}

function FassadeBild() {
  const t = useT();
  const { ref, an, ruhig } = useSichtbar();
  const geschosse = 6, achsen = 8;
  return (
    <div ref={ref} className={`ff-kachel-papier ff-fkt ${an || ruhig ? 'ist-an' : ''}`}>
      <Panel art="seite" titel={t('Fassade', 'Facade')}>
        <Schalter name={t('Fassade', 'Facade')} an={an || ruhig} />
        <Liste eintraege={[
          { name: t('Raster', 'Grid'), wert: t('2,70 m', '2.70 m') },
          { name: t('Fenster', 'Window'), wert: t('1,35 m', '1.35 m') },
          { name: t('Sockel', 'Base'), wert: t('Gewerbe', 'Retail') },
        ]} />
      </Panel>
      <svg viewBox="0 0 200 140" className="ff-fkt-bild" aria-hidden="true">
        <path d="M14 124H186" className="ff-fkt-horizont" />
        <rect x="36" y="24" width="128" height="100" className="ff-fas-wand" />
        {Array.from({ length: geschosse }, (_, g) => Array.from({ length: achsen }, (_, a) => {
          const eg = g === geschosse - 1;
          return <rect key={`${g}-${a}`} x={42 + a * 15.5} y={eg ? 106 : 30 + g * 15} width={eg ? 12.5 : 7} height={eg ? 16 : 9}
            className={eg ? 'ff-fas-fenster ff-fas-fenster--eg' : 'ff-fas-fenster'} style={{ ['--r' as string]: geschosse - 1 - g }} />;
        }))}
        <path d="M36 24H164" className="ff-fas-attika" />
      </svg>
    </div>
  );
}

/* Kleine Isometrie ohne Bewegung: weiße Nachbarn (LoD2), Gelände als Höhenlinien, geplanter Bau holzfarben */
const ISO_C = 0.866;
function isoQuader(x: number, y: number, w: number, d: number, h: number) {
  const p = (px: number, py: number, pz: number) => `${(100 + (px - py) * ISO_C).toFixed(1)},${(52 + (px + py) * 0.5 - pz).toFixed(1)}`;
  return {
    dach: [p(x, y, h), p(x + w, y, h), p(x + w, y + d, h), p(x, y + d, h)].join(' '),
    links: [p(x, y + d, 0), p(x + w, y + d, 0), p(x + w, y + d, h), p(x, y + d, h)].join(' '),
    rechts: [p(x + w, y, 0), p(x + w, y + d, 0), p(x + w, y + d, h), p(x + w, y, h)].join(' '),
  };
}
const NACHBARN: [number, number, number, number, number][] = [[-58, -40, 22, 50, 16], [-30, -58, 40, 14, 18], [32, -50, 16, 34, 22], [-54, 26, 30, 16, 14], [34, 22, 14, 40, 26], [-8, 44, 34, 14, 12]];
const PLANUNG: [number, number, number, number, number][] = [[-14, -18, 12, 40, 24], [-2, 10, 30, 12, 24], [16, -18, 12, 28, 30]];

function UmgebungBild() {
  const t = useT();
  const { ref, an, ruhig } = useSichtbar();
  return (
    <div ref={ref} className={`ff-kachel-papier ff-fkt ff-fkt--breit ${an || ruhig ? 'ist-an' : ''}`}>
      <svg viewBox="0 0 200 140" className="ff-fkt-bild" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => <ellipse key={i} cx={100} cy={84} rx={92 - i * 18} ry={(92 - i * 18) * 0.42} className="ff-geo-linie" />)}
        {[...NACHBARN.map((q) => ({ q, plan: false })), ...PLANUNG.map((q) => ({ q, plan: true }))]
          .sort((a, b) => (a.q[0] + a.q[1]) - (b.q[0] + b.q[1]))
          .map(({ q, plan }, i) => {
            const f = isoQuader(...q);
            return (
              <g key={i} className={plan ? 'ff-geo-plan' : 'ff-geo-bestand'} style={{ ['--i' as string]: i }}>
                <polygon points={f.links} className="ff-geo-l" /><polygon points={f.rechts} className="ff-geo-r" /><polygon points={f.dach} className="ff-geo-d" />
              </g>
            );
          })}
      </svg>
      <Marken folge className="ff-fkt-chips" namen={[t('LoD2-Gebäude', 'LoD2 buildings'), t('Gelände DGM1', 'Terrain DGM1'), 'IFC · OBJ']} />
    </div>
  );
}

/* Grundstück in Ebenen wie im Schritt Grundstück der App: Panel „Karten & Analysen“ mit Schaltern je Kartendienst
 * (Namen und Quellen wie auf staging), die nacheinander einschalten; daneben hebt sich die passende Ebene im Stapel. */
/* Gruppen und Namen auf /en/ englisch (Prüfrunde 4, 02.12.2026); Quellen bleiben Eigennamen. */
const EBENEN_LISTE: { gruppe: [string, string]; name: [string, string]; quelle: [string, string]; ebene: number }[] = [
  { gruppe: ['Planungsrecht', 'Planning law'], name: ['Bebauungspläne Dresden', 'Zoning plans Dresden'], quelle: ['Landeshauptstadt Dresden', 'City of Dresden'], ebene: 1 },
  { gruppe: ['Umwelt & Risiken', 'Environment & risks'], name: ['Straßenlärm Lden', 'Road noise Lden'], quelle: ['Umweltbundesamt', 'Umweltbundesamt'], ebene: 2 },
  { gruppe: ['Umwelt & Risiken', 'Environment & risks'], name: ['Hochwassergefahrenflächen', 'Flood hazard areas'], quelle: ['BfG', 'BfG'], ebene: 3 },
  { gruppe: ['Gelände', 'Terrain'], name: ['Digitales Geländemodell DGM1', 'Digital terrain model DGM1'], quelle: ['GeoSN Sachsen', 'GeoSN Saxony'], ebene: 4 },
  { gruppe: ['Standort', 'Location'], name: ['Erreichbarkeit zu Fuß', 'Walking distance'], quelle: ['14 · 113 · 268 Ziele', '14 · 113 · 268 destinations'], ebene: 5 },
];
function EbenenBild({ q }: { q: number }) {
  const t = useT();
  const an = EBENEN_LISTE.map((_, i) => q > 0.08 + i * 0.16);
  const zuletzt = an.lastIndexOf(true);
  const aktiv = zuletzt < 0 ? 0 : EBENEN_LISTE[zuletzt].ebene;
  return (
    <div className="ff-kachel-papier ff-eb-kachel">
      <Panel art="seite" titel={t('Karten & Analysen', 'Maps & analyses')}>
        <div className="ui-liste">
          {EBENEN_LISTE.map((e, i) => {
            const kopf = i === 0 || e.gruppe[0] !== EBENEN_LISTE[i - 1].gruppe[0] ? t(...e.gruppe) : null;
            return [kopf && <Gruppe key={`g${i}`}>{kopf}</Gruppe>, <Schalter key={e.name[0]} name={t(...e.name)} quelle={t(...e.quelle)} an={an[i]} />];
          })}
        </div>
      </Panel>
      <div className="ff-eb-stapel"><EbenenStapel aktiv={aktiv} /></div>
    </div>
  );
}

/* Visualisieren: Vorher-Nachher-Schieber wie bei Hektar. Beide Bilder stammen aus der App (gleiche Kamera, Variante 1):
 * Konzeptmodell und Holzmodell. Der Schieber zeigt sich beim Hereinscrollen einmal hin und her und lässt sich ziehen. */
function Vergleich() {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const sichtbar = useInView(ref, { once: true, amount: 0.5 });
  const ruhig = useReducedMotion() ?? false;
  const [pos, setPos] = useState(50);
  const [gezogen, setGezogen] = useState(false);
  useEffect(() => {
    if (!sichtbar || ruhig || gezogen) return;
    let raf = 0, start = 0;
    const lauf = (z: number) => {
      if (!start) start = z;
      const k = Math.min(1, (z - start) / 3200);
      setPos(50 + Math.sin(k * Math.PI * 2) * 22);
      if (k < 1) raf = requestAnimationFrame(lauf);
    };
    raf = requestAnimationFrame(lauf);
    return () => cancelAnimationFrame(raf);
  }, [sichtbar, ruhig, gezogen]);
  const ziehen = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.type === 'pointermove' && e.buttons !== 1 && e.pointerType === 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    setGezogen(true);
    setPos(Math.max(4, Math.min(96, ((e.clientX - r.left) / r.width) * 100)));
  };
  return (
    <div ref={ref} className="ff-vgl" style={{ ['--pos' as string]: `${pos}%` }} onPointerDown={ziehen} onPointerMove={ziehen}
      role="slider" aria-label={t('Darstellung vergleichen', 'Compare styles')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pos)} tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { setGezogen(true); setPos((p) => Math.max(4, Math.min(96, p + (e.key === 'ArrowLeft' ? -5 : 5)))); } }}>
      <span aria-hidden="true">
        <img src="/img/app-neu/darstellung-holz.jpg" alt="" className="ff-vgl-bild" draggable={false} />
        <img src="/img/app-neu/darstellung-konzept.jpg" alt="" className="ff-vgl-bild ff-vgl-oben" draggable={false} />
        <Marke className="ff-vgl-marke ff-vgl-marke--links">{t('Konzept', 'Concept')}</Marke>
        <Marke className="ff-vgl-marke ff-vgl-marke--rechts">{t('Holzmodell', 'Wood model')}</Marke>
        <span className="ff-vgl-griff"><i /></span>
      </span>
    </div>
  );
}

/* Parken wie das Parkplatz-Werkzeug der App (staging): Fläche aufspannen, rechts das Panel mit Bauart (Oberirdisch, Tiefgarage,
 * Parkhaus, unter Gebäude), Anordnung „Umlaufend“ und Stellplatzmaßen; die Fläche füllt sich umlaufend mit Stellplätzen.
 * Bilanz wie im Probelauf auf staging: 87 Stellplätze auf 2.539 m², 221 m Fahrweg. */
function parkplaetze() {
  const r: { x: number; y: number; w: number; h: number }[] = [];
  const X0 = 24, Y0 = 26, X1 = 176, Y1 = 118, T = 16, B = 7.2;
  for (let x = X0 + T; x + B <= X1 - T; x += B) r.push({ x, y: Y0, w: B - .8, h: T });
  for (let y = Y0 + T; y + B <= Y1 - T; y += B) r.push({ x: X1 - T, y, w: T, h: B - .8 });
  for (let x = X1 - T - B; x >= X0 + T; x -= B) r.push({ x, y: Y1 - T, w: B - .8, h: T });
  for (let y = Y1 - T - B; y >= Y0 + T; y -= B) r.push({ x: X0, y, w: T, h: B - .8 });
  return r;
}
const PLAETZE = parkplaetze();

function ParkenBild() {
  const t = useT();
  const { ref, an, ruhig } = useSichtbar();
  return (
    <div ref={ref} className={`ff-kachel-papier ff-fkt ff-fkt--rechts ${an || ruhig ? 'ist-an' : ''}`}>
      <svg viewBox="0 0 200 140" className="ff-fkt-bild" aria-hidden="true">
        <path d="M24 26H176V118H24Z" className="ff-park-flaeche" />
        <path d="M40 42H160V102H40Z" className="ff-park-gasse" />
        <path d="M56 58H144V86H56Z" className="ff-park-insel" />
        {PLAETZE.map((p, i) => <rect key={i} x={p.x} y={p.y} width={p.w} height={p.h} className="ff-park-platz" style={{ ['--i' as string]: i }} />)}
        {[[24, 26], [176, 26], [176, 118], [24, 118]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="3" className="ff-park-punkt" />)}
      </svg>
      <Panel art="seite-rechts" titel={t('Parken', 'Parking')}>
        <Kachelwahl optionen={[{ name: t('Oberirdisch', 'Surface') }, { name: t('Tiefgarage', 'Underground') }, { name: t('Parkhaus', 'Car park') }]} />
        <Segment optionen={[t('Umlaufend', 'Perimeter'), t('Doppelreihen', 'Double rows'), t('Frei', 'Free')]} />
        <p className="ui-leise">{t('90° · 2,5 × 5,0 m', '90° · 2.5 × 5.0 m')}</p>
        <Zahlen werte={[{ wert: 87, einheit: t('Stellplätze', 'spots') }, { wert: '221 m', einheit: t('Fahrweg', 'aisle') }]} />
      </Panel>
    </div>
  );
}

function Werkzeuge() {
  const t = useT();
  // bedienbar: das Bild enthält ein Bedienelement (Vergleichsregler) und darf nicht in aria-hidden liegen (Prüfrunde 4, 02.12.2026)
  const kacheln: { name: ClipName; titel: string; satz: string; ersatz?: React.ReactNode; breit?: boolean; bedienbar?: boolean }[] = [
    { name: 'werkzeug-visualisierung', titel: t('Visualisieren', 'Visualise'), breit: true, bedienbar: !hatClip('werkzeug-visualisierung'),
      satz: t('Dasselbe Modell in anderer Darstellung, ein Schieber zum Vergleichen.', 'The same model in another style, one slider to compare.'),
      ersatz: <Vergleich /> },
    { name: 'werkzeug-parken', titel: t('Parken', 'Parking'),
      satz: t('Stellplätze parametrisch: Maße einstellen, PLOTRA füllt die Fläche.', 'Parametric parking: set the sizes, PLOTRA fills the area.'),
      ersatz: <ParkenBild /> },
    { name: 'werkzeug-sonne', titel: t('Sonne und Belichtung', 'Sun and daylight'), satz: t('Schatten und Belichtung zu jeder Uhrzeit.', 'Shadows and daylight at any time.'), ersatz: <SonneBild /> },
    { name: 'werkzeug-fassaden', titel: t('Fassaden', 'Facades'), satz: t('Fensterraster und Formate je Bauteil.', 'Window grids and formats per building part.'), ersatz: <FassadeBild /> },
    { name: 'werkzeug-umgebung', titel: t('Umgebung in 3D', 'Surroundings in 3D'), satz: t('LoD2-Gebäude, Gelände, eigene IFC- und OBJ-Modelle.', 'LoD2 buildings, terrain, your own IFC and OBJ models.'), ersatz: <UmgebungBild /> },
  ];

  const ref = useRef<HTMLUListElement>(null);
  const sichtbar = useInView(ref, { once: true, amount: 0.2 });
  return (
    <section className="ff-kapitel ff-werkzeuge" id="werkzeuge" aria-labelledby="ff-wz">
      <div className="ff-wrap">
        <Kopf id="ff-wz" titel={t('Alles aus', 'Everything from')} grau={t('einem Modell.', 'one model.')} />
        <ul ref={ref} className="ff-kacheln">
          {kacheln.map((k, i) => {
            const bild = hatClip(k.name) || k.ersatz;
            return (
              <motion.li key={k.name} className={`ff-kachel ${bild ? 'ff-kachel--bild' : 'ff-kachel--text'} ${k.breit ? 'ff-kachel--breit' : ''}`} initial={{ opacity: 0, y: 8 }} animate={sichtbar ? { opacity: 1, y: 0 } : undefined} transition={{ duration: DAUER_S.flaeche, ease: AUS, delay: i * 0.05 }}>
                {bild && <div className="ff-kachel-bild" aria-hidden={k.bedienbar ? undefined : true}><Clip name={k.name} ersatz={k.ersatz} /></div>}
                <h3>{k.titel}</h3>
                <p>{k.satz}</p>
              </motion.li>
            );
          })}
        </ul>
        <p className="ff-quellen">{t('Daten', 'Data')}: {t('OpenStreetMap-Mitwirkende', 'OpenStreetMap contributors')}, {t('Landeshauptstadt Dresden', 'City of Dresden')}, BORIS Sachsen, {t('Zensus 2022', 'Census 2022')}, {t('Fahrplan', 'timetable')} gtfs.de/DELFI e.V. (CC BY 4.0).</p>
      </div>
    </section>
  );
}

/* ---------- 5 Standort, 6 Export, Für wen ---------- */

function Export() {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const sichtbar = useInView(ref, { once: true, amount: 0.3 });
  // wie im Export-Dialog der App (staging 358298e0): Mappe, Pläne und Tabellen, Bild und 3D
  const formate: [string, string, string][] = [
    ['PDF', 'Exposé', 'Brochure'], ['DXF', 'Lageplan und Grundrisse', 'Site plan and floor plans'], ['SVG', 'Lageplan', 'Site plan'],
    ['XLSX', 'Kennzahlen und Listen', 'Key figures and lists'], ['IFC', 'BIM-Modell', 'BIM model'], ['3DM', 'Rhino', 'Rhino'],
    ['GLB', '3D mit Farben', '3D with colours'], ['OBJ', '3D-Netz', '3D mesh'], ['PNG', 'Bild', 'Image'],
  ];
  return (
    <section className="ff-kapitel ff-export" id="export" aria-labelledby="ff-ex">
      {/* Titel mittig wie alle Abschnittstitel, über dem Raster (Prüfrunde 4, 02.12.2026; vorher als einziger linksbündig) */}
      <div className="ff-wrap">
        <Kopf id="ff-ex" titel={t('Fertig', 'Ready')} grau={t('für den nächsten Termin.', 'for the next meeting.')} />
      </div>
      <div className="ff-wrap ff-export-raster">
        <div>
          <ul className="ff-formate-gross">
            {formate.map(([k, de, en], i) => (
              <motion.li key={k} initial={{ opacity: 0, y: 8 }} animate={sichtbar ? { opacity: 1, y: 0 } : undefined} transition={{ duration: DAUER_S.flaeche, ease: AUS, delay: 0.1 + i * 0.06 }}>
                <b>{k}</b><span>{t(de, en)}</span>
              </motion.li>
            ))}
          </ul>
        </div>
        <div ref={ref} className="ff-export-tisch" role="img" aria-label={t('Zwei Blätter des Exposés der Beispielstudie: Lageplan mit Kennzahlen und Abstandsflächen', 'Two sheets of the example study brochure: site plan with key figures and setback areas')}>
          {[0, 4].map((blatt, i) => (
            <motion.div key={blatt} className="ff-blatt" aria-hidden="true" initial={{ opacity: 0, y: 8 }} animate={sichtbar ? { opacity: 1, y: 0 } : undefined} transition={{ duration: DAUER_S.flaeche, ease: AUS, delay: i * 0.1 }}>
              <ExposeBlaetter blatt={blatt} />
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* Start: Eingabefeld mit Beispielfragen */
function FuerWenStart() {
  return <div className="ff-einstieg"><Abschluss /></div>;
}

export function FarbfeldStart() {
  return (
    <MotionConfig reducedMotion="user">
      <div className="ff">
        <Hero />
        <Nutzen />
        <Belege />
        <SoFunktionierts />
        <Werkzeuge />
        <Export />
        <FuerWenStart />
      </div>
    </MotionConfig>
  );
}
