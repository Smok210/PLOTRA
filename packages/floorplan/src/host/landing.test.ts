import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, IDENTITY_FRAME, newCaches, placeDTO, resetDeriveMemo, resultToDTO, skewAcceptor, type BlockFrame, type FloorPlanDTO, type FloorPlanVariantDTO, type SkewBend } from '@/host';
import { extendLiftWalls, fitLiftsToSlantedWalls, mergeLandings } from './landing';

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

describe('fitLiftsToSlantedWalls: schräge Kernwand wird Schachtwand (Eckkern im Gelenk)', () => {
  // Aufzug 2 × 3 m mit der Unterkante auf der Innenfläche einer Kernwand (Achse y = −0,125, 0,25 m stark); die Wand um Δ um die
  // linke Aufzugsecke gedreht (Eckkern im Gelenk: Kerninneres in der einen, Wand in der anderen Lage). Schachtwände 0,2 m wie dto.ts.
  const lift = rect(1, 0, 3, 3);
  const stair = rect(3, 0, 6, 4);
  const rot = (delta: number) => (q: P): P => ({ x: 1 + (q.x - 1) * Math.cos(delta) - q.y * Math.sin(delta), y: (q.x - 1) * Math.sin(delta) + q.y * Math.cos(delta) });
  const wallAt = (delta: number): FloorPlanVariantDTO['walls'][number] => ({ a: rot(delta)({ x: -1, y: -0.125 }), b: rot(delta)({ x: 7, y: -0.125 }), thicknessM: 0.25, kind: 'core' });
  const shaftBottom = rect(1.2, 0, 2.8, 0.2);
  const shaftWalls = [rect(1, 0, 1.2, 3), rect(2.8, 0, 3, 3), shaftBottom, rect(1.2, 2.8, 2.8, 3)];
  const base = (delta: number, extra: Partial<FloorPlanVariantDTO> = {}): FloorPlanVariantDTO => variant({
    cores: [{ stair, landing: rect(3, 4, 6, 5.5), lift }],
    walls: [wallAt(delta), ...(extra.walls ?? [])],
    drawing: [{ s: 'core', k: 'poly', p: stair }, ...shaftWalls.map((p) => ({ s: 'wallCore' as const, k: 'poly' as const, p })), ...(extra.drawing ?? [])],
  });
  const has = (v: FloorPlanVariantDTO, r: readonly P[]): boolean => v.drawing!.some((d) => d.k === 'poly' && d.p.length === r.length && d.p.every((q, k) => Math.hypot(q.x - r[k]!.x, q.y - r[k]!.y) < 1e-9));
  it('Wand um −0,1 rad gedreht: eigene Schachtwand an der Wand entfällt, Seitenwand am offenen Ende läuft bis an die Wandfläche', () => {
    const v = fitLiftsToSlantedWalls(base(-0.1));
    expect(has(v, shaftBottom)).toBe(false);
    for (const r of shaftWalls.filter((r) => r !== shaftBottom)) expect(has(v, r)).toBe(true);
    const added = v.drawing!.slice(1 + shaftWalls.length - 1);
    expect(added).toHaveLength(1);
    const ring = added[0]!.p;
    // an der rechten Ecke (x = 3), 0,2 m breit, bis ≈ 2 · tan 0,1 unter die Aufzugskante
    expect(Math.max(...ring.map((q) => q.x))).toBeCloseTo(3, 3);
    expect(Math.min(...ring.map((q) => q.x))).toBeCloseTo(2.8, 2);
    expect(Math.min(...ring.map((q) => q.y))).toBeCloseTo(-2 * Math.tan(0.1) - 0.01, 2);
  });
  it('Wand um +0,05 rad: sie überdeckt die Schachtwand, die entfällt; keine Verlängerung nötig', () => {
    const v = fitLiftsToSlantedWalls(base(0.05));
    expect(has(v, shaftBottom)).toBe(false);
    expect(v.drawing).toHaveLength(1 + shaftWalls.length - 1);
  });
  it('Wand schneidet in den lichten Schacht (+0,1 rad über 2 m = 0,2 m), parallel oder ohne Kontakt: unverändert', () => {
    for (const v of [base(0.1), base(0)]) expect(fitLiftsToSlantedWalls(v)).toBe(v);
    const off = variant({ cores: [{ stair, landing: rect(3, 4, 6, 5.5), lift: rect(1, 1, 3, 4) }], walls: [wallAt(-0.1)], drawing: [{ s: 'core', k: 'poly', p: stair }] });
    expect(fitLiftsToSlantedWalls(off)).toBe(off);
  });
  it('Kern- oder Schachtwand, die kurz vor der schrägen Wand endet, wird bis an deren Achse verlängert (keine Kerbe)', () => {
    const side = { a: { x: 4, y: 0.3 }, b: { x: 4, y: 4 }, thicknessM: 0.1, kind: 'shaft' as const };
    const v = fitLiftsToSlantedWalls(base(-0.1, { walls: [side], drawing: [{ s: 'wallCore', k: 'poly', p: rect(3.875, 0.3, 4.125, 4) }] }));
    // Achse der Wand bei x = 4
    const a = wallAt(-0.1).a, b = wallAt(-0.1).b;
    const axisY = a.y + ((4 - a.x) / (b.x - a.x)) * (b.y - a.y);
    const inPoly = (p: P, r: readonly P[]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const pi = r[i]!, pj = r[j]!; if ((pi.y > p.y) !== (pj.y > p.y) && p.x < ((pj.x - pi.x) * (p.y - pi.y)) / (pj.y - pi.y) + pi.x) c = !c; } return c; };
    const ext = v.drawing!.filter((d) => d.k === 'poly' && inPoly({ x: 4, y: axisY + 0.01 }, d.p));
    expect(ext).toHaveLength(1);
    expect(inPoly({ x: 4, y: 0.29 }, ext[0]!.p)).toBe(true);
    expect(inPoly({ x: 3.9, y: axisY + 0.02 }, ext[0]!.p) && inPoly({ x: 4.1, y: axisY + 0.02 }, ext[0]!.p)).toBe(true);
  });
});

