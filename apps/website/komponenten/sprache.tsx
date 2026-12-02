'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { kennzahlen, mixGroessen } from '@/inhalt/beispiel';
import type { Sprache } from '@/inhalt/sprache';

/*
 * Sprache der Website für Client-Bausteine (29.11.2026). Die deutschen Seiten brauchen nichts (Standard „de“),
 * das englische Layout legt <SpracheRahmen lang="en"> um alles. Server-Bausteine bekommen `lang` als Prop.
 */
const Kontext = createContext<Sprache>('de');

export function SpracheRahmen({ lang, children }: { lang: Sprache; children: ReactNode }) {
  return <Kontext.Provider value={lang}>{children}</Kontext.Provider>;
}

export const useSprache = () => useContext(Kontext);

/** t('Deutsch', 'English') */
export function useT() {
  const lang = useContext(Kontext);
  return (de: string, en: string) => (lang === 'en' ? en : de);
}

export const useKennzahlen = () => kennzahlen(useContext(Kontext));
export const useMix = () => mixGroessen(useContext(Kontext));
/** Zahl im Format der Sprache */
export function useZahl() {
  const lang = useContext(Kontext);
  return (v: number, n = 1) => v.toLocaleString(lang === 'en' ? 'en-GB' : 'de-DE', { minimumFractionDigits: n, maximumFractionDigits: n });
}

/** Raumnamen der Grundrisse auf Englisch, wie in der App (Living/kitchen, Bedroom, Bath, Hall …) */
export const RAUM_EN: Record<string, string> = {
  'Wohnküche': 'Living/kitchen', 'Schlafen': 'Bedroom', 'Zimmer': 'Room', 'Bad': 'Bath', 'Diele': 'Hall',
  'Abstellraum': 'Storage', 'HWR': 'Utility', 'Wohnen/Kochen': 'Living/kitchen', 'Kind': 'Child', 'Flur': 'Hall',
};
export function useRaum() {
  const lang = useContext(Kontext);
  return (n: string) => (lang === 'en' ? RAUM_EN[n] ?? n : n);
}
