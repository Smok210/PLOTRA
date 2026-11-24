import { describe, expect, it } from 'vitest';
import { clipUnion, polygonArea } from '@/geom';
import { OUTER_WALL_M, SHELL_AXIS_M, SHELL_M, SKIN_M } from '@/rules/wallLayers';
import { fillCoreGaps, forceNodes, shellWalls, skinRings, widenCoreCorridors } from './shell';

type P = { x: number; y: number };
const toMm = (r: readonly P[]) => ({ outer: r.map((p) => ({ x: Math.round(p.x * 1000), y: Math.round(p.y * 1000) })) });
const unionArea = (rs: P[][]): number => clipUnion(rs.map(toMm)).reduce((s, pg) => s + polygonArea(pg), 0) / 1e6;

describe('skinRings: Dämm- und Fassadenebene (Dok. 82)', () => {
  // Rechteck 10 × 6 m, vier Außenwände als tragende Schale auf ihrer Achse
  const outline: P[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 6 }, { x: 0, y: 6 }];
  const k = SHELL_AXIS_M;
  const wall = (a: P, b: P) => ({ a, b, thicknessM: SHELL_M, kind: 'outer' });
  const walls = [wall({ x: k, y: k }, { x: 10 - k, y: k }), wall({ x: 10 - k, y: k }, { x: 10 - k, y: 6 - k }), wall({ x: 10 - k, y: 6 - k }, { x: k, y: 6 - k }), wall({ x: k, y: 6 - k }, { x: k, y: k })];
  const ring = 60 - (10 - 2 * SKIN_M) * (6 - 2 * SKIN_M);

  it('umläuft das ganze Geschoss: Fläche = Umriss − Umriss um 0,15 eingerückt', () => {
    const rs = skinRings(outline, walls, []);
    expect(rs.length).toBeGreaterThan(0);
    expect(unionArea(rs)).toBeCloseTo(ring, 2);
  });
  it('Fenster in der Außenwand ist ausgespart (Breite × Dämmstärke)', () => {
    const rs = skinRings(outline, walls, [{ a: { x: 3, y: k }, b: { x: 4.2, y: k } }]);
    expect(unionArea(rs)).toBeCloseTo(ring - 1.2 * SKIN_M, 2);
  });
  it('Innentür weit weg vom Umriss spart nichts aus; ohne Außenwand an einer Seite dort kein Band', () => {
    expect(unionArea(skinRings(outline, walls, [{ a: { x: 4, y: 3 }, b: { x: 5, y: 3 } }]))).toBeCloseTo(ring, 2);
    const three = walls.slice(0, 3);
    // Westseite ohne Außenwand (z. B. Trennwand zum Nachbarabschnitt): Band nur an drei Seiten
    expect(unionArea(skinRings(outline, three, []))).toBeLessThan(ring - 0.5);
  });
});

describe('shellWalls: Außenwand als tragende Schale, Achsen im Knoten (Dok. 82)', () => {
  // Rechteck 10 × 6 m; der Generator liefert die ganze Außenwand (0,40) mit der Achse in ihrer Mitte (0,20 hinter dem Umriss)
  const outline: P[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 6 }, { x: 0, y: 6 }];
  const h = OUTER_WALL_M / 2;
  const full = (a: P, b: P) => ({ a, b, thicknessM: OUTER_WALL_M, kind: 'outer' });
  const walls = [
    full({ x: h, y: h }, { x: 10 - h, y: h }), full({ x: 10 - h, y: h }, { x: 10 - h, y: 6 - h }),
    full({ x: 10 - h, y: 6 - h }, { x: h, y: 6 - h }), full({ x: h, y: 6 - h }, { x: h, y: h }),
    // Trennwand von Innenfläche zu Innenfläche
    { a: { x: 5, y: OUTER_WALL_M }, b: { x: 5, y: 6 - OUTER_WALL_M }, thicknessM: 0.25, kind: 'party' },
  ];
  const out = shellWalls(walls, outline);
  const k = SHELL_AXIS_M;
  it('Außenwände: 0,25 auf der Achse 0,275 hinter dem Umriss, Ecken im Schnittpunkt der neuen Achsen', () => {
    const outer = out.filter((w) => w.kind === 'outer');
    expect(outer.every((w) => Math.abs(w.thicknessM - SHELL_M) < 1e-9)).toBe(true);
    expect(outer[0]!.a.x).toBeCloseTo(k, 4);
    expect(outer[0]!.a.y).toBeCloseTo(k, 4);
    expect(outer[0]!.b.x).toBeCloseTo(10 - k, 4);
    expect(outer[1]!.a.y).toBeCloseTo(k, 4);
    expect(outer[3]!.b.x).toBeCloseTo(k, 4);
  });
  it('Trennwand an der Innenfläche läuft bis auf die Achse der Schale (Knoten)', () => {
    const p = out.find((w) => w.kind === 'party')!;
    expect(p.a.y).toBeCloseTo(k, 4);
    expect(p.b.y).toBeCloseTo(6 - k, 4);
  });
  it('Wände anderer Stärke (ältere Ergebnisse) bleiben unverändert', () => {
    const old = [{ a: { x: 0.175, y: 0.175 }, b: { x: 9.825, y: 0.175 }, thicknessM: 0.35, kind: 'outer' }];
    expect(shellWalls(old, outline)[0]).toBe(old[0]);
  });
});

