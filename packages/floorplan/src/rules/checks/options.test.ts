/**
 * RFC 011 (office decisions D1–D4, 30.10.2026): C-H3 option + Freisitz exception, C-H9 without storage room,
 * EV-STORAGE, EV-HWR, EV-WC-MAX, EV-BAD-170, EV-KUECHE-ZONE, EV-KUECHE-GESCHLOSSEN, LBO-ABSTELL with cellar, B-09
 * with niches, and the severity policy (options only switch design rules).
 */
import { describe, expect, it } from 'vitest';
import type { Door, GenInput, GraphEdge, ProjectOptionsInput, StateId } from '@/model';
import { RULES } from '../registry';
import { makeFinding } from '../report';
import { allPass, fails, makeRuleInput, profileFor, room, run, unit0 } from '../ruleInput.testkit';
import { __test } from './options';

const STATES: StateId[] = ['SN', 'BY'];
const edge = (a: string, b: string, kind: GraphEdge['kind'] = 'door'): GraphEdge => ({ id: `ge:test:${a}:${b}`, a, b, kind, path: [] });
const access = (ri: ReturnType<typeof makeRuleInput>) => ri.unitGraphs[unit0(ri).id]!.access;
const withOptions = (o: ProjectOptionsInput, extra: (g: GenInput) => void = () => {}) => (g: GenInput) => {
  g.options = o;
  extra(g);
};
const ofUnit0 = (fs: ReturnType<typeof run>, ri: ReturnType<typeof makeRuleInput>) => fs.filter((f) => f.elementIds.includes(unit0(ri).id));
const door = (id: string, a: string, b: string): Door => ({
  id, wallId: 'wall:none', between: [a, b], center: { x: 0, y: 0 }, clearWidth: 885, roughWidth: 1010, hinge: 'a', swing: 'in', swingInto: b,
  kind: 'interior', accessEdge: null,
});

describe.each(STATES)('D2 – C-H3 Durchgangszimmer (%s)', (state) => {
  it('a door from the bedroom to the Freisitz does not make it a Durchgangszimmer', () => {
    const ri = makeRuleInput(state);
    const fs = unit0(ri).freisitz[0]?.id ?? 'fs:unit:0';
    access(ri).edges.push(edge(room(ri, 's').id, fs));
    expect(allPass(run('C-H3', ri))).toBe(true);
    expect(run('C-H3', ri)[0]?.message_de).toMatch(/Freisitz zählt nicht/);
  });

  it('option on (default): Durchgangszimmer is hard', () => {
    const ri = makeRuleInput(state);
    access(ri).edges.push(edge(room(ri, 'w').id, room(ri, 's').id));
    expect(ofUnit0(fails(run('C-H3', ri)), ri)[0]).toMatchObject({ severity: 'hard' });
  });

  it('option off: individual part info only – except funding „muss“ (BY WFB 2023); Bad/WC part stays hard', () => {
    const ri = makeRuleInput(state, withOptions({ avoidPassThrough: false }));
    access(ri).edges.push(edge(room(ri, 'w').id, room(ri, 's').id));
    const f = ofUnit0(fails(run('C-H3', ri)), ri);
    expect(f).toHaveLength(1);
    if (state === 'BY') {
      // BY funding profile: keine Durchgangs-Individualräume (muss) ⇒ hard with a note
      expect(f[0]).toMatchObject({ severity: 'hard' });
      expect(f[0]?.message_de).toMatch(/Förderbedingung/);
      expect(f[0]?.provenance.map((p) => p.key)).toContain('funding.noWalkThrough');
    } else {
      expect(f[0]).toMatchObject({ severity: 'info' });
      expect(f[0]?.id).toMatch(/\+individual$/);
      expect(f[0]?.message_de).toMatch(/nur Hinweis/);
    }
    // the Bad/WC part remains hard even with the option off
    const g = makeRuleInput(state, withOptions({ avoidPassThrough: false }, (x) => { x.funding = 'free'; }));
    const a = access(g);
    a.edges = a.edges.filter((e) => !(e.a === room(g, 'd').id && e.b === room(g, 'b').id));
    a.edges.push(edge(room(g, 'z1').id, room(g, 'b').id));
    const sev = ofUnit0(fails(run('C-H3', g)), g).map((x) => x.severity);
    expect(sev).toContain('hard');
  });

  it('BY free financed (no funding rule): option off ⇒ info', () => {
    const ri = makeRuleInput(state, withOptions({ avoidPassThrough: false }, (g) => { g.funding = 'free'; }));
    access(ri).edges.push(edge(room(ri, 'w').id, room(ri, 's').id));
    expect(ofUnit0(fails(run('C-H3', ri)), ri)[0]).toMatchObject({ severity: 'info' });
  });
});

