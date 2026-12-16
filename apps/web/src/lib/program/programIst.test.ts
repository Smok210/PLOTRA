import { describe, expect, it } from 'vitest';
import type { Program } from '@plotra/engine/program';
import type { ProgramPlanResult } from '@plotra/engine/programPlan';
import { programIstSheets, type ProgramIstText } from './programIst';
import { xlsxWorkbook } from '../export/xlsx';

const tx: ProgramIstText = {
  check: 'Soll-Ist', summary: 'Übersicht', nr: 'Nr.', area: 'Bereich', room: 'Raum', type: 'Raumart', target: 'Soll', actual: 'Ist', deviation: 'Abw.', floor: 'Geschoss',
  daylight: 'Licht', adjacency: 'Kanten', fulfilled: 'Erfüllt', yes: 'ja', no: 'nein', open: 'offen', tooBig: 'zu groß', metric: 'Kennzahl', value: 'Wert',
  share: 'Räume', areaShare: 'Fläche', daylightShare: 'Licht', edgeShare: 'muss', floorName: (f) => `${f}. OG`
};
const p: Program = {
  nutzung: 'office', quelle: 'test',
  rooms: [
    { id: 'a', bereich: 'Leitung', name: 'Büro', anzahl: 2, flaecheM2: 20, raumart: 'BUERO', tageslicht: true },
    { id: 'b', bereich: 'Leitung', name: 'Saal', anzahl: 1, flaecheM2: 300, raumart: 'BESPRECHUNG' }
  ],
  edges: [{ id: 'e', a: 'a', b: 'b', staerke: 'muss' }]
} as never;
const place = (o: object) => ({ bereich: 'Leitung', daylightNeed: false, daylight: false, areaOk: true, edgesOk: true, ok: true, floor: 1, buildingId: 'g', block: 0, ...o });
const res = {
  places: [
    place({ key: 'a#1', roomId: 'a', nr: 1, name: 'Büro', raumart: 'BUERO', soll: 20, ist: 19.2, daylightNeed: true, daylight: true }),
    place({ key: 'a#2', roomId: 'a', nr: 2, name: 'Büro', raumart: 'BUERO', soll: 20, ist: 24, daylightNeed: true, daylight: false, areaOk: false, ok: false }),
    place({ key: 'b#1', roomId: 'b', nr: 1, name: 'Saal', soll: 300, ist: null, floor: null, areaOk: false, ok: false })
  ],
  edges: [{ id: 'e', a: 'a', b: 'b', staerke: 'muss', ok: false, distance: null }],
  share: 1 / 3, areaShare: 1 / 3, daylightShare: 2 / 3, edgeShare: 0,
  unplaced: ['b#1'], tooBig: ['b#1'], layouts: new Map()
} as unknown as ProgramPlanResult;

describe('Programmtabelle mit Ist-Spalten (Dok. 121 N6)', () => {
  it('eine Zeile je Raum mit Ist, Abweichung, Geschoss, Licht, Kanten; Übersicht mit Anteilen; Datei entsteht', () => {
    const [check, sum] = programIstSheets(p, res, tx);
    expect(check!.rows.length).toBe(4);
    const r2 = check!.rows[2]!.map((c) => (c && typeof c === 'object' ? c.v : c));
    expect(r2[2]).toBe('Büro 2');
    expect(r2[5]).toBe(24);
    expect(r2[6]).toBeCloseTo(0.2);
    expect(r2[7]).toBe('1. OG');
    expect(r2[8]).toBe('nein');
    expect(r2[9]).toBe('Saal');
    const r3 = check!.rows[3]!.map((c) => (c && typeof c === 'object' ? c.v : c));
    expect(r3[5]).toBe('zu groß');
    expect(r3[10]).toBe('nein');
    expect(sum!.rows[1]![1]).toMatchObject({ v: 1 / 3 });
    expect(xlsxWorkbook([check!, sum!]).length).toBeGreaterThan(1000);
  });
});
