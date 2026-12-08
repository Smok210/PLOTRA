// Wandgraph (Dok. 57 E3): Gründe, warum eine Wand-Operation abgelehnt wurde – als Hinweis für die Statuszeile des Editors.
//
// Die Operationen legen eine Kennung ab (planGraph/sync.ts `lastGraphFailure`, Grundoperationen planGraph/ops.ts `opFailure`,
// Prüfungen in workspace/planGraphOps.ts). `graphFailure()` liest sie als { code, key, params }; `graphFailureText(t)` übersetzt
// (t = i18n-Funktion der Oberfläche, Schlüssel sind englische Quelltexte, Übersetzungen in i18n/parts/editor.*.json).
//
//   const why = graphFailureText(t);   // nach applyPlanOps / canAddWallAny / wall*Any: null = kein Grund bekannt

import { lastGraphFailure } from './sync';

export interface GraphFailure {
  /** Kennung ohne Einzelheiten (z. B. 'cross', 'flat', 'outside', 'mismatch') */
  code: string;
  /** englischer Quelltext (i18n-Schlüssel) */
  key: string;
  params?: Record<string, string | number>;
  /** Raum bzw. Wand, um die es geht (falls bekannt) */
  ref?: string;
}

type T = (key: string, params?: Record<string, string | number>) => string;

/**
 * Text je Kennung. Jeder Schlüssel steht hier wörtlich in einem t(…)-Aufruf, damit die i18n-Prüfung (i18n.test.ts) ihn findet.
 * Ohne t: englischer Text.
 */
function text(code: string, t: T, p: Record<string, string | number> = {}): string | null {
  switch (code) {
    // Grundoperationen (ops.ts)
    case 'cross:kern': case 'cross:schacht': return t('The wall would cross a core or shaft wall.');
    case 'cross:aussen': case 'cross:bruestung': return t('The wall would cross an exterior wall.');
    case 'cross:trenn': return t('The wall would cross a load-bearing party wall.');
    case 'overlap': return t('The wall would lie on an existing wall.');
    case 'flat': return t('The wall meets the other wall at less than {deg}°.', { deg: p.deg ?? 15 });
    case 'inwall': return t('The free end would lie inside a wall.');
    case 'short': return t('A wall would become shorter than 5 cm.');
    case 'slide': return t('The joint would slide past the end of its wall.');
    case 'range': return t('The wall cannot be moved that far.');
    case 'split': return t('Too close to the end of the wall to split it.');
    // Raumvergleich (sync.ts)
    case 'pinched': return t('A room would only be connected through the end of a wall.');
    case 'ambiguous': return t('The calculated plan has no wall between these rooms.');
    case 'mismatch': return t('This room of the calculated plan does not match its walls; it cannot be recalculated.');
    case 'noclear': case 'sliver': return t('A room would be left too narrow or too small.');
    case 'vanish': return t('A room would disappear.');
    case 'units': return t('The edit would join rooms of different apartments.');
    case 'shared': return t('Two rooms share one area in the calculated plan (building joint).');
    case 'absorb': return t('An area without a room would be added to a room.');
    case 'topology': return t('Moving would split or join rooms.');
    case 'nodto': case 'dupid': return t('The room cannot be found in the plan.');
    // Prüfungen vor der Ableitung (planGraphOps.ts)
    case 'outside': return t('Outside the building.');
    case 'fixed-core': return t('Core and stair walls stay fixed.');
    case 'keepout': return t('The wall would cut into the stair, landing, lift or a shaft.');
    case 'fixed-corner': return t('Corners of the building stay fixed.');
    case 'fixed-firewall': return t('Fire walls and building joints stay fixed.');
    case 'fixed-exterior': return t('Exterior walls only slide along the facade.');
    case 'opening': return t('A door or window is in the way.');
    case 'access': return t('The apartment entrance would then lead into another room.');
    case 'not-removable': return t('Only interior walls within an apartment can be removed.');
    case 'nounit': return t('The wall is not inside an apartment.');
    case 'nosplit': return t('The wall does not divide the room.');
    case 'nograph': return t('Not available on this plan: its model is not closed.');
    case 'invalid': return t('Invalid input.');
    default: return null;
  }
}

/** Kennung (z. B. 'edit:cross:trenn', 'mismatch:r9:6.70/6.58', 'outside') in Code, Bezug und Werte zerlegen */
function parse(why: string): { code: string; ref?: string; params?: Record<string, string | number> } {
  const s = why.startsWith('edit:') ? why.slice(5) : why;
  if (s.startsWith('cross:')) return { code: s };
  const [code, ref] = s.split(':');
  return { code: code!, ...(ref ? { ref } : {}) };
}

/** Grund der letzten abgelehnten Wand-Operation (null: keiner bekannt bzw. die Operation gelang) */
export function graphFailure(why: string | null = lastGraphFailure): GraphFailure | null {
  if (!why || why === 'edit') return null;
  const { code, ref, params } = parse(why);
  let used: Record<string, string | number> | undefined;
  const key = text(code, (k, p) => { used = p; return k; }, params);
  if (!key) return null;
  return { code: code.split(':')[0]!, key, ...(used ? { params: used } : {}), ...(ref ? { ref } : {}) };
}

/** Grund als Satz in der Sprache der Oberfläche (`t` aus lib/i18n); null: keiner bekannt */
export function graphFailureText(t: T, why: string | null = lastGraphFailure): string | null {
  if (!why || why === 'edit') return null;
  const { code, params } = parse(why);
  return text(code, t, params);
}
