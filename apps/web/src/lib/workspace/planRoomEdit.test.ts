import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, checkPlanEdit, clampDoorT, compactOps, furnitureRect, type PlanOp } from './planEdit';
import { NEW_DOOR, NEW_WALL_M, canAddWall, isRemovableWall, snapWallInsert } from './planRoomEdit';
import { isOpenBoundary } from './planGraphOps';
import { WALL_GRID_M, polyArea, snapWallDelta, toLocal, wallChain, wallMoveRange } from './planWall';
import { FURNITURE_CATALOG, addPlacement, editId, furnitureShapes, modelIds, swapOptions, swapPlacement } from './planFurniture';
import { drawFromModel } from './planModelDraw';
import type { FpModel, FpVariant } from './floorPlanDto';

// Neustadt, Haus 1, Abschnitt 0, Variante 1: Zeile mit sechs 1-Zimmer-Wohnungen (Browsertest 17.11.2026)
const base = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const part = (): FpModel => (base.model as FpModel[])[0]!;
const wall = (p: FpModel, id: string) => p.walls.find((w) => w.id === id);
const total = (v: FpVariant) => v.units.reduce((s, u) => s + u.rooms.reduce((t, r) => t + r.areaM2, 0), 0);
const roomCount = (v: FpVariant) => v.units.reduce((s, u) => s + u.rooms.length, 0);
const drawn = (res: ReturnType<typeof applyPlanOps>) => drawFromModel(base, { parts: res.parts!, touchedWalls: res.touchedWalls, removed: res.removed })!;
/** Polygone ohne Nullflächen, Flächenangaben passen zu den Polygonen */
function sane(v: FpVariant, what: string) {
  for (const u of v.units) {
    for (const r of u.rooms) {
      expect(r.polygon.length, `${what} ${r.type}`).toBeGreaterThanOrEqual(3);
      expect(r.areaM2, `${what} ${r.type}`).toBeGreaterThan(0.5);
      expect(Math.abs(polyArea(r.polygon) - r.areaM2), `${what} ${r.type}`).toBeLessThan(0.02);
    }
    expect(polyArea(u.polygon), `${what} unit ${u.index}`).toBeGreaterThan(10);
  }
}

describe('wall.remove (E2b)', () => {
  it('Diele | Abstellraum (w31): ein Raum aus beiden plus Wandband, Typ des größeren, Tür entfällt, Verweise umgehängt', () => {
    const p0 = part();
    const res = applyPlanOps(base, [{ op: 'wall.remove', id: 'w31' }]);
    expect(res.skipped).toBe(0);
    const p = res.parts![0]!;
    expect(wall(p, 'w31')).toBeUndefined();
    expect(wall(p, 'w29')).toEqual(wall(p0, 'w29'));
    const u0 = base.units[0]!, u1 = res.variant.units[0]!;
    expect(u1.rooms.length).toBe(u0.rooms.length - 1);
    const diele = u0.rooms.find((r) => r.type === 'DIELE')!, abst = u0.rooms.find((r) => r.type === 'ABSTELL')!;
    const merged = u1.rooms.find((r) => r.type === 'ABSTELL')!;
    expect(merged.label).toBe(abst.label);
    expect(merged.areaM2).toBeCloseTo(diele.areaM2 + abst.areaM2 + 0.1 * (8.475 - 6.2), 1);
    // Tür d3 lag auf w31; Tür d2 (Bad → Diele) führt jetzt in den zusammengelegten Raum r3
    expect(p.doors.some((d) => d.id === 'd3')).toBe(false);
    expect(p.doors.find((d) => d.id === 'd2')!.rooms).toEqual(['r3', 'r1']);
    expect(p.rooms.some((r) => r.id === 'r2')).toBe(false);
    expect(p.walls.filter((w) => w.roomLeft === 'r2' || w.roomRight === 'r2')).toEqual([]);
    expect(p.doors.find((d) => d.id === 'd1')!.swingInto).toBe('r3');
    // Wohnfläche der Wohnung wächst um das Wandband
    expect(u1.woflvM2 - u0.woflvM2).toBeCloseTo(merged.areaM2 - diele.areaM2 - abst.areaM2, 2);
    expect(checkPlanEdit(res, [{ op: 'wall.remove', id: 'w31' }])).toEqual([]);
  });
  it('Möbel mit der gelöschten Wand als Bezug bleiben stehen und beziehen sich auf eine andere Wand', () => {
    const p0 = part();
    const f0 = p0.furniture.filter((f) => f.refWallId === 'w28');
    expect(f0.length).toBeGreaterThan(0);
    const res = applyPlanOps(base, [{ op: 'wall.remove', id: 'w28' }]);
    expect(res.skipped).toBe(0);
    const p = res.parts![0]!;
    for (const f of f0) {
      const g = p.furniture.find((x) => x.id === f.id)!;
      expect(g.refWallId).not.toBe('w28');
      expect(g.refWallId).not.toBeNull();
      const a = furnitureRect(p0, f)!, b = furnitureRect(p, g)!;
      for (let i = 0; i < 4; i++) expect(Math.hypot(a[i]![0] - b[i]![0], a[i]![1] - b[i]![1]), f.id).toBeLessThan(1e-3);
    }
    // die Zeichnung kennt die Wand nicht mehr, die Möbel stehen am alten Platz
    const dr = drawn(res);
    expect(dr.walls.some((w) => w.id === 'w28')).toBe(false);
    for (const f of f0) expect(dr.symbols.some((s) => s.id === f.id)).toBe(true);
  });
  it('gesperrt: Außen-, Trenn-, Kern- und offene Wände sowie Wände zwischen verschiedenen Wohnungen', () => {
    for (const w of part().walls.filter((x) => x.kind !== 'innen')) {
      expect(isRemovableWall(part(), w.id), w.id).toBe(false);
      // Nutzer 29.11.2026: die offene Grenze zweier Räume einer Wohnung (Wohnen | Kochnische) fällt beim Zusammenlegen weg
      if (isOpenBoundary(part(), w.id)) continue;
      expect(applyPlanOps(base, [{ op: 'wall.remove', id: w.id }]).skipped, w.id).toBe(1);
    }
  });
  it('offene Grenze zweier Räume einer Wohnung: wall.remove legt sie zu einem Raum zusammen', () => {
    const open = part().walls.filter((w) => isOpenBoundary(part(), w.id));
    for (const w of open) {
      const res = applyPlanOps(base, [{ op: 'wall.remove', id: w.id }]);
      expect(res.skipped, w.id).toBe(0);
      expect(roomCount(res.variant), w.id).toBe(roomCount(base) - 1);
    }
  });
  it('alle Innenwände der Zeile: nichts übersprungen, ein Raum weniger, Fläche = Summe + Wandband', () => {
    const walls = part().walls.filter((w) => isRemovableWall(part(), w.id));
    expect(walls.length).toBe(26);
    for (const w of walls) {
      const ops: PlanOp[] = [{ op: 'wall.remove', id: w.id }];
      const res = applyPlanOps(base, ops);
      expect(res.skipped, w.id).toBe(0);
      expect(roomCount(res.variant), w.id).toBe(roomCount(base) - 1);
      const gain = total(res.variant) - total(base);
      expect(gain, w.id).toBeGreaterThan(0);
      expect(gain, w.id).toBeLessThanOrEqual(w.thickness * Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) + 0.02);
      sane(res.variant, w.id);
      expect(res.parts![0]!.rooms.length, w.id).toBe(part().rooms.length - 1);
      expect(drawn(res).walls.length, w.id).toBeGreaterThan(0);
    }
  });
});

