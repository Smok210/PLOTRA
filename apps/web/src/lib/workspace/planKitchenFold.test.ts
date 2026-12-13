// Küchenzeile knickt in der Ecke ab (planKitchenFold.ts, Nutzer 11.12.2026): L- bzw. U-Küche statt Überstand.
import { describe, expect, it } from 'vitest';
import { checkClearances } from '@plotra/engine/clearances';
import { fixture } from './__fixtures__/fixture';
import { applyPlanOps, furnitureBack, furnitureRect, rectsOverlap } from './planEdit';
import { foldKitchen, kitchenShapeOf, kitchenShapeOps } from './planKitchenFold';
import { furnitureShapes, kitchenJoins, swapOptions } from './planFurniture';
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

describe('Küchenform wählen und Eckküche ohne Trennlinie (Nutzer 13.12.2026)', () => {
  const opts = { newId: (k: number) => `form${k}` };
  const applied = (ops: Parameters<typeof applyPlanOps>[1]) => { const r = applyPlanOps(base, ops); expect(r.skipped).toBe(0); return r.parts![0]!; };
  it('Zeile → L → U → Zeile', () => {
    expect(kitchenShapeOf(part, m4)).toBe('I');
    const toL = kitchenShapeOps(part, m4, 'L', opts)!;
    expect(toL).not.toBeNull();
    const pL = applied(toL);
    expect(kitchenShapeOf(pL, pL.furniture.find((x) => x.id === m4.id)!)).toBe('L');
    const toU = kitchenShapeOps(pL, pL.furniture.find((x) => x.id === m4.id)!, 'U', { newId: (k) => `formU${k}` })!;
    expect(toU).not.toBeNull();
    const pU = applied([...toL, ...toU]);
    const mU = pU.furniture.find((x) => x.id === m4.id)!;
    expect(kitchenShapeOf(pU, mU)).toBe('U');
    // die Länge der Zeile bleibt, Schenkel und Zeile ohne Stellflächenfehler
    expect(mU.w).toBeCloseTo(m4.w, 3);
    expect(checkClearances(pU, { subjects: new Set(pU.furniture.filter((x) => x.type === 'kuechenzeile').map((x) => x.id)) }).filter((x) => x.code === 'MOEBEL-STELLFLAECHE')).toEqual([]);
    // gewählt am Schenkel: dieselbe Küche
    const leg = pU.furniture.find((x) => x.id === 'formU0')!;
    expect(kitchenShapeOf(pU, leg)).toBe('U');
    const toI = kitchenShapeOps(pU, leg, 'I', opts)!;
    expect(toI.every((o) => o.op === 'furniture.remove')).toBe(true);
    const pI = applied([...toL, ...toU, ...toI]);
    expect(kitchenShapeOf(pI, pI.furniture.find((x) => x.id === m4.id)!)).toBe('I');
  });
  it('L-Küche: Vorderkante der Zeile offen über dem Schenkel, Stirnseite des Schenkels offen', () => {
    const p = applied(kitchenShapeOps(part, m4, 'L', opts)!);
    const m = p.furniture.find((x) => x.id === m4.id)!, leg = p.furniture.find((x) => x.id === 'form0')!;
    const jm = kitchenJoins(p, m)!, jl = kitchenJoins(p, leg)!;
    expect(jm.front).toHaveLength(1);
    expect(jm.front![0]![1] - jm.front![0]![0]).toBeCloseTo(leg.d, 2);
    expect(!!jl.start !== !!jl.end).toBe(true);
    // gezeichnet: kein geschlossener Umriss, keine Linie über der Lücke der Vorderkante
    const shapes = furnitureShapes(m.type, m.w, m.d, jm);
    const [a, b] = jm.front![0]!;
    const crosses = shapes.some((s) => !s.closed && s.p.length === 2 && s.p.every((q) => Math.abs(q[1] - m.d) < 1e-6) && Math.min(s.p[0]![0], s.p[1]![0]) < (a + b) / 2 && Math.max(s.p[0]![0], s.p[1]![0]) > (a + b) / 2);
    expect(crosses).toBe(false);
  });
});

describe('Tauschgruppen (Nutzer 13.12.2026)', () => {
  const keys = (type: string) => swapOptions({ type }).map((e) => e.type);
  it('Dusche ↔ Badewanne, Doppel- ↔ Einzelbett, Sofa ↔ Ecksofa ↔ Sitzgruppe', () => {
    expect(keys('dusche')).toContain('badewanne');
    expect(keys('badewanne')).toContain('dusche');
    expect(keys('bett-doppel')).toContain('bett-einzel');
    expect(keys('sofa')).toEqual(expect.arrayContaining(['ecksofa', 'sitzgruppe']));
    expect(keys('esstisch')).toContain('bartresen');
    expect(keys('wc')).not.toContain('dusche');
  });
});

describe('Sofa: Sitzplätze teilen sich mit der Länge (Nutzer 13.12.2026)', () => {
  const dividers = (type: string, w: number, d: number) => furnitureShapes(type, w, d).filter((s) => !s.closed && s.p.length === 2 && Math.abs(s.p[0]![0] - s.p[1]![0]) < 1e-9).length;
  it('1,60 m = 2 Plätze, 2,00 m = 3, 2,40 m = 4; gezogen auf 3,20 m = 5', () => {
    expect(dividers('sofa', 1.6, 0.85)).toBe(1);
    expect(dividers('sofa', 2, 0.85)).toBe(2);
    expect(dividers('sofa', 2.4, 0.85)).toBe(3);
    expect(dividers('sofa', 3.2, 0.85)).toBe(4);
  });
});
