/**
 * AP-3: scripts/copy-data.mjs – manifest + licence gate (datensaetze-integration §2.4). Runs the real script against
 * synthetic research/ trees in a temp directory (no third-party data).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { hash64Hex } from '@/core';

const SCRIPT = fileURLToPath(new URL('../../scripts/copy-data.mjs', import.meta.url));
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Art { path: string; licence: string; source: string; shippable: boolean; tdmIntermediate?: boolean; schema?: string; body?: string; pathBase?: string; attribution_de?: string; shaOverride?: string }

function header(a: Art): Record<string, unknown> {
  return { schema: a.schema ?? 'bkgh-priors/2', licence: a.licence, source: a.source, shippable: a.shippable, tdmIntermediate: a.tdmIntermediate ?? false, attribution_de: 'Swiss Dwellings v3.0.0, Archilyse AG, CC BY 4.0' };
}

function setup(arts: Art[] | null, rulesSha?: string): { research: string; data: string } {
  const root = mkdtempSync(join(tmpdir(), 'bkgh-copydata-'));
  dirs.push(root);
  const research = join(root, 'research');
  const data = join(root, 'data');
  mkdirSync(join(research, 'derived', 'internal'), { recursive: true });
  writeFileSync(join(research, 'rules.json'), '{"meta":{}}\n');
  writeFileSync(join(research, 'state-profiles.json'), '{"common":{}}\n');
  if (arts) {
    const entries = arts.map((a) => {
      const body = a.body ?? (a.path.endsWith('.json') ? JSON.stringify(header(a)) : 'Quellenangaben\n');
      writeFileSync(join(research, 'derived', a.path), body);
      return {
        path: a.path, pathBase: a.pathBase ?? 'manifest', licence: a.licence, source: a.source, shippable: a.shippable,
        tdmIntermediate: a.tdmIntermediate ?? false, schema: a.schema ?? (a.path.endsWith('.json') ? 'bkgh-priors/2' : 'bkgh-attribution/1'),
        sha256: a.shaOverride ?? sha(body), attribution_de: a.attribution_de ?? 'Swiss Dwellings v3.0.0, Archilyse AG, CC BY 4.0',
      };
    });
    const manifest = { schema: 'bkgh-derived-manifest/1', artifacts: entries, pipeline: { projectDataSha256: { 'rules.json': rulesSha ?? sha('{"meta":{}}\n'), 'state-profiles.json': sha('{"common":{}}\n') } } };
    writeFileSync(join(research, 'derived', 'manifest.json'), JSON.stringify(manifest));
  }
  return { research, data };
}

function runScript(t: { research: string; data: string }) {
  return spawnSync(process.execPath, [SCRIPT, '--research-dir', t.research, '--data-dir', t.data], { encoding: 'utf8' });
}

const GOOD: Art[] = [
  { path: 'priors.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true },
  { path: 'ATTRIBUTION.txt', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true },
  { path: 'internal/priors-msd.json', licence: 'CC-BY-SA-4.0', source: 'MSD', shippable: false },
];

describe('scripts/copy-data.mjs (manifest + licence gate)', () => {
  it('copies only shippable CC BY artefacts to src/data/derived and records their hashes', () => {
    const t = setup(GOOD);
    const r = runScript(t);
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(join(t.data, 'derived')).sort()).toEqual(['ATTRIBUTION.txt', 'priors.json']);
    const h = JSON.parse(readFileSync(join(t.data, 'data-hash.json'), 'utf8'));
    expect(Object.keys(h.derived).sort()).toEqual(['ATTRIBUTION.txt', 'priors.json']);
    expect(h.derived['priors.json']).toMatchObject({ licence: 'CC-BY-4.0', source: 'SDv3', schema: 'bkgh-priors/2' });
    expect(h.derivedInputsStale).toEqual([]);
    expect(r.stdout).toMatch(/übersprungen \(nicht auslieferbar\): internal\/priors-msd\.json/);
    // second run: unchanged
    expect(runScript(t).stdout).toMatch(/unverändert/);
  });

  it.each([
    ['CC BY-SA marked shippable', { path: 'x.json', licence: 'CC-BY-SA-4.0', source: 'SDv3', shippable: true }, /Lizenz CC-BY-SA-4\.0/],
    ['MSD marked shippable', { path: 'x.json', licence: 'CC-BY-4.0', source: 'MSD', shippable: true }, /Quelle MSD/],
    ['TDM intermediate marked shippable', { path: 'x.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true, tdmIntermediate: true }, /TDM-Zwischenstand/],
    ['hash mismatch', { path: 'x.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true, shaOverride: '0'.repeat(64) }, /SHA-256/],
    ['CC BY without attribution', { path: 'x.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true, attribution_de: '' }, /Attribution/],
  ] as const)('aborts on %s and writes nothing', (_name, bad, re) => {
    const t = setup([...GOOD, bad as Art]);
    const r = runScript(t);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/ABBRUCH/);
    expect(r.stderr).toMatch(re);
    expect(existsSync(t.data)).toBe(false);
  });

  it('aborts when the file header contradicts the manifest (e.g. JSON says MSD)', () => {
    const body = JSON.stringify({ schema: 'bkgh-priors/2', licence: 'CC-BY-4.0', source: 'MSD', shippable: true, tdmIntermediate: false });
    const t = setup([{ path: 'priors.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true, body }]);
    const r = runScript(t);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Dateikopf Quelle MSD/);
  });

  it('missing manifest is allowed: no derived data, stale copies are removed', () => {
    const t = setup(GOOD);
    expect(runScript(t).status).toBe(0);
    rmSync(join(t.research, 'derived', 'manifest.json'));
    const r = runScript(t);
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(join(t.data, 'derived'))).toEqual([]);
    expect(JSON.parse(readFileSync(join(t.data, 'data-hash.json'), 'utf8')).derived).toEqual({});
  });

  // ---------------------------------------------------------------------------------------------------------------
  // RFC 012 (AP-8): mining candidates (content gate P1/P3) and the office decisions patterns-accepted.json
  // ---------------------------------------------------------------------------------------------------------------

  const candBody = (cands: Record<string, unknown>[]) =>
    JSON.stringify({ schema: 'bkgh-pattern-candidates/1', licence: 'CC-BY-4.0', source: '3CSD+SDv3', shippable: true, tdmIntermediate: false, attribution_de: '3C-SD, CC BY 4.0', candidates: cands });
  const cand = (id: string, extra: Record<string, unknown> = {}) => ({
    id, n: 12, nDistinct: 12, sites: 4, maxSiteShare: 0.25, appCheck: { ok: true }, pattern: { id },
    binding: { contractFrom: 'exact', instanceId: '2Zi#x', template: '2Zi', boundN: 12, boundSites: 4 }, stats: {}, ...extra,
  });
  /** same as gen/unit/library candidateReviewHash (the script ports core/hash.ts) */
  const reviewHash = (c: Record<string, unknown>) =>
    hash64Hex({ id: c['id'], n: c['n'], nDistinct: c['nDistinct'], sites: c['sites'], maxSiteShare: c['maxSiteShare'], binding: c['binding'], stats: c['stats'], pattern: c['pattern'] });
  const candArt = (cands: Record<string, unknown>[]): Art => ({ path: 'pattern-candidates.json', licence: 'CC-BY-4.0', source: '3CSD+SDv3', shippable: true, schema: 'bkgh-pattern-candidates/1', body: candBody(cands) });
  const accepted = (decisions: unknown[], head: Record<string, unknown> = {}) =>
    JSON.stringify({ schema: 'bkgh-patterns-accepted/1', source: 'own', licence: 'proprietary-own', shippable: true, tdmIntermediate: false, decisions, ...head });
  const entry = (id: string, decision = 'freigegeben', reviewer = 'AB', date = '2026-11-02', contentHash = reviewHash(cand(id))) => ({ id, decision, reviewer, date, note: '', contentHash });

  it('ships pattern-candidates.json and research/patterns-accepted.json and records the hash', () => {
    const t = setup([...GOOD, candArt([cand('MN-a'), cand('MN-b')])]);
    writeFileSync(join(t.research, 'patterns-accepted.json'), accepted([entry('MN-a'), entry('MN-b', 'abgelehnt', '', '')]));
    const r = runScript(t);
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(join(t.data, 'derived')).sort()).toEqual(['ATTRIBUTION.txt', 'pattern-candidates.json', 'priors.json']);
    const h = JSON.parse(readFileSync(join(t.data, 'data-hash.json'), 'utf8'));
    expect(h.sha256['patterns-accepted.json']).toBe(sha(readFileSync(join(t.research, 'patterns-accepted.json'))));
    expect(readFileSync(join(t.data, 'patterns-accepted.json'), 'utf8')).toBe(readFileSync(join(t.research, 'patterns-accepted.json'), 'utf8'));
    // removed again when the office file disappears
    rmSync(join(t.research, 'patterns-accepted.json'));
    expect(runScript(t).status).toBe(0);
    expect(existsSync(join(t.data, 'patterns-accepted.json'))).toBe(false);
  });

  it.each([
    ['a candidate below P1 (n < 10)', [cand('MN-a', { n: 9 })], /unter P1/],
    ['a candidate below P1 (< 3 sites)', [cand('MN-a', { sites: 2 })], /unter P1/],
    ['plan coordinates in a candidate', [cand('MN-a', { stats: { x0: 1200 } })], /Plangeometrie oder Einzelplan-Ids/],
    ['a plan id in a candidate', [cand('MN-a', { evidence: [{ plan_id: 4711 }] })], /Plangeometrie oder Einzelplan-Ids/],
    ['WKT geometry in a candidate', [cand('MN-a', { slicing: 'POLYGON ((0 0, 1 0, 1 1, 0 0))' })], /WKT/],
    ['an unknown envelope field', [cand('MN-a', { note: 'x' })], /unbekannte Felder.*note/],
    ['internal evidence _units with apartment ids', [cand('MN-a', { _units: [[592, '9f520c6d73468e1ee7ab03a2cfe7642a']] })], /_units|unbekannte Felder/],
    ['slicing trees with rects', [cand('MN-a', { stats: { trees: [{ rect: [0, 0, 59, 62] }] } })], /trees|unbekannte Felder/],
    ['a 32-hex apartment id as a value', [cand('MN-a', { slicing: '9f520c6d73468e1ee7ab03a2cfe7642a' })], /Einzelplan-Id/],
    ['an integer rectangle outside the rules', [cand('MN-a', { stats: { widthM: [0, 0, 59, 62] } })], /Rechteck/],
    ['fewer than 10 distinct units', [cand('MN-a', { nDistinct: 7 })], /nDistinct = 7/],
    ['one site above 40 %', [cand('MN-a', { maxSiteShare: 0.6 })], /Site-Anteil/],
    ['a contract from 3 bound units of one site', [cand('MN-a', { binding: { contractFrom: 'exact', instanceId: 'i', template: '2Zi', boundN: 3, boundSites: 1 } })], /Vertrag nicht P1-belegt/],
  ] as const)('aborts on %s', (_name, cands, re) => {
    const t = setup([...GOOD, candArt(cands as unknown as Record<string, unknown>[])]);
    const r = runScript(t);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(re);
    expect(existsSync(t.data)).toBe(false);
  });

  it.each([
    ['approval without reviewer', [entry('MN-a', 'freigegeben', '', '2026-11-02')], {}, /ohne Prüfer\/in oder Datum/],
    ['approval without date', [entry('MN-a', 'freigegeben', 'AB', '')], {}, /ohne Prüfer\/in oder Datum/],
    ['an unknown candidate id', [entry('MN-zzz')], {}, /kein Kandidat/],
    ['an approval of a candidate that failed the app check', [entry('MN-bad')], {}, /App-Prüfung/],
    ['an invalid decision', [entry('MN-a', 'vielleicht')], {}, /decision vielleicht/],
    ['an extra field (e.g. coordinates)', [{ ...entry('MN-a'), x0: 1 }], {}, /genau die Felder/],
    ['a duplicate decision', [entry('MN-a'), entry('MN-a', 'abgelehnt')], {}, /doppelt/],
    ['a CC BY-SA licence', [], { licence: 'CC-BY-SA-4.0' }, /Lizenz CC-BY-SA-4\.0/],
    ['an MSD source', [], { source: 'MSD' }, /Quelle MSD/],
  ] as const)('aborts on patterns-accepted.json with %s', (_name, decisions, head, re) => {
    const t = setup([...GOOD, candArt([cand('MN-a'), cand('MN-bad', { appCheck: { ok: false } })])]);
    writeFileSync(join(t.research, 'patterns-accepted.json'), accepted(decisions as unknown as unknown[], head));
    const r = runScript(t);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/ABBRUCH/);
    expect(r.stderr).toMatch(re);
    expect(existsSync(t.data)).toBe(false);
  });

  it.each([
    ['a composite source with MSD', { path: 'x.json', licence: 'CC-BY-4.0', source: 'SDv3+MSD', shippable: true }, /Quelle SDv3\+MSD/],
    ['a lower-case msd source', { path: 'floor-priors.json', licence: 'CC-BY-4.0', source: 'msd', shippable: true, schema: 'bkgh-floor-priors/1' }, /Quelle msd/],
    ['an unknown source', { path: 'x.json', licence: 'CC-BY-4.0', source: 'Kaggle', shippable: true }, /Quelle Kaggle/],
    ['an empty source', { path: 'x.json', licence: 'CC-BY-4.0', source: '', shippable: true }, /Quelle/],
    ['an unknown schema', { path: 'x.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true, schema: 'bkgh-other/1' }, /unbekanntes Schema/],
    ['a candidates file with a new schema version', { path: 'pattern-candidates.json', licence: 'CC-BY-4.0', source: '3CSD+SDv3', shippable: true, schema: 'bkgh-pattern-candidates/2', body: JSON.stringify({ schema: 'bkgh-pattern-candidates/2', licence: 'CC-BY-4.0', source: '3CSD+SDv3', shippable: true, tdmIntermediate: false, candidates: [{ id: 'c', n: 2, sites: 1, coordinates: [[0, 0]], plan_id: 1234 }] }) }, /unbekanntes Schema/],
    ['a CSV file', { path: 'extra.csv', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true, schema: 'bkgh-attribution/1', body: 'plan_id,x,y\n1,2,3\n' }, /Endung \.csv/],
    ['a text file with plan ids', { path: 'ATTRIBUTION2.txt', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true, schema: 'bkgh-attribution/1', body: 'Belege: plan_id 4711\n' }, /Text enthält.*plan_id/],
    ['a text file with an apartment id', { path: 'ATTRIBUTION2.txt', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true, schema: 'bkgh-attribution/1', body: 'Beleg 9f520c6d73468e1ee7ab03a2cfe7642a\n' }, /Text enthält/],
    ['priors with an apartment id value', { path: 'x.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true, body: JSON.stringify({ ...header({ path: 'x.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true }), example: '9f520c6d73468e1ee7ab03a2cfe7642a' }) }, /Einzelplan-Id/],
    ['priors with coordinates', { path: 'x.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true, body: JSON.stringify({ ...header({ path: 'x.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true }), rooms: [{ rects: [[0, 0, 1, 1]] }] }) }, /Plangeometrie/],
  ] as const)('source/schema/content allowlist: aborts on %s', (_name, bad, re) => {
    const t = setup([...GOOD, bad as Art]);
    const r = runScript(t);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/ABBRUCH/);
    expect(r.stderr).toMatch(re);
    expect(existsSync(t.data)).toBe(false);
  });

  // Fixer 2 (Phase C): top-level injection – single-plan rectangles or bare ids outside candidates[]
  const candTop = (extra: Record<string, unknown>): Art => ({
    path: 'pattern-candidates.json', licence: 'CC-BY-4.0', source: '3CSD+SDv3', shippable: true, schema: 'bkgh-pattern-candidates/1',
    body: JSON.stringify({ ...JSON.parse(candBody([cand('MN-a')])), ...extra }),
  });
  const priorsWith = (extra: Record<string, unknown>): Art => ({
    path: 'x.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true,
    body: JSON.stringify({ ...header({ path: 'x.json', licence: 'CC-BY-4.0', source: 'SDv3', shippable: true }), ...extra }),
  });
  it.each([
    ['a top-level layouts key with rectangles and plan/site ids', candTop({ layouts: [{ lab: ['WOHNEN'], r: [[0, 0, 18, 28], [0, 28, 18, 52]], site: 1608, plan: 7995 }] }), /unbekannte Felder auf oberster Ebene.*layouts|Plangeometrie/],
    ['an unknown top-level key without geometry', candTop({ extra_de: 'x' }), /unbekannte Felder auf oberster Ebene.*extra_de/],
    ['a rectangle inside an allowed top-level block', candTop({ counts: { sample: [[0, 0, 18, 28]] } }), /Rechteck/],
    ['a bare plan key inside an allowed top-level block', candTop({ review: { plan: 7995 } }), /Plangeometrie oder Einzelplan-Ids/],
    ['priors with an integer rectangle', priorsWith({ cells: { a: [0, 28, 18, 52] } }), /Rechteck/],
    ['priors with a bare site key', priorsWith({ cells: { site: 1608 } }), /Plangeometrie oder Einzelplan-Ids/],
    ['priors with a bare apartment key', priorsWith({ example: { apartment: 'x', unit: 3 } }), /Plangeometrie oder Einzelplan-Ids/],
  ] as const)('content gate (Fixer 2): aborts on %s', (_name, bad, re) => {
    const t = setup([...GOOD, bad as Art]);
    const r = runScript(t);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/ABBRUCH/);
    expect(r.stderr).toMatch(re);
    expect(existsSync(t.data)).toBe(false);
  });

  it('accepts composite allowlisted sources in any case (3csd+SDv3)', () => {
    const t = setup([...GOOD, { path: 'floor-priors.json', licence: 'CC-BY-4.0', source: '3csd+SDv3', shippable: true, schema: 'bkgh-floor-priors/1' }]);
    const r = runScript(t);
    expect(r.status, r.stderr).toBe(0);
  });

  it('an approval is bound to the reviewed content (contentHash): changed candidate ⇒ abort, rejection ⇒ warning', () => {
    const t = setup([...GOOD, candArt([cand('MN-a'), cand('MN-b')])]);
    writeFileSync(join(t.research, 'patterns-accepted.json'), accepted([entry('MN-a', 'freigegeben', 'AB', '2026-11-02', '0'.repeat(16))]));
    const r = runScript(t);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/Inhalt des Kandidaten hat sich seit der Freigabe geändert/);
    writeFileSync(join(t.research, 'patterns-accepted.json'), accepted([entry('MN-a'), entry('MN-b', 'abgelehnt', 'AB', '2026-11-02', '1'.repeat(16))]));
    const r2 = runScript(t);
    expect(r2.status, r2.stderr).toBe(0);
    expect(r2.stdout).toMatch(/WARNUNG: patterns-accepted\.json: MN-b \(abgelehnt\) bezieht sich auf einen anderen Inhalt/);
  });

  it('warns (no abort) when the artefacts were built from another rules.json', () => {
    const t = setup(GOOD, 'f'.repeat(64));
    const r = runScript(t);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/WARNUNG: Ableitungen wurden mit einem anderen Stand von rules\.json/);
    expect(JSON.parse(readFileSync(join(t.data, 'data-hash.json'), 'utf8')).derivedInputsStale).toEqual(['rules.json']);
  });
});