describe('wall.add (E2b)', () => {
  const wohnen = () => part().rooms.find((r) => r.id === 'r4')!;
  it('teilt den Wohnraum quer: Enden an der Außenwandfläche und an der Achse der Badwand, zwei Räume, neuer Raum ZIMMER', () => {
    const op: PlanOp = { op: 'wall.add', id: 'nw1', roomId: 'r4', p: [1.6, 3], angle: 90 };
    const res = applyPlanOps(base, [op]);
    expect(res.skipped).toBe(0);
    const p = res.parts![0]!;
    const w = wall(p, 'nw1')!;
    expect(w.a).toEqual([1.6, 0.35]);
    expect(w.b).toEqual([1.6, 6.15]);
    expect(w).toMatchObject({ kind: 'innen', thickness: NEW_WALL_M, unitId: 'u1' });
    const u0 = base.units[0]!, u1 = res.variant.units[0]!;
    expect(u1.rooms.length).toBe(u0.rooms.length + 1);
    const neu = u1.rooms[u1.rooms.length - 1]!;
    expect(neu.type).toBe('ZIMMER');
    expect(neu.label).toBe('Zimmer');
    // Wohnraum minus Wandband (0,1 × 5,75 m)
    expect(u1.rooms.find((r) => r.type === 'WOHNEN')!.areaM2 + neu.areaM2).toBeCloseTo(u0.rooms.find((r) => r.type === 'WOHNEN')!.areaM2 - 0.1 * 5.75, 1);
    expect(neu.areaM2).toBeCloseTo((1.6 - 0.05 - 0.35) * (6.1 - 0.35), 1);
    expect(p.rooms.find((r) => r.id === 'nw1.r')).toMatchObject({ type: 'ZIMMER', unitId: 'u1' });
    // a → b zeigt nach +y, links liegt der neue Raum
    expect(w.roomLeft).toBe('nw1.r');
    expect(w.roomRight).toBe('r4');
    // der neue Raum hat keine Tür: Hinweis
    expect(checkPlanEdit(res, [op]).map((i) => [i.id, i.code])).toContainEqual(['nw1.r', 'RAUM-ZUGANG']);
    expect(drawn(res).walls.some((x) => x.id === 'nw1')).toBe(true);
  });
  it('mit Tür (Rohbaumaß 0,885 m): Tür in der neuen Wand, schlägt in den neuen Raum, keine Hinweise', () => {
    // x = 3,0: frei von Esstisch und Stühlen; die Wand endet oben an der offenen Dielenkante
    const op: PlanOp = { op: 'wall.add', id: 'nw1', roomId: 'r4', p: [3, 3], angle: 90, door: true, type: 'SCHLAFEN', label: 'Schlafen' };
    const res = applyPlanOps(base, [op]);
    const d = res.parts![0]!.doors.find((x) => x.id === 'nw1.d')!;
    expect(d).toMatchObject({ wallId: 'nw1', width: NEW_DOOR.width, kind: 'innen', swingInto: 'nw1.r', rooms: ['nw1.r', 'r4'] });
    expect(res.variant.units[0]!.rooms.at(-1)).toMatchObject({ type: 'SCHLAFEN', label: 'Schlafen' });
    // die Wand endet in der Balkontür f2: sie rückt im Wohnraum auf das Raster und wird schmaler (planAdjust.ts); das neue
    // Schlafzimmer hatte nur f4 (1,23 m² < 15 m²/8) und bekommt ein Fenster nach der Generatorregel (fast am Zielwert: eine
    // Okta-Stufe breiter statt eines zweiten, planAdjust.ts LIGHT_SLACK) – keine Hinweise
    expect(checkPlanEdit(res, [op]).map((i) => `${i.code}:${i.id}`)).toEqual([]);
    expect(res.adjusted?.map((a) => `${a.change}:${a.id}`)).toEqual(['resized:f2', 'added:nw1.r~f']);
    expect(drawn(res).doors.some((x) => x.id === 'nw1.d')).toBe(true);
  });
  it('kleiner Teil wird Abstellraum; die neue Wand lässt sich verschieben und wieder löschen', () => {
    const add: PlanOp = { op: 'wall.add', id: 'nw2', roomId: 'r3', p: [5, 7.6], angle: 0 };
    const res = applyPlanOps(base, [add]);
    expect(res.skipped).toBe(0);
    expect(res.variant.units[0]!.rooms.at(-1)!.type).toBe('ABSTELL');
    // Enden an den Achsen der Diele- (w31) und der Trennwand (w21)
    expect(wall(res.parts![0]!, 'nw2')).toMatchObject({ a: [3.875, 7.6], b: [6.25, 7.6] });
    const chain = wallChain(res.parts![0]!, 'nw2')!;
    expect(chain.ids).toEqual(['nw2']);
    const moved = applyPlanOps(base, [add, { op: 'wall.move', id: 'nw2', delta: snapWallDelta(res.parts![0]!, chain, 0.2) }]);
    expect(moved.skipped).toBe(0);
    const back = applyPlanOps(base, [add, { op: 'wall.remove', id: 'nw2' }]);
    expect(back.skipped).toBe(0);
    expect(roomCount(back.variant)).toBe(roomCount(base));
    expect(total(back.variant)).toBeCloseTo(total(base), 1);
  });
  it('Punkt außerhalb des Raums oder doppelte Kennung: übersprungen', () => {
    expect(applyPlanOps(base, [{ op: 'wall.add', id: 'nw1', roomId: 'r4', p: [20, 3], angle: 90 }]).skipped).toBe(1);
    expect(applyPlanOps(base, [{ op: 'wall.add', id: 'w1', roomId: 'r4', p: [1.6, 3], angle: 90 }]).skipped).toBe(1);
  });
  it('Fangen: Raster ab der Raumkante, Mindestlichte zu beiden Seiten', () => {
    const p = snapWallInsert(part(), base.units, 'r4', 90, [1.03, 3])!;
    // lichte Tiefe ab der Außenwandfläche (x = 0,35) ein Vielfaches des Rasters
    // (Raumpolygone auf Millimeter gerundet)
    const k = (p[0] - 0.35 - NEW_WALL_M / 2) / WALL_GRID_M;
    expect(Math.abs(k - Math.round(k)) * WALL_GRID_M).toBeLessThan(0.003);
    expect(snapWallInsert(part(), base.units, 'r4', 90, [0.4, 3])![0]).toBeCloseTo(0.35 + 0.6 + 0.05, 2);
    expect(wohnen()).toBeTruthy();
  });
  it('alle Räume der Zeile, beide Richtungen: geteilt in zwei, Fläche minus Wandband, keine leeren Polygone', () => {
    let n = 0;
    for (const r of part().rooms.filter((x) => x.unitId)) {
      for (const angle of [0, 90]) {
        const p = snapWallInsert(part(), base.units, r.id, angle, r.at);
        if (!p) continue;
        const op: PlanOp = { op: 'wall.add', id: `x${n}`, roomId: r.id, p, angle, door: true };
        const res = applyPlanOps(base, [op]);
        expect(res.skipped, `${r.id} ${angle}`).toBe(0);
        expect(roomCount(res.variant)).toBe(roomCount(base) + 1);
        const loss = total(base) - total(res.variant);
        expect(loss, `${r.id} ${angle}`).toBeGreaterThan(0);
        expect(loss, `${r.id} ${angle}`).toBeLessThan(0.1 * 9);
        sane(res.variant, `${r.id} ${angle}`);
        n++;
      }
    }
    expect(n).toBeGreaterThan(20);
  });
});

