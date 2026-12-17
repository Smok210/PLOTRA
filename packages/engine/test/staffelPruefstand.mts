// Prüfstand Staffel im Generator (Dok. 126, nicht Teil der Suite): Zonen × Ziele × Seeds, je ohne und mit autoStaffel.
// Aufruf: npx vite-node test/staffelPruefstand.mts   (SEEDS=1,2,3  ONLY=Name  OUT=datei.json)
import fs from 'node:fs';
import { computeStatistics, generateOnParcel, scenarioSetbackCheck, stackOps } from '../src/index.js';
import { STAFFEL_STATS } from '../src/generate.js';
import { staffelBlocks } from '../src/staffel.js';
import { polygonArea, type V } from '../src/geometry.js';
import type { Building, Zone } from '../src/types.js';
import { makeZone, rect } from './helpers.js';

const NEUSTADT: V[] = [
    { x: -17.137, y: 38.871 },
    { x: -21.563, y: -0.888 },
    { x: -23.726, y: -24.823 },
    { x: -25.047, y: -38.871 },
    { x: 24.997, y: -38.869 },
    { x: 25.047, y: -10.525 },
    { x: 24.788, y: 37.53 },
  ];
const COTTA: V[] = [
  { x: -68.446, y: 26.563 }, { x: -68.539, y: -26.59 }, { x: 63.03, y: -26.602 }, { x: 68.539, y: 13.122 }, { x: 16.845, y: 16.657 },
  { x: 17.202, y: 22.436 }, { x: 11.19, y: 22.829 }, { x: 10.793, y: 16.726 }, { x: -36.319, y: 19.398 }, { x: -42.373, y: 26.602 },
];
const MICKTEN: V[] = [{ x: -27.107, y: 34.319 }, { x: -37.224, y: -10.967 }, { x: -42.533, y: -34.319 }, { x: 42.533, y: -34.314 }, { x: 36.225, y: -27.237 }, { x: 16.581, y: -3.075 }, { x: -22.091, y: 29.995 }];
const LGRUND: V[] = [{ x: -55, y: -50 }, { x: 55, y: -50 }, { x: 55, y: -5 }, { x: -5, y: -5 }, { x: -5, y: 50 }, { x: -55, y: 50 }];
const TRAPEZ: V[] = [{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 55, y: 45 }, { x: 5, y: 40 }];
const DREIECK: V[] = [{ x: -60, y: -50 }, { x: 70, y: -50 }, { x: -50, y: 60 }];

type Case = { name: string; poly: V[]; rot?: number; streets?: number[]; ctx?: boolean; inputs: Record<string, unknown> };
const band = (lo: number, hi: number, gfz: number) => ({ averageNumberOfFloorsMin: lo, averageNumberOfFloorsMax: hi, maxHeight: 3 * hi + 4, targetFloorAreaRatio: gfz });
const CASES: Case[] = [
  { name: 'R40x30', poly: rect(40, 30), inputs: band(3, 7, 3) },
  { name: 'R60x40', poly: rect(60, 40), inputs: band(3, 7, 3) },
  { name: 'R50x50', poly: rect(50, 50), inputs: band(3, 7, 2.8) },
  { name: 'R70x50', poly: rect(70, 50), rot: 12, inputs: band(3, 7, 2.8) },
  { name: 'R100x60', poly: rect(100, 60), inputs: band(3, 7, 2.5) },
  { name: 'R80x25', poly: rect(80, 25), inputs: band(3, 6, 2.5) },
  { name: 'R120x80', poly: rect(120, 80), inputs: band(4, 8, 3) },
  { name: 'Trapez', poly: TRAPEZ, inputs: band(3, 7, 2.8) },
  { name: 'Dreieck', poly: DREIECK, inputs: band(4, 7, 2.2) },
  { name: 'L-Grund', poly: LGRUND, inputs: band(4, 7, 2.4) },
  { name: 'Mickten', poly: MICKTEN, rot: 18.12, streets: [10.7, 20, 12.8, 0, 0, 0, 0], inputs: band(4, 7, 2.2) },
  { name: 'Neustadt3.5', poly: NEUSTADT, rot: 35.52, streets: [8.3, 8.3, 8.4, 8.4, 20, 12.2, 0], inputs: band(5, 7, 3.5) },
  { name: 'Neustadt2.5', poly: NEUSTADT, rot: 35.52, streets: [8.3, 8.3, 8.4, 8.4, 20, 12.2, 0], inputs: band(4, 7, 2.5) },
  { name: 'Cotta', poly: COTTA, rot: 68.87, inputs: band(4, 6, 2.4) },
  { name: 'R60x40+Nachbar', poly: rect(60, 40), ctx: true, inputs: band(3, 7, 3) },
];
const SB = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 } };
const seeds = (process.env.SEEDS ?? '1,2,3').split(',').map(Number);
const only = process.env.ONLY;

