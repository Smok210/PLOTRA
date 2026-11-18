// Bewegungsflächen im Editor (Dok. 58) auf einem echten Plan: Staging 18.11., Neustadt 848/a, Abschnitt 1 (Generator, DTO 31).
// - unbearbeitet: welche Normabweichungen der Generator hat (Zahl und Regeln fest, damit Änderungen auffallen)
// - Bearbeitung: Schrank vor das Bett → Fehler am Bett mit fehlendem Maß, Einblendung rot; kein harter Stopp (Lage bleibt)
// - Raumgrößen melden keinen Fehler mehr
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { checkClearances } from '@plotra/engine/clearances';
import { applyPlanOps, checkPlanEdit, type PlanOp } from './planEdit';
import { clearanceShapes } from './planClearanceView';
import type { FpModel, FpVariant } from './floorPlanDto';

const v = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-staging-848a.json', import.meta.url), 'utf8')) as FpVariant;
const part = (v.model as FpModel[])[0]!;

describe('generierter Plan 848/a', () => {
  it('unbearbeitet: 3 Fehler bei 40 Hauptmöbeln (Küche–Esstisch 1,20 m, Esstisch–Sofa 0,70 m), Rest Hinweise', () => {
    const fs = checkClearances(part);
    const errors = fs.filter((f) => f.severity === 'error');
    expect(errors.map((f) => `${f.code}:${part.furniture.find((x) => x.id === f.id)!.type}`).sort()).toEqual(['MOEBEL-BEWEGUNG:esstisch', 'MOEBEL-BEWEGUNG:kuechenzeile', 'MOEBEL-BEWEGUNG:kuechenzeile']);
    expect(fs.filter((f) => f.severity === 'hint').every((f) => f.code === 'MOEBEL-BEWEGUNG-EMPF')).toBe(true);
    // barrierefrei verlangt deutlich mehr
    expect(checkClearances(part, { mode: 'BF' }).filter((f) => f.severity === 'error').length).toBeGreaterThan(errors.length);
  });

  it('ohne Bearbeitung meldet der Editor nichts (die Abweichungen des Generators stehen in der Server-Prüfung als „schon im Plan“)', () => {
    expect(checkPlanEdit(applyPlanOps(v, []), [])).toEqual([]);
  });
});

describe('Bearbeitung: Schrank vor das Bett', () => {
  const bed = part.furniture.find((f) => f.id === 'm5')!;
  // Kleiderschrank m6 (2,40 m) 0,30 m vor das Fußende des Doppelbetts, Rückseite zum Bett
  const op: PlanOp = { op: 'furniture.move', id: 'm6', t: bed.t, offset: bed.offset + bed.d + 0.3, rotation: bed.rotation, refWallId: bed.refWallId };

  it('Fehler am Bett mit fehlendem Maß und Fundstelle; das Möbel bleibt, wo es abgelegt wurde (kein harter Stopp)', () => {
    const res = applyPlanOps(v, [op]);
    expect(res.parts![0]!.furniture.find((f) => f.id === 'm6')).toMatchObject({ t: op.t, offset: op.offset });
    const issues = checkPlanEdit(res, [op]);
    const atBed = issues.find((i) => i.code === 'MOEBEL-BEWEGUNG' && i.id === 'm5');
    expect(atBed).toMatchObject({ other: 'm6', severity: 'error', params: { missing: 40, need: 70 } });
    expect(atBed!.params!.src).toContain('Raumpilot');
    expect(atBed!.message_de).toContain('fehlen 40 cm');
    expect(issues.some((i) => (i.code as string) === 'RAUM-KLEIN' || (i.code as string) === 'MOEBEL-UEBERLAPPT')).toBe(false);
  });

  it('Einblendung: gewählt zeigt Schrank und die verkürzte Fläche des Betts rot; beim Ziehen auch die Flächen der Nachbarn', () => {
    const p = applyPlanOps(v, [op]).parts![0]!;
    const sel = clearanceShapes(p, 'm6', 'standard', false);
    expect(sel.filter((s) => s.owner === 'm6').map((s) => s.tone)).toEqual(['own']);
    const red = sel.filter((s) => s.owner === 'm5' && s.tone === 'error');
    expect(red.map((s) => s.cm)).toEqual([40]);
    const drag = clearanceShapes(p, 'm6', 'standard', true);
    expect(drag.length).toBeGreaterThanOrEqual(sel.length);
    expect(drag.filter((s) => s.owner === 'm5').length).toBeGreaterThanOrEqual(2);
  });

  it('weit genug weg (0,80 m): kein Fehler, nur der Hinweis auf die Empfehlung 0,90 m', () => {
    const far: PlanOp = { ...op, offset: bed.offset + bed.d + 0.8 } as PlanOp;
    const issues = checkPlanEdit(applyPlanOps(v, [far]), [far]).filter((i) => i.id === 'm5');
    expect(issues.map((i) => `${i.code}:${i.severity}`)).toEqual(['MOEBEL-BEWEGUNG-EMPF:hint']);
  });
});

describe('Raumgrößen', () => {
  it('Wand so verschoben, dass ein Raum sehr klein wird: kein Raumgrößen-Befund mehr', () => {
    const inner = part.walls.find((w) => w.kind === 'innen' && w.roomLeft && w.roomRight)!;
    for (const delta of [-1.5, 1.5]) {
      const ops: PlanOp[] = [{ op: 'wall.move', id: inner.id, delta }];
      const issues = checkPlanEdit(applyPlanOps(v, ops), ops);
      expect(issues.some((i) => (i.code as string) === 'RAUM-KLEIN')).toBe(false);
    }
  });
});
