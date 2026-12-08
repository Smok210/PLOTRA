// Fassaden im Editor (planFacade.ts, DTO 34): Galerie (Laubengang) und Fassaden ohne Fenster aus model.walls[].facade, Rettungsfenster
// je Wohnung. Fixture: Laubengang 30 × 10,5 m aus dem Generator (Galerie im Norden: w14–w17, Ostgiebel als Brandwand: w2/w4 nowindows).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, checkPlanEdit, parseFpModel, type FpModel, type FpVariant, type PlanOp } from '../src/index.js';
import { placeNewWindow, wallInside, windowSlots, WINDOW_CORNER_M, WINDOW_PIER_M } from '../src/planOpening.js';
import { isFirewall, isRemovableWall, nodeLock } from '../src/planGraphOps.js';
import { graphAndFaces } from '../src/planGraph/faces.js';
import { isRescueWindow, rescueLaw } from '../src/planFacade.js';

const BASE = JSON.parse(readFileSync(new URL('../../../apps/web/src/lib/workspace/__fixtures__/planModel-laubengang.json', import.meta.url), 'utf8')) as FpVariant;
const part0 = (v: FpVariant): FpModel => (v.model as FpModel[])[0]!;
/** derselbe Plan ohne Fassadenfeld (Altplan vor DTO 34) */
const OLD: FpVariant = { ...BASE, model: (BASE.model as FpModel[]).map((p) => ({ ...p, walls: p.walls.map(({ facade: _f, ...w }) => w) })) };
const codes = (v: FpVariant, ops: PlanOp[], state?: string) => checkPlanEdit(applyPlanOps(v, ops), ops, { state }).map((i) => `${i.code}:${i.id}`);

describe('Fixture', () => {
  it('Galerie- und Brandwände im Modell, parseFpModel nimmt neue und alte Pläne an', () => {
    const p = part0(BASE);
    expect(p.walls.filter((w) => w.facade === 'galerie').map((w) => w.id)).toEqual(['w14', 'w15', 'w16', 'w17']);
    expect(p.walls.filter((w) => w.facade === 'nowindows').map((w) => w.id)).toEqual(['w2', 'w4']);
    expect(parseFpModel(BASE)).not.toBeNull();
    expect(parseFpModel(OLD)).not.toBeNull();
    expect(parseFpModel({ model: [{ ...p, walls: [{ ...p.walls[0]!, facade: 'irgendwas' as never }, ...p.walls.slice(1)] }] })).toBeNull();
  });
});

describe('Fenster einfügen und ergänzen', () => {
  it('neues Fenster: Küche an der Galerie, Schlafraum nie zur Galerie, nie in die Brandwand', () => {
    expect(placeNewWindow(part0(BASE), BASE.units, 'r18')).toMatchObject({ wallId: 'w17' });
    expect(placeNewWindow(part0(BASE), BASE.units, 'r4')).toMatchObject({ wallId: 'w14' });
    // als Schlafraum: r18 liegt nur an Galerie und Brandwand → kein Platz; r4 bekommt die Westfassade
    const bed18 = applyPlanOps(BASE, [{ op: 'room.set', id: 'r18', type: 'SCHLAFEN' }]);
    expect(placeNewWindow(bed18.parts![0]!, bed18.variant.units, 'r18')).toBeNull();
    const bed4 = applyPlanOps(BASE, [{ op: 'room.set', id: 'r4', type: 'SCHLAFEN' }]);
    expect(placeNewWindow(bed4.parts![0]!, bed4.variant.units, 'r4')).toMatchObject({ wallId: 'w12' });
  });
  it('window.add: nie in eine Fassade ohne Fenster; an der Galerie Brüstung ≥ 0,90 m, keine Fenstertür', () => {
    expect(applyPlanOps(BASE, [{ op: 'window.add', id: 'nf', wallId: 'w2', t: 6.5, width: 0.885 }]).skipped).toBe(1);
    const r = applyPlanOps(BASE, [{ op: 'window.add', id: 'nf', wallId: 'w14', t: 1.875, width: 1.01, sill: 0.5 }]);
    expect(r.skipped).toBe(0);
    expect(r.parts![0]!.windows.find((f) => f.id === 'nf')).toMatchObject({ sill: 0.9, roomId: 'r4', frenchDoor: false });
    expect(applyPlanOps(BASE, [{ op: 'window.add', id: 'nf', wallId: 'w14', t: 1.875, width: 1.01, frenchDoor: true }]).skipped).toBe(1);
    // vorhandenes Galeriefenster (Küche r18): Brüstung nicht unter 0,90 m, keine Fenstertür
    expect(applyPlanOps(BASE, [{ op: 'window.set', id: 'f8', sill: 0.5 }]).skipped).toBe(1);
    expect(applyPlanOps(BASE, [{ op: 'window.set', id: 'f8', frenchDoor: true }]).skipped).toBe(1);
    expect(applyPlanOps(BASE, [{ op: 'window.set', id: 'f8', sill: 1.0 }]).skipped).toBe(0);
  });
  it('Belichtung nach Wandteilung: Wohnraum bekommt ein Galeriefenster, Schlafraum nicht', () => {
    const split = (type: string): PlanOp[] => [{ op: 'room.set', id: 'r4', type }, { op: 'wall.draw', id: 'nw', a: [0.35, 7.6], b: [3.9, 7.6] }];
    const live = applyPlanOps(BASE, split('WOHNEN'));
    expect(live.adjusted?.filter((a) => a.change === 'added').map((a) => live.parts![0]!.windows.find((f) => f.id === a.id)?.wallId)).toEqual(['w14']);
    const bed = applyPlanOps(BASE, split('SCHLAFEN'));
    expect(bed.adjusted?.filter((a) => a.change === 'added') ?? []).toEqual([]);
    expect(bed.parts![0]!.windows.filter((f) => f.wallId === 'w14')).toEqual([]);
    expect(codes(BASE, split('SCHLAFEN'))).toContain('RAUM-FENSTER:r4');
  });
});

