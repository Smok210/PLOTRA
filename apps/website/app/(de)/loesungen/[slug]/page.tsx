import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Karten, Kopfband } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';
import { Ergebnis, SchrittLinks } from '@/komponenten/seiten/Ergebnis';
import { Abschluss } from '@/komponenten/neu/Kapitel';
import { LOESUNGSSEITEN } from '@/inhalt/loesungen';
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

/* Lösungsseiten im Stil der Startseite (29.11.2026): die drei Situationen als Karten mit Live-Szene statt Reitern im App-Fenster,
 * danach die Zahlen des Beispiels (Kette, Vergleich oder Kacheln), die passenden Produktschritte und der Assistent als Einstieg. */
export default async function Loesung({ params }: Props) {
  const { slug } = await params;
  const l = LOESUNGSSEITEN.find((x) => x.slug === slug);
  if (!l) notFound();
  // Nächste Lösung in der Reihenfolge der Liste, nach der letzten wieder die erste
  const i = LOESUNGEN.findIndex((x) => x.href.includes(l.slug));
  const naechste = LOESUNGEN[(i + 1) % LOESUNGEN.length];
  return (
    <>
      <Kopfband titel={l.hauptzeile} satz={l.satz} />
      <Karten titel="Drei Situationen." grau="Ein Modell." karten={l.lagen.map((x, n) => ({
        titel: x.titel,
        satz: x.text,
        bild: <SzenenBild art={x.szene} verzoegerung={n * 250} label={x.alt} />,
      }))} />
      <Ergebnis titel={l.leiste.titel} grau={l.leiste.grau} satz={l.leiste.satz} zeilen={l.leiste.zeilen} />
      <SchrittLinks zeichen={l.schritte} />
      <Abschluss />
      <Weiter ziel={{ name: naechste.name.replace(/^Für /, ''), href: naechste.href }} />
    </>
  );
}
