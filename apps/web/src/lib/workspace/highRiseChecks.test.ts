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

  it('Höhenvergleich: Mehrfläche des Hochhauskerns zu drei Vierteln Wohnfläche unter der Grenze', () => {
    const c = heightComparison({ units: 8, wf: 420, bgf: 576, coreFlur: 110 }, 12, 8, 1);
    expect(c.below).toEqual({ floors: 8, units: 64, wf: Math.round((420 + 80 * 0.75) * 8) });
    expect(c.chosen).toEqual({ floors: 12, units: 96, wf: 5040 });
    expect(c.extraCoreM2).toBe(960);
  });
});
