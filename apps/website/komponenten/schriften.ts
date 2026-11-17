import { DM_Mono, DM_Sans } from 'next/font/google';

/* Mit optischer Größe (opsz), damit große Überschriften so schmal laufen wie im Entwurf. */
export const sans = DM_Sans({ subsets: ['latin'], axes: ['opsz'], variable: '--font-dm-sans', display: 'swap' });
export const mono = DM_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-dm-mono', display: 'swap' });
export const schriftKlassen = `${sans.variable} ${mono.variable}`;
