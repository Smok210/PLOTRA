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

  it('UMW-H3 (Hochwasser): EG-Plan zuerst ohne Schlafräume; ohne solche Variante Rückfall auf die normale Erzeugung', () => {
    const eg = {
      options: {}, exploration: false, mix: [{ unitType: '2Zi', share: 1 }],
      building: { storeys: 4, storeyHeight: 3000, storeyFFL: 0 }, environment: { hazards: { floodHQ100: true } },
    } as unknown as GenInput;
    const plan = (types: string[]) => ({ floor: { units: [{ rooms: types.map((type) => ({ type })) }] } });
    const res = (vs: unknown[]): GenResult => ({ variants: vs, precheck: { ok: true }, rejections: [], profile: { warnings_de: [] } }) as unknown as GenResult;
    const seen: string[] = [];
    const ok = withRelaxation(eg, (i) => { seen.push(i.mix.map((m) => m.unitType).join()); return res(i.mix[0]!.unitType === '1Zi' ? [plan(['WOHNEN', 'BAD'])] : [plan(['SCHLAFEN'])]); });
    expect(seen).toEqual(['1Zi']);
    expect(ok.rejections.map((x) => x.ruleId)).toEqual(['UMW-H3']);
    // die 1-Zimmer-Erzeugung liefert nur Varianten mit Schlafraum (bzw. keine): normale Erzeugung, als Rückfall markiert
    const fb = withRelaxation(eg, (i) => res(i.mix[0]!.unitType === '1Zi' ? [] : [plan(['SCHLAFEN'])]));
    expect(fb.variants).toHaveLength(1);
    expect(fb.rejections.map((x) => x.ruleId)).toEqual(['UMW-H3-RUECKFALL']);
    // Regelgeschoss (kein EG-Plan): keine Wirkung
    const regel = { ...eg, building: { storeys: 4, storeyHeight: 3000 } } as unknown as GenInput;
    expect(withRelaxation(regel, () => res([plan(['SCHLAFEN'])])).rejections).toEqual([]);
  });
});
