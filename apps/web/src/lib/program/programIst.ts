// Soll-Ist des Raumprogramms (Dok. 121 §8.4, N6): Programmtabelle zurück als XLSX mit Ist-Spalten (Fläche, Abweichung, Geschoss,
// Tageslicht, Nachbarschaften) und einem Blatt mit den Anteilen.
import type { Program } from '@plotra/engine/program';
import type { ProgramPlanResult } from '@plotra/engine/programPlan';
import type { Cell, Row, Sheet } from '../export/xlsx';
import { PAL } from '../palette.gen';

export interface ProgramIstText {
  check: string;
  summary: string;
  nr: string;
  area: string;
  room: string;
  type: string;
  target: string;
  actual: string;
  deviation: string;
  floor: string;
  daylight: string;
  adjacency: string;
  fulfilled: string;
  yes: string;
  no: string;
  open: string;
  tooBig: string;
  metric: string;
  value: string;
  share: string;
  areaShare: string;
  daylightShare: string;
  edgeShare: string;
  floorName: (f: number) => string;
}

// Stil wie der Szenario-Export (workbook.ts): Kopf klein und grau mit Haarlinie, keine Füllungen; Orange nur für Abweichungen
const head = (v: string): Cell => ({ v, s: { bold: true, size: 9, color: PAL.graphite75, bottom: PAL.graphite100, align: 'left' } });

/** Kanten eines Raums, die nicht erfüllt sind (Namen der Partner) */
function badPartners(p: Program, res: ProgramPlanResult, roomId: string): string[] {
  const name = (id: string) => p.rooms.find((r) => r.id === id)?.name ?? id;
  return res.edges.filter((e) => !e.ok && e.staerke !== 'soll' && (e.a === roomId || e.b === roomId)).map((e) => `${e.staerke === 'nicht' ? '≠ ' : ''}${name(e.a === roomId ? e.b : e.a)}`);
}

export function programIstSheets(p: Program, res: ProgramPlanResult, tx: ProgramIstText): Sheet[] {
  const tooBig = new Set(res.tooBig);
  const rows: Row[] = [[tx.nr, tx.area, tx.room, tx.type, tx.target, tx.actual, tx.deviation, tx.floor, tx.daylight, tx.adjacency, tx.fulfilled].map(head)];
  res.places.forEach((x, i) => {
    const dev = x.ist !== null && x.soll > 0 ? x.ist / x.soll - 1 : null;
    const bad = badPartners(p, res, x.roomId);
    const warn = { color: PAL.orange500 };
    rows.push([
      i + 1,
      x.bereich,
      x.nr > 1 || (p.rooms.find((r) => r.id === x.roomId)?.anzahl ?? 1) > 1 ? `${x.name} ${x.nr}` : x.name,
      x.raumart ?? '',
      { v: x.soll, s: { num: 'dec1' } },
      x.ist === null ? { v: tooBig.has(x.key) ? tx.tooBig : tx.open, s: warn } : { v: x.ist, s: { num: 'dec1' } },
      dev === null ? '' : { v: dev, s: { num: 'pct1', ...(x.areaOk ? {} : warn) } },
      x.floor === null ? '' : tx.floorName(x.floor),
      x.daylightNeed ? { v: x.daylight ? tx.yes : tx.no, s: x.daylight ? {} : warn } : '',
      bad.length ? { v: bad.join(', '), s: warn } : '',
      { v: x.ok ? tx.yes : tx.no, s: x.ok ? {} : warn }
    ]);
  });
  const pct = (v: number): Cell => ({ v, s: { num: 'pct' } });
  const summary: Sheet = {
    name: tx.summary,
    rows: [
      [head(tx.metric), head(tx.value)],
      [tx.share, pct(res.share)],
      [tx.areaShare, pct(res.areaShare)],
      [tx.daylightShare, pct(res.daylightShare)],
      [tx.edgeShare, pct(res.edgeShare)],
      [tx.open, res.unplaced.length]
    ],
    widths: [34, 12]
  };
  return [{ name: tx.check, rows, filterTo: rows.length - 1, widths: [5, 22, 34, 14, 9, 9, 9, 10, 10, 30, 9] }, summary];
}
