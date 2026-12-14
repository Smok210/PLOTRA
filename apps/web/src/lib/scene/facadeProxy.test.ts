import { describe, expect, it } from 'vitest';
import { emptyRecord, PROXY_ORDER, proxyHash, proxyLayout, simpleFacade } from './facade3d';
import { orderOf } from './facadeOrders';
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

  it('Achsraster selbst ohne Balkone; die Standardordnung setzt sie im Muster (Nutzer 14.12.2026)', () => {
    const l = proxyLayout(edges(ring(60, 12)), 'haus-7')!;
    expect(l.proxy).toBe(true);
    expect(l.freisitze).toEqual([]);
    expect(orderOf(PROXY_ORDER)).not.toBeNull();
    const rec = emptyRecord(resolveDesign(null));
    simpleFacade(ring(30, 12), [3, 3, 3, 3, 3], true, { seed: 'v', record: rec });
    // vor jedem Balkon eine Fenstertür (Balkone selbst zeichnet composeFacade ohne eigenes Symbol nicht auf)
    const balc = rec.openings.filter((o) => o.kind === 'french');
    expect(balc.length).toBeGreaterThan(0);
    // nur Regelgeschosse (nicht EG, nicht oberstes)
    expect(balc.every((o) => o.floorZ > 1 && o.floorZ < 11)).toBe(true);
    // mit eigener Ordnung gilt deren Muster: die Lochfassade „calm“ hat keine Balkone
    const r2 = emptyRecord(resolveDesign({ order: 'calm' }));
    simpleFacade(ring(30, 12), [3, 3, 3, 3, 3], true, { seed: 'v', record: r2, design: resolveDesign({ order: 'calm' }) });
    expect(r2.openings.filter((o) => o.kind === 'french').length).toBe(0);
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
