/**
 * Hals einer L-Wohnung (Nutzer 11.12.2026: „eine Wohnung wurde im schematischen Grundriss erzeugt, die nicht generiert werden konnte –
 * ich musste erst die Grenze verschieben, damit der schmale Schenkel des 3-Zimmer-L-Winkels so breit war, dass er planbar war“).
 * Riegel der Engine (60 × 20 m, AF4_a): 3-Zi-L um den Kern, Schenkel an der Südfassade 3,5 m breit und nur über diese Breite angebunden.
 * Echter Generatorlauf (v2, wie der Server):
 * - ohne die Regel (legs: false) plant der Generator den Schenkel bei 3,25 m, bei 3,0 m nicht mehr (alle 3-Zi-Muster verworfen) – die
 *   Mindestbreite legNeckMin der Engine;
 * - mit der Regel bleibt die Grenze beim Überstreichen an 3,25 m stehen (plant), bis der Schenkel ganz überstrichen ist.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { fieldArea, fieldNeck, generateOnParcel, legNeckMin, sweepTeilungBoundary, teilungNiaRatio, unitTypeForArea } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, newCaches, resetDeriveMemo } from '@/host';

type Pt = { x: number; y: number };
type Field = { id: string; unitType: string; rects: Pt[][] };
const R = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const bbox = (r: Pt[]) => ({ x0: Math.min(...r.map((p) => p.x)), y0: Math.min(...r.map((p) => p.y)), x1: Math.max(...r.map((p) => p.x)), y1: Math.max(...r.map((p) => p.y)) });

function riegel(): any {
  const zone = {
    id: 'zone-hals', type: 'zone',
    footprint: { type: 'polygon', polygon: R(-30, -10, 30, 10) },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' },
  };
  const res = generateOnParcel({
    generativeZone: zone as never,
    inputs: { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 4 } as never,
    plotraObjects: [],
    seed: 2,
  });
  return res.plotraObjects.find((o: { type: string }) => o.type === 'building');
}

/** Typ nach Fläche für Felder außerhalb der Spanne ihres Typs – wie die App nach jeder Bearbeitung (divisionEdit retypeOutOfRange) */
const RANGE: Record<string, [number, number]> = { Studio: [35, 45], '1-bed': [52, 70], '2-bed': [68, 84], '3-bed': [80, 96], '4-bed': [90, 110] };
function retype(t: any, ids: string[], k: number): any {
  return { ...t, fields: t.fields.map((f: Field) => {
    if (!ids.includes(f.id)) return f;
    const nia = fieldArea(f) * k;
    const [lo, hi] = RANGE[f.unitType] ?? [0, Infinity];
    return nia >= lo * 0.95 && nia <= hi * 1.05 ? f : { ...f, unitType: unitTypeForArea(nia) };
  }) };
}

function variants(b: any, teilung: unknown): number {
  const e = structuredClone(b);
  e.detailing.blocks[0].teilung = teilung;
  const g = blockToGenInputs(blocksOfBuilding(e)[0]!, { state: 'SN', effort: 'normal' });
  if (!g.ok) throw new Error(g.reason_de);
  expect(g.parts.length).toBe(1);
  resetDeriveMemo();
  return generate({ ...g.parts[0]!.input, pipeline: 'v2' }, { caches: newCaches() }).variants.length;
}

describe('L-Wohnung mit schmalem Schenkel: echter Generatorlauf', () => {
  it('Schenkel unter 3,25 m plant nicht; die Teilung lässt ihn nicht entstehen', () => {
    const b = riegel();
    const t0 = b.detailing.blocks[0].teilung;
    const k = teilungNiaRatio(b, 0);
    // 3-Zi-L (2-bed, zwei Kacheln): Schenkel = kleinere Kachel, Grenze = seine Kante zum Nachbarn an der Fassade
    const L = t0.fields.find((f: Field) => f.unitType === '2-bed' && f.rects.length === 2) as Field;
    expect(L).toBeTruthy();
    const leg = bbox([...L.rects].sort((a, c) => fieldArea({ rects: [a] }) - fieldArea({ rects: [c] }))[0]!);
    expect(leg.x1 - leg.x0).toBeCloseTo(3.5, 2);
    expect(fieldNeck(L)).toBeCloseTo(3.5, 2);
    expect(legNeckMin('2-bed')).toBe(3.25);
    // Kante x = leg.x0, a → b längs +y, linke Normale −x: negativer Versatz schiebt die Grenze in den Schenkel
    const edge = leg.x0 > 0 ? { a: { x: leg.x0, y: leg.y0 }, b: { x: leg.x0, y: leg.y1 } } : { a: { x: leg.x1, y: leg.y1 }, b: { x: leg.x1, y: leg.y0 } };
    const sweep = (offset: number, legs?: boolean) => {
      const r = sweepTeilungBoundary(t0, { ...edge, offset }, legs === false ? { legs: false } : {});
      if ('error' in r) throw new Error(r.error);
      return { t: retype(r.teilung, r.moved, k), L: r.teilung.fields.find((f: Field) => f.id === L.id) as Field };
    };
    expect(variants(b, t0)).toBeGreaterThan(0);

    // ohne die Regel: 3,25 m plant, 3,0 m nicht
    const ok = sweep(-0.25, false);
    expect(fieldNeck(ok.L)).toBeCloseTo(3.25, 2);
    expect(variants(b, ok.t)).toBeGreaterThan(0);
    const bad = sweep(-0.5, false);
    expect(fieldNeck(bad.L)).toBeCloseTo(3.0, 2);
    expect(variants(b, bad.t)).toBe(0);

    // mit der Regel: 1 m bzw. 2,5 m in den Schenkel → die Grenze bleibt bei 3,25 m stehen, die Wohnung plant
    const clamped = sweep(-1);
    expect(fieldNeck(clamped.L)).toBeCloseTo(3.25, 2);
    expect(variants(b, clamped.t)).toBeGreaterThan(0);
    expect(sweep(-2.5).t).toEqual(clamped.t);
  }, 600_000);
});
