import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, checkPlanEdit, clampDoorT, compactOps, dtoRoomOf, furnitureBack, furnitureRect, placeFurniture, rotateFurniture, toModel, MIN_PIER_M, type PlanOp } from './planEdit';
import { drawFromModel } from './planModelDraw';
import { transferOps } from './planEditor.svelte';
import { fpModelToBuilding, type FpDraw, type FpModel, type FpVariant } from './floorPlanDto';

const FRAME = { o: { x: 0, y: 0 }, ox: { x: 100, y: 0 }, oy: { x: 0, y: 100 } };
const rect = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
/** Raum 5 × 4 m (r1) über der Wand w1 (y = 0), links die Wand w2 (x = 0), daneben Raum r2 unter w1 */
function part(): FpModel {
  return {
    frame: FRAME,
    walls: [
      { id: 'w1', a: [0, 0], b: [5, 0], thickness: 0.2, kind: 'innen', tragend: false, roomLeft: 'r1', roomRight: 'r2' },
      { id: 'w2', a: [0, 0], b: [0, 4], thickness: 0.2, kind: 'innen', tragend: false, roomRight: 'r1' },
    ],
    doors: [{ id: 'd1', wallId: 'w1', t: 1, width: 1.01, height: 2.135, clearWidth: 0.935, clearHeight: 2.06, hinge: 'a', swing: 'in', swingInto: 'r1', kind: 'innen', rooms: ['r1', 'r2'] }],
    windows: [{ id: 'f1', wallId: 'w1', t: 4, width: 1.01, height: 1.5, sill: 0.9, roomId: 'r1', frenchDoor: false }],
    furniture: [
      { id: 'm1', type: 'bett-doppel', roomId: 'r1', refWallId: 'w2', t: 2.5, offset: -0.1, rotation: 270, w: 2, d: 1.6 },
      { id: 'm2', type: 'kleiderschrank', roomId: 'r1', refWallId: 'w1', t: 3, offset: 0.1, rotation: 0, w: 1.2, d: 0.6 },
      { id: 'm3', type: 'stuhl', roomId: 'r1', refWallId: 'w1', t: 3, offset: 0.9, rotation: 0, w: 0.4, d: 0.4, group: 'm2' },
    ],
    balconies: [],
    rooms: [
      { id: 'r1', type: 'SCHLAFEN', unitId: 'u0', wallIds: ['w1', 'w2'], at: [2.5, 2], areaM2: 20 },
      { id: 'r2', type: 'DIELE', unitId: 'u0', wallIds: ['w1'], at: [2.5, -1], areaM2: 6 },
    ],
  };
}
function variant(): FpVariant {
  return {
    key: 'k', rank: 0, aborted: false, outline: rect(0, -2, 5, 4), walls: [], doors: [], windows: [], cores: [], shafts: [], circulation: [],
    units: [{ index: 0, unitType: '2Zi', woflvM2: 26, persons: 2, polygon: rect(0, -2, 5, 4), freisitze: [], rooms: [{ type: 'SCHLAFEN', label: 'Schlafen', areaM2: 20, polygon: rect(0.1, 0.1, 5, 4) }, { type: 'DIELE', label: 'Diele', areaM2: 6, polygon: rect(0.1, -2, 5, -0.1) }] }],
    drawing: [{ s: 'core', k: 'line', p: [{ x: 0, y: 0 }, { x: 1, y: 0 }] }],
    metrics: { bgfM2: 0, wohnflaecheM2: 0, effizienz: 0, wohnungen: 1, mix: {} }, grade: 'A', findings: [], conform: true, model: [part()],
  };
}

