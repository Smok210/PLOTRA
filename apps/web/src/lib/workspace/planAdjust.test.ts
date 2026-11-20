// Türen und Fenster folgen Wand-Operationen (Nutzerwunsch 19.11., @plotra/planedit planAdjust.ts): Türen rücken auf ihrer Wand, Fenster
// werden nach der Generatorregel verschoben bzw. verkleinert, geteilte Aufenthaltsräume bekommen Fenster. Am Neustadt-Plan.

import { describe, expect, it } from 'vitest';
import { applyPlanOps, checkPlanEdit, compactOps, type PlanEditResult, type PlanOp } from './planEdit';
import { drawClick, drawSegments, drawStart, type DrawState } from './planDraw';
import { drawOps } from './planDrawBind';
import { OPENING_PIER_M, WINDOW_AXIS_M, WINDOW_FINE_M, WINDOW_WIDTHS, openingPiers, placeNewWindow, roomDaylight, wallJoints, windowGridOrigin, windowPartner } from './planOpening';
import type { FpModel } from './floorPlanDto';
import { fixture } from './__fixtures__/fixture';
import { loadServer, parityDiff } from './__fixtures__/serverParity';
import { graphFailure } from '../planGraph/reasons';
import { wallChain, wallMoveRange } from './planWall';
import { doorMinWidth, reverseInto } from '@plotra/planedit/planAdjust';

const neustadt = fixture('planModel-zeile-neustadt');
const p0 = applyPlanOps(neustadt, []).parts![0]!;
const server = await loadServer();
const run = (ops: PlanOp[]): { res: PlanEditResult; p: FpModel; codes: string[] } => {
  const res = applyPlanOps(neustadt, ops);
  return { res, p: res.parts![0]!, codes: checkPlanEdit(res, ops).filter((i) => !i.code.startsWith('MOEBEL-')).map((i) => `${i.code}:${i.id}`) };
};
const door = (p: FpModel, id: string) => p.doors.find((d) => d.id === id)!;
/** Anpassungen der Türen und Fenster (ohne die Sammelzeile der mitgeführten Möbel, planCarry.test) */
const openings = (res: PlanEditResult) => (res.adjusted ?? []).filter((a) => a.kind !== 'furniture');
const win = (p: FpModel, id: string) => p.windows.find((f) => f.id === id)!;
const len = (p: FpModel, id: string) => { const w = p.walls.find((x) => x.id === id)!; return Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]); };
/** Mitte auf dem Raster der Wand (Fenster des Generators: Rest 0,45 m auf w1) */
const onGrid = (t: number, origin: number, step: number) => Math.abs(((t - origin) / step) - Math.round((t - origin) / step)) < 1e-6;
const clicks = (s: DrawState, pts: [number, number][]) => pts.reduce((acc, q) => drawClick(acc.state, q), { state: s, finish: null } as ReturnType<typeof drawClick>);

