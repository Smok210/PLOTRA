import { describe, expect, it } from 'vitest';
import { GOLDEN_IDS, makeGenInput, makePlate25x13, makeProfileView } from '../../../test/fixtures/builders';
import { areaMm2, polygonArea, rectsUnionArea } from '@/geom';
import { FRINGE_MAX_LOSS_SHARE, analysePlate, pruneFringe, snapCoreToFacadeAxes, typologiesForDepth } from './plate';
import type { FacadeEdge } from '@/model';

const P = makeProfileView('SN');

describe('analysePlate', () => {
  it('G1: one arm 24 300 × 12 300, facades like the builder fixture', () => {
    const plate = analysePlate(makeGenInput('G1-Z2-25x13'), P);
    const ref = makePlate25x13();
    expect(plate.shapeClass).toBe('bar');
    expect(plate.frameRotationDeg).toBe(0);
    expect(plate.arms).toHaveLength(1);
    const arm = plate.arms[0]!;
    expect(arm.rect).toEqual(ref.arms[0]!.rect);
    expect(arm.longAxis).toBe('x');
    expect([arm.length, arm.depth]).toEqual([24300, 12300]);
    expect(arm.typologyCandidates).toEqual(['Laubengang', 'Zweispaenner', 'Dreispaenner', 'Vierspaenner']);
    expect(arm.endOpen).toEqual({ lo: true, hi: true });
    expect(plate.facades.map((f) => [f.seg, f.outwardAzimuth, f.sector, f.kind, f.tags])).toEqual(
      ref.facades.map((f) => [f.seg, f.outwardAzimuth, f.sector, f.kind, f.tags]),
    );
    expect(plate.facades.map((f) => f.sunHours)).toEqual([11, 5, 0, 5]); // EV-13
    expect(arm.facades).toEqual({ lo: ['fac:0'], hi: ['fac:2'], endLo: ['fac:3'], endHi: ['fac:1'] });
    expect(plate.nufEstimate).toBeCloseTo(ref.nufEstimate, 4);
    expect(plate.warnings).toEqual([]);
  });

  it('G3: gallery tag ⇒ Laubengang only', () => {
    const plate = analysePlate(makeGenInput('G3-LG-40x11'), P);
    expect(plate.arms[0]!.depth).toBe(10300);
    expect(plate.arms[0]!.typologyCandidates).toEqual(['Laubengang']);
    expect(plate.facades.find((f) => f.sector === 'N')!.tags).toEqual(['gallery']);
  });

  it('G4: L-shape ⇒ 2 arms + 1 joint covering the inner face', () => {
    const plate = analysePlate(makeGenInput('G4-L-30x32.5'), P);
    expect(plate.shapeClass).toBe('L');
    expect(plate.arms).toHaveLength(2);
    expect(plate.joints).toHaveLength(1);
    const j = plate.joints[0]!;
    expect(j.armIds[0]).not.toBe(j.armIds[1]);
    expect(j.facadeIds.length).toBeGreaterThanOrEqual(2);
    const rs = [...plate.arms.map((a) => a.rect), j.rect];
    expect(rectsUnionArea(rs)).toBe(polygonArea(plate.innerLocal));
    expect(rs.reduce((s, r) => s + areaMm2(r), 0)).toBe(polygonArea(plate.innerLocal));
    // arm ends at the joint are closed
    for (const a of plate.arms) expect(a.endOpen.lo && a.endOpen.hi).toBe(false);
  });

  it('G5: square ⇒ point, no arms', () => {
    const plate = analysePlate(makeGenInput('G5-PH-22x22'), P);
    expect(plate.shapeClass).toBe('point');
    expect(plate.arms).toEqual([]);
    expect(plate.joints).toEqual([]);
  });

  it('G6: squat bar 25 × 19 is still one (deep) arm', () => {
    const plate = analysePlate(makeGenInput('G6-IMPOSSIBLE'), P);
    expect(plate.arms).toHaveLength(1);
    expect(plate.arms[0]!.depth).toBe(18300);
  });

  it('rotated outline: frame rotation, azimuths follow north', () => {
    const base = makeGenInput('G1-Z2-25x13');
    const c = Math.cos(Math.PI / 6);
    const s = Math.sin(Math.PI / 6);
    const outline = { outer: base.outline.outer.map((p) => ({ x: Math.round(c * p.x - s * p.y), y: Math.round(s * p.x + c * p.y) })) };
    const plate = analysePlate({ ...base, outline }, P);
    expect(plate.frameRotationDeg).toBeCloseTo(30, 3);
    expect(plate.arms[0]!.length).toBe(24300);
    // the long south facade turned by 30° CCW ⇒ outward azimuth 180 − 30 = 150° (SE)
    const f0 = plate.facades.find((f) => f.sourceEdgeIndex === 0)!;
    expect(f0.outwardAzimuth).toBeCloseTo(150, 3);
    expect(f0.sector).toBe('SE');
  });

  it('angled outline ⇒ N1 approximation warning', () => {
    const base = makeGenInput('G1-Z2-25x13');
    const outline = { outer: [{ x: 0, y: 0 }, { x: 25000, y: 0 }, { x: 25000, y: 13000 }, { x: 1500, y: 13000 }] };
    const plate = analysePlate({ ...base, outline }, P);
    expect(plate.isRectilinear).toBe(false);
    expect(plate.approximationLoss).toBeGreaterThan(0);
    expect(plate.warnings.map((w) => w.ruleId)).toContain('N1');
    expect(plate.facades.some((f) => f.approximated)).toBe(true);
  });

  it('is deterministic for all golden plates', () => {
    for (const id of GOLDEN_IDS) expect(analysePlate(makeGenInput(id), P)).toEqual(analysePlate(makeGenInput(id), P));
  });

  it('typologiesForDepth follows the A-14 depth bands; the Laubengang has no upper depth limit (RFC 023)', () => {
    expect(typologiesForDepth(9000, false)).toEqual(['Laubengang']);
    expect(typologiesForDepth(11000, true)).toEqual(['Laubengang']);
    // RFC 023 (Nutzer 05.11.2026): deep bars keep the Laubengang (tiefe Variante) beside the Spänner
    expect(typologiesForDepth(12300, false)).toEqual(['Laubengang', 'Zweispaenner', 'Dreispaenner', 'Vierspaenner']);
    expect(typologiesForDepth(16000, true)).toEqual(['Laubengang']);
    expect(typologiesForDepth(11000, false)).toEqual(['Laubengang', 'Zweispaenner', 'Dreispaenner']);
    expect(typologiesForDepth(12300, false, ['Dreispaenner'])).toEqual(['Dreispaenner']);
    expect(typologiesForDepth(5000, false)).toEqual([]);
  });
});

