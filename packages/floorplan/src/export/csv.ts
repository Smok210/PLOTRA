/**
 * CSV exports (module-contracts §4.11). UTF-8 with BOM (Excel recognises umlauts), CRLF line ends,
 * ';' and decimal comma by default (German Excel). Numbers are written without thousands separators.
 */
import type { ExportArtifact, ExportOptions, Finding, FindingStatus, RuleBasis, RuleCategory, Severity, Unit, Variant } from '@/model';
import { exportFilename, exportFilenameMulti, inferState, type ExportContext } from './filename';
import { dataSourceLines } from './meta';

export const CSV_HEADERS = {
  rooms: ['Wohnung', 'Raum', 'Typ', 'Fläche netto', 'WoFlV', 'Breite min', 'Fassade', 'Fensterfläche', 'Fensterquote'],
  units: ['Variante', 'Wohnung', 'Typ', 'Personen', 'WoFlV', 'Förderdeckel', 'in Band', 'Score'],
  findings: ['Regel', 'Kategorie', 'Grundlage', 'Schwere', 'Status', 'Gemessen', 'Gefordert', 'Rechtsbezug', 'URL', 'geprüft'],
} as const;

const BOM = '﻿';
const CSV_MIME = 'text/csv;charset=utf-8';

interface Fmt { delim: string; comma: boolean }

function fmtOf(o: Partial<ExportOptions>): Fmt {
  const delim = o.csvDelimiter ?? ';';
  return { delim, comma: o.decimalComma ?? delim === ';' };
}

/** Fixed decimals, no grouping, decimal comma optional, no "-0". */
export function csvNumber(x: number, digits: number, comma: boolean): string {
  if (!Number.isFinite(x)) return '';
  let s = x.toFixed(digits);
  if (/^-0(\.0*)?$/.test(s)) s = s.slice(1);
  return comma ? s.replace('.', ',') : s;
}

/** Number with up to `digits` decimals, trailing zeros removed. */
function csvNumberTrim(x: number, digits: number, comma: boolean): string {
  let s = csvNumber(x, digits, false);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  return comma ? s.replace('.', ',') : s;
}

