import { describe, expect, it } from 'vitest';
import type { NoiseClass, SlotContext } from '@/model';
import { BUDGETS } from '@/core';
import { certifyLibrary } from '@/graph';
import { NOISE_SLEEP_COST, NOISE_STRENGTH, QUIET_SIDE_FACTOR } from '@/rules';
import { makeProfileView, makeRulesJson } from '../../../test/fixtures/builders';
import { ctxZ2 } from './__tests__/helpers';
import { contactLen, frameOf } from './engine/frame';
import { deriveUnit, LIBRARY } from './index';
import { NOISE_QUIET_TERM } from './noise';

/**
 * UMW-L9 Ende zu Ende in der Ableitung (Dok. 49 U1, Prüfung 16.11.2026): SlotContext mit Nachtstufen der Lärmkarte → Grundriss der
 * Wohnung. Zweispänner-Hälfte 3 Zi, beide Längsseiten am Tag gleich laut (keine ruhige Seite, UMW-L2 entscheidet die Besonnung:
 * Tagseite S), nur die Nacht unterscheidet sich. Die Zonen-Suche legt die Schlafräume an die Nachtseite N; Lnight bewertet sie dort
 * relativ zur leisesten Nachtseite der Wohnung (nightSleepNoiseCost) – ohne Nachtwerte gilt die Tagstufe wie vor U1.
 *
 * Befund der Prüfung: Die Nachtkosten tauschen die Seiten nicht. Die Ableitung kennt für diesen Kontext nur Grundrisse mit den
 * Wohnräumen an der Tagseite; ein Wechsel der Tagseite nach der Nacht (Versuch 16.11.2026 in gen/floor/context.ts) wurde in der
 * Geschossauswahl wieder umgekehrt (G1/G2 mit Ost-/Westseiten: Schlafräume danach an der nachts lauten Seite) und ist verworfen.
 * Der Test hält fest, was Lnight bewirkt: die Kosten der Variante (Rangfolge der Geschoss-Varianten) und den Bericht (UMW-L9).
 */
const P = makeProfileView('SN');
const CERT = certifyLibrary(LIBRARY, makeRulesJson(), P);

function ctx(nightS: NoiseClass | null, nightN: NoiseClass | null): SlotContext {
  const c = ctxZ2('3Zi');
  const set = (night: NoiseClass | null) => ({ noise: 'loud' as const, ...(night ? { noiseNight: night } : {}) });
  return {
    ...c,
    cacheKey: `${c.cacheKey}:L9:${nightS}:${nightN}`,
    labels: c.labels.map((l) =>
      l.kind !== 'FACADE' ? l : { ...l, tags: (l.tags ?? []).filter((t) => t !== 'noisy'), ...(l.side === 'S' ? set(nightS) : l.side === 'N' ? set(nightN) : {}) },
    ),
  };
}

/** beste Ableitung: Kostenterme und Seiten der Schlafräume */
function best(c: SlotContext) {
  const r = deriveUnit(c, LIBRARY, CERT, P, BUDGETS.normal);
  expect(r.derivations.length).toBeGreaterThan(0);
  const d = r.derivations[0]!;
  const f = frameOf(c, 'canon');
  const sides = d.rooms.filter((x) => x.type === 'SCHLAFEN' || x.type === 'ZIMMER').map((x) => f.facades.filter((l) => x.rects.some((q) => contactLen(q, l) > 0)).map((l) => l.side).join('+'));
  return { d, sides };
}

describe('UMW-L9 in der Ableitung (SlotContext → Grundriss der Wohnung)', () => {
  it('Schlafräume an der nachts lauten Seite kosten nach der Nachtstufe; an der nachts leisen nichts; ohne Nachtwerte wie vor U1', () => {
    const plain = best(ctx(null, null));
    const loudNight = best(ctx('quiet', 'very_loud'));
    const quietNight = best(ctx('very_loud', 'quiet'));
    // gleiche Seitenlage (Schlafen und Zimmer an der Nachtseite N), nur die Bewertung unterscheidet sich
    expect(plain.sides).toEqual(['N', 'N']);
    expect(loudNight.sides).toEqual(plain.sides);
    expect(quietNight.sides).toEqual(plain.sides);
    // ohne Nachtwerte: Tagstufe „laut“ ohne ruhige Seite (UMW-L1, Term acoustic), kein Nachtterm
    expect(plain.d.costTerms[NOISE_QUIET_TERM]).toBeUndefined();
    expect(plain.d.costTerms['acoustic']).toBeGreaterThan(0);
    // nachts laut an N, leise an S: Schlafen 0,8 und Zimmer 0,4 je (sehr laut − ruhig) × Faktor der Zonen-Suche
    const expected = (NOISE_SLEEP_COST.SCHLAFEN + NOISE_SLEEP_COST.ZIMMER) * (NOISE_STRENGTH.very_loud - NOISE_STRENGTH.quiet) * QUIET_SIDE_FACTOR;
    expect(loudNight.d.costTerms[NOISE_QUIET_TERM]).toBeCloseTo(expected, 6);
    // Schlafräume an der nachts leisesten Seite: keine Lärmkosten (auch nicht nach der Tagstufe)
    expect(quietNight.d.costTerms[NOISE_QUIET_TERM]).toBeUndefined();
    expect(quietNight.d.costTerms['acoustic'] ?? 0).toBeLessThan(plain.d.costTerms['acoustic']!);
    // Rangfolge: dieselbe Wohnung ist mit nachts leiser Schlafseite günstiger als mit nachts lauter
    expect(quietNight.d.cost).toBeLessThan(loudNight.d.cost - expected + 1e-6);
  });
});
