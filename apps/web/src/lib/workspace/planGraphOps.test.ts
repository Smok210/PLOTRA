// Grundriss-Editor E2 (Dok. 57): Wand-Operationen über den Wandgraphen – neue Grundoperationen, 1-Zi → 2-Zi, Vergleich mit der
// bisherigen Polygonrechnung (gespeicherte Bearbeitungen laden weiter mit demselben Ergebnis), Rückgängig über Präfixe.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, compactOps, type PlanOp } from './planEdit';
import { graphCapable, graphNodes, wallAddLine } from './planGraphOps';
import { moveWall as legacyMoveWall, isEditableWall, polyArea, wallChain, wallMoveRange, WALL_GRID_M } from './planWall';
import { addWall as legacyAddWall, isRemovableWall as legacyRemovable, removeWall as legacyRemoveWall } from './planRoomEdit';
import { buildGraph, hostOf } from '../planGraph/graph';
import type { FpModel, FpModelPt, FpVariant } from './floorPlanDto';
import { transferOps } from './planEditor.svelte';
import { describeOps } from './planOpLabels';

const load = (name: string): FpVariant => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as FpVariant;
const neustadt = load('planModel-zeile-neustadt');
const haus2 = load('planModel-zeile-haus2');
const ecke84 = load('planModel-g3-block2-ecke-84grad');
const part = (v: FpVariant): FpModel => (v.model as FpModel[])[0]!;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Wand durch den Schildpunkt eines Raums mit Winkel `deg` (Modellrahmen), von Rand zu Rand */
function drawThrough(v: FpVariant, roomId: string, deg: number, at?: FpModelPt): { a: [number, number]; b: [number, number] } {
  const p = part(v);
  const r = p.rooms.find((x) => x.id === roomId)!;
  const line = wallAddLine(p, { roomId, p: at ?? r.at, angle: deg })!;
  expect(line).not.toBeNull();
  return { a: line.a, b: line.b };
}

