/**
 * Fassadenordnung (Dok. 94 §6, §7 Schritt 5): Ordnung × Format × Teilung × Material. Die Ordnung wirkt beim Auflösen der Gestaltung,
 * eigene Werte gehen vor, das Material bleibt beim Stil; Zielwerte melden eine Fassade, die die Ordnung verfehlt.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DIVISIONS, FACADE_GRIDS, TRIM_KINDS, WINDOW_FORMATS, cornerMatFor, resolveDesign } from './facadeDesign';
import { CONTRAST, FACADE_ORDERS, FACADE_ORDER_IDS, ORDER_FIELDS, orderMisses, orderOf, orderTrims } from './facadeOrders';
import { cleanRules, ruleActionAt } from './facadeRules';

describe('Fassadenordnungen', () => {
  it('jede Ordnung ist in sich gültig: Format, Teilung, Raster, Regeln, Gliederung, Zielwerte', () => {
    expect(new Set(FACADE_ORDER_IDS).size).toBe(FACADE_ORDERS.length);
    for (const o of FACADE_ORDERS) {
      expect(WINDOW_FORMATS, o.id).toContain(o.format);
      expect(DIVISIONS, o.id).toContain(o.division);
      expect(FACADE_GRIDS, o.id).toContain(o.grid);
      // die gespeicherte Prüfung lässt die Regeln unverändert (sonst wirkten sie anders als gezeigt)
      expect(cleanRules(o.rules), o.id).toEqual(o.rules);
      for (const r of o.rules) expect(r.id.startsWith('o-'), o.id).toBe(true);
      for (const k of Object.keys(o.trims)) expect(TRIM_KINDS as readonly string[], o.id).toContain(k);
      expect(o.target.share[0]).toBeLessThan(o.target.share[1]);
      expect(o.target.widths).toBeLessThanOrEqual(3);
    }
  });

  it('die Ordnung setzt Format, Teilung, Muster und Gliederung; das Material bleibt beim Stil', () => {
    const d = resolveDesign({ style: 'brick', order: 'calm' });
    expect(d).toMatchObject({ style: 'brick', wall: 'brick_red', order: 'calm', format: 'low', division: 'phi' });
    expect(d.rules.map((r) => r.id)).toEqual(['o-calm-top']);
    expect(d.trims.plinth).toEqual({ mat: cornerMatFor('brick_red'), size: 0.6, out: 0.02 });
    // Gliederung hebt sich von der gewählten Wand ab
    expect(resolveDesign({ style: 'brick', wall: 'plaster_white', order: 'bands' }).trims.band?.mat).toBe(cornerMatFor('plaster_white'));
    // ohne Ordnung wie bisher
    const plain = resolveDesign({ style: 'brick_tall' });
    expect(plain).toMatchObject({ order: null, format: 'floorTransom', rules: [] });
    // unbekannte Kennung = keine Ordnung
    expect(resolveDesign({ style: 'brick', order: 'gibtsnicht' }).order).toBeNull();
  });

  it('eigene Werte gehen der Ordnung vor, die Ordnung dem Stil', () => {
    // Stil mit eigenem Format: die Ordnung gewinnt
    expect(resolveDesign({ style: 'brick_tall', order: 'bands' }).format).toBe('plan');
    expect(resolveDesign({ style: 'brick', order: 'calm', format: 'floor', division: 'even' })).toMatchObject({ format: 'floor', division: 'even' });
    // „keine Regeln“ und „keine Gliederung“ ausdrücklich: die der Ordnung entfallen
    expect(resolveDesign({ style: 'brick', order: 'loggias', rules: [] }).rules).toEqual([]);
    expect(resolveDesign({ style: 'brick', order: 'classic', trims: {} }).trims).toEqual({});
    expect(ORDER_FIELDS).toEqual(['format', 'division', 'rules', 'trims']);
  });

  it('Muster der Ordnungen treffen die gemeinten Zellen', () => {
    const cell = (axis: number, row: number) => ({ axis, axes: 5, row, rows: 5, line: 'x' });
    const loggias = orderOf('loggias')!.rules;
    expect([0, 1, 2, 3, 4].map((a) => ruleActionAt(loggias, cell(a, 2)))).toEqual(['loggia', null, 'loggia', null, 'loggia']);
    expect(ruleActionAt(loggias, cell(0, 0))).toBeNull(); // Erdgeschoss bleibt
    const tallLow = orderOf('tallLow')!.rules;
    expect(ruleActionAt(tallLow, cell(0, 1))).not.toBe(ruleActionAt(tallLow, cell(0, 2))); // Schachbrett
    const nobile = orderOf('classic')!.rules;
    expect([0, 1, 2, 3, 4].map((r) => ruleActionAt(nobile, cell(1, r)))).toEqual([null, 'french', null, null, null]); // nur das 1. OG
    const bal = orderOf('balconies')!.rules;
    expect([0, 1, 2, 3, 4].map((a) => ruleActionAt(bal, cell(a, 1))).filter(Boolean).length).toBe(2);
    expect(ruleActionAt(bal, cell(1, 1))).toBe('balcony');
    expect(ruleActionAt(bal, cell(2, 2))).toBe('balcony'); // eine Achse weiter
    expect(orderTrims(orderOf('classic')!, 'stone').plinth?.mat).toBe('stone');
    expect(Object.values(orderOf('classic')!.trims).every((t) => t.mat === CONTRAST)).toBe(true);
  });

  it('Zielwerte: zu viele Breiten, ungleiche Achsen, Fensteranteil außerhalb', () => {
    const t = orderOf('calm')!.target;
    expect(orderMisses(t, { widths: 2, rhythm: 0.95, share: 0.3, openings: 12 })).toEqual([]);
    expect(orderMisses(t, { widths: 4, rhythm: 0.6, share: 0.18, openings: 12 })).toEqual(['widths', 'rhythm', 'shareLow']);
    expect(orderMisses(t, { widths: 2, rhythm: null, share: 0.6, openings: 12 })).toEqual(['shareHigh']);
    // zu wenige Öffnungen: nichts zu sagen
    expect(orderMisses(t, { widths: 4, rhythm: 0.2, share: 0.1, openings: 3 })).toEqual([]);
  });

  it('Kennungen am Server sind dieselben (apps/api/src/lib/facadeDesign.ts)', () => {
    const api = readFileSync(fileURLToPath(new URL('../../../../api/src/lib/facadeDesign.ts', import.meta.url)), 'utf8');
    const list = (name: string) => [...(new RegExp(`export const ${name} = \\[([^\\]]*)\\] as const;`).exec(api)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((x) => x[1]);
    expect(list('FACADE_ORDER_IDS')).toEqual([...FACADE_ORDER_IDS]);
    expect(list('ORDER_FIELDS')).toEqual([...ORDER_FIELDS]);
  });
});