function zoneOf(c: Case): Zone {
  const z = makeZone(c.poly, c.rot ?? 0, c.name);
  if (c.streets) Object.assign(z.properties, { streetHalfWidths: c.streets });
  return z;
}
function once(c: Case, seed: number, auto: boolean) {
  const zone = zoneOf(c);
  // Nachbar: 18 m hoher Riegel 6 m nördlich der Zone
  const ys = c.poly.map((p) => p.y);
  const ctx = c.ctx ? [{ id: 'n1', polygon: [{ x: -30, y: Math.max(...ys) + 6 }, { x: 30, y: Math.max(...ys) + 6 }, { x: 30, y: Math.max(...ys) + 18 }, { x: -30, y: Math.max(...ys) + 18 }], height: 18 }] : undefined;
  const s0 = { ...STAFFEL_STATS };
  const t0 = performance.now();
  const r = generateOnParcel({ generativeZone: zone, inputs: { ...SB, ...c.inputs, autoStaffel: auto } as never, plotraObjects: [], seed, variation: seed > 1 ? 0.12 : 0, contextBuildings: ctx } as never);
  const ms = performance.now() - t0;
  const buildings = r.plotraObjects.filter((o): o is Building => o.type === 'building');
  const far = computeStatistics(r.plotraObjects, polygonArea(c.poly)).find((x) => x.name === 'FLOOR_AREA_RATIO')?.value ?? 0;
  const v = scenarioSetbackCheck([...buildings, zone]).violations;
  const ops = buildings.flatMap((b) => stackOps(b));
  let planned = 0, skipped = 0, units = 0, bad = 0, empty = 0;
  for (const b of buildings) {
    if (!stackOps(b).length) continue;
    const s = staffelBlocks(b);
    planned += s?.blocks.length ?? 0;
    skipped += s?.skipped.filter((x) => x.reason !== 'no-staffel').length ?? 0;
    for (const sb of s?.blocks ?? []) {
      units += sb.teilung.fields.length;
      bad += sb.teilung.fields.filter((f) => f.fit && !f.fit.ok && f.fit.range).length;
      if (!sb.teilung.fields.length) empty++;
    }
  }
  return { far, v, ms, staffel: ops.length, planned, skipped, units, bad, empty, fallback: STAFFEL_STATS.fallback - s0.fallback, corePass: STAFFEL_STATS.corePass - s0.corePass, checks: STAFFEL_STATS.checks - s0.checks };
}

const rows: Record<string, unknown>[] = [];
let sumOff = 0, sumOn = 0, tOff = 0, tOn = 0, worse = 0, viol = 0, fb = 0, n = 0, skip = 0;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  for (const seed of seeds) {
    const a = once(c, seed, false);
    const b = once(c, seed, true);
    const T = Number(c.inputs.targetFloorAreaRatio);
    rows.push({ name: c.name, seed, T, off: a, on: b });
    sumOff += Math.min(a.far, T); sumOn += Math.min(b.far, T); tOff += a.ms; tOn += b.ms; n++;
    if (b.far < a.far - 0.005) worse++;
    viol += b.v; fb += b.fallback; skip += b.skipped;
    console.log(`${c.name.padEnd(15)} s${seed} Ziel ${T.toFixed(1)} | ohne ${a.far.toFixed(2)} V${a.v} ${a.ms.toFixed(0).padStart(5)} ms | mit ${b.far.toFixed(2)} ${b.ms.toFixed(0).padStart(5)} ms St ${b.staffel} plan ${b.planned}/${b.planned + b.skipped} WE ${b.units} unpassend ${b.bad} leer ${b.empty} V ${b.v} RF ${b.fallback} KP ${b.corePass} Pr ${b.checks}${b.far < a.far - 0.005 ? '  SCHLECHTER' : ''}`);
  }
}
console.log(`\nSumme (bis Ziel gekappt): ohne ${sumOff.toFixed(2)} mit ${sumOn.toFixed(2)} (+${(((sumOn - sumOff) / sumOff) * 100).toFixed(1)} %) · Zeit ohne ${(tOff / 1000).toFixed(1)} s mit ${(tOn / 1000).toFixed(1)} s (×${(tOn / tOff).toFixed(2)}) · schlechter ${worse}/${n} · Verstöße ${viol} · Rückfälle ${fb} · Staffel ohne Plan ${skip}`);
if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(rows, null, 1));