describe('applyPlanOps', () => {
  it('ohne Operationen: Modell unverändert, Ausgangsfassung bleibt dasselbe Objekt in units', () => {
    const base = variant();
    const r = applyPlanOps(base, []);
    expect(r.parts).toEqual([part()]);
    expect(r.variant.units).toBe(base.units);
    expect([r.touchedWalls.size, r.removed.size, r.skipped]).toEqual([0, 0, 0]);
  });
  it('Möbel verschieben, Tür verschieben und umschlagen, Raum umbenennen; die Ausgangsfassung bleibt unberührt', () => {
    const base = variant();
    const snapshot = JSON.stringify(base);
    const ops: PlanOp[] = [
      { op: 'furniture.move', id: 'm2', t: 1.5, offset: 0.1, rotation: 0 },
      { op: 'door.move', id: 'd1', t: 2 },
      { op: 'door.flip', id: 'd1', hinge: 'b', swingInto: 'r2' },
      { op: 'room.rename', id: 'r1', label: 'Arbeiten', type: 'ZIMMER' },
    ];
    const r = applyPlanOps(base, ops);
    const p = r.parts![0]!;
    expect(p.furniture.find((f) => f.id === 'm2')).toMatchObject({ t: 1.5, offset: 0.1, rotation: 0, refWallId: 'w1' });
    expect(p.doors[0]).toMatchObject({ t: 2, hinge: 'b', swingInto: 'r2' });
    expect([...r.touchedWalls]).toEqual(['w1']);
    expect(r.variant.units[0]!.rooms[0]).toMatchObject({ label: 'Arbeiten', type: 'ZIMMER' });
    expect(p.rooms[0]!.type).toBe('ZIMMER');
    expect(r.variant.units[0]!.rooms[1]!.label).toBe('Diele');
    expect(JSON.stringify(base)).toBe(snapshot);
  });
  it('Möbel entfernen nimmt die Gruppe mit (Stuhl am Schrank); unbekannte Bauteile werden gezählt, nicht angewendet', () => {
    const r = applyPlanOps(variant(), [{ op: 'furniture.remove', id: 'm2' }, { op: 'door.move', id: 'dX', t: 1 }, { op: 'furniture.move', id: 'm1', t: 1, offset: 0, rotation: 0, refWallId: 'w9' }]);
    expect(r.parts![0]!.furniture.map((f) => f.id)).toEqual(['m1']);
    expect([...r.removed]).toEqual(['m2']);
    expect(r.skipped).toBe(2);
  });
  it('Variante ohne lesbares Modell: nichts bearbeitbar', () => {
    const base = { ...variant(), model: undefined };
    const r = applyPlanOps(base, [{ op: 'door.move', id: 'd1', t: 2 }]);
    expect(r.parts).toBeNull();
    expect(r.variant).toBe(base);
  });
  it('compactOps: Ziehen ergibt eine Operation je Bauteil, andere Arten bleiben getrennt', () => {
    const ops: PlanOp[] = [{ op: 'door.move', id: 'd1', t: 1.1 }, { op: 'door.move', id: 'd1', t: 1.2 }, { op: 'door.flip', id: 'd1', hinge: 'b' }, { op: 'door.move', id: 'd1', t: 1.3 }];
    expect(compactOps(ops)).toEqual([{ op: 'door.move', id: 'd1', t: 1.2 }, { op: 'door.flip', id: 'd1', hinge: 'b' }, { op: 'door.move', id: 'd1', t: 1.3 }]);
  });
});

