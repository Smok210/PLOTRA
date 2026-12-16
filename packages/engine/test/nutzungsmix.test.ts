// Nutzungsmix (Dok. 125 Stufe 4): je Haus eine Nutzung nach Mix und Straßenlage, Statistik je Nutzung aus den Geschossen
import { describe, expect, it } from 'vitest';
import { activeMix, assignUses, mixShares, type MixHouse } from '../src/useMix.js';

describe('Nutzungsmix: Vergabe je Haus', () => {
  it('aktiv nur mit zwei Nutzungen, ohne Halle, Anteile normiert', () => {
    expect(activeMix({})).toBeNull();
    expect(activeMix({ useMix: [{ use: 'apartments', share: 100 }] })).toBeNull();
    expect(activeMix({ useMix: [{ use: 'apartments', share: 60 }, { use: 'logistics', share: 40 }] })).toBeNull();
    const m = activeMix({ useMix: [{ use: 'apartments', share: 60 }, { use: 'office', share: 40 }] })!;
    expect(m.map((x) => x.use)).toEqual(['apartments', 'office']);
    expect(m[1]!.share).toBeCloseTo(0.4);
  });
  it('Büro an die Straße, Wohnen in den Hof, Mix auf 10 Punkte', () => {
    const houses: MixHouse[] = [
      { gfa: 3000, exposure: 1, point: false },
      { gfa: 3000, exposure: 0, point: false },
      { gfa: 2000, exposure: 0.2, point: false },
      { gfa: 2000, exposure: 0.9, point: false },
    ];
    const mix = activeMix({ useMix: [{ use: 'apartments', share: 60 }, { use: 'office', share: 40 }] })!;
    const uses = assignUses(houses, mix);
    expect(uses[0]).toBe('office');
    expect(uses[1]).toBe('apartments');
    const sh = mixShares(houses, uses);
    expect(Math.abs((sh.get('office') ?? 0) - 0.4)).toBeLessThanOrEqual(0.1);
  });
  it('Punkthaus bleibt Wohnen, Hotel an die Straße', () => {
    const houses: MixHouse[] = [
      { gfa: 2500, exposure: 1, point: true },
      { gfa: 2500, exposure: 0.8, point: false },
      { gfa: 5000, exposure: 0.1, point: false },
    ];
    const mix = activeMix({ useMix: [{ use: 'apartments', share: 70 }, { use: 'hotel', share: 30 }] })!;
    const uses = assignUses(houses, mix);
    expect(uses[0]).toBe('apartments');
    expect(uses[1]).toBe('hotel');
  });
  it('viele Häuser: gierig, Anteil getroffen', () => {
    const houses: MixHouse[] = Array.from({ length: 14 }, (_, i) => ({ gfa: 1000, exposure: i / 13, point: false }));
    const mix = activeMix({ useMix: [{ use: 'apartments', share: 50 }, { use: 'office', share: 50 }] })!;
    const uses = assignUses(houses, mix);
    expect(Math.abs((mixShares(houses, uses).get('office') ?? 0) - 0.5)).toBeLessThanOrEqual(0.1);
    expect(uses[13]).toBe('office');
    expect(uses[0]).toBe('apartments');
  });
});

describe('Nutzungsmix im Generator', () => {
  const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -50, y: -35 }, { x: 50, y: -35 }, { x: 50, y: 35 }, { x: -50, y: 35 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { streets: [{ a: 0, half: 10 }] } };
  const run = async (mix: { use: string; share: number }[], v: number) => {
    const { generateOnParcel, buildingTotals, floorUsesOf } = await import('../src/index.js');
    const inputs = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3 }, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, useMix: mix, ensembleVariant: v };
    const res = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], contextBuildings: [], seed: 0, variation: 0, deferGarage: true } as never);
    const bs = res.plotraObjects.filter((o: { type: string }) => o.type === 'building') as never[];
    const gfa = bs.reduce((s: number, b: never) => s + (buildingTotals(b).gfa ?? 0), 0);
    // Anteil je Nutzung aus den Obergeschossen (Gewicht der Geschossflächen), wie die Statistik
    const w = new Map<string, number>();
    for (const b of bs) for (const u of floorUsesOf(b)) if (u.floor > 0) w.set(u.use, (w.get(u.use) ?? 0) + u.weight);
    const tot = [...w.values()].reduce((s, x) => s + x, 0) || 1;
    return { res, bs, far: gfa / 7000, share: (u: string) => (w.get(u) ?? 0) / tot };
  };
  for (const [second, v] of [['office', 1], ['office', 2], ['hotel', 1], ['hotel', 3]] as const)
    it(`Wohnen 60 % + ${second} 40 %, Angebot ${v}: rechtmäßig, beide Nutzungen, Grundrisse`, async () => {
      const { res, bs, far, share } = await run([{ use: 'apartments', share: 60 }, { use: second, share: 40 }], v);
      expect(bs.length).toBeGreaterThan(1);
      expect(res.messages.some((m: { message: string }) => /still violate/.test(m.message))).toBe(false);
      expect(Math.abs(far - 1.6)).toBeLessThan(0.1);
      expect(share(second)).toBeGreaterThan(0.15);
      expect(share('apartments')).toBeGreaterThan(0.25);
      for (const b of bs as { detailing: { type: string } }[]) expect(b.detailing.type).toBe('detailed');
    }, 120_000);
});