describe('door.add / door.remove', () => {
  it('Tür in eine Innenwand setzen (gefangen mit Pfeiler) und wieder entfernen', () => {
    const p0 = part();
    const probe = { id: 'nd1', wallId: 'w28', t: 1, width: NEW_DOOR.width, height: 0, clearWidth: 0, clearHeight: 0, hinge: 'a' as const, swing: 'in' as const, swingInto: null, kind: 'innen' as const, rooms: [null, null] as [null, null] };
    const t = clampDoorT(p0, probe, 0.1);
    const ops: PlanOp[] = [{ op: 'door.add', id: 'nd1', wallId: 'w28', t }];
    const res = applyPlanOps(base, ops);
    expect(res.skipped).toBe(0);
    expect(res.parts![0]!.doors.find((d) => d.id === 'nd1')).toMatchObject({ wallId: 'w28', kind: 'innen', rooms: ['r1', 'r4'], width: NEW_DOOR.width, clearWidth: NEW_DOOR.clearWidth });
    // die neue Tür schlägt über den Waschtisch des Bads: Befund der Bewegungsflächen (Dok. 58), sonst nichts
    const found = checkPlanEdit(res, ops);
    expect(found.filter((i) => !i.code.startsWith('MOEBEL-'))).toEqual([]);
    expect(found.find((i) => i.code === 'MOEBEL-TUER')).toMatchObject({ id: 'm3', other: 'nd1', severity: 'error' });
    expect(drawn(res).doors.some((d) => d.id === 'nd1')).toBe(true);
    // ohne Pfeiler: Hinweis
    const bad: PlanOp[] = [{ op: 'door.add', id: 'nd1', wallId: 'w28', t: 0.2 }];
    expect(checkPlanEdit(applyPlanOps(base, bad), bad).map((i) => i.code)).toContain('TUER-AUSSERHALB');
    expect(applyPlanOps(base, [...ops, { op: 'door.remove', id: 'nd1' }]).parts![0]!.doors.length).toBe(p0.doors.length);
  });
  it('Badtür entfernen: das Bad hat keinen Zugang mehr; Wohnungseingang und Freisitztür lassen sich nicht entfernen; Außenwand nimmt keine Tür', () => {
    const ops: PlanOp[] = [{ op: 'door.remove', id: 'd2' }];
    const res = applyPlanOps(base, ops);
    expect(res.skipped).toBe(0);
    expect(checkPlanEdit(res, ops).map((i) => [i.id, i.code])).toEqual([['r1', 'RAUM-ZUGANG']]);
    expect(applyPlanOps(base, [{ op: 'door.remove', id: 'd1' }, { op: 'door.remove', id: 'd4' }]).skipped).toBe(2);
    expect(applyPlanOps(base, [{ op: 'door.add', id: 'nd1', wallId: 'w1', t: 2 }]).skipped).toBe(1);
  });
});