describe.each(STATES)('D1 – storage (%s)', (state) => {
  const noStorageRoom = (ri: ReturnType<typeof makeRuleInput>) => {
    const u = unit0(ri);
    const a = room(ri, 'a');
    u.rooms = u.rooms.filter((r) => r.id !== a.id);
    u.doors = u.doors.filter((d) => !d.between.includes(a.id));
    const g = access(ri);
    g.edges = g.edges.filter((e) => e.a !== a.id && e.b !== a.id);
    g.nodes = g.nodes.filter((n) => n.id !== a.id && n.roomId !== a.id);
  };
  const niche = (ri: ReturnType<typeof makeRuleInput>, m2: number) => {
    const d = room(ri, 'd');
    const r = d.axisRects[0]!;
    unit0(ri).probes.push({ roomId: d.id, kind: 'storageNiche', placements: [{ x0: r.x0, y0: r.y0, x1: r.x0 + 2000, y1: r.y0 + Math.round((m2 / 2) * 1000) }], pass: true, count: 1 });
  };

  it('C-H9 no longer requires a storage room', () => {
    const ri = makeRuleInput(state);
    noStorageRoom(ri);
    expect(ofUnit0(run('C-H9', ri), ri)[0]?.status).toBe('pass');
  });

  it('EV-STORAGE: 5,78-m² Abstellraum meets the 5,0-m² target; without a room: warning (total and separate room)', () => {
    // Ziel 5 m² ausdrücklich (Vorgabe seit 17.12.2026: 3 m²)
    const ri = makeRuleInput(state, withOptions({ storage: { targetM2: 5 } }));
    expect(ofUnit0(run('EV-STORAGE', ri), ri)[0]).toMatchObject({ status: 'pass', measured: 5.78, required: 4, unit: 'm2' });
    noStorageRoom(ri);
    const f = ofUnit0(run('EV-STORAGE', ri), ri)[0];
    expect(f).toMatchObject({ status: 'fail', severity: 'warning', category: 'design' });
    expect(f?.message_de).toMatch(/kein separater Abstellraum\/HWR/);
    expect(f?.message_de).toMatch(/< 4,00 m²/);
  });

  it('EV-STORAGE: niches and the counted cellar; ≥ 1 m² must stay inside the unit (DD RL III g)', () => {
    const ri = makeRuleInput(state, withOptions({ storage: { cellarM2: 6 } }));
    noStorageRoom(ri);
    const f = ofUnit0(run('EV-STORAGE', ri), ri)[0];
    expect(f?.status).toBe('fail');
    expect(f?.message_de).toMatch(/in der Wohnung nur 0,00 m²/);
    expect(f?.message_de).not.toMatch(/kein separater/); // the cellar alone covers the target
    niche(ri, 1.2);
    expect(ofUnit0(run('EV-STORAGE', ri), ri)[0]).toMatchObject({ status: 'pass', measured: 7.2 });
    // countNiches off: the niche no longer counts
    const n = makeRuleInput(state, withOptions({ storage: { cellarM2: 6, countNiches: false } }));
    noStorageRoom(n);
    niche(n, 1.2);
    expect(ofUnit0(run('EV-STORAGE', n), n)[0]?.status).toBe('fail');
  });

  it('EV-STORAGE: HWR counts with its area minus the appliances (Fixer round 2); target adjustable; option off ⇒ info only', () => {
    const ri = makeRuleInput(state, withOptions({ storage: { targetM2: 5 } }));
    const a = room(ri, 'a');
    a.variant = 'HWR';
    // 5,78 m² − 2 × 0,60 × 0,60 m = 5,06 m² ≥ 4,00 m² (80 % of 5,0 m²): an HWR alone meets the target (D1)
    expect(ofUnit0(run('EV-STORAGE', ri), ri)[0]).toMatchObject({ status: 'pass', measured: 5.06 });
    a.areaNet = 4.5;
    expect(ofUnit0(run('EV-STORAGE', ri), ri)[0]).toMatchObject({ status: 'fail', measured: 3.78 });
    const low = makeRuleInput(state, withOptions({ storage: { targetM2: 3 } }));
    room(low, 'a').variant = 'HWR';
    expect(ofUnit0(run('EV-STORAGE', low), low)[0]?.status).toBe('pass');
    const off = makeRuleInput(state, withOptions({ storage: { enabled: false } }));
    noStorageRoom(off);
    const f = ofUnit0(run('EV-STORAGE', off), off)[0];
    expect(f).toMatchObject({ status: 'fail', severity: 'info' });
    expect(f?.message_de).toMatch(/Option aus/);
  });

  it('B-09: storage inside the unit incl. niches ≥ 1 m²; option off ⇒ info', () => {
    const ri = makeRuleInput(state);
    noStorageRoom(ri);
    expect(ofUnit0(fails(run('B-09', ri)), ri)[0]?.severity).toBe('warning');
    niche(ri, 1.2);
    expect(ofUnit0(run('B-09', ri), ri)[0]?.status).toBe('pass');
    const off = makeRuleInput(state, withOptions({ storage: { enabled: false } }));
    noStorageRoom(off);
    expect(ofUnit0(fails(run('B-09', off)), off)[0]?.severity).toBe('info');
  });

  it('LBO-ABSTELL: a declared cellar satisfies the statute (no m², no location rule)', () => {
    const ri = makeRuleInput(state, withOptions({ storage: { cellarM2: 4 } }));
    noStorageRoom(ri);
    const f = ofUnit0(run('LBO-ABSTELL', ri), ri)[0];
    expect(f?.status).toBe('pass');
    const no = makeRuleInput(state);
    noStorageRoom(no);
    const g = ofUnit0(run('LBO-ABSTELL', no), no)[0];
    if (g?.status === 'fail') expect(f?.message_de).toMatch(/Keller 4,00 m²/);
  });

  it('EV-HWR: appliance space, size, width, shaft distance; HWR „bevorzugt“ without HWR', () => {
    const ri = makeRuleInput(state);
    expect(run('EV-HWR', ri)).toEqual([]);
    room(ri, 'a').variant = 'HWR';
    // Fixer round 1: within shaftMaxDist but neither at the shaft nor Wand an Wand with a wet room ⇒ warning
    const loose = run('EV-HWR', ri).find((f) => f.elementIds[0] === room(ri, 'a').id);
    expect(loose).toMatchObject({ status: 'fail' });
    expect(loose?.message_de).toMatch(/weder am Schacht/);
    // a shaft of the unit directly at the HWR ⇒ pass
    const ar = room(ri, 'a').axisRects[0]!;
    const own = ri.floor.shafts.find((s) => s.servesSlotIds.includes(ri.floor.units[0]!.slotId)) ?? ri.floor.shafts[0]!;
    own.rect = { x0: ar.x1, y0: ar.y0, x1: ar.x1 + 250, y1: ar.y0 + 1250 };
    expect(run('EV-HWR', ri).find((f) => f.elementIds[0] === room(ri, 'a').id)).toMatchObject({ status: 'pass' });
    room(ri, 'a').minWidth = 1000;
    room(ri, 'a').areaNet = 9;
    const f = fails(run('EV-HWR', ri)).find((x) => x.elementIds[0] === room(ri, 'a').id);
    expect(f).toMatchObject({ severity: 'warning' });
    expect(f?.message_de).toMatch(/lichte Breite 1,00 m < 1,25 m/);
    expect(f?.message_de).toMatch(/> 8,00 m²/);
    const far = makeRuleInput(state);
    room(far, 'a').variant = 'HWR';
    for (const s of far.floor.shafts) s.rect = { x0: 0, y0: 0, x1: 300, y1: 300 };
    expect(fails(run('EV-HWR', far)).find((x) => x.elementIds[0] === room(far, 'a').id)?.message_de).toMatch(/Abstand zum Schacht/);
    const prefer = makeRuleInput(state, withOptions({ storage: { hwr: 'prefer' } }));
    expect(ofUnit0(fails(run('EV-HWR', prefer)), prefer)[0]?.message_de).toMatch(/HWR bevorzugt/);
  });
});

