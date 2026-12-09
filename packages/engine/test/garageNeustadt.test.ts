import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { convexOverlap, garageLayout, type GarageLayout, type GarageProps } from '../src/garage.js';
import { polygonInside, type V } from '../src/geometry.js';

// Neustadt 848a: rechtwinkliger Umriss (≈ 2950 m², Rahmen ≈ 35,5°), schräge Südwestkante, sieben Kerne, Rampe an der Straße
const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(here, 'fixtures/garage-neustadt-848a.json'), 'utf8')) as { outline: V[]; cores: V[][]; ramp: V[]; props: GarageProps };
const OUT = process.env.GARAGE_SVG ?? '/private/tmp/claude-503/-Users-nicolai-scheinhardt-code-PLOTRA/66c817cc-9ebd-4a16-95e0-8f9b9fa4f282/scratchpad/agent-gl.svg';

/** Zeichnung im Rahmen der längsten Kante (Reihen waagerecht/senkrecht) */
function svg(l: GarageLayout, file: string): void {
  const o = fx.outline;
  const e = o.map((p, i) => ({ p, q: o[(i + 1) % o.length]! })).sort((m, n) => Math.hypot(n.q.x - n.p.x, n.q.y - n.p.y) - Math.hypot(m.q.x - m.p.x, m.q.y - m.p.y))[0]!;
  const t = -Math.atan2(e.q.y - e.p.y, e.q.x - e.p.x);
  const R = (p: V): V => ({ x: p.x * Math.cos(t) - p.y * Math.sin(t), y: p.x * Math.sin(t) + p.y * Math.cos(t) });
  const all = [...fx.outline, ...fx.cores.flat(), ...fx.ramp].map(R);
  const x0 = Math.min(...all.map((p) => p.x)) - 3, x1 = Math.max(...all.map((p) => p.x)) + 3;
  const y0 = Math.min(...all.map((p) => p.y)) - 3, y1 = Math.max(...all.map((p) => p.y)) + 3;
  const s = 12;
  const pts = (q: V[]) => q.map(R).map((p) => `${((p.x - x0) * s).toFixed(1)},${((y1 - p.y) * s).toFixed(1)}`).join(' ');
  const poly = (q: V[], st: string) => `<polygon points="${pts(q)}" ${st}/>`;
  const parts = [
    poly(fx.outline, 'fill="#f4f4f4" stroke="#000" stroke-width="2"'),
    ...(l.drives ?? []).map((d: V[]) => poly(d, 'fill="#9cf" fill-opacity="0.35" stroke="#36c" stroke-width="0.5"')),
    ...(l.rampZones ? [l.rampZones.occupied, ...l.rampZones.maneuvering] : []).map((z) => poly(z, 'fill="none" stroke="#f90" stroke-dasharray="4 3"')),
    poly(fx.ramp, 'fill="#fc6" stroke="#c60"'),
    ...l.spots.map((q: V[]) => poly(q, 'fill="#8d8" stroke="#262" stroke-width="0.7"')),
    ...fx.cores.map((c) => poly(c, 'fill="#c66" stroke="#600"')),
  ];
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" width="${(Math.max(x1 - x0, y1 - y0) * s).toFixed(0)}" height="${(Math.max(x1 - x0, y1 - y0) * s).toFixed(0)}"><rect width="100%" height="100%" fill="#fff"/>${parts.join('')}<text x="10" y="24" font-size="20">${l.arrangement} · ${l.spots.length} Plätze</text></svg>`);
}

const angleOf = (q: V[]) => {
  const f = { x: q[1]!.x - q[0]!.x, y: q[1]!.y - q[0]!.y }, d = { x: q[3]!.x - q[0]!.x, y: q[3]!.y - q[0]!.y };
  return (Math.acos(Math.abs(f.x * d.x + f.y * d.y) / Math.hypot(f.x, f.y) / Math.hypot(d.x, d.y)) * 180) / Math.PI;
};

describe('Tiefgarage Neustadt 848a', () => {
  it('füllt den Umriss mit 90°-Reihen', () => {
    const t0 = Date.now();
    const l = garageLayout(fx.outline, fx.cores, fx.ramp, fx.props);
    const ms = Date.now() - t0;
    svg(l, OUT);
    const l90 = garageLayout(fx.outline, fx.cores, fx.ramp, { ...fx.props, spotAngle: 90 });
    svg(l90, OUT.replace(/\.svg$/, '-90.svg'));
    console.log(`auto ${l.arrangement} ${l.spots.length} · 90° ${l90.arrangement} ${l90.spots.length} · ${ms} ms`);
    expect(ms).toBeLessThan(10000);
    for (const lay of [l, l90]) {
      // vorher 29 (auto) bzw. 20 (90°); mehr verhindern die sieben verstreuten Kerne bei lückenlosen, erreichbaren Reihen –
      // vereinzelte Plätze an den Kernen entfallen (Nutzer 07.12.2026: schlecht anfahrbar)
      expect(lay.spots.length).toBeGreaterThanOrEqual(47);
      for (const q of lay.spots) {
        expect(polygonInside(q, fx.outline, 0.05)).toBe(true);
        expect(fx.cores.some((c) => convexOverlap(q, c, 0.05))).toBe(false);
        expect(convexOverlap(q, fx.ramp, 0.05)).toBe(false);
        expect(Math.abs(angleOf(q) - 90)).toBeLessThan(1);
      }
    }
  }, 60000);
});
