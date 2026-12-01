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

  it('bricht ab: wartende Aufrufe fallen aus der Schlange, laufende beenden ihren Prozess (22.11.2026)', async () => {
    await pool.run('generateOnParcel', [{ ms: 10 }]);
    const a = new AbortController();
    const b = new AbortController();
    const t0 = Date.now();
    const running = pool.run('generateOnParcel', [{ ms: 1200, tag: 'lang' }], a.signal);
    const other = pool.run('generateOnParcel', [{ ms: 1200, tag: 'lang2' }]);
    const queued = pool.run('generateOnParcel', [{ ms: 50, tag: 'wartet' }], b.signal);
    expect(pool.load()).toEqual({ running: 2, queued: 1 });
    b.abort();
    await expect(queued).rejects.toMatchObject({ code: 'POOL_ABORTED' });
    expect(pool.load().queued).toBe(0);
    a.abort();
    await expect(running).rejects.toMatchObject({ code: 'POOL_ABORTED' });
    expect(Date.now() - t0).toBeLessThan(600);
    // der andere läuft weiter, der ersetzte Prozess rechnet danach wieder
    await expect(other).resolves.toEqual({ tag: 'lang2', success: true });
    await expect(pool.run('generateOnParcel', [{ ms: 10, tag: 'danach' }])).resolves.toEqual({ tag: 'danach', success: true });
    // schon abgebrochen → sofort abgelehnt
    await expect(pool.run('generateOnParcel', [{ ms: 10 }], a.signal)).rejects.toMatchObject({ code: 'POOL_ABORTED' });
  }, 10_000);
});
