// Grundriss-Editor E3 (Dok. 57 §2): Wandgraph auf schiefen Plänen, Außenwände nur längs der Fassade, Möbel nach Wand-Operationen
// nachführen, Gründe abgelehnter Operationen.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, checkPlanEdit, furnitureRect, toModel, type PlanOp } from './planEdit';
import polygonClipping from 'polygon-clipping';
import { graphMismatches, graphNodes, insideBuilding, wallAddLine } from './planGraphOps';
import { polyArea } from './planWall';
import { buildGraph, hostOf } from '../planGraph/graph';
import { segDist, type Pt } from '../planGraph/geom';
import { lastGraphFailure } from '../planGraph/sync';
import { graphFailure, graphFailureText } from '../planGraph/reasons';
import type { FpModel, FpVariant } from './floorPlanDto';
import { fixture } from './__fixtures__/fixture';
import { faceAt, graphAndFaces } from '../planGraph/faces';
import { minusLinings } from '../planGraph/match';

const load = (name: string): FpVariant => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as FpVariant;
const part = (v: FpVariant): FpModel => (v.model as FpModel[])[0]!;
const neustadt = load('planModel-zeile-neustadt');
const ecke84 = load('planModel-g3-block2-ecke-84grad');

describe('schiefe Pläne über den Wandgraphen', () => {
  // Pläne mit Wohnungen aus der Variante bzw. (ältere Fixtures ohne Variante) nachgebildet wie im Fuzz
  const SKEWED = ['planModel-g3-block2-ecke-84grad', 'planModel-g3-block3-gebaeudefuge', 'planModel-stufe2', 'planModel-stufe3', 'planModel-stufe4', 'planModel-gerade', 'planModel-staging-848a'] as const;

  it('jeden Wohnraum über 8 m² mit einer freien Wand teilen (quer zur längsten Kante): Flächenbilanz, Polygon = Fläche', () => {
    let done = 0;
    const rejected: string[] = [];
    for (const name of SKEWED) {
      const v = fixture(name);
      const p = part(v);
      const off = new Set(graphMismatches(p, v.units).map((m) => m.roomId));
      for (const r of p.rooms.filter((x) => x.unitId && x.areaM2 > 8)) {
        // Richtung: senkrecht zur längsten Wand des Raums
        let best = 0, deg = 0;
        for (const w of p.walls.filter((x) => r.wallIds.includes(x.id))) {
          const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
          if (len > best) { best = len; deg = (Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180) / Math.PI; }
        }
        const line = wallAddLine(p, { roomId: r.id, p: r.at, angle: deg + 90 });
        if (!line) continue;
        const res = applyPlanOps(v, [{ op: 'wall.draw', id: 'nwe', a: line.a, b: line.b }]);
        const tag = `${name} ${r.id} ${r.type}`;
        if (off.has(r.id)) {
          // Raum, dessen Fläche des Generators nicht zu seinen Wänden passt (Stufe 2, DTO 29): abgelehnt mit Grund
          expect(res.skipped, tag).toBe(1);
          expect(graphFailure()?.code, tag).toBe('mismatch');
          continue;
        }
        if (res.skipped) {
          // abgelehnt nur mit Grund, den die Statuszeile zeigen kann (z. B. Raum hinge nur über einen Wandkopf zusammen)
          expect(graphFailure(), `${tag} ${lastGraphFailure}`).not.toBeNull();
          rejected.push(`${tag}: ${lastGraphFailure}`);
          continue;
        }
        done++;
        const p1 = res.parts![0]!;
        const w = p1.walls.find((x) => x.id === 'nwe')!;
        const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
        const a = p1.rooms.find((x) => x.id === r.id)!, b = p1.rooms.find((x) => x.id === 'nwe.r');
        if (!b) continue; // Wand teilt den Raum nicht (freies Ende): nichts zu bilanzieren
        // vorher = beide Teile + Wandband; Bezug: Fläche aus den Wänden (Keile abgezogen), nicht das Polygon der Variante
        expect(a.areaM2 + b.areaM2 + len * 0.1, tag).toBeCloseTo(graphArea(p, r.id), 1);
        for (const u of res.variant.units) for (const x of u.rooms) expect(Math.abs(polyArea(x.polygon) - x.areaM2), tag).toBeLessThan(0.02);
      }
    }
    expect(done).toBeGreaterThan(30);
    expect(rejected.length, rejected.join('\n')).toBeLessThanOrEqual(2);
  });

  it('84°-Ecke: Wand senkrecht zur schiefen Außenwand schließt per T-Stoß an ihre Fläche an', () => {
    const p0 = part(ecke84);
    const w5 = p0.walls.find((w) => w.id === 'w5')!; // Außenwand, 35,5° zum Rahmen
    const deg = (Math.atan2(w5.b[1] - w5.a[1], w5.b[0] - w5.a[0]) * 180) / Math.PI + 90;
    const living = p0.rooms.find((r) => r.id === 'r10')!;
    const line = wallAddLine(p0, { roomId: living.id, p: living.at, angle: deg })!;
    const res = applyPlanOps(ecke84, [{ op: 'wall.draw', id: 'nwt', a: line.a, b: line.b, door: true }]);
    expect(res.skipped, lastGraphFailure ?? '').toBe(0);
    const p1 = res.parts![0]!;
    const w = p1.walls.find((x) => x.id === 'nwt')!;
    const g = buildGraph(p1.walls);
    const gw = g.walls.get('nwt')!;
    const hosts = [hostOf(g, gw.a), hostOf(g, gw.b)].map((x) => x?.id);
    expect(hosts).toContain('w5');
    // der Wandkörper endet an der Innenfläche der Außenwand (halbe Stärke 0,175 m neben ihrer Achse), nicht an der Achse
    const end = [w.a, w.b].reduce((m, q) => (segDist(q as Pt, w5.a as Pt, w5.b as Pt) < segDist(m as Pt, w5.a as Pt, w5.b as Pt) ? q : m));
    expect(segDist(end as Pt, w5.a as Pt, w5.b as Pt)).toBeCloseTo(0.175, 3);
    expect(res.variant.units.find((u) => u.index === 2)!.unitType).toBe('2Zi');
  });
});

