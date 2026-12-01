import { describe, expect, it } from 'vitest';
import { safeRedirect } from './router';

describe('safeRedirect', () => {
  it('lässt Pfade der App durch', () => {
    expect(safeRedirect('/admin/errors')).toBe('/admin/errors');
    expect(safeRedirect('/project/abc?tab=plans')).toBe('/project/abc?tab=plans');
  });
  it('fremde Ziele und leere Werte führen zu den Projekten', () => {
    for (const z of [null, undefined, '', 'admin', 'https://example.com', '//example.com', '/\\example.com', 'javascript:alert(1)']) expect(safeRedirect(z)).toBe('/');
  });
});
