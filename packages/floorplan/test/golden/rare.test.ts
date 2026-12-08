/**
 * Golden floors G7–G11 (rare plate shapes, strategie-engine §13.4, RFC 014 E2) × SN/BY on generateSync.
 * Checks: no exception, precheck, no statute hard finding, the unit invariants of §10.2 on every selected variant, no
 * overlapping door swings, minimum number of variants, the §13.4 extras that are measurable today (no N1 on G7, no
 * window on the G10 party wall). Documented known gaps (rare-fixtures.ts) warn unless BKG_STRICT_GOLDEN=1.
 * Result hashes of the top-3 variants live in hashes-rare.json and are written only with `npm run golden:update`
 * (GOLDEN_UPDATE=1); a case without a stored entry is not compared (new fixture, integrator records it).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { GenResult, Variant, WorkerInitData } from '@/model';
import { buildDrawModel } from '@/export';
import { makeProfileView, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { PIPELINE_READY } from '../integration/ready';
import { ALL_INVARIANTS } from './fixtures';
import { plausibilityViolations, checkVariant, doorSwingOverlaps } from './invariants';
import { type RareGapKey, type RareGoldenCase, RARE_GOLDEN_IDS, rareGoldenCase, rareGoldenMatrix, rareHashKey } from './rare-fixtures';
import { GOLDEN_TIMEOUT_MS } from './timeout';

/** Fixer 1: Restfläche share of the outline above which a rare fixture does not count as solved. */
const RESIDUAL_MAX_SHARE = 0.1;

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const UPDATE = process.env.GOLDEN_UPDATE === '1';
const STRICT = process.env.BKG_STRICT_GOLDEN === '1';
const HASH_FILE = fileURLToPath(new URL('./hashes-rare.json', import.meta.url));
const stored: Record<string, string[]> = existsSync(HASH_FILE) ? (JSON.parse(readFileSync(HASH_FILE, 'utf8')) as Record<string, string[]>) : {};
const updated: Record<string, string[]> = { ...stored };

afterAll(() => {
  if (!UPDATE || !PIPELINE_READY) return;
  const out: Record<string, string[]> = {};
  for (const k of Object.keys(updated).sort()) out[k] = updated[k] as string[];
  writeFileSync(HASH_FILE, JSON.stringify(out, null, 2) + '\n');
});

/** Outward azimuths of the facade edges a window sits on (by wall → facade match of the floor). */
function windowsOnAzimuth(v: Variant, az: number): string[] {
  const out: string[] = [];
  for (const u of v.floor.units) for (const w of u.windows) if (Math.abs(((w.azimuth - az + 540) % 360) - 180) < 1) out.push(`${u.id}/${w.id}`);
  return out;
}

