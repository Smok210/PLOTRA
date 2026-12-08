import { describe, expect, it } from 'vitest';
import type { FpVariant } from './floorPlanDto';
import { AXIS_M, axisPhase, groundFloorBlock, groundFloorPlan, groundNeeds, MAILBOX_ROWS, wingsOf, type GroundFloorNeeds } from './groundFloorPlan';

const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const wall = (x: number, y0: number, y1: number) => ({ a: { x, y: y0 }, b: { x, y: y1 }, thicknessM: 0.24, kind: 'party' as const });

/** Zweispänner 30 × 12,5 m: Kern an der Straße (y = 0) bei x 13,0–17,5, Wohnungstrennwände bei 7,5 / 13 / 17,5 / 22,6 m */
function variant(): FpVariant {
  return {
    key: 'k', rank: 1, aborted: false,
    outline: rect(0, 0, 30, 12.5),
    units: [],
    walls: [wall(7.5, 0, 12.5), wall(13, 5, 12.5), wall(17.5, 5, 12.5), wall(22.6, 0, 12.5), { a: { x: 0, y: 0 }, b: { x: 30, y: 0 }, thicknessM: 0.36, kind: 'outer' }],
    doors: [], windows: [],
    cores: [{ stair: rect(13, 0, 15.6, 5), landing: rect(15.6, 0, 17.5, 3.2), lift: rect(15.6, 3.2, 17.5, 5) }],
    shafts: [rect(12.4, 4, 13, 5)],
    circulation: [], metrics: { bgfM2: 375, wohnflaecheM2: 300, effizienz: 0.8, wohnungen: 4, mix: {} }, grade: 'A', findings: [], conform: true,
  } as unknown as FpVariant;
}
const NO_BASEMENT: GroundFloorNeeds = { units: 16, below: { technical: false, bikes: false, waste: false }, storageMissing: 4, garage: false };
const WITH_BASEMENT: GroundFloorNeeds = { units: 16, below: { technical: true, bikes: true, waste: false }, storageMissing: 0, garage: true };
const kinds = (g: ReturnType<typeof groundFloorBlock>) => new Set(g!.rooms.map((r) => r.kind));
const xs = (r: [number, number][]) => r.map((p) => p[0]);

