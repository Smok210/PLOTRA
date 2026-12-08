/**
 * Dok. 81 Phase G, Weg C: Hochhaus-Mittelgang bis 30 m mit zwei notwendigen Treppenräumen (Sachsen, Bayern) Ende zu Ende – Engine
 * (Teilung mit K3-F und K3-T, hochhausRoute 'C') → Generator mit verankerter Teilung. Kein Sprinkler, keine Druckbelüftung; Flur mit
 * zwei Fluchtrichtungen, Rauchschutztür zwischen den Treppenräumen, einseitige Wohnungen zur Kernseite zwischen den Kernen.
 */
import { describe, expect, it } from 'vitest';
import { planHH, renderHH } from './hochhausHelpers';

const all = (v: any) => [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.passed, ...v.report.notCheckable];

describe('Dok. 81 Phase G: Weg C – Mittelgang mit zwei Treppenräumen', () => {
  for (const [len, depth, floors, state] of [[48, 16, 9, 'SN'], [56, 17, 9, 'BY'], [36, 16, 9, 'SN']] as const) {
    it(`${len} × ${depth} m, ${floors} Geschosse, ${state}: K3-F + K3-T, Regeln HH bestanden`, () => {
      for (const { k, v, r, tried } of planHH(len, depth, floors, state, false, true)) {
        expect(r.precheck.hochhaus?.built, JSON.stringify(r.precheck.fatal)).toBe(true);
        expect(r.precheck.hochhaus?.route).toBe('C');
        expect(v, `Abschnitt ${k + 1}: ${tried.join(' | ')}`).not.toBeNull();
        renderHH(`MGC-${len}x${depth}-${floors}G-${state}-A${k + 1}`, v);
        expect(v.floor.cores.map((c: any) => c.placement.baustein.kind).sort()).toEqual(['stairHH-C', 'stairHH-CT']);
        expect(v.floor.cores.flatMap((c: any) => c.placement.baustein.hochhaus.shaftUses)).not.toContain('sprinkler');
        expect(v.floor.cores.flatMap((c: any) => c.placement.baustein.hochhaus.shaftUses)).not.toContain('druck');
        const f = all(v);
        const ids = ['HH-TR-30', 'HH-TR-FENSTER', 'HH-2RW-BAULICH', 'HH-RW-UNABHAENGIG', 'HH-TUERABSTAND', 'HH-FWA', 'HH-FWA-VORRAUM', 'HH-AUFZUG-2', 'HH-AUFZUG-VORRAUM', 'HH-FLUR-STICH', 'HH-FLUR-ZIEL', 'HH-FLUR-PFLICHT', 'HH-RW-35', 'HH-FWA-50', 'HH-RW-BREITE', 'HH-TUER-WOHNUNG', 'HH-ZELLE-NE', 'HH-SCHACHT-ELEKTRO', 'HH-W-RAUCHABSCHNITT', 'LBO-NOTW-FLUR', 'LBO-ANLEITERN', 'LBO-TREPPENRAUM-INNEN'];
        const bad = f.filter((x: any) => ids.includes(x.ruleId) && x.status !== 'pass');
        expect(bad.map((x: any) => `${x.ruleId}: ${x.message_de}`)).toEqual([]);
        for (const id of ids) expect(f.some((x: any) => x.ruleId === id), id).toBe(true);
        expect(f.find((x: any) => x.ruleId === 'HH-W-RAUCHABSCHNITT').message_de).toMatch(/Rauchschutztür zwischen den Treppenräumen/);
        expect(v.report.hard.map((x: any) => `${x.ruleId}: ${x.message_de}`)).toEqual([]);
        // Dok. 81 §16: einseitige Wohnungen zwischen den Treppenräumen – Warnung, wenn sie nur nach Norden zeigen (Abweichung D-04)
        const nord = f.filter((x: any) => x.ruleId === 'HH-W-C-NORD');
        expect(nord.length).toBe(1);
        // die Engine legt die Kernseite hier nach Norden: Hinweis (nicht hart; HH-Warnungen stuft das Profil als Info ein) mit den 1-Zi-Wohnungen zwischen den Kernen
        if (len >= 40) expect(nord[0].status).toBe('fail');
        expect(v.report.hard.some((x: any) => x.ruleId === 'HH-W-C-NORD')).toBe(false);
        if (len >= 40) expect(nord[0].message_de).toMatch(/einseitige Wohnungen? \(1 Zi\) zwischen den Treppenräumen nur nach Norden/);
        // Dok. 81 §17: im kurzen Abschnitt stehen beide Treppenräume nebeneinander, keine Wohnung dazwischen
        else expect(nord[0].status).toBe('pass');
      }
    }, 900_000);
  }

  for (const [len, state, routes] of [[44, 'SN', ['C']], [42, 'BY', ['C']], [70, 'SN', ['C', 'A']], [52, 'SN', ['C']], [62, 'BY', ['C']], [86, 'SN', ['C', 'C']]] as const) {
    it(`Dok. 81 §18: Laubengang ${len} × 11 m ${state} – Weg C mit K1-G und Treppenraum K3-GT an der Galerie`, () => {
      const secs = planHH(len, 11, 9, state, true, true);
      expect(secs.map(({ r }) => r.precheck.hochhaus?.route)).toEqual(routes);
      for (const { k, v, r, tried } of secs) {
        expect(r.precheck.hochhaus?.built).toBe(true);
        expect(v, `Abschnitt ${k + 1}: ${tried.join(' | ')}`).not.toBeNull();
        renderHH(`LGC-${len}x11-9G-${state}-A${k + 1}`, v);
        expect(v.report.hard.map((x: any) => `${x.ruleId}: ${x.message_de}`)).toEqual([]);
        if (r.precheck.hochhaus?.route !== 'C') continue;
        // Dok. 81 §24: über 44 m drei Kerne (Treppenraum an jedem Ende, Aufzugskern in der Mitte)
        expect(v.floor.cores.map((c: any) => c.placement.baustein.kind).sort()).toEqual(len > 44 && k === 0 && routes.length === 1 ? ['stairHH-A', 'stairHH-CG', 'stairHH-CG'] : ['stairHH-A', 'stairHH-CG']);
        const f = all(v);
        const ids = ['HH-TR-30', 'HH-TR-FENSTER', 'HH-2RW-BAULICH', 'HH-RW-UNABHAENGIG', 'HH-FWA', 'HH-FWA-VORRAUM', 'HH-AUFZUG-2', 'HH-RW-35', 'HH-FWA-50', 'HH-RW-BREITE', 'HH-TUER-WOHNUNG', 'HH-ZELLE-NE', 'HH-SCHACHT-ELEKTRO', 'LBO-ANLEITERN', 'LBO-TREPPENRAUM-INNEN'];
        const bad = f.filter((x: any) => ids.includes(x.ruleId) && x.status !== 'pass');
        expect(bad.map((x: any) => `${x.ruleId}: ${x.message_de}`)).toEqual([]);
        for (const id of ids) expect(f.some((x: any) => x.ruleId === id), id).toBe(true);
        expect(f.find((x: any) => x.ruleId === 'HH-TR-FENSTER').message_de).toMatch(/am offenen Gang/);
      }
    }, 900_000);
  }

  it('Dok. 81 §17: 64 × 16 m SN – ein Abschnitt mit Weg C, einer mit Weg A, beide ohne Sprinkler', () => {
    const secs = planHH(64, 16, 9, 'SN', false, true);
    expect(secs.map(({ r }) => r.precheck.hochhaus?.route)).toEqual(['C', 'A']);
    for (const { k, v, r, tried } of secs) {
      expect(r.precheck.hochhaus?.built).toBe(true);
      expect(v, `Abschnitt ${k + 1}: ${tried.join(' | ')}`).not.toBeNull();
      renderHH(`MGC-64x16-9G-SN-A${k + 1}`, v);
      expect(v.floor.cores.flatMap((c: any) => c.placement.baustein.hochhaus.shaftUses)).not.toContain('sprinkler');
      expect(v.report.hard.map((x: any) => `${x.ruleId}: ${x.message_de}`)).toEqual([]);
    }
  }, 900_000);
});
