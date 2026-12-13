import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/planModel-laubengang.json';
import { parseFpModel, type FpVariant } from './floorPlanDto';
import { buildingFacade, emptyRecord } from '../scene/facade3d';
import { resolveDesign } from '../scene/facadeDesign';
import type { Block } from '../types';
import { facadeSides } from './facadeEditModel';
import { sideElevation, sideRecord } from './facadeEditDetail';

const base = fixture as unknown as FpVariant;
const block: Block = { centerline: [], typologyId: '', variantId: '', numberOfFloors: 4, floorsBelowLevelZero: 0, firstFloorHeight: 3, floorHeight: 3, isFlipped: null, isMirrored: null, zOffset: 0, floorFunctionIds: ['apartments', 'apartments', 'apartments', 'apartments'] };

describe('Fassade bearbeiten: detaillierte Ansicht einer Seite', () => {
  const design = resolveDesign(null);
  const rec = emptyRecord(design);
  buildingFacade([block], [{ blockIndex: 0, variant: base }], undefined, { proxy: false, design, record: rec });
  const sides = facadeSides([{ blockIndex: 0, parts: parseFpModel(base)!, units: base.units }]);

  it('jede Seite bekommt eine Zeichnung, nur aus Flächen ihrer Richtung', () => {
    expect(rec.walls.length).toBeGreaterThan(0);
    for (const s of sides) {
      const r = sideRecord(rec, s);
      expect(r.walls.length).toBeGreaterThan(0);
      for (const w of r.walls) expect(w.face.n.x * s.n.x + w.face.n.y * s.n.y).toBeGreaterThan(0.98);
      const el = sideElevation(rec, design, s);
      expect(el).not.toBeNull();
      // Zeichnung in u der Seite: deckt die Seite (breitere Flächen des Volumens schneidet das Blatt ab)
      const xs = el!.prims.flatMap((p) => p.rings.flatMap((ring) => ring.map(([x]) => x)));
      expect(Math.min(...xs)).toBeLessThan(0.5);
      expect(Math.max(...xs)).toBeGreaterThan(s.width - 0.5);
    }
  });

  it('die Öffnungen der Zeichnung liegen unter den Fenstern der Seite (Griffe treffen)', () => {
    let hit = 0, all = 0;
    for (const s of sides) {
      const r = sideRecord(rec, s);
      const us = r.cuts.map((c) => {
        const f = c.face, m = (c.s0 + c.s1) / 2;
        const p = { x: f.a.x + f.u.x * m, y: f.a.y + f.u.y * m };
        return p.x * s.e.x + p.y * s.e.y - s.origin;
      });
      for (const f of s.windows) {
        all++;
        if (us.some((u) => Math.abs(u - f.u) < f.width / 2 + 0.3)) hit++;
      }
    }
    expect(all).toBeGreaterThan(0);
    expect(hit / all).toBeGreaterThan(0.9);
  });
});
