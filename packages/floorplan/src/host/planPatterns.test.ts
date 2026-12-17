/**
 * Muster aus Plan (Dok. 131 Stufe 1): Rundreise Handmuster → Plan → Muster → Plan, Probefelder ±0,5 m, das Beispiel des Nutzers
 * vom 17.12.2026 (Abstellraum am Flurende, Bad eingerückt, Wohnküche ein Rechteck) und die Änderungsliste Vorher/Nachher.
 */
import { describe, expect, it } from 'vitest';
import type { ProjectOptions, UnitPattern } from '@/model';
import { FALLBACK_STATE } from '@/model';
import { BUDGETS, defaultProjectOptions } from '@/core';
import { certifyLibrary } from '@/graph';
import { profileView, resolveProfile } from '@/rules';
import { activeLibrary, HAND_LIBRARY } from '@/gen/unit';
import { benchContext, benchContextOfSpec, benchMatrix, derivationQuality, derivePatternOnly, forPattern } from '@/gen/unit/library/derivability';
import { validCustomPatterns } from './customPatterns';
import { initData } from './index';
import { checkPlanPattern, patternFromSketch, planChanges, REPLAY_TOL_MM, replayPlanPattern, sketchFromDerivation, type PlanSketch } from './planPatterns';
import { BEISPIEL_NACHHER, BEISPIEL_TUEREN_NACHHER, BEISPIEL_TUEREN_VORHER, BEISPIEL_VORHER, beispielSpec } from './planPatterns.beispiel';

const init = initData();
const P = profileView(resolveProfile(init.rules, init.stateProfiles, { state: FALLBACK_STATE as never, funding: 'free', mode: 'standard' }));
const certify = (opts: ProjectOptions) => (p: UnitPattern) => certifyLibrary(activeLibrary({ ...opts, customPatterns: [p] }), init.rules, P);
/** Büro ohne Stauraum-Vorgabe (die Vorgabe 5 m² vergrößert den Abstellraum des Beispiels, siehe unten) */
const ohneStauraum = (): ProjectOptions => {
  const d = defaultProjectOptions();
  return { ...d, storage: { ...d.storage, enabled: false } };
};