function cell(v: string, delim: string): string {
  return /["\r\n]/.test(v) || v.includes(delim) ? `"${v.replace(/"/g, '""')}"` : v;
}

function toCsv(header: readonly string[], rows: string[][], f: Fmt, ctx: ExportContext = {}): string {
  // AP-12: attribution as leading '# …' lines (one cell each), only when the caller passes data sources
  const comments = dataSourceLines(ctx.dataSources).map((c) => cell(`# ${c}`, f.delim));
  const lines = [...comments, header.map((h) => cell(h, f.delim)).join(f.delim), ...rows.map((r) => r.map((c) => cell(c, f.delim)).join(f.delim))];
  return BOM + lines.join('\r\n') + '\r\n';
}

const unitLabel = (i: number): string => `WE ${i + 1}`;
const yesNo = (b: boolean): string => (b ? 'ja' : 'nein');

/** Room list of one variant: Wohnung;Raum;Typ;Fläche netto;WoFlV;Breite min;Fassade;Fensterfläche;Fensterquote */
export function toCsvRooms(v: Variant, o: ExportOptions & ExportContext): ExportArtifact {
  const f = fmtOf(o);
  const rows: string[][] = [];
  v.floor.units.forEach((u: Unit, i) => {
    for (const r of u.rooms) {
      const winArea = u.windows.filter((w) => w.roomId === r.id).reduce((a, w) => a + (w.roughWidth * w.roughHeight) / 1e6, 0);
      rows.push([
        unitLabel(i),
        r.label_de,
        r.type,
        csvNumber(r.areaNet, 2, f.comma),
        csvNumber(r.areaWoFlV, 2, f.comma),
        csvNumber(r.minWidth / 1000, 2, f.comma),
        csvNumber(r.facadeLength / 1000, 2, f.comma),
        csvNumber(winArea, 2, f.comma),
        r.areaNet > 0 ? csvNumber(winArea / r.areaNet, 3, f.comma) : '',
      ]);
    }
  });
  return { filename: exportFilename(v, 'raeume.csv', o.isoDate ?? '', o.state), mime: CSV_MIME, data: toCsv(CSV_HEADERS.rooms, rows, f, o) };
}

/** Unit list of several variants: Variante;Wohnung;Typ;Personen;WoFlV;Förderdeckel;in Band;Score */
export function toCsvUnits(vs: readonly Variant[], o: ExportOptions & ExportContext): ExportArtifact {
  const f = fmtOf(o);
  const rows: string[][] = [];
  for (const v of vs) {
    v.floor.units.forEach((u, i) => {
      const cap = u.metrics.band.cap;
      rows.push([
        `V${v.rank < 10 ? '0' : ''}${v.rank}`,
        unitLabel(i),
        u.unitType,
        String(u.persons),
        csvNumber(u.metrics.woflv, 2, f.comma),
        cap === null ? '' : csvNumber(cap, 2, f.comma),
        yesNo(u.metrics.band.inBand),
        csvNumber(v.score.perUnit[u.id] ?? v.score.S, 3, f.comma),
      ]);
    });
  }
  const first = vs[0];
  const state = o.state ?? (first ? inferState(first) : null);
  return { filename: exportFilenameMulti('wohnungen.csv', o.isoDate ?? '', state), mime: CSV_MIME, data: toCsv(CSV_HEADERS.units, rows, f, o) };
}

const CATEGORY_DE: Record<RuleCategory, string> = { law: 'Recht', funding: 'Förderung', design: 'Entwurf' };
const BASIS_DE: Record<RuleBasis, string> = { statute: 'Gesetz', funding: 'Förderrichtlinie', designFact: 'Entwurf (belegt)', designInference: 'Entwurf (Annahme)' };
const SEVERITY_DE: Record<Severity, string> = { hard: 'hart', warning: 'Warnung', info: 'Info' };
const STATUS_DE: Record<FindingStatus, string> = { pass: 'erfüllt', fail: 'nicht erfüllt', notCheckable: 'nicht prüfbar' };
const UNIT_DE: Record<NonNullable<Finding['unit']>, string> = { m: 'm', m2: 'm²', count: '', ratio: '', deg: '°', h: 'h', '': '' };

function measure(x: number | string | undefined, unit: Finding['unit'], comma: boolean): string {
  if (x === undefined || x === '') return '';
  if (typeof x === 'string') return x;
  const u = unit ? UNIT_DE[unit] : '';
  const n = csvNumberTrim(x, 3, comma);
  return u ? `${n} ${u}` : n;
}

const uniq = (xs: string[]): string[] => [...new Set(xs.filter((x) => x.length > 0))];

/** Findings of one variant: Regel;Kategorie;Grundlage;Schwere;Status;Gemessen;Gefordert;Rechtsbezug;URL;geprüft */
export function toCsvFindings(v: Variant, o: ExportOptions & ExportContext): ExportArtifact {
  const f = fmtOf(o);
  const r = v.report;
  const all = [...r.hard, ...r.warnings, ...r.info, ...r.notCheckable, ...r.passed];
  const rows = all.map((x) => [
    x.ruleId,
    CATEGORY_DE[x.category],
    BASIS_DE[x.basis],
    SEVERITY_DE[x.severity],
    STATUS_DE[x.status],
    measure(x.measured, x.unit, f.comma),
    measure(x.required, x.unit, f.comma),
    uniq(x.provenance.map((p) => p.ref)).join(' | '),
    uniq(x.provenance.map((p) => p.url ?? '')).join(' | '),
    yesNo(x.verified),
  ]);
  return { filename: exportFilename(v, 'befunde.csv', o.isoDate ?? '', o.state), mime: CSV_MIME, data: toCsv(CSV_HEADERS.findings, rows, f, o) };
}
