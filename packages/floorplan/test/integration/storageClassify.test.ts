/**
 * D1 storage rooms on the detailed unit (Fixer round 1, review Phase B): HWR label from the template node 'hwr' and
 * for a separate ABSTELL at the shaft, doorless alcoves and narrow cupboards as niches (counted as niche, never as
 * separate room).
 */
import { describe, expect, it } from 'vitest';
import type { ProjectOptionsInput, Rect } from '@/model';
import { STORAGE_CUPBOARD_LABEL_DE, STORAGE_NICHE_LABEL_DE, STORAGE_OPEN_BAY_LABEL_DE, hwrApplianceM2, nicheAreaM2, resolveProjectOptions, storageBalance, storageNicheRoomIds } from '@/core';
import { OPTION_CHECKS } from '../../src/rules/checks/options';
import { classifyStorage } from '@/gen/detail';
import { makeRuleInput, profileFor, room, unit0 } from '../../src/rules/ruleInput.testkit';

const opts = (o?: ProjectOptionsInput) => resolveProjectOptions(o);

function setup(o?: ProjectOptionsInput) {
  const ri = makeRuleInput('SN');
  const u = unit0(ri);
  const a = room(ri, 'a');
  return { ri, u, a, P: profileFor(ri), options: opts(o) };
}

/** a shaft rect directly beside the room's first axis rect */
const shaftAt = (r: Rect): Rect => ({ x0: r.x1, y0: r.y0, x1: r.x1 + 250, y1: r.y0 + 1250 });

