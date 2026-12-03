'use client';
/*
 * Leiste unten in der Vorschau: Hinweis, Link zurück in den Eintrag in Keystatic, zur Live-Seite und zu Prüfen und veröffentlichen.
 * Links auf andere Artikel und Begriffe bleiben in der Vorschau; alle anderen Seiten der Website öffnen live auf plotra.ai.
 */
import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

const LIVE = 'https://plotra.ai';

/** /de/blog/x/ → /keystatic-vorschau/de/blog/x, /en/glossary/x/ → /keystatic-vorschau/en/glossar/x; sonst null */
export function vorschauPfad(pfad: string): string | null {
  const m = /^\/(de|en)\/(blog|glossar|glossary)\/([a-z0-9-]+)\/?$/.exec(pfad);
  if (!m || ['seite', 'thema', 'feed.xml'].includes(m[3])) return null;
  return `/keystatic-vorschau/${m[1]}/${m[2] === 'blog' ? 'blog' : 'glossar'}/${m[3]}`;
}

export function VorschauLeiste() {
  const pfad = usePathname() ?? '';
  useEffect(() => {
    const klick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest('a');
      const href = a?.getAttribute('href');
      if (!a || !href || !href.startsWith('/') || href.startsWith('//') || href.startsWith('/keystatic')) return;
      e.preventDefault();
      const ziel = vorschauPfad(href.split('#')[0]);
      if (ziel) location.href = ziel + (href.includes('#') ? href.slice(href.indexOf('#')) : '');
      else window.open(LIVE + href, '_blank', 'noopener');
    };
    document.addEventListener('click', klick);
    return () => document.removeEventListener('click', klick);
  }, []);
  const m = /^\/keystatic-vorschau\/(de|en)\/(blog|glossar)\/([^/]+)/.exec(pfad);
  const bearbeiten = m ? `/keystatic/collection/${m[2]}${m[1] === 'de' ? 'De' : 'En'}/item/${m[3]}` : '/keystatic';
  // veröffentlichter Stand auf plotra.ai (neue Einträge erst nach dem Veröffentlichen)
  const live = m ? `${LIVE}/${m[1]}/${m[2] === 'blog' ? 'blog' : m[1] === 'de' ? 'glossar' : 'glossary'}/${m[3]}/` : LIVE;
  return (
    <div
      role="note"
      style={{
        position: 'fixed',
        left: '50%',
        bottom: 16,
        transform: 'translateX(-50%)',
        zIndex: 1000,
        display: 'flex',
        gap: 14,
        alignItems: 'center',
        padding: '10px 16px',
        borderRadius: 10,
        background: '#22292b',
        color: '#fff',
        font: '14px/1.3 system-ui, sans-serif',
        boxShadow: '0 6px 24px rgba(0,0,0,.25)',
        maxWidth: 'calc(100vw - 32px)',
        flexWrap: 'wrap',
      }}
    >
      <strong style={{ fontWeight: 600 }}>Vorschau</strong>
      <span style={{ opacity: 0.8 }}>Stand der Redaktion, noch nicht veröffentlicht</span>
      <a href={bearbeiten} style={{ color: '#fff' }}>
        Bearbeiten
      </a>
      <a href={live} target="_blank" rel="noopener" style={{ color: '#fff' }}>
        Live ansehen
      </a>
      <a href="/keystatic-veroeffentlichen" style={{ color: '#fff' }}>
        Prüfen und veröffentlichen
      </a>
    </div>
  );
}