describe('Trennwände verschieben (E2c)', () => {
  it('w21: beide Wohnungen, Umrisse und Wohnflächen folgen; angeschlossene Innenwände beider Seiten auch', () => {
    const res = applyPlanOps(base, [{ op: 'wall.move', id: 'w21', delta: -0.25 }]);
    expect(res.skipped).toBe(0);
    const p = res.parts![0]!;
    expect(wall(p, 'w21')!.a[0]).toBeCloseTo(6.5, 4);
    expect(wall(p, 'w29')!.b[0]).toBeCloseTo(6.5, 4);
    expect(wall(p, 'w32')!.a[0]).toBeCloseTo(6.5, 4);
    const fr = p.frame;
    const xs = (i: number) => res.variant.units[i]!.polygon.map((q) => toLocal(fr, q)[0]);
    expect(Math.max(...xs(0))).toBeCloseTo(6.5, 2);
    expect(Math.min(...xs(1))).toBeCloseTo(6.5, 2);
    const d0 = res.variant.units[0]!.woflvM2 - base.units[0]!.woflvM2, d1 = res.variant.units[1]!.woflvM2 - base.units[1]!.woflvM2;
    expect(d0).toBeCloseTo(0.25 * 8.125, 1);
    expect(d1).toBeCloseTo(-0.25 * 8.125, 1);
    expect(polyArea(res.variant.units[0]!.polygon) - polyArea(base.units[0]!.polygon)).toBeCloseTo(0.25 * 8.3, 1);
    // Küchenzeilen an beiden Wandflächen wandern mit
    for (const id of ['m4', 'm15']) {
      const f0 = part().furniture.find((f) => f.id === id)!, f1 = p.furniture.find((f) => f.id === id)!;
      expect(toLocal(fr, { x: 0, y: 0 }) && furnitureRect(p, f1)![0]![0] - furnitureRect(part(), f0)![0]![0]).toBeCloseTo(0.25, 3);
    }
    // das Bad der rechten Wohnung wird schmaler: die Dusche in seiner Ecke rückt an die neue Wandfläche (Dok. 57 E3, Möbel nachführen)
    // statt über die Raumgrenze zu ragen; es bleiben die Bewegungsflächen im schmaleren Bad (nur Befunde, die es vorher nicht gab)
    const issues = checkPlanEdit(res, [{ op: 'wall.move', id: 'w21', delta: -0.25 }]);
    expect(issues.map((i) => i.id)).toContain('m12');
    expect(issues.map((i) => i.code)).not.toContain('MOEBEL-AUSSERHALB');
    expect(issues.filter((i) => i.code === 'MOEBEL-STELLFLAECHE' && i.id === 'm12')).toEqual([]);
    expect(issues.filter((i) => !i.code.startsWith('MOEBEL-'))).toEqual([]);
    expect(checkPlanEdit(applyPlanOps(base, [{ op: 'wall.move', id: 'w21', delta: WALL_GRID_M }]), [{ op: 'wall.move', id: 'w21', delta: WALL_GRID_M }])).toEqual([]);
  });
  it('w24 endet an der Kernwand: die Kernwand bleibt, die Trennwand darf nur so weit wandern, wie sie auf ihr endet', () => {
    const c = wallChain(part(), 'w24')!;
    expect(c.locked.map((x) => x.id).sort()).toEqual(['w13', 'w14']);
    const [lo, hi] = wallMoveRange(part(), c);
    // n = −x: Kernwände w13/w14 von 16,875 bis 21,25, Trennwand 0,25 stark
    expect(hi).toBeLessThanOrEqual(19 - 16.875 - 0.125 + 1e-6);
    expect(lo).toBeGreaterThanOrEqual(-(21.25 - 19 - 0.125) - 1e-6);
    const res = applyPlanOps(base, [{ op: 'wall.move', id: 'w24', delta: snapWallDelta(part(), c, -5) }]);
    expect(res.skipped).toBe(0);
    expect(wall(res.parts![0]!, 'w13')).toEqual(wall(part(), 'w13'));
    expect(wall(res.parts![0]!, 'w14')).toEqual(wall(part(), 'w14'));
  });
  it('alle Trennwände ± Raster × 1 und × 4: nichts übersprungen, Gesamtfläche bleibt, Wohnflächen gegengleich', () => {
    const walls = part().walls.filter((w) => w.kind === 'trenn');
    expect(walls.length).toBe(5);
    for (const steps of [1, -1, 4, -4]) {
      for (const w of walls) {
        const c = wallChain(part(), w.id)!;
        const delta = snapWallDelta(part(), c, steps * WALL_GRID_M);
        const res = applyPlanOps(base, [{ op: 'wall.move', id: w.id, delta }]);
        expect(res.skipped, w.id).toBe(0);
        expect(Math.abs(total(res.variant) - total(base)), `${w.id} ${delta}`).toBeLessThan(0.06);
        const wofl = (v: FpVariant) => v.units.reduce((s, u) => s + u.woflvM2, 0);
        expect(Math.abs(wofl(res.variant) - wofl(base)), `${w.id} ${delta}`).toBeLessThan(0.06);
        const uArea = (v: FpVariant) => v.units.reduce((s, u) => s + polyArea(u.polygon), 0);
        expect(Math.abs(uArea(res.variant) - uArea(base)), `${w.id} ${delta}`).toBeLessThan(0.01);
        expect(res.variant.units.filter((u, i) => u.woflvM2 !== base.units[i]!.woflvM2).length, `${w.id} ${delta}`).toBe(Math.abs(delta) > 0 ? 2 : 0);
        sane(res.variant, `${w.id} ${delta}`);
      }
    }
  });
});

