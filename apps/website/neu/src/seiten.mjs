// Seiten aus der alten Website im Stil der neuen: Blog, Glossar, Themen, Produkt, Kontakt, Newsletter, Rechtliches, 404.
import { APP_URL, WL } from './content.mjs';
import { page, header, footer, cta, faq, shot, live } from './templates.mjs';
import { bau, istBau } from './bauten.mjs';
import { esc, arrow, grain, isoScene, VARIANTS } from './parts.mjs';
import { CLUSTER, CLUSTER_IDS, PFAD, datumText, mitVersion } from './inhalt.mjs';

export const SITE = 'https://plotra.ai';
export const NEWSLETTER_API = 'https://staging.plotra.ai/api/newsletter';
// Warteliste vor der Closed Beta (apps/api, routes/warteliste.ts): POST {email, lang, rolle, grundstueck, quelle, firma}
export const WARTELISTE_API = 'https://staging.plotra.ai/api/warteliste';

export const L = {
  de: {
    blog: 'Blog', alle: 'Alle', themen: 'Themen', min: 'Min. Lesezeit', read: 'Lesen', more: 'Weiterlesen', inhalt: 'Inhalt',
    faqH: ['Häufige', 'Fragen.'], aktualisiert: 'Aktualisiert', glossar: 'Glossar', alleBegriffe: 'Alle Begriffe', stand: 'Stand',
    blogH: ['Notizen zu Baurecht,', 'Dichte und Entwurf.'],
    blogLead: 'Fachartikel zu Bebauungsstudie, Baurecht und parametrischen Grundrissen.',
    blogDesc: 'Fachartikel zu Volumenstudie, Machbarkeitsstudie, Baurecht und parametrischen Grundrissen: GRZ, GFZ, Abstandsflächen und Wohnungsmix verständlich erklärt.',
    glossarH: ['Glossar.', 'Begriffe kurz erklärt.'],
    glossarLead: 'Begriffe aus Bebauungsplan, Flächenberechnung und Grundrissplanung.',
    glossarDesc: 'Glossar für Bebauungsstudie und Grundrissplanung: GRZ, GFZ, BGF, NUF, Abstandsfläche, Baugrenze, Gebäudeklasse, Wohnungsmix und mehr, kurz erklärt.',
    recht: (s) => `Dieser Artikel ist keine Rechtsberatung. Stand: ${s}. Landesrecht, Satzungen und Bebauungspläne weichen im Einzelfall ab, verbindlich ist die Auskunft der zuständigen Bauaufsichtsbehörde.`,
    kontakt: 'Kontakt', newsletter: 'Newsletter', produkt: 'Produkt', ressourcen: 'Ressourcen', werkzeuge: 'Werkzeuge', feed: 'RSS-Feed',
    weitereSchritte: 'Die anderen Schritte', start: 'Auf die Warteliste', zumProdukt: 'Mehr zum Schritt',
  },
  en: {
    blog: 'Blog', alle: 'All', themen: 'Topics', min: 'min read', read: 'Read', more: 'Read next', inhalt: 'Contents',
    faqH: ['Frequently asked', 'questions.'], aktualisiert: 'Updated', glossar: 'Glossary', alleBegriffe: 'All terms', stand: 'Last reviewed',
    blogH: ['Notes on zoning,', 'density and design.'],
    blogLead: 'Massing, floor plans and building codes, explained for architects, developers and municipalities.',
    blogDesc: 'Massing studies, generative floor plans and German building codes explained: FAR, site coverage, unit mix, net-to-gross.',
    glossarH: ['Glossary.', 'Terms in short.'],
    glossarLead: 'Zoning, area and floor plan terms, with their German equivalents.',
    glossarDesc: 'Massing and floor plan terms explained: FAR, site coverage, gross floor area, net-to-gross, unit mix, plus German terms like GRZ and Abstandsfläche.',
    recht: (s) => `Not legal advice. Last reviewed: ${s}. State law, bylaws and zoning plans vary; the local building authority decides.`,
    kontakt: 'Contact', newsletter: 'Newsletter', produkt: 'Product', ressourcen: 'Resources', werkzeuge: 'Tools', feed: 'RSS feed',
    weitereSchritte: 'The other steps', start: 'Join the waitlist', zumProdukt: 'More on this step',
  },
};

// Live-Szenen der alten Website → echte Aufnahmen aus der App
const SZENE = {
  flurstuecke: 's1-5', schichten: 's2d', stellplaetze: 'park', erreichbarkeit: 's2a', modell: 's3-16', varianten: 's3-3',
  plan: 's4-p', grundriss: 's4-0', geschoss: 's4-1', wohnung: 's4-4', wohnungen: 's4-2', editor: 'arch', tabelle: 's5-0',
  export: 's5-1', sonne: 'sun', mappe: 's4-p', abstand: 'law', raeume: 's4-4', teilung: 's4-1',
};
// Ausschnitte der Ablauf-Szenen der Startseite als Schleife: [Szene, von, bis, Sekunden]
const LIVE = {
  flurstuecke: [0, 0, 0.55, 9], erreichbarkeit: [1, 0, 0.25, 7], stellplaetze: [1, 0.53, 0.75, 7], schichten: [1, 0.78, 1, 6],
  varianten: [2, 0, 0.9, 13], modell: [2, 0.86, 1, 6], engere: [2, 0.6, 0.9, 8], hoehe: [2, 0.92, 1, 5],
  grundriss: [3, 0.44, 0.62, 7], geschoss: [3, 0, 0.2, 6], teilung: [3, 0.2, 0.46, 7], wohnung: [3, 0.44, 0.62, 6], editor: [3, 0.62, 0.95, 8],
  tabelle: [4, 0, 0.5, 9], wohnungen: [4, 0.36, 0.64, 7], export: [4, 0.66, 1, 8], mappe: [4, 0.66, 1, 8],
};
// Nachbauten (src/bauten.mjs) vor den Schleifen; alte Namen zeigen auf den passenden Nachbau
const BAU_NAME = { plan: 'lageplan', sonne: 'schatten' };
let SPR = 'de'; // Sprache der Seite, die gerade gebaut wird (Produkt- und Themenseiten)
const mappeBild = (r, name, alt) => `<img class="shot shot--mappe" src="${r}assets/img/${name}.webp" alt="${esc(alt)}" loading="lazy" decoding="async">`;
export const szene = (r, name, alt = '') => {
  const b = BAU_NAME[name] ?? name;
  if (istBau(b)) return bau(b, SPR, alt);
  if (LIVE[name]) return live(r, LIVE[name], alt);
  if (name.startsWith('mappe/')) return mappeBild(r, name, alt);
  return shot(r, SZENE[name] ?? 'rendering', alt);
};

