// Küchenzeile knickt in der Ecke ab (planKitchenFold.ts, Nutzer 11.12.2026): L- bzw. U-Küche statt Überstand.
import { describe, expect, it } from 'vitest';
import { checkClearances } from '@plotra/engine/clearances';
import { fixture } from './__fixtures__/fixture';
import { applyPlanOps, furnitureBack, furnitureRect, rectsOverlap } from './planEdit';
import { foldKitchen } from './planKitchenFold';
import type { FpModel } from './floorPlanDto';

const base = fixture('planModel-zeile-neustadt');
const part = (base.model as FpModel[])[0]!;
// Küchenzeile m4 an der Trennwand w21, freie Strecke an dieser Wand rund 5,75 m (Außenwand unten, Innenwand oben)
const m4 = part.furniture.find((x) => x.id === 'm4')!;
const back = furnitureBack(part, m4)!;

describe('Küchenzeile in der Ecke', () => {
  it('passt die Zeile, bleibt sie, wie sie ist', () => {
    expect(foldKitchen(part, m4, back, m4.rotation, { newId: (k) => `leg${k}` })).toBeNull();
  });
  it('zu lang für die Wand: Zeile füllt die Strecke, Rest als Schenkel an der Querwand, ohne Überschneidung', () => {
    const long = { ...m4, w: 7 };
    const r = foldKitchen(part, long, back, m4.rotation, { newId: (k) => `leg${k}` })!;
    expect(r).not.toBeNull();
    expect(r.main.w).toBeLessThan(6);
    expect(r.legs.length).toBeGreaterThanOrEqual(1);
    expect(r.main.w + r.legs.reduce((s, l) => s + l.w, 0) + r.lost).toBeCloseTo(7, 2);
    // angewandt: nichts übersprungen, keine Stellflächenfehler (Wand, andere Möbel) an Zeile und Schenkeln
    const res = applyPlanOps(base, r.ops);
    expect(res.skipped).toBe(0);
    const p = res.parts![0]!;
    const ids = new Set([m4.id, ...r.legs.map((l) => l.id)]);
    const errs = checkClearances(p, { subjects: ids }).filter((x) => x.code === 'MOEBEL-STELLFLAECHE');
    expect(errs).toEqual([]);
    // Schenkel stoßen an die Zeile, quer zu ihr
    for (const l of r.legs) {
      const a = furnitureRect(p, p.furniture.find((x) => x.id === m4.id)!)!, b = furnitureRect(p, p.furniture.find((x) => x.id === l.id)!)!;
      expect(rectsOverlap(a, b, 0.005)).toBe(false);
      expect(Math.abs(((l.rotation - m4.rotation + 360) % 180) - 90)).toBeLessThan(1);
    }
  });
  it('auch für einen Schenkel zu lang: zweiter Schenkel an der anderen Querwand (U-Küche)', () => {
    const r = foldKitchen(part, { ...m4, w: 8.5 }, back, m4.rotation, { newId: (k) => `leg${k}` })!;
    expect(r.legs.length).toBe(2);
    expect(new Set(r.legs.map((l) => l.refWallId)).size).toBe(2);
    const res = applyPlanOps(base, r.ops);
    expect(res.skipped).toBe(0);
    expect(checkClearances(res.parts![0]!, { subjects: new Set([m4.id, ...r.legs.map((l) => l.id)]) }).filter((x) => x.code === 'MOEBEL-STELLFLAECHE')).toEqual([]);
  });
});
