// Dok. 131 §18 Vorschlag 6: fast gleiche Muster zusammenführen (Beispiel des Nutzers vom 17.12.2026 mit zwei Toleranzen)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { UnitPattern } from '@/model';
import { planPatternFromRequest } from './planPatternRequest';
import { mergePlanPatterns, sameStructure } from './mergePatterns';

const REQ = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../apps/api/test/fixtures/planPatternBeispiel.json'), 'utf8')) as Record<string, unknown>;
const build = (req: Record<string, unknown>) => {
  const o = planPatternFromRequest(req);
  if (!o.pattern) throw new Error(o.errors.join('; '));
  return o.pattern;
};

describe('Muster zusammenführen (Dok. 131 §18)', () => {
  const eng = build({ ...REQ, tolerance: 'eng' });
  const weit = build({ ...REQ, tolerance: 'weit' });

  it('gleicher Aufbau: Spannen vereinigt, neue Kennung PLOTRA-…, im Feld jeder Vorlage abgeleitet', () => {
    expect(sameStructure(eng, weit)).toBe(true);
    const m = mergePlanPatterns([{ pattern: eng, request: REQ }, { pattern: weit, request: REQ }], { label_de: 'Zusammengeführt Abstell am Flurende' });
    expect(m.errors).toEqual([]);
    expect(m.ok).toBe(true);
    expect(m.pattern!.id).toMatch(/^PLOTRA-3Zi-/);
    expect(m.checks.every((c) => c.derived === true)).toBe(true);
    const span = m.spans.at(-1)!;
    const sw = m.spans[1]!;
    expect(span.width![0]).toBeLessThanOrEqual(sw.width![0]);
    expect(span.width![1]).toBeGreaterThanOrEqual(sw.width![1]);
    // je Größe das kleinste Minimum beider Vorlagen
    const firstMin = (p: UnitPattern) => (p.rules[0] as unknown as { rhs: { children: { size: { min: number } }[] } }).rhs.children[0]!.size.min;
    expect(firstMin(m.pattern!)).toBe(Math.min(firstMin(eng), firstMin(weit)));
  }, 300_000);

  it('anderer Aufbau: nichts zusammengeführt, mit Grund', () => {
    const other = { ...weit, rules: weit.rules.slice(1) } as UnitPattern;
    const m = mergePlanPatterns([{ pattern: eng }, { pattern: other }]);
    expect(m.ok).toBe(false);
    expect(m.errors[0]).toMatch(/anders aufgebaut/);
  });

  it('weniger als zwei Muster: Fehler', () => {
    expect(mergePlanPatterns([{ pattern: eng }]).ok).toBe(false);
  });
});
