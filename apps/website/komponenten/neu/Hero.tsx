'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { useImBrowser, useReducedMotion } from './scroll';
import { APP_URL } from '@/inhalt/seiten';
import { PfeilRechts } from './Marke';
import { Szene } from './Modell';
import { abschnitt, blickFuer, glatt, kurve } from './geometrie';

/*
 * Einstieg der Startseite, Konzept 86 (27.11.2026): Graphit mit Korn und warmem Licht wie die Login-Seite.
 * Rechts rechnet PLOTRA die Beispielstudie einmal vor: Adresse tippt sich ein, Raster, Umgebung, Grundstücksgrenze,
 * Maßketten, die U-Form wächst Geschoss für Geschoss bis zum Hochpunkt. Die Kamera fährt dabei ein Stück um das Grundstück und beim
 * Herausscrollen weiter. Danach Fadenkreuz und Marke beim Überfahren.
 * Ruhezustand (ohne JavaScript, reduzierte Bewegung): fertige Zeichnung, alle Werte stehen als Endwert im HTML.
 * Klick auf das Haus (oder der Knopf in der Legende) öffnet es: die Obergeschosse heben ab, der Blick fährt auf Bauteil 1 mit dem
 * möblierten Grundriss des 1. OG; erneuter Klick, Klick daneben oder Escape schließt.
 */


/** Kennzahl, die mit ihrem Rechenschritt kurz durchrollt und von links nach rechts einrastet.
 *  Vorher Striche; im Ruhezustand (p = 1) immer der Endwert. */
function Rollzahl({ wert, ab, p }: { wert: string; ab: number; p: number }) {
  if (p >= 1 || p >= ab + 0.06) return <>{wert}</>;
  // Während des Rollens liest ein Vorleseprogramm den Endwert, nicht die Zwischenziffern
  return <><span className="nur-vorlesen-neu">{wert}</span><span aria-hidden="true"><RollZiffern wert={wert} ab={ab} p={p} /></span></>;
}

function RollZiffern({ wert, ab, p }: { wert: string; ab: number; p: number }) {
  if (p < ab) return <span className="hz-zahl-leer">{wert.replace(/\d/g, '–')}</span>;
  const schritt = Math.floor(p * 400);
  const fertig = (p - ab) / 0.06;
  let n = 0;
  const ziffern = [...wert].map((z) => {
    if (!/\d/.test(z)) return z;
    n += 1;
    return n / 4 < fertig ? z : String((schritt * 7 + n * 3) % 10);
  });
  return <>{ziffern.join('')}</>;
}

const TIPPEN = 300; // ms Ruhe, bevor gerechnet wird
const DAUER = 5200; // Aufbau (Grundstück und Umgebung zügig, dann der Baukörper)
const FASSADE = 1300; // Fenster und Balkone
const GESAMT = TIPPEN + DAUER + FASSADE;
const OEFFNEN = 1400; // ms für Öffnen und Schließen