const hash = (s) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
const ldJson = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>\n`;
const canon = (path) => `<link rel="canonical" href="${SITE}/${path}">\n`;
const crumbs = (items) => `<p class="crumb">${items.map(([t, h]) => (h ? `<a href="${h}">${esc(t)}</a>` : `<span>${esc(t)}</span>`)).join('<span>/</span>')}</p>`;

function head(c, r, { crumb, h, lead, cls = '', extra = '', nach = '' }) {
  return `<section class="phead ${cls}">
  <div class="field field--page" aria-hidden="true">${grain('ph')}</div>
  <div class="wrap">
    ${crumbs(crumb)}${nach}
    <h1 class="h1 phead__h" data-split="hero">${esc(h[0])}${h[1] ? ` <span class="mute">${esc(h[1])}</span>` : ''}</h1>
    ${lead ? `<p class="lead phead__lead" data-split="lines">${esc(lead)}</p>` : ''}
    ${extra}
  </div>
</section>`;
}

// ---------- Blog ----------
// Titelbild des Artikels (Zeichnung zum Thema); ohne Bild die Isometrie der Themenfarbe
const bildPfad = (r, a) => r + mitVersion(a.image).replace(/^\//, '');
const cover = (a, cls = '', r = '') => {
  if (a.image) return `<span class="cover cover--bild ${cls}" aria-hidden="true"><img src="${bildPfad(r, a)}" alt="" width="1200" height="675" loading="lazy" decoding="async"></span>`;
  const cl = CLUSTER[a.cluster];
  return `<span class="cover cover--${cl.theme} ${cls}" aria-hidden="true">${grain('cv-' + a.slug)}${isoScene(VARIANTS[hash(a.slug) % VARIANTS.length], { cls: 'iso--cover' })}</span>`;
};
const meta = (a) => `<span class="post__meta"><span class="post__tag">${esc(CLUSTER[a.cluster][a.lang].name)}</span><span>${esc(datumText(a.lang, a.publishedAt))}</span><span>${a.readingTime} ${esc(L[a.lang].min)}</span></span>`;
export const karte = (r, a, { lead = false, d = 0 } = {}) => `<a class="post${lead ? ' post--lead' : ''}" href="${r}${PFAD.artikel(a.lang, a.slug)}" data-reveal${d ? ` style="--d:${d}s"` : ''}>
        ${cover(a, '', r)}
        <span class="post__body">${meta(a)}<span class="post__t">${esc(a.title)}</span>${lead || a.description ? `<span class="post__p">${esc(a.lead || a.description)}</span>` : ''}<span class="post__go">${esc(L[a.lang].read)}${arrow}</span></span>
      </a>`;

function chips(c, r, lang, artikel, aktiv) {
  const mit = CLUSTER_IDS.filter((id) => artikel.some((a) => a.cluster === id));
  const link = (href, t, on) => `<a class="tchip${on ? ' is-on' : ''}" href="${href}"${on ? ' aria-current="page"' : ''}>${esc(t)}</a>`;
  return `<nav class="tchips" aria-label="${esc(L[lang].themen)}">${link(r + PFAD.blog(lang), L[lang].alle, !aktiv)}${mit.map((id) => link(r + PFAD.thema(lang, id), CLUSTER[id][lang].name, aktiv === id)).join('')}</nav>`;
}

export function blogUebersicht(c, r, alle, { cluster, path, altPath }) {
  const lang = c.lang, t = L[lang];
  const liste = alle.artikel.filter((a) => a.lang === lang);
  const zeige = cluster ? liste.filter((a) => a.cluster === cluster) : liste;
  const [erst, ...rest] = zeige;
  const h = cluster ? [CLUSTER[cluster][lang].name + '.', ''] : t.blogH;
  const lead = cluster ? CLUSTER[cluster][lang].satz : t.blogLead;
  const crumb = cluster ? [[c.sub.back, r + (c.home || '')], [t.blog, r + PFAD.blog(lang)], [CLUSTER[cluster][lang].name]] : [[c.sub.back, r + (c.home || '')], [t.blog]];
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
${head(c, r, { crumb, h, lead, extra: chips(c, r, lang, liste, cluster) })}
<section class="posts">
  <div class="wrap">
    ${erst ? karte(r, erst, { lead: true }) : ''}
    <div class="posts__grid posts__grid--3">
      ${rest.map((a, i) => karte(r, a, { d: (i % 3) * 0.06 })).join('\n      ')}
    </div>
    <p class="posts__feed"><a href="${r}${PFAD.feed(lang)}">${esc(t.feed)}</a> · <a href="${r}${PFAD.glossar(lang)}">${esc(t.glossar)}</a></p>
  </div>
</section>
${cta(c, { pin: false })}
</main>
${footer(c, r)}`;
  const title = cluster ? `${CLUSTER[cluster][lang].name} – Blog – PLOTRA` : `${t.blog} – PLOTRA`;
  return page({ c, r, body, title, desc: cluster ? CLUSTER[cluster][lang].satz : t.blogDesc, cls: 'is-sub is-light', altPath, head: canon(path) + `<link rel="alternate" type="application/rss+xml" href="${r}${PFAD.feed(lang)}" title="PLOTRA ${esc(t.blog)}">\n` });
}

function verwandte(a, alle, n = 3) {
  const gleich = alle.artikel.filter((b) => b.lang === a.lang && b.slug !== a.slug);
  const gew = a.relatedPosts.map((k) => gleich.find((b) => b.translationKey === k)).filter(Boolean);
  const rest = gleich.filter((b) => b.cluster === a.cluster && !gew.includes(b)).sort((x, y) => Number(y.pillar) - Number(x.pillar));
  const auff = gleich.filter((b) => !gew.includes(b) && !rest.includes(b));
  return [...gew, ...rest, ...auff].slice(0, n);
}

