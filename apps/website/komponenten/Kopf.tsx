'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { NavigationMenu } from '@base-ui/react/navigation-menu';
import { Dialog } from '@base-ui/react/dialog';
import { ANMELDEN_URL, REGISTRIEREN_URL } from '@/inhalt/seiten';
import { Mark } from './neu/Marke';
import { scrollSperre } from './neu/Bewegung';
import { THEMEN, themaPfad } from '@/inhalt/themen';
import { Farbmodus } from './farbfeld/Farbmodus';
import { DAUER_S, KURVE_AUS } from './bewegung.gen';

/*
 * Kopf der Marke „Farbfeld“ (12/2026): Zeichen links, daneben die Leiste mit Aufklappfeldern (Muster nach amplemarket.com:
 * ein Feld unter der Leiste, das beim Wechsel zwischen den Reitern mitwandert und seine Größe anpasst, der Inhalt gleitet in
 * Richtung des Wechsels), rechts Anmelden (hell) und Registrieren (Graphit); kein zweites „Kostenlos …“ neben dem Adressfeld im Hero (02.12.).
 * Unter 1000 px statt der Leiste „Menü +“. Das Menü (Vorbild stateofaidesign.com/about) ist eine Fläche über die ganze Seite:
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

/* Leiste (ab 1000 px): Reiter mit Aufklappfeld, Einträge mit kurzer Zeile */
type Eintrag = { name: string; href: string; satz?: string };
type LeistenReiter = { titel: string; href?: string; eintraege?: Eintrag[]; spalten?: 1 | 2 };
const DE_LEISTE: LeistenReiter[] = [
  { titel: 'Produkt', spalten: 2, eintraege: [
    { name: 'Grundstück', href: '/produkt/grundstueck/', satz: 'Kataster, B-Plan, Umweltkarten' },
    { name: 'Baukörper', href: '/produkt/baukoerper/', satz: 'Generator und Varianten' },
    { name: 'Grundrisse', href: '/produkt/grundrisse/', satz: 'Möbliert, im Plan änderbar' },
    { name: 'Auswerten', href: '/produkt/auswerten/', satz: 'Kennzahlen, Sonne, Bilder' },
    { name: 'Export', href: '/produkt/export/', satz: 'PDF, DXF, IFC, XLSX und mehr' },
  ] },
  { titel: 'Einsatz', eintraege: [
    { name: 'Architekturbüros', href: '/loesungen/architekturbueros/', satz: 'Studie zum Erstgespräch' },
    { name: 'Projektentwicklung', href: '/loesungen/projektentwicklung/', satz: 'Vor dem Ankauf prüfen' },
    { name: 'Stadtplanung und Kommunen', href: '/loesungen/stadtplanung-kommunen/', satz: 'Baulücken und B-Pläne' },
  ] },
  { titel: 'Werkzeuge', spalten: 2, eintraege: THEMEN.map((t) => ({ name: t.keyword, href: themaPfad(t.slug) })) },
  { titel: 'Preise', href: '/preise/' },
  { titel: 'Blog', href: '/de/blog/' },
];
const EN_LEISTE: LeistenReiter[] = [
  { titel: 'Product', spalten: 2, eintraege: [
    { name: 'Plot', href: '/en/product/plot/', satz: 'Cadastre, zoning plan, environment' },
    { name: 'Massing', href: '/en/product/massing/', satz: 'Generator and scenarios' },
    { name: 'Floor plans', href: '/en/product/floor-plans/', satz: 'Furnished, editable in the plan' },
    { name: 'Review', href: '/en/product/review/', satz: 'Statistics, sun, images' },
    { name: 'Export', href: '/en/product/export/', satz: 'PDF, DXF, IFC, XLSX and more' },
  ] },
  { titel: 'Use cases', eintraege: [
    { name: 'Architects', href: '/en/solutions/architects/', satz: 'A study for the first meeting' },
    { name: 'Developers', href: '/en/solutions/developers/', satz: 'Check before you buy' },
    { name: 'Municipalities', href: '/en/solutions/municipalities/', satz: 'Vacant plots and zoning plans' },
  ] },
  { titel: 'Pricing', href: '/en/pricing/' },
  { titel: 'Blog', href: '/en/blog/' },
];

