// Bildmatrix (nicht Teil der Suite): Grundstücke × Seeds als SVG-Raster; OUT=Datei
import fs from 'node:fs';
import { generateOnParcel, computeStatistics } from '../src/index.js';
import { polygonArea } from '../src/geometry.js';
import { makeZone } from './helpers.js';
const zones: Record<string, { x: number; y: number }[]> = {
  Rechteck: [{ x: -50, y: -40 }, { x: 50, y: -40 }, { x: 50, y: 40 }, { x: -50, y: 40 }],
  Trapez: [{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: 35, y: 40 }, { x: -45, y: 40 }],
  Dreieck: [{ x: -60, y: -50 }, { x: 70, y: -50 }, { x: -50, y: 60 }],
  Mickten: [{ x: -27.107, y: 34.319 }, { x: -37.224, y: -10.967 }, { x: -42.533, y: -34.319 }, { x: 42.533, y: -34.314 }, { x: 36.225, y: -27.237 }, { x: 16.581, y: -3.075 }, { x: -22.091, y: 29.995 }],
  'L-Grundstück': [{ x: -55, y: -50 }, { x: 55, y: -50 }, { x: 55, y: -5 }, { x: -5, y: -5 }, { x: -5, y: 50 }, { x: -55, y: 50 }],
};
const seeds = (process.env.SEEDS ?? '1,2,3,4,5,6').split(',').map(Number);
const typ = JSON.parse(process.env.TYP ?? '{"slabBuildings":true,"lShapedBuildings":true,"uShapedBuildings":true,"oShapedBuildings":true}');
const NONE = { pointHouseBuildings: false, slabBuildings: false, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false };
const base = { targetFloorAreaRatio: Number(process.env.GFZ ?? '1.6'), averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 7, maxHeight: 100, laubengang: process.env.LG === '1', setbackRules: { enabled: process.env.ABST !== '0', factor: 0.4, minDepth: 3, exemptAngleDeg: 75, overlapSameBuilding: true } };
const C = 200;
let svg = '';
let row = 0;
for (const [name, Z] of Object.entries(zones)) {
  const xs = Z.map((p) => p.x), ys = Z.map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const s = (C - 30) / Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  svg += `<text x="4" y="${row * C + 14}" font-size="12" font-family="sans-serif" font-weight="bold">${name}</text>`;
  seeds.forEach((seed, col) => {
    const z = makeZone(Z, 0, name);
    const r = generateOnParcel({ generativeZone: z, inputs: { ...base, ...NONE, ...typ } as never, plotraObjects: [], seed, variation: 0.12 } as never);
    const ox = (col + 1) * C + C / 2, oy = row * C + C / 2 + 8;
    const T = (p: { x: number; y: number }) => `${(ox + (p.x - cx) * s).toFixed(1)},${(oy - (p.y - cy) * s).toFixed(1)}`;
    svg += `<polygon points="${Z.map(T).join(' ')}" fill="#eef3ee" stroke="#8a9" stroke-width="1"/>`;
    for (const b of r.plotraObjects.filter((o: any) => o.type === 'building') as any[]) {
      const pts = b.footprint.points.map((p: any) => ({ x: p.x + b.transformation.position.x, y: p.y + b.transformation.position.y }));
      const blocks = b.detailing?.blocks ?? [];
      const fl = blocks.map((k: any) => k.numberOfFloors);
      const maxF = Math.max(...fl, 1);
      svg += `<polyline points="${pts.map(T).join(' ')}" fill="none" stroke="hsl(215,45%,${70 - maxF * 5}%)" stroke-width="${(b.footprint.width * s).toFixed(1)}" stroke-linejoin="miter" stroke-linecap="butt" opacity="0.9"/>`;
      const mid = pts[Math.floor(pts.length / 2)];
      svg += `<text x="${T(mid).split(',')[0]}" y="${T(mid).split(',')[1]}" font-size="9" font-family="sans-serif" fill="#fff" text-anchor="middle">${[...new Set(fl)].join('/')}</text>`;
    }
    const st = computeStatistics(r.plotraObjects as never, polygonArea(Z));
    const g = Number(st.find((x: any) => x.name === 'FLOOR_AREA_RATIO')?.value ?? NaN);
    const bad = r.messages.some((m: any) => /violate/.test(m.message));
    svg += `<text x="${ox}" y="${row * C + C - 4}" font-size="10" font-family="sans-serif" text-anchor="middle" fill="${bad ? '#c00' : '#555'}">Seed ${seed} · GFZ ${g.toFixed(2)}${bad ? ' · Verstoß' : ''}</text>`;
  });
  row++;
}
const W = (seeds.length + 1) * C, H = row * C;
fs.writeFileSync(process.env.OUT ?? '/tmp/matrix.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="100%" height="100%" fill="#fff"/>${svg}</svg>`);
console.log('ok', process.env.OUT);