export function artikelSeite(c, r, a, html, alle, altPath) {
  const lang = a.lang, t = L[lang], cl = CLUSTER[a.cluster][lang];
  const path = PFAD.artikel(lang, a.slug);
  const toc = a.toc.filter((x) => x.ebene === 2);
  // vor der Beta führen die Artikel-Knöpfe zur Warteliste; der Knopftext folgt dem Ziel
  const kontakt = a.cta?.ziel === 'kontakt', ziel = kontakt ? r + (lang === 'de' ? 'kontakt/' : 'en/contact/') : WL(c), knopf = kontakt ? a.cta?.knopf : c.nav.cta;
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
<article class="art">
  <header class="art__head wrap">
    ${crumbs([[t.blog, r + PFAD.blog(lang)], [cl.name, r + PFAD.thema(lang, a.cluster)]])}
    <h1 class="h1 art__h" data-split="hero">${esc(a.title)}</h1>
    <p class="lead art__lead">${esc(a.lead || a.description)}</p>
    ${meta(a)}${a.updatedAt && a.updatedAt !== a.publishedAt ? `<span class="post__meta art__upd">${esc(t.aktualisiert)} ${esc(datumText(lang, a.updatedAt))}</span>` : ''}
  </header>
  <div class="wrap">${a.image ? `<figure class="cover cover--bild cover--wide"><img src="${bildPfad(r, a)}" alt="${esc(a.imageAlt)}" width="1200" height="675" decoding="async" fetchpriority="high"></figure>` : cover(a, 'cover--wide')}</div>
  <div class="art__wrap">
    ${toc.length >= 3 ? `<nav class="art__toc" aria-label="${esc(t.inhalt)}"><p>${esc(t.inhalt)}</p><ol>${toc.map((x) => `<li><a href="#${x.id}">${esc(x.text)}</a></li>`).join('')}</ol></nav>` : '<span></span>'}
    <div class="art__body art__body--mdx">
      ${a.legal ? `<p class="art__note" role="note"><b>§</b><span>${esc(t.recht(datumText(lang, a.updatedAt)))}</span></p>` : ''}
      ${html}
      ${a.cta ? `<aside class="art__cta"><p class="art__cta-t">${esc(a.cta.titel)}</p><p>${esc(a.cta.text)}</p><a class="pill pill--accent" href="${ziel}"><span>${esc(knopf)}</span>${arrow}</a></aside>` : ''}
    </div>
  </div>
</article>
${a.faq.length ? faq(c, a.faq.map((f) => [f.frage, f.antwort]), t.faqH) : ''}
<section class="posts posts--more">
  <div class="wrap">
    <h2 class="h2">${esc(t.more)}</h2>
    <div class="posts__grid posts__grid--3">
      ${verwandte(a, alle).map((b) => karte(r, b)).join('\n      ')}
    </div>
  </div>
</section>
${cta(c, { pin: false })}
</main>
${footer(c, r)}`;
  const ld = ldJson({
    '@context': 'https://schema.org', '@type': 'BlogPosting', headline: a.title, description: a.description, inLanguage: lang,
    datePublished: a.publishedAt, dateModified: a.updatedAt, url: `${SITE}/${path}`, keywords: a.keywords.join(', '),
    author: { '@type': 'Organization', name: 'PLOTRA' }, publisher: { '@type': 'Organization', name: 'PLOTRA', url: SITE },
    ...(a.image ? { image: SITE + a.image } : {}),
  }) + (a.faq.length ? ldJson({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: a.faq.map((f) => ({ '@type': 'Question', name: f.frage, acceptedAnswer: { '@type': 'Answer', text: f.antwort } })) }) : '');
  return page({ c, r, body, title: `${a.title} – PLOTRA`, desc: a.description, cls: 'is-sub is-light', altPath, head: canon(path) + ld });
}

// ---------- Glossar ----------
export function glossarUebersicht(c, r, alle, altPath) {
  const lang = c.lang, t = L[lang];
  const liste = alle.begriffe.filter((b) => b.lang === lang);
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
${head(c, r, { crumb: [[c.sub.back, r + (c.home || '')], [t.glossar]], h: t.glossarH, lead: t.glossarLead })}
<section class="terms">
  <div class="wrap terms__grid">
    ${liste.map((b, i) => `<a class="term" href="${r}${PFAD.begriff(lang, b.slug)}" data-reveal style="--d:${(i % 3) * 0.06}s"><span class="term__t">${esc(b.term)}</span><span class="term__p">${esc(b.short)}</span><span class="post__go">${esc(t.read)}${arrow}</span></a>`).join('\n    ')}
  </div>
</section>
${cta(c, { pin: false })}
</main>
${footer(c, r)}`;
  return page({ c, r, body, title: `${t.glossar} – PLOTRA`, desc: t.glossarDesc, cls: 'is-sub is-light', altPath, head: canon(PFAD.glossar(lang)) });
}

export function begriffSeite(c, r, b, html, alle, altPath) {
  const lang = b.lang, t = L[lang];
  const andere = alle.begriffe.filter((x) => x.lang === lang && x.slug !== b.slug);
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
<article class="art">
  <header class="art__head wrap">
    ${crumbs([[t.glossar, r + PFAD.glossar(lang)], [b.term]])}
    <h1 class="h1 art__h" data-split="hero">${esc(b.title)}</h1>
    <p class="lead art__lead">${esc(b.short)}</p>
    ${b.updatedAt ? `<span class="post__meta"><span>${esc(t.stand)} ${esc(datumText(lang, b.updatedAt))}</span></span>` : ''}
  </header>
  <div class="art__wrap"><span></span>
    <div class="art__body art__body--mdx">
      ${b.legal ? `<p class="art__note" role="note"><b>§</b><span>${esc(t.recht(datumText(lang, b.updatedAt)))}</span></p>` : ''}
      ${html}
    </div>
  </div>
</article>
<section class="posts posts--more">
  <div class="wrap">
    <h2 class="h2">${esc(t.alleBegriffe)}</h2>
    <nav class="tchips tchips--terms">${andere.map((x) => `<a class="tchip" href="${r}${PFAD.begriff(lang, x.slug)}">${esc(x.term)}</a>`).join('')}</nav>
  </div>
</section>
${cta(c, { pin: false })}
</main>
${footer(c, r)}`;
  const ld = ldJson({ '@context': 'https://schema.org', '@type': 'DefinedTerm', name: b.term, description: b.short, inDefinedTermSet: `${SITE}/${PFAD.glossar(lang)}`, url: `${SITE}/${PFAD.begriff(lang, b.slug)}` });
  return page({ c, r, body, title: `${b.title} – ${t.glossar} – PLOTRA`, desc: b.description || b.short, cls: 'is-sub is-light', altPath, head: canon(PFAD.begriff(lang, b.slug)) + ld });
}

// ---------- Themen (Landingpages für Suchbegriffe, nur Deutsch) ----------
export function themaSeite(c, r, th, alle) {
  SPR = c.lang;
  const artikel = th.artikel.map((k) => alle.artikel.find((a) => a.lang === 'de' && (a.translationKey === k || a.slug === k))).filter(Boolean);
  const produkt = th.produkt?.href ? r + th.produkt.href.replace(/^\//, '') : '';
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
${head(c, r, {
  crumb: [[c.sub.back, r], [th.keyword]], h: [th.titel, th.grau], lead: th.satz,
  extra: `<div class="phead__cta"><a class="pill pill--accent pill--lg" href="${WL(c)}"><span>${esc(c.nav.cta)}</span>${arrow}</a>${produkt ? `<a class="pill pill--line pill--lg" href="${produkt}"><span>${esc(L.de.zumProdukt)}: ${esc(th.produkt.name)}</span></a>` : ''}</div>`,
})}
<section class="shots">
  <div class="wrap shots__grid">
    ${th.karten.map((k, i) => `<figure class="shotcard" data-reveal style="--d:${i * 0.08}s"><div class="shotcard__img">${szene(r, k.szene, k.alt)}</div><figcaption><b>${esc(k.titel)}</b><span>${esc(k.text)}</span></figcaption></figure>`).join('\n    ')}
  </div>
</section>
<section class="blocks blocks--light">
  <div class="wrap">
    ${th.punkte.map(([t, tx]) => `<article class="block" data-reveal><span class="block__tag">${esc(th.keyword)}</span><h2 class="block__t">${esc(t)}</h2><p class="block__p">${esc(tx)}</p></article>`).join('\n    ')}
  </div>
</section>
${faq(c, th.fragen, L.de.faqH)}
${artikel.length ? `<section class="posts posts--more"><div class="wrap"><h2 class="h2">${esc(L.de.more)}</h2><div class="posts__grid posts__grid--3">${artikel.map((a) => karte(r, a)).join('')}</div></div></section>` : ''}
${cta(c, { pin: false })}
</main>
${footer(c, r)}`;
  return page({ c, r, body, title: `${th.metaTitel} – PLOTRA`, desc: th.beschreibung, cls: 'is-sub is-light', altPath: 'en/', head: canon(`${th.slug}/`) });
}

