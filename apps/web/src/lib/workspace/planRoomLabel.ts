// Raumbeschriftung im Plan (Plan-Ansicht und Editor): Name und Fläche, bei Platzmangel gestuft – voller Name, zweizeilig an „/“,
// kurzer Name (erster Teil: „Wohnen/Kochen/Essen“ → „Wohnen“; „Schlafen“ bleibt), kleiner, Kürzel, zuletzt nur die Fläche.
// Browsertest 19.11.: nach einer Teilung zeigten schmale Räume nur „20,1 m²“ ohne Namen.

/** Kürzel, wenn auch der kurze Name nicht passt */
export const SHORT_LABEL: Record<string, string> = { ABSTELL: 'Abst.', HWR: 'HWR', WC: 'WC', BAD: 'Bad', DIELE: 'Diele', FLUR: 'Flur', KUECHE: 'Küche', ZIMMER: 'Zi.', GASTZIMMER: 'Gastz.', SCHLAFEN: 'Schl.', WOHNEN: 'Wohn.', WOHNKUECHE: 'Wohnk.', ESSEN: 'Essen' };

/** Prüfung, ob Zeilen dieser Breite (Zeichen) in Schriftgröße `size` und `lines` Zeilen hoch in den Raum passen */
export type LabelFits = (text: string, size: number, lines: number) => boolean;

export interface RoomLabelLayout {
  /** Zeilen des Namens (leer: nur die Fläche) */
  lines: string[];
  /** Schriftgröße des Namens */
  size: number;
  /** Schriftgröße der Fläche */
  areaSize: number;
}

/** Name an „/“ in zwei möglichst gleich lange Zeilen teilen (der Schrägstrich bleibt am Ende der ersten) */
export function splitLabel(label: string): [string, string] | null {
  const parts = label.split('/');
  if (parts.length < 2) return null;
  let best: [string, string] | null = null;
  for (let k = 1; k < parts.length; k++) {
    const a = `${parts.slice(0, k).join('/')}/`, b = parts.slice(k).join('/');
    if (!best || Math.max(a.length, b.length) < Math.max(best[0].length, best[1].length)) best = [a, b];
  }
  return best;
}

/** kurzer Name: erster Teil eines zusammengesetzten Namens („Wohnen/Kochen/Essen“ → „Wohnen“, „Bad/WC“ → „Bad“) */
export function primaryLabel(label: string): string {
  return label.split('/')[0]!.trim() || label;
}

/**
 * Beschriftung eines Raums wählen: `name` und `area` sind die Grundgrößen (Schrift des Namens bzw. der Fläche); null, wenn nicht einmal
 * die Fläche passt. Jede Stufe prüft die breiteste Zeile und die Höhe aller Zeilen einschließlich der Fläche.
 */
export function roomLabelLayout(label: string, type: string | undefined, area: string, fits: LabelFits, base: { name: number; area: number }): RoomLabelLayout | null {
  const { name: N, area: A } = base;
  const tries: { lines: string[]; size: number }[] = [{ lines: [label], size: N }];
  const two = splitLabel(label);
  if (two) tries.push({ lines: two, size: N * 0.9 });
  const prim = primaryLabel(label);
  if (prim !== label) tries.push({ lines: [prim], size: N * 0.9 });
  tries.push({ lines: [prim], size: N * 0.78 });
  const abbr = type ? SHORT_LABEL[type] : undefined;
  if (abbr && abbr !== prim) tries.push({ lines: [abbr], size: N * 0.78 });
  // sehr schmale Räume (Teilung, ~2 m): Kürzel bzw. kurzer Name in der kleinsten Schrift der Pläne (wie Bad/Abstellraum)
  tries.push({ lines: [abbr && abbr.length < prim.length ? abbr : prim], size: N * 0.66 });
  for (const c of tries) {
    const areaSize = Math.min(A, c.size * 0.88);
    const widest = c.lines.reduce((m, x) => (x.length * c.size > m.length * m.size ? { length: x.length, size: c.size } : m), { length: area.length, size: areaSize });
    const probe = 'x'.repeat(widest.length);
    if (fits(probe, widest.size, c.lines.length + 1)) return { lines: c.lines, size: c.size, areaSize };
  }
  for (const a of [A, A * 0.8]) if (fits(area, a, 1)) return { lines: [], size: N, areaSize: a };
  return null;
}

/** Grundlinien (y relativ zur Mitte) der Namenszeilen und der Fläche: der ganze Block steht mittig */
export function roomLabelBaselines(l: RoomLabelLayout): { names: number[]; area: number } {
  const lh = l.size * 1.2, alh = l.areaSize * 1.2;
  const h = l.lines.length * lh + alh;
  const top = -h / 2;
  return { names: l.lines.map((_, i) => top + i * lh + l.size * 0.85), area: top + l.lines.length * lh + l.areaSize * 0.85 };
}
