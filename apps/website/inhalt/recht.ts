/** Angaben für Impressum und Datenschutz. Leere Felder werden nicht angezeigt; `email` ist Pflicht (§ 5 DDG). */
export const ANBIETER = {
  name: 'Nicolai Scheinhardt',
  strasse: 'Sebnitzer Str. 35',
  ort: '01099 Dresden',
  land: 'Deutschland',
  email: 'hello@plotra.ai',
  telefon: '',
  ustId: '',
};

export const STAND_RECHTSTEXTE = 'November 2026';

/** true, solange Pflichtangaben fehlen (das Deploy-Skript bricht dann ab) */
export const RECHTSTEXTE_UNVOLLSTAENDIG = !ANBIETER.email;