// ---------- Produkt ----------
function normal(s) {
  const p = s.panel || {};
  switch (s.type) {
    case 'abstandsflaechen': return { ...s, rows: p.rows, note: p.check, scene: 'abstand' };
    case 'sonne': return { ...s, rows: p.rows, scene: 'schatten' };
    case 'laermregel': return { ...s, items: p.detected?.[1], quote: p.quote, note: p.check, scene: s.scene || 'laerm' };
    case 'raumausschnitte': return { ...s, rows: s.items.map(([n, w]) => [n, w]), items: null, scene: 'mappe/p04' };
    case 'formate': return { ...s, groups: s.groups.map(([g, satz, rows]) => [g, rows.map(([n, f, tx]) => [`${n} · ${f.join(', ')}`, tx])]) };
    case 'variantenvergleich': return { ...s, rows: null, scene: 'vergleich', table: { cols: s.cols, rows: s.rows, caption: s.caption, foot: s.foot } };
    default: return s;
  }
}

function tabelle(t) {
  const kopf = t.cols.map((c) => (Array.isArray(c) ? `<th>${esc(c[0])}<small>${esc(c[1])}${c[2] ? ` · ${esc(c[2])}` : ''}</small></th>` : `<th>${esc(c)}</th>`)).join('') + '<th></th>';
  return `<div class="art__table psec__table"><table>${t.caption ? `<caption>${esc(t.caption)}</caption>` : ''}<thead><tr>${kopf}</tr></thead><tbody>${t.rows.map(([k, a, b, d, hv]) => `<tr${hv ? ' class="is-hot"' : ''}><th>${esc(k)}</th><td>${esc(a)}</td><td>${esc(b)}</td><td>${esc(d)}</td></tr>`).join('')}</tbody></table>${t.foot ? `<p class="psec__foot">${esc(t.foot)}</p>` : ''}</div>`;
}

function abschnitt(r, s0, i) {
  const s = normal(s0);
  const hd = `<h2 class="h2" data-split="lines">${esc(s.h[0])}${s.h[1] ? ` <span class="mute">${esc(s.h[1])}</span>` : ''}</h2>${s.lead ? `<p class="lead" data-reveal>${esc(s.lead)}</p>` : ''}`;
  if (s.type === 'karten') {
    return `<section class="psec"><div class="wrap"><div class="psec__head">${hd}</div><div class="shots__grid shots__grid--${Math.min(s.cards.length, 3)}">${s.cards.map((k, j) => `<figure class="shotcard" data-reveal style="--d:${j * 0.08}s">${k.scene ? `<div class="shotcard__img">${szene(r, k.scene, k.alt)}</div>` : ''}<figcaption><b>${esc(k.t)}</b><span>${esc(k.text ?? '')}</span></figcaption></figure>`).join('')}</div></div></section>`;
  }
  const items = s.items?.length ? `<ul class="psec__items">${s.items.map(([t, tx]) => `<li data-reveal><b>${esc(t)}</b><span>${esc(tx)}</span></li>`).join('')}</ul>` : '';
  const groups = s.groups?.length ? `<div class="psec__groups">${s.groups.map(([g, rows]) => `<div class="psec__group" data-reveal><h3>${esc(g)}<span>${rows.length}</span></h3><ul>${rows.map(([n, d]) => `<li><b>${esc(n)}</b><span>${esc(d)}</span></li>`).join('')}</ul></div>`).join('')}</div>` : '';
  const rows = s.rows?.length ? `<ul class="psec__rows">${s.rows.map(([a, b]) => `<li><span>${esc(a)}</span><b>${esc(b)}</b></li>`).join('')}</ul>` : '';
  const img = s.scene ? `<div class="psec__img" data-reveal>${szene(r, s.scene, s.alt)}</div>` : '';
  const extra = `${s.quote ? `<blockquote class="psec__quote">${esc(s.quote)}</blockquote>` : ''}${s.note ? `<p class="psec__check">${esc(s.note)}</p>` : ''}`;
  const table = s.table ? tabelle(s.table) : '';
  return `<section class="psec${img ? ' psec--split' : ''}${i % 2 ? ' psec--alt' : ''}"><div class="wrap psec__grid"><div class="psec__copy">${hd}${items}${img ? rows : ''}${extra}</div>${img}${groups || table || (!img && rows) ? `<div class="psec__full">${groups}${img ? '' : rows}${table}</div>` : ''}</div></section>`;
}

