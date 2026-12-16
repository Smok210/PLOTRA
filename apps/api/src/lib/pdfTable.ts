// Tabellen aus PDF-Text (Raumprogramm-Import, Dok. 121 §8.1): kostenlos, ohne KI. pdfjs liefert Textstücke mit Lage; daraus
// Zeilen (gleiche Grundlinie) und Spalten (senkrechte Leerstreifen, die in fast allen Zeilen frei sind – so landen rechtsbündige
// Zahlen in derselben Spalte wie ihr Kopf). Gescannte PDFs haben keinen Text: dann bleibt nur die KI-Lesung.

interface Piece {
  x: number;
  y: number;
  w: number;
  h: number;
  s: string;
}

const MAX_PAGES = 30;
const MAX_ROWS = 2000;

/** Zeilen einer Seite: Stücke mit ähnlicher Grundlinie, links nach rechts */
function linesOf(pieces: Piece[]): Piece[][] {
  const sorted = [...pieces].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Piece[][] = [];
  for (const p of sorted) {
    const last = lines[lines.length - 1];
    const tol = Math.max(2, p.h * 0.45);
    if (last && Math.abs(last[0]!.y - p.y) <= tol) last.push(p);
    else lines.push([p]);
  }
  for (const l of lines) l.sort((a, b) => a.x - b.x);
  return lines;
}

/**
 * Spaltengrenzen einer Seite: x-Bereiche, die in höchstens 8 % der Tabellenzeilen belegt sind und mindestens 6 pt breit.
 * Nur Zeilen mit mindestens zwei Stücken zählen (Überschriften und Fließtext stören sonst).
 */
function columnCuts(lines: Piece[][]): number[] {
  const rows = lines.filter((l) => l.length >= 2);
  if (rows.length < 3) return [];
  let x0 = Infinity;
  let x1 = -Infinity;
  for (const l of rows)
    for (const p of l) {
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x + p.w);
    }
  const n = Math.max(1, Math.ceil(x1 - x0));
  const cover = new Uint16Array(n + 1);
  for (const l of rows)
    for (const p of l) {
      const a = Math.max(0, Math.floor(p.x - x0));
      const b = Math.min(n, Math.ceil(p.x + p.w - x0));
      for (let i = a; i < b; i++) cover[i]++;
    }
  const limit = Math.max(0, Math.floor(rows.length * 0.08));
  const cuts: number[] = [];
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const free = i < n && cover[i]! <= limit;
    if (free && start < 0) start = i;
    if (!free && start >= 0) {
      if (i - start >= 6) cuts.push(x0 + (start + i) / 2);
      start = -1;
    }
  }
  return cuts;
}

/** Zeile → Zellen nach den Spaltengrenzen (Stücke in derselben Spalte mit Leerzeichen verbunden) */
function cellsOf(line: Piece[], cuts: number[]): string[] {
  const cells: string[] = Array.from({ length: cuts.length + 1 }, () => '');
  for (const p of line) {
    const c = p.x + p.w / 2;
    let k = 0;
    while (k < cuts.length && c > cuts[k]!) k++;
    cells[k] = cells[k] ? `${cells[k]} ${p.s}` : p.s;
  }
  return cells.map((c) => c.replace(/\s+/g, ' ').trim());
}

/** Tabellenzeilen aller Seiten (Seiten hintereinander; Leerzeilen entfallen) */
export async function pdfTableRows(data: Buffer | Uint8Array): Promise<string[][]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false, verbosity: 0 }).promise;
  const out: string[][] = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, MAX_PAGES) && out.length < MAX_ROWS; n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      const pieces: Piece[] = [];
      for (const it of tc.items as { str?: string; transform?: number[]; width?: number; height?: number }[]) {
        const s = (it.str ?? '').trim();
        if (!s || !it.transform) continue;
        const h = Math.abs(it.height || it.transform[3] || 10);
        pieces.push({ x: it.transform[4]!, y: it.transform[5]!, w: Math.max(1, it.width ?? s.length * h * 0.5), h, s });
      }
      const lines = linesOf(pieces);
      const cuts = columnCuts(lines);
      for (const l of lines) out.push(cellsOf(l, cuts));
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  return out.slice(0, MAX_ROWS);
}

/** reiner Text der ersten Seiten (für die Entscheidung, ob eine KI-Lesung lohnt) */
export const looksLikeProgram = (rows: string[][]): boolean => {
  const text = rows
    .slice(0, 80)
    .map((r) => r.join(' '))
    .join(' ')
    .toLowerCase();
  return /(raum|fläche|flaeche|m²|m2|nuf|room|area)/.test(text) && rows.filter((r) => r.some((c) => /\d/.test(c))).length >= 3;
};
