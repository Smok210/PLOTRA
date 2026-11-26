import { describe, expect, it } from 'vitest';
import { heightComparison, highRisePlanSummary } from './highRiseChecks';

const hh = (checks: any[]) => ({ tier: 'bis30', route: 'B', built: true, topFloorM: 27, core: 'K2-F2', checks });

describe('Berichtsblatt Hochhaus: Regeln aus dem Grundriss', () => {
  it('knappster Messwert je Regel, nicht erfüllt geht vor', () => {
    const a = hh([
      { id: 'HH-RW-35', title: '', status: 'pass', severity: 'hard', message: 'A 20 m', measured: 20 },
      { id: 'HH-TUERABSTAND', title: '', status: 'pass', severity: 'hard', message: 'T 3,2 m', measured: 3.2 },
    ]);
    const b = hh([
      { id: 'HH-RW-35', title: '', status: 'pass', severity: 'hard', message: 'B 28 m', measured: 28 },
      { id: 'HH-TUERABSTAND', title: '', status: 'fail', severity: 'hard', message: 'T 2,9 m', measured: 2.9 },
      { id: 'HH-FLUR-STICH', title: '', status: 'pass', severity: 'hard', message: 'Ring (Annahme)', measured: 18 },
    ]);
    const s = highRisePlanSummary([a, b] as any)!;
    expect(s.rows.find((r) => r.id === 'HH-RW-35')!.message).toBe('B 28 m');
    expect(s.rows.find((r) => r.id === 'HH-TUERABSTAND')!.status).toBe('fail');
    expect(s.assumptions).toEqual(['Ring (Annahme)']);
  });

  it('Weg C (Dok. 81 Phase G): Zeilen des Treppenpaars nur bei Weg C', () => {
    const checks = [
      { id: 'HH-TR-FENSTER', title: '', status: 'pass', severity: 'hard', message: 'Zwei notwendige Treppenräume ohne Fenster, jeder mit Vorraum' },
      { id: 'HH-RW-UNABHAENGIG', title: '', status: 'pass', severity: 'hard', message: 'entgegengesetzt', measured: 20 },
    ];
    const c = highRisePlanSummary([{ ...hh(checks), route: 'C', core: 'K3-F' }] as any)!;
    expect(c.rows.map((r) => r.id)).toEqual(['HH-TR-FENSTER', 'HH-RW-UNABHAENGIG']);
    expect(c.rows[0]!.label).toBe('Two stairwells, with lobby or at the open gallery');
    const b = highRisePlanSummary([hh(checks)] as any)!;
    expect(b.rows.map((r) => r.id)).toEqual([]);
  });

  it('Höhenvergleich: Mehrfläche des Hochhauskerns zu drei Vierteln Wohnfläche unter der Grenze', () => {
    const c = heightComparison({ units: 8, wf: 420, bgf: 576, coreFlur: 110 }, 12, 8, 1);
    expect(c.below).toEqual({ floors: 8, units: 64, wf: Math.round((420 + 80 * 0.75) * 8) });
    expect(c.chosen).toEqual({ floors: 12, units: 96, wf: 5040 });
    expect(c.extraCoreM2).toBe(960);
  });
});

describe('Dok. 81 Phase F: Erdgeschoss-Skizze', () => {
  const sq = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const v = (ground: boolean) => ({
    outline: sq(0, 0, 20, 12), units: [{ index: 1, polygon: sq(0, 0, 8, 12) }, { index: 2, polygon: sq(12, 0, 20, 12) }],
    cores: [{ stair: sq(8, 6, 12, 12), landing: sq(8, 0, 12, 6) }], circulation: [{ kind: 'LANDING', polygon: sq(8, 0, 12, 6) }],
    metrics: { bgfM2: 240, wohnflaecheM2: 150, effizienz: 0.6, wohnungen: 2, mix: {} },
    hochhaus: { tier: 'bis30', route: 'B', built: true, topFloorM: 27, core: 'K2-F2', checks: [], ...(ground ? { groundFloor: { units: [2], rooms: [{ kind: 'foyer', label: 'Foyer', areaM2: 48, polygon: sq(12, 0, 16, 12) }], doors: [{ kind: 'feuerwehr', a: { x: 13, y: 0 }, b: { x: 14.5, y: 0 } }], stairExits: ['fassade'] } } : {}) },
  }) as never;
  it('ohne Erdgeschoss im Ergebnis keine Skizze', () => {
    expect(highRisePlanSummary([(v(false) as any).hochhaus], [v(false)])!.ground).toBeNull();
  });
  it('weichende Wohnung, Räume und Türen der Eingangszone', () => {
    const g = highRisePlanSummary([(v(true) as any).hochhaus], [v(true)])!.ground!;
    expect(g.unitsTypical).toBe(2);
    expect(g.unitsGround).toBe(1);
    expect(g.units.map((u) => u.kept)).toEqual([true, false]);
    expect(g.rooms.map((r) => r.kind)).toEqual(['foyer']);
    expect(g.doors[0]!.kind).toBe('feuerwehr');
  });
});

describe('Dok. 81 Phase F: Dachaufsicht', () => {
  const sq = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const v = (roofTopM: number, topM: number) => ({
    outline: sq(0, 0, 28, 18), units: [], cores: [], circulation: [], metrics: { wohnungen: 0, wohnflaecheM2: 0, bgfM2: 0 },
    hochhaus: { tier: 'bis30', route: 'B', built: true, topFloorM: 27, core: 'K2-F2', checks: [{ id: 'HH-DACH-HOEHE', title: 'x', status: 'pass', severity: 'info', message: `bis ${topM} m`, measured: topM, unit: 'm' }], roof: { items: [{ kind: 'treppe', label: 'Treppenraum', areaM2: 15, heightM: 3, ventM2: 1, polygon: sq(10, 6, 13, 11) }], roofTopM, topM } },
  });
  it('Aufbauten aller Abschnitte, höchster Punkt und knappste Zeile (größter Wert)', () => {
    const a = v(30, 33), b = v(36, 39);
    const s = highRisePlanSummary([(a as any).hochhaus, (b as any).hochhaus], [a, b] as any)!;
    expect(s.roof!.items.length).toBe(2);
    expect(s.roof!.topM).toBe(39);
    expect(s.rows.find((r) => r.id === 'HH-DACH-HOEHE')!.message).toBe('bis 39 m');
  });
});