describe('forceNodes: tragende Wände auf den Knoten der Außenschalen (Nutzer 24.11.2026)', () => {
  // zwei Außenschalen treffen sich im Knoten (0, 0); die Kernwand endet 10 cm daneben und 5 cm davor
  const sh = (a: P, b: P) => ({ a, b, thicknessM: SHELL_M, kind: 'outer' });
  const X = { a: { x: 0.1, y: 0.05 }, b: { x: 0.1, y: 4 }, thicknessM: 0.25, kind: 'core' };
  const Y = { a: { x: 0.1, y: 4 }, b: { x: 3, y: 4 }, thicknessM: 0.25, kind: 'core' };
  const room = [{ x: 0.225, y: 0.175 }, { x: 3, y: 0.175 }, { x: 3, y: 3.875 }, { x: 0.225, y: 3.875 }];
  const v = {
    walls: [sh({ x: 0, y: 0 }, { x: 5, y: 0 }), sh({ x: 0, y: 0 }, { x: 0, y: -5 }), X, Y],
    drawing: [{ s: 'wallCore', k: 'poly', p: [{ x: -0.025, y: 0.05 }, { x: 0.225, y: 0.05 }, { x: 0.225, y: 4 }, { x: -0.025, y: 4 }] }],
    units: [{ polygon: room, rooms: [{ polygon: room }] }],
    circulation: [], cores: [], doors: [], windows: [],
  };
  const out = forceNodes(v);
  it('Achse durch den Knoten, Ende auf dem Knoten', () => {
    const x = out.walls[2]!;
    expect(x.a.x).toBeCloseTo(0, 4);
    expect(x.a.y).toBeCloseTo(0, 4);
    expect(x.b.x).toBeCloseTo(0, 4);
  });
  it('Wandfläche und Raumkante gehen mit, die anschließende Wand beginnt auf der neuen Achse', () => {
    expect(Math.min(...out.drawing![0]!.p.map((q) => q.x))).toBeCloseTo(-0.125, 3);
    expect(out.units[0]!.rooms[0]!.polygon[0]!.x).toBeCloseTo(0.125, 3);
    expect(out.walls[3]!.a.x).toBeCloseTo(0, 4);
  });
  it('großer Versatz: Wand bleibt, ihr Ende läuft bis auf die Achse der Schale (T-Stoß); ohne Ecke unverändert', () => {
    const far = { ...v, walls: [v.walls[0]!, v.walls[1]!, { ...X, a: { x: 0.4, y: 0.05 }, b: { x: 0.4, y: 4 } }] };
    const t = forceNodes(far).walls[2]!;
    expect(t.a.x).toBeCloseTo(0.4, 4);
    expect(t.a.y).toBeCloseTo(0, 4);
    const one = { ...v, walls: [v.walls[0]!, X] };
    expect(forceNodes(one)).toBe(one);
  });
});

describe('fillCoreGaps: Lücke zwischen Kern und Raum (Stufe 4, schräger Flügel)', () => {
  // Kern 4 × 5 m (Achsen), Kernwände 0,25; darunter eine Diele, deren obere Kante schräg verläuft: rechts 20 cm Luft zur Kernwand,
  // links 5 cm in der Wand
  const cw = (a: P, b: P) => ({ a, b, thicknessM: 0.25, kind: 'core' });
  // Trennwände links und rechts der Diele; der Umriss (Innenfläche 0,25 … 3,75 × … 8) schließt den Bereich
  const walls = [cw({ x: 0, y: 0 }, { x: 4, y: 0 }), cw({ x: 4, y: 0 }, { x: 4, y: 5 }), cw({ x: 4, y: 5 }, { x: 0, y: 5 }), cw({ x: 0, y: 5 }, { x: 0, y: 0 }),
    { a: { x: 0.375, y: 5 }, b: { x: 0.375, y: 8 }, thicknessM: 0.25, kind: 'party' }, { a: { x: 3.625, y: 5 }, b: { x: 3.625, y: 8 }, thicknessM: 0.25, kind: 'party' }];
  const face = 5.125;
  const diele = [{ x: 0.5, y: face - 0.05 }, { x: 3.5, y: face + 0.2 }, { x: 3.5, y: 8 }, { x: 0.5, y: 8 }];
  const v = {
    outline: [{ x: -0.25, y: -5 }, { x: 4.25, y: -5 }, { x: 4.25, y: 8.5 }, { x: -0.25, y: 8.5 }],
    walls,
    units: [{ polygon: diele, woflvM2: 9, rooms: [{ polygon: diele, areaM2: 9 }] }],
    circulation: [],
    cores: [{ landing: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 5 }, { x: 0, y: 5 }], stair: [{ x: 0.2, y: 0.2 }, { x: 3.8, y: 0.2 }, { x: 3.8, y: 3 }, { x: 0.2, y: 3 }] }],
    doors: [],
    windows: [],
  };
  it('Diele reicht danach genau bis an die Kernwand, Fläche nachgeführt', () => {
    const out = fillCoreGaps(v);
    const r = out.units[0]!.rooms[0]! as { polygon: P[]; areaM2: number };
    expect(Math.min(...r.polygon.map((p) => p.y))).toBeCloseTo(face, 3);
    expect(r.polygon.filter((p) => p.y < face + 0.01).length).toBeGreaterThanOrEqual(2);
    const a = Math.abs(r.polygon.reduce((s, p, i) => s + p.x * r.polygon[(i + 1) % r.polygon.length]!.y - r.polygon[(i + 1) % r.polygon.length]!.x * p.y, 0)) / 2;
    expect(a).toBeCloseTo(3 * (8 - face), 2);
    expect(r.areaM2).toBeCloseTo(9 + a - (3 * (8 - face) - 3 * 0.075), 1);
  });
  it('ohne Lücke unverändert', () => {
    const flat = [{ x: 0.5, y: face }, { x: 3.5, y: face }, { x: 3.5, y: 8 }, { x: 0.5, y: 8 }];
    const w = { ...v, units: [{ polygon: flat, rooms: [{ polygon: flat, areaM2: 8.6 }] }] };
    expect(fillCoreGaps(w)).toBe(w);
  });
});

