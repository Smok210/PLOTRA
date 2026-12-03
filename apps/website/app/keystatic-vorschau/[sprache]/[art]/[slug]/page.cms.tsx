/* Vorschau eines Artikels (/keystatic-vorschau/de/blog/slug) oder Begriffs (/keystatic-vorschau/en/glossar/slug) */
import { notFound } from 'next/navigation';
import { ArtikelAnsicht, BegriffAnsicht } from '@/komponenten/blog/Seiten';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ sprache: string; art: string; slug: string }> };

export default async function Vorschau({ params }: Props) {
  const { sprache, art, slug } = await params;
  if (sprache !== 'de' && sprache !== 'en') notFound();
  if (art === 'blog') return <ArtikelAnsicht lang={sprache} slug={slug} />;
  if (art === 'glossar') return <BegriffAnsicht lang={sprache} slug={slug} />;
  notFound();
}
