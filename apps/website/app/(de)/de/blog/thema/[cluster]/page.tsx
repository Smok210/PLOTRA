import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BlogUebersicht, clusterAusSlug, metaUebersicht, parameterThemen } from '@/komponenten/blog/Seiten';

type Props = { params: Promise<{ cluster: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => parameterThemen('de');

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = clusterAusSlug('de', (await params).cluster);
  return c ? metaUebersicht('de', 1, c) : {};
}

export default async function Seite({ params }: Props) {
  const c = clusterAusSlug('de', (await params).cluster);
  if (!c) notFound();
  return <BlogUebersicht lang="de" cluster={c} />;
}
