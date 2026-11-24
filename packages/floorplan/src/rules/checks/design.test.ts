import { describe, expect, it } from 'vitest';
import type { StateId } from '@/model';
import { allPass, fails, makeRuleInput, room, run, unit0 } from '../ruleInput.testkit';

const STATES: StateId[] = ['SN', 'BY'];

describe.each(STATES)('Entwurfsregeln (%s)', (state) => {
  it('B2-MINAREA: minimum with tolerance; BF minima in mode BF', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('B2-MINAREA', ri))).toBe(true);
    room(ri, 'z1').areaNet = 9.5;
    expect(run('B2-MINAREA', ri).find((f) => f.elementIds[0] === room(ri, 'z1').id)?.message_de).toMatch(/Toleranz/);
    room(ri, 'z1').areaNet = 8.5;
    expect(fails(run('B2-MINAREA', ri))[0]).toMatchObject({ severity: 'hard', basis: 'designInference', required: 10 });
    room(ri, 'b').areaNet = 4.2;
    const bf = makeRuleInput(state, (g) => { g.mode = 'BF'; });
    room(bf, 'b').areaNet = 4.2;
    expect(fails(run('B2-MINAREA', bf)).find((f) => f.elementIds[0] === room(bf, 'b').id)?.required).toBe(4.5);
    expect(run('B2-MINAREA', ri).find((f) => f.elementIds[0] === room(ri, 'b').id)?.status).toBe('pass');
  });

  it('B2-MINWIDTH', () => {
    const ri = makeRuleInput(state);
    for (const r of unit0(ri).rooms) r.minWidth = 3000;
    room(ri, 'b').minWidth = 1700;
    expect(allPass(run('B2-MINWIDTH', ri).filter((f) => f.elementIds[0]?.startsWith('room:unit:0')))).toBe(true);
    room(ri, 'd').minWidth = 1200;
    expect(fails(run('B2-MINWIDTH', ri)).map((f) => f.elementIds[0])).toContain(room(ri, 'd').id);
    const bf = makeRuleInput(state, (g) => { g.mode = 'BF'; });
    room(bf, 's').minWidth = 3000;
    expect(fails(run('B2-MINWIDTH', bf)).find((f) => f.elementIds[0] === room(bf, 's').id)?.required).toBe(3.9);
  });

  it('A-01: room depth ≤ 2,33 × clear height', () => {
    const ri = makeRuleInput(state);
    // windows on the S and W facade: governing depth is the shorter one (6,25 m)
    expect(run('A-01', ri).find((f) => f.elementIds[0] === room(ri, 'w').id)).toMatchObject({ status: 'pass', measured: 6.25 });
    unit0(ri).windows = unit0(ri).windows.filter((x) => !(x.roomId === room(ri, 'w').id && x.center.x < 350)); // only south
    const w = run('A-01', ri).find((f) => f.elementIds[0] === room(ri, 'w').id)!;
    expect(w).toMatchObject({ status: 'fail', severity: 'warning', measured: 6.7 }); // 6,70 m > 2,33 × 2,75 m
    const tall = makeRuleInput(state, (g) => { g.building.storeyHeight = 3250; });
    unit0(tall).windows = unit0(tall).windows.filter((x) => !(x.roomId === room(tall, 'w').id && x.center.x < 350));
    expect(run('A-01', tall).find((f) => f.elementIds[0] === room(tall, 'w').id)?.status).toBe('pass');
  });

  it('D-04 (A-05): single-aspect units ≤ 2 rooms to the north, one more otherwise (RFC 022)', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('D-04', ri))).toBe(true);
    const northFac = ri.floor.facades.find((f) => ((Math.round(f.outwardAzimuth / 90) % 4) + 4) % 4 === 0) as { id: string };
    const otherFac = ri.floor.facades.find((f) => ((Math.round(f.outwardAzimuth / 90) % 4) + 4) % 4 === 2) as { id: string };
    for (const r of unit0(ri).rooms) r.facadeIds = r.facadeIds.length ? [northFac.id] : [];
    expect(fails(run('D-04', ri))[0]).toMatchObject({ measured: 3, required: 2, severity: 'hard' });
    unit0(ri).unitType = '2Zi';
    expect(allPass(run('D-04', ri))).toBe(true);
    unit0(ri).unitType = '3Zi';
    for (const r of unit0(ri).rooms) r.facadeIds = r.facadeIds.length ? [otherFac.id] : [];
    expect(allPass(run('D-04', ri))).toBe(true);
    unit0(ri).unitType = '4Zi';
    expect(fails(run('D-04', ri))[0]).toMatchObject({ measured: 4, required: 3 });
  });

  it('A-14: typology from depth (info)', () => {
    const ri = makeRuleInput(state);
    // Bautiefe = Arm-Tiefe der Fixture (Innenflächen) + 2 × Außenwand 0,50 (Dok. 82)
    expect(run('A-14', ri)[0]?.message_de).toMatch(/13,30 m: Zweispaenner/);
    ri.plate.arms[0]!.depth = 18300;
    expect(fails(run('A-14', ri))[0]).toMatchObject({ severity: 'info', measured: 19.3 });
    ri.plate.arms[0]!.depth = 15000;
    expect(fails(run('A-14', ri))[0]?.message_de).toMatch(/Mittelzone/);
  });

  it('B-05 / B-06 / B-07: furnishability', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('B-05', ri))).toBe(true);
    expect(allPass(run('B-06', ri))).toBe(true);
    expect(allPass(run('B-07', ri))).toBe(true);
    room(ri, 'w').axisRects = [{ x0: 350, y0: 350, x1: 3350, y1: 3350 }];
    expect(fails(run('B-05', ri))).toHaveLength(1);
    unit0(ri).probes = unit0(ri).probes.filter((p) => p.kind !== 'bed');
    room(ri, 'z1').axisRects = [{ x0: 4850, y0: 9150, x1: 6850, y1: 11650 }];
    expect(fails(run('B-06', ri)).map((f) => f.elementIds[0])).toEqual([room(ri, 'z1').id]);
    room(ri, 'k+e').axisRects = [{ x0: 6600, y0: 350, x1: 8000, y1: 2000 }];
    expect(fails(run('B-07', ri))).toHaveLength(1);
  });

  it('B-09: storage ≥ 1 m² in the unit', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('B-09', ri))).toBe(true);
    room(ri, 'a').areaNet = 0.8;
    expect(fails(run('B-09', ri))[0]).toMatchObject({ severity: 'warning', required: 1 });
  });

  it('D-05: bedroom next to the lift shaft', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('D-05', ri))).toBe(true);
    ri.floor.cores[0]!.liftRect = { x0: 9500, y0: 9150, x1: 11000, y1: 11000 };
    const f = fails(run('D-05', ri)).find((x) => x.elementIds[0] === room(ri, 'z1').id);
    expect(f?.message_de).toMatch(/Aufzugsschacht/);
  });

  it('D-11: Σ minimum WoFlV ≤ 95 % NUF', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('D-11', ri))).toBe(true);
    ri.plate.nufEstimate = 100;
    expect(fails(run('D-11', ri))[0]).toMatchObject({ measured: 130, required: 95, severity: 'hard' });
  });

  it('N1 / PLATTE-FORM: plate analysis hints', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('N1', ri))).toBe(true);
    expect(allPass(run('PLATTE-FORM', ri))).toBe(true);
    ri.plate.isRectilinear = false;
    ri.plate.approximationLoss = 3.5;
    ri.plate.shapeClass = 'U';
    expect(fails(run('N1', ri))[0]).toMatchObject({ severity: 'warning', measured: 3.5 });
    expect(fails(run('PLATTE-FORM', ri))[0]).toMatchObject({ severity: 'info', measured: 'U' });
  });

  it('C-S1 … C-S9 are score-only (no findings)', () => {
    const ri = makeRuleInput(state);
    for (let i = 1; i <= 9; i++) expect(run(`C-S${i}`, ri)).toEqual([]);
  });
});

