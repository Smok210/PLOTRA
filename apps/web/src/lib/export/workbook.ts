// Excel-Export der Variante (30.11.2026): vier gestaltete Blätter – Kennzahlen, Wohnungsmix, Gebäude, Wohnungen.
// Jedes Blatt: Titel (Projekt – Variante), Unterzeile (Blatt · PLOTRA · Datum), Graphit-Kopfzeile, feine Linien,
// Zahlenformate, Summenzeile mit TEILERGEBNIS-Formeln (folgen dem Filter). Wohnungstypen als Farbfeld in der Farbe der App.
import { PAL } from '../palette.gen';
import type { ScenarioStatistics, StatRow } from '../workspace/statistics';
import { col, type Cell, type CellStyle, type NumFormat, type Row, type Sheet } from './xlsx';
import type { RoomRow, UnitRow } from './tables';

export interface WorkbookText {
  title: string;
  date: string;
  keyFigures: string;
  mix: string;
  buildings: string;
  apartments: string;
  metric: string;
  value: string;
  sections: { areas: string; ratios: string; quantities: string };
  zones: string;
  zoneType: string;
  area: string;
  building: string;
  floors: string;
  floor: string;
  unit: string;
  type: string;
  count: string;
  share: string;
  avgSize: string;
  gfa: string;
  nia: string;
  units: string;
  total: string;
  groundFloor: string;
  /** Blatt „Nutzungen“ (Dok. 121 §14.2): Blattname, Spalte Nutzung, Leitgröße, Stellplatz-Richtwert */
  /** Blatt „Räume“: Blattname, Spalten Raum und Arbeitsplätze */
  roomsSheet?: string;
  room?: string;
  workplaces?: string;
  usesSheet?: string;
  use?: string;
  lead?: string;
  parkingGuide?: string;
  /** übersetzter Name einer Nutzung und Text ihrer Leitgrößen */
  useName?: (id: string) => string;
  leadText?: (id: string, leads: Record<string, number>) => string;
  /** übersetzter Wohnungstyp */
  unitType: (name: string) => string;
}

export interface WorkbookInput {
  stats: Pick<ScenarioStatistics, 'areas' | 'ratios' | 'quantities' | 'statisticsZones' | 'buildings'> & Partial<Pick<ScenarioStatistics, 'uses'>>;
  rows: { areas: StatRow[]; ratios: StatRow[]; quantities: StatRow[] };
  units: UnitRow[];
  /** Räume der Büro-, Hotel- und Wohnheimgeschosse (Blatt „Räume“, Dok. 121) */
  rooms?: RoomRow[];
  unitTypes: readonly string[];
  /** Farbe je Wohnungstyp (wie in der App) */
  unitColor: (type: string) => string;
  text: WorkbookText;
}

// Ruhig und klar (Nutzer 30.11.2026): kein Gitternetz, keine Füllungen, keine Linien zwischen den Zeilen. Nur eine
// Haarlinie unter der Kopfzeile und über der Summe; Kopf klein und grau, Zahlen rechtsbündig in gleich breiten Spalten
// (verborgenes Raster); Wohnungstypen mit kleinem Farbquadrat statt Farbfläche.
const INK = PAL.graphite100;
const MUTED = PAL.graphite75;
const S = {
  title: { bold: true, size: 14, color: INK } satisfies CellStyle,
  sub: { size: 9, color: MUTED } satisfies CellStyle,
  head: { bold: true, size: 9, color: MUTED, bottom: INK, align: 'left' } satisfies CellStyle,
  headNum: { bold: true, size: 9, color: MUTED, bottom: INK, align: 'right' } satisfies CellStyle,
  section: { bold: true, color: INK } satisfies CellStyle,
  text: {} satisfies CellStyle,
  label: { color: MUTED } satisfies CellStyle,
  total: { bold: true, top: INK } satisfies CellStyle
};
const num = (v: number | undefined, f: NumFormat, extra: CellStyle = {}): Cell => ({ v: v === undefined || !Number.isFinite(v) ? null : v, s: { num: f, ...extra } });
const r2 = (v: number) => Math.round(v * 100) / 100;
/** Wohnungstyp: kleines Quadrat (■) in der Wohnungsfarbe als eigene schmale Spalte, daneben der Text. Die Farbe steckt in der
 * Zellschrift, nicht in farbigem Text innerhalb der Zelle – so zeigen Excel, Numbers und LibreOffice sie gleich. */
