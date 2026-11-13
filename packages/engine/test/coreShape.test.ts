import { describe, expect, it } from 'vitest';
import { sharedCoreDepth } from '../src/coreDepth.js';
import { rect, run } from './helpers.js';

/** Breite (entlang des Blocks) und Tiefe (quer) eines Kernrechtecks der Teilung, relativ zur Mittellinie des Blocks */
function coreSize(block: { centerline: { x: number; y: number }[]; teilung?: { cores: { rect: { x: number; y: number }[] }[] } }, i = 0): [number, number] {
  const [a, b] = block.centerline;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const us: number[] = [], vs: number[] = [];
  for (const p of block.teilung!.cores[i].rect) { us.push((p.x - a.x) * ux + (p.y - a.y) * uy); vs.push(-(p.x - a.x) * uy + (p.y - a.y) * ux); }
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return [r(Math.max(...us) - Math.min(...us)), r(Math.max(...vs) - Math.min(...vs))];
}

describe('Kernform je Abschnitt (Büro-Vorgabe 12.11.2026)', () => {
  const blocksOf = (floors: number) => run(rect(80, 30), { typology: 'single-row', averageNumberOfFloorsMin: floors, averageNumberOfFloorsMax: floors } as never).buildings.flatMap((b) => (b.detailing as { blocks: any[] }).blocks.filter((x) => x.teilung && x.centerline.length === 2));
  it('Zweispänner-Abschnitte tragen den Längskern (3,125 m), alle anderen den Querkern (5,125 m)', () => {
    const blocks = blocksOf(5);
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) {
      const [w] = coreSize(b);
      const perCore = b.teilung.fields.length / b.teilung.cores.length;
      if (b.teilung.cores.length === 1) expect(w, `${b.teilung.fields.length} Felder`).toBeCloseTo(perCore === 2 ? 3.125 : 5.125, 2);
    }
  });
  it('Kerntiefe: barrierefreier Aufzug bis 13 m, darüber Krankentrage', () => {
    for (const b of blocksOf(5)) {
      if (b.teilung.cores.length !== 1) continue;
      const stretcher = b.firstFloorHeight + (b.numberOfFloors - 2) * b.floorHeight > 13;
      const two = b.teilung.fields.length === 2;
      // Kerntiefe aus Geschosshöhe und Aufzugsart wie im Generator (coreDepth.ts, Paritätstest im floorplan-Paket)
      expect(coreSize(b)[1]).toBeCloseTo(sharedCoreDepth(two ? 'laengs' : 'quer', b.floorHeight, stretcher), 2);
    }
  });
});
