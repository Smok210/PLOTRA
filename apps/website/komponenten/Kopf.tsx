'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ANMELDEN_URL, APP_URL } from '@/inhalt/seiten';

/*
 * Kopf der Website (Neugestaltung 17.11.2026, „klassisch SaaS, starkes UI“):
 * dunkelgrüne Leiste wie die App. Die vier Schritte stehen als Reiterleiste in der Mitte, genau wie oben in der App;
 * daneben Export, Preise, Blog. Keine Aufklappmenüs mit Unterzeilen.
 */
const SCHRITTE = [
  { name: 'Grundstück', href: '/produkt/grundstueck/' },
  { name: 'Baukörper', href: '/produkt/baukoerper/' },
  { name: 'Grundrisse', href: '/produkt/grundrisse/' },
  { name: 'Auswerten', href: '/produkt/auswerten/' },
];
const WEITERE = [
  { name: 'Export', href: '/produkt/export/' },
  { name: 'Preise', href: '/preise/' },
  { name: 'Blog', href: '/de/blog/' },
];
const EN_NAV = [
  { name: 'Blog', href: '/en/blog/' },
  { name: 'Glossary', href: '/en/glossary/' },
  { name: 'Product (German)', href: '/', hrefLang: 'de' },
];

function Logo({ en }: { en?: boolean }) {
  return (
    <a className="hk-logo" href={en ? '/en/blog/' : '/'} aria-label={en ? 'PLOTRA, English home' : 'PLOTRA, zur Startseite'}>
      <img src="/brand/plotra_logo_weiss.svg" alt="" width={102} height={22} />
    </a>
  );
}

export function Kopf({ lang = 'de' }: { lang?: 'de' | 'en' }) {
  const pfad = usePathname();
  const [offen, setOffen] = useState(false);
  const hier = (href: string) => (pfad === href || pfad + '/' === href || (href === '/de/blog/' && pfad.startsWith('/de/')) ? ('page' as const) : undefined);

  // Menü schließt beim Seitenwechsel (abgeleiteter Zustand statt Effekt) und mit Escape
  const [letzterPfad, setLetzterPfad] = useState(pfad);
  if (letzterPfad !== pfad) { setLetzterPfad(pfad); setOffen(false); }
  useEffect(() => {
    if (!offen) return;
    const taste = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setOffen(false); };
    document.addEventListener('keydown', taste);
    document.documentElement.classList.add('hk-gesperrt');
    return () => { document.removeEventListener('keydown', taste); document.documentElement.classList.remove('hk-gesperrt'); };
  }, [offen]);

  const en = lang === 'en';
  const knopf = (
    <button className="hk-menueknopf" type="button" aria-expanded={offen} aria-controls="hk-menue" aria-label={en ? (offen ? 'Close menu' : 'Open menu') : (offen ? 'Menü schließen' : 'Menü öffnen')} onClick={() => setOffen(!offen)}>
      <span></span><span></span>
    </button>
  );

  return (
    <header className={offen ? 'hk hk--offen' : 'hk'}>
      <div className="hk-zeile">
        <Logo en={en} />
        {en ? (
          <nav className="hk-nav" aria-label="Main navigation">
            <div className="hk-weitere">{EN_NAV.map((e) => <a key={e.href} href={e.href} hrefLang={e.hrefLang} aria-current={e.href !== '/' && pfad.startsWith(e.href) ? 'page' : undefined}>{e.name}</a>)}</div>
          </nav>
        ) : (
          <nav className="hk-nav" aria-label="Hauptnavigation">
            <div className="hk-reiter">
              {SCHRITTE.map((s) => <a key={s.href} href={s.href} aria-current={hier(s.href)}>{s.name}</a>)}
            </div>
            <div className="hk-weitere">{WEITERE.map((e) => <a key={e.href} href={e.href} aria-current={hier(e.href)}>{e.name}</a>)}</div>
          </nav>
        )}
        <div className="hk-rechts">
          <a className="hk-anmelden" href={ANMELDEN_URL}>{en ? 'Sign in' : 'Anmelden'}</a>
          <a className="hk-testen" href={APP_URL}>{en ? 'Try for free' : 'Kostenlos testen'}</a>
          {knopf}
        </div>
      </div>

      {/* Menü für schmale Fenster: die Schritte groß und nummeriert, darunter die übrigen Seiten */}
      <nav className="hk-menue" id="hk-menue" aria-label={en ? 'Menu' : 'Menü'} hidden={!offen}>
        {en ? (
          <ul className="hk-menue__liste">{EN_NAV.map((e) => <li key={e.href}><a href={e.href} hrefLang={e.hrefLang}>{e.name}</a></li>)}</ul>
        ) : (
          <>
            <ol className="hk-menue__schritte">
              {SCHRITTE.map((s, i) => <li key={s.href}><a href={s.href} aria-current={hier(s.href)}><span>{i + 1}</span>{s.name}</a></li>)}
            </ol>
            <ul className="hk-menue__liste">
              {WEITERE.map((e) => <li key={e.href}><a href={e.href} aria-current={hier(e.href)}>{e.name}</a></li>)}
              <li><a href="/de/glossar/">Glossar</a></li>
              <li><a href="/unternehmen/kontakt/">Kontakt</a></li>
            </ul>
          </>
        )}
        <a className="hk-menue__anmelden" href={ANMELDEN_URL}>{en ? 'Sign in' : 'Anmelden'}</a>
      </nav>
    </header>
  );
}
