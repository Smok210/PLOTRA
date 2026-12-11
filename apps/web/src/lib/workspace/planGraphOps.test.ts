// Grundriss-Editor E2 (Dok. 57): Wand-Operationen über den Wandgraphen – neue Grundoperationen, 1-Zi → 2-Zi, Vergleich mit der
// bisherigen Polygonrechnung (gespeicherte Bearbeitungen laden weiter mit demselben Ergebnis), Rückgängig über Präfixe.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, compactOps, dtoRoomOf, type PlanOp } from './planEdit';
import { graphBaseDeviations, graphCapable, graphDrawWall, graphMismatches, graphMoveWall, graphNodes, graphRemoveWall, wallAddLine, wallMoveAny } from './planGraphOps';
import { moveWall as legacyMoveWall, isEditableWall, polyArea, wallChain, wallMoveRange, WALL_GRID_M } from './planWall';
import { addWall as legacyAddWall, isRemovableWall as legacyRemovable, removeWall as legacyRemoveWall } from './planRoomEdit';
import { buildGraph, hostOf } from '../planGraph/graph';
import { lastGraphFailure } from '../planGraph/sync';
import { faceAt, graphAndFaces } from '../planGraph/faces';
import { minusLinings } from '../planGraph/match';
import { graphFailure } from '../planGraph/reasons';
import { fixture } from './__fixtures__/fixture';
import polygonClipping from 'polygon-clipping';
import type { FpModel, FpModelPt, FpVariant } from './floorPlanDto';
import { transferOps } from './planEditor.svelte';
import { describeOps } from './planOpLabels';
import { furnitureFrame, frameToModel } from '@plotra/engine/clearances';