describe.each(STATES)('D3 – WC / Bad (%s)', (state) => {
  it('EV-WC-MAX: WC ≤ 3,8 m² is hard; B2-MAXAREA leaves the WC to EV-WC-MAX', () => {
    const ri = makeRuleInput(state);
    const a = room(ri, 'a');
    a.type = 'WC';
    a.areaNet = 3.5;
    expect(run('EV-WC-MAX', ri).find((f) => f.elementIds[0] === a.id)).toMatchObject({ status: 'pass', required: 3.8 });
    a.areaNet = 4.0;
    expect(fails(run('EV-WC-MAX', ri)).find((f) => f.elementIds[0] === a.id)).toMatchObject({ severity: 'hard', basis: 'designFact', measured: 4 });
    expect(run('B2-MAXAREA', ri).find((f) => f.elementIds[0] === a.id)).toBeUndefined();
  });

  it('WC minimum width 1,20 m (B2-MINWIDTH), anything above passes', () => {
    const ri = makeRuleInput(state);
    const a = room(ri, 'a');
    a.type = 'WC';
    a.minWidth = 1150;
    expect(fails(run('B2-MINWIDTH', ri)).find((f) => f.elementIds[0] === a.id)).toMatchObject({ severity: 'hard', required: 1.2 });
    a.minWidth = 1600;
    expect(run('B2-MINWIDTH', ri).find((f) => f.elementIds[0] === a.id)?.status).toBe('pass');
  });

  it('EV-BAD-170: 1,70 m is a quality target (info), the hard minimum is 1,50 m', () => {
    const ri = makeRuleInput(state);
    const b = room(ri, 'b');
    expect(run('EV-BAD-170', ri).find((f) => f.elementIds[0] === b.id)?.status).toBe('pass');
    b.minWidth = 1600;
    expect(fails(run('EV-BAD-170', ri)).find((f) => f.elementIds[0] === b.id)).toMatchObject({ severity: 'info', required: 1.7 });
    expect(run('B2-MINWIDTH', ri).find((f) => f.elementIds[0] === b.id)?.status).toBe('pass');
  });
});

