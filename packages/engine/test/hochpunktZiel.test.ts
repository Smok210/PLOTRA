// Hochpunkt an einem Zielpunkt (accentPoint, Nutzer 28.11.2026: „Hochpunkt Ecke Leipziger Str. / Eisenbahnstraße“): der Abschnitt
// am nächsten zur verlangten Ecke bekommt die Geschosse – an jeder der vier Ecken eines Blockrands, auch in einer gedrehten Zone.
import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/index.js';

const zoneObj = (rotation: number) => ({
  id: 'z', type: 'zone',
  footprint: { type: 'polygon', polygon: [{ x: -35, y: -30 }, { x: 35, y: -30 }, { x: 35, y: 30 }, { x: -35, y: 30 }] },
  transformation: { position: { x: 100, y: 50 }, rotation },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' },
});
const inputs = { targetFloorAreaRatio: 2, averageNumberOfFloorsMin: 2, averageNumberOfFloorsMax: 3, maxHeight: 60, oShapedBuildings: true, setbackRules: { enabled: false, factor: 0.4, minDepth: 3 }, accentFloors: 11 };
const rotP = (p: { x: number; y: number }, deg: number) => ({ x: p.x * Math.cos((deg * Math.PI) / 180) - p.y * Math.sin((deg * Math.PI) / 180), y: p.x * Math.sin((deg * Math.PI) / 180) + p.y * Math.cos((deg * Math.PI) / 180) });

/** Mitte des höchsten Abschnitts (Welt) */
function highest(objs: any[]): { x: number; y: number; floors: number } | null {
  let best: { x: number; y: number; floors: number } | null = null;
  for (const o of objs.filter((x) => x.type === 'building' && x.detailing?.type === 'detailed')) {
    for (const b of o.detailing.blocks) {
      const cl = b.centerline as { x: number; y: number }[];
      const c = cl.reduce((a, p) => ({ x: a.x + p.x / cl.length, y: a.y + p.y / cl.length }), { x: 0, y: 0 });
      const w = rotP(c, o.transformation.rotation ?? 0);
      const pt = { x: w.x + o.transformation.position.x, y: w.y + o.transformation.position.y, floors: b.numberOfFloors };
      if (!best || pt.floors > best.floors) best = pt;
    }
  }
  return best;
}

describe('Hochpunkt am Zielpunkt (accentPoint)', () => {
  for (const rotation of [0, 30]) {
    for (const corner of [{ x: -35, y: -30 }, { x: 35, y: -30 }, { x: 35, y: 30 }, { x: -35, y: 30 }]) {
      it(`Zone um ${rotation}° gedreht, Ecke ${corner.x}/${corner.y}: der höchste Abschnitt liegt an dieser Ecke`, () => {
        const c = rotP(corner, rotation);
        const target = { x: 100 + c.x, y: 50 + c.y };
        const r: any = generateOnParcel({ generativeZone: zoneObj(rotation) as any, inputs: { ...inputs, accentPoint: target } as any, plotraObjects: [], seed: 3 } as any);
        const h = highest(r.plotraObjects);
        expect(h?.floors).toBe(11);
        // näher an der verlangten Ecke als an jeder anderen
        const others = [{ x: -35, y: -30 }, { x: 35, y: -30 }, { x: 35, y: 30 }, { x: -35, y: 30 }].map((q) => { const w = rotP(q, rotation); return { x: 100 + w.x, y: 50 + w.y }; });
        const d = (p: { x: number; y: number }) => Math.hypot(h!.x - p.x, h!.y - p.y);
        expect(Math.min(...others.map(d))).toBeCloseTo(d(target), 5);
      });
    }
  }
});
