import { CLUSTER, SPRACHEN, artikel, findeArtikel, type Sprache } from '@/inhalt/blog';
import { ogBild } from '@/komponenten/blog/ogBild';

/* Vorschaubild je Artikel: /og/blog/<sprache>/<slug>.png (1200 × 630) */
export const dynamic = 'force-static';
export const dynamicParams = false;

export function generateStaticParams() {
  return SPRACHEN.flatMap((lang) => artikel(lang).map((a) => ({ lang, datei: `${a.slug}.png` })));
}

export async function GET(_: Request, { params }: { params: Promise<{ lang: string; datei: string }> }) {
  const { lang, datei } = await params;
  const a = findeArtikel(lang as Sprache, datei.replace(/\.png$/, ''));
  if (!a) return new Response('Nicht gefunden', { status: 404 });
  return ogBild(a.title, `${CLUSTER[a.cluster][a.lang].name} · PLOTRA Blog`, a.image);
}
