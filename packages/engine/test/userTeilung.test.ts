/**
 * Dok. 52 E5: verschobene Wohnungstrennwand → Feldgrenzen der Teilung (moveTeilungBoundaries) und Vorgabe bleibt bei der Neuberechnung
 * des Baukörpers (regenerateBuilding → carryUserTeilung).
 */
import { describe, expect, it } from 'vitest';
import { generateOnParcel, moveTeilungBoundaries, regenerateBuilding, releaseUserTeilung, type Teilung } from '../src/index.js';

const R = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const xsOf = (t: Teilung, id: string) => t.fields.find((f) => f.id === id)!.rects.map((r) => [Math.min(...r.map((p) => p.x)), Math.max(...r.map((p) => p.x))]);

// Zeile: drei Felder 0–6, 6–12, 12–20 m, Kern 12–14 / 6–10 (Feld f2 als L aus zwei Kacheln)
const teilung = (): Teilung => ({
  schema: 'plotra-teilung/1',
  revision: 1,
  cores: [{ id: 'c0', rect: R(12, 6, 14, 10), kind: 'stair' }],
  fields: [
    { id: 'f0', coreId: 'c0', unitType: '1-bed', rects: [R(0, 0, 6, 10)], nominalAreaM2: 55, fit: { ok: true, kind: 'dual', widthM: 6, depthM: 10, range: [5, 8] } },
    { id: 'f1', coreId: 'c0', unitType: '2-bed', rects: [R(6, 0, 12, 10)], nominalAreaM2: 70 },
    { id: 'f2', coreId: 'c0', unitType: '3-bed', rects: [R(12, 0, 20, 6), R(14, 6, 20, 10)], nominalAreaM2: 90 },
  ],
  typologyId: 't',
  variantId: '1',
});