export function produktSeite(c, r, p, alle, other) {
  const lang = c.lang;
  SPR = lang;
  const weitere = alle.filter((q) => q.key !== p.key);
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
${head(c, r, {
  crumb: [[c.sub.back, r + (c.home || '')], [L[lang].produkt], [p.nav]], h: p.h, lead: p.lead, cls: 'phead--product',
  // Die fünf Produktseiten als Leiste (Mobbin: ClickUp, incident.io), die aktuelle unterstrichen
  nach: `<nav class="ptabs" aria-label="${esc(L[lang].produkt)}">${alle.map((q) => `<a href="${r}${q.slug}"${q.key === p.key ? ' aria-current="page"' : ''}>${esc(q.nav)}</a>`).join('')}</nav>`,
  extra: `<div class="phead__cta"><a class="pill pill--accent pill--lg" href="${WL(c)}"><span>${esc(c.nav.cta)}</span>${arrow}</a></div>${p.hero ? `<div class="phead__shot" data-reveal>${szene(r, p.hero.scene || 'export', p.hero.alt || p.lead)}</div>` : ''}`,
})}
${p.sections.map((s, i) => abschnitt(r, s, i)).join('\n')}
<section class="steps">
  <div class="wrap">
    <h2 class="h2">${esc(L[lang].weitereSchritte)}</h2>
    <div class="steps__row">${weitere.map((q) => `<a class="steps__a" href="${r}${q.slug}"><b>${esc(q.nav)}</b><span>${esc(q.h[0])}</span>${arrow}</a>`).join('')}</div>
  </div>
</section>
${cta(c, { pin: false })}
</main>
${footer(c, r)}`;
  return page({ c, r, body, title: `${p.title} – PLOTRA`, desc: p.desc, cls: 'is-sub is-light', altPath: other.slug, head: canon(p.slug) });
}

// ---------- Kontakt ----------
export function kontaktSeite(c, r, recht, altPath) {
  const de = c.lang === 'de';
  const betreff = de ? 'Grundstück für PLOTRA' : 'Plot for PLOTRA';
  const text = de ? 'Adresse oder Flurstück:\nBundesland:\nWas Sie wissen möchten:\n' : 'Address or parcel:\nGerman state:\nWhat you would like to know:\n';
  const mailto = `mailto:${recht.email}?subject=${encodeURIComponent(betreff)}&body=${encodeURIComponent(text)}`;
  const zeilen = de
    ? [['Adresse oder Flurstück', 'Leipziger Straße 1, Dresden oder 848/a'], ['Bundesland', 'bestimmt die Landesbauordnung, im Beispiel die Sächsische'], ['Ihre Frage', 'Termin für eine Demo']]
    : [['Address or parcel', 'Leipziger Straße 1, Dresden or 848/a'], ['German state', 'sets the building code, Saxony in the example'], ['Your question', 'a date for a demo']];
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
${head(c, r, {
  crumb: [[c.sub.back, r + (c.home || '')], [L[c.lang].kontakt]],
  h: de ? ['Demo an Ihrem Grundstück.', ''] : ['A demo on your plot.', ''],
  lead: de ? 'Schicken Sie uns Adresse oder Flurstück, wir melden uns mit einem Termin.' : 'Send us an address or parcel and we will get back to you with a date.',
  extra: `<p class="phead__mail"><a href="mailto:${recht.email}">${esc(recht.email)}</a></p>`,
})}
<section class="contact">
  <div class="wrap contact__grid">
    <div class="contact__mail" data-reveal>
      <div class="contact__row"><span>${de ? 'An' : 'To'}</span><b>${esc(recht.email)}</b></div>
      <div class="contact__row"><span>${de ? 'Betreff' : 'Subject'}</span><b>${esc(betreff)}</b></div>
      <dl>${zeilen.map(([n, b]) => `<div><dt>${esc(n)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>
      <a class="pill pill--accent pill--lg" href="${mailto}"><span>${de ? 'Mail mit dieser Vorlage öffnen' : 'Open an email with this template'}</span>${arrow}</a>
    </div>
    <div class="contact__side" data-reveal style="--d:.08s">
      <h2 class="h2">${de ? 'Bald selbst ausprobieren.' : 'Try it yourself soon.'}</h2>
      <p class="lead">${de ? 'PLOTRA startet als geschlossene Beta. Von der Adresse bis zur Auswertung läuft alles im Browser.' : 'PLOTRA is launching as a closed beta. Everything from address to review runs in the browser.'}</p>
      <a class="pill pill--line" href="${WL(c)}"><span>${esc(c.nav.cta)}</span>${arrow}</a>
      <address>PLOTRA, ${esc(recht.name)}<br>${esc(recht.strasse)}, ${esc(recht.ort)}</address>
    </div>
  </div>
</section>
</main>
${footer(c, r)}`;
  return page({ c, r, body, title: `${L[c.lang].kontakt} – PLOTRA`, desc: de ? `PLOTRA erreichen: Adresse oder Flurstück an ${recht.email}, wir melden uns mit einem Demo-Termin.` : `Reach PLOTRA: send an address or parcel to ${recht.email} and we will set up a demo.`, cls: 'is-sub is-light', altPath });
}

// ---------- Newsletter ----------
export function newsletterSeite(c, r, altPath) {
  const de = c.lang === 'de';
  const t = de
    ? { h: ['Newsletter.', 'Höchstens einmal im Monat.'], lead: 'Neue Funktionen von PLOTRA und Fachartikel zu Machbarkeitsstudien und Baurecht.', feld: 'E-Mail-Adresse', knopf: 'Anmelden', sendet: 'Wird gesendet …', danke: 'Bitte bestätigen Sie die Anmeldung über den Link in der E-Mail, die wir Ihnen gerade geschickt haben.', fehler: 'Das hat nicht geklappt. Bitte versuchen Sie es später noch einmal.', zuViele: 'Zu viele Anmeldungen in kurzer Zeit. Bitte versuchen Sie es später noch einmal.', hinweis: 'Sie erhalten eine E-Mail zur Bestätigung. Abmelden geht jederzeit über den Link in jeder Ausgabe. Mehr dazu in der', ds: 'Datenschutzerklärung' }
    : { h: ['Newsletter.', 'At most once a month.'], lead: 'New PLOTRA features and articles on feasibility studies and building regulations.', feld: 'Email address', knopf: 'Subscribe', sendet: 'Sending …', danke: 'Please confirm your subscription with the link in the email we just sent you.', fehler: 'That did not work. Please try again later.', zuViele: 'Too many sign-ups in a short time. Please try again later.', hinweis: 'You will receive a confirmation email. You can unsubscribe at any time using the link in every issue. More in our', ds: 'privacy policy (German)' };
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
${head(c, r, { crumb: [[c.sub.back, r + (c.home || '')], ['Newsletter']], h: t.h, lead: t.lead })}
<section class="nl">
  <div class="wrap">
    <form class="nl__form" data-newsletter data-api="${NEWSLETTER_API}" data-lang="${c.lang}" data-sendet="${esc(t.sendet)}" data-danke="${esc(t.danke)}" data-fehler="${esc(t.fehler)}" data-zuviele="${esc(t.zuViele)}">
      <label class="vh" for="nl-mail">${esc(t.feld)}</label>
      <input id="nl-mail" type="email" name="email" required autocomplete="email" placeholder="${esc(t.feld)}">
      <label class="nl__trap" aria-hidden="true">Firma <input type="text" name="firma" tabindex="-1" autocomplete="off"></label>
      <button class="btn btn--main" type="submit"><span>${esc(t.knopf)}</span>${arrow}</button>
    </form>
    <p class="nl__msg" role="status" aria-live="polite"></p>
    <p class="nl__note">${esc(t.hinweis)} <a href="${r}datenschutz/#newsletter">${esc(t.ds)}</a>.</p>
  </div>
</section>
</main>
${footer(c, r)}
<script>
(function () {
  var f = document.querySelector('[data-newsletter]'); if (!f) return;
  var msg = document.querySelector('.nl__msg'), btn = f.querySelector('button span'), txt = btn.textContent;
  f.addEventListener('submit', function (e) {
    e.preventDefault(); btn.textContent = f.dataset.sendet; msg.textContent = '';
    var firma = f.firma.value, daten = { email: f.email.value.trim(), lang: f.dataset.lang };
    if (firma) daten.firma = firma;
    fetch(f.dataset.api + '/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(daten) })
      .then(function (r) { if (r.ok) { f.hidden = true; msg.textContent = f.dataset.danke; } else { msg.textContent = r.status === 429 ? f.dataset.zuviele : f.dataset.fehler; } })
      .catch(function () { msg.textContent = f.dataset.fehler; })
      .finally(function () { btn.textContent = txt; });
  });
})();
</script>`;
  return page({ c, r, body, title: 'Newsletter – PLOTRA', desc: t.lead, cls: 'is-sub is-light', altPath });
}

// ---------- Warteliste (Ziel aller Knöpfe vor der Closed Beta) ----------
// Konzept 10.12. (3), Variante A „Ein Feld“: Überschrift, ein großes E-Mail-Feld, die Rolle als Wörter zum
// Antippen („Anderes“ öffnet ein eigenes Feld), das Grundstück nur auf Wunsch. Darunter die FAQ (Ziel von #faq).
export function wartelisteSeite(c, r, altPath) {
  const de = c.lang === 'de';
  const t = de
    ? { titel: 'Warteliste', h: 'Auf die Warteliste.',
        lead: 'PLOTRA startet als geschlossene Beta. Wir laden in kleinen Runden ein, zuerst alle, die schon ein bestimmtes Grundstück prüfen wollen.',
        mail: 'Ihre E-Mail-Adresse', knopf: 'Vormerken', rolleL: 'Ich arbeite in',
        rollen: ['Projektentwicklung', 'Architektur', 'Kommune', 'Wohnungswirtschaft'], anderes: 'Anderes', frei: 'Ihr Bereich',
        auf: 'Grundstück angeben', grund: 'Adresse oder Vorhaben',
        hinweis: 'Wir schreiben Ihnen nur zur Beta.', ds: 'Datenschutz',
        danke: 'Vorgemerkt. Bitte bestätigen Sie noch den Link, den wir Ihnen gerade geschickt haben.',
        fehler: 'Das hat nicht geklappt. Bitte versuchen Sie es später noch einmal.',
        zuViele: 'Gerade melden sich sehr viele an. Bitte versuchen Sie es in ein paar Minuten noch einmal.' }
    : { titel: 'Waitlist', h: 'Join the waitlist.',
        lead: 'PLOTRA is launching as a closed beta. We invite people in small rounds, starting with those who already have a specific plot to test.',
        mail: 'Your email address', knopf: 'Join', rolleL: 'I work in',
        rollen: ['Development', 'Architecture', 'Municipality', 'Housing'], anderes: 'Other', frei: 'Your field',
        auf: 'Add a plot', grund: 'Address or project',
        hinweis: 'We only email you about the beta.', ds: 'Privacy',
        danke: 'You’re on the list once you confirm. We just sent you the link.',
        fehler: 'That didn’t work. Please try again later.',
        zuViele: 'Lots of sign-ups right now. Please try again in a few minutes.' };
  const rolle = (x, frei) => `<label><input type="radio" name="rolle" value="${esc(x)}"${frei ? ' data-frei' : ''}><span>${esc(x)}</span></label>`;
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
<section class="wr">
  <div class="wrap wr__a">
    <h1 class="h1" data-split="hero">${esc(t.h)}</h1>
    <p class="lead">${esc(t.lead)}</p>
    <form class="wr__form" data-warteliste data-api="${WARTELISTE_API}" data-lang="${c.lang}" data-danke="${esc(t.danke)}" data-fehler="${esc(t.fehler)}" data-zuviele="${esc(t.zuViele)}" novalidate>
      <div class="wr__zeile">
        <label class="wr__gross"><span class="vh">${esc(t.mail)}</span><input type="email" name="email" required autocomplete="email" placeholder="${esc(t.mail)}"></label>
        <button class="wr__pfeil" type="submit"><span class="vh">${esc(t.knopf)}</span>${arrow}</button>
      </div>
      <fieldset class="wr__rollen"><legend class="vh">${esc(t.rolleL)}</legend>${t.rollen.map((x) => rolle(x)).join('')}${rolle(t.anderes, true)}<label class="wr__frei" hidden><span class="vh">${esc(t.frei)}</span><input type="text" name="rolleFrei" maxlength="80" autocomplete="organization-title" placeholder="${esc(t.frei)}"></label></fieldset>
      <div class="wr__mehr" hidden><label><span class="vh">${esc(t.auf)}</span><input type="text" name="grundstueck" maxlength="300" autocomplete="off" placeholder="${esc(t.grund)}"></label></div>
      <input type="hidden" name="quelle" value="">
      <label class="nl__trap" aria-hidden="true">Firma <input type="text" name="firma" tabindex="-1" autocomplete="off"></label>
      <div class="wr__fuss"><p class="wr__note">${esc(t.hinweis)} <a href="${r}datenschutz/">${esc(t.ds)}</a></p><button type="button" class="wr__auf">${esc(t.auf)}</button></div>
    </form>
    <p class="wr__msg" role="status" aria-live="polite"></p>
  </div>
</section>
${faq(c, c.faq.items, c.faq.h)}
</main>
${footer(c, r)}
<script>
(function () {
  var f = document.querySelector('[data-warteliste]'); if (!f) return;
  var msg = document.querySelector('.wr__msg'), knopf = f.querySelector('[type=submit]');
  var auf = f.querySelector('.wr__auf'), mehr = f.querySelector('.wr__mehr'), frei = f.querySelector('.wr__frei');
  var zeigen = function () { mehr.hidden = false; auf.hidden = true; };
  // Eingabe aus dem Hero, dem Ablauf oder dem Assistenten mitnehmen (?q=…&von=…)
  var u = new URLSearchParams(location.search), q = (u.get('q') || '').trim().slice(0, 300);
  if (q) { f.grundstueck.value = q; zeigen(); }
  f.quelle.value = (u.get('von') || (q ? 'eingabe' : 'knopf')).slice(0, 60);
  auf.addEventListener('click', function () { zeigen(); f.grundstueck.focus(); });
  f.addEventListener('change', function (e) {
    if (e.target.name !== 'rolle') return;
    var an = e.target.hasAttribute('data-frei'); frei.hidden = !an; if (an) f.rolleFrei.focus();
  });
  f.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!f.email.checkValidity()) { f.email.focus(); f.email.reportValidity(); return; }
    knopf.disabled = true; msg.textContent = '';
    var daten = { email: f.email.value.trim(), lang: f.dataset.lang, quelle: f.quelle.value };
    var r = f.querySelector('[name=rolle]:checked');
    if (r) daten.rolle = r.hasAttribute('data-frei') && f.rolleFrei.value.trim() ? f.rolleFrei.value.trim() : r.value;
    if (f.grundstueck.value.trim()) daten.grundstueck = f.grundstueck.value.trim();
    if (f.firma.value) daten.firma = f.firma.value;
    fetch(f.dataset.api + '/anmelden', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(daten) })
      .then(function (res) {
        if (res.ok) { f.classList.add('is-weg'); msg.classList.add('is-fertig'); msg.textContent = f.dataset.danke; }
        else { msg.textContent = res.status === 429 ? f.dataset.zuviele : f.dataset.fehler; }
      })
      .catch(function () { msg.textContent = f.dataset.fehler; })
      .finally(function () { knopf.disabled = false; });
  });
  if (q) f.email.focus();
})();
</script>`;
  return page({ c, r, body, title: `${t.titel} – PLOTRA`, desc: t.lead, cls: 'is-sub is-light', altPath });
}

// Alte Preisseite: vorerst offline, leitet zur Warteliste (nicht in der Sitemap)
export function umleitung(ziel) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="robots" content="noindex"><link rel="canonical" href="${ziel}"><meta http-equiv="refresh" content="0; url=${ziel}"><title>PLOTRA</title></head><body><a href="${ziel}">${ziel}</a></body></html>`;
}

