'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Ic } from './Ic';
import { ANMELDEN_URL, APP_URL, KONTAKT_URL, LOESUNGEN, PRODUKT, type Eintrag } from '@/inhalt/seiten';

/* Englische Seiten (nur Blog und Glossar) haben eine schlanke Navigation; die Produktseiten gibt es nur auf Deutsch. */
const EN_NAV = [
  { name: 'Blog', href: '/en/blog/' },
  { name: 'Glossary', href: '/en/glossary/' },
  { name: 'Product (German)', href: '/', hrefLang: 'de' },
];

function Logo({ en }: { en?: boolean }) {
  return (
    <a className="logo" href={en ? '/en/blog/' : '/'} aria-label={en ? 'PLOTRA, English home' : 'PLOTRA, zur Startseite'}>
      {/* Wortbildmarke D „Grenzpunkte“ (Stufe Mittel) mit dem Schriftzug als Umriss; der Linkname steht im aria-label */}
      <img src="/brand/plotra_logo.svg" alt="" width={111} height={24} />
    </a>
  );
}

export function Kopf({ lang = 'de' }: { lang?: 'de' | 'en' }) {
  const pfad = usePathname();
  const [offen, setOffen] = useState<string | null>(null);
  const [mobil, setMobil] = useState(false);
  const hier = (href: string) => (pfad === href || pfad + '/' === href ? ('page' as const) : undefined);

  useEffect(() => {
    const zu = (ev: MouseEvent) => { if (!(ev.target as Element).closest('.nav__gruppe')) setOffen(null); };
    const taste = (ev: KeyboardEvent) => { if (ev.key === 'Escape') setOffen(null); };
    document.addEventListener('click', zu);
    document.addEventListener('keydown', taste);
    return () => { document.removeEventListener('click', zu); document.removeEventListener('keydown', taste); };
  }, []);
  // Menüs schließen, sobald sich die Seite ändert (abgeleiteter Zustand statt Effekt)
  const [letzterPfad, setLetzterPfad] = useState(pfad);
  if (letzterPfad !== pfad) { setLetzterPfad(pfad); setOffen(null); setMobil(false); }

  const gruppe = (name: string, id: string, liste: Eintrag[]) => (
    <div className="nav__gruppe">
      <button className="nav__punkt" type="button" aria-expanded={offen === id} aria-controls={id} onClick={() => setOffen(offen === id ? null : id)}>
        {name}<Ic n="chevron" k="ic--klein" />
      </button>
      <div className={offen === id ? 'menue offen' : 'menue'} id={id}>
        {liste.map((e) => (
          <a className="menue__eintrag" href={e.href} aria-current={hier(e.href)} key={e.href}>
            <Ic n={e.zeichen!} />
            <span><span className="menue__name">{e.name}</span><span className="menue__zeile">{e.zeile}</span></span>
          </a>
        ))}
      </div>
    </div>
  );
  const mobilGruppe = (name: string, liste: Eintrag[]) => (
    <>
      <p className="beschriftung mobilmenue__titel">{name}</p>
      <ul>{liste.map((e) => <li key={e.href}><a href={e.href} aria-current={hier(e.href)}><Ic n={e.zeichen!} />{e.name}</a></li>)}</ul>
    </>
  );

  if (lang === 'en') {
    const aktiv = (href: string) => (pfad.startsWith(href) ? ('page' as const) : undefined);
    return (
      <header className="kopf">
        <div className="rahmen kopf__zeile">
          <Logo en />
          <nav className="nav" aria-label="Main navigation">
            {EN_NAV.map((e) => <a className="nav__punkt" key={e.href} href={e.href} hrefLang={e.hrefLang} aria-current={e.href !== '/' ? aktiv(e.href) : undefined}>{e.name}</a>)}
          </nav>
          <div className="kopf__rechts">
            <a className="textlink kopf__anmelden" href={ANMELDEN_URL}>Sign in</a>
            <a className="knopf knopf--haupt knopf--klein" href={APP_URL}>Try for free</a>
            <button className="menueknopf" type="button" aria-expanded={mobil} aria-controls="mobilmenue" aria-label={mobil ? 'Close menu' : 'Open menu'} onClick={() => setMobil(!mobil)}>
              <Ic n={mobil ? 'zu' : 'menue'} />
            </button>
          </div>
        </div>
        <nav className={mobil ? 'mobilmenue offen' : 'mobilmenue'} id="mobilmenue" aria-label="Menu">
          <div className="rahmen mobilmenue__innen">
            <ul>{EN_NAV.map((e) => <li key={e.href}><a href={e.href} hrefLang={e.hrefLang}>{e.name}</a></li>)}</ul>
            <ul className="mobilmenue__trenner"><li><a href={ANMELDEN_URL}>Sign in</a></li></ul>
          </div>
        </nav>
      </header>
    );
  }

  return (
    <header className="kopf">
      <div className="rahmen kopf__zeile">
        <Logo />
        <nav className="nav" aria-label="Hauptnavigation">
          {gruppe('Produkt', 'menue-produkt', PRODUKT)}
          {gruppe('Lösungen', 'menue-loesungen', LOESUNGEN)}
          <a className="nav__punkt" href="/preise/" aria-current={hier('/preise/')}>Preise</a>
          <a className="nav__punkt" href="/de/blog/" aria-current={pfad.startsWith('/de/') ? 'page' : undefined}>Blog</a>
          <a className="nav__punkt" href={KONTAKT_URL} aria-current={hier(KONTAKT_URL)}>Kontakt</a>
        </nav>
        <div className="kopf__rechts">
          <a className="textlink kopf__anmelden" href={ANMELDEN_URL}>Anmelden</a>
          {/* Auf der Startseite ist „Grundstück laden“ der Hauptknopf, deshalb tritt dieser dort zurück. */}
          <a className={pfad === '/' ? 'knopf knopf--zweit knopf--klein' : 'knopf knopf--haupt knopf--klein'} href={APP_URL}>Kostenlos testen</a>
          <button className="menueknopf" type="button" aria-expanded={mobil} aria-controls="mobilmenue" aria-label={mobil ? 'Menü schließen' : 'Menü öffnen'} onClick={() => setMobil(!mobil)}>
            <Ic n={mobil ? 'zu' : 'menue'} />
          </button>
        </div>
      </div>
      <nav className={mobil ? 'mobilmenue offen' : 'mobilmenue'} id="mobilmenue" aria-label="Menü">
        <div className="rahmen mobilmenue__innen">
          {mobilGruppe('Produkt', PRODUKT)}
          {mobilGruppe('Lösungen', LOESUNGEN)}
          <ul className="mobilmenue__trenner">
            <li><a href="/preise/" aria-current={hier('/preise/')}>Preise</a></li>
            <li><a href="/de/blog/">Blog</a></li>
            <li><a href="/de/glossar/">Glossar</a></li>
            <li><a href={KONTAKT_URL} aria-current={hier(KONTAKT_URL)}>Kontakt</a></li>
            <li><a href={ANMELDEN_URL}>Anmelden</a></li>
          </ul>
        </div>
      </nav>
    </header>
  );
}
