/**
 * Golden floors G1–G6 × SN/BY on the reference runner generateSync (module-contracts §8, architektur-generator §10.3).
 * Result hashes of the top-3 variants live in hashes.json and are only updated with `npm run golden:update`
 * (GOLDEN_UPDATE=1). The wall-clock gate (maxWallMs) is enforced only with BKG_PERF_GATE=1 (reference runner).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Finding, GenResult, Variant, WorkerInitData } from '@/model';
import { makeProfileView, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { NOT_READY_REASON, PIPELINE_READY } from '../integration/ready';
import { GOLDEN_MILESTONE, type GoldenCase, type GoldenGapKey, goldenMatrix, hashKey } from './fixtures';
import { allFindings, checkVariant, plausibilityViolations, doorSwingOverlaps, fallbackShare, floorGraphConnected, unbackedDoors, unitShaftsOnFacade, variantTypologies, wetNotAtShaft } from './invariants';
import { GOLDEN_TIMEOUT_MS } from './timeout';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const UPDATE = process.env.GOLDEN_UPDATE === '1';
const PERF_GATE = process.env.BKG_PERF_GATE === '1';
const STRICT = process.env.BKG_STRICT_GOLDEN === '1';
const HASH_FILE = fileURLToPath(new URL('./hashes.json', import.meta.url));
const stored = JSON.parse(readFileSync(HASH_FILE, 'utf8')) as Record<string, string[]>;
const updated: Record<string, string[]> = { ...stored };

afterAll(() => {
  if (!UPDATE || !PIPELINE_READY) return;
  const out: Record<string, string[]> = {};
  for (const k of Object.keys(updated).sort()) out[k] = updated[k] as string[];
  writeFileSync(HASH_FILE, JSON.stringify(out, null, 2) + '\n');
});

const nonExploration = (r: GenResult): Variant[] => r.variants.filter((v) => !v.flags.exploration);
const zimmer = (t: string): number => Number.parseInt(t, 10);
const matches = (f: Finding, q: { ruleId: string; status: string; severity?: string }) => f.ruleId === q.ruleId && f.status === q.status && (q.severity === undefined || f.severity === q.severity);

/** Distinct outward azimuths of the facades a unit touches. */
function unitAzimuths(v: Variant, unitId: string): number[] {
  const u = v.floor.units.find((x) => x.id === unitId);
  if (!u) return [];
  const ids = new Set(u.rooms.flatMap((r) => r.facadeIds));
  return [...new Set(v.floor.facades.filter((f) => ids.has(f.id) && f.kind === 'facade').map((f) => Math.round(f.outwardAzimuth)))].sort((a, b) => a - b);
}

