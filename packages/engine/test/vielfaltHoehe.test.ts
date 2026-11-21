/**
 * Höhenverlauf (Dok. 66 P4, nach Spacio – Dok. 65 §3.2 Punkt 6): Geschosse je Abschnitt steigen linear über die Zone,
 * Nachbarabschnitte höchstens 1 Geschoss auseinander, Ziel-GFZ durch Verschieben des ganzen Verlaufs.
 */
import { describe, expect, it } from 'vitest';
import type { V } from '../src/geometry.js';
import type { Building } from '../src/types.js';
import { generateOnParcel } from '../src/index.js';
import { makeZone, rect, run } from './helpers.js';

const SB = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3, exemptAngleDeg: 75 } };
const ONLY = (s: string) => ({ pointHouseBuildings: s === 'P', slabBuildings: s === 'S', lShapedBuildings: s === 'L', uShapedBuildings: s === 'U', oShapedBuildings: s === 'O' });
const BAND = { averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, maxHeight: 30 };

/** Abschnitte eines Gebäudes: Geschosse und Mittelpunkt (Welt) */
function sections(b: Building): { f: number; c: V }[] {
  if (b.detailing.type !== 'detailed') return [];
  return b.detailing.blocks.map((bl) => {
    const n = bl.centerline.length;
    const c = bl.centerline.reduce((s, p) => ({ x: s.x + p.x / n, y: s.y + p.y / n }), { x: 0, y: 0 });
    return { f: bl.numberOfFloors, c };
  });
}
const floorsOf = (bs: Building[]) => bs.map((b) => sections(b).map((s) => s.f));
const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / Math.max(1, xs.length);

/** Geschosse je Abschnitt vor P4 (erzeugt am Stand a86cbdf ohne die Änderung) */
const CASES: [string, V[], object, { rotation?: number; seed?: number }][] = [
  ['U', rect(120, 80), { ...ONLY('U'), ...BAND, targetFloorAreaRatio: 1.5 }, {}],
  ['O-sb', rect(110, 90), { ...ONLY('O'), ...BAND, ...SB, targetFloorAreaRatio: 1.6 }, {}],
  ['all-sb-rot', rect(140, 60), { ...BAND, ...SB, targetFloorAreaRatio: 1.4 }, { rotation: 30 }],
  ['L-seed', rect(90, 70), { ...ONLY('L'), ...BAND, targetFloorAreaRatio: 1.2 }, { seed: 7 }],
];
const BASELINE: Record<string, number[][]> = {
  U: [[4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4]],
  'O-sb': [[4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4]],
  'all-sb-rot': [[3, 3], [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]],
  'L-seed': [[4, 4, 4, 4, 4, 4]],
};

