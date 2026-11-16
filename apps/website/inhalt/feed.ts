/* RSS 2.0 je Sprache: /de/blog/feed.xml und /en/blog/feed.xml */
import { PFAD, artikel, type Sprache } from './blog';
import { absolut } from './meta';
import { texte } from './texte';

const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const rfc822 = (iso: string) => new Date(`${iso}T08:00:00Z`).toUTCString();

export function rssFeed(lang: Sprache): string {
  const t = texte(lang);
  // Entwürfe nie im Feed, auch nicht in der Entwicklung
  const liste = artikel(lang).filter((a) => !a.draft);
  const eintraege = liste.map((a) => {
    const url = absolut(PFAD.artikel(lang, a.slug));
    return `    <item>
      <title>${x(a.title)}</title>
      <link>${url}</link>
      <guid isPermaLink="true">${url}</guid>
      <description>${x(a.description)}</description>
      <pubDate>${rfc822(a.publishedAt)}</pubDate>
    </item>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${x(`PLOTRA ${t.blog}`)}</title>
    <link>${absolut(PFAD.blog(lang))}</link>
    <atom:link href="${absolut(PFAD.feed(lang))}" rel="self" type="application/rss+xml" />
    <description>${x(t.blogBeschreibung)}</description>
    <language>${lang}</language>
${liste[0] ? `    <lastBuildDate>${rfc822(liste.map((a) => a.updatedAt).sort().at(-1)!)}</lastBuildDate>\n` : ''}${eintraege.join('\n')}
  </channel>
</rss>
`;
}
