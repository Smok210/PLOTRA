import { describe, expect, it } from 'vitest';
import type { CoreLayout, StateId } from '@/model';
import { allPass, fails, makeRuleInput, profileFor, room, run, unit0 } from '../ruleInput.testkit';
import { barrierFreeUnitsRequired } from './law';

const STATES: StateId[] = ['SN', 'BY'];
const core0 = (ri: ReturnType<typeof makeRuleInput>): CoreLayout => ri.floor.cores[0] as CoreLayout;
const addLift = (ri: ReturnType<typeof makeRuleInput>, car: [number, number] = [1100, 2100]) => {
  const c = core0(ri);
  c.liftRect = { x0: 11400, y0: 9150, x1: 13000, y1: 11800 };
  c.placement.baustein.liftCar = car;
};

describe.each(STATES)('Bauordnung checks (%s)', (state) => {
  it('LBO-FENSTER: window area ≥ 1/8 of the net room area', () => {
    const ri = makeRuleInput(state);
    const w = room(ri, 'w');
    expect(run('LBO-FENSTER', ri).find((f) => f.elementIds[0] === w.id)?.status).toBe('pass');
    for (const win of unit0(ri).windows) if (win.roomId === w.id) { win.roughWidth = 1010; win.roughHeight = 1385; }
    const f = run('LBO-FENSTER', ri).find((x) => x.elementIds[0] === w.id);
    expect(f).toMatchObject({ status: 'fail', severity: 'hard', required: 0.125, unit: 'ratio' });
    expect(f?.provenance[0]?.ref).toContain(state === 'SN' ? '§ 47 Abs. 2 S. 2 SächsBO' : 'Art. 45 Abs. 2 S. 2 BayBO');
  });

  it('LBO-FENSTER treats a merged Küche+Essen as Aufenthaltsraum', () => {
    const ri = makeRuleInput(state);
    const ke = room(ri, 'k+e');
    expect(run('LBO-FENSTER', ri).some((f) => f.elementIds[0] === ke.id)).toBe(true);
  });

  it('LBO-AUFENTHALT-FASSADE', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('LBO-AUFENTHALT-FASSADE', ri))).toBe(true);
    room(ri, 'z1').facadeLength = 0;
    expect(fails(run('LBO-AUFENTHALT-FASSADE', ri)).map((f) => f.elementIds[0])).toEqual([room(ri, 'z1').id]);
  });

  it('LBO-KUECHE and LBO-BAD-WC', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('LBO-KUECHE', ri))).toBe(true);
    expect(allPass(run('LBO-BAD-WC', ri))).toBe(true);
    const u = unit0(ri);
    u.rooms = u.rooms.filter((r) => r.tag !== 'k+e' && r.tag !== 'b');
    expect(fails(run('LBO-KUECHE', ri))).toHaveLength(1);
    const bad = fails(run('LBO-BAD-WC', ri));
    expect(bad[0]?.message_de).toBe('Wohnung ohne Bad und Toilette.');
  });

  it('LBO-FENSTERLOSE-KUECHE: text from the state profile', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('LBO-FENSTERLOSE-KUECHE', ri))).toBe(true);
    const ke = room(ri, 'k+e');
    unit0(ri).windows = unit0(ri).windows.filter((w) => w.roomId !== ke.id);
    const f = fails(run('LBO-FENSTERLOSE-KUECHE', ri))[0];
    expect(f?.severity).toBe('warning');
    expect(f?.message_de).toContain(state === 'SN' ? 'Lüftungsanlage' : 'wirksame Lüftung');
    expect(f?.message_de).toContain(state === 'SN' ? '§ 48 Abs. 1 S. 2 SächsBO' : 'Art. 46 Abs. 1 S. 2 BayBO');
  });

  it('LBO-ABSTELL: info, only GK 3–5', () => {
    const ri = makeRuleInput(state);
    for (const u of ri.floor.units) u.rooms = u.rooms.filter((r) => r.type !== 'ABSTELL');
    const fs = fails(run('LBO-ABSTELL', ri));
    expect(fs).toHaveLength(2);
    expect(fs[0]?.severity).toBe('info');
    const small = makeRuleInput(state, (g) => { g.building.storeys = 1; g.building.topFloorFFL = 0; });
    for (const u of small.floor.units) u.rooms = u.rooms.filter((r) => r.type !== 'ABSTELL');
    expect(allPass(run('LBO-ABSTELL', small))).toBe(true);
  });

  it('LBO-LICHTE-HOEHE: 2,75 m passes, 2,35 m fails (hard_override)', () => {
    expect(allPass(run('LBO-LICHTE-HOEHE', makeRuleInput(state)))).toBe(true);
    const low = makeRuleInput(state, (g) => { g.building.storeyHeight = 2600; });
    expect(fails(run('LBO-LICHTE-HOEHE', low))[0]).toMatchObject({ severity: 'hard', measured: 2.35, required: 2.4 });
    // justified project override: value 2,30 accepted, severity warning
    const ov = makeRuleInput(state, (g) => {
      g.building.storeyHeight = 2600;
      g.projectOverrides = { 'law.clearHeight': { height: 2.3 } };
      g.overrideJustifications = { 'law.clearHeight': 'Aufstockung im Bestand' };
    });
    const f = run('LBO-LICHTE-HOEHE', ov)[0];
    expect(f).toMatchObject({ status: 'pass', severity: 'warning', required: 2.3 });
    expect(f?.provenance[0]).toMatchObject({ overriddenByUser: true, justification: 'Aufstockung im Bestand' });
  });

  it('LBO-RETTUNGSWEG-35', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('LBO-RETTUNGSWEG-35', ri))).toBe(true);
    (ri.escape[0] as { distance: number }).distance = 36000;
    expect(fails(run('LBO-RETTUNGSWEG-35', ri))[0]).toMatchObject({ severity: 'hard', measured: 36, required: 35, unit: 'm' });
    ri.escape = [];
    expect(run('LBO-RETTUNGSWEG-35', ri)[0]?.status).toBe('notCheckable');
  });

  it('LBO-TREPPE-LAUF: verified 1,00 m flight width stays HART (geometry split off)', () => {
    const ri = makeRuleInput(state);
    const ok = run('LBO-TREPPE-LAUF', ri)[0];
    expect(ok?.status).toBe('pass');
    core0(ri).flightWidth = 900;
    const f = fails(run('LBO-TREPPE-LAUF', ri))[0];
    expect(f).toMatchObject({ severity: 'hard', measured: 0.9, required: 1, demoted: false });
    expect(f?.message_de).toContain('Laufbreite 0,90 m < 1,00 m');
  });

  it('LBO-TREPPE-STEIGUNG: DIN 18065 geometry is a WARNUNG (unverified values)', () => {
    const ri = makeRuleInput(state);
    const ok = run('LBO-TREPPE-STEIGUNG', ri)[0];
    expect(ok?.status).toBe('pass');
    expect(ok?.message_de).toContain('2s+a');
    core0(ri).placement.baustein.risers = 14; // 3000/14 = 0,214 m > 0,19 m
    const f = fails(run('LBO-TREPPE-STEIGUNG', ri))[0];
    expect(f?.message_de).toMatch(/Steigung 0,214 m außerhalb/);
    expect(f?.severity).toBe('warning');
    expect(run('LBO-TREPPE-LAUF', ri)[0]?.status).toBe('pass');
  });

  it('LBO-TREPPENRAUM-LICHT: window or smoke vent', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('LBO-TREPPENRAUM-LICHT', ri))).toBe(true);
    delete core0(ri).window;
    core0(ri).smokeVent = false;
    expect(fails(run('LBO-TREPPENRAUM-LICHT', ri))[0]?.severity).toBe('hard');
    core0(ri).smokeVent = true;
    expect(allPass(run('LBO-TREPPENRAUM-LICHT', ri))).toBe(true);
  });

  it('LBO-AUFZUG: required above 13 m, stretcher car', () => {
    expect(allPass(run('LBO-AUFZUG', makeRuleInput(state)))).toBe(true);
    const high = makeRuleInput(state, (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; });
    expect(fails(run('LBO-AUFZUG', high))[0]?.message_de).toMatch(/Aufzug erforderlich/);
    addLift(high);
    expect(allPass(run('LBO-AUFZUG', high))).toBe(true);
    addLift(high, [1100, 1400]);
    expect(fails(run('LBO-AUFZUG', high))[0]?.required).toBe('1,10 m × 2,10 m');
  });

  it('LBO-AUFZUG: Aufzugstür 0,90 m zum Podest, davor Ø 1,50 m frei (Nutzer 26.11.2026)', () => {
    const high = makeRuleInput(state, (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; });
    addLift(high);
    const c = core0(high);
    // Podest unter dem Schacht: 1,60 m tief, so breit wie der Schacht und mehr
    c.landing = { x0: 10000, y0: 7550, x1: 14000, y1: 9150 };
    const ok = run('LBO-AUFZUG', high).filter((o) => o.message_de.includes('Bewegungsfläche Ø'));
    expect(ok.map((o) => o.status)).toEqual(['pass']);
    c.landing = { x0: 10000, y0: 7950, x1: 14000, y1: 9150 }; // nur 1,20 m tief
    const bad = run('LBO-AUFZUG', high).filter((o) => o.message_de.includes('Bewegungsfläche Ø'));
    expect(bad.map((o) => o.status)).toEqual(['fail']);
  });

  it('LBO-AUFZUG: a lift tower without stair (liftOutside, RFC 024) counts as lift', () => {
    const high = makeRuleInput(state, (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; });
    const tower = structuredClone(core0(high));
    tower.id = 'core:lift-tower';
    tower.placement = { ...tower.placement, baustein: { ...tower.placement.baustein, kind: 'liftOutside', liftCar: [1100, 2100] } };
    tower.liftRect = { x0: 11400, y0: 13000, x1: 13000, y1: 15400 };
    high.floor.cores.push(tower);
    expect(allPass(run('LBO-AUFZUG', high))).toBe(true);
  });

  it('LBO-WOHNUNGSTUER: 0,90 m only with Aufzugspflicht (> 13 m), not for a voluntary lift', () => {
    const ri = makeRuleInput(state);
    for (const d of unit0(ri).doors) if (d.kind === 'entrance') d.clearWidth = 800;
    expect(allPass(run('LBO-WOHNUNGSTUER', ri))).toBe(true); // no lift, 12 m
    addLift(ri);
    expect(allPass(run('LBO-WOHNUNGSTUER', ri))).toBe(true); // voluntary lift at 12 m
    const high = makeRuleInput(state, (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; });
    for (const d of unit0(high).doors) if (d.kind === 'entrance') d.clearWidth = 800;
    expect(fails(run('LBO-WOHNUNGSTUER', high))[0]).toMatchObject({ measured: 0.8, required: 0.9 });
  });

  it('LBO-NOTW-FLUR: dead end and smoke compartment', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('LBO-NOTW-FLUR', ri))).toBe(true);
    ri.floor.circulation.push({ id: 'circ:corr:0', kind: 'CORRIDOR', rect: { x0: 0, y0: 7650, x1: 35000, y1: 9150 }, coreId: 'core:0' });
    // ordinary notwendiger Treppenraum: no 15 m limit (only towards a Sicherheitstreppenraum); a 35-m corridor at one stair
    // core is split by smoke doors beside the core (Nutzer 18.12.2026, Mittelflur bis an die Giebel)
    expect(fails(run('LBO-NOTW-FLUR', ri))).toHaveLength(0);
    expect(run('LBO-NOTW-FLUR', ri).some((x) => /Rauchschutztüren beiderseits des Treppenkerns/.test(x.message_de ?? ''))).toBe(true);
    // without a core at the corridor the whole length is one smoke compartment
    const far = ri.floor.circulation.find((x) => x.id === 'circ:corr:0')!;
    far.rect = { ...far.rect, y0: 40000, y1: 41500 };
    expect(fails(run('LBO-NOTW-FLUR', ri))[0]?.message_de).toMatch(/Rauchabschnitt 35,00 m > 30,00 m/);
    far.rect = { ...far.rect, y0: 7650, y1: 9150 };
    (core0(ri).placement.baustein as { kind: string }).kind = 'sicherheitstreppenraum';
    expect(fails(run('LBO-NOTW-FLUR', ri))[0]?.message_de).toMatch(/Stichflur zum Sicherheitstreppenraum 21,15 m > 15,00 m/);
  });

  it('LBO-LAUBENGANG-BRUESTUNG', () => {
    const ri = makeRuleInput(state);
    expect(allPass(run('LBO-LAUBENGANG-BRUESTUNG', ri))).toBe(true);
    const w = unit0(ri).windows.find((x) => x.roomId === room(ri, 'z1').id)!;
    w.onGallery = true;
    w.sill = 800;
    expect(fails(run('LBO-LAUBENGANG-BRUESTUNG', ri))[0]).toMatchObject({ measured: 0.8, required: 0.9, severity: 'hard' });
  });

  it('LBO-HOCHHAUS', () => {
    expect(allPass(run('LBO-HOCHHAUS', makeRuleInput(state)))).toBe(true);
    const hh = makeRuleInput(state, (g) => { g.building.storeys = 10; g.building.topFloorFFL = 27000; });
    expect(fails(run('LBO-HOCHHAUS', hh))[0]).toMatchObject({ severity: 'hard', measured: 27, required: 22 });
    const near = makeRuleInput(state, (g) => { g.building.topFloorFFL = 21500; });
    expect(run('LBO-HOCHHAUS', near)[0]?.status).toBe('pass');
    // review round 2: the 21–22 m margin is a warning-level finding of its own, not a message suffix
    expect(run('LBO-HOCHHAUS-RESERVE', near)[0]).toMatchObject({ status: 'fail', severity: 'warning', measured: 21.5, required: 22 });
    expect(run('LBO-HOCHHAUS-RESERVE', makeRuleInput(state))[0]?.status).toBe('pass');
  });

  it('LBO-ANLEITERN: rescue sill above 8 m is a WARNUNG with the state clause (review round 2)', () => {
    const low = makeRuleInput(state, (g) => { g.building.storeys = 3; g.building.topFloorFFL = 5600; g.building.storeyFFL = 5600; });
    expect(run('LBO-ANLEITERN', low)[0]?.status).toBe('pass');
    const hi = makeRuleInput(state, (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; g.building.storeyFFL = 15000; });
    const f = run('LBO-ANLEITERN', hi)[0];
    expect(f).toMatchObject({ status: 'fail', severity: 'warning', required: 8 });
    expect(f?.message_de).toContain('Hubrettungsfahrzeug');
    expect(f?.message_de).toContain(state === 'SN' ? 'alle Gebäude' : 'nur für Sonderbauten');
    expect(f?.message_de).toContain(state === 'SN' ? '§ 33 Abs. 3 S. 2 SächsBO' : 'Art. 31 Abs. 3 S. 2 BayBO');
    // LBO-2RW stays the hard check of the rescue window itself
    expect(run('LBO-2RW', hi).every((x) => x.severity === 'hard')).toBe(true);
  });

  it('LBO-LICHTE-HOEHE-KOMFORT: own warning thresholds of the profile (review round 2)', () => {
    const ok = makeRuleInput(state);
    expect(run('LBO-LICHTE-HOEHE-KOMFORT', ok)[0]?.status).toBe('pass');
    // 2,50 − 0,25 = 2,25 m < 2,30 m
    const low = makeRuleInput(state, (g) => { g.building.storeyHeight = 2500; g.building.slabThickness = 250; });
    const f = run('LBO-LICHTE-HOEHE-KOMFORT', low)[0];
    if (state === 'SN') expect(f).toMatchObject({ status: 'fail', severity: 'warning', required: 2.3 });
    else expect(f?.status).toBe('pass'); // BY: comfort threshold only for GK 1/2 (fixture is GK 4)
  });

  it('LBO-TREPPENRAUM-INNEN: windowless core ⇒ warning with Sicherheitsbeleuchtung above 13 m (review round 2)', () => {
    const ri = makeRuleInput(state, (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; });
    const c = core0(ri);
    delete c.window;
    c.smokeVent = true;
    const f = run('LBO-TREPPENRAUM-INNEN', ri)[0];
    expect(f).toMatchObject({ status: 'fail', severity: 'warning' });
    expect(f?.message_de).toContain('Sicherheitsbeleuchtung');
    expect(f?.message_de).toContain('besondere Vorkehrungen');
    // the light/smoke rule itself still passes with the smoke vent
    expect(run('LBO-TREPPENRAUM-LICHT', ri)[0]?.status).toBe('pass');
    const gk4 = makeRuleInput(state, (g) => { g.building.storeys = 4; g.building.topFloorFFL = 9000; });
    const c4 = core0(gk4);
    delete c4.window;
    c4.smokeVent = true;
    const f4 = run('LBO-TREPPENRAUM-INNEN', gk4)[0];
    // SN: Nr. 35.3.2.2.1 VwVSächsBO (Vorraum / notwendiger Flur ≤ 15 m); BY: no administrative rule ⇒ not mentioned
    if (state === 'SN') expect(f4?.message_de).toContain('35.3.2.2.1');
    else expect(f4?.message_de).not.toContain('Vorraum oder notwendiger Flur');
    expect(run('LBO-TREPPENRAUM-INNEN', makeRuleInput(state)).every((x) => x.status === 'pass')).toBe(true);
  });

  it('LBO-GK, LBO-TRENNWAND, LBO-RAUCHMELDER (info)', () => {
    const ri = makeRuleInput(state);
    expect(run('LBO-GK', ri)[0]).toMatchObject({ status: 'pass', severity: 'info', measured: 'GK4' });
    ri.precheck.gk = 'GK5';
    expect(run('LBO-GK', ri)[0]).toMatchObject({ status: 'fail', severity: 'info' });
    expect(run('LBO-TRENNWAND', ri)[0]?.message_de).toContain('F60');
    const rm = run('LBO-RAUCHMELDER', ri);
    expect(rm).toHaveLength(2);
    expect(rm[0]).toMatchObject({ status: 'pass', severity: 'info', measured: 3 });
  });
});