describe('Möbelkatalog', () => {
  it('Katalog: Standardarten plus Kochinsel und Sessel; Tauschoptionen je Familie', () => {
    const types = new Set(FURNITURE_CATALOG.map((e) => e.type));
    for (const t of ['bett-doppel', 'bett-einzel', 'kleiderschrank', 'esstisch', 'sofa', 'couchtisch', 'kuechenzeile', 'kochinsel', 'sessel', 'wc', 'dusche', 'badewanne', 'waschtisch', 'waschmaschine', 'schreibtisch']) expect(types.has(t), t).toBe(true);
    // seit 13.12.2026 Einzelbetten 100/120 und Esstisch ↔ Bartresen (Tauschgruppen, planFurniture.ts SWAP_GROUP)
    expect(swapOptions({ type: 'bett-doppel' }).map((e) => e.w)).toEqual([0.9, 1, 1.2, 1.4, 1.6, 1.8]);
    expect(swapOptions({ type: 'esstisch' }).map((e) => e.key)).toEqual(['tisch-2', 'tisch-4', 'tisch-6', 'bartresen-180', 'bartresen-240']);
    for (const e of FURNITURE_CATALOG) {
      const sh = furnitureShapes(e.type, e.w, e.d);
      expect(sh.length, e.key).toBeGreaterThan(0);
      for (const s of sh) for (const [x, y] of s.p) { expect(Math.abs(x)).toBeLessThanOrEqual(e.w / 2 + 1e-9); expect(y).toBeGreaterThanOrEqual(-1e-9); expect(y).toBeLessThanOrEqual(e.d + 1e-9); }
    }
  });
  it('Bett hinzufügen: an der nächsten Raumkante gefangen, im Raum, Symbol aus dem Katalog, keine Hinweise', () => {
    const p0 = part();
    const r4 = p0.rooms.find((r) => r.id === 'r4')!;
    const poly = base.units[0]!.rooms.find((r) => r.type === 'WOHNEN')!.polygon;
    const e = FURNITURE_CATALOG.find((x) => x.key === 'bett-160')!;
    const pl = addPlacement(p0, poly, [5, 5.8], e.w, e.d, e.type)!;
    expect(pl.snapped).toBe(true);
    const id = editId('f', `add:${e.key}:${r4.id}`, (x) => modelIds([p0]).has(x));
    expect(id).toMatch(/^f[0-9a-z]+$/);
    const ops: PlanOp[] = [{ op: 'furniture.add', id, type: e.type, w: e.w, d: e.d, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId }];
    const res = applyPlanOps(base, ops);
    expect(res.skipped).toBe(0);
    expect(res.parts![0]!.furniture.find((f) => f.id === id)).toMatchObject({ roomId: 'r4', type: 'bett-doppel', w: e.w, d: e.d });
    // keine Raum- oder Lagefehler; Bewegungsflächen: die Lage mit den wenigsten Fehlern (der Wohnraum ist für ein 1,60-m-Bett mit
    // 0,70 m auf beiden Seiten zu eng – höchstens ein Fehler bleibt)
    const found = checkPlanEdit(res, ops);
    expect(found.filter((i) => !i.code.startsWith('MOEBEL-') || i.code === 'MOEBEL-AUSSERHALB' || i.code === 'MOEBEL-STELLFLAECHE')).toEqual([]);
    expect(found.filter((i) => i.severity === 'error').length).toBeLessThanOrEqual(1);
    const sy = drawn(res).symbols.find((s) => s.id === id)!;
    expect(sy.shapes.length).toBe(3);
    // doppelte Kennung bzw. unbekannte Bezugswand: übersprungen
    expect(applyPlanOps(base, [...ops, ...ops]).skipped).toBe(1);
    expect(applyPlanOps(base, [{ ...ops[0]!, refWallId: 'wX' } as PlanOp]).skipped).toBe(1);
  });
  it('Esstisch auf 6 Personen tauschen: Stühle der Gruppe entfallen, Symbol mit Stühlen aus dem Katalog', () => {
    const p0 = part();
    const f = p0.furniture.find((x) => x.id === 'm18')!;
    const e = FURNITURE_CATALOG.find((x) => x.key === 'tisch-6')!;
    const pl = swapPlacement(p0, f, e.w, e.d)!;
    const res = applyPlanOps(base, [{ op: 'furniture.swap', id: f.id, type: e.type, w: e.w, d: e.d, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId }]);
    expect(res.skipped).toBe(0);
    const p = res.parts![0]!;
    expect(p.furniture.filter((x) => x.group === 'm18' && x.id !== 'm18')).toEqual([]);
    expect(p.furniture.find((x) => x.id === 'm18')).toMatchObject({ type: 'esstisch', w: e.w });
    const sy = drawn(res).symbols.find((s) => s.id === 'm18')!;
    expect(sy.shapes.length).toBe(1 + 6);
    // Küchenzeile an der Wand: Rückseite bleibt an der Wandfläche
    const k = p0.furniture.find((x) => x.id === 'm4')!;
    const pk = swapPlacement(p0, k, 3.3, 0.6)!;
    expect(pk.snapped).toBe(true);
    expect(pk.offset).toBe(k.offset);
  });
  it('compactOps: Hinzufügen + Verschieben = Hinzufügen; Hinzufügen + Entfernen hebt sich auf', () => {
    const add: PlanOp = { op: 'furniture.add', id: 'f1', type: 'sessel', w: 0.8, d: 0.8, t: 1, offset: 0.05, rotation: 0, refWallId: 'w28' };
    expect(compactOps([add, { op: 'furniture.move', id: 'f1', t: 2, offset: 0.05, rotation: 90 }])).toEqual([{ ...add, t: 2, rotation: 90 }]);
    expect(compactOps([add, { op: 'furniture.remove', id: 'f1' }])).toEqual([]);
    expect(compactOps([{ op: 'door.add', id: 'd9', wallId: 'w28', t: 1 }, { op: 'door.move', id: 'd9', t: 1.2 }])).toEqual([{ op: 'door.add', id: 'd9', wallId: 'w28', t: 1.2 }]);
    // Wand einfügen und löschen nicht: der verbundene Raum kommt aus den Wänden, nicht als Polygon des Generators (Fuzz 19.11.)
    expect(compactOps([{ op: 'wall.add', id: 'n', roomId: 'r4', p: [1, 1], angle: 0 }, { op: 'wall.remove', id: 'n' }])).toHaveLength(2);
    expect(compactOps([add, { op: 'furniture.swap', id: 'f1', type: 'sofa', w: 2, d: 0.85, t: 1.5, offset: 0.05, rotation: 0 }])).toEqual([{ ...add, type: 'sofa', w: 2, d: 0.85, t: 1.5 }]);
  });
});

