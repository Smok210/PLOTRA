// Maßeingabe am Zeiger (Dok. 57 E1/E3): Tasten, die ankommen, bevor das Eingabefeld den Fokus hat.
//
// Die erste Ziffer öffnet die Eingabe (PlanSheet.openDim) – das Feld bekommt den Fokus aber erst nach dem nächsten Zeichnen. Schnell
// getippte Folgetasten („3.6“, Enter) landeten bis dahin noch auf dem Plan: jede Ziffer öffnete die Eingabe neu (der Text begann von
// vorn), und Enter schloss den Wandzug bzw. das Rechteck ohne die getippte Tiefe ab (Automatiktest 19.11.: Tiefe kam nicht an, „3.6“
// wurde zu 0 = Länge am Zeiger). Diese Tasten gehen jetzt in das offene Feld, wie im Feld selbst.

/** Zeichen, die eine Maßeingabe öffnen */
export const DIM_OPEN_KEY = /^[0-9.,-]$/;
/** Zeichen eines Maßausdrucks (planExpr.ts: Zahlen, Dezimalkomma/-punkt, Rechenzeichen, Klammern, Einheiten cm/mm/m, Grad) */
const DIM_CHAR = /^[0-9.,+\-*/()cm°]$/;

export interface DimKeyState {
  /** Eingabetexte je Feld (null = Wert anzeigen) */
  texts: readonly (string | null)[];
  active: number;
}
export type DimKeyResult =
  | { kind: 'text'; texts: (string | null)[]; active: number }
  | { kind: 'commit' }
  | { kind: 'cancel' }
  | { kind: 'ignore' };

/**
 * Taste auf dem Plan bei offener Maßeingabe (Fokus noch nicht im Feld): Zeichen anhängen, Rücktaste löscht, Tab wechselt das Feld,
 * Enter übernimmt, Esc bricht ab. Andere Tasten (mit Strg/Cmd/Alt) bleiben unberührt (`ignore`).
 */
export function dimKey(s: DimKeyState, e: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>): DimKeyResult {
  if (e.metaKey || e.ctrlKey || e.altKey) return { kind: 'ignore' };
  const n = s.texts.length;
  if (e.key === 'Enter') return { kind: 'commit' };
  if (e.key === 'Escape') return { kind: 'cancel' };
  if (e.key === 'Tab' && n) return { kind: 'text', texts: [...s.texts], active: (s.active + (e.shiftKey ? n - 1 : 1)) % n };
  if (e.key === 'Backspace') {
    const texts = [...s.texts];
    const cur = texts[s.active];
    texts[s.active] = cur ? cur.slice(0, -1) : '';
    return { kind: 'text', texts, active: s.active };
  }
  if (e.key.length === 1 && DIM_CHAR.test(e.key.toLowerCase())) {
    const texts = [...s.texts];
    texts[s.active] = (texts[s.active] ?? '') + e.key;
    return { kind: 'text', texts, active: s.active };
  }
  return { kind: 'ignore' };
}

/** Tastenfolge von geschlossener Eingabe an (Test und Nachvollzug): erste Öffnungstaste öffnet mit dem Zeichen, der Rest wie dimKey */
export function dimKeySequence(fields: number, keys: readonly string[]): { texts: (string | null)[]; active: number; done: 'commit' | 'cancel' | null } {
  let st: { texts: (string | null)[]; active: number } | null = null;
  for (const key of keys) {
    const e = { key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false };
    if (!st) {
      if (DIM_OPEN_KEY.test(key)) st = { texts: Array.from({ length: fields }, (_, i) => (i === 0 ? key : null)), active: 0 };
      continue;
    }
    const r = dimKey(st, e);
    if (r.kind === 'commit' || r.kind === 'cancel') return { ...st, done: r.kind };
    if (r.kind === 'text') st = { texts: r.texts, active: r.active };
  }
  return { texts: st?.texts ?? [], active: st?.active ?? 0, done: null };
}