describe('moveTeilungBoundaries', () => {
  it('Trennwand f0|f1 um 0,5 m nach links: beide Felder folgen, alle anderen Kanten bleiben, Felder als Vorgabe markiert', () => {
    // Wand a→b nach +y, linke Normale = −x; Achse 5 cm neben der Feldgrenze (Wandachse des Grundrisses)
    const r = moveTeilungBoundaries(teilung(), [{ a: { x: 6.05, y: 0.35 }, b: { x: 6.05, y: 9.65 }, offset: 0.5 }]);
    expect(r.rejected).toEqual([]);
    expect(r.moved.sort()).toEqual(['f0', 'f1']);
    expect(xsOf(r.teilung, 'f0')).toEqual([[0, 5.55]]);
    expect(xsOf(r.teilung, 'f1')).toEqual([[5.55, 12]]);
    expect(xsOf(r.teilung, 'f2')).toEqual([[12, 20], [14, 20]]);
    expect(r.teilung.cores).toEqual(teilung().cores);
    expect(r.teilung.user).toEqual({ source: 'plan-edit', fields: ['f0', 'f1'] });
    // Machbarkeit galt für die alte Breite
    expect(r.teilung.fields[0]!.fit).toBeUndefined();
  });

  it('dieselbe Bearbeitung zweimal übernommen ändert nichts mehr (Kante liegt schon auf der neuen Achse)', () => {
    const mv = [{ a: { x: 6, y: 0 }, b: { x: 6, y: 10 }, offset: -0.75 }];
    const once = moveTeilungBoundaries(teilung(), mv).teilung;
    const twice = moveTeilungBoundaries(once, mv).teilung;
    expect(xsOf(twice, 'f1')).toEqual([[6.75, 12]]);
    expect(twice.fields).toEqual(once.fields);
  });

  it('Wand endet am Kern (x = 12, y 0–6): nur das Stück längs der Wand wandert, die Kachel daneben wird geteilt', () => {
    const r = moveTeilungBoundaries(teilung(), [{ a: { x: 12, y: 0 }, b: { x: 12, y: 6 }, offset: -1 }]);
    expect(r.rejected).toEqual([]);
    // f1: unten bis 13 m (neben f2), oben bleibt die Kante am Kern bei 12 m
    expect(xsOf(r.teilung, 'f1')).toEqual([[6, 13], [6, 12]]);
    const ys = r.teilung.fields.find((f) => f.id === 'f1')!.rects.map((q) => [Math.min(...q.map((p) => p.y)), Math.max(...q.map((p) => p.y))]);
    expect(ys).toEqual([[0, 6], [6, 10]]);
    expect(xsOf(r.teilung, 'f2')).toEqual([[13, 20], [14, 20]]);
    expect(r.teilung.cores[0]!.rect).toEqual(R(12, 6, 14, 10));
  });

  it('Feld würde in den Kern wachsen: Verschiebung entfällt (overlap)', () => {
    const r = moveTeilungBoundaries(teilung(), [{ a: { x: 12, y: 0 }, b: { x: 12, y: 10 }, offset: -1 }]);
    expect(r.rejected).toEqual([{ index: 0, reason: 'overlap' }]);
    expect(r.teilung).toEqual(teilung());
  });

  it('ohne Feldgrenze an der Wand oder bei zu schmalem Feld: nichts geändert', () => {
    const none = moveTeilungBoundaries(teilung(), [{ a: { x: 3, y: 0 }, b: { x: 3, y: 10 }, offset: 0.5 }]);
    expect(none.moved).toEqual([]);
    expect(none.rejected).toEqual([{ index: 0, reason: 'no-boundary' }]);
    expect(none.teilung.user).toBeUndefined();
    const narrow = moveTeilungBoundaries(teilung(), [{ a: { x: 6, y: 0 }, b: { x: 6, y: 10 }, offset: 5.5 }]);
    expect(narrow.rejected).toEqual([{ index: 0, reason: 'too-narrow' }]);
    expect(narrow.teilung).toEqual(teilung());
  });

  it('Vorgabe aufheben entfernt nur die Markierung', () => {
    const t = moveTeilungBoundaries(teilung(), [{ a: { x: 6, y: 0 }, b: { x: 6, y: 10 }, offset: 0.5 }]).teilung;
    const free = releaseUserTeilung(t);
    expect(free.user).toBeUndefined();
    expect(free.fields).toEqual(t.fields);
  });
});