describe('Türen ziehen mit', () => {
  it('Wand verschoben, Nachbarwand kürzer: die Tür nahe ihrer Ecke rückt auf der Wand nach, Räume und Anschlag bleiben, kein Befund', () => {
    // w38 verschoben: w39 (Diele | Bad, 1,5 m) wird 0,34 m kürzer, die Badtür d10 ragte über ihr Ende
    const before = door(p0, 'd10');
    const { res, p, codes } = run([{ op: 'wall.move', id: 'w38', delta: 0.337 }]);
    const d = door(p, 'd10');
    expect(d.t - d.width / 2).toBeGreaterThanOrEqual(0.115 - 1e-6);
    expect(d.t + d.width / 2).toBeLessThanOrEqual(len(p, 'w39') - 0.115 + 1e-6);
    expect(d).toMatchObject({ width: before.width, hinge: before.hinge, swingInto: before.swingInto, rooms: before.rooms });
    expect(openings(res)).toEqual([{ op: 0, kind: 'door', id: 'd10', change: 'moved', delta: expect.closeTo(0.295, 3) }]);
    expect(codes.filter((c) => c.startsWith('TUER-'))).toEqual([]);
  });

  it('T-Ende der verschobenen Wand läuft in die Tür einer durchgehenden Wand: die Tür rückt daneben, verbindet dieselben Räume', () => {
    // w28 (Bad | Wohnen) wandert ins Bad und endet auf der Dielenwand w30 – genau in der Badtür d2
    const before = door(p0, 'd2');
    const { res, p, codes } = run([{ op: 'wall.move', id: 'w28', delta: 0.5 }]);
    const d = door(p, 'd2');
    expect(res.adjusted?.find((a) => a.id === 'd2')).toMatchObject({ kind: 'door', change: 'moved' });
    expect(d).toMatchObject({ rooms: before.rooms, swingInto: before.swingInto, hinge: before.hinge, width: before.width });
    // nicht mehr im Wandkörper von w28. Mit Pfeiler (0,115 m) zur Wandfläche schlüge sie vor den Waschtisch m3, der mit w28 ins Bad
    // gerückt ist; frei von Möbeln ist die Lage bündig an der Wandfläche (Pfeiler der Prüfung, planFit.ts doorFit)
    const w28 = p.walls.find((x) => x.id === 'w28')!, w30 = p.walls.find((x) => x.id === 'w30')!;
    const tEnd = [w28.a, w28.b].map((q) => q[1] - w30.a[1]).find((t) => t > -0.01 && t < len(p, 'w30') + 0.01)!;
    expect(Math.abs(d.t - tEnd)).toBeGreaterThanOrEqual(d.width / 2 + 0.05 - 1e-6);
    expect(Math.abs(d.t - tEnd)).toBeLessThan(d.width / 2 + 0.05 + 0.115 - 1e-6);
    expect(codes.filter((c) => c.startsWith('TUER-'))).toEqual([]);
    expect(checkPlanEdit(res, [{ op: 'wall.move', id: 'w28', delta: 0.5 }]).filter((i) => i.other === 'd2')).toEqual([]);
  });

  it('Wohnungstür: die Wand lässt sich nur so weit verschieben, wie die Tür in der Diele ausweichen kann', () => {
    // w31 (Diele | Abstellraum) stößt an w15 neben der Wohnungstür d1; zwischen w30 und w31 bleiben 1,40 m für die 1,01 m breite Tür
    const before = door(p0, 'd1');
    const joints = wallJoints(p0, 'w15');
    const w30 = joints.find((j) => j.wall.id === 'w30')!, w31 = joints.find((j) => j.wall.id === 'w31')!;
    const hi = wallMoveRange(p0, wallChain(p0, 'w31')!)[1];
    // Bereichsende ≤ Platz der Tür in der Diele (Fläche w31 − Pfeiler − Türbreite − Fläche w30), > 0
    expect(hi).toBeGreaterThan(0.2);
    expect(hi).toBeLessThanOrEqual(w31.lo - OPENING_PIER_M - before.width - w30.hi + 1e-9);
    // bis ans Bereichsende: Tür rückt in der Diele, bleibt Wohnungstür derselben Räume, kein Befund
    const { res, p, codes } = run([{ op: 'wall.move', id: 'w31', delta: hi }]);
    expect(res.skipped).toBe(0);
    const d = door(p, 'd1');
    expect(d).toMatchObject({ rooms: before.rooms, swingInto: before.swingInto, width: before.width });
    expect(d.t - d.width / 2).toBeGreaterThanOrEqual(w30.hi - 1e-6);
    expect(d.t + d.width / 2).toBeLessThanOrEqual(w31.lo - hi + 1e-6);
    expect(codes.filter((c) => c.startsWith('TUER-'))).toEqual([]);
    // darüber hinaus (0,8 m: in der Diele blieben 0,37 m): abgelehnt, die Tür bleibt
    const over = run([{ op: 'wall.move', id: 'w31', delta: 0.8 }]);
    expect(over.res.skipped).toBe(1);
    expect(graphFailure()?.code).toBe('range');
    expect(door(over.p, 'd1')).toEqual(before);
  });

  it('Wohnungstür: zieht ein Knoten die Wand in die Tür und kann sie nicht ausweichen, wird die Operation abgelehnt', () => {
    const before = door(p0, 'd1');
    const end = p0.walls.find((w) => w.id === 'w31')!.b;
    for (const dx of [0.5, 0.8]) {
      const { res, p } = run([{ op: 'node.move', id: 'w31', p: end, to: [end[0] - dx, end[1]] }]);
      expect(res.skipped, `${dx}`).toBe(1);
      expect(graphFailure()?.code).toBe('access');
      expect(door(p, 'd1')).toEqual(before);
    }
    // ein Stück weit weicht sie aus
    const { res, p } = run([{ op: 'node.move', id: 'w31', p: end, to: [end[0] - 0.2, end[1]] }]);
    expect(res.skipped).toBe(0);
    expect(door(p, 'd1').rooms).toEqual(before.rooms);
  });

  it('kein Platz auf der Wand: die Tür bleibt, der Befund wie bisher', () => {
    const { res, codes } = run([{ op: 'wall.move', id: 'w38', delta: 0.675 }]);
    expect(openings(res)).toEqual([]);
    expect(codes).toContain('TUER-AUSSERHALB:d10');
  });
});