// ---------- Rechtliches (nur Deutsch, Angaben aus inhalt/recht.json) ----------
export function rechtSeite(c, r, art, recht) {
  const mail = recht.email ? `<a href="mailto:${esc(recht.email)}">${esc(recht.email)}</a>` : 'E-Mail-Adresse folgt';
  const adr = `${esc(recht.name)}, ${esc(recht.strasse)}, ${esc(recht.ort)}`;
  const html = art === 'impressum'
    ? `<h2>Angaben gemäß § 5 DDG</h2>
<p>${esc(recht.name)}<br>${esc(recht.strasse)}<br>${esc(recht.ort)}<br>${esc(recht.land)}</p>
<h2>Kontakt</h2>
<p>E-Mail: ${mail}${recht.telefon ? `<br>Telefon: ${esc(recht.telefon)}` : ''}</p>
${recht.ustId ? `<h2>Umsatzsteuer-ID</h2><p>Umsatzsteuer-Identifikationsnummer gemäß § 27 a Umsatzsteuergesetz: ${esc(recht.ustId)}</p>` : ''}
<h2>Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV</h2>
<p>${adr}</p>
<h2 id="quellen">Quellen</h2>
<p>Zahlen auf der Startseite. Fertiggestellte Wohnungen 2025: Statistisches Bundesamt, Pressemitteilung Nr. 174 vom 22. Mai 2026. Ziel von 400.000 Wohnungen je Jahr: Koalitionsvertrag 2021. Bau-Turbo: Gesetz zur Beschleunigung des Wohnungsbaus, § 246e BauGB, in Kraft seit 30. Oktober 2025.</p>
<h2>Verbraucherstreitbeilegung</h2>
<p>Wir sind nicht bereit und nicht verpflichtet, an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teilzunehmen.</p>`
    : `<p>Diese Erklärung gilt für die Website plotra.ai. Für die Anwendung unter app.plotra.ai gilt eine eigene Datenschutzerklärung, die dort abrufbar ist.</p>
<h2>1. Verantwortlicher</h2>
<p>${adr}, ${esc(recht.land)}<br>E-Mail: ${mail}</p>
<h2>2. Was diese Website nicht tut</h2>
<p>Die Website setzt keine Cookies, verwendet keine Analyse- oder Werbedienste und bindet keine Inhalte von Drittanbietern ein. Daten werden nur übertragen, wenn Sie selbst etwas absenden (Newsletter-Anmeldung, siehe Abschnitt 5). Schriften und Skripte werden von unserem eigenen Server geladen, nicht von externen Diensten.</p>
<h2>3. Bereitstellung der Website und Server-Protokolle</h2>
<p>Die Website wird bei der IONOS SE, Elgendorfer Str. 57, 56410 Montabaur, gehostet. Beim Aufruf der Seiten verarbeitet der Server technisch notwendige Daten, die Ihr Browser übermittelt: IP-Adresse, Datum und Uhrzeit des Abrufs, aufgerufene Seite, übertragene Datenmenge, Referrer-URL sowie Browser und Betriebssystem. Diese Daten werden benötigt, um die Website auszuliefern und ihre Sicherheit zu gewährleisten (z. B. zur Abwehr von Angriffen). Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO; unser berechtigtes Interesse liegt im sicheren und stabilen Betrieb der Website. Die Protokolle werden vom Hoster nach kurzer Zeit gelöscht oder anonymisiert. Mit dem Hoster besteht ein Vertrag zur Auftragsverarbeitung nach Art. 28 DSGVO.</p>
<h2>4. Kontakt per E-Mail</h2>
<p>Wenn Sie uns per E-Mail schreiben, verarbeiten wir Ihre Angaben, um Ihre Anfrage zu beantworten. Rechtsgrundlage ist Art. 6 Abs. 1 lit. b DSGVO, soweit die Anfrage einen Vertrag betrifft, sonst Art. 6 Abs. 1 lit. f DSGVO. Die Daten werden gelöscht, sobald sie für die Bearbeitung nicht mehr erforderlich sind und keine gesetzlichen Aufbewahrungspflichten bestehen.</p>
<h2 id="newsletter">5. Newsletter</h2>
<p>Wenn Sie sich für den Newsletter anmelden, schicken wir Ihnen gelegentlich Neuigkeiten zu PLOTRA und Fachartikel per E-Mail. Rechtsgrundlage ist Ihre Einwilligung (Art. 6 Abs. 1 lit. a DSGVO). Die Anmeldung sendet Ihre E-Mail-Adresse und die Sprache der Seite an unseren App-Server (Hosting bei der netcup GmbH, Daimlerstraße 25, 76185 Karlsruhe, Auftragsverarbeitung nach Art. 28 DSGVO); Ihre IP-Adresse wird dabei nur kurzzeitig zur Begrenzung von Missbrauch verwendet und nicht gespeichert.</p>
<p>Wir nutzen das Double-Opt-in-Verfahren: Sie erhalten zunächst eine E-Mail mit einem Bestätigungslink, erst danach sind Sie angemeldet. Zum Nachweis speichern wir den Zeitpunkt der Anmeldung und der Bestätigung. Unbestätigte Anmeldungen löschen wir nach 30 Tagen.</p>
<p>Sie können die Einwilligung jederzeit widerrufen, über den Abmeldelink in jeder Ausgabe oder per E-Mail. Nach einer Abmeldung bewahren wir Ihre Adresse mit den Zeitpunkten von Anmeldung und Abmeldung auf, um die frühere Einwilligung belegen zu können (Art. 6 Abs. 1 lit. f DSGVO). Setzen wir für den Versand einen Dienstleister ein, geschieht das auf Grundlage eines Vertrags zur Auftragsverarbeitung (Art. 28 DSGVO); er wird dann hier genannt.</p>
<h2>6. Ihre Rechte</h2>
<p>Sie haben das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) und Widerspruch gegen Verarbeitungen auf Grundlage von Art. 6 Abs. 1 lit. f DSGVO (Art. 21). Wenden Sie sich dazu an die oben genannte E-Mail-Adresse.</p>
<p>Sie können sich außerdem bei einer Datenschutz-Aufsichtsbehörde beschweren, zum Beispiel bei der Sächsischen Datenschutz- und Transparenzbeauftragten, Devrientstraße 5, 01067 Dresden.</p>
<h2>7. Änderungen</h2>
<p>Wir passen diese Erklärung an, wenn sich die Website oder die Rechtslage ändert.</p>`;
  const titel = art === 'impressum' ? 'Impressum' : 'Datenschutz';
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
<article class="art">
  <header class="art__head wrap">
    ${crumbs([[c.sub.back, r], [titel]])}
    <h1 class="h1 art__h" data-split="hero">${titel}</h1>
    ${art === 'datenschutz' ? `<span class="post__meta"><span>Stand ${esc(recht.stand)}</span></span>` : ''}
  </header>
  <div class="art__wrap"><span></span><div class="art__body art__body--mdx">${html}</div></div>
</article>
</main>
${footer(c, r)}`;
  return page({ c, r, body, title: `${titel} – PLOTRA`, desc: `${titel} von PLOTRA.`, cls: 'is-sub is-light', altPath: 'en/' });
}

// ---------- 404 (eine Seite für beide Sprachen, absolute Wege) ----------
// Konzept 10.12. (2): „Nicht im Kataster“. Die falsche Adresse steht in einem Suchfeld wie der
// Adresssuche der App; darunter sofort die ähnlichsten echten Seiten (Trigramm-Ähnlichkeit über Pfad
// und Titel aller Seiten). Tippen filtert live, Enter öffnet den ersten Treffer. Sprache nach Pfad (/en/…).
export function fehlerSeite(c, index) {
  const r = '/';
  const sp = {
    de: { status: '404', h: ['Diese Adresse', 'steht in keinem Kataster.'], lead: 'Die Seite gibt es nicht oder nicht mehr. Vielleicht ist es eine von diesen:', feld: 'Seite suchen', treffer: 'Ähnliche Seiten', keine: 'Nichts Passendes. Zur Startseite?', start: 'Zur Startseite', home: '/' },
    en: { status: '404', h: ['This address', 'is not in any land register.'], lead: 'The page does not exist, or no longer does. Maybe it is one of these:', feld: 'Search pages', treffer: 'Similar pages', keine: 'Nothing similar. Back to home?', start: 'Back to home', home: '/en/' },
  };
  const such = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 10.5 14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
  const body = `${header(c, r)}
<main id="inhalt" class="main main--sub main--light">
<section class="nf3 phead">
  <div class="field field--page" aria-hidden="true">${grain('nf')}</div>
  <div class="wrap nf3__wrap">
    <p class="nf3__num" aria-hidden="true">404</p>
    <h1 class="h1 phead__h" data-t="h">${esc(sp.de.h[0])} <span class="mute">${esc(sp.de.h[1])}</span></h1>
    <p class="lead phead__lead" data-t="lead">${esc(sp.de.lead)}</p>
    <form class="nf3__such" role="search" action="/" method="get">
      <label class="vh" for="nf-q" data-t="feld">${esc(sp.de.feld)}</label>
      <span class="nf3__lupe">${such}</span>
      <input id="nf-q" type="text" autocomplete="off" spellcheck="false" aria-controls="nf-liste">
      <a class="addr__go" href="/" data-t-href="home" aria-label="${esc(sp.de.start)}">${arrow}</a>
    </form>
    <ol class="nf3__liste" id="nf-liste" aria-live="polite"></ol>
  </div>
</section>
</main>
${footer(c, r)}
<script id="nf-index" type="application/json">${JSON.stringify(index).replace(/</g, '\\u003c')}</script>
<script>
(function () {
  var T = ${JSON.stringify(sp).replace(/</g, '\\u003c')};
  var p = location.pathname, en = p === '/en' || p.indexOf('/en/') === 0, t = en ? T.en : T.de;
  if (en) {
    document.documentElement.lang = 'en'; document.title = 'Page not found – PLOTRA';
    document.querySelector('[data-t="h"]').innerHTML = t.h[0] + ' <span class="mute">' + t.h[1] + '</span>';
    document.querySelector('[data-t="lead"]').textContent = t.lead;
    document.querySelector('[data-t="feld"]').textContent = t.feld;
    var go = document.querySelector('[data-t-href]'); go.href = t.home; go.setAttribute('aria-label', t.start);
  }
  var index = JSON.parse(document.getElementById('nf-index').textContent).filter(function (s) { return (s.p.indexOf('en/') === 0) === en; });
  var input = document.getElementById('nf-q'), liste = document.getElementById('nf-liste');
  // Suchwörter aus der falschen Adresse: /produkt/grundrise/ → „produkt grundrise“
  var start = decodeURIComponent(p).replace(/\\.html?$/, '').replace(/^\\/(en\\/)?/, '').replace(/[\\/_\\-.]+/g, ' ').trim();
  input.value = start; input.placeholder = t.feld;
  function norm(s) { return (' ' + s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ') + ' '); }
  function tri(s) { var m = {}; for (var i = 0; i < s.length - 2; i++) m[s.substr(i, 3)] = 1; return m; }
  index.forEach(function (s) { s.k = tri(norm(s.t + ' ' + s.p)); s.n = Object.keys(s.k).length; });
  function zeigen() {
    var q = norm(input.value), qt = tri(q), qn = Object.keys(qt).length, treffer;
    if (qn < 2) treffer = index.filter(function (s) { return s.top; });
    else treffer = index.map(function (s) { var g = 0; for (var k in qt) if (s.k[k]) g++; return { s: s, w: g / Math.sqrt(qn * s.n) }; })
      .filter(function (x) { return x.w > 0.12; }).sort(function (a, b) { return b.w - a.w; }).slice(0, 6).map(function (x) { return x.s; });
    liste.innerHTML = treffer.length ? treffer.map(function (s, i) {
      return '<li><a href="/' + s.p + '"' + (i === 0 ? ' class="is-erster"' : '') + '><span class="nf3__t"></span><span class="nf3__p">/' + s.p + '</span></a></li>';
    }).join('') : '<li class="nf3__keine"><a href="' + t.home + '">' + t.keine + '</a></li>';
    treffer.forEach(function (s, i) { liste.children[i].querySelector('.nf3__t').textContent = s.t; });
  }
  input.addEventListener('input', zeigen);
  input.form.addEventListener('submit', function (e) { e.preventDefault(); var a = liste.querySelector('a'); if (a) location.href = a.href; });
  zeigen();
})();
</script>`;
  return page({ c, r, body, title: 'Seite nicht gefunden – PLOTRA', desc: 'Seite nicht gefunden.', cls: 'is-sub is-light', altPath: 'en/', head: '<meta name="robots" content="noindex">\n' });
}
