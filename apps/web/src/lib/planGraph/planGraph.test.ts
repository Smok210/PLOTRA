// Wandgraph (Dok. 57 E2): Graph, Flächenableitung und Grundoperationen an kleinen Beispielen und an allen Fixtures.

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import polygonClipping from 'polygon-clipping';
import { buildGraph, cloneGraph, hostOf, wallsAt, type WallLike, type GWallKind } from './graph';
import { deriveFaces, faceAt, keyholeRing } from './faces';
import { addWall, moveChain, moveNode, removeWall, splitWall } from './ops';
import { signedArea, type Pt } from './geom';
import { parseFpModel, type FpVariant } from '../workspace/floorPlanDto';

let n = 0;
const W = (a: Pt, b: Pt, thickness: number, kind: GWallKind = 'innen'): WallLike => ({ id: `w${++n}`, a, b, thickness, kind, tragend: false });
/** Rechteck aus Außenwänden (Achsen), gegen den Uhrzeigersinn */
const box = (x0: number, y0: number, x1: number, y1: number, t = 0.3, kind: GWallKind = 'aussen'): WallLike[] => [W([x0, y0], [x1, y0], t, kind), W([x1, y0], [x1, y1], t, kind), W([x1, y1], [x0, y1], t, kind), W([x0, y1], [x0, y0], t, kind)];
const area = (r: readonly Pt[]): number => Math.abs(signedArea(r));

/** Prüfwert: Achsfläche minus Wandbänder (Achse ± halbe Stärke, Enden um die halbe Stärke verlängert), per Polygonverknüpfung */
function oracle(walls: readonly WallLike[], at: Pt): number {
  const close = (r: Pt[]): [number, number][] => [...r, r[0]!].map((p) => [p[0], p[1]]);
  const bands = walls.map((w) => {
    const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], l = Math.hypot(dx, dy), ex = dx / l, ey = dy / l, h = w.thickness / 2;
    const P = (t: number, o: number): Pt => [w.a[0] + ex * t - ey * o, w.a[1] + ey * t + ex * o];
    return [close([P(-h, -h), P(l + h, -h), P(l + h, h), P(-h, h)])];
  });
  const big: [number, number][][] = [close([[-100, -100], [100, -100], [100, 100], [-100, 100]])];
  const pieces = polygonClipping.difference(big as never, ...(bands as never[]));
  const inRing = (p: Pt, r: readonly (readonly number[])[]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i]!, b = r[j]!; if (a[1]! > p[1] !== b[1]! > p[1] && p[0] < ((b[0]! - a[0]!) * (p[1] - a[1]!)) / (b[1]! - a[1]!) + a[0]!) c = !c; } return c; };
  const pg = pieces.find((x) => inRing(at, x[0]!) && !x.slice(1).some((h) => inRing(at, h)));
  if (!pg) return 0;
  return pg.reduce((s, r, i) => s + (i ? -1 : 1) * area(r.slice(0, -1) as Pt[]), 0);
}

