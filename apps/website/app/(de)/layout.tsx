import type { Metadata } from 'next';
import { Fuss } from '@/komponenten/Fuss';
import { Piktogramme } from '@/komponenten/Ic';
import { Kopf } from '@/komponenten/Kopf';
import { schriftKlassen } from '@/komponenten/schriften';
import { FARBMODUS_SKRIPT } from '@/komponenten/farbmodus-skript';
import { SUCHMASCHINEN_FREIGEGEBEN, WEBSITE_URL } from '@/inhalt/seiten';
import '../stil/neu.css';

/* Wurzel-Layout der deutschen Seiten (alle bisherigen Seiten sowie /de/blog und /de/glossar). */
export const metadata: Metadata = {
  metadataBase: new URL(WEBSITE_URL),
  title: { default: 'PLOTRA – Vom Grundstück zum Grundriss', template: '%s – PLOTRA' },
  description: 'PLOTRA verknüpft Standort-, Markt- und Geodaten, generiert Baukörper und möblierte Grundrisse und prüft sie gegen die Bauordnung vor.',
  icons: { icon: '/brand/plotra_zeichen.svg' },
  robots: SUCHMASCHINEN_FREIGEGEBEN ? undefined : { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de" className={schriftKlassen} suppressHydrationWarning>
      <head>
        {/* Klasse js vor dem ersten Bild: Startanimationen dürfen nur verbergen, wenn JavaScript läuft */}
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
        {/* Farbmodus vor dem ersten Bild setzen (wie in der App) */}
        <script dangerouslySetInnerHTML={{ __html: FARBMODUS_SKRIPT }} />
      </head>
      <body>
        {/* Ohne JavaScript bleiben Einblendungen (motion: opacity 0 vom Server) sonst unsichtbar */}
        <noscript><style>{'[style*="opacity:0"]{opacity:1!important;transform:none!important}'}</style></noscript>
        <Piktogramme />
        <Kopf lang="de" />
        <main>{children}</main>
        <Fuss lang="de" />
      </body>
    </html>
  );
}
