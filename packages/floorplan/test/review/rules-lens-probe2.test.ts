/** Reviewer probe: deviation procedure reference text per state. */
import { expect, it } from 'vitest';
import { makeRuleInput, profileFor } from '@/rules/ruleInput.testkit';

it('P11 law.deviationProcedure ref', () => {
  const sn = profileFor(makeRuleInput('SN')).prov('law.deviationProcedure').ref;
  const by = profileFor(makeRuleInput('BY')).prov('law.deviationProcedure').ref;
  console.log('SN:', sn, '| BY:', by);
  expect(sn).toContain('single rooms');
});
