'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion, useScroll } from 'motion/react';
import { ANMELDEN_URL, APP_URL } from '@/inhalt/seiten';
import { Mark } from './neu/Marke';
import { scrollSperre } from './neu/Bewegung';
import { THEMEN, themaPfad } from '@/inhalt/themen';
import { Farbmodus } from './farbfeld/Farbmodus';

/*
 * Kopf der Marke „Farbfeld“ (12/2026): Zeichen links, rechts „Menü +“, Anmelden und „Kostenlos testen“ als bündige
 * gelbe Fläche in der Ecke. Das Menü (Vorbild stateofaidesign.com/about) ist eine Fläche über die ganze Seite:
 * sie öffnet sich von oben (clip-path), die großen Einträge steigen aus ihrer Zeile, die Trennlinien ziehen sich,
 * aus „+“ wird „×“. Schließen geht schneller als Öffnen. Escape schließt, das Scrollen ist solange gesperrt.
 * Über dunklen Abschnitten (data-ton="dunkel") ist der Kopf hell, beim Scrollen hinterlegt.
 */
type Punkt = { name: string; href: string };
type Gruppe = { titel: string; punkte: Punkt[] };
/* Menü: nur, was nicht schon auf der Startseite steht (Produktseiten, Einsatz, Themen, Weiteres) */
const DE_MENUE: Gruppe[] = [
  { titel: 'Produkt', punkte: [{ name: 'Grundstück', href: '/produkt/grundstueck/' }, { name: 'Baukörper', href: '/produkt/baukoerper/' }, { name: 'Grundrisse', href: '/produkt/grundrisse/' }, { name: 'Auswerten', href: '/produkt/auswerten/' }, { name: 'Export', href: '/produkt/export/' }] },
  { titel: 'Einsatz', punkte: [{ name: 'Architekturbüros', href: '/loesungen/architekturbueros/' }, { name: 'Projektentwicklung', href: '/loesungen/projektentwicklung/' }, { name: 'Stadtplanung und Kommunen', href: '/loesungen/stadtplanung-kommunen/' }] },
  { titel: 'Werkzeuge', punkte: THEMEN.map((t) => ({ name: t.keyword, href: themaPfad(t.slug) })) },
  { titel: 'PLOTRA', punkte: [{ name: 'Preise', href: '/preise/' }, { name: 'Blog', href: '/de/blog/' }, { name: 'Glossar', href: '/de/glossar/' }, { name: 'Kontakt', href: '/unternehmen/kontakt/' }, { name: 'Anmelden', href: ANMELDEN_URL }] },
];
const EN_MENUE: Gruppe[] = [
  { titel: 'Product', punkte: [{ name: 'Plot', href: '/en/product/plot/' }, { name: 'Massing', href: '/en/product/massing/' }, { name: 'Floor plans', href: '/en/product/floor-plans/' }, { name: 'Review', href: '/en/product/review/' }, { name: 'Export', href: '/en/product/export/' }] },
  { titel: 'Use cases', punkte: [{ name: 'Architects', href: '/en/solutions/architects/' }, { name: 'Developers', href: '/en/solutions/developers/' }, { name: 'Municipalities', href: '/en/solutions/municipalities/' }] },
  { titel: 'PLOTRA', punkte: [{ name: 'Pricing', href: '/en/pricing/' }, { name: 'Blog', href: '/en/blog/' }, { name: 'Glossary', href: '/en/glossary/' }, { name: 'Contact', href: '/en/contact/' }, { name: 'Sign in', href: ANMELDEN_URL }] },
];

const AUF = [0.77, 0, 0.175, 1] as const;
const AUS = [0.23, 1, 0.32, 1] as const;