describe('Türbreite: nie schmaler als bewusst gewählt (barrierefrei R)', () => {
  it('Mindestbreite: lichte 0,80 m (innen) bzw. 0,90 m (Eingang), aber nicht unter die bisherige lichte Breite bis 0,90 m', () => {
    const d = door(p0, 'd6');
    expect(d).toMatchObject({ kind: 'innen', width: 0.885, clearWidth: 0.81 });
    expect(doorMinWidth(d)).toBe(0.885);
    expect(doorMinWidth({ ...d, width: 1.01, clearWidth: 0.935 })).toBe(1.01);
    expect(doorMinWidth({ ...d, width: 1.135, clearWidth: 1.06 })).toBe(1.01);
    expect(doorMinWidth({ ...d, kind: 'wohnungseingang', width: 1.135, clearWidth: 1.06 })).toBe(1.01);
  });

  it('eine 1,135 m breite Innentür wird beim Nachführen höchstens 1,01 m schmal (lichte 0,935 ≥ 0,90 m)', () => {
    const ops: PlanOp[] = [{ op: 'door.set', id: 'd6', width: 1.135 }, { op: 'wall.move', id: 'w32', delta: 0.3 }];
    const { res, p } = run(ops);
    expect(res.adjusted?.find((a) => a.id === 'd6')).toMatchObject({ kind: 'door', change: 'resized', from: 1.135, to: 1.01 });
    expect(door(p, 'd6').clearWidth).toBeGreaterThanOrEqual(0.9);
  });

  it('eine 1,01 m breite Innentür schrumpft nicht auf 0,885 m: passt sie nicht mehr, bleibt sie mit Befund', () => {
    const ops: PlanOp[] = [{ op: 'door.set', id: 'd10', width: 1.01 }, { op: 'wall.move', id: 'w38', delta: 0.3 }];
    const { res, p, codes } = run(ops);
    expect(door(p, 'd10').width).toBe(1.01);
    expect(res.adjusted?.find((a) => a.id === 'd10' && a.change === 'resized')).toBeUndefined();
    expect(codes).toContain('TUER-AUSSERHALB:d10');
  });
});

