// Diagnose-Skript (nicht Teil der Suite): Mickten mit mehreren Seeds, gibt Formen und Zeit aus.
import { generateOnParcel } from '../src/index.js';
import { makeZone } from './helpers.js';
const Z = [{ x: -27.107, y: 34.319 }, { x: -37.224, y: -10.967 }, { x: -42.533, y: -34.319 }, { x: 42.533, y: -34.314 }, { x: 36.225, y: -27.237 }, { x: 16.581, y: -3.075 }, { x: -22.091, y: 29.995 }];
const typ = JSON.parse(process.env.TYP ?? '{"slabBuildings":true,"lShapedBuildings":true,"uShapedBuildings":true,"oShapedBuildings":true}');
const seeds = (process.env.SEEDS ?? '1,2,3,4').split(',').map(Number);
const variation = Number(process.env.VAR ?? '0.12');
const base = { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 7, maxHeight: 100, laubengang: true, setbackRules: { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75, overlapSameBuilding: true } };
const NONE = { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };
for (const seed of seeds) {
  const z = makeZone(Z, 18.12, 'mickten', { x: -7.33, y: 10.835 });
  Object.assign(z.properties, { streetHalfWidths: [10.7, 20, 12.8, 0, 0, 0, 0] });
  const t0 = Date.now();
  const r = generateOnParcel({ generativeZone: z, inputs: { ...base, ...NONE, ...typ } as never, plotraObjects: [], seed, variation } as never);
  const bs = r.plotraObjects.filter((o: any) => o.type === 'building') as any[];
  const desc = bs.map((b) => `${b.properties?.shape ?? '?'}:${b.footprint.points.length}p:${b.detailing?.blocks?.map((k: any) => k.numberOfFloors).join('/')}`).join(' ');
  const gfa = bs.reduce((s, b) => s + (b.detailing?.blocks ?? []).reduce((t: number, k: any) => t + k.numberOfFloors * 0, 0), 0);
  console.log(`seed ${seed} ${Date.now() - t0} ms  n=${bs.length}  ${desc}  | ${r.messages.map((m: any) => m.message.slice(0, 60)).join(' ; ')}`);
  void gfa;
}
