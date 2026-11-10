/**
 * Schnelle Tests der Benchmark-Hilfen (laufen in `npm test`; der Benchmark selbst nur mit BKG_REALISM=1):
 * Verteilungsabstände gegen Quantil-Referenzen, DE-Skalierung (gleich der Python-Referenz), Geometrie,
 * Vergleichsform der Graphen und – falls vorhanden – die Konsistenz mit `research/derived/`.
 */
import { describe, expect, it } from 'vitest';
import { type UnitGraphJson, unitGraphToInstance } from '@/graph';
import { makeProfileView, makeRulesJson } from '../fixtures/builders';
import { canonicalJson } from './benchmark';
import { netDe, programmeFromTemplate, programmeMinArea, scaleFromPriors, scaleTwoStep } from './deScaling';
import { mrrSides, normaliseKitchen, polygonRectDistance, wlHashOf } from './extract';
import { loadReference, referenceAvailable, ZI_KEYS } from './reference';
import { censorAt, cdfFromQuantiles, cdfLeft, cdfRight, ksDistance, mixture, outsideP10P90, quantile, sampleQuantiles, scaleQuantiles, wasserstein1 } from './stats';

/** U(0, 10) als Quantile: die linear verlängerten Ränder treffen genau 0 und 10. */
const U10 = { n: 100, p10: 1, p25: 2.5, p50: 5, p75: 7.5, p90: 9 };

describe('stats: Referenz aus Quantilen', () => {
  it('CDF durch die Quantile mit linearen Rändern', () => {
    const c = cdfFromQuantiles(U10);
    expect(c.xs[0]).toBeCloseTo(0, 12);
    expect(c.xs[c.xs.length - 1]).toBeCloseTo(10, 12);
    expect(cdfRight(c, 5)).toBeCloseTo(0.5, 12);
    expect(cdfRight(c, 2)).toBeCloseTo(0.2, 12);
    expect(cdfRight(c, -1)).toBe(0);
    expect(cdfRight(c, 11)).toBe(1);
    expect(cdfLeft(c, 7.5)).toBeCloseTo(0.75, 12);
    // Rand nie unter 0 m²
    expect(cdfFromQuantiles({ n: 5, p10: 0.1, p25: 1, p50: 2, p75: 3, p90: 4 }).xs[0]).toBe(0);
    expect(() => cdfFromQuantiles({ n: 5, p10: 3, p25: 2, p50: 4, p75: 5, p90: 6 })).toThrow();
  });

  it('D_KS und W₁ exakt für eine Punktmasse und eine gleichmäßige Stichprobe', () => {
    const c = cdfFromQuantiles(U10);
    expect(ksDistance([5], c)).toBeCloseTo(0.5, 12);
    expect(wasserstein1([5], c)).toBeCloseTo(2.5, 12); // ∫0^5 x/10 + ∫5^10 (1 − x/10)
    const even = Array.from({ length: 100 }, (_, i) => 0.05 + i * 0.1);
    expect(ksDistance(even, c)).toBeCloseTo(0.005, 9);
    expect(wasserstein1(even, c)).toBeCloseTo(0.025, 9);
    // Verschiebung um 1: W₁ = 1, D_KS = 0,1
    const shifted = even.map((x) => x + 1);
    expect(wasserstein1(shifted, c)).toBeCloseTo(1, 6);
    expect(ksDistance(shifted, c)).toBeCloseTo(0.105, 9);
    expect(ksDistance([], c)).toBeNull();
    expect(wasserstein1([], c)).toBeNull();
  });

  it('Abschneiden an der Mindestfläche (Fixer-Runde 1): Masse unter min liegt auf min, D_KS ohne Untergrenze', () => {
    const c = cdfFromQuantiles(U10); // U(0, 10)
    const k = censorAt(c, 4);
    expect(cdfLeft(k, 4)).toBe(0);
    expect(cdfRight(k, 4)).toBeCloseTo(0.4, 12);
    expect(cdfRight(k, 7.5)).toBeCloseTo(0.75, 12);
    expect(cdfRight(k, 3.99)).toBe(0);
    // a sample that is exactly the censored reference: all mass at ≥ min
    const sample = Array.from({ length: 1000 }, (_, i) => Math.max(4, (i + 0.5) / 100));
    expect(ksDistance(sample, k)).toBeLessThan(0.01);
    // against the uncensored reference the floor F(min) = 0,4 remains
    expect(ksDistance(sample, c)).toBeGreaterThanOrEqual(0.4 - 1e-9);
    // min below the support: unchanged; above: point mass
    expect(censorAt(c, -1)).toBe(c);
    expect(censorAt(c, 11)).toEqual({ xs: [11, 11], ys: [0, 1] });
  });

  it('Mischung zweier Referenzen und Skalierung', () => {
    const a = cdfFromQuantiles(U10);
    const b = cdfFromQuantiles(scaleQuantiles(U10, 2)); // U(0, 20)
    expect(ksDistance([10], mixture([{ cdf: a, w: 1 }, { cdf: b, w: 1 }]))).toBeCloseTo(0.75, 12);
    expect(cdfRight(b, 10)).toBeCloseTo(0.5, 12);
    expect(() => mixture([{ cdf: a, w: 0 }])).toThrow();
  });

  it('Quantile und Anteile außerhalb p10–p90', () => {
    expect(quantile([1, 2, 3, 4, 5], 0.1)).toBeCloseTo(1.4, 12); // wie numpy „linear“ (Python-Test test_quantiles_and_p1_threshold)
    expect(sampleQuantiles([4, 1, 3, 2, 5])?.p50).toBe(3);
    const o = outsideP10P90([{ sample: [0.5, 5, 9.5, 10], q: U10 }]);
    expect(o).toEqual({ n: 4, below: 0.25, above: 0.5, outside: 0.75 });
    expect(outsideP10P90([{ sample: [], q: U10 }])).toBeNull();
  });
});