const swatch = (color: string): Cell => ({ v: '■', s: { color, size: 11, align: 'left' } });
const SW = 3;
/** gleiche Breite für alle Zahlenspalten: das verborgene Raster */
const NUMW = 14;
/** Dezimalstellen der Kennzahl (statistics.ts: -1 = gerundet auf ganze m²) → Zahlenformat */
const fmtOf = (d: number | undefined): NumFormat => (d === 2 ? 'dec2' : d === 1 ? 'dec1' : 'int');

/** Titel, Unterzeile, Leerzeile: die Tabelle beginnt in Zeile 4 (Index 3) */
function head(text: WorkbookText, sheet: string, columns: (string | [string, 'r'])[]): Row[] {
  return [
    [{ v: text.title, s: S.title }],
    [{ v: `${sheet} · PLOTRA · ${text.date}`, s: S.sub }],
    [],
    columns.map((c) => (Array.isArray(c) ? { v: c[0], s: S.headNum } : { v: c, s: S.head }))
  ];
}
const HEIGHTS = { 0: 26, 1: 16, 2: 18, 3: 22 };
const HEADER = 3;

/** Summenzeile: Text in Spalte A, TEILERGEBNIS(109 = Summe) über die Datenzeilen für die angegebenen Spalten */
function totalRow(width: number, label: string, first: number, last: number, sums: Record<number, { value: number; num: NumFormat; fn?: number }>): Row {
  const row: Row = [];
  for (let c = 0; c < width; c++) {
    const s = sums[c];
    if (c === 0) row.push({ v: label, s: S.total });
    else if (s) row.push({ v: s.value, f: `SUBTOTAL(${s.fn ?? 109},${col(c)}${first + 1}:${col(c)}${last + 1})`, s: { ...S.total, num: s.num } });
    else row.push({ v: null, s: S.total });
  }
  return row;
}

function keyFiguresSheet(inp: WorkbookInput): Sheet {
  const T = inp.text;
  const rows: Row[] = head(T, T.keyFigures, [T.metric, [T.value, 'r']]);
  for (const [key, list] of Object.entries(inp.rows) as [keyof WorkbookInput['rows'], StatRow[]][]) {
    if (!list.length) continue;
    if (rows.length > HEADER + 1) rows.push([]);
    rows.push([{ v: T.sections[key], s: S.section }]);
    for (const r of list) rows.push([{ v: r.label, s: { ...(r.indent ? S.label : S.text), indent: r.indent ? 2 : 1 } }, num(r.value, fmtOf(r.decimals))]);
  }
  const zones = inp.stats.statisticsZones;
  if (zones.length) {
    rows.push([], []);
    rows.push([
      { v: T.zones, s: S.head },
      { v: T.zoneType, s: S.head },
      ...[T.area, `${T.gfa} [m²]`, `${T.nia} [m²]`, T.units, ...inp.unitTypes.map(T.unitType)].map((v) => ({ v, s: S.headNum }))
    ]);
    for (const z of zones) {
      rows.push([
        { v: z.name, s: S.text },
        { v: z.type, s: S.label },
        num(Math.round(z.area), 'int'),
        num(Math.round(z.areas.grossFloorArea), 'int'),
        num(Math.round(z.areas.netInternalArea), 'int'),
        num(z.quantities.numberOfUnits, 'int'),
        ...inp.unitTypes.map((u) => num(z.quantities.unitsByType[u] ?? 0, 'int', { color: MUTED }))
      ]);
    }
  }
  return { name: T.keyFigures, rows, header: HEADER, heights: HEIGHTS, widths: [34, NUMW, NUMW, NUMW, NUMW, NUMW, NUMW, NUMW, NUMW, NUMW, NUMW] };
}

