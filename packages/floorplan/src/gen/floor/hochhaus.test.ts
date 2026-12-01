import { describe, expect, it } from 'vitest';
import { makeGenInput, makeProfileView } from '../../../test/fixtures/builders';
import type { HochhausLaw } from '@/model';
import { analysePlate } from './plate';
import { precheck } from './precheck';
import { chooseFireRoute, fireRouteOptions, hochhausTier } from './hochhaus';

const SN = { tierHeights: [30, 60] } as Pick<HochhausLaw, 'tierHeights'>;
const MBO = { tierHeights: [60] } as Pick<HochhausLaw, 'tierHeights'>;

function storeys(n: number, state: 'SN' | 'BY' | 'MBO' = 'SN', options: Record<string, unknown> = {}) {
  const base = makeGenInput('G1-Z2-25x13', state === 'MBO' ? 'SN' : state);
  const input = { ...base, state, building: { ...base.building, storeys: n, topFloorFFL: undefined }, options: { ...base.options, ...options } } as typeof base;
  const P = makeProfileView(state as 'SN');
  return precheck(analysePlate(input, P), input, P);
}

describe('Dok. 78 G1: Höhenstufe und Brandschutzweg', () => {
  it('Stufen nach Fußbodenhöhe; die Muster-Fassung kennt 30 m nicht', () => {
    expect(hochhausTier(22_000, 22, SN)).toBeNull();
    expect(hochhausTier(22_001, 22, SN)).toBe('bis30');
    expect(hochhausTier(30_000, 22, SN)).toBe('bis30');
    expect(hochhausTier(30_001, 22, SN)).toBe('bis60');
    expect(hochhausTier(60_001, 22, SN)).toBe('ueber60');
    expect(hochhausTier(25_000, 22, MBO)).toBe('bis60');
  });

  it('Wege: C nur bis 30 m und nur mit Landesregel, D nur über 60 m; Voreinstellung der gebaute Weg (G3: B)', () => {
    const law = { tierHeights: [30, 60], twoStairwellsUpTo30m: true, exteriorIfNoSprinkler: true } as HochhausLaw;
    const o30 = fireRouteOptions('bis30', law);
    expect(o30.filter((o) => o.allowed).map((o) => o.route)).toEqual(['A', 'B', 'C']);
    expect(fireRouteOptions('bis60', law).find((o) => o.route === 'C')!.allowed).toBe(false);
    expect(fireRouteOptions('ueber60', law).filter((o) => o.allowed).map((o) => o.route)).toEqual(['D']);
    expect(fireRouteOptions('bis30', { ...law, twoStairwellsUpTo30m: false }).find((o) => o.route === 'C')!.allowed).toBe(false);
    expect(chooseFireRoute('auto', o30)).toBe('B');
    expect(chooseFireRoute('A', o30)).toBe('A');
    expect(chooseFireRoute('C', fireRouteOptions('bis60', law))).toBe('B');
    // ohne gebauten Weg: ohne Sprinkler zuerst
    expect(chooseFireRoute('auto', o30.map((o) => ({ ...o, built: false })))).toBe('A');
  });

  it('Vorprüfung: 9 Geschosse SN = Hochhaus bis 30 m, Weg B gebaut: kein Abbruch, Hinweis nennt Stufe und Weg', () => {
    const r = storeys(9);
    expect(r.gk).toBe('Hochhaus');
    expect(r.ok).toBe(true);
    expect(r.hochhaus).toMatchObject({ tier: 'bis30', route: 'B', requested: 'auto', preview: false, built: true });
    const f = r.info.find((x) => x.ruleId === 'LBO-HOCHHAUS')!;
    expect(f.message_de).toContain('Stufe über 22 bis 30 m');
    expect(f.message_de).toContain('mit Sprinkler');
    expect(f.message_de).toContain('Feuerwehraufzug');
    // Weg A gewünscht (nicht gebaut): Abbruch
    const a = storeys(9, 'SN', { fireRoute: 'A' });
    expect(a.ok).toBe(false);
    expect(a.fatal.find((x) => x.ruleId === 'LBO-HOCHHAUS')!.message_de).toContain('baulich, ohne Sprinkler');
    // 9 Geschosse à 3 m: oberster Fußboden 24 m, 2 m über 22 m ⇒ Reservehinweis
    expect(r.info.some((x) => x.ruleId === 'HH-W-RESERVE')).toBe(true);
  });

  it('Vorschau (nicht gebauter Weg A): kein Abbruch, LBO-HOCHHAUS als Warnung', () => {
    const r = storeys(9, 'SN', { highRisePreview: true, fireRoute: 'A' });
    expect(r.fatal.some((x) => x.ruleId === 'LBO-HOCHHAUS')).toBe(false);
    expect(r.warnings.some((x) => x.ruleId === 'LBO-HOCHHAUS' && x.message_de.includes('Vorschau'))).toBe(true);
    expect(r.hochhaus).toMatchObject({ route: 'A', preview: true, built: false });
  });

  it('über 60 m bleibt auch in der Vorschau ein Abbruch', () => {
    const r = storeys(22, 'SN', { highRisePreview: true });
    expect(r.hochhaus?.tier).toBe('ueber60');
    expect(r.fatal.find((x) => x.ruleId === 'LBO-HOCHHAUS')!.message_de).toContain('Über 60 m');
  });

  it('Muster-Fassung: erste Stufe bis 60 m, Weg C nicht zulässig', () => {
    const r = storeys(9, 'MBO', { fireRoute: 'C' });
    expect(r.hochhaus).toMatchObject({ tier: 'bis60', route: 'B', built: true });
    expect(r.info.find((x) => x.ruleId === 'LBO-HOCHHAUS')!.message_de).toContain('über 22 bis 60 m');
  });

  it('kein Hochhaus: kein Eintrag', () => {
    expect(storeys(8).hochhaus).toBeUndefined();
  });
});
