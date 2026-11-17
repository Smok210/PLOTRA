import type { Metadata } from 'next';
import { Fuss } from '@/komponenten/Fuss';
import { Piktogramme } from '@/komponenten/Ic';
import { Kopf } from '@/komponenten/Kopf';
import { schriftKlassen } from '@/komponenten/schriften';
import { SUCHMASCHINEN_FREIGEGEBEN, WEBSITE_URL } from '@/inhalt/seiten';
import '../globals.css';
import '../stil/hulle.css';
import '../stil/start.css';
import '../stil/seiten.css';

/* Wurzel-Layout der englischen Seiten (/en/blog, /en/glossary). */
export const metadata: Metadata = {
  metadataBase: new URL(WEBSITE_URL),
  title: { default: 'PLOTRA – From plot to potential.', template: '%s – PLOTRA' },
  description: 'PLOTRA is a browser-based tool for early-stage massing and feasibility studies, starting with German building regulations.',
  icons: { icon: '/brand/plotra_favicon.svg' },
  robots: SUCHMASCHINEN_FREIGEGEBEN ? undefined : { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={schriftKlassen}>
      <body>
        <Piktogramme />
        <Kopf lang="en" />
        <main>{children}</main>
        <Fuss lang="en" />
      </body>
    </html>
  );
}
