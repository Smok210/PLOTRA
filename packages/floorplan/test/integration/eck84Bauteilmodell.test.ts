/**
 * Spitze 84°-Ecke (Eck-Matrix a-O-84-70x70, Abschnitt 0; Nutzer 01.12.2026: „Generator verzerrt die Wohnungen bei kleinen
 * Abweichungen“, Badwand schräg): das Bauteilmodell (Stufe 4) wurde verworfen, weil zwei Möbel der Diele – des Ausgleichsraums – um
 * Δ = 6° gegen jede Wand gedreht standen (Gruppe aus zwei Teilen, Mitte in keinem Raum; Lage des Standorts statt der Raumwand). Die
 * Variante fiel auf den Übergang (Stufe 3) zurück: geknickte Wand, Trapezräume, Loch. Jetzt Stufe 4 – Wände gerade, Bäder rechtwinklig,
 * im Editor bearbeitbar.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { blockToGenInputs, checkPlanDTO, countByRule, generate, initData, newCaches, placeDTO, resultToDTO, skewAcceptor, IDENTITY_FRAME, type BlockGeometry } from '@/host';

const GEOM = JSON.parse(readFileSync(new URL('./__fixtures__/eck84-o84-70.json', import.meta.url), 'utf8')) as BlockGeometry;

describe('spitze 84°-Ecke', () => {
  it('Bauteilmodell statt Übergang: keine geknickten Wände, keine Löcher, Möbel rechtwinklig', () => {
    initData();
    const g = blockToGenInputs(GEOM, { state: 'SN', effort: 'normal', skewCoreInner: false }); // wie der Rückfall des Servers: an der 84°-Ecke plant der angerückte Eckkern nicht
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    const p = g.parts[0]!;
    expect(p.skew?.length).toBe(1);
    const accept = skewAcceptor(p.frame, p.skew);
    const r = generate({ ...p.input, pipeline: 'v2' as const }, { caches: newCaches(), ...(accept ? { accept } : {}) } as Parameters<typeof generate>[1]);
    const placed = placeDTO(resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 5 }), p.frame, p.skew);
    expect(placed.variants.length).toBeGreaterThan(0);
    for (const v of placed.variants) {
      expect(v.skewStage).toBe(4);
      const c = countByRule(checkPlanDTO(v));
      expect(c.WAND).toBe(0);
      expect(c.LOCH).toBe(0);
      expect(c.RECHTWINKLIG).toBe(0);
      // Bäder bleiben rechtwinklig (der Keil liegt in der Diele)
      expect(checkPlanDTO(v).filter((x) => x.rule === 'TRAPEZ' && x.code === 'BAD')).toEqual([]);
    }
  }, 300000);
});
