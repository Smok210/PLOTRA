/**
 * Nutzer-Screenshot 16.11.2026 (Bild 2, Vierspänner): „wegen der festen Dielenbreite ein sehr schmaler Streifen WK, der nicht
 * nutzbar ist“. Nachgestellt am Blockrand 70 × 70 m der Bench (generateOnParcel, perimeter, seed 1), Block 0: die 3-Zi
 * ZONES:3Zi#40722728 hatte zwischen ihrem Gang (1,75 m) und der Kerbe der Nachbarwohnung einen 0,45 m breiten, 9,65 m langen
 * Streifen der Wohnküche. Die Zonen-Suche verwirft solche Schläuche jetzt bis Stufe 2 (EV-AUFENTHALT-STREIFEN). Block 1, die
 * 3-Zi ZONES:3Zi#029766e9 (Wohnküche 26,1 / Bad 4,5 / Diele mit Flur 10,2 / Schlafen 15,2 / Zimmer 11,5 / Abstellraum 3,8 – wie
 * Bild 2) behielt den Streifen (0,45 × 9,0 m) aus Stufe 3, obwohl dort ein billigerer Grundriss mit dem Gang an der Kerbkante
 * bestand: die Auswahl (Bad am Schacht, Kappungen) verdrängte ihn. Jetzt geht ein Grundriss ohne Schlauch vor, wenn er nach
 * Kosten nicht schlechter ist (gen/unit/zones zoneDeriveOver).
 * Eingaben wie sie der Server aus dem Gebäude baut (blockToGenInputs).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, newCaches, resetDeriveMemo } from '@/host';
import { STREIFEN_MIN_AREA_M2, STREIFEN_TYPES, thinPartArea } from '@/rules/checks/grundriss';

const fx = (k: number) => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/streifen/block70-b${k}.input.json`, import.meta.url)), 'utf8'));

describe('Aufenthaltsräume ohne Schlauch neben einem Gang fester Breite', () => {
  it('Block 0: keine Wohnung hat einen Raumteil eines Aufenthaltsraums schmaler als 1,25 m; alle Wohnungen geplant', () => {
    resetDeriveMemo();
    const res = generate({ ...fx(0).input, pipeline: 'v2' }, { caches: newCaches() } as never);
    const v = res.variants[0];
    expect(v, 'Block 0 ohne Plan').toBeDefined();
    const bad: string[] = [];
    for (const u of v!.floor.units) for (const r of u.rooms) {
      if (!STREIFEN_TYPES.has(r.type)) continue;
      const a = thinPartArea(r.axisRects) / 1e6;
      if (a >= STREIFEN_MIN_AREA_M2) bad.push(`${u.patternId} ${r.type} ${a.toFixed(2)} m²`);
    }
    expect(bad, bad.join(' | ')).toEqual([]);
    expect(v!.report.hard.map((f) => f.ruleId)).toEqual([]);
  }, 900_000);

  it('Block 1 (Bild 2): die 3-Zi am Kern ohne Schlauch, der Gang liegt an der Kerbkante; alle Wohnungen geplant, Bericht ohne Befund', () => {
    resetDeriveMemo();
    const res = generate({ ...fx(1).input, pipeline: 'v2' }, { caches: newCaches() } as never);
    const v = res.variants[0];
    expect(v, 'Block 1 ohne Plan').toBeDefined();
    expect(v!.floor.units.length).toBe(4);
    const bad: string[] = [];
    for (const u of v!.floor.units) for (const r of u.rooms) {
      if (!STREIFEN_TYPES.has(r.type)) continue;
      const a = thinPartArea(r.axisRects) / 1e6;
      if (a >= STREIFEN_MIN_AREA_M2) bad.push(`${u.patternId} ${r.type} ${a.toFixed(2)} m²`);
    }
    expect(bad, bad.join(' | ')).toEqual([]);
    // der Befund steht nur bei einem Streifen im Bericht (Warnung mit Status fail – nicht die bestandenen Prüfungen)
    expect(v!.report.warnings.filter((f) => f.ruleId === 'EV-AUFENTHALT-STREIFEN')).toEqual([]);
    expect(v!.report.hard.map((f) => f.ruleId)).toEqual([]);
  }, 900_000);
});
