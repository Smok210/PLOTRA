import { describe, expect, it } from 'vitest';
import { xlsxWorkbook } from '../export/xlsx';
import { crc32 } from '../export/zip';
import { readCsv, readXlsx } from './readTable';
import { programFromSheets } from './importProgram';

const rows = [
  ['Raumprogramm Testbau'],
  [],
  ['Nr.', 'Raum', 'Anzahl', 'Fläche je Raum', 'Bemerkung'],
  ['1', 'Büros'],
  ['1.01', 'Einzelbüro', 10, 12.5, ''],
  ['1.02', 'Doppelbüro & Team', 4, 20, 'direkt an 1.03'],
  ['1.03', 'Besprechung <8 P.>', 2, 22, ''],
  ['2', 'Service'],
  ['2.01', 'Teeküche', 1, 10, ''],
  ['2.02', 'WC D/H', 2, 12, ''],
];

/** ZIP mit Deflate (wie Excel), um den Entpacker zu prüfen */
async function deflateZip(entries: { name: string; data: string }[]): Promise<ArrayBuffer> {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let off = 0;
  for (const e of entries) {
    const raw = enc.encode(e.data);
    const comp = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const name = enc.encode(e.name);
    const lh = new Uint8Array(30 + name.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(14, crc32(raw), true);
    lv.setUint32(18, comp.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, name.length, true);
    lh.set(name, 30);
    const ch = new Uint8Array(46 + name.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(16, crc32(raw), true);
    cv.setUint32(20, comp.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, off, true);
    ch.set(name, 46);
    parts.push(lh, comp);
    central.push(ch);
    off += lh.length + comp.length;
  }
  const cdSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, off, true);
  const all = new Uint8Array(off + cdSize + 22);
  let p = 0;
  for (const x of [...parts, ...central, end]) {
    all.set(x, p);
    p += x.length;
  }
  return all.buffer;
}

describe('Tabellen lesen', () => {
  it('XLSX aus dem eigenen Export (gespeichert) zurücklesen', async () => {
    const book = xlsxWorkbook([{ name: 'Leer', rows: [['x']] }, { name: 'Programm', rows }]);
    const sheets = await readXlsx(book.buffer.slice(book.byteOffset, book.byteOffset + book.byteLength) as ArrayBuffer);
    expect(sheets.map((s) => s.name)).toEqual(['Leer', 'Programm']);
    const p = sheets[1]!.rows;
    // der eigene Export schreibt „1.01“ als Zahl und lässt leere Zellen weg
    expect(p[4]).toEqual([1.01, 'Einzelbüro', 10, 12.5]);
    expect(p[6]![1]).toBe('Besprechung <8 P.>');
    const imp = programFromSheets(sheets, 'test.xlsx')!;
    expect(imp.sheet).toBe('Programm');
    expect(imp.program.rooms).toHaveLength(5);
    expect(imp.report.recognition).toBe(1);
  });

  it('XLSX mit Deflate, sharedStrings mit Rich Text und Lücken in den Spalten', async () => {
    const buf = await deflateZip([
      { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="Raumprogramm" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="x"/></Relationships>' },
      { name: 'xl/sharedStrings.xml', data: '<sst><si><t>Raum</t></si><si><r><t>Flä</t></r><r><t xml:space="preserve">che</t></r></si><si><t>Büro &amp; Co</t></si></sst>' },
      { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="3"><c r="A3" t="s"><v>2</v></c><c r="C3"><v>12.5</v></c></row></sheetData></worksheet>' },
    ]);
    const [s] = await readXlsx(buf);
    expect(s!.rows[0]).toEqual(['Raum', null, 'Fläche']);
    expect(s!.rows[1]).toEqual([]);
    expect(s!.rows[2]).toEqual(['Büro & Co', null, 12.5]);
  });

  it('CSV mit Semikolon, Anführungszeichen und deutschen Zahlen', () => {
    const [s] = readCsv('﻿Raum;Anzahl;Fläche\r\n"Besprechung; groß";1;"45,5"\r\nWC;2;12\r\nTeeküche;1;9\r\n');
    expect(s!.rows[1]).toEqual(['Besprechung; groß', '1', '45,5']);
    const imp = programFromSheets([s!], 'x.csv')!;
    expect(imp.program.rooms[0]!.flaecheM2).toBe(45.5);
  });

  it('Tabelle ohne Räume ist kein Raumprogramm', () => {
    expect(programFromSheets(readCsv('a,b\n1,2\n'), 'x.csv')).toBeNull();
  });
});
