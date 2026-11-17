import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Einladung } from '@/komponenten/Einladung';
import { Abschnitt, Kopfband, Leiste } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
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
  if (v.stueck === 'sonne') return <SonneSchatten titel={v.titel} satz={v.satz} />;
  return <Abschnitt titel={v.titel} satz={v.satz}>{v.stueck === 'laermregel' ? <Laermregel /> : <Variantenvergleich />}</Abschnitt>;
}

export default async function Loesung({ params }: Props) {
  const { slug } = await params;
  const l = LOESUNGSSEITEN.find((x) => x.slug === slug);
  if (!l) notFound();
  // Nächste Lösung in der Reihenfolge der Liste, nach der letzten wieder die erste
  const i = LOESUNGEN.findIndex((x) => x.href.includes(l.slug));
  const naechste = LOESUNGEN[(i + 1) % LOESUNGEN.length];

  return (
    <>
      <Kopfband titel={l.hauptzeile} satz={l.satz}>
        <Lagen lagen={l.lagen} name={l.titel} />
      </Kopfband>
      <Leiste titel={l.leiste.titel} satz={l.leiste.satz} zeilen={l.leiste.zeilen.map((z, n) => ({ name: <>{z.name}{z.zusatz ? <span>{z.zusatz}</span> : null}</>, werte: z.werte, an: n === 0 && z.name.startsWith('Variante') && l.leiste.zeilen.length > 1 }))} />
      <Vertiefung l={l} />
      <Weiter ziel={{ name: naechste.name.replace(/^Für /, ''), href: naechste.href }} />
      <Einladung titel={l.abschluss} satz="Ein Projekt im Tarif Free: 0 €." />
    </>
  );
}
