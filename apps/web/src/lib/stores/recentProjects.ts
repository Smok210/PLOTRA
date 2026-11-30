// Zuletzt geöffnete Projekte (Projektübersicht: großer Block und Seitenleiste). Nur in diesem Browser gemerkt – der Server kennt
// kein Öffnungsdatum; ohne Eintrag zeigt die Übersicht das neueste Projekt.
import { persisted } from './ui';

export interface RecentEntry {
  id: string;
  at: string;
}

export const recentProjects = persisted<RecentEntry[]>('recentProjects', []);

/** Projekt als geöffnet vermerken (vorn in der Liste, höchstens 12) */
export function markProjectOpened(id: string) {
  if (!id) return;
  recentProjects.update((l) => [{ id, at: new Date().toISOString() }, ...(Array.isArray(l) ? l : []).filter((e) => e.id !== id)].slice(0, 12));
}
