/**
 * Server-Einstieg der Grundrissalternativen einer Wohnung: ein eigener Rechenprozess (dist/alternatives.js), Aufträge nacheinander.
 * Der Prozess entsteht beim ersten Aufruf und bleibt (warmes Memo der Ableitungen); `dispose` beendet ihn.
 */
import { Worker as NodeWorker } from 'node:worker_threads';
import type { GenInput } from '@/model';
import type { BlockFrame } from './adapter';
import type { SkewBend } from './skew';
import type { UnitAlternativesResult, UnitSwap } from './unitAlternatives';

export interface UnitAlternativesRunner {
  run(input: GenInput, o: { variantKey: string; unitIndex: number; swaps?: readonly UnitSwap[]; max?: number; frame?: BlockFrame; skew?: readonly SkewBend[] }): Promise<UnitAlternativesResult>;
  dispose(): void;
}

export function createUnitAlternativesRunner(o: { deriveStorePath?: string; version?: string; workerUrl?: URL | string; maxOldGenerationSizeMb?: number } = {}): UnitAlternativesRunner {
  let w: NodeWorker | null = null;
  let seq = 0;
  const open = new Map<number, { resolve: (r: UnitAlternativesResult) => void; reject: (e: Error) => void }>();
  const failAll = (e: Error) => {
    for (const p of open.values()) p.reject(e);
    open.clear();
    w = null;
  };
  const worker = (): NodeWorker => {
    if (w) return w;
    const nw = new NodeWorker(o.workerUrl ?? new URL('./alternatives.js', import.meta.url), {
      name: 'plotra-floorplan-alternatives',
      resourceLimits: { maxOldGenerationSizeMb: o.maxOldGenerationSizeMb ?? 2048 },
      ...(o.deriveStorePath && o.version ? { workerData: { deriveStore: { path: o.deriveStorePath, version: o.version } } } : {}),
    });
    nw.on('message', (m: { id: number; result?: UnitAlternativesResult; error?: string }) => {
      const p = open.get(m.id);
      if (!p) return;
      open.delete(m.id);
      if (!open.size) nw.unref(); // ohne offenen Auftrag hält der Prozess den Server nicht am Leben
      if (m.error !== undefined || !m.result) p.reject(new Error(m.error ?? 'Keine Antwort des Rechenprozesses'));
      else p.resolve(m.result);
    });
    nw.on('error', (e) => failAll(e instanceof Error ? e : new Error(String(e))));
    nw.on('exit', (code) => {
      if (w === nw) failAll(new Error(`Rechenprozess beendet (Code ${code})`));
    });
    nw.unref();
    w = nw;
    return nw;
  };
  return {
    run(input, ro) {
      const id = ++seq;
      return new Promise((resolve, reject) => {
        open.set(id, { resolve, reject });
        const nw = worker();
        nw.ref();
        nw.postMessage({ id, input, o: ro });
      });
    },
    dispose() {
      const cur = w;
      w = null;
      for (const p of open.values()) p.reject(new Error('Rechenprozess beendet'));
      open.clear();
      void cur?.terminate();
    },
  };
}
