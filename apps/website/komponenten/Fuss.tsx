import { CLUSTER, CLUSTER_IDS, PFAD, artikel, sprachkarte, type Sprache } from '@/inhalt/blog';
import { KONTAKT_URL, LOESUNGEN, PRODUKT, RECHT, RESSOURCEN, UNTERNEHMEN, type Eintrag } from '@/inhalt/seiten';
import { Sprachwahl } from './Sprachwahl';

function Spalte({ titel, liste, hrefLang }: { titel: string; liste: Eintrag[]; hrefLang?: string }) {
  return (
    <div>
      <p className="beschriftung fuss__titel">{titel}</p>
      <ul>{liste.map((e) => <li key={e.href}><a href={e.href} hrefLang={hrefLang}>{e.name}</a></li>)}</ul>
    </div>
  );
}

const EN_RECHT: Eintrag[] = [
  { name: 'Legal notice (Impressum)', href: '/impressum/' },
  { name: 'Privacy (Datenschutz)', href: '/datenschutz/' },
  { name: 'Terms (AGB)', href: '/agb/' },
];

export function Fuss({ lang = 'de' }: { lang?: Sprache }) {
  const en = lang === 'en';
  const karte = sprachkarte(lang);
  const themen: Eintrag[] = CLUSTER_IDS.filter((c) => artikel(lang, c).length).map((c) => ({ name: CLUSTER[c][lang].name, href: PFAD.thema(lang, c) }));
  return (
    <footer className="fuss">
      <div className="rahmen">
        <div className="fuss__spalten">
          <div className="fuss__marke">
            <a className="logo" href={en ? '/en/blog/' : '/'} aria-label={en ? 'PLOTRA, English home' : 'PLOTRA, zur Startseite'}>
              <img src="/brand/plotra_symbol.svg" alt="" width={17} height={25} /><span>PLOTRA</span>
            </a>
            <p className="klein">{en ? 'From plot to potential.' : 'Sehen, was ein Grundstück kann.'}</p>
          </div>
          {en ? (
            <>
              <Spalte titel="Resources" liste={[{ name: 'Blog', href: PFAD.blog('en') }, { name: 'Glossary', href: PFAD.glossar('en') }, { name: 'RSS feed', href: PFAD.feed('en') }]} />
              {themen.length ? <Spalte titel="Topics" liste={themen} /> : null}
              <Spalte titel="Product (German)" hrefLang="de" liste={[...PRODUKT.map((e) => ({ name: e.name, href: e.href })), { name: 'Preise', href: '/preise/' }]} />
              <Spalte titel="Company" hrefLang="de" liste={[{ name: 'Contact and demo', href: KONTAKT_URL }]} />
            </>
          ) : (
            <>
              <Spalte titel="Produkt" liste={[...PRODUKT, { name: 'Preise', href: '/preise/' }]} />
              <Spalte titel="Lösungen" liste={LOESUNGEN} />
              <Spalte titel="Ressourcen" liste={RESSOURCEN} />
              <Spalte titel="Unternehmen" liste={UNTERNEHMEN} />
            </>
          )}
        </div>
        <div className="fuss__unten">
          <Sprachwahl lang={lang} karte={karte} label={en ? 'Language' : 'Sprache'} />
          <p className="klein fuss__notiz">{en ? 'Illustrations are schematic, values are examples.' : 'Darstellungen schematisch, Werte sind Beispiele.'}</p>
          <ul className="fuss__recht">{(en ? EN_RECHT : RECHT).map((e) => <li key={e.href}><a href={e.href} hrefLang={en ? 'de' : undefined}>{e.name}</a></li>)}</ul>
        </div>
      </div>
    </footer>
  );
}