describe('Außenwände nur innerhalb des Baukörpers', () => {
  const p0 = part(neustadt);
  const run = (op: PlanOp) => { const r = applyPlanOps(neustadt, [op]); return { r, why: graphFailure() }; };

  it('Knoten an der Laubengang-Fassade (Trennwand-Anschluss) gleitet längs der Fassade, auch wenn das Ziel daneben liegt', () => {
    const n = graphNodes(p0).find((x) => x.p[0] === 6.25 && x.p[1] === 8.65)!;
    expect(n.movable).toBe(true);
    expect(n.slide).toBeDefined();
    const { r } = run({ op: 'node.move', id: 'w21', p: [6.25, 8.65], to: [6.75, 9.3] });
    expect(r.skipped).toBe(0);
    const p = r.parts![0]!;
    const w15 = p.walls.find((w) => w.id === 'w15')!, w16 = p.walls.find((w) => w.id === 'w16')!, w21 = p.walls.find((w) => w.id === 'w21')!;
    // Fassade bleibt auf ihrer Geraden (y = 8,65), der Anschluss wandert auf x = 6,75
    expect([w15.a[1], w15.b[1], w16.a[1], w16.b[1]].every((y) => Math.abs(y - 8.65) < 1e-9)).toBe(true);
    expect(w15.b[0]).toBeCloseTo(6.75, 4);
    expect(w16.a[0]).toBeCloseTo(6.75, 4);
    expect(Math.max(w21.a[0], w21.b[0])).toBeCloseTo(6.75, 3);
    // Flächen: beide Wohnungen zusammen bleiben (bis auf das gedrehte Band der Trennwand)
    const sum = (v: FpVariant) => v.units.reduce((s, u) => s + u.rooms.reduce((t, x) => t + x.areaM2, 0), 0);
    expect(Math.abs(sum(r.variant) - sum(neustadt))).toBeLessThan(0.05);
  });

  it('Ecken des Baukörpers und Brandwände bleiben fest, Kernknoten sind frei (Nutzer 28.11.2026); nichts verlässt den Baukörper – mit Grund', () => {
    expect(run({ op: 'node.move', id: 'w1', p: [0.175, 0.175], to: [0.5, 0.175] }).why?.code).toBe('fixed-corner');
    expect(run({ op: 'node.move', id: 'w23', p: [16.875, 8.65], to: [16.5, 8.65] }).why?.code).not.toBe('fixed-core');
    expect(graphNodes(part(neustadt)).some((n) => n.lock === 'fixed-core')).toBe(false);
    expect(graphNodes(part(ecke84)).filter((n) => n.lock === 'fixed-firewall').length).toBeGreaterThan(0);
    // Innenwand-Knoten durch die Fassade nach draußen
    const out = run({ op: 'node.move', id: 'w28', p: [2.375, 6.15], to: [2.375, -1] });
    expect(out.r.skipped).toBe(1);
    expect(out.why?.code).toBe('outside');
    expect(insideBuilding(p0, [2.375, -1])).toBe(false);
    expect(insideBuilding(p0, [0.1, 3])).toBe(true); // im Körper der Außenwand
    // gezeichnete Wand mit einem Ende draußen
    expect(run({ op: 'wall.draw', id: 'nx', a: [2, 3], b: [2, -2] }).why?.code).toBe('outside');
    // Außenwand verschieben: nur ihre Knoten längs der Fassade
    expect(run({ op: 'wall.move', id: 'w1', delta: -0.25 }).why?.code).toBe('fixed-exterior');
  });

  it('Fenster der Fassade bleiben in ihrer Wand: kürzt der Knoten die Außenwand unter ihr Fenster, rückt es nach (planAdjust.ts)', () => {
    // w7 (Außenwand vor dem Treppenhaus, 16,875–21,25 m) mit Fenster f19 bei x = 18,12–19,38
    const n = graphNodes(p0).find((x) => x.p[0] === 21.25 && x.p[1] === 10.325)!;
    expect(n.slide).toBeDefined();
    const op: PlanOp = { op: 'node.move', id: 'w7', p: [21.25, 10.325], to: [19.0, 10.325] };
    const { r } = run(op);
    expect(r.skipped).toBe(0);
    const w = r.parts![0]!.walls.find((x) => x.id === 'w7')!;
    const f = r.parts![0]!.windows.find((x) => x.id === 'f19')!;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    // in der kürzeren Wand, mit Pfeilern; gemeldet als Anpassung, kein Befund
    expect(f.t - f.width / 2).toBeGreaterThanOrEqual(0.115 - 1e-6);
    expect(f.t + f.width / 2).toBeLessThanOrEqual(len - 0.115 + 1e-6);
    expect(r.adjusted?.some((a) => a.id === 'f19')).toBe(true);
    expect(checkPlanEdit(r, [op]).filter((i) => i.code.startsWith('FENSTER-'))).toEqual([]);
    // zu kurz selbst für das kleinste Fenster: abgelehnt
    const { r: r2, why } = run({ op: 'node.move', id: 'w7', p: [21.25, 10.325], to: [17.5, 10.325] });
    expect(r2.skipped).toBe(1);
    expect(why?.code).toBe('opening');
  });

  it('Fassadenknoten bis fast an die Ecke: abgelehnt mit Grund (Wand kürzer als 5 cm bzw. Raum zu schmal)', () => {
    const { r, why } = run({ op: 'node.move', id: 'w21', p: [6.25, 8.65], to: [0.6, 8.65] });
    // w15 (Brüstung, ohne Fenster) würde fast verschwinden: kürzer als 5 cm bzw. Raum zu schmal – jedenfalls abgelehnt mit Grund
    expect(r.skipped).toBe(1);
    expect(why).not.toBeNull();
  });
});

