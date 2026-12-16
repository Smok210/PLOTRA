/**
 * Trapez-Bürohaus (Nutzer 16.12.2026: „trapezförmige Anpassungen für Bürogebäude“, Referenz Großraum mit schräger Längsfassade):
 * ein Haus mit dem gezeichneten Umriss, Kern mit Treppe in der Mitte, obere Arbeitszone parallel zur Schräge, jeder Raum erreichbar,
 * Möbel ganz in ihrem Raum.
 */
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { furnRect, officeBlockLayouts, officeZonesOf, pointInRing } from '../src/officeRooms.js';
import { trapezFrame } from '../src/officeTrapez.js';
import { unreachableRooms } from './support/officeAccess.js';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const FORMS: [string, { x: number; y: number }[], number][] = [
  ['Referenz 28,8 × 16,6/14,9', P([[0, 0], [28.8, 0], [28.8, 14.9], [0, 16.6]]), 28],
  ['Referenz 25,1 × 17,4/12,5', P([[0, 0], [25.1, 0], [25.1, 12.5], [0, 17.4]]), 16],
  ['45 × 21/15', P([[0, 0], [45, 0], [45, 15], [0, 21]]), 50],
  ['gedreht 40 × 15/19', P([[0, 0], [40, 0], [40, 15], [0, 19]]).map((p) => ({ x: 100 + p.x * Math.cos(0.5) - p.y * Math.sin(0.5), y: 40 + p.x * Math.sin(0.5) + p.y * Math.cos(0.5) })), 30],
];

describe('Trapez-Bürohaus', () => {
  it('Erkennung: Rechteck und schiefes Viereck ohne rechte Winkel sind keine Trapeze', () => {
    expect(trapezFrame(P([[0, 0], [30, 0], [30, 16], [0, 16]]))).toBeNull();
    expect(trapezFrame(P([[0, 0], [30, 0], [34, 16], [-3, 15]]))).toBeNull();
    expect(trapezFrame(FORMS[0]![1])).not.toBeNull();
  });
  for (const [name, poly, minWp] of FORMS)
    it(name, () => {
      const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.5, functionId: 'office' })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
      const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: { type: string; footprint: { type: string; polygon?: { x: number; y: number }[] }; detailing: { meshDatas: never[] } }[] };
      const bs = r.plotraObjects.filter((o) => o.type === 'building');
      expect(bs.length, 'ein Haus').toBe(1);
      const b = bs[0]!;
      expect(b.footprint.type).toBe('polygon');
      // Umriss = gezeichnetes Viereck (Ecken je ≤ 5 cm)
      for (const p of poly) expect(Math.min(...b.footprint.polygon!.map((q) => Math.hypot(q.x - p.x, q.y - p.y))), 'Ecke').toBeLessThan(0.05);
      // Meshes im Umriss
      const inPoly = (x: number, y: number) => pointInRing({ x, y }, b.footprint.polygon!) || b.footprint.polygon!.some((q, i, a) => { const n = a[(i + 1) % a.length]!; const dx = n.x - q.x, dy = n.y - q.y, l = dx * dx + dy * dy, t = Math.max(0, Math.min(1, ((x - q.x) * dx + (y - q.y) * dy) / l)); return Math.hypot(q.x + t * dx - x, q.y + t * dy - y) < 0.05; });
      for (const m of b.detailing.meshDatas as { mesh: { positions: number[] } }[]) for (let i = 0; i < m.mesh.positions.length; i += 3) expect(inPoly(m.mesh.positions[i]!, m.mesh.positions[i + 1]!), 'Mesh im Umriss').toBe(true);
      const { cores } = officeZonesOf(b.detailing.meshDatas, 1);
      expect(cores.length, 'Kern').toBeGreaterThan(0);
      let wp = 0;
      for (const [, L] of officeBlockLayouts(b.detailing.meshDatas, 1)) {
        wp += L.workplaces;
        expect(L.findings, 'Befunde').toEqual([]);
        expect(unreachableRooms(L), 'erreichbar').toEqual([]);
        expect((L.coreFits ?? []).some((f) => f.items.some((i) => i.kind === 'treppe')), 'Treppe im Kern').toBe(true);
        for (const x of L.furniture) {
          const host = L.rooms.find((rm) => pointInRing(x.at, rm.ring));
          expect(host, `${x.type} in einem Raum`).toBeTruthy();
          const c = furnRect(x), m = c.reduce((s, p) => ({ x: s.x + p.x / c.length, y: s.y + p.y / c.length }), { x: 0, y: 0 });
          for (const p of c) expect(pointInRing({ x: p.x + (m.x - p.x) * 0.03, y: p.y + (m.y - p.y) * 0.03 }, host!.ring), `${x.type} ganz im Raum`).toBe(true);
        }
      }
      expect(wp, 'Arbeitsplätze').toBeGreaterThanOrEqual(minWp);
    });
});