describe('Ausgangsfassung bleibt unverändert', () => {
  const deepFreeze = <T>(o: T): T => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o as object)) deepFreeze(v); } return o; };
  it('alle Operationsarten auf einer tief eingefrorenen Ausgangsfassung (Browsertest 17.11.: Wand löschen veränderte die Ausgangsfassung)', () => {
    const base = deepFreeze(JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant);
    const p = (base.model as FpModel[])[0]!;
    const f = p.furniture.find((x) => x.refWallId && x.refWallId !== 'w36' && x.refWallId !== 'w28')!;
    const d = p.doors.find((x) => x.kind === 'innen')!;
    const r = p.rooms.find((x) => x.type === 'WOHNEN')!;
    const ops: PlanOp[] = [
      { op: 'wall.move', id: 'w28', delta: -0.25 },
      { op: 'wall.remove', id: 'w36' },
      { op: 'furniture.move', id: f.id, t: f.t + 0.1, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId },
      { op: 'door.flip', id: d.id, hinge: d.hinge === 'a' ? 'b' : 'a' },
      { op: 'room.rename', id: r.id, label: 'X' },
    ];
    for (let i = 1; i <= ops.length; i++) expect(() => applyPlanOps(base, ops.slice(0, i)), ops[i - 1]!.op).not.toThrow();
    expect(applyPlanOps(base, ops).skipped).toBe(0);
  });
});

