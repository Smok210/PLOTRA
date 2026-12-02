/*
 * Seiten von Blog und Glossar, für beide Sprachen gemeinsam.
 * Die Dateien unter app/ sind nur dünne Hüllen, die Sprache und Parameter durchreichen.
 */
import type { Metadata } from 'next';
import { NewsletterFormular } from '@/komponenten/newsletter/NewsletterFormular';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import {
  ANDERE, AUTOREN, CLUSTER, CLUSTER_IDS, PFAD, PRO_SEITE, artikel, begriffe, begriffZuSchluessel, findeArtikel, findeBegriff,
  gegenstueck, hauptseite, ladeArtikelInhalt, ladeBegriffInhalt, seitenzahl, verwandte, type ClusterId, type Sprache,
} from '@/inhalt/blog';
import { absolut, meta } from '@/inhalt/meta';
import { WEBSITE_URL } from '@/inhalt/seiten';
import { datumText, texte } from '@/inhalt/texte';
import {
  ArtikelBuehne, ArtikelKarte, ArtikelLink, ArtikelZeile, Aufruf, BegriffLink, Brotkrumen, Datumszeile, FaqAbschnitt, Inhaltsverzeichnis, JsonLd,
  Rechtshinweis, Seitenwahl, Themenleiste, Titel, type Krume,
} from './Bausteine';
import { NurHinweis } from './NurHinweis';
import { Kornlicht } from '../farbfeld/Kornlicht';

/**
 * „output: export“ verlangt mindestens einen Parameter je dynamischer Route. Solange eine Liste leer ist,
 * steht dieser Platzhalter darin; die Seite antwortet mit notFound() und wird nach dem Build entfernt.
 */
export const LEER = '_leer';
const mindestens = <T extends Record<string, string>>(liste: T[], schluessel: keyof T): T[] =>
  liste.length ? liste : [{ [schluessel]: LEER } as T];

const sprachKomponenten = (lang: Sprache) => ({
  Begriff: (p: { id: string; children?: React.ReactNode }) => <BegriffLink lang={lang} {...p} />,
  Artikel: (p: { k: string; children?: React.ReactNode }) => <ArtikelLink lang={lang} {...p} />,
});

/* Englisch hat keine eigene Startseite: die Brotkrumen beginnen dort beim Blog. */
const krumenBlog = (lang: Sprache): Krume[] =>
  lang === 'de' ? [{ name: texte(lang).start, href: '/' }, { name: texte(lang).blog, href: PFAD.blog(lang) }] : [{ name: texte(lang).blog, href: PFAD.blog(lang) }];

/* ================= Blog-Übersicht ================= */

export function clusterAusSlug(lang: Sprache, slug: string): ClusterId | undefined {
  return CLUSTER_IDS.find((c) => CLUSTER[c][lang].slug === slug);
}

export function parameterSeiten(lang: Sprache) {
  const n = seitenzahl(artikel(lang).length);
  return mindestens(Array.from({ length: Math.max(0, n - 1) }, (_, i) => ({ n: String(i + 2) })), 'n');
}

export function parameterThemen(lang: Sprache) {
  return mindestens(CLUSTER_IDS.filter((c) => artikel(lang, c).length).map((c) => ({ cluster: CLUSTER[c][lang].slug })), 'cluster');
}

export function metaUebersicht(lang: Sprache, seite = 1, cluster?: ClusterId): Metadata {
  const t = texte(lang);
  if (cluster) {
    const c = CLUSTER[cluster][lang];
    const gegen = artikel(ANDERE[lang], cluster).length ? PFAD.thema(ANDERE[lang], cluster) : undefined;
    return meta({ lang, pfad: PFAD.thema(lang, cluster), titel: `${c.name} – ${t.blog}`, beschreibung: c.satz, gegenstueck: gegen });
  }
  const pfad = PFAD.seite(lang, seite);
  const gegen = seite === 1 ? PFAD.blog(ANDERE[lang]) : seite <= seitenzahl(artikel(ANDERE[lang]).length) ? PFAD.seite(ANDERE[lang], seite) : undefined;
  const titel = seite === 1 ? t.blogTitel : `${t.blogTitel} – ${t.seite} ${seite}`;
  return meta({ lang, pfad, titel, beschreibung: t.blogBeschreibung, gegenstueck: gegen });
}