describe('Möbel fangen und drehen', () => {
  const p = part();
  const m2 = p.furniture[1]!;
  it('Rückseite und Umriss aus Bezugswand, Lage und Drehung', () => {
    expect(furnitureBack(p, m2)).toEqual([3, 0.1]);
    expect(furnitureRect(p, m2)!.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])).toEqual([[2.4, 0.1], [3.6, 0.1], [3.6, 0.7], [2.4, 0.7]]);
    // Bett an der linken Wand: Länge längs der Wand (270°), Tiefe nach rechts in den Raum
    const bed = furnitureRect(p, p.furniture[0]!)!;
    expect(Math.min(...bed.map((q) => q[0]))).toBeCloseTo(0.1, 6);
    expect(Math.max(...bed.map((q) => q[0]))).toBeCloseTo(1.7, 6);
  });
  it('nahe der Wandfläche: fängt an der Fläche; weiter weg: bleibt frei, bezogen auf die parallele Wand dahinter', () => {
    const near = placeFurniture(p, m2, [2, 0.25], 0);
    expect(near).toEqual({ t: 2, offset: 0.1, rotation: 0, refWallId: 'w1', snapped: true });
    const free = placeFurniture(p, m2, [2, 1.5], 0);
    expect(free).toEqual({ t: 2, offset: 1.5, rotation: 0, refWallId: 'w1', snapped: false });
  });
  it('quer zur Wand gedreht fängt es an der Wand, zu der seine Rückseite zeigt', () => {
    // Länge längs y, Tiefe nach +x: Rückseite zur linken Wand w2
    const r = placeFurniture(p, m2, [0.2, 2], 270);
    expect(r).toMatchObject({ refWallId: 'w2', offset: -0.1, snapped: true });
    expect(r.t).toBeCloseTo(2, 6);
  });
  it('Drehen um 90° hält die Mitte des Möbels (frei im Raum)', () => {
    const m2 = { ...p.furniture[1]!, offset: 1.5 };
    const before = furnitureRect(p, m2)!;
    const c0 = [before.reduce((s, q) => s + q[0] / 4, 0), before.reduce((s, q) => s + q[1] / 4, 0)];
    const rot = rotateFurniture(p, m2, 90)!;
    expect(rot.rotation).toBe(90);
    const after = furnitureRect(p, { ...m2, ...rot })!;
    const c1 = [after.reduce((s, q) => s + q[0] / 4, 0), after.reduce((s, q) => s + q[1] / 4, 0)];
    expect(c1[0]).toBeCloseTo(c0[0]!, 3);
    expect(c1[1]).toBeCloseTo(c0[1]!, 3);
  });
  it('Drehen an der Wand: das Möbel ragt nicht in die Wand, es wird an die Wandfläche geschoben', () => {
    const rot = rotateFurniture(p, m2, 90)!;
    const r = furnitureRect(p, { ...m2, ...rot })!;
    expect(Math.min(...r.map((q) => q[1]))).toBeCloseTo(0.1, 6);
  });
  it('toModel ist die Umkehrung von fpModelToBuilding, auch im gedrehten Rahmen', () => {
    const frame = { o: { x: 10, y: 5 }, ox: { x: 10 + 100 * Math.cos(0.3), y: 5 + 100 * Math.sin(0.3) }, oy: { x: 10 - 100 * Math.sin(0.3), y: 5 + 100 * Math.cos(0.3) } };
    const back = toModel(frame, fpModelToBuilding(frame, [3.2, -1.7]));
    expect(back[0]).toBeCloseTo(3.2, 9);
    expect(back[1]).toBeCloseTo(-1.7, 9);
  });
});

describe('Türen auf ihrer Wand', () => {
  const p = part();
  const d = p.doors[0]!;
  it('bleibt in der Wand und hält den Pfeiler zum Fenster', () => {
    const h = d.width / 2;
    expect(clampDoorT(p, d, -3)).toBeCloseTo(h + MIN_PIER_M, 3);
    // Fenster bei t = 4 (3,495–4,505): die Tür endet spätestens einen Pfeiler davor
    expect(clampDoorT(p, d, 3.4)).toBeCloseTo(4 - 0.505 - MIN_PIER_M - h, 3);
    expect(clampDoorT(p, d, 2)).toBe(2);
  });
  it('rechts des Fensters ist in dieser Wand kein Platz mehr: die Tür bleibt links davon', () => {
    expect(clampDoorT(p, d, 4.9)).toBeLessThan(3);
  });
  it('rundet am Rand nach innen: kurze Dielenwand (Neustadt, Browsertest 17.11.) meldet danach keinen Pfeilerfehler', () => {
    // Wand 1,625 m, Tür 0,885 m: zulässig t ∈ [0,5575; 1,0675] – auf Millimeter nach außen gerundet fehlten 0,5 mm Pfeiler
    const q: FpModel = { frame: FRAME, walls: [{ id: 'w', a: [0, 0], b: [1.625, 0], thickness: 0.1, kind: 'innen', tragend: false }], rooms: [], doors: [{ id: 'dd', wallId: 'w', t: 1, width: 0.885, kind: 'innen', hinge: 'b', rooms: ['a', 'b'], swingInto: 'b' }], windows: [], furniture: [] } as unknown as FpModel;
    const dd = q.doors[0]!;
    for (const want of [5, -5]) {
      const t = clampDoorT(q, dd, want);
      expect(t - dd.width / 2).toBeGreaterThanOrEqual(MIN_PIER_M);
      expect(1.625 - (t + dd.width / 2)).toBeGreaterThanOrEqual(MIN_PIER_M);
    }
  });
});

