import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyPlanOps, checkPlanEdit, compactOps, type PlanOp } from './planEdit';
import { DOOR_WIDTHS, WINDOW_AXIS_M, WINDOW_CORNER_M, WINDOW_FINE_M, WINDOW_HEAD_M, WINDOW_PIER_M, WINDOW_WIDTHS, clampWindowT, snapWindowT, snapWindowWidthOkta, stepWindowT, stepWindowWidthOkta, windowGridOrigin, windowWidthChoices, openingPiers, placeNewWindow, rehostTarget, rehostWalls, roomDaylight, snapDoorWidth, snapWindowWidth, wallObstacles, windowRange } from './planOpening';
import { drawFromModel } from './planModelDraw';
import type { FpModel, FpVariant } from './floorPlanDto';

// Neustadt, Haus 1, Abschnitt 0, Variante 1: Zeile mit sechs 1-Zimmer-Wohnungen (Browsertest 17.11.2026)
const base = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
const part = (): FpModel => (base.model as FpModel[])[0]!;
const win = (p: FpModel, id: string) => p.windows.find((f) => f.id === id);
const door = (p: FpModel, id: string) => p.doors.find((d) => d.id === id);
const apply = (ops: PlanOp[]) => applyPlanOps(base, ops);
const codes = (ops: PlanOp[]) => { const res = apply(ops); return checkPlanEdit(res, ops).map((i) => `${i.code}:${i.id}`); };
const drawn = (res: ReturnType<typeof applyPlanOps>) => drawFromModel(base, { parts: res.parts!, touchedWalls: res.touchedWalls, removed: res.removed })!;

describe('Lagen auf der Wand', () => {
  it('anstoßende Wände auf der langen Außenwand w1 teilen sie in die Abschnitte der Wohnungen', () => {
    const obst = wallObstacles(part(), 'w1');
    expect(obst.length).toBe(7);
    expect(obst[1]![0]).toBeCloseTo(5.95, 3);
    expect(obst[1]![1]).toBeCloseTo(6.2, 3);
  });
  it('Fenster bleibt beim Ziehen im Abschnitt seines Raums, mit Pfeiler zur Trennwand und zur Balkontür', () => {
    const p = part(), f3 = win(p, 'f3')!;
    expect(windowRange(p, f3)).toEqual([0.175, 5.95]);
    // nach rechts: Pfeiler 0,115 m zur Wand bei 5,95
    expect(clampWindowT(p, f3, 9)).toBeCloseTo(5.95 - 0.115 - f3.width / 2, 3);
    // nach links: vor die Balkontür f2/d4 (2,95 ± 1,005) mit Pfeiler
    expect(clampWindowT(p, f3, 4)).toBeCloseTo(2.95 + 1.005 + 0.115 + f3.width / 2, 3);
  });
  it('Balkontür (Fenstertür mit Freisitztür) bleibt innerhalb des Balkons', () => {
    const p = part(), f2 = win(p, 'f2')!;
    const rg = windowRange(p, f2)!;
    expect(rg[0]).toBeCloseTo(1.2, 6);
    expect(rg[1]).toBeCloseTo(4.95, 6);
    expect(clampWindowT(p, f2, 0)).toBeCloseTo(1.2 + 1.005, 3);
  });
  it('Pfeiler links und rechts als lichte Maße', () => {
    const p = part(), f3 = win(p, 'f3')!;
    const pr = openingPiers(p, 'w1', f3.t, f3.width, new Set(['f3']))!;
    expect(pr.left).toBeCloseTo(f3.t - f3.width / 2 - (2.95 + 1.005), 3);
    expect(pr.right).toBeCloseTo(5.95 - f3.t - f3.width / 2, 3);
  });
  it('Raster und Katalog', () => {
    expect(snapWindowWidth(1.01)).toBe(1);
    expect(snapWindowWidth(1.4)).toBe(1.5);
    expect(snapWindowWidth(0.1)).toBe(0.5);
    expect(snapWindowWidth(9)).toBe(4);
    expect(snapDoorWidth(0.9)).toBe(0.885);
    expect(DOOR_WIDTHS).toEqual([0.76, 0.885, 1.01, 1.135]);
  });
});

