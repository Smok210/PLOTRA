'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Titel, bewegungErlaubt, gsap, ScrollTrigger, scrollZu, useIsoLayoutEffect } from './Bewegung';
import { Nahaufnahme } from './Nahaufnahmen';

/*
 * „So einfach geht es“: sieben Schritte, je eine stilisierte Nahaufnahme des Werkzeugs (Nahaufnahmen.tsx),
 * nicht die ganze App (Vorbilder Synaps, Snaptrude, Framer, Linear). Desktop: Abschnitt hält an, Scrollen
 * schaltet die Schritte und spult die Szene ab. Telefon: Reiter, die Szene spielt einmal ab, sobald sie sichtbar ist.
 * Reduzierte Bewegung: Endbild sofort.
 */

const SCHRITTE = [
  { name: 'Adresse eingeben', satz: 'Adresse oder Flurstück eintippen. Kataster, Nachbarhäuser und Bäume lädt PLOTRA mit.',
    beschreibung: 'Suchfeld mit „Leipziger Straße 1, Dresden“, darunter die drei Flurstücke mit 3.566 m² auf der Karte.' },
  { name: 'Standort prüfen', satz: 'Planungsrecht, Nutzungen, Erschließung, Grün und Gelände übereinander. Jede Karte aus offenen Daten, mit Quelle.',
    beschreibung: 'Fünf Kartenebenen übereinander: § 34 BauGB, Wohnen 27 % und Gewerbe 21 %, Straßenbahn in 70 m, 23 % Grünanteil, 20,2 m Höhenunterschied.' },
  { name: 'Bauform wählen', satz: 'Höhenbild und Ziel-GFZ einstellen, ein Klick auf „Generieren“. Abstandsflächen sind sofort geprüft.',
    beschreibung: 'Generator mit Höhenbild „Akzent“ und Ziel-GFZ 3,0; der U-förmige Baukörper wächst: 100 Wohnungen, GFZ 2,97, 18 von 18 Abstandsflächen.' },
  { name: 'Grundrisse rechnen', satz: 'Jedes Geschoss wird geteilt und möbliert, geprüft nach Landesbauordnung.',
    beschreibung: 'Grundriss im 1. Obergeschoss zeichnet sich: Wände, Räume, Türen, Möbel, Beschriftung. Rechtsprüfung nach SächsBO bestanden.' },
  { name: 'Fassade ableiten', satz: 'Wand wählen, die Ansicht kommt aus dem Grundriss: Fenster, Balkone und Höhen stimmen.',
    beschreibung: 'Grundfläche mit markierter Südwestwand, daraus klappt die Ansicht Südwest hoch; Linie der Hochhausgrenze bei 22,00 m.' },
  { name: 'KI fragen', satz: 'Der Assistent kennt Ihr Projekt und rechnet nach, statt zu raten.',
    beschreibung: 'Frage nach Stellplätzen und Tiefgarage; Antwort: 46 Stellplätze nach Stellplatzsatzung Dresden, 59 in der Tiefgarage, Reserve 11.' },
  { name: 'Mappe exportieren', satz: 'Potenzial, Flächen, Abstandsflächen, Grundrisse, Ansichten und Dichte als Blätter. PDF, DXF, 3DM, XLSX.',
    beschreibung: 'Sechs Blätter des Grundstücksexposés fächern sich auf, darunter die Leiste „PDF / Drucken“.' },
];

/** Telefon: Szene einmal abspielen (0 → 1), sobald Schritt und Bühne sichtbar sind */
function useAbspielen(schritt: number, an: boolean, buehne: React.RefObject<HTMLElement | null>) {
  const [q, setQ] = useState(1);
  useEffect(() => {
    const el = buehne.current;
    if (!an || !el) return;
    let raf = 0, start = 0;
    const lauf = (t: number) => {
      if (!start) start = t;
      const k = Math.min(1, (t - start) / 3600);
      setQ(k);
      if (k < 1) raf = requestAnimationFrame(lauf);
    };
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); start = 0; raf = requestAnimationFrame(lauf); } }, { threshold: 0.5 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [schritt, an, buehne]);
  return q;
}