describe('Möbel nach Wand-Operationen nachführen', () => {
  const p0 = part(neustadt);
  const living = p0.rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
  const draw = (dx: number, deg: number): { ops: PlanOp[]; res: ReturnType<typeof applyPlanOps> } => {
    const line = wallAddLine(p0, { roomId: living.id, p: [living.at[0] + dx, living.at[1]], angle: deg })!;
    const ops: PlanOp[] = [{ op: 'wall.draw', id: 'nw1', a: line.a, b: line.b, door: true }];
    return { ops, res: applyPlanOps(neustadt, ops) };
  };
  const intoWall = (res: ReturnType<typeof applyPlanOps>, ops: PlanOp[]) => checkPlanEdit(res, ops).filter((i) => i.code === 'MOEBEL-STELLFLAECHE' && /Wand/.test(i.message_de)).map((i) => i.id);

  it('1-Zi-Wohnraum Neustadt Haus 1: Wand durch Couchtisch und Esstisch – beide rücken an die Wandfläche, kein Befund „ragt in eine Wand“', () => {
    for (const deg of [90, 93.7]) {
      const { ops, res } = draw(-1.5, deg);
      expect(res.skipped).toBe(0);
      expect(intoWall(res, ops), `${deg}°`).toEqual([]);
      expect(checkPlanEdit(res, ops).filter((i) => i.code === 'MOEBEL-AUSSERHALB'), `${deg}°`).toEqual([]);
      const p = res.parts![0]!;
      const w = p.walls.find((x) => x.id === 'nw1')!;
      // Couchtisch (Glied der Sofagruppe) steht hinter der Wand: an ihrer Fläche (≤ 1 mm), Raum = der Raum seiner Mitte
      const ct = p.furniture.find((f) => f.id === 'm6')!;
      const rect = furnitureRect(p, ct)!;
      const gap = Math.min(...rect.map((q) => segDist(q as Pt, w.a as Pt, w.b as Pt))) - w.thickness / 2;
      expect(gap, `${deg}°`).toBeGreaterThan(-0.002);
      expect(gap, `${deg}°`).toBeLessThan(0.01);
      expect(ct.roomId).toBe(living.id);
    }
  });

  it('Gruppen bewegen sich gemeinsam: Esstisch und Stühle um dieselbe Verschiebung', () => {
    const { res } = draw(-0.5, 90);
    const before = part(neustadt), after = res.parts![0]!;
    const shift = (id: string) => { const a = furnitureRect(before, before.furniture.find((f) => f.id === id)!)!, b = furnitureRect(after, after.furniture.find((f) => f.id === id)!)!; return [b[0]![0] - a[0]![0], b[0]![1] - a[0]![1]]; };
    const s7 = shift('m7');
    for (const id of ['m8', 'm9', 'm10', 'm11']) { const s = shift(id); expect(s[0]).toBeCloseTo(s7[0]!, 4); expect(s[1]).toBeCloseTo(s7[1]!, 4); }
  });

  it('Wand quer durch das Sofa: es passt auf keine Seite – bleibt stehen, die Prüfung meldet es (begründet)', () => {
    const { ops, res } = draw(0, 0);
    expect(res.skipped).toBe(0);
    expect(intoWall(res, ops)).toContain('m5');
  });

  it('Trennwand verschoben: Dusche im schmaleren Bad rückt an die neue Wandfläche', () => {
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w21', delta: -0.25 }];
    const res = applyPlanOps(neustadt, ops);
    expect(intoWall(res, ops)).toEqual([]);
  });
});

