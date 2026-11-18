import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Teilung } from '@plotra/engine';
import { applyPlanOps, type PlanOp } from './planEdit';
import { fpModelToBuilding, type FpModel, type FpVariant } from './floorPlanDto';
import { toLocal } from './planWall';
import { absorbedByDivision, divisionMoves, divisionState, userDivision, withTeilung, withoutUserDivision } from './planDivision';
import type { BuildingObject } from '../types';

// Neustadt, Haus 1, Abschnitt 0: Zeile mit sechs Wohnungen (wie planWall.test.ts). Trennwände bei x = 6,25 / 12,5 / 19 (bis zum Kern,
// y ≤ 5,15) / 26,25 / 32,5 m im Modellrahmen; Kern 16,875–21,25 × 5,15–8,65.
const base = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const part = (): FpModel => (base.model as FpModel[])[0]!;
const frame = () => part().frame;

/** Rechteck im Modellrahmen → gebäudelokaler Ring (wie die Engine die Teilung schreibt) */
const R = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => fpModelToBuilding(frame(), p as [number, number]));
const teilung = (): Teilung => ({
  schema: 'plotra-teilung/1',
  revision: 1,
  cores: [{ id: 'c0', rect: R(16.875, 5.15, 21.25, 9), kind: 'stair+lift' }],
  fields: [
    { id: 'f0', coreId: 'c0', unitType: 'Studio', rects: [R(0, 0, 6.25, 9)], nominalAreaM2: 50 },
    { id: 'f1', coreId: 'c0', unitType: 'Studio', rects: [R(6.25, 0, 12.5, 9)], nominalAreaM2: 50 },
    { id: 'f2', coreId: 'c0', unitType: 'Studio', rects: [R(12.5, 0, 19, 5.15), R(12.5, 5.15, 16.875, 9)], nominalAreaM2: 50 },
    { id: 'f3', coreId: 'c0', unitType: 'Studio', rects: [R(19, 0, 26.25, 5.15), R(21.25, 5.15, 26.25, 9)], nominalAreaM2: 50 },
    { id: 'f4', coreId: 'c0', unitType: 'Studio', rects: [R(26.25, 0, 32.5, 9)], nominalAreaM2: 50 },
    { id: 'f5', coreId: 'c0', unitType: 'Studio', rects: [R(32.5, 0, 38.125, 9)], nominalAreaM2: 50 },
  ],
  typologyId: 'AF3_a',
  variantId: '1',
});
const building = (t: Teilung = teilung()): BuildingObject =>
  ({ id: 'b1', type: 'building', detailing: { type: 'detailed', blocks: [{ centerline: [], teilung: t }] } }) as unknown as BuildingObject;
const edited = (ops: PlanOp[]) => {
  const r = applyPlanOps(base, ops);
  expect(r.skipped).toBe(0);
  return r.variant;
};
/** x-Spannen (Modellrahmen) der Kacheln eines Felds */
const xs = (t: Teilung, id: string) =>
  t.fields.find((f) => f.id === id)!.rects.map((r) => {
    const l = r.map((p) => toLocal(frame(), p)[0]);
    return [Math.round(Math.min(...l) * 1000) / 1000, Math.round(Math.max(...l) * 1000) / 1000];
  });

describe('divisionMoves', () => {
  it('verschobene Trennwand → alte Achse gebäudelokal und Versatz längs ihrer linken Normalen', () => {
    const m = divisionMoves(base, edited([{ op: 'wall.move', id: 'w21', delta: 0.5 }]));
    expect(m).toHaveLength(1);
    expect(m[0]!.offset).toBeCloseTo(0.5, 4);
    const a = toLocal(frame(), m[0]!.a), b = toLocal(frame(), m[0]!.b);
    expect(a[0]).toBeCloseTo(6.25, 3);
    expect(b[0]).toBeCloseTo(6.25, 3);
  });
  it('Innenwände, Möbel und unverschobene Fassung ergeben nichts', () => {
    expect(divisionMoves(base, base)).toEqual([]);
    expect(divisionMoves(base, edited([{ op: 'wall.move', id: 'w28', delta: -0.5 }]))).toEqual([]);
  });
  it('schiefes Teilstück: keine Ableitung', () => {
    const skew = { ...base, model: [{ ...part(), skew: { rectified: true, bends: [] } }] } as FpVariant;
    const ed = applyPlanOps(skew, [{ op: 'wall.move', id: 'w21', delta: 0.5 }]).variant;
    expect(divisionMoves(skew, ed)).toEqual([]);
  });
});

