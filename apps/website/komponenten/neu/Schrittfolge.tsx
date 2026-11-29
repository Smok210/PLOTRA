'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Titel, bewegungErlaubt, gsap, ScrollTrigger, scrollZu, useIsoLayoutEffect } from './Bewegung';

/*
 * Schrittfolge mit Nahaufnahmen (Vorbilder Synaps, Framer, Linear): links die Schritte, rechts eine Bühne, auf der die Szene des
 * Schritts abläuft. Desktop: der Abschnitt hält an, Scrollen schaltet die Schritte und spult die Szene ab (q = 0 … 1 je Schritt).
 * Telefon: Reiter, die Szene spielt einmal ab, sobald sie sichtbar ist. Reduzierte Bewegung: Endbild.
 * steuerung="klick" (ruhige Startseite, 29.11.2026): kein Anhalten, auch auf dem Desktop Reiter wie auf dem Telefon. Ist der
 * Abschnitt sichtbar, spielt die Szene ab und der nächste Schritt folgt nach einer Pause; ein Klick auf einen Schritt beendet das.
 * Genutzt vom Ablauf (Adresse bis Varianten) und vom Grundriss-Kapitel.
 */

export type Schritt = { name: string; satz: string; beschreibung: string };

/** Telefon: Szene einmal abspielen (0 → 1), sobald Schritt und Bühne sichtbar sind */
function useAbspielen(schritt: number, an: boolean, buehne: React.RefObject<HTMLElement | null>, dauer: number) {
  const [q, setQ] = useState(1);
  useEffect(() => {
    const el = buehne.current;
    if (!an || !el) return;
    let raf = 0, start = 0;
    const lauf = (t: number) => {
      if (!start) start = t;
      const k = Math.min(1, (t - start) / dauer);
      setQ(k);
      if (k < 1) raf = requestAnimationFrame(lauf);
    };
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); start = 0; raf = requestAnimationFrame(lauf); } }, { threshold: 0.5 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [schritt, an, buehne, dauer]);
  return q;
}

type Props = {
  id: string;
  titel: string;
  lead?: ReactNode;
  schritte: Schritt[];
  szene: (i: number, q: number, still: boolean) => ReactNode;
  ton?: 'dunkel' | 'hell';
  /** Scrollweg je Schritt in Bildschirmhöhen */
  weg?: number;
  /** Abspieldauer je Szene auf dem Telefon (ms) */
  dauer?: number;
  fuss?: ReactNode;
  /** Bühne: dunkel mit Korn (Nahaufnahmen) oder hell (Karten der Standortanalyse) */
  grund?: 'dunkel' | 'hell';
  /** Schritte mit gleichem Schlüssel teilen die Bühne und werden nicht übergeblendet */
  buehnenSchluessel?: (i: number) => string;
  /** scroll: Abschnitt hält an, Scrollen schaltet (Desktop). klick: Reiter mit selbständigem Weiterschalten, kein Anhalten */
  steuerung?: 'scroll' | 'klick';
};

/** Pause nach einer fertigen Szene, bevor der nächste Schritt folgt (ms) */
const PAUSE = 1800;

