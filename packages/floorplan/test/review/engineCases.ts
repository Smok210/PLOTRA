/**
 * Typische Gebäude der Engine und Slot-Kontexte ihrer Abschnitte – gemeinsam genutzt von den Beispielgrundrissen
 * (pattern-previews.test.ts) und dem Feldkorpus der Variantenfabrik (varianten-korpus.test.ts).
 */
import type { GenInput, SlotContext } from '@/model';
import { initData } from '@/host';
import { prepare } from '@/gen/pipeline';
import { buildSlotContexts, canonicalizeContext, partitionFromFields, planShafts } from '@/gen/floor';
import { profileView } from '@/rules';

export type Pt = { x: number; y: number };
export const rectPoly = (w: number, h: number): Pt[] => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
/** L-Zone (rechtwinklig): Schenkel A (x) und B (y), Armdicke T, zentriert */
export const lPoly = (A: number, B: number, T: number): Pt[] => [{ x: 0, y: 0 }, { x: A, y: 0 }, { x: A, y: T }, { x: T, y: T }, { x: T, y: B }, { x: 0, y: B }].map((p) => ({ x: p.x - A / 2, y: p.y - B / 2 }));
/** U-Zone: Außenmaß W × D, Armdicke T (Öffnung nach +y), zentriert */
export const uPoly = (W: number, D: number, T: number): Pt[] => [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: D }, { x: W - T, y: D }, { x: W - T, y: T }, { x: T, y: T }, { x: T, y: D }, { x: 0, y: D }].map((p) => ({ x: p.x - W / 2, y: p.y - D / 2 }));
export const makeZone = (polygon: Pt[]) => ({
  id: 'zone-preview-1',
  type: 'zone',
  footprint: { type: 'polygon', polygon },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Generative zone 1' },
});
export const dist = (s: number, b1: number, b2: number, b3: number, b4: number) => ({
  targetDistribution: [{ name: 'Studio', percentage: s }, { name: '1-bed', percentage: b1 }, { name: '2-bed', percentage: b2 }, { name: '3-bed', percentage: b3 }, { name: '4-bed', percentage: b4 }],
});
/** Wohnungsmixe der Engine: Standard (2–4 Zi), klein (1–3 Zi), groß (2–5 Zi), Familie (3–5 Zi) */
export const MIXES: [string, ReturnType<typeof dist>][] = [
  ['Mix Standard', dist(0, 40, 40, 20, 0)],
  ['Mix klein', dist(30, 40, 30, 0, 0)],
  ['Mix groß', dist(0, 10, 30, 40, 20)],
  ['Mix Familie', dist(0, 0, 20, 50, 30)],
];
export interface EngineCase { label_de: string; polygon: Pt[]; inputs: Record<string, unknown> }
export const fmt = (x: number) => String(x).replace('.', ',');
/** Gebäudeliste, gemischt nach Form, Tiefe und Mix (früh möglichst verschiedene Abschnitte, Laufzeitgrenze s. o.) */
export function engineCases(): EngineCase[] {
  const shapes: [string, (d: number) => { polygon: Pt[]; inputs: Record<string, unknown> }][] = [
    ['Riegel 80 × 30 m', (d) => ({ polygon: rectPoly(80, 30), inputs: { slabBuildings: true, slabDepth: d } })],
    ['Blockrand 70 × 70 m', (d) => ({ polygon: rectPoly(70, 70), inputs: { oShapedBuildings: true, oDepth: d } })],
    ['L-Zone 40/25 m', (d) => ({ polygon: lPoly(40, 25, 20), inputs: { lShapedBuildings: true, lDepth: d } })],
    ['U-Zone 70 × 50 m', (d) => ({ polygon: uPoly(70, 50, 20), inputs: { uShapedBuildings: true, uDepth: d } })],
    ['Riegel 55 × 25 m', (d) => ({ polygon: rectPoly(55, 25), inputs: { slabBuildings: true, slabDepth: d } })],
    ['Blockrand 90 × 60 m', (d) => ({ polygon: rectPoly(90, 60), inputs: { oShapedBuildings: true, oDepth: d } })],
    ['L-Zone 60/30 m', (d) => ({ polygon: lPoly(60, 30, 20), inputs: { lShapedBuildings: true, lDepth: d } })],
    ['Punkthäuser 50 × 50 m (16 m)', () => ({ polygon: rectPoly(50, 50), inputs: { pointHouseBuildings: true, pointHouseVariant: 'pointHouse16m' } })],
    ['Punkthäuser 50 × 50 m (18 m)', () => ({ polygon: rectPoly(50, 50), inputs: { pointHouseBuildings: true, pointHouseVariant: 'pointHouse18m' } })],
  ];
  const depths = [12.5, 11.5, 14, 13.5, 12, 13];
  const out: EngineCase[] = [];
  for (let di = 0; di < depths.length; di++) {
    for (let mi = 0; mi < MIXES.length; mi++) {
      const mix = MIXES[(mi + di) % MIXES.length]!;
      for (const [name, mk] of shapes) {
        const point = name.startsWith('Punkt');
        if (point && di > 0) continue; // Punkthaus: Tiefe aus der Variante, nur einmal je Mix
        const { polygon, inputs } = mk(depths[di]!);
        out.push({ label_de: `${name}${point ? '' : `, Tiefe ${fmt(depths[di]!)} m`}, ${mix[0]}`, polygon, inputs: { ...inputs, floorHeight: 3, targetUnitDistribution: mix[1] } });
      }
    }
  }
  return out;
}

/** Slot-Kontexte (kanonisch) eines Abschnitts mit Teilung: Felder der Teilung als Slots, wie pipeline 'v2' */
export function realContexts(input: GenInput): SlotContext[] {
  const div = input.anchoredDivision;
  if (!div) return [];
  const prep = prepare(input, initData(), 1);
  const Pr = profileView(prep.profile);
  for (const sk of prep.skeletons) {
    const part = partitionFromFields(sk, prep.plate, Pr, input.mix, div).partitions[0];
    if (!part) continue;
    const sp = planShafts(part, sk, prep.plate, Pr);
    return buildSlotContexts(part, sk, sp, prep.plate, Pr.track('slotContext'), input.seed).map(canonicalizeContext);
  }
  return [];
}
