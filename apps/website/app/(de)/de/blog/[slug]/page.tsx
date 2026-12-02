import type { Metadata } from 'next';
import { ArtikelAnsicht, metaArtikel, parameterArtikel } from '@/komponenten/blog/Seiten';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => parameterArtikel('de');

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return metaArtikel('de', (await params).slug);
}

export default async function Seite({ params }: Props) {
  return <ArtikelAnsicht lang="de" slug={(await params).slug} />;
}
