#!/usr/bin/env node
// Referenzfall U-Block (Blockrand aus dem Projekt „Neustadt“, Skizze 11.11.2026): ganzes U als ein Fall durch den
// Generator – einmal mit dem echten Innenwinkel (84°), einmal rechtwinklig. Ausgabe: Varianten, Bewertung,
// Restfläche, Kerne/Spänner, häufigste Ablehnungen.   node scripts/case-ublock.mjs [schnell]
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fp = await import(resolve(root, process.env.DIST ?? 'dist', 'index.js'));
const effort = process.argv[2] === 'schnell' ? 'fast' : 'normal';

// Mittellinie (m): Schenkel 54,0 / 27,2 / 54,2 m, Innenwinkel 90° und 84° (aus dem Projekt)
const real = [{ x: 26.782, y: -12.416 }, { x: -4.694, y: 31.436 }, { x: -26.783, y: 15.582 }, { x: 0.139, y: -31.436 }];
// rechtwinklige Fassung gleicher Schenkellängen
const ortho = [{ x: 54, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 27.2 }, { x: 54.2, y: 27.2 }];

for (const [name, cl] of [['U rechtwinklig', ortho], ['U real (84°)', real]]) {
  const block = { centerline: cl, width: 13, numberOfFloors: 5, firstFloorHeight: 3.5, floorHeight: 3.0 };
  const a = fp.blockToGenInput(block, { state: 'SN', effort, safetyMs: 600_000, ...(process.env.MIX ? { mix: JSON.parse(process.env.MIX) } : {}) });
  if (!a.ok) {
    console.log(`${name}: nicht unterstützt – ${a.reason_de}`);
    continue;
  }
  const t0 = performance.now();
  const r = fp.generate(a.input);
  const ms = performance.now() - t0;
  const v = r.variants.filter((x) => !x.flags.exploration);
  const best = v[0];
  const rest = best?.floor.residual?.polygons?.length ? best.floor.residual.label_de : '–';
  console.log(`\n${name}: ${(ms / 1000).toFixed(1)} s, ${v.length} Varianten, S ${(best?.score.S ?? 0).toFixed(3)}, Restfläche ${rest}`);
  if (best) {
    console.log(`  Wohnungen ${best.floor.units.length} (${Object.entries(best.metrics.mixCounts).map(([k, n]) => `${n}×${k}`).join(', ')}), Kerne ${best.floor.cores.length}, Typologien ${JSON.stringify(best.floor.typologyByArm ?? best.skeleton?.typologyByArm ?? '')}`);
  }
  console.log(`  Vorprüfung: ${r.precheck.fatal.map((f) => f.message_de).join(' | ') || 'ok'}`);
  console.log(`  häufigste Ablehnungen: ${r.rejections.slice(0, 6).map((x) => `${x.code ?? x.key}×${x.count}`).join(', ')}`);
}
