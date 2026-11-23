/**
 * Dok. 78 G3: Hochhaus mit Mittelgang (Weg B) Ende zu Ende wie im Betrieb – Engine (regenerateBuilding, Hochhauskern K2-F2 im
 * Nordband) → Generator mit verankerter Teilung. Jeder Abschnitt plant mit dem Hochhauskern, alle Hochhaus-Kernregeln bestehen.
 */
import { describe, expect, it } from 'vitest';
import { planHH, renderHH } from './hochhausHelpers';

describe('Dok. 78 G3: Hochhaus mit Mittelgang (Weg B)', () => {
  for (const [len, depth, floors] of [[28, 18, 10], [32, 17, 12]] as const) {
    it(`${len} × ${depth} m, ${floors} Geschosse: Hochhauskern K2-F2, Regeln HH bestanden`, () => {
      for (const { k, v, r, tried } of planHH(len, depth, floors)) {
        expect(r.precheck.hochhaus?.built, JSON.stringify(r.precheck.fatal)).toBe(true);
        expect(v, `Abschnitt ${k + 1}: ${tried.join(' | ')}`).not.toBeNull();
        renderHH(`MG-${len}x${depth}-${floors}G-A${k + 1}`, v);
        expect(v.floor.cores.every((c: any) => c.placement.baustein.kind === 'stairHH-flach')).toBe(true);
        expect(v.floor.circulation.some((c: any) => c.kind === 'CORRIDOR')).toBe(true);
        const hh = [...v.report.hard, ...v.report.warnings, ...v.report.passed, ...v.report.notCheckable].filter((f: any) => f.ruleId.startsWith('HH-'));
        const ids = ['HH-VORRAUM', 'HH-TUERABSTAND', 'HH-FWA', 'HH-FWA-VORRAUM', 'HH-AUFZUG-2', 'HH-FLUR-STICH', 'HH-FLUR-ZIEL', 'HH-FLUR-PFLICHT', 'HH-RW-35', 'HH-FWA-50', 'HH-RW-BREITE', 'HH-TUER-WOHNUNG'];
        const bad = hh.filter((f: any) => ids.includes(f.ruleId) && f.status !== 'pass');
        expect(bad.map((f: any) => `${f.ruleId}: ${f.message_de}`)).toEqual([]);
        for (const id of ids) expect(hh.some((f: any) => f.ruleId === id), id).toBe(true);
      }
    }, 900_000);
  }
});
