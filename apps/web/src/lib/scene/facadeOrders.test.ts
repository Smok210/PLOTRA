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

import { composeOpenings, type FacadeLayout } from './facade3d';

describe('Fassade ordnen (Dok. 94 Schritt 3): Feldmitten und Breiten der Familie, ohne Innenwände zu kreuzen', () => {
  // Südfassade 0…10 m bei y = 0, Normale nach −y; Innenwände bei x = 3,5 und x = 6
  const win = (x0: number, x1: number, roomType = 'WOHNEN') => ({ kind: 'window' as const, a: { x: x0, y: 0 }, b: { x: x1, y: 0 }, n: { x: 0, y: -1 }, sill: 0.9, height: 1.385, roomType });
  const base = (openings: FacadeLayout['openings']): FacadeLayout => ({
    outline: [], openings, freisitze: [], cores: [], galleries: [], source: 'model',
    facadeEdges: [{ a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, n: { x: 0, y: -1 } }],
    stops: [{ p: { x: 3.5, y: 0.3 }, half: 0.06 }, { p: { x: 6, y: 0.3 }, half: 0.06 }],
  });
  const xs = (l: FacadeLayout) => l.openings.map((o) => [+Math.min(o.a.x, o.b.x).toFixed(3), +Math.max(o.a.x, o.b.x).toFixed(3)]);

  it('rückt auf die Feldmitte und nimmt die nächstgrößere Breite', () => {
    // Felder 2,5 m auf 10 m: Mitten 1,25 / 3,75 / 6,25 / 8,75
    const l = composeOpenings(base([win(0.9, 1.9), win(8.2, 9.2)]), [1.135, 1.76], 2.5);
    for (const [got, want] of xs(l).flat().map((v, i) => [v, [0.6825, 1.8175, 8.1825, 9.3175][i]!])) expect(got).toBeCloseTo(want!, 3);
  });
  it('wächst nicht über eine Innenwand und nie unter die Breite des Grundrisses', () => {
    // Raum 3,5…6: das Fenster 4,0…5,4 (1,4 m) bekäme 1,76 m – an der Feldmitte 3,75 kreuzte es die Wand bei 3,5, um die eigene Mitte
    // 4,7 (3,82…5,58) passt es
    const l = composeOpenings(base([win(4.0, 5.4)]), [1.135, 1.76], 2.5);
    const [[a, b]] = xs(l) as [[number, number]];
    expect(b - a).toBeCloseTo(1.76, 3);
    expect(a).toBeGreaterThan(3.5 + 0.06);
    expect(b).toBeLessThan(6 - 0.06);
    // breiter als die Familie: bleibt
    expect(xs(composeOpenings(base([win(6.5, 9.0)]), [1.135, 1.76], 2.5))).toEqual([[6.5, 9]]);
  });
  it('Küche, Bad und Proxy-Fassade bleiben', () => {
    expect(xs(composeOpenings(base([win(0.9, 1.9, 'KUECHE')]), [1.135, 1.76], 2.5))).toEqual([[0.9, 1.9]]);
    const proxy = { ...base([win(0.9, 1.9)]), stops: undefined };
    expect(composeOpenings(proxy, [1.135], 2.5).openings[0]!.a.x).toBe(0.9);
  });
});

import { pitchedRoofFor } from './facadeDesign';
import { roofFormFor } from './facadeOrders';

describe('Dach passend zur Fassade', () => {
  it('Deckung geneigter Dächer folgt der Wand, eigene Wahl geht vor', () => {
    expect(pitchedRoofFor('brick_red')).toBe('roof_tile_red');
    expect(pitchedRoofFor('plaster_white')).toBe('roof_tile_dark');
    expect(pitchedRoofFor('timber')).toBe('roof_seam');
    expect(pitchedRoofFor('plaster_warm', 'classic')).toBe('roof_slate');
    expect(resolveDesign({ style: 'brick' }).pitchedRoof).toBe('roof_tile_red');
    expect(resolveDesign({ style: 'brick', wall: 'timber' }).pitchedRoof).toBe('roof_seam');
    expect(resolveDesign({ style: 'brick', pitchedRoof: 'roof_slate' }).pitchedRoof).toBe('roof_slate');
    expect(resolveDesign({ style: 'brick', pitchedRoof: 'stroh' }).pitchedRoof).toBe('roof_tile_red');
  });
  it('Dachform: klassisch → Satteldach, Raster- und Rahmenordnungen → Flachdach, sonst kein Vorschlag', () => {
    expect(roofFormFor('classic', 'render')).toBe('gable');
    expect(roofFormFor(null, 'brick_arched')).toBe('gable');
    expect(roofFormFor('modules', 'classic')).toBe('flat');
    expect(roofFormFor('calm', 'brick')).toBeNull();
    expect(roofFormFor(null, 'brick')).toBeNull();
  });
});

describe('Ordnungen, zweite Runde', () => {
  it('Sockel und Krone setzt Erdgeschoss und oberstes Geschoss ab, eigene Materialien gehen vor', () => {
    const d = resolveDesign({ style: 'render', order: 'baseCrown' });
    expect(d.scopes.base?.wall).toBe(cornerMatFor('plaster_white'));
    expect(d.scopes.top?.wall).toBe('metal_dark');
    expect(resolveDesign({ style: 'render', order: 'baseCrown', scopes: { base: { wall: 'stone' } } }).scopes.base?.wall).toBe('stone');
    expect(resolveDesign({ style: 'render', order: 'calm' }).scopes.base).toBeUndefined();
  });
  it('Offene Ecken: Loggien an den Enden, Balkonschicht: Balkon an jeder Achse der Regelgeschosse', () => {
    const cell = (axis: number, row: number) => ({ axis, axes: 5, row, rows: 5, line: 'x' });
    const oc = orderOf('openCorners')!.rules;
    expect([0, 1, 2, 3, 4].map((a) => ruleActionAt(oc, cell(a, 2)))).toEqual(['loggia', null, null, null, 'loggia']);
    const ly = orderOf('layered')!.rules;
    expect([0, 1, 2, 3, 4].every((a) => ruleActionAt(ly, cell(a, 2)) === 'balcony')).toBe(true);
    expect(ruleActionAt(ly, cell(0, 0))).toBeNull();
    expect(orderOf('pilasters')!.trims.pilaster).toBeDefined();
    expect(FACADE_ORDERS.length).toBe(13);
  });
});
