// Bürogeschoss als Grundriss (Dok. 121 N3): Varianten je Abschnitt aus dem Zonenplan – Modell lesbar, Zeichnung mit Möbeln, Editor
// verschiebt Innenwände wie bei Wohnungen
import { describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { officePlansOf } from './officeFloorModel';
import { parseFpModel } from './floorPlanDto';
import { drawFromModel } from './planModelDraw';
import { applyPlanOps } from './planEdit';
import { OFFICE_BLOCK } from './groundBlock';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const regen = (poly: { x: number; y: number }[]) => {
  const b = {
    id: 'o', type: 'building', footprint: { type: 'polygon', polygon: poly },
    detailing: { type: 'basic', floors: Array.from({ length: 3 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.75, functionId: 'office' })), niaToGfaRatio: 0.75 },
    transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true }
  };
  const r = regenerateBuilding({ building: b, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: { type: string }[] };
  return r.plotraObjects.find((o) => o.type === 'building') as never;
};

describe('Bürogeschoss als Grundriss (N3)', () => {
  for (const [name, poly] of [['Zeile 13 m', P([[0, 0], [60, 0], [60, 13], [0, 13]])], ['Winkel 16 m', P([[0, 0], [50, 0], [50, 45], [34, 45], [34, 16], [0, 16]])], ['Open Space 20 m', P([[0, 0], [60, 0], [60, 20], [0, 20]])]] as const)
    it(name, () => {
      const b = regen(poly as never);
      const vs = officePlansOf(b, 1);
      expect(vs?.length).toBeGreaterThan(0);
      let wp = 0;
      for (const { blockIndex, variant } of vs!) {
        expect(blockIndex).toBeGreaterThanOrEqual(OFFICE_BLOCK);
        const m = parseFpModel(variant);
        expect(m, 'Modell lesbar').not.toBeNull();
        const md = m![0]!;
        expect(md.rooms.length).toBeGreaterThan(2);
        expect(md.windows.length).toBeGreaterThan(0);
        expect(md.doors.length).toBeGreaterThan(0);
        for (const f of md.furniture) expect(md.walls.some((w) => w.id === f.refWallId)).toBe(true);
        // jede Tür verbindet zwei Räume; jedes Büro mit Arbeitsplätzen hat eine Tür
        for (const d of md.doors) expect(d.rooms.every((r) => !!r), `Tür ${d.id}`).toBe(true);
        for (const r of md.rooms.filter((x) => x.type === 'BUERO' && md.furniture.some((f) => f.roomId === x.id && f.type === 'schreibtisch'))) expect(md.doors.some((d) => d.rooms.includes(r.id)), `Raum ${r.id}`).toBe(true);
        const dr = drawFromModel(variant);
        expect(dr, 'Zeichnung').not.toBeNull();
        expect(dr!.symbols.filter((s) => s.type === 'schreibtisch').length, 'Tische als Symbole').toBe(md.furniture.filter((f) => f.type === 'schreibtisch').length);
        wp += variant.units.reduce((s, u) => s + u.persons, 0);
        // Editor: eine Innenwand (Zellwand) verschieben
        const inner = md.walls.find((w) => w.kind === 'innen' && md.rooms.filter((r) => r.wallIds.includes(w.id)).every((r) => r.type === 'BUERO'));
        if (inner) {
          const res = applyPlanOps(variant, [{ op: 'wall.move', id: inner.id, delta: 0.2 }]);
          expect(res.skipped, 'Wand verschiebbar').toBe(0);
        }
      }
      expect(wp).toBeGreaterThan(10);
    });
});

describe('Raumprogramm im Bürogeschoss (N6)', () => {
  it('Programmräume tragen Name und Raumart, Türen verbinden zwei Räume, Modell lesbar', async () => {
    const { planProgram } = await import('@plotra/engine/programPlan');
    const b = regen(P([[0, 0], [60, 0], [60, 13], [0, 13]])) as { id: string; detailing: { meshDatas: never } };
    const rooms = [
      { id: 'b1', bereich: 'Team', name: 'Teambüro', anzahl: 2, flaecheM2: 40, raumart: 'BUERO', tageslicht: true },
      { id: 'b2', bereich: 'Team', name: 'Besprechung', anzahl: 1, flaecheM2: 25, raumart: 'BESPRECHUNG', tageslicht: true },
      { id: 'b3', bereich: 'Team', name: 'Archiv', anzahl: 1, flaecheM2: 12, raumart: 'LAGER', tageslicht: false }
    ];
    const p = { nutzung: 'office', quelle: 't', rooms, edges: [] } as never;
    const res = planProgram(p, [{ id: b.id, meshDatas: b.detailing.meshDatas }], { b1: 1, b2: 1, b3: 1 });
    expect(res.unplaced).toEqual([]);
    const vs = officePlansOf(b as never, 1, res);
    expect(vs?.length).toBeGreaterThan(0);
    const labels = vs!.flatMap(({ variant }) => variant.units.flatMap((u) => u.rooms.map((r) => r.label)));
    expect(labels.filter((l) => l === 'Teambüro').length).toBeGreaterThanOrEqual(2);
    expect(labels).toContain('Besprechung');
    expect(labels).toContain('Archiv');
    for (const { variant } of vs!) {
      const md = parseFpModel(variant)![0]!;
      for (const d of md.doors) expect(d.rooms.every((r) => !!r)).toBe(true);
    }
    // ohne Programm bleibt der Zonenplan-Grundriss
    expect(officePlansOf(b as never, 1)?.[0]?.variant.units.flatMap((u) => u.rooms.map((r) => r.label))).not.toContain('Teambüro');
  });
});
