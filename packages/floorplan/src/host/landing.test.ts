import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, IDENTITY_FRAME, newCaches, placeDTO, resetDeriveMemo, resultToDTO, skewAcceptor, type BlockFrame, type FloorPlanDTO, type FloorPlanVariantDTO, type SkewBend } from '@/host';
import { extendLiftWalls, fillLiftWedges, mergeLandings } from './landing';

type P = { x: number; y: number };
const rect = (x0: number, y0: number, x1: number, y1: number): P[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const area = (r: readonly P[]): number => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
function variant(p: Partial<FloorPlanVariantDTO>): FloorPlanVariantDTO {
  return {
    key: 'k', rank: 0, aborted: false, outline: rect(0, 0, 20, 10), units: [], walls: [], doors: [], windows: [], cores: [], shafts: [],
    circulation: [], drawing: [], metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 0, mix: {} }, grade: 'A', findings: [], conform: true, ...p,
  } as FloorPlanVariantDTO;
}

describe('mergeLandings: Podest und Stichflur als eine Fläche', () => {
  // Podest 3 × 1,5 m, Stichflur 1,5 × 4 m an seiner rechten Kante nach oben: zusammen ein L
  const podest = rect(0, 0, 3, 1.5);
  const stich = rect(3, 0, 4.5, 4);
  const stair = rect(0, 1.5, 3, 5);
  const base = (): FloorPlanVariantDTO => variant({
    cores: [{ stair, landing: podest }],
    circulation: [{ kind: 'LANDING', polygon: podest }, { kind: 'LANDING', polygon: stich }, { kind: 'CORRIDOR', polygon: rect(10, 0, 12, 5) }],
    drawing: [
      { s: 'core', k: 'poly', p: podest, e: 'r20' }, { s: 'core', k: 'poly', p: stich, e: 'r21' },
      { s: 'core', k: 'poly', p: stair }, { s: 'core', k: 'line', p: [{ x: 0, y: 2 }, { x: 3, y: 2 }] }, { s: 'core', k: 'poly', p: podest },
    ],
  });

  it('eine Podestfläche in Erschließung und Zeichnung; Treppe und Gang bleiben', () => {
    const m = mergeLandings(base());
    const landings = m.circulation.filter((c) => c.kind === 'LANDING');
    expect(landings).toHaveLength(1);
    expect(landings[0]!.polygon).toHaveLength(6);
    expect(area(landings[0]!.polygon)).toBeCloseTo(3 * 1.5 + 1.5 * 4, 3);
    expect(m.circulation.filter((c) => c.kind === 'CORRIDOR')).toHaveLength(1);
    // der Kern nennt weiter das Podest allein (daran misst die Regelprüfung die Überlappung mit Räumen)
    expect(m.cores[0]!.landing).toEqual(podest);
    expect(m.cores[0]!.stair).toEqual(stair);
    const polys = m.drawing!.filter((d) => d.s === 'core' && d.k === 'poly');
    // vorher drei Podest-Teilflächen (Podest doppelt, Stichflur), jetzt eine – keine Linie mehr zwischen Podest und Stichflur
    expect(polys).toHaveLength(2);
    expect(polys[0]!.p).toEqual(landings[0]!.polygon);
    expect(polys[0]!.e).toBe('r20');
    expect(polys[1]!.p).toEqual(stair);
    expect(m.drawing!.filter((d) => d.k === 'line')).toHaveLength(1);
  });
  it('Fuge bis 15 mm (nach dem Rückdrehen) gilt als verbunden; getrennte Podeste bleiben getrennt', () => {
    const gap = base();
    gap.circulation[1] = { kind: 'LANDING', polygon: rect(3.012, 0, 4.5, 4) };
    expect(mergeLandings(gap).circulation.filter((c) => c.kind === 'LANDING')).toHaveLength(1);
    const far = base();
    far.circulation[1] = { kind: 'LANDING', polygon: rect(6, 0, 7.5, 4) };
    const same = mergeLandings(far);
    expect(same).toBe(far);
  });
  it('ein einzelnes Podest bleibt unverändert', () => {
    const v = variant({ cores: [{ stair, landing: podest }], circulation: [{ kind: 'LANDING', polygon: podest }], drawing: [{ s: 'core', k: 'poly', p: podest }] });
    expect(mergeLandings(v)).toBe(v);
  });
  it('grobe Kernhülle der Erschließung (schiefe Ecke, Stufen 1–3) ohne gezeichnete Fläche bleibt außen vor', () => {
    const v = base();
    const hull = [{ x: -0.5, y: -0.5 }, { x: 5, y: -0.5 }, { x: 5, y: 5.5 }, { x: -0.5, y: 5.5 }];
    v.circulation = [{ kind: 'LANDING', polygon: hull }, ...v.circulation.slice(1)];
    const m = mergeLandings(v);
    // Hülle unverändert an erster Stelle; Podest (aus dem Kern) und Stichflur dennoch vereinigt
    expect(m.circulation[0]!.polygon).toBe(hull);
    const mergedRing = m.circulation.filter((c) => c.kind === 'LANDING' && c.polygon !== hull);
    expect(mergedRing).toHaveLength(1);
    expect(area(mergedRing[0]!.polygon)).toBeCloseTo(3 * 1.5 + 1.5 * 4, 3);
    expect(m.drawing!.filter((d) => d.s === 'core' && d.k === 'poly')).toHaveLength(2);
    expect(m.cores[0]!.landing).toEqual(podest);
  });
});