export function Schrittfolge({ id, titel, lead, schritte, szene, ton = 'dunkel', weg = 1.15, dauer = 3800, fuss, grund = 'dunkel', buehnenSchluessel, steuerung = 'scroll' }: Props) {
  const klick = steuerung === 'klick';
  const [schritt, setSchritt] = useState(0);
  const [q, setQ] = useState(1);
  const [gepinnt, setGepinnt] = useState(false);
  const ruhig = useReducedMotion() ?? false;
  const spur = useRef<HTMLElement>(null);
  const buehne = useRef<HTMLDivElement>(null);
  const ansicht = useRef<HTMLDivElement>(null);
  const trigger = useRef<ScrollTrigger | null>(null);
  const qTelefon = useAbspielen(schritt, !gepinnt && !ruhig, ansicht, dauer);
  const n = schritte.length;
  // Klick-Steuerung: weiterschalten, solange der Abschnitt sichtbar ist und niemand selbst gewählt hat
  const [angefasst, setAngefasst] = useState(false);
  const [sichtbar, setSichtbar] = useState(false);
  useEffect(() => {
    const el = spur.current;
    if (!klick || !el) return;
    const io = new IntersectionObserver(([e]) => setSichtbar(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, [klick]);
  useEffect(() => {
    if (!klick || ruhig || angefasst || !sichtbar || qTelefon < 1) return;
    const t = window.setTimeout(() => setSchritt((x) => (x + 1) % n), PAUSE);
    return () => clearTimeout(t);
  }, [klick, ruhig, angefasst, sichtbar, qTelefon, n]);

  useIsoLayoutEffect(() => {
    const el = spur.current;
    const st = buehne.current;
    if (klick || !el || !st || !bewegungErlaubt()) return;
    const mm = gsap.matchMedia();
    mm.add('(min-width: 1024px)', () => {
      setGepinnt(true);
      const stand = (self: ScrollTrigger) => {
        const x = self.progress * n;
        const i = Math.min(n - 1, Math.floor(x));
        setSchritt(i);
        // kurze Ruhe am Ende jedes Schritts: die Szene steht, bevor die nächste kommt
        setQ(Math.round(Math.min(1, (x - i) / 0.85) * 250) / 250); // 250 Stufen je Schritt: genug für flüssige Szenen, weniger Neuzeichnen
      };
      // onRefresh: schon vor dem Anpinnen den Stand zur Scrollposition zeigen
      trigger.current = ScrollTrigger.create({
        trigger: el, start: 'top top', end: () => `+=${window.innerHeight * n * weg}`, pin: st,
        onRefresh: stand, onUpdate: stand,
      });
      return () => { trigger.current?.kill(); trigger.current = null; setGepinnt(false); };
    });
    return () => mm.revert();
  }, [n, weg, klick]);

  const waehle = (i: number) => {
    setAngefasst(true);
    const t = trigger.current;
    if (t) { scrollZu(t.start + ((t.end - t.start) * (i + 0.9)) / n); return; }
    setSchritt(i);
  };

  const s = schritte[schritt];
  const qSzene = ruhig ? 1 : gepinnt ? q : qTelefon;
  return (
    <section ref={spur} id={id} className={`schrittfolge sf--${ton}`} data-ton={ton} aria-labelledby={`${id}-titel`}>
      <div ref={buehne} className="fn-buehne">
        <div className="site-container site-container-wide fn-raster">
          <div className="fn-text">
            <Titel id={`${id}-titel`} text={titel} className="ab-h2" />
            {lead && <div className="sf-lead">{lead}</div>}
            <ol className="fn-schritte" aria-label="Schritte">
              {schritte.map((x, i) => (
                <li key={x.name}>
                  <button type="button" aria-current={i === schritt ? 'step' : undefined} aria-controls={`${id}-ansicht`} onClick={() => waehle(i)}>
                    <span className="fn-nr">{i + 1}</span>
                    <span className="fn-name">{x.name}</span>
                    {(gepinnt || (klick && !ruhig)) && i === schritt && <span className="fn-fortschritt" aria-hidden="true"><i style={{ transform: `scaleX(${gepinnt ? q : qTelefon})` }} /></span>}
                  </button>
                  {i === schritt && <p className="fn-satz">{x.satz}</p>}
                </li>
              ))}
            </ol>
            {fuss}
          </div>
          <div ref={ansicht} className={`fn-ansicht fn-ton-${schritt} ${grund === 'hell' ? 'fn-ansicht--hell' : ''}`} id={`${id}-ansicht`}>
            {grund === 'dunkel' && <div className="nh-licht" aria-hidden="true"><i /><i /></div>}
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div key={buehnenSchluessel ? buehnenSchluessel(schritt) : schritt} className="fn-ebene" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 1.02 }} transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}>
                <div className={`nh-szene nh-${id}-${schritt}`} aria-hidden="true">{szene(schritt, qSzene, ruhig)}</div>
              </motion.div>
            </AnimatePresence>
            <p className="nur-vorlesen" aria-live="polite">Schritt {schritt + 1} von {n}: {s.name}. {s.beschreibung}</p>
          </div>
        </div>
      </div>
    </section>
  );
}
