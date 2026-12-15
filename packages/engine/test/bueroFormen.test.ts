// Bürogrundrisse auf freien Gebäudeformen (Dok. 121, 15.12.2026): Knick, U, T, Z, Trapez (schräge Stirn), schmale und tiefe Zeile, Hof –
// je Zellen und Open Space: jeder Raum erreichbar, Arbeitsplätze vorhanden, kein Möbel außerhalb seines Raums oder im Flur,
// Bewegungsflächen vor den Tischen (ASR A1.2) bis auf Einzelfälle frei.
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { furnRect, officeBlockLayouts, pointInRing } from '../src/officeRooms.js';
import { clipPolygon } from '../src/geometry.js';
import { unreachableOnFloor, unreachableRooms } from './support/officeAccess.js';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const R = (w: number, h: number) => P([[0, 0], [w, 0], [w, h], [0, h]]);
const D = 13.5;
const FORMS: Record<string, { x: number; y: number }[]> = {
  Knick: P([[0, 0], [30, 0], [55, 12], [55 - 6, 12 + 12.2], [27, D], [0, D]]),
  U: P([[0, 0], [60, 0], [60, 40], [60 - D, 40], [60 - D, D], [D, D], [D, 40], [0, 40]]),
  T: P([[0, 0], [60, 0], [60, D], [37, D], [37, 40], [23, 40], [23, D], [0, D]]),
  Z: P([[0, 0], [40, 0], [40, 30], [70, 30], [70, 30 + D], [40 - D, 30 + D], [40 - D, D], [0, D]]),
  'Zeile 12': R(60, 12),
  'Zeile 21': R(70, 21),
  Trapez: P([[0, 0], [60, 0], [52, 16], [6, 16]]),
  Hof: P([[0, 0], [70, 0], [70, 60], [0, 60], [0, 0], [D, D], [D, 60 - D], [70 - D, 60 - D], [70 - D, D], [D, D]]),
};

describe('Prüfstand Büro auf freien Formen', () => {
  for (const [name, poly] of Object.entries(FORMS))
    it(name, () => {
      const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.5, functionId: 'office' })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
      const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as { plotraObjects: { type: string; detailing: { meshDatas: unknown[] } }[] };
      for (const fit of [undefined, { '*': 'open' as const }]) {
        let ap = 0, move = 0, desks = 0;
        for (const b of r.plotraObjects.filter((o) => o.type === 'building'))
          for (const [, L] of officeBlockLayouts(b.detailing.meshDatas as never, 1, fit)) {
            ap += L.workplaces;
            expect(unreachableRooms(L), 'erreichbar').toEqual([]);
            // Kerntüren nur zu Flur oder Arbeitsfläche, nie in WC, Teeküche, Kopierraum oder Lager (Nutzer 15.12.2026)
            for (const x of L.doors.filter((d) => d.kind === 'treppenhaus'))
              expect(L.rooms.find((rm) => pointInRing(x.into, rm.ring))?.kind ?? 'corridor', 'Kerntür').not.toMatch(/^(wc|kitchen|copy|storage)$/);
            for (const x of L.furniture) {
              const host = L.rooms.find((rm) => pointInRing(x.at, rm.ring));
              expect(host, `${x.type} in einem Raum`).toBeTruthy();
              expect(host!.kind, `${x.type} nicht im Flur`).not.toBe('corridor');
              // Ecken (2 cm eingerückt) im Raum
              const c = furnRect(x), m = c.reduce((s, p) => ({ x: s.x + p.x / c.length, y: s.y + p.y / c.length }), { x: 0, y: 0 });
              for (const p of c) expect(pointInRing({ x: p.x + (m.x - p.x) * 0.03, y: p.y + (m.y - p.y) * 0.03 }, host!.ring), `${x.type} ganz im Raum`).toBe(true);
            }
            desks += L.furniture.filter((x) => x.type === 'schreibtisch').length;
            move += L.findings.filter((f) => f.kind === 'asrMove').length;
          }
        expect(ap, `${fit ? 'Open Space' : 'Zellen'}: Arbeitsplätze`).toBeGreaterThan(10);
        expect(move, 'Bewegungsflächen').toBeLessThanOrEqual(Math.max(2, desks * 0.03));
      }
    });
});

