import { describe, expect, it } from 'vitest';
import type { Rect, RoomType } from '@/model';
import { SKEW_CHAIN_TERM, SKEW_CORNER_TERM, skewJointTerms, type SkewFrame, type SkewRoom } from './skewJoint';

// Gelenk 13 × 13 m (mm), Innenecke P oben rechts (13000, 13000); Schenkel A oberhalb (y > 13000), Schenkel B rechts (x > 13000),
// Außenfassade A links (x < 0), Außenfassade B unten (y < 0). tan 6° ≈ 0,105: Vorsatzschale bis ≈ 2,4 m um P.
const FAR = 50_000;
const sk = (o: Partial<SkewFrame> = {}): SkewFrame => ({
  joint: { x0: 0, y0: 0, x1: 13000, y1: 13000 },
  a: [{ x0: -FAR, y0: 13000, x1: 13000, y1: FAR }],
  b: [{ x0: 13000, y0: -FAR, x1: FAR, y1: 13000 }],
  facA: { x0: -FAR, y0: -FAR, x1: 0, y1: FAR },
  facB: { x0: -FAR, y0: -FAR, x1: FAR, y1: 0 },
  cores: [],
  coreFrames: [],
  pi: { x0: 13000, y0: 13000, x1: 13000, y1: 13000 },
  tan: Math.tan((6 * Math.PI) / 180),
  shrink: true,
  ...o,
});
const room = (type: RoomType, r: Rect, area = (r.x1 - r.x0) * (r.y1 - r.y0), minA = 0): SkewRoom => ({ tag: type.toLowerCase(), type, rects: [r], area, minA });

describe('skewJoint – Ketten aus Nebenräumen quer zur Lagengrenze', () => {
  it('Bad zwischen Schenkel A und Schenkel B (fern der Innenecke): harte Kette (Stufe 1 und 2)', () => {
    const t = skewJointTerms([room('BAD', { x0: 5000, y0: 10500, x1: 13000, y1: 13000 })], sk());
    expect(t[SKEW_CHAIN_TERM]).toBeCloseTo(2.4);
  });

  it('Diele allein quer zur Lagengrenze: nur Stufe 1 scheitert', () => {
    const t = skewJointTerms([room('DIELE', { x0: 5000, y0: 10500, x1: 13000, y1: 13000 })], sk());
    expect(t[SKEW_CHAIN_TERM]).toBeCloseTo(1.2);
  });

  it('Kette über zwei Nebenräume; ein Aufenthaltsraum dazwischen trennt sie', () => {
    const bad = room('BAD', { x0: 5000, y0: 10500, x1: 8000, y1: 13000 });
    const abst = room('ABSTELL', { x0: 8000, y0: 10500, x1: 13000, y1: 12000 });
    expect(skewJointTerms([bad, abst], sk())[SKEW_CHAIN_TERM]).toBeCloseTo(2.4);
    const zimmer = room('ZIMMER', { x0: 8000, y0: 10500, x1: 13000, y1: 12000 });
    expect(skewJointTerms([bad, zimmer], sk())[SKEW_CHAIN_TERM]).toBeUndefined();
  });

  it('Berührung nur nahe der Innenecke (Keil ≤ 0,25 m, Vorsatzschale) zählt nicht', () => {
    const t = skewJointTerms([room('BAD', { x0: 11500, y0: 11500, x1: 13000, y1: 13000 })], sk());
    expect(t[SKEW_CHAIN_TERM]).toBeUndefined();
  });

  it('Kern im Gelenk: zählt in der Lage, die ihm möglich ist', () => {
    const core: Rect = { x0: 7000, y0: 7000, x1: 13000, y1: 13000 };
    // Bad an Fassade A (Lage A) und am Kern
    const bad = room('BAD', { x0: 0, y0: 4000, x1: 7000, y1: 7000 });
    expect(skewJointTerms([bad], sk({ cores: [core], coreFrames: ['A'] }))[SKEW_CHAIN_TERM]).toBeUndefined();
    expect(skewJointTerms([bad], sk({ cores: [core], coreFrames: ['B'] }))[SKEW_CHAIN_TERM]).toBeCloseTo(2.4);
    // beide Lagen möglich: die günstigere gilt
    expect(skewJointTerms([bad], sk({ cores: [core], coreFrames: ['A', 'B'] }))[SKEW_CHAIN_TERM]).toBeUndefined();
  });

  it('Räume außerhalb des Gelenks bilden keine Kette', () => {
    const t = skewJointTerms([room('BAD', { x0: 14000, y0: 14000, x1: 17000, y1: 17000 })], sk());
    expect(t).toEqual({});
  });
});

describe('skewJoint – Eckraum an beiden Außenfassaden', () => {
  it('spitze Ecke: Reserve über der Mindestfläche um die Versatzfläche', () => {
    const r: Rect = { x0: 0, y0: 0, x1: 6000, y1: 6000 };
    // Versatzfläche ≈ tan 6° · 2 · 6 · (13 − 3) m² ≈ 12,6 m²
    const small = skewJointTerms([room('WOHNKUECHE', r, 30e6, 22e6)], sk());
    expect(small[SKEW_CORNER_TERM]).toBeGreaterThan(0);
    const big = skewJointTerms([room('WOHNKUECHE', r, 36e6, 22e6)], sk());
    expect(big[SKEW_CORNER_TERM]).toBeUndefined();
  });

  it('stumpfe Ecke (Gelenk wächst): keine Reserve nötig', () => {
    const t = skewJointTerms([room('WOHNKUECHE', { x0: 0, y0: 0, x1: 6000, y1: 6000 }, 25e6, 22e6)], sk({ shrink: false }));
    expect(t[SKEW_CORNER_TERM]).toBeUndefined();
  });
});
