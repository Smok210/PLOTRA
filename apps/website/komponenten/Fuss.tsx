import { sprachkarte, type Sprache } from '@/inhalt/blog';
import { LOESUNGSSEITEN } from '@/inhalt/loesungen';
import { ANMELDEN_URL, LOESUNGEN_EN, PRODUKT_EN, RECHT, type Eintrag } from '@/inhalt/seiten';
import { Mark } from './neu/Marke';
import { Sprachwahl } from './Sprachwahl';

/*
 * Fuß der Neugestaltung (25.11.2026, Lovable-Entwurf): dunkle Fläche mit feinem Raster, Linkspalten,
 * Ort der Beispielstudie, unten Rechtliches. Seit Konzept 86 (27.11.2026) als Plankopf: Felder wie auf einem Planblatt,
 * keine große Wortmarke mehr. Die Plankopf-Felder (Projekt, Beispiel, Lage, Blatt) sind seit 29.11.2026 weg: reine Dekoration.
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
const EN_SPALTEN: { titel: string; eintraege: Eintrag[] }[] = [
  { titel: 'Product', eintraege: PRODUKT_EN.map((p) => ({ name: p.name, href: p.href })) },
  { titel: 'Use cases', eintraege: LOESUNGEN_EN.map((l) => ({ name: l.name.replace(/^For /, '').replace(/^./, (c) => c.toUpperCase()), href: l.href })) },
  { titel: 'Resources', eintraege: [{ name: 'Blog', href: '/en/blog/' }, { name: 'Glossary', href: '/en/glossary/' }] },
  { titel: 'PLOTRA', eintraege: [{ name: 'Pricing', href: '/en/pricing/' }, { name: 'Contact', href: '/en/contact/' }, { name: 'Sign in', href: ANMELDEN_URL }] },
];

export function Fuss({ lang = 'de' }: { lang?: Sprache }) {
  const en = lang === 'en';
  const karte = sprachkarte(lang);
  return (
    <footer className="fuss-plan" data-ton="dunkel">
      <div className="site-container">
        {/* Links Zeichen und Satz, rechts die Linkspalten */}
        <div className="fp-kopf">
          <div className="fp-marke">
            <Mark className="size-6" />
            <p>{en ? 'From plot to potential.' : 'Vom Grundstück zum Grundriss.'}</p>
          </div>
          <nav className="fp-spalten" aria-label={en ? 'Site' : 'Seiten'}>
            {(en ? EN_SPALTEN : SPALTEN).map((s) => (
              <div key={s.titel}>
                <p className="fp-titel">{s.titel}</p>
                <ul>
                  {s.eintraege.map((e) => <li key={e.href}><a href={e.href}>{e.name}</a></li>)}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="fp-fuss">
          <span>© 2026 PLOTRA</span>
          <ul>
            {(en ? EN_RECHT : RECHT).map((e) => (
              <li key={e.href}><a href={e.href} hrefLang={en ? 'de' : undefined}>{e.name}</a></li>
            ))}
          </ul>
          <Sprachwahl lang={lang} karte={karte} label={en ? 'Language' : 'Sprache'} />
        </div>
      </div>
    </footer>
  );
}