describe('Flächen aus Wänden', () => {
  it('T-Stoß: Innenwand von Achse zu Achse teilt das Rechteck in zwei Räume; Enden an der Fläche werden bis zur Achse geführt', () => {
    // Generator-Art: die Innenwand endet an den Flächen der Außenwände (0,15 m vor der Achse)
    const walls = [...box(0, 0, 6, 4), W([2, 0.15], [2, 3.85], 0.1)];
    const g = buildGraph(walls);
    const inner = g.walls.get(walls[4]!.id)!;
    expect(inner.trimA).toBeCloseTo(0.15, 6);
    expect(inner.trimB).toBeCloseTo(0.15, 6);
    expect(hostOf(g, inner.a)?.id).toBe(walls[0]!.id);
    const faces = deriveFaces(g);
    expect(faces).toHaveLength(2);
    const left = faceAt(faces, [1, 2])!, right = faceAt(faces, [4, 2])!;
    expect(left.area).toBeCloseTo((2 - 0.15 - 0.05) * (4 - 0.3), 6);
    expect(right.area).toBeCloseTo((6 - 2 - 0.15 - 0.05) * (4 - 0.3), 6);
    expect(left.area).toBeCloseTo(oracle(walls, [1, 2]), 6);
  });

  it('L-Stoß: L-förmiger Raum, Ecken mit Gehrung', () => {
    const t = 0.3;
    const pts: Pt[] = [[0, 0], [6, 0], [6, 3], [3, 3], [3, 6], [0, 6]];
    const walls = pts.map((p, i) => W(p, pts[(i + 1) % pts.length]!, t, 'aussen'));
    const faces = deriveFaces(buildGraph(walls));
    expect(faces).toHaveLength(1);
    expect(faces[0]!.clear).toHaveLength(6);
    expect(faces[0]!.area).toBeCloseTo(oracle(walls, [1, 1]), 6);
  });

  it.each([84, 96, 84.3, 93.7])('schiefe Wand (%f°): Trapezraum, Fläche wie Achsfläche minus Wandbänder', (deg) => {
    const rad = (deg * Math.PI) / 180;
    const top: Pt = [4 * Math.cos(rad), 4 * Math.sin(rad)];
    const pts: Pt[] = [[0, 0], [7, 0], [7 + top[0], top[1]], top];
    const walls = pts.map((p, i) => W(p, pts[(i + 1) % pts.length]!, i === 1 ? 0.1 : 0.3, i === 1 ? 'innen' : 'aussen'));
    const faces = deriveFaces(buildGraph(walls));
    const c: Pt = [3.5 + top[0] / 2, top[1] / 2];
    // Prüfwert mit eckigen Bandenden: an den schiefen Ecken mit verschiedenen Stärken weicht er um < 3 cm² von der Gehrung ab
    expect(faceAt(faces, c)!.area).toBeCloseTo(oracle(walls, c), 3);
  });

  it('Insel-Kern: frei stehender Kern ist ein Loch der umgebenden Fläche; der Ring mit Steg hat dieselbe Fläche', () => {
    const walls = [...box(0, 0, 10, 8), ...box(4, 3, 6, 5, 0.25, 'kern')];
    const faces = deriveFaces(buildGraph(walls));
    const f = faceAt(faces, [1, 1])!;
    expect(f.holeAxes).toHaveLength(1);
    expect(f.clearHoles).toHaveLength(1);
    expect(f.area).toBeCloseTo(oracle(walls, [1, 1]), 6);
    const ring = keyholeRing(f);
    expect(area(ring)).toBeCloseTo(f.area, 6);
    // der Kern selbst ist eine eigene Fläche
    expect(faceAt(faces, [5, 4])!.area).toBeCloseTo(oracle(walls, [5, 4]), 6);
  });

  it('Gebäudefuge: zwei Häuser mit doppelter Außenwand und 2 cm Fuge – die Fuge ist eine Fläche ohne lichte Weite, beide Räume stimmen', () => {
    const walls = [...box(0, 0, 6, 5), ...box(6.32, 0, 12, 5)];
    const faces = deriveFaces(buildGraph(walls));
    expect(faceAt(faces, [3, 2])!.area).toBeCloseTo(oracle(walls, [3, 2]), 6);
    expect(faceAt(faces, [9, 2])!.area).toBeCloseTo(oracle(walls, [9, 2]), 6);
    const fuge = faceAt(faces, [6.16, 2]);
    expect(fuge === null || fuge.area === 0).toBe(true);
  });

  it('frei stehende Wand (freies Ende): der Raum umfließt sie, Fläche minus Wandkörper mit Kopf', () => {
    const walls = [...box(0, 0, 6, 4), W([3, 0.15], [3, 2.5], 0.1)];
    const faces = deriveFaces(buildGraph(walls));
    expect(faces).toHaveLength(1);
    expect(faces[0]!.area).toBeCloseTo(oracle(walls, [1, 1]), 6);
  });
});

