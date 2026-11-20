// Möbel folgen Wand-Operationen (Nutzerwunsch 19.11., @plotra/planedit planCarry.ts): Möbel an einer verschobenen bzw. gedrehten Wand
// gehen mit ihr (samt Gruppe), Möbel an einer kürzer gewordenen Nachbarwand rücken nach, frei stehende bleiben; nie in eine neue
// Überdeckung. Am Plan zeile-haus2 (Schlafzimmer r7: Bett m8 an w29, Schrank m9 an w26; Zimmer r8: Schrank m11 an w29; Wohnen r17:
// Sofa m37 mit Couchtisch m38 an w21).

import { describe, expect, it } from 'vitest';
import { applyPlanOps, checkPlanEdit, furnitureBack, furnitureRect, type PlanEditResult, type PlanOp } from './planEdit';
import { fpWallPoint, type FpModel, type FpModelPt } from './floorPlanDto';
import { fixture } from './__fixtures__/fixture';
import { loadServer, parityDiff } from './__fixtures__/serverParity';
import { checkClearances } from '@plotra/engine/clearances';
import { wallChain, wallMoveRange } from './planWall';

const haus2 = fixture('planModel-zeile-haus2');
const p0 = applyPlanOps(haus2, []).parts![0]!;
const server = await loadServer();
const run = (ops: PlanOp[]): { res: PlanEditResult; p: FpModel } => { const res = applyPlanOps(haus2, ops); return { res, p: res.parts![0]! }; };
const furn = (p: FpModel, id: string) => p.furniture.find((f) => f.id === id)!;
const back = (p: FpModel, id: string): FpModelPt => furnitureBack(p, furn(p, id))!;
const wall = (p: FpModel, id: string) => p.walls.find((w) => w.id === id)!;
/** Abstand der Rückseite von der Wandachse (links positiv) und Lage längs der Wand */
const onWall = (p: FpModel, wallId: string, q: FpModelPt): { t: number; off: number } => {
  const w = wall(p, wallId), len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
  const ex = (w.b[0] - w.a[0]) / len, ey = (w.b[1] - w.a[1]) / len, dx = q[0] - w.a[0], dy = q[1] - w.a[1];
  return { t: dx * ex + dy * ey, off: -dx * ey + dy * ex };
};
/** Möbel ohne Lageänderung auf eine andere Wand beziehen (wie die Oberfläche nach einem Fang an einer anderen Wand) */
const rehome = (id: string, wallId: string): PlanOp => {
  const f = furn(p0, id), q = onWall(p0, wallId, back(p0, id));
  const w = wall(p0, wallId);
  expect(fpWallPoint(w, q.t, q.off)[0]).toBeCloseTo(back(p0, id)[0], 6);
  return { op: 'furniture.move', id, t: Math.round(q.t * 10000) / 10000, offset: Math.round(q.off * 10000) / 10000, rotation: f.rotation, refWallId: wallId };
};
const moved = (res: PlanEditResult, op: number) => res.adjusted?.find((a) => a.kind === 'furniture' && a.change === 'moved' && a.op === op)?.count ?? 0;
/** Überdeckungen Möbel ↔ Möbel und Möbel im Türaufschlag (Prüfung des Editors); mit `ids` nur die dieser Möbel */
const overlaps = (p: FpModel, ids?: string[]) => checkClearances(p as never)
  .filter((f) => (f.code === 'MOEBEL-STELLFLAECHE' && !f.other?.startsWith('w')) || (f.code === 'MOEBEL-TUER' && !f.need))
  .filter((f) => !ids || ids.includes(f.id) || ids.includes(f.other ?? ''))
  .map((f) => `${f.code}:${[f.id, f.other].sort().join('/')}`).sort();

