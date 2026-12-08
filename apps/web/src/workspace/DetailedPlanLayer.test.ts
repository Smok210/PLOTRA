// Plan-Ansicht aus dem Bauteilmodell (Dok. 53 E4): die Komponente zeichnet Türbögen als Kreisbögen und Möbel als Symbole je
// Objekt (Linien im Objektrahmen, ohne SVG-Transformation – Strichstärken bleiben in jedem Renderer gleich). PM_SVG_OUT=<Ordner> schreibt die gerenderten Pläne zusätzlich als SVG (Sichtprüfung).
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import DetailedPlanLayer from './DetailedPlanLayer.svelte';
import { drawFromModel } from '../lib/workspace/planModelDraw';
import type { FpVariant } from '../lib/workspace/floorPlanDto';

const fx = (name: string) => JSON.parse(readFileSync(new URL(`../lib/workspace/__fixtures__/${name}.json`, import.meta.url), 'utf8')) as Pick<FpVariant, 'model' | 'drawing'>;
const variant = (name: string): FpVariant => ({
  key: name, rank: 0, aborted: false, outline: [], units: [], walls: [], doors: [], windows: [], cores: [], shafts: [], circulation: [],
  metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 0, mix: {} }, grade: 'A', findings: [], conform: true, ...fx(name)
});
const SCALE = 40;
const tf = (x: number, y: number): [number, number] => [x * SCALE, -y * SCALE];
const svgOf = (v: FpVariant): string =>
  render(DetailedPlanLayer, { props: { items: [{ blockIndex: 0, variant: v }], tf, fs: 10, labels: false, order: [], selectedKey: null, onselect: () => {} } }).body;
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe('DetailedPlanLayer: Zeichnen aus dem Bauteilmodell', () => {
  for (const name of ['planModel-gerade', 'planModel-stufe4', 'planModel-stufe2']) {
    it(`${name}: Türbögen als Kreisbogen, Möbel als Symbol je Objekt, Bauteile mit Kennung`, () => {
      const v = variant(name);
      const pm = drawFromModel(v)!;
      const body = svgOf(v);
      expect(count(body, /class="fp-door-arc[^"]*" d="M[-\d. ]+A[-\d. ]+"/g)).toBe(pm.doors.filter((d) => !d.sliding).length);
      expect(count(body, /<g class="fp-symbol[^"]*"/g)).toBe(pm.symbols.length);
      expect(body).not.toContain('transform=');
      for (const id of [pm.walls[0].id, pm.doors[0].id, pm.windows[0].id, pm.symbols[0].id]) expect(body).toContain(`data-fp="${id}"`);
      // Bogenradius in Blatteinheiten = lichte Breite der ersten Tür
      const d0 = pm.doors.find((d) => !d.sliding)!;
      const r = Math.hypot(d0.leafEnd.x - d0.hinge.x, d0.leafEnd.y - d0.hinge.y) * SCALE;
      expect(body).toContain(`A${r.toFixed(3)} ${r.toFixed(3)} 0 0 `);
      const out = process.env.PM_SVG_OUT;
      if (out) {
        const pts = v.drawing!.flatMap((x) => x.p.map((p) => tf(p.x, p.y)));
        const x0 = Math.min(...pts.map((p) => p[0])) - 20, y0 = Math.min(...pts.map((p) => p[1])) - 20;
        const w = Math.max(...pts.map((p) => p[0])) - x0 + 20, h = Math.max(...pts.map((p) => p[1])) - y0 + 20;
        mkdirSync(out, { recursive: true });
        writeFileSync(`${out}/${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${w} ${h}" width="${Math.round(w * 2)}" height="${Math.round(h * 2)}"><rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#fff"/>${body}</svg>`);
      }
    });
  }
  it('planModel-stufe1 (Modell im rechtwinkligen Rahmen): weiter aus der Zeichnung, ohne Kreisbögen', () => {
    const body = svgOf(variant('planModel-stufe1'));
    expect(body).not.toContain('fp-door-arc');
    expect(body).not.toContain('fp-symbol');
  });
});
