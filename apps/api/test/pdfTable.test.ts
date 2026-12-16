import { describe, expect, it } from 'vitest';
import { parseProgramTable } from '@plotra/engine/program';
import { looksLikeProgram, pdfTableRows } from '../src/lib/pdfTable.js';
import { BUERO, KITA } from '../../../packages/engine/test/fixtures/raumprogramme.js';

// Helvetica-Breiten (1/1000 em) für Ziffern und Satzzeichen, Rest geschätzt – reicht für rechtsbündige Zahlen
const width = (s: string, size: number) => [...s].reduce((a, ch) => a + (/[0-9]/.test(ch) ? 556 : /[ .,]/.test(ch) ? 278 : 520), 0) * (size / 1000);
const esc = (s: string) =>
  [...s]
    .map((ch) => {
      const c = ch.charCodeAt(0);
      if (ch === '(' || ch === ')' || ch === '\\') return `\\${ch}`;
      if (c > 126) return `\\${c.toString(8).padStart(3, '0')}`; // WinAnsi (äöüß², Latin-1)
      return ch;
    })
    .join('');

/** minimales PDF: eine Tabelle als Textzeilen, Spalten an festen x, Zahlenspalten rechtsbündig */
function tablePdf(rows: unknown[][], cols: { x: number; right?: boolean }[]): Uint8Array {
  const size = 9;
  const lines: string[] = ['BT', `/F1 ${size} Tf`];
  let y = 800;
  for (const r of rows) {
    r.forEach((cell, i) => {
      const s = cell === null || cell === undefined ? '' : String(cell);
      const col = cols[i];
      if (!s || !col) return;
      const x = col.right ? col.x - width(s, size) : col.x;
      lines.push(`1 0 0 1 ${x.toFixed(2)} ${y} Tm (${esc(s)}) Tj`);
    });
    y -= 13;
  }
  lines.push('ET');
  const content = lines.join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Uint8Array(Buffer.from(pdf, 'latin1'));
}

describe('Raumprogramm aus PDF-Text', () => {
  it('Büro: Zeilen, Spalten, rechtsbündige Zahlen → dieselben Räume wie aus XLSX', async () => {
    const pdf = tablePdf(BUERO, [{ x: 40 }, { x: 80 }, { x: 300, right: true }, { x: 360, right: true }, { x: 420, right: true }, { x: 440 }]);
    const rows = await pdfTableRows(pdf);
    expect(looksLikeProgram(rows)).toBe(true);
    const fromPdf = parseProgramTable(rows).program;
    const fromXlsx = parseProgramTable(BUERO).program;
    expect(fromPdf.rooms.length).toBe(fromXlsx.rooms.length);
    expect(fromPdf.rooms.map((r) => [r.name, r.anzahl, r.flaecheM2])).toEqual(fromXlsx.rooms.map((r) => [r.name, r.anzahl, r.flaecheM2]));
  });

  it('Kita: Bereichsspalte und „2 x 15“', async () => {
    const pdf = tablePdf(KITA, [{ x: 40 }, { x: 160 }, { x: 330, right: true }, { x: 390, right: true }, { x: 410 }, { x: 450 }]);
    const { program, report } = parseProgramTable(await pdfTableRows(pdf));
    expect(report.recognition).toBeGreaterThanOrEqual(0.95);
    expect(program.rooms.reduce((s, r) => s + r.anzahl * r.flaecheM2, 0)).toBeCloseTo(924, 0);
  });

  it('Fließtext ist kein Raumprogramm', async () => {
    const pdf = tablePdf([['Sehr geehrte Damen und Herren,'], ['anbei die Unterlagen.']], [{ x: 40 }]);
    expect(looksLikeProgram(await pdfTableRows(pdf))).toBe(false);
  });
});
