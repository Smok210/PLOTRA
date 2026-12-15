// Parkhaus, Technik und Hallen mit Grundriss (Prüfauftrag „alle Typologien“, 16.12.2026)
import { describe, expect, it } from 'vitest';
import { volumeLayout, type VolumeKind } from '../src/volumeRooms.js';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';

type P = { x: number; y: number };
const R = (pts: number[][]) => pts.map(([x, y]) => ({ x: x!, y: y! }));
const inside = (p: P, ring: P[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i]!, b = ring[j]!; if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };
const rot = (pts: P[], deg: number) => pts.map((p) => ({ x: p.x * Math.cos((deg * Math.PI) / 180) - p.y * Math.sin((deg * Math.PI) / 180), y: p.x * Math.sin((deg * Math.PI) / 180) + p.y * Math.cos((deg * Math.PI) / 180) }));
const SHAPES: Record<string, P[]> = {
  'Rechteck 60×32': R([[0, 0], [60, 0], [60, 32], [0, 32]]),
  'gedreht 50×34': rot(R([[0, 0], [50, 0], [50, 34], [0, 34]]), 23),
  'Trapez': R([[0, 0], [70, 0], [64, 36], [4, 34]]),
  'Halle 120×60': R([[0, 0], [120, 0], [120, 60], [0, 60]]),
  'T 14 m': R([[0, 0], [50, 0], [50, 14], [32, 14], [32, 50], [18, 50], [18, 14], [0, 14]]),
  'Rund Ø 40': Array.from({ length: 32 }, (_, i) => ({ x: 20 * Math.cos((2 * Math.PI * i) / 32), y: 20 * Math.sin((2 * Math.PI * i) / 32) })),
  'klein 12×8': R([[0, 0], [12, 0], [12, 8], [0, 8]]),
};

describe('Parkhaus, Technik und Hallen mit Grundriss', () => {
  for (const [n, poly] of Object.entries(SHAPES))
    for (const kind of ['parking', 'technical', 'logistics', 'production', 'datacenter'] as VolumeKind[])
      it(`${n} ${kind}`, () => {
        const small = n.startsWith('klein');
        for (const floor of [0, 1]) {
          const lay = volumeLayout(poly, kind, floor, 3);
          if (kind === 'parking' && small) { expect(lay).toBeNull(); continue; }
          expect(lay, 'Grundriss').not.toBeNull();
          const l = lay!;
          expect(l.walls.some((w) => w.kind === 'aussen')).toBe(true);
          for (const m of l.furniture) expect(inside(m.at, poly), `${m.type} im Umriss`).toBe(true);
          if (process.env.PRINT) console.log('V', n, kind, floor, l.rooms.map((r) => `${r.name}:${Math.round(r.area)}`).join(' '), 'Möbel', l.furniture.length);
          if (kind === 'parking') {
            const spots = l.furniture.filter((m) => m.type === 'stellplatz').length;
            // Kennzahl: rund 25–30 m² Deckfläche je Stellplatz
            const area = l.rooms.find((r) => r.raumart === 'GARAGE')!.area;
            // T-Arme 14 m (nur eine Reihe + Gasse) und Rundbau: der Löser selbst schafft ohne Kerne und Rampe nur ~40 m² je Platz
            const odd = n === 'T 14 m' || n === 'Rund Ø 40';
            expect(spots, 'Stellplätze').toBeGreaterThan(area / (odd ? 65 : 35));
            expect(l.rooms.some((r) => r.name === 'Treppenhaus')).toBe(true);
            expect(l.doors.some((d) => d.kind === 'treppenhaus')).toBe(true);
            // Rettungsweg: jeder Platz höchstens 35 m Luftlinie vom nächsten Treppenhaus
            const cs = l.rooms.filter((r) => r.name === 'Treppenhaus').map((r) => ({ x: r.ring.reduce((t, p) => t + p.x, 0) / 4, y: r.ring.reduce((t, p) => t + p.y, 0) / 4 }));
            for (const m of l.furniture) expect(Math.min(...cs.map((c) => Math.hypot(c.x - m.at.x, c.y - m.at.y))), 'Rettungsweg').toBeLessThan(35);
          } else {
            expect(l.rooms.length).toBeGreaterThanOrEqual(small ? 1 : 2);
            if (!small && (kind === 'logistics' || kind === 'production')) for (const k of ['Büro', 'WC', 'Sozialraum']) expect(l.rooms.some((r) => r.name === k), k).toBe(true);
            if (!small && kind === 'logistics') expect(l.furniture.filter((m) => m.type === 'regal').length).toBeGreaterThan(20);
            if (!small && kind === 'datacenter') expect(l.furniture.filter((m) => m.type === 'serverrack').length).toBeGreaterThan(20);
            // Prüfung 16.12.: Technik und Produktion eingerichtet, kleine/schiefe Hallen mit WC und Sozialraum
            if (kind === 'technical') expect(l.furniture.filter((m) => m.type === 'anlage').length, 'Anlagen').toBeGreaterThan(0);
            if (!small && kind === 'production') expect(l.furniture.filter((m) => m.type === 'maschine').length, 'Maschinen').toBeGreaterThan(5);
            if (floor === 0) expect(l.doors.length).toBeGreaterThan(0);
          }
        }
      });
  it('gezeichneter Umriss bleibt ein Baukörper', () => {
    for (const use of ['parking', 'technical', 'logistics']) {
      const poly = SHAPES['Rechteck 60×32']!;
      const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 3 }, () => ({ height: 3, functionId: use })), niaToGfaRatio: 0.9 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
      const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: any[] };
      const bs = r.plotraObjects.filter((o) => o.type === 'building');
      expect(bs.length).toBe(1);
      expect(bs[0].footprint.type).toBe('polygon');
    }
  });
});
