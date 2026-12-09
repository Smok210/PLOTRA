/**
 * Performance 09.12.2026: der Server rechnet mehrere Läufe gleichzeitig über eine gemeinsame Job-Schlange (orchestratorCore
 * `concurrent`). Auf dem Produktionspfad (echte Pipeline-Deps, echte Worker-API) müssen gleichzeitige Läufe genau dieselben Varianten
 * liefern wie einzeln gerechnet – EG/UG- und Geschossergebnisse dürfen sich durch die Parallelität nicht ändern.
 */
import * as Comlink from 'comlink';
import { afterEach, describe, expect, it } from 'vitest';
import type { GenInput, GenResult, WorkerInitData } from '@/model';
import { createGeneratorWith, type Generator } from '@/worker/orchestratorCore';
import { createWorkerApi } from '@/worker/api';
import { deps } from '@/worker/deps';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

function realPoolFactory(): () => Worker {
  return () => {
    const ch = new MessageChannel();
    Comlink.expose(createWorkerApi(), ch.port1 as unknown as Comlink.Endpoint);
    return ch.port2 as unknown as Worker;
  };
}

const gens: Generator[] = [];
afterEach(() => {
  for (const g of gens.splice(0)) g.dispose();
});

const sig = (r: GenResult) => ({ brake: r.stats.safetyBrakeHit, hashes: r.variants.map((v) => v.resultHash), rejections: r.rejections.map((x) => `${x.ruleId}|${x.key}`).sort() });

describe('gleichzeitige Läufe (Produktionspfad)', () => {
  it('liefern dieselben Varianten wie einzeln', async () => {
    // ohne Zeitbremse (im Testaufbau teilen sich alle „Worker“ einen Thread – die Zeitgrenze machte schon den Einzellauf zeitabhängig)
    const free = (g: GenInput): GenInput => ({ ...g, effort: 'fast', budgetOverride: { safetyMs: 3_600_000 } });
    const inputs: GenInput[] = [free(makeGenInput('G1-Z2-25x13', 'SN')), free(makeGenInput('G3-LG-40x11', 'BY')), free(makeGenInput('G5-PH-22x22', 'SN'))];
    const solo: ReturnType<typeof sig>[] = [];
    for (const inp of inputs) {
      const g = createGeneratorWith({ init: INIT, workers: 3, workerFactory: realPoolFactory() }, async () => deps);
      gens.push(g);
      solo.push(sig(await g.generate(inp).result));
    }
    const g = createGeneratorWith({ init: INIT, workers: 3, concurrent: true, workerFactory: realPoolFactory() }, async () => deps);
    gens.push(g);
    const together = await Promise.all(inputs.map((inp) => g.generate(inp).result));
    const t = together.map(sig);
    expect(t).toEqual(solo);
    expect(solo.some((s) => s.hashes.length > 0)).toBe(true);
    expect(solo.every((s) => !s.brake)).toBe(true);
  }, 1_800_000);
});
