#!/usr/bin/env node
// Vergleicht Aufwandsstufen (effort) über Golden-Fälle: Laufzeit, Variantenzahl, beste Bewertung, Fallback-Anteil,
// harte Befunde der besten Variante. Aufruf: node scripts/compare-effort.mjs [Fall …]   (ein Thread, dist/)
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { generate } = await import(resolve(root, 'dist/index.js'));
const inputs = JSON.parse(readFileSync(resolve(root, 'test/smoke/golden-inputs.json'), 'utf8'));
const keys = process.argv.slice(2).length ? process.argv.slice(2) : ['G1-Z2-25x13|SN', 'G4-L-30x32.5|SN', 'G5-PH-22x22|BY'];
const efforts = (process.env.EFFORTS ?? 'fast,normal').split(',');

console.log('Fall | Aufwand | Zeit | Varianten | S beste | S Mittel Top-3 | Fallback-WE | harte Befunde (beste)');
for (const key of keys) {
  for (const effort of efforts) {
    const input = { ...inputs[key], effort, budgetOverride: { safetyMs: 600_000 } };
    const t0 = performance.now();
    const r = generate(input);
    const ms = performance.now() - t0;
    const v = r.variants.filter((x) => !x.flags.exploration);
    const top = v.slice(0, 3);
    const mean = top.length ? top.reduce((s, x) => s + x.score.S, 0) / top.length : 0;
    const fb = v[0] ? `${v[0].flags.fallbackUnits}/${v[0].floor.units.length}` : '–';
    console.log(`${key} | ${effort} | ${(ms / 1000).toFixed(1)} s | ${v.length} | ${(v[0]?.score.S ?? 0).toFixed(3)} | ${mean.toFixed(3)} | ${fb} | ${v[0]?.report.hard.length ?? '–'}`);
  }
}