describe('gen/detail classifyStorage (D1)', () => {
  it('template node „hwr“ ⇒ Room.variant HWR and label „HWR“; option „never“ keeps it an Abstellraum', () => {
    const { u, a, P, options } = setup();
    a.tag = 'hwr';
    a.mergedTags = ['hwr'];
    classifyStorage(u, [], P, options);
    expect(a.variant).toBe('HWR');
    expect(a.label_de).toBe('HWR');
    const n = setup({ storage: { hwr: 'never' } });
    n.a.tag = 'hwr';
    n.a.mergedTags = ['hwr'];
    classifyStorage(n.u, [], n.P, n.options);
    expect(n.a.variant).toBeUndefined();
  });

  it('doorless ABSTELL (open alcove at the Diele, ≤ 1,5 m² or ≤ 0,80 m deep) ⇒ „Abstellnische“, counted as niche, not as room', () => {
    const { u, a, P, options } = setup();
    expect(u.doors.some((d) => d.between.includes(a.id))).toBe(true);
    u.doors = u.doors.filter((d) => !d.between.includes(a.id));
    a.minWidth = 750;
    const r = classifyStorage(u, [], P, options);
    expect(a.label_de).toBe(STORAGE_NICHE_LABEL_DE);
    expect(r.probes).toHaveLength(1);
    expect(r.probes[0]).toMatchObject({ roomId: a.id, kind: 'storageNiche', pass: true });
    expect(r.trace.map((t) => t.code)).toContain('STORAGE_NICHE');
    const ids = storageNicheRoomIds(r.probes);
    const b = storageBalance(u.rooms, 0, options.storage, { ABSTELL: 1, HWR: 1, niche: 1, cellar: 1 }, ids, 0.72);
    expect(b.roomM2).toBe(0);
  });

  it('Fixer 2 type limits: with a door ≤ 0,65 m deep ⇒ „Einbauschrank“ (niche), deeper ⇒ Abstellraum (room)', () => {
    const { u, a, P, options } = setup();
    a.minWidth = 600;
    a.areaNet = 1.8;
    const r = classifyStorage(u, [], P, options);
    expect(a.label_de).toBe(STORAGE_CUPBOARD_LABEL_DE);
    expect(r.probes.map((p) => p.roomId)).toContain(a.id);
    // a 6-m² room 0,95 m deep with its own door is an Abstellraum, not an Einbauschrank (review G1 unit 1)
    const x = setup();
    const before = x.a.label_de;
    x.a.minWidth = 950;
    x.a.areaNet = 6.02;
    const rx = classifyStorage(x.u, [], x.P, x.options);
    expect(x.a.label_de).toBe(before);
    expect(rx.probes.map((p) => p.roomId)).not.toContain(x.a.id);
  });

  it('Fixer 2: a large open alcove (> 1,5 m² and > 0,80 m deep, no door) belongs to the Diele – no storage credit', () => {
    const { u, a, P, options } = setup();
    u.doors = u.doors.filter((d) => !d.between.includes(a.id));
    a.minWidth = 1500;
    a.areaNet = 5.3;
    const r = classifyStorage(u, [], P, options);
    expect(a.label_de).toBe(STORAGE_OPEN_BAY_LABEL_DE);
    expect(r.probes).toEqual([{ roomId: a.id, kind: 'storageNiche', placements: [], pass: true, count: 0 }]);
    expect(r.trace.map((t) => t.code)).toContain('STORAGE_OPEN_BAY');
    const others = storageBalance(u.rooms.filter((x) => x.id !== a.id), 0, options.storage, { ABSTELL: 1, HWR: 1, niche: 1, cellar: 1 }, new Set(), 0.72);
    const b = storageBalance(u.rooms, nicheAreaM2(r.probes), options.storage, { ABSTELL: 1, HWR: 1, niche: 1, cellar: 1 }, storageNicheRoomIds(r.probes), 0.72);
    expect(b.nicheM2).toBe(0);
    expect(b.countedM2).toBe(others.countedM2); // the open bay adds nothing to the D1 balance
  });

  it('separate ABSTELL at the own shaft ⇒ HWR („auto“ only while the storage target stays met; „prefer“ always)', () => {
    // a 1,6 × 3,0 m room: holds washer + dryer (1,20 m) with 0,90 m in front
    const big = (x: ReturnType<typeof setup>) => {
      const r0 = x.a.axisRects[0]!;
      x.a.axisRects = [{ x0: r0.x0, y0: r0.y0, x1: r0.x0 + 1700, y1: r0.y0 + 3100 }];
      x.a.polygonNet = { outer: [{ x: r0.x0 + 50, y: r0.y0 + 50 }, { x: r0.x0 + 1650, y: r0.y0 + 50 }, { x: r0.x0 + 1650, y: r0.y0 + 3050 }, { x: r0.x0 + 50, y: r0.y0 + 3050 }] };
      x.a.minWidth = 1600;
      x.a.areaNet = 4.8;
      return shaftAt(x.a.axisRects[0]!);
    };
    // auto, target 5 m² (threshold 4 m²): Fixer round 2 – an HWR counts with its area minus the appliances
    // (4,80 − 0,72 = 4,08 m² ≥ 4,00 m²) ⇒ HWR; a 4,5-m² room (3,78 m²) stays an Abstellraum
    const auto = setup({ storage: { targetM2: 5 } });
    const sh = big(auto);
    classifyStorage(auto.u, [sh], auto.P, auto.options);
    expect(auto.a.variant).toBe('HWR');
    const small = setup({ storage: { targetM2: 5 } });
    const shS = big(small);
    small.a.areaNet = 4.5;
    classifyStorage(small.u, [shS], small.P, small.options);
    expect(small.a.variant).toBeUndefined();
    // auto with a counted cellar: target met anyway ⇒ HWR
    const cel = setup({ storage: { targetM2: 5, cellarM2: 4 } });
    const sh2 = big(cel);
    classifyStorage(cel.u, [sh2], cel.P, cel.options);
    expect(cel.a.variant).toBe('HWR');
    // prefer: HWR at the shaft regardless of the balance; not at the water supply ⇒ no HWR
    const pre = setup({ storage: { hwr: 'prefer' } });
    const sh3 = big(pre);
    classifyStorage(pre.u, [sh3], pre.P, pre.options);
    expect(pre.a.variant).toBe('HWR');
    const far = setup({ storage: { hwr: 'prefer' } });
    big(far);
    classifyStorage(far.u, [{ x0: -90_000, y0: -90_000, x1: -89_750, y1: -88_750 }], far.P, far.options);
    const wetNeighbour = far.u.rooms.some((o) => o.id !== far.a.id && ['BAD', 'WC', 'KUECHE', 'KOCHNISCHE', 'WOHNKUECHE'].includes(o.type)
      && o.axisRects.some((q) => far.a.axisRects.some((p) => (p.x1 === q.x0 || q.x1 === p.x0 || p.y1 === q.y0 || q.y1 === p.y0))));
    if (!wetNeighbour) expect(far.a.variant).toBeUndefined();
  });

  it('Fixer round 2: default options, ABSTELL of the target size (5,0 m²) at the shaft ⇒ HWR and EV-STORAGE passes', () => {
    const x = setup();
    const r0 = x.a.axisRects[0]!;
    x.a.axisRects = [{ x0: r0.x0, y0: r0.y0, x1: r0.x0 + 1700, y1: r0.y0 + 3200 }];
    x.a.polygonNet = { outer: [{ x: r0.x0 + 50, y: r0.y0 + 50 }, { x: r0.x0 + 1650, y: r0.y0 + 50 }, { x: r0.x0 + 1650, y: r0.y0 + 3150 }, { x: r0.x0 + 50, y: r0.y0 + 3150 }] };
    x.a.minWidth = 1600;
    x.a.areaNet = 5.0;
    // no other storage in the unit (only this room counts)
    x.u.rooms = x.u.rooms.filter((r) => r.type !== 'ABSTELL' || r.id === x.a.id);
    x.u.probes = x.u.probes.filter((p) => p.kind !== 'storageNiche');
    classifyStorage(x.u, [shaftAt(x.a.axisRects[0]!)], x.P, x.options);
    expect(x.a.variant).toBe('HWR');
    const sr = x.P.get('design.storage');
    const b = storageBalance(x.u.rooms, 0, x.options.storage, sr.countFactors, storageNicheRoomIds(x.u.probes), hwrApplianceM2(sr));
    expect(b.countedM2).toBeCloseTo(5.0 - hwrApplianceM2(sr), 9);
    const out = OPTION_CHECKS['EV-STORAGE']!(x.ri, x.P).filter((o) => o.idSuffix === x.u.id);
    expect(out.map((o) => o.status), out.map((o) => o.message_de).join(' | ')).toEqual(['pass']);
  });
});
