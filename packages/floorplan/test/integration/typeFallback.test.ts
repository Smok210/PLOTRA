/**
 * Ausweichtyp (Nutzer 28.11.2026, Leipziger 1 Hochpunkt an der Südostecke): findet ein Feld der vorgegebenen Teilung für seinen
 * Wohnungstyp keinen Grundriss (4-Zi-Eckfeld 12,53 × 9,15 m mit Podestkerbe), wird es mit einem Zimmer weniger geplant – das
 * Bauteil bleibt nicht leer, der Bericht nennt die Abweichung (FIELD-TYPE-FALLBACK).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, newCaches, resetDeriveMemo, resultToDTO, IDENTITY_FRAME } from '@/host';

const load = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/streifen/${name}.input.json`, import.meta.url)), 'utf8'));

describe('Ausweichtyp je Feld der Teilung', () => {
  it('Leipziger 1, Hochpunkt (Bauteil 4): 4-Zi-Eckfeld ohne Grundriss wird als 3 Zi geplant', () => {
    resetDeriveMemo();
    const j = load('leipziger1-hochpunkt-b3');
    const r = generate({ ...(j.input ?? j), pipeline: 'v2' }, { caches: newCaches() });
    const dto = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 3, attribution: null });
    expect(dto.variants.length, dto.notice_de ?? '').toBeGreaterThan(0);
    expect(r.rejections.some((x) => x.ruleId === 'FIELD-TYPE-FALLBACK')).toBe(true);
    const types = dto.variants[0]!.units.map((u) => u.unitType);
    expect(types.length).toBe(4);
  });
});
