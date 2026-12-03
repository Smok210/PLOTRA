import type { MetadataRoute } from 'next';
import { ANDERE, CLUSTER_IDS, PFAD, SPRACHEN, artikel, begriffZuSchluessel, begriffe, gegenstueck, seitenzahl } from '@/inhalt/blog';
import { LOESUNGEN, PRODUKT, RECHT, RESSOURCEN, UNTERNEHMEN, WEBSITE_URL } from '@/inhalt/seiten';
import { SEITENPAARE } from '@/inhalt/sprache';
import { THEMEN, themaPfad } from '@/inhalt/themen';

export const dynamic = 'force-static';

const url = (pfad: string) => `${WEBSITE_URL}${pfad}`;

/** Sprachzuordnung je Eintrag, nur bei echtem Gegenstück; x-default auf die englische Fassung. */
function paar(de: string, en: string) {
  return { languages: { de: url(de), en: url(en), 'x-default': url(en) } };
}

export default function sitemap(): MetadataRoute.Sitemap {
  const liste: MetadataRoute.Sitemap = [];

  // bestehende deutsche Seiten (Platzhalterseiten ausgenommen)
  const seiten = ['/', '/preise/', ...PRODUKT, ...LOESUNGEN, ...RESSOURCEN, ...UNTERNEHMEN, ...RECHT]
    .map((e) => (typeof e === 'string' ? e : e.href))
    .filter((h) => h.startsWith('/') && !h.startsWith('/de/') && !h.startsWith('/ressourcen/') && !h.startsWith('/unternehmen/'));
  const paare = new Map(SEITENPAARE);
  for (const h of [...new Set(seiten)]) liste.push({ url: url(h), alternates: paare.has(h) ? paar(h, paare.get(h)!) : undefined });
  // englische Seiten mit deutschem Gegenstück (29.11.2026)
  for (const [de, en] of SEITENPAARE) liste.push({ url: url(en), alternates: paar(de, en) });
  // Landingpages für Suchbegriffe (12/2026), nur deutsch
  for (const t of THEMEN) liste.push({ url: url(themaPfad(t.slug)) });
  // Newsletter-Anmeldung, beide Sprachen
  liste.push({ url: url('/newsletter/'), alternates: paar('/newsletter/', '/en/newsletter/') });
  liste.push({ url: url('/en/newsletter/'), alternates: paar('/newsletter/', '/en/newsletter/') });

  for (const lang of SPRACHEN) {
    const alle = artikel(lang).filter((a) => !a.draft);
    liste.push({ url: url(PFAD.blog(lang)), alternates: paar(PFAD.blog('de'), PFAD.blog('en')) });
    for (let n = 2; n <= seitenzahl(alle.length); n++) liste.push({ url: url(PFAD.seite(lang, n)) });
    for (const c of CLUSTER_IDS) {
      if (!alle.some((a) => a.cluster === c)) continue;
      const gegen = artikel(ANDERE[lang], c).some((a) => !a.draft);
      liste.push({ url: url(PFAD.thema(lang, c)), alternates: gegen ? paar(PFAD.thema('de', c), PFAD.thema('en', c)) : undefined });
    }
    for (const a of alle) {
      const g = gegenstueck(a);
      const echt = g && !g.draft;
      liste.push({
        url: url(PFAD.artikel(lang, a.slug)),
        lastModified: a.updatedAt,
        images: a.image ? [url(a.image), url(PFAD.ogArtikel(lang, a.slug))] : [url(PFAD.ogArtikel(lang, a.slug))],
        alternates: echt ? (lang === 'de' ? paar(PFAD.artikel('de', a.slug), PFAD.artikel('en', g.slug)) : paar(PFAD.artikel('de', g.slug), PFAD.artikel('en', a.slug))) : undefined,
      });
    }
    liste.push({ url: url(PFAD.glossar(lang)), alternates: paar(PFAD.glossar('de'), PFAD.glossar('en')) });
    for (const b of begriffe(lang).filter((b) => !b.draft)) {
      const g = begriffZuSchluessel(ANDERE[lang], b.translationKey);
      const de = lang === 'de' ? b.slug : g?.slug;
      const en = lang === 'en' ? b.slug : g?.slug;
      liste.push({ url: url(PFAD.begriff(lang, b.slug)), lastModified: b.updatedAt, alternates: g && de && en ? paar(PFAD.begriff('de', de), PFAD.begriff('en', en)) : undefined });
    }
  }
  return liste;
}
