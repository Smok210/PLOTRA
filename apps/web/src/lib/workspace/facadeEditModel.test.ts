import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/planModel-laubengang.json';
import { parseFpModel, type FpVariant } from './floorPlanDto';
import { applyPlanOps } from './planEdit';
import { dragBalcony, dragWindow, facadeSides, newWindowAt, resizeWindow, type EditBlock } from './facadeEditModel';

const base = fixture as unknown as FpVariant;
const blocksOf = (v: FpVariant): EditBlock[] => [{ blockIndex: 0, parts: parseFpModel(v)!, units: v.units }];

describe('Fassade bearbeiten: Seiten aus dem Bauteilmodell', () => {
  const blocks = blocksOf(base);
  const sides = facadeSides(blocks);
  it('findet Seiten mit Wänden, Fenstern und Freisitzen; alles liegt innerhalb der Seitenbreite', () => {
    expect(sides.length).toBeGreaterThanOrEqual(2);
    expect(sides.flatMap((s) => s.windows).length).toBe(blocks[0]!.parts.flatMap((p) => p.windows).filter((f) => blocks[0]!.parts.some((p) => p.walls.some((w) => w.id === f.wallId && (w.kind === 'aussen' || w.facade === 'galerie')))).length);
    for (const s of sides) {
      expect(s.width).toBeGreaterThan(1);
      for (const f of s.windows) { expect(f.u - f.width / 2).toBeGreaterThan(-0.01); expect(f.u + f.width / 2).toBeLessThan(s.width + 0.01); }
    }
  });
  it('Fenster ziehen, Breite ändern und einfügen ergeben Operationen, die greifen', () => {
    const side = sides.find((s) => s.windows.some((f) => !f.door))!;
    let moved = 0;
    for (const f of side.windows.filter((x) => !x.door)) {
      for (const du of [0.625, -0.625, 1.25, -1.25]) {
        const op = dragWindow(blocks, side, f, du);
        if (!op) continue;
        expect(applyPlanOps(base, [op]).skipped).toBe(0);
        moved++;
        break;
      }
    }
    expect(moved).toBeGreaterThan(0);
    const f = side.windows.find((x) => !x.door)!;
    const rs = [0.885, 1.01, 1.26, 1.51].map((w) => resizeWindow(blocks, f, w)).find((x) => x);
    expect(rs).toBeTruthy();
    expect(applyPlanOps(base, [rs!]).skipped).toBe(0);
    let added = 0;
    for (const s of sides) for (let u = 0.5; u < s.width; u += 0.5) {
      const spot = newWindowAt(blocks, s, u);
      if (!spot) continue;
      const r = applyPlanOps(base, [{ op: 'window.add', id: 'nfw-test', wallId: spot.wallId, t: spot.t, width: spot.width }]);
      expect(r.skipped).toBe(0);
      added++;
    }
    expect(added).toBeGreaterThan(0);
  });
  it('Balkon in die Wohnung gezogen wird zur Loggia, wieder hinaus zum Balkon', () => {
    const side = sides.find((s) => s.balconies.some((b) => b.editable && !b.recess))!;
    const b = side.balconies.find((x) => x.editable && !x.recess)!;
    const along = dragBalcony(blocks, side, b, 0.5, 0);
    if (along.op) expect(along.op.op).toBe('balcony.move');
    const inn = dragBalcony(blocks, side, b, 0, 1.2);
    expect(inn.op).toMatchObject({ op: 'balcony.set', kind: 'loggia' });
    const r = applyPlanOps(base, [inn.op!]);
    expect(r.skipped).toBe(0);
    const after = blocksOf(r.variant);
    const s2 = facadeSides(after).find((s) => s.balconies.some((x) => x.id === b.id))!;
    const lb = s2.balconies.find((x) => x.id === b.id)!;
    expect(lb.recess).toBe(true);
    expect(s2.windows.some((f) => f.recessed)).toBe(true);
    const out = dragBalcony(after, s2, lb, 0, -1);
    expect(out.op).toMatchObject({ op: 'balcony.set', kind: 'balcony' });
    expect(applyPlanOps(base, [inn.op!, out.op!]).skipped).toBe(0);
  });
});