describe('checkPlanEdit', () => {
  it('meldet nur berührte Bauteile: Möbel aus dem Raum, Möbel auf Möbel, Tür ohne Pfeiler', () => {
    const base = variant();
    const ops: PlanOp[] = [
      { op: 'furniture.move', id: 'm2', t: 3, offset: -0.4, rotation: 0 },      // durch die Wand in die Diele
      { op: 'door.move', id: 'd1', t: 3.2 },                                    // an das Fenster
    ];
    const res = applyPlanOps(base, ops);
    // Bewegungsflächen (Dok. 58) melden dazu den Schrank in der Diele; hier zählen Raum und Pfeiler
    expect(checkPlanEdit(res, ops).filter((x) => !x.code.startsWith('MOEBEL-') || x.code === 'MOEBEL-AUSSERHALB').map((x) => `${x.id}:${x.code}`).sort()).toEqual(['d1:TUER-PFEILER', 'm2:MOEBEL-AUSSERHALB']);
    const ops2: PlanOp[] = [{ op: 'furniture.move', id: 'm2', t: 1, offset: 2, rotation: 270, refWallId: 'w1' }];
    // Schrank quer mitten auf das Bett geschoben: Stellflächen überschneiden sich (früher MOEBEL-UEBERLAPPT)
    expect(checkPlanEdit(applyPlanOps(base, ops2), ops2).some((x) => x.code === 'MOEBEL-STELLFLAECHE' && x.other === 'm1')).toBe(true);
    expect(checkPlanEdit(applyPlanOps(base, []), [])).toEqual([]);
  });
  it('ein Möbel darf den Raum wechseln: ganz im Nachbarraum kein Hinweis, auf der Raumgrenze schon', () => {
    const base = variant();
    const ganz: PlanOp[] = [{ op: 'furniture.move', id: 'm2', t: 3, offset: -1.5, rotation: 0 }];
    // ganz im Nachbarraum (Diele 2 m tief): kein Fehler, nur der Hinweis auf die Empfehlung vor dem Schrank (0,80 statt 0,90 m)
    expect(checkPlanEdit(applyPlanOps(base, ganz), ganz).map((x) => `${x.code}:${x.severity}`)).toEqual(['MOEBEL-BEWEGUNG-EMPF:hint']);
    const halb: PlanOp[] = [{ op: 'furniture.move', id: 'm2', t: 3, offset: -0.5, rotation: 0 }];
    // auf der Raumgrenze: über die Grenze, dazu in der Wand (Stellfläche) – keine anderen Arten von Befunden
    const halbCodes = checkPlanEdit(applyPlanOps(base, halb), halb).map((x) => x.code);
    expect(halbCodes).toContain('MOEBEL-AUSSERHALB');
    expect(halbCodes.filter((c) => c !== 'MOEBEL-AUSSERHALB' && !['MOEBEL-STELLFLAECHE', 'MOEBEL-BEWEGUNG', 'MOEBEL-BEWEGUNG-EMPF'].includes(c))).toEqual([]);
    // im Nachbarraum fängt das Möbel an dessen Wandseite, obwohl es dem Modell nach zum alten Raum gehört
    const p = part();
    expect(placeFurniture(p, p.furniture[1]!, [3, -0.15], 180)).toMatchObject({ refWallId: 'w1', offset: -0.1, snapped: true });
  });
  it('dtoRoomOf findet den Raum der Variante zum Modellraum', () => {
    const base = variant();
    expect(dtoRoomOf(base, part(), 'r2')!.room.label).toBe('Diele');
    expect(dtoRoomOf(base, part(), 'rX')).toBeNull();
  });
});

