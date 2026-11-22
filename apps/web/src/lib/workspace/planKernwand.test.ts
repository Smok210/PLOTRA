// Kernwände (Treppenhaus) verschieben (Nutzerwunsch 22.11.): die ganze Kernwandlinie wandert, angrenzende Kernwände an den Ecken und
// seitlich anstoßende Trennwände strecken bzw. kürzen sich, Wohnungsumrisse folgen; nach innen begrenzen Treppenlauf, Podest und
// Aufzug (Sperrflächen aus `cores`/`shafts`, parseFpModel → FpModel.keepOut). Die Fixtures haben keinen Kern – er wird hier ergänzt.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, type PlanOp } from './planEdit';
import { parseFpModel, type FpModel, type FpVariant, type PtM } from './floorPlanDto';
import { graphMoveWall } from './planGraphOps';
import { snapWallDelta, wallChain, wallMoveRange } from './planWall';
import { wallLock } from './planLock';
import { fixture } from './__fixtures__/fixture';

const load = (name: string): FpVariant => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), 'utf8')) as FpVariant;
const rect = (x0: number, y0: number, x1: number, y1: number): PtM[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const wall = (p: FpModel, id: string) => p.walls.find((w) => w.id === id)!;
const close = (a: readonly number[], b: readonly number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i]!, 3));

/**
 * Staging 848a: Treppenhaus an der Fassade (y 0,35), Kernwände w10 (x 9,625) und w12 (x 14,75), Kernwandlinie w5 + w6 (y 5,85, an
 * 12,125 stößt die Trennwand w11 von oben an). Synthetischer Kern: Podest vor den Wohnungstüren bis 0,35 m vor die Wand, Treppenlauf
 * und Aufzug dahinter.
 */
const CORE = { stair: rect(10, 0.475, 12.5, 4.2), landing: rect(9.75, 4.2, 14.625, 5.5), lift: rect(12.75, 0.475, 14.625, 2.6) };
const withCore = (): FpVariant => ({ ...load('planModel-staging-848a'), cores: [CORE], shafts: [] });