describe('Möbel an der verschobenen Wand', () => {
  it('Bett und Schrank beiderseits der Wand gehen mit (gleicher Abstand, gleiche Lage längs der Wand), Sammelzeile', () => {
    // w29 (x = 3,375) wandert 0,5 m ins Schlafzimmer: Bett m8 (r7) und Schrank m11 (r8) stehen an ihren Flächen
    const { res, p } = run([{ op: 'wall.move', id: 'w29', delta: -0.5 }]);
    expect(res.skipped).toBe(0);
    for (const id of ['m8', 'm11']) {
      const a = onWall(p0, 'w29', back(p0, id)), b = onWall(p, 'w29', back(p, id));
      expect(b.off, id).toBeCloseTo(a.off, 4);
      expect(b.t, id).toBeCloseTo(a.t, 4);
      expect(furn(p, id).rotation).toBe(furn(p0, id).rotation);
    }
    expect(moved(res, 0)).toBe(2);
    // (die Tür d5 rückt vor der Wand her und schlägt dann vor den Schrank m9 – Sache der Türen, nicht der mitgeführten Möbel)
    expect(overlaps(p, ['m8', 'm11'])).toEqual(overlaps(p0, ['m8', 'm11']));
  });

  it('auch wenn sich das Möbel auf eine andere Wand bezieht: das Bett folgt der Wand, die das Zimmer vergrößert', () => {
    // Bett m8 bezogen auf die Außenwand w9; w29 wandert 0,5 m vom Bett weg (Schlafzimmer wird breiter)
    const ops: PlanOp[] = [rehome('m8', 'w9'), { op: 'wall.move', id: 'w29', delta: 0.5 }];
    const before = run(ops.slice(0, 1)).p;
    const { res, p } = run(ops);
    expect(furn(p, 'm8').refWallId).toBe('w9');
    const a = onWall(before, 'w29', back(before, 'm8')), b = onWall(p, 'w29', back(p, 'm8'));
    expect(b.off).toBeCloseTo(a.off, 4);
    expect(b.t).toBeCloseTo(a.t, 4);
    expect(back(p, 'm8')[0]).toBeCloseTo(back(before, 'm8')[0] - 0.5, 4);
    expect(moved(res, 1)).toBe(2);
    expect(parityDiff(server.mod, haus2, ops).diff).toBeNull();
  });

  it('Gruppe: Sofa (auf eine andere Wand bezogen) und Couchtisch gehen starr mit', () => {
    const ops: PlanOp[] = [rehome('m37', 'w9'), { op: 'wall.move', id: 'w21', delta: 0.5 }];
    const before = run(ops.slice(0, 1)).p;
    const { res, p } = run(ops);
    for (const id of ['m37', 'm38']) {
      const d = [back(p, id)[0] - back(before, id)[0], back(p, id)[1] - back(before, id)[1]];
      expect(d[0], id).toBeCloseTo(-0.5, 4);
      expect(d[1], id).toBeCloseTo(0, 4);
      expect(furn(p, id).rotation).toBe(furn(before, id).rotation);
    }
    expect(moved(res, 1)).toBeGreaterThanOrEqual(2);
    expect(overlaps(p)).toEqual(overlaps(before));
  });

  it('node.move: das Bett dreht sich mit der Wand um ihr festes Ende', () => {
    const { res, p } = run([{ op: 'node.move', id: 'w29', p: [3.375, 10.15], to: [3.0, 10.15] }]);
    expect(res.skipped).toBe(0);
    const w = wall(p, 'w29');
    const turn = (Math.atan2(w.b[1] - w.a[1], w.b[0] - w.a[0]) * 180) / Math.PI - 90;
    expect(turn).toBeGreaterThan(4);
    for (const id of ['m8', 'm11']) {
      expect(furn(p, id).rotation, id).toBeCloseTo(furn(p0, id).rotation + turn, 2);
      expect(onWall(p, 'w29', back(p, id)).off, id).toBeCloseTo(onWall(p0, 'w29', back(p0, id)).off, 3);
      expect(onWall(p, 'w29', back(p, id)).t, id).toBeCloseTo(onWall(p0, 'w29', back(p0, id)).t, 3);
    }
    expect(overlaps(p)).toEqual(overlaps(p0));
    expect(parityDiff(server.mod, haus2, [{ op: 'node.move', id: 'w29', p: [3.375, 10.15], to: [3.0, 10.15] }]).diff).toBeNull();
  });

  it('stößt das mitrutschende Bett an ein anderes Möbel, geht es nur bis dorthin (keine Überdeckung, nichts gelöscht)', () => {
    // Schrank nk1 an w32 vor dem Fußende; w29 wandert 1 m ins Zimmer, das Bett hätte 0,68 m Platz
    const add: PlanOp = { op: 'furniture.add', id: 'nk1', type: 'kleiderschrank', w: 1, d: 0.6, t: 3, offset: 0.05, rotation: 90, refWallId: 'w32' };
    const before = run([add]).p;
    const { res, p } = run([add, { op: 'wall.move', id: 'w29', delta: -1 }]);
    expect(res.skipped).toBe(0);
    expect(p.furniture.map((f) => f.id)).toEqual(before.furniture.map((f) => f.id));
    const foot = Math.max(...furnitureRect(p, furn(p, 'm8'))!.map((q) => q[0]));
    const front = Math.min(...furnitureRect(p, furn(p, 'nk1'))!.map((q) => q[0]));
    expect(foot).toBeLessThanOrEqual(front + 0.005);
    expect(foot).toBeGreaterThan(front - 0.01);
    expect(furn(p, 'nk1')).toEqual(furn(before, 'nk1'));
    expect(overlaps(p, ['m8', 'nk1'])).toEqual(overlaps(before, ['m8', 'nk1']));
  });
});

