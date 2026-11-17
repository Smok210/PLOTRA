import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BlogUebersicht, clusterAusSlug, metaUebersicht, parameterThemen } from '@/komponenten/blog/Seiten';

type Props = { params: Promise<{ cluster: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => parameterThemen('en');

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const c = clusterAusSlug('en', (await params).cluster);
  return c ? metaUebersicht('en', 1, c) : {};
}

export default async function Seite({ params }: Props) {
  const c = clusterAusSlug('en', (await params).cluster);
  if (!c) notFound();
  return <BlogUebersicht lang="en" cluster={c} />;
}
