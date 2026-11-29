'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useKennzahlen, useT } from '../sprache';
import { useImBrowser, useReducedMotion } from './scroll';
import { APP_URL } from '@/inhalt/seiten';
import { PfeilRechts } from './Marke';
import { Szene } from './Modell';
import { abschnitt, blickFuer, glatt, kurve } from './geometrie';

/*
 * Einstieg der Startseite, Konzept 86 (27.11.2026): Graphit mit Korn und warmem Licht wie die Login-Seite.
 * Rechts rechnet PLOTRA die Beispielstudie einmal vor: Adresse tippt sich ein, Raster, Umgebung, Grundstücksgrenze,
 * Maßketten, die U-Form wächst Geschoss für Geschoss bis zum Hochpunkt. Die Kamera fährt dabei ein Stück um das Grundstück.
 * (Seit 29.11.2026 ohne „Neu rechnen“ und ohne rollende Zahlen: die Kennzahlen stehen von Anfang an.)
 * Danach Fadenkreuz und Marke beim Überfahren. (Die Kamerafahrt beim Herausscrollen ist seit 29.11.2026 weg: sie zeichnete
 * die ganze Szene in jedem Scrollbild neu und ließ die Seite auf schwächeren Geräten ruckeln.)
 * Ruhezustand (ohne JavaScript, reduzierte Bewegung): fertige Zeichnung, alle Werte stehen als Endwert im HTML.
 * Klick auf das Haus (oder der Knopf in der Legende) öffnet es: die Obergeschosse heben ab, der Blick fährt auf Bauteil 1 mit dem
 * möblierten Grundriss des 1. OG; erneuter Klick, Klick daneben oder Escape schließt.
 */


/* Seit 29.11.2026 20:15: Die Szene beginnt mit dem fertigen Grundstück (Raster, Umgebung, Grenze, Maßketten) und baut nur noch
 * den Baukörper auf, in gut zwei Sekunden. Vorher dauerte der Aufbau rund sieben Sekunden und zeigte anfangs fast nichts. */
const AB = 0.34; // Fortschritt, bei dem die Szene einsetzt: Grundstück mit Maßketten steht
const TIPPEN = 150; // ms Ruhe, bevor gerechnet wird
const DAUER = 2200; // Baukörper wächst
const FASSADE = 900; // Fenster und Balkone
const GESAMT = TIPPEN + DAUER + FASSADE;
const OEFFNEN = 1400; // ms für Öffnen und Schließen