describe('regenerateBuilding behält die Teilung mit Vorgabe des Nutzers', () => {
  const zone = { id: 'zone-e5', type: 'zone', footprint: { type: 'polygon', polygon: R(-26, -9, 26, 9) }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' } };
  const riegel = () => {
    const res = generateOnParcel({
      generativeZone: zone as never,
      inputs: { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 4 } as never,
      seed: 1,
    });
    return res.plotraObjects.find((o: { type: string }) => o.type === 'building') as any;
  };

  it('Neuberechnung (Wohnungsmix, Detaillierung): Feldgrenzen der Vorgabe bleiben; ohne Vorgabe rechnet die Engine wie bisher', () => {
    const b = riegel();
    const bi = b.detailing.blocks.findIndex((bl: any) => bl.teilung?.fields.length >= 2);
    expect(bi).toBeGreaterThanOrEqual(0);
    const t0: Teilung = b.detailing.blocks[bi].teilung;
    // gemeinsame Grenze der ersten beiden Felder (gleiche x-Kante) um 0,5 m verschieben
    const xs = (f: Teilung['fields'][number]) => f.rects.flat().map((p) => p.x);
    const ys = (f: Teilung['fields'][number]) => f.rects.flat().map((p) => p.y);
    // Riegel längs x: zwei Felder mit gemeinsamer Grenze x = const (rechte Kante des einen = linke Kante des anderen)
    const pair = t0.fields.flatMap((fa) => t0.fields.filter((fb) => fb !== fa && Math.abs(Math.max(...xs(fa)) - Math.min(...xs(fb))) < 1e-6).map((fb) => [fa, fb] as const))[0];
    expect(pair).toBeDefined();
    const [fa, fb] = pair!;
    const shared = Math.max(...xs(fa));
    const y0 = Math.max(Math.min(...ys(fa)), Math.min(...ys(fb))), y1 = Math.min(Math.max(...ys(fa)), Math.max(...ys(fb)));
    const moved = moveTeilungBoundaries(t0, [{ a: { x: shared, y: y0 }, b: { x: shared, y: y1 }, offset: -0.5 }]);
    expect(moved.moved.length).toBe(2);
    const edited = structuredClone(b);
    edited.detailing.blocks[bi].teilung = moved.teilung;

    for (const cp of ['unit_mix', 'detailing']) {
      const res = regenerateBuilding({ building: edited, options: { changedParameter: cp } } as never);
      expect(res.success).toBe(true);
      const nb = res.plotraObjects[0] as any;
      expect(nb.detailing.blocks[bi].teilung, cp).toEqual(moved.teilung);
      expect(nb.detailing.blocks[bi].typologyId).toBe(edited.detailing.blocks[bi].typologyId);
    }
    // Vorgabe aufgehoben: die Engine teilt wieder selbst
    const freed = structuredClone(edited);
    freed.detailing.blocks[bi].teilung = releaseUserTeilung(moved.teilung);
    const res = regenerateBuilding({ building: freed, options: { changedParameter: 'detailing' } } as never);
    expect((res.plotraObjects[0] as any).detailing.blocks[bi].teilung.fields.map((f: any) => f.rects)).toEqual(t0.fields.map((f) => f.rects));
  });

  it('geänderte Geometrie (Tiefe): die Vorgabe passt nicht mehr und entfällt', () => {
    const b = riegel();
    const bi = b.detailing.blocks.findIndex((bl: any) => bl.teilung?.fields.length >= 2);
    const edited = structuredClone(b);
    edited.detailing.blocks[bi].teilung = { ...edited.detailing.blocks[bi].teilung, user: { source: 'plan-edit', fields: ['x'] } };
    edited.footprint.width = edited.footprint.width + 1;
    const res = regenerateBuilding({ building: edited, options: { changedParameter: 'width' } } as never);
    expect(res.success).toBe(true);
    for (const bl of (res.plotraObjects[0] as any).detailing.blocks) expect(bl.teilung?.user).toBeUndefined();
  });
});

describe('Vorgabe und Ersatzteilung (Review 18.11.)', () => {
  it('moveTeilungBoundaries verwirft alt; adoptTeilungAlternatives lässt eine Vorgabe stehen', async () => {
    const { adoptTeilungAlternatives } = await import('../src/building.js');
    const t0 = { schema: 'plotra-teilung/1', revision: 1, cores: [], fields: [{ id: 'f0', coreId: 'c0', unitType: '2-bed', rects: [[{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 8 }, { x: 0, y: 8 }]], nominalAreaM2: 40 }, { id: 'f1', coreId: 'c0', unitType: '2-bed', rects: [[{ x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 8 }, { x: 5, y: 8 }]], nominalAreaM2: 40 }] } as never as import('../src/floorplan.js').Teilung;
    (t0 as { alt?: unknown }).alt = { ...t0, fields: [t0.fields[0]] };
    const r = moveTeilungBoundaries(t0, [{ a: { x: 5, y: 0 }, b: { x: 5, y: 8 }, offset: -0.5 }]);
    expect(r.moved.length).toBeGreaterThan(0);
    expect((r.teilung as { alt?: unknown }).alt).toBeUndefined();
    const withAlt = { ...r.teilung, alt: t0 };
    const b = { id: 'b', type: 'building', properties: {}, detailing: { type: 'detailed', blocks: [{ centerline: [], teilung: withAlt }] } } as never;
    expect(adoptTeilungAlternatives(b, [{ blockIndex: 0, depth: 1 } as never]).changed).toEqual([]);
  });
});