describe('deScaling: gleich der Python-Referenz (datapipeline/tests/test_priors.py)', () => {
  const MIN = { SCHLAFEN: 14, ZIMMER: 10, WOHNEN: 14, KUECHE: 6, DIELE: 3, FLUR: 0, BAD: 3.8, WC: 2, ABSTELL: 1 };
  const PROG3 = { SCHLAFEN: 1, ZIMMER: 1, WOHNEN: 1, KUECHE: 1, DIELE: 1, BAD: 1, ABSTELL: 1 };
  const P50 = { SCHLAFEN: 15, ZIMMER: 12 };
  const P90 = { SCHLAFEN: 18, ZIMMER: 15 };
  const SH = { WOHNEN: 0.3, KUECHE: 0.1, DIELE: 0.1, BAD: 0.06, ABSTELL: 0.04 };

  it('Handrechnung: net 72 − ¼·8 = 70, Individualräume fest, Rest 43 normiert', () => {
    const net = netDe(72, 8);
    expect(net).toBeCloseTo(70, 12);
    const r = scaleTwoStep(3, net, PROG3, P50, SH, MIN, P90);
    expect(r.rooms.SCHLAFEN?.targetM2).toBeCloseTo(15, 12);
    expect(r.rooms.ZIMMER?.targetM2).toBeCloseTo(12, 12);
    expect(r.remainderM2).toBeCloseTo(43, 12);
    expect(r.rooms.WOHNEN?.weight).toBeCloseTo(0.5, 12);
    expect(r.rooms.WOHNEN?.targetM2).toBeCloseTo(21.5, 12);
    expect(r.rooms.KUECHE?.targetM2).toBeCloseTo(43 / 6, 12);
    expect(r.rooms.BAD?.targetM2).toBeCloseTo(4.3, 12);
    expect(r.rooms.ABSTELL?.targetM2).toBeCloseTo(43 / 15, 12);
    expect(r.sumM2).toBeCloseTo(70, 12);
    expect(r.overshootM2).toBeCloseTo(0, 12);
    expect(r.rooms.SCHLAFEN?.capM2).toBeCloseTo(18, 12);
    expect(r.rooms.ZIMMER?.capM2).toBeCloseTo(15, 12);
  });

  it('Minimum, Überschuss, R ≤ 0 und Gruppen mit mehreren Räumen', () => {
    const tight = scaleTwoStep(3, 40, PROG3, P50, SH, MIN);
    expect(tight.remainderM2).toBeCloseTo(13, 12);
    expect(tight.rooms.WOHNEN?.minBinding).toBe(true);
    expect(tight.overshootM2).toBeGreaterThan(0);
    const neg = scaleTwoStep(3, 25, PROG3, P50, SH, MIN);
    expect(neg.remainderNonPositive).toBe(true);
    for (const [k, v] of Object.entries(neg.rooms)) if (v.stage === 2) expect(v.targetM2).toBe(MIN[k as keyof typeof MIN]);
    const two = scaleTwoStep(4, 85, { ...PROG3, ZIMMER: 2, BAD: 2 }, P50, SH, MIN);
    expect(two.remainderM2).toBeCloseTo(85 - 15 - 24, 12);
    expect(two.rooms.BAD?.targetM2).toBeCloseTo(Math.max(3.8, ((two.rooms.BAD?.weight ?? 0) * two.remainderM2) / 2), 12);
  });

  it('scaleFromPriors liest die Form von priors.json (Deckel der Restgruppe aus der Gruppenfläche)', () => {
    const pri = {
      rooms: { SCHLAFEN: { 3: { areaM2: { p50: 15, p90: 18 } } }, ZIMMER: { 3: { areaM2: { p50: 12, p90: 15 } } } },
      units: { 3: { freisitzM2: { p50: 8 } } },
      deCorrection: { individualTypes: ['SCHLAFEN', 'ZIMMER'], remainderShareP50: { 3: SH }, remainderAreaM2: { 3: { WOHNEN: { p50: 22, p90: 30 } } }, freisitzWoflvFactor: 0.25, capFactorMin: 1.2 },
    };
    const r = scaleFromPriors(pri, 3, PROG3, 72, MIN);
    expect(r.netDeM2).toBeCloseTo(70, 12);
    expect(r.rooms.WOHNEN?.targetM2).toBeCloseTo(21.5, 12);
    expect(r.rooms.WOHNEN?.capM2).toBeCloseTo((21.5 * 30) / 22, 12);
  });

  it('Raumprogramm aus rules.json wie report.py (FLUR erst ab 4 Zi, ESSEN in WOHNEN)', () => {
    const rules = makeRulesJson();
    expect(programmeFromTemplate(rules.unitTemplates['3Zi'].rooms)).toEqual({ DIELE: 1, WOHNEN: 1, KUECHE: 1, SCHLAFEN: 1, ZIMMER: 1, BAD: 1, ABSTELL: 1 });
    expect(programmeFromTemplate(rules.unitTemplates['4Zi'].rooms)).toMatchObject({ FLUR: 1, ZIMMER: 2, WC: 1 });
    expect(programmeFromTemplate(rules.unitTemplates['1Zi'].rooms)).not.toHaveProperty('KOCHNISCHE');
    expect(programmeFromTemplate(rules.unitTemplates['1Zi'].rooms)).toMatchObject({ KUECHE: 1, WOHNEN: 1 });
    expect(programmeMinArea(rules.unitTemplates['1Zi'].rooms, { KUECHE: 6, KOCHNISCHE: 3 }).KUECHE).toBe(3);
    expect(programmeMinArea(rules.unitTemplates['3Zi'].rooms, { KUECHE: 6, KOCHNISCHE: 3 }).KUECHE).toBe(6);
  });
});