function mixSheet(inp: WorkbookInput): Sheet {
  const T = inp.text;
  const rows: Row[] = head(T, T.mix, ['', T.type, [T.count, 'r'], [T.share, 'r'], [T.avgSize, 'r'], [`${T.nia} [m²]`, 'r']]);
  const total = inp.units.length;
  const first = rows.length;
  const types = [...inp.unitTypes, ...new Set(inp.units.map((u) => u.type).filter((t) => !inp.unitTypes.includes(t)))];
  const totalNia = inp.units.reduce((a, u) => a + u.nia, 0);
  for (const type of types) {
    const list = inp.units.filter((u) => u.type === type);
    if (!list.length) continue;
    const nia = list.reduce((a, u) => a + u.nia, 0);
    const r = rows.length + 1;
    rows.push([
      swatch(inp.unitColor(type)),
      { v: T.unitType(type), s: S.text },
      num(list.length, 'int'),
      { v: total ? list.length / total : 0, f: `C${r}/C$${first + 1 + countTypes(inp, types)}`, s: { num: 'pct1' } },
      num(r2(nia / list.length), 'dec1'),
      num(r2(nia), 'int')
    ]);
  }
  const last = rows.length - 1;
  const sumRow = rows.length + 1;
  rows.push([
    { v: null, s: S.total },
    { v: T.total, s: S.total },
    { v: total, f: `SUM(C${first + 1}:C${last + 1})`, s: { ...S.total, num: 'int' } },
    { v: 1, s: { ...S.total, num: 'pct' } },
    { v: total ? r2(totalNia / total) : 0, f: `IFERROR(F${sumRow}/C${sumRow},0)`, s: { ...S.total, num: 'dec1' } },
    { v: r2(totalNia), f: `SUM(F${first + 1}:F${last + 1})`, s: { ...S.total, num: 'int' } }
  ]);
  return { name: T.mix, rows, header: HEADER, heights: HEIGHTS, widths: [SW, 20, NUMW, NUMW, NUMW, NUMW] };
}
/** Zeilenzahl der Typen mit Wohnungen: daraus die Zeile der Summe (für den Anteil) */
function countTypes(inp: WorkbookInput, types: string[]) {
  return types.filter((t) => inp.units.some((u) => u.type === t)).length;
}

function buildingsSheet(inp: WorkbookInput): Sheet {
  const T = inp.text;
  const rows: Row[] = head(T, T.buildings, [T.building, [T.floors, 'r'], [`${T.gfa} [m²]`, 'r'], [`${T.nia} [m²]`, 'r'], [T.units, 'r']]);
  const first = rows.length;
  const b = inp.stats.buildings;
  b.forEach((x, i) => rows.push([{ v: `${T.building} ${i + 1}`, s: S.text }, num(x.floors, 'int'), num(r2(x.gfa), 'int'), num(r2(x.nia), 'int'), num(x.units, 'int')]));
  const last = rows.length - 1;
  if (b.length) {
    rows.push(
      totalRow(5, T.total, first, last, {
        2: { value: r2(b.reduce((a, x) => a + x.gfa, 0)), num: 'int' },
        3: { value: r2(b.reduce((a, x) => a + x.nia, 0)), num: 'int' },
        4: { value: b.reduce((a, x) => a + x.units, 0), num: 'int' }
      })
    );
  }
  return { name: T.buildings, rows, header: HEADER, filterTo: b.length ? last : undefined, heights: HEIGHTS, widths: [22, NUMW, NUMW, NUMW, NUMW] };
}

function apartmentsSheet(inp: WorkbookInput): Sheet {
  const T = inp.text;
  const rows: Row[] = head(T, T.apartments, [T.building, [T.floor, 'r'], [T.unit, 'r'], T.type, [`${T.nia} [m²]`, 'r'], [`${T.gfa} [m²]`, 'r']]);
  const first = rows.length;
  for (const u of inp.units) {
    rows.push([
      { v: `${T.building} ${u.building}`, s: S.text },
      u.floor === 0 ? { v: T.groundFloor, s: { ...S.label, align: 'right' } } : num(u.floor, 'int', { color: MUTED }),
      num(u.unit, 'int', { color: MUTED }),
      { v: T.unitType(u.type), s: S.text },
      num(r2(u.nia), 'dec1'),
      num(r2(u.gfa), 'dec1')
    ]);
  }
  const last = rows.length - 1;
  if (inp.units.length) {
    rows.push(
      totalRow(6, T.total, first, last, {
        3: { value: inp.units.length, num: 'int', fn: 103 },
        4: { value: r2(inp.units.reduce((a, u) => a + u.nia, 0)), num: 'dec1' },
        5: { value: r2(inp.units.reduce((a, u) => a + u.gfa, 0)), num: 'dec1' }
      })
    );
  }
  return { name: T.apartments, rows, header: HEADER, filterTo: inp.units.length ? last : undefined, heights: HEIGHTS, widths: [22, NUMW, NUMW, 16, NUMW, NUMW] };
}