describe('widenCoreCorridors: Dielennische am Kern zu eng', () => {
  // Kernwand (Achse y = 5, 0,25) oben; darunter Dielennische 1,07 m tief bis zur Innenwand (Achse y = 6,245, 0,1) mit Tür ins
  // Schlafzimmer; links und rechts Innenwände, die auf ihr enden
  const face = 5.125;
  const ny = 6.245;
  const walls = [
    { a: { x: 0, y: 5 }, b: { x: 4, y: 5 }, thicknessM: 0.25, kind: 'core' },
    { a: { x: 0.5, y: ny }, b: { x: 3.5, y: ny }, thicknessM: 0.1, kind: 'inner' },
    { a: { x: 0.5, y: face }, b: { x: 0.5, y: ny }, thicknessM: 0.1, kind: 'inner' },
    { a: { x: 3.5, y: ny }, b: { x: 3.5, y: 10 }, thicknessM: 0.1, kind: 'inner' },
  ];
  const diele = [{ x: 0.55, y: face }, { x: 3.45, y: face }, { x: 3.45, y: ny - 0.05 }, { x: 0.55, y: ny - 0.05 }];
  const schlafen = [{ x: 0.55, y: ny + 0.05 }, { x: 3.45, y: ny + 0.05 }, { x: 3.45, y: 10 }, { x: 0.55, y: 10 }];
  const v = {
    walls,
    units: [
      { polygon: diele, woflvM2: 3.1, rooms: [{ type: 'DIELE', polygon: diele, areaM2: 3.1 }] },
      { polygon: schlafen, woflvM2: 10.9, rooms: [{ type: 'SCHLAFEN', polygon: schlafen, areaM2: 10.9 }] },
    ],
    circulation: [],
    cores: [],
    doors: [{ a: { x: 1, y: ny }, b: { x: 1.885, y: ny } }],
    windows: [],
  };
  it('Innenwand rückt, Diele hat danach 1,275 m, Schlafzimmer entsprechend kleiner, Tür und anschließende Wand gehen mit', () => {
    const out = widenCoreCorridors(v);
    const w = out.walls[1]!;
    expect(w.a.y).toBeCloseTo(face + 1.275 + 0.05, 3);
    const d = out.units[0]!.rooms[0]!.polygon;
    expect(Math.max(...d.map((p) => p.y)) - face).toBeCloseTo(1.275, 2);
    const s = out.units[1]!.rooms[0]! as { polygon: P[]; areaM2: number };
    expect(Math.min(...s.polygon.map((p) => p.y))).toBeCloseTo(face + 1.275 + 0.1, 3);
    expect(s.areaM2).toBeCloseTo(10.9 - 2.9 * (1.275 - 1.07), 2);
    expect(out.doors[0]!.a.y).toBeCloseTo(w.a.y, 4);
    expect(out.walls[2]!.b.y).toBeCloseTo(w.a.y, 4);
    expect(out.walls[3]!.a.y).toBeCloseTo(w.a.y, 4);
  });
  it('breit genug: unverändert', () => {
    const wide = { ...v, walls: v.walls.map((x, i) => (i === 1 ? { ...x, a: { x: 0.5, y: 6.6 }, b: { x: 3.5, y: 6.6 } } : x)) };
    expect(widenCoreCorridors(wide)).toBe(wide);
  });
});