function checkRare(c: RareGoldenCase, r: GenResult): void {
  const tag = `${c.id}/${c.state}`;
  const gate = (key: RareGapKey, fn: () => void): void => {
    const gap = c.knownGaps.find((g) => g.key === key);
    if (!gap || STRICT) return fn();
    try {
      fn();
      console.info(`[golden-rare] ${tag}: bekannte Lücke '${key}' ist erfüllt – Eintrag in rare-fixtures.ts entfernen`);
    } catch (err) {
      console.warn(`[golden-rare] ${tag}: BEKANNTE LÜCKE '${key}' – ${gap.reason_de} (${(err as Error).message.split('\n')[0]})`);
    }
  };
  gate('precheckOk', () => expect(r.precheck.ok, `${tag}: precheck.ok (${r.precheck.fatal.map((f) => f.ruleId).join(', ')})`).toBe(true));
  gate('minVariants', () => expect(r.variants.length, `${tag}: minVariants`).toBeGreaterThanOrEqual(c.minVariants));
  expect(r.stats.safetyBrakeHit, `${tag}: safety brake`).toBe(false);
  const ok = r.variants.filter((v) => !v.flags.exploration);
  gate('statuteHard', () => {
    for (const v of ok) expect(v.report.hard.filter((f) => f.basis === 'statute').map((f) => f.ruleId), `${tag}: ${v.id} statute hard`).toEqual([]);
  });
  const P = makeProfileView(c.state);
  gate('invariants', () => expect(r.variants.flatMap((v) => checkVariant(v, ALL_INVARIANTS, P, INIT.rules)), `${tag}: invariants`).toEqual([]));
  expect(r.variants.flatMap((v) => doorSwingOverlaps(v).map((d) => `${v.id}/${d.unitId} ${d.detail}`)), `${tag}: noDoorSwingOverlap`).toEqual([]);
  // Fixer 1: oversized rooms/units and circulation above 18 % only as a listed Sonderlösung
  expect(r.variants.flatMap(plausibilityViolations), `${tag}: plausibility`).toEqual([]);
  if (c.noN1) gate('noN1', () => expect([...r.precheck.warnings, ...r.precheck.info].filter((f) => f.ruleId === 'N1').map((f) => f.ruleId), `${tag}: N1`).toEqual([]));
  if (c.noWindowsAzimuth !== undefined) {
    gate('kopfNoWindowsWest', () => expect(r.variants.flatMap((v) => windowsOnAzimuth(v, c.noWindowsAzimuth!)), `${tag}: Fenster an der Brandwand`).toEqual([]));
  }
  // Fixer 1: the Restfläche is always part of the plan (drawn hatched with m²), and a fixture is only „solved“ with a
  // Restfläche ≤ RESIDUAL_MAX_SHARE of the real outline
  const outlineM2 = Math.abs(c.input.outline.outer.reduce((s, p, i, o) => s + p.x * o[(i + 1) % o.length]!.y - o[(i + 1) % o.length]!.x * p.y, 0)) / 2e6;
  for (const v of r.variants) {
    const res = v.floor.residual;
    if (!res) continue;
    expect(res.areaM2, `${tag}: ${v.id} Restfläche > 0`).toBeGreaterThan(0);
    expect(buildDrawModel(v, { frame: 'plan', includeFurniture: false, includeGraphs: false, includeAxisGrid: false, labels: true }).primitives.some((p) => p.style === 'residual'), `${tag}: ${v.id} Restfläche gezeichnet`).toBe(true);
  }
  if (r.variants[0]) gate('residualShare', () => expect((r.variants[0]!.floor.residual?.areaM2 ?? 0) / outlineM2, `${tag}: Restflächenanteil`).toBeLessThanOrEqual(RESIDUAL_MAX_SHARE));
  const top3 = r.variants.slice(0, 3).map((v) => v.resultHash);
  const key = rareHashKey(c);
  if (UPDATE) updated[key] = top3;
  else if (stored[key]) expect(top3, `${tag}: resultHashes (npm run golden:update nach bewusster Änderung)`).toEqual(stored[key]);
}

describe('golden G7–G11 · Fixtures', () => {
  it('fünf seltene Formen × SN/BY mit den gemeinsamen Parametern', () => {
    const m = rareGoldenMatrix();
    expect(m).toHaveLength(10);
    expect(new Set(m.map(rareHashKey)).size).toBe(10);
    for (const c of m) {
      expect(c.input.seed).toBe(20261030);
      expect(c.input.nVariants).toBe(15);
      expect(c.input.funding).toBe(c.state);
      const o = c.input.outline.outer;
      const a2 = o.reduce((s, p, i) => s + p.x * o[(i + 1) % o.length]!.y - o[(i + 1) % o.length]!.x * p.y, 0);
      expect(a2, `${c.id}: CCW`).toBeGreaterThan(0);
    }
    // §13.4 geometry: G7 ≈ 60° at (0,0); G8 kink 15°; G11 8 arc segments with R = 8 m
    const g7 = rareGoldenCase('G7-SPITZ-40x12.5').input.outline.outer;
    expect((Math.atan2(g7[3]!.y, g7[3]!.x) * 180) / Math.PI).toBeCloseTo(60, 0);
    const g8 = rareGoldenCase('G8-KNICK15-2x20').input.outline.outer;
    expect((Math.atan2(g8[2]!.y - g8[1]!.y, g8[2]!.x - g8[1]!.x) * 180) / Math.PI).toBeCloseTo(15, 0);
    const g11 = rareGoldenCase('G11-RUND-R8').input.outline.outer;
    const arc = g11.slice(1, 10);
    expect(arc).toHaveLength(9);
    for (const p of arc) expect(Math.hypot(p.x - 22000, p.y - 8000)).toBeCloseTo(8000, -1);
    expect(rareGoldenCase('G10-KOPF-24x13', 'BY').input.facadeTags).toEqual([{ edgeIndex: 3, tags: ['noWindows'] }]);
    expect(RARE_GOLDEN_IDS).toHaveLength(5);
  });
});

describe.skipIf(!PIPELINE_READY)('golden G7–G11 · generateSync', () => {
  for (const c of rareGoldenMatrix()) {
    it(`${c.id} · ${c.state} – ${c.title_de}`, async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const r = generateSync(c.input, INIT);
      checkRare(c, r);
    }, GOLDEN_TIMEOUT_MS);
  }
});