describe('Erdgeschoss mit Gewerbe (Dok. 96 Stufe 1)', () => {
  it('Achsphase: möglichst viele Querwände auf 7,50-m-Achsen', () => {
    expect(axisPhase([7.5, 15, 22.5], 30, 7.5)).toBeCloseTo(0, 6);
    expect(axisPhase([3.75, 11.25, 18.75], 30, 7.5)).toBeCloseTo(3.75, 6);
  });

  it('Nebenräume nur, soweit das Untergeschoss sie nicht hat', () => {
    expect(groundNeeds(NO_BASEMENT).map((x) => x.kind)).toEqual(['waste', 'bike', 'pram', 'utility', 'technical', 'storage']);
    expect(groundNeeds(WITH_BASEMENT).map((x) => x.kind)).toEqual(['waste', 'pram']);
  });

  it('Eingangsband mit Foyer, Briefkästen und Nebenräumen am Kern; Gewerbe daneben; Band endet auf einer Feldlinie', () => {
    const g = groundFloorBlock(variant(), WITH_BASEMENT)!;
    expect(g).not.toBeNull();
    expect(kinds(g)).toEqual(new Set(['foyer', 'waste', 'pram', 'commercial', 'sanitary', ...(g.rooms.some((r) => r.kind === 'storage') ? ['storage' as const] : [])]));
    // Briefkästen: 16 WE → 4 Spalten à 5 Fächer
    expect(g.mailboxes[0]!.columns).toBe(Math.ceil(16 / MAILBOX_ROWS));
    // Haus- und Hofeingang, Ladeneingänge zur Straße
    expect(g.doors.filter((d) => d.kind === 'house')).toHaveLength(1);
    expect(g.doors.filter((d) => d.kind === 'court')).toHaveLength(1);
    const shops = g.rooms.filter((r) => r.kind === 'commercial');
    expect(shops.length).toBe(2);
    expect(g.doors.filter((d) => d.kind === 'shop')).toHaveLength(2);
    // Band: von der Kernkante bis zu einer Feldlinie (Vielfaches von 3,75 m ab der Achsphase)
    const right = shops.map((r) => Math.min(...xs(r.ring as [number, number][]))).find((x) => x > 15)!;
    expect(Math.abs(right / (AXIS_M / 2) - Math.round(right / (AXIS_M / 2)))).toBeLessThan(1e-6);
    // Gewerbe + Band + Kern mit Schacht (12,4–17,5 × 0–5 m) = ganzer Abschnitt
    // lückenlos (Nutzer 05.12.2026): Räume + Treppe, Podest, Aufzug, Schacht = ganzer Abschnitt, keine Restfläche
    // (Fugen und schmale Reste neben Treppe und Schacht zählen seit 08.12.2026 zum Kern)
    const total = g.rooms.reduce((s, r) => s + r.area, 0);
    const shoelace = (r: readonly (readonly number[])[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0]! * q[1]! - q[0]! * p[1]!; }, 0) / 2);
    const core = [...g.stairs, ...g.landings, ...g.lifts, ...g.shafts].reduce((s, r) => s + shoelace(r), 0);
    // (Schächte zeichnet das EG nicht, Nutzer 08.12.2026: ihre Fläche gehört zum Raum daneben)
    expect(g.shafts).toHaveLength(0);
    expect(core).toBeGreaterThanOrEqual(2.6 * 5 + 1.9 * 3.2 + 1.9 * 1.8 - 0.01);
    expect(core).toBeLessThan(5.1 * 5 + 0.01);
    expect(total + core).toBeCloseTo(30 * 12.5, 1);
    expect(g.holeM2).toBeLessThan(0.05);
    // Wände: Trennwände zwischen den Räumen; jeder Nebenraum mit Tür
    expect(g.partitions.filter((w) => w.kind === 'partition').length).toBeGreaterThan(4);
    const anc = g.rooms.filter((r) => ['waste', 'pram', 'storage'].includes(r.kind));
    expect(g.doors.filter((d) => d.kind === 'inner').length).toBeGreaterThanOrEqual(anc.length);
  });

  it('Stützen auf den Achsen im Gewerbe, Abfangträger unter der Wand neben der Achse', () => {
    const g = groundFloorBlock(variant(), WITH_BASEMENT)!;
    expect(g.columns.length).toBeGreaterThan(0);
    // Wand bei 7,5 m auf der Achse; 13 und 17,5 liegen im Eingangsband, 22,6 auf seiner Kante (Feldlinie 22,5)
    expect(g.walls.onAxis).toBe(1);
    expect(g.beams).toHaveLength(0);
    const v = variant();
    v.walls.push(wall(25.4, 0, 12.5));
    const g2 = groundFloorBlock(v, WITH_BASEMENT)!;
    expect(g2.beams).toHaveLength(1);
    expect(g2.beams[0]!.a[0]).toBeCloseTo(25.4, 6);
    // innere Stützenreihen ±3,0 m von der Hausmitte
    expect(g.axes.filter((a) => /^[A-Z]$/.test(a.label)).map((a) => a.a[1])).toEqual([12.5 / 2 - 3, 12.5 / 2 + 3]);
  });

  it('ohne Keller: Hausanschluss, Technik, Fahrrad- und Abstellräume im Erdgeschoss', () => {
    const g = groundFloorBlock(variant(), NO_BASEMENT)!;
    for (const k of ['utility', 'technical', 'bike', 'storage'] as const) expect(kinds(g).has(k), k).toBe(true);
    const plan = groundFloorPlan([{ blockIndex: 0, variant: variant() }], NO_BASEMENT)!;
    const plan2 = groundFloorPlan([{ blockIndex: 0, variant: variant() }], WITH_BASEMENT)!;
    expect(plan.commercialM2).toBeLessThanOrEqual(plan2.commercialM2);
    const assigned = (p: typeof plan) => p.blocks[0]!.rooms.filter((r) => r.kind !== 'commercial' && r.kind !== 'sanitary' && r.kind !== 'foyer' && r.label !== 'Ancillary room').reduce((s, r) => s + r.area, 0);
    expect(assigned(plan)).toBeGreaterThan(assigned(plan2) + 40);
    expect(plan.unplacedM2).toBe(0);
    // je Raumart ein Raum (nicht über zwei Zonen verteilt)
    const counts = new Map<string, number>();
    for (const r of plan.blocks[0]!.rooms) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
    for (const k of ['utility', 'technical', 'bike', 'pram', 'waste'] as const) expect(counts.get(k), k).toBe(1);
  });

  it('Winkel mit Eckkern: zwei Flügel, Eingangsband nur im Flügel des Kerns, Kern im anderen Flügel ausgespart', () => {
    // L: 30 × 12 m unten, 12 × 18 m Arm nach oben; Kern in der Innenecke (x 12–16,5, y 7–12)
    const v = variant();
    v.outline = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 12 }, { x: 12, y: 12 }, { x: 12, y: 30 }, { x: 0, y: 30 }];
    v.cores = [{ stair: rect(12, 7, 14.6, 12), landing: rect(14.6, 7, 16.5, 10.2), lift: rect(14.6, 10.2, 16.5, 12) }] as FpVariant['cores'];
    v.shafts = [];
    v.walls = [wall(22.5, 0, 12)];
    const wings = wingsOf(v);
    expect(wings).toHaveLength(2);
    expect(wings.reduce((s, w) => s + w.cores.length, 0)).toBe(1);
    const g = groundFloorBlock(v, WITH_BASEMENT)!;
    expect(g.rooms.filter((r) => r.kind === 'foyer')).toHaveLength(1);
    expect(g.mailboxes).toHaveLength(1);
    expect(g.rooms.filter((r) => r.kind === 'commercial').length).toBeGreaterThanOrEqual(2);
    // keine Raumfläche über dem Kern
    const inCore = (p: [number, number]) => p[0] > 12.05 && p[0] < 16.45 && p[1] > 7.05 && p[1] < 11.95;
    for (const r of g.rooms) {
      const c: [number, number] = [r.ring.reduce((s, p) => s + p[0], 0) / r.ring.length, r.ring.reduce((s, p) => s + p[1], 0) / r.ring.length];
      expect(inCore(c), r.kind).toBe(false);
    }
  });

  it('Tiefgarage: Stellplätze, die eine Stütze berühren, werden gezählt', async () => {
    const { garageColumnClashes } = await import('./groundFloorOf');
    const sq = (x: number, y: number, h = 0.15): [number, number][] => [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]];
    const spot = (x0: number): [number, number][] => [[x0, 0], [x0 + 2.5, 0], [x0 + 2.5, 5], [x0, 5]];
    // Stützen auf 7,5 m: Plätze 0–2,5 | 2,5–5 | 5–7,5 | 7,5–10 → Stütze bei 7,5 berührt zwei Plätze
    expect(garageColumnClashes([sq(7.5, 4)], [spot(0), spot(2.5), spot(5), spot(7.5)])).toBe(2);
    expect(garageColumnClashes([sq(7.5, 6)], [spot(0), spot(5)])).toBe(0);
  });
});

