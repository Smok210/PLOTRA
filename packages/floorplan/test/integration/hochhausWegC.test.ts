/**
 * Dok. 81 Phase G, Weg C: Hochhaus-Mittelgang bis 30 m mit zwei notwendigen Treppenräumen (Sachsen, Bayern) Ende zu Ende – Engine
 * (Teilung mit K3-F und K3-T, hochhausRoute 'C') → Generator mit verankerter Teilung. Kein Sprinkler, keine Druckbelüftung; Flur mit
 * zwei Fluchtrichtungen, Rauchschutztür zwischen den Treppenräumen, einseitige Wohnungen zur Kernseite zwischen den Kernen.
 */
import { describe, expect, it } from 'vitest';
import { planHH, renderHH } from './hochhausHelpers';

const all = (v: any) => [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.passed, ...v.report.notCheckable];

describe('Dok. 81 Phase G: Weg C – Mittelgang mit zwei Treppenräumen', () => {
  for (const [len, depth, floors, state] of [[48, 16, 9, 'SN'], [56, 17, 9, 'BY']] as const) {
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
        const ids = ['HH-TR-30', 'HH-TR-FENSTER', 'HH-2RW-BAULICH', 'HH-RW-UNABHAENGIG', 'HH-TUERABSTAND', 'HH-FWA', 'HH-FWA-VORRAUM', 'HH-AUFZUG-2', 'HH-AUFZUG-VORRAUM', 'HH-FLUR-STICH', 'HH-FLUR-ZIEL', 'HH-FLUR-PFLICHT', 'HH-RW-35', 'HH-FWA-50', 'HH-RW-BREITE', 'HH-TUER-WOHNUNG', 'HH-ZELLE-NE', 'HH-SCHACHT-ELEKTRO', 'HH-W-RAUCHABSCHNITT', 'LBO-NOTW-FLUR'];
        const bad = f.filter((x: any) => ids.includes(x.ruleId) && x.status !== 'pass');
        expect(bad.map((x: any) => `${x.ruleId}: ${x.message_de}`)).toEqual([]);
        for (const id of ids) expect(f.some((x: any) => x.ruleId === id), id).toBe(true);
        expect(f.find((x: any) => x.ruleId === 'HH-W-RAUCHABSCHNITT').message_de).toMatch(/Rauchschutztür zwischen den Treppenräumen/);
        expect(v.report.hard.map((x: any) => `${x.ruleId}: ${x.message_de}`)).toEqual([]);
        // Dok. 81 §16: einseitige Wohnungen zwischen den Treppenräumen – Warnung, wenn sie nur nach Norden zeigen (Abweichung D-04)
        const nord = f.filter((x: any) => x.ruleId === 'HH-W-C-NORD');
        expect(nord.length).toBe(1);
        // die Engine legt die Kernseite hier nach Norden: Hinweis (nicht hart; HH-Warnungen stuft das Profil als Info ein) mit den 1-Zi-Wohnungen zwischen den Kernen
        expect(nord[0].status).toBe('fail');
        expect(v.report.hard.some((x: any) => x.ruleId === 'HH-W-C-NORD')).toBe(false);
        expect(nord[0].message_de).toMatch(/einseitige Wohnungen? \(1 Zi\) zwischen den Treppenräumen nur nach Norden/);
      }
    }, 900_000);
  }
});
