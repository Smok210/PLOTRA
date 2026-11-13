import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_PLAN_CONFIG, planBlock, UNIT_SIZES } from '../src/index.js';
import { coreContact } from '../src/floorplan.js';
import { CORNER_MAX_AREA, MIN_PIECE, divideCorner, unitTypeForArea, windowPlaces, type CornerGeom } from '../src/cornerDivision.js';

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

// Eckmodul Tiefe 13,5 m rechtwinklig, Reihenende ohne Giebel (Eckmatrix 13.11.2026, d-O-90-70x70-t13.5)
const g135: CornerGeom = { xa: 0.15, xs: 4.6, xb: 17.6, cx0: 4.6, cx1: 9.725, y0: -6.25, y1: 6.25, fyi: 0.1, coreY0: 0.4, arm1: 4.45, startGable: false, endGable: false, door: 1.25 };

describe('Eckteilung: Fensterplätze und tiefenbewusster Typ (Regeln D/E)', () => {
  it('Fensterplätze: je zusammenhängendem Fassadenabschnitt floor((Länge − 0,25) / 2,9)', () => {
    // 2-Zi-Streifen am Reihenanfang: zwei Fassaden à 4,45 m → 1 + 1
    expect(windowPlaces(g135, [{ f: 0, x0: 0.15, x1: 4.6, y0: -6.25, y1: 6.25 }])).toBe(2);
    // Feld vor dem Kern: nur die Südfassade 5,125 m → 1
    expect(windowPlaces(g135, [{ f: 0, x0: 4.6, x1: 9.725, y0: -6.25, y1: 0.1 }])).toBe(1);
    // Arm 1 (4,45 m breit, ohne Giebel): zwei Seiten à 4,45 m → 2 (reicht für 3 Zi nicht)
    expect(windowPlaces(g135, [{ f: 1, x0: 5.1, x1: 17.6, y0: 6.25, y1: 10.7 }])).toBe(2);
  });
  it('L-Feld aus Bein und schmalem Arm (72 m², zwei Fassadenenden) wird nicht als 3 Zi, die Teilung hat nur ableitbare Felder', () => {
    const fields = divideCorner(g135, [60, 88, 76, 60]);
    expect(fields).not.toBeNull();
    for (const f of fields!) {
      const places = windowPlaces(g135, f.rects);
      const need = ({ Studio: 1, '1-bed': 2, '2-bed': 3, '3-bed': 4 } as Record<string, number>)[f.type] as number;
      expect(places, `${f.type} ${f.area.toFixed(1)} m²`).toBeGreaterThanOrEqual(need);
    }
    // kein 4-Zi-Feld bei dieser Tiefe (Nettofläche reicht für 68 m² Mindestflächen + Flur nicht)
    expect(fields!.some((f) => f.type === '3-bed')).toBe(false);
  });
});