describe('Fenster bearbeiten', () => {
  it('window.move: Lage gesetzt, Wand aus dem Modell gezeichnet, Öffnung wandert mit', () => {
    const t = clampWindowT(part(), win(part(), 'f3')!, 5)!;
    const res = apply([{ op: 'window.move', id: 'f3', t }]);
    expect(res.skipped).toBe(0);
    expect(win(res.parts![0]!, 'f3')!.t).toBe(t);
    expect(win(res.parts![0]!, 'f3')!.roomId).toBe('r4');
    expect(res.touchedWalls.has('w1')).toBe(true);
    const w = drawn(res).windows.find((x) => x.id === 'f3')!;
    expect(w.lines).toHaveLength(3);
  });
  it('window.move einer Balkontür: die Freisitztür wandert mit', () => {
    const res = apply([{ op: 'window.move', id: 'f2', t: 3.5 }]);
    expect(door(res.parts![0]!, 'd4')!.t).toBe(3.5);
  });
  it('window.resize: Breite und Mitte; bei der Balkontür auch die Freisitztür (lichte Breite − 0,075)', () => {
    const p = part(), f3 = win(p, 'f3')!;
    const t = clampWindowT(p, f3, f3.t, 1.5)!;
    const res = apply([{ op: 'window.resize', id: 'f3', width: 1.5, t }]);
    expect(win(res.parts![0]!, 'f3')!.width).toBe(1.5);
    expect(win(res.parts![0]!, 'f3')!.t).toBe(t);
    const r2 = apply([{ op: 'window.resize', id: 'f2', width: 1.5 }]);
    expect(door(r2.parts![0]!, 'd4')!.width).toBe(1.5);
    expect(door(r2.parts![0]!, 'd4')!.clearWidth).toBe(1.425);
    // außerhalb der Grenzen: übersprungen
    expect(apply([{ op: 'window.resize', id: 'f3', width: 4.5 }]).skipped).toBe(1);
  });
  it('window.add: neues Fenster in der Außenwand des Bads, Raum aus der Lage; nicht in Innenwänden', () => {
    const p = part();
    const pl = placeNewWindow(p, base.units, 'r1')!;
    expect(pl.wallId).toBe('w12');
    expect(placeNewWindow(p, base.units, 'r3')).toBeNull(); // Abstellraum ohne Außenwand
    const res = apply([{ op: 'window.add', id: 'nf1', wallId: pl.wallId, t: pl.t, width: pl.width }]);
    expect(res.skipped).toBe(0);
    const f = win(res.parts![0]!, 'nf1')!;
    expect(f).toMatchObject({ roomId: 'r1', sill: 0.9, frenchDoor: false });
    expect(f.sill + f.height).toBeCloseTo(WINDOW_HEAD_M, 6);
    expect(drawn(res).windows.some((x) => x.id === 'nf1')).toBe(true);
    expect(checkPlanEdit(res, [{ op: 'window.add', id: 'nf1', wallId: pl.wallId, t: pl.t, width: pl.width }])).toEqual([]);
    expect(apply([{ op: 'window.add', id: 'nf2', wallId: 'w28', t: 1, width: 1 }]).skipped).toBe(1);
    expect(apply([{ op: 'window.add', id: 'f3', wallId: 'w1', t: 15, width: 1 }]).skipped).toBe(1); // Kennung vergeben
  });
  it('window.remove: Fenster weg, Wand geschlossen; Balkontür bleibt', () => {
    const res = apply([{ op: 'window.remove', id: 'f3' }]);
    expect(win(res.parts![0]!, 'f3')).toBeUndefined();
    expect(apply([{ op: 'window.remove', id: 'f2' }]).skipped).toBe(1);
  });
  it('window.set: Fenstertür (Brüstung 0, gleicher Sturz), Brüstung als Zahl; Balkontür bleibt bodentief', () => {
    let res = apply([{ op: 'window.set', id: 'f3', frenchDoor: true }]);
    expect(win(res.parts![0]!, 'f3')).toMatchObject({ frenchDoor: true, sill: 0, height: 2.285 });
    expect(drawn(res).windows.find((x) => x.id === 'f3')!.lines).toHaveLength(1);
    res = apply([{ op: 'window.set', id: 'f3', frenchDoor: true }, { op: 'window.set', id: 'f3', frenchDoor: false }]);
    expect(win(res.parts![0]!, 'f3')).toMatchObject({ frenchDoor: false, sill: 0.9, height: 1.385 });
    res = apply([{ op: 'window.set', id: 'f3', sill: 0.6 }]);
    expect(win(res.parts![0]!, 'f3')).toMatchObject({ sill: 0.6, height: 1.685 });
    expect(apply([{ op: 'window.set', id: 'f3', sill: 2 }]).skipped).toBe(1);
    expect(apply([{ op: 'window.set', id: 'f2', frenchDoor: false }]).skipped).toBe(1);
  });
});

