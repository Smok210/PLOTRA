/* Werkzeuge der Redaktion (Prüfen und veröffentlichen, Bilder): eigene Wurzel (nur mit PLOTRA_CMS=1) */
import type { ReactNode } from 'react';

export const metadata = { title: 'Werkzeuge · PLOTRA Website', robots: { index: false, follow: false } };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="de">
      <body style={{ margin: 0, fontFamily: 'system-ui, sans-serif', background: '#f6f6f4', color: '#22292b' }}>{children}</body>
    </html>
  );
}
