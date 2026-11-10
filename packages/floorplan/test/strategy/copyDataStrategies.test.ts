/**
 * RFC 015: scripts/copy-data.mjs Schritt 9 – Strategiekatalog als strikte Projektion für den internen Testgenerator
 * (ohne Studienbezug, Kritik Recht R5) und Inhalts-Gate. Läuft das echte Skript gegen synthetische research/-Bäume.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../scripts/copy-data.mjs', import.meta.url));
const SYNC = fileURLToPath(new URL('../../scripts/check-data-sync.mjs', import.meta.url));
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function catalogue(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: 'bkgh-design-strategies/1', version: 2, licence: 'CC-BY-4.0', source: 'SDv3+3CSD', shippable: false, prelim: true,
    attribution_de: 'Swiss Dwellings v3.0.0, Archilyse AG, CC BY 4.0', method_de: 'intern', features: [{ key: 'depth_m', de: 'Tiefe' }], regelklassen: [],
    strategien: [{
      id: 'ES-TD01', familie: 'TD', name_de: 'Test', kurz_de: 'k', modus: 'standard', prior: 0.6, bedingung_de: 'b', bedingung: { all: [{ f: 'depth_m', op: 'ge', v: 11 }] },
      zug_de: 'z', nutzen_de: 'n', abwaegung: [], kombinierbar: [], status: 'ungeprueft', kritik: [{ k: 'K-15', umsetzung_de: 'x' }],
      evidenz: { nWhg: 100, nSites: 20, basis_de: 'b', qualitaet_de: '0,71–0,96', studiertEinheiten: 19, studien: '1, 7' },
      operator: { art: 'topologie', ops: ['bandSplit'], skizze: 's', bausteine: 'T-Karte', benoetigt: [] },
    }],
    vermeiden: [],
    ...extra,
  };
}

function setup(cat: Record<string, unknown> | null): { research: string; data: string } {
  const root = mkdtempSync(join(tmpdir(), 'bkgh-copydata-strat-'));
  dirs.push(root);
  const research = join(root, 'research');
  mkdirSync(join(research, 'derived'), { recursive: true });
  writeFileSync(join(research, 'rules.json'), '{"meta":{}}\n');
  writeFileSync(join(research, 'state-profiles.json'), '{"common":{}}\n');
  if (cat) writeFileSync(join(research, 'derived', 'entwurfsstrategien.json'), JSON.stringify(cat));
  return { research, data: join(root, 'data') };
}
const run = (t: { research: string; data: string }, script = SCRIPT) => spawnSync(process.execPath, [script, '--research-dir', t.research, '--data-dir', t.data], { encoding: 'utf8' });

describe('copy-data Schritt 9: Strategiekatalog (RFC 015)', () => {
  it('schreibt die strikte Projektion ohne Studienbezug und vermerkt die Quelle in data-hash.json', () => {
    const t = setup(catalogue());
    const r = run(t);
    expect(r.status, r.stderr).toBe(0);
    const out = readFileSync(join(t.data, 'derived', 'entwurfsstrategien.json'), 'utf8');
    for (const k of ['studien', 'studiertEinheiten', 'qualitaet_de', 'kritik', 'bausteine', 'method_de', 'prelim']) expect(out).not.toContain(`"${k}"`);
    const p = JSON.parse(out);
    expect(p).toMatchObject({ schema: 'bkgh-design-strategies/1', internalTest: true, shippable: false });
    expect(p.strategien[0].evidenz).toEqual({ nWhg: 100, nSites: 20, basis_de: 'b' });
    const h = JSON.parse(readFileSync(join(t.data, 'data-hash.json'), 'utf8'));
    expect(h.derived['entwurfsstrategien.json']).toMatchObject({ sha256: sha(out), sourceSha256: sha(readFileSync(join(t.research, 'derived', 'entwurfsstrategien.json'))), internalTest: true });
    expect(run(t, SYNC).status).toBe(0);
  });

  it('ohne Katalog: nichts geschrieben, eine alte Projektion wird entfernt', () => {
    const t = setup(catalogue());
    expect(run(t).status).toBe(0);
    rmSync(join(t.research, 'derived', 'entwurfsstrategien.json'));
    expect(run(t).status).toBe(0);
    expect(existsSync(join(t.data, 'derived', 'entwurfsstrategien.json'))).toBe(false);
  });

  it('Gate: Einzelplan-Id, WKT, falsche Lizenz oder Version brechen ab', () => {
    const withId = catalogue();
    (withId['strategien'] as Record<string, unknown>[])[0]!['zug_de'] = 'wie 0123456789abcdef0123456789abcdef';
    for (const bad of [withId, catalogue({ licence: 'CC-BY-SA-4.0' }), catalogue({ version: 1 }), catalogue({ source: 'MSD' }), catalogue({ guardrails_de: 'POLYGON ((0 0, 1 0, 1 1))' })]) {
      const r = run(setup(bad));
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/ABBRUCH/);
    }
  });
});