describe('Möbel an der Nachbarwand und frei stehende', () => {
  it('Schrank an der kürzer gewordenen Nachbarwand rückt längs seiner Wand nach, ohne in die verschobene Wand zu ragen', () => {
    // w32 (x = 6,75, Schlafzimmer | Wohnen) wandert 0,25 m ins Schlafzimmer; Schrank m9 steht an w26 bis an w32
    const { res, p } = run([{ op: 'wall.move', id: 'w32', delta: 0.25 }]);
    expect(res.skipped).toBe(0);
    const f0 = furn(p0, 'm9'), f = furn(p, 'm9');
    expect(f.refWallId).toBe('w26');
    expect(f.offset).toBeCloseTo(f0.offset, 4);
    expect(f.t).toBeCloseTo(f0.t - 0.25, 3);
    const right = Math.max(...furnitureRect(p, f)!.map((q) => q[0]));
    const face = wall(p, 'w32').a[0] - wall(p, 'w32').thickness / 2;
    expect(right).toBeLessThanOrEqual(face + 0.001);
    expect(overlaps(p)).toEqual(overlaps(p0));
  });

  it('frei stehende Möbel bleiben stehen (auch bezogen auf die verschobene Wand)', () => {
    // Couchtisch frei im Schlafzimmer, bezogen auf w29 (1,5 m vor der Wand)
    const add: PlanOp = { op: 'furniture.add', id: 'nt1', type: 'couchtisch', w: 0.8, d: 0.6, t: 1.4, offset: -1.5, rotation: 270, refWallId: 'w29' };
    const before = run([add]).p;
    for (const op of [{ op: 'wall.move', id: 'w29', delta: -0.5 }, { op: 'wall.move', id: 'w32', delta: 0.25 }, { op: 'wall.move', id: 'w26', delta: 0.25 }] as PlanOp[]) {
      const { p } = run([add, op]);
      const a = back(before, 'nt1'), b = back(p, 'nt1');
      expect(Math.hypot(b[0] - a[0], b[1] - a[1]), JSON.stringify(op)).toBeLessThan(1e-3);
      expect(furn(p, 'nt1').rotation).toBe(furn(before, 'nt1').rotation);
    }
  });

  it('ohne Wand-Operation keine Sammelzeile; Server rechnet dasselbe', () => {
    expect(run([{ op: 'furniture.move', id: 'm9', t: 2.2, offset: 0.05, rotation: 0, refWallId: 'w26' }]).res.adjusted).toBeUndefined();
    for (const ops of [
      [{ op: 'wall.move', id: 'w29', delta: -0.5 }, { op: 'wall.move', id: 'w32', delta: 0.25 }],
      [rehome('m37', 'w9'), { op: 'wall.move', id: 'w21', delta: 0.5 }, { op: 'wall.move', id: 'w21', delta: 0.25 }]
    ] as PlanOp[][]) expect(parityDiff(server.mod, haus2, ops).diff, JSON.stringify(ops)).toBeNull();
  });
});

