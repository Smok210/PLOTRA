// Farbmodus der App (Farbkonzept B, 26.11.2026): hell, dunkel oder wie das System. Gesetzt als data-theme="light|dark" am
// <html>-Element; tokens.css definiert für [data-theme="dark"] die dunklen Werte derselben Custom Properties. Die 3D-Szene und
// die Mapbox-Grundkarte lesen `theme.dark` und bauen ihre Farben bei einem Wechsel neu.

export type ThemeChoice = 'light' | 'dark' | 'system';

const KEY = 'plotra-theme';

function readChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    /* Speicher gesperrt: Standard */
  }
  return 'light';
}

const media = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

class ThemeStore {
  choice = $state<ThemeChoice>(readChoice());
  systemDark = $state(!!media?.matches);
  /** wirksamer Modus */
  dark = $derived(this.choice === 'dark' || (this.choice === 'system' && this.systemDark));

  constructor() {
    media?.addEventListener?.('change', (e) => {
      this.systemDark = e.matches;
      this.apply();
    });
  }

  set(choice: ThemeChoice) {
    this.choice = choice;
    try {
      localStorage.setItem(KEY, choice);
    } catch {
      /* ohne Speicher nur für diese Sitzung */
    }
    this.apply();
  }

  /** data-theme am <html> setzen (vor dem ersten Rendern aus main.ts aufgerufen, damit nichts aufblitzt) */
  apply() {
    if (typeof document === 'undefined') return;
    const dark = this.choice === 'dark' || (this.choice === 'system' && this.systemDark);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  }
}

export const theme = new ThemeStore();
