import { sprachkarte, type Sprache } from '@/inhalt/blog';
import { RECHT, type Eintrag } from '@/inhalt/seiten';
import { Sprachwahl } from './Sprachwahl';

/* Fußzeile ohne Menüspalten (17.11.2026): nur Rechtliches, Sprachwahl (Blog und Glossar gibt es auch englisch) und das große Wortzeichen. */
const EN_RECHT: Eintrag[] = [
  { name: 'Legal notice (Impressum)', href: '/impressum/' },
  { name: 'Privacy (Datenschutz)', href: '/datenschutz/' },
];

export function Fuss({ lang = 'de' }: { lang?: Sprache }) {
  const en = lang === 'en';
  const karte = sprachkarte(lang);
  return (
    <footer className="fuss">
      <div className="rahmen">
        <div className="fuss__unten">
          <Sprachwahl lang={lang} karte={karte} label={en ? 'Language' : 'Sprache'} />
          <ul className="fuss__recht">{(en ? EN_RECHT : RECHT).map((e) => <li key={e.href}><a href={e.href} hrefLang={en ? 'de' : undefined}>{e.name}</a></li>)}</ul>
        </div>
        <div className="fuss__wort" aria-hidden="true">PLOTRA</div>
      </div>
    </footer>
  );
}