describe('extract: Geometrie und Vergleichsform', () => {
  it('MRR-Seiten: Rechteck, L-Form, gedrehtes Quadrat', () => {
    expect(mrrSides([{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 4000 }, { x: 0, y: 4000 }])).toEqual([3000, 4000]);
    const l = mrrSides([{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 1500 }, { x: 1500, y: 1500 }, { x: 1500, y: 4000 }, { x: 0, y: 4000 }]);
    expect(l[0]).toBeCloseTo(4000, 6);
    expect(l[1]).toBeCloseTo(4000, 6);
    const d = mrrSides([{ x: 0, y: -1000 }, { x: 1000, y: 0 }, { x: 0, y: 1000 }, { x: -1000, y: 0 }]);
    expect(d[0]).toBeCloseTo(Math.SQRT2 * 1000, 6);
  });

  it('Abstand Polygon → Rechteck', () => {
    const room = { outer: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 2000 }, { x: 0, y: 2000 }] };
    expect(polygonRectDistance(room, { x0: 3000, y0: 500, x1: 3500, y1: 1750 })).toBe(0);
    expect(polygonRectDistance(room, { x0: 3120, y0: 500, x1: 3620, y1: 1750 })).toBe(120);
    expect(polygonRectDistance(room, { x0: 3300, y0: 2400, x1: 3800, y1: 3650 })).toBe(500);
    expect(polygonRectDistance(room, { x0: 1000, y0: 500, x1: 1500, y1: 1000 })).toBe(0); // innen
    const holed = { ...room, holes: [[{ x: 1000, y: 500 }, { x: 1500, y: 500 }, { x: 1500, y: 1000 }, { x: 1000, y: 1000 }]] };
    expect(polygonRectDistance(holed, { x0: 1100, y0: 600, x1: 1400, y1: 900 })).toBe(100);
  });

  const g3: UnitGraphJson = {
    schema: 'bkgh-unit-graph/1', id: 't', unitType: '3Zi',
    nodes: [
      { id: 'a', type: 'ABSTELL' }, { id: 'b', type: 'BAD' }, { id: 'd', type: 'DIELE' }, { id: 'ext', type: 'EXT' }, { id: 'f', type: 'FREISITZ' },
      { id: 'k+e+w', type: 'WOHNKUECHE' }, { id: 's', type: 'SCHLAFEN' }, { id: 'z1', type: 'ZIMMER' },
    ],
    edges: [
      { a: 'a', b: 'd', kind: 'door' }, { a: 'b', b: 'd', kind: 'door' }, { a: 'd', b: 'ext', kind: 'entrance' }, { a: 'd', b: 'k+e+w', kind: 'open' },
      { a: 'd', b: 's', kind: 'door' }, { a: 'd', b: 'z1', kind: 'door' }, { a: 'f', b: 'k+e+w', kind: 'door' },
    ],
  };

  it('normaliseKitchen teilt die Wohnküche in WOHNEN (e+w) und KUECHE mit open-Kante', () => {
    const n = normaliseKitchen(g3);
    expect(n.nodes.find((x) => x.id === 'e+w')?.type).toBe('WOHNEN');
    expect(n.nodes.find((x) => x.id === 'k')?.type).toBe('KUECHE');
    expect(n.nodes.some((x) => x.type === 'WOHNKUECHE')).toBe(false);
    expect(n.edges).toContainEqual({ a: 'e+w', b: 'k', kind: 'open' });
    expect(n.edges).toContainEqual({ a: 'd', b: 'e+w', kind: 'open' });
    expect(n.edges).toContainEqual({ a: 'e+w', b: 'f', kind: 'door' });
    expect(wlHashOf(n, 'test').wlHash).not.toBe(wlHashOf(g3, 'test').wlHash);
    // 1 Zi: k+w → WOHNEN w + KUECHE k; Küche mit Essplatz (k+e) bleibt
    const one = normaliseKitchen({ ...g3, unitType: '1Zi', nodes: [{ id: 'd', type: 'DIELE' }, { id: 'ext', type: 'EXT' }, { id: 'k+w', type: 'WOHNEN' }], edges: [{ a: 'd', b: 'ext', kind: 'entrance' }, { a: 'd', b: 'k+w', kind: 'door' }] });
    expect(one.nodes.map((x) => `${x.id}:${x.type}`)).toEqual(['d:DIELE', 'ext:EXT', 'k:KUECHE', 'w:WOHNEN']);
    const ke = normaliseKitchen({ ...g3, nodes: [{ id: 'ext', type: 'EXT' }, { id: 'k+e', type: 'KUECHE' }], edges: [{ a: 'ext', b: 'k+e', kind: 'entrance' }] });
    expect(ke.nodes.map((x) => x.id)).toEqual(['ext', 'k+e']);
  });
});

