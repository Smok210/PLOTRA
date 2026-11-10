/**
 * Paritätstest Pipeline ↔ App (design/strategie-engine.md §13.3): eigene synthetische Polygone aus
 * test/fixtures/situations-parity.json (erzeugt von datapipeline/tools/situations_parity.py, nachgerechnet von
 * datapipeline/tests/test_situations_parity.py). Verlangt gleiche Umrissklasse, Lage, Winkel- und Bogenzählungen und
 * gleiche Kennzahlen (1e-6). Kein Schweizer Plan.
 */
import { describe, expect, it } from 'vitest';
import fixture from '../../../test/fixtures/situations-parity.json';
import {
  SITUATION_BINS, SITUATION_FACADE, SITUATION_GEOMETRY, binLabel, buildingShape, dominantAngle, exposedSides, facadePattern, geometryClass, lageOf,
  orientPoly, outlineForm, outlineShape, type Pt,
} from './polygon';

interface OutlineCase { id: string; outer: number[][]; holes?: number[][][]; expected: Record<string, unknown> }
const F = fixture as unknown as {
  geometry: Record<string, unknown>; facade: Record<string, unknown>; bins: Record<string, unknown>;
  outlines: OutlineCase[]; sides: { on: number[]; pattern: string; lage: string }[];
  exposure: { fac: number[]; extent: [number, number]; on: number[] }[];
  binCases: { feature: 'depth_m' | 'frontage_m'; v: number; label: string }[];
};
const close = (a: unknown, b: unknown) => expect(a as number).toBeCloseTo(b as number, 6);

describe('Parität situations.py ↔ gen/strategy/polygon.ts', () => {
  it('gleiche Schwellen wie config/situations.yaml', () => {
    expect({ ...SITUATION_GEOMETRY, curve_turn_deg: [...SITUATION_GEOMETRY.curve_turn_deg] }).toEqual(F.geometry);
    expect({ ...SITUATION_FACADE }).toEqual(F.facade);
    expect({ depth_m: [...SITUATION_BINS.depth_m], frontage_m: [...SITUATION_BINS.frontage_m], depthLabels: [...SITUATION_BINS.depthLabels], frontLabels: [...SITUATION_BINS.frontLabels] }).toEqual(F.bins);
  });

  for (const c of F.outlines) {
    it(`Umriss ${c.id}`, () => {
      const poly = { outer: c.outer as unknown as Pt[], holes: (c.holes ?? []) as unknown as Pt[][] };
      const o = orientPoly(poly);
      const theta = dominantAngle([o.outer, ...o.holes]);
      const e = c.expected;
      close(theta, e['theta']);
      const s = outlineShape(poly, theta);
      close(s.rectShare, e['rect_share']);
      close(s.rectShareSkew, e['rect_share_skew']);
      close(s.maxObliqueM, e['max_oblique_m']);
      close(s.mrrShortM, e['mrr_short_m']);
      close(s.mrrLongM, e['mrr_long_m']);
      close(s.mrrFill, e['mrr_fill']);
      close(s.bboxWM, e['bbox_w_m']);
      close(s.bboxDM, e['bbox_d_m']);
      close(s.gridFill, e['grid_fill']);
      close(s.curvedLenM, e['curved_len_m']);
      close(s.perimeterM, e['perimeter_m']);
      expect(s.curveMids.length).toBe(e['n_curves']);
      expect([s.nAcuteSig, s.nObtuseSig, s.nReflexObtuseSig, s.nReflexAcuteSig, s.nNotch, s.nReflexRight, s.nHoles]).toEqual(
        [e['n_acute_sig'], e['n_obtuse_sig'], e['n_reflex_obtuse_sig'], e['n_reflex_acute_sig'], e['n_notch'], e['n_reflex_right'], e['n_holes']],
      );
      const sp = s.specials.map((x) => [x.kind, Math.round(x.angleDeg * 1000) / 1000] as [string, number]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
      const want = e['specials'] as [string, number][];
      expect(sp.map((x) => x[0])).toEqual(want.map((x) => x[0]));
      sp.forEach((x, i) => expect(x[1]).toBeCloseTo((want[i] as [string, number])[1], 2));
      const g = geometryClass(s);
      expect(g).toBe(e['geometry_class']);
      expect(geometryClass(s, false)).toBe(e['geometry_class_inner_curve']);
      expect(outlineForm(s, g)).toBe(e['outline_form']);
      expect(buildingShape(s, g)).toBe(e['building_shape']);
    });
  }

  it('Fassadenmuster und Lage', () => {
    for (const c of F.sides) {
      const p = facadePattern(c.on);
      expect(p).toBe(c.pattern);
      expect(lageOf(p)).toBe(c.lage);
    }
  });

  it('belegte Fassadenseiten (side_exposure)', () => {
    for (const c of F.exposure) expect(exposedSides(c.fac, c.extent)).toEqual(c.on);
  });

  it('Tiefen- und Frontklassen (bin_label)', () => {
    for (const c of F.binCases) {
      const [edges, labels] = c.feature === 'depth_m' ? [SITUATION_BINS.depth_m, SITUATION_BINS.depthLabels] : [SITUATION_BINS.frontage_m, SITUATION_BINS.frontLabels];
      expect(binLabel(c.v, edges, labels)).toBe(c.label);
    }
  });
});
