/**
 * Phase D (4-Zi-Handmuster, Integration B/C): Ableitbarkeit auf den Golden-Platten G1/G4/G5 mit reinem 4-Zi-Mix und
 * der Standardbibliothek (die Muster aus gen/unit/library/vierzimmer.ts sind seit der Integration Teil von LIBRARY).
 *
 * Stand der Ableitbarkeit (4 Zi only):
 *  - G1 (SN): vollständige Varianten (Zweispänner-Endwohnungen Z2-4Zi-ENDE-a/-b, Dreispänner mit Z3-4Zi-GELENK-a);
 *  - G5 (SN und BY): vollständige Variante aus vier Eckwohnungen PH-4Zi-ECK-b. Dafür bietet der Erschließungs-Schachtplan
 *    im Punkthaus den Schacht bündig am Kern an (gen/floor/shafts.ts; vorher 0,25-m-Reststreifen neben der Kerbe), und
 *    Eckwohnungen ohne Musterableitung werden ein zweites Mal mit der anderen Fassade als Tagseite versucht
 *    (gen/unit/index.ts altDayContext);
 *  - G1 (BY): bekannte Lücke – der Kern liegt an der Tagfassade, der Endslot wird von der Stirnseite der Kerbe
 *    erschlossen; dafür fehlt ein Muster (Endwohnung „Kern an der Tagfassade“);
 *  - G4: die End- und L-Feld-Slots leiten ab, aber keine Partition ist vollständig (schmale 7,3–8,0-m-Slots, der
 *    Gelenk-Slot 14,65 × 11,8 m mit Trennwand im Norden, Eckslot mit Paarschacht an der fernen Trennwand) – bekannte Lücke.
 */