describe('Bedienung nach der Generatorregel (Okta-Breiten, Achsraster)', () => {
  const onGrid = (t: number, origin: number, step: number) => Math.abs((((t - origin) / step) % 1 + 1) % 1 - 0) < 1e-6 || Math.abs((((t - origin) / step) % 1 + 1) % 1 - 1) < 1e-6;
  it('Schmaler/Breiter springt durch die Okta-Liste; Altbreiten zuerst auf die nächste Okta-Breite in der Richtung', () => {
    const up: number[] = [];
    for (let w: number | null = 0.885; w !== null; w = stepWindowWidthOkta(w, 1)) up.push(w);
    expect(up).toEqual([...WINDOW_WIDTHS]);
    const down: number[] = [];
    for (let w: number | null = 2.01; w !== null; w = stepWindowWidthOkta(w, -1)) down.push(w);
    expect(down).toEqual([...WINDOW_WIDTHS].reverse());
    // Altpläne (0,25-m-Raster, bis 4 m, ab 0,5 m)
    expect(stepWindowWidthOkta(1.25, 1)).toBe(1.26);
    expect(stepWindowWidthOkta(1.25, -1)).toBe(1.135);
    expect(stepWindowWidthOkta(1, 1)).toBe(1.01);
    expect(stepWindowWidthOkta(1, -1)).toBe(0.885);
    expect(stepWindowWidthOkta(3, -1)).toBe(2.01);
    expect(stepWindowWidthOkta(3, 1)).toBeNull();
    expect(stepWindowWidthOkta(0.5, -1)).toBeNull();
    expect(stepWindowWidthOkta(0.5, 1)).toBe(0.885);
    // Fenstertür: dieselbe Liste ab frenchDoorMin (Generator: pickWidth aus roughWidths, die Freisitztür übernimmt die Breite)
    expect(windowWidthChoices({ frenchDoor: true })).toEqual([...WINDOW_WIDTHS]);
    expect(Math.max(...windowWidthChoices({ frenchDoor: false }))).toBe(2.01);
  });
  it('Maßeingabe der Breite rundet auf die nächste Okta-Breite', () => {
    expect(snapWindowWidthOkta(1.2)).toBe(1.26);
    expect(snapWindowWidthOkta(1.1)).toBe(1.135);
    expect(snapWindowWidthOkta(1.01)).toBe(1.01);
    expect(snapWindowWidthOkta(0.3)).toBe(0.885);
    expect(snapWindowWidthOkta(3.5)).toBe(2.01);
  });
  it('Ziehen rastet die Mitte auf das Achsraster der Wand (Ursprung aus den anderen Fenstern), Pfeiler 0,36 m zur Trennwand', () => {
    const p = part(), f3 = win(p, 'f3')!;
    const o = windowGridOrigin(p, 'w1', WINDOW_AXIS_M, new Set(['f3', 'd4']));
    expect(o).toBeCloseTo(0.45, 6);
    for (const t of [4.4, 4.7, 5, 5.3]) expect(snapWindowT(p, f3, t)).toBeCloseTo(4.825, 6);
    // nach rechts weit hinaus: am Pfeiler vor der Trennwand (Achse bei 6,075) begrenzt, nicht bis 0,115 m an ihre Fläche
    const t9 = snapWindowT(p, f3, 9)!;
    expect(t9).toBeCloseTo(4.825, 6);
    expect(6.075 - (t9 + f3.width / 2)).toBeGreaterThanOrEqual(WINDOW_PIER_M - 1e-6);
    expect(clampWindowT(p, f3, 9)).toBeCloseTo(5.33, 3); // bisher
    // Balkontür: im Bereich des Freisitzes, auf dem Raster
    const f2 = win(p, 'f2')!;
    const t2 = snapWindowT(p, f2, 2)!;
    expect(onGrid(t2, 0.45, WINDOW_AXIS_M)).toBe(true);
    expect(t2).toBeCloseTo(2.325, 6);
  });
  it('Feinraster nur, wenn auf dem Achsraster nichts passt (breiteres Fenster f3 = 1,26 m)', () => {
    const p = part(), f3 = win(p, 'f3')!;
    const t = snapWindowT(p, f3, f3.t, 1.26)!;
    expect(onGrid(t, 0.45, WINDOW_AXIS_M)).toBe(false);
    expect(onGrid(t, windowGridOrigin(p, 'w1', WINDOW_FINE_M, new Set(['f3', 'd4'])), WINDOW_FINE_M)).toBe(true);
    expect(t).toBeCloseTo(4.95, 6);
  });
  it('Außenecke: Pfeiler 0,49 m (Bad r1 an der Brüstungsecke von w12)', () => {
    const p = part(), f1 = win(p, 'f1')!;
    const t = snapWindowT(p, f1, 0)!;
    expect(t - f1.width / 2).toBeGreaterThanOrEqual(WINDOW_CORNER_M - 1e-6);
    expect(onGrid(t, windowGridOrigin(p, 'w12', WINDOW_AXIS_M, new Set(['f1'])), WINDOW_AXIS_M)).toBe(true);
  });
  it('Pfeiltasten: zur nächsten Achse, mit Umschalt aufs Feinraster; am Pfeiler ist Schluss', () => {
    const p = part(), f3 = win(p, 'f3')!, f7 = win(p, 'f7')!;
    expect(stepWindowT(p, f3, 1)).toBeNull(); // 5,45 läge im Pfeiler zur Trennwand
    expect(stepWindowT(p, f3, -1)).toBeNull(); // 4,2 läge im Pfeiler zur Balkontür
    expect(stepWindowT(p, f3, 1, true)).toBeCloseTo(4.95, 6);
    expect(stepWindowT(p, f7, 1, true)).toBeCloseTo(11.2, 6);
    // außerhalb des Rasters (Altplan): zur nächsten Achse in der Richtung
    const moved = apply([{ op: 'window.move', id: 'f3', t: 4.9 }]).parts![0]!;
    expect(stepWindowT(moved, win(moved, 'f3')!, -1)).toBeCloseTo(4.825, 6);
  });
  it('alte Operationen (0,25-m-Raster, Lage außerhalb des Rasters) wirken unverändert und ohne neue Befunde', () => {
    const p = part(), f3 = win(p, 'f3')!;
    const t = clampWindowT(p, f3, f3.t, 1.25)!;
    const ops: PlanOp[] = [{ op: 'window.resize', id: 'f3', width: 1.25, t }, { op: 'window.move', id: 'f3', t: 5 }];
    const res = apply(ops);
    expect(res.skipped).toBe(0);
    expect(win(res.parts![0]!, 'f3')).toMatchObject({ width: 1.25, t: 5 });
    expect(checkPlanEdit(res, ops)).toEqual([]);
    // sehr breites Altfenster (bis 4 m) bleibt zulässig
    expect(apply([{ op: 'window.resize', id: 'f2', width: 3.5 }]).skipped).toBe(0);
  });
});

