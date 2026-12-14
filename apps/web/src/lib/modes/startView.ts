// Startansicht je Arbeitsmodus (Dok. 61 §5.2 „Start im Projekt“): Entwicklung → Standort, Reiter Eignung; Entwurf → Baukörper;
// Städtebau → Standort, Ansicht Netz & Struktur. Nur beim ersten Öffnen eines Projekts auf diesem Gerät: danach gilt der zuletzt
// gewählte Schritt des Projekts (je Projekt gemerkt) – die Startansicht kämpft nie gegen die eigene Navigation.
import { modePreset, type StartView } from './presets';
import type { Step } from '../workspace/store.svelte';

const STEP_IDS: readonly Step[] = ['site', 'location', 'program', 'design', 'plans', 'review', 'visualize'];
export const projectStepKey = (projectId: string) => `workspaceStep:${projectId}`;
export const isStep = (v: unknown): v is Step => typeof v === 'string' && (STEP_IDS as readonly string[]).includes(v);

/**
 * Was beim Öffnen gilt: der gemerkte Schritt des Projekts (ohne Ansicht/Reiter zu ändern) oder die Startansicht des Modus.
 * Freigabe-Links (ohne Anmeldung, ohne Eignung) behalten die Ansicht.
 */
export function startViewFor(mode: unknown, remembered: unknown, shared: boolean): (StartView & { fromMode: boolean }) | null {
  if (isStep(remembered)) return { step: remembered, fromMode: false };
  if (shared) return null;
  return { ...modePreset(mode).start, fromMode: true };
}
