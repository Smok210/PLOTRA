import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Einladung } from '@/komponenten/Einladung';
import { Ic } from '@/komponenten/Ic';
import { Abschnitt, Kopfband } from '@/komponenten/Produkt';
import { Lagen } from '@/komponenten/seiten/Lagen';
import { Laermregel, SonneSchatten, Variantenvergleich } from '@/komponenten/seiten/Stuecke';
import { LOESUNGSSEITEN, type Loesung } from '@/inhalt/loesungen';
import { LOESUNGEN } from '@/inhalt/seiten';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export function generateStaticParams() {
  return LOESUNGSSEITEN.map((l) => ({ slug: l.slug }));
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const l = LOESUNGSSEITEN.find((x) => x.slug === slug);
  return l ? { title: l.titel, description: l.beschreibung } : {};
}

function Vertiefung({ l }: { l: Loesung }) {
  const v = l.vertiefung;
  const stueck = v.stueck === 'laermregel' ? <Laermregel /> : v.stueck === 'vergleich' ? <Variantenvergleich /> : <SonneSchatten />;
  return <Abschnitt titel={v.titel} satz={v.satz}>{stueck}</Abschnitt>;
}

export default async function Loesung({ params }: Props) {
  const { slug } = await params;
  const l = LOESUNGSSEITEN.find((x) => x.slug === slug);
  if (!l) notFound();
  const andere = LOESUNGEN.filter((x) => !x.href.includes(l.slug));

  return (
    <>
      <Kopfband titel={l.hauptzeile} satz={l.satz}>
        <Lagen lagen={l.lagen} name={l.titel} />
      </Kopfband>
      <Vertiefung l={l} />
      <nav className="s-wt" aria-label="Weitere Lösungen">
        <div className="s-wt-innen">
          <div className="s-wt-reiter">
            {LOESUNGEN.map((x) => <a key={x.href} href={x.href} aria-current={x.href.includes(l.slug) ? 'page' : undefined}>{x.name.replace(/^Für /, '')}</a>)}
          </div>
          <a className="s-wt-weiter" href={andere[0].href}>{andere[0].name}<Ic n="pfeil" /></a>
        </div>
      </nav>
      <Einladung titel={l.abschluss} satz="Ein Projekt im Tarif Free: 0 €." />
    </>
  );
}
