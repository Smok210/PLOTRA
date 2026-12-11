import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, checkPlanEdit, compactOps, furnitureBack, type PlanOp } from './planEdit';
import { MIN_CLEAR_M, WALL_GRID_M, isMovableWall, roomDepths, snapWallDelta, wallChain, wallMoveRange } from './planWall';
import { drawFromModel } from './planModelDraw';
import type { FpModel, FpVariant } from './floorPlanDto';

// Neustadt, Haus 1 (5 Geschosse), Abschnitt 0, Variante 1: Zeile mit sechs Wohnungen, rechtwinklig (Browsertest 17.11.2026)
const base = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const part = (): FpModel => (base.model as FpModel[])[0]!;
const room = (v: FpVariant, ui: number, type: string) => v.units[ui]!.rooms.find((r) => r.type === type)!;
const wall = (p: FpModel, id: string) => p.walls.find((w) => w.id === id)!;

describe('wallChain', () => {
  it('Wand Bad | Wohnen (w28): Kette nur sie selbst; die Dielenwand w30 hängt an, wird aber von der offenen Dielenkante gehalten', () => {
    const c = wallChain(part(), 'w28')!;
    expect(c.ids).toEqual(['w28']);
    expect(c.attached).toEqual([{ id: 'w30', end: 'a', extendOnly: true }]);
  });
  it('Außen-, Brüstungs- und offene Wände sind gesperrt; Trenn- und (22.11.) Kernwände sind verschiebbar (E2c)', () => {
    // seit 11.12.2026 auch offene Grenzen zwischen zwei Räumen (Nutzer: „halboffene Wände wie normale Innenwände“)
    const open2 = (x: { kind: string; roomLeft?: string | null; roomRight?: string | null }) => x.kind === 'virtuell' && !!x.roomLeft && !!x.roomRight && x.roomLeft !== x.roomRight;
    for (const w of part().walls.filter((x) => x.kind !== 'innen' && x.kind !== 'trenn' && x.kind !== 'kern' && !open2(x))) expect(wallChain(part(), w.id), w.id).toBeNull();
    for (const w of part().walls.filter((x) => x.kind === 'kern')) expect(wallChain(part(), w.id)?.ids, w.id).toContain(w.id);
    for (const w of part().walls.filter((x) => x.kind === 'trenn')) expect(wallChain(part(), w.id)?.ids, w.id).toEqual([w.id]);
  });
});

describe('wallMoveRange und snapWallDelta', () => {
  it('lässt zur Brüstung und zur Außenwand je die Mindestlichte', () => {
    const [lo, hi] = wallMoveRange(part(), wallChain(part(), 'w28')!);
    // w28 bei y = 6,15 (0,1 m); oben Brüstung w15 bei 8,65 (0,35 m), unten Außenwand w1 bei 0,175 (0,35 m)
    expect(hi).toBeCloseTo(8.65 - 6.15 - 0.175 - 0.05 - MIN_CLEAR_M, 3);
    expect(lo).toBeCloseTo(-(6.15 - 0.175 - 0.175 - 0.05 - MIN_CLEAR_M), 3);
  });
  it('fängt am Ausbauraster und begrenzt', () => {
    const c = wallChain(part(), 'w28')!;
    expect(snapWallDelta(part(), c, -0.47)).toBeCloseTo(-0.5, 4);
    expect((snapWallDelta(part(), c, -0.36) / WALL_GRID_M) % 1).toBeCloseTo(0, 6);
    expect(snapWallDelta(part(), c, 50)).toBeCloseTo(wallMoveRange(part(), c)[1], 4);
  });
});