describe('bearbeitete Fassung zeichnen (drawFromModel mit Bearbeitung)', () => {
  const fx = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-gerade.json', import.meta.url), 'utf8')) as Pick<FpVariant, 'model' | 'drawing'>;
  const base = { ...variant(), ...fx, units: [] } as FpVariant;
  const p0 = (base.model as FpModel[])[0]!;
  it('ohne Bearbeitung identisch zur Ausgangsfassung', () => {
    const res = applyPlanOps(base, []);
    expect(drawFromModel(base, { parts: res.parts!, touchedWalls: res.touchedWalls, removed: res.removed })).toEqual(drawFromModel(base));
  });
  it('Tür verschoben: Blatt und Bogen wandern mit, die Wand öffnet sich an der neuen Stelle und schließt an der alten', () => {
    const d = p0.doors.find((x) => x.kind === 'innen')!;
    const t = clampDoorT(p0, d, d.t + 0.4);
    expect(Math.abs(t - d.t)).toBeGreaterThan(0.05);
    const res = applyPlanOps(base, [{ op: 'door.move', id: d.id, t }]);
    const before = drawFromModel(base)!;
    const after = drawFromModel(base, { parts: res.parts!, touchedWalls: res.touchedWalls, removed: res.removed })!;
    const b0 = before.doors.find((x) => x.id === d.id)!, b1 = after.doors.find((x) => x.id === d.id)!;
    expect(Math.hypot(b1.hinge.x - b0.hinge.x, b1.hinge.y - b0.hinge.y)).toBeCloseTo(Math.abs(t - d.t), 3);
    // gleiche Flügelgröße
    expect(Math.hypot(b1.leafEnd.x - b1.hinge.x, b1.leafEnd.y - b1.hinge.y)).toBeCloseTo(Math.hypot(b0.leafEnd.x - b0.hinge.x, b0.leafEnd.y - b0.hinge.y), 6);
    // Wandstücke dieser Wand: Gesamtlänge bleibt (eine Öffnung gleicher Breite), die Stücke liegen anders
    const len = (ws: typeof before.walls) => ws.filter((w) => w.id === d.wallId).reduce((s, w) => s + Math.hypot(w.ring[1]!.x - w.ring[0]!.x, w.ring[1]!.y - w.ring[0]!.y), 0);
    const w = p0.walls.find((x) => x.id === d.wallId)!;
    const wallLen = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
    const openings = [...res.parts![0]!.doors, ...res.parts![0]!.windows].filter((o) => o.wallId === d.wallId).reduce((s, o) => s + o.width, 0);
    // (Enden mit Eckanschluss: gleiche Verlängerung vorher und nachher)
    expect(len(after.walls)).toBeCloseTo(len(before.walls), 2);
    expect(len(after.walls)).toBeLessThanOrEqual(wallLen + 2 * 0.35 - openings + 1e-6);
    expect(after.extraWalls.some((x) => x.e === d.wallId)).toBe(false);
    // alle anderen Wände unverändert
    expect(after.walls.filter((x) => x.id !== d.wallId)).toEqual(before.walls.filter((x) => x.id !== d.wallId));
  });
  it('Möbel verschoben: gleiche Symbolform, neuer Rahmen; entferntes Möbel wird nicht gezeichnet', () => {
    const before = drawFromModel(base)!;
    const sym = before.symbols[0]!;
    const f = p0.furniture.find((x) => x.id === sym.id)!;
    const res = applyPlanOps(base, [{ op: 'furniture.move', id: f.id, t: f.t + 0.5, offset: f.offset, rotation: f.rotation }, { op: 'furniture.remove', id: before.symbols[1]!.id }]);
    const after = drawFromModel(base, { parts: res.parts!, touchedWalls: res.touchedWalls, removed: res.removed })!;
    const moved = after.symbols.find((x) => x.id === f.id)!;
    expect(moved.shapes).toEqual(sym.shapes);
    expect(Math.hypot(moved.o.x - sym.o.x, moved.o.y - sym.o.y)).toBeCloseTo(0.5, 3);
    expect(Math.hypot(moved.ux.x - sym.ux.x, moved.ux.y - sym.ux.y)).toBeLessThan(1e-9);
    expect(after.symbols.some((x) => x.id === before.symbols[1]!.id)).toBe(false);
    expect(after.symbols.length).toBe(before.symbols.length - 1);
    expect(after.looseFurniture).toEqual(before.looseFurniture);
  });
});

