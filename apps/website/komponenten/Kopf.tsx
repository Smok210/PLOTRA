'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Ic } from './Ic';
import { ANMELDEN_URL, APP_URL, KONTAKT_URL, LOESUNGEN, PRODUKT, type Eintrag } from '@/inhalt/seiten';

function Logo() {
  return (
    <a className="logo" href="/" aria-label="PLOTRA, zur Startseite">
      <img src="/brand/plotra_symbol.svg" alt="" width={17} height={25} />
      <span>PLOTRA</span>
    </a>
  );
}

export function Kopf() {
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
  useEffect(() => { setOffen(null); setMobil(false); }, [pfad]);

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

  return (
    <header className="kopf">
      <div className="rahmen kopf__zeile">
        <Logo />
        <nav className="nav" aria-label="Hauptnavigation">
          {gruppe('Produkt', 'menue-produkt', PRODUKT)}
          {gruppe('Lösungen', 'menue-loesungen', LOESUNGEN)}
          <a className="nav__punkt" href="/preise/" aria-current={hier('/preise/')}>Preise</a>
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
            <li><a href={KONTAKT_URL} aria-current={hier(KONTAKT_URL)}>Kontakt</a></li>
            <li><a href={ANMELDEN_URL}>Anmelden</a></li>
          </ul>
        </div>
      </nav>
    </header>
  );
}
