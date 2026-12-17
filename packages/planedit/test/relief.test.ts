// Plastische Fassade im Bauteilmodell (planRelief.ts): das Modell bekommt dieselben Sprünge wie die Zeichnung (engine reliefDTO).
// Fixture: Laubengang 30 × 10,5 m (Südfassade w1 auf y = 0,175), Sprung nach Süden zwischen u = 17 und 23 um 0,6 m.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { reliefDTO } from '@plotra/engine/relief';
import { applyPlanOps, parseFpModel, type FpModel, type FpVariant } from '../src/index.js';
import { reliefVariantModel, type ReliefJog } from '../src/planRelief.js';

const BASE = JSON.parse(readFileSync(new URL('../../../apps/web/src/lib/workspace/__fixtures__/planModel-laubengang.json', import.meta.url), 'utf8')) as FpVariant;
const c0 = { x: 0, y: 5.25 }, c1 = { x: 30, y: 5.25 };
const JOGS: ReliefJog[] = [{ side: -1, u0: 17, u1: 23, d: 0.6, kind: 'unit' }];
const relieved = (): FpVariant => reliefVariantModel(BASE, reliefDTO(BASE, c0, c1, 10.5, JOGS), c0, c1, 10.5, JOGS);
const part0 = (v: FpVariant): FpModel => (v.model as FpModel[])[0]!;
/** Achse der Südfassade an der Stelle x (y der Wand, die dort längs läuft) */
const facadeY = (p: FpModel, x: number): number[] =>
  p.walls.filter((w) => w.kind === 'aussen' && Math.abs(w.a[1] - w.b[1]) < 1e-6 && w.a[1] < 2 && Math.min(w.a[0], w.b[0]) < x && Math.max(w.a[0], w.b[0]) > x).map((w) => w.a[1]);

