import { describe, expect, it } from 'vitest';
import { bplanBasisText, bplanHeadline, concernHeadline, concerns, neighbourHeadline, storeyBars, walkMinutes } from './bplanSheet';
import type { CompareRow } from './bplanCompare';

const row = (state: CompareRow['state']): CompareRow => ({ key: 'gfz', target: 1.2, actual: state === 'open' ? undefined : 1.9, unit: '', decimals: 2, state });
const r = (n: number) => `r${n}`;

describe('Blatt Vorhaben und Abweichungen', () => {
  it('Überschrift nennt die Zahl der Abweichungen', () => {
    expect(bplanHeadline('plan', [row('over'), row('over')], 'WA 1')).toContain('2');
    expect(bplanHeadline('plan', [row('kept')], 'WA 1')).toContain('WA 1');
    expect(bplanHeadline('plan', [row('open')])).not.toBe(bplanHeadline('plan', [row('kept')]));
    expect(bplanHeadline('surroundings', [row('over')])).not.toBe(bplanHeadline('plan', [row('over')]));
  });
  it('Rechtsgrundlage nur bei Abweichung', () => {
    expect(bplanBasisText('plan', [row('kept')])).toBeNull();
    expect(bplanBasisText('plan', [row('over')])).toContain('246e');
    expect(bplanBasisText('surroundings', [row('over')])).toContain('34');
  });
});

describe('Blatt Nachbarschaft', () => {
  it('Verteilung lückenlos, Entwurf markiert auch außerhalb der Spanne', () => {
    expect(storeyBars([2, 4, 4, 5], 7)).toEqual([
      { storeys: 2, count: 1, design: false },
      { storeys: 3, count: 0, design: false },
      { storeys: 4, count: 2, design: false },
      { storeys: 5, count: 1, design: false },
      { storeys: 6, count: 0, design: false },
      { storeys: 7, count: 0, design: true },
    ]);
    expect(storeyBars([], undefined)).toEqual([]);
  });
  it('Überschrift: im Rahmen oder darüber', () => {
    expect(neighbourHeadline([4, 5, 7], 5, r)).toContain('r4–r7');
    expect(neighbourHeadline([4, 5, 7], 9, r)).toContain('2');
    expect(neighbourHeadline([4, 5, 7], 8, r)).not.toBe(neighbourHeadline([4, 5, 7], 9, r));
    expect(neighbourHeadline([], 5, r)).not.toContain('r5');
  });
});

describe('Blatt Belange', () => {
  const base = { units: 100, familyShare: 0.48, parking: { spots: 30, required: 30 } };
  it('Gehminuten aus Metern', () => {
    expect(walkMinutes(480)).toBe(6);
    expect(walkMinutes(20)).toBe(1);
    expect(walkMinutes(undefined)).toBeUndefined();
  });
  it('markiert, was über dem Orientierungswert liegt', () => {
    const c = concerns({ ...base, noiseLden: 68, transitPerHour: 12, school: 1500, kita: 300, supermarket: 400, stop: 200, parking: { spots: 20, required: 30 } });
    expect(c.filter((x) => x.flag).map((x) => x.key)).toEqual(['noise', 'school', 'parking']);
    expect(c.find((x) => x.key === 'school')?.value).toBe(19);
    expect(concernHeadline(c)).toContain('3');
  });
  it('Lärm unter der Kartierschwelle und fehlende Daten sind kein Hinweis', () => {
    const c = concerns({ ...base, noiseLden: 55, noiseBelow: true });
    expect(c.some((x) => x.flag)).toBe(false);
    expect(c.find((x) => x.key === 'kita')?.value).toBeNull();
    expect(concernHeadline(c)).not.toBe(concernHeadline(concerns({ units: 0, parking: { spots: 0 } })));
  });
});
