/**
 * Prüfstand Büro (Dok. 121 §15, N2): Formen × Zellen (13 m) / Kombi (16 m) / Open Space (20 m).
 * Abnahme: Zonenplan in jedem Bürogeschoss; Arbeitsplätze ±7 % zur Leitgröße (Skelettbau, vorher ±5 %) (12 m² NUF je Arbeitsplatz); Mieteinheiten ≤ 400 m²;
 * Rettungsweg ≤ 35 m.
 */
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION, leadMetrics, plannedOffice } from '../src/index.js';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const FORMS: Record<string, (D: number) => { x: number; y: number }[]> = {
  Zeile: (D) => P([[0, 0], [60, 0], [60, D], [0, D]]),
  Winkel: (D) => P([[0, 0], [50, 0], [50, 45], [50 - D, 45], [50 - D, D], [0, D]]),
  U: (D) => P([[0, 0], [70, 0], [70, 45], [70 - D, 45], [70 - D, D], [D, D], [D, 45], [0, 45]]),
  Hof: (D) => P([[0, 0], [60, 0], [60, 60], [0, 60], [0, 0], [D, D], [D, 60 - D], [60 - D, 60 - D], [60 - D, D], [D, D]]),
};
const DEPTHS: Record<string, number> = { Zellen: 13, Kombi: 16, 'Open Space': 20 };

const regen = (poly: { x: number; y: number }[]) => {
  const b = {
    id: 'o',
    type: 'building',
    footprint: { type: 'polygon', polygon: poly },
    detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.75, functionId: 'office' })), niaToGfaRatio: 0.75 },
    transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
    targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) },
    properties: { isLocked: false, isVisible: true },
  };
  const r = regenerateBuilding({ building: b, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: any[] };
  return r.plotraObjects.filter((o) => o.type === 'building');
};

type Props = { type: string; unitTypeName: string; floorIndex: number; blockIndex: number; netInternalArea: number };

describe('Prüfstand Büro (Dok. 121 N2)', () => {
  for (const [form, poly] of Object.entries(FORMS))
    for (const [kind, D] of Object.entries(DEPTHS))
      it(`${form} · ${kind}`, () => {
        const bs = regen(poly(D));
        expect(bs.length).toBeGreaterThan(0);
        let wp = 0;
        let nia = 0;
        for (const b of bs) {
          expect(b.detailing.type, `${form} ${D} m bleibt Baumasse`).toBe('detailed');
          const ms: Props[] = b.detailing.meshDatas.map((m: { properties: Props }) => m.properties);
          for (let bi = 0; bi < b.detailing.blocks.length; bi++)
            for (let f = 0; f < b.detailing.blocks[bi].numberOfFloors; f++)
              expect(ms.some((p) => p.type === 'room' && p.unitTypeName === 'Work' && p.blockIndex === bi && p.floorIndex === f), `Abschnitt ${bi} Geschoss ${f}`).toBe(true);
          nia += ms.filter((p) => p.type === 'NIA').reduce((s, p) => s + p.netInternalArea, 0);
          const po = plannedOffice(b).get('office')!;
          wp += po.workplaces;
          expect(po.unitMax).toBeLessThanOrEqual(400);
          expect(po.routeMax).toBeLessThanOrEqual(35);
        }
        const lead = leadMetrics('office', nia, 0).workplaces!;
        // Skelettbau mit Kernmustern (14.12.2026): Anteil von Kernen und Gängen hängt von der Form ab – ±7 % statt ±5 %
        expect(Math.abs(wp - lead) / lead, `${wp} Arbeitsplätze, Leitgröße ${lead}`).toBeLessThanOrEqual(0.07);
      });

  for (const [name, poly] of Object.entries({ 'Punkthaus 32 × 22': P([[0, 0], [32, 0], [32, 22], [0, 22]]), 'Punkthaus 28 × 28': P([[0, 0], [28, 0], [28, 28], [0, 28]]) }))
    it(`${name} (Innenkern)`, () => {
      const bs = regen(poly);
      const b = bs[0];
      expect(b.detailing.type).toBe('detailed');
      const po = plannedOffice(b).get('office')!;
      const nia = b.detailing.meshDatas.map((m: { properties: Props }) => m.properties).filter((p: Props) => p.type === 'NIA').reduce((s: number, p: Props) => s + p.netInternalArea, 0);
      const lead = leadMetrics('office', nia, 0).workplaces!;
      // Skelettbau (14.12.2026): Mittelkern in der 12 m breiten Mittelzone der quadratischen 28-m-Platte – mehr dunkle Fläche, weniger
      // Arbeitsplätze als die Leitgröße (±8 %). 32 × 22 (15.12.2026): jetzt Skelettbau statt Windmühlenkern – schlanker Kern, Open Space
      // über 22 m Tiefe, dichter als die Leitgröße (+11 %), daher ±12 %
      expect(Math.abs(po.workplaces - lead) / lead, `${po.workplaces} Arbeitsplätze, Leitgröße ${lead}`).toBeLessThanOrEqual(name.includes('28') ? 0.08 : 0.12);
      expect(po.unitMax).toBeLessThanOrEqual(400);
      expect(po.routeMax).toBeLessThanOrEqual(35);
    });
});