describe('Befunde', () => {
  it('FENSTER-GALERIE: Schlafraumfenster von Hand an die Galerie bzw. Raum mit Galeriefenster zum Schlafraum gemacht', () => {
    expect(codes(BASE, [{ op: 'room.set', id: 'r4', type: 'SCHLAFEN' }, { op: 'window.add', id: 'nf', wallId: 'w14', t: 1.875, width: 1.01 }])).toContain('FENSTER-GALERIE:nf');
    expect(codes(BASE, [{ op: 'room.set', id: 'r18', type: 'SCHLAFEN' }])).toContain('FENSTER-GALERIE:f8');
    // Küche an der Galerie: kein Befund
    expect(codes(BASE, [{ op: 'window.add', id: 'nf', wallId: 'w14', t: 1.875, width: 1.01 }]).filter((c) => c.startsWith('FENSTER-GALERIE'))).toEqual([]);
    expect(codes(BASE, [{ op: 'window.move', id: 'f8', t: 6.5 }]).filter((c) => c.startsWith('FENSTER-GALERIE'))).toEqual([]);
  });
  it('RAUM-RETTUNGSFENSTER: die Bearbeitung nimmt der Wohnung das letzte Rettungsfenster (nach Landesrecht)', () => {
    const p = part0(BASE);
    // Wohnung u1: Schlafraumfenster f2 (2,01 × 1,385) und Balkontür f3 erfüllen 0,90 × 1,20 m licht
    expect(isRescueWindow(p.windows.find((f) => f.id === 'f2')!, rescueLaw('SN'))).toBe(true);
    const lose: PlanOp[] = [{ op: 'room.set', id: 'r6', type: 'ABSTELL' }, { op: 'window.resize', id: 'f2', width: 0.885 }];
    expect(codes(BASE, lose, 'SN')).toContain('RAUM-RETTUNGSFENSTER:r5');
    // ohne Land: MBO (gleiche Maße wie SN); Bayern 0,60 × 1,00 m: 0,885 m Rohbau reichen
    expect(codes(BASE, lose)).toContain('RAUM-RETTUNGSFENSTER:r5');
    expect(codes(BASE, lose, 'BY').filter((c) => c.startsWith('RAUM-RETTUNGSFENSTER'))).toEqual([]);
    // Brüstung angehoben bzw. entfernt
    expect(codes(BASE, [{ op: 'room.set', id: 'r6', type: 'ABSTELL' }, { op: 'window.set', id: 'f2', sill: 1.3 }], 'SN')).toContain('RAUM-RETTUNGSFENSTER:r5');
    expect(codes(BASE, [{ op: 'room.set', id: 'r6', type: 'ABSTELL' }, { op: 'window.remove', id: 'f2' }], 'SN')).toContain('RAUM-RETTUNGSFENSTER:r5');
    // ein Rettungsfenster bleibt (Balkontür): kein Befund
    expect(codes(BASE, [{ op: 'window.resize', id: 'f2', width: 0.885 }], 'SN').filter((c) => c.startsWith('RAUM-RETTUNGSFENSTER'))).toEqual([]);
  });
});