describe('Fenster passen sich an', () => {
  it('neue Wand bis zur Fassade mitten in die Balkontür: Fenstertür bleibt am Freisitz (schmaler, auf dem Raster), das neue Zimmer bekommt Fenster', () => {
    const op: PlanOp = { op: 'wall.add', id: 'nw1', roomId: 'r4', p: [3, 3], angle: 90, door: true, type: 'SCHLAFEN', label: 'Schlafen' };
    const { res, p, codes } = run([op]);
    expect(codes).toEqual([]);
    const f2 = win(p, 'f2');
    expect(f2).toMatchObject({ frenchDoor: true, roomId: 'r4' });
    expect(WINDOW_WIDTHS).toContain(f2.width);
    expect(onGrid(f2.t, 0.45, WINDOW_FINE_M)).toBe(true);
    // die Freisitztür wandert mit
    expect(windowPartner(p, f2)).toMatchObject({ t: f2.t, width: f2.width, rooms: ['r4', null] });
    // beide Räume mindestens 1/8, neue Fenster nach der Regel (Okta-Breite, Achsraster, Brüstung der Wand)
    for (const r of ['r4', 'nw1.r']) expect(roomDaylight(p, r).ratio).toBeGreaterThanOrEqual(0.125);
    const added = res.adjusted!.filter((a) => a.change === 'added');
    expect(added.length).toBeGreaterThan(0);
    for (const a of added) {
      const f = win(p, a.id);
      expect(f).toMatchObject({ roomId: 'nw1.r', sill: 0.9, frenchDoor: false });
      expect(WINDOW_WIDTHS).toContain(f.width);
    }
    // Kennungen deterministisch. Ein Fenster genügt: mit 1,26 m fehlten zum Zielwert 0,20 nur 0,02 m² (unter 10 % der Zielfläche) –
    // statt eines zweiten wird es eine Okta-Stufe breiter (1,51 m), soweit auf dem Raster Platz ist
    expect(added.map((a) => a.id)).toEqual(['nw1.r~f']);
    expect(win(p, 'nw1.r~f').width).toBe(1.51);
    expect(onGrid(win(p, 'nw1.r~f').t, windowGridOrigin(p0, 'w12', WINDOW_AXIS_M), WINDOW_AXIS_M)).toBe(true);
  });

  it('neue Wand mitten in ein Fenster, das im eigenen Abschnitt nicht mehr passt: es entfällt, Befund nur für die echte Lücke', () => {
    // Wohnraum r8 an x = 7,5 teilen: f6 (1,01 m) läge in der Wand; links bleibt 1,08 m Fassade – kein Okta-Fenster passt
    const { res, codes } = run([{ op: 'wall.add', id: 'nw8', roomId: 'r8', p: [7.5, 3], angle: 90, door: true }]);
    expect(res.adjusted?.map((a) => `${a.id}:${a.change}`)).toEqual(['f6:removed']);
    expect(codes.filter((c) => c.startsWith('FENSTER-'))).toEqual([]);
  });

  it('Wand verschoben, das Fenster verliert seinen Pfeiler: es rückt auf dem Raster in seinen Raum', () => {
    const { res, p, codes } = run([{ op: 'wall.move', id: 'w28', delta: 0.838 }]);
    const a = res.adjusted!.find((x) => x.id === 'f1')!;
    expect(a.change).toBe('moved');
    const f1 = win(p, 'f1');
    expect(f1.width).toBe(win(p0, 'f1').width);
    expect(f1.roomId).toBe('r1');
    expect(codes.filter((c) => c.startsWith('FENSTER-'))).toEqual([]);
  });

  it('Rechteck an der Fassade über die Balkontür: Fenstertür im Freisitz verkleinert, Wohnraum ergänzt, keine Fensterbefunde', () => {
    const r = clicks(drawStart('rect'), [[1.5, 0.175], [3.5, 0.175], [3.5, 3]]);
    const ops = drawOps(p0, drawSegments(r.state, 'closed'), 0.1, (k) => `nr${k}`, true).map((o) => ({ ...o, group: 'g1' }));
    const { res, p, codes } = run(ops);
    expect(res.skipped).toBe(0);
    expect(codes.filter((c) => c.startsWith('FENSTER-') || c.startsWith('RAUM-BEL') || c.startsWith('RAUM-FENSTER'))).toEqual([]);
    const f2 = win(p, 'f2');
    const b1 = p.balconies.find((b) => b.id === 'b1')!;
    expect(f2.frenchDoor).toBe(true);
    expect(f2.t - f2.width / 2).toBeGreaterThanOrEqual(b1.t - b1.width / 2 - 1e-6);
    expect(f2.t + f2.width / 2).toBeLessThanOrEqual(b1.t + b1.width / 2 + 1e-6);
    expect(res.adjusted?.find((a) => a.id === 'f2')?.change).toBe('resized');
    expect(roomDaylight(p, 'r4').ratio).toBeGreaterThanOrEqual(0.125);
  });

  it('Rechteck als Gruppe: Fenster und Fenstertür unabhängig vom Zug (Startecke, Richtung) – nachgeführt erst nach der letzten Wand', () => {
    const A: [number, number] = [1.5, 0.175], B: [number, number] = [3.5, 0.175], C: [number, number] = [3.5, 3], D: [number, number] = [1.5, 3];
    const orders: [number, number][][] = [[A, B, C], [B, A, D], [C, D, A], [D, C, B], [A, D, C], [B, C, D], [D, A, B], [C, B, A]];
    const sig = (p: FpModel) => p.windows.map((f) => `${f.id}:${f.wallId}@${f.t}/${f.width}/${p.rooms.find((r) => r.id === f.roomId)?.type}`).sort().join(' ');
    const grouped = (pts: [number, number][], group?: string): PlanOp[] =>
      drawOps(p0, drawSegments(clicks(drawStart('rect'), pts).state, 'closed'), 0.1, (k) => `nr${k}`, true).map((o) => (group ? { ...o, group } : o));
    const sigs = orders.map((pts) => { const res = applyPlanOps(neustadt, grouped(pts, 'g1:rect')); expect(res.skipped).toBe(0); return sig(res.parts![0]!); });
    expect(new Set(sigs).size).toBe(1);
    // ohne Gruppe (ältere Bearbeitungen) wie bisher je Operation: dort hängt die Breite der Fenstertür noch vom Zug ab
    expect(new Set(orders.map((pts) => win(applyPlanOps(neustadt, grouped(pts)).parts![0]!, 'f2').width)).size).toBeGreaterThan(1);
    // Server und zusammengefasste Operationen rechnen dasselbe
    const ops = grouped(orders[0]!, 'g1:rect');
    expect(sig(applyPlanOps(neustadt, compactOps(ops)).parts![0]!)).toBe(sigs[0]);
    expect(parityDiff(server.mod, neustadt, ops).diff).toBeNull();
  });

  it('Rasterursprung aus den Fenstern der Wand: alle angepassten Mitten auf w1 liegen auf dem 125er-Raster der Generatorachsen', () => {
    const { res, p } = run([{ op: 'wall.add', id: 'nw1', roomId: 'r4', p: [3, 3], angle: 90 }, { op: 'wall.move', id: 'w21', delta: 0.8 }]);
    for (const a of res.adjusted ?? []) {
      const f = p.windows.find((x) => x.id === a.id);
      if (f?.wallId === 'w1') expect(onGrid(f.t, 0.45, WINDOW_FINE_M), `${a.id} ${f.t}`).toBe(true);
    }
    expect(onGrid(win(p0, 'f2').t, 0.45, WINDOW_AXIS_M)).toBe(true);
  });
});

