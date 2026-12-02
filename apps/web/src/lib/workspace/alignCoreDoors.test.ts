// Tür der Schleuse zum Treppenraum an der Türöffnung der Kernzeichnung (Nutzer 02.12.2026)
import { describe, expect, it } from 'vitest';
import { alignCoreDoors } from './basementPlan';
import type { BasementRoom } from '@plotra/engine/basement';

// Kern x 0…5, Schleuse darunter (y −2…0), Tür zum Kern in der oberen Kante
const airlock = (): BasementRoom => ({ kind: 'airlock', ring: [[0, -2], [2.5, -2], [2.5, 0], [0, 0]], area: 5, label: 'Safety airlock', core: 0, doors: [{ at: [[0.2, 0], [1.1, 0]], to: 'core' }, { at: [[0.8, -2], [1.7, -2]], to: 'garage' }] });

describe('alignCoreDoors', () => {
  it('Öffnung auf der Wand zur Schleuse: die Kerntür wandert dorthin, die Garagentür bleibt', () => {
    const [r] = alignCoreDoors([airlock()], [{ kind: 'poly', style: 'gap', pts: [[1.6, 0.1], [2.3, 0.1], [2.3, -0.1], [1.6, -0.1]] }]);
    const core = r!.doors!.find((d) => d.to === 'core')!;
    expect((core.at[0][0] + core.at[1][0]) / 2).toBeCloseTo(1.95, 2);
    expect(core.at[0][1]).toBeCloseTo(0, 6);
    expect(r!.doors!.find((d) => d.to === 'garage')!.at).toEqual([[0.8, -2], [1.7, -2]]);
  });
  it('Öffnung auf einer anderen Kernwand: Tür bleibt', () => {
    const [r] = alignCoreDoors([airlock()], [{ kind: 'poly', style: 'gap', pts: [[4.9, 3], [5.1, 3], [5.1, 4], [4.9, 4]] }]);
    expect(r!.doors![0]!.at).toEqual([[0.2, 0], [1.1, 0]]);
  });
});