describe('Gründe abgelehnter Operationen (Statuszeile)', () => {
  const t = (k: string, p?: Record<string, string | number>) => `«${p ? k.replace(/\{(\w+)\}/g, (_, n: string) => String(p[n])) : k}»`;
  it('Kennung, englischer Schlüssel und übersetzter Text', () => {
    applyPlanOps(neustadt, [{ op: 'wall.draw', id: 'nx', a: [2, 3], b: [8, 3] }]);
    expect(graphFailure()).toMatchObject({ code: 'cross', key: 'The wall would cross a load-bearing party wall.' });
    expect(graphFailureText(t)).toBe('«The wall would cross a load-bearing party wall.»');
    // spitzer Anschluss: unter 15° an eine Wand
    const w = part(neustadt).walls.find((x) => x.id === 'w28')!;
    applyPlanOps(neustadt, [{ op: 'wall.draw', id: 'nx', a: [1.2, w.a[1]], b: [2.2, w.a[1] - 0.15] }]);
    expect(graphFailure()?.code).toBe('flat');
    expect(graphFailureText(t)).toBe('«The wall meets the other wall at less than 15°.»');
    // erfolgreiche Operation: kein Grund
    applyPlanOps(neustadt, [{ op: 'wall.split', id: 'w30', t: 1.8 }]);
    expect(graphFailure()).toBeNull();
    // unbekannte bzw. leere Kennung
    expect(graphFailure('edit')).toBeNull();
    expect(graphFailure('mismatch:r9:6.70/6.58')).toMatchObject({ code: 'mismatch', ref: 'r9' });
  });
});