/* Hauptzeile der Übersicht: konkret statt „Blog“ (der Seitentitel im Browser bleibt „Blog“). */
const BLOG_HAUPTZEILE: Record<Sprache, string> = {
  de: 'Fachwissen für die frühe Studie.',
  en: 'What to know before the first sketch.',
};

export function BlogUebersicht({ lang, seite = 1, cluster }: { lang: Sprache; seite?: number; cluster?: ClusterId }) {
  const t = texte(lang);
  const alle = artikel(lang, cluster);
  const seiten = seitenzahl(alle.length);
  if (seite < 1 || seite > seiten) notFound();
  const liste = cluster ? alle : alle.slice((seite - 1) * PRO_SEITE, seite * PRO_SEITE);
  const c = cluster ? CLUSTER[cluster][lang] : undefined;
  const haupt = cluster ? hauptseite(lang, cluster) : undefined;
  const pfad = cluster ? [...krumenBlog(lang), { name: c!.name, href: PFAD.thema(lang, cluster) }] : krumenBlog(lang);

  const [erster, ...rest] = liste;

  return (
    <>
      <section className="s-sk s-bk" data-ton="dunkel">
        <div className="s-sk-kopf">
          <div className="s-bk-titel">
            {cluster ? <Brotkrumen lang={lang} pfad={pfad} /> : <JsonLd daten={{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: pfad.map((k, i) => ({ '@type': 'ListItem', position: i + 1, name: k.name, item: absolut(k.href) })) }} />}
            <h1 className="s-sk-titel">{c ? c.name : BLOG_HAUPTZEILE[lang]}</h1>
          </div>
          <div className="s-sk-rechts">
            <p className="s-sk-satz">{c ? c.satz : t.blogSatz}</p>
          </div>
        </div>
        <div className="s-bk-leiste">
          <Suspense fallback={null}><NurHinweis lang={lang} /></Suspense>
          <Themenleiste lang={lang} aktiv={cluster} />
        </div>
      </section>
      <section className="s-ab s-bl-liste">
        <div className="s-ab-innen">
          {haupt ? (
            <p className="s-bl-haupt"><b>{t.hauptseite}</b><a href={PFAD.artikel(lang, haupt.slug)}>{haupt.title}</a></p>
          ) : null}
          {erster ? (
            <>
              {seite === 1 ? <ArtikelBuehne a={erster} /> : null}
              <ol className="s-bz-liste">{(seite === 1 ? rest : liste).map((a) => <ArtikelZeile a={a} key={a.slug} />)}</ol>
            </>
          ) : (
            <p className="s-ab-satz">{t.keineArtikel}</p>
          )}
          {!cluster ? <Seitenwahl lang={lang} seite={seite} seiten={seiten} basis={(n) => PFAD.seite(lang, n)} /> : null}
          <p className="s-bl-fuss"><a href={PFAD.feed(lang)}>{t.feed}</a><a href={PFAD.glossar(lang)}>{t.glossar}</a></p>
        </div>
      </section>
    </>
  );
}

/* ================= Artikel ================= */

export function parameterArtikel(lang: Sprache) {
  return mindestens(artikel(lang).map((a) => ({ slug: a.slug })), 'slug');
}

export function metaArtikel(lang: Sprache, slug: string): Metadata {
  const a = findeArtikel(lang, slug);
  if (!a) return {};
  const g = gegenstueck(a);
  return meta({
    lang,
    pfad: PFAD.artikel(lang, a.slug),
    titel: a.title,
    beschreibung: a.description,
    gegenstueck: g ? PFAD.artikel(g.lang, g.slug) : undefined,
    artikel: { veroeffentlicht: a.publishedAt, aktualisiert: a.updatedAt, autor: AUTOREN[a.author]?.[lang].name ?? a.author, schlagworte: [a.primaryKeyword, ...a.secondaryKeywords] },
    noindex: a.draft,
    bild: { url: PFAD.ogArtikel(lang, a.slug), alt: a.imageAlt ?? a.title },
  });
}