describe('Türen und Möbel abstimmen (planFit.ts)', () => {
  /** Befunde an Türen und Stellflächen, die die Operation neu erzeugt (Prüfung des Editors) */
  const fresh = (res: PlanEditResult, ops: PlanOp[]) => checkPlanEdit(res, ops).filter((i) => /^MOEBEL-(TUER|TUERSCHWENK|STELLFLAECHE)$/.test(i.code)).map((i) => `${i.code}:${i.id}/${i.other ?? ''}`);
  const rearranged = (res: PlanEditResult, op: number) => res.adjusted?.find((a) => a.kind === 'furniture' && a.change === 'rearranged' && a.op === op)?.count ?? 0;

  it('Tür, die mit ihrer Wand ins Zimmer rückt: der Schrank im Aufschlag rückt längs seiner Wand, Rückseite bleibt an der Wand', () => {
    // w27 (Zimmer r8 | Diele) wandert 0,3 m ins Zimmer; die Tür d6 geht mit und schlüge vor den Schrank m11 an w29
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w27', delta: 0.3 }];
    const { res, p } = run(ops);
    const f0 = furn(p0, 'm11'), f = furn(p, 'm11');
    expect(f).toMatchObject({ refWallId: 'w29', offset: f0.offset, rotation: f0.rotation });
    expect(f.t).toBeGreaterThan(f0.t + 0.05);
    expect(fresh(res, ops)).toEqual([]);
    expect(rearranged(res, 0)).toBe(1);
    expect(overlaps(p)).toEqual(overlaps(p0));
    expect(parityDiff(server.mod, haus2, ops).diff).toBeNull();
  });

  it('nachgeführte Tür: die nächste Lage frei von Möbeln vor der nächsten gültigen', () => {
    // neustadt w28 (Bad | Wohnen) wandert ins Bad und endet in der Badtür d2: mit Pfeiler zur Wandfläche schlüge sie vor den
    // Waschtisch m3, der mit w28 ins Bad rückt – sie rückt bündig an die Wandfläche
    const neustadt = fixture('planModel-zeile-neustadt');
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w28', delta: 0.5 }];
    const res = applyPlanOps(neustadt, ops);
    expect(res.adjusted?.find((a) => a.id === 'd2')).toMatchObject({ kind: 'door', change: 'moved' });
    expect(checkPlanEdit(res, ops).filter((i) => i.other === 'd2')).toEqual([]);
    expect(parityDiff(server.mod, neustadt, ops).diff).toBeNull();
  });

  it('kann ein Möbel der Wand nicht folgen, steht es an einer anderen Wand seines Raums (Stellflächen frei), nicht in der Wand', () => {
    // w32 wandert 0,5 m ins Schlafzimmer: der 2 m breite Schrank m9 an w26 kann nicht nachrücken (Tür d5) und steht jetzt an w32
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w32', delta: 0.5 }];
    const { res, p } = run(ops);
    const f = furn(p, 'm9');
    expect(p.furniture.map((x) => x.id)).toEqual(p0.furniture.map((x) => x.id));
    expect(f.refWallId).toBe('w32');
    expect(f.roomId).toBe('r7');
    // Rückseite an der Fläche von w32 zum Schlafzimmer, Tiefe zeigt ins Zimmer
    expect(Math.abs(onWall(p, 'w32', back(p, 'm9')).off)).toBeCloseTo(wall(p, 'w32').thickness / 2, 3);
    expect(Math.max(...furnitureRect(p, f)!.map((q) => q[0]))).toBeLessThanOrEqual(wall(p, 'w32').a[0] - wall(p, 'w32').thickness / 2 + 0.001);
    expect(fresh(res, ops)).toEqual([]);
    expect(rearranged(res, 0)).toBe(1);
    expect(moved(res, 0)).toBe(0);
    expect(parityDiff(server.mod, haus2, ops).diff).toBeNull();
  });

  it('Küchenzeile, die an der verschobenen Nachbarwand nicht nachrücken kann: Rückseite an einer anderen Wand der Küche', () => {
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w18', delta: 0.3 }];
    const { res, p } = run(ops);
    const f = furn(p, 'm6');
    expect(f.refWallId).not.toBe(furn(p0, 'm6').refWallId);
    expect(f.roomId).toBe(furn(p0, 'm6').roomId);
    expect(fresh(res, ops)).toEqual([]);
    expect(rearranged(res, 0)).toBe(1);
    expect(parityDiff(server.mod, haus2, ops).diff).toBeNull();
  });

  it('mitgewanderte Tür: schlägt sie erst durch die verschobene Wand vor ein Möbel, rückt sie längs der Wand zur nächsten freien Lage', () => {
    // w35 wandert 0,5 m: die Tür d9 auf w35 geht mit und schlüge über die Bewegungsfläche von m23 (MOEBEL-TUERSCHWENK); Rücken des
    // Möbels hilft nicht – sie rückt 5 cm längs w35, Breite, Anschlag, Aufschlag und Räume bleiben
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w35', delta: 0.5 }];
    const { res, p } = run(ops);
    const d0 = p0.doors.find((d) => d.id === 'd9')!, d = p.doors.find((x) => x.id === 'd9')!;
    expect(res.adjusted?.find((a) => a.id === 'd9')).toMatchObject({ op: 0, kind: 'door', change: 'moved', delta: 0.05 });
    expect(d).toMatchObject({ wallId: 'w35', width: d0.width, hinge: d0.hinge, swing: d0.swing, swingInto: d0.swingInto });
    expect([...d.rooms].sort()).toEqual([...d0.rooms].sort());
    expect(checkPlanEdit(res, ops).filter((i) => i.other === 'd9' || i.id === 'd9')).toEqual([]);
    expect(parityDiff(server.mod, haus2, ops).diff).toBeNull();
  });

  it('mitgewanderte Tür mit Befund schon vor der Operation: sie bleibt (nur, was die Wand ausgelöst hat)', () => {
    // d2 auf w23 schlug schon vorher über die Bewegungsfläche von m1; nach dem Verschieben von w23 steht m3 im Aufschlag – d2 bleibt
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w23', delta: -0.75 }];
    const { res, p } = run(ops);
    expect(res.adjusted?.find((a) => a.id === 'd2')).toBeUndefined();
    expect(p.doors.find((d) => d.id === 'd2')!.t).toBeCloseTo(p0.doors.find((d) => d.id === 'd2')!.t, 6);
  });

  it('kein Platz neben dem Schrank: die Tür schlägt in die Diele auf, der Schrank bleibt stehen', () => {
    // w29 wandert 0,5 m ins Schlafzimmer: die Tür d5 hat neben dem Schrank m9 keinen Platz, der Schrank steht schon an w32 an. Eine
    // eigene Durchgangszone vor der Tür gibt es nicht mehr (nur Befunde der Prüfung): sie schlägt jetzt in die Diele auf
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w29', delta: -0.5 }];
    const { res, p } = run(ops);
    expect(p.furniture.map((x) => x.id)).toEqual(p0.furniture.map((x) => x.id));
    // (w26 beginnt jetzt an der verschobenen w29: gleiche Lage, anderes t)
    expect(back(p, 'm9')[0]).toBeCloseTo(back(p0, 'm9')[0], 4);
    expect(back(p, 'm9')[1]).toBeCloseTo(back(p0, 'm9')[1], 4);
    expect(res.adjusted?.find((a) => a.id === 'd5' && a.change === 'reversed')).toMatchObject({ roomId: 'r3' });
    expect(fresh(res, ops)).toEqual([]);
    expect(rearranged(res, 0)).toBe(0);
    expect(parityDiff(server.mod, haus2, ops).diff).toBeNull();
  });

  it('bleibt nichts frei, bleibt das Möbel stehen (Befund), gelöscht wird nichts – die Eingangstür schlägt nie um', () => {
    // w45 wandert 0,5 m: die nachgeführte Wohnungseingangstür d12 steht vor m44; Anschlag wechseln hilft nicht, umdrehen darf sie nicht
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w45', delta: -0.5 }];
    const { res, p } = run(ops);
    const d0 = p0.doors.find((d) => d.id === 'd12')!, d = p.doors.find((x) => x.id === 'd12')!;
    expect(d.kind).toBe('wohnungseingang');
    expect(d.swingInto).toBe(d0.swingInto);
    expect(p.furniture.map((x) => x.id)).toEqual(p0.furniture.map((x) => x.id));
    expect(fresh(res, ops)).toEqual(['MOEBEL-TUER:m44/d12']);
  });
});