describe('Muster aus Plan: Rundreise mit Handmustern (3 Zi, zweiseitig)', () => {
  const opts = defaultProjectOptions();
  const cert = certifyLibrary(activeLibrary(opts), init.rules, P);
  for (const id of ['Z2-3Zi-DIELE_MZ-a', 'Z2-3Zi-WK-a', 'Z2-3Zi-TIEF-a']) {
    it(`${id}: Plan wird exakt wieder erzeugt und greift in Nachbarfeldern`, () => {
      const p = HAND_LIBRARY.find((x) => x.id === id) as UnitPattern;
      const found = benchMatrix('3Zi', 'dual')
        .map((bc) => {
          const ctx = forPattern(bc, p);
          const d = derivePatternOnly(ctx, p, cert, P, BUDGETS.fast, opts).derivations.find((x) => derivationQuality(x, ctx, P, opts).ok);
          return d ? { bc, ctx, d } : null;
        })
        .find((x) => x !== null);
      expect(found).toBeTruthy();
      const { bc, ctx, d } = found as NonNullable<typeof found>;
      const sk = sketchFromDerivation(ctx, d, p.contract.tags);
      const chk = checkPlanPattern(sk, null, (dW, dD) => {
        const b2 = benchContext('3Zi', bc.variant, bc.shaft, (bc.W + dW) / 1000, (bc.D + dD) / 1000);
        return b2 ? forPattern(b2, p) : null;
      }, certify(opts), P, { options: opts });
      expect(chk.errors).toEqual([]);
      expect(chk.reproduced).toBe(true);
      // Plan mit Stauraum-Vorgabe gezeichnet; das Muster gilt ohne sie – der Abstellraum darf um ein Rasterfeld abweichen
      expect(chk.replay?.maxDevMm ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(125);
      expect(chk.probes.filter((x) => x.derived).length).toBeGreaterThanOrEqual(3);
    });
  }

  it('deterministisch: gleiche Skizze → gleiche Kennung; Kennung MU- wird als eigenes Muster angenommen', () => {
    const a = patternFromSketch(BEISPIEL_NACHHER).pattern as UnitPattern;
    const b = patternFromSketch(structuredClone(BEISPIEL_NACHHER)).pattern as UnitPattern;
    expect(a.id).toBe(b.id);
    expect(a.id.startsWith('MU-3Zi-')).toBe(true);
    expect(validCustomPatterns([a]).map((x) => x.id)).toEqual([a.id]);
    expect(patternFromSketch(BEISPIEL_NACHHER, { tolerance: 'eng' }).pattern?.id).not.toBe(a.id);
  });

  it('Windmühle: nicht in durchgehende Teilungen zerlegbar → Meldung statt Muster', () => {
    const r = (x0: number, y0: number, x1: number, y1: number) => ({ x0, y0, x1, y1 });
    const wind: PlanSketch = {
      ...BEISPIEL_NACHHER,
      W: 6000,
      D: 6000,
      voids: [],
      rooms: [
        { tag: 'z1', type: 'ZIMMER', rects: [r(0, 0, 4000, 2000)] },
        { tag: 's', type: 'SCHLAFEN', rects: [r(4000, 0, 6000, 4000)] },
        { tag: 'k+e+w', type: 'WOHNKUECHE', rects: [r(2000, 4000, 6000, 6000)] },
        { tag: 'b', type: 'BAD', rects: [r(0, 2000, 2000, 6000)] },
        { tag: 'd', type: 'DIELE', rects: [r(2000, 2000, 4000, 4000)] },
      ],
    };
    const res = patternFromSketch(wind);
    expect(res.ok).toBe(false);
    expect(res.errors.join(' ')).toMatch(/nicht in durchgehende Teilungen/);
  });
});

describe('Muster aus Plan: Beispiel des Nutzers (17.12.2026)', () => {
  const field = (dW: number, dD: number) => {
    const p = patternFromSketch(BEISPIEL_NACHHER).pattern as UnitPattern;
    return forPattern(benchContextOfSpec('3Zi', 'L-dual', beispielSpec(dW, dD), `beispiel|${dW}|${dD}`), p);
  };

  it('nachher: Rücktest ≤ 0,25 m, Wohnküche bleibt ein Rechteck, Abstellraum am Flurende, greift in allen Probefeldern', () => {
    const opts = ohneStauraum();
    const chk = checkPlanPattern(BEISPIEL_NACHHER, BEISPIEL_VORHER, field, certify(opts), P, { options: opts });
    expect(chk.errors).toEqual([]);
    expect(chk.reproduced).toBe(true);
    expect(chk.replay?.maxDevMm ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(REPLAY_TOL_MM);
    expect(chk.probes.map((x) => x.derived)).toEqual([true, true, true, true]);
    // die Wohnküche ist im Muster ein Blatt (Rechteck), der Abstellraum folgt der Diele längs der Fassade
    const rules = (chk.pattern as UnitPattern).rules;
    expect(rules.filter((r) => r.rhs.kind === 'room' && r.rhs.tag === 'k+e+w')).toHaveLength(1);
    const midband = rules.find((r) => r.rhs.kind === 'split' && r.rhs.children.length === 2 && r.rhs.children.every((c) => rules.some((q) => q.lhs === c.sym && q.rhs.kind === 'room' && ['d', 'a'].includes(q.rhs.tag))));
    expect(midband && midband.rhs.kind === 'split' ? midband.rhs.axis : null).toBe('along');
  });

  it('Muster gilt (Nutzer 17.12.2026): die Büro-Vorgabe Stauraum 5 m² vergrößert den Abstellraum des Musters nicht', () => {
    const opts = defaultProjectOptions();
    expect(opts.storage.enabled).toBe(true);
    const chk = checkPlanPattern(BEISPIEL_NACHHER, BEISPIEL_VORHER, field, certify(opts), P, { options: opts });
    expect(chk.errors).toEqual([]);
    expect(chk.reproduced).toBe(true);
    expect(chk.replay?.devByTag.find((x) => x.tag === 'a')?.devMm ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(REPLAY_TOL_MM);
  });

  it('vorher (Generatorfassung) ist ebenfalls als Muster darstellbar', () => {
    const opts = ohneStauraum();
    const pat = patternFromSketch(BEISPIEL_VORHER).pattern as UnitPattern;
    const cert = certify(opts)(pat);
    const ctx = forPattern(benchContextOfSpec('3Zi', 'L-dual', beispielSpec(), 'beispiel|vorher'), pat);
    const r = replayPlanPattern(pat, ctx, cert, P, BEISPIEL_VORHER, { ...opts, customPatterns: [pat] });
    expect(r.reasons_de).toEqual([]);
    expect(r.derived).toBe(true);
    expect(r.maxDevMm ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(REPLAY_TOL_MM);
  });

  it('Änderungsliste: Kern (Lage, Zuschnitt), Ziel (Größe), Ausweg (Badtür mit Gegenprobe), Folgen', () => {
    const ch = planChanges(BEISPIEL_VORHER, BEISPIEL_NACHHER, { doorsBefore: BEISPIEL_TUEREN_VORHER, doorsAfter: BEISPIEL_TUEREN_NACHHER, targetM2: (t) => (t === 'BAD' ? 5 : null) });
    const by = (s: string) => ch.filter((c) => c.strength === s).map((c) => c.text_de);
    expect(by('kern')).toEqual(['Abstellraum vom Eingang ans Flurende', 'Diele am Eingang aufgeweitet', 'Wohnküche ohne Kerbe, ein Rechteck']);
    expect(by('ziel')).toEqual(['Schlafen 17,0 → 19,7 m² (Ziel: nicht unter 18,3 m²)', 'Zimmer 12,0 → 15,3 m² (Ziel: nicht unter 13,7 m²)']);
    const tuer = ch.find((c) => c.kind === 'tuer');
    expect(tuer).toMatchObject({ tag: 'b', strength: 'ausweg', gegenprobe: 'passt' });
    expect(ch.filter((c) => c.strength === null).map((c) => c.tag).sort()).toEqual(['a', 'd', 'k+e+w']);
    expect(ch.map((c) => c.no)).toEqual(ch.map((_, i) => i + 1));
  });
});
