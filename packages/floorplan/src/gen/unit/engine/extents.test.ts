/**
 * Memo der Mindestausdehnungen je Parametersatz (Prüfung 15.11.2026, Laubengang Leipziger Zone 10 m): die Reserve einer
 * schiefen Ecke (skewRoomMinScale) darf die Ausdehnungen späterer Blöcke im selben Rechenprozess nicht vergrößern.
 */
import { describe, expect, it } from 'vitest';
import { resolveProjectOptions } from '@/core/options';
import { makeProfileView } from '../../../../test/fixtures/builders';
import { HAND_LIBRARY } from '../library';
import { compilePattern, extentsOf } from './extents';
import { unitParams } from './params';

describe('extentsOf', () => {
  it('hängt vom Parametersatz ab, nicht von der Reihenfolge der Aufrufe', () => {
    const P = makeProfileView('SN');
    const plain = unitParams(P, resolveProjectOptions(undefined));
    const skew = unitParams(P, resolveProjectOptions({ skewRoomMinScale: 1.1 }));
    const p = HAND_LIBRARY.find((x) => x.id === 'LG-2Zi-a')!;
    const cp = compilePattern(p);
    // zuerst die schiefe Ecke, danach der gerade Abschnitt – wie im Rechenprozess des Servers
    const eSkew = extentsOf(cp, p.axiom, skew, 2);
    const ePlain = extentsOf(cp, p.axiom, plain, 2);
    expect(eSkew.mx + eSkew.my).toBeGreaterThan(ePlain.mx + ePlain.my);
    // gleiche Werte wie ein kalter Aufruf mit frisch kompiliertem Muster (eigenes Memo)
    const cold = extentsOf({ ...cp }, p.axiom, plain, 2);
    expect(ePlain).toEqual(cold);
  });
});
