import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Karten, Kopfband } from '@/komponenten/Produkt';
import { Weiter } from '@/komponenten/Schritte';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';
import { Ergebnis, SchrittLinks } from '@/komponenten/seiten/Ergebnis';
import { Abschluss } from '@/komponenten/neu/Kapitel';
import { LOESUNGSSEITEN, LOESUNGSSEITEN_EN } from '@/inhalt/loesungen';
import { LOESUNGEN_EN } from '@/inhalt/seiten';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return LOESUNGSSEITEN_EN.map((l) => ({ slug: l.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const i = LOESUNGSSEITEN_EN.findIndex((x) => x.slug === slug);
  const l = LOESUNGSSEITEN_EN[i];
  return l ? { title: l.titel, description: l.beschreibung, alternates: { languages: { de: `/loesungen/${LOESUNGSSEITEN[i].slug}/`, en: `/en/solutions/${l.slug}/` } } } : {};
}

/* Englische Lösungsseiten (29.11.2026), Aufbau wie /loesungen/[slug]/. */
export default async function Solution({ params }: Props) {
  const { slug } = await params;
  const l = LOESUNGSSEITEN_EN.find((x) => x.slug === slug);
  if (!l) notFound();
  const i = LOESUNGEN_EN.findIndex((x) => x.href.includes(l.slug));
  const naechste = LOESUNGEN_EN[(i + 1) % LOESUNGEN_EN.length];
  return (
    <>
      <Kopfband titel={l.hauptzeile} satz={l.satz} />
      <Karten titel="Three situations." grau="One model." karten={l.lagen.map((x, n) => ({
        titel: x.titel,
        satz: x.text,
        bild: <SzenenBild art={x.szene} verzoegerung={n * 250} label={x.alt} />,
      }))} />
      <Ergebnis titel={l.leiste.titel} grau={l.leiste.grau} satz={l.leiste.satz} zeilen={l.leiste.zeilen} />
      <SchrittLinks zeichen={l.schritte} lang="en" />
      <Abschluss />
      <Weiter lang="en" ziel={{ name: naechste.name.replace(/^For /, ''), href: naechste.href }} />
    </>
  );
}
