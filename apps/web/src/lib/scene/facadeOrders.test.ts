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
    expect(ORDER_FIELDS).toEqual(['format', 'division', 'rules', 'trims', 'ribbon', 'stagger', 'cornerWindows', 'patchwork', 'deepReveals', 'baseLarge']);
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
    expect(FACADE_ORDERS.filter((o) => o.use !== 'office').length).toBe(19);
  });
});

import { emptyRecord, simpleFacade } from './facade3d';

describe('Eckbetonung als Eckpfeiler', () => {
  it('gleich breit auf beiden Seiten der Ecke, über alle Geschosse, ohne Öffnungen zu schneiden', () => {
    const design = resolveDesign({ style: 'render', corner: true });
    const rec = emptyRecord(design);
    simpleFacade([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }], [3, 3, 3], true, { design, record: rec, seed: 'ecke' });
    const piers = rec.trims.filter((t) => t.kind === 'corner');
    expect(piers.length).toBeGreaterThan(0);
    // je Fläche und Ecke dieselbe Breite in allen Geschossen; beide Flächen einer Ecke gleich breit (ohne den Überstand O an der Ecke)
    const widths = new Set(piers.map((t) => Math.round((t.s1 - t.s0 - 0.04) * 100)));
    expect(widths.size).toBe(1);
    // kein Pfeiler überdeckt eine Öffnung
    for (const t of piers) for (const c of rec.cuts.filter((c) => c.face === t.face)) expect(c.s1 <= t.s0 + 1e-6 || c.s0 >= t.s1 - 1e-6 || c.z1 <= t.z0 + 1e-6 || c.z0 >= t.z1 - 1e-6).toBe(true);
    // ganze Geschosshöhe: drei Geschosse je Pfeiler
    expect(piers.length % 3).toBe(0);
  });
});

import { ribbonOpenings } from './facade3d';

describe('Fensterbänder und Erker (neue Bauteile)', () => {
  const win = (x0: number, x1: number, sill = 0.9, kind: 'window' | 'french' = 'window') => ({ kind, a: { x: x0, y: 0 }, b: { x: x1, y: 0 }, n: { x: 0, y: -1 }, sill, height: 1.385 });
  const lay = (openings: FacadeLayout['openings']): FacadeLayout => ({ outline: [], openings, freisitze: [], cores: [], galleries: [], source: 'model', facadeEdges: [{ a: { x: 0, y: 0 }, b: { x: 20, y: 0 }, n: { x: 0, y: -1 } }] });
  it('verbindet benachbarte Fenster gleicher Höhe zu Bändern bis 9 m; Fenstertüren und andere Brüstungen unterbrechen', () => {
    const r = ribbonOpenings(lay([win(1, 2.2), win(3, 4.2), win(5, 6.2), win(7, 8.2, 0, 'french'), win(9, 10.2), win(11, 12.2, 1.4), win(15.5, 16.7)]));
    const xs = r.openings.map((o) => [o.a.x, o.b.x, !!o.ribbon]);
    expect(xs).toEqual([[1, 6.2, true], [7, 8.2, false], [9, 10.2, false], [11, 12.2, false], [15.5, 16.7, false]]);
    // höchstens 9 m: sieben Fenster im Raster 2 m werden zwei Bänder
    const many = ribbonOpenings(lay(Array.from({ length: 7 }, (_, i) => win(i * 2, i * 2 + 1.2))));
    expect(many.openings.length).toBe(2);
    expect(Math.max(...many.openings.map((o) => o.b.x - o.a.x))).toBeLessThanOrEqual(9);
  });
  it('Band und Brüstung schaltet Bänder ein, eigene Wahl geht vor', () => {
    expect(resolveDesign({ style: 'render', order: 'bands' }).ribbon).toBe(true);
    expect(resolveDesign({ style: 'render', order: 'bands', ribbon: false }).ribbon).toBe(false);
    expect(resolveDesign({ style: 'render' }).ribbon).toBe(false);
  });
  it('Erker kragt vor die Wand, nur in den Obergeschossen; Erker und Loggien wechseln in der Ordnung', () => {
    const design = resolveDesign({ style: 'render', rules: [{ id: 'b', action: 'bay', target: 'all', pattern: 'all' }] });
    const rec = emptyRecord(design);
    const m = simpleFacade([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }], [3, 3, 3], true, { design, record: rec, seed: 'erker' })!;
    // Glas vor der Südwand (Wand bei y = 0, außen y < 0): Erkerverglasung liegt mindestens 0,5 m davor
    const glass = m.glass ?? [];
    let minY = Infinity, minZ = Infinity;
    for (let i = 0; i + 2 < glass.length; i += 3) {
      // Szenenkoordinaten: x, Höhe, −y
      if (-glass[i + 2]! < minY) { minY = -glass[i + 2]!; minZ = glass[i + 1]!; }
    }
    expect(minY).toBeLessThan(-0.5);
    expect(minZ).toBeGreaterThan(2.9);
    const rules = orderOf('bays')!.rules;
    const acts = [0, 1, 2, 3, 4, 5, 6, 7].map((a) => ruleActionAt(rules, { axis: a, axes: 8, row: 2, rows: 4, line: 'x' }));
    expect(acts).toEqual(['loggia', null, 'bay', null, 'loggia', null, 'bay', null]);
  });
});