export function Kopf({ lang = 'de' }: { lang?: 'de' | 'en' }) {
  const en = lang === 'en';
  const pfad = usePathname() ?? '/';
  const [hinterlegt, setHinterlegt] = useState(false);
  // Liegt unter dem Kopf ein dunkler Abschnitt (data-ton="dunkel"), wird der Kopf hell. Alle Seiten beginnen mit einem dunklen Band.
  const [ueberDunkel, setUeberDunkel] = useState(true);
  const [offen, setOffen] = useState(false);
  const [letzterPfad, setLetzterPfad] = useState(pfad);
  if (letzterPfad !== pfad) { setLetzterPfad(pfad); setOffen(false); }
  const knopf = useRef<HTMLButtonElement>(null);
  const { scrollYProgress } = useScroll();

  useEffect(() => {
    const pruefen = () => {
      const unter = [...document.querySelectorAll<HTMLElement>('[data-ton="dunkel"]')].some((el) => {
        const r = el.getBoundingClientRect();
        return r.top <= 28 && r.bottom > 28;
      });
      setUeberDunkel(unter);
      setHinterlegt(window.scrollY > 8);
    };
    pruefen();
    window.addEventListener('scroll', pruefen, { passive: true });
    return () => window.removeEventListener('scroll', pruefen);
  }, [pfad]);

  useEffect(() => {
    scrollSperre(offen);
    if (!offen) return;
    const taste = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { setOffen(false); knopf.current?.focus(); } };
    document.addEventListener('keydown', taste);
    return () => { document.removeEventListener('keydown', taste); scrollSperre(false); };
  }, [offen]);

  const dunkel = ueberDunkel && !offen;
  const menue = en ? EN_MENUE : DE_MENUE;

  return (
    <>
      <header className={`kf ${hinterlegt && !offen ? 'kf--hinterlegt' : ''} ${dunkel ? 'kf--dunkel' : ''} ${offen ? 'kf--offen' : ''}`}>
        <a href={en ? '/en/' : '/'} aria-label={en ? 'PLOTRA, English home' : 'PLOTRA, zur Startseite'} className="kf-marke">
          <Mark />
          <b>PLOTRA</b>
        </a>
        <button ref={knopf} type="button" className="kf-menue" aria-expanded={offen} aria-controls="kf-menue" onClick={() => setOffen(!offen)}>
          <span className="kf-menue-wort">
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span key={offen ? 'zu' : 'auf'} initial={{ y: '100%' }} animate={{ y: '0%' }} exit={{ y: '-100%' }} transition={{ duration: 0.32, ease: AUS }}>
                {offen ? (en ? 'Close' : 'Schließen') : (en ? 'Menu' : 'Menü')}
              </motion.span>
            </AnimatePresence>
          </span>
          <motion.svg viewBox="0 0 14 14" className="kf-menue-plus" animate={{ rotate: offen ? 45 : 0 }} transition={{ type: 'spring', duration: 0.4, bounce: 0 }} aria-hidden="true">
            <path d="M7 1v12M1 7h12" />
          </motion.svg>
        </button>
        <a href={ANMELDEN_URL} className="kf-anmelden">{en ? 'Sign in' : 'Anmelden'}</a>
        <a href={APP_URL} className="kf-start">{en ? 'Try for free' : 'Kostenlos testen'}</a>
        {/* wie weit man auf der Seite ist: eine feine Linie an der Unterkante des Kopfs */}
        <motion.i className="kf-fortschritt" aria-hidden="true" style={{ scaleX: scrollYProgress }} />
      </header>

      <AnimatePresence>
        {offen && (
          <motion.div id="kf-menue" key="menue" className="kf-flaeche ff-korn" role="dialog" aria-modal="true" aria-label={en ? 'Menu' : 'Menü'}
            initial={{ clipPath: 'inset(0% 0% 100% 0%)' }} animate={{ clipPath: 'inset(0% 0% 0% 0%)', transition: { duration: 0.45, ease: AUF } }}
            exit={{ clipPath: 'inset(0% 0% 100% 0%)', transition: { duration: 0.3, ease: AUF } }}>
            <motion.nav className="kf-flaeche-innen" aria-label={en ? 'Main navigation' : 'Hauptnavigation'}
              initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: 0.3, delay: 0.15 } }} exit={{ opacity: 0, transition: { duration: 0.12 } }}>
              {menue.map((g) => (
                <div key={g.titel} className="kf-gruppe">
                  <p>{g.titel}</p>
                  <ul>{g.punkte.map((p) => <li key={p.href + p.name}><a href={p.href} onClick={() => setOffen(false)}>{p.name}</a></li>)}</ul>
                </div>
              ))}
              <div className="kf-unten"><Farbmodus lang={lang} /></div>
            </motion.nav>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