describe('Tür in der eingefügten Wand', () => {
  it('sitzt am Wandende weg von der Fassade (innen), nicht am Fenster', () => {
    // Wohnküche der Wohnung 1 (r4): Fassade unten (w1, y ≈ 0,18), Innenwände oben (y ≈ 6,1); senkrechte Wand bei x = 3
    const p0 = part();
    const r4 = p0.rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
    const res = applyPlanOps(base, [{ op: 'wall.add', id: 'tw', roomId: r4.id, p: [3, 3], angle: 90, door: true }]);
    expect(res.skipped).toBe(0);
    const p = res.parts![0]!;
    const w = p.walls.find((x) => x.id === 'tw')!;
    const d = p.doors.find((x) => x.wallId === 'tw')!;
    const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const y = w.a[1] + ((w.b[1] - w.a[1]) / len) * d.t;
    expect(y).toBeGreaterThan(4);
  });
});

describe('Zugang nach Tür entfernen', () => {
  it('Dielentür entfernt: Wohnraum ist von der Wohnungstür aus nicht mehr erreichbar (Balkontür zählt nicht)', () => {
    const ops: PlanOp[] = [{ op: 'door.remove', id: 'd12' }];
    const res = applyPlanOps(base, ops);
    expect(res.skipped).toBe(0);
    const issues = checkPlanEdit(res, ops).filter((i) => i.code === 'RAUM-ZUGANG');
    expect(issues.map((i) => i.id)).toEqual(['r12']);
  });
});

describe('Neu anwenden mit abhängigen Operationen', () => {
  it('Umbenennen eines eingefügten Raums überträgt sich mit der Wand', async () => {
    const { transferOps } = await import('./planEditor.svelte');
    const r4 = part().rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
    const ops: PlanOp[] = [{ op: 'wall.add', id: 'nw1', roomId: r4.id, p: [3, 3], angle: 90, door: true }, { op: 'room.rename', id: 'nw1.r', label: 'Arbeiten' }, { op: 'door.flip', id: 'gibtsnicht', hinge: 'a' }];
    const { kept, dropped } = transferOps(base, ops);
    expect(kept.map((o) => o.op)).toEqual(['wall.add', 'room.rename']);
    expect(dropped.map((o) => o.op)).toEqual(['door.flip']);
  });
});

describe('Haus 2 (Neustadt, 4 WE mit Küche, Schlafen, Zimmer)', () => {
  const h2 = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-haus2.json', import.meta.url), 'utf8')) as FpVariant;
  it('Wand Küche | Wohnen löschen: Haarloch der Vereinigung (0,000 m²) lässt das Löschen nicht scheitern (Browsertest 18.11.)', () => {
    const res = applyPlanOps(h2, [{ op: 'wall.remove', id: 'w40' }]);
    expect(res.skipped).toBe(0);
    const types = res.variant.units[2]!.rooms.map((r) => r.type);
    expect(types).not.toContain('KUECHE');
    const wohnen = res.variant.units[2]!.rooms.find((r) => r.type === 'WOHNEN')!;
    expect(wohnen.label).toBe('Wohnen/Kochen');
    expect(wohnen.areaM2).toBeGreaterThan(22.3 + 7.6);
    expect(wohnen.areaM2).toBeLessThan(22.3 + 7.6 + 0.5);
  });
  it('alle Innenwände: Löschen scheitert nur, wo es nicht erlaubt ist', () => {
    const p = (h2.model as FpModel[])[0]!;
    for (const w of p.walls.filter((x) => isRemovableWall(p, x.id))) expect(applyPlanOps(h2, [{ op: 'wall.remove', id: w.id }]).skipped, w.id).toBe(0);
  });
});