describe('Grundoperationen', () => {
  const room = (): WallLike[] => [...box(0, 0, 8, 5), W([4, 0.15], [4, 4.85], 0.1)];

  it('Wand frei einfügen mit 93,7°: beide Enden T-Stoß auf den Wänden, Raum geteilt, Summe = vorher minus Wandband', () => {
    const g0 = buildGraph(room());
    const g = cloneGraph(g0);
    const rad = (93.7 * Math.PI) / 180;
    const p: Pt = [6, 2.5], u: Pt = [Math.cos(rad), Math.sin(rad)];
    const r = addWall(g, { id: 'nw', a: [p[0] - u[0] * 2.4, p[1] - u[1] * 2.4], b: [p[0] + u[0] * 2.4, p[1] + u[1] * 2.4], thickness: 0.1 });
    expect(r).not.toBeNull();
    expect(r!.snaps.map((s) => s.kind)).toEqual(['wall', 'wall']);
    expect(hostOf(g, r!.wall.a)).not.toBeNull();
    expect(hostOf(g, r!.wall.b)).not.toBeNull();
    // an der Außenwand endet der Wandkörper an der Fläche
    expect(r!.wall.trimA).toBeGreaterThan(0.149);
    const before = faceAt(deriveFaces(g0), [6, 2.5])!.area;
    const F = deriveFaces(g);
    const a = faceAt(F, [5, 2.5])!.area, b = faceAt(F, [7.5, 2.5])!.area;
    const len = (5 - 0.3) / Math.sin(rad);
    expect(a + b).toBeCloseTo(before - len * 0.1, 3);
  });

  it('Wand darf keine Außen-/Trennwand kreuzen; zu kurze Wand und doppelte Kennung werden abgelehnt', () => {
    const g = buildGraph(room());
    expect(addWall(g, { id: 'x', a: [2, 2], b: [10, 2], thickness: 0.1 })).toBeNull();
    expect(addWall(g, { id: 'y', a: [2, 2], b: [2.05, 2], thickness: 0.1 })).toBeNull();
    expect(addWall(g, { id: [...g.walls.keys()][0]!, a: [1, 1], b: [1, 3], thickness: 0.1 })).toBeNull();
  });

  it('Wand löschen: Flächen verschmelzen, Knoten ohne Wand entfallen', () => {
    const walls = room();
    const g = buildGraph(walls);
    expect(deriveFaces(g)).toHaveLength(2);
    expect(removeWall(g, walls[4]!.id)).toBe(true);
    const F = deriveFaces(g);
    expect(F).toHaveLength(1);
    expect(g.nodes.size).toBe(4);
    expect(F[0]!.area).toBeCloseTo(7.7 * 4.7, 6);
  });

  it('Wand teilen: w.1 und w.2 mit Eltern-ID, Flächen unverändert', () => {
    const walls = room();
    const g = buildGraph(walls);
    const id = walls[4]!.id;
    const a0 = deriveFaces(g).map((f) => f.area).sort();
    const r = splitWall(g, id, [4, 2]);
    expect(r?.first.id).toBe(`${id}.1`);
    expect(r?.second.parent).toBe(id);
    expect(deriveFaces(g).map((f) => f.area).sort()).toEqual(a0);
  });

  it('Knoten verschieben: Wand dreht sich, T-Anschluss bleibt auf der Wand, angeschlossene Wand folgt', () => {
    const walls = [...room(), W([4, 2], [8, 2], 0.1)];
    const g = buildGraph(walls);
    const inner = g.walls.get(walls[4]!.id)!;
    // oberes Ende der Innenwand nach rechts: sie wird schief, die Querwand bei y = 2 bleibt angeschlossen
    expect(moveNode(g, inner.b, [5, 4.85])).toBe(true);
    const cross = g.walls.get(walls[5]!.id)!;
    expect(hostOf(g, cross.a)?.id).toBe(inner.id);
    const F = deriveFaces(g);
    expect(F).toHaveLength(3);
    // ein T-Knoten bleibt beim Verschieben auf seiner Wand
    const t = g.walls.get(walls[4]!.id)!.a;
    expect(moveNode(g, t, [3, 1])).toBe(true);
    expect(g.nodes.get(t)!.p[1]).toBeCloseTo(0, 6);
  });

  it('Kette verschieben: angeschlossene Wand wird länger, stehen bleibende Fortsetzung → Versatz statt Kürzen', () => {
    const walls = [...box(0, 0, 8, 6), W([0, 3], [4, 3], 0.1), W([4, 3], [8, 3], 0.1), W([4, 3], [4, 6], 0.1)];
    const g = buildGraph(walls);
    // w(0,3)-(4,3) nach oben: am Knoten (4,3) läuft die Fortsetzung stehen, die Querwand nach oben trägt das neue Ende
    expect(moveChain(g, [walls[4]!.id], [0, 1], 0.5)).toBe(true);
    const w = g.walls.get(walls[4]!.id)!;
    expect(g.nodes.get(w.b)!.p).toEqual([4, 3.5]);
    expect(hostOf(g, w.b)?.id).toBe(walls[6]!.id);
    expect(deriveFaces(g)).toHaveLength(3);
    expect(wallsAt(g, w.a)).toHaveLength(1);
  });
});

