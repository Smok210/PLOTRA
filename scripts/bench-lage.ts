// Wirkung der Lageregeln (Dok. 121 §11, R2) auf synthetischen Zonen: gewählte Formen, BGF, Zeit, Zähler – und je Fall ein
// Lageplan als SVG. Aufruf: [ENGINE=…/src/index.ts] npx tsx scripts/bench-lage.ts [--svg=<ordner>] [--runs=3]
import { mkdirSync, writeFileSync } from 'node:fs';
const eng: any = await import(process.env.ENGINE || '../packages/engine/src/index.js');
const arg = (k: string, d: string) => process.argv.find((x) => x.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const runs = Number(arg('runs', '3'));
const svgDir = arg('svg', '');
if (svgDir) mkdirSync(svgDir, { recursive: true });
type P = { x: number; y: number };
const zone = (poly: P[], halves: number[]) => ({ id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: poly }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { streetHalfWidths: halves } });
const R = (w: number, h: number): P[] => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
const box = (x: number, y: number, w: number, h: number, height: number, id: string) => ({ id, polygon: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], height });
// Nachbarzeile entlang einer Seite (Häuser 18 m lang, 12 m tief, 2 m Lücke)
const row = (x0: number, x1: number, y: number, h: number, tag: string) => Array.from({ length: Math.floor((x1 - x0) / 20) }, (_, i) => box(x0 + i * 20, y, 18, 12, h, `${tag}${i}`));
const CASES = [
  { name: 'rechteck-strasse-sued', zone: zone(R(100, 70), [10, 0, 0, 0]), ctx: [...row(-50, 50, 50, 15, 'n')] },
  { name: 'eckgrundstueck', zone: zone(R(80, 60), [8, 6, 0, 0]), ctx: [...row(-40, 40, 40, 15, 'n'), ...row(-30, 30, -100, 15, 'x')] },
  { name: 'tief-schmal', zone: zone(R(40, 110), [6, 0, 0, 0]), ctx: [...row(-80, -25, -40, 12, 'w')] },
  { name: 'trapez', zone: zone([{ x: -60, y: -40 }, { x: 60, y: -40 }, { x: 35, y: 40 }, { x: -45, y: 40 }], [6, 0, 6, 0]), ctx: [] },
  { name: 'spitze', zone: zone([{ x: 0, y: 0 }, { x: 90, y: 0 }, { x: 95, y: 60 }, { x: 67.7, y: 86.7 }], [0, 6, 10, 6]), ctx: [] },
  { name: 'einzelhaus-spitze', zone: zone([{ x: 0, y: 0 }, { x: 90, y: 0 }, { x: 95, y: 60 }, { x: 67.7, y: 86.7 }], [0, 6, 10, 6]), ctx: [...row(0, 90, -30, 6, 'h')] },
];
const inputs = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3 }, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, ensembleVariant: Number(process.env.VARIANT || 0) };
for (const c of CASES) {
  const t: number[] = [];
  let res: any;
  if (eng.siteStats) Object.assign(eng.siteStats, { computed: 0, skipped: 0, ms: 0, space: 0, spaceMs: 0 });
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    res = eng.generateOnParcel({ generativeZone: c.zone, inputs, plotraObjects: [], contextBuildings: c.ctx, seed: 0, variation: 0, deferGarage: true });
    t.push(performance.now() - t0);
  }
  t.sort((a, b) => a - b);
  const bs = res.plotraObjects.filter((o: any) => o.type === 'building');
  const gfa = bs.reduce((s: number, b: any) => s + (eng.buildingTotals(b).gfa ?? 0), 0);
  const area = Math.abs(c.zone.footprint.polygon.reduce((s: number, p: P, i: number, a: P[]) => s + p.x * a[(i + 1) % a.length].y - a[(i + 1) % a.length].x * p.y, 0) / 2);
  const form = bs.map((b: any) => (b.footprint.type === 'polygon' ? 'Vieleck' : `${b.footprint.points.length - 1}S${b.footprint.closed ? 'o' : ''}`)).join(' ');
  const st = eng.siteStats ? ` · S1 ${Math.round(eng.siteStats.computed / runs)}× (${(eng.siteStats.ms / runs).toFixed(1)} ms), gespart ${Math.round(eng.siteStats.skipped / runs)} · S2 ${Math.round((eng.siteStats.space ?? 0) / runs)}× (${((eng.siteStats.spaceMs ?? 0) / runs).toFixed(1)} ms)` : '';
  const warn = (res.messages ?? []).filter((m: any) => /violate/.test(m.message)).map((m: any) => ' ⚠ ' + m.message.slice(0, 40)).join('');
  const units = bs.reduce((s: number, b: any) => s + (eng.buildingTotals(b).units ?? 0), 0);
  console.log(`${c.name.padEnd(20)} ${t[t.length >> 1].toFixed(0).padStart(5)} ms · GFZ ${(gfa / area).toFixed(2)} · ${bs.length} Geb. [${form}] · ${units} WE${warn}${st}`);
  if (svgDir) {
    const poly = c.zone.footprint.polygon;
    const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs) - 25, Math.max(...xs) + 25, Math.min(...ys) - 25, Math.max(...ys) + 25];
    const Pt = (p: P) => `${(p.x - x0).toFixed(1)},${(y1 - p.y).toFixed(1)}`;
    const parts: string[] = [];
    for (const n of c.ctx) parts.push(`<polygon points="${n.polygon.map(Pt).join(' ')}" fill="#ccc" stroke="#999" stroke-width="0.3"/>`);
    const halves = c.zone.properties.streetHalfWidths;
    poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length]; parts.push(`<line x1="${(p.x - x0).toFixed(1)}" y1="${(y1 - p.y).toFixed(1)}" x2="${(q.x - x0).toFixed(1)}" y2="${(y1 - q.y).toFixed(1)}" stroke="${halves[i] > 0 ? '#c00' : '#888'}" stroke-width="${halves[i] > 0 ? 1 : 0.5}" stroke-dasharray="${halves[i] > 0 ? '' : '2 1'}"/>`); });
    for (const b of bs) {
      const pos = b.transformation.position, f = b.footprint, r = ((b.transformation.rotation ?? 0) * Math.PI) / 180;
      const w = (q: P) => ({ x: q.x * Math.cos(r) - q.y * Math.sin(r) + pos.x, y: q.x * Math.sin(r) + q.y * Math.cos(r) + pos.y });
      if (f.type === 'polygon') parts.push(`<polygon points="${f.polygon.map(w).map(Pt).join(' ')}" fill="#2a7" fill-opacity="0.6" stroke="#063" stroke-width="0.4"/>`);
      else parts.push(`<polyline points="${f.points.map(w).map(Pt).join(' ')}" fill="none" stroke="#27a" stroke-opacity="0.6" stroke-width="${f.width}" stroke-linejoin="miter"/>`);
    }
    writeFileSync(`${svgDir}/${c.name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="${(x1 - x0) * 5}" height="${(y1 - y0) * 5}" viewBox="0 0 ${x1 - x0} ${y1 - y0}"><rect width="100%" height="100%" fill="#fff"/>${parts.join('')}</svg>`);
  }
}
