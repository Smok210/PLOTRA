/** Muster aus Plan – Anfrage aus dem Editor (Dok. 131 Stufe 2): Eingabeprüfung, Feldverschiebung, Ergebnis, Freigabe-Kopie. */
import { describe, expect, it } from 'vitest';
import { validCustomPatterns } from './customPatterns';
import { GENERAL_PATTERN_PREFIX, planPatternFromRequest, releasePlanPattern, shiftSpec } from './planPatternRequest';
import { BEISPIEL_NACHHER_VOLL, BEISPIEL_VORHER, beispielSpec } from './planPatterns.beispiel';

const request = { after: BEISPIEL_NACHHER_VOLL, before: BEISPIEL_VORHER, field: { variant: 'L-dual', spec: beispielSpec() }, label_de: '3 Zi Abstellraum am Flurende' };

describe('Muster aus Plan: Anfrage', () => {
  it('shiftSpec: Probefelder wie von Hand (Kerbe, Eingang und Kern bleiben, Nordkante und Schacht rücken)', () => {
    for (const [dW, dD] of [[-500, 0], [500, 0], [0, -500], [0, 500], [250, 250]] as const) {
      expect(shiftSpec(beispielSpec(), dW, dD), `${dW}/${dD}`).toEqual(beispielSpec(dW, dD));
    }
  });

  it('Beispiel: Muster, Rücktest, vier Probefelder, Änderungsliste', () => {
    const r = planPatternFromRequest(JSON.parse(JSON.stringify(request)));
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.reproduced).toBe(true);
    expect(r.pattern?.id.startsWith('MU-3Zi-')).toBe(true);
    expect(r.pattern?.label_de).toBe('3 Zi Abstellraum am Flurende');
    expect(r.probes.map((p) => p.derived)).toEqual([true, true, true, true]);
    expect(r.changes.filter((c) => c.strength === 'kern').map((c) => c.tag).sort()).toEqual(['a', 'd', 'k+e+w']);
    // Antwort ist reines JSON
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });

  it('Eingabefehler: Gründe statt Wurf', () => {
    expect(planPatternFromRequest(null).errors[0]).toMatch(/Eingabe/);
    const bad = planPatternFromRequest({ ...request, after: { ...request.after, rooms: [] } });
    expect(bad.ok).toBe(false);
    expect(bad.errors.join(' ')).toMatch(/after\.rooms/);
    const other = planPatternFromRequest({ ...request, before: { ...BEISPIEL_VORHER, unitType: '2Zi' } });
    expect(other.errors).toEqual(['Vorher und Nachher sind verschiedene Wohnungstypen.']);
  });

  it('Freigabe-Kopie: Plotra-Kennung, Herkunft anonym, gleicher Inhalt gleiche Kennung, als eigenes Muster gültig', () => {
    const p = planPatternFromRequest(JSON.parse(JSON.stringify(request))).pattern!;
    const g = releasePlanPattern({ ...p, source_de: 'Muster aus einem bearbeiteten Grundriss (Büro Muster)' });
    expect(g.id.startsWith(`${GENERAL_PATTERN_PREFIX}3Zi-`)).toBe(true);
    expect(g.source_de).not.toMatch(/Büro Muster/);
    expect(releasePlanPattern(p).id).toBe(g.id);
    expect(validCustomPatterns([p, g]).map((x) => x.id)).toEqual([p.id, g.id]);
  });
});
