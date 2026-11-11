import { describe, expect, it } from 'vitest';
import type { UnitPattern } from '@/model';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../../../../test/fixtures/builders';
import { benchMatrix, derivability } from './derivability';
import {
  buildFeasibilityTable,
  feasible,
  feasibilityCellKey,
  indexFeasibilityTable,
  variantsOfFieldKind,
} from './feasibilityTable';
import { HAND_LIBRARY, LIBRARY } from './index';

const P = makeProfileView('SN');
const CERT = certifyLibrary(LIBRARY, makeRulesJson(), P);

// A small, fast library (a few hand patterns that the bench proves derivable in derivability.test.ts). Building the
// full table over LIBRARY is the job of the gated feasibilityTable.build.test.ts; here we only need agreement.
const SMALL = ['LG-1Zi-a', 'LG-2Zi-a', 'Z2-3Zi-KERN-a', 'PH-4Zi-ECK-a'].map((id) => HAND_LIBRARY.find((p) => p.id === id) as UnitPattern);

describe('Machbarkeitstabelle: Feldzuordnung', () => {
  it('ordnet Feldart auf Prüfstand-Varianten zu', () => {
    expect(variantsOfFieldKind('dual')).toEqual(['dual', 'laubengang']);
    expect(variantsOfFieldKind('L')).toEqual(['L-dual', 'L-head', 'L-corner', 'L-single']);
    expect(variantsOfFieldKind('point')).toEqual(['corner']);
    expect(variantsOfFieldKind('corner')).toEqual(['corner']); // variant name == slot kind name → the variant
    expect(variantsOfFieldKind('L-dual')).toEqual(['L-dual']);
  });
});

describe('Machbarkeitstabelle: Determinismus', () => {
  it('buildFeasibilityTable ist deterministisch (gleiche Eingabe → gleiche Ausgabe)', () => {
    const a = buildFeasibilityTable(SMALL, CERT, P, { libraryVersion: 'test', profile: 'SN/standard' });
    const b = buildFeasibilityTable(SMALL, CERT, P, { libraryVersion: 'test', profile: 'SN/standard' });
    expect(a).toEqual(b);
    expect(a.cells.map((c) => c.key)).toEqual([...a.cells.map((c) => c.key)].sort());
  });

  it('enthält jede Prüfstand-Zelle genau einmal', () => {
    const a = buildFeasibilityTable(SMALL, CERT, P, { libraryVersion: 'test', profile: 'SN/standard' });
    expect(new Set(a.cells.map((c) => c.key)).size).toBe(a.cells.length);
  });
});

describe('Machbarkeitstabelle: feasible(...) stimmt mit dem Prüfstand überein', () => {
  const table = buildFeasibilityTable(SMALL, CERT, P, { libraryVersion: 'test', profile: 'SN/standard' });
  const index = indexFeasibilityTable(table);

  it('ableitbare Prüfstand-Zelle ⇒ feasible.ok = true, Kosten = bester Prüfstand-Wert', () => {
    // take a derivable cell found directly from the bench for one of the SMALL patterns
    const p = HAND_LIBRARY.find((x) => x.id === 'LG-2Zi-a') as UnitPattern;
    const r = derivability(p, CERT, P);
    const cell = r.cells.find((c) => c.derived && c.cost !== null)!;
    expect(cell).toBeDefined();

    const res = feasible('2Zi', cell.variant, cell.W / 1000, cell.D / 1000, index);
    expect(res.ok).toBe(true);
    expect(res.share).toBeGreaterThan(0);
    // the table cell for exactly this (variant, W, D) aggregates the shaft/notch sub-contexts; its cost is the min of
    // the derived sub-contexts, hence ≤ this single sub-context's cost
    expect(res.cost).toBeLessThanOrEqual(cell.cost!);
    expect(res.cost).toBeGreaterThan(0);

    // and it equals the stored cell's figures directly
    const stored = table.cells.find((c) => c.key === feasibilityCellKey('2Zi', cell.variant, cell.W, cell.D))!;
    expect(stored.ok).toBe(true);
    expect(res.cost).toBe(stored.cost);
  });

  it('nicht abgedeckte Feldart/Größe ⇒ feasible.ok = false, Kosten = Infinity', () => {
    // 5Zi is not in SMALL, so no cell derives; a corner field for 5Zi must be infeasible here
    const res = feasible('5Zi', 'corner', 12.0, 11.5, index);
    expect(res.ok).toBe(false);
    expect(res.cost).toBe(Infinity);
    expect(res.share).toBe(0);
  });

  it('snappt Breite/Tiefe auf den nächsten Prüfstand-Eimer', () => {
    const p = HAND_LIBRARY.find((x) => x.id === 'LG-2Zi-a') as UnitPattern;
    const r = derivability(p, CERT, P);
    const cell = r.cells.find((c) => c.derived)!;
    // an off-grid size near the derivable cell snaps to it
    const res = feasible('2Zi', cell.variant, cell.W / 1000 + 0.06, cell.D / 1000 - 0.07, index);
    const exact = feasible('2Zi', cell.variant, cell.W / 1000, cell.D / 1000, index);
    expect(res).toEqual(exact);
  });

  it('Feldart als Slot-Art nimmt die beste der zugehörigen Varianten', () => {
    // 'dual' covers variants 'dual' and 'laubengang'; the result's ok is the OR, share the max
    const p = HAND_LIBRARY.find((x) => x.id === 'LG-2Zi-a') as UnitPattern;
    const r = derivability(p, CERT, P);
    const cell = r.cells.find((c) => c.derived && (c.variant === 'dual' || c.variant === 'laubengang'))!;
    if (!cell) return;
    const viaKind = feasible('2Zi', 'dual', cell.W / 1000, cell.D / 1000, index);
    const viaVariant = feasible('2Zi', cell.variant, cell.W / 1000, cell.D / 1000, index);
    expect(viaKind.ok).toBe(true);
    expect(viaKind.share).toBeGreaterThanOrEqual(viaVariant.share);
  });
});

describe('Machbarkeitstabelle: ausgeliefertes Artefakt (committed feasibility.json)', () => {
  it('feasible(...) ohne Tabelle liest das committete Artefakt und findet eine bekannte ok-Zelle', () => {
    // 1Zi corner 5,0 × 10,0 m is feasible in the built artifact (sample cell of the standard library)
    const res = feasible('1Zi', 'corner', 5.0, 10.0);
    expect(res.ok).toBe(true);
    expect(res.cost).toBeGreaterThan(0);
    expect(res.cost).toBeLessThan(Infinity);
    expect(res.share).toBeGreaterThan(0);
  });
});

describe('Machbarkeitstabelle: Prüfstand bleibt die Wahrheit', () => {
  it('jede ok-Zelle hat ≥1 abgeleiteten Sub-Kontext, jede nicht-ok-Zelle keinen', () => {
    const table = buildFeasibilityTable(SMALL, CERT, P, { libraryVersion: 'test', profile: 'SN/standard' });
    for (const c of table.cells) {
      expect(c.ok).toBe(c.derivedCtx > 0);
      expect(c.derivedCtx).toBeLessThanOrEqual(c.applicableCtx);
      if (c.ok) expect(c.cost).not.toBeNull();
      else expect(c.cost).toBeNull();
      // sub-context count matches the bench matrix for this (unitType, variant, W, D)
      const subs = benchMatrix(c.unitType, c.variant).filter((b) => b.W === c.wMm && b.D === c.dMm).length;
      expect(c.applicableCtx).toBeLessThanOrEqual(subs);
    }
  });
});
