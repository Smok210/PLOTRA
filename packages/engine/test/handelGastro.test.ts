// Handel und Gastronomie mit Grundriss (unabhängige Paritätsprüfung 15.12.2026: bisher nur Baukörper): Büro-Zonenschema mit Verkaufsraum
// bzw. Gastraum, Lager, Küche, Personal und WC – auf Zeile, Winkel, U, Achteck und Rundbau
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { officeBlockLayouts } from '../src/officeRooms.js';

type P = { x: number; y: number };
const R = (pts: number[][]) => pts.map(([x, y]) => ({ x: x!, y: y! }));
const SHAPES: Record<string, P[]> = {
  Zeile: R([[0, 0], [60, 0], [60, 18], [0, 18]]),
  Winkel: R([[0, 0], [50, 0], [50, 16], [16, 16], [16, 40], [0, 40]]),
  U: R([[0, 0], [60, 0], [60, 40], [44, 40], [44, 16], [16, 16], [16, 40], [0, 40]]),
  Achteck: Array.from({ length: 8 }, (_, i) => ({ x: 16 * Math.cos((i * Math.PI) / 4 + Math.PI / 8), y: 16 * Math.sin((i * Math.PI) / 4 + Math.PI / 8) })),
  Rund30: Array.from({ length: 24 }, (_, i) => ({ x: 15 * Math.cos((i * Math.PI) / 12), y: 15 * Math.sin((i * Math.PI) / 12) })),
};
const inside = (p: P, ring: P[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b = ring[j]!; if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };

function plan(poly: P[], use: string) {
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 3 }, () => ({ height: 4.5, functionId: use })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: any[] };
  const out = { simple: 0, main: 0, furnished: 0, names: new Set<string>(), types: new Set<string>(), workplaces: 0, findings: [] as string[] };
  for (const b of r.plotraObjects.filter((o) => o.type === 'building')) {
    if (b.detailing.type !== 'detailed') { out.simple++; continue; }
    for (const [, L] of officeBlockLayouts(b.detailing.meshDatas, 1)) {
      out.workplaces += L.workplaces;
      for (const x of L.rooms) if (x.name) out.names.add(x.name);
      for (const f of L.furniture) out.types.add(f.type);
      // Haupträume ab 20 m² sind eingerichtet
      const main = L.rooms.filter((x) => x.kind === 'open' && x.area >= 20);
      out.main += main.length;
      out.furnished += main.filter((x) => L.furniture.some((m) => inside(m.at, x.ring))).length;
      for (const f of L.findings) out.findings.push(f.kind);
    }
  }
  return out;
}

describe('Handel und Gastronomie mit Grundriss', () => {
  for (const [n, poly] of Object.entries(SHAPES))
    for (const use of ['retail', 'gastro'])
      it(`${use} ${n}`, () => {
        const m = plan(poly, use);
        expect(m.simple, 'jedes Teil mit Grundriss').toBe(0);
        expect(m.workplaces).toBe(0);
        expect(m.main).toBeGreaterThan(0);
        expect(m.furnished, 'Verkaufs-/Gasträume eingerichtet').toBe(m.main);
        expect(m.findings).toEqual([]);
        if (use === 'retail') { expect(m.names.has('Verkauf')).toBe(true); expect(m.types.has('regal')).toBe(true); expect(m.types.has('schreibtisch')).toBe(false); }
        else { expect(m.names.has('Gastraum')).toBe(true); expect(m.names.has('Küche')).toBe(true); expect(m.types.has('esstisch')).toBe(true); expect(m.types.has('kuechenzeile')).toBe(true); }
      }, 120000);
});
