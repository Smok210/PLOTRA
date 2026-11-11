// Zeichnet die beste Variante des U-Blocks als SVG (DIAG=1, OUT=Datei).
import { writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';
import { blockToGenInput, generate } from '@/host';
import { buildDrawModel, toSvgString } from '@/export';

describe.runIf(process.env.DIAG)('diag U-Block SVG', () => {
  it('draws the best variant', () => {
    const ortho = [{ x: 54, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 27.2 }, { x: 54.2, y: 27.2 }];
    const a = blockToGenInput({ centerline: ortho, width: 13, numberOfFloors: 5, firstFloorHeight: 3.5, floorHeight: 3.0 }, { state: 'SN', effort: 'fast', mix: { '2Zi': 0.5, '3Zi': 0.5 }, safetyMs: 600_000 });
    if (!a.ok) throw new Error(a.reason_de);
    const r = generate(a.input);
    const v = r.variants.filter((x) => !x.flags.exploration)[0];
    if (!v) throw new Error('keine Variante');
    writeFileSync(process.env.OUT ?? 'ublock.svg', toSvgString(buildDrawModel(v, { frame: 'local', includeFurniture: true, includeGraphs: false, includeAxisGrid: false, labels: true })));
  }, 900_000);
});
