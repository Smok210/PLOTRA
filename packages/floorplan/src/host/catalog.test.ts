import { describe, expect, it } from 'vitest';
import { patternCatalog } from './catalog';

describe('Musterverzeichnis (Bibliotheksansicht)', () => {
  const c = patternCatalog();

  it('listet die Grundmuster, Küchenvarianten nur als Eigenschaft', () => {
    expect(c.patterns.length).toBeGreaterThan(20);
    expect(c.patterns.some((p) => /-k[ng]$/.test(p.id))).toBe(false);
    expect(c.patterns.some((p) => p.kitchenVariants.length > 0)).toBe(true);
    expect(new Set(c.patterns.map((p) => p.id)).size).toBe(c.patterns.length);
  });

  it('liefert Beschreibung und Anwendungsbereich, aber keine Grammatik und keinen Vertrag', () => {
    for (const p of c.patterns) {
      expect(p.label_de.length, p.id).toBeGreaterThan(0);
      expect(p.unitTypes.length, p.id).toBeGreaterThan(0);
      expect(Object.keys(p)).not.toContain('rules');
      expect(Object.keys(p)).not.toContain('contract');
    }
  });

  it('Beispielgrundrisse: Räume auf Wandachsen im Feld', () => {
    const withPreview = c.patterns.filter((p) => p.preview);
    expect(withPreview.length).toBeGreaterThan(0);
    for (const p of withPreview) {
      const { field, rooms } = p.preview!;
      expect(rooms.length, p.id).toBeGreaterThan(1);
      for (const r of rooms) for (const [x0, y0, x1, y1] of r.rects) {
        expect(x0).toBeGreaterThanOrEqual(-1e-6);
        expect(y0).toBeGreaterThanOrEqual(-1e-6);
        expect(x1).toBeLessThanOrEqual(field.w + 1e-6);
        expect(y1).toBeLessThanOrEqual(field.d + 1e-6);
      }
    }
  });
});
