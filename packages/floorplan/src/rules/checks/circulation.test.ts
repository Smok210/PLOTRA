import { describe, expect, it } from 'vitest';
import { makeRuleInput, run, unit0 } from '../ruleInput.testkit';
import { flurOvershoots } from './circulation';

describe('RFC 014 U3: EV-PASSAGE and EV-FLUR-STICH (report)', () => {
  it('EV-PASSAGE: the Bad door on the 0,60-m Diele arm of the Z2 fixture is unreachable (hard); without it every door is', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    const f = run('EV-PASSAGE', ri).find((x) => x.elementIds[0] === u.id);
    expect(f).toMatchObject({ status: 'fail', severity: 'hard', category: 'design', measured: 0.5, required: 0.9 });
    expect(f?.message_de).toContain('Bad');
    expect(f?.elementIds).toContain('door:unit:0:d:b');
    u.doors = u.doors.filter((d) => d.id !== 'door:unit:0:d:b');
    expect(run('EV-PASSAGE', ri).find((x) => x.elementIds[0] === u.id)?.status).toBe('pass');
  });

  it('EV-PASSAGE: a built-in niche across the Diele (Einbau schnürt den Weg ein) is a hard finding with the bottleneck width', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    u.doors = u.doors.filter((x) => x.id !== 'door:unit:0:d:b');
    const d = u.rooms.find((r) => r.type === 'DIELE')!;
    const xs = d.polygonNet.outer.map((p) => p.x);
    const ys = d.polygonNet.outer.map((p) => p.y);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const y0 = Math.min(...ys);
    const y1 = Math.max(...ys);
    // a cupboard band across the middle of the Diele leaving 0,40 m
    const horiz = x1 - x0 >= y1 - y0;
    const band = horiz
      ? { x0: Math.round((x0 + x1) / 2) - 300, y0: y0 + 400, x1: Math.round((x0 + x1) / 2) + 300, y1 }
      : { x0: x0 + 400, y0: Math.round((y0 + y1) / 2) - 300, x1, y1: Math.round((y0 + y1) / 2) + 300 };
    u.probes.push({ roomId: d.id, kind: 'storageNiche', placements: [band], pass: true, count: 1 });
    const f = run('EV-PASSAGE', ri).find((x) => x.elementIds[0] === u.id);
    expect(f?.status).toBe('fail');
    expect(f?.severity).toBe('hard');
    expect(Number(f?.measured)).toBeLessThan(0.9);
    expect(f?.message_de).toMatch(/Durchgang/);
  });

  it('EV-FLUR-STICH: one outcome per unit with Diele or Flur; overshoot measured per corridor end', () => {
    const ri = makeRuleInput('SN');
    const fs = run('EV-FLUR-STICH', ri);
    const withCirc = ri.floor.units.filter((u) => u.rooms.some((r) => r.type === 'FLUR' || r.type === 'DIELE'));
    expect(fs.length).toBe(withCirc.length);
    for (const u of withCirc) for (const o of flurOvershoots(u)) expect(o.overshoot).toBeGreaterThan(0);
  });

  it('review r0-3: an elongated Diele running past its last door to the facade fails; a 5-m² „niche“ is no purpose', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    const d = u.rooms.find((r) => r.type === 'DIELE')!;
    const xs = d.polygonNet.outer.map((p) => p.x);
    const ys = d.polygonNet.outer.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const horiz = x1 - x0 >= y1 - y0;
    // stretch the Diele 4 m beyond its far end (no door, no window there)
    const ext = horiz ? { x0: x1, y0, x1: x1 + 4000, y1 } : { x0, y0: y1, x1, y1: y1 + 4000 };
    const pts = [
      { x: x0, y: y0 }, { x: horiz ? ext.x1 : x1, y: y0 }, { x: horiz ? ext.x1 : x1, y: horiz ? y1 : ext.y1 }, { x: x0, y: horiz ? y1 : ext.y1 },
    ];
    d.polygonNet = { outer: pts, holes: [] } as unknown as typeof d.polygonNet;
    const ov = flurOvershoots(u).filter((o) => o.roomId === d.id);
    expect(Math.max(...ov.map((o) => o.overshoot))).toBeGreaterThanOrEqual(4000);
    const f = run('EV-FLUR-STICH', ri).find((x) => x.elementIds[0] === u.id);
    expect(f?.status).toBe('fail');
    expect(f?.message_de).toMatch(/^Diele läuft/);
    // a large „niche“ probe over the whole end (5 m², like the G4 „Dielennische (offen)“) does not excuse it
    u.probes.push({ roomId: d.id, kind: 'storageNiche', placements: [ext], pass: true, count: 1 });
    expect(run('EV-FLUR-STICH', ri).find((x) => x.elementIds[0] === u.id)?.status).toBe('fail');
  });
});
