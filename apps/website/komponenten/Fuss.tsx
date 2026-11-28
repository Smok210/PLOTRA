import { sprachkarte, type Sprache } from '@/inhalt/blog';
import { LOESUNGSSEITEN } from '@/inhalt/loesungen';
import { ANMELDEN_URL, RECHT, type Eintrag } from '@/inhalt/seiten';
import { KENNZAHLEN } from '@/inhalt/beispiel';
import { Mark } from './neu/Marke';
import { Sprachwahl } from './Sprachwahl';

/*
 * Fuß der Neugestaltung (25.11.2026, Lovable-Entwurf): dunkle Fläche mit feinem Raster, Linkspalten,
 * Ort der Beispielstudie, unten Rechtliches. Seit Konzept 86 (27.11.2026) als Plankopf: Felder wie auf einem Planblatt,
 * keine große Wortmarke mehr.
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
const EN_SPALTEN = [{ titel: 'PLOTRA', eintraege: [{ name: 'Blog', href: '/en/blog/' }, { name: 'Glossary', href: '/en/glossary/' }, { name: 'Product (German)', href: '/' }] }];

export function Fuss({ lang = 'de' }: { lang?: Sprache }) {
  const en = lang === 'en';
  const karte = sprachkarte(lang);
  return (
    <footer className="fuss-plan" data-ton="dunkel">
      <div className="site-container">
        {/* Plankopf: Felder wie auf einem Planblatt, links Zeichen und Satz, rechts die Linkspalten */}
        <div className="fp-kopf">
          <div className="fp-marke">
            <Mark className="size-6" />
            <p>{en ? 'See what a site can hold.' : 'Was passt auf dieses Grundstück?'}</p>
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
        <dl className="fp-felder">
          <div><dt>{en ? 'Project' : 'Projekt'}</dt><dd>PLOTRA</dd></div>
          <div><dt>{en ? 'Example' : 'Beispiel'}</dt><dd>Leipziger Straße 1, Dresden</dd></div>
          <div><dt>{en ? 'Position' : 'Lage'}</dt><dd>{KENNZAHLEN.lage}</dd></div>
          <div><dt>{en ? 'Sheet' : 'Blatt'}</dt><dd>01 / 01</dd></div>
        </dl>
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