describe('canonicalJson', () => {
  it('sortiert Schlüssel und rundet auf 4 Stellen', () => {
    expect(canonicalJson({ b: 1.23456789, a: [-0, 2], c: undefined })).toBe('{\n "a": [\n  0,\n  2\n ],\n "b": 1.2346\n}\n');
  });
});

describe.skipIf(!referenceAvailable())('Referenz research/derived (SD v3)', () => {
  it('Schema, Quelle, Lizenz; Muster-Hash = WL-Hash der App', () => {
    const ref = loadReference();
    expect(ref.priors.source).toBe('SDv3');
    for (const z of ZI_KEYS) {
      for (const p of (ref.access.patterns[z] ?? []).slice(0, 5)) {
        const g = { schema: 'bkgh-unit-graph/1' as const, id: p.wlHash, unitType: `${z}Zi` as const, nodes: p.canonical.nodes, edges: p.canonical.edges };
        expect(unitGraphToInstance(wlHashOf(g, p.wlHash).json).wlHash, `${z} Zi ${p.wlHash}`).toBe(p.wlHash);
      }
    }
  });

  // RFC 014 E1: Priors ohne Holdout-Standorte (vorher Rest 42,4; WOHNEN 21,0; KUECHE 8,0)
  it('DE-Ziele SN 3 Zi wie im Pipeline-Bericht (net_DE 69,8; Rest 42,3; SCHLAFEN 15,2; WOHNEN 20,9; KUECHE 8,1; DIELE 7,4; BAD 4,0)', () => {
    const ref = loadReference();
    const rules = makeRulesJson();
    const P = makeProfileView('SN');
    const prog = programmeFromTemplate(rules.unitTemplates['3Zi'].rooms);
    const min = Object.fromEntries(Object.keys(prog).map((t) => [t, P.room(t as 'BAD').effMinArea]));
    const r = scaleFromPriors(ref.priors, 3, prog, (rules.unitSizes.defaultTarget['3'] as [number, number, number])[2], min);
    expect(r.netDeM2).toBeCloseTo(69.8, 1);
    expect(r.remainderM2).toBeCloseTo(42.35, 1);
    expect(r.rooms.SCHLAFEN?.targetM2).toBeCloseTo(15.2, 1); // Hauptschlafraum, nicht die abgeschnittene SCHLAFEN-Zelle
    expect(r.rooms.WOHNEN?.targetM2).toBeCloseTo(20.87, 1);
    expect(r.rooms.KUECHE?.targetM2).toBeCloseTo(8.11, 1);
    expect(r.rooms.DIELE?.targetM2).toBeCloseTo(7.4, 1);
    expect(r.rooms.BAD?.targetM2).toBeCloseTo(3.96, 1);
  });
});