export function Hero() {
  const t = useT();
  const KENNZAHLEN = useKennzahlen();
  const reduziert = useReducedMotion();
  const bereit = useImBrowser();
  const [ms, setMs] = useState(0);
  const abschnittRef = useRef<HTMLElement>(null);
  const [offen, setOffen] = useState(false);
  const [oeffnen, setOeffnen] = useState(0);
  const oeffnenRef = useRef(0);

  // Server und reduzierte Bewegung zeigen die fertige Zeichnung; im Browser beginnt sie bei 0.
  const still = !bereit || reduziert;
  const p = still ? 1 : AB + (1 - AB) * abschnitt(ms, TIPPEN, TIPPEN + DAUER);
  const t1 = TIPPEN + DAUER, t2 = t1 + FASSADE;
  const fassade = still ? 1 : abschnitt(ms, t1, t2);
  const ablauf = still ? 1 : ms / GESAMT;
  // Kamera: beim Aufbau von −14° auf 0°
  const winkel = still ? 0 : -14 * (1 - kurve(abschnitt(p, 0, 0.9))) * (Math.PI / 180);
  const blick = useMemo(() => blickFuer(winkel), [winkel]);
  /** Öffnen/Schließen; bei reduzierter Bewegung ohne Übergang */
  const umschalten = (an?: boolean) => {
    const neu = an ?? !offen;
    setOffen(neu);
    if (reduziert) { oeffnenRef.current = neu ? 1 : 0; setOeffnen(neu ? 1 : 0); }
  };
  const fertig = still || ablauf >= 1;

  // Öffnen und Schließen: gleichmäßig in OEFFNEN ms (die Szene glättet selbst), bei reduzierter Bewegung sofort
  useEffect(() => {
    const ziel = offen ? 1 : 0;
    if (reduziert || oeffnenRef.current === ziel) return;
    let frame = 0, letzt = 0;
    const tick = (zeit: number) => {
      const dt = letzt ? zeit - letzt : 16;
      letzt = zeit;
      const v = oeffnenRef.current + Math.sign(ziel - oeffnenRef.current) * Math.min(Math.abs(ziel - oeffnenRef.current), dt / OEFFNEN);
      oeffnenRef.current = v;
      setOeffnen(v);
      if (v !== ziel) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [offen, reduziert]);
  useEffect(() => {
    if (!offen) return;
    const taste = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      setOffen(false);
      if (reduziert) { oeffnenRef.current = 0; setOeffnen(0); }
    };
    window.addEventListener('keydown', taste);
    return () => window.removeEventListener('keydown', taste);
  }, [offen, reduziert]);

  useEffect(() => {
    if (!bereit || reduziert) return;
    const el = abschnittRef.current;
    if (!el) return;
    let frame = 0;
    let start = 0;
    let letzt = 0;
    let lief = false;
    const tick = (zeit: number) => {
      if (!start) start = zeit;
      const vergangen = Math.min(GESAMT, zeit - start);
      // höchstens ~30 Bilder je Sekunde neu zeichnen: die Szene hat einige tausend Elemente
      if (vergangen >= GESAMT || zeit - letzt >= 33) { letzt = zeit; setMs(vergangen); }
      if (vergangen < GESAMT) frame = requestAnimationFrame(tick);
    };
    const beobachter = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting && !lief) { lief = true; frame = requestAnimationFrame(tick); }
    }, { threshold: 0.15 });
    beobachter.observe(el);
    return () => { beobachter.disconnect(); cancelAnimationFrame(frame); };
  }, [bereit, reduziert]);

  return (
    <section ref={abschnittRef} className={`hero-neu korn ${bereit ? 'ist-bereit' : ''}`} data-ton="dunkel" aria-labelledby="hero-titel">
      <div className="hero-licht" aria-hidden="true" />
      <div className="site-container site-container-wide relative z-[2]">
        <div className="grid min-w-0 items-center gap-x-10 gap-y-12 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-6">
            <h1 id="hero-titel" className="hero-titel">{t('Vom Grundstück zum Grundriss.', 'From plot to potential.')}</h1>
            <p className="hero-text">
              {t('Generative Architektur für Büros, Projektentwicklung und Kommunen: Baukörper, möblierte Grundrisse und Kennzahlen aus der Adresse, geprüft nach Landesbauordnung.',
                'Generative architecture for practices, developers and municipalities: massing, furnished floor plans and statistics from an address, checked against state building law.')}
            </p>
            <div className="hero-knoepfe">
              <a className="hero-knopf hero-knopf--haupt" href={APP_URL}>{t('Kostenlos starten', 'Start for free')}<PfeilRechts className="size-4" /></a>
              <a className="hero-knopf" href="#ablauf">{t('Am Beispiel ansehen', 'See the example')}</a>
            </div>
          </div>

          <figure className="hero-zeichnung min-w-0 lg:col-span-6" style={{ ['--auf' as string]: glatt(oeffnen).toFixed(3) }}>
            <Szene p={p} fassade={fassade} blick={blick} still={still} interaktiv className="hz-gate"
              oeffnen={oeffnen} onHaus={bereit && fertig ? () => umschalten() : undefined}
              label={offen
                ? t('Geöffnetes Haus: Bauteil 1 im 1. Obergeschoss mit vier Wohnungen, Wänden, Türen und Möbeln als aufgeschnittenes Modell. Klicken oder Escape schließt.', 'Opened building: section 1 on the first floor with four units, walls, doors and furniture as a cut-away model. Click or Escape closes it.')
                : t('Beispielstudie Leipziger Straße 1, Dresden: Grundstück mit echter Umgebung und Bäumen, Maßketten und U-förmigem Neubau mit vier bis acht Geschossen in Isometrie; Fenster, Balkone und die Vorsprünge der Fassade. Klicken öffnet das Haus und zeigt den möblierten Grundriss.', 'Example study Leipziger Straße 1, Dresden: plot with real surroundings and trees, dimension lines and a U-shaped new building with four to eight floors in isometric view; windows, balconies and facade projections. Click to open the building and see the furnished floor plan.')} />
            <figcaption className="hero-legende">
              <div className="hero-legende-ort">
                <span>{KENNZAHLEN.lage}</span>
                {bereit && (
                  <span className="hero-legende-knoepfe">
                    <button type="button" className="hero-neu-rechnen" disabled={!fertig} aria-pressed={offen} onClick={() => umschalten()}>
                      {offen ? t('Haus schließen', 'Close building') : t('Grundriss ansehen', 'View floor plan')}
                    </button>
                  </span>
                )}
              </div>
              <dl>
                <div><dt>{t('Grundstück', 'Plot')}</dt><dd>{KENNZAHLEN.grundstueck}</dd></div>
                <div><dt>{t('BGF', 'GFA')}</dt><dd>{KENNZAHLEN.bgf}</dd></div>
                <div><dt>{t('Wohnungen', 'Units')}</dt><dd>{KENNZAHLEN.wohnungen}</dd></div>
              </dl>
            </figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
