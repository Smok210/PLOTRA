import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Karten, Kopfband } from '@/komponenten/Produkt';
import { SzenenBild } from '@/komponenten/seiten/SzenenBild';
import { Abschluss } from '@/komponenten/neu/Kapitel';
import { THEMEN, themaPfad } from '@/inhalt/themen';
import { PFAD, artikel } from '@/inhalt/blog';

/*
 * Landingpages für Suchbegriffe (12/2026, Vorbild synaps.app): Kopfband mit dem Begriff, drei Karten mit Live-Szenen,
 * was PLOTRA dabei rechnet, häufige Fragen, passende Artikel, Einstieg. Inhalte in inhalt/themen.ts.
 */
type Props = { params: Promise<{ thema: string }> };

export const dynamicParams = false;
export function generateStaticParams() {
  return THEMEN.map((t) => ({ thema: t.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { thema } = await params;
  const t = THEMEN.find((x) => x.slug === thema);
  return t ? { title: t.metaTitel, description: t.beschreibung, alternates: { canonical: themaPfad(t.slug) } } : {};
}

export default async function Themenseite({ params }: Props) {
  const { thema } = await params;
  const t = THEMEN.find((x) => x.slug === thema);
  if (!t) notFound();
  const alle = artikel('de').filter((a) => !a.draft);
  const lesen = t.artikel.map((s) => alle.find((a) => a.slug === s)).filter((a): a is NonNullable<typeof a> => !!a);
  const faq = {
    '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: t.fragen.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  };
  return (
    <>
      <Kopfband titel={t.titel} grau={t.grau} satz={t.satz} />
      <Karten titel="So sieht es" grau="in PLOTRA aus." karten={t.karten.map((k, n) => ({
        titel: k.titel, satz: k.text, bild: <SzenenBild art={k.szene} verzoegerung={n * 250} label={k.alt} />,
      }))} />
      <section className="th-abschnitt" aria-labelledby="th-punkte">
        <div className="site-container site-container-wide th-zwei">
          <h2 id="th-punkte" className="ub-titel">Was PLOTRA <span>dabei rechnet.</span></h2>
          <dl className="th-liste">
            {t.punkte.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
        </div>
      </section>
      <section className="th-abschnitt th-abschnitt--leise" aria-labelledby="th-fragen">
        <div className="site-container site-container-wide th-zwei">
          <h2 id="th-fragen" className="ub-titel">Häufige <span>Fragen.</span></h2>
          <div className="th-fragen">
            {t.fragen.map(([q, a]) => (
              <details key={q}><summary>{q}</summary><p>{a}</p></details>
            ))}
          </div>
        </div>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faq) }} />
      </section>
      {lesen.length > 0 && (
        <section className="th-abschnitt" aria-labelledby="th-lesen">
          <div className="site-container site-container-wide th-zwei">
            <h2 id="th-lesen" className="ub-titel">Weiterlesen <span>im Blog.</span></h2>
            <ul className="th-lesen">
              {lesen.map((a) => <li key={a.slug}><a href={PFAD.artikel('de', a.slug)}><b>{a.title}</b><span>{a.description}</span></a></li>)}
              <li><a href={t.produkt.href}><b>Im Produkt: {t.produkt.name}</b><span>Wie dieser Schritt in PLOTRA aussieht.</span></a></li>
            </ul>
          </div>
        </section>
      )}
      <Abschluss />
    </>
  );
}
