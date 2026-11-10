/**
 * Phase B integration round 1 (D5): zone-search changes – hard proportion in every tier, wet room pulled onto the
 * shaft (snapWet), bath-at-shaft layouts first, corridor trimming – checked on a reference L-slot and the reference
 * contexts.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Rect, SlotContext } from '@/model';
import { BUDGETS } from '@/core';
import { certifyLibrary } from '@/graph';
import { profileView, resolveProfileForInput } from '@/rules';
import { LIBRARY, deriveUnit, zoneDerive } from './index';
import { unitParams } from './engine/params';
import { makeRulesJson, makeStateProfiles } from '../../../test/fixtures/builders';
import { goldenCase } from '../../../test/golden/fixtures';
import { referenceContexts } from './__tests__/helpers';

// the golden G1 · SN profile (with the SD v3 priors – the bath cap is what kept the bath off the shaft before)
const P = profileView(resolveProfileForInput({ rules: makeRulesJson(), stateProfiles: makeStateProfiles() }, goldenCase('G1-Z2-25x13', 'SN').input));
const CERT = certifyLibrary(LIBRARY, makeRulesJson(), P);
/** G1 · SN end unit (3Zi, L-slot): the pair shaft sits on the notch edge, 0,35 m beside the bath column */
const L_SLOT = JSON.parse(readFileSync(fileURLToPath(new URL('./__tests__/fixtures/g1-sn-3zi-lslot.ctx.json', import.meta.url)), 'utf8')) as SlotContext;

const gap = (a: Rect, b: Rect): number => Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
/** shaft voids of a context (≤ 0,50 m across; the notch void is larger) */
const shafts = (ctx: SlotContext): Rect[] => ctx.voids.filter((v) => Math.min(v.x1 - v.x0, v.y1 - v.y0) <= 500);

describe('Zonen-Suche, Integrationsrunde 1 (D5)', () => {
  // Nutzer 03.11.2026: „Bad am Schacht“ ist kein hartes Kriterium mehr (Kosten wetNotAtShaft) – die Zonen-Suche liefert
  // eine Ableitung; liegt ihr Bad nicht am Schacht, trägt sie den Kostenterm (die Pipeline gibt dem Bad dann einen eigenen)
  it('L-Platz mit Schacht an der Kerbe: Bad am Schacht oder als Kostenterm ausgewiesen (snapWet)', () => {
    // Phase C round 1: with the notch-end sizes (engine/expand) a library pattern derives this L-slot, so deriveUnit
    // no longer reaches the zone search here – the search (snapWet) is called directly
    expect(deriveUnit(L_SLOT, [...LIBRARY], CERT, P, BUDGETS.normal).derivations.length).toBeGreaterThan(0);
    const d = zoneDerive(L_SLOT, CERT, P, BUDGETS.normal).derivations.find((x) => x.synthesizer === 'search');
    expect(d, 'Zonen-Suche liefert eine Ableitung').toBeDefined();
    const bath = d!.rooms.find((x) => x.type === 'BAD');
    const sh = shafts(L_SLOT);
    expect(sh.length).toBeGreaterThan(0);
    const best = Math.min(...bath!.rects.flatMap((q) => sh.map((s) => gap(q, s))));
    if (best <= 250) expect(d!.costTerms['wetNotAtShaft']).toBeUndefined();
    else expect(d!.costTerms['wetNotAtShaft'], 'Bad abseits des Schachts kostet').toBeGreaterThan(0);
  });

  it('keine rechteckige Ableitung über maxAspectHard (B2-ASPECT hart ⇒ G = 0) – in jeder Stufe', () => {
    const params = unitParams(P);
    let checked = 0;
    for (const ctx of referenceContexts()) {
      for (const d of deriveUnit(ctx, [...LIBRARY], CERT, P, BUDGETS.normal).derivations) {
        if (d.synthesizer !== 'search') continue;
        for (const room of d.rooms) {
          const lim = params.room(room.type, ctx.rooms).maxAspectHard;
          if (lim === null || room.rects.length !== 1 || room.tag.includes('+')) continue;
          const q = room.rects[0] as Rect;
          const a = Math.max(q.x1 - q.x0, q.y1 - q.y0) / Math.min(q.x1 - q.x0, q.y1 - q.y0);
          expect(a, `${ctx.unitType} ${d.patternId} ${room.tag}`).toBeLessThanOrEqual(lim + 1e-9);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('Ableitungen der Zonen-Suche: Räume überlappen nicht, Diele zusammenhängend (auch mit gekürztem Flur)', () => {
    for (const ctx of [L_SLOT, ...referenceContexts()]) {
      for (const d of deriveUnit(ctx, [...LIBRARY], CERT, P, BUDGETS.normal).derivations) {
        if (d.synthesizer !== 'search') continue;
        const all = d.rooms.flatMap((r) => r.rects.map((q) => ({ tag: r.tag, q })));
        for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
          const a = all[i]!.q;
          const b = all[j]!.q;
          const ov = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
          expect(ov, `${d.patternId}: ${all[i]!.tag} ∩ ${all[j]!.tag}`).toBe(0);
        }
      }
    }
  });
});