describe('Höhenverlauf', () => {
  for (const shape of ['U', 'O']) {
    it(`${shape}, Stärke 1, Richtung 0: Norden höher als Süden, Nachbarn ±1, GFZ ±5 %`, () => {
      const inp = { ...ONLY(shape), ...BAND, targetFloorAreaRatio: 1.5, contextHeights: false };
      const plain = run(rect(120, 80), inp);
      const t0 = Date.now();
      const r = run(rect(120, 80), { ...inp, heightGradient: 1, gradientDirection: 0 });
      console.log(`[P4] ${shape}: ${Date.now() - t0} ms, GFZ ${plain.far.toFixed(3)} → ${r.far.toFixed(3)}, Geschosse ${JSON.stringify(floorsOf(r.buildings))}`);
      const secs = r.buildings.flatMap(sections);
      const north = secs.filter((s) => s.c.y > 10).map((s) => s.f);
      const south = secs.filter((s) => s.c.y < -10).map((s) => s.f);
      expect(north.length).toBeGreaterThan(0);
      expect(south.length).toBeGreaterThan(0);
      // Basis = Mindestgeschosse (O: 3) → der Verlauf kann nur nach oben, die Ziel-GFZ begrenzt seine Höhe
      expect(mean(north)).toBeGreaterThan(mean(south) + 0.4);
      expect(Math.max(...north)).toBeGreaterThan(Math.max(...south));
      expect(Math.min(...south)).toBeLessThan(Math.max(...north));
      for (const b of r.buildings) {
        const f = sections(b).map((s) => s.f);
        for (let k = 0; k + 1 < f.length; k++) expect(Math.abs(f[k] - f[k + 1])).toBeLessThanOrEqual(1);
        const ss = sections(b);
        const cl = b.detailing.type === 'detailed' ? b.detailing.blocks.map((bl) => bl.centerline) : [];
        const ring = cl.length > 2 && Math.hypot(cl[0][0].x - cl[cl.length - 1].at(-1)!.x, cl[0][0].y - cl[cl.length - 1].at(-1)!.y) < 0.1;
        if (ring) expect(Math.abs(ss[0].f - ss[ss.length - 1].f)).toBeLessThanOrEqual(1);
      }
      if (Math.abs(plain.far - 1.5) <= 0.075) expect(Math.abs(r.far - 1.5)).toBeLessThanOrEqual(0.075);
      expect(Math.max(...secs.map((s) => s.f))).toBeLessThanOrEqual(7);
      expect(Math.min(...secs.map((s) => s.f))).toBeGreaterThanOrEqual(3);
    });
  }

  it('Richtung 180 kehrt den Verlauf um (Süden hoch)', () => {
    const r = run(rect(120, 80), { ...ONLY('U'), ...BAND, targetFloorAreaRatio: 1.5, contextHeights: false, heightGradient: 1, gradientDirection: 180 });
    const secs = r.buildings.flatMap(sections);
    expect(mean(secs.filter((s) => s.c.y < -10).map((s) => s.f))).toBeGreaterThan(mean(secs.filter((s) => s.c.y > 10).map((s) => s.f)) + 0.9);
  });

  it('mit Abstandsflächen: keine neue Meldung „still violate“', () => {
    for (const [p, extra, opts] of [
      [rect(110, 90), { ...ONLY('O'), targetFloorAreaRatio: 1.6 }, {}],
      [rect(140, 60), { targetFloorAreaRatio: 1.4 }, { rotation: 30 }],
      [rect(120, 80), { ...ONLY('U'), targetFloorAreaRatio: 1.8 }, {}],
    ] as [V[], object, { rotation?: number }][]) {
      const inp = { ...BAND, ...SB, ...extra };
      const viol = (x: ReturnType<typeof run>) => x.result.messages.filter((m) => /still violate/.test(m.message)).length;
      const plain = run(p, inp, opts);
      for (const dir of [0, 90, 225]) {
        const r = run(p, { ...inp, heightGradient: 1, gradientDirection: dir }, opts);
        expect(viol(r)).toBeLessThanOrEqual(viol(plain));
        expect(r.buildings.length).toBeGreaterThan(0);
      }
    }
  });

  it('ohne heightGradient und ohne Variation: Geschosse wie vor P4', () => {
    for (const [n, p, inp, o] of CASES) expect(floorsOf(run(p, inp as never, o).buildings), n).toEqual(BASELINE[n]);
  });

  it('heightGradient 0 schaltet den Verlauf auch mit Variation ab; ohne Angabe wählt ein Teil der Seeds einen Verlauf', () => {
    const inp = { ...ONLY('U'), ...BAND, targetFloorAreaRatio: 1.5, contextHeights: false };
    let varied = 0;
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    for (const seed of seeds) {
      const gen = (extra: object) =>
        generateOnParcel({ generativeZone: makeZone(rect(120, 80)), inputs: { ...inp, ...extra }, plotraObjects: [], seed, variation: 0.12 }).plotraObjects.filter((o): o is Building => o.type === 'building');
      const off = { buildings: gen({ heightGradient: 0 }) };
      const auto = { buildings: gen({}) };
      // gleiche Gebäude (Haupt-rng unberührt), nur die Geschosse dürfen abweichen
      expect(auto.buildings.length).toBe(off.buildings.length);
      if (JSON.stringify(floorsOf(auto.buildings)) !== JSON.stringify(floorsOf(off.buildings))) varied++;
    }
    console.log(`[P4] Auto-Verlauf in ${varied}/${seeds.length} Seeds`);
    expect(varied).toBeGreaterThan(0);
    expect(varied).toBeLessThan(seeds.length);
  });
});
