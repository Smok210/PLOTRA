'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ANMELDEN_URL, APP_URL } from '@/inhalt/seiten';
import { Mark, Menue, Schliessen } from './neu/Marke';

/*
 * Kopf der Neugestaltung (25.11.2026, Lovable-Entwurf): eine Zeile, Zeichen links, wenige Einträge in der Mitte,
 * rechts Anmelden und „Kostenlos testen“. Auf der Startseite liegt er zunächst frei über dem Himmel und wird
 * beim Scrollen hell hinterlegt; auf allen anderen Seiten ist er von Anfang an hinterlegt.
 */
type Punkt = { name: string; href: string; hrefLang?: string };
const DE: Punkt[] = [
  { name: 'Ablauf', href: '/#ablauf' },
  { name: 'Grundrisse', href: '/#grundrisse' },
  { name: 'Standort', href: '/#standort' },
  { name: 'Preise', href: '/preise/' },
  { name: 'Blog', href: '/de/blog/' },
];
const DE_MOBIL: Punkt[] = [
  { name: 'Grundstück', href: '/produkt/grundstueck/' },
  { name: 'Baukörper', href: '/produkt/baukoerper/' },
  { name: 'Grundrisse', href: '/produkt/grundrisse/' },
  { name: 'Auswerten', href: '/produkt/auswerten/' },
  { name: 'Export', href: '/produkt/export/' },
  { name: 'Preise', href: '/preise/' },
  { name: 'Blog', href: '/de/blog/' },
  { name: 'Kontakt', href: '/unternehmen/kontakt/' },
];
const EN: Punkt[] = [
  { name: 'Workflow', href: '/en/#ablauf' },
  { name: 'Floor plans', href: '/en/#grundrisse' },
  { name: 'Location', href: '/en/#standort' },
  { name: 'Pricing', href: '/en/pricing/' },
  { name: 'Blog', href: '/en/blog/' },
];
const EN_MOBIL: Punkt[] = [
  { name: 'Plot', href: '/en/product/plot/' },
  { name: 'Massing', href: '/en/product/massing/' },
  { name: 'Floor plans', href: '/en/product/floor-plans/' },
  { name: 'Review', href: '/en/product/review/' },
  { name: 'Export', href: '/en/product/export/' },
  { name: 'Pricing', href: '/en/pricing/' },
  { name: 'Blog', href: '/en/blog/' },
  { name: 'Contact', href: '/en/contact/' },
];

export function Kopf({ lang = 'de' }: { lang?: 'de' | 'en' }) {
  const en = lang === 'en';
  const pfad = usePathname() ?? '/';
  const [hinterlegt, setHinterlegt] = useState(false);
  // Liegt unter dem Kopf ein dunkler Abschnitt (data-ton="dunkel"), wird der Kopf dunkel. Alle Seiten beginnen mit einem dunklen Band.
  const [ueberDunkel, setUeberDunkel] = useState(true);
  const [offen, setOffen] = useState(false);
  const [letzterPfad, setLetzterPfad] = useState(pfad);
  if (letzterPfad !== pfad) { setLetzterPfad(pfad); setOffen(false); }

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
    if (!offen) return;
    const taste = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setOffen(false); };
    document.addEventListener('keydown', taste);
    return () => document.removeEventListener('keydown', taste);
  }, [offen]);

  const punkte = en ? EN : DE;
  const aktiv = (href: string) => (href.includes('/#') ? undefined : pfad.startsWith(href) && href !== '/' && href !== '/en/' ? ('page' as const) : undefined);
  const solid = hinterlegt || offen;
  const dunkel = ueberDunkel && !offen;

  return (
    <header className={`kopf-neu fixed inset-x-0 top-0 z-50 text-ink transition-colors duration-300 ${solid && !dunkel ? 'border-b border-hairline bg-paper/95 backdrop-blur-sm' : ''} ${solid && dunkel ? 'border-b border-white/10 bg-graphit/90 backdrop-blur-sm' : ''} ${dunkel ? 'kopf-neu--dunkel' : ''}`}>
      <div className="site-container site-container-wide grid h-14 grid-cols-[1fr_auto] items-center md:grid-cols-[1fr_auto_1fr]">
        <a href={en ? '/en/' : '/'} aria-label={en ? 'PLOTRA, English home' : 'PLOTRA, zur Startseite'} className="flex items-center gap-2.5 justify-self-start">
          <Mark className="size-6" />
          <span className="text-[15px] font-medium tracking-[0.08em]">PLOTRA</span>
        </a>
        <nav aria-label={en ? 'Main navigation' : 'Hauptnavigation'} className="hidden items-center gap-8 md:flex">
          {punkte.map((p) => (
            <a key={p.href} href={p.href} hrefLang={p.hrefLang} aria-current={aktiv(p.href)}
              className="text-[13px] opacity-70 transition-opacity hover:opacity-100 aria-[current=page]:opacity-100">
              {p.name}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-5 justify-self-end">
          <a href={ANMELDEN_URL} className="hidden text-[13px] opacity-70 hover:opacity-100 sm:inline">{en ? 'Sign in' : 'Anmelden'}</a>
          <a href={APP_URL} className="knopf-neu knopf-neu--haupt h-8 px-3.5 text-[13px]">{en ? 'Try for free' : 'Kostenlos testen'}</a>
          <button type="button" className="-mr-2 grid size-9 place-items-center md:hidden" aria-label={offen ? (en ? 'Close menu' : 'Menü schließen') : (en ? 'Open menu' : 'Menü öffnen')}
            aria-expanded={offen} aria-controls="kopf-mobil" onClick={() => setOffen(!offen)}>
            {offen ? <Schliessen className="size-5" /> : <Menue className="size-5" />}
          </button>
        </div>
      </div>
      {offen && (
        <nav id="kopf-mobil" aria-label={en ? 'Mobile navigation' : 'Mobile Navigation'} className="site-container border-t border-hairline bg-paper pb-6 text-ink md:hidden">
          {[...(en ? EN_MOBIL : DE_MOBIL), { name: en ? 'Sign in' : 'Anmelden', href: ANMELDEN_URL }].map((p) => (
            <a key={p.href + p.name} href={p.href} onClick={() => setOffen(false)} className="block border-b border-hairline py-4 text-[17px]">{p.name}</a>
          ))}
        </nav>
      )}
    </header>
  );
}
