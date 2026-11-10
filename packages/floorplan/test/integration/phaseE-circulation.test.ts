/**
 * RFC 014 (Phase E, U3): user critique of the G5 Punkthaus 4 Zi – Abstellraum and WC pinched the Diele (no passage
 * to the Flur), the Flur ran to the facade, Wohnküche and Flur were separated. Checks on the golden plate G5 (BY,
 * 4 Zi only): EV-PASSAGE and EV-FLUR-STICH hold in every unit, circulation share ≤ 14 %, and with the option
 * „Vorlagenvarianten“ the Wohnflur variant (Wohnküche as distributor) is derived.
 */
import { describe, expect, it } from 'vitest';
import type { GenInput, UnitTypeKey, WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenCase } from '../golden/fixtures';
import { NOT_READY_REASON, PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const only4Zi = (input: GenInput): GenInput => ({ ...input, mix: [{ unitType: '4Zi' as UnitTypeKey, share: 1 }] });

describe.skipIf(!PIPELINE_READY)('Phase E: Durchgang, Stichflur, Wohnflur (G5 Punkthaus BY, 4 Zi)', () => {
// BEKANNTE LÜCKE (Merge 05.11.2026, harte Höchstfläche × wip/erschliessung-g1, auf main grün; Nutzer „Als Lücken nach main“):
  // it.fails meldet sich, sobald der Fall wieder erfüllt ist – dann zurück auf it()
  it.fails('every unit passes EV-PASSAGE and EV-FLUR-STICH; circulation ≤ 14 %; the Flur no longer runs to the facade', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const r = generateSync(only4Zi(goldenCase('G5-PH-22x22', 'BY').input), INIT);
    expect(r.variants.length).toBeGreaterThan(0);
    const v = r.variants[0]!;
    const all = [...v.report.hard, ...v.report.warnings, ...v.report.passed];
    for (const id of ['EV-PASSAGE', 'EV-FLUR-STICH']) {
      const fs = all.filter((f) => f.ruleId === id);
      expect(fs.length, id).toBe(v.floor.units.length);
      expect(fs.every((f) => f.status === 'pass'), id).toBe(true);
    }
    for (const u of v.floor.units) {
      const m = r.variants[0]!.floor.units.find((x) => x.id === u.id)!.metrics;
      expect(m.circRatio, u.id).toBeLessThanOrEqual(0.14);
    }
  }, 120_000);

  it('option „Vorlagenvarianten“: a Wohnflur unit (Wohnküche as distributor, small Diele) is derived', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    // exploration: the Wohnflur unit is shown even while the report's C-H3 does not accept it yet (RFC 014 WP-E4)
    const input: GenInput = { ...only4Zi(goldenCase('G5-PH-22x22', 'BY').input), options: { templateVariants: 'vorlagen' }, exploration: true };
    const r = generateSync(input, INIT);
    const units = r.variants.flatMap((v) => v.floor.units);
    const wf = units.filter((u) => {
      const wk = u.rooms.find((x) => x.type === 'WOHNKUECHE');
      const fl = u.rooms.find((x) => x.type === 'FLUR');
      const dl = u.rooms.find((x) => x.type === 'DIELE');
      return wk && fl && dl && u.doors.some((d) => d.between.includes(wk.id) && d.between.includes(fl.id)) && !u.openings.some((o) => o.between.includes(dl.id) && o.between.includes(fl.id));
    });
    expect(wf.length).toBeGreaterThan(0);
    for (const u of wf) {
      expect(u.rooms.find((x) => x.type === 'DIELE')!.areaNet).toBeLessThanOrEqual(4.5);
      expect(u.metrics.circRatio).toBeLessThanOrEqual(0.12);
    }
  }, 120_000);
});

if (!PIPELINE_READY) describe.skip(`Phase E circulation: ${NOT_READY_REASON}`, () => {});
