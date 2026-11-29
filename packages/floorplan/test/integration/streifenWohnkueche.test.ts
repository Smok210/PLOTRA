/**
 * Nutzer-Screenshot 16.11.2026 (Bild 2, Vierspänner): „wegen der festen Dielenbreite ein sehr schmaler Streifen WK, der nicht
 * nutzbar ist“. Nachgestellt am Blockrand 70 × 70 m der Bench (generateOnParcel, perimeter, seed 1). Block 1, die 3-Zi
 * ZONES:3Zi#029766e9 (Wohnküche 26,1 / Bad 4,5 / Diele mit Flur 10,2 / Schlafen 15,2 / Zimmer 11,5 / Abstellraum 3,8 – wie
 * Bild 2) behielt den Streifen (0,45 × 9,0 m) aus Stufe 3, obwohl dort ein billigerer Grundriss mit dem Gang an der Kerbkante
 * bestand: die Auswahl (Bad am Schacht, Kappungen) verdrängte ihn. Jetzt geht ein Grundriss ohne Schlauch vor, wenn er nach
 * Kosten nicht schlechter ist (gen/unit/zones zoneDeriveOver); bis Stufe 2 werden Grundrisse mit Schlauch zurückgestellt.
 *
 * Prüfung 16.11.2026 (Nachbesserung): die strenge Regel darf Nachbarwohnungen und Dielen nicht verschlechtern.
 *  - Block 0: die 3-Zi hat nur Grundrisse ohne Schlauch, deren Bad nicht am Schacht liegt – mit der strengen Regel bekam das
 *    Geschoss nur über eine andere Skelettvariante (andere Schachtlage) einen Plan (4-Zi Diele + Flur 14,6 statt 12,8 m², 2-Zi
 *    Wohnküche 40,1 m² ohne Abstellraum, 3-Zi ohne Abstellraum). Jetzt leitet die Pipeline dieselbe Teilung mit der milden
 *    Regel ab (Schlauch als Kosten und Befund): der Plan von 00ba8b5, der Schlauch steht im Bericht.
 *  - Bench zeilen g1 b2 (U2): Stufe 3 gab Diele 14,4 m² mit kleinerem Schlauch statt der Stufe-2-Grundrisse; jetzt gelten die
 *    zurückgestellten Grundrisse der niedrigsten Stufe, wenn keiner ohne Schlauch besteht.
 * Eingaben wie sie der Server aus dem Gebäude baut (blockToGenInputs) bzw. die Bench (BENCH_DUMP).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generate, newCaches, resetDeriveMemo } from '@/host';
import { STREIFEN_MIN_AREA_M2, STREIFEN_TYPES, thinPartArea } from '@/core';

const load = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/streifen/${name}.input.json`, import.meta.url)), 'utf8'));
const fx = (k: number) => load(`block70-b${k}`);
type U = { patternId: string; rooms: { type: string; areaNet: number; axisRects: { x0: number; y0: number; x1: number; y1: number }[] }[] };
const circ = (u: U) => u.rooms.filter((r) => r.type === 'DIELE' || r.type === 'FLUR').reduce((a, r) => a + r.areaNet, 0);
const strips = (units: readonly U[]) => units.flatMap((u) => u.rooms.filter((r) => STREIFEN_TYPES.has(r.type)).map((r) => thinPartArea(r.axisRects) / 1e6)).filter((a) => a >= STREIFEN_MIN_AREA_M2);

describe('Aufenthaltsräume ohne Schlauch neben einem Gang fester Breite', () => {
  it('Block 0: Plan wie 00ba8b5 (milde Regel statt anderer Skelettvariante) – Abstellräume bleiben, Diele nicht größer, Schlauch als Befund', () => {
    resetDeriveMemo();
    const res = generate({ ...fx(0).input, pipeline: 'v2' }, { caches: newCaches() } as never);
    const v = res.variants[0];
    expect(v, 'Block 0 ohne Plan').toBeDefined();
    const units = v!.floor.units as unknown as U[];
    expect(units.map((u) => u.patternId)).toEqual(['Z2-4Zi-MITTELZONE-a', 'Z3-2Zi-MITTE-a', 'ZONES:3Zi#40722728']);
    // 4-Zi: Diele + Flur wie bei 00ba8b5 (12,8 m²), nicht 14,6 m² der Ausweichteilung
    expect(circ(units[0]!)).toBeLessThan(12.9);
    // jede Wohnung mit Abstellraum (die Ausweichteilung hatte die 2-Zi mit Wohnküche 40,1 m² und die 3-Zi ohne)
    for (const u of units) expect(u.rooms.some((r) => r.type === 'ABSTELL'), u.patternId).toBe(true);
    expect(Math.max(...units.flatMap((u) => u.rooms.filter((r) => r.type === 'WOHNKUECHE').map((r) => r.areaNet)))).toBeLessThan(35);
    // keine Abweichung der Teilung, kein „ohne Grundriss“ aus dem strengen Lauf
    expect(v!.trace.some((t) => t.code === 'ANCHOR_TYPE_DEVIATION')).toBe(false);
    expect(res.rejections.filter((r) => r.ruleId === 'FIELD-NO-PLAN')).toEqual([]);
    // der Schlauch der 3-Zi steht als Befund im Bericht
    expect(strips(units).length).toBe(1);
    expect(v!.report.warnings.filter((f) => f.ruleId === 'EV-AUFENTHALT-STREIFEN').length).toBe(1);
    expect(v!.report.hard.map((f) => f.ruleId)).toEqual([]);
  }, 900_000);

  it('Bench zeilen g1 b2: ohne Grundriss ohne Schlauch gilt Stufe 2 – die Diele wächst nicht über 14,4 m² (Wohnküche mit Zugang)', () => {
    resetDeriveMemo();
    const res = generate({ ...load('zeilen-g1b2').input, pipeline: 'v2' }, { caches: newCaches() } as never);
    const v = res.variants[0];
    expect(v, 'ohne Plan').toBeDefined();
    const u2 = (v!.floor.units as unknown as U[])[2]!;
    // 28.11.2026: der Stufe-2-Grundriss mit Diele 12,7 m² hatte die Tür zur Wohnküche ganz im 0,20-m-Streifen (Wohnküche ohne
    // Zugang, wie Leipziger 1 – gen/unit/zones sharedBackedInto). Jetzt ist die Diele über die Länge zur Wohnküche offen
    // (14,4 m²); sie darf nicht weiter wachsen.
    expect(circ(u2)).toBeLessThan(14.5);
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
