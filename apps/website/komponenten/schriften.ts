import { Funnel_Display, Funnel_Sans } from 'next/font/google';

/* Schriften der Marke „Farbfeld“ (Dezember 2026): Funnel Display für Überschriften, große Zahlen und Knöpfe,
   Funnel Sans für Text, Bedienelemente und Werte (Tabellenziffern). Keine Mono-Schrift (Nutzer 30.11.2026).
   next/font lädt sie beim Build und liefert sie von plotra.ai aus – keine Anfragen an Google im Browser. */
export const display = Funnel_Display({ subsets: ['latin'], weight: ['300', '400', '500'], variable: '--font-funnel-display', display: 'swap' });
export const sans = Funnel_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-funnel-sans', display: 'swap' });
export const schriftKlassen = `${display.variable} ${sans.variable}`;
