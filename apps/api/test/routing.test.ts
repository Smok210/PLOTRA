/**
 * Standort-Tool (Dok. 59): eigenes Routing auf synthetischen Netzen – Isochronen mit Fluss und einer Brücke, Umwegfaktor,
 * Fuß- vs. Radnetz, Laufzeit auf einem dichten Netz. Koordinaten der Fixtures direkt in Metern (Projektion = Identität).
 */
import { describe, expect, it } from 'vitest';
import type { MapPoi, RawWay } from '../src/lib/site/mapTypes.js';
import { buildGraph, components, computeReach, costAt, isochrones, pathTo, reachFrom, type XY } from '../src/lib/site/routing.js';

const id = ([x, y]: [number, number]): XY => ({ x, y });
const PLOT: XY[] = [{ x: -20, y: -20 }, { x: 20, y: -20 }, { x: 20, y: 20 }, { x: -20, y: 20 }];

/** Gitter mit Straßen bei x, y ≡ 50 (mod 100); Fluss zwischen y = 320 und 380, eine Brücke bei x = 650 */
function riverCity(): RawWay[] {
  const ways: RawWay[] = [];
  let wid = 1;
  const coords = Array.from({ length: 17 }, (_, i) => -850 + i * 100);
  for (const y of coords) {
    if (y === 350) continue; // im Fluss
    for (let i = 1; i < coords.length; i++) ways.push({ id: wid++, pts: [[coords[i - 1]!, y], [coords[i]!, y]], cls: 'residential', foot: true, bike: true });
  }
  for (const x of coords) {
    for (let i = 1; i < coords.length; i++) {
      const y0 = coords[i - 1]!, y1 = coords[i]!;
      if (y0 === 250 && y1 === 350) {
        // über den Fluss nur an der Brücke (250 → 450 in einem Stück)
        if (x === 650) ways.push({ id: wid++, pts: [[x, 250], [x, 450]], cls: 'residential', foot: true, bike: true, bridge: true });
        continue;
      }
      if (y0 === 350) continue;
      ways.push({ id: wid++, pts: [[x, y0], [x, y1]], cls: 'residential', foot: true, bike: true });
    }
  }
  return ways;
}