describe('Fenster hinzufügen (Editor) nach derselben Regel', () => {
  it('placeNewWindow: Okta-Breite, Mitte auf dem Raster der Wand, Pfeiler wie der Generator; ohne Platz der bisherige Rückfall', () => {
    // Wohnraum r4: neben f4 auf w12
    const pl = placeNewWindow(p0, neustadt.units, 'r4', [0.5, 3])!;
    expect(pl.wallId).toBe('w12');
    expect(WINDOW_WIDTHS).toContain(pl.width);
    expect(onGrid(pl.t, windowGridOrigin(p0, 'w12', WINDOW_FINE_M), WINDOW_FINE_M)).toBe(true);
    const piers = openingPiers(p0, 'w12', pl.t, pl.width, new Set())!;
    expect(Math.min(piers.left, piers.right)).toBeGreaterThanOrEqual(0.36 - 0.05 - 1e-6); // zur Achse ≥ 0,36 m (Innenwand 0,1 m)
    // Bad r1: neben f1 ist für ein Okta-Fenster kein Platz – bisheriger Rückfall (Raster 0,25 m, Pfeiler 0,115 m)
    expect(placeNewWindow(p0, neustadt.units, 'r1')!.width).toBeLessThan(WINDOW_WIDTHS[0]);
  });
});