describe('Möbel: Kollision mit Wänden und Fang (E0)', () => {
  const p = part();
  const m2 = p.furniture[1]!; // Schrank 1,2 × 0,6 an w1, Rückseite bei y = 0,1
  const box = (pl: ReturnType<typeof placeFurniture>, f = m2) => {
    const r = furnitureRect(p, { ...f, ...pl })!;
    return { x0: Math.min(...r.map((q) => q[0])), x1: Math.max(...r.map((q) => q[0])), y0: Math.min(...r.map((q) => q[1])), y1: Math.max(...r.map((q) => q[1])) };
  };
  it('an der Wand entlang in die Querwand gezogen: klemmt an deren Fläche statt hineinzurutschen', () => {
    const pl = placeFurniture(p, m2, [0.2, 0.1], 0);
    expect(pl).toMatchObject({ refWallId: 'w1', offset: 0.1, snapped: true });
    expect(box(pl).x0).toBeCloseTo(0.1, 6);
  });
  it('in der Ecke: fängt zusätzlich mit der Seite an der Querwand (zwei Wände)', () => {
    const pl = placeFurniture(p, m2, [0.85, 0.15], 0);
    expect(pl.snapped).toBe(true);
    expect(box(pl).x0).toBeCloseTo(0.1, 6);
    expect(box(pl).y0).toBeCloseTo(0.1, 6);
  });
  it('frei in eine Wand geschoben: steht danach an der Wandfläche, nicht im Wandband', () => {
    // Länge quer zu w1 (90°), Mitte 0,25 m über der Achse: die untere Kante läge 0,35 m in der Wand
    const pl = placeFurniture(p, m2, [2.3, 0.25], 90);
    const b = box(pl, { ...m2, rotation: 90 });
    expect(b.y0).toBeGreaterThanOrEqual(0.1 - 1e-3);
    expect(pl.snapped).toBe(false);
  });
  it('beim Ziehen: an einer Querwand dreht es sich mit der Rückseite zur Wand', () => {
    const pl = placeFurniture(p, m2, [0.6, 1.5], 0, { turn: true });
    expect(pl).toMatchObject({ refWallId: 'w2', rotation: 270, snapped: true });
    expect(box(pl, { ...m2, rotation: 270 }).x0).toBeCloseTo(0.1, 6);
    // ohne Ziehen (Pfeiltasten, Drehen) bleibt die Drehung
    expect(placeFurniture(p, m2, [0.6, 1.5], 0).rotation).toBe(0);
  });
  it('beim Ziehen: mit der Vorderseite an die Wand – umgedreht, Rückseite an der Wand', () => {
    const pl = placeFurniture(p, m2, [3, 0.75], 180, { turn: true });
    expect(pl).toMatchObject({ refWallId: 'w1', rotation: 0, offset: 0.1, snapped: true });
    expect(pl.t).toBeCloseTo(3, 6);
  });
  it('Raumgrenze: ganz im Raum, in den Nachbarraum nur durch die Tür, nicht durch die Wand', () => {
    const rooms = variant().units[0]!.rooms.map((r) => r.polygon);
    // Schrank quer durch w1 (keine Tür bei x = 3) in die Diele gezogen: bleibt im Schlafzimmer
    const wall = placeFurniture(p, m2, [3, -1.5], 0, { rooms, turn: true });
    expect(box(wall).y0).toBeGreaterThanOrEqual(0.1 - 1e-3);
    // Stuhl durch die Tür (x = 0,5 … 1,5) in die Diele: erlaubt
    const chair = { ...p.furniture[2]!, t: 1, offset: 0.5 };
    const door = placeFurniture(p, chair, [1, -1.5], 0, { rooms, turn: true });
    expect(box(door, chair).y1).toBeLessThan(-0.1 + 1e-3);
    // ragt über die Raumgrenze (Außenkante): zurück bis an die Grenze
    const out = placeFurniture(p, { ...chair, offset: 2 }, [1, 3.9], 0, { rooms });
    expect(box(out, chair).y1).toBeLessThanOrEqual(4 + 0.03);
  });
  it('kein Fang durch eine Wand hindurch: Rückseite im Nachbarraum zählt nicht als Fläche dieses Raums', () => {
    // Mitte unter w1 im Raum r2, Rückseite zeigt nach unten (Drehung 180): fängt an der Unterseite von w1, nicht an w2 o. Ä.
    const pl = placeFurniture(p, m2, [3, -0.15], 180);
    expect(pl).toMatchObject({ refWallId: 'w1', offset: -0.1, snapped: true });
  });
});

