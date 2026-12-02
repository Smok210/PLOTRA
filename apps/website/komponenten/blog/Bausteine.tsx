/* Bausteine für Blog und Glossar (Server-Komponenten). */
import { Children, isValidElement, type ReactNode } from 'react';
import { Ic } from '@/komponenten/Ic';
import { APP_URL, KONTAKT_URL } from '@/inhalt/seiten';
import {
  ENTWUERFE_SICHTBAR, CLUSTER, CLUSTER_IDS, PFAD, artikel, artikelZuSchluessel, begriffZuSchluessel, anker,
  type Artikel, type Aufruf as AufrufDaten, type ClusterId, type Faq, type Sprache, type Ueberschrift,
} from '@/inhalt/blog';
import { datumText, texte } from '@/inhalt/texte';
import { absolut } from '@/inhalt/meta';

/** Titel mit Silbentrennung, aber der Markenname bleibt ganz („PLO-TRA“ sah nach Automat aus). */
export function Titel({ text }: { text: string }) {
  const teile = text.split('PLOTRA');
  return <>{teile.map((t, i) => <span key={i}>{i > 0 ? <span className="ganzwort">PLOTRA</span> : null}{t}</span>)}</>;
}

/* ---------- Strukturierte Daten ---------- */

export function JsonLd({ daten }: { daten: object }) {
  // „<“ maskieren, damit kein Text das Script-Element schließen kann
  const json = JSON.stringify(daten).replace(/</g, '\\u003c');
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />;
}

/* ---------- Brotkrumen ---------- */

export type Krume = { name: string; href: string };

export function Brotkrumen({ lang, pfad }: { lang: Sprache; pfad: Krume[] }) {
  return (
    <>
      <nav className="krumen beschriftung" aria-label={texte(lang).brotkrumen}>
        <ol>
          {pfad.map((k, i) => (
            <li key={`${i}-${k.href}`}>
              {i < pfad.length - 1 ? <a href={k.href}>{k.name}</a> : <span aria-current="page">{k.name}</span>}
            </li>
          ))}
        </ol>
      </nav>
      <JsonLd
        daten={{
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: pfad.map((k, i) => ({ '@type': 'ListItem', position: i + 1, name: k.name, item: absolut(k.href) })),
        }}
      />
    </>
  );
}

/* ---------- Übersicht ---------- */

/** Themen als eine Reiterzeile wie im Kopf der Website; mobil eine waagerecht scrollbare Zeile. */
export function Themenleiste({ lang, aktiv }: { lang: Sprache; aktiv?: ClusterId }) {
  const t = texte(lang);
  const mitArtikeln = CLUSTER_IDS.filter((c) => artikel(lang, c).length > 0);
  if (!mitArtikeln.length) return null;
  return (
    <nav className="s-bt" aria-label={t.themen}>
      <div className="s-bt-zeile">
        <a href={PFAD.blog(lang)} aria-current={!aktiv ? 'page' : undefined}>{t.alle}</a>
        {mitArtikeln.map((c) => (
          <a key={c} href={PFAD.thema(lang, c)} aria-current={aktiv === c ? 'page' : undefined}>{CLUSTER[c][lang].name}</a>
        ))}
      </div>
    </nav>
  );
}

export function Datumszeile({ a }: { a: Artikel }) {
  const t = texte(a.lang);
  const geaendert = a.updatedAt && a.updatedAt !== a.publishedAt;
  return (
    <p className="artikelmeta">
      <span><time dateTime={a.publishedAt}>{datumText(a.lang, a.publishedAt)}</time></span>
      {geaendert ? <span>{t.aktualisiert} <time dateTime={a.updatedAt}>{datumText(a.lang, a.updatedAt)}</time></span> : null}
      <span>{t.lesezeit(a.readingTime)}</span>
    </p>
  );
}

/*
 * Vorschaubild eines Artikels. Alle Artikel haben derzeit ein eigenes Titelbild (image im Kopf der MDX-Datei).
 * Fehlt eines, steht das Titelbild des Übersichtsartikels seines Themas da (gleiche Bildsprache, kein Platzhalter).
 */
const THEMA_BILD: Record<ClusterId, string> = {
  grundrisse: '/img/blog/titel-grundriss-generator.svg',
  baurecht: '/img/blog/titel-abstandsflaechen.svg',
  machbarkeit: '/img/blog/titel-volumenstudie.svg',
  vergleiche: '/img/blog/titel-software-vergleich.svg',
  daten: '/img/blog/titel-geodaten.svg',
  fallstudien: '/img/blog/titel-fallstudie.svg',
};
export const vorschaubild = (a: Artikel) => a.image ?? THEMA_BILD[a.cluster];

