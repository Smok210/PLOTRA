import { Geist, Geist_Mono } from 'next/font/google';

/* Schriften der Neugestaltung (25.11.2026, Lovable-Entwurf): Geist für Text und Überschriften, Geist Mono für Maße und Legenden.
   next/font lädt sie beim Build und liefert sie von plotra.ai aus – keine Anfragen an Google im Browser. */
export const sans = Geist({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-geist', display: 'swap' });
export const mono = Geist_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-geist-mono', display: 'swap' });
export const schriftKlassen = `${sans.variable} ${mono.variable}`;