describe('Gruppenglieder einzeln (E0)', () => {
  // m3 (Stuhl) ist Glied von m2 (Schrank an w1)
  const base = variant();
  const backOf = (res: ReturnType<typeof applyPlanOps>, id: string) => { const p = res.parts![0]!; return furnitureBack(p, p.furniture.find((f) => f.id === id)!)!; };
  it('ein Glied lässt sich allein verschieben; das Hauptmöbel bleibt', () => {
    const ops: PlanOp[] = [{ op: 'furniture.move', id: 'm3', t: 4, offset: 1.5, rotation: 90, refWallId: 'w1' }];
    const res = applyPlanOps(base, ops);
    expect(res.skipped).toBe(0);
    expect(backOf(res, 'm3')).toEqual([4, 1.5]);
    expect(backOf(res, 'm2')).toEqual([3, 0.1]);
  });
  it('verschiebt und dreht man das Hauptmöbel, folgen die Glieder starr', () => {
    // Schrank 1 m nach rechts: Stuhl ebenso; dann Schrank um 90° um seine Rückseite: Stuhl dreht mit
    const moved = applyPlanOps(base, [{ op: 'furniture.move', id: 'm2', t: 4, offset: 0.1, rotation: 0 }]);
    expect(backOf(moved, 'm3')[0]).toBeCloseTo(4, 6);
    expect(backOf(moved, 'm3')[1]).toBeCloseTo(0.9, 6);
    const turned = applyPlanOps(base, [{ op: 'furniture.move', id: 'm2', t: 3, offset: 0.1, rotation: 90 }]);
    const m3 = turned.parts![0]!.furniture.find((f) => f.id === 'm3')!;
    expect(m3.rotation).toBe(90);
    expect(backOf(turned, 'm3')[0]).toBeCloseTo(3 - 0.8, 6);
    expect(backOf(turned, 'm3')[1]).toBeCloseTo(0.1, 6);
    // ein vorher einzeln verschobenes Glied folgt danach ebenso (relativ zu seiner neuen Lage)
    const both = applyPlanOps(base, [{ op: 'furniture.move', id: 'm3', t: 3.5, offset: 1, rotation: 0 }, { op: 'furniture.move', id: 'm2', t: 3.5, offset: 0.1, rotation: 0 }]);
    expect(backOf(both, 'm3')[0]).toBeCloseTo(4, 6);
  });
  it('Entfernen eines Glieds entfernt nur das Glied; Entfernen des Hauptmöbels die ganze Gruppe', () => {
    const one = applyPlanOps(base, [{ op: 'furniture.remove', id: 'm3' }]);
    expect(one.parts![0]!.furniture.map((f) => f.id)).toEqual(['m1', 'm2']);
    expect([...one.removed]).toEqual(['m3']);
    const all = applyPlanOps(base, [{ op: 'furniture.remove', id: 'm2' }]);
    expect(all.parts![0]!.furniture.map((f) => f.id)).toEqual(['m1']);
  });
  it('Zeichnung: das Glied ist ein eigenes Symbol (greifbar) und steht nach dem Verschieben in seiner neuen Lage', () => {
    // Zeichnung: Schrankumriss und Stuhlumriss, beide mit Verweis auf das Hauptmöbel m2
    const v = variant();
    const wardrobe = { s: 'furniture', k: 'poly', e: 'm2', p: [{ x: 2.4, y: 0.1 }, { x: 3.6, y: 0.1 }, { x: 3.6, y: 0.7 }, { x: 2.4, y: 0.7 }] } as FpDraw;
    const chair = { s: 'furniture', k: 'poly', e: 'm2', p: [{ x: 2.8, y: 0.9 }, { x: 3.2, y: 0.9 }, { x: 3.2, y: 1.3 }, { x: 2.8, y: 1.3 }] } as FpDraw;
    v.drawing = [...v.drawing!, wardrobe, chair];
    const m0 = drawFromModel(v)!;
    expect(m0.symbols.map((s) => [s.id, s.group ?? null, s.shapes.length])).toEqual([['m2', null, 1], ['m3', 'm2', 1]]);
    const res = applyPlanOps(v, [{ op: 'furniture.move', id: 'm3', t: 4, offset: 1.5, rotation: 0, refWallId: 'w1' }]);
    const m1 = drawFromModel(v, { parts: res.parts!, touchedWalls: res.touchedWalls, removed: res.removed, catalog: res.catalog })!;
    const sy = m1.symbols.find((s) => s.id === 'm3')!;
    expect(sy.o.x).toBeCloseTo(4, 6);
    expect(sy.o.y).toBeCloseTo(1.5, 6);
    expect(m1.symbols.find((s) => s.id === 'm2')!.o).toEqual(m0.symbols.find((s) => s.id === 'm2')!.o);
    // entfernt: kein Symbol mehr, der Schrank bleibt
    const gone = applyPlanOps(v, [{ op: 'furniture.remove', id: 'm3' }]);
    expect(drawFromModel(v, { parts: gone.parts!, touchedWalls: gone.touchedWalls, removed: gone.removed, catalog: gone.catalog })!.symbols.map((s) => s.id)).toEqual(['m2']);
  });
  it('compactOps fasst Ziehen eines Glieds zusammen; transferOps trägt es auf eine neue Fassung', () => {
    const ops: PlanOp[] = [{ op: 'furniture.move', id: 'm3', t: 3.5, offset: 1, rotation: 0 }, { op: 'furniture.move', id: 'm3', t: 3.6, offset: 1, rotation: 0 }];
    expect(compactOps(ops)).toEqual([ops[1]]);
    const { kept, dropped } = transferOps(variant(), [...compactOps(ops), { op: 'furniture.remove', id: 'm3' }]);
    expect(kept).toHaveLength(2);
    expect(dropped).toEqual([]);
  });
});