describe('extendLiftWalls: Aufzugswand zur Treppe bis an die Treppenhauswand', () => {
  // Kern 0..6 × 0..6: Treppe oben (y 2,5..6), Aufzug unten Mitte (x 2..4, y 0..2,5), Podest rechts davon (x 4..6, y 0..2,5),
  // links vom Aufzug der Rest hinter dem Schacht (x 0..2); Kernwände ringsum
  const lift = rect(2, 0, 4, 2.5);
  const stair = rect(0, 2.5, 6, 6);
  const podest = rect(4, 0, 6, 2.5);
  const coreWalls: FloorPlanVariantDTO['walls'] = [
    { a: { x: -0.125, y: 0 }, b: { x: -0.125, y: 6 }, thicknessM: 0.25, kind: 'core' },
    { a: { x: 6.125, y: 0 }, b: { x: 6.125, y: 6 }, thicknessM: 0.25, kind: 'core' },
    { a: { x: 0, y: -0.125 }, b: { x: 6, y: -0.125 }, thicknessM: 0.25, kind: 'core' },
  ];
  const base = (p: Partial<FloorPlanVariantDTO> = {}): FloorPlanVariantDTO => variant({
    cores: [{ stair, landing: podest, lift }], circulation: [{ kind: 'LANDING', polygon: podest }], walls: coreWalls,
    drawing: [{ s: 'core', k: 'poly', p: stair }], ...p,
  });
  it('zur freien Seite bis an die Kernwand, am Podest keine Verlängerung', () => {
    const v = extendLiftWalls(base());
    const added = v.drawing!.filter((d) => d.s === 'wallCore');
    expect(added).toHaveLength(1);
    const xs = added[0]!.p.map((q) => q.x), ys = added[0]!.p.map((q) => q.y);
    // von der Aufzugsecke (x = 2) bis an die Innenfläche der linken Kernwand (x = 0), 0,2 m stark an der Treppenkante (y = 2,5)
    expect(Math.min(...xs)).toBeCloseTo(0, 3);
    expect(Math.max(...xs)).toBeCloseTo(2, 3);
    expect(Math.max(...ys)).toBeCloseTo(2.5, 3);
    expect(Math.min(...ys)).toBeCloseTo(2.3, 3);
  });
  it('Aufzug bündig an der Kernwand, ohne Aufzug oder ohne Treppe an der Kante: unverändert', () => {
    const flush = base({ cores: [{ stair, landing: podest, lift: rect(0, 0, 2, 2.5) }], circulation: [{ kind: 'LANDING', polygon: rect(2, 0, 6, 2.5) }] });
    expect(extendLiftWalls(flush)).toBe(flush);
    const noLift = base({ cores: [{ stair, landing: podest }] });
    expect(extendLiftWalls(noLift)).toBe(noLift);
    const far = base({ cores: [{ stair: rect(0, 4, 6, 6), landing: podest, lift }] });
    expect(extendLiftWalls(far)).toBe(far);
  });
  it('gedrehter Kern: die Verlängerung folgt der Richtung der Aufzugskante', () => {
    const rot = (pt: P): P => ({ x: pt.x * Math.cos(0.1) - pt.y * Math.sin(0.1), y: pt.x * Math.sin(0.1) + pt.y * Math.cos(0.1) });
    const R = (r: P[]) => r.map(rot);
    const v = extendLiftWalls(base({
      cores: [{ stair: R(stair), landing: R(podest), lift: R(lift) }], circulation: [{ kind: 'LANDING', polygon: R(podest) }],
      walls: coreWalls.map((w) => ({ ...w, a: rot(w.a), b: rot(w.b) })), drawing: [{ s: 'core', k: 'poly', p: R(stair) }],
    }));
    const added = v.drawing!.filter((d) => d.s === 'wallCore');
    expect(added).toHaveLength(1);
    const e = added[0]!.p;
    // Richtung = gedrehte −x-Richtung (π + 0,1), unabhängig vom Umlauf des Winkels verglichen
    const ang = Math.atan2(e[1]!.y - e[0]!.y, e[1]!.x - e[0]!.x);
    expect(Math.cos(ang - (Math.PI + 0.1))).toBeCloseTo(1, 4);
    expect(Math.hypot(e[1]!.x - e[0]!.x, e[1]!.y - e[0]!.y)).toBeCloseTo(2, 2);
  });
});

