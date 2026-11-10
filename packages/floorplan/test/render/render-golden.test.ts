/**
 * Renders the best variant of selected golden floors to SVG for visual review (README: `npm run render:golden`).
 * Only runs with RENDER_GOLDEN=1 (writes files to app/out/); otherwise skipped so `npm test` has no side effects.
 * Optional RENDER_CASES="G1-Z2-25x13|SN,G5-PH-22x22|BY" (default: G1 SN and G5 BY), RENDER_ALL=1 renders all
 * selected variants of each case. A third part sets project options (RFC 011), e.g.
 * "G1-Z2-25x13|SN|kitchenMode=geschlossen", "G3-LG-40x11|SN|storage=on", "G1-Z2-25x13|SN|passThrough=off",
 * "G4-L-30x32.5|SN|dataPatterns=on" (RFC 012 preview);
 * the file name then carries the option ("G1-Z2-25x13-SN-kitchenMode-geschlossen.svg").
 * Rare-shape fixtures G7–G11 (rare-fixtures.ts) use the same key form, e.g. "G7-SPITZ-40x12.5|SN"; RENDER_DIR="phaseE"
 * writes into app/out/phaseE/.
 * Phase D: "templateVariants=sonderloesungen" (RFC 013) and "mix=4Zi" (only that unit type, share 1); RENDER_SUFFIX="-phaseD"
 * is appended to every file name (keeps earlier renders).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FreisitzMode, KitchenMode, MixTarget, ProjectOptionsInput, TemplateVariantMode, UnitTypeKey, WorkerInitData } from '@/model';
import { buildDrawModel, toSvgString } from '@/export';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenMatrix, hashKey } from '../golden/fixtures';
import { rareGoldenMatrix, rareHashKey } from '../golden/rare-fixtures';

const RUN = process.env.RENDER_GOLDEN === '1';
const CASES = (process.env.RENDER_CASES ?? 'G1-Z2-25x13|SN,G5-PH-22x22|BY').split(',').map((s) => s.trim()).filter(Boolean)
  .map((s) => { const [id, st, opt] = s.split('|'); return { key: `${id}|${st}`, opt: opt ?? '' }; });

/** "kitchenMode=geschlossen;storage=off;passThrough=off" → ProjectOptionsInput */
function parseOptions(spec: string): ProjectOptionsInput | undefined {
  if (!spec) return undefined;
  const o: ProjectOptionsInput = {};
  for (const kv of spec.split(';')) {
    const [k, v] = kv.split('=');
    if (k === 'kitchenMode') o.kitchenMode = v as KitchenMode;
    else if (k === 'storage') o.storage = { enabled: v !== 'off' };
    else if (k === 'passThrough') o.avoidPassThrough = v !== 'off';
    else if (k === 'dataPatterns') o.dataPatternsPreview = v === 'on';   // RFC 012 „Datenmuster (ungeprüft, Vorschau)“
    else if (k === 'templateVariants') o.templateVariants = v as TemplateVariantMode;   // RFC 013 „Vorlagenvarianten“
    else if (k === 'referenceMode') o.referenceMode = v !== 'off';                     // RFC 014 „Referenzmodus“
    else if (k === 'freisitz') o.freisitz = v as FreisitzMode;                          // RFC 017 „Freisitz“
  }
  return o;
}

/** "…;mix=4Zi" → a mix of only that unit type (share 1); undefined = the fixture's mix */
function parseMix(spec: string): MixTarget[] | undefined {
  const m = spec.split(';').map((kv) => kv.split('=')).find(([k]) => k === 'mix');
  return m?.[1] ? [{ unitType: m[1] as UnitTypeKey, share: 1 }] : undefined;
}
const SUFFIX = process.env.RENDER_SUFFIX ?? '';
const ALL = process.env.RENDER_ALL === '1';
const OUT = fileURLToPath(new URL(`../../out/${process.env.RENDER_DIR ? `${process.env.RENDER_DIR}/` : ''}`, import.meta.url));
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

/** RENDER_REF=1 loads the internal reference library (default of the test build: Referenzmodus on, RFC 014 U4). */
const REF_FILE = fileURLToPath(new URL('../../src/data/internal/reference-library.json', import.meta.url));

describe.skipIf(!RUN)('render golden floors to SVG (out/)', () => {
  beforeAll(async () => {
    if (process.env.RENDER_REF !== '1' || !existsSync(REF_FILE)) return;
    const R = await import('@/gen/reference');
    R.setReferenceLibrary(R.decodeReferenceLibrary(JSON.parse(readFileSync(REF_FILE, 'utf8'))));
  });
  for (const rc of CASES) {
    // golden G1–G6 or rare-shape fixtures G7–G11 (same key form "id|state")
    const c = goldenMatrix().find((x) => hashKey(x) === rc.key) ?? rareGoldenMatrix().find((x) => rareHashKey(x) === rc.key);
    if (!c) continue;
    it(`${rc.key}${rc.opt ? ` [${rc.opt}]` : ''}`, async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const options = parseOptions(rc.opt);
      const mix = parseMix(rc.opt);
      const r = generateSync({ ...c.input, ...(options ? { options } : {}), ...(mix ? { mix } : {}) }, INIT);
      mkdirSync(OUT, { recursive: true });
      const vs = ALL ? r.variants : r.variants.slice(0, 1);
      expect(vs.length, `${rc.key}: keine Variante`).toBeGreaterThan(0);
      vs.forEach((v, i) => {
        const dm = buildDrawModel(v, { frame: 'plan', includeFurniture: true, includeGraphs: false, includeAxisGrid: false, labels: true });
        const name = `${c.id}-${c.state}${rc.opt ? `-${rc.opt.replace(/[^A-Za-z0-9]+/g, '-')}` : ''}${ALL ? `-${i + 1}` : ''}${SUFFIX}.svg`;
        writeFileSync(`${OUT}${name}`, toSvgString(dm, { theme: 'light', pxPerM: 40 }));
      });
    }, 180_000);
  }
});
