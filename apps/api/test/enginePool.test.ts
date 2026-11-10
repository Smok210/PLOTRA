/** Rechenpool der Engine: parallel, Fehler, Zeitgrenze mit Ersatzprozess. */
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { EnginePool } from '../src/enginePool.js';

const url = pathToFileURL(path.resolve(__dirname, 'fixtures/fake-engine.mjs')).href;
const pool = new EnginePool(url, 2, 1500);
afterAll(() => pool.close());

describe('EnginePool', () => {
  it('rechnet zwei Aufrufe parallel', async () => {
    await pool.run('generateOnParcel', [{ ms: 10 }]); // Aufwärmen (Modul laden)
    const t0 = Date.now();
    const r = await Promise.all([pool.run('generateOnParcel', [{ ms: 400, tag: 'a' }]), pool.run('generateOnParcel', [{ ms: 400, tag: 'b' }])]);
    expect(r).toEqual([{ tag: 'a', success: true }, { tag: 'b', success: true }]);
    expect(Date.now() - t0).toBeLessThan(750);
  });

  it('gibt Fehler der Engine als Ablehnung weiter', async () => {
    await expect(pool.run('regenerateBuilding', [{}])).rejects.toThrow('absichtlicher Fehler');
  });

  it('beendet hängende Aufrufe nach der Zeitgrenze und ersetzt den Prozess', async () => {
    await expect(pool.run('scenarioSetbackCheck', [])).rejects.toThrow(/Rechenprozess/);
    await expect(pool.run('generateOnParcel', [{ ms: 10, tag: 'danach' }])).resolves.toEqual({ tag: 'danach', success: true });
  }, 10_000);
});
