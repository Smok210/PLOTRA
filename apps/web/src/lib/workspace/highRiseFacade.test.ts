import { describe, expect, it } from 'vitest';
import { parapetCheck, timberWallsOf, TIMBER_STYLES } from './highRiseFacade';
import { withFacadeRows, type HighRisePlanSummary } from './highRiseChecks';
import { suggestStyles } from './facadeSuggest';

type O = Parameters<typeof parapetCheck>[0]['openings'][number];
const op = (kind: O['kind'], x: number, L: number, floorZ: number, sill: number, h: number): O =>
  ({ face: null, kind, group: null, a: { x, y: 0 }, u: { x: 1, y: 0 }, n: { x: 0, y: -1 }, L, z0: floorZ + sill, z1: floorZ + sill + h, guard: false, sill: sill > 0, depth: 0, floorZ, zone: 'regular', side: 'S', front: null, noise: null }) as O;

describe('Hochhaus-Fassade (Dok. 81 Phase E)', () => {
  it('Fenster über Fenster: Streifen 1,6 m erfüllt', () => {
    const r = parapetCheck({ openings: [op('window', 0, 1.2, 0, 0.9, 1.4), op('window', 0, 1.2, 3, 0.9, 1.4)], slabs: [] });
    expect(r.pairs).toBe(1);
    expect(r.short).toBe(0);
    expect(r.minAny).toBeCloseTo(1.6, 6);
  });
  it('Fenstertür über Fenster: 0,7 m ohne Platte nicht erfüllt, mit Balkon 1,5 m erfüllt', () => {
    const os = [op('window', 0, 1.2, 0, 0, 2.3), op('french', 0.1, 1.0, 3, 0, 2.3)];
    const bad = parapetCheck({ openings: os, slabs: [] });
    expect(bad.short).toBe(1);
    expect(bad.min).toBeCloseTo(0.7, 6);
    const ring = [{ x: -0.5, y: 0 }, { x: 2, y: 0 }, { x: 2, y: -1.5 }, { x: -0.5, y: -1.5 }];
    const ok = parapetCheck({ openings: os, slabs: [{ ring, z: 3, rails: [] }] });
    expect(ok.short).toBe(0);
    expect(ok.bySlab).toBe(1);
    // zu schmale Platte (nur 0,6 m tief) zählt nicht
    const thin = parapetCheck({ openings: os, slabs: [{ ring: ring.map((p) => ({ x: p.x, y: Math.max(p.y, -0.6) })), z: 3, rails: [] }] });
    expect(thin.short).toBe(1);
  });
  it('versetzte Öffnungen ohne Überdeckung zählen nicht', () => {
    const r = parapetCheck({ openings: [op('window', 0, 1.2, 0, 0, 2.3), op('french', 3, 1.0, 3, 0, 2.3)], slabs: [] });
    expect(r.pairs).toBe(0);
  });
  it('Holz: Stile gesperrt, Vorschläge ohne Holz, Zeile im Blatt', () => {
    expect(TIMBER_STYLES.has('timber')).toBe(true);
    expect(TIMBER_STYLES.has('timber_grey')).toBe(true);
    expect(TIMBER_STYLES.has('render')).toBe(false);
    const facts = { land: 'BY' as never, neighbours: 10, meanHeight: 7, coverage: 0.1 };
    expect(suggestStyles(facts).some((s) => TIMBER_STYLES.has(s.id))).toBe(true);
    expect(suggestStyles(facts, true).some((s) => TIMBER_STYLES.has(s.id))).toBe(false);
    expect(timberWallsOf({ wall: 'plaster_white', scopes: { top: { wall: 'timber', groups: {} } } })).toEqual(['timber']);
    const s: HighRisePlanSummary = { tier: 'bis30', route: 'A', core: 'stairHH-A', rows: [{ id: 'HH-ZELLE-BRUESTUNG', label: 'x', ref: '8.1', status: 'open', message: 'in der Fassade festlegen' }], assumptions: [], perFloor: null, ground: null, roof: null };
    const out = withFacadeRows(s, [{ timber: ['timber'], parapet: { pairs: 4, short: 1, min: 0.7, minAny: 0.7, bySlab: 0 } }]);
    expect(out.rows.map((r) => [r.id, r.status])).toEqual([['HH-ZELLE-BRUESTUNG', 'fail'], ['HH-FASSADE-NB', 'fail']]);
    // Weg B: Brüstung bleibt die Zeile des Generators
    const b = withFacadeRows({ ...s, route: 'B' }, [{ timber: [], parapet: { pairs: 4, short: 1, min: 0.7, minAny: 0.7, bySlab: 0 } }]);
    expect(b.rows.find((r) => r.id === 'HH-ZELLE-BRUESTUNG')?.status).toBe('open');
    expect(b.rows.find((r) => r.id === 'HH-FASSADE-NB')?.status).toBe('pass');
    // Weg C (Dok. 81 Phase G): ebenfalls Brandzellen ohne Sprinkler – die Brüstung wird an der Fassade gemessen
    const c = withFacadeRows({ ...s, route: 'C' }, [{ timber: [], parapet: { pairs: 4, short: 1, min: 0.7, minAny: 0.7, bySlab: 0 } }]);
    expect(c.rows.find((r) => r.id === 'HH-ZELLE-BRUESTUNG')?.status).toBe('fail');
  });
});