export async function ArtikelAnsicht({ lang, slug }: { lang: Sprache; slug: string }) {
  if (slug === LEER) notFound();
  const a = findeArtikel(lang, slug);
  if (!a) notFound();
  const t = texte(lang);
  const Inhalt = await ladeArtikelInhalt(a);
  const autor = AUTOREN[a.author]?.[lang] ?? { name: a.author, rolle: '' };
  const haupt = a.pillar ? undefined : hauptseite(lang, a.cluster);
  const mehr = verwandte(a);
  const url = absolut(PFAD.artikel(lang, a.slug));

  return (
    <article className="artikel">
      <header className="seitenkopf artikelkopf" data-ton="dunkel">
        <Kornlicht radius={460} staerke={0.8} start={[0.75, 0.35]} />
        <div className="rahmen">
          <div className="seitenkopf__text artikelkopf__text">
            <Brotkrumen lang={lang} pfad={[...krumenBlog(lang), { name: CLUSTER[a.cluster][lang].name, href: PFAD.thema(lang, a.cluster) }, { name: a.title, href: PFAD.artikel(lang, a.slug) }]} />
            {a.draft ? <span className="marke marke--bestand">{t.entwurf}</span> : null}
            <h1 className="hauptzeile artikel__titel"><Titel text={a.title} /></h1>
            <p className="vorspann">{a.lead ?? a.description}</p>
            <div className="artikelkopf__meta">
              <p className="klein">{t.von} <span className="artikel__autor">{autor.name}</span></p>
              <Datumszeile a={a} />
            </div>
          </div>
          {a.image ? (
            <figure className="artikelkopf__bild">
              <img src={a.image} alt={a.imageAlt ?? ''} width={1200} height={675} fetchPriority="high" decoding="async" />
            </figure>
          ) : null}
        </div>
      </header>

      <div className="rahmen artikel__raster">
        <aside className="artikel__seite">
          <Inhaltsverzeichnis lang={lang} liste={a.ueberschriften} />
        </aside>
        <div className="artikel__haupt">
          {a.legal ? <Rechtshinweis lang={lang} stand={a.updatedAt} /> : null}
          <div className="prosa">
            <Inhalt components={sprachKomponenten(lang)} />
          </div>
          <FaqAbschnitt lang={lang} faq={a.faq} />
          {haupt ? (
            <p className="hinweis artikel__haupt-link"><b>{t.hauptseite}</b><a href={PFAD.artikel(lang, haupt.slug)}>{haupt.title}</a></p>
          ) : null}
        </div>
      </div>

      {a.cta ? <div className="rahmen artikel__aufruf"><Aufruf lang={lang} cta={a.cta} /></div> : null}

      <div className="rahmen artikel__aufruf"><NewsletterFormular lang={lang} /></div>

      {mehr.length ? (
        <section className="abschnitt abschnitt--linie" aria-labelledby="weiterlesen">
          <div className="rahmen">
            <h2 className="titel" id="weiterlesen">{t.verwandt}</h2>
            <div className="spalten spalten--3 artikelraster artikelraster--abstand">{mehr.map((b) => <ArtikelKarte a={b} key={b.slug} ueberschrift="h3" />)}</div>
          </div>
        </section>
      ) : null}

      <JsonLd
        daten={{
          '@context': 'https://schema.org',
          '@type': 'BlogPosting',
          headline: a.title,
          description: a.description,
          inLanguage: lang,
          datePublished: a.publishedAt,
          dateModified: a.updatedAt,
          wordCount: a.woerter,
          keywords: [a.primaryKeyword, ...a.secondaryKeywords].join(', '),
          articleSection: CLUSTER[a.cluster][lang].name,
          mainEntityOfPage: { '@type': 'WebPage', '@id': url },
          url,
          image: [absolut(PFAD.ogArtikel(lang, a.slug)), ...(a.image ? [{ '@type': 'ImageObject', url: absolut(a.image), caption: a.imageAlt ?? a.title }] : [])],
          author: { '@type': 'Organization', name: autor.name, url: WEBSITE_URL },
          publisher: { '@type': 'Organization', name: 'PLOTRA', url: WEBSITE_URL, logo: { '@type': 'ImageObject', url: absolut('/brand/plotra_symbol.svg') } },
        }}
      />
    </article>
  );
}

/* ================= Glossar ================= */

const krumenGlossar = (lang: Sprache): Krume[] => [
  lang === 'de' ? { name: texte(lang).start, href: '/' } : { name: texte(lang).blog, href: PFAD.blog('en') },
  { name: texte(lang).glossar, href: PFAD.glossar(lang) },
];

export function metaGlossar(lang: Sprache): Metadata {
  const t = texte(lang);
  return meta({ lang, pfad: PFAD.glossar(lang), titel: t.glossarTitel, beschreibung: t.glossarBeschreibung, gegenstueck: PFAD.glossar(ANDERE[lang]) });
}

