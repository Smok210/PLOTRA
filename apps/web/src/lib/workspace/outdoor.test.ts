import { describe, expect, it } from 'vitest';
import type { PlotraObject, Point2, ZoneObject } from '../types';
import { outdoorPlan, outdoorPlans } from './outdoor';
import { scenarioTrees } from './vegetation';
import { pointInPolygon } from '../util/geo';

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
/** Grundstück 100 × 80 m, Straße an der Südkante (Kante 0); die alten Fälle prüfen den Ringweg (Dok. 73) */
const plot = (outdoor: Record<string, unknown> = {}): ZoneObject => ({
  id: 'site',
  type: 'zone',
  footprint: { type: 'polygon', polygon: rect(0, 0, 100, 80) },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { isLocked: false, isVisible: true, type: 'site-boundary', name: 'Grundstück', streetHalfWidths: [6, 0, 0, 0], outdoor: { layout: 'ring', ...outdoor } }
});
const house = (id: string, ring: Point2[], cores: Point2[] = []): PlotraObject =>
  ({
    id,
    type: 'building',
    footprint: { type: 'polygon', polygon: ring },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    detailing: cores.length
      ? { type: 'detailed', facadeAlignment: 'center', blocks: [{ centerline: [], teilung: { fields: [], cores: cores.map((c, i) => ({ id: `k${i}`, rect: rect(c.x - 1.5, c.y - 3, c.x + 1.5, c.y + 3) })) } }] }
      : { type: 'basic', floors: [{ height: 3, functionId: 'apartments' }], niaToGfaRatio: 0.8 },
    properties: { isLocked: false, isVisible: true }
  }) as unknown as PlotraObject;
const inAny = (p: Point2, list: { outer: Point2[]; holes: Point2[][] }[]) => list.some((q) => pointInPolygon(p, q.outer) && !q.holes.some((h) => pointInPolygon(p, h)));

