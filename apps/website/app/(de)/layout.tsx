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

/* Wurzel-Layout der deutschen Seiten (alle bisherigen Seiten sowie /de/blog und /de/glossar). */
export const metadata: Metadata = {
  metadataBase: new URL(WEBSITE_URL),
  title: { default: 'PLOTRA – Sehen, was ein Grundstück kann.', template: '%s – PLOTRA' },
  description: 'PLOTRA ist ein Werkzeug im Browser für die frühe Bebauungsstudie: von der Adresse zur geprüften Bebauungsstudie.',
  icons: { icon: '/brand/plotra_favicon.svg' },
  robots: SUCHMASCHINEN_FREIGEGEBEN ? undefined : { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de" className={schriftKlassen}>
      <body>
        <Piktogramme />
        <Kopf lang="de" />
        <main>{children}</main>
        <Fuss lang="de" />
      </body>
    </html>
  );
}
