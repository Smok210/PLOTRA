// Prüfstand Zugang (Dok. 121, Nutzer 15.12.2026: „nicht alle Büros zugänglich“): streng von den Treppenhaustüren aus – Flure hängen
// über gemeinsame Kanten zusammen, alle anderen Räume nur über Türen. Ringe, Winkel, Zeilen in drei Tiefen und Punkthäuser.
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { asrBasins, asrMenWc, asrToilets, officeBlockLayouts } from '../src/officeRooms.js';
import { unreachableRooms } from './support/officeAccess.js';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const R = (w: number, h: number) => P([[0, 0], [w, 0], [w, h], [0, h]]);
const FORMS: Record<string, { x: number; y: number }[]> = {
  'Hof 50 × 50, 14 m': P([[0, 0], [50, 0], [50, 50], [0, 50], [0, 0], [14, 14], [14, 36], [36, 36], [36, 14], [14, 14]]),
  'Hof 60 × 60, 16 m': P([[0, 0], [60, 0], [60, 60], [0, 60], [0, 0], [16, 16], [16, 44], [44, 44], [44, 16], [16, 16]]),
  'Winkel 13 m': P([[0, 0], [50, 0], [50, 45], [37, 45], [37, 13], [0, 13]]),
  'Zeile 13,5 m': R(48, 13.5),
  'Zeile 16,2 m': R(56, 16.2),
  'Zeile 18,9 m': R(64, 18.9),
  'Punkthaus 28 × 28': R(28, 28),
  'Punkthaus 32 × 22': R(32, 22),
  'Punkthaus 19 × 18': R(19, 18),
  'Bürohaus 40,5 × 24,3': R(40.5, 24.3),
};

describe('Prüfstand Zugang Büro (Dok. 121)', () => {
  for (const [name, poly] of Object.entries(FORMS))
    it(`${name}: jeder Raum von einem Treppenhaus erreichbar`, () => {
      const b0 = { id: 'o', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.75, functionId: 'office' })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
      const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as { plotraObjects: { type: string; detailing: { meshDatas: unknown[] } }[] };
      for (const b of r.plotraObjects.filter((o) => o.type === 'building'))
        for (const fit of [undefined, { '*': 'open' as const }]) {
          const lays = officeBlockLayouts(b.detailing.meshDatas as never, 1, fit);
          expect(lays.size).toBeGreaterThan(0);
          for (const [bi, L] of lays) expect(unreachableRooms(L).map((i) => `${bi}:${L.rooms[i]!.kind}`)).toEqual([]);
          // Sanitär (Nutzer 15.12.2026): jedes Geschoss hat ein WC – im Kern oder als WC-Anlage der Mittelzone
          const all = [...lays.values()];
          expect(all.some((L) => L.rooms.some((r) => r.kind === 'wc') || (L.coreFits ?? []).some((c) => c.items.some((i) => i.kind === 'wc')))).toBe(true);
          // Möblierung je Raumart: Teeküche mit Zeile, Kopierraum mit Kopierer, Besprechung mit Tisch, WC mit Becken
          const inRoom = (L: (typeof all)[number], kind: string, type: string) =>
            L.rooms.filter((r) => r.kind === kind).every((r) => L.furniture.some((x) => x.type === type && Math.hypot(x.at.x - r.ring.reduce((a, p) => a + p.x, 0) / r.ring.length, x.at.y - r.ring.reduce((a, p) => a + p.y, 0) / r.ring.length) < Math.sqrt(r.area)));
          for (const L of all) {
            expect(inRoom(L, 'kitchen', 'kuechenzeile')).toBe(true);
            expect(inRoom(L, 'copy', 'kopierer')).toBe(true);
            expect(inRoom(L, 'meeting', 'konferenztisch') || L.rooms.every((r) => r.kind !== 'meeting' || r.ref)).toBe(true);
            expect(inRoom(L, 'wc', 'wc') || L.rooms.every((r) => r.kind !== 'wc' || r.ref)).toBe(true);
          }
        }
    });
});

describe('ASR A4.1 Tabelle 2 (Dok. 123 §1.1, niedrige Gleichzeitigkeit)', () => {
  it('Toiletten/Urinale und Handwaschbecken je Geschlecht', () => {
    expect([5, 10, 11, 25, 26, 50, 51, 75, 76, 100, 130, 250, 251, 280].map(asrToilets)).toEqual([1, 1, 2, 2, 3, 3, 5, 5, 6, 6, 7, 11, 12, 12]);
    expect([10, 50, 51, 100, 190, 250, 340].map(asrBasins)).toEqual([1, 1, 2, 2, 3, 4, 5]);
  });
  it('Herren: mindestens ein Drittel Toiletten', () => {
    for (const n of [1, 2, 3, 5, 6, 11]) expect(asrMenWc(n)).toBeGreaterThanOrEqual(n / 3);
  });
});