describe('plastische Fassade im Bauteilmodell', () => {
  it('Fassadenwand springt in der Spanne, Stufenwände an beiden Sprungstellen, Fenster wandern mit', () => {
    const v = relieved();
    expect(parseFpModel(v)).not.toBeNull();
    const p = part0(v);
    expect(facadeY(p, 10)).toEqual([0.175]);
    expect(facadeY(p, 20)).toEqual([-0.425]); // 0,6 m nach außen, keine zweite Linie in der alten Flucht
    expect(facadeY(p, 28)).toEqual([0.175]);
    const steps = p.walls.filter((w) => w.id.startsWith('w1.s'));
    expect(steps.map((w) => w.a[0]).sort()).toEqual([17.175, 22.825]); // Außenseite bündig mit der Stufe
    // Fenster w1@20.575 (x = 20,75) liegt auf dem vorgerückten Stück, an derselben Stelle längs der Fassade
    const win = p.windows.find((w) => w.id === part0(BASE).windows.find((x) => x.wallId === 'w1' && x.t === 20.575)!.id)!;
    const wall = p.walls.find((w) => w.id === win.wallId)!;
    expect(wall.a[1]).toBeCloseTo(-0.425, 6);
    const dir = Math.sign(wall.b[0] - wall.a[0]);
    expect(wall.a[0] + dir * win.t).toBeCloseTo(20.75, 6);
    // Innenwand w41 (x = 19) endet an der neuen Flucht
    const w41 = p.walls.find((w) => w.id === 'w41')!;
    expect(Math.min(w41.a[1], w41.b[1])).toBeCloseTo(0.35 - 0.6, 6);
  });

  it('Räume in der Spanne werden tiefer (Modell und Variante)', () => {
    const v = relieved();
    const before = part0(BASE).rooms, after = part0(v).rooms;
    const grown = after.filter((r) => r.areaM2 > before.find((b) => b.id === r.id)!.areaM2 + 0.5);
    expect(grown.length).toBeGreaterThan(0);
    for (const r of grown) expect(r.wallIds.some((id) => id.startsWith('w1.'))).toBe(true);
  });

  it('nach dem Löschen einer Innenwand bleibt die Fassade in der neuen Flucht (Nutzer 26.11.2026)', () => {
    const v = relieved();
    const r = applyPlanOps(v, [{ op: 'wall.remove', id: 'w41' }]);
    expect(r.skipped).toBe(0);
    const p = r.parts![0]!;
    expect(p.walls.some((w) => w.id === 'w41')).toBe(false);
    expect(facadeY(p, 20)).toEqual([-0.425]);
    expect(facadeY(p, 10)).toEqual([0.175]);
  });

  it('Zeichnung: Wandflächen der geteilten Fassade tragen die neuen Kennungen, keine Fläche in der alten Flucht der Spanne', () => {
    const v = relieved();
    const ids = new Set(part0(v).walls.map((w) => w.id));
    const walls = (v.drawing ?? []).filter((d) => d.k === 'poly' && d.s.startsWith('wall') && (d.e === 'w1' || d.e?.startsWith('w1.')));
    expect(walls.every((d) => ids.has(d.e!))).toBe(true);
    // in der Spanne (ohne die Stufen) liegt kein Wandstück zwischen y = 0 und 0,35
    const old = walls.filter((d) => d.p.every((q) => q.x > 17.4 && q.x < 22.6) && d.p.some((q) => q.y > 0.01 && q.y < 0.4));
    expect(old.map((d) => d.e + JSON.stringify(d.p))).toEqual([]);
  });

  it('Sprung zwischen zwei Wohnungstrennwänden: die Stufen liegen in deren Flucht und Stärke (Nutzer 26.11.2026)', () => {
    const jogs: ReliefJog[] = [{ side: -1, u0: 7.73, u1: 12.6, d: 0.54, kind: 'unit' }];
    const v = reliefVariantModel(BASE, reliefDTO(BASE, c0, c1, 10.5, jogs), c0, c1, 10.5, jogs);
    const p = part0(v);
    const steps = p.walls.filter((w) => w.id.startsWith('w1.s')).sort((a, b) => a.a[0] - b.a[0]);
    expect(steps.map((w) => [w.a[0], w.b[0], w.thickness])).toEqual([[7.75, 7.75, 0.25], [12.625, 12.625, 0.25]]);
    expect(facadeY(p, 10)).toEqual([-0.365]);
    expect(facadeY(p, 7)).toEqual([0.175]);
    expect(facadeY(p, 13)).toEqual([0.175]);
  });

  it('Möbel wandern starr wie ihr Bauteil im Modell, die App erkennt alle wieder (Nutzer 17.12.2026)', () => {
    // Spanne um den Esstisch m20 (an der Fassade w1, t = 8,925)
    const jogs: ReliefJog[] = [{ side: -1, u0: 7.73, u1: 12.6, d: 0.54, kind: 'unit' }];
    const v = reliefVariantModel(BASE, reliefDTO(BASE, c0, c1, 10.5, jogs), c0, c1, 10.5, jogs);
    const pre = BASE.drawing!, post = v.drawing!;
    let moved = 0;
    pre.forEach((d0, k) => {
      if (d0.s !== 'furniture') return;
      const d1 = post[k]!;
      expect(d1.e).toBe(d0.e);
      const dx = d1.p.map((q, i) => q.x - d0.p[i]!.x), dy = d1.p.map((q, i) => q.y - d0.p[i]!.y);
      // keine Verzerrung: alle Punkte gleich verschoben, entweder gar nicht oder um 0,54 m nach außen (Süden)
      for (const x of dx) expect(x).toBeCloseTo(0, 6);
      for (const y of dy) expect(y).toBeCloseTo(dy[0]!, 6);
      expect([0, -0.54].some((t) => Math.abs(dy[0]! - t) < 1e-6)).toBe(true);
      if (d0.e === 'm20') expect(dy[0]!).toBeCloseTo(-0.54, 6);
      if (dy[0]! < -0.3) moved++;
    });
    expect(moved).toBeGreaterThan(0);
  });
});
