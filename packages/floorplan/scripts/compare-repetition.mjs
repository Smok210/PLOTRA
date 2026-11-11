#!/usr/bin/env node
// Wiederholung gleicher Wohnungen (Nutzer 11.11.2026): je Golden-Fall die beste Variante – Gruppen gleicher Wohnungen
// (Typ, Abmessungen) und wie viele davon dieselbe Raumaufteilung haben; dazu Bewertung S und Laufzeit.
//   node scripts/compare-repetition.mjs [Fall …]   (ein Thread, dist/)
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { generate } = await import(resolve(root, process.env.DIST ?? 'dist', 'index.js'));
const inputs = JSON.parse(readFileSync(resolve(root, 'test/smoke/golden-inputs.json'), 'utf8'));
// zusätzlich längere Riegel (mehrere gleiche Wohnungen je Geschoss), abgeleitet von G1
const g1 = inputs['G1-Z2-25x13|SN'];
for (const [L, D, mix] of [[40000, 12500, [['2Zi', 0.5], ['3Zi', 0.5]]], [50000, 13000, [['3Zi', 0.5], ['4Zi', 0.5]]], [36000, 12000, [['2Zi', 0.6], ['3Zi', 0.4]]]]) {
  inputs[`R${L / 1000}x${D / 1000}|SN`] = { ...g1, outline: { outer: [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: D }, { x: 0, y: D }] }, mix: mix.map(([unitType, share]) => ({ unitType, share })) };
}
const keys = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(inputs);

const bbox = (pts) => {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)].map((v) => Math.round(v / 100)).sort((a, b) => a - b);
};
function repetition(v) {
  const groups = new Map();
  for (const u of v.floor.units) {
    // je Wohnungstyp: wie viele Wohnungen teilen Abmessungen und Raumaufteilung mit der häufigsten Ausprägung
    const key = u.unitType;
    const layout = `${bbox(u.polygon.outer).join('x')}|` + u.rooms.map((r) => `${r.type}:${Math.round(r.areaNet / 1e5)}`).sort().join(',');
    const g = groups.get(key) ?? new Map();
    g.set(layout, (g.get(layout) ?? 0) + 1);
    groups.set(key, g);
  }
  let rep = 0, same = 0;
  for (const g of groups.values()) {
    const n = [...g.values()].reduce((a, b) => a + b, 0);
    if (n < 2) continue;
    rep += n - 1;
    same += Math.max(...g.values()) - 1;
  }
  return { rep, same };
}

console.log('Fall | Zeit | S beste | gleiche Wohnungen: gleich aufgeteilt / Wiederholungen');
for (const key of keys) {
  const t0 = performance.now();
  const r = generate({ ...inputs[key], budgetOverride: { safetyMs: 600_000 } });
  const ms = performance.now() - t0;
  const v = r.variants.filter((x) => !x.flags.exploration);
  const best = v[0];
  const rr = best ? repetition(best) : { rep: 0, same: 0 };
  console.log(`${key} | ${(ms / 1000).toFixed(1)} s | ${(best?.score.S ?? 0).toFixed(3)} | ${rr.same}/${rr.rep}`);
}