describe('pruneFringe (Phase E, Integrator Runde 1)', () => {
  const tip = (state: 'SN' | 'BY' = 'SN') => ({
    ...makeGenInput('G1-Z2-25x13'),
    state,
    outline: { outer: [{ x: 0, y: 0 }, { x: 40000, y: 0 }, { x: 40000, y: 12500 }, { x: 7200, y: 12500 }] },
  });

  it('spitzwinkliger Riegel (G7): Keil wird Restfläche, ein Arm statt shapeClass „other“', () => {
    const plate = analysePlate(tip(), P);
    expect(plate.shapeClass).toBe('bar');
    expect(plate.joints).toEqual([]);
    expect(plate.arms).toHaveLength(1);
    expect(plate.innerLocal.outer).toHaveLength(4); // no 125-mm staircase comb left
    expect(plate.approximationLoss).toBeGreaterThan(30);
    expect(plate.warnings.map((w) => w.ruleId)).toContain('N1');
    expect(plate.warnings.some((w) => w.ruleId === 'PLATTE-FORM' && /Restfläche/.test(w.message_de))).toBe(true);
  });

  it('rechtwinklige Platten bleiben unverändert; zu großer Verlust ⇒ kein Ausklammern', () => {
    expect(pruneFringe({ outer: [{ x: 0, y: 0 }, { x: 30000, y: 0 }, { x: 30000, y: 12000 }, { x: 0, y: 12000 }] })).toBeNull();
    // two equal bars joined by a thin neck: dropping either loses ~50 % ⇒ null
    const dumbbell = { outer: [
      { x: 0, y: 0 }, { x: 20000, y: 0 }, { x: 20000, y: 5000 }, { x: 22000, y: 5000 }, { x: 22000, y: 0 }, { x: 42000, y: 0 },
      { x: 42000, y: 12000 }, { x: 22000, y: 12000 }, { x: 22000, y: 7000 }, { x: 20000, y: 7000 }, { x: 20000, y: 12000 }, { x: 0, y: 12000 },
    ] };
    const r = pruneFringe(dumbbell);
    expect(r === null || r.droppedMm2 <= FRINGE_MAX_LOSS_SHARE * polygonArea(dumbbell)).toBe(true);
  });
});