export function GlossarUebersicht({ lang }: { lang: Sprache }) {
  const t = texte(lang);
  const liste = begriffe(lang);
  return (
    <>
      {/* Kopf im Seitensystem s-sk wie Blog und Produktseiten (Prüfrunde 4, 02.12.2026; vorher .seitenkopf) */}
      <section className="s-sk s-bk" data-ton="dunkel">
        <Kornlicht radius={460} staerke={0.8} start={[0.75, 0.35]} />
        <div className="s-sk-kopf">
          <div className="s-bk-titel">
            <Brotkrumen lang={lang} pfad={krumenGlossar(lang)} />
            <h1 className="s-sk-titel">{t.glossarTitel}</h1>
          </div>
          <div className="s-sk-rechts">
            <p className="s-sk-satz">{t.glossarSatz}</p>
          </div>
        </div>
      </section>
      <section className="abschnitt glossarliste">
        <div className="rahmen">
          <dl className="begriffe">
            {liste.map((b) => (
              <div className="begriffe__eintrag" key={b.slug}>
                <dt><a href={PFAD.begriff(lang, b.slug)}>{b.title}</a></dt>
                <dd className="klein">{b.short}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <JsonLd
        daten={{
          '@context': 'https://schema.org',
          '@type': 'DefinedTermSet',
          name: `PLOTRA ${t.glossarTitel}`,
          inLanguage: lang,
          url: absolut(PFAD.glossar(lang)),
          hasDefinedTerm: liste.map((b) => ({ '@type': 'DefinedTerm', name: b.title, description: b.short, url: absolut(PFAD.begriff(lang, b.slug)) })),
        }}
      />
    </>
  );
}

export function parameterBegriffe(lang: Sprache) {
  return mindestens(begriffe(lang).map((b) => ({ begriff: b.slug })), 'begriff');
}

export function metaBegriff(lang: Sprache, slug: string): Metadata {
  const b = findeBegriff(lang, slug);
  if (!b) return {};
  const g = begriffZuSchluessel(ANDERE[lang], b.translationKey);
  return meta({ lang, pfad: PFAD.begriff(lang, b.slug), titel: `${b.title} – ${texte(lang).glossar}`, beschreibung: b.description, gegenstueck: g ? PFAD.begriff(g.lang, g.slug) : undefined, noindex: b.draft });
}

export async function BegriffAnsicht({ lang, slug }: { lang: Sprache; slug: string }) {
  if (slug === LEER) notFound();
  const b = findeBegriff(lang, slug);
  if (!b) notFound();
  const t = texte(lang);
  const Inhalt = await ladeBegriffInhalt(b);
  const andere = begriffe(lang).filter((x) => x.slug !== b.slug);
  return (
    <article className="artikel begriffseite">
      <header className="seitenkopf artikelkopf" data-ton="dunkel">
        <Kornlicht radius={460} staerke={0.8} start={[0.75, 0.35]} />
        <div className="rahmen">
          <div className="seitenkopf__text artikelkopf__text">
            <Brotkrumen lang={lang} pfad={[...krumenGlossar(lang), { name: b.term, href: PFAD.begriff(lang, b.slug) }]} />
            <h1 className="hauptzeile artikel__titel"><Titel text={b.title} /></h1>
            <p className="vorspann">{b.short}</p>
            <p className="kennung">{t.begriffStand}: <time dateTime={b.updatedAt}>{datumText(lang, b.updatedAt)}</time></p>
          </div>
        </div>
      </header>
      <div className="rahmen artikel__raster">
        <aside className="artikel__seite artikel__seite--nachher">
          <nav className="verzeichnis" aria-labelledby="begriffe-titel">
            <p className="beschriftung" id="begriffe-titel"><a href={PFAD.glossar(lang)}>{t.imGlossar}</a></p>
            <ol>{andere.map((x) => <li key={x.slug}><a href={PFAD.begriff(lang, x.slug)}>{x.term}</a></li>)}</ol>
          </nav>
        </aside>
        <div className="artikel__haupt">
          {b.legal ? <Rechtshinweis lang={lang} stand={b.updatedAt} /> : null}
          <div className="prosa">
            <Inhalt components={sprachKomponenten(lang)} />
          </div>
        </div>
      </div>
      <JsonLd
        daten={{
          '@context': 'https://schema.org',
          '@type': 'DefinedTerm',
          name: b.title,
          description: b.short,
          inLanguage: lang,
          url: absolut(PFAD.begriff(lang, b.slug)),
          inDefinedTermSet: absolut(PFAD.glossar(lang)),
        }}
      />
    </article>
  );
}
