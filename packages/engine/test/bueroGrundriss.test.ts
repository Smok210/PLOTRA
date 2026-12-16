/**
 * Prüfstand Büro-Grundriss (Dok. 121 §15, N3): dieselben Formen wie N2 (Zeile, Winkel, U, Hof × Zellen 13 m / Kombi 16 m / Open Space
 * 20 m, Punkthäuser). Abnahme: Wände auf Achsen; Arbeitsplätze nach ASR A1.2 (Grundfläche, Bewegungsfläche); jeder Raum mit
 * Arbeitsplätzen mit Sichtverbindung.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION, plannedOffice } from '../src/index.js';
import { OFFICE_GRID, officeBlockLayouts, officeFloorLayout, officeZonesOf } from '../src/officeRooms.js';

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
    id: 'o', type: 'building', footprint: { type: 'polygon', polygon: poly },
    detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.75, functionId: 'office' })), niaToGfaRatio: 0.75 },
    transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true },
  };
  const r = regenerateBuilding({ building: b, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: any[] };
  return r.plotraObjects.filter((o) => o.type === 'building');
};

const CASES: [string, { x: number; y: number }[]][] = [
  ...Object.entries(FORMS).flatMap(([f, poly]) => Object.entries(DEPTHS).map(([k, D]) => [`${f} · ${k}`, poly(D)] as [string, { x: number; y: number }[]])),
  ['Punkthaus 32 × 22', P([[0, 0], [32, 0], [32, 22], [0, 22]])],
  ['Punkthaus 28 × 28', P([[0, 0], [28, 0], [28, 28], [0, 28]])],
];

describe('Prüfstand Büro-Grundriss (Dok. 121 N3)', () => {
  for (const [name, poly] of CASES)
    it(name, () => {
      const bs = regen(poly);
      let wp = 0, wpN2 = 0, cells = 0, onAxis = 0, cellZones = 0, noCore = 0;
      for (const b of bs) {
        const { zones, cores } = officeZonesOf(b.detailing.meshDatas, 1);
        expect(zones.length).toBeGreaterThan(0);
        const L = officeFloorLayout(zones, cores);
        cellZones += zones.filter((z) => z.kind === 'Work' && z.form !== 'OS').length;
        noCore += L.findings.filter((f) => f.kind === 'unitNoCore').length;
        wp += L.workplaces;
        wpN2 += plannedOffice(b).get('office')!.workplaces / b.detailing.blocks[0].numberOfFloors;
        expect(L.findings.filter((f) => f.kind === 'noSight'), 'Sichtverbindung').toEqual([]);
        expect(L.findings.filter((f) => f.kind === 'asrArea'), 'Grundfläche ASR').toEqual([]);
        expect(L.findings.filter((f) => f.kind === 'asrMove'), 'Bewegungsfläche ASR').toEqual([]);
        expect(L.findings.filter((f) => f.kind === 'noAccess'), 'jeder Arbeitsraum erreichbar').toEqual([]);
        // Wände auf Achsen: Zellbreiten (längs der Fassade) Vielfache des Rasters, nur das letzte Feld einer Zone nimmt den Rest
        for (const r of L.rooms.filter((x) => x.kind === 'single' || x.kind === 'double')) {
          cells++;
          const e = [0, 1, 2, 3].map((k) => Math.hypot(r.ring[(k + 1) % 4]!.x - r.ring[k]!.x, r.ring[(k + 1) % 4]!.y - r.ring[k]!.y));
          const w = Math.min(e[0]!, e[1]!);
          const along = [e[0]!, e[1]!].some((x) => Math.abs(x / OFFICE_GRID - Math.round(x / OFFICE_GRID)) < 0.01);
          if (along) onAxis++;
          expect(w).toBeGreaterThan(2.5);
        }
        expect(L.walls.some((w) => w.kind === 'aussen')).toBe(true);
        expect(L.doors.length).toBeGreaterThan(0);
      }
      console.log(`N3 ${name}: ${wp} AP (N2 ${Math.round(wpN2)}), Zellen ${cells}, auf Achsen ${onAxis}, Einheiten ohne Kern ${noCore}`);
      expect(wp).toBeGreaterThan(0);
      // je Zone nimmt höchstens das letzte Feld den Rest auf
      expect(cells - onAxis, 'Zellen neben den Achsen').toBeLessThanOrEqual(cellZones);
    });

  it('je Abschnitt: Fugen ohne Außenwand, eine Fugenwand', () => {
    const b = regen(FORMS.Zeile!(13))[0];
    const lays = officeBlockLayouts(b.detailing.meshDatas, 1);
    expect(lays.size).toBe(b.detailing.blocks.length);
    const xs = b.detailing.blocks.slice(1).map((k: { centerline: { x: number }[] }) => k.centerline[0]!.x);
    for (const [bi, L] of lays) {
      expect(L.findings.filter((f) => f.kind === 'noSight')).toEqual([]);
      for (const x of xs) {
        const at = L.walls.filter((w) => Math.abs(w.a.x - x) < 0.05 && Math.abs(w.b.x - x) < 0.05);
        expect(at.some((w) => w.kind === 'aussen'), `Abschnitt ${bi}, Fuge x=${x}`).toBe(false);
      }
    }
    // jede Fuge: Wand in genau einem der beiden Abschnitte
    for (const x of xs) {
      const drawn = [...lays.values()].filter((L) => L.walls.some((w) => w.kind === 'innen' && Math.abs(w.a.x - x) < 0.05 && Math.abs(w.b.x - x) < 0.05)).length;
      expect(drawn, `Fuge x=${x}`).toBe(1);
    }
  });

  it('Punkthaus schräg, Zellen vor dem Kern (Browserfall 14.12.)', () => {
    const md = JSON.parse(readFileSync(new URL('./fixtures/buero-punkthaus-schraeg.json', import.meta.url), 'utf8'));
    const lays = officeBlockLayouts(md, 3);
    const L = lays.get(0)!;
    expect(L.findings.filter((f) => f.kind !== 'unitNoCore'), 'Befunde').toEqual([]);
    expect(L.doors.filter((d) => d.kind === 'innen').length).toBeGreaterThanOrEqual(L.rooms.filter((r) => r.workplaces).length);
  });
});
