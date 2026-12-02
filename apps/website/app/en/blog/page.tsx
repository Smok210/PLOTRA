import { BlogUebersicht, metaUebersicht } from '@/komponenten/blog/Seiten';

export const metadata = metaUebersicht('en');

export default function Seite() {
  return <BlogUebersicht lang="en" />;
}
