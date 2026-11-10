#!/usr/bin/env node
// Smoke-Test des gebauten Pakets in reinem Node (ohne Vite/Vitest): rechnet Golden-Fälle mit dist/index.js und
// vergleicht die Ergebnis-Hashes der Top-3-Varianten mit test/golden/hashes.json.
// Aufruf: npm run build && npm run smoke [-- G1-Z2-25x13|SN …]   (ohne Argumente: G1 SN und BY)
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { generate, initData } = await import(resolve(root, 'dist/index.js'));
const inputs = JSON.parse(readFileSync(resolve(root, 'test/smoke/golden-inputs.json'), 'utf8'));
const hashes = JSON.parse(readFileSync(resolve(root, 'test/golden/hashes.json'), 'utf8'));

const keys = process.argv.slice(2).length ? process.argv.slice(2) : ['G1-Z2-25x13|SN', 'G1-Z2-25x13|BY'];
initData();
let failed = 0;
for (const key of keys) {
  const input = inputs[key];
  if (!input) {
    console.error(`${key}: keine Eingabe`);
    failed++;
    continue;
  }
  const t0 = performance.now();
  const r = generate(input, { internal: true });
  const ms = performance.now() - t0;
  const top3 = r.variants.slice(0, 3).map((v) => v.resultHash);
  const ok = JSON.stringify(top3) === JSON.stringify(hashes[key]);
  const pub = generate(input).variants.slice(0, 3).map((v) => v.resultHash);
  const same = JSON.stringify(pub) === JSON.stringify(top3);
  console.log(`${ok ? 'OK  ' : 'FEHL'} ${key}: ${r.variants.length} Varianten, ${(ms / 1000).toFixed(1)} s, Top-3 ${top3.join(' ')}${ok ? '' : ` (erwartet ${hashes[key]?.join(' ')})`}; öffentlich ${same ? 'gleich' : 'abweichend'}`);
  if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
