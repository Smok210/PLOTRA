/**
 * Phase C probe (runs only with SLOT_PROBE=<case>|<state>[|<skeletonKeyPrefix>|<partitionRank>|<slotIndex>|<type>]):
 * the canonical context of one slot, the certified instances of the requested unit type and the zone-search
 * outcome (rejection counts) for that type – to find the dominant reasons why large slots get no 4/5-Zi layout.
 */
import { describe, expect, it } from 'vitest';
import type { UnitTypeKey, WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenMatrix, hashKey } from '../golden/fixtures';

const SPEC = process.env.SLOT_PROBE ?? '';
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe.skipIf(!SPEC)('slot probe', () => {
  it(SPEC, async () => {
    const [cs, st, skp = '', pr = '0', si = '0', ty = '4Zi'] = SPEC.split('|');
    const c = goldenMatrix().find((x) => hashKey(x) === `${cs}|${st}`);
    if (!c) throw new Error('case');
    const { prepare, newCaches, libraryFor } = await import('@/gen/pipeline');
    const { partitionSkeleton, planShafts, buildSlotContexts, canonicalizeContext } = await import('@/gen/floor');
    const { zoneDerive, deriveUnit, LIBRARY } = await import('@/gen/unit');
    const { resolveProjectOptions } = await import('@/core');
    const { profileView } = await import('@/rules');
    const prep = prepare(c.input, INIT, 0);
    const P = profileView(prep.profile);
    const opts = resolveProjectOptions(c.input.options);
    const lib = libraryFor(INIT, prep.profile, newCaches(), opts);
    const sk = skp.startsWith('#') ? prep.skeletons[Number(skp.slice(1))]! : (prep.skeletons.find((s) => s.key.startsWith(skp)) ?? prep.skeletons[0]!);
    const parts = partitionSkeleton(sk, prep.plate, P, process.env.SLOT_MIX ? [{ unitType: process.env.SLOT_MIX as UnitTypeKey, share: 1 }] : c.input.mix, { K: 6, pass: 1 }).partitions;
    const part = parts[Number(pr)]!;
    const slot = part.slots[Number(si)]!;
    const forced = { ...part, slots: part.slots.map((s) => (s.id === slot.id ? { ...s, unitType: ty as UnitTypeKey } : s)) };
    const sp = planShafts(forced, sk, prep.plate, P);
    const ctx = buildSlotContexts(forced, sk, sp, prep.plate, P.track('slotContext'), c.input.seed).find((x) => x.slotId === slot.id)!;
    let cc = canonicalizeContext(ctx);
    if (process.env.SLOT_NOSHAFT) {
      const sh = cc.labels.filter((l) => l.kind === 'SHAFT').map((l) => JSON.stringify(l.rect));
      cc = { ...cc, labels: cc.labels.filter((l) => l.kind !== 'SHAFT' && !(l.kind === 'VOID' && sh.includes(JSON.stringify(l.rect)))), voids: cc.voids.filter((v) => !sh.includes(JSON.stringify(v))) };
    }
    console.log('SK', sk.key, 'slot', slot.id, ty, 'est', slot.areaEstimate);
    console.log('CTX', JSON.stringify({ box: cc.box, voids: cc.voids, entry: cc.entry, day: cc.daySide, night: cc.nightSide, labels: cc.labels.map((l) => `${l.kind}:${l.side}:${l.interval.lo}-${l.interval.hi}${l.tags?.length ? ':' + l.tags.join('+') : ''}${l.rect ? ':' + JSON.stringify(l.rect) : ''}`) }));
    for (const i of lib.instancesByType[ty as UnitTypeKey] ?? []) {
      console.log('INST', i.id, i.graphSoft.toFixed(3), i.nodes.map((n) => `${n.id}:${n.type}`).join(' '), '|', i.accessEdges.map((e) => `${e.a}-${e.b}:${e.kind[0]}`).join(' '));
    }
    const fails = new Map<string, number>();
    const t0 = performance.now();
    const z = zoneDerive(cc, lib, P, prep.budget, fails, opts);
    console.log('ZONE', Math.round(performance.now() - t0), 'ms', z.derivations.length, z.derivations.map((d) => `${d.instanceId} ${d.cost} ${d.costTerms['wetNotAtShaft'] ? 'OFFSHAFT' : 'atShaft'} ${d.trace.map((t) => t.code).join(',')} ${d.rooms.map((r) => `${r.tag}:${(r.rects.reduce((a, q) => a + (q.x1 - q.x0) * (q.y1 - q.y0), 0) / 1e6).toFixed(1)}`).join(' ')}`).join('\n   '));
    for (const [k, n] of [...fails].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log('  F', n, k.slice(0, 200));
    if (process.env.SLOT_FULL) {
      const d = deriveUnit(cc, LIBRARY, lib, P, prep.budget, opts);
      console.log('DERIVE', d.derivations.map((x) => `${x.synthesizer} ${x.patternId}`).join(', '), d.rejections.slice(0, Number(process.env.SLOT_NREJ ?? 8)).map((r) => `${r.ruleId} ${r.message_de}`).join(' / '));
    }
    expect(true).toBe(true);
  }, 600_000);
});
