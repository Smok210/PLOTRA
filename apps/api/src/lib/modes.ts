/**
 * Arbeitsmodi (Dok. 61): Entwicklung · Entwurf · Städtebau; dazu Prüfung (Dok. 75 §4.5: Gemeinden und Ämter prüfen ein Vorhaben
 * gegen den Bebauungsplan). Ein Modus ist eine Voreinstellung, keine Sperre.
 *
 * - `users.settings.mode`: Modus des Nutzers (fehlt = noch nicht gewählt → einmalige Auswahl beim nächsten Start)
 * - `projects.mode`: optional; NULL = Modus des Erstellers (neue Projekte erben so den Modus des Nutzers)
 * - Organisationen gibt es in PLOTRA noch nicht (kein orgs-Tabelle) → kein Organisations-Standard (Dok. 61 §7, später)
 *
 * Die Voreinstellungen je Modus (Spalten der Projektübersicht, Startansicht, Namen) liegen in der App
 * (apps/web/src/lib/modes/presets.ts); die API kennt nur die Kennungen und den Standard aus der Rolle.
 */
import { fromJson } from '../db.js';

export const WORK_MODES = ['development', 'design', 'urban', 'review'] as const;
export type WorkMode = (typeof WORK_MODES)[number];
/** Standard ohne bekannte Rolle (Dok. 61 §3.2: „Entwicklung, wenn keine Rolle bekannt ist“) */
export const DEFAULT_MODE: WorkMode = 'development';

export const isWorkMode = (v: unknown): v is WorkMode => typeof v === 'string' && (WORK_MODES as readonly string[]).includes(v);

/**
 * Vorauswahl aus der Rolle der Registrierung (users.job_title; Werte der Auswahl: Architect, Urban planner, Developer, Municipality,
 * Student, Other – auch frei eingetragene deutsche Bezeichnungen werden erkannt): Projektentwickler → Entwicklung, Architekt → Entwurf,
 * Stadtplaner und Kommune → Städtebau, Studium und Sonstiges → Entwurf; unbekannt bzw. leer → Entwicklung. Wer sich ausdrücklich als
 * Bauaufsicht bzw. Genehmigungsbehörde einträgt → Prüfung; „Kommune“ allgemein bleibt beim Städtebau (Dok. 61), der Modus ist wählbar.
 */
export function modeFromRole(role: string | null | undefined): WorkMode {
  const r = (role ?? '').trim().toLowerCase();
  if (!r) return DEFAULT_MODE;
  if (/(bauaufsicht|bauordnung|baugenehmigung|genehmigungsbeh|building control|permit)/.test(r)) return 'review';
  if (/(urban|planner|municipal|stadtplan|städtebau|staedtebau|kommune|gemeinde|stadtverwaltung|planungsamt)/.test(r)) return 'urban';
  if (/(developer|entwickler|investor|makler|wohnungsunternehmen|bestandshalter)/.test(r)) return 'development';
  if (/(architect|architekt|planer|student|studium|other|sonstig)/.test(r)) return 'design';
  return DEFAULT_MODE;
}

/** gespeicherter Modus des Nutzers (null = noch nicht gewählt) */
export function storedUserMode(settingsJson: string | null | undefined): WorkMode | null {
  const m = fromJson<Record<string, unknown>>(settingsJson, {}).mode;
  return isWorkMode(m) ? m : null;
}

/** wirksamer Modus eines Nutzers: gewählt, sonst aus der Rolle */
export function userModeOf(u: { settings: string | null; job_title: string | null } | undefined | null): WorkMode {
  if (!u) return DEFAULT_MODE;
  return storedUserMode(u.settings) ?? modeFromRole(u.job_title);
}

/** wirksamer Modus eines Projekts: am Projekt gesetzt, sonst der Modus des Erstellers */
export function effectiveProjectMode(projectMode: string | null | undefined, creator: { settings: string | null; job_title: string | null } | undefined | null): WorkMode {
  return isWorkMode(projectMode) ? projectMode : userModeOf(creator);
}