describe('Bauordnung – Sachsen vs. Bayern', () => {
  it('LBO-2RW: rescue window 0,90 × 1,20 (SN) vs 0,60 × 1,00 (BY)', () => {
    const res: Record<string, string> = {};
    for (const state of STATES) {
      const ri = makeRuleInput(state);
      for (const w of unit0(ri).windows) { w.roughWidth = 1010; w.roughHeight = 1385; }
      const f = run('LBO-2RW', ri).find((x) => x.elementIds[0] === unit0(ri).id)!;
      res[state] = f.status;
      expect(f.required).toBe(state === 'SN' ? '0,90 m × 1,20 m' : '0,60 m × 1,00 m');
      if (state === 'BY') expect(f.message_de).toMatch(/Hubrettungsfahrzeug/); // 12 m + 0,90 m Brüstung > 8 m
    }
    expect(res).toEqual({ SN: 'fail', BY: 'pass' });
  });

  it('LBO-PODEST-VOR-TUER: SN hard vs BY warning', () => {
    const sev: Record<string, string> = {};
    for (const state of STATES) {
      const ri = makeRuleInput(state);
      expect(allPass(run('LBO-PODEST-VOR-TUER', ri))).toBe(true);
      (ri.floor.circulation[0] as { rect: { y1: number } }).rect.y1 = 8350; // 0,70 m deep
      const f = fails(run('LBO-PODEST-VOR-TUER', ri))[0]!;
      sev[state] = f.severity;
      if (state === 'BY') expect(f.message_de).toMatch(/gute Praxis/);
    }
    expect(sev).toEqual({ SN: 'hard', BY: 'warning' });
  });

  it('LBO-LAUBENGANG-STICH: no 15 m limit to an ordinary stair core; towards a Sicherheitstreppenraum SN fails, BY passes', () => {
    const plain: Record<string, string> = {};
    const safety: Record<string, string> = {};
    for (const state of STATES) {
      const ri = makeRuleInput(state);
      expect(allPass(run('LBO-LAUBENGANG-STICH', ri))).toBe(true); // no gallery
      ri.floor.circulation.push({ id: 'circ:gallery:0', kind: 'GALLERY', rect: { x0: 350, y0: 12650, x1: 39650, y1: 14150 }, coreId: 'core:0' });
      const f = run('LBO-LAUBENGANG-STICH', ri)[0]!;
      plain[state] = f.status;
      expect(f.measured).toBe(25.8);
      expect(f.message_de).toContain('Sicherheitstreppenraum');
      (core0(ri).placement.baustein as { kind: string }).kind = 'sicherheitstreppenraum';
      const g = run('LBO-LAUBENGANG-STICH', ri)[0]!;
      safety[state] = `${g.status}/${g.severity}`;
      if (state === 'BY') expect(g.message_de).toContain('Art. 34 Abs. 3 S. 5 BayBO');
    }
    expect(plain).toEqual({ SN: 'pass', BY: 'pass' });
    expect(safety).toEqual({ SN: 'fail/hard', BY: 'pass/hard' });
  });

  it('LBO-TREPPENRAUM-LICHT: top smoke vent "GK 5" (SN) vs "height > 13 m" (BY)', () => {
    const st: Record<string, string> = {};
    for (const state of STATES) {
      const ri = makeRuleInput(state);
      for (const r of unit0(ri).rooms) r.areaWoFlV = 70; // unit > 400 m² ⇒ GK5 at 12 m
      core0(ri).smokeVent = false;
      st[state] = run('LBO-TREPPENRAUM-LICHT', ri)[0]!.status;
    }
    expect(st).toEqual({ SN: 'fail', BY: 'pass' });
  });

  it('LBO-LICHTE-HOEHE: BY exempts residential GK 1/2', () => {
    const st: Record<string, string> = {};
    for (const state of STATES) {
      const ri = makeRuleInput(state, (g) => { g.building.storeys = 1; g.building.topFloorFFL = 0; g.building.storeyHeight = 2600; });
      st[state] = run('LBO-LICHTE-HOEHE', ri)[0]!.status;
    }
    expect(st).toEqual({ SN: 'fail', BY: 'pass' });
  });

  it('LBO-BARRIEREFREI: SN 4 vs BY max(4, ⌈24/3⌉) = 8 (golden G5)', () => {
    const req: Record<string, unknown> = {};
    for (const state of STATES) {
      const ri = makeRuleInput(state, (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; g.building.unitsTotalEstimate = 24; });
      addLift(ri);
      const fs = run('LBO-BARRIEREFREI', ri);
      const count = fs.find((f) => f.id.endsWith(':anzahl'))!;
      req[state] = count.required;
      // standard storey: 0 BF units planned ⇒ the shortfall has to be shown on other storeys (not provable here)
      expect(count.status).toBe('notCheckable');
      expect(count.message_de).toMatch(/es fehlen/);
      expect(count.demoted).toBe(false); // the unused DIN 18040-2 parameter no longer demotes the count
      expect(fs.some((f) => f.id.includes('waschmaschine'))).toBe(state === 'BY');
      for (const u of ri.floor.units) u.mode = 'BF';
      const ok = run('LBO-BARRIEREFREI', ri).find((f) => f.id.endsWith(':anzahl'))!;
      expect(ok).toMatchObject({ status: 'pass', severity: 'hard' });
    }
    expect(req).toEqual({ SN: 4, BY: 8 });
  });

  it('LBO-BARRIEREFREI: BY one-third rule needs Aufzugspflicht, not a voluntary lift', () => {
    const low = makeRuleInput('BY');
    const before = run('LBO-BARRIEREFREI', low).find((f) => f.id.endsWith(':anzahl'))!.required;
    addLift(low);
    expect(run('LBO-BARRIEREFREI', low).find((f) => f.id.endsWith(':anzahl'))!.required).toBe(before);
    const high = makeRuleInput('BY', (g) => { g.building.storeys = 6; g.building.topFloorFFL = 15000; });
    const units = high.floor.units.length * 6;
    expect(run('LBO-BARRIEREFREI', high).find((f) => f.id.endsWith(':anzahl'))!.required).toBe(Math.max(high.floor.units.length, Math.ceil(units / 3)));
  });

  it('LBO-BARRIEREFREI: an impossible count fails HART', () => {
    // without a lift only the step-free EG counts; if the generated storey is already BF there is no further capacity
    const ri = makeRuleInput('SN', (g) => { g.building.unitsTotalEstimate = 40; });
    for (const u of ri.floor.units) u.mode = 'BF';
    const f = run('LBO-BARRIEREFREI', ri).find((x) => x.id.endsWith(':anzahl'))!;
    expect(f).toMatchObject({ status: 'fail', severity: 'hard' });
  });

  it('LBO-RAUCHMELDER: a 1-Zimmer-Wohnung gets a detector in the living room', () => {
    for (const state of STATES) {
      const ri = makeRuleInput(state);
      const u = unit0(ri);
      u.rooms = u.rooms.filter((r) => r.type !== 'SCHLAFEN' && r.type !== 'ZIMMER' && r.type !== 'SCHALTZIMMER');
      const f = run('LBO-RAUCHMELDER', ri).find((x) => x.id.includes(u.id))!;
      expect(f.message_de).toMatch(/^[1-9]\d* Rauchwarnmelder: 1 Schlafräume/);
    }
  });

  it('LBO-BARRIEREFREI: BY checks the washing machine space in BF units', () => {
    const ri = makeRuleInput('BY', (g) => { g.mode = 'BF'; });
    for (const u of ri.floor.units) u.mode = 'BF';
    const wm = run('LBO-BARRIEREFREI', ri).filter((f) => f.id.includes('waschmaschine'));
    expect(wm.map((f) => f.status)).toEqual(['fail', 'fail']);
    unit0(ri).probes.push({ roomId: room(ri, 'b').id, kind: 'washingMachine', placements: [], pass: true, count: 1 });
    expect(run('LBO-BARRIEREFREI', ri).filter((f) => f.id.includes('waschmaschine')).map((f) => f.status)).toEqual(['pass', 'fail']);
    const sn = makeRuleInput('SN', (g) => { g.mode = 'BF'; });
    for (const u of sn.floor.units) u.mode = 'BF';
    expect(run('LBO-BARRIEREFREI', sn).some((f) => f.id.includes('waschmaschine'))).toBe(false);
  });

  it('barrierFreeUnitsRequired', () => {
    const sn = profileFor(makeRuleInput('SN'));
    const by = profileFor(makeRuleInput('BY'));
    const six = [4, 4, 4, 4, 4, 4];
    expect(barrierFreeUnitsRequired(sn, six, true)).toBe(4);
    expect(barrierFreeUnitsRequired(by, six, true)).toBe(8);
    expect(barrierFreeUnitsRequired(by, six, false)).toBe(4);
    expect(barrierFreeUnitsRequired(sn, [1, 1], true)).toBe(0);
    expect(barrierFreeUnitsRequired(by, [2, 1], true)).toBe(2);
  });
});
