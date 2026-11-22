import { describe, expect, it } from 'vitest';
import { crc32, makeZip } from './zip';
import { xlsxWorkbook } from './xlsx';

describe('zip und xlsx (Dok. 74 §12)', () => {
  it('crc32 wie zlib', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
  it('zip: Signaturen und Einträge', () => {
    const z = makeZip([{ name: 'a.txt', data: 'hallo' }, { name: 'ü.txt', data: 'x' }]);
    const v = new DataView(z.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint32(z.length - 22, true)).toBe(0x06054b50);
    expect(v.getUint16(z.length - 22 + 10, true)).toBe(2);
  });
  it('xlsx: drei Blätter, Zahlen als Zahlen, Text maskiert', () => {
    const bytes = xlsxWorkbook([
      { name: 'Kennzahlen', rows: [['Kennwert', 'Wert'], ['BGF', '17276.5'], ['A & B', 3]] },
      { name: 'Gebäude', rows: [['Gebäude'], ['Gebäude 1']] },
      { name: 'Wohnungen', rows: [] }
    ]);
    const s = new TextDecoder().decode(bytes);
    expect(s).toContain('xl/worksheets/sheet3.xml');
    expect(s).toContain('<v>17276.5</v>');
    expect(s).toContain('A &amp; B');
    expect(s).toContain('<sheet name="Gebäude"');
  });
});
