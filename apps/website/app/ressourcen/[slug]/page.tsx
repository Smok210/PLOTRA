import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Platzhalter } from '@/komponenten/Platzhalter';
import { RESSOURCEN } from '@/inhalt/seiten';

type Props = { params: Promise<{ slug: string }> };
const finde = (slug: string) => RESSOURCEN.find((e) => e.href === `/ressourcen/${slug}/`);

export const dynamicParams = false;
export function generateStaticParams() {
  return RESSOURCEN.map((e) => ({ slug: e.href.split('/')[2] }));
}
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: finde((await params).slug)?.name };
}

export default async function Seite({ params }: Props) {
  const e = finde((await params).slug);
  if (!e) notFound();
  return <Platzhalter titel={e.name} />;
}
