import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_PLAN_CONFIG, planBlock, UNIT_SIZES } from '../src/index.js';
import { coreContact } from '../src/floorplan.js';
import { CORNER_MAX_AREA, MIN_PIECE, unitTypeForArea } from '../src/cornerDivision.js';

// Eckmodul 17,4 × 17,4 m, Gebäudetiefe 12,3 m (Regeln A–D der Eckteilung, Nutzer 12.11.2026)
const corner = (L1: number, L2: number) => [{ x: 0, y: L1 }, { x: 0, y: 0 }, { x: L2, y: 0 }];
const plan = (units: string[], cl = corner(11.3, 11.3)) =>
  planBlock({
    centerline: cl, width: 12.3, typologyId: 'AF3_c_corner', variantId: 'x', units: units as never, numberOfFloors: 5,
    firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: Array(5).fill('apartments'), startGable: false, endGable: false,
    blockIndex: 0, buildingId: 't', cfg: DEFAULT_BLOCK_PLAN_CONFIG,
  });

describe('Eckteilung: Typ nach Fläche (Regel B)', () => {
  it('Flächenbänder: unter dem Band der 2 Zi → 1 Zi, Überlappung → kleinerer Typ, über 4 Zi → keiner', () => {
    expect(unitTypeForArea(35)).toBe('Studio');
    expect(unitTypeForArea(48)).toBe('Studio');
    expect(unitTypeForArea(60)).toBe('1-bed');
    expect(unitTypeForArea(70.1)).toBe('2-bed');
    expect(unitTypeForArea(83)).toBe('2-bed');
    expect(unitTypeForArea(90)).toBe('3-bed');
    expect(unitTypeForArea(CORNER_MAX_AREA)).toBe('3-bed');
    expect(CORNER_MAX_AREA).toBe(UNIT_SIZES['3-bed'].max);
    expect(unitTypeForArea(CORNER_MAX_AREA + 1)).toBeNull();
  });
});

describe('Eckteilung: Regeln A–D', () => {
  const p = plan(['2-bed', '2-bed', '2-bed']);
  it('drei Felder um den Eckkern, jedes Feld höchstens zwei Rechtecke, Typ nach Fläche, keine Wohnung über der 4-Zi-Obergrenze', () => {
    expect(p.cornerViolations).toBe(0);
    expect(p.teilung!.cores).toHaveLength(1);
    expect(p.teilung!.fields).toHaveLength(3);
    for (const f of p.teilung!.fields) expect(f.rects.length).toBeLessThanOrEqual(2);
    const floor0 = p.units[0]!.floor;
    for (const u of p.units.filter((x) => x.floor === floor0)) expect(u.area, `${u.type} ${u.area.toFixed(1)} m²`).toBeLessThanOrEqual(CORNER_MAX_AREA);
  });
  it('kein Streifen: außer dem Zugangsstreifen der Arm-1-Wohnung hat jedes Rechteck eine kurze Seite ≥ 3,5 m', () => {
    let strips = 0;
    for (const f of p.teilung!.fields)
      for (const r of f.rects) {
        const xs = r.map((q) => q.x);
        const ys = r.map((q) => q.y);
        const short = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        if (short < MIN_PIECE - 0.01) strips++;
      }
    expect(strips).toBeLessThanOrEqual(1);
  });
  it('jede Wohnung berührt den Kern (≥ 1,25 m)', () => {
    for (const t of p.layout.tiles) expect(coreContact(t, p.layout.cores)).toBeGreaterThanOrEqual(1.25 - 1e-6);
  });
  it('zu lange Arme (Wohnungen ohne Kern): alte Teilung bleibt, die Verletzungen werden gezählt', () => {
    const long = plan(['2-bed', '2-bed', '2-bed'], corner(11.3, 28));
    expect(long.cornerViolations).toBeGreaterThan(0);
  });
});