export function ArtikelKarte({ a, ueberschrift = 'h2' }: { a: Artikel; ueberschrift?: 'h2' | 'h3' }) {
  const t = texte(a.lang);
  const H = ueberschrift;
  return (
    <a className="karte artikelkarte" href={PFAD.artikel(a.lang, a.slug)}>
      <img className="artikelkarte__bild" src={vorschaubild(a)} alt="" width={1200} height={675} loading="lazy" decoding="async" />
      <H className="untertitel"><Titel text={a.title} /></H>
      <span className="markenreihe">
        <span className="marke marke--still">{CLUSTER[a.cluster][a.lang].name}</span>
        {a.pillar ? <span className="marke">{t.hauptseite}</span> : null}
        {a.draft ? <span className="marke marke--bestand">{t.entwurf}</span> : null}
      </span>
      <span className="klein">{a.description}</span>
      <Datumszeile a={a} />
    </a>
  );
}

/** Erster Artikel der Übersicht als Bühne: großer Titel, Beschreibung, Bild daneben. */
export function ArtikelBuehne({ a }: { a: Artikel }) {
  const t = texte(a.lang);
  return (
    <a className="s-ba" href={PFAD.artikel(a.lang, a.slug)}>
      <span className="s-ba-text">
        <span className="s-ba-titel" role="heading" aria-level={2}><Titel text={a.title} /></span>
        <span className="s-ba-satz">{a.description}</span>
        <span className="s-bz-meta">
          <span>{CLUSTER[a.cluster][a.lang].name}</span>
          <time dateTime={a.publishedAt}>{datumText(a.lang, a.publishedAt)}</time>
          <span>{t.lesezeit(a.readingTime)}</span>
          {a.pillar ? <span>{t.hauptseite}</span> : null}
          {a.draft ? <span className="s-bz-entwurf">{t.entwurf}</span> : null}
        </span>
      </span>
      <img className="s-ba-bild" src={vorschaubild(a)} alt="" width={1200} height={675} decoding="async" />
    </a>
  );
}

/** Weitere Artikel als Zeilen: Vorschaubild, Datum, Titel mit Beschreibung, Thema und Lesezeit. Keine Karten. */
export function ArtikelZeile({ a }: { a: Artikel }) {
  const t = texte(a.lang);
  return (
    <li>
      <a className="s-bz" href={PFAD.artikel(a.lang, a.slug)}>
        <img className="s-bz-bild" src={vorschaubild(a)} alt="" width={1200} height={675} loading="lazy" decoding="async" />
        <time className="s-bz-datum" dateTime={a.publishedAt}>{datumText(a.lang, a.publishedAt)}</time>
        <span className="s-bz-text">
          <span className="s-bz-titel" role="heading" aria-level={2}><Titel text={a.title} /></span>
          <span className="s-bz-satz">{a.description}</span>
        </span>
        <span className="s-bz-meta">
          <span>{CLUSTER[a.cluster][a.lang].name}</span>
          <span>{t.lesezeit(a.readingTime)}</span>
          {a.pillar ? <span>{t.hauptseite}</span> : null}
          {a.draft ? <span className="s-bz-entwurf">{t.entwurf}</span> : null}
        </span>
      </a>
    </li>
  );
}

export function Seitenwahl({ lang, seite, seiten, basis }: { lang: Sprache; seite: number; seiten: number; basis: (n: number) => string }) {
  if (seiten <= 1) return null;
  const t = texte(lang);
  return (
    <nav className="seitenwahl" aria-label={t.seitenNav}>
      {seite > 1 ? <a className="knopf knopf--zweit knopf--klein" href={basis(seite - 1)} rel="prev">{t.zurueck}</a> : <span />}
      <ol>
        {Array.from({ length: seiten }, (_, i) => i + 1).map((n) => (
          <li key={n}>
            <a href={basis(n)} aria-current={n === seite ? 'page' : undefined} aria-label={`${t.seite} ${n}`}>{n}</a>
          </li>
        ))}
      </ol>
      {seite < seiten ? <a className="knopf knopf--zweit knopf--klein" href={basis(seite + 1)} rel="next">{t.weiter}</a> : <span />}
    </nav>
  );
}

/* ---------- Artikelseite ---------- */

export function Inhaltsverzeichnis({ lang, liste }: { lang: Sprache; liste: Ueberschrift[] }) {
  if (liste.length < 3) return null;
  return (
    <nav className="verzeichnis" aria-labelledby="verzeichnis-titel">
      <p className="beschriftung" id="verzeichnis-titel">{texte(lang).inhalt}</p>
      <ol>
        {liste.map((u) => (
          <li key={u.id} className={u.ebene === 3 ? 'verzeichnis__unter' : undefined}><a href={`#${u.id}`}>{u.text}</a></li>
        ))}
      </ol>
    </nav>
  );
}

export function FaqAbschnitt({ lang, faq }: { lang: Sprache; faq: Faq[] }) {
  if (!faq.length) return null;
  const titel = texte(lang).faq;
  return (
    <section className="artikel-faq" aria-labelledby="faq">
      <h2 id="faq">{titel}</h2>
      <div className="fragen">
        {faq.map((f) => (
          <details key={f.frage}>
            <summary>{f.frage}<Ic n="plus" /></summary>
            <p>{f.antwort}</p>
          </details>
        ))}
      </div>
      <JsonLd
        daten={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          inLanguage: lang,
          mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.frage, acceptedAnswer: { '@type': 'Answer', text: f.antwort } })),
        }}
      />
    </section>
  );
}

