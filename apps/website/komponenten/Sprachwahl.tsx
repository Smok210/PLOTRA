'use client';

import { usePathname } from 'next/navigation';

/**
 * DE/EN-Umschalter. Die Karte (Pfad → Ziel in der anderen Sprache) entsteht beim Build aus den Inhalten.
 * Seiten ohne Eintrag (z. B. deutsche Produktseiten) führen zur Blog-Übersicht der anderen Sprache mit Hinweis.
 * Keine automatische Weiterleitung nach IP oder Browsersprache.
 */
export function Sprachwahl({ lang, karte, label }: { lang: 'de' | 'en'; karte: Record<string, string>; label: string }) {
  const pfad = usePathname();
  const mitStrich = pfad.endsWith('/') ? pfad : `${pfad}/`;
  const andere = lang === 'de' ? 'en' : 'de';
  const ziel = karte[mitStrich] ?? `/${andere}/blog/?nur=${lang}&typ=seite&von=${encodeURIComponent(mitStrich)}`;
  const hier = <a href={mitStrich} aria-current="true" hrefLang={lang} lang={lang}>{lang.toUpperCase()}</a>;
  const dort = <a href={ziel} hrefLang={andere} lang={andere}>{andere.toUpperCase()}</a>;
  return (
    <div className="sprache" role="group" aria-label={label}>
      {lang === 'de' ? <>{hier}{dort}</> : <>{dort}{hier}</>}
    </div>
  );
}
