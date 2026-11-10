#!/usr/bin/env node
// Smoke-Test des Server-Pools (worker_threads) gegen die Golden-Hashes: gleiche Top-3 bei 1…n Rechenprozessen,
// Laufzeit (Wandzeit) und Zahl der Zwischenergebnisse.
// Aufruf: npm run build && node scripts/smoke-pool.mjs [Fall …]   (Standard: G1 SN, G5 BY; Worker 1, 2, 3)
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { createServerGenerator, serverWorkerCount } = await import(resolve(root, 'dist/index.js'));
const inputs = JSON.parse(readFileSync(resolve(root, 'test/smoke/golden-inputs.json'), 'utf8'));
const hashes = JSON.parse(readFileSync(resolve(root, 'test/golden/hashes.json'), 'utf8'));

const keys = process.argv.slice(2).length ? process.argv.slice(2) : ['G1-Z2-25x13|SN', 'G5-PH-22x22|BY'];
const counts = (process.env.POOL_SIZES ?? '1,2,3').split(',').map(Number);
console.log(`serverWorkerCount() = ${serverWorkerCount()}`);
let failed = 0;
for (const n of counts) {
  const gen = createServerGenerator({ workers: n, internal: true });
  for (const key of keys) {
    const t0 = performance.now();
    const h = gen.generate(inputs[key]);
    let partials = 0;
    let firstMs = null;
    h.onProgress((p) => {
      if (p.partial?.variants?.length) {
        partials++;
        firstMs ??= performance.now() - t0;
      }
    });
    const r = await h.result;
    const ms = performance.now() - t0;
    const top3 = r.variants.slice(0, 3).map((v) => v.resultHash);
    const ok = JSON.stringify(top3) === JSON.stringify(hashes[key]);
    if (!ok) failed++;
    console.log(`${ok ? 'OK  ' : 'FEHL'} ${n} Worker · ${key}: ${(ms / 1000).toFixed(1)} s, erste Varianten nach ${firstMs === null ? '–' : (firstMs / 1000).toFixed(1) + ' s'}, ${partials} Zwischenstände, ${r.variants.length} Varianten${ok ? '' : ` – Top-3 ${top3.join(' ')}`}`);
  }
  gen.dispose();
}
process.exit(failed ? 1 : 0);
