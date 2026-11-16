/**
 * Leipziger 1 (Dresden-Neustadt), Block B3 im ganzen Generatorlauf (Stand 16.11.2026): Zweispänner-Kopf 16,75 × 13 m mit
 * zwei 3-Zi-Feldern, Eingabe wie sie der Server aus dem Gebäude baut (blockToGenInputs). Vorher plante hier die
 * Zonen-Suche eine 3 m breite Mittelzone mit Diele 12,9 m² und Abstellraum 6,5 m² an der Giebelfassade: Z2-3Zi-TIEF-a
 * (Diele ≈ 11 m²) leitete zwar ab, aber nur mit einem Bad, das auf einen eigenen Schacht wartet. Der Schachtplan „Schacht
 * am Bad“ fiel zweimal weg – der neue Schacht stand halb in der Diele (die Suche verschob die Mittelzone um einen
 * Rasterschritt) bzw. beim Nachbarn in der Ecke zwischen Diele und Zimmer (gen/pipeline movedShaftsUsed, core.shaftSeated).
 * Jetzt umschließt das Tageslichtbad den verlegten Schacht (engine/constraints seatInteriorShaft), und ist jedes Geschoss
 * des Schachtplans unbrauchbar, wird er einmal wiederholt: nur das Tageslichtbad bekommt einen eigenen Schacht, der
 * Nachbar behält seinen (gen/pipeline, Wiederholung jenseits MAX_WET_PLANS). Beides ist so eng gefasst, dass die
 * Goldens G1–G11 unverändert bleiben.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, newCaches, resetDeriveMemo } from '@/host';

const input = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/leipziger1/leipziger1-b3.input.json', import.meta.url)), 'utf8'));

describe('Leipziger 1 B3: kompakte Diele im Zweispänner-Kopf', () => {
  it('bester konformer Plan mit Z2-3Zi-TIEF-a, keine Diele + Flur über 12 m² oder 15 %', () => {
    resetDeriveMemo();
    const r = generate({ ...input, pipeline: 'v2' }, { caches: newCaches() });
    const best = r.variants.find((v) => v.report.hard.length === 0);
    expect(best).toBeDefined();
    const ids = best!.floor.units.map((u) => u.patternId);
    expect(ids, ids.join(', ')).toContain('Z2-3Zi-TIEF-a');
    for (const u of best!.floor.units) {
      const total = u.rooms.reduce((t, q) => t + q.areaNet, 0);
      const circ = u.rooms.filter((q) => q.tag === 'd' || q.tag === 'fl').reduce((t, q) => t + q.areaNet, 0);
      expect(circ, `${u.patternId}: Diele + Flur`).toBeLessThanOrEqual(12);
      expect(circ / total, `${u.patternId}: Anteil Diele + Flur`).toBeLessThanOrEqual(0.15);
    }
  }, 120_000);
});
