/* Redaktionssystem (nur mit PLOTRA_CMS=1, siehe keystatic.config.tsx): eigene Wurzel neben den Sprachlayouts */
import type { ReactNode } from 'react';
import KeystaticApp from './keystatic';

export const metadata = { title: 'Redaktion · PLOTRA Website', robots: { index: false, follow: false } };

/* Links zu den eigenen Werkzeugen (Bilder, Prüfen und veröffentlichen) unten in Keystatics Seitenleiste; Keystatic selbst
   kennt keine externen Navigationspunkte. Nur auf breiten Bildschirmen, wo die Seitenleiste fest steht. */
const STIL = `
.plotra-werkzeuge{position:fixed;left:12px;bottom:64px;z-index:5;display:none;flex-direction:column;gap:2px;font:13px/1.3 system-ui,sans-serif}
.plotra-werkzeuge a{display:block;padding:6px 10px;border-radius:6px;color:inherit;text-decoration:none;opacity:.85}
.plotra-werkzeuge a:hover{opacity:1;background:rgba(127,127,127,.15)}
.plotra-werkzeuge span{padding:0 10px 4px;font-size:11px;letter-spacing:.04em;text-transform:uppercase;opacity:.6}
@media (min-width:1000px){.plotra-werkzeuge{display:flex}}
@media (prefers-color-scheme:dark){.plotra-werkzeuge{color:#e6e6e3}}
@media (prefers-color-scheme:light){.plotra-werkzeuge{color:#22292b}}
`;

export default function Layout({ children }: { children: ReactNode }) {
  void children;
  return (
    <html lang="de">
      <body>
        <KeystaticApp />
        <style>{STIL}</style>
        <nav className="plotra-werkzeuge" aria-label="Werkzeuge">
          <span>Werkzeuge</span>
          <a href="/keystatic-veroeffentlichen/bilder">Bilder hochladen</a>
          <a href="/keystatic-veroeffentlichen">Prüfen und veröffentlichen</a>
          <a href="/admin/website">Verwaltung der App</a>
        </nav>
      </body>
    </html>
  );
}