describe('Türen bearbeiten', () => {
  it('door.set: Breite aus dem Katalog mit lichter Breite; Schiebetür und zurück', () => {
    let res = apply([{ op: 'door.set', id: 'd2', width: 1.01 }]);
    expect(door(res.parts![0]!, 'd2')).toMatchObject({ width: 1.01, clearWidth: 0.935 });
    expect(res.touchedWalls.has('w30')).toBe(true);
    expect(apply([{ op: 'door.set', id: 'd2', width: 0.9 }]).skipped).toBe(1);
    res = apply([{ op: 'door.set', id: 'd2', swing: 'sliding' }]);
    expect(drawn(res).doors.find((d) => d.id === 'd2')!.sliding).toHaveLength(2);
    res = apply([{ op: 'door.set', id: 'd2', swing: 'sliding' }, { op: 'door.set', id: 'd2', swing: 'in' }]);
    expect(drawn(res).doors.find((d) => d.id === 'd2')!.sliding).toBeNull();
    // Wohnungstür: Breite ja, Schiebetür nein; Freisitztür gar nicht
    expect(apply([{ op: 'door.set', id: 'd1', swing: 'sliding' }]).skipped).toBe(1);
    expect(apply([{ op: 'door.set', id: 'd4', width: 1.01 }]).skipped).toBe(1);
  });
  it('door.rehost: Wohnungstür auf die Kernwand zwischen Diele und Treppenhaus (Nutzer 26.11.2026)', () => {
    const p = part(), d9 = door(p, 'd9')!;
    expect(rehostWalls(p, d9).map((w) => w.id)).toEqual(['w23']);
    const w23 = p.walls.find((w) => w.id === 'w23')!;
    const tg = rehostTarget(p, d9, [w23.a[0] - 0.2, (w23.a[1] + w23.b[1]) / 2])!;
    expect(tg.wallId).toBe('w23');
    const res = apply([{ op: 'door.rehost', id: 'd9', ...tg }]);
    expect(res.skipped).toBe(0);
    const d = door(res.parts![0]!, 'd9')!;
    expect(d.wallId).toBe('w23');
    expect(d.kind).toBe('wohnungseingang');
    expect(d.swingInto).toBe('r11');
    // nicht auf eine Innenwand der Wohnung
    const inner = p.walls.find((w) => w.kind === 'innen' && (w.roomLeft === 'r11' || w.roomRight === 'r11'))!;
    expect(apply([{ op: 'door.rehost', id: 'd9', wallId: inner.id, t: 0.6 }]).skipped).toBe(1);
  });
  it('door.rehost: Tür auf eine andere Wand des Bads, Räume und Aufschlag folgen', () => {
    const p = part(), d2 = door(p, 'd2')!;
    expect(rehostWalls(p, d2).map((w) => w.id).sort()).toEqual(['w28', 'w31']);
    const w28 = p.walls.find((w) => w.id === 'w28')!;
    const mid: [number, number] = [(w28.a[0] + w28.b[0]) / 2, (w28.a[1] + w28.b[1]) / 2];
    const tg = rehostTarget(p, d2, mid)!;
    expect(tg.wallId).toBe('w28');
    const res = apply([{ op: 'door.rehost', id: 'd2', ...tg }]);
    expect(res.skipped).toBe(0);
    const d = door(res.parts![0]!, 'd2')!;
    expect(d.wallId).toBe('w28');
    expect(d.rooms).toEqual([w28.roomLeft, w28.roomRight]);
    expect(d.rooms).toContain(d.swingInto);
    expect(res.touchedWalls.has('w30') && res.touchedWalls.has('w28')).toBe(true);
    // nicht auf eine Außenwand, nicht ohne gemeinsamen Raum
    expect(apply([{ op: 'door.rehost', id: 'd2', wallId: 'w1', t: 1 }]).skipped).toBe(1);
    expect(apply([{ op: 'door.rehost', id: 'd2', wallId: 'w35', t: 1 }]).skipped).toBe(1);
  });
});

