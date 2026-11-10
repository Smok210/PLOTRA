/**
 * Phase C Fixer 2 analysis dump (runs only with FIXER2_DUMP=<file>): the review findings per golden case, top-3
 * variants – Diele vs Wohnen, room hierarchy, wet rooms / HWR on a sunny facade, storage labels, kitchens without a
 * bay in ≥ 3 Zi, 3 Zi above 90 m², 4 Zi count, fallback units. Optional FIXER2_OPTS='{"kitchenMode":"geschlossen"}'.
 */
import { describe, expect, it } from 'vitest';
import { appendFileSync, writeFileSync } from 'node:fs';
import type { ProjectOptionsInput, Variant, WorkerInitData } from '@/model';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenMatrix, hashKey } from '../golden/fixtures';
import { doorSwingOverlaps } from '../golden/invariants';

const FILE = process.env.FIXER2_DUMP ?? '';
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const OPTS = process.env.FIXER2_OPTS ? (JSON.parse(process.env.FIXER2_OPTS) as ProjectOptionsInput) : undefined;

function analyse(v: Variant): Record<string, number | string[]> {
  const fac = new Map(v.floor.facades.map((f) => [f.id, f]));
  const sunny = (ids: readonly string[]) => ids.some((id) => {
    const f = fac.get(id);
    return !!f && f.kind === 'facade' && f.outwardAzimuth > 100 && f.outwardAzimuth < 260;
  });
  const out = { diele: [] as string[], hier: [] as string[], wetSun: [] as string[], storage: [] as string[], wkNoBay: [] as string[], big3: [] as string[], n4: 0, fallback: 0, swings: doorSwingOverlaps(v).length };
  for (const u of v.floor.units) {
    const a = (t: string) => u.rooms.filter((r) => r.type === t).reduce((m, r) => Math.max(m, r.areaNet), 0);
    const living = Math.max(a('WOHNEN'), a('WOHNKUECHE'));
    const diele = a('DIELE');
    if (living > 0 && diele >= 0.6 * living) out.diele.push(`${u.id}:${diele.toFixed(1)}/${living.toFixed(1)}`);
    const sl = a('SCHLAFEN');
    const zm = a('ZIMMER');
    if ((sl > 0 && zm > sl) || sl > 20.1 || zm > 16.5) out.hier.push(`${u.id}:S${sl.toFixed(1)}/Z${zm.toFixed(1)}`);
    for (const r of u.rooms) {
      if ((r.type === 'BAD' || r.type === 'WC' || /HWR/.test(r.label_de)) && sunny(r.facadeIds)) out.wetSun.push(`${u.id}:${r.label_de} ${r.areaNet.toFixed(1)}`);
      if (/Einbauschrank|Nische|HWR|Abstell/.test(r.label_de) && r.areaNet > 1.5) out.storage.push(`${u.id}:${r.label_de} ${r.areaNet.toFixed(1)}${u.doors.some((d) => d.between.includes(r.id)) ? '+Tür' : ''}`);
    }
    const zi = Number.parseInt(u.unitType, 10);
    if (zi >= 3) for (const r of u.rooms) if (r.type === 'WOHNKUECHE' && !(r.bays && r.bays.length)) out.wkNoBay.push(`${u.id}:${r.areaNet.toFixed(1)}`);
    const net = u.rooms.reduce((s, r) => s + r.areaNet, 0);
    if (zi === 3 && net > 90) out.big3.push(`${u.id}:${net.toFixed(0)}`);
    if (zi >= 4) out.n4++;
    if (u.synthesizer !== 'pattern') out.fallback++;
  }
  return out;
}

describe.skipIf(!FILE)('fixer 2 dump', () => {
  it('header', () => {
    writeFileSync(FILE, `# fixer2 dump ${OPTS ? JSON.stringify(OPTS) : 'default'}\n`);
    expect(true).toBe(true);
  });
  const only = (process.env.FIXER2_CASES ?? '').split(',').filter(Boolean);
  for (const c of goldenMatrix().filter((x) => x.expect.precheckOk && (!only.length || only.some((o) => hashKey(x).startsWith(o))))) {
    it(hashKey(c), async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const t0 = performance.now();
      const r = generateSync(OPTS ? { ...c.input, options: OPTS } : c.input, INIT);
      const ms = Math.round(performance.now() - t0);
      const all4 = r.variants.map((v) => v.floor.units.filter((u) => u.unitType === '4Zi').length);
      const { designDeviations } = await import('@/score/select');
      const req = new Set(c.input.mix.filter((m) => m.share > 0).map((m) => m.unitType));
      const devs = r.variants.map((v) => designDeviations(v, req));
      const lines = [`== ${hashKey(c)} ${ms} ms, ${r.variants.length} Varianten, 4Zi je Variante [${all4.join(',')}], Fallback je Variante [${r.variants.map((v) => v.floor.units.filter((u) => u.synthesizer !== 'pattern').length).join(',')}], Abweichungen [${devs.join(',')}], Typen [${r.variants.map((v) => v.floor.units.map((u) => u.unitType[0]).join('')).join(',')}]`];
      for (const v of r.variants.slice(0, 3)) {
        const x = analyse(v);
        const units = v.floor.units.length;
        lines.push(`#${v.rank} units=${units} fallback=${String(x['fallback'])} 4Zi=${String(x['n4'])} swings=${String(x['swings'])} ` +
          ['diele', 'hier', 'wetSun', 'storage', 'wkNoBay', 'big3'].map((k) => `${k}=[${(x[k] as string[]).join(' ')}]`).join(' '));
      }
      for (const v of r.variants.filter((x) => x.floor.units.some((u) => u.unitType === '4Zi'))) {
        lines.push(`  4Zi-Variante #${v.rank}:`);
        for (const u of v.floor.units) lines.push(`    ${u.id} ${u.unitType} ${u.synthesizer} ${u.patternId}: ${u.rooms.map((x) => `${x.label_de} ${x.areaNet.toFixed(1)}`).join(', ')}`);
      }
      appendFileSync(FILE, lines.join('\n') + '\n');
      expect(true).toBe(true);
    }, 300_000);
  }
});