export function Funktionen() {
  const [schritt, setSchritt] = useState(0);
  const [q, setQ] = useState(1);
  const [gepinnt, setGepinnt] = useState(false);
  const ruhig = useReducedMotion() ?? false;
  const spur = useRef<HTMLElement>(null);
  const buehne = useRef<HTMLDivElement>(null);
  const ansicht = useRef<HTMLDivElement>(null);
  const trigger = useRef<ScrollTrigger | null>(null);
  const qTelefon = useAbspielen(schritt, !gepinnt && !ruhig, ansicht);

  useIsoLayoutEffect(() => {
    const el = spur.current;
    const st = buehne.current;
    if (!el || !st || !bewegungErlaubt()) return;
    const mm = gsap.matchMedia();
    mm.add('(min-width: 1024px)', () => {
      setGepinnt(true);
      const stand = (self: ScrollTrigger) => {
        const x = self.progress * SCHRITTE.length;
        const i = Math.min(SCHRITTE.length - 1, Math.floor(x));
        setSchritt(i);
        // kurze Ruhe am Ende jedes Schritts: die Szene steht, bevor die nächste kommt
        setQ(Math.round(Math.min(1, (x - i) / 0.85) * 1000) / 1000);
      };
      // onRefresh: schon vor dem Anpinnen den Stand zur Scrollposition zeigen
      trigger.current = ScrollTrigger.create({
        trigger: el, start: 'top top', end: () => `+=${window.innerHeight * SCHRITTE.length * 1.15}`, pin: st,
        onRefresh: stand, onUpdate: stand,
      });
      return () => { trigger.current?.kill(); trigger.current = null; setGepinnt(false); };
    });
    return () => mm.revert();
  }, []);

  const waehle = (i: number) => {
    const t = trigger.current;
    if (t) { scrollZu(t.start + ((t.end - t.start) * (i + 0.9)) / SCHRITTE.length); return; }
    setSchritt(i);
  };

  const s = SCHRITTE[schritt];
  const qSzene = ruhig ? 1 : gepinnt ? q : qTelefon;
  return (
    <section ref={spur} id="ablauf" className="funktionen" data-ton="dunkel" aria-labelledby="fn-titel">
      <div ref={buehne} className="fn-buehne">
        <div className="site-container site-container-wide fn-raster">
          <div className="fn-text">
            <Titel id="fn-titel" text="So einfach geht eine Machbarkeitsstudie." className="ab-h2" />
            <ol className="fn-schritte" aria-label="Schritte">
              {SCHRITTE.map((x, i) => (
                <li key={x.name}>
                  <button type="button" aria-current={i === schritt ? 'step' : undefined} aria-controls="fn-ansicht" onClick={() => waehle(i)}>
                    <span className="fn-nr">{i + 1}</span>
                    <span className="fn-name">{x.name}</span>
                    {gepinnt && i === schritt && <span className="fn-fortschritt" aria-hidden="true"><i style={{ transform: `scaleX(${q})` }} /></span>}
                  </button>
                  {i === schritt && <p className="fn-satz">{x.satz}</p>}
                </li>
              ))}
            </ol>
          </div>
          <div ref={ansicht} className={`fn-ansicht fn-ton-${schritt}`} id="fn-ansicht">
            <div className="nh-licht" aria-hidden="true"><i /><i /></div>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div key={schritt} className="fn-ebene" initial={{ opacity: 0, scale: 0.97, filter: 'blur(6px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
                exit={{ opacity: 0, scale: 1.02, filter: 'blur(6px)' }} transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}>
                <Nahaufnahme i={schritt} q={qSzene} still={ruhig} />
              </motion.div>
            </AnimatePresence>
            <p className="nur-vorlesen" aria-live="polite">Schritt {schritt + 1} von {SCHRITTE.length}: {s.name}. {s.beschreibung}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
