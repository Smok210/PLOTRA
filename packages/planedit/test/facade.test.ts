// Fassaden im Editor (planFacade.ts, DTO 34): Galerie (Laubengang) und Fassaden ohne Fenster aus model.walls[].facade, Rettungsfenster
// je Wohnung. Fixture: Laubengang 30 × 10,5 m aus dem Generator (Galerie im Norden: w14–w17, Ostgiebel als Brandwand: w2/w4 nowindows).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyPlanOps, checkPlanEdit, parseFpModel, type FpModel, type FpVariant, type PlanOp } from '../src/index.js';
import { placeNewWindow } from '../src/planOpening.js';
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
