// Kleine XLSX-Datei (Office Open XML) ohne Bibliothek (Dok. 74 §12). Seit 30.11.2026 mit Gestaltung: Zellstile (Schrift,
// Füllung, Rahmen, Zahlenformat, Ausrichtung), Spaltenbreiten, fixierte Kopfzeile, Filter, Formeln mit Ergebnis, Blattfarbe,
// ohne Gitternetz, A4 quer. Der Server-Export liefert keine XLSX (501) – die Datei entsteht im Browser.
import { makeZip } from './zip';

export type Value = string | number | null | undefined;

/** Zahlenformate: Excel setzt Tausender- und Dezimaltrennzeichen nach der Sprache des Lesers */
export type NumFormat = 'int' | 'dec1' | 'dec2' | 'pct' | 'pct1';
const NUM_FMT: Record<NumFormat, [number, string]> = {
  int: [164, '#,##0'],
  dec1: [165, '#,##0.0'],
  dec2: [166, '#,##0.00'],
  pct: [167, '0%'],
  pct1: [168, '0.0%']
};

export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  /** Punkt, Standard 10 */
  size?: number;
  /** Schriftfarbe, Hex */
  color?: string;
  /** Füllung, Hex */
  fill?: string;
  num?: NumFormat;
  align?: 'left' | 'center' | 'right';
  /** Einzug in Stufen */
  indent?: number;
  /** Linie unten / oben, Hex */
  bottom?: string;
  top?: string;
  /** stärkere Linie oben (Summenzeile) */
  topMedium?: boolean;
}

export interface Cell {
  v: Value;
  /** Formel ohne „=“; `v` ist das zwischengespeicherte Ergebnis */
  f?: string;
  s?: CellStyle;
}
export type Row = (Value | Cell)[];

export interface Sheet {
  /** Blattname (max. 31 Zeichen, ohne : \ / ? * [ ]) */
  name: string;
  rows: Row[];
  /** Zeile (0-basiert) der Tabellenkopfzeile: Zeilen darüber bleiben beim Blättern stehen. Standard 0 */
  header?: number;
  /** Filter von der Kopfzeile bis zu dieser Zeile (0-basiert, einschließlich) */
  filterTo?: number;
  /** Spaltenbreiten in Zeichen; fehlende werden aus dem Inhalt geschätzt */
  widths?: number[];
  /** Zeilenhöhen in Punkt je Zeile (0-basiert) */
  heights?: Record<number, number>;
  /** Farbe des Blattreiters, Hex */
  tab?: string;
}

const FONT = 'Arial';
const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sheetName = (s: string) => s.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31) || 'Sheet';
export const col = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : col(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));
const argb = (hex: string) => `FF${hex.replace('#', '').toUpperCase()}`;
const isCell = (v: Value | Cell): v is Cell => typeof v === 'object' && v !== null;
/** Zahl oder Text, der wie eine Zahl aussieht („12.5“, „-3“) → Zahl; sonst Text */
function asNumber(v: string | number): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  return /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null;
}

/** sammelt Schriften, Füllungen, Rahmen und Zellformate ohne Doppelte */
class Styles {
  fonts: string[] = [];
  fills: string[] = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  borders: string[] = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  xfs: string[] = [];
  private index = new Map<string, number>();
  constructor() {
    this.font({});
    this.xf({});
  }
  private add(list: string[], item: string) {
    const i = list.indexOf(item);
    if (i >= 0) return i;
    list.push(item);
    return list.length - 1;
  }
  private font(s: CellStyle) {
    return this.add(this.fonts, `<font>${s.bold ? '<b/>' : ''}${s.italic ? '<i/>' : ''}<sz val="${s.size ?? 10}"/><color rgb="${argb(s.color ?? '#22292B')}"/><name val="${FONT}"/><family val="2"/></font>`);
  }
  xf(s: CellStyle): number {
    const key = JSON.stringify(s);
    const known = this.index.get(key);
    if (known !== undefined) return known;
    const font = this.font(s);
    const fill = s.fill ? this.add(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="${argb(s.fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const top = s.top ? `<top style="${s.topMedium ? 'medium' : 'thin'}"><color rgb="${argb(s.top)}"/></top>` : '<top/>';
    const bottom = s.bottom ? `<bottom style="thin"><color rgb="${argb(s.bottom)}"/></bottom>` : '<bottom/>';
    const border = s.top || s.bottom ? this.add(this.borders, `<border><left/><right/>${top}${bottom}<diagonal/></border>`) : 0;
    const num = s.num ? NUM_FMT[s.num][0] : 0;
    const align = s.align || s.indent ? `<alignment vertical="center"${s.align ? ` horizontal="${s.align}"` : ''}${s.indent ? ` indent="${s.indent}"` : ''}/>` : '<alignment vertical="center"/>';
    const i = this.xfs.length;
    this.xfs.push(`<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyFont="1"${fill ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''}${num ? ' applyNumberFormat="1"' : ''} applyAlignment="1">${align}</xf>`);
    this.index.set(key, i);
    return i;
  }
  xml(): string {
    const fmts = Object.values(NUM_FMT).map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${xml(code)}"/>`);
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<numFmts count="${fmts.length}">${fmts.join('')}</numFmts>` +
      `<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts>` +
      `<fills count="${this.fills.length}">${this.fills.join('')}</fills>` +
      `<borders count="${this.borders.length}">${this.borders.join('')}</borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
    );
  }
}

