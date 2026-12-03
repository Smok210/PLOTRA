import { describe, expect, it } from 'vitest';
import {
  APP_GROUND_CELL_M, APP_GROUND_STEP_MINUTES, SUN_CELL_M, SUN_STEP_MINUTES, VSC_MAX_PCT, facadeSun, localTimeToUTC, runSunAnalysis, sunPosition, type FacadeProbe, type SunPrism,
} from '../src/environment/sun.js';

// Dresden-Neustadt (Leipziger Straße), wie der reale Testfall Leipziger 1
const LAT = 51.0638;
const LON = 13.7358;

const rect = (x0: number, y0: number, x1: number, y1: number): { x: number; y: number }[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

/** Riegel 30 × 12 m (Ost–West), 5 Geschosse à 3 m, Südfassade y = 0, Nordfassade y = 12 */
const own: SunPrism = { polygon: rect(0, 0, 30, 12), height: 15, scenario: true };
const heights = [1.5, 4.5, 7.5, 10.5, 13.5];
const south: FacadeProbe = { a: { x: 0, y: 0 }, b: { x: 30, y: 0 }, outward: { x: 0, y: -1 }, heights };
const north: FacadeProbe = { a: { x: 30, y: 12 }, b: { x: 0, y: 12 }, outward: { x: 0, y: 1 }, heights };
const east: FacadeProbe = { a: { x: 30, y: 0 }, b: { x: 30, y: 12 }, outward: { x: 1, y: 0 }, heights };
const west: FacadeProbe = { a: { x: 0, y: 12 }, b: { x: 0, y: 0 }, outward: { x: -1, y: 0 }, heights };

describe('Sonnenstand (NOAA)', () => {
  it('Mittag 21.6. in Dresden ≈ 62,4°, Mitternacht unter dem Horizont, Aufgang im Osten', () => {
    const p = sunPosition(new Date(Date.UTC(2026, 5, 21, 11, 7)), 51.05, 13.74);
    expect(p.altitude).toBeGreaterThan(61.5);
    expect(p.altitude).toBeLessThan(63);
    expect(Math.abs(p.azimuth - 180)).toBeLessThan(3);
    expect(sunPosition(new Date(Date.UTC(2026, 5, 21, 22, 0)), 51.05, 13.74).altitude).toBeLessThan(0);
    const morning = sunPosition(localTimeToUTC(2026, 2, 21, 7 * 60, LON), LAT, LON);
    expect(morning.azimuth).toBeGreaterThan(90);
    expect(morning.azimuth).toBeLessThan(120);
  });
});

describe('Fassadenbesonnung (UMW-B5)', () => {
  it('freistehend: Süd 21.3. ≈ 11–12 h, Nord 0 h, Ost/West je ≈ 6 h; 17.1. Süd ≈ 8 h', () => {
    const [s, n, e, w] = facadeSun([south, north, east, west], [own], { lat: LAT, lon: LON });
    for (const fl of s!) {
      expect(fl.hours21Mar).toBeGreaterThanOrEqual(11);
      expect(fl.hours21Mar).toBeLessThanOrEqual(12.3);
      expect(fl.hours17Jan).toBeGreaterThan(7);
      expect(fl.hours17Jan).toBeLessThan(9);
      expect(fl.vscPct).toBeCloseTo(VSC_MAX_PCT, 0);
    }
    for (const fl of n!) {
      expect(fl.hours21Mar).toBe(0);
      expect(fl.hours17Jan).toBe(0);
    }
    for (const fl of [...e!, ...w!]) {
      expect(fl.hours21Mar).toBeGreaterThan(5.5);
      expect(fl.hours21Mar).toBeLessThan(6.5);
    }
  });

  it('DIN 5034-1 (Sonne ≥ 6°): freistehend Süd 21.3. ≈ 10,7 h, 17.1. ≈ 6,7 h, Nord 0 h; nie mehr als die 0,5°-Zählung', () => {
    const [s, n, e] = facadeSun([south, north, east], [own], { lat: LAT, lon: LON });
    for (const fl of s!) {
      expect(fl.hours21MarDin).toBeGreaterThan(10.2);
      expect(fl.hours21MarDin).toBeLessThan(11.2);
      expect(fl.hours17JanDin).toBeGreaterThan(6.2);
      expect(fl.hours17JanDin).toBeLessThan(7.2);
      expect(fl.hours21Mar - fl.hours21MarDin).toBeGreaterThan(0.8);
    }
    for (const fl of n!) expect(fl.hours21MarDin).toBe(0);
    for (const fl of e!) {
      expect(fl.hours21MarDin).toBeLessThanOrEqual(fl.hours21Mar);
      expect(fl.hours21MarDin).toBeGreaterThan(4.5);
    }
  });

  it('Überbauung: Strahlen unter der Unterkante eines Prismas (base) gehen hindurch', () => {
    // Brückenbau 10 m vor der Südfassade, Unterkante 9 m, Oberkante 15 m: die tiefe Wintersonne (17.1.) erreicht das EG
    // unter der Brücke hindurch, ein Vollkörper gleicher Höhe nimmt sie ganz
    const bridge: SunPrism = { polygon: rect(-20, -16, 50, -10), height: 15, base: 9 };
    const solid: SunPrism = { polygon: rect(-20, -16, 50, -10), height: 15 };
    const low: FacadeProbe = { ...south, heights: [1.5] };
    const [withBridge] = facadeSun([low], [own, bridge], { lat: LAT, lon: LON });
    const [withSolid] = facadeSun([low], [own, solid], { lat: LAT, lon: LON });
    expect(withSolid![0]!.hours17Jan).toBe(0);
    expect(withBridge![0]!.hours17Jan).toBeGreaterThan(6);
    expect(withBridge![0]!.hours21Mar).toBeGreaterThanOrEqual(withSolid![0]!.hours21Mar);
    expect(withBridge![0]!.vscPct).toBeGreaterThan(withSolid![0]!.vscPct);
  });

  it('verschattet: hoher Nachbar 15 m südlich (22 m hoch) nimmt den unteren Geschossen deutlich Sonne und Himmel', () => {
    const neighbour: SunPrism = { polygon: rect(-20, -27, 50, -15), height: 22 };
    const [s] = facadeSun([south], [own, neighbour], { lat: LAT, lon: LON });
    const free = facadeSun([south], [own], { lat: LAT, lon: LON })[0]!;
    expect(s![0]!.hours21Mar).toBeLessThan(free[0]!.hours21Mar - 4);
    expect(s![0]!.hours21Mar).toBeLessThan(s![4]!.hours21Mar);
    expect(s![0]!.vscPct).toBeLessThan(27);
    expect(s![0]!.hours21MarMin).toBeLessThanOrEqual(s![0]!.hours21Mar);
    expect(s![0]!.hours21MarMax).toBeGreaterThanOrEqual(s![0]!.hours21Mar);
  });

  it('Innenecke: der Flügel eines L verschattet die anschließende Fassade', () => {
    // L: Riegel wie oben + Flügel nach Süden am Westende (x 0–12, y −20–0)
    const wing: SunPrism = { polygon: rect(0, -20, 12, 0), height: 15 };
    const southPart: FacadeProbe = { a: { x: 12, y: 0 }, b: { x: 30, y: 0 }, outward: { x: 0, y: -1 }, heights: [1.5] };
    const [withWing] = facadeSun([southPart], [own, wing], { lat: LAT, lon: LON });
    const [alone] = facadeSun([southPart], [own], { lat: LAT, lon: LON });
    expect(withWing![0]!.hours21Mar).toBeLessThan(alone![0]!.hours21Mar - 1);
  });

  it('Probepunkte in einem anschließenden Baukörper zählen nicht (Stirnseite am Nachbarblock)', () => {
    const next: SunPrism = { polygon: rect(30, 0, 60, 12), height: 15 };
    const [e] = facadeSun([east], [own, next], { lat: LAT, lon: LON });
    expect(e).toEqual([]);
  });

  it('App und Server rechnen gleich: Panel-Analyse (Standardwerte, ganzer Tag) und Fassadenauswertung ± 0,25 h', () => {
    const neighbour: SunPrism = { polygon: rect(-10, -30, 40, -18), height: 24 };
    const east2: SunPrism = { polygon: rect(45, -5, 60, 20), height: 18 };
    const prisms = [own, neighbour, east2];
    const app = runSunAnalysis('sun', prisms, { w: 300, h: 300, cx: 15, cy: 0 }, { year: 2026, month: 2, day: 21, fromMinutes: 0, toMinutes: 24 * 60 - 10, lat: LAT, lon: LON }, 20);
    const probes = [south, north, east, west];
    const server = facadeSun(probes, prisms, { lat: LAT, lon: LON, vsc: false });
    let compared = 0;
    probes.forEach((f, fi) => {
      for (const [hi, z] of f.heights.entries()) {
        // App-Proben dieser Fassade und Höhe (gleiche Normale, gleiche Höhe)
        const xs = app.facades.filter((s) => s.z === z && s.normal!.x === f.outward.x && s.normal!.y === f.outward.y);
        if (!xs.length) continue;
        const appMean = xs.reduce((a, s) => a + s.value, 0) / xs.length;
        expect(Math.abs(appMean - server[fi]![hi]!.hours21Mar), `Fassade ${fi}, z ${z}`).toBeLessThanOrEqual(0.25);
        compared++;
      }
    });
    expect(compared).toBe(20);
  });

  it('Bodenfläche der App-Anzeige wie vor Dok. 49 (2-m-Raster, 30-min-Schritte), Fassadenproben in Server-Auflösung', () => {
    const neighbour: SunPrism = { polygon: rect(-10, -30, 40, -18), height: 24 };
    const prisms = [own, neighbour];
    const params = { year: 2026, month: 3, day: 21, fromMinutes: 6 * 60, toMinutes: 18 * 60, lat: LAT, lon: LON };
    const app = runSunAnalysis('sun', prisms, { w: 200, h: 200, cx: 15, cy: 0 }, params, 10);
    const old = runSunAnalysis('sun', prisms, { w: 200, h: 200, cx: 15, cy: 0 }, params, 10, { groundCell: APP_GROUND_CELL_M, groundStepMinutes: APP_GROUND_STEP_MINUTES });
    expect(Array.from(app.ground.grid)).toEqual(Array.from(old.ground.grid));
    // 30-min-Schritte: Bodenwerte sind Vielfache von 0,5 h
    for (const v of app.ground.grid) if (v >= 0) expect(Math.abs(v * 2 - Math.round(v * 2))).toBeLessThan(1e-6);
    // Fassadenproben mit 10-min-Schritten wie der Server (nicht nur Vielfache von 0,5 h)
    expect(app.facades.some((f) => Math.abs(f.value * 2 - Math.round(f.value * 2)) > 1e-6)).toBe(true);
    const fine = runSunAnalysis('sun', prisms, { w: 200, h: 200, cx: 15, cy: 0 }, params, 10, { groundCell: SUN_CELL_M, groundStepMinutes: SUN_STEP_MINUTES });
    expect(fine.facades.map((f) => f.value)).toEqual(app.facades.map((f) => f.value));
  });

  it('Laufzeit: Blockrand 8 Blöcke × 5 Geschosse mit 50 Nachbarn unter 2 s', () => {
    const prisms: SunPrism[] = [];
    const probes: FacadeProbe[] = [];
    // Ring 80 × 60 m, Tiefe 12 m, als 4 Riegel; je Riegel zwei Längsseiten in je 2 Abschnitten
    const ring = [rect(0, 0, 80, 12), rect(68, 12, 80, 60), rect(0, 48, 68, 60), rect(0, 12, 12, 48)];
    for (const r of ring) prisms.push({ polygon: r, height: 16 });
    for (const r of ring) {
      const [a, b, c, d] = r as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
      for (const [p, q, o] of [[a, b, { x: 0, y: -1 }], [c, d, { x: 0, y: 1 }], [b, c, { x: 1, y: 0 }], [d, a, { x: -1, y: 0 }]] as const) {
        const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
        probes.push({ a: p, b: m, outward: o, heights: [1.5, 5.5, 8.7, 11.9, 15.1] }, { a: m, b: q, outward: o, heights: [1.5, 5.5, 8.7, 11.9, 15.1] });
      }
    }
    for (let i = 0; i < 50; i++) {
      const x = -120 + (i % 10) * 35;
      const y = -100 + Math.floor(i / 10) * 60;
      if (x > -20 && x < 100 && y > -20 && y < 80) continue;
      prisms.push({ polygon: rect(x, y, x + 20, y + 14), height: 12 + (i % 5) * 4 });
    }
    const t0 = performance.now();
    const res = facadeSun(probes, prisms, { lat: LAT, lon: LON });
    const ms = performance.now() - t0;
    expect(res.length).toBe(probes.length);
    expect(ms).toBeLessThan(2000);
  });
});

// Gelände (Nutzer 03.12.2026: Sonnensimulation auch mit 3D-Gelände)
describe('runSunAnalysis mit Gelände', () => {
  const params = { year: 2026, month: 3, day: 21, fromMinutes: 6 * 60, toMinutes: 18 * 60, lat: LAT, lon: LON };
  const extent = { w: 200, h: 200 };
  const valueAt = (res: ReturnType<typeof runSunAnalysis>, x: number, y: number) => {
    const g = res.ground;
    const i = Math.floor((x - g.x0) / g.step);
    const j = Math.floor((y - g.y0) / g.step);
    return g.grid[j * g.nx + i]!;
  };

  it('ohne Gelände und mit flachem Gelände gleich', () => {
    const prisms: SunPrism[] = [{ polygon: rect(-10, -10, 10, 10), height: 15, scenario: true }];
    const a = runSunAnalysis('sun', prisms, extent, params);
    const b = runSunAnalysis('sun', prisms, extent, params, 4, { terrain: () => 0 });
    expect(Array.from(b.ground.grid)).toEqual(Array.from(a.ground.grid));
    expect(b.facades.map((f) => f.value)).toEqual(a.facades.map((f) => f.value));
  });

  it('ein Hang im Süden verschattet den Boden dahinter', () => {
    // Wall von 20 m Höhe südlich (y < -20) – nördlich davon weniger Sonne als ohne Gelände
    const wall = (_x: number, y: number) => (y < -20 && y > -40 ? 20 : 0);
    const flat = runSunAnalysis('sun', [], extent, params);
    const hill = runSunAnalysis('sun', [], extent, params, 4, { terrain: wall });
    expect(valueAt(hill, 0, -14)).toBeLessThan(valueAt(flat, 0, -14) - 2);
    // auf der Kuppe selbst bleibt die Sonne
    expect(valueAt(hill, 0, -30)).toBeGreaterThan(valueAt(flat, 0, -30) - 0.6);
  });

  it('Prismen stehen auf ihrer Geländehöhe: Fassadenproben über ground', () => {
    const terrain = () => 5;
    const res = runSunAnalysis('sun', [{ polygon: rect(-10, -10, 10, 10), height: 6, ground: 5, scenario: true }], extent, params, 4, { terrain });
    expect(Math.min(...res.facades.map((f) => f.z))).toBeCloseTo(6.5, 5);
    // auf angehobenem, flachem Gelände dieselben Stunden wie im Flachen
    const flat = runSunAnalysis('sun', [{ polygon: rect(-10, -10, 10, 10), height: 6, scenario: true }], extent, params);
    expect(res.facades.map((f) => f.value)).toEqual(flat.facades.map((f) => f.value));
  });
});