describe('Wandgraph im Editor', () => {
  it('Fixtures, die der Graph genau wiedergibt, rechnen über ihn; schiefe Ecken mit anders geschnittenen Polygonen nicht', () => {
    expect(graphCapable(part(neustadt), neustadt.units)).toBe(true);
    expect(graphCapable(part(haus2), haus2.units)).toBe(true);
    expect(graphCapable(part(ecke84), ecke84.units)).toBe(false);
  });

  it('1-Zi → 2-Zi: freie Wand (93,7°) im Wohnraum, T-Anschluss an beiden Enden; neuer Raum mit Fenster heißt Schlafen, Wohnungstyp 2-Zi', () => {
    const p0 = part(neustadt);
    const living = p0.rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
    const { a, b } = drawThrough(neustadt, living.id, 93.7, [living.at[0] + 1.2, living.at[1]]);
    const op: PlanOp = { op: 'wall.draw', id: 'nw1', a, b, door: true };
    const res = applyPlanOps(neustadt, [op]);
    expect(res.skipped).toBe(0);
    const u = res.variant.units.find((x) => x.index === 1)!;
    expect(u.unitType).toBe('2Zi');
    const neu = u.rooms.find((r) => r.type === 'SCHLAFEN')!;
    expect(neu.label).toBe('Schlafen');
    const wo = u.rooms.find((r) => r.type === 'WOHNEN')!;
    // Flächenbilanz: vorher = beide Teile + Wandband (0,1 m × Länge)
    const w = res.parts![0]!.walls.find((x) => x.id === 'nw1')!;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    expect(neu.areaM2 + wo.areaM2).toBeCloseTo(33.28 - len * 0.1, 1);
    expect((w as { origin?: string }).origin).toBe('nutzer');
    // Enden: T-Stöße auf den Wänden (Knoten auf der Achse einer durchlaufenden Wand)
    const g = buildGraph(res.parts![0]!.walls);
    const gw = g.walls.get('nw1')!;
    expect([hostOf(g, gw.a), hostOf(g, gw.b)].every(Boolean)).toBe(true);
    // Tür in der neuen Wand, Räume beidseits
    const d = res.parts![0]!.doors.find((x) => x.id === 'nw1.d')!;
    expect(d.rooms).toContain('nw1.r');
    expect(d.rooms).toContain(living.id);
    // Fenster des neuen Raums zeigen auf ihn
    expect(res.parts![0]!.windows.some((f) => f.roomId === 'nw1.r')).toBe(true);
    // Rückgängig: ohne die Operation wieder 1-Zi
    expect(applyPlanOps(neustadt, []).variant.units[0]!.unitType).toBe('1Zi');
    // Löschen der gezeichneten Wand: Räume verschmelzen, wieder 1-Zi, Fläche wie vorher
    const back = applyPlanOps(neustadt, [op, { op: 'wall.remove', id: 'nw1' }]);
    expect(back.skipped).toBe(0);
    const u2 = back.variant.units.find((x) => x.index === 1)!;
    expect(u2.unitType).toBe('1Zi');
    expect(u2.rooms.find((r) => r.type === 'WOHNEN')!.areaM2).toBeCloseTo(33.28, 1);
    expect(u2.rooms).toHaveLength(4);
  });

  it('Beispiel des Nutzers: Wohnen/Kochen/Essen 42 m² an der 84°-Ecke per Wand in 2-Zi umbauen', () => {
    // das Teilstück gibt der Graph nicht genau wieder (Polygone der schiefen Ecke anders geschnitten): „Wand einfügen“ rechnet dort mit
    // Polygonen, der Wohnungstyp wird trotzdem nachgezählt; freie Wände (wall.draw) gibt es dort erst mit E4
    const p0 = part(ecke84);
    const living = p0.rooms.find((r) => r.unitId === 'u2' && r.type === 'WOHNEN')!;
    const res = applyPlanOps(ecke84, [{ op: 'wall.add', id: 'nw1', roomId: living.id, p: living.at, angle: 90 - 5.72 }]);
    expect(res.skipped).toBe(0);
    const u = res.variant.units.find((x) => x.index === 2)!;
    expect(u.unitType).toBe('2Zi');
    expect(u.rooms).toHaveLength(5);
    for (const r of u.rooms) expect(Math.abs(polyArea(r.polygon) - r.areaM2)).toBeLessThan(0.02);
    const { a, b } = drawThrough(ecke84, living.id, 90 - 5.72);
    expect(applyPlanOps(ecke84, [{ op: 'wall.draw', id: 'nw2', a, b }]).skipped).toBe(1);
  });

  it('freies Wandende: Wand nur bis in den Raum – kein neuer Raum, der Raum umfließt sie', () => {
    const p0 = part(neustadt);
    const living = p0.rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
    const { a, b } = drawThrough(neustadt, living.id, 90, [living.at[0] + 1.2, living.at[1]]);
    const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const res = applyPlanOps(neustadt, [{ op: 'wall.draw', id: 'nw2', a, b: mid }]);
    expect(res.skipped).toBe(0);
    const u = res.variant.units.find((x) => x.index === 1)!;
    expect(u.rooms).toHaveLength(4);
    expect(u.unitType).toBe('1Zi');
    expect(u.rooms.find((r) => r.type === 'WOHNEN')!.areaM2).toBeLessThan(33.28);
  });

  it('Wand teilen: w.1/w.2 mit Eltern-ID, Türen nach Lage an den Teilen, Räume unverändert; danach lässt sich die Kette verschieben', () => {
    const p0 = part(neustadt);
    const w = p0.walls.find((x) => x.id === 'w30')!;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const doors = p0.doors.filter((d) => d.wallId === 'w30');
    const t = doors.length ? (doors[0]!.t + doors[0]!.width / 2 + 0.3 < len - 0.1 ? doors[0]!.t + doors[0]!.width / 2 + 0.2 : doors[0]!.t - doors[0]!.width / 2 - 0.2) : len / 2;
    const res = applyPlanOps(neustadt, [{ op: 'wall.split', id: 'w30', t }]);
    expect(res.skipped).toBe(0);
    const p = res.parts![0]!;
    expect(p.walls.some((x) => x.id === 'w30')).toBe(false);
    const w1 = p.walls.find((x) => x.id === 'w30.1')!, w2 = p.walls.find((x) => x.id === 'w30.2')!;
    expect((w1 as { parent?: string }).parent).toBe('w30');
    expect(Math.hypot(w1.b[0] - w1.a[0], w1.b[1] - w1.a[1]) + Math.hypot(w2.b[0] - w2.a[0], w2.b[1] - w2.a[1])).toBeCloseTo(len, 4);
    for (const d of doors) expect(['w30.1', 'w30.2']).toContain(p.doors.find((x) => x.id === d.id)!.wallId);
    expect(res.variant.units.map((u) => u.rooms.map((r) => r.areaM2))).toEqual(neustadt.units.map((u) => u.rooms.map((r) => r.areaM2)));
  });

  it('Knoten verschieben: T-Anschluss gleitet auf seiner Wand, die Wand dreht sich nicht weg; Außen- und Kernknoten bleiben fest', () => {
    const p0 = part(neustadt);
    const nodes = graphNodes(p0);
    const t = nodes.find((n) => n.tJoint && n.movable && n.walls.includes('w28'))!;
    expect(t).toBeDefined();
    const res = applyPlanOps(neustadt, [{ op: 'node.move', id: 'w28', p: t.p, to: [t.p[0], t.p[1] - 0.3] }]);
    expect(res.skipped).toBe(0);
    expect(res.touchedWalls.has('w28')).toBe(true);
    const corner = nodes.find((n) => !n.movable)!;
    expect(applyPlanOps(neustadt, [{ op: 'node.move', id: corner.walls[0]!, p: corner.p, to: [corner.p[0] + 0.5, corner.p[1]] }]).skipped).toBe(1);
  });

  it('Wand drehen über zwei Knoten: Raumfläche folgt, nichts überlappt', () => {
    const p0 = part(neustadt);
    const w = p0.walls.find((x) => x.id === 'w28')!;
    const g = buildGraph(p0.walls);
    const gw = g.walls.get('w28')!;
    const free = [gw.a, gw.b].map((id) => g.nodes.get(id)!).find((nd) => !graphNodes(p0).find((x) => x.p[0] === nd.p[0] && x.p[1] === nd.p[1])?.tJoint);
    const end = free ?? g.nodes.get(gw.b)!;
    const res = applyPlanOps(neustadt, [{ op: 'node.move', id: 'w28', p: end.p, to: [end.p[0], end.p[1] + 0.4] }]);
    expect(res.skipped, JSON.stringify(w)).toBe(0);
    const u = res.variant.units.find((x) => x.index === 1)!;
    const sum0 = neustadt.units[0]!.rooms.reduce((s, r) => s + r.areaM2, 0), sum1 = u.rooms.reduce((s, r) => s + r.areaM2, 0);
    expect(Math.abs(sum1 - sum0)).toBeLessThan(0.15);
  });

  it('Rückgängig über Präfixe und compactOps: gleiches Ergebnis', () => {
    const p0 = part(neustadt);
    const living = p0.rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
    const { a, b } = drawThrough(neustadt, living.id, 93.7, [living.at[0] + 1.2, living.at[1]]);
    const ops: PlanOp[] = [{ op: 'wall.draw', id: 'nw1', a, b }, { op: 'room.set', id: 'nw1.r', type: 'ZIMMER', label: 'Arbeiten' }, { op: 'wall.split', id: 'w30', t: 1.8 }, { op: 'wall.move', id: 'w28', delta: -0.25 }];
    const full = applyPlanOps(neustadt, ops);
    expect(full.skipped).toBe(0);
    expect(full.variant.units[0]!.rooms.find((r) => r.label === 'Arbeiten')?.type).toBe('ZIMMER');
    for (let k = 0; k <= ops.length; k++) {
      const r1 = applyPlanOps(neustadt, ops.slice(0, k)), r2 = applyPlanOps(neustadt, ops.slice(0, k));
      expect(JSON.stringify(r1.variant.units)).toBe(JSON.stringify(r2.variant.units));
    }
    expect(JSON.stringify(applyPlanOps(neustadt, compactOps(ops)).variant.units)).toBe(JSON.stringify(full.variant.units));
    // Neu anwenden auf dieselbe Ausgangsfassung überträgt alles
    expect(transferOps(neustadt, ops).dropped).toEqual([]);
    expect(describeOps(neustadt, ops)).toHaveLength(ops.length);
  });
});

