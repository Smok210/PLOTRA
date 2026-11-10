/** RFC 013: zod schema of the template variants in rules.json (unitTemplates.<Zi>.variants). */
import { describe, expect, it } from 'vitest';
import type { RulesJson } from '@/model';
import { makeRulesJson } from '../../test/fixtures/builders';
import { rulesJsonSchema } from './schemas';

const rules = makeRulesJson();

describe('rulesJsonSchema – variants', () => {
  const mutate = (f: (r: RulesJson) => void): RulesJson => {
    const r = structuredClone(rules);
    f(r);
    return r;
  };
  it('accepts the shipped rules.json', () => {
    expect(rulesJsonSchema.safeParse(rules).success).toBe(true);
  });
  it("rejects a 'sonderloesung' without deviations, a 'vorlage' with deviations and non-kebab ids", () => {
    const bad1 = mutate((r) => {
      r.unitTemplates['4Zi'].variants!['wc-am-flur']!.deviations_de = [];
    });
    expect(rulesJsonSchema.safeParse(bad1).success).toBe(false);
    const bad2 = mutate((r) => {
      r.unitTemplates['3Zi'].variants!['gaeste-wc']!.deviations_de = ['x'];
    });
    expect(rulesJsonSchema.safeParse(bad2).success).toBe(false);
    const bad3 = mutate((r) => {
      const v = r.unitTemplates['3Zi'].variants!;
      v['GaesteWC'] = v['gaeste-wc']!;
    });
    expect(rulesJsonSchema.safeParse(bad3).success).toBe(false);
    const bad4 = mutate((r) => {
      (r.unitTemplates['3Zi'].variants!['gaeste-wc']!.patch as Record<string, unknown>)['forbidden'] = [];
    });
    expect(rulesJsonSchema.safeParse(bad4).success).toBe(false);
  });
});
