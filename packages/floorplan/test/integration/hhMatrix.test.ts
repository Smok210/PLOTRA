/** Dok. 78 G3: Prüfmatrix Hochhaus (nur mit HH_MATRIX=1) – je Fall: Varianten ohne harte Befunde, Wohnungen, Befunde je Regel. */
import { describe, it } from 'vitest';
import { appendFileSync } from 'node:fs';
// @ts-ignore
import { generateOnParcel } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, newCaches, resetDeriveMemo } from '@/host';
import { hhBuilding, renderHH } from './hochhausHelpers';

const OUT = process.env.HH_MATRIX_OUT ?? '/tmp/hh-matrix.txt';
const log = (s: string) => appendFileSync(OUT, `${s}\n`);
const RUN = process.env.HH_MATRIX === '1';

function summarize(name: string, r: any): void {
  const ok = r.variants.filter((v: any) => v.report.hard.length === 0);
  const v = ok[0] ?? r.variants[0];
  const hard = [...new Set(r.variants.flatMap((x: any) => x.report.hard.map((f: any) => f.ruleId)))].join(',');
  const units = v ? v.floor.units.map((u: any) => u.unitType).join(' ') : '';
  const hhFail = v ? [...v.report.hard, ...v.report.warnings].filter((f: any) => f.ruleId.startsWith('HH-')).map((f: any) => f.ruleId).join(',') : '';
  const rej = ok.length ? '' : r.rejections.filter((x: any) => /^(FIELD|ANCHOR|HH|A-0)/.test(x.ruleId)).slice(0, 3).map((x: any) => x.message_de.slice(0, 120)).join(' | ');
  log(`${name}\tkonform ${ok.length}/${r.variants.length}\tWE ${units}\thart ${hard}\tHH-Warn ${hhFail}\t${rej}`);
  if (ok[0]) renderHH(`matrix-${name}`, ok[0]);
}

describe.skipIf(!RUN)('Hochhaus-Matrix', () => {
  const MG = (process.env.HH_MG ?? '26x16x10,28x18x10,30x17x12,32x17x12,34x16x14,60x16x10,64x17x12').split(',').filter(Boolean);
  for (const c of MG) {
    it(`MG ${c}`, () => {
      const [len, depth, floors] = c.split('x').map(Number) as [number, number, number];
      let blocks: any[];
      try { blocks = hhBuilding(len, depth, floors); } catch (e) { log(`MG ${c}\tEngine-Fehler ${String(e).slice(0, 100)}`); return; }
      for (const [k, bl] of blocks.entries()) {
        if (bl.teilung?.access !== 'mittelgang') { log(`MG ${c} A${k + 1}\tkein Mittelgang (${bl.typologyId}, ${bl.teilung?.access})`); continue; }
        let best: any = null;
        let i = 0;
        for (let t = bl.teilung; t && i < 4; t = t.alt, i++) {
          const g: any = blockToGenInputs({ centerline: bl.centerline, width: depth, numberOfFloors: floors, firstFloorHeight: 3, floorHeight: 3, teilung: t, partyEnds: { start: k > 0, end: k < blocks.length - 1 } } as never, { state: 'SN' as any, effort: 'normal' });
          const r: any = generate(g.parts[0].input, { caches: newCaches() });
          best = r;
          if (r.variants.some((v: any) => v.report.hard.length === 0)) break;
        }
        summarize(`MG ${c} A${k + 1}`, best);
      }
    }, 1_800_000);
  }
  // Dok. 81 Phase C: gezeichnete Türme (ohne Mittelgang-Schalter), Länge × Tiefe × Geschosse
  const TW = (process.env.HH_TW ?? '22x22x10,26x26x12,30x20x12,28x24x14,32x22x12').split(',').filter(Boolean);
  for (const c of TW) {
    it(`Turm ${c}`, () => {
      const [len, depth, floors] = c.split('x').map(Number) as [number, number, number];
      const blocks = hhBuilding(len, depth, floors, false);
      for (const [k, bl] of blocks.entries()) {
        if (bl.teilung?.access !== 'flur') { log(`Turm ${c} A${k + 1}\tkein Punkthaus-Hochhaus (${bl.typologyId}, ${bl.teilung?.access})`); continue; }
        const g: any = blockToGenInputs({ centerline: bl.centerline, width: depth, numberOfFloors: floors, firstFloorHeight: 3, floorHeight: 3, teilung: bl.teilung, partyEnds: { start: false, end: false } } as never, { state: 'SN' as any, effort: 'normal' });
        resetDeriveMemo();
        const r: any = generate({ ...g.parts[0].input, pipeline: 'v2' }, { caches: newCaches() });
        summarize(`Turm ${c} A${k + 1}`, r);
      }
    }, 1_800_000);
  }
  const PT = (process.env.HH_PT ?? '10,14,18').split(',').filter(Boolean).map(Number);
  for (const floors of PT) {
    it(`PT ${floors}`, () => {
      const h = 25;
      const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -h, y: -h }, { x: h, y: -h }, { x: h, y: h }, { x: -h, y: h }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'g' } };
      const inputs = { slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: true, averageNumberOfFloorsMin: floors, averageNumberOfFloorsMax: floors, maxHeight: 80 };
      const res = generateOnParcel({ generativeZone: zone as never, inputs: inputs as never, plotraObjects: [], seed: 1 });
      const b = res.plotraObjects.filter((o: any) => o.type === 'building')[0];
      if (!b) { log(`PT ${floors}\tkein Gebäude`); return; }
      const bl: any = blocksOfBuilding(b as never)[0];
      const g: any = blockToGenInputs(bl, { state: 'SN' as any, effort: 'normal' });
      resetDeriveMemo();
      const r: any = generate({ ...g.parts[0].input, pipeline: 'v2' }, { caches: newCaches() });
      summarize(`PT 24 ${floors}G`, r);
    }, 1_800_000);
  }
});
