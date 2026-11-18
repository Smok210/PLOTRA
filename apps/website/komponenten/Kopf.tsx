'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ANMELDEN_URL, APP_URL } from '@/inhalt/seiten';

/*
 * Kopf (Nutzerentscheidung 18.11.2026): schwebende, abgerundete Leiste mit Abstand zum Rand.
 * Wenige Einträge: Produkt (öffnet ein Panel mit den fünf Schritten und einer kleinen App-Vorschau), Preise, Blog.
 * Beim Scrollen wird die Leiste schmaler. Auf schmalen Fenstern öffnet ein Knopf dasselbe Panel als Vollfläche.
 */
type Schritt = { name: string; href: string; bild: string; zeile: string };
const PRODUKT: Schritt[] = [
  { name: 'Grundstück', href: '/produkt/grundstueck/', bild: '/img/ui/grundstueck-800.jpg', zeile: 'Adresse, Flurstücke, 3D-Umgebung, 13 Karten am Ort' },
  { name: 'Baukörper', href: '/produkt/baukoerper/', bild: '/img/ui/baukoerper-800.jpg', zeile: 'Generator mit Ziel-GFZ, Bauformen, Varianten' },
  { name: 'Grundrisse', href: '/produkt/grundrisse/', bild: '/img/ui/grundrisse-800.jpg', zeile: 'Wohnungen mit Wänden, Türen und Möbeln' },
  { name: 'Auswerten', href: '/produkt/auswerten/', bild: '/img/ui/auswerten-800.jpg', zeile: 'Kennzahlen, Abstandsflächen, Sonne' },
  { name: 'Export', href: '/produkt/export/', bild: '/img/ui/blaetter-800.jpg', zeile: 'Vier Blätter je Variante, DXF, 3DM, XLSX' },
];
const EN_NAV = [
  { name: 'Blog', href: '/en/blog/' },
  { name: 'Glossary', href: '/en/glossary/' },
  { name: 'Product (German)', href: '/', hrefLang: 'de' },
];

export function Kopf({ lang = 'de' }: { lang?: 'de' | 'en' }) {
  const en = lang === 'en';
  const pfad = usePathname();
  const [offen, setOffen] = useState(false);
  const [vorschau, setVorschau] = useState(0);
  const [schmal, setSchmal] = useState(false);
  const kopf = useRef<HTMLElement>(null);

  const [letzterPfad, setLetzterPfad] = useState(pfad);
  if (letzterPfad !== pfad) { setLetzterPfad(pfad); setOffen(false); }

  useEffect(() => {
    const pruefen = () => setSchmal(window.scrollY > 24);
    pruefen();
    window.addEventListener('scroll', pruefen, { passive: true });
    return () => window.removeEventListener('scroll', pruefen);
  }, []);
  useEffect(() => {
    if (!offen) return;
    const taste = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setOffen(false); };
    const klick = (ev: MouseEvent) => { if (kopf.current && !kopf.current.contains(ev.target as Node)) setOffen(false); };
    document.addEventListener('keydown', taste);
    document.addEventListener('click', klick);
    return () => { document.removeEventListener('keydown', taste); document.removeEventListener('click', klick); };
  }, [offen]);

  const imProdukt = pfad.startsWith('/produkt/');
  const aktiv = (href: string) => (pfad === href || pfad + '/' === href ? ('page' as const) : undefined);
  const s = PRODUKT[vorschau];

  return (
    <header ref={kopf} className={`hk${schmal ? ' hk--schmal' : ''}${offen ? ' hk--offen' : ''}`}>
      <div className="hk-leiste">
        <a className="hk-logo" href={en ? '/en/blog/' : '/'} aria-label={en ? 'PLOTRA, English home' : 'PLOTRA, zur Startseite'}>
          <img src="/brand/plotra_logo_weiss.svg" alt="" width={116} height={25} />
        </a>
        <nav className="hk-nav" aria-label={en ? 'Main navigation' : 'Hauptnavigation'}>
          {en ? EN_NAV.map((e) => (
            <a key={e.href} href={e.href} hrefLang={e.hrefLang} aria-current={e.href !== '/' && pfad.startsWith(e.href) ? 'page' : undefined}>{e.name}</a>
          )) : (
            <>
              <button type="button" className="hk-produkt" aria-expanded={offen} aria-controls="hk-panel" data-hier={imProdukt ? '' : undefined} onClick={() => setOffen(!offen)}>
                Produkt
                <svg viewBox="0 0 10 6" width="10" height="6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
              </button>
              <a href="/preise/" aria-current={aktiv('/preise/')}>Preise</a>
              <a href="/de/blog/" aria-current={pfad.startsWith('/de/') ? 'page' : undefined}>Blog</a>
            </>
          )}
        </nav>
        <div className="hk-rechts">
          <a className="hk-anmelden" href={ANMELDEN_URL}>{en ? 'Sign in' : 'Anmelden'}</a>
          <a className="hk-testen" href={APP_URL}>{en ? 'Try for free' : 'Kostenlos testen'}</a>
          {en ? null : (
            <button className="hk-menueknopf" type="button" aria-expanded={offen} aria-controls="hk-panel" aria-label={offen ? 'Menü schließen' : 'Menü öffnen'} onClick={() => setOffen(!offen)}>
              <span></span><span></span>
            </button>
          )}
        </div>
      </div>

      {en ? null : (
        <div className="hk-panel" id="hk-panel" hidden={!offen}>
          <ul className="hk-panel__liste">
            {PRODUKT.map((p, i) => (
              <li key={p.href}>
                <a href={p.href} aria-current={aktiv(p.href)} onMouseEnter={() => setVorschau(i)} onFocus={() => setVorschau(i)} data-gezeigt={i === vorschau ? '' : undefined}>
                  <span className="hk-panel__name">{p.name}</span>
                  <span className="hk-panel__zeile">{p.zeile}</span>
                </a>
              </li>
            ))}
          </ul>
          <div className="hk-panel__vorschau" aria-hidden="true">
            {PRODUKT.map((p, i) => <img key={p.href} src={p.bild} alt="" loading="lazy" data-da={i === vorschau ? '' : undefined} />)}
            <span className="hk-panel__marke">{s.name}</span>
          </div>
          <ul className="hk-panel__mobil">
            <li><a href="/preise/">Preise</a></li>
            <li><a href="/de/blog/">Blog</a></li>
            <li><a href="/unternehmen/kontakt/">Kontakt</a></li>
            <li><a href={ANMELDEN_URL}>Anmelden</a></li>
          </ul>
        </div>
      )}
    </header>
  );
}
