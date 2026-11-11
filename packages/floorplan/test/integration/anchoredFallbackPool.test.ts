/**
 * Konzept Schritt 1 (Rückfall) auf dem PRODUKTIONSPFAD: die App (apps/api) erzeugt Grundrisse über
 * createServerGenerator → createNodeGenerator → den Worker-Orchestrator (worker/orchestratorCore), NICHT über
 * generateSync. Dieser Test fährt genau diesen Orchestrator-Pfad – mit echten Pipeline-Deps und echter Worker-API in
 * einem In-Thread-Pool (MessageChannel/Comlink, wie worker.test.ts) – und stellt sicher, dass eine unausplanbare
 * verankerte Teilung NICHT 0 Varianten liefert, sondern transparent auf die freie Suche zurückfällt (markiert
 * 'ANCHOR-FALLBACK'). Ohne den Orchestrator-Rückfall käme hier die Staging-Regression (0 Varianten) zurück.
 */
import * as Comlink from 'comlink';
import { afterEach, describe, expect, it } from 'vitest';
import type { AnchoredDivision, GenInput, Rect, WorkerInitData } from '@/model';
import { AXIS_GRID_MM } from '@/model';
import { createGeneratorWith, type Generator } from '@/worker/orchestratorCore';
import { createWorkerApi } from '@/worker/api';
import { deps } from '@/worker/deps';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const poly = (pts: [number, number][]) => ({ outer: pts.map(([x, y]) => ({ x, y })), holes: [] });
const rectPoly = (r: Rect) => poly([[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]]);

/** real worker API behind a same-thread MessageChannel (stands in for a Node worker_thread). */
function realPoolFactory(): () => Worker {
  return () => {
    const ch = new MessageChannel();
    Comlink.expose(createWorkerApi(), ch.port1 as unknown as Comlink.Endpoint);
    return ch.port2 as unknown as Worker;
  };
}

/** G1 bar with two fixed cores – a realistic anchored input (the division below cannot be laid onto it). */
function barWithCores(): GenInput {
  const g = makeGenInput('G1-Z2-25x13', 'SN');
  return {
    ...g,
    typologies: ['Zweispaenner'],
    fixedCores: [5000, 17250].map((x0, i) => ({ id: `k${i}`, kind: 'stair' as const, polygon: rectPoly({ x0, y0: 8000, x1: x0 + 2750, y1: 13000 }) })),
    mix: [{ unitType: '2Zi', share: 0.5 }, { unitType: '3Zi', share: 0.5 }],
  };
}

const gens: Generator[] = [];
afterEach(() => {
  for (const g of gens.splice(0)) g.dispose();
});

describe('Konzept Schritt 1 – Rückfall auf dem Worker-Orchestrator-Pfad (Produktion)', () => {
  it('unausplanbare Teilung über den Pool: ≥1 Variante (freie Suche), markiert ANCHOR-FALLBACK', async () => {
    const g = createGeneratorWith({ init: INIT, workers: 2, workerFactory: realPoolFactory() }, async () => deps);
    gens.push(g);

    const offArm: AnchoredDivision = { tolMm: AXIS_GRID_MM, fields: [{ rect: rectPoly({ x0: 400000, y0: 400000, x1: 410000, y1: 411000 }), unitType: '2Zi' }] };
    const r = await g.generate({ ...barWithCores(), anchoredDivision: offArm }).result;

    // the non-negotiable, now on the production path: never 0 solely because an anchored division was set
    expect(r.variants.length).toBeGreaterThan(0);
    // marked so the caller knows anchoring did not take
    expect(r.rejections.find((x) => x.ruleId === 'ANCHOR-FALLBACK')).toBeDefined();
    r.variants.forEach((v) => expect(v.trace.some((t) => t.code === 'ANCHOR_FALLBACK')).toBe(true));

    // sanity: the same bar without a division also yields variants over the pool (non-regression)
    const free = await g.generate(barWithCores()).result;
    expect(free.variants.length).toBeGreaterThan(0);
    expect(r.variants.length).toBe(free.variants.length);
  }, 180000);
});
