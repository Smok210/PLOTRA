// RFC 026 §10: Blockrand an der Bauflucht (Dresden 848/a) bis in den Grundriss – je Flügel ein Regelgeschoss.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GenInput, WorkerInitData } from '@/model';
import { assembleSite, contextFigures, lawDefaults, type SiteBundle } from '@/site';
import { generateMassings, storeyProgramsOf } from '@/gen/massing';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenCase } from '../golden/fixtures';
import { PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe.skipIf(!PIPELINE_READY)('Blockrand Dresden: Flügel bis zum Grundriss', () => {
  it('jeder Flügel liefert ein Regelgeschoss mit Wohnungen; Anschlüsse ohne Fenster', async () => {
    const b = JSON.parse(readFileSync(resolve(__dirname, '../fixtures/sites/dresden-848/bundle.json'), 'utf8')) as SiteBundle;
    const { site, lawHints } = assembleSite(b);
    const law = lawDefaults(site, contextFigures(site), lawHints);
    const m = generateMassings(site, law).variants.find((v) => v.label_de.includes('Blockrand'))!;
    expect(m).toBeDefined();
    const all = storeyProgramsOf(site, m).filter((p) => p.kind === 'regel');
    expect(all.length).toBeGreaterThanOrEqual(3);
    // Laufzeit: standardmäßig nur der kürzeste Flügel (≈ 25 s), alle Flügel mit BKG_BLOCKRAND=1 (≈ 3 min)
    const regel = process.env.BKG_BLOCKRAND ? all : [...all].sort((a, c) => a.outline.outer[1]!.x - c.outline.outer[1]!.x).slice(0, 1);
    const allTagged = all;
    expect(allTagged.some((p) => p.facadeTags.some((t) => t.tags.includes('noWindows')))).toBe(true);
    const { generateSync } = await import('@/gen/pipeline');
    const base = goldenCase('G1-Z2-25x13', 'SN').input;
    const lines: string[] = [];
    let ok = 0;
    for (const p of regel) {
      const input: GenInput = { ...base, outline: p.outline, northDeg: p.northDeg, facadeTags: p.facadeTags, building: { ...base.building, storeys: p.storeys, storeyHeight: p.storeyHeightMm } };
      const t0 = performance.now();
      const r = generateSync(input, INIT);
      const v = r.variants[0];
      lines.push(`${p.volumeId} ${p.outline.outer[1]!.x}×${p.outline.outer[2]!.y} ${p.facadeTags.map((t) => t.tags[0]).join('/')}: ${r.variants.length} Var., ${v ? `${v.floor.units.length} WE ${v.floor.units.map((u) => u.unitType).join(' ')}` : '–'} (${Math.round(performance.now() - t0)} ms)`);
      if (v) ok++;
    }
    console.log(lines.join('\n'));
    expect(ok).toBe(regel.length);
  }, 600_000);
});
