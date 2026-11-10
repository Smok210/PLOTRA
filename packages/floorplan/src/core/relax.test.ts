import { describe, expect, it } from 'vitest';
import type { GenInput, GenResult } from '@/model';
import { relaxationSteps, withRelaxation } from './relax';

const input = { options: { mixStrict: true }, exploration: false } as unknown as GenInput;
const result = (n: number): GenResult => ({ variants: new Array(n).fill({}), precheck: { ok: true }, rejections: [], profile: { warnings_de: [] } }) as unknown as GenResult;

describe('Lockerungsleiter (core/relax)', () => {
  it('lockert kumulativ, niedrigste Priorität zuerst: Mix, Abstellraum, Durchgangszimmer, Sonderlösungen, Abweichungen', () => {
    const s = relaxationSteps(input);
    expect(s.map((x) => x.note_de.split('; ').at(-1))).toEqual([
      '„Mix strikt“ aufgehoben', 'Abstellraum-Option ausgeschaltet', '„Durchgangszimmer vermeiden“ ausgeschaltet',
      'Sonderlösungen (Vorlagenvarianten) zugelassen', 'Varianten mit Entwurfsabweichungen gezeigt',
    ]);
    const last = s.at(-1)!.input;
    expect(last.options?.mixStrict).toBe(false);
    expect(last.options?.storage?.enabled).toBe(false);
    expect(last.options?.avoidPassThrough).toBe(false);
    expect(last.options?.templateVariants).toBe('sonderloesungen');
    expect(last.exploration).toBe(true);
  });

  it('liefert das erste Ergebnis mit Varianten und weist die Lockerung aus; mit Ergebnis ohne Lockerung unverändert', () => {
    let calls = 0;
    const r = withRelaxation(input, () => result(++calls >= 3 ? 1 : 0));
    expect(calls).toBe(3);
    expect(r.variants.length).toBe(1);
    expect(r.profile.warnings_de[0]).toMatch(/gelockert: „Mix strikt“ aufgehoben; Abstellraum-Option ausgeschaltet$/);
    expect(r.rejections.some((x) => x.ruleId === 'RELAX')).toBe(true);
    const r1 = withRelaxation(input, () => result(2));
    expect(r1.rejections).toEqual([]);
  });
});