describe('Regelwerk Umweltfaktoren: Lärmstufen und Wind an den Fassaden', () => {
  it('Lärmangabe ersetzt die Lärm-Tags der Kante, Stufe und Pegel stehen an der Fassade; Wind markiert die exponierte Fassade', () => {
    const base = makeGenInput('G1-Z2-25x13');
    const input = { ...base, environment: { facadeNoise: [{ edgeIndex: 2, levelDbA: 63 }, { edgeIndex: 0, lpb: 'V' as const }], windFromDeg: 180 } };
    const plate = analysePlate(input, makeProfileView());
    const byEdge = (i: number) => plate.facades.filter((f) => f.sourceEdgeIndex === i);
    // Kante 2 (Nord) war 'noisy'; 63 dB = Lärmpegelbereich III = mäßig: kein Lärm-Tag mehr, Stufe 'moderate'
    for (const f of byEdge(2)) {
      expect(f.tags).not.toContain('noisy');
      expect(f.noise).toBe('moderate');
      expect(f.noiseDbA).toBe(63);
    }
    // Kante 0 (Süd): LPB V = sehr laut → Tag noisy, La 75 dB; Wind aus Süd → exponiert
    for (const f of byEdge(0)) {
      expect(f.tags).toContain('noisy');
      expect(f.noise).toBe('very_loud');
      expect(f.noiseDbA).toBe(75);
      expect(f.windExposed).toBe(true);
    }
    for (const f of byEdge(2)) expect(f.windExposed).toBeUndefined();
  });

  it('ohne environment unverändert: keine Stufe, kein Wind', () => {
    const plate = analysePlate(makeGenInput('G1-Z2-25x13'), makeProfileView());
    for (const f of plate.facades) {
      expect(f.noise).toBeUndefined();
      expect(f.windExposed).toBeUndefined();
    }
  });
});

describe('snapCoreToFacadeAxes (Nutzer 04.12.2026: Eckkern in der Flucht der Außenwände)', () => {
  const fac = (id: string, a: [number, number], b: [number, number]) => ({ id, seg: { a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] } } }) as unknown as FacadeEdge;
  // Winkel: Außenwandachsen an der Innenecke (4550, 12825), Umrisslinie 175 mm weiter außen
  const facades = [fac('w4', [4550, 17200], [4550, 12825]), fac('w5', [4550, 12825], [175, 12825]), fac('w1', [175, 175], [17200, 175])];
  it('Kernkanten an der Innenecke rücken auf die Achsen der dort endenden Fassaden', () => {
    expect(snapCoreToFacadeAxes({ x0: 4375, y0: 6875, x1: 11125, y1: 12875 }, facades, 175)).toEqual({ x0: 4550, y0: 6875, x1: 11125, y1: 12825 });
  });
  it('Fassaden, die am Kern entlang laufen oder weiter entfernt liegen, bleiben ohne Wirkung', () => {
    expect(snapCoreToFacadeAxes({ x0: 6000, y0: 500, x1: 11000, y1: 5000 }, facades, 175)).toEqual({ x0: 6000, y0: 500, x1: 11000, y1: 5000 });
    expect(snapCoreToFacadeAxes({ x0: 3800, y0: 6875, x1: 11125, y1: 12000 }, facades, 175)).toEqual({ x0: 3800, y0: 6875, x1: 11125, y1: 12000 });
  });
});
