/*
 * Vorschau der Redaktion (nur mit PLOTRA_CMS=1): Artikel und Begriffe so, wie sie auf plotra.ai erscheinen – auch Entwürfe und
 * noch nicht veröffentlichte Änderungen. Eigene Wurzel mit Kopf, Fuß und Stil der Website; Caddy schützt sie mit dem
 * Redaktionspasswort (/keystatic*), Bilder unter /img und /brand reicht Caddy ebenfalls an die Redaktion durch.
 */
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Fuss } from '@/komponenten/Fuss';
import { Piktogramme } from '@/komponenten/Ic';
import { Kopf } from '@/komponenten/Kopf';
import { schriftKlassen } from '@/komponenten/schriften';
import { VorschauLeiste } from '../leiste';
import '../../stil/neu.css';

export const metadata: Metadata = { title: 'Vorschau · PLOTRA Website', robots: { index: false, follow: false } };

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ sprache: string }> }) {
  const { sprache } = await params;
  if (sprache !== 'de' && sprache !== 'en') notFound();
  return (
    <html lang={sprache} className={schriftKlassen}>
      <body>
        <Piktogramme />
        <Kopf lang={sprache} />
        <main>{children}</main>
        <Fuss lang={sprache} />
        <VorschauLeiste />
      </body>
    </html>
  );
}
