import { describe, expect, it } from 'vitest';
import type { BoundaryLabel, SlotContext } from '@/model';
import { BUDGETS } from '@/core';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../../../test/fixtures/builders';
import { ctxZ2 } from './__tests__/helpers';
import { LIBRARY, deriveUnit } from './index';

const P = makeProfileView('SN');
const CERT = certifyLibrary(LIBRARY, makeRulesJson(), P);
const SUN_TERMS = ['sunMin', 'sunFamily', 'vscDepth', 'westSleep'];

/** Z2-Slot mit Werten der Sonnenrechnung je Seite (Label.sunMeasured), eigener Cache-Schlüssel */
function withSun(ctx: SlotContext, v: Partial<Record<'S' | 'N', { h: number; vsc?: number; west?: boolean }>>, tag: string): SlotContext {
  const labels = ctx.labels.map((l): BoundaryLabel => {
    const s = l.kind === 'FACADE' && l.side ? v[l.side as 'S' | 'N'] : undefined;
    return s ? { ...l, sunHours: s.h, sunMeasured: true, ...(s.vsc !== undefined ? { vscPct: s.vsc } : {}), ...(s.west ? { westFacing: true as const } : {}) } : l;
  });
  // eigener Schlüssel je Fall: die Fixture setzt die Labels von Hand (in gen/floor stehen Werte und westFacing im Schlüssel)
  return { ...ctx, labels, cacheKey: `${ctx.cacheKey}:${tag}` };
}

const termsOf = (ctx: SlotContext) => deriveUnit(ctx, LIBRARY, CERT, P, BUDGETS.normal).derivations.map((d) => d.costTerms as Record<string, number>);

describe('Kosten UMW-B6–B8 in der Ableitung (Muster und Zonensuche, Dok. 49, Paket U2)', () => {
  it('ohne Werte der Sonnenrechnung (EV-13) keine dieser Kosten – Verhalten wie vorher', () => {
    // EV-13-Näherung der Fixture: S 8 h, N 0 h – auch Wohnungen ohne Raum an der Südseite bekommen keine B6-Kosten
    for (const t of termsOf(ctxZ2('3Zi'))) for (const k of SUN_TERMS) expect(t[k] ?? 0).toBe(0);
  });

  it('B6 Familienwohnung: Sonne nur an der Nachtseite → Wohnraum ohne Sonne kostet (sunFamily); 2 Zi nicht', () => {
    // gemessene Werte: Tagseite S verschattet (0 h), Nachtseite N 4 h (z. B. Südhang/Lücke im Hof)
    const fam = termsOf(withSun(ctxZ2('3Zi'), { S: { h: 0 }, N: { h: 4 } }, 'fam'));
    expect(fam.length).toBeGreaterThan(0);
    expect(fam.some((t) => (t['sunFamily'] ?? 0) > 0)).toBe(true);
    const two = termsOf(withSun(ctxZ2('2Zi', 7500), { S: { h: 0 }, N: { h: 4 } }, 'two'));
    expect(two.length).toBeGreaterThan(0);
    for (const t of two) expect(t['sunFamily'] ?? 0).toBe(0);
  });

  it('B7: VSC < 15 % an der Tagseite → tiefe Aufenthaltsräume dort kosten (vscDepth); bei VSC ≥ 15 % nicht', () => {
    const dark = termsOf(withSun(ctxZ2('3Zi'), { S: { h: 3, vsc: 10 }, N: { h: 0, vsc: 30 } }, 'dark'));
    const lit = termsOf(withSun(ctxZ2('3Zi'), { S: { h: 3, vsc: 30 }, N: { h: 0, vsc: 30 } }, 'lit'));
    expect(dark.some((t) => (t['vscDepth'] ?? 0) > 0)).toBe(true);
    for (const t of lit) expect(t['vscDepth'] ?? 0).toBe(0);
  });

  it('B8: Schlafräume an einer reinen Westfassade kosten leicht (westSleep)', () => {
    // Nachtseite N als Westfassade gemessen (Azimut im West-Sektor → westFacing, wie gen/floor/context.ts sunExtra)
    const w = termsOf(withSun(ctxZ2('3Zi'), { S: { h: 6 }, N: { h: 5, west: true } }, 'west'));
    expect(w.some((t) => (t['westSleep'] ?? 0) > 0)).toBe(true);
    const e = termsOf(withSun(ctxZ2('3Zi'), { S: { h: 6 }, N: { h: 5 } }, 'east'));
    for (const t of e) expect(t['westSleep'] ?? 0).toBe(0);
  });
});
