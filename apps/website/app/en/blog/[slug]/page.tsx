import type { Metadata } from 'next';
import { ArtikelAnsicht, metaArtikel, parameterArtikel } from '@/komponenten/blog/Seiten';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => parameterArtikel('en');

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return metaArtikel('en', (await params).slug);
}

export default async function Seite({ params }: Props) {
  return <ArtikelAnsicht lang="en" slug={(await params).slug} />;
}