/** Kopfzeile ohne eigene Gestaltung (einfache Tabellen): fett, Linie unten */
const PLAIN_HEAD: CellStyle = { bold: true, bottom: '#22292B' };

/** geschätzte Spaltenbreiten aus dem längsten Inhalt ab der Kopfzeile */
function autoWidths(sheet: Sheet, header: number): number[] {
  const w: number[] = [];
  sheet.rows.forEach((row, r) => {
    if (r < header) return;
    row.forEach((v, c) => {
      const raw = isCell(v) ? v.v : v;
      if (raw === null || raw === undefined || raw === '') return;
      const n = typeof raw === 'number' ? raw.toLocaleString('en', { maximumFractionDigits: 2 }).length + 1 : String(raw).length;
      w[c] = Math.max(w[c] ?? 0, n);
    });
  });
  return w.map((n) => Math.min(48, Math.max(9, Math.round(n * 1.15 + 3))));
}

function sheetXml(sheet: Sheet, styles: Styles): string {
  const header = sheet.header ?? 0;
  const plain = sheet.rows.every((row) => row.every((v) => !isCell(v)));
  const auto = autoWidths(sheet, header);
  const widths = auto.map((w, i) => sheet.widths?.[i] ?? w);
  let lastCol = 0;
  const out: string[] = [];
  sheet.rows.forEach((row, r) => {
    lastCol = Math.max(lastCol, row.length - 1);
    const cells = row
      .map((item, c) => {
        const cell: Cell = isCell(item) ? item : { v: item };
        const ref = `${col(c)}${r + 1}`;
        const st = cell.s ?? (plain && r === header ? PLAIN_HEAD : undefined);
        const s = st ? ` s="${styles.xf(st)}"` : '';
        const v = cell.v;
        if (cell.f) {
          const n = typeof v === 'number' && Number.isFinite(v) ? `<v>${v}</v>` : '';
          return `<c r="${ref}"${s}><f>${xml(cell.f)}</f>${n}</c>`;
        }
        if (v === null || v === undefined || v === '') return st ? `<c r="${ref}"${s}/>` : '';
        const n = asNumber(v);
        return n !== null ? `<c r="${ref}"${s}><v>${n}</v></c>` : `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`;
      })
      .join('');
    const ht = sheet.heights?.[r];
    out.push(`<row r="${r + 1}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells}</row>`);
  });
  const tab = sheet.tab ? `<sheetPr><tabColor rgb="${argb(sheet.tab)}"/><pageSetUpPr fitToPage="1"/></sheetPr>` : '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>';
  const frozen = sheet.rows.length > header + 1;
  const pane = frozen ? `<pane ySplit="${header + 1}" topLeftCell="A${header + 2}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${header + 2}" sqref="A${header + 2}"/>` : '';
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const filter = sheet.filterTo !== undefined ? `<autoFilter ref="${filterRef(sheet, lastCol)}"/>` : '';
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `${tab}<sheetViews><sheetView workbookViewId="0" showGridLines="0">${pane}</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="19" customHeight="1"/>${cols}<sheetData>${out.join('')}</sheetData>${filter}` +
    `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>` +
    `<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`
  );
}

function filterRef(sheet: Sheet, lastCol: number): string {
  const header = sheet.header ?? 0;
  const width = Math.max(1, sheet.rows[header]?.length ?? lastCol + 1);
  return `A${header + 1}:${col(width - 1)}${(sheet.filterTo ?? header) + 1}`;
}

export function xlsxWorkbook(sheets: Sheet[], meta: { title?: string; creator?: string } = {}): Uint8Array {
  const list = sheets.length ? sheets : [{ name: 'Sheet', rows: [] }];
  const names: string[] = [];
  for (const s of list) {
    let n = sheetName(s.name);
    for (let k = 2; names.includes(n); k++) n = `${sheetName(s.name).slice(0, 28)} ${k}`;
    names.push(n);
  }
  const styles = new Styles();
  const sheetFiles = list.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s, styles) }));
  const quoted = (n: string) => `'${n.replace(/'/g, "''")}'`;
  const defined = list
    .map((s, i) => (s.filterTo !== undefined ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xml(quoted(names[i]!))}!${filterRef(s, 0).replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')}</definedName>` : ''))
    .join('');
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const files = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`
    },
    {
      name: 'docProps/core.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(meta.title ?? '')}</dc:title><dc:creator>${xml(meta.creator ?? 'PLOTRA')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${defined ? `<definedNames>${defined}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${list.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
    },
    ...sheetFiles,
    { name: 'xl/styles.xml', data: styles.xml() }
  ];
  return makeZip(files);
}
