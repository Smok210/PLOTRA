import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Einladung } from '@/komponenten/Einladung';
import { Ic } from '@/komponenten/Ic';
import { Marken } from '@/komponenten/Produkt';
import { LOESUNGSSEITEN } from '@/inhalt/loesungen';
import { APP_URL, PRODUKT } from '@/inhalt/seiten';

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

const HILFEN: Record<string, string> = {
  grundstueck: 'Adresse oder Flurstück wählen. Karte, Gelände und Umgebung sind die Grundlage für alles Weitere.',
  baukoerper: 'Generieren oder zeichnen, mit Bauformen, Dach, Geschossen und Parken.',
  grundrisse: 'Geschossplan aus der Wohnungsteilung, Raumzonierung, Wohnungsmix.',
  auswerten: 'Kennzahlen, Abstandsflächen, Brandschutz, Festsetzungen des B-Plans und Sonne. Varianten vergleichen.',
};

export default async function Loesung({ params }: Props) {
  const { slug } = await params;
  const l = LOESUNGSSEITEN.find((x) => x.slug === slug);
  if (!l) notFound();
  const schritt = (z: string) => PRODUKT.find((p) => p.zeichen === z)!;

  return (
    <>
      <section className="seitenkopf">
        <div className="rahmen seitenkopf__raster seitenkopf__raster--bild">
          <div className="seitenkopf__text">
            <h1 className="hauptzeile">{l.titel}</h1>
            <p className="vorspann">{l.satz}</p>
            <div className="knopfreihe"><a className="knopf knopf--haupt" href={APP_URL}>Kostenlos testen</a></div>
          </div>
          <div className="plan"><img src={l.bild} width={686} height={430} alt={l.bildtext} /></div>
        </div>
      </section>

      <section className="abschnitt abschnitt--ruhig">
        <div className="rahmen">
          <div className="kopfblock">
            <h2 className="titel">{l.lagenTitel}</h2>
            <p className="vorspann">{l.lagenSatz}</p>
          </div>
          <div className="zellen zellen--3">
            {l.lagen.map((lage) => (
              <div className="lage" key={lage.titel}>
                <h3 className="untertitel">{lage.titel}</h3>
                <p className="klein">{lage.text}</p>
                <div className="lage__hilfe">
                  <p className="beschriftung">Schritte</p>
                  <p className="lage__schritte">
                    {lage.schritte.map((z) => <a href={schritt(z).href} key={z}><Ic n={z} />{schritt(z).name}</a>)}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="abschnitt">
        <div className="rahmen">
          <div className="kopfblock"><h2 className="titel">Welche Schritte und Ausgaben dabei helfen</h2></div>
          <div className="hilfen">
            <ol className="hilfsliste">
              {PRODUKT.slice(0, 4).map((p) => (
                <li key={p.href}><Ic n={p.zeichen!} /><a href={p.href}>{p.name}</a><p>{HILFEN[p.zeichen!]}</p></li>
              ))}
            </ol>
            <div className="ausgaben">
              <div className="karte">
                <h3 className="untertitel">Präsentationsblätter</h3>
                <p className="klein">A3 und A4 als PDF, fertig für das Gespräch.</p>
                <Marken liste={['PDF', 'PNG']} />
              </div>
              <div className="karte">
                <h3 className="untertitel">Exporte für CAD und Tabelle</h3>
                <p className="klein">Geometrie für das eigene CAD, Kennzahlen für die Tabellenkalkulation.</p>
                <Marken liste={['DXF', '3DM', 'OBJ', 'SVG', 'XLSX', 'CSV']} />
              </div>
              <p className="hinweis"><b>In Arbeit</b>Möblierung, Bemaßung, Wohnfläche nach WoFlV, Tageslicht je Wohnung und Fassade aus dem Grundriss.</p>
            </div>
          </div>
        </div>
      </section>

      <Einladung titel={<>{l.abschluss[0]}<span className="betont">{l.abschluss[1]}</span>{l.abschluss[2]}</>} satz="Kostenlos, im Browser, ohne Installation." />
    </>
  );
}