/* Leiste auf base-ui (Navigation Menu): Öffnen beim Überfahren, Schließen mit Verzögerung, Pfeiltasten, Escape und Fokus
 * übernimmt die Bibliothek. Das Feld wandert zwischen den Reitern mit und passt seine Größe an (--popup-width/-height),
 * der Inhalt gleitet in Richtung des Wechsels (data-activation-direction); Gestaltung in farbfeld.css, Runde 30. */
function Leiste({ reiter, en }: { reiter: LeistenReiter[]; en: boolean }) {
  return (
    <NavigationMenu.Root className="kf-leiste" aria-label={en ? 'Main navigation' : 'Hauptnavigation'} delay={60} closeDelay={140}>
      <NavigationMenu.List className="kf-leiste-liste">
        {reiter.map((x) => (
          <NavigationMenu.Item key={x.titel} value={x.titel}>
            {x.eintraege ? (
              <>
                <NavigationMenu.Trigger className="kf-reiter">
                  {x.titel}
                  <NavigationMenu.Icon className="kf-reiter-pfeil">
                    <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5l3 3 3-3" /></svg>
                  </NavigationMenu.Icon>
                </NavigationMenu.Trigger>
                <NavigationMenu.Content className="kf-inhalt">
                  <ul className={`kf-panel-liste ${x.spalten === 2 ? 'kf-panel-liste--zwei' : ''}`}>
                    {x.eintraege.map((e) => (
                      <li key={e.href}><NavigationMenu.Link href={e.href}><b>{e.name}</b>{e.satz && <span>{e.satz}</span>}</NavigationMenu.Link></li>
                    ))}
                  </ul>
                </NavigationMenu.Content>
              </>
            ) : (
              <NavigationMenu.Link className="kf-reiter" href={x.href}>{x.titel}</NavigationMenu.Link>
            )}
          </NavigationMenu.Item>
        ))}
      </NavigationMenu.List>
      <NavigationMenu.Portal>
        <NavigationMenu.Positioner className="kf-positioner" side="bottom" align="start" sideOffset={8} collisionPadding={16} collisionAvoidance={{ side: 'none' }}>
          <NavigationMenu.Popup className="kf-panel">
            <NavigationMenu.Viewport className="kf-viewport" />
          </NavigationMenu.Popup>
        </NavigationMenu.Positioner>
      </NavigationMenu.Portal>
    </NavigationMenu.Root>
  );
}


