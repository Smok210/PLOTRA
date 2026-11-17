import { BlogUebersicht, metaUebersicht } from '@/komponenten/blog/Seiten';

export const metadata = metaUebersicht('de');

export default function Seite() {
  return <BlogUebersicht lang="de" />;
}