const inRing = (p: XY, flat: number[]) => {
  let inside = false;
  const n = flat.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = flat[2 * i]!, ay = flat[2 * i + 1]!, bx = flat[2 * j]!, by = flat[2 * j + 1]!;
    if (ay > p.y !== by > p.y && p.x < ((bx - ax) * (p.y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
};
const inIso = (p: XY, rings: number[][]) => rings.some((r) => inRing(p, r));

const poi = (id: string, category: MapPoi['category'], x: number, y: number): MapPoi => ({ id, category, group: 'supply', at: [x, y], air: Math.max(0, Math.hypot(x, y) - 20) });

describe('Graph und Dijkstra', () => {
  it('Kreuzungen an gemeinsamen Koordinaten, Netzentfernung vom Grundstücksrand', () => {
    const g = buildGraph(riverCity(), 'walk', id);
    expect(g.n).toBeGreaterThan(250);
    const f = reachFrom(g, PLOT);
    // von der Grundstücksecke (20/-20) 30 m zur Straße y = -50, 30 m nach Osten, 400 m nach Süden
    const c = costAt(f, 50, -450)!;
    expect(c).toBeGreaterThan(440);
    expect(c).toBeLessThan(560);
    // Punkt im Grundstück
    expect(costAt(f, 0, 0)).toBe(0);
    // fern vom Netz: nicht erreichbar
    expect(costAt(f, 5000, 5000)).toBeNull();
  });

  it('jenseits des Flusses nur über die Brücke: großer Umweg, Weg führt über x = 650', () => {
    const g = buildGraph(riverCity(), 'walk', id);
    const f = reachFrom(g, PLOT);
    const across = costAt(f, 50, 450)!;
    // Luftlinie ~430 m, im Netz über die Brücke: 600 m nach Osten, 400 m nach Norden, 600 m zurück
    expect(across).toBeGreaterThan(1400);
    const path = pathTo(f, 50, 450)!;
    expect(path.pts.some((p) => Math.abs(p.x - 650) < 1 && p.y > 300 && p.y < 400)).toBe(false); // Brücke ohne Zwischenpunkt
    expect(path.pts.some((p) => Math.abs(p.x - 650) < 1)).toBe(true);
    expect(Math.abs(path.length - across)).toBeLessThan(0.01);
    // der Weg beginnt am Grundstücksrand und endet am Ziel
    expect(Math.max(Math.abs(path.pts[0]!.x), Math.abs(path.pts[0]!.y))).toBeCloseTo(20, 0);
    expect(path.pts.at(-1)).toEqual({ x: 50, y: 450 });
  });
});

describe('Isochronen', () => {
  it('Fluss: gegenüberliegendes Ufer fehlt, Gebiet hinter der Brücke ist erreicht; Wasser bleibt frei', () => {
    const g = buildGraph(riverCity(), 'walk', id);
    const f = reachFrom(g, PLOT);
    const water = { areas: [[{ x: -900, y: 320 }, { x: 900, y: 320 }, { x: 900, y: 380 }, { x: -900, y: 380 }]], lines: [] };
    const [r5, r10, r15] = isochrones(f, [400, 800, 1200], water);
    expect(r5!.length).toBeGreaterThan(0);
    expect(inIso({ x: 0, y: 0 }, r5!)).toBe(true);
    expect(inIso({ x: 50, y: -300 }, r5!)).toBe(true);
    expect(inIso({ x: 50, y: -600 }, r5!)).toBe(false);
    // Südufer bis an den Fluss, Nordufer gegenüber nicht
    expect(inIso({ x: 50, y: 290 }, r10!)).toBe(true);
    expect(inIso({ x: 50, y: 460 }, r15!)).toBe(false);
    expect(inIso({ x: 50, y: 350 }, r15!)).toBe(false); // Wasserfläche
    // hinter der Brücke (Netz ~1060 m) innerhalb von 15 min
    expect(inIso({ x: 650, y: 500 }, r15!)).toBe(true);
    // Ringe sind verschachtelt: was in 5 min liegt, liegt auch in 10 und 15 min
    for (const p of [{ x: 50, y: 100 }, { x: -250, y: -50 }]) if (inIso(p, r5!)) expect(inIso(p, r10!) && inIso(p, r15!)).toBe(true);
    // geschlossene, flache Zahlenfolgen
    for (const ring of [...r5!, ...r10!, ...r15!]) expect(ring.length % 2).toBe(0);
  });
});

describe('Wege zu Zielen, Fuß gegen Rad', () => {
  it('nächstes Ziel je Kategorie mit Umwegfaktor; Fußweg-Abkürzung nur zu Fuß', () => {
    const ways = riverCity();
    // diagonale Abkürzung nur für Fußgänger vom Grundstück (Ecke 20/20) zur Ecke 250/250
    ways.push({ id: 9001, pts: [[50, 50], [250, 250]], cls: 'path', foot: true, bike: false });
    // Autobahn: weder zu Fuß noch mit dem Rad
    ways.push({ id: 9002, pts: [[-850, 0], [850, 0]], cls: 'motorway', foot: false, bike: false });
    const pois = [poi('s1', 'supermarket', 250, 250), poi('s2', 'supermarket', 650, -650), poi('b1', 'bakery', 50, 450)];
    const input = { ways, to: id, plot: PLOT, pois, radius: 1600 };
    const walk = computeReach('walk', input).reach;
    const bike = computeReach('bike', input).reach;
    const wSuper = walk.routes.find((r) => r.category === 'supermarket')!;
    const bSuper = bike.routes.find((r) => r.category === 'supermarket')!;
    expect(wSuper.poiId).toBe('s1');
    expect(bSuper.poiId).toBe('s1');
    expect(wSuper.length).toBeLessThan(bSuper.length);
    expect(wSuper.length).toBeLessThan(360);
    expect(bSuper.length).toBeGreaterThanOrEqual(400);
    expect(wSuper.minutes).toBeCloseTo(wSuper.length / 80, 0);
    // Bäcker jenseits des Flusses: Umweg über die Brücke
    const bakery = walk.routes.find((r) => r.category === 'bakery')!;
    expect(bakery.detour).toBeGreaterThan(3);
    expect(bakery.length).toBeGreaterThan(1400);
    expect(walk.poiNet.s2).toBeGreaterThan(1200);
    // eigener Weg für das zweite Supermarktziel (nicht das nächste), nur innerhalb von 15 min (1200 m)
    expect(walk.paths?.s1).toBeUndefined();
    if (walk.poiNet.s2! <= 1200) expect(walk.paths?.s2?.length).toBeGreaterThanOrEqual(4);
    else expect(walk.paths?.s2).toBeUndefined();
    expect(walk.isochrones.map((i) => i.minutes)).toEqual([5, 10, 15]);
    expect(bike.isochrones.map((i) => i.minutes)).toEqual([2, 4, 6]);
    expect(bike.speedKmh).toBe(14);
  });
});

describe('abgeschnittene Netzstücke (Schulhof, Innenhof)', () => {
  /** Gitter wie riverCity, dazu ein Hofweg ohne Anschluss 8 m neben dem Ziel und eine zweite gleichartige Einrichtung weiter weg */
  function withCourtyard(): { ways: RawWay[]; pois: MapPoi[] } {
    const ways = riverCity();
    // Hofweg x = 100…180 bei y = 120: berührt keine Straße (Zugang privat, gefiltert)
    ways.push({ id: 9100, pts: [[100, 120], [140, 120], [180, 120]], cls: 'path', foot: true, bike: true });
    // Kita A liegt am Hofweg (4 m), das Hauptnetz (Straße y = 150) ist 26 m entfernt; Kita B weiter weg direkt an der Straße
    return { ways, pois: [poi('kA', 'kita', 120, 124), poi('kB', 'kita', -450, -450)] };
  }

  it('Ziel neben einem toten Stück: Netzentfernung über die nächste erreichte Kante, richtige nächste Einrichtung', () => {
    const { ways, pois } = withCourtyard();
    const g = buildGraph(ways, 'walk', id);
    const c = components(g);
    // zwei Stücke: Hauptnetz und Hofweg; nur das Hauptnetz zählt als Einstieg
    expect(new Set(Array.from(c.comp)).size).toBe(2);
    expect(Array.from(c.main).filter(Boolean).length).toBe(1);
    const f = reachFrom(g, PLOT);
    const cost = costAt(f, 120, 124);
    expect(cost).not.toBeNull();
    expect(cost!).toBeLessThan(400);
    const path = pathTo(f, 120, 124)!;
    expect(path.pts.length).toBeGreaterThanOrEqual(3);
    // der Weg endet über die Straße y = 150, nicht über den Hofweg (y = 120)
    expect(path.pts[path.pts.length - 2]!.y).toBeCloseTo(150, 0);
    expect(path.length).toBeCloseTo(cost!, 0);
    const reach = computeReach('walk', { ways, to: id, plot: PLOT, pois, radius: 1600 }).reach;
    expect(reach.poiNet.kA).toBeDefined();
    expect(reach.routes.find((r) => r.category === 'kita')!.poiId).toBe('kA');
  });

  it('Grundstück am toten Stück: Einstieg trotzdem ins Hauptnetz (kein leeres Ergebnis)', () => {
    const ways = riverCity();
    // abgeschnittener Hofweg direkt am Grundstücksrand
    ways.push({ id: 9200, pts: [[-15, 25], [15, 25]], cls: 'path', foot: true, bike: true });
    const g = buildGraph(ways, 'walk', id);
    const f = reachFrom(g, PLOT);
    expect(f.entries.length).toBeGreaterThan(0);
    const { comp, main } = components(g);
    for (const en of f.entries) expect(main[comp[g.ea[en.snap.e]!]!]).toBe(1);
    // Kreuzung 450/450 über das Hauptnetz erreichbar
    expect(costAt(f, 450, 450)).not.toBeNull();
  });
});

describe('Laufzeit', () => {
  it('dichtes Netz (20-m-Raster, 3,4 km Kantenlänge) unter 1,5 s für Fuß und Rad', () => {
    const ways: RawWay[] = [];
    let wid = 1;
    const n = 171;
    const c = (i: number) => -1700 + i * 20;
    for (let a = 0; a < n; a++) {
      // je Linie ein Weg mit allen Kreuzungspunkten als Stützpunkte
      ways.push({ id: wid++, pts: Array.from({ length: n }, (_, b) => [c(b), c(a)] as [number, number]), cls: 'residential', foot: true, bike: true });
      ways.push({ id: wid++, pts: Array.from({ length: n }, (_, b) => [c(a), c(b)] as [number, number]), cls: 'residential', foot: true, bike: true });
    }
    const pois = Array.from({ length: 400 }, (_, i) => poi(`p${i}`, (['supermarket', 'bakery', 'kita', 'pharmacy'] as const)[i % 4], Math.cos(i) * 1400, Math.sin(i * 1.3) * 1400));
    const t = performance.now();
    const walk = computeReach('walk', { ways, to: id, plot: PLOT, pois, radius: 1600 });
    const bike = computeReach('bike', { ways, to: id, plot: PLOT, pois, radius: 1600 });
    const ms = performance.now() - t;
    console.log(`[routing] dichtes Netz: ${walk.field.g.n} Knoten, ${walk.field.g.m} Kanten, Fuß+Rad ${Math.round(ms)} ms`);
    expect(walk.field.g.n).toBe(n * n);
    expect(walk.reach.routes.length).toBe(4);
    // Wege zu den übrigen Zielen in Reichweite: beginnen am Grundstück, enden am Ziel
    const paths = Object.entries(walk.reach.paths ?? {});
    expect(paths.length).toBeGreaterThan(20);
    for (const [pid, pts] of paths.slice(0, 20)) {
      const p = pois.find((x) => x.id === pid)!;
      expect(Math.hypot(pts[pts.length - 2]! - p.at[0], pts[pts.length - 1]! - p.at[1])).toBeLessThan(160);
      expect(walk.reach.poiNet[pid]).toBeLessThanOrEqual(1200);
    }
    expect(bike.reach.isochrones[2]!.rings.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(1500);
  });
});