export function Kopf({ lang = 'de' }: { lang?: 'de' | 'en' }) {
  const en = lang === 'en';
  const pfad = usePathname() ?? '/';
  const [hinterlegt, setHinterlegt] = useState(false);
  // beim Scrollen verdichtet sich die Leiste (Muster amplemarket.com): schmaler, eigener Grund, nur das Zeichen
  const [klein, setKlein] = useState(false);
  // Liegt unter dem Kopf ein dunkler Abschnitt (data-ton="dunkel"), wird der Kopf hell. Die Unterseiten beginnen mit einem dunklen
  // Band, die Startseite (de, en) hell: schon der erste Stand vom Server muss stimmen, sonst steht weiße Schrift auf hellem Grund.
  const [ueberDunkel, setUeberDunkel] = useState(() => !/^\/(en\/?)?$/.test(pfad));
  const [offen, setOffen] = useState(false);
  const [letzterPfad, setLetzterPfad] = useState(pfad);
  if (letzterPfad !== pfad) { setLetzterPfad(pfad); setOffen(false); }
  const ruhig = useReducedMotion() ?? false;

  // Scrollen: nur scrollY lesen (kein Layout); React verwirft gleiche Zustände
  useEffect(() => {
    const pruefen = () => { setHinterlegt(window.scrollY > 8); setKlein(window.scrollY > 40); };
    pruefen();
    window.addEventListener('scroll', pruefen, { passive: true });
    return () => window.removeEventListener('scroll', pruefen);
  }, [pfad]);

  // Dunkle Bänder unter der Kopfmitte (y = 28 px) per IntersectionObserver statt getBoundingClientRect bei jedem Scrollen (02.12.2026):
  // beobachtet wird ein 1 px hoher Streifen des Fensters; neu aufgebaut bei Seitenwechsel und Größenänderung.
  useEffect(() => {
    const baender = [...document.querySelectorAll<HTMLElement>('[data-ton="dunkel"]')];
    if (!baender.length) { setUeberDunkel(false); return; }
    const darunter = new Set<Element>();
    let io: IntersectionObserver | null = null;
    const aufbauen = () => {
      io?.disconnect();
      darunter.clear();
      io = new IntersectionObserver((eintraege) => {
        for (const e of eintraege) { if (e.isIntersecting) darunter.add(e.target); else darunter.delete(e.target); }
        setUeberDunkel(darunter.size > 0);
      }, { rootMargin: `-28px 0px -${Math.max(0, window.innerHeight - 29)}px 0px`, threshold: 0 });
      baender.forEach((b) => io!.observe(b));
    };
    aufbauen();
    window.addEventListener('resize', aufbauen);
    return () => { window.removeEventListener('resize', aufbauen); io?.disconnect(); };
  }, [pfad]);

  // Escape, Fokusfalle und Rückgabe des Fokus an den Schalter übernimmt base-ui (Dialog); das Scrollen sperrt scrollSperre, weil sie Lenis kennt
  useEffect(() => {
    scrollSperre(offen);
    return () => scrollSperre(false);
  }, [offen]);

  const dunkel = ueberDunkel && !offen;
  const menue = en ? EN_MENUE : DE_MENUE;

  return (
    <Dialog.Root open={offen} onOpenChange={setOffen} modal="trap-focus">
      <header className={`kf ${hinterlegt && !offen ? 'kf--hinterlegt' : ''} ${dunkel && !klein ? 'kf--dunkel' : ''} ${offen ? 'kf--offen' : ''} ${klein && !offen ? 'kf--klein' : ''}`}>
        <div className="kf-innen">
        <a href={en ? '/en/' : '/'} aria-label={en ? 'PLOTRA, English home' : 'PLOTRA, zur Startseite'} className="kf-marke">
          <Mark />
          <b className="kf-wort">PLOTRA</b>
        </a>
        <Leiste reiter={en ? EN_LEISTE : DE_LEISTE} en={en} />
        <Dialog.Trigger className="kf-menue">
          <span className="kf-menue-wort">
            <AnimatePresence initial={false} mode="popLayout">
              {/* reduzierte Bewegung: nur Deckkraft, kein Weg (02.12.2026) */}
              <motion.span key={offen ? 'zu' : 'auf'} initial={ruhig ? { opacity: 0 } : { y: '100%' }} animate={ruhig ? { opacity: 1 } : { y: '0%' }} exit={ruhig ? { opacity: 0 } : { y: '-100%' }} transition={{ duration: ruhig ? DAUER_S.bedien : 0.32, ease: KURVE_AUS }}>
                {offen ? (en ? 'Close' : 'Schließen') : (en ? 'Menu' : 'Menü')}
              </motion.span>
            </AnimatePresence>
          </span>
          <motion.svg viewBox="0 0 14 14" className="kf-menue-plus" animate={{ rotate: offen ? 45 : 0 }} transition={ruhig ? { duration: 0 } : { type: 'spring', duration: 0.4, bounce: 0 }} aria-hidden="true">
            <path d="M7 1v12M1 7h12" />
          </motion.svg>
        </Dialog.Trigger>
        <a href={ANMELDEN_URL} className="kf-anmelden">{en ? 'Sign in' : 'Anmelden'}</a>
        <a href={REGISTRIEREN_URL} className="kf-start">{en ? 'Sign up' : 'Registrieren'}</a>
        </div>
      </header>

      {/* Menü (unter 1000 px): Fläche über die ganze Seite, öffnet sich von oben (clip-path), Übergänge in farbfeld.css, Runde 31 */}
      <Dialog.Portal>
        <Dialog.Popup className="kf-flaeche ff-korn" aria-label={en ? 'Menu' : 'Menü'}>
          <nav className="kf-flaeche-innen" aria-label={en ? 'Main navigation' : 'Hauptnavigation'}>
            {menue.map((g) => (
              <div key={g.titel} className="kf-gruppe">
                <p>{g.titel}</p>
                <ul>{g.punkte.map((p) => <li key={p.href + p.name}><a href={p.href} onClick={() => setOffen(false)}>{p.name}</a></li>)}</ul>
              </div>
            ))}
            <div className="kf-unten">
              <Dialog.Close className="kf-schliessen">{en ? 'Close menu' : 'Menü schließen'}</Dialog.Close>
              <Farbmodus lang={lang} />
            </div>
          </nav>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
