import { sprachkarte, type Sprache } from '@/inhalt/blog';
import { LOESUNGSSEITEN } from '@/inhalt/loesungen';
import { ANMELDEN_URL, APP_URL, RECHT, type Eintrag } from '@/inhalt/seiten';
import { Sprachwahl } from './Sprachwahl';
import { Zeichen } from './Zeichen';

/*
 * Fuß (Neugestaltung 18.11.2026, Nutzer: „Footer darf gerne verändert werden“): Er trägt den Abschluss jeder Seite.
 * Oben ein kurzer Satz mit dem Adressfeld (ersetzt das violette Abschlussband), darunter kompakte Linkspalten,
 * unten Logo, Sprachwahl und Rechtliches. Das große Wortzeichen entfällt.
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
  { titel: 'Einsatz', eintraege: LOESUNGSSEITEN.map((l) => ({ name: l.titel.replace(/^Für /, ''), href: `/loesungen/${l.slug}/` })) },
  { titel: 'Wissen', eintraege: [{ name: 'Blog', href: '/de/blog/' }, { name: 'Glossar', href: '/de/glossar/' }] },
  { titel: 'PLOTRA', eintraege: [{ name: 'Preise', href: '/preise/' }, { name: 'Kontakt', href: '/unternehmen/kontakt/' }, { name: 'Anmelden', href: ANMELDEN_URL }] },
];

export function Fuss({ lang = 'de' }: { lang?: Sprache }) {
  const en = lang === 'en';
  const karte = sprachkarte(lang);
  return (
    <footer className="fs">
      {en ? null : (
        <div className="fs-abschluss">
          <Zeichen k="fs-zeichen" />
          <h2 className="fs-titel">Das erste Projekt kostet nichts.</h2>
          <form className="fs-form" action={`${APP_URL}project/new`} method="get">
            <label className="nur-vorlesen" htmlFor="fs-adresse">Adresse oder Flurstück Ihres Grundstücks</label>
            <input id="fs-adresse" name="adresse" type="text" placeholder="Adresse oder Flurstück" autoComplete="street-address" />
            <button type="submit">Grundstück laden</button>
          </form>
        </div>
      )}
      <nav className="fs-spalten" aria-label={en ? 'Site' : 'Seiten'}>
        {(en ? [{ titel: 'PLOTRA', eintraege: [{ name: 'Blog', href: '/en/blog/' }, { name: 'Glossary', href: '/en/glossary/' }, { name: 'Product (German)', href: '/' }] }] : SPALTEN).map((s) => (
          <div key={s.titel}>
            <p className="fs-spalte">{s.titel}</p>
            <ul>{s.eintraege.map((e) => <li key={e.href}><a href={e.href}>{e.name}</a></li>)}</ul>
          </div>
        ))}
      </nav>
      <div className="fs-unten">
        <a className="fs-logo" href="/" aria-label={en ? 'PLOTRA, home' : 'PLOTRA, zur Startseite'}><img src="/brand/plotra_logo_weiss.svg" alt="" width={130} height={28} /></a>
        <Sprachwahl lang={lang} karte={karte} label={en ? 'Language' : 'Sprache'} />
        <ul className="fs-recht">{(en ? EN_RECHT : RECHT).map((e) => <li key={e.href}><a href={e.href} hrefLang={en ? 'de' : undefined}>{e.name}</a></li>)}</ul>
      </div>
    </footer>
  );
}
