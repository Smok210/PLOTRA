import { it } from 'vitest';
import type { UnitTypeKey, WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenMatrix, hashKey } from '../golden/fixtures';
const SPEC = process.env.SCAN4 ?? '';
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
it.skipIf(!SPEC)('4zi scan', async () => {
  const { prepare, newCaches, libraryFor } = await import('@/gen/pipeline');
  const { partitionSkeleton, planShafts, buildSlotContexts, canonicalizeContext } = await import('@/gen/floor');
  const { deriveUnit, activeLibrary } = await import('@/gen/unit');
  const { resolveProjectOptions } = await import('@/core');
  const { profileView } = await import('@/rules');
  for (const key of SPEC.split(',')) {
    const c = goldenMatrix().find((x) => hashKey(x) === key)!;
    const prep = prepare(c.input, INIT, 0);
    const P = profileView(prep.profile);
    const opts = resolveProjectOptions({ ...c.input.options, dataPatternsPreview: process.env.SCAN_PREVIEW === '1' });
    const lib = libraryFor(INIT, prep.profile, newCaches(), opts);
    const seen = new Set<string>();
    for (const sk of prep.skeletons) {
      const parts = partitionSkeleton(sk, prep.plate, P, c.input.mix, { K: 6, pass: 1 }).partitions;
      for (const part of parts.slice(0, 3)) for (const slot of part.slots) {
        if (slot.areaEstimate < 70) continue;
        const forced = { ...part, slots: part.slots.map((s) => (s.id === slot.id ? { ...s, unitType: '4Zi' as UnitTypeKey } : s)) };
        const sp = planShafts(forced, sk, prep.plate, P);
        const ctx = buildSlotContexts(forced, sk, sp, prep.plate, P.track('slotContext'), c.input.seed).find((x) => x.slotId === slot.id)!;
        const cc = canonicalizeContext(ctx);
        const k = JSON.stringify([cc.box, cc.voids, cc.entry, cc.labels.map((l) => l.kind + l.side)]);
        if (seen.has(k)) continue;
        seen.add(k);
        if (process.env.SCAN_CTX) process.stderr.write(['CTX', key, slot.id, JSON.stringify({ box: cc.box, voids: cc.voids, entry: cc.entry, daySide: cc.daySide, labels: cc.labels.map((l) => [l.kind, l.side, l.interval ?? null]) })].join(' ') + '\n');
        const t0 = performance.now();
        const d = deriveUnit(cc, activeLibrary(opts), lib, P, prep.budget, opts);
        process.stderr.write([key, sk.key.slice(0, 40), slot.id, `${(cc.box.x1 - cc.box.x0) / 1000}x${(cc.box.y1 - cc.box.y0) / 1000}`, 'est', slot.areaEstimate.toFixed(0), 'n', d.derivations.length, d.derivations.slice(0, 3).map((x) => `${x.synthesizer}:${x.patternId}`).join(','), Math.round(performance.now() - t0), 'ms', d.derivations.length ? '' : (process.env.SCAN_REJ ? d.rejections.filter((r) => r.message_de.includes(process.env.SCAN_REJ!) || r.key.includes(process.env.SCAN_REJ!)) : d.rejections).slice(0, 4).map((r) => r.message_de.slice(0, 140)).join(' | ')].join(' ') + '\n');
      }
    }
  }
}, 1800000);
