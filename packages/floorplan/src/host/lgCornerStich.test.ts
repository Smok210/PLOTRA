/**
 * Regel LG-6c (Prüfung 15.11.2026, schiefer Blockrand 87°/93° bei 10 m): erster Arm einer Laubengang-Ecke mit drei 2-Zi-Feldern, das
 * mittlere L-förmig um den Laubengangkern. Dessen Diele (Eingangsstück an der Galerie + Gang vor dem Kern) lief 0,55 m über die letzte
 * Tür hinaus (EV-FLUR-STICH): alle Varianten nur mit Entwurfsabweichung, die verankerte Ecke fiel auf die freie Suche mit fast nur
 * 1-Zi-Wohnungen. Die Tür am Gangende rückt jetzt an das Ende.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generate, IDENTITY_FRAME, newCaches, resultToDTO } from '@/host';

const input = JSON.parse(readFileSync(fileURLToPath(new URL('./__fixtures__/lg-corner-arm-a-87deg.input.json', import.meta.url)), 'utf8'));

describe('Laubengang-Ecke: Gangende einer mehrteiligen Diele (Regel LG-6c)', () => {
  it('verankerte Teilung mit drei 2-Zi-Wohnungen plant regelkonform', () => {
    const res = generate({ ...input, pipeline: 'v2' }, { caches: newCaches() } as never);
    const dto = resultToDTO(res, IDENTITY_FRAME, { buildingId: '', blockIndex: 0, attribution: null, maxVariants: 1 });
    expect(dto.variants.length, dto.notice_de ?? '').toBe(1);
    const v = dto.variants[0]!;
    expect(v.conform).toBe(true);
    expect(v.units.map((u) => u.unitType)).toEqual(['2Zi', '2Zi', '2Zi']);
    expect(v.findings.filter((f) => f.severity === 'hard')).toHaveLength(0);
  }, 120_000);
});
