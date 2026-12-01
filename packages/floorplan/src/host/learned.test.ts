/**
 * Lernen aus Korrekturen (Dok. 52 §3, L-b): gelernte Präferenzen → Generator-Eingabe (learnedRoomScale, weightsOverride) und ihre
 * Wirkung auf das Profil (Raumgrößen-Priors). Ohne Generatorlauf (schnell); der Lauf mit dem echten Generator steht im API-Test.
 */
import { describe, expect, it } from 'vitest';
import { blockToGenInputs, initData, learnedGenFields } from './index';
import { profileView, resolveProfileForInput } from '@/rules';
import { resolveWeights } from '@/score';
import type { GenInput, RulesJson } from '@/model';

const block = { centerline: [{ x: 0, y: 0 }, { x: 20, y: 0 }], width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 };

describe('learnedGenFields', () => {
  it('ohne Präferenzen: keine Felder, Eingabe unverändert', () => {
    expect(learnedGenFields(undefined)).toEqual({});
    expect(learnedGenFields({ roomScale: { BAD: 1 }, weightScale: { s_circ: 1 } })).toEqual({});
    const a = blockToGenInputs(block, { state: 'SN' });
    const b = blockToGenInputs(block, { state: 'SN', learned: {} });
    if (!a.ok || !b.ok) throw new Error('kein Ergebnis');
    expect(JSON.stringify(b.parts[0]!.input)).toBe(JSON.stringify(a.parts[0]!.input));
  });

  it('begrenzt Faktoren auf 0,7…1,3, verwirft Unbekanntes und rechnet Gewichte vom Standard-Preset', () => {
    const f = learnedGenFields({ roomScale: { BAD: 1.5, KUECHE: 0.95, UNSINN: 1.2 }, weightScale: { s_storage: 0.9, s_nix: 2 } });
    expect(f.learnedRoomScale).toEqual({ BAD: 1.3, KUECHE: 0.95 });
    const base = resolveWeights(initData().rules as RulesJson, 'Default');
    expect(f.weightsOverride?.s_storage).toBeCloseTo(base.s_storage * 0.9, 6);
    expect(Object.keys(f.weightsOverride ?? {})).toEqual(['s_storage']);
  });

  it('blockToGenInputs trägt die Präferenzen in jede Teileingabe', () => {
    const a = blockToGenInputs(block, { state: 'SN', learned: { roomScale: { BAD: 1.1 } } });
    if (!a.ok) throw new Error(a.reason_de);
    for (const p of a.parts) expect(p.input.learnedRoomScale).toEqual({ BAD: 1.1 });
  });
});

describe('Profil mit gelernten Raumgrößen', () => {
  const input = (scale?: GenInput['learnedRoomScale']): GenInput => {
    const a = blockToGenInputs(block, { state: 'SN', ...(scale ? { learned: { roomScale: scale } } : {}) });
    if (!a.ok) throw new Error(a.reason_de);
    return a.parts[0]!.input;
  };

  it('Ziel- und Höchstfläche des Raumtyps wachsen mit dem Faktor, andere Raumtypen bleiben', () => {
    const p0 = profileView(resolveProfileForInput(initData(), input()));
    const p1 = profileView(resolveProfileForInput(initData(), input({ BAD: 1.1 })));
    for (const zi of [1, 2, 3, 4]) {
      const b0 = p0.roomPrior!('BAD', zi)!;
      const b1 = p1.roomPrior!('BAD', zi)!;
      expect(b1.targetM2).toBeCloseTo(b0.targetM2 * 1.1, 3);
      expect(b1.capM2).toBeGreaterThanOrEqual(b0.capM2);
      expect(p1.roomPrior!('WOHNEN', zi)).toEqual(p0.roomPrior!('WOHNEN', zi));
    }
    // Priors-Hash (Stufen-Caches) und Profil-Hash ändern sich, harte Mindestfläche nicht
    expect(p1.priorsHash).not.toBe(p0.priorsHash);
    expect(p1.data.hash).not.toBe(p0.data.hash);
    expect(p1.room('BAD').minArea).toBe(p0.room('BAD').minArea);
  });

  it('harte Höchstfläche (WC 3,8 m²) bleibt die Grenze', () => {
    const p = profileView(resolveProfileForInput(initData(), input({ WC: 1.3 })));
    const max = p.room('WC').maxArea as number;
    for (const zi of [3, 4, 5]) {
      const wc = p.roomPrior!('WC', zi);
      if (wc) expect(wc.targetM2).toBeLessThanOrEqual(max);
    }
  });
});
