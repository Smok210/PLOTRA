/**
 * Prüfstand Beherbergung (Dok. 121 §15, N1): 6 Formen × Hotel / Wohnheim (Mittelflur) + Wohnheim am Laubengang.
 * Abnahme: alle Abschnitte mit Zimmern; BF-Anteil ≥ 10 % je Geschoss; Stichflur ≤ 15 m; Rettungsweg ≤ 35 m.
 */
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION, lodgingFindings, plannedRooms } from '../src/index.js';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const D = 16.5;
const FORMS: Record<string, { x: number; y: number }[]> = {
  'Zeile 60 m': P([[0, 0], [60, 0], [60, D], [0, D]]),
  Winkel: P([[0, 0], [45, 0], [45, 40], [45 - D, 40], [45 - D, D], [0, D]]),
  U: P([[0, 0], [60, 0], [60, 40], [60 - D, 40], [60 - D, D], [D, D], [D, 40], [0, 40]]),
  Keil: P([[0, 0], [50, 0], [44, D], [6, D]]),
  Knick: P([[0, 0], [30, 0], [55, 12], [55 - 6.9, 12 + 14.4], [26.3, D], [0, D]]),
  Punkthaus: P([[0, 0], [32, 0], [32, 22], [0, 22]]),
};

const building = (poly: { x: number; y: number }[], use: string) => ({
  id: 'bh',
  type: 'building',
  footprint: { type: 'polygon', polygon: poly },
  detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.1, functionId: use })), niaToGfaRatio: 0.78 },
  transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
  targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) },
  properties: { isLocked: false, isVisible: true },
});
const regen = (poly: { x: number; y: number }[], use: string) =>
  (regenerateBuilding({ building: building(poly, use), blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { success: boolean; plotraObjects: any[] }).plotraObjects.filter(
    (o) => o.type === 'building',
  );

type Props = { type: string; unitTypeName: string; floorIndex: number; blockIndex: number; useId?: string; escapeRoute?: number; deadEnd?: number };

describe('Prüfstand Beherbergung (Dok. 121 N1)', () => {
  for (const use of ['hotel', 'student'])
    for (const [form, poly] of Object.entries(FORMS))
      it(`${form} · ${use}`, () => {
        const bs = regen(poly, use);
        expect(bs.length).toBeGreaterThan(0);
        let rooms = 0;
        for (const b of bs) {
          expect(b.detailing.type).toBe('detailed');
          const ms: Props[] = b.detailing.meshDatas.map((m: { properties: Props }) => m.properties);
          expect(ms.some((p) => p.type === 'apartment')).toBe(false);
          for (let bi = 0; bi < b.detailing.blocks.length; bi++) {
            const bl = b.detailing.blocks[bi];
            for (let f = 0; f < bl.numberOfFloors; f++) {
              if (bl.floorFunctionIds[f] !== use) continue;
              const here = ms.filter((p) => p.type === 'room' && p.blockIndex === bi && p.floorIndex === f);
              // Nebenteile eines zerlegten Hauses (id „…~k“) haben im EG Gästezimmer, Lobby/Frühstück liegen im ersten Teil
              if (use === 'hotel' && f === 0 && !String(b.id).includes('~')) {
                expect(here.map((p) => p.unitTypeName)).toEqual(['Lobby']);
                continue;
              }
              const r = here.filter((p) => p.unitTypeName === 'Room' || p.unitTypeName === 'Room-BF');
              expect(r.length, `Abschnitt ${bi} Geschoss ${f}`).toBeGreaterThan(0);
              rooms += r.length;
            }
          }
          const pr = plannedRooms(b).get(use)!;
          expect(pr.bf / pr.rooms).toBeGreaterThanOrEqual(0.1);
          expect(pr.stichMax).toBeLessThanOrEqual(15);
          expect(pr.routeMax).toBeLessThanOrEqual(35);
        }
        expect(rooms).toBeGreaterThan(0);
        expect(lodgingFindings(bs).filter((f) => f.kind !== 'stairs')).toEqual([]);
      });

  it('Wohnheim am Laubengang 60 × 10,5 m: Zimmer über die ganze Tiefe hinter dem Gang', () => {
    const bs = regen(P([[0, 0], [60, 0], [60, 10.5], [0, 10.5]]), 'student');
    const b = bs[0];
    expect(b.detailing.blocks.some((bl: { typologyId: string }) => /^LG/.test(bl.typologyId))).toBe(true);
    const ms: Props[] = b.detailing.meshDatas.map((m: { properties: Props }) => m.properties);
    expect(ms.some((p) => p.type === 'gallery')).toBe(true);
    const pr = plannedRooms(b).get('student')!;
    expect(pr.rooms).toBeGreaterThan(30);
    expect(pr.bf / pr.rooms).toBeGreaterThanOrEqual(0.1);
  });
});