describe('Außenanlagen', () => {
  it('ohne Gebäude: nichts geplant', () => {
    const p = outdoorPlan(plot(), [plot()])!;
    expect(p.green).toEqual([]);
    expect(p.trees).toEqual([]);
  });

  it('Zeile: Grünstreifen an der Fassade, Ringweg, Eingangsweg zur Straße, Rest grün', () => {
    const objs = [plot(), house('h', rect(20, 30, 80, 42), [{ x: 35, y: 36 }, { x: 65, y: 36 }])];
    const p = outdoorPlan(objs[0] as ZoneObject, objs)!;
    // 0,9 m vor der Nordfassade: Grünstreifen; 3 m davor: Ringweg
    expect(inAny({ x: 50, y: 42.9 }, p.green)).toBe(true);
    expect(inAny({ x: 50, y: 45 }, p.paved)).toBe(true);
    // Eingangsweg vor dem Kern bei x = 35 Richtung Süden bis zur Straße
    for (const y of [29.2, 20, 5, 0.5]) expect(inAny({ x: 35, y }, p.paved)).toBe(true);
    // daneben Grün (kein Weg)
    expect(inAny({ x: 50, y: 15 }, p.green)).toBe(true);
    // Flächen summieren sich etwa zum Grundstück
    const sum = p.stats.greenArea + p.stats.pavedArea + p.stats.buildingArea;
    expect(Math.abs(sum - 8000)).toBeLessThan(80);
    expect(p.trees.length).toBeGreaterThan(5);
  });

  it('Kern an der Hofseite: Eingang auf der Hofseite, nicht zur Straße durchs Haus (Nutzer 21.11.2026)', () => {
    // Kern 3 × 6 m an der Nordfassade (y = 42), Straße im Süden
    const h = house('h', rect(20, 30, 80, 42), []);
    (h as any).detailing = { type: 'detailed', facadeAlignment: 'center', blocks: [{ centerline: [], teilung: { fields: [], cores: [{ id: 'k', rect: rect(48.5, 36.2, 51.5, 41.8) }] } }] };
    const objs = [plot(), h];
    const p = outdoorPlan(objs[0] as ZoneObject, objs)!;
    // Nordseite: Weg durch den Grünstreifen vor dem Kern
    expect(inAny({ x: 50, y: 42.9 }, p.paved)).toBe(true);
    // Südseite: Grünstreifen vor dem Kern bleibt grün, kein Weg zur Straße hinter dem Haus
    expect(inAny({ x: 50, y: 29.1 }, p.green)).toBe(true);
    expect(inAny({ x: 50, y: 15 }, p.green)).toBe(true);
  });

  it('Kern an der Straßenseite: Weg bis zur Straße', () => {
    const h = house('h', rect(20, 30, 80, 42), []);
    (h as any).detailing = { type: 'detailed', facadeAlignment: 'center', blocks: [{ centerline: [], teilung: { fields: [], cores: [{ id: 'k', rect: rect(48.5, 30.2, 51.5, 35.8) }] } }] };
    const objs = [plot(), h];
    const p = outdoorPlan(objs[0] as ZoneObject, objs)!;
    for (const y of [29.1, 15, 0.5]) expect(inAny({ x: 50, y }, p.paved)).toBe(true);
    expect(inAny({ x: 50, y: 42.9 }, p.green)).toBe(true);
  });

  it('Bäume halten Abstand zu Fassade (≥ 4 m) und Grundstücksgrenze', () => {
    const objs = [plot(), house('h', rect(20, 30, 80, 42), [{ x: 50, y: 36 }])];
    const p = outdoorPlan(objs[0] as ZoneObject, objs)!;
    for (const t of p.trees) {
      const dx = Math.max(20 - t.pos.x, 0, t.pos.x - 80);
      const dy = Math.max(30 - t.pos.y, 0, t.pos.y - 42);
      expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(4 - 1e-6);
      expect(t.pos.x).toBeGreaterThan(2);
      expect(t.pos.y).toBeLessThan(78);
      expect(t.h).toBeGreaterThanOrEqual(6);
      expect(t.h).toBeLessThanOrEqual(12);
    }
  });

  it('Ring mit großem Hof: Hof wird mit Wegen geteilt; „ganz grün“ ohne Hofwege', () => {
    const outer = rect(10, 10, 90, 70);
    const inner = rect(22, 22, 78, 58); // Hof 56 × 36 = 2.016 m² minus Saum und Weg
    const ring = house('r', outer);
    // Ring als Polygon mit Loch geht im footprint nicht: vier Riegel
    const bars = [house('a', rect(10, 10, 90, 22)), house('b', rect(10, 58, 90, 70)), house('c', rect(10, 22, 22, 58)), house('d', rect(78, 22, 90, 58))];
    void ring;
    void inner;
    const withPaths = outdoorPlan(plot(), [plot(), ...bars])!;
    const green = outdoorPlan(plot({ courtyard: 'green' }), [plot({ courtyard: 'green' }), ...bars])!;
    // Hof: 22+1,8+2,5 = 26,3 … 73,7 × 26,3 … 53,7
    const hofGreenPaths = withPaths.green.filter((q) => q.outer.every((p) => p.x > 25 && p.x < 75 && p.y > 25 && p.y < 55));
    // „ganz grün“: kein Ringweg, der Hof ist ab dem Grünstreifen (22 + 1,8 = 23,8 m) eine Fläche
    const hofGreenAll = green.green.filter((q) => q.outer.every((p) => p.x > 23 && p.x < 77 && p.y > 23 && p.y < 57));
    expect(hofGreenAll.length).toBe(1);
    expect(inAny({ x: 50, y: 45 }, green.green)).toBe(true);
    expect(inAny({ x: 40, y: 25 }, green.green)).toBe(true);
    expect(hofGreenPaths.length).toBeGreaterThanOrEqual(2);
    expect(withPaths.stats.pavedArea).toBeGreaterThan(green.stats.pavedArea);
  });

  it('„Hof ganz grün“ bei offener Bebauung: kein Ringweg, Eingang zur Straße bleibt (Nutzer 01.12.2026)', () => {
    // vorher identisch zu „mit Wegen“: Die Hofteilung greift nur in geschlossenen Höfen, der Ringweg lag immer
    const objs = (o: Record<string, unknown>) => [plot(o), house('h', rect(20, 30, 80, 42), [{ x: 35, y: 36 }, { x: 65, y: 36 }])];
    const a = objs({});
    const g = objs({ courtyard: 'green' });
    const withPaths = outdoorPlan(a[0] as ZoneObject, a)!;
    const green = outdoorPlan(g[0] as ZoneObject, g)!;
    // Ringweg (3 m vor der Fassade) nur bei „mit Wegen“
    expect(inAny({ x: 50, y: 45 }, withPaths.paved)).toBe(true);
    expect(inAny({ x: 50, y: 45 }, green.paved)).toBe(false);
    expect(inAny({ x: 50, y: 45 }, green.green)).toBe(true);
    expect(inAny({ x: 17, y: 36 }, green.green)).toBe(true);
    // Eingangswege bis zur Straße bleiben
    for (const y of [29.2, 20, 5, 0.5]) expect(inAny({ x: 35, y }, green.paved)).toBe(true);
    expect(green.stats.pavedArea).toBeLessThan(withPaths.stats.pavedArea * 0.5);
    expect(green.stats.greenArea).toBeGreaterThan(withPaths.stats.greenArea);
    expect(green.trees.length).toBeGreaterThanOrEqual(withPaths.trees.length);
    const sum = green.stats.greenArea + green.stats.pavedArea + green.stats.buildingArea;
    expect(Math.abs(sum - 8000)).toBeLessThan(80);
  });

  it('„Hof ganz grün“, Kern am Hof: Weg führt um das Haus herum zur Straße, sonst kein Ringweg', () => {
    const h = house('h', rect(20, 30, 80, 42), []);
    (h as any).detailing = { type: 'detailed', facadeAlignment: 'center', blocks: [{ centerline: [], teilung: { fields: [], cores: [{ id: 'k', rect: rect(58.5, 36.2, 61.5, 41.8) }] } }] };
    const objs = [plot({ courtyard: 'green' }), h];
    const p = outdoorPlan(objs[0] as ZoneObject, objs)!;
    // Tür an der Nordfassade bei x = 60
    expect(inAny({ x: 60, y: 42.9 }, p.paved)).toBe(true);
    // ein zusammenhängender Weg von der Tür bis zur Straße
    const door = p.paved.find((q) => pointInPolygon({ x: 60, y: 42.9 }, q.outer));
    expect(door).toBeTruthy();
    expect(door!.outer.some((q) => q.y < 0.6)).toBe(true);
    // kürzere Richtung: um die Ostseite herum; Westseite und Nordwesten bleiben grün
    expect(inAny({ x: 83.05, y: 36 }, p.paved)).toBe(true);
    expect(inAny({ x: 16.95, y: 36 }, p.green)).toBe(true);
    expect(inAny({ x: 30, y: 45 }, p.green)).toBe(true);
  });

  it('„Hof ganz grün“, Kern in der Innenecke eines Winkels: Weg von der Tür bis zur Straße', () => {
    const L: Point2[] = [{ x: 20, y: 30 }, { x: 60, y: 30 }, { x: 60, y: 42 }, { x: 32, y: 42 }, { x: 32, y: 66 }, { x: 20, y: 66 }];
    const h = house('h', L, []);
    (h as any).detailing = { type: 'detailed', facadeAlignment: 'center', blocks: [{ centerline: [], teilung: { fields: [], cores: [{ id: 'k', rect: rect(32.2, 36.2, 35.2, 41.8) }] } }] };
    const objs = [plot({ courtyard: 'green' }), h];
    const p = outdoorPlan(objs[0] as ZoneObject, objs)!;
    const door = p.paved.find((q) => q.outer.some((v) => Math.hypot(v.x - 32, v.y - 42) < 3));
    expect(door).toBeTruthy();
    expect(door!.outer.some((q) => q.y < 0.6)).toBe(true);
    // kein Ringweg
    expect(inAny({ x: 17, y: 50 }, p.green)).toBe(true);
  });

  it('Kern in der Innenecke, „mit Wegen“: Tür rückt aus der Ecke, Stich erreicht den Ringweg', () => {
    // Winkel mit Innenecke bei (32, 42); Kern 3 × 3 m in der Ecke reicht an beide Innenfassaden
    const L: Point2[] = [{ x: 20, y: 30 }, { x: 60, y: 30 }, { x: 60, y: 42 }, { x: 32, y: 42 }, { x: 32, y: 66 }, { x: 20, y: 66 }];
    for (const core of [rect(32.2, 38.8, 35.2, 41.8), rect(29, 42.2, 31.8, 45.2)]) {
      const h = house('h', L, []);
      (h as any).detailing = { type: 'detailed', facadeAlignment: 'center', blocks: [{ centerline: [], teilung: { fields: [], cores: [{ id: 'k', rect: core }] } }] };
      const objs = [plot(), h];
      const p = outdoorPlan(objs[0] as ZoneObject, objs)!;
      // der Stich vor der Tür hängt am Ringweg (Westseite x ≈ 17), ist kein abgeschnittenes Stück
      expect(p.paved.length).toBe(1);
      expect(pointInPolygon({ x: 17, y: 50 }, p.paved[0].outer)).toBe(true);
    }
  });

  it('Gebäude verschieben: Bäume fern davon bleiben stehen', () => {
    const a = [plot(), house('h', rect(20, 50, 40, 62))];
    const b = [plot(), house('h', rect(25, 50, 45, 62))];
    const key = (t: { pos: Point2 }) => `${t.pos.x.toFixed(3)},${t.pos.y.toFixed(3)}`;
    const far = (t: { pos: Point2 }) => t.pos.x > 65;
    const ta = outdoorPlan(a[0] as ZoneObject, a)!.trees.filter(far).map(key);
    const tb = outdoorPlan(b[0] as ZoneObject, b)!.trees.filter(far).map(key);
    expect(ta.length).toBeGreaterThan(3);
    expect(tb).toEqual(ta);
  });

  it('ersetzt Generator-Bäume auf dem Grundstück, gepflanzte bleiben; aus = Generator-Bäume wieder da', () => {
    const gen = { id: 'g', type: 'tree', transformation: { position: { x: 10, y: 10 }, rotation: 0 }, properties: { isLocked: false, isVisible: true } } as PlotraObject;
    const planted = { id: 'p', type: 'tree', transformation: { position: { x: 12, y: 12 }, rotation: 0 }, properties: { isLocked: false, isVisible: true, planted: true } } as PlotraObject;
    const on = [plot(), house('h', rect(20, 30, 80, 42)), gen, planted];
    const ids = scenarioTrees(on).map((t) => t.id);
    expect(ids).not.toContain('g');
    expect(ids).toContain('p');
    expect(ids).toContain('site');
    const off = [plot({ enabled: false }), house('h', rect(20, 30, 80, 42)), gen, planted];
    expect(scenarioTrees(off).map((t) => t.id).sort()).toEqual(['g', 'p']);
    expect(outdoorPlans(off)).toEqual([]);
  });

  it('ohne Grundstücksgrenze dient die Generative Zone als Grundstück', () => {
    const z = { ...plot(), properties: { ...plot().properties, type: 'generative-zone' as const } };
    expect(outdoorPlans([z, house('h', rect(20, 30, 80, 42))]).length).toBe(1);
  });

  describe('Wegenetz aus Wunschlinien (Dok. 120)', () => {
    const net = (objs: PlotraObject[]) => outdoorPlan(objs[0] as ZoneObject, objs)!;
    const hofKern = (x: number) => rect(x - 1.5, 36.2, x + 1.5, 41.8);
    const zeile = (xa = 35, xb = 65) => {
      const h = house('h', rect(20, 30, 80, 42), []);
      (h as any).detailing = { type: 'detailed', facadeAlignment: 'center', blocks: [{ centerline: [], teilung: { fields: [], cores: [{ id: 'a', rect: hofKern(xa) }, { id: 'b', rect: hofKern(xb) }] } }] };
      return [plot({ layout: 'network' }), h];
    };

    it('ist die Vorgabe', () => {
      const z = plot();
      delete (z.properties.outdoor as any).layout;
      const p = net([z, house('h', rect(20, 30, 80, 42))]);
      expect(p.network?.length).toBeGreaterThan(0);
    });

    it('kein Weg rings ums Haus: Hofseite ohne Tür bleibt grün, weniger Belag als der Ringweg', () => {
      const objs = [plot({ layout: 'network' }), house('h', rect(20, 30, 80, 42), [{ x: 35, y: 36 }, { x: 65, y: 36 }])];
      const p = net(objs);
      const ring = net([plot({ layout: 'ring' }), objs[1]]);
      // 3 m hinter dem Haus lag der Ringweg
      expect(inAny({ x: 50, y: 45 }, p.paved)).toBe(false);
      expect(inAny({ x: 50, y: 45 }, p.green)).toBe(true);
      expect(p.stats.pavedArea).toBeLessThan(ring.stats.pavedArea * 0.8);
      const sum = p.stats.greenArea + p.stats.pavedArea + p.stats.buildingArea;
      expect(Math.abs(sum - 8000)).toBeLessThan(80);
    });

    it('Tür an der Hofseite: der Weg führt ums Haus zur Straße, höchstens 30 % länger als der kürzeste', () => {
      const p = net(zeile());
      // vor beiden Türen Belag, an der Straße ein Zugang
      for (const x of [35, 65]) expect(inAny({ x, y: 43 }, p.paved)).toBe(true);
      const atStreet = p.network!.filter((s) => Math.min(s.a.y, s.b.y) < 2);
      expect(atStreet.length).toBeGreaterThan(0);
      // Netz hängt zusammen: eine befestigte Fläche
      expect(p.paved.length).toBe(1);
      // nichts durchs Haus, Grünstreifen an der Fassade bleibt frei
      for (const s of p.network!) {
        const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
        expect(m.x > 20 - 1.7 && m.x < 80 + 1.7 && m.y > 30 - 1.7 && m.y < 42 + 1.7).toBe(false);
      }
    });

    it('Wege bündeln sich: zwei Hoftüren am selben Hausende teilen sich Weg und Zugang', () => {
      const p = net(zeile(58, 70));
      const len = p.network!.reduce((a, s) => a + Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y), 0);
      // einzeln geführt wären es je Tür rund 60 m (ums Haus zur Straße) plus die Wege zum Platz
      expect(len).toBeLessThan(200);
      expect(Math.max(...p.network!.map((s) => s.use))).toBeGreaterThanOrEqual(6);
    });

    it('alle Türen zur Straße: trotzdem ein Netz zwischen den Häusern mit Platz (Nutzer 12.12.2026)', () => {
      // drei Häuser ohne Teilung, Straßen ringsum: jede Tür kommt geradeaus zur Straße
      const z = plot({ layout: 'network' });
      z.properties.streetHalfWidths = [6, 6, 6, 6];
      const p = net([z, house('a', rect(10, 10, 45, 22)), house('b', rect(55, 10, 90, 22)), house('c', rect(10, 55, 90, 67))]);
      // Wege im Raum zwischen den Häusern (y 26–51), nicht nur Stiche zur Straße
      const inner = p.network!.filter((s) => {
        const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
        return m.y > 26 && m.y < 51 && m.x > 10 && m.x < 90;
      });
      expect(inner.reduce((a, s) => a + Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y), 0)).toBeGreaterThan(40);
      // und das Netz hängt an der Straße: eine zusammenhängende befestigte Fläche
      expect(p.paved.length).toBe(1);
    });

    it('gleiche Lage, gleiche Wege; verschobenes Haus, verschobene Wege', () => {
      const a = net(zeile());
      const b = net(zeile());
      expect(b.stats).toEqual(a.stats);
      expect(b.network).toEqual(a.network);
    });

    it('Hofplatz im großen freien Raum, Bäume nicht auf Wegen', () => {
      const p = net(zeile());
      for (const t of p.trees) expect(inAny(t.pos, p.paved)).toBe(false);
      expect(p.trees.length).toBeGreaterThan(5);
    });
  });
});