describe('Gefangener Raum (RAUM-DURCHGANG, Browsertest 18.11.)', () => {
  const h2 = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-haus2.json', import.meta.url), 'utf8')) as FpVariant;
  it('Zimmertür auf die Wand zum Schlafzimmer: Zimmer nur durch das Schlafzimmer erreichbar', () => {
    const ops: PlanOp[] = [{ op: 'door.rehost', id: 'd6', wallId: 'w29', t: 2 }];
    const res = applyPlanOps(h2, ops);
    expect(res.skipped).toBe(0);
    const issues = checkPlanEdit(res, ops);
    expect(issues.filter((i) => i.code === 'RAUM-DURCHGANG').map((i) => i.id)).toEqual(['r8']);
    expect(issues.some((i) => i.code === 'RAUM-ZUGANG')).toBe(false);
  });
  it('unveränderter Plan: kein gefangener Raum', () => {
    const ops: PlanOp[] = [{ op: 'door.remove', id: 'gibtsnicht' }];
    expect(checkPlanEdit(applyPlanOps(h2, []), ops).some((i) => i.code === 'RAUM-DURCHGANG')).toBe(false);
  });
});

describe('Neue Wand meidet Fenster (Bericht Fenster-Agent 18.11.)', () => {
  it('Lage mitten in der Balkontür f2 rückt auf die nächste freie Lage', () => {
    const p = part();
    const r4 = p.rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
    const q = snapWallInsert(p, base.units, r4.id, 90, [3, 3])!;
    expect(q).not.toBeNull();
    // Fenster auf w1 (y = 0,175): f2 Mitte x = 3,125 / 2,01 m, f3 Mitte x = 5,0 / 1,01 m; gesperrt samt Pfeiler und halber Wand
    const h = NEW_WALL_M / 2 + 0.115;
    for (const [c, w] of [[3.125, 2.01], [5.0, 1.01]] as const) expect(Math.abs(q[0] - c) >= w / 2 + h - 1e-6).toBe(true);
    const res = applyPlanOps(base, [{ op: 'wall.add', id: 'nw9', roomId: r4.id, p: q, angle: 90 }]);
    expect(res.skipped).toBe(0);
    expect(checkPlanEdit(res, [{ op: 'wall.add', id: 'nw9', roomId: r4.id, p: q, angle: 90 }]).some((i) => i.code === 'FENSTER-AUSSERHALB')).toBe(false);
  });
});

describe('canAddWall mit reaktivem Zustand (Browsertest 18.11.)', () => {
  it('Plan als Proxy (wie Svelte-$state): kein DataCloneError, Ergebnis wie ohne Proxy', () => {
    const p = part();
    const r4 = p.rooms.find((r) => r.unitId === 'u1' && r.type === 'WOHNEN')!;
    const deep = <T extends object>(o: T): T => new Proxy(o, { get: (t, k) => { const v = Reflect.get(t, k); return v && typeof v === 'object' ? deep(v) : v; } });
    const spec = { id: 'nw1', roomId: r4.id, p: [3, 3] as [number, number], angle: 90, door: true };
    expect(() => canAddWall(deep(p), base.units, spec)).not.toThrow();
    expect(canAddWall(deep(p), base.units, spec)).toBe(canAddWall(p, base.units, spec));
  });
});

describe('Neues Möbel sucht eine freie Lage (Browsertest 18.11.)', () => {
  const h2 = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-haus2.json', import.meta.url), 'utf8')) as FpVariant;
  it('Kleiderschrank 120 cm in jedem Wohn- und Schlafraum: weder auf anderen Möbeln noch über der Raumgrenze', async () => {
    const { dtoRoomOf } = await import('./planEdit');
    const p0 = (h2.model as FpModel[])[0]!;
    const e = FURNITURE_CATALOG.find((x) => x.key === 'schrank-120')!;
    let placed = 0;
    for (const r of p0.rooms.filter((x) => ['SCHLAFEN', 'ZIMMER', 'WOHNEN'].includes(x.type))) {
      const poly = dtoRoomOf(h2, p0, r.id)!.room.polygon;
      const pl = addPlacement(p0, poly, r.at, e.w, e.d, e.type);
      if (!pl) continue;
      const op: PlanOp = { op: 'furniture.add', id: `nf-${r.id}`, type: e.type, w: e.w, d: e.d, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId };
      const res = applyPlanOps(h2, [op]);
      expect(res.skipped).toBe(0);
      const codes = checkPlanEdit(res, [op]).map((i) => i.code);
      expect(codes, r.id).not.toContain('MOEBEL-UEBERLAPPT');
      expect(codes, r.id).not.toContain('MOEBEL-AUSSERHALB');
      placed++;
    }
    expect(placed).toBeGreaterThanOrEqual(6);
  });
});
