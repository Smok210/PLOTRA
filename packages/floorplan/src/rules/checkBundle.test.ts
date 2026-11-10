/**
 * FTO F7 (design/architektur-generator.md §8.3): „keine Plan-ID/Koordinate im Bundle“ – scripts/check-bundle.mjs runs
 * after `vite build` (npm run build). Phase C Fixer 2. Runs the real script against synthetic dist/ trees and a
 * synthetic internal evidence directory in a temp dir (no third-party data).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../scripts/check-bundle.mjs', import.meta.url));
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(js: string, internal?: { units?: string[] }): { dist: string; internal: string } {
  const root = mkdtempSync(join(tmpdir(), 'bkgh-bundle-'));
  dirs.push(root);
  const dist = join(root, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<!doctype html><script src="assets/app.js"></script>');
  writeFileSync(join(dist, 'assets', 'app.js'), js);
  writeFileSync(join(dist, 'assets', 'app.js.map'), JSON.stringify({ version: 3, sources: ['a.ts'], sourcesContent: [js], mappings: '' }));
  const int = join(root, 'internal');
  mkdirSync(int, { recursive: true });
  if (internal?.units) {
    writeFileSync(join(int, 'units-mined.jsonl'), internal.units.map((u, i) => JSON.stringify({ unit: [1000 + i, u], pieces: [['r900001', 'WOHNEN']] })).join('\n') + '\n');
    writeFileSync(join(int, 'cluster-members.json'), JSON.stringify({ clusters: [] }));
  }
  return { dist, internal: int };
}
const run = (t: { dist: string; internal: string }) => spawnSync(process.execPath, [SCRIPT, '--dist', t.dist, '--internal', t.internal], { encoding: 'utf8' });

const CLEAN = 'const a={population_de:"Vertreter = kleinste floor_id je Plan"};export const b=[1,2,3,4];';

describe('check-bundle (FTO F7)', () => {
  it('a clean bundle passes; prose naming id columns is no id', () => {
    const r = run(setup(CLEAN, { units: ['9f520c6d73468e1ee7ab03a2cfe7642a'] }));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/ohne Plan-Ids/);
    expect(r.stdout).toMatch(/interne Beleg-Ids per Hash geprüft/);
  });

  it.each([
    ['a 32-hex apartment id', 'const x="9f520c6d73468e1ee7ab03a2cfe7642a";', /32-stellige Hex-Id/],
    ['WKT geometry', 'const g="POLYGON ((0 0, 1 0, 1 1, 0 0))";', /WKT/],
    ['a plan_id with a value', 'const e={"plan_id":7995};', /Id-Feld mit Wert/],
    ['a bare site key with a value (minified)', 'const e={site:1608,lab:"WOHNEN"};', /Id-Feld mit Wert/],
    ['an area/node id of the internal evidence (hash comparison)', 'const n="r900001";', /internen Mining-Belegen/],
  ])('aborts on %s', (_n, js, re) => {
    const r = run(setup(`${CLEAN}${js}`, { units: ['0123456789abcdef0123456789abcdef'] }));
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/ABBRUCH/);
    expect(r.stderr).toMatch(re);
    expect(r.stderr).not.toMatch(/r900001/); // internal ids are never printed
  });

  it('without internal evidence only the hash comparison is skipped', () => {
    const r = run(setup(CLEAN));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/Hash-Vergleich entfällt/);
  });

  it('a missing build aborts', () => {
    const root = mkdtempSync(join(tmpdir(), 'bkgh-bundle-'));
    dirs.push(root);
    const r = spawnSync(process.execPath, [SCRIPT, '--dist', join(root, 'nope'), '--internal', root], { encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/kein Build/);
  });
});
