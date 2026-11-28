'use client';

import { useEffect, useRef, useState } from 'react';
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
 */

// ab: Anteil des ganzen Ablaufs (Aufbau, Fassade, Öffnen)
const PROTOKOLL: { ab: number; text: string; wert?: string }[] = [
  { ab: 0.18, text: 'Leipziger Straße 1 · 3 Flurstücke', wert: KENNZAHLEN.grundstueck },
  { ab: 0.4, text: '5 Bauformen gerechnet · gewählt: U-Form, GFZ', wert: KENNZAHLEN.gfz },
  { ab: 0.62, text: 'Fassaden aus den Grundrissen' },
  { ab: 0.74, text: `${KENNZAHLEN.wohnungen} Wohnungen mit Grundriss` },
  { ab: 0.9, text: 'Vorgeprüft nach SächsBO', wert: 'Abstandsflächen, Rettungswege' },
];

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
const DAUER = 7600; // Aufbau
const FASSADE = 2600; // Fenster und Balkone
const AUF = 1500, HALTEN = 2600, ZU = 1500; // Haus öffnet sich, Grundriss 1. OG, schließt sich
const GESAMT = TIPPEN + DAUER + FASSADE + AUF + HALTEN + ZU;

export function Hero() {
  const reduziert = useReducedMotion();
  const bereit = useImBrowser();
  const [ms, setMs] = useState(0);
  const [scrollAnteil, setScrollAnteil] = useState(0);
  const [durchlauf, setDurchlauf] = useState(0);
  const abschnittRef = useRef<HTMLElement>(null);

  // Server und reduzierte Bewegung zeigen die fertige Zeichnung; im Browser beginnt sie bei 0.
  const still = !bereit || reduziert;
  const p = still ? 1 : abschnitt(ms, TIPPEN, TIPPEN + DAUER);
  const t1 = TIPPEN + DAUER, t2 = t1 + FASSADE, t3 = t2 + AUF, t4 = t3 + HALTEN;
  const fassade = still ? 1 : abschnitt(ms, t1, t2);
  const oeffnen = still ? 0 : ms < t3 ? abschnitt(ms, t2, t3) : 1 - abschnitt(ms, t4, t4 + ZU);
  const ablauf = still ? 1 : ms / GESAMT;
  // Kamera: beim Aufbau von −14° auf 0°, beim Herausscrollen bis +16°
  const winkel = still ? 0 : (-14 * (1 - kurve(abschnitt(p, 0, 0.9))) + 16 * glatt(scrollAnteil)) * (Math.PI / 180);

  useEffect(() => {
    if (!bereit || reduziert) return;
    const el = abschnittRef.current;
    if (!el) return;
    let frame = 0;
    let start = 0;
    let lief = false;
    const tick = (zeit: number) => {
      if (!start) start = zeit;
      const vergangen = Math.min(GESAMT, zeit - start);
      setMs(vergangen);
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
            <h1 id="hero-titel" className="hero-titel">Sehen, was ein Grundstück kann.</h1>
            <p className="hero-text">
              Von der Adresse zur fertigen Studie mit Grundrissen, vorgeprüft gegen die Landesbauordnung. In Minuten, bevor das Erstgespräch beginnt.
            </p>
            <div className="hero-knoepfe">
              <a className="hero-knopf hero-knopf--haupt" href={APP_URL}>Kostenlos starten<PfeilRechts className="size-4" /></a>
              <a className="hero-knopf" href="#ablauf">So funktioniert es</a>
            </div>
            <ol className="hero-protokoll" aria-label="Beispiel: was PLOTRA rechnet">
              {PROTOKOLL.map((z) => (
                <li key={z.text} className="hz-gate" data-an={ablauf >= z.ab ? '' : undefined}>
                  <span aria-hidden="true">→</span> {z.text}{z.wert && <> <em>{z.wert}</em></>}
                </li>
              ))}
            </ol>
          </div>

          <figure className="hero-zeichnung min-w-0 lg:col-span-6">
            <Szene p={p} fassade={fassade} oeffnen={oeffnen} blick={blickFuer(winkel)} still={still} interaktiv className="hz-gate"
              label="Beispielstudie Leipziger Straße 1, Dresden: Grundstück mit echter Umgebung und Bäumen, Maßketten und U-förmigem Neubau mit vier bis acht Geschossen in Isometrie; danach zeichnen sich Fenster und Balkone, das Haus öffnet sich und zeigt den Grundriss des 1. Obergeschosses" />
            <figcaption className="hero-legende">
              <div className="hero-legende-ort">
                <span>{KENNZAHLEN.lage}</span>
                {!still && (
                  <button type="button" className="hero-neu-rechnen" disabled={ablauf < 1}
                    onClick={() => { setMs(0); setDurchlauf((d) => d + 1); }}>
                    <span aria-hidden="true">↻</span> Neu rechnen
                  </button>
                )}
              </div>
              <dl>
                <div><dt>Grundstück</dt><dd><Rollzahl wert={KENNZAHLEN.grundstueck} ab={0.42} p={p} /></dd></div>
                <div><dt>BGF</dt><dd><Rollzahl wert={KENNZAHLEN.bgf} ab={0.8} p={p} /></dd></div>
                <div><dt>Wohnungen</dt><dd><Rollzahl wert={KENNZAHLEN.wohnungen} ab={0.92} p={p} /></dd></div>
              </dl>
            </figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}