/** lichte Fläche eines Modellraums aus den Wänden (ohne Vorsatzschalen) */
function graphArea(p: FpModel, roomId: string): number {
  const r = p.rooms.find((x) => x.id === roomId)!;
  const f = faceAt(graphAndFaces(p.walls as never).faces, r.at as Pt)!;
  return minusLinings(p, f).area;
}

describe('Wohnungsumrisse folgen Knotenverschiebungen an Trennwänden', () => {
  const p0 = part(neustadt);
  const M = (q: { x: number; y: number }): Pt => toModel(p0.frame, q) as Pt;
  /** Abstand eines Punkts (Modellrahmen) von der Achse bzw. Fläche einer Wand */
  const offOf = (w: { a: number[]; b: number[] }, q: Pt): number => {
    const dx = w.b[0]! - w.a[0]!, dy = w.b[1]! - w.a[1]!, L = Math.hypot(dx, dy);
    return (-(q[0] - w.a[0]!) * dy + (q[1] - w.a[1]!) * dx) / L;
  };
  const unitArea = (v: FpVariant, i: number): number => polyArea(v.units.find((u) => u.index === i)!.polygon);
  /** Räume der Wohnung liegen im Umriss (Fläche außerhalb ≈ 0) */
  const outside = (v: FpVariant, i: number): number => {
    const u = v.units.find((x) => x.index === i)!;
    const ring = (p: { x: number; y: number }[]) => [p.map((q) => [q.x, q.y] as [number, number])];
    let s = 0;
    for (const r of u.rooms) for (const pg of polygonClipping.difference(ring(r.polygon) as never, ring(u.polygon) as never)) s += Math.abs(polyArea(pg[0]!.slice(0, -1).map(([x, y]) => ({ x: x!, y: y! }))));
    return s;
  };

  it('Ausgangsfassung: Umriss des Generators auf Trennwandachse und Innenfläche der Außenwand, Räume liegen darin', () => {
    const w21 = p0.walls.find((w) => w.id === 'w21')!;
    const u1 = neustadt.units.find((u) => u.index === 1)!;
    expect(u1.polygon.filter((q) => Math.abs(offOf(w21, M(q))) < 0.002).length).toBe(2);
    for (const i of [1, 2]) expect(outside(neustadt, i)).toBeLessThan(0.01);
  });

  it('T-Knoten der Trennwand gleitet an der Fassade: beide Umrisse folgen der gedrehten Achse, die übrigen bleiben', () => {
    const r = applyPlanOps(neustadt, [{ op: 'node.move', id: 'w21', p: [6.25, 0.175], to: [7.0, 0.175] }]);
    expect(r.skipped, lastGraphFailure ?? '').toBe(0);
    const w21 = r.parts![0]!.walls.find((w) => w.id === 'w21')!;
    for (const i of [1, 2]) {
      const u = r.variant.units.find((x) => x.index === i)!;
      const u0 = neustadt.units.find((x) => x.index === i)!;
      expect(u.polygon).not.toBe(u0.polygon);
      // genau zwei Ecken auf der neuen Achse; die an der Längsfassade liegt auf deren Innenfläche (y = 0,35)
      const on = u.polygon.filter((q) => Math.abs(offOf(w21, M(q))) < 0.002).map(M);
      expect(on.length).toBe(2);
      const low = on.reduce((m, q) => (q[1] < m[1] ? q : m));
      expect(low[1]).toBeCloseTo(0.35, 3);
      expect(low[0]).toBeCloseTo(7.0 - (0.175 / 8.475) * 0.75, 2);
      // Räume liegen weiter im Umriss
      expect(outside(r.variant, i), `Wohnung ${i}`).toBeLessThan(0.02);
    }
    // Summe beider Wohnungen bleibt (die gemeinsame Kante wandert nur)
    expect(unitArea(r.variant, 1) + unitArea(r.variant, 2)).toBeCloseTo(unitArea(neustadt, 1) + unitArea(neustadt, 2), 2);
    expect(unitArea(r.variant, 1)).toBeGreaterThan(unitArea(neustadt, 1) + 2);
    for (const i of [3, 4, 5, 6]) expect(r.variant.units.find((u) => u.index === i)!.polygon).toBe(neustadt.units.find((u) => u.index === i)!.polygon);
  });

  it('Knoten an der Laubengang-Fassade: Ecke wandert mit, Gegenecke an der Längsfassade auf der Innenfläche', () => {
    const r = applyPlanOps(neustadt, [{ op: 'node.move', id: 'w21', p: [6.25, 8.65], to: [6.75, 8.65] }]);
    expect(r.skipped).toBe(0);
    const u1 = r.variant.units.find((x) => x.index === 1)!.polygon.map(M);
    expect(u1.some((q) => Math.abs(q[0] - 6.75) < 0.002 && Math.abs(q[1] - 8.65) < 0.002)).toBe(true);
    expect(u1.some((q) => Math.abs(q[0] - (6.25 + (0.175 / 8.475) * 0.5)) < 0.002 && Math.abs(q[1] - 0.35) < 0.002)).toBe(true);
    expect(u1.length).toBe(4);
    for (const i of [1, 2]) expect(outside(r.variant, i)).toBeLessThan(0.02);
  });

  it('Innenwand-Knoten ändert keinen Umriss', () => {
    const r = applyPlanOps(neustadt, [{ op: 'node.move', id: 'w28', p: [2.375, 6.15], to: [2.6, 6.15] }]);
    if (r.skipped) return;
    for (const u of r.variant.units) expect(u.polygon).toBe(neustadt.units.find((x) => x.index === u.index)!.polygon);
  });

  it('alle verschiebbaren Trennwand-Knoten ohne Kernwand (5 Pläne inkl. 84°-Ecke, ±0,4 m): Summe der Umrisse bleibt, Räume bleiben im Umriss', () => {
    let n = 0;
    for (const name of ['planModel-zeile-neustadt', 'planModel-zeile-haus2', 'planModel-g3-block3-gebaeudefuge', 'planModel-staging-848a', 'planModel-g3-block2-ecke-84grad'] as const) {
      const v = fixture(name);
      const p = part(v);
      const trenn = new Set(p.walls.filter((w) => w.kind === 'trenn').map((w) => w.id));
      // Knoten am Treppenhaus ändern dessen Fläche – die Summe der Wohnungen bleibt dort nicht (eigener Test unten)
      const core = new Set(p.walls.filter((w) => w.kind === 'kern' || w.kind === 'schacht').map((w) => w.id));
      for (const nd of graphNodes(p).filter((x) => x.movable && x.walls.some((id) => trenn.has(id)) && !x.walls.some((id) => core.has(id)))) {
        for (const d of [[0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]] as const) {
          const id = nd.walls.find((x) => trenn.has(x))!;
          const r = applyPlanOps(v, [{ op: 'node.move', id, p: nd.p as [number, number], to: [nd.p[0] + d[0], nd.p[1] + d[1]] }]);
          if (r.skipped) continue;
          n++;
          const tag = `${name} ${id} ${nd.p} ${d}`;
          const sum = (x: FpVariant) => x.units.reduce((s, u) => s + polyArea(u.polygon), 0);
          expect(Math.abs(sum(r.variant) - sum(v)), tag).toBeLessThan(0.05);
          for (const u of r.variant.units) expect(outside(r.variant, u.index), `${tag} Wohnung ${u.index}`).toBeLessThan(0.05);
        }
      }
    }
    expect(n).toBeGreaterThan(50);
  });
});
