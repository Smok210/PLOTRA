import { sprachkarte, type Sprache } from '@/inhalt/blog';
import { LOESUNGSSEITEN } from '@/inhalt/loesungen';
import { ANMELDEN_URL, LOESUNGEN_EN, PRODUKT_EN, RECHT, type Eintrag } from '@/inhalt/seiten';
import { Mark } from './neu/Marke';
import { Sprachwahl } from './Sprachwahl';
import { Farbmodus } from './farbfeld/Farbmodus';
import { THEMEN, themaPfad } from '@/inhalt/themen';

/*
 * Fuß der Marke „Farbfeld“ (12/2026, Variante A): ruhiges Band in Salbei-Frost mit feinem Korn, ohne Aufforderung.
 * Zeichen und Satz links, drei Linkgruppen rechts, darunter Rechtliches und Sprache, ganz unten die Wortmarke groß
 * und hell auf hell, am unteren Rand angeschnitten (Vorbild Fuß von AI in Design). Der Einstieg steht auf der Startseite darüber.
 */
const EN_RECHT: Eintrag[] = [
  { name: 'Legal notice (Impressum)', href: '/impressum/' },
  { name: 'Privacy (Datenschutz)', href: '/datenschutz/' },
];

const SPALTEN: { titel: string; eintraege: Eintrag[] }[] = [
  { titel: 'Produkt', eintraege: [
    { name: 'Grundstück', href: '/produkt/grundstueck/' },
    { name: 'Baukörper', href: '/produkt/baukoerper/' },
    { name: 'Grundrisse', href: '/produkt/grundrisse/' },
    { name: 'Auswerten', href: '/produkt/auswerten/' },
    { name: 'Export', href: '/produkt/export/' },
  ] },
  { titel: 'Werkzeuge', eintraege: THEMEN.map((t) => ({ name: t.keyword, href: themaPfad(t.slug) })) },
  { titel: 'Einsatz', eintraege: LOESUNGSSEITEN.map((l) => ({ name: l.titel.replace(/^Für /, ''), href: `/loesungen/${l.slug}/` })) },
  { titel: 'PLOTRA', eintraege: [{ name: 'Preise', href: '/preise/' }, { name: 'Blog', href: '/de/blog/' }, { name: 'Glossar', href: '/de/glossar/' }, { name: 'Kontakt', href: '/unternehmen/kontakt/' }, { name: 'Anmelden', href: ANMELDEN_URL }] },
];
const EN_SPALTEN: { titel: string; eintraege: Eintrag[] }[] = [
  { titel: 'Product', eintraege: PRODUKT_EN.map((p) => ({ name: p.name, href: p.href })) },
  { titel: 'Use cases', eintraege: LOESUNGEN_EN.map((l) => ({ name: l.name.replace(/^For /, '').replace(/^./, (c) => c.toUpperCase()), href: l.href })) },
  { titel: 'PLOTRA', eintraege: [{ name: 'Pricing', href: '/en/pricing/' }, { name: 'Blog', href: '/en/blog/' }, { name: 'Glossary', href: '/en/glossary/' }, { name: 'Contact', href: '/en/contact/' }, { name: 'Sign in', href: ANMELDEN_URL }] },
];

export function Fuss({ lang = 'de' }: { lang?: Sprache }) {
  const en = lang === 'en';
  const karte = sprachkarte(lang);
  return (
    <footer className="ffu">
      <div className="ffu-innen">
        <div className="ffu-marke">
          <a href={en ? '/en/' : '/'} aria-label={en ? 'PLOTRA, home' : 'PLOTRA, zur Startseite'}><Mark /><b>PLOTRA</b></a>
          <p>{en ? 'From plot to potential.' : 'Vom Grundstück zum Grundriss.'}</p>
        </div>
        <nav className="ffu-spalten" aria-label={en ? 'Site' : 'Seiten'}>
          {(en ? EN_SPALTEN : SPALTEN).map((s) => (
            <div key={s.titel}>
              <p>{s.titel}</p>
              <ul>{s.eintraege.map((e) => <li key={e.href + e.name}><a href={e.href}>{e.name}</a></li>)}</ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="ffu-recht">
        <span>© 2026 PLOTRA</span>
        {(en ? EN_RECHT : RECHT).map((e) => <a key={e.href} href={e.href} hrefLang={en ? 'de' : undefined}>{e.name}</a>)}
        <Farbmodus lang={lang} className="ffu-modus" />
        <Sprachwahl lang={lang} karte={karte} label={en ? 'Language' : 'Sprache'} />
      </div>
      <p className="ffu-wortmarke" aria-hidden="true">PLOTRA</p>
    </footer>
  );
}