describe('wall.move', () => {
  it('Bad wächst in den Wohnraum: Dielenwand verlängert, Flächen gehen von einem Raum zum anderen', () => {
    const res = applyPlanOps(base, [{ op: 'wall.move', id: 'w28', delta: -0.5 }]);
    expect(res.skipped).toBe(0);
    const p = res.parts![0]!;
    expect(wall(p, 'w28').a[1]).toBeCloseTo(5.65, 4);
    expect(wall(p, 'w28').b[1]).toBeCloseTo(5.65, 4);
    expect(wall(p, 'w30').a[1]).toBeCloseTo(5.65, 4);
    expect(wall(p, 'w30').b[1]).toBeCloseTo(8.65, 4);
    expect([...res.touchedWalls].sort()).toEqual(['w28', 'w30']);
    const bad0 = room(base, 0, 'BAD').areaM2, bad1 = room(res.variant, 0, 'BAD').areaM2;
    const wo0 = room(base, 0, 'WOHNEN').areaM2, wo1 = room(res.variant, 0, 'WOHNEN').areaM2;
    expect(bad1 - bad0).toBeCloseTo((2.325 - 0.351) * 0.5, 1);
    // Der Wohnraum verliert die Bandfläche bis zur Achse der Dielenwand (Generator-Konvention am offenen Dielenrand)
    expect(wo0 - wo1).toBeCloseTo((2.375 - 0.35) * 0.5, 1);
    // Diele bleibt
    expect(room(res.variant, 0, 'DIELE').areaM2).toBe(room(base, 0, 'DIELE').areaM2);
  });
  it('Bad schrumpft: die Dielenwand bleibt (wird nicht gekürzt), die Wand endet dann an ihr', () => {
    const res = applyPlanOps(base, [{ op: 'wall.move', id: 'w28', delta: 0.5 }]);
    const p = res.parts![0]!;
    expect(wall(p, 'w30').a[1]).toBeCloseTo(6.15, 4);
    // die Wand endet jetzt in der Badtür d2 (Dielenwand w30), das Badfenster f1 unterschreitet den Pfeiler: beide rücken nach
    expect([...res.touchedWalls].sort()).toEqual(['w12', 'w28', 'w30']);
    // dazu die Sammelzeile der Möbel, die der Wand gefolgt sind (planCarry.ts)
    expect(res.adjusted?.map((a) => `${a.kind}:${a.id}:${a.change}`)).toEqual(['door:d2:moved', 'window:f1:moved', 'furniture::moved']);
    expect(room(base, 0, 'BAD').areaM2 - room(res.variant, 0, 'BAD').areaM2).toBeCloseTo((2.325 - 0.351) * 0.5, 1);
  });
  it('Türen und Möbel an angeschlossenen Wänden bleiben im Raum stehen, wenn deren Anfang wandert', () => {
    const p0 = part();
    const res = applyPlanOps(base, [{ op: 'wall.move', id: 'w28', delta: -0.5 }]);
    const p = res.parts![0]!;
    // w30.a wandert um 0,5 m nach unten = entgegen der Wandrichtung (a → b zeigt nach +y): t aller Lagen auf w30 wächst um 0,5
    for (const d of p0.doors.filter((x) => x.wallId === 'w30')) expect(p.doors.find((x) => x.id === d.id)!.t).toBeCloseTo(d.t + 0.5, 4);
    for (const f of p0.furniture.filter((x) => x.refWallId === 'w30')) expect(p.furniture.find((x) => x.id === f.id)!.t).toBeCloseTo(f.t + 0.5, 4);
  });
  it('Raumschild-Punkt bleibt im Raum, Umbenennen wirkt auch nach dem Verschieben', () => {
    const r1 = part().rooms.find((r) => r.type === 'BAD' && r.unitId === 'u1')!;
    const res = applyPlanOps(base, [{ op: 'wall.move', id: 'w28', delta: 1.2 }, { op: 'room.rename', id: r1.id, label: 'Gäste-WC' }]);
    expect(res.skipped).toBe(0);
    expect(room(res.variant, 0, 'BAD').label).toBe('Gäste-WC');
  });
  it('Versatz außerhalb der Grenzen (Mindestlichte) wird nicht angewandt', () => {
    const [, hi] = wallMoveRange(part(), wallChain(part(), 'w28')!);
    expect(applyPlanOps(base, [{ op: 'wall.move', id: 'w28', delta: hi + 3 }]).skipped).toBe(1);
    expect(applyPlanOps(base, [{ op: 'wall.move', id: 'w28', delta: hi }]).skipped).toBe(0);
  });
  it('nicht verschiebbare Wand: Operation wird übersprungen', () => {
    expect(applyPlanOps(base, [{ op: 'wall.move', id: 'w1', delta: 0.5 }]).skipped).toBe(1);
  });
  it('zeichnet die Wand an der neuen Stelle', () => {
    const res = applyPlanOps(base, [{ op: 'wall.move', id: 'w28', delta: -0.5 }]);
    const dr = drawFromModel(base, { parts: res.parts!, touchedWalls: res.touchedWalls, removed: res.removed })!;
    const pieces = dr.walls.filter((w) => w.id === 'w28');
    expect(pieces.length).toBeGreaterThan(0);
    const before = drawFromModel(base)!.walls.filter((w) => w.id === 'w28');
    const cy = (ws: typeof pieces) => ws.flatMap((w) => w.ring).reduce((s, q) => s + q.x + q.y, 0) / ws.flatMap((w) => w.ring).length;
    expect(Math.abs(cy(pieces) - cy(before))).toBeGreaterThan(0.1);
  });
  it('kleiner Schritt erzeugt keine falschen Hinweise', () => {
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w28', delta: -WALL_GRID_M }];
    const res = applyPlanOps(base, ops);
    expect(checkPlanEdit(res, ops)).toEqual([]);
  });
  it('Ziehen fasst sich zu einer Operation zusammen; Hin und Zurück hebt sich auf', () => {
    expect(compactOps([{ op: 'wall.move', id: 'w28', delta: -0.25 }, { op: 'wall.move', id: 'w28', delta: -0.125 }])).toEqual([{ op: 'wall.move', id: 'w28', delta: -0.375 }]);
    // hin und zurück bleibt getrennt (gehaltene Anschlusswände machen den Weg nicht umkehrbar, siehe planFuzz.test.ts)
    expect(compactOps([{ op: 'wall.move', id: 'w28', delta: -0.25 }, { op: 'wall.move', id: 'w28', delta: 0.25 }])).toHaveLength(2);
  });
});