describe('compactOps und Rückgängig-Gruppen (Feld group)', () => {
  it('fasst innerhalb einer Gruppe zusammen, über Gruppengrenzen nicht', () => {
    const mv = (t: number, group?: string): PlanOp => ({ op: 'furniture.move', id: 'm1', t, offset: 0, rotation: 0, ...(group ? { group } : {}) });
    expect(compactOps([mv(1, 'g1'), mv(2, 'g1')])).toEqual([mv(2, 'g1')]);
    expect(compactOps([mv(1), mv(2, 'g1'), mv(3, 'g1'), mv(4, 'g2'), mv(5)])).toEqual([mv(1), mv(3, 'g1'), mv(4, 'g2'), mv(5)]);
    expect(compactOps([mv(1), mv(2)])).toEqual([mv(2)]);
  });
});

describe('Tisch mit der Stirnseite an die Wand (Nutzer 13.12.2026)', () => {
  it('Esstisch an der Querwand behält seine Drehung und steht mit der Stirnseite an der Wandfläche', () => {
    const p = part();
    const table = { id: 't1', type: 'esstisch', roomId: 'r1', refWallId: 'w1', t: 2.5, offset: 1.6, rotation: 0, w: 1.8, d: 0.8 };
    // Länge längs x, Stirnseite 0,10 m vor der Fläche der linken Wand w2 (x = 0,1)
    const pl = placeFurniture(p, table, [1.1, 1.6], 0, { turn: true });
    expect(pl.rotation).toBe(0);
    const r = furnitureRect(p, { ...table, ...pl })!;
    expect(Math.min(...r.map((q) => q[0]))).toBeCloseTo(0.1, 3);
    expect(Math.min(...r.map((q) => q[1]))).toBeCloseTo(1.6, 3);
    // ein Schrank gleicher Maße nahe der Wand dreht sich weiter mit der Rückseite an die Wand
    const wardrobe = placeFurniture(p, { ...table, id: 'k', type: 'kleiderschrank' }, [0.6, 1.6], 0, { turn: true });
    expect(wardrobe).toMatchObject({ refWallId: 'w2', rotation: 270, snapped: true });
  });
  it('leicht schräg gezogen richtet sich der Tisch genau quer zur Wand aus', () => {
    const p = part();
    const table = { id: 't1', type: 'esstisch', roomId: 'r1', refWallId: 'w1', t: 2.5, offset: 1.6, rotation: 0, w: 1.8, d: 0.8 };
    const pl = placeFurniture(p, table, [1.1, 1.6], 8, { turn: true });
    expect(pl.rotation).toBe(0);
  });
});
