/**
 * Dok. 78 G3 / Dok. 81 §11: Hochhaus mit Mittelgang Ende zu Ende wie im Betrieb – Engine (regenerateBuilding, Hochhauskern im
 * Nordband) → Generator mit verankerter Teilung. Weg A ohne Sprinkler (Kern K1-M, offener Gang als Nische an der Nordfassade), wo
 * der Stichflur durch den Durchgang höchstens 15 m bleibt (kurze Abschnitte), sonst Weg B (Kern K2-F2). Jeder Abschnitt plant mit
 * dem Hochhauskern, alle Hochhaus-Kernregeln bestehen.
 */
import { describe, expect, it } from 'vitest';
import { planHH, renderHH } from './hochhausHelpers';

const all = (v: any) => [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.passed, ...v.report.notCheckable].filter((f: any) => f.ruleId.startsWith('HH-'));

describe('Dok. 81 §11: Hochhaus mit Mittelgang (Weg A mit K1-M, sonst Weg B mit K2-F2)', () => {
  for (const [len, depth, floors, route] of [[28, 16, 10, 'A'], [28, 18, 10, 'B'], [32, 17, 12, 'B']] as const) {
    it(`${len} × ${depth} m, ${floors} Geschosse: Weg ${route}, Regeln HH bestanden`, () => {
      for (const { k, v, r, tried } of planHH(len, depth, floors)) {
        expect(r.precheck.hochhaus?.built, JSON.stringify(r.precheck.fatal)).toBe(true);
        expect(r.precheck.hochhaus?.route).toBe(route);
        expect(v, `Abschnitt ${k + 1}: ${tried.join(' | ')}`).not.toBeNull();
        renderHH(`MG-${len}x${depth}-${floors}G-A${k + 1}`, v);
        expect(v.floor.cores.every((c: any) => c.placement.baustein.kind === (route === 'A' ? 'stairHH-AM' : 'stairHH-flach'))).toBe(true);
        expect(v.floor.circulation.some((c: any) => c.kind === 'CORRIDOR')).toBe(true);
        const hh = all(v);
        const ids = route === 'A'
          ? ['HH-STR-LAGE', 'HH-OFFENER-GANG-LAGE', 'HH-OFFENER-GANG-BREITE', 'HH-TUERABSTAND-GANG', 'HH-FWA', 'HH-FWA-VORRAUM', 'HH-AUFZUG-2', 'HH-AUFZUG-VORRAUM', 'HH-FLUR-STICH', 'HH-FLUR-ZIEL', 'HH-FLUR-PFLICHT', 'HH-RW-35', 'HH-FWA-50', 'HH-RW-BREITE', 'HH-TUER-WOHNUNG']
          : ['HH-VORRAUM', 'HH-TUERABSTAND', 'HH-FWA', 'HH-FWA-VORRAUM', 'HH-AUFZUG-2', 'HH-FLUR-STICH', 'HH-FLUR-ZIEL', 'HH-FLUR-PFLICHT', 'HH-RW-35', 'HH-FWA-50', 'HH-RW-BREITE', 'HH-TUER-WOHNUNG'];
        const bad = hh.filter((f: any) => ids.includes(f.ruleId) && f.status !== 'pass');
        expect(bad.map((f: any) => `${f.ruleId}: ${f.message_de}`)).toEqual([]);
        for (const id of ids) expect(hh.some((f: any) => f.ruleId === id), id).toBe(true);
      }
    }, 900_000);
  }
});
