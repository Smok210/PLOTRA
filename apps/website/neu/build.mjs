// Erzeugt die ganze Website nach apps/website/out/ (statisch, für den Webspace).
// Aufruf: node neu/build.mjs  (aus apps/website; npm run build tut das).
// Inhalte aus dem Redaktionssystem: inhalt/blog, inhalt/glossar, inhalt/recht.json (Keystatic), Themen aus inhalt/themen.ts.
import { mkdirSync, writeFileSync, rmSync, cpSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { brotliCompressSync, gzipSync, constants as Z } from 'node:zlib';
import { CSS_LISTE, JS_LISTE } from './src/buendel.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { content } from './src/content.mjs';
import { homePage, subPage } from './src/templates.mjs';
import { extra } from './src/extra.mjs';
import { pv } from './src/problem.mjs';
import { ladeInhalte, renderMdx, PFAD, CLUSTER, CLUSTER_IDS } from './src/inhalt.mjs';
import { PRODUKT } from './src/produkt.mjs';
import {
  L, SITE, blogUebersicht, artikelSeite, glossarUebersicht, begriffSeite, themaSeite, produktSeite,
  kontaktSeite, newsletterSeite, wartelisteSeite, umleitung, rechtSeite, fehlerSeite,
} from './src/seiten.mjs';

const neu = dirname(fileURLToPath(import.meta.url));
const website = join(neu, '..');
const OUT = process.env.PLOTRA_OUT || join(website, 'out');
const { THEMEN } = await import(join(website, 'inhalt/themen.ts'));
const alle = ladeInhalte(join(website, 'inhalt'));
const { recht } = alle;

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const seiten = [];
const tiefe = (p) => '../'.repeat(p.split('/').filter(Boolean).length);
const out = (path, html, { sitemap = true } = {}) => {
  const file = join(OUT, path, 'index.html');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
  if (sitemap) seiten.push(path);
  // Titel für die Suche auf der 404-Seite
  const m = /<title>([^<]*)<\/title>/.exec(html);
  if (sitemap && m) titel.push({ p: path, t: m[1].replace(/\s+[–-]\s+PLOTRA$/, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"') });
};
const titel = [];

// ---------- Inhalte verknüpfen: Preise, Blog, Fußzeile, Kontaktadresse ----------
for (const lang of ['de', 'en']) {
  const c = content[lang], x = extra[lang], t = L[lang], de = lang === 'de';
  c.pricing = x.pricing; c.blog = x.blog; c.pv = pv[lang];
  c.faq.mail = recht.email;
  // Preise vorerst offline (Nutzer 7.12.: erst Warteliste, dann Closed Beta)
  const prod = PRODUKT[lang];
  // Menü: drei Klappfelder (Konzept 10.12. nach Mobbin/Jasper): Produkt, Für wen, Ressourcen
  const fuerWen = c.nav.items.find((it) => it.panel);
  c.nav.items = [
    { label: t.produkt, href: '#so-funktionierts', panel: 'produkt' },
    { label: fuerWen.label, href: fuerWen.href, panel: 'wer' },
    { label: t.ressourcen, href: x.blog.slug + '/', page: true, panel: 'res' },
  ];
  c.nav.produkt = prod.map((p) => ({ label: p.nav, href: p.slug.replace(/^en\//, ''), text: p.h.filter(Boolean).join(' ') }));
  c.nav.res = [
    { label: x.nav.blog, href: x.blog.slug + '/', text: de ? 'Artikel zu Machbarkeit, Baurecht und Grundrissen.' : 'Articles on feasibility, zoning and floor plans.' },
    { label: t.glossar, href: de ? 'glossar/' : 'glossary/', text: de ? 'Begriffe von GRZ bis Wohnungsmix.' : 'Terms from FAR to unit mix.' },
    { label: t.newsletter, href: 'newsletter/', text: de ? 'Höchstens einmal im Monat.' : 'At most once a month.' },
    { label: t.kontakt, href: de ? 'kontakt/' : 'contact/', text: de ? 'Demo an Ihrem Grundstück.' : 'A demo on your plot.' },
  ];
  c.nav.themen = de ? THEMEN.map((th) => ({ label: th.titel, href: th.slug + '/' })) : [];
  c.footer.cols = [
    { h: t.produkt, links: prod.map((p) => [p.nav, '~' + p.slug.replace(/^en\//, '')]).concat([[de ? 'Warteliste' : 'Waitlist', '~' + (de ? 'warteliste/' : 'waitlist/')]]) },
    c.footer.cols[1],
    { h: t.ressourcen, links: [[x.nav.blog, '~blog/'], [t.glossar, '~' + (de ? 'glossar/' : 'glossary/')], [t.newsletter, '~newsletter/'], ['FAQ', '~' + (de ? 'warteliste/' : 'waitlist/') + '#faq']] },
    { h: 'PLOTRA', links: [[t.kontakt, '~' + (de ? 'kontakt/' : 'contact/')], [de ? 'Impressum' : 'Imprint', '/impressum/'], [de ? 'Datenschutz' : 'Privacy', '/datenschutz/']] },
  ];
}

// ---------- Seiten der neuen Website ----------
for (const lang of ['de', 'en']) {
  const c = content[lang], other = content[lang === 'de' ? 'en' : 'de'];
  out(c.home, homePage(c, tiefe(c.home)));
  for (const key of Object.keys(c.sub.pages)) {
    const p = join(c.home, c.sub.pages[key].slug);
    out(p, subPage(c, tiefe(p), key, other));
  }
  // Preisseite offline: alte Adresse leitet zur Warteliste
  const pp = join(c.home, c.pricing.slug), wp = lang === 'de' ? 'warteliste/' : 'en/waitlist/';
  out(pp, umleitung('/' + wp), { sitemap: false });
  out(wp, wartelisteSeite(c, tiefe(wp), lang === 'de' ? 'en/waitlist/' : 'warteliste/'));
}

// ---------- Blog ----------
const gegen = (a) => alle.artikel.find((b) => b.lang !== a.lang && b.translationKey === a.translationKey);
for (const lang of ['de', 'en']) {
  const c = content[lang], o = lang === 'de' ? 'en' : 'de';
  out(PFAD.blog(lang), blogUebersicht(c, tiefe(PFAD.blog(lang)), alle, { path: PFAD.blog(lang), altPath: PFAD.blog(o) }));
  for (const id of CLUSTER_IDS) {
    if (!alle.artikel.some((a) => a.lang === lang && a.cluster === id)) continue;
    const p = PFAD.thema(lang, id);
    const hatO = alle.artikel.some((a) => a.lang === o && a.cluster === id);
    out(p, blogUebersicht(c, tiefe(p), alle, { cluster: id, path: p, altPath: hatO ? PFAD.thema(o, id) : PFAD.blog(o) }));
  }
  for (const a of alle.artikel.filter((x) => x.lang === lang)) {
    const p = PFAD.artikel(lang, a.slug), r = tiefe(p), g = gegen(a);
    out(p, artikelSeite(c, r, a, await renderMdx(a, alle, r), alle, g ? PFAD.artikel(o, g.slug) : PFAD.blog(o)));
  }
  // Glossar
  out(PFAD.glossar(lang), glossarUebersicht(c, tiefe(PFAD.glossar(lang)), alle, PFAD.glossar(o)));
  for (const b of alle.begriffe.filter((x) => x.lang === lang)) {
    const p = PFAD.begriff(lang, b.slug), r = tiefe(p);
    const g = alle.begriffe.find((x) => x.lang === o && x.translationKey === b.translationKey);
    out(p, begriffSeite(c, r, b, await renderMdx(b, alle, r), alle, g ? PFAD.begriff(o, g.slug) : PFAD.glossar(o)));
  }
  // Produkt
  PRODUKT[lang].forEach((p, i) => out(p.slug, produktSeite(c, tiefe(p.slug), p, PRODUKT[lang], PRODUKT[o][i])));
  // Kontakt, Newsletter
  const kp = lang === 'de' ? 'kontakt/' : 'en/contact/', np = lang === 'de' ? 'newsletter/' : 'en/newsletter/';
  out(kp, kontaktSeite(c, tiefe(kp), recht, lang === 'de' ? 'en/contact/' : 'kontakt/'));
  out(np, newsletterSeite(c, tiefe(np), lang === 'de' ? 'en/newsletter/' : 'newsletter/'));
}

// Themen (Suchbegriffe, nur Deutsch), Rechtliches, 404
for (const th of THEMEN) out(`${th.slug}/`, themaSeite(content.de, '../', th, alle));
out('impressum/', rechtSeite(content.de, '../', 'impressum', recht));
out('datenschutz/', rechtSeite(content.de, '../', 'datenschutz', recht));
writeFileSync(join(OUT, '404.html'), fehlerSeite(content.de, titel.map((s) => ({ ...s, top: /^(en\/)?(produkt|product)\/[^/]+\/$|^(en\/)?$|^(en\/)?(blog|warteliste|waitlist)\/$/.test(s.p) || undefined }))));

// ---------- Dateien ----------
cpSync(join(neu, 'assets'), join(OUT, 'assets'), { recursive: true });
if (existsSync(join(website, 'public/img/blog'))) cpSync(join(website, 'public/img/blog'), join(OUT, 'img/blog'), { recursive: true });
if (existsSync(join(website, 'public/img/app/sonne-buehne.jpg'))) cpSync(join(website, 'public/img/app/sonne-buehne.jpg'), join(OUT, 'img/app/sonne-buehne.jpg'));
writeFileSync(
  join(OUT, 'assets/img/favicon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#131919"/><g fill="#DDE6E3" transform="translate(4 4) scale(.75)">${[0, 90, 180, 270]
    .map((a) => `<path d="M17.2 14.8V1L20.4 11.6L31 14.8Z" transform="rotate(${a} 16 16)"/>`)
    .join('')}</g></svg>`
);

// Bündel: alle Stile und alle klassischen Skripte je in einer Datei (Reihenfolge wie vorher einzeln, siehe src/buendel.mjs)
const A = join(OUT, 'assets');
writeFileSync(join(A, 'css/plotra.css'), CSS_LISTE.map((f) => `/* ${f} */\n` + readFileSync(join(A, 'css', f), 'utf8')).join('\n'));
writeFileSync(join(A, 'js/plotra.js'), JS_LISTE.map((f) => `/* ${f} */\n` + readFileSync(join(A, f), 'utf8').replace(/\/\/# sourceMappingURL=\S+\s*$/, '')).join('\n;\n'));

// Feeds
const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
for (const lang of ['de', 'en']) {
  const liste = alle.artikel.filter((a) => a.lang === lang).slice(0, 30);
  writeFileSync(join(OUT, PFAD.feed(lang)), `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>PLOTRA ${x(L[lang].blog)}</title><link>${SITE}/${PFAD.blog(lang)}</link><description>${x(L[lang].blogLead)}</description><language>${lang}</language>
<atom:link href="${SITE}/${PFAD.feed(lang)}" rel="self" type="application/rss+xml"/>
${liste.map((a) => `<item><title>${x(a.title)}</title><link>${SITE}/${PFAD.artikel(lang, a.slug)}</link><guid>${SITE}/${PFAD.artikel(lang, a.slug)}</guid><pubDate>${new Date(a.publishedAt + 'T08:00:00Z').toUTCString()}</pubDate><description>${x(a.description)}</description></item>`).join('\n')}
</channel></rss>
`);
}

// Sitemap, robots
writeFileSync(join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${seiten.map((p) => `<url><loc>${SITE}/${p.replace(/^\/+/, '')}${p && !p.endsWith('/') ? '/' : ''}</loc></url>`).join('\n')}
</urlset>
`);
writeFileSync(join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);

// .htaccess: Regeln des Webspace + Weiterleitungen der alten Adressen
const weiter = [
  ['^de/blog/thema/([^/]+)/?$', '/blog/thema/$1/'], ['^de/blog/seite/', '/blog/'], ['^de/blog/(.*)$', '/blog/$1'],
  ['^de/glossar/(.*)$', '/glossar/$1'],
  ['^en/blog/thema/([^/]+)/?$', '/en/blog/topic/$1/'], ['^en/blog/seite/', '/en/blog/'],
  ['^loesungen/architekturbueros/?$', '/architekturbueros/'], ['^loesungen/projektentwicklung/?$', '/projektentwicklung/'],
  ['^loesungen/stadtplanung-kommunen/?$', '/kommunen/'], ['^loesungen/?$', '/#fuer-wen'],
  ['^en/solutions/architects/?$', '/en/architects/'], ['^en/solutions/developers/?$', '/en/developers/'],
  ['^en/solutions/municipalities/?$', '/en/municipalities/'], ['^en/solutions/?$', '/en/'],
  ['^unternehmen/kontakt/?$', '/kontakt/'], ['^unternehmen/?$', '/kontakt/'], ['^produkt/?$', '/produkt/grundstueck/'], ['^en/product/?$', '/en/product/plot/'],
];
writeFileSync(join(OUT, '.htaccess'), `# PLOTRA Website (statisch, aus apps/website/neu/build.mjs) – Apache bei IONOS
RewriteEngine On

# immer HTTPS, ohne www
RewriteCond %{HTTPS} off [OR]
RewriteCond %{HTTP_HOST} ^www\\. [NC]
RewriteRule ^ https://plotra.ai%{REQUEST_URI} [R=301,L]

RewriteRule ^de/?$ / [R=301,L]
RewriteRule ^en$ /en/ [R=301,L]

# alte Adressen der Next.js-Website (bis 7.12.2026)
${weiter.map(([a, b]) => `RewriteRule ${a} ${b} [R=301,L,NE]`).join('\n')}

ErrorDocument 404 /404.html
AddType application/rss+xml .xml

# Vorkomprimierte Fassungen (build.mjs legt .br und .gz neben js/css/svg/json/bin unter assets/)
AddEncoding br .br
AddEncoding gzip .gz
RemoveLanguage .br
RewriteCond %{HTTP:Accept-Encoding} \\bbr\\b
RewriteCond %{REQUEST_FILENAME}.br -f
RewriteRule ^(assets/.+\\.(?:js|css|svg|json|bin))$ /$1.br [L,E=no-gzip:1]
RewriteCond %{HTTP:Accept-Encoding} \\bgzip\\b
RewriteCond %{REQUEST_FILENAME}.gz -f
RewriteRule ^(assets/.+\\.(?:js|css|svg|json|bin))$ /$1.gz [L,E=no-gzip:1]
<FilesMatch "\\.js\\.(br|gz)$">
  ForceType text/javascript
</FilesMatch>
<FilesMatch "\\.css\\.(br|gz)$">
  ForceType text/css
</FilesMatch>
<FilesMatch "\\.svg\\.(br|gz)$">
  ForceType image/svg+xml
</FilesMatch>
<FilesMatch "\\.json\\.(br|gz)$">
  ForceType application/json
</FilesMatch>
<FilesMatch "\\.bin\\.(br|gz)$">
  ForceType application/octet-stream
</FilesMatch>

<IfModule mod_headers.c>
  # Vorabversion: nicht in Suchmaschinen aufnehmen (bei Freigabe entfernen)
  Header always set X-Robots-Tag "noindex, nofollow"
  Header always set Strict-Transport-Security "max-age=31536000"
  Header always set X-Content-Type-Options "nosniff"
  Header always set Referrer-Policy "strict-origin-when-cross-origin"
  Header always set X-Frame-Options "SAMEORIGIN"
  <FilesMatch "\\.(js|css|svg|json|bin|br|gz)$">
    Header append Vary Accept-Encoding
  </FilesMatch>
  <FilesMatch "\\.(js|css|woff2|svg|png|jpg|webp|json|bin|br|gz)$">
    Header set Cache-Control "public, max-age=86400, stale-while-revalidate=604800"
  </FilesMatch>
  # mit Versionskennung (?v=…, ändert sich bei jedem Build): ein Jahr, unveränderlich
  <If "%{QUERY_STRING} =~ /(^|&)v=/">
    Header set Cache-Control "public, max-age=31536000, immutable"
  </If>
  <FilesMatch "\\.html$">
    Header set Cache-Control "no-cache"
  </FilesMatch>
</IfModule>
`);

// Vorkomprimiert: .br und .gz neben jeder Text- und Datendatei unter assets/ (die .htaccess liefert sie je nach Accept-Encoding aus).
// Der Webspace komprimiert selbst nur HTML; ohne das kämen Skripte, Stile, SVG, JSON und Geländedaten roh an.
let roh = 0, br = 0;
const packe = (d) => readdirSync(d).forEach((n) => {
  const f = join(d, n), st = statSync(f);
  if (st.isDirectory()) return packe(f);
  if (!/\.(js|css|svg|json|bin)$/.test(n) || st.size < 1024) return;
  const b = readFileSync(f), zb = brotliCompressSync(b, { params: { [Z.BROTLI_PARAM_QUALITY]: 11, [Z.BROTLI_PARAM_SIZE_HINT]: b.length } });
  if (zb.length > b.length * 0.9) return;
  writeFileSync(f + '.br', zb); writeFileSync(f + '.gz', gzipSync(b, { level: 9 }));
  roh += b.length; br += zb.length;
});
packe(A);
console.log(`✓ vorkomprimiert: ${(roh / 1048576).toFixed(1)} MB → ${(br / 1048576).toFixed(1)} MB (Brotli)`);

console.log(`✓ ${seiten.length} Seiten, ${alle.artikel.length} Artikel, ${alle.begriffe.length} Begriffe → ${OUT}`);