import { cornerOpenings, staggerOpenings } from './facade3d';
import { baseHeight } from './relief';
import * as THREE from 'three';

describe('Ideen umgesetzt (Dok. 94 §16)', () => {
  const win = (x0: number, x1: number, roomType = 'WOHNEN') => ({ kind: 'window' as const, a: { x: x0, y: 0 }, b: { x: x1, y: 0 }, n: { x: 0, y: -1 }, sill: 0.9, height: 1.385, roomType });
  const lay = (openings: FacadeLayout['openings'], stops = [{ p: { x: 5, y: 0.3 }, half: 0.06 }]): FacadeLayout => ({
    outline: [], openings, freisitze: [], cores: [], galleries: [], source: 'model', stops,
    facadeEdges: [{ a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, n: { x: 0, y: -1 } }, { a: { x: 10, y: 0 }, b: { x: 10, y: 8 }, n: { x: 1, y: 0 } }, { a: { x: 0, y: 8 }, b: { x: 0, y: 0 }, n: { x: -1, y: 0 } }],
  });
  it('Versatz: Fenster rücken seitlich, aber nicht über eine Innenwand', () => {
    // Verschiebung längs der Fassade von außen gesehen nach rechts; an der Südseite (Normale −y) heißt das nach −x
    const l = staggerOpenings(lay([win(2, 3.2), win(5.3, 6.5)]), 0.32);
    expect(l.openings[0]!.a.x).toBeCloseTo(1.68, 6);
    // das zweite Fenster steht 0,24 m neben der Wand bei x = 5: Richtung Wand verboten, weg von ihr frei
    expect(staggerOpenings(lay([win(5.3, 6.5)]), 0.32).openings[0]!.a.x).toBe(5.3);
    expect(staggerOpenings(lay([win(5.3, 6.5)]), -0.32).openings[0]!.a.x).toBeCloseTo(5.62, 6);
  });
  it('Eckfenster: Fenster nahe der freien Ecke wächst bis an die Ecke', () => {
    const l = cornerOpenings(lay([win(0.9, 2.1), win(7.5, 8.7)]));
    expect([l.openings[0]!.a.x, l.openings[0]!.b.x]).toEqual([0, 2.1]);
    expect([l.openings[1]!.a.x, l.openings[1]!.b.x]).toEqual([7.5, 10]);
    // Küche bleibt
    expect(cornerOpenings(lay([win(0.9, 2.1, 'KUECHE')])).openings[0]!.a.x).toBe(0.9);
  });
  it('Fensterband trägt Paneele in den Lücken', () => {
    const r = ribbonOpenings(lay([win(1, 2.2), win(3, 4.2)], []));
    const [[p0, p1]] = r.openings[0]!.panels! as [[number, number]];
    expect(p0).toBeCloseTo(1.2, 6);
    expect(p1).toBeCloseTo(2, 6);
  });
  it('Ordnungen der dritten Runde und Hofseite lösen sich auf', () => {
    expect(resolveDesign({ style: 'brick', order: 'offset' })).toMatchObject({ stagger: true, deepReveals: true, format: 'floorTransom' });
    expect(resolveDesign({ style: 'brick', order: 'patchwork' }).patchwork).toBe(true);
    expect(resolveDesign({ style: 'brick', order: 'cornerWindows' }).cornerWindows).toBe(true);
    expect(resolveDesign({ style: 'brick', order: 'shutters' }).shade).toEqual({ sides: ['E', 'S', 'W'], add: 'shutters' });
    expect(resolveDesign({ style: 'brick', order: 'baseCrown' }).baseLarge).toBe(true);
    expect(resolveDesign({ style: 'brick', order: 'calm', orderCourt: 'layered' }).orderCourt).toBe('layered');
    expect(resolveDesign({ style: 'brick', orderCourt: 'gibtsnicht' }).orderCourt).toBeNull();
    expect(resolveDesign({ style: 'brick', order: 'offset', stagger: false }).stagger).toBe(false);
    const wg = orderOf('winterGarden')!.rules;
    expect(ruleActionAt(wg, { axis: 1, axes: 3, row: 1, rows: 3, line: 'x' })).toBe('winterGarden');
  });
  it('Patchwork und Wintergarten erzeugen Geometrie', () => {
    const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 12 }, { x: 0, y: 12 }];
    const pw = resolveDesign({ style: 'brick', order: 'patchwork' });
    const rec = emptyRecord(pw);
    simpleFacade(outline, [3, 3, 3], true, { design: pw, record: rec, seed: 'p' });
    expect(rec.trims.filter((t) => t.kind === 'patch').length).toBeGreaterThan(5);
    const wgd = resolveDesign({ style: 'render', order: 'winterGarden' });
    const m = simpleFacade(outline, [3, 3, 3], true, { design: wgd, seed: 'w' })!;
    // Glas der Wintergärten 1,5 m vor der Südwand
    let minY = Infinity;
    const g = m.glass ?? [];
    for (let i = 0; i + 2 < g.length; i += 3) minY = Math.min(minY, -g[i + 2]!);
    expect(minY).toBeLessThan(-1.4);
  });
  it('Gebäude am Hang: Basis auf dem höchsten Geländepunkt der Ecken (Gebäude), Umgebung auf dem tiefsten', () => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(10, 3, 10).translate(0, 1.5, 0));
    const slope = (x: number) => x * 0.1; // 1 m Gefälle auf 10 m
    expect(baseHeight(box, slope, 'max')).toBeCloseTo(0.5, 6);
    expect(baseHeight(box, slope, 'min')).toBeCloseTo(-0.5, 6);
  });
});