describe('Prüfungen', () => {
  it('Aufenthaltsraum ohne Fenster (Typwechsel Abstellraum → Schlafen)', () => {
    expect(codes([{ op: 'room.rename', id: 'r3', type: 'SCHLAFEN', label: 'Schlafen' }])).toContain('RAUM-FENSTER:r3');
    expect(codes([{ op: 'room.rename', id: 'r3', type: 'HWR', label: 'HWR' }])).not.toContain('RAUM-FENSTER:r3');
  });
  it('Fensterfläche unter 1/8 der Raumfläche', () => {
    const p = part();
    expect(roomDaylight(p, 'r8').ratio).toBeGreaterThan(0.125);
    const ops: PlanOp[] = [{ op: 'window.resize', id: 'f5', width: 0.5 }, { op: 'window.remove', id: 'f6' }, { op: 'window.remove', id: 'f7' }];
    expect(roomDaylight(apply(ops).parts![0]!, 'r8').ratio).toBeLessThan(0.125);
    expect(codes(ops)).toContain('RAUM-BELICHTUNG:r8');
    // ein Fenster weniger reicht noch
    expect(codes([{ op: 'window.remove', id: 'f6' }])).toEqual([]);
  });
  it('Fenster ohne Pfeiler bzw. über eine anstoßende Wand', () => {
    expect(codes([{ op: 'window.move', id: 'f3', t: 4.2 }])).toContain('FENSTER-PFEILER:f3');
    expect(codes([{ op: 'window.move', id: 'f3', t: 6 }])).toContain('FENSTER-AUSSERHALB:f3');
    expect(codes([{ op: 'window.move', id: 'f3', t: 5.3 }])).toEqual([]);
  });
  it('breitere Tür ohne Platz bzw. versetzte Tür ohne Pfeiler', () => {
    expect(codes([{ op: 'door.rehost', id: 'd2', wallId: 'w28', t: 0.2 }])).toContain('TUER-AUSSERHALB:d2');
  });
});