describe('review round 2: B2-ASPECT, B2-MAXAREA, EV-04, B-05 sofa', () => {
  it('B2-ASPECT: warning above maxAspect + 10 %, weighted deviation above maxAspectHard, HARD above 1,25 × (ZIMMER 1,6 / 1,9 / 2,375)', () => {
    const ri = makeRuleInput('SN');
    const z = room(ri, 'z1');
    const x0 = z.axisRects[0]!.x0;
    const y0 = z.axisRects[0]!.y0;
    z.axisRects = [{ x0, y0, x1: x0 + 2850, y1: y0 + 5750 }]; // axis 2,02 > 1,9: Büroregel, listed deviation (02.11.2026)
    const f = run('B2-ASPECT', ri).find((x) => x.elementIds[0] === z.id);
    expect(f).toMatchObject({ status: 'fail', severity: 'warning', required: 1.9 });
    expect(f?.message_de.startsWith('Proportion: ')).toBe(true);
    z.axisRects = [{ x0, y0, x1: x0 + 2850, y1: y0 + 7250 }]; // axis 2,54 > 2,375: Schlauch, hard
    expect(run('B2-ASPECT', ri).find((x) => x.elementIds[0] === z.id)).toMatchObject({ status: 'fail', severity: 'hard', required: 2.375 });
    z.axisRects = [{ x0, y0, x1: x0 + 2850, y1: y0 + 5050 }]; // net 2,75 × 4,95 ⇒ 1,80: soft band 1,76 … 1,9
    expect(run('B2-ASPECT', ri).find((x) => x.elementIds[0] === z.id)).toMatchObject({ status: 'fail', severity: 'warning', required: 1.6 });
    z.axisRects = [{ x0, y0, x1: x0 + 3100, y1: y0 + 4100 }];
    expect(run('B2-ASPECT', ri).find((x) => x.elementIds[0] === z.id)?.status).toBe('pass');
  });

  it('B2-MAXAREA reports surplus dumped into one room', () => {
    const ri = makeRuleInput('BY');
    const bad = () => run('B2-MAXAREA', ri).find((f) => f.elementIds[0] === room(ri, 'b').id);
    expect(bad()?.status).toBe('pass');
    room(ri, 'b').areaNet = 12.8;
    // AP-3: the cap is the DE-scaled SD-v3 prior (3 Zi BY: Ziel ≈ 3,95 m², Deckel ≈ 5,6 m²), not the old 9 m²
    const f = bad();
    expect(f).toMatchObject({ status: 'fail', severity: 'warning' });
    expect(Number(f?.required)).toBeGreaterThan(5);
    expect(Number(f?.required)).toBeLessThan(7);
    expect(f?.message_de).toContain('Kalibrierung SD v3 (CC BY 4.0, Archilyse AG)');
    expect(f?.provenance.some((p) => p.ref.startsWith('Kalibrierung SD v3 (CC BY 4.0, Archilyse AG), zweistufig DE-skaliert'))).toBe(true);
    // the oversized Z2 fixture (≈ 150 m² 3Zi) dumps its surplus into Wohnen and Diele
    expect(fails(run('B2-MAXAREA', ri)).map((f) => f.elementIds[0])).toContain(room(ri, 'w').id);
  });

  it('EV-04: a door off a 0,60-m Diele arm fails (fixture: Bad door on the arm beside the core)', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    const f = run('EV-04', ri).find((x) => x.elementIds[0] === u.id);
    expect(f).toMatchObject({ status: 'fail', severity: 'warning', measured: 0.5, required: 0.9 });
    expect(f?.message_de).toContain('Bad');
    // without that door every remaining door has ≥ 0,90 m and is reached through ≥ 0,90 m
    u.doors = u.doors.filter((d) => d.id !== 'door:unit:0:d:b');
    expect(run('EV-04', ri).find((x) => x.elementIds[0] === u.id)?.status).toBe('pass');
  });

  it('B-05: the only living room must take sofa and TV wall', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    const w = u.rooms.find((r) => r.type === 'WOHNEN' || r.type === 'WOHNKUECHE')!;
    u.probes = u.probes.filter((p) => p.roomId !== w.id || (p.kind !== 'sofa' && p.kind !== 'tvWall'));
    u.probes.push({ roomId: w.id, kind: 'sofa', placements: [], pass: false, count: 0 }, { roomId: w.id, kind: 'tvWall', placements: [], pass: false, count: 0 });
    const f = run('B-05', ri).find((x) => x.elementIds[0] === w.id);
    expect(f?.status).toBe('fail');
    expect(f?.message_de).toContain('Sofa');
  });
});
