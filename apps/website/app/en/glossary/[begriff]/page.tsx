import type { Metadata } from 'next';
import { BegriffAnsicht, metaBegriff, parameterBegriffe } from '@/komponenten/blog/Seiten';

type Props = { params: Promise<{ begriff: string }> };

export const dynamicParams = false;
export const generateStaticParams = () => parameterBegriffe('en');

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return metaBegriff('en', (await params).begriff);
}

export default async function Seite({ params }: Props) {
  return <BegriffAnsicht lang="en" slug={(await params).begriff} />;
}
