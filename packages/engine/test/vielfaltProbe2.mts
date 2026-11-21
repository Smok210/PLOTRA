import { generateCandidates, cornerCapZones } from '../src/layout.js';
import { insetPolygon, ensureCCW, rotate, polygonArea } from '../src/geometry.js';
import { DEFAULT_BLOCK_PLAN_CONFIG as DEFAULT_CONFIG } from '../src/defaults.js';
const Z0 = [{ x: -27.107, y: 34.319 }, { x: -37.224, y: -10.967 }, { x: -42.533, y: -34.319 }, { x: 42.533, y: -34.314 }, { x: 36.225, y: -27.237 }, { x: 16.581, y: -3.075 }, { x: -22.091, y: 29.995 }];
const inset = Number(process.env.INSET ?? '4');
const Z = insetPolygon(ensureCCW(Z0), inset)!.polygon;
const w = Number(process.env.W ?? '10.5');
const gaps = { facing: 12, gable: 12, point: 12, courtyard: 12 };
const inputs: any = { laubengang: true, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 7 };
const caps = cornerCapZones(Z, w, gaps);
console.log('zone area', polygonArea(Z).toFixed(0), 'caps', caps.length, caps.map((c) => c.length + 'v/' + polygonArea(c).toFixed(0)).join(' '));
const t0 = Date.now();
const ls = generateCandidates(Z, { inputs, cfg: (DEFAULT_CONFIG as any).blockPlanConfig ?? DEFAULT_CONFIG, allowed: new Set(['slab', 'L', 'U', 'O'] as any), depth: { slab: w, L: w, U: w, O: w }, point: { length: 20, width: 14, blocks: [] }, gaps } as any);
const count: Record<string, number> = {};
for (const l of ls) { const k = l.buildings.map((b) => b.shape).sort().join('+'); count[k] = (count[k] ?? 0) + 1; }
console.log(Date.now() - t0, 'ms', ls.length, 'layouts', JSON.stringify(count));