function checkCase(c: GoldenCase, r: GenResult, ms: number, prepPlate: { arms: number; joints: number } | null): void {
  const e = c.expect;
  const x = c.extra;
  const tag = `${c.id}/${c.state}`;
  /** runs a check; a documented known gap (fixtures: knownGaps) only warns unless BKG_STRICT_GOLDEN=1 */
  const gate = (key: GoldenGapKey, fn: () => void): void => {
    const gap = x.knownGaps?.find((g) => g.key === key);
    if (!gap || STRICT) return fn();
    try {
      fn();
      console.info(`[golden] ${tag}: bekannte Lücke '${key}' ist erfüllt – Eintrag in fixtures.ts entfernen`);
    } catch (err) {
      console.warn(`[golden] ${tag}: BEKANNTE LÜCKE '${key}' – ${gap.reason_de} (${(err as Error).message.split('\n')[0]})`);
    }
  };

  // --- precheck
  expect(r.precheck.ok, `${tag}: precheck.ok`).toBe(e.precheckOk);
  if (x.precheck) {
    const ids = (fs: Finding[]) => new Set(fs.map((f) => f.ruleId));
    for (const id of x.precheck.fatal ?? []) expect(ids(r.precheck.fatal).has(id), `${tag}: precheck fatal ${id}`).toBe(true);
    for (const id of x.precheck.warnings ?? []) expect(ids(r.precheck.warnings).has(id), `${tag}: precheck warning ${id}`).toBe(true);
    for (const id of x.precheck.notes ?? []) {
      const any = [...r.precheck.fatal, ...r.precheck.warnings, ...r.precheck.info].some((f) => f.ruleId === id || f.refs.includes(id));
      expect(any, `${tag}: precheck note ${id}`).toBe(true);
    }
    for (const t of x.precheck.suggestedTypologies ?? []) expect(r.precheck.suggestedTypologies, `${tag}: suggested`).toContain(t);
    if (x.precheck.liftRequired !== undefined) expect(r.precheck.liftRequired, `${tag}: liftRequired`).toBe(x.precheck.liftRequired);
  }
  if (!e.precheckOk) {
    expect(r.variants, `${tag}: no variants on fatal precheck`).toEqual([]);
    return;
  }

  // --- variants and typologies
  gate('minVariants', () => expect(r.variants.length, `${tag}: minVariants`).toBeGreaterThanOrEqual(e.minVariants));
  if (!r.variants.length && e.minVariants > 0) {
    // documented gap without any variant: nothing further to check; the (empty) hash list is still recorded
    if (UPDATE) updated[hashKey(c)] = [];
    else if (stored[hashKey(c)]) expect([], `${tag}: resultHashes (npm run golden:update nach bewusster Änderung)`).toEqual(stored[hashKey(c)]);
    return;
  }
  for (const t of e.typologiesPresent) gate('typologiesPresent', () => expect(r.variants.some((v) => variantTypologies(v).has(t)), `${tag}: typology ${t} present`).toBe(true));
  if (x.topTypology) gate('topTypology', () => expect(variantTypologies(r.variants[0]!).has(x.topTypology!), `${tag}: top typology`).toBe(true));
  if (x.allTypology) for (const v of r.variants) expect(variantTypologies(v).has(x.allTypology), `${tag}: ${v.id} typology`).toBe(true);

  // --- reproducibility flags
  expect(r.stats.safetyBrakeHit, `${tag}: safety brake must not fire on the reference runner`).toBe(false);
  for (const v of r.variants) expect(v.flags.aborted, `${tag}: ${v.id} aborted`).toBe(false);

  // --- statute hard fails and findings
  const ok = nonExploration(r);
  if (e.noStatuteHardFail) {
    for (const v of ok) expect(v.report.hard.filter((f) => f.basis === 'statute').map((f) => f.ruleId), `${tag}: ${v.id} statute hard`).toEqual([]);
  }
  for (const q of e.requiredFindings ?? []) for (const v of ok) expect(allFindings(v).some((f) => matches(f, q)), `${tag}: ${v.id} requires ${q.ruleId}=${q.status}`).toBe(true);
  for (const q of e.forbiddenFindings ?? []) for (const v of r.variants) expect(allFindings(v).some((f) => matches(f, q)), `${tag}: ${v.id} forbids ${q.ruleId}=${q.status}`).toBe(false);

  // --- invariants
  const P = makeProfileView(c.state);
  const viol = r.variants.flatMap((v) => checkVariant(v, e.invariants, P, INIT.rules));
  expect(viol, `${tag}: invariants`).toEqual([]);
  // Fixer 1: oversized rooms/units and circulation above 18 % only as a listed Sonderlösung
  expect(r.variants.flatMap(plausibilityViolations), `${tag}: plausibility`).toEqual([]);
  // fallback share: M4 gate (module-contracts §9); reported before M4
  const fb = fallbackShare(r.variants);
  if (GOLDEN_MILESTONE === 'M4') expect(fb, `${tag}: fallback share`).toBeLessThanOrEqual(e.maxSelectedFallbackShare);
  else if (fb > e.maxSelectedFallbackShare) console.warn(`[golden] ${tag}: Fallback-Anteil ${Math.round(fb * 100)} % > ${Math.round(e.maxSelectedFallbackShare * 100)} % (M4-Gate, mit GOLDEN_MILESTONE=M4 erzwungen)`);

  // --- extra checks
  if (x.minMixPct !== undefined) gate('minMixPct', () => expect(r.variants[0]!.metrics.mixPct, `${tag}: mixPct`).toBeGreaterThanOrEqual(x.minMixPct!));
  if (x.plate && prepPlate) {
    if (x.plate.arms !== undefined) expect(prepPlate.arms, `${tag}: arms`).toBe(x.plate.arms);
    if (x.plate.joints !== undefined) expect(prepPlate.joints, `${tag}: joints`).toBe(x.plate.joints);
  }
  if (x.floorGraphConnected) for (const v of r.variants) expect(floorGraphConnected(v), `${tag}: ${v.id} floor graph connected`).toBe(true);
  if (x.cacheHits) expect(r.stats.cacheHits, `${tag}: cache hits`).toBeGreaterThan(0);
  if (x.coreAtNorthFacade) {
    for (const v of r.variants.slice(0, 3)) {
      const yTop = Math.max(...v.floor.outline.outer.map((p) => p.y));
      for (const core of v.floor.cores) {
        const atNorth = core.placement.position === 'facadeNorth' || core.placement.rect.y1 >= yTop - 600;
        expect(atNorth, `${tag}: ${v.id} core ${core.id} at north facade`).toBe(true);
      }
    }
  }
  const cc = x.coreCounts?.[c.state];
  if (cc?.all) for (const v of ok) expect(cc.all, `${tag}: ${v.id} cores`).toContain(v.floor.cores.length);
  if (cc?.some !== undefined) expect(r.variants.some((v) => v.floor.cores.length === cc.some), `${tag}: some variant with ${cc.some} core(s)`).toBe(true);
  const bf = x.barrierFreeRequired?.[c.state];
  if (bf !== undefined) for (const v of r.variants) expect(v.metrics.barrierFreeUnitsRequired, `${tag}: BF units`).toBe(bf);
  const rw = x.rescueWindowMin?.[c.state];
  if (rw) {
    for (const v of r.variants) for (const u of v.floor.units) {
      const rescue = u.windows.filter((w) => w.isRescue);
      expect(rescue.length, `${tag}: ${u.id} rescue window`).toBeGreaterThan(0);
      for (const w of rescue) {
        expect(w.roughWidth, `${tag}: ${w.id} width`).toBeGreaterThanOrEqual(rw[0]);
        expect(w.roughHeight, `${tag}: ${w.id} height`).toBeGreaterThanOrEqual(rw[1]);
      }
    }
  }
  if (x.minEntranceDoorClear !== undefined) {
    for (const v of r.variants) for (const u of v.floor.units) {
      const d = u.doors.find((dd) => dd.id === u.entranceDoorId);
      expect(d?.clearWidth ?? 0, `${tag}: ${u.id} entrance door`).toBeGreaterThanOrEqual(x.minEntranceDoorClear);
    }
  }
  if (x.maxRoomsSingleSided !== undefined) {
    // RFC 023: Laubengang units are durchgesteckt (the gallery side carries no window azimuth) – not single-sided (D-04)
    for (const v of r.variants) for (const u of v.floor.units) {
      if (v.floor.floorGraph.typology === 'Laubengang') continue;
      if (unitAzimuths(v, u.id).length === 1) expect(zimmer(u.unitType), `${tag}: ${u.id} single-sided`).toBeLessThanOrEqual(x.maxRoomsSingleSided);
    }
  }
  if (x.middleUnitSouthMaxRooms !== undefined) gate('middleUnitSouthMaxRooms', () => {
    const top = r.variants[0]!;
    const south = top.floor.units.filter((u) => {
      const az = unitAzimuths(top, u.id);
      return az.length === 1 && Math.abs(az[0]! - 180) <= 45;
    });
    expect(south.length, `${tag}: single-sided south middle unit`).toBeGreaterThan(0);
    for (const u of south) expect(zimmer(u.unitType)).toBeLessThanOrEqual(x.middleUnitSouthMaxRooms!);
  });

  // --- review round 1: door backing and wet rooms at the shaft (top-3 variants)
  if (x.doorBacked) gate('doorBacked', () => {
    const bad = r.variants.slice(0, 3).flatMap((v) => unbackedDoors(v).map((d) => `${v.id}/${d.unitId}/${d.doorId} ${d.detail}`));
    expect(bad, `${tag}: doorBacked`).toEqual([]);
  });
  // Phase C Fixer 2: no two door leaves sweep the same floor area (all selected variants, hard)
  {
    const bad = r.variants.flatMap((v) => doorSwingOverlaps(v).map((d) => `${v.id}/${d.unitId} ${d.detail}`));
    expect(bad, `${tag}: noDoorSwingOverlap`).toEqual([]);
  }
  // since 03.11.2026 a Bad/WC off the shafts is allowed but listed: every such unit carries the deviation ZIEL-SCHACHT
  if (x.wetAtShaft) gate('wetAtShaft', () => {
    const top = r.variants.slice(0, 3);
    const bad = top.flatMap((v) => wetNotAtShaft(v).filter((u) => !v.sonderloesung?.deviations.some((d) => d.ruleId === 'ZIEL-SCHACHT' && d.unitId === u)).map((u) => `${v.id}/${u}`));
    expect(bad, `${tag}: wetAtShaft (ZIEL-SCHACHT ausgewiesen)`).toEqual([]);
    const n = top.reduce((a, v) => a + wetNotAtShaft(v).length, 0);
    if (n) console.info(`[golden] ${tag}: ${n} Wohnung(en) mit Bad/WC ohne Schacht in den Top 3 (ZIEL-SCHACHT)`);
  });

  // Fixer round 2: shafts moved into a bath at the facade end – reported only (rejecting them cost the bath at the
  // shaft in G2/G4, D5); see README „Bekannte Lücken“
  {
    const bad = r.variants.slice(0, 3).flatMap((v) => unitShaftsOnFacade(v).map((id) => `${v.id}/${id}`));
    if (bad.length) console.warn(`[golden] ${tag}: ${bad.length} Wohnungsschacht/-schächte an der Fassade (Top-3, nur Hinweis)`);
  }

  // --- performance (informational unless BKG_PERF_GATE=1)
  if (PERF_GATE) expect(ms, `${tag}: wall clock`).toBeLessThan(e.maxWallMs);
  else if (ms > e.maxWallMs) console.warn(`[golden] ${tag}: ${Math.round(ms)} ms > ${e.maxWallMs} ms (nur Hinweis, Gate mit BKG_PERF_GATE=1)`);

  // --- golden hashes of the top-3 variants
  const top3 = r.variants.slice(0, 3).map((v) => v.resultHash);
  const key = hashKey(c);
  if (UPDATE) updated[key] = top3;
  else if (stored[key]) expect(top3, `${tag}: resultHashes (npm run golden:update nach bewusster Änderung)`).toEqual(stored[key]);
}

describe.skipIf(!PIPELINE_READY)('golden floors · generateSync', () => {
  for (const c of goldenMatrix()) {
    it(`${c.id} · ${c.state} – ${c.title_de}`, async () => {
      const { generateSync, prepare } = await import('@/gen/pipeline');
      const t0 = performance.now();
      const r = generateSync(c.input, INIT);
      const ms = performance.now() - t0;
      const plate = c.extra.plate ? prepare(c.input, INIT, 0).plate : null;
      checkCase(c, r, ms, plate ? { arms: plate.arms.length, joints: plate.joints.length } : null);
    }, GOLDEN_TIMEOUT_MS);
  }
});

describe.skipIf(PIPELINE_READY)('golden floors · wartet auf Module', () => {
  it.skip(NOT_READY_REASON, () => undefined);
});
