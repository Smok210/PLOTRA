import { Geist } from 'next/font/google';

/* Schrift: Geist für alles – Text, Überschriften und Werte. Werte stehen in Tabellenziffern (font-variant-numeric am html),
   wie in der App; Geist Mono ist seit 29.11.2026 entfallen (Angleichung an die App, Nutzerwunsch).
   next/font lädt sie beim Build und liefert sie von plotra.ai aus – keine Anfragen an Google im Browser. */
export const sans = Geist({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-geist', display: 'swap' });
export const schriftKlassen = sans.variable;