/**
 * Gespeicherte Bearbeitungen (Op-Listen in floorplan_edits) bleiben gültig: die bisherigen Operationen behalten ihr Format und
 * rechnen jetzt über den Graphen. Vergleich mit der bisherigen Polygonrechnung: gleiche Räume, Flächen bis 3 dm².
 */
describe('bisherige Operationen: Graph = bisherige Polygonrechnung', () => {
  const compare = (v: FpVariant, ops: PlanOp[], legacy: (p: FpModel, u: FpVariant['units']) => FpVariant['units'] | null, tag: string) => {
    const res = applyPlanOps(v, ops);
    const old = legacy(clone(part(v)), v.units);
    if (!old) { expect(res.skipped, tag).toBe(1); return; }
    expect(res.skipped, tag).toBe(0);
    const a = res.variant.units.map((u) => u.rooms.map((r) => r.areaM2).sort((x, y) => x - y));
    const b = old.map((u) => u.rooms.map((r) => r.areaM2).sort((x, y) => x - y));
    expect(a.map((x) => x.length), tag).toEqual(b.map((x) => x.length));
    a.forEach((rs, i) => rs.forEach((x, j) => expect(Math.abs(x - b[i]![j]!), `${tag} Wohnung ${i + 1}`).toBeLessThan(0.03)));
  };
  for (const [name, v] of [['neustadt', neustadt], ['haus2', haus2]] as const) {
    it(`${name}: alle Innen- und Trennwände ± 2 Raster verschieben`, () => {
      for (const w of part(v).walls.filter(isEditableWall)) {
        const c = wallChain(part(v), w.id);
        if (!c) continue;
        const [lo, hi] = wallMoveRange(part(v), c);
        for (const d of [2 * WALL_GRID_M, -2 * WALL_GRID_M]) {
          if (d < lo || d > hi) continue;
          compare(v, [{ op: 'wall.move', id: w.id, delta: d }], (p, u) => legacyMoveWall(p, u, w.id, d)?.units ?? null, `${w.id} ${d}`);
        }
      }
    });
    it(`${name}: jede löschbare Wand löschen`, () => {
      for (const w of part(v).walls.filter((x) => legacyRemovable(part(v), x.id))) compare(v, [{ op: 'wall.remove', id: w.id }], (p, u) => legacyRemoveWall(p, u, w.id)?.units ?? null, w.id);
    });
    it(`${name}: in jedem Wohnraum eine Wand einfügen (quer und längs)`, () => {
      for (const r of part(v).rooms.filter((x) => x.unitId && x.areaM2 > 8)) {
        for (const angle of [0, 90]) {
          const spec = { id: 'nwc', roomId: r.id, p: r.at, angle };
          compare(v, [{ op: 'wall.add', ...spec }], (p, u) => legacyAddWall(p, u, spec)?.units ?? null, `${r.id} ${angle}`);
        }
      }
    });
  }
});