export function Hero() {
  const reduziert = useReducedMotion();
  const bereit = useImBrowser();
  const [ms, setMs] = useState(0);
  const [scrollAnteil, setScrollAnteil] = useState(0);
  const [durchlauf, setDurchlauf] = useState(0);
  const abschnittRef = useRef<HTMLElement>(null);
  const [offen, setOffen] = useState(false);
  const [oeffnen, setOeffnen] = useState(0);
  const oeffnenRef = useRef(0);

  // Server und reduzierte Bewegung zeigen die fertige Zeichnung; im Browser beginnt sie bei 0.
  const still = !bereit || reduziert;
  const p = still ? 1 : abschnitt(ms, TIPPEN, TIPPEN + DAUER);
  const t1 = TIPPEN + DAUER, t2 = t1 + FASSADE;
  const fassade = still ? 1 : abschnitt(ms, t1, t2);
  const ablauf = still ? 1 : ms / GESAMT;
  // Kamera: beim Aufbau von −14° auf 0°, beim Herausscrollen bis +16°
  const winkel = still ? 0 : (-14 * (1 - kurve(abschnitt(p, 0, 0.9))) + 16 * glatt(scrollAnteil)) * (Math.PI / 180);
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
    if (durchlauf > 0) {
      // „Neu rechnen“: sofort von vorn
      frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    }
    const beobachter = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting && !lief) { lief = true; frame = requestAnimationFrame(tick); }
    }, { threshold: 0.15 });
    beobachter.observe(el);
    return () => { beobachter.disconnect(); cancelAnimationFrame(frame); };
  }, [bereit, reduziert, durchlauf]);

  useEffect(() => {
    if (!bereit || reduziert) return;
    const el = abschnittRef.current;
    if (!el) return;
    let frame = 0;
    const messen = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      if (r.bottom < 0) return;
      setScrollAnteil(Math.min(1, Math.max(0, -r.top / Math.max(1, r.height))));
    };
    const anstossen = () => { if (!frame) frame = requestAnimationFrame(messen); };
    window.addEventListener('scroll', anstossen, { passive: true });
    return () => { window.removeEventListener('scroll', anstossen); cancelAnimationFrame(frame); };
  }, [bereit, reduziert]);

  return (
    <section ref={abschnittRef} className={`hero-neu korn ${bereit ? 'ist-bereit' : ''}`} data-ton="dunkel" aria-labelledby="hero-titel">
      <div className="hero-licht" aria-hidden="true" />
      <div className="site-container site-container-wide relative z-[2]">
        <div className="grid min-w-0 items-center gap-x-10 gap-y-12 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-6">
            <h1 id="hero-titel" className="hero-titel">Was passt auf dieses Grundstück?</h1>
            <p className="hero-text">
              PLOTRA rechnet es durch: Baukörper, Wohnungen und möblierte Grundrisse, geprüft nach Sächsischer oder Bayerischer Bauordnung, sonst nach Musterbauordnung. Rechts das Beispiel Leipziger Straße 1 in Dresden.
            </p>
            <div className="hero-knoepfe">
              <a className="hero-knopf hero-knopf--haupt" href={APP_URL}>Kostenlos starten<PfeilRechts className="size-4" /></a>
              <a className="hero-knopf" href="#ablauf">Beispiel durchgehen</a>
            </div>
          </div>

          <figure className="hero-zeichnung min-w-0 lg:col-span-6" style={{ ['--auf' as string]: glatt(oeffnen).toFixed(3) }}>
            <Szene p={p} fassade={fassade} blick={blick} still={still} interaktiv className="hz-gate"
              oeffnen={oeffnen} onHaus={bereit && fertig ? () => umschalten() : undefined}
              label={offen
                ? 'Geöffnetes Haus: Bauteil 1 im 1. Obergeschoss mit vier Wohnungen, Wänden, Türen und Möbeln als aufgeschnittenes Modell. Klicken oder Escape schließt.'
                : 'Beispielstudie Leipziger Straße 1, Dresden: Grundstück mit echter Umgebung und Bäumen, Maßketten und U-förmigem Neubau mit vier bis acht Geschossen in Isometrie; Fenster, Balkone und die Vorsprünge der Fassade. Klicken öffnet das Haus und zeigt den möblierten Grundriss.'} />
            <figcaption className="hero-legende">
              <div className="hero-legende-ort">
                <span>{KENNZAHLEN.lage}</span>
                {bereit && (
                  <span className="hero-legende-knoepfe">
                    <button type="button" className="hero-neu-rechnen" disabled={!fertig} aria-pressed={offen} onClick={() => umschalten()}>
                      {offen ? 'Haus schließen' : 'Grundriss ansehen'}
                    </button>
                    {!still && (
                      <button type="button" className="hero-neu-rechnen" disabled={ablauf < 1 || offen}
                        onClick={() => { setMs(0); setDurchlauf((d) => d + 1); }}>
                        <span aria-hidden="true">↻</span> Neu rechnen
                      </button>
                    )}
                  </span>
                )}
              </div>
              <dl>
                <div><dt>Grundstück</dt><dd><Rollzahl wert={KENNZAHLEN.grundstueck} ab={0.25} p={p} /></dd></div>
                <div><dt>BGF</dt><dd><Rollzahl wert={KENNZAHLEN.bgf} ab={0.72} p={p} /></dd></div>
                <div><dt>Wohnungen</dt><dd><Rollzahl wert={KENNZAHLEN.wohnungen} ab={0.82} p={p} /></dd></div>
              </dl>
            </figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
