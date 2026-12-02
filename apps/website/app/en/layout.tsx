import type { Metadata } from 'next';
import { Fuss } from '@/komponenten/Fuss';
import { Piktogramme } from '@/komponenten/Ic';
import { Kopf } from '@/komponenten/Kopf';
import { SpracheRahmen } from '@/komponenten/sprache';
import { schriftKlassen } from '@/komponenten/schriften';
import { FARBMODUS_SKRIPT } from '@/komponenten/farbmodus-skript';
import { SUCHMASCHINEN_FREIGEGEBEN, WEBSITE_URL } from '@/inhalt/seiten';
import '../stil/neu.css';

/* Wurzel-Layout der englischen Seiten (/en/, Produkt, Lösungen, Preise, Kontakt, Blog, Glossar, Newsletter). */
export const metadata: Metadata = {
  metadataBase: new URL(WEBSITE_URL),
  title: { default: 'PLOTRA – From plot to potential', template: '%s – PLOTRA' },
  description: 'PLOTRA links site, market and geodata, generates massing and furnished floor plans, and pre-checks them against local building codes. German codes first.',
  icons: { icon: '/brand/plotra_zeichen.svg' },
  robots: SUCHMASCHINEN_FREIGEGEBEN ? undefined : { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={schriftKlassen} suppressHydrationWarning>
      <head>
        {/* Farbmodus vor dem ersten Bild setzen (wie in der App) */}
        <script dangerouslySetInnerHTML={{ __html: FARBMODUS_SKRIPT }} />
      </head>
      <body>
        {/* Ohne JavaScript bleiben Einblendungen (motion: opacity 0 vom Server) sonst unsichtbar */}
        <noscript><style>{'[style*="opacity:0"]{opacity:1!important;transform:none!important}'}</style></noscript>
        <Piktogramme />
        <SpracheRahmen lang="en">
          <Kopf lang="en" />
          <main>{children}</main>
          <Fuss lang="en" />
        </SpracheRahmen>
      </body>
    </html>
  );
}
