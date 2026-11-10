import type { Metadata } from 'next';
import { DM_Mono, DM_Sans } from 'next/font/google';
import { Fuss } from '@/komponenten/Fuss';
import { Piktogramme } from '@/komponenten/Ic';
import { Kopf } from '@/komponenten/Kopf';
import { SUCHMASCHINEN_FREIGEGEBEN, WEBSITE_URL } from '@/inhalt/seiten';
import './globals.css';

/* Mit optischer Größe (opsz), damit große Überschriften so schmal laufen wie im Entwurf. */
const sans = DM_Sans({ subsets: ['latin'], axes: ['opsz'], variable: '--font-dm-sans', display: 'swap' });
const mono = DM_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-dm-mono', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(WEBSITE_URL),
  title: { default: 'PLOTRA – Sehen, was ein Grundstück kann.', template: '%s – PLOTRA' },
  description: 'PLOTRA ist ein Werkzeug im Browser für die frühe Bebauungsstudie: von der Adresse zur geprüften Bebauungsstudie.',
  icons: { icon: '/brand/plotra_favicon.svg' },
  robots: SUCHMASCHINEN_FREIGEGEBEN ? undefined : { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <Piktogramme />
        <Kopf />
        <main>{children}</main>
        <Fuss />
      </body>
    </html>
  );
}