describe('fillLiftWedges: Keil zwischen Aufzug und verkanteter Kernwand wird Kernwand', () => {
  // Aufzug 2 × 3 m mit der Unterkante auf der Innenfläche einer Kernwand (Achse y = −0,125, 0,25 m stark); die Wand um Δ um die
  // linke Aufzugsecke gedreht (Eckkern im Gelenk: Kerninneres in der einen, Wand in der anderen Lage)
  const lift = rect(1, 0, 3, 3);
  const stair = rect(3, 0, 6, 4);
  const wallAt = (delta: number): FloorPlanVariantDTO['walls'][number] => {
    const r = (q: P): P => ({ x: 1 + (q.x - 1) * Math.cos(delta) - q.y * Math.sin(delta), y: (q.x - 1) * Math.sin(delta) + q.y * Math.cos(delta) });
    return { a: r({ x: -1, y: -0.125 }), b: r({ x: 7, y: -0.125 }), thicknessM: 0.25, kind: 'core' };
  };
  const base = (delta: number): FloorPlanVariantDTO => variant({ cores: [{ stair, landing: rect(3, 4, 6, 5.5), lift }], walls: [wallAt(delta)], drawing: [{ s: 'core', k: 'poly', p: stair }] });
  it('Wand um −0,1 rad gedreht: Keil von der Aufzugsecke bis an die Wandfläche, an der anderen Ecke ≈ 2 · tan 0,1 breit', () => {
    const v = fillLiftWedges(base(-0.1));
    const added = v.drawing!.filter((d) => d.s === 'wallCore');
    expect(added).toHaveLength(1);
    const ring = added[0]!.p;
    // Keil unter der Aufzugsunterkante (y ≤ 0), längs der ganzen Kante, Fläche ½ · 2 · 2 tan 0,1
    expect(Math.max(...ring.map((q) => q.y))).toBeCloseTo(0, 3);
    expect(Math.min(...ring.map((q) => q.y))).toBeCloseTo(-2 * Math.tan(0.1), 2);
    expect(area(ring)).toBeCloseTo(2 * Math.tan(0.1), 2);
  });
  it('Wand um +0,1 rad gedreht: der Aufzug ragt dort in die Wand, kein Keil (die Wand deckt ihn)', () => {
    const v = base(0.1);
    expect(fillLiftWedges(v)).toBe(v);
  });
  it('parallele Wand, Aufzug ohne Kontakt oder rechtwinkliger Plan: unverändert', () => {
    const par = base(0);
    expect(fillLiftWedges(par)).toBe(par);
    const off = variant({ cores: [{ stair, landing: rect(3, 4, 6, 5.5), lift: rect(1, 1, 3, 4) }], walls: [wallAt(-0.1)], drawing: [{ s: 'core', k: 'poly', p: stair }] });
    expect(fillLiftWedges(off)).toBe(off);
  });
});

describe('ausgelieferter Plan (placeDTO): Eckkern mit Stichflur', () => {
  type Fx = { input: Record<string, unknown>; frame: BlockFrame; skew: SkewBend[] };
  const fx = (p: string): Fx => JSON.parse(readFileSync(fileURLToPath(new URL(`../../test/fixtures/${p}`, import.meta.url)), 'utf8'));
  it('Ecke 96° (a-O-96-70x70 B6): rechtwinklig und zurückgedreht je Kern eine Podestfläche, Fläche = Podest + Stichflur', () => {
    const f = fx('eckMatrix/a-O-96-70x70-b6.skew.json');
    resetDeriveMemo();
    const accept = skewAcceptor(f.frame, f.skew);
    const res = generate({ ...f.input, pipeline: 'v2' } as never, { caches: newCaches(), ...(accept ? { accept } : {}) } as never);
    const raw = resultToDTO(res, IDENTITY_FRAME, { buildingId: '', blockIndex: 0, attribution: null, maxVariants: 3 });
    const before = raw.variants[0]!.circulation.filter((c) => c.kind === 'LANDING');
    expect(before.length, 'Fall ohne Stichflur – Testfall prüfen').toBeGreaterThan(1);
    const sum = before.reduce((s, c) => s + area(c.polygon), 0);
    for (const placed of [placeDTO<FloorPlanDTO>(raw, f.frame), placeDTO<FloorPlanDTO>(raw, f.frame, f.skew)]) {
      expect(placed.variants.length).toBeGreaterThan(0);
      for (const v of placed.variants) {
        // gezeichnete Podestflächen: je Kern genau eine (in den Stufen 1–3 steht in der Erschließung zusätzlich die Kernhülle)
        const landings = v.circulation.filter((c) => c.kind === 'LANDING' && v.drawing!.some((d) => d.s === 'core' && d.k === 'poly' && d.p === c.polygon));
        expect(landings).toHaveLength(v.cores.length);
        // zurückgedreht nimmt der Kern den Keil der Ecke auf (hier rund 2 m²); rechtwinklig ist die Fläche exakt die Summe
        expect(Math.abs(area(landings[0]!.polygon) - sum)).toBeLessThan(v.skewStage ? 3 : 0.01);
        // in der Zeichnung genau eine Fläche mit diesem Umriss
        expect(v.drawing!.filter((d) => d.s === 'core' && d.k === 'poly' && d.p === landings[0]!.polygon)).toHaveLength(1);
      }
    }
  }, 900_000);
});
