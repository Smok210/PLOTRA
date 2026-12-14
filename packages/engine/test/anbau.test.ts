// Anbau an Brandwände der Nachbarn (Dok. 121 K0/K1, Nutzer 14.12.2026: Vorgabe)
import { describe, expect, it } from 'vitest';
import { checkSetbacks, firewallEdges } from '../src/abstand.js';
import { scenarioSetbackCheck } from '../src/abstandScenario.js';
import { generateOnParcel } from '../src/generate.js';
import { buildingQuads, makeZone, rect } from './helpers.js';
import type { Building } from '../src/types.js';

// Grundstück 60 × 40 (x 0…60, y 0…40), Nachbar nördlich mit Wand auf der Grenze (y = 40,3)
const P = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }];
const north = (x0: number, x1: number, gap = 0.3) => ({ id: 'n', parts: [{ quad: [{ x: x0, y: 40 + gap }, { x: x1, y: 40 + gap }, { x: x1, y: 52 }, { x: x0, y: 52 }], height: 16 }] });

describe('firewallEdges', () => {
  it('erkennt die Nordkante mit Nachbarwand auf der Grenze', () => {
    const fw = firewallEdges(P, undefined, [north(0, 60)]);
    expect(fw).toHaveLength(1);
    expect(Math.min(fw[0].a.y, fw[0].b.y)).toBeCloseTo(40, 6);
    expect(fw[0].share).toBeGreaterThan(0.95);
    expect(fw[0].height).toBe(16);
  });
  it('nicht bei Abstand, zu wenig Deckung oder an einer Straße', () => {
    expect(firewallEdges(P, undefined, [north(0, 60, 3)])).toHaveLength(0);
    expect(firewallEdges(P, undefined, [north(0, 20)])).toHaveLength(0);
    expect(firewallEdges(P, [{ a: { x: 60, y: 40 }, b: { x: 0, y: 40 }, half: 6 }], [north(0, 60)])).toHaveLength(0);
    // zwei Nachbarn zusammen über die Hälfte
    expect(firewallEdges(P, undefined, [north(0, 18), { ...north(30, 45), id: 'm' }])).toHaveLength(1);
  });
});

describe('Abstandsflächen an der Anbaukante', () => {
  const bld = { id: 'b', parts: [{ quad: [{ x: 7, y: 28 }, { x: 53, y: 28 }, { x: 53, y: 40 }, { x: 7, y: 40 }], height: 16 }] };
  it('Wand auf der Anbaukante braucht keine Abstandsfläche, die Brandwand des Nachbarn wirft keine', () => {
    const nb = north(0, 60);
    const plain = checkSetbacks([bld], { polygon: P }, undefined, 0.5, [nb]);
    expect(plain.violations).toBeGreaterThan(0);
    const fw = firewallEdges(P, undefined, [nb]);
    const ok = checkSetbacks([bld], { polygon: P, boundaryEdges: fw }, undefined, 0.5, [nb]);
    expect(ok.violations).toBe(0);
    expect(ok.areas.some((a) => a.notes?.includes('boundary'))).toBe(true);
  });
  it('an den übrigen Nachbarkanten bleibt die Abstandsfläche Pflicht', () => {
    const fw = firewallEdges(P, undefined, [north(0, 60)]);
    const west = { id: 'w', parts: [{ quad: [{ x: 0, y: 5 }, { x: 12, y: 5 }, { x: 12, y: 25 }, { x: 0, y: 25 }], height: 16 }] };
    expect(checkSetbacks([west], { polygon: P, boundaryEdges: fw }, undefined, 0.5, [north(0, 60)]).violations).toBeGreaterThan(0);
  });
});

describe('Generator baut an die Brandwand an', () => {
  // Zone 80 × 50 (x −40…40, y −25…25), Straße im Süden, Nachbarzeile im Norden mit Brandwand auf der Grenze
  const z0 = makeZone(rect(80, 50));
  const zone = { ...z0, properties: { ...z0.properties, streetHalfWidths: [7.5, 0, 0, 0] } } as typeof z0;
  const ctx = [{ id: 'n', polygon: [{ x: -40, y: 25.2 }, { x: 40, y: 25.2 }, { x: 40, y: 37 }, { x: -40, y: 37 }], height: 16 }];
  const inputs = { setbackRules: { enabled: true }, targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 6 };
  const maxY = (bs: Building[]) => Math.max(...bs.flatMap((b) => buildingQuads(b).flat().map((p) => p.y)));
  it('ein Gebäude steht auf der Nordgrenze, ohne Verstoß', () => {
    const r = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], contextBuildings: ctx });
    const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
    expect(bs.length).toBeGreaterThan(0);
    expect(maxY(bs)).toBeGreaterThan(24.5);
    expect(scenarioSetbackCheck([...bs, zone], undefined, ctx).violations).toBe(0);
    expect(r.messages.some((m) => /fire walls/.test(m.message))).toBe(true);
  });
  it('ohne Brandwand (Nachbar 4 m entfernt) bleibt der Abstand', () => {
    const far = [{ ...ctx[0], polygon: ctx[0].polygon.map((p) => ({ x: p.x, y: p.y + 4 })) }];
    const r = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], contextBuildings: far });
    const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
    expect(maxY(bs)).toBeLessThan(22.5);
    expect(r.messages.some((m) => /fire walls/.test(m.message))).toBe(false);
  });
});
