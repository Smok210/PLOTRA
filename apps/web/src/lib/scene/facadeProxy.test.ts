import { describe, expect, it } from 'vitest';
import { emptyRecord, proxyHash, proxyLayout, simpleFacade } from './facade3d';
import { resolveDesign } from './facadeDesign';
import type { PtM } from '../workspace/floorPlanDto';

const ring = (w: number, h: number): PtM[] => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h }
];
const edges = (r: PtM[]) => r.map((q, i) => [q, r[(i + 1) % r.length]!] as [PtM, PtM]);

describe('Proxy-Fassade ohne Grundriss (Dok. 85 §3)', () => {
  it('Achsraster: round(L / 3 m) Achsen je Fläche, gestreckt, mit einem Hauseingang an der längsten Fläche', () => {
    const l = proxyLayout(edges(ring(30, 12)), 'b1')!;
    expect(l).not.toBeNull();
    // 30 m → 10 Achsen (×2), 12 m → 4 Achsen (×2) = 28 Achsen, eine davon Eingang
    expect(l.cores).toHaveLength(1);
    expect(l.openings.length).toBe(27);
    const core = l.cores[0]!;
    expect(Math.abs(core.b.x - core.a.x)).toBeCloseTo(1.4, 6);
    // Fenster liegen mittig in ihrer Achse (30 m / 10 = 3 m): erste Achse der Südfläche bei 1,5 m
    const south = l.openings.filter((o) => Math.abs(o.a.y) < 1e-6).sort((a, b) => a.a.x - b.a.x);
    expect((south[0]!.a.x + south[0]!.b.x) / 2).toBeCloseTo(1.5, 6);
    // Normalen zeigen nach außen
    expect(south.every((o) => o.n.y < 0)).toBe(true);
  });

  it('Balkone stabil je Achse (gleicher Seed = gleiche Lage), nie an den Enden einer Fläche', () => {
    const a = proxyLayout(edges(ring(60, 12)), 'haus-7')!;
    const b = proxyLayout(edges(ring(60, 12)), 'haus-7')!;
    expect(a.freisitze).toEqual(b.freisitze);
    expect(a.freisitze.length).toBeGreaterThan(0);
    for (const f of a.freisitze) {
      const c = (f.a.x + f.b.x) / 2;
      if (Math.abs(f.n.y) > 0.5) expect(c).toBeGreaterThan(3); // nicht in der ersten/letzten Achse
    }
    // vor jedem Balkon ein bodentiefes Fenster
    expect(a.openings.filter((o) => o.kind === 'french').length).toBe(a.freisitze.length);
    expect(proxyHash('x')).toBeGreaterThanOrEqual(0);
    expect(proxyHash('x')).toBeLessThan(1);
  });

  it('kurze Flächen (< 1,2 m) bleiben ohne Öffnung', () => {
    const l = proxyLayout(edges(ring(1, 1)), 's');
    expect(l).toBeNull();
  });

  it('einfaches Volumen bekommt Fenster in der Wandschicht; mit proxy: false bleibt es geschlossen', () => {
    const rec = () => emptyRecord(resolveDesign(null));
    const r1 = rec();
    simpleFacade(ring(20, 10), [3, 3, 3], true, { seed: 'v', record: r1 });
    expect(r1.openings.length).toBeGreaterThan(20);
    const r2 = rec();
    simpleFacade(ring(20, 10), [3, 3, 3], true, { seed: 'v', record: r2, proxy: false });
    expect(r2.openings.length).toBe(0);
  });
});

describe('proxyHash', () => {
  it('verteilt ähnliche Schlüssel gleichmäßig (Balkone ballen sich nicht)', () => {
    const v = Array.from({ length: 400 }, (_, k) => proxyHash(`b#0|${k % 4}|${k >> 2}`));
    const share = v.filter((x) => x < 0.2).length / v.length;
    expect(share).toBeGreaterThan(0.12);
    expect(share).toBeLessThan(0.28);
    // je Fläche (gleiches fi) streuen die Werte über den ganzen Bereich
    for (let fi = 0; fi < 4; fi++) {
      const f = Array.from({ length: 30 }, (_, k) => proxyHash(`b#0|${fi}|${k}`));
      expect(Math.max(...f) - Math.min(...f)).toBeGreaterThan(0.6);
    }
  });
});

describe('Hotel/Wohnheim-Fassade (Dok. 121)', () => {
  it('Lochfenster je Zimmerachse, keine Balkone', async () => {
    const l = proxyLayout(edges(ring(36, 16.5)), 'h1', { bay: 3.6, balconyShare: 0 })!;
    expect(l.freisitze).toHaveLength(0);
    const south = l.openings.filter((o) => Math.abs(o.a.y) < 1e-6);
    expect(south.length).toBe(9); // 36 m / 3,6 m = 10 Achsen, eine davon Hauseingang
    const { lodgingFacadeOf } = await import('./officeFacade');
    const b = (fn: string, axis?: number) => ({ type: 'building', footprint: { type: 'polygon', polygon: ring(36, 16.5) }, detailing: { type: 'basic', floors: [0, 1, 2].map(() => ({ height: 3.2, functionId: fn })) }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, properties: axis ? { lodgingAxis: axis } : {} });
    expect(lodgingFacadeOf(b('hotel'))).toEqual({ axis: 3.6 });
    expect(lodgingFacadeOf(b('student', 2.9))).toEqual({ axis: 2.9 });
    expect(lodgingFacadeOf(b('apartments'))).toBeNull();
  });
});

describe('Hotel/Wohnheim: Fenster aus den Zimmern (unabhängige Prüfung 15.12.2026)', () => {
  it('jedes Zimmerfenster liegt auf seiner Außenfläche, auch bei breiter Achse', async () => {
    const { roomWindowLayout } = await import('./facade3d');
    const R = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 13 }, { x: 0, y: 13 }];
    const edges = R.map((q, i) => [q, R[(i + 1) % 4]!] as [typeof q, typeof q]);
    // Achsen 3,6 / 3,6 / 4,4 (barrierefrei) an der Südseite, eins an der Nordseite
    const wins = [1.8, 5.4, 9.4].map((x) => ({ at: { x, y: 0 }, dir: { x: 1, y: 0 }, width: 1.4 })).concat([{ at: { x: 20, y: 13 }, dir: { x: -1, y: 0 }, width: 1.4 }]);
    const l = roomWindowLayout(edges, wins)!;
    expect(l.openings.length).toBe(4);
    const mids = l.openings.map((o) => ({ x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 })).sort((a, b) => a.y - b.y || a.x - b.x);
    expect(mids.map((m) => Math.round(m.x * 10) / 10)).toEqual([1.8, 5.4, 9.4, 20]);
    expect(l.cores.length).toBe(1);
  });
});
