/**
 * AP-9 (datensaetze-integration §2.6): scripts/certify-external.mjs runs the real TS code. The CLI output must be
 * byte-identical to the in-process certifier with the same profile, and two runs must be byte-identical.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { mulberry32, stableStringify } from '@/core';
import { certifyInstances, defaultExpandOptions, makeExternalCertifier, stringifyUnitGraph, unitGraphFromInstance, type UnitGraphJson } from '@/graph';
import { UNIT_TYPE_KEYS } from '@/model';
import { loadBundledData, profileView, resolveProfile } from '@/rules';

const appDir = resolve(__dirname, '../..');
const script = join(appDir, 'scripts/certify-external.mjs');
const dir = mkdtempSync(join(tmpdir(), 'bkgh-cert-ext-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const data = loadBundledData();
const P = profileView(resolveProfile(data.rules, data.stateProfiles, { state: 'BY', funding: 'BY', mode: 'standard' }));

/** Certified instances of every type plus seeded perturbations (removed/added/re-kinded edges), some invalid lines. */
function inputLines(): string[] {
  const inst = certifyInstances(data.rules, P, (t) => ({ ...defaultExpandOptions(data.rules, P, t), areaSurplus: 0, maxInstances: 4 }));
  const rnd = mulberry32(20261030);
  const lines: string[] = [];
  for (const t of UNIT_TYPE_KEYS) {
    for (const c of inst[t]) {
      const base = unitGraphFromInstance(c, `ok:${c.id}`, { meta: { source: 'test' } });
      lines.push(stringifyUnitGraph(base));
      const g: UnitGraphJson = structuredClone(base);
      g.id = `mut:${c.id}`;
      const rooms = g.nodes.filter((n) => n.type !== 'EXT').map((n) => n.id);
      const a = rnd.pick(rooms);
      const b = rnd.pick(rooms);
      if (a !== b && !g.edges.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a))) g.edges.push({ a, b, kind: 'door' });
      g.edges = g.edges.map((e, i) => (i === 1 && e.kind !== 'entrance' ? { ...e, kind: e.kind === 'door' ? 'open' : 'door' } : e));
      lines.push(JSON.stringify(g));
    }
  }
  lines.push('', 'kein json', JSON.stringify({ schema: 'bkgh-unit-graph/1', id: 'leer', unitType: '2Zi', nodes: [], edges: [] }));
  return lines;
}

function run(args: string[]) {
  return spawnSync(process.execPath, [script, ...args], { cwd: appDir, encoding: 'utf8', timeout: 60_000 });
}

describe('scripts/certify-external.mjs', () => {
  const lines = inputLines();
  const inPath = join(dir, 'in.jsonl');
  writeFileSync(inPath, lines.join('\n') + '\n');

  it('writes one verdict per non-empty line, identical to the in-process certifier', () => {
    const out1 = join(dir, 'out1.jsonl');
    const log = join(dir, 'run.json');
    const r = run([inPath, out1, '--state', 'BY', '--log', log]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toMatch(/certify-external: \d+ Graphen/);
    const got = readFileSync(out1, 'utf8');
    const C = makeExternalCertifier(data.rules, P);
    const want = lines
      .map((l, i) => (l.trim() ? stableStringify(C.certifyLine(l.trim(), i + 1)) + '\n' : ''))
      .join('');
    expect(got).toBe(want);
    const verdicts = got.trim().split('\n').map((l) => JSON.parse(l) as { valid: boolean; graphPass: boolean; id: string });
    expect(verdicts.filter((v) => v.id.startsWith('ok:')).every((v) => v.valid && v.graphPass)).toBe(true);
    expect(verdicts.some((v) => !v.graphPass && v.valid)).toBe(true);
    expect(verdicts.filter((v) => !v.valid).length).toBe(2);
    const runLog = JSON.parse(readFileSync(log, 'utf8'));
    expect(runLog.profile).toMatchObject({ state: 'BY', mode: 'standard', funding: 'BY', profileHash: P.data.hash });
    expect(runLog.counts.invalid).toBe(2);
    expect(runLog.counts.empty).toBe(1);
  });

  it('is byte-identical across runs (also via stdin/stdout)', () => {
    const out2 = join(dir, 'out2.jsonl');
    const out3 = join(dir, 'out3.jsonl');
    expect(run([inPath, out2, '--state', 'BY']).status).toBe(0);
    expect(run([inPath, out3, '--state', 'BY']).status).toBe(0);
    expect(readFileSync(out3)).toEqual(readFileSync(out2));
    const viaPipe = execFileSync(process.execPath, [script, '-', '-', '--state', 'BY'], { cwd: appDir, input: readFileSync(inPath), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
    expect(viaPipe).toBe(readFileSync(out2, 'utf8'));
  });

  it('exit codes: --strict fails on invalid lines, usage errors give 2', () => {
    expect(run([inPath, join(dir, 'o.jsonl'), '--state', 'BY', '--strict']).status).toBe(1);
    const usage = run([inPath]);
    expect(usage.status).toBe(2);
    expect(usage.stderr).toMatch(/Aufruf:/);
    expect(run([inPath, join(dir, 'o.jsonl'), '--state', 'NRW']).status).toBe(2);
  });
});