// Erdgeschoss (15.12.2026): Foyer mit Empfang am Haupttreppenhaus, erreichbar; Obergeschosse ohne Foyer
describe('Büro-Erdgeschoss mit Foyer', () => {
  for (const [name, poly] of [['Zeile 60 × 13,5', R(60, 13.5)], ['Zeile 48 × 16,2', R(48, 16.2)], ['Winkel', FORMS.U!]] as const)
    it(name, () => {
      const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.5, functionId: 'office' })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
      const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as { plotraObjects: { type: string; detailing: { meshDatas: unknown[] } }[] };
      const b = r.plotraObjects.find((o) => o.type === 'building')!;
      const eg = [...officeBlockLayouts(b.detailing.meshDatas as never, 0).values()];
      const foyer = eg.flatMap((L) => L.rooms).filter((x) => x.kind === 'lobby');
      expect(foyer.length, 'ein Foyer').toBe(1);
      expect(foyer[0]!.area).toBeGreaterThanOrEqual(18);
      expect(eg.flatMap((L) => L.furniture).some((f) => f.type === 'bartresen' && pointInRing(f.at, foyer[0]!.ring)), 'Empfangstresen').toBe(true);
      for (const L of eg) expect(unreachableRooms(L)).toEqual([]);
      expect([...officeBlockLayouts(b.detailing.meshDatas as never, 1).values()].flatMap((L) => L.rooms).some((x) => x.kind === 'lobby')).toBe(false);
    });
});

// Vieleck (16.12.2026): Ring um einen Lichthof ≥ 12 m (courtyardRing courtMin), höchstens drei Ecken je Lauf (skeletonRun); kleiner
// als der Ring mit Lichthof: Zeilen. Alle Räume erreichbar, Arbeitsplätze vorhanden, Möbel nicht im Flur.
describe('Büro auf Vielecken', () => {
  const ngon = (n: number, r: number) => Array.from({ length: n }, (_, k) => ({ x: r * Math.cos((2 * Math.PI * k) / n), y: r * Math.sin((2 * Math.PI * k) / n) }));
  for (const [name, poly] of [['Fünfeck Ø 48', ngon(5, 24)], ['Sechseck Ø 40', ngon(6, 20)], ['Sechseck Ø 48', ngon(6, 24)], ['Achteck Ø 44', ngon(8, 22)], ['Rundbau Ø 50', ngon(32, 25)]] as const)
    it(name, () => {
      const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.5, functionId: 'office' })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
      const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as { plotraObjects: { type: string; detailing: { meshDatas: unknown[] } }[] };
      let ap = 0;
      for (const b of r.plotraObjects.filter((o) => o.type === 'building')) {
        const lays = [...officeBlockLayouts(b.detailing.meshDatas as never, 1).values()];
        expect(unreachableOnFloor(lays).flat(), 'erreichbar').toEqual([]);
        // keine überlappenden Räume (stumpfe Ecken: Gehrung statt Eckknoten)
        const rings = lays.flatMap((L) => L.rooms.map((rm) => rm.ring));
        let ov = 0;
        for (let i = 0; i < rings.length; i++) for (let j = i + 1; j < rings.length; j++) ov += overlap(rings[i]!, rings[j]!);
        expect(ov, 'Überlappung m²').toBeLessThan(2);
        for (const L of lays) {
          ap += L.workplaces;
          expect(L.findings.filter((f) => f.kind === 'unitNoCore' || f.kind === 'noAccess'), 'Zugang').toEqual([]);
          for (const x of L.furniture) expect(L.rooms.find((rm) => pointInRing(x.at, rm.ring))?.kind, `${x.type} nicht im Flur`).not.toBe('corridor');
        }
        // Kerne: Rettungsweg ≤ 35 m, nicht mehr als nötig (≤ 1 je 600 m² Geschossfläche + 1)
        const cores = (b.detailing.meshDatas as { properties: { type: string; floorIndex?: number } }[]).filter((m) => m.properties.type === 'staircase' && m.properties.floorIndex === 1).length;
        expect(cores, 'Kerne').toBeLessThanOrEqual(Math.ceil(Math.abs(areaOf(poly)) / 600) + 1);
      }
      expect(ap).toBeGreaterThan(15);
    });
});

function areaOf(r: readonly { x: number; y: number }[]): number {
  return r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p.x * q.y - q.x * p.y; }, 0) / 2;
}
function overlap(A: { x: number; y: number }[], B: { x: number; y: number }[]): number {
  const ccw = (r: { x: number; y: number }[]) => (areaOf(r) < 0 ? [...r].reverse() : r);
  const b = ccw(B);
  // Clip braucht ein konvexes Clip-Polygon
  if (!b.every((p, i) => { const q = b[(i + 1) % b.length]!, t = b[(i + 2) % b.length]!; return (q.x - p.x) * (t.y - q.y) - (q.y - p.y) * (t.x - q.x) >= -1e-6; })) return 0;
  const c = clipPolygon(ccw(A), b);
  return c.length >= 3 ? Math.abs(areaOf(c)) : 0;
}