// Dok. 125 Stufe 5: ein Raumprogramm, kleiner als die Zone, wird ein Nutzungsmix; die Zonierung stapelt nur in die Abschnitte
// der Programmnutzung (Prüfort Kita + Wohnen)
describe('Raumprogramm als Anteil der Zone (Kita + Wohnen)', () => {
  it('Kita-Programm auf 100 × 70 m bei GFZ 1,6: Mix, Kita-Abschnitte tragen das Programm, Wohnen den Rest', async () => {
    const { KITA } = await import('./fixtures/raumprogramme.js');
    const { parseProgramTable, confirmEdges, suggestEdges, programSums } = await import('../src/program.js');
    const { programMix, programFloors, stackProgram, PROGRAM_MIX_MAX } = await import('../src/zoning.js');
    const { generateOnParcel, floorUsesOf } = await import('../src/index.js');
    const p = confirmEdges(suggestEdges(parseProgramTable(KITA).program));
    expect(p.nutzung).toBe('civic');
    const mix = programMix(p, 7000, 1.6)!;
    expect(mix).not.toBeNull();
    expect(mix[0]!.use).toBe('apartments');
    expect(mix[1]!.use).toBe('civic');
    // fast ganze Zone: kein Mix (bisheriger Baukörper)
    expect(programMix(p, (programSums(p).nuf * 1.05) / 0.7 / 1.6 / PROGRAM_MIX_MAX * 0.9, 1.6)).toBeNull();
    const zone = { id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -50, y: -35 }, { x: 50, y: -35 }, { x: 50, y: 35 }, { x: -50, y: 35 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { streets: [{ a: 0, half: 10 }] } };
    for (const v of [1, 2]) {
      const res = generateOnParcel({ generativeZone: zone, inputs: { setbackRules: { enabled: true, factor: 0.4, minDepth: 3 }, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, groundFloorUse: 'apartments', useMix: mix, ensembleVariant: v }, plotraObjects: [], contextBuildings: [], seed: 0, variation: 0, deferGarage: true } as never);
      const bs = res.plotraObjects.filter((o: { type: string }) => o.type === 'building') as never[];
      const civic = bs.filter((b) => floorUsesOf(b).some((u) => u.use === 'civic'));
      expect(civic.length, `Angebot ${v}`).toBeGreaterThan(0);
      expect(bs.some((b) => floorUsesOf(b).some((u) => u.use === 'apartments'))).toBe(true);
      // Stapel nur in den Kita-Geschossen: weniger Platz als alle Häuser zusammen, aber genug für das Programm
      const own = programFloors(civic, 'civic');
      const all = programFloors(bs);
      const sum = (f: { nuf: number }[]) => f.reduce((t, x) => t + x.nuf, 0);
      expect(sum(own)).toBeLessThan(sum(all) * 0.6);
      expect(sum(own)).toBeGreaterThan(programSums(p).nuf * 0.8);
      const st = stackProgram(p, own);
      expect(st.unplaced.length).toBe(0);
      // Programm → Grundriss nur in den Kita-Abschnitten: Soll-Ist wie im Prüfstand N6
      const { planProgram } = await import('../src/programPlan.js');
      const plan = planProgram(p, civic.map((b: { id: string; detailing: { meshDatas: never } }) => ({ id: b.id, meshDatas: b.detailing.meshDatas })), st.floorOf);
      expect(plan.unplaced.length, `Angebot ${v}`).toBe(0);
      expect(plan.share).toBeGreaterThanOrEqual(0.9);
    }
  }, 120_000);
});