// ---- alle Fixtures ----
const fixtureDir = new URL('../workspace/__fixtures__/', import.meta.url);
const g3Dir = new URL('../../../../../packages/floorplan/test/fixtures/g3/', import.meta.url);
const variants: { name: string; v: FpVariant }[] = [
  ...readdirSync(fixtureDir).filter((f) => f.startsWith('planModel')).map((f) => ({ name: f, v: JSON.parse(readFileSync(new URL(f, fixtureDir), 'utf8')) as FpVariant })),
  ...readdirSync(g3Dir).filter((f) => f.endsWith('.json')).flatMap((f) => (JSON.parse(readFileSync(new URL(f, g3Dir), 'utf8')) as { dto: { variants: FpVariant[] } }).dto.variants.map((v, i) => ({ name: `g3/${f}#${i}`, v })))
];
/** echte Generator-Pläne (nicht nachgebildet): ohne Lücken, jeder Wohnraum in einer eigenen Fläche mit seiner Modellfläche */
const REAL = ['planModel-zeile-neustadt.json', 'planModel-zeile-haus2.json', 'planModel-staging-848a.json', 'planModel-gerade.json', 'planModel-g3-block2-ecke-84grad.json', 'planModel-g3-block3-gebaeudefuge.json', 'g3/block2-ecke-84grad.json#0', 'g3/block3-gebaeudefuge.json#0'];

describe('Fixtures', () => {
  it.each(variants.map((x) => [x.name, x.v] as const))('%s: Graph und Flächen ohne Fehler, jeder Wohnraum liegt in einer Fläche', (name, v) => {
    const parts = parseFpModel(v);
    expect(parts, name).not.toBeNull();
    for (const part of parts!) {
      const g = buildGraph(part.walls);
      const F = deriveFaces(g);
      for (const f of F) for (const p of [...f.clear, ...f.clearHoles.flat()]) expect(p.every(Number.isFinite)).toBe(true);
      for (const r of part.rooms.filter((x) => x.unitId)) expect(faceAt(F, r.at), `${name} ${r.id}`).not.toBeNull();
      if (!REAL.includes(name)) continue;
      // keine Lücken: jedes Wandende liegt an einem Knoten mit weiterer Wand oder als T-Stoß auf einer Wand
      const free = [...g.nodes.values()].filter((nd) => wallsAt(g, nd.id).length === 1 && !hostOf(g, nd.id));
      expect(free.map((x) => wallsAt(g, x.id)[0]!.id), name).toEqual([]);
      // Wohnräume: je eine eigene Fläche, Fläche wie im Modell (Keile an schiefen Ecken: Vorsatzschalen, ±0,7 m²)
      const seen = new Map<unknown, string>();
      for (const r of part.rooms.filter((x) => x.unitId)) {
        const f = faceAt(F, r.at)!;
        if (seen.has(f)) continue; // offene Raumgrenze ohne Wand (Diele/Flur der Gebäudefuge): eine Fläche
        seen.set(f, r.id);
        const tol = (part.linings ?? []).some((l) => l.roomId === r.id) ? 0.7 : 0.15;
        expect(Math.abs(f.area - r.areaM2), `${name} ${r.id} ${r.type} ${f.area} ≠ ${r.areaM2}`).toBeLessThan(tol);
      }
    }
  });
});
