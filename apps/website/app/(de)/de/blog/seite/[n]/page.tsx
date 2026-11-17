import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BlogUebersicht, LEER, metaUebersicht, parameterSeiten } from '@/komponenten/blog/Seiten';

type Props = { params: Promise<{ n: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => parameterSeiten('de');

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { n } = await params;
  return n === LEER ? {} : metaUebersicht('de', Number(n));
}

export default async function Seite({ params }: Props) {
  const { n } = await params;
  if (n === LEER) notFound();
  return <BlogUebersicht lang="de" seite={Number(n)} />;
}
