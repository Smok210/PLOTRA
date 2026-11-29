import { describe, expect, it } from 'vitest';
import type { CoreLayout, DetailedUnit, StateId } from '@/model';
import { allPass, fails, makeRuleInput, run, unit0 } from '../ruleInput.testkit';
import { RULES } from '../registry';

const BF_IDS = ['BF-WOHNUNGSTUER', 'BF-TUEREN', 'BF-SANITAER-TUER', 'BF-FLUR', 'BF-BEWEGUNG', 'BF-FREISITZ', 'BF-STUFENLOS', 'BF-AUFZUG', 'BF-ERSCHLIESSUNG', 'BF-R', 'BF-EMPFEHLUNG', 'BF-NACHWEIS'];
const bf = (state: StateId = 'SN', mode: DetailedUnit['mode'] = 'BF') => {
  const ri = makeRuleInput(state);
  unit0(ri).mode = mode;
  return ri;
};

describe('DIN 18040-2 (BF-*)', () => {
  it('alle Regeln registriert, ohne BF-Wohnung nur „nicht maßgebend“', () => {
    for (const id of BF_IDS) expect(RULES.some((r) => r.id === id), id).toBe(true);
    const ri = makeRuleInput('SN');
    for (const u of ri.floor.units) u.mode = 'standard';
    for (const id of BF_IDS) {
      const fs = run(id, ri);
      expect(allPass(fs), id).toBe(true);
      expect(fs[0]?.message_de).toMatch(/nicht maßgebend/);
    }
  });

  it('BF-WOHNUNGSTUER: 0,90 m licht, Fundstelle DIN 18040-2', () => {
    const ri = bf();
    const u = unit0(ri);
    const d = u.doors.find((x) => x.id === u.entranceDoorId)!;
    d.clearWidth = 900;
    expect(allPass(run('BF-WOHNUNGSTUER', ri))).toBe(true);
    d.clearWidth = 850;
    const f = fails(run('BF-WOHNUNGSTUER', ri))[0];
    expect(f).toMatchObject({ severity: 'hard', measured: 0.85, required: 0.9, unit: 'm' });
    expect(f?.message_de).toContain('DIN 18040-2 5.3.1.1');
  });

  it('BF-TUEREN: Innentüren 0,80 m; R-Wohnung 0,90 m als Empfehlung (R in SN nicht eingeführt)', () => {
    const ri = bf('SN', 'R');
    const u = unit0(ri);
    for (const d of u.doors) d.clearWidth = d.kind === 'entrance' ? 900 : 800;
    expect(allPass(run('BF-TUEREN', ri))).toBe(true);
    const emp = fails(run('BF-EMPFEHLUNG', ri));
    expect(emp[0]?.severity).toBe('warning');
    expect(emp[0]?.message_de).toMatch(/nicht als Technische Baubestimmung eingeführt/);
    const inner = u.doors.find((d) => d.kind === 'interior')!;
    inner.clearWidth = 760;
    expect(fails(run('BF-TUEREN', ri))[0]).toMatchObject({ severity: 'hard', measured: 0.76, required: 0.8 });
  });

  it('BF-SANITAER-TUER: Drehflügel in das Bad ist ein Fehler, Schiebetür nicht', () => {
    const ri = bf();
    const u = unit0(ri);
    const bath = u.rooms.find((r) => r.type === 'BAD')!;
    const door = u.doors.find((d) => d.between.includes(bath.id))!;
    door.swing = 'in';
    door.swingInto = bath.id;
    expect(fails(run('BF-SANITAER-TUER', ri)).map((f) => f.elementIds[0])).toContain(bath.id);
    door.swing = 'sliding';
    expect(fails(run('BF-SANITAER-TUER', ri))).toHaveLength(0);
  });

  it('BF-BEWEGUNG: Raum unter 1,20 m Breite und Bad ohne Wendefläche', () => {
    const ri = bf();
    const u = unit0(ri);
    const bath = u.rooms.find((r) => r.type === 'BAD')!;
    u.probes = u.probes.filter((p) => !(p.roomId === bath.id && p.kind === 'turningCircle'));
    u.probes.push({ roomId: bath.id, kind: 'turningCircle', placements: [], pass: false, count: 0 });
    const room = u.rooms.find((r) => r.habitable)!;
    room.minWidth = 1100;
    const ids = fails(run('BF-BEWEGUNG', ri)).map((f) => f.elementIds[0]);
    expect(ids).toContain(bath.id);
    expect(ids).toContain(room.id);
  });

  it('BF-FREISITZ: 1,20 × 1,20 m', () => {
    const ri = bf();
    const u = unit0(ri);
    if (!u.freisitz.length) u.freisitz.push({ id: 'fs:test', unitId: u.id, kind: 'balcony', rect: { x0: 0, y0: 0, x1: 3000, y1: 1500 }, depth: 1500, openSides: [], areaWoFlV: 2.25, attachedRoomId: u.rooms[0]!.id });
    const f = u.freisitz[0]!;
    f.rect = { x0: 0, y0: 0, x1: 3000, y1: 1500 };
    expect(allPass(run('BF-FREISITZ', ri))).toBe(true);
    f.rect = { x0: 0, y0: 0, x1: 3000, y1: 1100 };
    expect(fails(run('BF-FREISITZ', ri))[0]).toMatchObject({ severity: 'hard', measured: 1.1, required: 1.2 });
  });

  it('BF-STUFENLOS und BF-AUFZUG: Obergeschosse nur mit Aufzug, davor 1,50 m', () => {
    const ri = bf();
    ri.input.building.storeys = 4;
    for (const c of ri.floor.cores) delete (c as Partial<CoreLayout>).liftRect;
    expect(fails(run('BF-STUFENLOS', ri))[0]?.severity).toBe('warning');
    const c = ri.floor.cores[0] as CoreLayout;
    c.liftRect = { x0: c.landing.x1, y0: c.landing.y0, x1: c.landing.x1 + 1600, y1: c.landing.y0 + 2100 };
    expect(allPass(run('BF-STUFENLOS', ri))).toBe(true);
    c.landing = { ...c.landing, x1: c.landing.x0 + 1600, y1: c.landing.y0 + 1600 };
    c.liftRect = { x0: c.landing.x1, y0: c.landing.y0, x1: c.landing.x1 + 1600, y1: c.landing.y0 + 2100 };
    ri.floor.circulation = [];
    expect(allPass(run('BF-AUFZUG', ri))).toBe(true);
    c.landing = { ...c.landing, x1: c.landing.x0 + 1300 };
    c.liftRect = { x0: c.landing.x1, y0: c.landing.y0, x1: c.landing.x1 + 1600, y1: c.landing.y0 + 2100 };
    expect(fails(run('BF-AUFZUG', ri))[0]).toMatchObject({ severity: 'hard', measured: 1.3, required: 1.5 });
  });

  it('BF-ERSCHLIESSUNG: Flur 1,50 m, 1,20 m nur mit Wendefläche alle 15 m', () => {
    const ri = bf();
    ri.floor.circulation = [{ id: 'flur:t', kind: 'CORRIDOR', rect: { x0: 0, y0: 0, x1: 20000, y1: 1500 } } as never];
    expect(allPass(run('BF-ERSCHLIESSUNG', ri))).toBe(true);
    ri.floor.circulation = [{ id: 'flur:t', kind: 'CORRIDOR', rect: { x0: 0, y0: 0, x1: 20000, y1: 1200 } } as never];
    for (const c of ri.floor.cores) c.landing = { x0: -5000, y0: -5000, x1: -4000, y1: -4000 };
    expect(fails(run('BF-ERSCHLIESSUNG', ri))[0]?.message_de).toMatch(/alle 15 m fehlt/);
    ri.floor.circulation = [{ id: 'flur:t', kind: 'CORRIDOR', rect: { x0: 0, y0: 0, x1: 2000, y1: 1100 } } as never];
    expect(fails(run('BF-ERSCHLIESSUNG', ri))[0]).toMatchObject({ measured: 1.1, required: 1.2 });
  });

  it('BF-NACHWEIS ist Hinweis und nennt die R-Punkte nur bei R-Wohnungen', () => {
    expect(run('BF-NACHWEIS', bf())[0]).toMatchObject({ status: 'pass', severity: 'info' });
    expect(run('BF-NACHWEIS', bf())[0]?.message_de).not.toMatch(/Rollstuhlabstellplatz/);
    expect(run('BF-NACHWEIS', bf('SN', 'R'))[0]?.message_de).toMatch(/Rollstuhlabstellplatz/);
  });

  it('BF-R: R-Werte hart, wo „R“ eingeführt ist (RP), sonst Warnung (SN)', () => {
    for (const [state, sev] of [['RP', 'hard'], ['SN', 'warning']] as const) {
      const ri = bf(state, 'R');
      const u = unit0(ri);
      for (const d of u.doors) d.clearWidth = d.kind === 'entrance' ? 900 : 800; // R verlangt 0,90 m innen
      const rule = state === 'RP' ? 'BF-R' : 'BF-EMPFEHLUNG';
      const f = fails(run(rule, ri))[0];
      expect(f?.severity, state).toBe(sev);
      expect(f?.message_de, state).toMatch(/Tür\(en\) schmaler als 0,90 m/);
      if (state === 'RP') expect(fails(run('BF-EMPFEHLUNG', ri))).toHaveLength(0);
      else expect(run('BF-R', ri)[0]?.message_de).toMatch(/nicht als Technische Baubestimmung eingeführt/);
    }
  });

  it('NW: ohne Aufzug keine stufenlose Erreichbarkeit gefordert (VV TB NRW nimmt 4.3.1 S. 1 aus)', () => {
    const ri = bf('NW');
    ri.input.building.storeys = 4;
    for (const c of ri.floor.cores) delete (c as Partial<CoreLayout>).liftRect;
    const f = run('BF-STUFENLOS', ri)[0];
    expect(f?.status).toBe('pass');
    expect(f?.message_de).toMatch(/nicht gefordert/);
  });

  it('Landesmaße: BE (BWoV für BF, DIN für R), TH (R-Türbreite auch in BF-Wohnungen)', () => {
    // BE: Badtür nach BWoV nur Soll – BF-Wohnung ohne Pflicht, R-Wohnung nach DIN 5.5.1
    for (const [mode, failing] of [['BF', false], ['R', true]] as const) {
      const ri = bf('BE', mode);
      const u = unit0(ri);
      const bath = u.rooms.find((r) => r.type === 'BAD')!;
      const door = u.doors.find((d) => d.between.includes(bath.id))!;
      door.swing = 'in';
      door.swingInto = bath.id;
      expect(fails(run('BF-SANITAER-TUER', ri)).length > 0, mode).toBe(failing);
    }
    // TH: Türen zu den Räumen nach § 53 ThürBO 0,90 m (ThürVVTB Anl. A 4.2/3)
    const th = bf('TH', 'BF');
    for (const d of unit0(th).doors) d.clearWidth = d.kind === 'entrance' ? 900 : 800;
    expect(fails(run('BF-TUEREN', th))[0]).toMatchObject({ required: 0.9 });
  });
});

