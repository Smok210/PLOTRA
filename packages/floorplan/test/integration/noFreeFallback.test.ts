/**
 * Dok. 41: mit noFreeFallback gibt es keinen stillen Rückfall auf die freie Suche; das leere Ergebnis nennt die Wohnung
 * ohne Grundriss. Ohne das Feld bleibt der Rückfall wie bisher.
 */
import { describe, expect, it } from 'vitest';
import type { AnchoredDivision, GenInput, WorkerInitData } from '@/model';
import { generateSync } from '@/gen/pipeline';
import { resultToDTO, IDENTITY_FRAME } from '@/host';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const poly = (pts: [number, number][]) => ({ outer: pts.map(([x, y]) => ({ x, y })), holes: [] });
/** G1-Riegel 25 × 13 m, ein fester Querkern an der Nordfassade, zwei Felder: links ein viel zu schmales 4-Zi-Feld */
function input(): GenInput {
  const g = makeGenInput('G1-Z2-25x13', 'SN');
  const division: AnchoredDivision = {
    tolMm: 625,
    fields: [
      { rect: poly([[350, 350], [5000, 350], [5000, 12650], [350, 12650]]), unitType: '4Zi' },
      { rect: poly([[5000, 350], [24650, 350], [24650, 12650], [5000, 12650]]), unitType: '3Zi' },
    ],
  };
  return {
    ...g,
    mix: [{ unitType: '3Zi', share: 0.5 }, { unitType: '4Zi', share: 0.5 }],
    fixedCores: [{ id: 'k1', kind: 'stair+lift', polygon: poly([[5000, 6650], [10125, 6650], [10125, 12650], [5000, 12650]]) }],
    anchoredDivision: division,
    pipeline: 'v2',
  };
}

describe('kein automatischer Rückfall (noFreeFallback)', () => {
  it('leeres Ergebnis mit benannter Wohnung statt freier Suche', () => {
    const r = generateSync({ ...input(), noFreeFallback: true }, INIT);
    expect(r.variants).toEqual([]);
    expect(r.rejections.some((x) => x.ruleId === 'ANCHOR-FALLBACK')).toBe(false);
    const dto = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null });
    expect(dto.variants).toEqual([]);
    expect(dto.notice_de).toBeTruthy();
    console.log('[noFreeFallback] Hinweis:', dto.notice_de, '| FIELD-NO-PLAN:', r.rejections.filter((x) => x.ruleId === 'FIELD-NO-PLAN').map((x) => x.message_de));
  }, 600_000);
  it('ohne das Feld: Rückfall auf die freie Suche wie bisher', () => {
    const r = generateSync(input(), INIT);
    expect(r.variants.length).toBeGreaterThan(0);
    expect(r.rejections.some((x) => x.ruleId === 'ANCHOR-FALLBACK')).toBe(true);
  }, 900_000);
});