/** Kontextueller Handlungsaufruf am Artikelende. */
export function Aufruf({ lang, cta }: { lang: Sprache; cta: AufrufDaten }) {
  const ziel = cta.ziel === 'kontakt' ? KONTAKT_URL : APP_URL;
  return (
    <aside className="aufruf" aria-label={cta.titel}>
      <p className="aufruf__titel">{cta.titel}</p>
      <div className="aufruf__text">
        <p>{cta.text}</p>
        <div className="knopfreihe">
          <a className="knopf knopf--hell knopf--gross" href={ziel}>{cta.knopf}</a>
          {lang === 'en' ? <span className="aufruf__notiz">Currently checks German building codes.</span> : null}
        </div>
      </div>
    </aside>
  );
}

export function Rechtshinweis({ lang, stand }: { lang: Sprache; stand: string }) {
  return (
    <p className="hinweis rechtshinweis" role="note">
      <b>§</b>
      <span>{texte(lang).rechtshinweis(datumText(lang, stand))}</span>
    </p>
  );
}

/* ---------- Bausteine im MDX-Text ---------- */

/** Reiner Text aus React-Kindern (für Überschriften-Anker). */
export function textVon(kinder: ReactNode): string {
  let s = '';
  Children.forEach(kinder, (k) => {
    if (typeof k === 'string' || typeof k === 'number') s += k;
    else if (isValidElement<{ children?: ReactNode }>(k)) s += textVon(k.props.children);
  });
  return s;
}

/** Link ins Glossar: <Begriff id="grz">GRZ</Begriff>. Gibt es den Begriff nicht, bleibt es Text. */
export function BegriffLink({ lang, id, children }: { lang: Sprache; id: string; children?: ReactNode }) {
  const b = begriffZuSchluessel(lang, id);
  if (!b) return <span data-fehlender-begriff={id}>{children}</span>;
  return <a className="begriff" href={PFAD.begriff(lang, b.slug)} title={b.short}>{children ?? b.term}</a>;
}

/**
 * Link auf einen anderen Artikel über dessen translationKey: <Artikel k="volumenstudie-machbarkeitsstudie">Ankertext</Artikel>.
 * Solange es den Artikel (noch) nicht gibt, bleibt der Ankertext ohne Link stehen. Das Prüfskript listet diese Stellen.
 */
export function ArtikelLink({ lang, k, children }: { lang: Sprache; k: string; children?: ReactNode }) {
  const a = artikelZuSchluessel(lang, k);
  if (!a) return <span data-fehlender-artikel={k}>{children}</span>;
  return <a href={PFAD.artikel(lang, a.slug)}>{children ?? a.title}</a>;
}

/** Platzhalter für eine Grafik, die noch fehlt. alt beschreibt den späteren Inhalt. */
export function Grafik({ alt, todo, bild, breite, hoehe, unterschrift }: { alt: string; todo?: string; bild?: string; breite?: number; hoehe?: number; unterschrift?: string }) {
  return (
    <figure className="grafik">
      {bild ? (
        <a href={bild} target="_blank" rel="noopener" className="grafik__link"><img src={bild} alt={alt} width={breite} height={hoehe} loading="lazy" decoding="async" /></a>
      ) : (
        <div className="grafik__platz" role="img" aria-label={alt}>
          <span className="kennung">TODO: Grafik</span>
          <span className="klein">{todo ?? alt}</span>
        </div>
      )}
      {unterschrift ? <figcaption className="klein">{unterschrift}</figcaption> : null}
    </figure>
  );
}

/** Hervorgehobener Kasten im Text (Merksatz, Rechenweg, Achtung). */
export function Kasten({ titel, children }: { titel?: string; children: ReactNode }) {
  return (
    <aside className="kasten">
      {titel ? <p className="beschriftung">{titel}</p> : null}
      {children}
    </aside>
  );
}

export function Ueberschrift({ ebene, children }: { ebene: 2 | 3; children?: ReactNode }) {
  const id = anker(textVon(children));
  const H = ebene === 2 ? 'h2' : 'h3';
  return <H id={id}>{children}</H>;
}

/**
 * Offene fachliche Prüfung im Text: <Todo>prüfen – was genau</Todo> oder <Todo>verifizieren – was genau</Todo>.
 * Sichtbar nur in Entwicklung und Vorschau (PLOTRA_ENTWUERFE=1), im Live-Build unsichtbar. Das Prüfskript listet alle.
 */
export function Todo({ children }: { children?: ReactNode }) {
  if (!ENTWUERFE_SICHTBAR) return null;
  return <mark className="todo">TODO: {children}</mark>;
}