describe.each(STATES)('D4 – kitchen modes (%s)', (state) => {
  const close = (ri: ReturnType<typeof makeRuleInput>, withDoor = true) => {
    const u = unit0(ri);
    const k = room(ri, 'k+e');
    u.openings = u.openings.filter((o) => !o.between.includes(k.id));
    if (withDoor) u.doors.push(door('door:test:k', room(ri, 'd').id, k.id));
  };

  it('auto + open kitchen with a 6,70-m opening: Wohnküche not separable (warning); no closed-kitchen check', () => {
    const ri = makeRuleInput(state);
    const f = ofUnit0(run('EV-KUECHE-ZONE', ri), ri)[0];
    expect(f).toMatchObject({ status: 'fail', severity: 'warning', measured: 6.7 });
    expect(f?.message_de).toMatch(/zu breit zum Abtrennen/);
    expect(run('EV-KUECHE-GESCHLOSSEN', ri)).toEqual([]);
    unit0(ri).openings[0]!.width = 2000;
    expect(ofUnit0(run('EV-KUECHE-ZONE', ri), ri)[0]?.status).toBe('pass');
  });

  it('mode geschlossen: open kitchen fails; closed kitchen needs a door and a window', () => {
    const ri = makeRuleInput(state, withOptions({ kitchenMode: 'geschlossen' }));
    expect(ofUnit0(fails(run('EV-KUECHE-GESCHLOSSEN', ri)), ri)[0]?.message_de).toMatch(/gewählt ist „geschlossene Küche“/);
    expect(run('EV-KUECHE-ZONE', ri)).toEqual([]);
    close(ri);
    expect(ofUnit0(run('EV-KUECHE-GESCHLOSSEN', ri), ri)[0]?.status).toBe('pass');
    const nodoor = makeRuleInput(state, withOptions({ kitchenMode: 'geschlossen' }));
    close(nodoor, false);
    unit0(nodoor).windows = unit0(nodoor).windows.filter((w) => w.roomId !== room(nodoor, 'k+e').id);
    const f = ofUnit0(fails(run('EV-KUECHE-GESCHLOSSEN', nodoor)), nodoor)[0];
    expect(f?.message_de).toMatch(/keine Tür/);
    expect(f?.message_de).toMatch(/kein Fenster/);
  });

  it('auto + closed kitchen ⇒ closed-kitchen check; mode wohnkueche + closed kitchen ⇒ EV-KUECHE-ZONE fails', () => {
    const ri = makeRuleInput(state);
    close(ri);
    expect(ofUnit0(run('EV-KUECHE-GESCHLOSSEN', ri), ri)[0]?.status).toBe('pass');
    expect(ofUnit0(run('EV-KUECHE-ZONE', ri), ri)).toEqual([]);
    const w = makeRuleInput(state, withOptions({ kitchenMode: 'wohnkueche' }));
    close(w);
    expect(ofUnit0(fails(run('EV-KUECHE-ZONE', w)), w)[0]?.message_de).toMatch(/geschlossene Küche, gewählt ist „Wohnküche/);
  });

  it('Wohnküche with a kitchen bay (Room.bays): one straight opening 1,20–2,50 m, ≥ 6 m², own window, run in the bay', () => {
    const ri = makeRuleInput(state, withOptions({ kitchenMode: 'wohnkueche' }));
    const k = room(ri, 'k+e');
    k.axisRects = [{ x0: 6600, y0: 350, x1: 9500, y1: 7050 }, { x0: 9500, y0: 350, x1: 12500, y1: 2550 }];
    const bay = { x0: 9500, y0: 350, x1: 12500, y1: 2550 };
    k.bays = [{ tag: 'k', type: 'KUECHE', rect: bay }];
    const u = unit0(ri);
    u.windows.find((w) => w.roomId === k.id)!.center = { x: 11000, y: 350 };
    const run0 = u.probes.find((p) => p.kind === 'kitchenRun')!;
    run0.placements = [{ x0: 9600, y0: 450, x1: 12400, y1: 1050 }];
    run0.pass = true;
    expect(__test.bayInteriorSides(bay, k)).toEqual([0, 0, 2200, 0]);
    const f = ofUnit0(run('EV-KUECHE-ZONE', ri), ri)[0];
    expect(f).toMatchObject({ status: 'pass', measured: 2.2 });
    // bay opening on two sides ⇒ no straight separation line
    k.bays = [{ tag: 'k', type: 'KUECHE', rect: { x0: 10000, y0: 350, x1: 12500, y1: 2000 } }];
    expect(ofUnit0(fails(run('EV-KUECHE-ZONE', ri)), ri)[0]?.message_de).toMatch(/mehr als eine Seite/);
    // no bay information: fail (warning) in mode wohnkueche and – Fixer round 1, D4 – also in auto
    k.bays = undefined as never;
    k.tag = 'w+k';
    k.type = 'WOHNEN';
    k.mergedTags = ['w', 'k'];
    u.openings = [];
    const tags = ofUnit0(run('EV-KUECHE-ZONE', ri), ri);
    expect(tags.some((x) => x.status === 'fail' && /ohne abtrennbare Nische/.test(x.message_de))).toBe(true);
    const auto = makeRuleInput('SN');
    const ua = auto.floor.units[0]!;
    const wk = ua.rooms.find((r) => r.type === 'KUECHE' || r.mergedTags.includes('k'))!;
    wk.bays = undefined as never;
    wk.tag = 'w+k';
    wk.type = 'WOHNEN';
    wk.mergedTags = ['w', 'k'];
    ua.rooms = ua.rooms.filter((r) => r === wk || !(r.type === 'KUECHE' || r.type === 'KOCHNISCHE'));
    ua.openings = [];
    const fa = ofUnit0(run('EV-KUECHE-ZONE', auto), auto);
    expect(fa.some((x) => x.status === 'notCheckable')).toBe(false);
    expect(fa.some((x) => x.status === 'fail' && x.severity === 'warning' && /ohne abtrennbare Nische/.test(x.message_de))).toBe(true);
  });
});

