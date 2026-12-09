/**
 * Kennzahlen der Engine (computeStatistics) mit Merkspeicher (Performance 09.12.2026).
 *
 * computeStatistics ist eine reine Funktion der Objektliste. Mit Tiefgarage rechnet sie den Zonenplan des 1. UG (Sekunden bis Minuten),
 * deshalb läuft sie im Rechenpool (engine.ts / enginePool.ts) und wird je Objektliste nur einmal gerechnet: gleiche Liste → gleiches
 * Ergebnis aus dem Speicher; gleichzeitige Anfragen derselben Liste teilen sich eine Rechnung. Das Ergebnis ist genau das der Engine.
 */
import crypto from 'node:crypto';
import { loadEngine } from '../engine.js';

const MAX_ENTRIES = 300;
const memo = new Map<string, unknown[]>();
const inFlight = new Map<string, Promise<unknown[] | null>>();

/** Schlüssel der Objektliste (sha256 über das JSON) */
export function statisticsKey(objects: unknown[]): string {
  return crypto.createHash('sha256').update(JSON.stringify(objects)).digest('hex');
}

/** gemerkte Kennzahlen dieser Liste oder undefined (rechnet nicht) */
export function cachedStatistics(objects: unknown[], key = statisticsKey(objects)): unknown[] | undefined {
  const hit = memo.get(key);
  if (hit) {
    // zuletzt benutzt ans Ende (einfache LRU-Ordnung der Map)
    memo.delete(key);
    memo.set(key, hit);
  }
  return hit;
}

function remember(key: string, list: unknown[]) {
  memo.set(key, list);
  while (memo.size > MAX_ENTRIES) memo.delete(memo.keys().next().value as string);
}

/** Kennzahlen der Engine (gemerkt, im Rechenpool); null, wenn die Engine fehlt oder die Rechnung scheitert */
export async function computeStatisticsCached(objects: unknown[], key = statisticsKey(objects)): Promise<unknown[] | null> {
  const hit = cachedStatistics(objects, key);
  if (hit) return hit;
  const running = inFlight.get(key);
  if (running) return running;
  const p = (async () => {
    const engine = await loadEngine();
    if (!engine?.computeStatistics) return null;
    try {
      const list = await engine.computeStatistics(objects);
      if (!Array.isArray(list)) return null;
      remember(key, list);
      return list;
    } catch (err) {
      console.warn('[api] computeStatistics failed', err instanceof Error ? err.message : err);
      return null;
    }
  })().finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

/** nur für Tests */
export function clearStatisticsCache() {
  memo.clear();
  inFlight.clear();
}