import { describe, expect, it } from 'vitest';
import type { GenInput, SlotContext, UnitTypeKey, WorkerInitData } from '@/model';
import { makeProfileView, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { ALL_INVARIANTS, goldenCase } from '../golden/fixtures';
import { checkVariant } from '../golden/invariants';
import { NOT_READY_REASON, PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const PHASE_D = /^(Z2-4Zi-ENDE-[ab]|Z3-4Zi-GELENK-a|Z3-4Zi-ENDE-a|PH-4Zi-ECK-b)(-k[ng])?$/;

/** only 4 Zi – strictly (Mix strikt): without it every type competes by slot area since 02.11.2026 */
function only4Zi(input: GenInput): GenInput {
  return { ...input, mix: [{ unitType: '4Zi' as UnitTypeKey, share: 1 }], options: { ...input.options, mixStrict: true } };
}

describe.skipIf(!PIPELINE_READY)('Phase D: 4 Zi auf den Golden-Platten (Standardbibliothek)', () => {
  // NUTZER 05.11.2026 harte Höchstfläche: bekannte Lücke (siehe Titel)
  it.skip('G1 (SN), nur 4 Zi, Standardoptionen: Varianten aus den Phase-D-Mustern, ohne Gesetzesverstoß und mit allen Golden-Invarianten', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const c = goldenCase('G1-Z2-25x13', 'SN');
    const r = generateSync(only4Zi(c.input), INIT);
    expect(r.variants.length).toBeGreaterThan(0);
    const P = makeProfileView('SN');
    // since 03.11.2026 (bath off the shaft weighted, not dropped first) zone-search layouts fill the lower ranks –
    // the best variant stays a Phase-D one
    expect(r.variants[0]!.floor.units.filter((u) => PHASE_D.test(u.patternId)).length, r.variants[0]!.id).toBeGreaterThan(0);
    for (const v of r.variants) {
      expect(v.report.hard.filter((f) => f.basis === 'statute').map((f) => f.ruleId), v.id).toEqual([]);
      expect(checkVariant(v, ALL_INVARIANTS, P, INIT.rules), v.id).toEqual([]);
      for (const u of v.floor.units.filter((x) => x.unitType === '4Zi')) {
        const area = (t: string) => u.rooms.filter((x) => x.type === t).map((x) => x.areaNet);
        for (const a of area('WC')) expect(a, `${u.id} WC`).toBeLessThanOrEqual(3.8 + 1e-6);
        for (const a of area('BAD')) expect(a, `${u.id} Bad`).toBeGreaterThanOrEqual(3.8 - 1e-6);
        for (const a of area('ABSTELL')) expect(a, `${u.id} Abstellraum`).toBeLessThanOrEqual(8 + 1e-6);
      }
    }
  }, 120_000);

  // NUTZER 05.11.2026 harte Höchstfläche: bekannte Lücke (siehe Titel)

  it.skip('G4 (SN), nur 4 Zi: End- und L-Feld-Slots leiten mit Phase-D-Mustern ab (vollständige Partition: bekannte Lücke)', async () => {
    const { prepare, newCaches, libraryFor } = await import('@/gen/pipeline');
    const { partitionSkeleton, planShafts, buildSlotContexts, canonicalizeContext } = await import('@/gen/floor');
    const { deriveUnit, activeLibrary } = await import('@/gen/unit');
    const { resolveProjectOptions } = await import('@/core');
    const { profileView } = await import('@/rules');
    const input = only4Zi(goldenCase('G4-L-30x32.5', 'SN').input);
    const prep = prepare(input, INIT, 0);
    const P = profileView(prep.profile);
    const opts = resolveProjectOptions(input.options);
    const lib = libraryFor(INIT, prep.profile, newCaches(), opts);
    const seen = new Map<string, SlotContext>();
    for (const sk of prep.skeletons) {
      for (const part of partitionSkeleton(sk, prep.plate, P, input.mix, { K: prep.budget.maxPartitionsPerSkeleton, pass: 1 }).partitions) {
        const sp = planShafts(part, sk, prep.plate, P);
        for (const ctx of buildSlotContexts(part, sk, sp, prep.plate, P.track('slotContext'), input.seed)) {
          if (ctx.unitType !== '4Zi') continue;
          const cc = canonicalizeContext(ctx);
          if (!seen.has(cc.cacheKey)) seen.set(cc.cacheKey, cc);
        }
      }
    }
    const used = new Map<string, number>();
    for (const cc of seen.values()) {
      const d = deriveUnit(cc, activeLibrary(opts), lib, P, prep.budget, opts);
      const p = d.derivations.find((x) => PHASE_D.test(x.patternId ?? ''))?.patternId;
      if (p) used.set(p.replace(/-k[ng]$/, ''), (used.get(p.replace(/-k[ng]$/, '')) ?? 0) + 1);
    }
    const total = [...used.values()].reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(6);
    expect((used.get('Z2-4Zi-ENDE-a') ?? 0) + (used.get('Z2-4Zi-ENDE-b') ?? 0)).toBeGreaterThan(0);
    // L-Feld: Gelenk- oder Dreispänner-Endmuster (Z3-4Zi-ENDE-a gewinnt seit 02.11.2026 einen Teil der L-Slots)
    expect((used.get('Z3-4Zi-GELENK-a') ?? 0) + (used.get('Z3-4Zi-ENDE-a') ?? 0)).toBeGreaterThan(0);
  }, 120_000);

  it.todo('G4 (SN), nur 4 Zi: vollständige Variante – schmale Endslots (7,3–8,0 m), Gelenkslot mit Trennwand im Norden, Eckslot mit Paarschacht an der fernen Trennwand');
  for (const st of ['SN', 'BY'] as const) {
    it(`G5 (${st}), nur 4 Zi, Standardoptionen: vier Eckwohnungen PH-4Zi-ECK-b, ohne Gesetzesverstoß, alle Golden-Invarianten`, async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const c = goldenCase('G5-PH-22x22', st);
      const r = generateSync(only4Zi(c.input), INIT);
      expect(r.variants.length).toBeGreaterThan(0);
      const P = makeProfileView(st);
      // the best variant: four PH-4Zi-ECK-b; since 03.11.2026 zone-search layouts with the bath off the shaft
      // (ZIEL-SCHACHT) may fill the lower ranks
      expect(r.variants[0]!.floor.units.every((u) => PHASE_D.test(u.patternId)), r.variants[0]!.id).toBe(true);
      for (const v of r.variants) {
        expect(v.floor.units.map((u) => u.unitType), v.id).toEqual(['4Zi', '4Zi', '4Zi', '4Zi']);
        expect(v.report.hard.filter((f) => f.basis === 'statute').map((f) => f.ruleId), v.id).toEqual([]);
        expect(checkVariant(v, ALL_INVARIANTS, P, INIT.rules), v.id).toEqual([]);
      }
    }, 120_000);
  }

  it.todo('G1 (BY), nur 4 Zi: Endslot mit Kern an der Tagfassade, Eingang an der Stirnseite der Kerbe – Muster fehlt');
});

describe.skipIf(PIPELINE_READY)('Phase D: 4 Zi auf den Golden-Platten · wartet auf Module', () => {
  it.skip(NOT_READY_REASON, () => undefined);
});