describe('Anschlag und Aufschlag wechseln (planAdjust.ts turnDoors)', () => {
  const neustadt = fixture('planModel-zeile-neustadt');
  const fuge = fixture('planModel-g3-block3-gebaeudefuge');
  const turned = (res: PlanEditResult, id: string) => (res.adjusted ?? []).filter((a) => a.id === id && (a.change === 'flipped' || a.change === 'reversed')).map((a) => a.change);
  const atDoor = (res: PlanEditResult, ops: PlanOp[], id: string) => checkPlanEdit(res, ops).filter((i) => i.other === id || i.id === id).map((i) => `${i.code}:${i.id}/${i.other ?? ''}`);

  it('Anschlag wechseln löst den Konflikt: Lage, Aufschlag und Breite bleiben', () => {
    // Gebäudefuge w21 wandert 0,3 m: die Zimmertür d6 schlüge über das Möbel m9 (MOEBEL-TUER); längs der Wand ist nichts frei –
    // mit dem Band auf der anderen Seite ist sie frei
    const ops: PlanOp[] = [{ op: 'wall.move', id: 'w21', delta: 0.3 }];
    const f0 = applyPlanOps(fuge, []).parts![0]!;
    const res = applyPlanOps(fuge, ops);
    const d0 = f0.doors.find((d) => d.id === 'd6')!, d = res.parts![0]!.doors.find((x) => x.id === 'd6')!;
    expect(turned(res, 'd6')).toEqual(['flipped']);
    expect(d).toMatchObject({ wallId: d0.wallId, width: d0.width, swingInto: d0.swingInto, hinge: d0.hinge === 'a' ? 'b' : 'a' });
    expect(atDoor(res, ops, 'd6')).toEqual([]);
    expect(parityDiff(server.mod, fuge, ops).diff).toBeNull();
  });

  it('Richtungswechsel: die Badtür schlägt nach außen in die Diele auf, wenn der Aufschlag im Bad über der Bewegungsfläche läge', () => {
    // Neustadt w45 wandert 0,75 m: d16 (Diele | Bad, Aufschlag ins Bad) schlüge über die Bewegungsfläche von m45; Anschlag wechseln
    // hilft nicht – sie schlägt jetzt in die Diele auf (wie der Generator normDoors), an derselben Stelle
    const n0 = applyPlanOps(neustadt, []).parts![0]!;
    for (const delta of [0.75, -0.75]) {
      const ops: PlanOp[] = [{ op: 'wall.move', id: 'w45', delta }];
      const res = applyPlanOps(neustadt, ops);
      const p = res.parts![0]!;
      const d0 = n0.doors.find((d) => d.id === 'd16')!, d = p.doors.find((x) => x.id === 'd16')!;
      expect(p.rooms.find((r) => r.id === d0.swingInto)!.type).toBe('BAD');
      expect(turned(res, 'd16')).toEqual(['reversed']);
      expect(res.adjusted?.find((a) => a.id === 'd16' && a.change === 'reversed')).toMatchObject({ op: 0, kind: 'door', roomId: d.swingInto });
      expect(p.rooms.find((r) => r.id === d.swingInto)!.type).toBe('DIELE');
      expect(d).toMatchObject({ t: d0.t, hinge: d0.hinge, width: d0.width, swing: d0.swing });
      expect(atDoor(res, ops, 'd16')).toEqual([]);
      expect(parityDiff(server.mod, neustadt, ops).diff).toBeNull();
    }
  });

  it('hat der Nutzer Anschlag bzw. Aufschlag gesetzt, bleibt die Tür so', () => {
    const ops: PlanOp[] = [{ op: 'door.flip', id: 'd16', hinge: 'a' }, { op: 'wall.move', id: 'w45', delta: 0.75 }];
    const res = applyPlanOps(neustadt, ops);
    expect(turned(res, 'd16')).toEqual([]);
    expect(res.parts![0]!.doors.find((d) => d.id === 'd16')).toMatchObject({ hinge: 'a', swingInto: applyPlanOps(neustadt, []).parts![0]!.doors.find((d) => d.id === 'd16')!.swingInto });
  });

  it('Möbelbewegungen des Nutzers stellen keine Tür um', () => {
    // m45 von Hand vor die Badtür d16: Befund, aber kein Wechsel
    const f = furn(applyPlanOps(neustadt, []).parts![0]!, 'm45');
    const res = applyPlanOps(neustadt, [{ op: 'furniture.move', id: 'm45', t: f.t + 0.2, offset: f.offset, rotation: f.rotation, refWallId: f.refWallId }]);
    expect(res.adjusted ?? []).toEqual([]);
  });

  it('Wohnungseingang, Treppenhaus und Freisitz schlagen nie um; Bad/WC nie neu hinein; Server rechnet dasselbe', () => {
    // alle Wände der beiden Zeilenpläne um ±0,5 m (im zulässigen Bereich): jeder Richtungswechsel trifft eine Innentür und führt aus
    // einem Raum hinaus, nie in Bad oder WC
    let reversed = 0;
    const sample: { v: typeof haus2; ops: PlanOp[] }[] = [];
    for (const v of [haus2, neustadt]) {
      const base = applyPlanOps(v, []).parts![0]!;
      const type = (id: string | null) => base.rooms.find((r) => r.id === id)?.type;
      const seen = new Set<string>();
      for (const w of base.walls) {
        const c = wallChain(base, w.id);
        if (!c || seen.has(c.ids.join())) continue;
        seen.add(c.ids.join());
        const [lo, hi] = wallMoveRange(base, c);
        for (const delta of [-0.5, 0.5]) {
          if (delta < lo || delta > hi) continue;
          const ops: PlanOp[] = [{ op: 'wall.move', id: w.id, delta }];
          const res = applyPlanOps(v, ops);
          if (res.skipped) continue;
          const p = res.parts![0]!;
          for (const d of p.doors) {
            const d0 = base.doors.find((x) => x.id === d.id);
            if (!d0 || d0.swingInto === d.swingInto) continue;
            reversed++;
            if (sample.length < 3) sample.push({ v, ops });
            expect(d.kind, `${w.id} ${delta} ${d.id}`).toBe('innen');
            expect(['BAD', 'WC']).not.toContain(type(d.swingInto));
            expect(res.adjusted?.some((a) => a.id === d.id && a.change === 'reversed')).toBe(true);
          }
        }
      }
    }
    expect(reversed).toBeGreaterThan(0);
    for (const { v, ops } of sample) expect(parityDiff(server.mod, v, ops).diff, JSON.stringify(ops)).toBeNull();
  });
});