describe('severity policy: options only switch DESIGN rules', () => {
  it('severityCap lowers design rules, never law or funding rules', () => {
    const ri = makeRuleInput('SN');
    const P = profileFor(ri);
    const law = RULES.find((r) => r.id === 'LBO-FENSTER')!;
    expect(makeFinding(law, P, { status: 'fail', message_de: 'Test', severityCap: 'info' }).severity).toBe('hard');
    const fund = RULES.find((r) => r.id === 'FOE-FLAECHE')!;
    expect(makeFinding(fund, P, { status: 'fail', message_de: 'Test', severityCap: 'info' }).severity).toBe(makeFinding(fund, P, { status: 'fail', message_de: 'Test' }).severity);
    const des = RULES.find((r) => r.id === 'C-H1')!;
    expect(makeFinding(des, P, { status: 'fail', message_de: 'Test', severityCap: 'info' }).severity).toBe('info');
    expect(makeFinding(des, P, { status: 'fail', message_de: 'Test', severityCap: 'warning' }).severity).toBe('warning');
  });

  it('defaults reproduce the behaviour without options (absent ≡ explicit defaults)', () => {
    const a = makeRuleInput('SN');
    const b = makeRuleInput('SN', withOptions({ storage: { enabled: true, targetM2: 3, cellarM2: 0, countNiches: true, hwr: 'auto' }, avoidPassThrough: true, kitchenMode: 'auto' }));
    for (const id of ['C-H3', 'EV-STORAGE', 'B-09', 'EV-KUECHE-ZONE', 'EV-HWR', 'LBO-ABSTELL']) expect(run(id, b), id).toEqual(run(id, a));
  });
});