describe('Altplan ohne facade: wie bisher', () => {
  it('Galeriewand (Brüstungswand) trägt keine neuen Fenster, Brandwand nur über die Näherung, keine Fassadenbefunde', () => {
    expect(applyPlanOps(OLD, [{ op: 'window.add', id: 'nf', wallId: 'w14', t: 1.875, width: 1.01 }]).skipped).toBe(1);
    expect(placeNewWindow(part0(OLD), OLD.units, 'r18')?.wallId).not.toBe('w17');
    expect(applyPlanOps(OLD, [{ op: 'window.set', id: 'f8', sill: 0.5 }]).skipped).toBe(0);
    expect(codes(OLD, [{ op: 'room.set', id: 'r18', type: 'SCHLAFEN' }]).filter((c) => c.startsWith('FENSTER-GALERIE'))).toEqual([]);
    const split: PlanOp[] = [{ op: 'room.set', id: 'r4', type: 'WOHNEN' }, { op: 'wall.draw', id: 'nw', a: [0.35, 7.6], b: [3.9, 7.6] }];
    expect(applyPlanOps(OLD, split).parts![0]!.windows.filter((f) => f.wallId === 'w14')).toEqual([]);
  });
});

// DTO 35: die Wand zwischen Wohnung und Laubengang ist eine Außenwand (`aussen` + facade 'galerie'); DTO 34 lieferte sie als Brüstung –
// parseFpModel liest solche Pläne als Außenwand, die gespeicherten Daten bleiben, wie sie sind.
describe('Galeriewand als Außenwand (DTO 35)', () => {
  const GAL = ['w14', 'w15', 'w16', 'w17'];
  /** derselbe Plan, wie der Generator ihn ab DTO 35 liefert */
  const NEW: FpVariant = { ...BASE, model: (BASE.model as FpModel[]).map((p) => ({ ...p, walls: p.walls.map((w) => (w.facade === 'galerie' ? { ...w, kind: 'aussen' as const } : w)) })) };
  const parsed = (v: FpVariant): FpModel => parseFpModel(v)![0]!;

  it('parseFpModel: DTO 34 → Außenwand mit Galerie, Brüstungen und Altpläne ohne facade bleiben; Eingabe unverändert, Ergebnis stabil', () => {
    const p = parsed(BASE);
    expect(p.walls.filter((w) => GAL.includes(w.id)).map((w) => `${w.kind}/${w.facade}`)).toEqual(Array(4).fill('aussen/galerie'));
    expect(p.walls.filter((w) => w.kind === 'bruestung').map((w) => w.id)).toEqual(['w3', 'w6', 'w8', 'w11']);
    expect(part0(BASE).walls.find((w) => w.id === 'w14')!.kind).toBe('bruestung');
    expect(parseFpModel(BASE)).toBe(parseFpModel(BASE));
    // ohne Kern und Schächte ist das Ergebnis die Eingabe selbst; mit Kern kommen nur die Sperrflächen dazu (keepOut), die Wände bleiben
    expect(parseFpModel({ model: NEW.model })).toBe(NEW.model);
    expect(parseFpModel(NEW)).toBe(parseFpModel(NEW));
    expect(parsed(NEW).walls).toBe(part0(NEW).walls);
    expect(part0(NEW).keepOut).toBeUndefined();
    expect(parsed(NEW)).toEqual(p);
    expect(parsed(OLD).walls.find((w) => w.id === 'w14')!.kind).toBe('bruestung');
  });

  it('DTO 34 und 35 rechnen gleich (Fenster, Galerieregeln, Wände, Befunde)', () => {
    const seqs: PlanOp[][] = [
      [{ op: 'window.add', id: 'nf', wallId: 'w14', t: 1.875, width: 1.01, sill: 0.5 }],
      [{ op: 'room.set', id: 'r4', type: 'WOHNEN' }, { op: 'wall.draw', id: 'nw', a: [0.35, 7.6], b: [3.9, 7.6] }],
      [{ op: 'room.set', id: 'r18', type: 'SCHLAFEN' }, { op: 'window.move', id: 'f8', t: 6.5 }],
      [{ op: 'wall.move', id: 'w28', delta: 0.3 }, { op: 'wall.remove', id: 'w14' }]
    ];
    for (const ops of seqs) {
      const a = applyPlanOps(BASE, ops), b = applyPlanOps(NEW, ops);
      expect(b.skipped, JSON.stringify(ops)).toBe(a.skipped);
      expect(b.parts, JSON.stringify(ops)).toEqual(a.parts);
      expect(codes(NEW, ops), JSON.stringify(ops)).toEqual(codes(BASE, ops));
    }
  });

  it('wie eine Außenwand: nicht löschbar, fest bzw. Knoten nur längs der Galerie, keine Brandwand', () => {
    const p = parsed(NEW);
    for (const id of GAL) expect(isRemovableWall(p, id)).toBe(false);
    expect(applyPlanOps(NEW, [{ op: 'wall.remove', id: 'w14' }]).skipped).toBe(1);
    // Knoten zwischen w14 und w15 (Trennwand w18 stößt an): gleitet längs der Galerie
    const { g } = graphAndFaces(p.walls as never);
    const node = [...g.nodes.values()].find((n) => Math.hypot(n.p[0] - 7.75, n.p[1] - 8.65) < 1e-3)!;
    const lock = nodeLock(p, g, node.id);
    expect(lock.movable).toBe(true);
    expect(Math.abs(lock.slide!.d[1])).toBeLessThan(1e-9);
    // Galeriewand ohne Öffnungen ist keine Brandwand (w15 trägt die Tür d7 – ohne sie wäre die Näherung „Außenwand ohne Öffnung“)
    const bare = { ...p, doors: p.doors.filter((d) => d.wallId !== 'w15') };
    expect(isFirewall(bare, p.walls.find((w) => w.id === 'w15')!)).toBe(false);
    expect(nodeLock(bare, g, node.id).movable).toBe(true);
  });

  it('isFirewall liest facade: nowindows immer, galerie nie, ohne Angabe die Näherung (Altpläne)', () => {
    const p = parsed(NEW);
    const w2 = p.walls.find((w) => w.id === 'w2')!, w1 = p.walls.find((w) => w.id === 'w1')!;
    expect(isFirewall(p, w2)).toBe(true);
    // Fassade ohne Fenster bleibt Brandwand, auch wenn eine Öffnung darauf läge
    expect(isFirewall({ ...p, windows: [...p.windows, { ...p.windows[0]!, id: 'x', wallId: 'w2' }] }, w2)).toBe(true);
    // Altplan: Näherung
    const { facade: _f, ...w2old } = w2;
    expect(isFirewall(p, w2old)).toBe(true);
    expect(isFirewall({ ...p, windows: [...p.windows, { ...p.windows[0]!, id: 'x', wallId: 'w2' }] }, w2old)).toBe(false);
    expect(isFirewall(p, w1)).toBe(p.windows.every((f) => f.wallId !== 'w1') && p.doors.every((d) => d.wallId !== 'w1') && p.balconies.every((b) => b.facadeWallId !== 'w1'));
    expect(isFirewall(p, { ...w1, facade: 'galerie' })).toBe(false);
  });

  it('Innenseite der Galeriewand = Wohnungsseite (nicht der näher liegende Galerieraum); Eckpfeiler an einer Galerieecke 0,49 m', () => {
    const p = parsed(NEW);
    // Achse a → b nach Osten, Galerie im Norden (links), Wohnungen im Süden
    for (const id of GAL) expect(wallInside(p, p.walls.find((w) => w.id === id)!)).toBe(-1);
    // Galerieecke: die Kernwand w19 am Ostende von w15 als Galeriewand (Laubengang knickt nach Süden) – Außenecke der Wohnung
    const corner: FpModel = { ...p, walls: p.walls.map((w) => (w.id === 'w19' ? { ...w, kind: 'aussen' as const, facade: 'galerie' as const } : w)) };
    const len = 4.875;
    const slots = windowSlots(corner, 'w15', new Set());
    expect(slots.at(-1)![1]).toBeCloseTo(len - WINDOW_CORNER_M, 6);
    // Gegenprobe: an der Kernwand der Pfeiler
    expect(windowSlots(p, 'w15', new Set()).at(-1)![1]).toBeCloseTo(len - WINDOW_PIER_M, 6);
  });
});