/** Räume der Büro-, Hotel- und Wohnheimgeschosse (Dok. 121): Gebäude, Geschoss, Einheit, Raum, Arbeitsplätze, Fläche */
function roomsSheet(inp: WorkbookInput): Sheet {
  const T = inp.text;
  const list = inp.rooms ?? [];
  const rows: Row[] = head(T, T.roomsSheet!, [T.building, [T.floor, 'r'], T.unit, T.room!, [T.workplaces!, 'r'], [T.area, 'r']]);
  const first = rows.length;
  for (const r of list)
    rows.push([
      { v: `${T.building} ${r.building}`, s: S.text },
      r.floor === 0 ? { v: T.groundFloor, s: { ...S.label, align: 'right' } } : num(r.floor, 'int', { color: MUTED }),
      { v: r.unit, s: S.text },
      { v: r.room, s: S.text },
      r.workplaces === null ? { v: '', s: S.text } : num(r.workplaces, 'int'),
      num(r2(r.area), 'dec1')
    ]);
  const last = rows.length - 1;
  if (list.length)
    rows.push(
      totalRow(6, T.total, first, last, {
        4: { value: list.reduce((a, r) => a + (r.workplaces ?? 0), 0), num: 'int' },
        5: { value: r2(list.reduce((a, r) => a + r.area, 0)), num: 'dec1' }
      })
    );
  return { name: T.roomsSheet!, rows, header: HEADER, filterTo: list.length ? last : undefined, heights: HEIGHTS, widths: [22, NUMW, 22, 26, NUMW, NUMW] };
}

/** Nutzungen (Dok. 121 §14.2): BGF, NUF, Geschosse, Leitgröße und Stellplatz-Richtwert je Nutzung */
function usesSheet(inp: WorkbookInput): Sheet {
  const T = inp.text;
  const u = inp.stats.uses ?? [];
  const rows: Row[] = head(T, T.usesSheet!, [T.use!, [T.floors, 'r'], [`${T.gfa} [m²]`, 'r'], [`${T.nia} [m²]`, 'r'], T.lead!, [T.parkingGuide!, 'r']]);
  const first = rows.length;
  for (const r of u)
    rows.push([
      { v: T.useName?.(r.use) ?? r.use, s: S.text },
      num(r.floors, 'int'),
      num(r2(r.gfa), 'int'),
      num(r2(r.nia), 'int'),
      { v: T.leadText?.(r.use, r.leads) ?? '', s: S.text },
      r.parking === null ? { v: '', s: S.text } : num(Math.round(r.parking), 'int')
    ]);
  const last = rows.length - 1;
  if (u.length)
    rows.push(
      totalRow(6, T.total, first, last, {
        2: { value: r2(u.reduce((a, x) => a + x.gfa, 0)), num: 'int' },
        3: { value: r2(u.reduce((a, x) => a + x.nia, 0)), num: 'int' }
      })
    );
  return { name: T.usesSheet!, rows, header: HEADER, filterTo: u.length ? last : undefined, heights: HEIGHTS, widths: [26, NUMW, NUMW, NUMW, 34, NUMW] };
}

/** die Blätter; Wohnungsmix und Wohnungen nur, wenn es Grundrisse mit Wohnungen gibt, Nutzungen nur mit Text dafür */
export function scenarioSheets(inp: WorkbookInput): Sheet[] {
  const sheets = [keyFiguresSheet(inp)];
  if (inp.units.length) sheets.push(mixSheet(inp));
  sheets.push(buildingsSheet(inp));
  if (inp.text.usesSheet && inp.stats.uses?.length) sheets.push(usesSheet(inp));
  if (inp.units.length) sheets.push(apartmentsSheet(inp));
  if (inp.text.roomsSheet && inp.rooms?.length) sheets.push(roomsSheet(inp));
  return sheets;
}
