'use client';

import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Einblenden, Titel } from './Bewegung';

/*
 * Ein Modell, viele Ansichten: dieselbe Variante in den Darstellungen der App (Menü „Darstellung“).
 * Bilder: public/img/app-neu/darstellung-*.jpg, aufgenommen am 27.11.2026 (Leipziger Straße 1, Variante 1),
 * oben die Menüleiste der App abgeschnitten. Wechselt von selbst, solange der Abschnitt sichtbar ist;
 * ein Klick hält an. Reduzierte Bewegung: kein Selbstlauf.
 */

const ANSICHTEN = [
  { id: 'karte', name: 'Karte', satz: 'Der Entwurf auf dem ruhigen Lageplan, mit Bestand, Bäumen und Gelände.',
    alt: 'U-förmiger Entwurf auf dem Lageplan zwischen Bestandsgebäuden und Bäumen' },
  { id: 'holz', name: 'Holzmodell', satz: 'Wie das Arbeitsmodell auf dem Tisch: die Umgebung in Holz, der Entwurf weiß.',
    alt: 'Holzmodell der Umgebung mit dem Entwurf in Weiß' },
  { id: 'weiss', name: 'Weißmodell', satz: 'Alles in Weiß, damit nur Volumen und Schatten sprechen.',
    alt: 'Weißes Modell von Entwurf und Umgebung' },
  { id: 'konzept', name: 'Konzept', satz: 'Die Umgebung tritt zurück, der Entwurf zeigt seine Nutzung in Farbe.',
    alt: 'Konzeptmodell: Umgebung zurückgenommen, Entwurf farbig' },
  { id: 'satellit', name: 'Luftbild', satz: 'Der Entwurf im Luftbild, mit Gleisfeld, Straßen und Höfen der Nachbarschaft.',
    alt: 'Entwurf im Luftbild neben dem Gleisfeld' },
] as const;

const TAKT = 3800;
const WISCH = 1.15;
const WISCH_START = 'polygon(0% 0%, 0% 0%, -14% 100%, 0% 100%)';
const WISCH_ENDE = 'polygon(0% 0%, 114% 0%, 100% 100%, 0% 100%)';

export function Darstellungen() {
  const [i, setI] = useState(0);
  const [wechsel, setWechsel] = useState(0);
  const [unten, setUnten] = useState(0);
  const [selbst, setSelbst] = useState(true);
  const [sichtbar, setSichtbar] = useState(false);
  const ruhig = useReducedMotion();
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setSichtbar(e.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!selbst || !sichtbar || ruhig) return;
    const t = window.setTimeout(() => { setI((x) => (x + 1) % ANSICHTEN.length); setWechsel((w) => w + 1); }, TAKT);
    return () => window.clearTimeout(t);
  }, [i, selbst, sichtbar, ruhig]);

  const a = ANSICHTEN[i];
  const waehle = (k: number) => { setSelbst(false); if (k !== i) { setI(k); setWechsel((w) => w + 1); } };
  const tasten = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const k = (i + d + ANSICHTEN.length) % ANSICHTEN.length;
    waehle(k);
    (e.currentTarget.querySelectorAll('button')[k] as HTMLButtonElement | undefined)?.focus();
  };

  return (
    <section ref={ref} id="darstellungen" className="darstellungen" aria-labelledby="ds-titel">
      <div className="site-container site-container-wide">
        <div className="ds-kopf">
          <Titel id="ds-titel" text="Ein Modell. So viele Ansichten, wie das Gespräch braucht." className="ab-h2" />
          <Einblenden className="ds-lead">
            <p>Karte für das Amt, Holzmodell für den Bauherrn, Luftbild für die Bank. Ein Klick wechselt die Darstellung, das Modell bleibt dasselbe.</p>
          </Einblenden>
        </div>
        <div className="ds-reiter" role="tablist" aria-label="Darstellung" onKeyDown={tasten}>
          {ANSICHTEN.map((x, k) => (
            <button key={x.id} type="button" role="tab" id={`ds-tab-${x.id}`} aria-selected={k === i} aria-controls="ds-flaeche"
              tabIndex={k === i ? 0 : -1} onClick={() => waehle(k)}>
              {x.name}
              {k === i && <motion.span layoutId="ds-strich" className="ds-strich" transition={{ type: 'spring', stiffness: 420, damping: 38 }} />}
            </button>
          ))}
        </div>
        <div className="ds-buehne" id="ds-flaeche" role="tabpanel" aria-labelledby={`ds-tab-${a.id}`}>
          {/* Wechsel als schräger Wisch von links nach rechts, mit einer Lichtkante: das neue Bild legt sich über das alte */}
          {/* darunter steht die vorige Ansicht, bis der Wisch fertig ist */}
          {unten !== i && <img src={`/img/app-neu/darstellung-${ANSICHTEN[unten].id}.jpg`} alt="" aria-hidden="true" width={1600} height={824} />}
          <motion.img key={a.id} src={`/img/app-neu/darstellung-${a.id}.jpg`} alt={a.alt} width={1600} height={824}
            initial={unten === i ? false : ruhig ? { opacity: 0 } : { clipPath: WISCH_START }}
            animate={ruhig ? { opacity: 1 } : { clipPath: WISCH_ENDE }}
            transition={{ duration: ruhig ? 0.2 : WISCH, ease: [0.65, 0, 0.35, 1] }}
            onAnimationComplete={() => setUnten(i)} />
          {!ruhig && wechsel > 0 && (
            <motion.span key={`kante-${wechsel}`} className="ds-kante" aria-hidden="true"
              initial={{ left: '-7%', opacity: 1 }} animate={{ left: '107%', opacity: [1, 1, 0] }}
              transition={{ duration: WISCH, ease: [0.65, 0, 0.35, 1] }} />
          )}
          {selbst && !ruhig && sichtbar && (
            <span key={`uhr-${i}`} className="ds-uhr" aria-hidden="true"><i style={{ animationDuration: `${TAKT}ms` }} /></span>
          )}
        </div>
        <p className="ds-satz" aria-live="polite">{a.satz}</p>
      </div>
    </section>
  );
}