describe('Kernwände verschieben', () => {
  it('in allen Fixtures verschiebbar (kein Sperrgrund wegen der Wandart), Schacht-, Außenwände und Brüstungen bleiben fest', () => {
    const names = ['planModel-zeile-neustadt', 'planModel-zeile-haus2', 'planModel-staging-848a', 'planModel-gerade', 'planModel-stufe2', 'planModel-stufe4', 'planModel-g3-block2-ecke-84grad', 'planModel-g3-block3-gebaeudefuge', 'planModel-cotta', 'planModel-alt-diele'];
    let movable = 0, total = 0;
    for (const n of names) {
      for (const p of parseFpModel(fixture(n))!) {
        for (const w of p.walls) {
          const r = wallLock(p, w);
          if (w.kind === 'aussen' || w.kind === 'schacht' || w.kind === 'bruestung') expect(r, `${n} ${w.id}`).toBe(w.kind);
          if (w.kind !== 'kern') continue;
          total++;
          expect(r, `${n} ${w.id}`).not.toBe('kern');
          if (r === null) movable++;
        }
      }
    }
    // alle bis auf eine (Stufe 2: w11 hat zwischen Treppenhaus und Nachbarwand keinen Spielraum – „clear“)
    expect(total).toBeGreaterThan(35);
    expect(movable).toBeGreaterThanOrEqual(total - 1);
  });

  it('Kernwandlinie: über den Anschluss der Trennwand hinweg; Kernwände an den Ecken und die Trennwand folgen', () => {
    const p = parseFpModel(load('planModel-staging-848a'))![0]!;
    const c = wallChain(p, 'w5', { line: true })!;
    expect(c.ids.sort()).toEqual(['w5', 'w6']);
    expect(c.attached.map((a) => a.id).sort()).toEqual(['w10', 'w11', 'w12', 'w31', 'w37']);
    expect(c.locked).toEqual([]);
    // Alt: nur das Stück
    expect(wallChain(p, 'w5')!.ids).toEqual(['w5']);
  });

  it('in die Wohnungen: Treppenhaus wächst, Wohnungsumrisse und Räume folgen, Podest wird größer (über den Wandgraphen)', () => {
    const v = load('planModel-staging-848a');
    const p0 = parseFpModel(v)![0]!;
    const g = graphMoveWall(clone(p0), v.units, 'w5', 0.5, true);
    expect(g).not.toBeNull();
    const out = applyPlanOps(v, [{ op: 'wall.move', id: 'w5', delta: 0.5, line: true }]);
    expect(out.skipped).toBe(0);
    const p = out.parts![0]!;
    close(wall(p, 'w5').a, [9.625, 6.35]);
    close(wall(p, 'w6').b, [14.75, 6.35]);
    // Kernwände an den Ecken gestreckt, Trennwand w11 gekürzt, Trennwände w7/w8 (Fortsetzung der Linie) bleiben
    close(wall(p, 'w10').b, [9.625, 6.35]);
    close(wall(p, 'w12').b, [14.75, 6.35]);
    close(wall(p, 'w11').a, [12.125, 6.35]);
    close(wall(p, 'w7').b, [9.625, 5.85]);
    // Wohnungen 2 und 3 verlieren je den Streifen vor dem Kern, ihre Umrisse liegen auf der neuen Achse
    const units0 = v.units, units1 = out.variant.units;
    for (const ix of [1, 2]) {
      const ys = units1[ix]!.polygon.filter((q) => q.x > 9.7 && q.x < 14.7).map((q) => q.y);
      expect(Math.min(...ys), `Wohnung ${ix + 1}`).toBeCloseTo(6.35, 3);
      const woFl = (u: typeof units0[number]) => u.rooms.reduce((s, r) => s + r.areaM2, 0);
      expect(woFl(units1[ix]!)).toBeLessThan(woFl(units0[ix]!) - 1);
    }
    const land0 = p0.rooms.find((r) => r.type === 'LANDING')!, land1 = p.rooms.find((r) => r.id === land0.id)!;
    expect(land1.areaM2 - land0.areaM2).toBeCloseTo(0.5 * (14.75 - 9.625 - 0.25), 1);
  });

  it('nur das Stück (Alt): w6 bleibt, an der Trennwand entsteht ein Versatz', () => {
    const out = applyPlanOps(load('planModel-staging-848a'), [{ op: 'wall.move', id: 'w5', delta: 0.4 }]);
    expect(out.skipped).toBe(0);
    const p = out.parts![0]!;
    close(wall(p, 'w5').a, [9.625, 6.25]);
    close(wall(p, 'w6').a, [12.125, 5.85]);
  });

  it('Sperrflächen: aus cores/shafts im Modellrahmen, Variante unverändert, Identität stabil; ohne Kern bleibt das Modell, wie es ist', () => {
    const v = withCore();
    const parts = parseFpModel(v)!;
    expect(parseFpModel(v)).toBe(parts);
    expect(parts[0]!.keepOut).toHaveLength(3);
    expect((v.model as FpModel[])[0]!.keepOut).toBeUndefined();
    const plain = load('planModel-staging-848a');
    expect(parseFpModel(plain)).toBe(plain.model);
    // anderer Rahmen (84°-Ecke, gedrehtes Teilstück): Fläche in gebäudelokalen Koordinaten landet im Modellrahmen
    const e = fixture('planModel-g3-block2-ecke-84grad');
    const p = parseFpModel(e)![0]!;
    const w = wall(p, 'w9');
    const B = (q: [number, number]) => ({ x: p.frame.o.x + ((p.frame.ox.x - p.frame.o.x) * q[0] + (p.frame.oy.x - p.frame.o.x) * q[1]) / 100, y: p.frame.o.y + ((p.frame.ox.y - p.frame.o.y) * q[0] + (p.frame.oy.y - p.frame.o.y) * q[1]) / 100 });
    const k = parseFpModel({ ...e, cores: [{ stair: [B(w.a), B(w.b), B([w.b[0] + 1, w.b[1] + 1])], landing: [] }] })![0]!;
    close(k.keepOut![0]![0]!, w.a);
    close(k.keepOut![0]![1]!, w.b);
  });

  it('nie in Podest, Treppe oder Aufzug: der Bereich endet an der Fläche, applyPlanOps (auch auf dem Server) lehnt mehr ab', () => {
    const v = withCore();
    const p = parseFpModel(v)![0]!;
    // Linie w5 + w6, n = +y: nach innen (−y) bis an das Podest (5,5): 5,85 − 0,125 − 5,5 = 0,225
    const c = wallChain(p, 'w5', { line: true })!;
    const [lo, hi] = wallMoveRange(p, c);
    expect(lo).toBeCloseTo(-0.225, 6);
    expect(hi).toBeCloseTo(1.1, 3);
    // ohne Kern reichte der Bereich bis 0,70 m in das Treppenhaus
    const p0 = parseFpModel(load('planModel-staging-848a'))![0]!;
    expect(wallMoveRange(p0, wallChain(p0, 'w5', { line: true })!)[0]).toBeLessThan(-0.6);
    // Fang begrenzt auf die Fläche
    expect(snapWallDelta(p, c, -0.6)).toBeCloseTo(-0.225, 4);
    const op = (delta: number): PlanOp[] => [{ op: 'wall.move', id: 'w5', delta, line: true }];
    expect(applyPlanOps(v, op(-0.4)).skipped).toBe(1);
    const ok = applyPlanOps(v, op(-0.2));
    expect(ok.skipped).toBe(0);
    close(wall(ok.parts![0]!, 'w5').a, [9.625, 5.65]);
    // die bearbeitete Fassung trägt die Sperrflächen weiter (Nachbearbeitung im Editor rechnet mit res.parts)
    expect(ok.parts![0]!.keepOut).toHaveLength(3);
    expect(wallMoveRange(ok.parts![0]!, wallChain(ok.parts![0]!, 'w5', { line: true })!)[0]).toBeCloseTo(-0.025, 6);
  });

  it('echte Generatordaten (Laubengang): Treppenlauf bis an die Wandachse gezeichnet – die Kernwand kann nicht hinein', () => {
    const v = load('planModel-laubengang');
    const p = parseFpModel(v)![0]!;
    expect(p.keepOut!.length).toBe(6); // Treppe, Podest, Aufzug, drei Schächte
    // w13 (y 4,9, n = +y, Treppenlauf dahinter): ohne Sperrflächen ließe sie sich 0,625 m hineinschieben; nach außen hält sie die
    // feste Schachtwand w40 an ihrem Ende – sie bleibt also stehen (Hinweis „kein Spielraum“)
    const c = wallChain(p, 'w13', { line: true })!;
    expect(wallMoveRange({ ...p, keepOut: [] }, c)[1]).toBeCloseTo(0.625, 6);
    expect(wallMoveRange(p, c)).toEqual([0, 0]);
    expect(wallLock(p, wall(p, 'w13'))).toBe('clear');
    expect(applyPlanOps(v, [{ op: 'wall.move', id: 'w13', delta: 0.25, line: true }]).skipped).toBe(1);
    // w19 (x 12,625): nach außen in die Wohnung frei
    expect(wallMoveRange(p, wallChain(p, 'w19', { line: true })!)[1]).toBeGreaterThan(0.3);
    expect(applyPlanOps(v, [{ op: 'wall.move', id: 'w19', delta: 0.25, line: true }]).skipped).toBe(0);
  });

  it('Seitenwände des Treppenhauses: Treppenlauf und Aufzug begrenzen ebenso', () => {
    // Treppenlauf ab x 10,0: w10 (n = −x) darf 0,25 m hinein; Aufzug bis 14,625: w12 bleibt (Wandfläche liegt schon an ihm)
    const v = { ...withCore(), cores: [{ ...CORE, stair: rect(10, 0.475, 12.5, 4.2), landing: rect(10.25, 4.2, 14.5, 5.5) }] };
    const p = parseFpModel(v)![0]!;
    for (const d of p.doors) if (d.kind === 'wohnungseingang') d.kind = 'innen'; // Türen an den Ecken begrenzen hier nicht
    expect(wallMoveRange(p, wallChain(p, 'w10', { line: true })!)[0]).toBeCloseTo(-0.25, 6);
    const [lo12, hi12] = wallMoveRange(p, wallChain(p, 'w12', { line: true })!);
    // w12 läuft von unten nach oben, n = −x: in das Treppenhaus ist +δ, der Aufzug reicht bis an die Wandfläche
    expect(hi12).toBe(0);
    expect(lo12).toBeLessThan(-0.5);
  });
});
