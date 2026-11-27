/* Redaktionssystem (nur mit PLOTRA_CMS=1, siehe keystatic.config.tsx): eigene Wurzel neben den Sprachlayouts */
import type { ReactNode } from 'react';
import KeystaticApp from './keystatic';

export const metadata = { title: 'Redaktion · PLOTRA Website', robots: { index: false, follow: false } };

export default function Layout({ children }: { children: ReactNode }) {
  void children;
  return (
    <html lang="de">
      <body>
        <KeystaticApp />
      </body>
    </html>
  );
}
