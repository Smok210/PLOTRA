// Diagnose: Winkel-Blöcke über den Adapter (G4-Geometrie und Varianten). Aufruf: DIAG=1 npx vitest run test/smoke/diag-winkel.test.ts
import { it } from 'vitest';
import { blockToGenInput, generate } from '@/host';
const ONLY = process.env.DIAG_ONLY;
const cases: [string, { x: number; y: number }[], number][] = [
  ['G4 über Adapter', [{ x: 30, y: 6.25 }, { x: 6.25, y: 6.25 }, { x: 6.25, y: 32.5 }], 12.5],
  ['22+22×12 (Test)', [{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 22, y: 22 }], 12],
  ['22+22×12,5', [{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 22, y: 22 }], 12.5],
  ['24+24×12,5', [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24, y: 24 }], 12.5],
  ['schräg 80° 22+24×12,5', [{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 26.17, y: 23.64 }], 12.5],
  ['schräg 105° 22+24×12,5', [{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 15.79, y: 23.18 }], 12.5],
  ['schräg 60° 22+24×12,5', [{ x: 0, y: 0 }, { x: 22, y: 0 }, { x: 34.00, y: 20.78 }], 12.5],
];
it.skipIf(!process.env.DIAG)('Winkel-Diagnose', () => {
for (const [name, cl, w] of cases.filter(([n]) => !ONLY || n.includes(ONLY))) {
  const a = blockToGenInput({ centerline: cl, width: w, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 }, { state: 'SN', mix: { '1-bed': 0.3, '2-bed': 0.4, '3-bed': 0.3 }, effort: 'fast' });
  if (!a.ok) { console.log(name, a.reason_de); continue; }
  if (a.approximated) console.log(`${name}: schräg, angenähert`);
  const t = Date.now();
  const r = generate(a.input);
  const rej = [...r.rejections].sort((a, b) => b.count - a.count).slice(0, 5).map((x) => `${x.stage} ${x.ruleId} ×${x.count}: ${x.message_de.slice(0, 110)}`);
  const res = r.variants[0]?.floor.residual?.areaM2;
  console.log(`${name}: ${r.variants.length} Var.${res ? `, Restfläche ${res.toFixed(1)} m²` : ''} in ${((Date.now() - t) / 1000).toFixed(1)} s, precheck ${r.precheck.ok}, outline ${JSON.stringify(a.input.outline.outer)}\n  ${rej.join('\n  ')}`);
}
}, 900_000);
