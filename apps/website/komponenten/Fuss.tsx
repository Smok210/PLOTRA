import { sprachkarte, type Sprache } from '@/inhalt/blog';
import { LOESUNGSSEITEN } from '@/inhalt/loesungen';
import { ANMELDEN_URL, RECHT, type Eintrag } from '@/inhalt/seiten';
import { Wortmarke } from './neu/Marke';
import { Sprachwahl } from './Sprachwahl';

/*
 * Fuß der Neugestaltung (25.11.2026, Lovable-Entwurf): dunkle Fläche mit feinem Raster, Linkspalten,
 * Ort der Beispielstudie, unten Rechtliches und die große Wortmarke über die volle Breite.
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
    <footer className="fuss-neu dusk pb-10 pt-16">
      <div className="site-container">
        <div className="flex flex-wrap items-start justify-between gap-10">
          <nav className="grid grid-cols-2 gap-x-12 gap-y-8 sm:grid-cols-4" aria-label={en ? 'Site' : 'Seiten'}>
            {(en ? EN_SPALTEN : SPALTEN).map((s) => (
              <div key={s.titel}>
                <p className="t-legend text-fog">{s.titel}</p>
                <ul className="mt-4 space-y-2.5">
                  {s.eintraege.map((e) => (
                    <li key={e.href}><a href={e.href} className="text-[14px] text-white hover:text-frost-soft">{e.name}</a></li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
          <span className="t-legend text-fog">Leipziger Straße 1 · Dresden</span>
        </div>
        <div className="mt-24 flex flex-wrap items-center justify-between gap-4 border-t border-white/15 py-5">
          <span className="t-legend text-fog">© PLOTRA</span>
          <div className="flex flex-wrap items-center gap-6">
            <ul className="flex gap-5">
              {(en ? EN_RECHT : RECHT).map((e) => (
                <li key={e.href}><a href={e.href} hrefLang={en ? 'de' : undefined} className="t-legend text-fog hover:text-white">{e.name}</a></li>
              ))}
            </ul>
            <Sprachwahl lang={lang} karte={karte} label={en ? 'Language' : 'Sprache'} />
          </div>
        </div>
      </div>
      <div className="px-6 pt-4 lg:px-16">
        <Wortmarke className="block w-full text-white" />
      </div>
    </footer>
  );
}
