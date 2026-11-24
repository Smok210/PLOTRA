/**
 * Dok. 81 Phase E: Weg A ohne Sprinkler am Laubengang – Kern K1-G (Sicherheitstreppenraum und Feuerwehraufzug am offenen Gang,
 * zweiter Aufzug mit Vorraum, keine Druckbelüftung). Engine → Generator wie in der App (Teilung mit Ersatzkette).
 */
import { describe, expect, it } from 'vitest';
import { planHH, renderHH } from './hochhausHelpers';

const all = (v: any) => [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.passed, ...v.report.notCheckable];

describe('Dok. 81 Phase E: Hochhaus am Laubengang (Weg A)', () => {
  for (const [len, depth, floors, state] of [[30, 11, 9, 'SN'], [36, 11, 12, 'BY']] as const) {
    it(`${len} × ${depth} m, ${floors} Geschosse (${state}): Kern K1-G, Weg A, Regeln HH bestanden`, () => {
      const out = planHH(len, depth, floors, state, true);
      expect(out.length).toBeGreaterThan(0);
      for (const { k, v, r, tried } of out) {
        expect(v, tried.join('\n')).toBeTruthy();
        renderHH(`laubengang-${len}x${depth}x${floors}-${state}-${k}`, v);
        expect(r.precheck.hochhaus?.route).toBe('A');
        const core = v.floor.cores.find((c: any) => c.placement.baustein.hochhaus);
        expect(core?.placement.baustein.kind).toBe('stairHH-A');
        expect(core?.placement.baustein.hochhaus.variant).toBe('K1-G');
        const hh = all(v).filter((f: any) => f.ruleId.startsWith('HH-'));
        expect(hh.filter((f: any) => f.status === 'fail' && f.severity === 'hard'), JSON.stringify(hh.filter((f: any) => f.status === 'fail'))).toHaveLength(0);
        for (const id of ['HH-STR-LAGE', 'HH-TUERABSTAND-GANG', 'HH-OFFENER-GANG-BREITE', 'HH-FWA-VORRAUM', 'HH-RW-35', 'HH-FLUR-PFLICHT']) {
          const fs = hh.filter((f: any) => f.ruleId === id);
          expect(fs.length, id).toBeGreaterThan(0);
          expect(fs.every((f: any) => f.status === 'pass'), `${id}: ${fs.map((f: any) => f.message_de).join(' | ')}`).toBe(true);
        }
        // keine Druckbelüftung, keine Sprinkler-Schächte
        expect(core.placement.baustein.hochhaus.shaftUses).not.toContain('druck');
        expect(core.placement.baustein.hochhaus.shaftUses).not.toContain('sprinkler');
      }
    }, 600_000);
  }
});
