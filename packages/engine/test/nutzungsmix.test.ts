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
  const run = async (mix: { use: string; share: number }[], v: number, extra: Record<string, unknown> = {}) => {
    const { generateOnParcel, buildingTotals, floorUsesOf } = await import('../src/index.js');
    const inputs = { setbackRules: { enabled: true, factor: 0.4, minDepth: 3 }, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 3, averageNumberOfFloorsMax: 7, useMix: mix, ensembleVariant: v, ...extra };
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
      // Platz 2 = Einzeltypologie: seit dem Staffelgeschoss im Generator (Dok. 126) auch ein großer Baukörper mit beiden Nutzungen
      if (v !== 2) expect(bs.length).toBeGreaterThan(1);
      expect(res.messages.some((m: { message: string }) => /still violate/.test(m.message))).toBe(false);
      expect(Math.abs(far - 1.6)).toBeLessThan(0.1);
      expect(share(second)).toBeGreaterThan(0.15);
      expect(share('apartments')).toBeGreaterThan(0.25);
      for (const b of bs as { detailing: { type: string } }[]) expect(b.detailing.type).toBe('detailed');
    }, 120_000);
  // Dok. 132 §6: Anordnung „Ensemble“ – je Gebäude eine Nutzung in den Obergeschossen, jede Nutzung in eigenen Häusern
  const ogUses = (b: never) => new Set(floorUsesOfSync(b).filter((u) => u.floor > 0).map((u) => u.use));
  let floorUsesOfSync: (b: never) => { floor: number; use: string; weight: number }[];
  for (const [mix, v] of [
    [[{ use: 'apartments', share: 60 }, { use: 'office', share: 40 }], 0],
    [[{ use: 'apartments', share: 60 }, { use: 'office', share: 40 }], 1],
    [[{ use: 'apartments', share: 60 }, { use: 'hotel', share: 25 }, { use: 'civic', share: 15 }], 0],
  ] as const)
    it(`Ensemble ${mix.map((m) => `${m.use} ${m.share}`).join(' + ')}, Angebot ${v}: je Gebäude eine Nutzung`, async () => {
      floorUsesOfSync = (await import('../src/index.js')).floorUsesOf as never;
      const { res, bs, share } = await run(mix as never, v, { useLayout: 'ensemble' });
      expect(bs.length).toBeGreaterThan(1);
      for (const b of bs) expect([...ogUses(b)].length).toBe(1);
      const missed = res.messages.some((m: { message: string }) => /^Use programme:/.test(m.message));
      // jede Nutzung vorhanden – oder die Meldung, dass das Programm nicht in getrennte Häuser passt
      if (!missed) for (const m of mix) expect(share(m.use)).toBeGreaterThan(0.05);
      expect(res.messages.some((m: { message: string }) => /still violate/.test(m.message))).toBe(false);
    }, 180_000);
  it('Sockel: zweite Nutzung im EG aller Häuser, oben Wohnen', async () => {
    const { floorUsesOf } = await import('../src/index.js');
    const { bs } = await run([], 0, { useLayout: 'podium', podiumUse: 'gastro' });
    expect(bs.length).toBeGreaterThan(0);
    for (const b of bs) {
      const us = floorUsesOf(b);
      expect(us.filter((u) => u.floor === 0).every((u) => u.use === 'gastro')).toBe(true);
      expect(us.filter((u) => u.floor > 0).every((u) => u.use === 'apartments')).toBe(true);
    }
  }, 120_000);
});