describe('Möbel an verschobenen Wänden', () => {
  it('an der Wandfläche: wandern mit; frei im Raum (nur auf die Wand bezogen): bleiben an ihrem Platz', () => {
    const p0 = part();
    // Glieder einer Gruppe folgen ihrem Hauptmöbel (E0) – hier eines, dessen Hauptmöbel an einer anderen Wand steht
    const mainWall = (f: (typeof p0.furniture)[number]) => p0.furniture.find((x) => x.id === (f.group ?? f.id))!.refWallId;
    const free = p0.furniture.find((f) => { const w = p0.walls.find((x) => x.id === f.refWallId); return mainWall(f) !== f.refWallId && w && isMovableWall(w) && wallChain(p0, w.id) && Math.abs(f.offset) - w.thickness / 2 > 0.05; })!;
    const atFace = p0.furniture.find((f) => f.refWallId === 'w36')!;
    expect(free).toBeTruthy();
    for (const f of [free, atFace]) {
      const delta = -0.25;
      const res = applyPlanOps(base, [{ op: 'wall.move', id: f.refWallId!, delta }]);
      const p = res.parts![0]!;
      const before = furnitureBack(p0, f)!, after = furnitureBack(p, p.furniture.find((x) => x.id === f.id)!)!;
      const moved = Math.hypot(after[0] - before[0], after[1] - before[1]);
      if (f === free) expect(moved, f.id).toBeLessThan(1e-3);
      else expect(moved, f.id).toBeCloseTo(0.25, 3);
    }
  });
});

describe('alle Innenwände der Zeile', () => {
  const total = (v: FpVariant) => v.units.reduce((s, u) => s + u.rooms.reduce((t, r) => t + r.areaM2, 0), 0);
  // Kernwände verschieben Fläche zwischen Wohnung und Treppenhaus (planKernwand.test.ts): hier nur Innen- und Trennwände
  const walls = part().walls.filter((w) => w.kind !== 'kern' && wallChain(part(), w.id));
  it('es gibt verschiebbare Innenwände', () => expect(walls.length).toBeGreaterThan(10));
  for (const steps of [1, -1, 4, -4]) {
    it(`± Raster × ${steps}: nichts übersprungen, Gesamtfläche bleibt, Polygone ohne Nullflächen`, () => {
      for (const w of walls) {
        const c = wallChain(part(), w.id)!;
        const delta = snapWallDelta(part(), c, steps * WALL_GRID_M);
        const res = applyPlanOps(base, [{ op: 'wall.move', id: w.id, delta }]);
        expect(res.skipped, w.id).toBe(0);
        // Fläche wandert zwischen Räumen; Abweichung nur aus der Achs-Konvention an offenen Kanten (≤ Wandstärke/2 × Versatz)
        expect(Math.abs(total(res.variant) - total(base)), `${w.id} ${delta}`).toBeLessThan(0.065 * Math.max(1, Math.abs(delta) / 0.25)); // Bänder der Anschlüsse (offene Grenzen: zwei Innenwandköpfe)
        for (const u of res.variant.units) for (const r of u.rooms) expect(r.areaM2, `${w.id} ${r.type}`).toBeGreaterThan(0.5);
      }
    });
  }
});

describe('roomDepths', () => {
  it('misst die lichten Tiefen beidseits der Wand', () => {
    const d = roomDepths(part(), base.units, 'w28');
    // Bad 6,20 → 8,475; Wohnraum 0,35 → 6,10
    expect(d.left?.depth).toBeCloseTo(8.475 - 6.2, 2);
    expect(d.right?.depth).toBeCloseTo(6.1 - 0.35, 2);
  });
});
