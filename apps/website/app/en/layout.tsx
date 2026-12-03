import type { Metadata } from 'next';
import { Fuss } from '@/komponenten/Fuss';
import { Piktogramme } from '@/komponenten/Ic';
import { Kopf } from '@/komponenten/Kopf';
import { Bewegung } from '@/komponenten/neu/Bewegung';
import { Vorspann, VORSPANN_SKRIPT } from '@/komponenten/neu/Vorspann';
import { SpracheRahmen } from '@/komponenten/sprache';
import { schriftKlassen } from '@/komponenten/schriften';
import { FARBMODUS_SKRIPT } from '@/komponenten/farbmodus-skript';
import { SUCHMASCHINEN_FREIGEGEBEN, WEBSITE_URL } from '@/inhalt/seiten';
import '../stil/neu.css';

/* Wurzel-Layout der englischen Seiten (/en/, Produkt, Lösungen, Preise, Kontakt, Blog, Glossar, Newsletter). */
export const metadata: Metadata = {
  metadataBase: new URL(WEBSITE_URL),
  title: { default: 'PLOTRA – From plot to potential', template: '%s – PLOTRA' },
  description: 'PLOTRA links site, market and geodata, generates massing and furnished floor plans, and pre-checks them against German state building codes. Building law checks currently cover Germany only.',
  icons: { icon: '/brand/plotra_zeichen.svg' },
  robots: SUCHMASCHINEN_FREIGEGEBEN ? undefined : { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
};

/* Seitenübergang (View Transition, farbfeld.css): kommt die Seite über einen Übergang, entfällt die Einstiegs-Animation der Bänder (02.12.2026) */
const VT_SKRIPT = "addEventListener('pagereveal',function(e){var v=e.viewTransition;if(v){document.documentElement.classList.add('vt');var n=function(){};v.ready.catch(n);v.finished.catch(n);v.updateCallbackDone.catch(n)}})";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={schriftKlassen} suppressHydrationWarning>
      <head>
        {/* Klasse js vor dem ersten Bild: Startanimationen dürfen nur verbergen, wenn JavaScript läuft */}
        <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('js')" }} />
        {/* Farbmodus vor dem ersten Bild setzen (wie in der App) */}
        <script dangerouslySetInnerHTML={{ __html: FARBMODUS_SKRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: VT_SKRIPT }} />
        {/* Vorspann (Preloader) nur beim ersten Aufruf der Sitzung – vor dem ersten Bild entscheiden */}
        <script dangerouslySetInnerHTML={{ __html: VORSPANN_SKRIPT }} />
      </head>
      <body>
        {/* Ohne JavaScript bleiben Einblendungen (motion: opacity 0 vom Server) sonst unsichtbar */}
        <noscript><style>{'[style*="opacity:0"]{opacity:1!important;transform:none!important}'}</style></noscript>
        <Vorspann lang="en" />
        <Piktogramme />
        {/* Lenis für alle Seiten, einmal hier (02.12.2026, vorher je Startseite) */}
        <Bewegung />
        <SpracheRahmen lang="en">
          <Kopf lang="en" />
          <main>{children}</main>
          <Fuss lang="en" />
        </SpracheRahmen>
      </body>
    </html>
  );
}
