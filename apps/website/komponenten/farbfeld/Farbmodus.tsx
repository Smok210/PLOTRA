'use client';

import { useSyncExternalStore } from 'react';

/* Schalter Hell · Dunkel · System, dieselbe Wahl wie in der App (Schlüssel „plotra-theme“, Standard hell). */
type Wahl = 'light' | 'dark' | 'system';
const KEY = 'plotra-theme';
const EREIGNIS = 'plotra-theme';
const SYSTEM = '(prefers-color-scheme: dark)';

function lesen(): Wahl {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch { /* Speicher gesperrt: hell */ }
  return 'light';
}

function anwenden(wahl: Wahl) {
  const dunkel = wahl === 'dark' || (wahl === 'system' && window.matchMedia(SYSTEM).matches);
  const html = document.documentElement;
  // beim Umschalten keine Übergänge: sonst blenden hunderte Flächen einzeln über
  html.classList.add('ff-wechsel');
  html.dataset.theme = dunkel ? 'dark' : 'light';
  html.style.colorScheme = dunkel ? 'dark' : 'light';
  requestAnimationFrame(() => requestAnimationFrame(() => html.classList.remove('ff-wechsel')));
}

function abonnieren(melden: () => void) {
  const medien = window.matchMedia(SYSTEM);
  const systemWechsel = () => { if (lesen() === 'system') anwenden('system'); };
  window.addEventListener(EREIGNIS, melden);
  window.addEventListener('storage', melden);
  medien.addEventListener('change', systemWechsel);
  return () => {
    window.removeEventListener(EREIGNIS, melden);
    window.removeEventListener('storage', melden);
    medien.removeEventListener('change', systemWechsel);
  };
}

export function Farbmodus({ lang = 'de', className = '' }: { lang?: 'de' | 'en'; className?: string }) {
  const en = lang === 'en';
  const wahl = useSyncExternalStore(abonnieren, lesen, () => 'light' as Wahl);
  const setzen = (w: Wahl) => {
    try { localStorage.setItem(KEY, w); } catch { /* nur für diese Sitzung */ }
    anwenden(w);
    window.dispatchEvent(new Event(EREIGNIS));
  };
  const optionen: [Wahl, string][] = [['light', en ? 'Light' : 'Hell'], ['dark', en ? 'Dark' : 'Dunkel'], ['system', 'System']];
  return (
    <div className={`ff-modus ${className}`} role="radiogroup" aria-label={en ? 'Appearance' : 'Darstellung'}>
      {optionen.map(([w, name]) => (
        <button key={w} type="button" role="radio" aria-checked={wahl === w} onClick={() => setzen(w)}>
          <Symbol wahl={w} />
          <span>{name}</span>
        </button>
      ))}
    </div>
  );
}

function Symbol({ wahl }: { wahl: Wahl }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      {wahl === 'light' && <><circle cx="8" cy="8" r="3" /><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" /></>}
      {wahl === 'dark' && <path d="M13.2 10.1A5.6 5.6 0 0 1 5.9 2.8a5.6 5.6 0 1 0 7.3 7.3Z" />}
      {wahl === 'system' && <><rect x="2" y="3" width="12" height="8.4" rx="1.4" /><path d="M6 14h4M8 11.4V14" /></>}
    </svg>
  );
}