describe('Zusammenfassen (Ziehen = ein Schritt)', () => {
  it('Verschieben, Ändern, Hinzufügen und Entfernen', () => {
    expect(compactOps([{ op: 'window.move', id: 'f3', t: 5 }, { op: 'window.move', id: 'f3', t: 5.2 }])).toEqual([{ op: 'window.move', id: 'f3', t: 5.2 }]);
    expect(compactOps([{ op: 'window.add', id: 'n', wallId: 'w1', t: 1, width: 1 }, { op: 'window.move', id: 'n', t: 2 }, { op: 'window.resize', id: 'n', width: 1.5 }])).toEqual([{ op: 'window.add', id: 'n', wallId: 'w1', t: 2, width: 1.5 }]);
    expect(compactOps([{ op: 'window.add', id: 'n', wallId: 'w1', t: 1, width: 1 }, { op: 'window.remove', id: 'n' }])).toEqual([]);
    // gemischte Einstellungen bleiben getrennt (Review 18.11.), gleichartige ersetzen
    expect(compactOps([{ op: 'window.set', id: 'f3', frenchDoor: true }, { op: 'window.set', id: 'f3', sill: 0.5 }])).toHaveLength(2);
    expect(compactOps([{ op: 'window.set', id: 'f3', sill: 0.6 }, { op: 'window.set', id: 'f3', sill: 0.5 }])).toEqual([{ op: 'window.set', id: 'f3', sill: 0.5 }]);
    expect(compactOps([{ op: 'door.rehost', id: 'd2', wallId: 'w28', t: 1 }, { op: 'door.move', id: 'd2', t: 1.4 }])).toEqual([{ op: 'door.rehost', id: 'd2', wallId: 'w28', t: 1.4 }]);
    expect(compactOps([{ op: 'door.set', id: 'd2', width: 1.01 }, { op: 'door.set', id: 'd2', swing: 'sliding' }])).toHaveLength(2);
    expect(compactOps([{ op: 'door.set', id: 'd2', swing: 'out' }, { op: 'door.set', id: 'd2', swing: 'sliding' }])).toEqual([{ op: 'door.set', id: 'd2', swing: 'sliding' }]);
    expect(compactOps([{ op: 'door.rehost', id: 'd2', wallId: 'w28', t: 1 }, { op: 'door.rehost', id: 'd2', wallId: 'w29', t: 1 }])).toHaveLength(2);
    // fremde Bauteile bleiben getrennt
    expect(compactOps([{ op: 'window.move', id: 'f3', t: 5 }, { op: 'window.move', id: 'f4', t: 5 }])).toHaveLength(2);
  });
});

describe('Zusammenfassen ändert das Ergebnis nicht (Review 18.11.)', () => {
  const same = (ops: PlanOp[]) => {
    const a = applyPlanOps(base, ops), b = applyPlanOps(base, compactOps(ops));
    expect(b.skipped).toBe(a.skipped);
    expect(JSON.stringify(b.parts)).toBe(JSON.stringify(a.parts));
  };
  it('Brüstung, dann Fenstertür', () => same([{ op: 'window.set', id: 'f3', sill: 1.2 }, { op: 'window.set', id: 'f3', frenchDoor: true }]));
  it('zwei Türbreiten nacheinander', () => same([{ op: 'door.set', id: 'd2', width: 1.135 }, { op: 'door.set', id: 'd2', width: 0.76 }]));
  it('Tür zweimal auf andere Wände', () => {
    const p = (base.model as FpModel[])[0]!;
    const d = p.doors.find((x) => x.id === 'd2')!;
    const walls = p.walls.filter((w) => w.kind === 'innen' && w.id !== d.wallId && d.rooms.some((r) => r && (w.roomLeft === r || w.roomRight === r)));
    for (const w1 of walls) for (const w2 of walls) {
      if (w1.id === w2.id) continue;
      const ops: PlanOp[] = [{ op: 'door.rehost', id: 'd2', wallId: w1.id, t: 1 }, { op: 'door.rehost', id: 'd2', wallId: w2.id, t: 1 }];
      same(ops);
    }
  });
});
