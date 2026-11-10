import { describe, expect, it } from 'vitest';
import type { GraphEdge, StateId } from '@/model';
import { allPass, fails, makeRuleInput, room, run, unit0 } from '../ruleInput.testkit';

const STATES: StateId[] = ['SN', 'BY'];
const edge = (a: string, b: string, kind: GraphEdge['kind'] = 'door'): GraphEdge => ({ id: `ge:test:${a}:${b}`, a, b, kind, path: [] });
const access = (ri: ReturnType<typeof makeRuleInput>) => ri.unitGraphs[unit0(ri).id]!.access;

describe.each(STATES)('graph re-checks C-H1 … C-H9 (%s)', (state) => {
  it('fixture passes all hard graph rules', () => {
    const ri = makeRuleInput(state);
    for (const id of ['C-H1', 'C-H2', 'C-H3', 'C-H4', 'C-H5', 'C-H7', 'C-H9']) expect(allPass(run(id, ri)), id).toBe(true);
    expect(run('C-H6', ri)).toEqual([]); // cross reference, reported under LBO-FENSTER
  });

  it('works without extracted graphs (derived from doors/openings)', () => {
    const ri = makeRuleInput(state);
    ri.unitGraphs = {};
    for (const id of ['C-H1', 'C-H2', 'C-H3', 'C-H4', 'C-H5']) expect(allPass(run(id, ri)), id).toBe(true);
  });

  it('C-H1 + C-H2: entrance directly into the bedroom', () => {
    const ri = makeRuleInput(state);
    access(ri).edges.push(edge('EXT', room(ri, 's').id, 'entrance'));
    expect(fails(run('C-H1', ri))[0]).toMatchObject({ severity: 'hard', basis: 'designInference' });
    expect(fails(run('C-H2', ri))[0]?.message_de).toMatch(/EXT\/SCHLAFEN/);
  });

  it('C-H3: Durchgangszimmer; en-suite bath is allowed', () => {
    const ri = makeRuleInput(state);
    access(ri).edges.push(edge(room(ri, 'w').id, room(ri, 's').id));
    expect(fails(run('C-H3', ri))[0]?.message_de).toMatch(/Schlafen ist Durchgangsraum/);
    expect(fails(run('C-H2', ri))[0]?.message_de).toMatch(/WOHNEN\/SCHLAFEN/);

    const ens = makeRuleInput(state);
    access(ens).edges.push(edge(room(ens, 's').id, room(ens, 'b').id));
    expect(allPass(run('C-H3', ens))).toBe(true);
  });

  it('C-H3 + C-H4: bath only reachable through a bedroom', () => {
    const ri = makeRuleInput(state);
    const g = access(ri);
    const b = room(ri, 'b').id;
    g.edges = g.edges.filter((e) => !(e.a === room(ri, 'd').id && e.b === b));
    g.edges.push(edge(room(ri, 'z1').id, b));
    expect(fails(run('C-H4', ri))).toHaveLength(1);
    expect(fails(run('C-H3', ri))[0]?.message_de).toMatch(/Bad nur über einen anderen Raum erreichbar/);
  });

  it('C-H5: kitchen/dining not connected to living', () => {
    const ri = makeRuleInput(state);
    const g = access(ri);
    g.edges = g.edges.filter((e) => e.kind !== 'open');
    expect(fails(run('C-H5', ri))[0]?.message_de).toMatch(/Essen–Wohnen Abstand/);
  });

  it('C-H7: bedroom window on the gallery', () => {
    const ri = makeRuleInput(state);
    unit0(ri).windows.find((w) => w.roomId === room(ri, 'z1').id)!.onGallery = true;
    expect(fails(run('C-H7', ri))[0]).toMatchObject({ severity: 'hard', basis: 'designFact' });
  });

  it('C-H8: wet rooms near the shaft (WC 4 m, sink 6 m)', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('C-H8', ri))).toBe(true);
    for (const s of ri.floor.shafts) s.rect = { x0: 24000, y0: 600, x1: 24600, y1: 1200 };
    const fs = fails(run('C-H8', ri));
    expect(fs.map((f) => f.elementIds[0])).toContain(room(ri, 'b').id);
    expect(fs[0]?.severity).toBe('warning');
  });

  it('C-H9: room programme incl. separate WC from 4 rooms', () => {
    const ri = makeRuleInput(state);
    unit0(ri).freisitz = [];
    expect(fails(run('C-H9', ri))[0]?.message_de).toMatch(/Freisitz/);
    const four = makeRuleInput(state);
    unit0(four).unitType = '4Zi';
    expect(fails(run('C-H9', four))[0]?.message_de).toMatch(/separates WC \(ab 4 Zimmern\)/);
  });
});

describe('review round 2: C-H8 against the unit’s own shafts, EV-17 wet room at the shaft', () => {
  it('C-H8 ignores shafts of other units; EV-17 fails when no Bad/WC touches the own shaft', () => {
    const ri = makeRuleInput('SN');
    const u = unit0(ri);
    const own = ri.floor.shafts.filter((s) => u.shaftIds.includes(s.id));
    expect(own.length).toBeGreaterThan(0);
    const ev = run('EV-17', ri).find((f) => f.elementIds[0] === u.id);
    expect(ev?.severity).toBe('warning');
    // move the own shaft far away: C-H8 must fail although the neighbour's shaft is still close
    for (const s of own) s.rect = { x0: -20000, y0: -20000, x1: -19500, y1: -18750 };
    const bad = room(ri, 'b');
    expect(fails(run('C-H8', ri)).map((f) => f.elementIds[0])).toContain(bad.id);
    expect(run('EV-17', ri).find((f) => f.elementIds[0] === u.id)?.status).toBe('fail');
  });
});