describe('Büro-Ordnungen (Dok. 121): Glasfeld je 1,35-m-Modul, senkrechte Glieder auf den Modulfugen', () => {
  const box = [{ x: 0, y: 0 }, { x: 27, y: 0 }, { x: 27, y: 16.2 }, { x: 0, y: 16.2 }];
  const run = (order: string) => {
    const design = resolveDesign({ order });
    const rec = emptyRecord(design);
    const m = simpleFacade(box, [4.5, 3.75, 3.75], true, { design, record: rec, office: true, seed: 'b' });
    return { design, rec, m };
  };
  it('fünf Ordnungen, alle für Büro, mit Gliedern; Bürobau ohne Wahl trägt die Glasfassade', () => {
    const office = FACADE_ORDERS.filter((o) => o.use === 'office');
    expect(office.map((o) => o.id)).toEqual(['officeCurtain', 'officeBands', 'officeGrid', 'officeFins', 'officePiers']);
    for (const o of office) expect(o.mullions).toBeDefined();
    const d = resolveDesign(undefined, 'officeCurtain');
    expect(d.order).toBe('officeCurtain');
    expect(d.wall).toBe('glass_spandrel');
    expect(d.ribbon).toBe(true);
    expect(resolveDesign({ order: 'officeGrid' }).mullions!.mat).toBe(cornerMatFor(resolveDesign({ order: 'officeGrid' }).wall));
    expect(resolveDesign({ wall: 'brick_red' }, 'officeCurtain').wall).toBe('brick_red');
  });
  it('Achsraster ohne Grundriss: 20 Module auf 27 m, Pfosten auf jeder Fuge, Pfeiler auf jeder zweiten', () => {
    const c = run('officeCurtain');
    const posts = c.rec.trims.filter((t) => t.kind === 'pilaster');
    // je Geschoss und Fläche: lange Seite 20 Module (Eingang unterbricht im EG), Giebel 12 Module
    expect(posts.length).toBeGreaterThan(3 * 2 * (20 + 12) * 0.8);
    expect(posts.every((t) => t.s1 - t.s0 < 0.07)).toBe(true);
    const p = run('officePiers');
    const piers = p.rec.trims.filter((t) => t.kind === 'pilaster');
    expect(piers.length).toBeLessThan(posts.length * 0.7);
    expect(piers.every((t) => t.out > 0.3)).toBe(true);
    // Glasanteil hoch: Glasfelder je Modul (1,25 von 1,35)
    const cuts = c.rec.cuts.reduce((a, h) => a + (h.s1 - h.s0) * (h.z1 - h.z0), 0);
    const walls = c.rec.walls.reduce((a, w) => a + (w.s1 - w.s0) * (w.z1 - w.z0), 0);
    expect(cuts / walls).toBeGreaterThan(0.55);
  });
});
