import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Einladung } from '@/komponenten/Einladung';
import { LOESUNGSSEITEN } from '@/inhalt/loesungen';
import { APP_URL } from '@/inhalt/seiten';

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

export default async function Loesung({ params }: Props) {
  const { slug } = await params;
  const l = LOESUNGSSEITEN.find((x) => x.slug === slug);
  if (!l) notFound();

  return (
    <>
      <section className="seitenkopf">
        <div className="rahmen seitenkopf__raster seitenkopf__raster--bild">
          <div className="seitenkopf__text">
            <h1 className="hauptzeile">{l.titel}</h1>
            <p className="vorspann">{l.satz}</p>
            <div className="knopfreihe"><a className="knopf knopf--haupt" href={APP_URL}>Kostenlos testen</a></div>
          </div>
          <img className="aufnahme aufnahme--szene" src={l.bild} width={1600} height={750} alt={l.bildtext} />
        </div>
      </section>

      <section className="teile teile--dicht">
        <div className="rahmen">
          <div className="lagen">
            {l.lagen.map((lage) => (
              <div className="karte lage" key={lage.titel}>
                <h2 className="untertitel">{lage.titel}</h2>
                <p>{lage.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <Einladung titel={l.abschluss} satz="Ein Projekt im Tarif Free: 0 €." />
    </>
  );
}
