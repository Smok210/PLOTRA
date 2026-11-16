import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Platzhalter } from '@/komponenten/Platzhalter';
import { UNTERNEHMEN } from '@/inhalt/seiten';

type Props = { params: Promise<{ slug: string }> };
const finde = (slug: string) => UNTERNEHMEN.find((e) => e.href === `/unternehmen/${slug}/`);

export const dynamicParams = false;
export function generateStaticParams() {
  return UNTERNEHMEN.map((e) => ({ slug: e.href.split('/')[2] }));
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: finde((await params).slug)?.name };
}

export default async function Seite({ params }: Props) {
  const e = finde((await params).slug);
  if (!e) notFound();
  return <Platzhalter titel={e.name} />;
}