const load = (name: string): FpVariant => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as FpVariant;
const neustadt = load('planModel-zeile-neustadt');
const haus2 = load('planModel-zeile-haus2');
const ecke84 = load('planModel-g3-block2-ecke-84grad');
const FIXTURES = ['planModel-zeile-neustadt', 'planModel-zeile-haus2', 'planModel-staging-848a', 'planModel-gerade', 'planModel-stufe1', 'planModel-stufe2', 'planModel-stufe3', 'planModel-stufe4', 'planModel-g3-block2-ecke-84grad', 'planModel-g3-block3-gebaeudefuge'] as const;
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
  it('alle Fixtures (auch schiefe: 84°-Ecke, Gebäudefuge, Stufen 1/2/4) rechnen über den Graphen; Räume bis 1 dm² genau', () => {
    for (const name of FIXTURES) {
      const v = load(name);
      for (const p of v.model as FpModel[]) {
        expect(graphCapable(p, v.units ?? []), name).toBe(true);
        const mm = graphMismatches(p, v.units ?? []);
        // Stufe 2 (DTO 29, vor G3): das Modell hat Lücken (Wände bis 9 cm neben ihrem Knoten), die Modellflächen kommen aus der Teilung
        // und weichen von den eigenen Wänden um 6–49 dm² ab (r10 Flur: Fläche der Teilung reicht nicht bis zur Wand; r11 Zimmer 7 dm², unter 1 %
        // – über 3 dm² zählt das nicht mehr als Rundung, Fuzz 19.11.). Der Graph
        // schließt die Lücken, die Wände bestätigen die Ableitung: Basisabweichung, die Räume rechnen trotzdem über den Graphen
        // (siehe „Altpläne“ unten)
        expect(mm, name).toEqual([]);
        const base = graphBaseDeviations(p, v.units ?? []).map((m) => m.roomId).sort();
        // Stufe 4: Diele r2 6,88 m², Wände 6,91 m² (3,2 dm²)
        expect(base, name).toEqual(name === 'planModel-stufe2' ? ['r10', 'r11', 'r13', 'r18', 'r9'] : name === 'planModel-stufe4' ? ['r2'] : []);
      }
    }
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

  it('Teilung nahe der Küchenzeile: der Teil mit der Küche bleibt Wohnen/Kochen, der neue Raum bekommt die übrige Fläche', () => {
    const p0 = part(neustadt);
    const living = p0.rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
    const k = p0.furniture.find((f) => f.roomId === living.id && f.type === 'kuechenzeile')!;
    expect(k).toBeTruthy();
    const fr = furnitureFrame(p0 as never, k as never)!;
    const c = frameToModel(fr, 0, fr.d / 2);
    // Wand quer zur Linie Küche → Raummitte, auf halbem Weg: der Küchenteil ist der kleinere
    const v = [living.at[0] - c[0], living.at[1] - c[1]];
    const deg = (Math.atan2(v[1], v[0]) * 180) / Math.PI + 90;
    const { a, b } = drawThrough(neustadt, living.id, deg, [c[0] + v[0] * 0.5, c[1] + v[1] * 0.5]);
    const res = applyPlanOps(neustadt, [{ op: 'wall.draw', id: 'nw1', a, b }]);
    expect(res.skipped).toBe(0);
    const pr = res.parts![0]!;
    expect(pr.rooms.find((r) => r.id === living.id)!.type).toBe('WOHNEN');
    const neu = pr.rooms.find((r) => r.id === 'nw1.r')!;
    expect(pr.furniture.find((f) => f.id === k.id)!.roomId).toBe(living.id);
    const u = res.variant.units.find((x) => x.index === 1)!;
    const wo = u.rooms.find((r) => r.type === 'WOHNEN')!;
    const other = u.rooms.find((r) => r.type === 'SCHLAFEN' || r.type === 'ZIMMER')!;
    expect(wo.areaM2).toBeLessThan(other.areaM2);
    expect(neu.type).toBe(other.type);
    // Wand wieder löschen: der Raum mit der Küche (Wohnen) setzt sich fort, der neue geht in ihm auf
    const back = applyPlanOps(neustadt, [{ op: 'wall.draw', id: 'nw1', a, b }, { op: 'wall.remove', id: 'nw1' }]);
    expect(back.skipped).toBe(0);
    expect(back.parts![0]!.rooms.find((r) => r.id === living.id)!.type).toBe('WOHNEN');
    expect(back.parts![0]!.rooms.some((r) => r.id === 'nw1.r')).toBe(false);
    expect(back.variant.units.find((x) => x.index === 1)!.unitType).toBe('1Zi');
  });

  it('Beispiel des Nutzers: Wohnen/Kochen/Essen 42 m² an der 84°-Ecke per Wand in 2-Zi umbauen (Graph, auch freie Wand)', () => {
    const p0 = part(ecke84);
    const living = p0.rooms.find((r) => r.unitId === 'u2' && r.type === 'WOHNEN')!;
    for (const op of [
      { op: 'wall.add', id: 'nw1', roomId: living.id, p: living.at, angle: 90 - 5.72 } as PlanOp,
      { op: 'wall.draw', id: 'nw1', ...drawThrough(ecke84, living.id, 90 - 5.72) } as PlanOp
    ]) {
      const res = applyPlanOps(ecke84, [op]);
      expect(res.skipped, op.op).toBe(0);
      const u = res.variant.units.find((x) => x.index === 2)!;
      expect(u.unitType).toBe('2Zi');
      expect(u.rooms).toHaveLength(5);
      for (const r of u.rooms) expect(Math.abs(polyArea(r.polygon) - r.areaM2)).toBeLessThan(0.02);
      // Flächenbilanz: beide Teile + Wandband = alter Raum (Diele, Bad, Abstellraum unverändert)
      const w = res.parts![0]!.walls.find((x) => x.id === 'nw1')!;
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      const neu = u.rooms.filter((r) => r.type === 'WOHNEN' || r.type === 'ZIMMER' || r.type === 'SCHLAFEN');
      expect(neu.reduce((s, r) => s + r.areaM2, 0) + len * 0.1).toBeCloseTo(41.05, 1);
      const u0 = ecke84.units.find((x) => x.index === 2)!;
      for (const t of ['DIELE', 'BAD', 'ABSTELL']) expect(u.rooms.find((r) => r.type === t)!.areaM2).toBe(u0.rooms.find((r) => r.type === t)!.areaM2);
    }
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
  /**
   * `skew` (schiefe Pläne: 84°-Ecke, Gebäudefuge): die bisherige Polygonrechnung schneidet die Polygone der Variante (Keil im Polygon,
   * halbierte Außenwand), der Graph rechnet aus den Wänden – Flächen bis 10 dm² plus Keil (unten) verschieden. Der Graph kann dort mehr (die
   * Polygonrechnung lehnt manche Operation ab); er lehnt nur ab, wo zwei Räume ein Polygon teilen (Gebäudefuge, Grund „shared“).
   */
  const compare = (v: FpVariant, ops: PlanOp[], legacy: (p: FpModel, u: FpVariant['units']) => FpVariant['units'] | null, tag: string, skew = false) => {
    const res = applyPlanOps(v, ops);
    const why = lastGraphFailure;
    const old = legacy(clone(part(v)), v.units);
    if (!old) { if (!skew) expect(res.skipped, tag).toBe(1); return; }
    // zwei Räume in einem Polygon (Gebäudefuge): seit 22.11. im Modell zusammengeführt (planSharedRooms.ts) – lehnt der Graph dort ab,
    // dann über die Topologie statt über „shared“
    if (skew && res.skipped) { expect(why ?? '', tag).toMatch(/^(shared|topology):/); return; }
    expect(res.skipped, tag).toBe(0);
    const a = res.variant.units.map((u) => u.rooms.map((r) => r.areaM2).sort((x, y) => x - y));
    const b = old.map((u) => u.rooms.map((r) => r.areaM2).sort((x, y) => x - y));
    expect(a.map((x) => x.length), tag).toEqual(b.map((x) => x.length));
    a.forEach((rs, i) => rs.forEach((x, j) => expect(Math.abs(x - b[i]![j]!), `${tag} Wohnung ${i + 1}`).toBeLessThan(skew ? 0.1 + keil(v, i) : 0.03)));
  };
  /**
   * Keil im Polygon der Variante: Summe der Abweichungen Polygon ↔ Modellfläche der Räume einer Wohnung (84°-Ecke: Wohnen 42,06 statt
   * 41,05 m², Diele 5,18 statt 5,38 m²). Rechnet der Graph einen solchen Raum neu, gilt die Modellfläche; die Polygonrechnung führt
   * dort teils nur einen der beiden Räume nach (w28 um 12,5 cm: Wohnen −0,12 m², Diele unverändert – der Graph: −0,41/+0,39 m²).
   */
  const keil = (v: FpVariant, ui: number): number => {
    const p = part(v);
    let k = 0;
    for (const r of p.rooms) {
      const h = r.unitId ? dtoRoomOf(v, p, r.id) : null;
      if (h && h.ui === ui) k += Math.abs(polyArea(h.room.polygon) - r.areaM2);
    }
    return k > 0.1 ? k : 0;
  };
  for (const [name, v, skew] of [['neustadt', neustadt, false], ['haus2', haus2, false], ['staging-848a', load('planModel-staging-848a'), false], ['ecke84', ecke84, true], ['gebaeudefuge', load('planModel-g3-block3-gebaeudefuge'), true]] as const) {
    // seit 22.11. auch Kernwände (Treppenhaus): Graph und Polygonrechnung führen Räume und Wohnungsumrisse gleich nach
    it(`${name}: alle Innen-, Trenn- und Kernwände ± 2 Raster verschieben`, () => {
      // offene Grenzen (seit 11.12.2026 verschiebbar) kennt die bisherige Polygonrechnung nicht
      for (const w of part(v).walls.filter((x) => isEditableWall(x) && x.kind !== 'virtuell')) {
        const c = wallChain(part(v), w.id);
        if (!c) continue;
        const [lo, hi] = wallMoveRange(part(v), c);
        for (const d of [2 * WALL_GRID_M, -2 * WALL_GRID_M]) {
          if (d < lo || d > hi) continue;
          compare(v, [{ op: 'wall.move', id: w.id, delta: d }], (p, u) => legacyMoveWall(p, u, w.id, d)?.units ?? null, `${w.id} ${d}`, skew);
        }
      }
    }, 30000);
    it(`${name}: jede löschbare Wand löschen`, () => {
      for (const w of part(v).walls.filter((x) => legacyRemovable(part(v), x.id))) compare(v, [{ op: 'wall.remove', id: w.id }], (p, u) => legacyRemoveWall(p, u, w.id)?.units ?? null, w.id, skew);
    });
    it(`${name}: in jedem Wohnraum eine Wand einfügen (quer und längs)`, () => {
      for (const r of part(v).rooms.filter((x) => x.unitId && x.areaM2 > 8)) {
        for (const angle of [0, 90]) {
          const spec = { id: 'nwc', roomId: r.id, p: r.at, angle };
          compare(v, [{ op: 'wall.add', ...spec }], (p, u) => legacyAddWall(p, u, spec)?.units ?? null, `${r.id} ${angle}`, skew);
        }
      }
    });
  }
});

/** lichte Fläche eines Raums aus den Wänden (ohne Vorsatzschalen) */
function wallArea(p: FpModel, roomId: string): number {
  const r = p.rooms.find((x) => x.id === roomId)!;
  return minusLinings(p, faceAt(graphAndFaces(p.walls as never).faces, r.at as [number, number])!).area;
}

describe('Altpläne: Fläche des Generators weicht von den Wänden ab (Basisabweichung statt Polygonrechnung)', () => {
  // Stufe 2 (DTO 29, Variante ohne Wohnungen): Flächen der Teilung gegen Wände – r9 Diele 6,58/6,70, r10 Flur 2,69/3,18,
  // r13 WC 2,03/1,97, r18 Diele 8,10/7,88. Vorher lehnte der Raumvergleich sie ab (mismatch), wall.move/remove/add rechneten dort mit
  // Polygonen, wall.draw/split/node.move gingen nicht.
  const stufe2 = load('planModel-stufe2');
  const s2 = (): FpModel => clone(part(stufe2));
  // rechtwinkliger Altplan aus der lokalen Datenbank (mit Wohnungen der Variante): Diele r2 Teilung 8,20 m², Wände 8,30 m² (1,2 %)
  const alt = fixture('planModel-alt-diele');

  it('Stufe 2: r9/r10/r11/r13/r18 mit Basisabweichung, keine Ablehnung mehr', () => {
    const base = new Map(graphBaseDeviations(part(stufe2), []).map((m) => [m.roomId, m.base]));
    expect(base.get('r9')).toBeCloseTo(0.115, 2);
    expect(base.get('r10')).toBeCloseTo(0.492, 2);
    expect(base.get('r11')).toBeCloseTo(0.071, 2);
    expect(base.get('r13')).toBeCloseTo(-0.061, 2);
    expect(base.get('r18')).toBeCloseTo(-0.22, 2);
    expect(graphMismatches(part(stufe2), [])).toEqual([]);
  });

  it('Stufe 2: Verschieben, Löschen und freie Wand an diesen Räumen über den Graphen; Fläche danach aus den Wänden', () => {
    // Flur r10: Wand w24 verschieben – über den Graphen, kein Rückfall
    let p = s2();
    const a0 = wallArea(p, 'r10');
    const mv = graphMoveWall(p, [], 'w24', 0.1);
    expect(mv, lastGraphFailure ?? '').not.toBeNull();
    expect(mv!.res.based).toEqual([{ id: 'r10', base: expect.closeTo(0.492, 2) as unknown as number }, { id: 'r11', base: expect.closeTo(0.071, 2) as unknown as number }]);
    const r10 = p.rooms.find((r) => r.id === 'r10')!;
    expect(r10.areaM2).toBeCloseTo(wallArea(p, 'r10'), 2);
    expect(Math.abs(r10.areaM2 - a0)).toBeGreaterThan(0.05);
    // dieselbe Operation über die Weiche: Graph, kein Grund gesetzt (vorher: mismatch → Polygonrechnung)
    p = s2();
    expect(wallMoveAny(p, [], 'w24', 0.1, true)).not.toBeNull();
    expect(lastGraphFailure).toBeNull();
    // Diele r9 und Flur r10: Wand w32 löschen
    p = s2();
    const rm = graphRemoveWall(p, [], 'w32');
    expect(rm, lastGraphFailure ?? '').not.toBeNull();
    expect(rm!.res.based!.map((b) => b.id).sort()).toEqual(['r10', 'r11', 'r9']);
    // freie Wand quer durch jeden der vier Räume: Teilung, Bilanz gegen die Fläche aus den Wänden (nicht die der Teilung)
    for (const [id, deg] of [['r9', 8], ['r10', 8], ['r13', 8], ['r18', 98]] as const) {
      p = s2();
      const r = p.rooms.find((x) => x.id === id)!;
      const before = wallArea(p, id);
      const line = wallAddLine(p, { roomId: id, p: r.at, angle: deg })!;
      const out = graphDrawWall(p, [], { id: 'nw', a: line.a, b: line.b });
      expect(out, `${id} ${lastGraphFailure}`).not.toBeNull();
      expect(out!.res.split).toEqual([{ from: id, to: 'nw.r' }]);
      expect(out!.res.based!.some((b) => b.id === id)).toBe(true);
      const w = p.walls.find((x) => x.id === 'nw')!;
      const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
      const sum = p.rooms.filter((x) => x.id === id || x.id === 'nw.r').reduce((t, x) => t + x.areaM2, 0);
      expect(sum + len * 0.1, id).toBeCloseTo(before, 1);
    }
  });

  it('Altplan mit Wohnungen (lokale DB): Diele r2 rechnet über den Graphen; Polygon = Fläche, bisherige Operationen ohne Rückfall', () => {
    const p0 = part(alt);
    expect(graphMismatches(p0, alt.units)).toEqual([]);
    const base = graphBaseDeviations(p0, alt.units);
    // Diele r2 und Wohnküche r4 an derselben Grenze (virtuelle Wand w30, im Graphen schräg zum Wandknoten): +10 bzw. −12 dm²
    expect(base.map((b) => b.roomId)).toEqual(['r2', 'r4']);
    expect(base[0]!.base).toBeCloseTo(0.102, 2);
    expect(base[1]!.base).toBeCloseTo(-0.12, 2);
    const ops: PlanOp[] = [
      { op: 'wall.move', id: 'w12', delta: 0.25 },
      { op: 'wall.move', id: 'w10', delta: -0.25 },
      { op: 'wall.remove', id: 'w16' }
    ];
    const r2 = p0.rooms.find((r) => r.id === 'r2')!;
    const line = wallAddLine(p0, { roomId: 'r2', p: r2.at, angle: 90 })!;
    ops.push({ op: 'wall.draw', id: 'nw', a: line.a, b: line.b });
    for (const op of ops) {
      const res = applyPlanOps(alt, [op]);
      expect(res.skipped, `${op.op} ${lastGraphFailure}`).toBe(0);
      // vorher: mismatch:r2:8.30/8.20 (Rückfall auf Polygone bzw. abgelehnt)
      expect(lastGraphFailure, op.op).toBeNull();
      for (const u of res.variant.units) for (const x of u.rooms) expect(Math.abs(polyArea(x.polygon) - x.areaM2), `${op.op} ${x.type}`).toBeLessThan(0.02);
      // die Diele gibt den Streifen ab, den das Polygon der Wohnküche hält (Grenze an der virtuellen Wand w30 anders gezogen): keine
      // Fläche doppelt
      for (const u of res.variant.units) {
        for (let i = 0; i < u.rooms.length; i++) for (let j = i + 1; j < u.rooms.length; j++) {
          const ring = (q: typeof u.rooms[number]) => [[...q.polygon, q.polygon[0]!].map((z) => [z.x, z.y] as [number, number])];
          const ov = polygonClipping.intersection(ring(u.rooms[i]!), ring(u.rooms[j]!)).reduce((t, pg) => t + polyArea(pg[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))), 0);
          expect(ov, `${op.op} ${u.rooms[i]!.type}/${u.rooms[j]!.type}`).toBeLessThan(0.01);
        }
      }
    }
    // w12 hin und zurück: die Kette reicht bis an die Wohnküche, beide Räume kommen aus den Wänden – danach keine Basisabweichung
    // mehr, die Diele hat die Fläche ihrer Wände
    const back = applyPlanOps(alt, [{ op: 'wall.move', id: 'w12', delta: 0.25 }, { op: 'wall.move', id: 'w12', delta: -0.25 }]);
    expect(back.skipped).toBe(0);
    const pb = back.parts![0]!;
    expect(graphBaseDeviations(pb, back.variant.units)).toEqual([]);
    expect(pb.rooms.find((r) => r.id === 'r2')!.areaM2).toBeCloseTo(wallArea(pb, 'r2'), 2);
    // Teilung in der Diele allein (Wohnküche unbeteiligt): die Diele gibt den Streifen der Wohnküche ab
    const dr = applyPlanOps(alt, [ops[3]!]);
    const parts = dr.parts![0]!.rooms.filter((r) => r.id === 'r2' || r.id === 'nw.r');
    const wl = dr.parts![0]!.walls.find((x) => x.id === 'nw')!;
    expect(parts.reduce((t, r) => t + r.areaM2, 0) + Math.hypot(wl.b[0] - wl.a[0], wl.b[1] - wl.a[1]) * 0.1).toBeCloseTo(8.203, 1);
  });

  it('applyPlanOps vermerkt die Basisabweichung je Raum einmal (erste Operation), der Editor nennt sie nach dem letzten Schritt', async () => {
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w12', delta: 0.25 }, { op: 'wall.move', id: 'w12', delta: -0.25 }];
    const res = applyPlanOps(alt, ops);
    // die Kette reicht bis an die Wohnküche: auch sie (−12 dm²)
    expect(res.based).toEqual([{ roomId: 'r2', base: expect.closeTo(0.102, 2) as unknown as number, op: 0 }, { roomId: 'r4', base: expect.closeTo(-0.12, 2) as unknown as number, op: 0 }]);
    // ohne Eingriff in die Diele: kein Vermerk
    expect(applyPlanOps(alt, [{ op: 'room.rename', id: 'r2', label: 'Flur' }]).based).toBeUndefined();
    const { planEditor } = await import('./planEditor.svelte');
    await planEditor.connect('pb', 's', null);
    planEditor.begin('bB', 0, alt);
    expect(planEditor.push('bB', 0, ops[0]!)).toBe(true);
    const notes = planEditor.baseNotes('bB', 0);
    expect(notes.map((n) => n.roomId)).toEqual(['r2', 'r4']);
    expect(notes[0]!.delta).toBeCloseTo(0.102, 2);
    expect(notes[0]!.label).toBeTruthy();
    // zweiter Eingriff in denselben Raum: die Fläche passt schon zu den Wänden – kein erneuter Hinweis
    expect(planEditor.push('bB', 0, ops[1]!)).toBe(true);
    expect(planEditor.baseNotes('bB', 0)).toEqual([]);
    // Rückgängig bis vor den ersten Eingriff: wieder der erste Schritt in der Diele
    planEditor.undo('bB', 0);
    expect(planEditor.baseNotes('bB', 0).map((n) => n.roomId)).toEqual(['r2', 'r4']);
    // Schritt außerhalb der Diele danach: kein Hinweis mehr
    const f = part(alt).furniture.find((x) => x.roomId !== 'r2' && (x.group === undefined || x.group === x.id))!;
    expect(planEditor.push('bB', 0, { op: 'furniture.remove', id: f.id })).toBe(true);
    expect(planEditor.baseNotes('bB', 0)).toEqual([]);
  });

  it('weicht die Fläche des Generators weiter ab (Fläche liefe durch eine fehlende Wand aus): weiter abgelehnt, mit Meldung', () => {
    const p = s2();
    p.rooms.find((r) => r.id === 'r10')!.areaM2 = 1.5; // Wände 3,18 m²: über 60 dm² und 20 %
    expect(graphMismatches(p, []).map((m) => m.roomId)).toEqual(['r10']);
    expect(graphCapable(p, [])).toBe(true);
    const r = p.rooms.find((x) => x.id === 'r10')!;
    const line = wallAddLine(p, { roomId: 'r10', p: r.at, angle: 8 })!;
    expect(graphDrawWall(p, [], { id: 'nw', a: line.a, b: line.b })).toBeNull();
    expect(graphFailure()).toMatchObject({ code: 'mismatch', ref: 'r10' });
  });
});