describe('Gleichlauf und Rückmeldung', () => {
  it('Server-Nachrechnung ergibt dasselbe wie der Editor', () => {
    const r = clicks(drawStart('rect'), [[1.5, 0.175], [3.5, 0.175], [3.5, 3]]);
    const rect = drawOps(p0, drawSegments(r.state, 'closed'), 0.1, (k) => `nr${k}`, true).map((o) => ({ ...o, group: 'g1' }));
    for (const ops of [
      [{ op: 'wall.move', id: 'w38', delta: 0.337 }, { op: 'wall.move', id: 'w31', delta: 0.8 }],
      [{ op: 'wall.add', id: 'nw1', roomId: 'r4', p: [3, 3], angle: 90, door: true }],
      [{ op: 'node.move', id: 'w7', p: [21.25, 10.325], to: [19.0, 10.325] }],
      rect
    ] as PlanOp[][]) expect(parityDiff(server.mod, neustadt, ops).diff, JSON.stringify(ops)).toBeNull();
  });

  it('Anpassungen tragen die Nummer ihrer Operation; ohne Wand-Operation keine', () => {
    const { res } = run([{ op: 'door.flip', id: 'd2', hinge: 'b' }, { op: 'wall.move', id: 'w38', delta: 0.337 }]);
    expect(openings(res).map((a) => a.op)).toEqual([1]);
    expect(run([{ op: 'door.flip', id: 'd2', hinge: 'b' }]).res.adjusted).toBeUndefined();
  });
});

describe('Aufschlagrichtung nach der Generatorregel (reverseInto)', () => {
  const door = (id: string) => structuredClone(p0.doors.find((d) => d.id === id)!);
  const type = (id: string | null) => p0.rooms.find((r) => r.id === id)?.type;
  it('Innentür: in den anderen Raum; Badtür nur aus dem Bad hinaus, nie hinein', () => {
    const d = door('d16');
    expect(type(d.swingInto)).toBe('BAD');
    expect(type(reverseInto(p0, d))).toBe('DIELE');
    // schlägt sie schon nach außen (barrierefrei bzw. Generator normDoors), bleibt die Richtung
    d.swingInto = d.rooms.find((r) => r !== d.swingInto)!;
    expect(reverseInto(p0, d)).toBeNull();
    const a = door('d3');
    expect(type(a.swingInto)).toBe('ABSTELL');
    expect(type(reverseInto(p0, a))).toBe('DIELE');
  });
  it('Wohnungseingang, Freisitz und Schiebetür: nie', () => {
    expect(door('d1').kind).toBe('wohnungseingang');
    expect(reverseInto(p0, door('d1'))).toBeNull();
    expect(door('d4').kind).toBe('freisitz');
    expect(reverseInto(p0, door('d4'))).toBeNull();
    expect(reverseInto(p0, { ...door('d3'), swing: 'sliding' })).toBeNull();
    expect(reverseInto(p0, { ...door('d3'), kind: 'treppenhaus' })).toBeNull();
  });
});