describe('userDivision', () => {
  it('Trennwand f0|f1 um 0,5 m: beide Felder folgen, Kern und übrige Felder bleiben; danach „übernommen“', () => {
    const ed = edited([{ op: 'wall.move', id: 'w21', delta: 0.5 }]);
    const d = userDivision(building(), 0, base, ed)!;
    expect(d.moved.sort()).toEqual(['f0', 'f1']);
    expect(xs(d.teilung, 'f0')).toEqual([[0, 5.75]]);
    expect(xs(d.teilung, 'f1')).toEqual([[5.75, 12.5]]);
    for (const id of ['f2', 'f3', 'f4', 'f5']) expect(d.teilung.fields.find((f) => f.id === id)).toEqual(teilung().fields.find((f) => f.id === id));
    expect(d.teilung.cores).toEqual(teilung().cores);
    expect(d.teilung.user?.fields.sort()).toEqual(['f0', 'f1']);
    expect(divisionState(d, building(), 0)).toBe('pending');
    // übernommen: gleiche Bearbeitung ändert die Teilung nicht mehr
    const b2 = withTeilung(building(), 0, d.teilung);
    const d2 = userDivision(b2, 0, base, ed)!;
    expect(d2.moved).toEqual([]);
    expect(divisionState(d2, b2, 0)).toBe('applied');
    // Vorgabe aufheben: Grenzen bleiben, Markierung weg
    const b3 = withoutUserDivision(b2, 0);
    const t3 = (b3.detailing as unknown as { blocks: { teilung: Teilung }[] }).blocks[0]!.teilung;
    expect(t3.user).toBeUndefined();
    expect(t3.fields).toEqual(d.teilung.fields);
  });

  it('Trennwand bis zum Kern (w24): nur die unteren Kacheln von f2/f3 wandern, die Kanten am Kern bleiben', () => {
    const d = userDivision(building(), 0, base, edited([{ op: 'wall.move', id: 'w24', delta: -0.5 }]))!;
    expect(d.rejected).toBe(0);
    expect(xs(d.teilung, 'f2')).toEqual([[12.5, 19.5], [12.5, 16.875]]);
    expect(xs(d.teilung, 'f3')).toEqual([[19.5, 26.25], [21.25, 26.25]]);
  });

  it('zwei Schritte an derselben Wand: es gilt die Endlage', () => {
    const d = userDivision(building(), 0, base, edited([{ op: 'wall.move', id: 'w26', delta: 0.25 }, { op: 'wall.move', id: 'w26', delta: 0.5 }]))!;
    expect(xs(d.teilung, 'f3')).toEqual([[19, 25.5], [21.25, 25.5]]);
    expect(xs(d.teilung, 'f4')).toEqual([[25.5, 32.5]]);
  });

  it('ohne Teilung oder ohne Trennwand-Verschiebung: null', () => {
    const noTeilung = { ...building(), detailing: { type: 'detailed', blocks: [{ centerline: [] }] } } as unknown as BuildingObject;
    expect(userDivision(noTeilung, 0, base, edited([{ op: 'wall.move', id: 'w21', delta: 0.5 }]))).toBeNull();
    expect(userDivision(building(), 0, base, base)).toBeNull();
    expect(divisionState(null, building(), 0)).toBe('none');
  });

  it('Teilung ohne eine einzige passende Grenze (ein Feld für mehrere Wohnungen): der Plan stammt aus einer anderen Teilung', () => {
    const t = teilung();
    t.fields = [{ ...t.fields[0]!, rects: [R(0, 0, 38.125, 9)] }];
    const d = userDivision(building(t), 0, base, edited([{ op: 'wall.move', id: 'w21', delta: 0.5 }]))!;
    expect(d.moved).toEqual([]);
    expect(divisionState(d, building(t), 0)).toBe('foreign');
  });
});

describe('absorbedByDivision', () => {
  it('nur Trennwand-Verschiebungen, deren Endlage die übernommene Teilung schon trägt (Review 18.11.)', () => {
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w21', delta: 0.5 }, { op: 'wall.move', id: 'w28', delta: -0.5 }, { op: 'room.rename', id: 'r1', label: 'X' }];
    // ohne Vorgabe: nichts aufgegangen
    expect(ops.filter(absorbedByDivision(building(), 0, base, ops))).toEqual([]);
    // w21 übernommen, w28 nicht: nur w21 entfällt
    const d = userDivision(building(), 0, base, edited([ops[0]!]))!;
    expect(d.moved.length).toBeGreaterThan(0);
    const adopted = building(d.teilung);
    expect(ops.filter(absorbedByDivision(adopted, 0, base, ops))).toEqual([ops[0]]);
    // Vorgabe ohne passende Grenze (Kennzeichen user, Grenzen unverändert): nichts entfällt
    const flagged = building({ ...teilung(), user: { source: 'plan-edit', fields: ['f0', 'f1'] } });
    expect(ops.filter(absorbedByDivision(flagged, 0, base, ops))).toEqual([]);
  });
});

describe('Plan aus einer anderen Teilung (Browsertest 18.11.)', () => {
  it('Haus 2: Teilung des Gebäudes wurde seit dem Plan neu gerechnet → „foreign“ statt „unmatched“', () => {
    const h2 = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-haus2.json', import.meta.url), 'utf8')) as FpVariant;
    const other = JSON.parse(readFileSync(new URL('./__fixtures__/teilung-haus2-anders.json', import.meta.url), 'utf8')) as Teilung;
    const b = building(other);
    const res = applyPlanOps(h2, [{ op: 'wall.move', id: 'w18', delta: 0.25 }]);
    const d = userDivision(b, 0, h2, res.variant)!;
    expect(d.moved).toEqual([]);
    expect(d.foreign).toBe(true);
    expect(divisionState(d, b, 0)).toBe('foreign');
  });
  it('passende Teilung bleibt „pending“ (Neustadt)', () => {
    const w = part().walls.find((x) => x.kind === 'trenn')!;
    const d = userDivision(building(), 0, base, edited([{ op: 'wall.move', id: w.id, delta: 0.25 }]))!;
    expect(d.foreign).toBe(false);
  });
});

describe('Übernommene Trennwand nachjustieren (Review 18.11.)', () => {
  it('erst +0,5 m übernehmen, dann +1,0 m: die neue Lage lässt sich wieder übernehmen', () => {
    const d1 = userDivision(building(), 0, base, edited([{ op: 'wall.move', id: 'w21', delta: 0.5 }]))!;
    const adopted = building(d1.teilung);
    const d2 = userDivision(adopted, 0, base, edited([{ op: 'wall.move', id: 'w21', delta: 1.0 }]))!;
    expect(divisionState(d2, adopted, 0)).toBe('pending');
    const again = building(d2.teilung);
    expect(divisionState(userDivision(again, 0, base, edited([{ op: 'wall.move', id: 'w21', delta: 1.0 }])), again, 0)).toBe('applied');
  });
});
