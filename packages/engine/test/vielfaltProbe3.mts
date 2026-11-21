// Diagnose: Formen je Seed auf Rechteck/Trapez/Dreieck (nicht Teil der Suite)
import { generateOnParcel } from '../src/index.js';
import { makeZone } from './helpers.js';
import { computeStatistics } from '../src/index.js';
import { polygonArea } from '../src/geometry.js';
const zones: Record<string, { x: number; y: number }[]> = {
  rect: [{ x: -50, y: -40 }, { x: 50, y: -40 }, { x: 50, y: 40 }, { x: -50, y: 40 }],
  trapez: [{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: 35, y: 40 }, { x: -45, y: 40 }],
  dreieck: [{ x: -60, y: -50 }, { x: 70, y: -50 }, { x: -50, y: 60 }],
  mickten: [{ x: -27.107, y: 34.319 }, { x: -37.224, y: -10.967 }, { x: -42.533, y: -34.319 }, { x: 42.533, y: -34.314 }, { x: 36.225, y: -27.237 }, { x: 16.581, y: -3.075 }, { x: -22.091, y: 29.995 }],
  lgrund: [{ x: 0, y: 0 }, { x: 110, y: 0 }, { x: 110, y: 45 }, { x: 50, y: 45 }, { x: 50, y: 100 }, { x: 0, y: 100 }],
};
const typ = JSON.parse(process.env.TYP ?? '{"slabBuildings":true,"lShapedBuildings":true,"uShapedBuildings":true,"oShapedBuildings":true}');
const NONE = { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };
const base = { targetFloorAreaRatio: Number(process.env.GFZ ?? '1.6'), averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 7, maxHeight: 100, setbackRules: { enabled: process.env.ABST !== '0', factor: 0.4, minDepth: 3, exemptAngleDeg: 75, overlapSameBuilding: true } };
for (const [name, Z] of Object.entries(zones)) {
  if (process.env.ONLY && process.env.ONLY !== name) continue;
  const kinds: string[] = [];
  const gfz: number[] = [];
  let t = 0;
  for (const seed of (process.env.SEEDS ?? '1,2,3,4,5,6').split(',').map(Number)) {
    const z = makeZone(Z, 0, name);
    const t0 = Date.now();
    const r = generateOnParcel({ generativeZone: z, inputs: { ...base, ...NONE, ...typ } as never, plotraObjects: [], seed, variation: 0.12 } as never);
    t += Date.now() - t0;
    const bs = r.plotraObjects.filter((o: any) => o.type === 'building') as any[];
    const st = computeStatistics(r.plotraObjects as never, polygonArea(Z));
    gfz.push(Number(st.find((x: any) => x.name === "FLOOR_AREA_RATIO")?.value ?? NaN));
    kinds.push(bs.map((b) => `${b.footprint.points.length}p${b.footprint.points.length > 2 && Math.hypot(b.footprint.points[0].x - b.footprint.points.at(-1).x, b.footprint.points[0].y - b.footprint.points.at(-1).y) < 0.1 ? 'O' : ''}`).sort().join('+') + (r.messages.some((m: any) => /violate/.test(m.message)) ? '!' : ''));
  }
  console.log(name.padEnd(8), `${(t / kinds.length).toFixed(0)} ms/seed`, `${new Set(kinds).size} Formen`, kinds.join('  '), ' GFZ', gfz.map((g) => g.toFixed(2)).join(' '));
}