describe('fitLiftsToSlantedWalls: Ecke des Treppenhauses', () => {
  // wie oben: Aufzug 2 × 3 m, schräge Kernwand um −0,1 rad; links davon die senkrechte Treppenhauswand x = 0,5, deren Ende in der
  // schrägen Wand liegt. Ein Stück der schrägen Wand reicht über sie hinaus bis x = −0,1 (wie bis zur Dielenwand der Nachbarwohnung).
  const delta = -0.1;
  const rot = (q: P): P => ({ x: 1 + (q.x - 1) * Math.cos(delta) - q.y * Math.sin(delta), y: (q.x - 1) * Math.sin(delta) + q.y * Math.cos(delta) });
  const slant = { a: rot({ x: 0.5, y: -0.125 }), b: rot({ x: 7, y: -0.125 }), thicknessM: 0.25, kind: 'core' as const };
  const left = { a: { x: 0.5, y: 3 }, b: { x: 0.5, y: rot({ x: 0.5, y: -0.125 }).y }, thicknessM: 0.25, kind: 'core' as const };
  const piece = [rot({ x: -0.1, y: 0 }), rot({ x: 0.6, y: 0 }), rot({ x: 0.6, y: -0.25 }), rot({ x: -0.1, y: -0.25 })];
  const room = [rot({ x: -0.1, y: -0.25 }), rot({ x: 0.6, y: -0.25 }), rot({ x: 0.6, y: -2 }), rot({ x: -0.1, y: -2 })];
  const v0 = variant({
    cores: [{ stair: rect(3, 0, 6, 4), landing: rect(3, 4, 6, 5.5), lift: rect(1, 0, 3, 3) }],
    walls: [slant, left],
    units: [{ index: 0, unitType: '2Zi', woflvM2: 50, persons: 2, polygon: room, rooms: [{ type: 'DIELE', label: 'Diele', areaM2: 1.23, polygon: room }], freisitze: [] }] as unknown as FloorPlanVariantDTO['units'],
    drawing: [{ s: 'wallCore', k: 'poly', p: rect(1, 0, 1.2, 3) }, { s: 'wallCore', k: 'poly', p: rect(0.375, 0, 0.625, 3) }, { s: 'wallParty', k: 'poly', p: piece }],
  });
  it('die schräge Wand endet an der Außenfläche der senkrechten Wand; die Fläche dahinter geht an den Raum', () => {
    const v = fitLiftsToSlantedWalls(v0);
    const p = v.drawing!.find((d) => d.s === 'wallParty')!.p;
    expect(Math.min(...p.map((q) => q.x))).toBeGreaterThan(0.36);
    const rm = v.units[0]!.rooms[0]!;
    expect(rm.areaM2).toBeCloseTo(1.23 + 0.475 * 0.25, 1);
    expect(Math.max(...rm.polygon.map((q) => q.y))).toBeGreaterThan(-0.05);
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
        // zurückgedreht nimmt der Kern den Keil der Ecke auf (hier rund 2 m²)
        // rechtwinklig: Kerninneres rückt auf den Knoten der Außenschalen, der Kern wird tiefer (Dok. 82 §9 Punkt 8) – bis rund 1 m²
        expect(Math.abs(area(landings[0]!.polygon) - sum)).toBeLessThan(v.skewStage ? 3 : 1.2);
        // in der Zeichnung genau eine Fläche mit diesem Umriss
        expect(v.drawing!.filter((d) => d.s === 'core' && d.k === 'poly' && d.p === landings[0]!.polygon)).toHaveLength(1);
      }
    }
  }, 900_000);
});
