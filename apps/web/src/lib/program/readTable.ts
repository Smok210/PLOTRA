// Tabellen im Browser lesen (Raumprogramm-Import, Dok. 121 §8.1): XLSX ohne Bibliothek (ZIP + DecompressionStream, XML per Muster,
// damit es auch im Test ohne DOM läuft) und CSV/TSV mit erkanntem Trennzeichen. Ergebnis: Blätter als Zeilen × Zellen.

export type TableCell = string | number | null;
export interface TableSheet {
  name: string;
  rows: TableCell[][];
}

const dec = new TextDecoder();

/** ZIP-Einträge aus dem zentralen Verzeichnis (Methode 0 = gespeichert, 8 = Deflate) */
async function unzip(buf: ArrayBuffer, want: (name: string) => boolean): Promise<Map<string, Uint8Array>> {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  // Ende des zentralen Verzeichnisses von hinten suchen (Kommentar bis 64 KiB)
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--)
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error('not-zip');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map<string, Uint8Array>();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!want(name)) continue;
    const lnlen = dv.getUint16(local + 26, true);
    const lxlen = dv.getUint16(local + 28, true);
    const start = local + 30 + lnlen + lxlen;
    const data = u8.subarray(start, start + csize);
    if (method === 0) out.set(name, data);
    else if (method === 8) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      out.set(name, new Uint8Array(await new Response(stream).arrayBuffer()));
    }
  }
  return out;
}

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()] ?? _,
  );
/** Text aller <t>-Läufe (Rich Text in sharedStrings und inlineStr) */
const runs = (xml: string) => [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => unxml(m[1]!)).join('');
const attr = (tag: string, a: string) => tag.match(new RegExp(`\\s${a}="([^"]*)"`))?.[1];

/** Spaltenbuchstaben → Index (A → 0, AA → 26) */
const colIndex = (ref: string) => {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Blätter einer XLSX-Datei (Reihenfolge der Arbeitsmappe) */
export async function readXlsx(buf: ArrayBuffer): Promise<TableSheet[]> {
  const files = await unzip(buf, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(n));
  const text = (n: string) => (files.has(n) ? dec.decode(files.get(n)!) : '');
  const shared = [...text('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => runs(m[1]!));
  const rels = new Map([...text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id') ?? '', (attr(m[0], 'Target') ?? '').replace(/^\/?xl\//, '').replace(/^\//, '')]));
  const sheets = [...text('xl/workbook.xml').matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)].map((m) => ({ name: unxml(attr(m[0], 'name') ?? 'Sheet'), path: `xl/${rels.get(attr(m[0], 'r:id') ?? '') ?? ''}` }));
  // ohne Arbeitsmappe (selten): alle Blätter in Dateireihenfolge
  if (!sheets.length) for (const n of files.keys()) if (n.startsWith('xl/worksheets/')) sheets.push({ name: n.replace(/^.*\/|\.xml$/g, ''), path: n });
  const out: TableSheet[] = [];
  for (const s of sheets) {
    const x = text(s.path);
    if (!x) continue;
    const rows: TableCell[][] = [];
    for (const rm of x.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const rIdx = Number(attr(rm[0].slice(0, rm[0].indexOf('>') + 1), 'r') ?? rows.length + 1) - 1;
      const row: TableCell[] = [];
      let next = 0;
      for (const cm of rm[2]!.matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const head = `<c${cm[1]}>`;
        const ref = attr(head, 'r');
        const ci = ref ? colIndex(ref) : next;
        next = ci + 1;
        const t = attr(head, 't');
        const body = cm[2] ?? '';
        const v = body.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
        let val: TableCell = null;
        if (t === 's') val = v !== undefined ? shared[Number(v)] ?? null : null;
        else if (t === 'inlineStr') val = runs(body);
        else if (t === 'str' || t === 'e') val = v !== undefined ? unxml(v) : null;
        else if (t === 'b') val = v === '1' ? 'ja' : 'nein';
        else if (v !== undefined) {
          const n = Number(v);
          val = Number.isFinite(n) ? n : unxml(v);
        }
        row[ci] = val;
      }
      for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = null;
      rows[Math.max(rows.length, rIdx)] = row;
    }
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    out.push({ name: s.name, rows });
  }
  return out;
}

/** CSV/TSV: Trennzeichen aus der ersten Zeilen (Tab, Semikolon, Komma), Anführungszeichen nach RFC 4180 */
export function readCsv(text: string): TableSheet[] {
  const src = text.replace(/^﻿/, '');
  const sample = src.split(/\r?\n/).slice(0, 20).join('\n');
  const count = (ch: string) => (sample.match(new RegExp(ch === '\t' ? '\\t' : `\\${ch}`, 'g')) ?? []).length;
  const sep = ['\t', ';', ','].map((c) => [c, count(c)] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: TableCell[][] = [];
  let row: TableCell[] = [];
  let cell = '';
  let quoted = false;
  const push = () => {
    const c = cell.trim();
    row.push(c === '' ? null : c);
    cell = '';
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && !cell.trim()) quoted = true;
    else if (ch === sep) push();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      push();
      rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell || row.length) {
    push();
    rows.push(row);
  }
  return [{ name: 'CSV', rows }];
}

export const isTableFile = (name: string) => /\.(xlsx|xlsm|csv|tsv|txt)$/i.test(name);

/** Datei → Blätter (XLSX oder CSV/TSV) */
export async function readTableFile(file: File): Promise<TableSheet[]> {
  if (/\.(xlsx|xlsm)$/i.test(file.name)) return readXlsx(await file.arrayBuffer());
  const buf = new Uint8Array(await file.arrayBuffer());
  // Windows-1252 für ältere Excel-CSV, sonst UTF-8
  let text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (text.includes('�')) text = new TextDecoder('windows-1252').decode(buf);
  return readCsv(text);
}
