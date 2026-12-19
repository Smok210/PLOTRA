// Panelkopf (Nutzer 19.12.2026): Reiter, die den ganzen Panelinhalt umschalten, stehen oben im Kopf des Schritt-Panels,
// nicht mehr im Inhalt; dazu der Schalter „Erweiterte Einstellungen“. Standard zeigt nur das Nötige, Erweitert blendet
// die zusätzlichen Einstellmöglichkeiten ein. Bausteine melden beides beim Einhängen an.
import { untrack } from 'svelte';

export interface KopfReiter {
  value: string;
  items: { value: string; label: string }[];
  ariaLabel?: string;
  onchange: (v: string) => void;
}

const SCHLUESSEL = 'panelErweitert';

class PanelKopf {
  /** Reiter des eingehängten Bausteins (z. B. Karte/Bewertung, Ziel/Regeln/Gestalt) */
  reiter = $state<KopfReiter | null>(null);
  /** Erweiterte Einstellungen sichtbar (je Gerät gemerkt) */
  erweitert = $state(typeof localStorage !== 'undefined' && localStorage.getItem(SCHLUESSEL) === '1');
  /** Anzahl eingehängter Bausteine mit erweiterten Einstellungen: nur dann steht der Schalter da */
  mitErweitert = $state(0);

  setErweitert(v: boolean) {
    this.erweitert = v;
    try {
      localStorage.setItem(SCHLUESSEL, v ? '1' : '0');
    } catch {
      /* privater Modus: nur für diese Sitzung */
    }
  }
}

export const panelKopf = new PanelKopf();

/** Reiter eines Bausteins in den Panelkopf stellen; null = keine Reiter (z. B. Standardansicht). Im Komponenten-Init aufrufen. */
export function kopfReiter(get: () => KopfReiter | null) {
  $effect(() => {
    const r = get();
    panelKopf.reiter = r;
    return () => {
      if (untrack(() => panelKopf.reiter) === r) panelKopf.reiter = null;
    };
  });
}

/** Baustein hat erweiterte Einstellungen: der Schalter erscheint, solange er eingehängt ist. Im Komponenten-Init aufrufen. */
export function mitErweitert() {
  $effect(() => {
    untrack(() => panelKopf.mitErweitert++);
    return () => untrack(() => panelKopf.mitErweitert--);
  });
}
