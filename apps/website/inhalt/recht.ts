/**
 * Angaben für Impressum, Datenschutz und Kontakt. Die Werte stehen in recht.json und lassen sich in der Redaktion
 * (keystatic.config.tsx, „Anbieter und Rechtliches“) bearbeiten. Leere Felder werden nicht angezeigt; `email` ist Pflicht (§ 5 DDG).
 */
import daten from './recht.json';

export const ANBIETER = {
  name: daten.name,
  strasse: daten.strasse,
  ort: daten.ort,
  land: daten.land,
  email: daten.email,
  telefon: daten.telefon ?? '',
  ustId: daten.ustId ?? '',
};

export const STAND_RECHTSTEXTE = daten.stand;

/** true, solange Pflichtangaben fehlen (das Deploy-Skript bricht dann ab) */
export const RECHTSTEXTE_UNVOLLSTAENDIG = !ANBIETER.email;
