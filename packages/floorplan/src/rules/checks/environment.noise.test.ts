import { describe, expect, it } from 'vitest';
import { analysePlate } from '@/gen/floor';
import { makeGenInput, makeProfileView } from '../../../test/fixtures/builders';
import { blockToGenInput, sideNoiseOf, type BlockGeometry } from '@/host/adapter';
import { L10_UNIT_COST, NOISE_MAP_RULES, QUIET_SIDE_FACTOR, ldenOfLevel, nightClassOfDbA, nightClassOfLevel } from '@/rules';
import { NOISE_SLEEP_COST } from '@/rules';
import { hasNightData, l10UnitCost, nightSleepNoiseCost, quietestOf, sleepClassOf } from '@/gen/unit/noise';
import { CHECKS } from './index';
import { fails, makeRuleInput, run } from '../ruleInput.testkit';
import { SLEEPING } from './util';

/**
 * Lärmkarten (Dok. 49 U1, UMW-L6–L11): Nachtstufen, Kosten nach der leisesten Nachtseite, Schallschutz-Grundriss, Freisitz,
 * Durchreichen von Lnight/Lden vom Host bis an die Fassaden und die Berichtsprüfungen.
 */
describe('UMW-L9 Nachtstufen und Schlafraumkosten', () => {
  it('Schwellen nach Lnight: ≤ 45 ruhig, > 45 mäßig, > 50 laut, > 55 sehr laut', () => {
    expect([40, 45, 46, 50, 51, 55, 56, 70].map(nightClassOfDbA)).toEqual(['quiet', 'quiet', 'moderate', 'moderate', 'loud', 'loud', 'very_loud', 'very_loud']);
    expect(nightClassOfLevel({ levelDbA: 70 })).toBeNull();
    expect(nightClassOfLevel({ levelDbA: 70, levelNightDbA: 52 })).toBe('loud');
    expect(ldenOfLevel({ levelDenDbA: 66 })).toBe(66);
    expect(ldenOfLevel({ levelDbA: 70 })).toBeNull();
  });

  it('Kosten relativ zur leisesten Nachtseite: Hof mäßig, Straße sehr laut – nur die Straßenseite kostet', () => {
    const street = 'very_loud' as const;
    const hof = 'moderate' as const;
    expect(nightSleepNoiseCost('SCHLAFEN', [hof], hof)).toBe(0);
    expect(nightSleepNoiseCost('SCHLAFEN', [street], hof)).toBeCloseTo(NOISE_SLEEP_COST.SCHLAFEN * 1.25 * QUIET_SIDE_FACTOR, 9);
    expect(nightSleepNoiseCost('ZIMMER', [street, hof], hof, 1)).toBeCloseTo(NOISE_SLEEP_COST.ZIMMER * 1.25, 9);
    // ohne leisere Seite (Wohnung nur an der Straße) keine Kosten – nichts zu wählen
    expect(nightSleepNoiseCost('SCHLAFEN', [street], street)).toBe(0);
    expect(nightSleepNoiseCost('SCHLAFEN', [null], hof)).toBe(0);
  });

  it('Schlafraumstufe: Nacht vor Tag; Nachtdaten nur mit Lnight an einer Fassade ohne Galerie', () => {
    expect(sleepClassOf({ noise: 'quiet', noiseNight: 'moderate' })).toBe('moderate');
    expect(sleepClassOf({ noise: 'loud' })).toBe('loud');
    expect(hasNightData([{ noise: 'loud' }, { noise: 'quiet' }])).toBe(false);
    expect(hasNightData([{ noise: 'loud', noiseNight: 'very_loud', gallery: true }])).toBe(false);
    expect(hasNightData([{ noise: 'loud', noiseNight: 'very_loud' }])).toBe(true);
    expect(quietestOf(['very_loud', null, 'moderate', 'loud'])).toBe('moderate');
  });

  it('UMW-L10 Kosten: laute und ruhige Fassade, kein Schlafraum an der ruhigen', () => {
    expect(l10UnitCost(['very_loud', 'quiet'], [false, false])).toBe(L10_UNIT_COST);
    expect(l10UnitCost(['very_loud', 'quiet'], [false, true])).toBe(0);
    expect(l10UnitCost(['moderate', 'quiet'], [false])).toBe(0);
    expect(l10UnitCost(['very_loud', 'loud'], [false])).toBe(0);
    expect(l10UnitCost(['very_loud', 'quiet'], [])).toBe(0);
  });

  it('jede Lärmkarten-Regel hat eine Prüfung im Katalog', () => {
    expect(NOISE_MAP_RULES.map((r) => r.id)).toEqual(['UMW-L6', 'UMW-L7', 'UMW-L8', 'UMW-L9', 'UMW-L10', 'UMW-L11', 'UMW-L12']);
    for (const r of NOISE_MAP_RULES) expect(CHECKS[r.id], r.id).toBeTypeOf('function');
  });
});

describe('Lnight/Lden vom Host bis an die Fassade', () => {
  it('sideNoiseOf übernimmt levelNightDbA/levelDenDbA (gültige Zahlen), blockToGenInput reicht sie als facadeNoise durch', () => {
    const sn = sideNoiseOf({ right: { levelDbA: 78, levelNightDbA: 67, levelDenDbA: 75, source_de: 'Lärmkarte' }, left: { levelDbA: 60, levelNightDbA: 'x', levelDenDbA: 500 } });
    expect(sn.sideNoise?.right).toEqual({ levelDbA: 78, levelNightDbA: 67, levelDenDbA: 75, source_de: 'Lärmkarte' });
    expect(sn.sideNoise?.left).toEqual({ levelDbA: 60 });
    const block: BlockGeometry = { centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, ...sn };
    const a = blockToGenInput(block, { state: 'SN' });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    const fn = a.input.environment?.facadeNoise ?? [];
    expect(fn.some((x) => x.levelNightDbA === 67 && x.levelDenDbA === 75)).toBe(true);
  });

  it('Plattenanalyse: Nachtstufe, Lnight und Lden an der Fassade; ohne Lnight keine Nachtstufe', () => {
    const base = makeGenInput('G1-Z2-25x13');
    const input = { ...base, environment: { facadeNoise: [{ edgeIndex: 2, levelDbA: 78, levelNightDbA: 67, levelDenDbA: 75 }, { edgeIndex: 0, levelDbA: 60 }] } };
    const plate = analysePlate(input, makeProfileView());
    const byEdge = (i: number) => plate.facades.filter((f) => f.sourceEdgeIndex === i);
    expect(byEdge(2).length).toBeGreaterThan(0);
    for (const f of byEdge(2)) {
      expect(f.noise).toBe('very_loud');
      expect(f.noiseNight).toBe('very_loud');
      expect(f.noiseNightDbA).toBe(67);
      expect(f.noiseDenDbA).toBe(75);
    }
    for (const f of byEdge(0)) {
      expect(f.noise).toBe('quiet');
      expect(f.noiseNight).toBeUndefined();
      expect(f.noiseDenDbA).toBeUndefined();
    }
  });
});

/** G1-Fixture: Pegel der Lärmkarte an Nord (laut) und Süd (ruhig) */
function ri(o: { north: { la: number; night: number; den: number }; south: { la: number; night: number; den: number } }) {
  const r = makeRuleInput('SN');
  r.plate.facades = r.plate.facades.map((f) => {
    const v = f.sector === 'N' ? o.north : f.sector === 'S' ? o.south : null;
    if (!v) return f;
    return { ...f, noiseDbA: v.la, noiseNightDbA: v.night, noiseDenDbA: v.den, noise: v.la > 65 ? ('very_loud' as const) : ('quiet' as const), noiseNight: nightClassOfDbA(v.night) };
  });
  return r;
}
const LOUD = { la: 78, night: 67, den: 75 };
const HOF = { la: 58, night: 44, den: 55 };

describe('Bericht UMW-L9–L11', () => {
  it('ohne Pegel der Lärmkarte keine Einträge (Eingaben nur mit Tags bleiben wie vor U1)', () => {
    const r = makeRuleInput('SN');
    for (const id of ['UMW-L9', 'UMW-L10', 'UMW-L11']) expect(run(id, r), id).toEqual([]);
  });

  it('von Hand gesetzte La ohne Lärmkarte (sideNoise wie vor U1, nur levelDbA): kein Befund UMW-L10 – erst mit Lnight/Lden', () => {
    const r = ri({ north: LOUD, south: HOF });
    const manual = { ...r, plate: { ...r.plate, facades: r.plate.facades.map(({ noiseNightDbA: _n, noiseDenDbA: _d, noiseNight: _c, ...f }) => f) } };
    expect(manual.plate.facades.some((f) => typeof f.noiseDbA === 'number' && f.noiseDbA > 65)).toBe(true);
    expect(run('UMW-L10', manual)).toEqual([]);
    expect(run('UMW-L10', r).length).toBeGreaterThan(0);
  });

  it('UMW-L9: Schlafraum nur an der lauten Nordseite → Lüftungshinweis (info), an der ruhigen Südseite bestanden', () => {
    const r = ri({ north: LOUD, south: HOF });
    const north = r.plate.facades.find((f) => f.sector === 'N')!.id;
    const south = r.plate.facades.find((f) => f.sector === 'S')!.id;
    const u0 = r.floor.units[0]!;
    const sl = u0.rooms.filter((x) => SLEEPING.has(x.type));
    expect(sl.length).toBeGreaterThan(1);
    r.floor = { ...r.floor, units: r.floor.units.map((u) => (u !== u0 ? u : { ...u, rooms: u.rooms.map((x) => (x === sl[0] ? { ...x, facadeIds: [north] } : x === sl[1] ? { ...x, facadeIds: [south] } : x)) })) };
    const fs = run('UMW-L9', r);
    const a = fs.find((f) => f.elementIds[0] === sl[0]!.id)!;
    const b = fs.find((f) => f.elementIds[0] === sl[1]!.id)!;
    expect(fails([a]).length).toBe(1);
    expect(a.severity).toBe('info');
    expect(a.message_de).toContain('67 dB(A)');
    expect(fails([b]).length).toBe(0);
  });

  it('UMW-L10: Wohnung an LPB VI ohne Schlafraum an der ruhigen Seite → Befund; mit Schlafraum dort bestanden', () => {
    const r = ri({ north: LOUD, south: HOF });
    const north = r.plate.facades.find((f) => f.sector === 'N')!.id;
    const south = r.plate.facades.find((f) => f.sector === 'S')!.id;
    const u0 = r.floor.units[0]!;
    const asNorth = { ...r, floor: { ...r.floor, units: r.floor.units.map((u) => (u !== u0 ? u : { ...u, rooms: u.rooms.map((x) => (x.facadeIds.length ? { ...x, facadeIds: SLEEPING.has(x.type) ? [north] : [south] } : x)) })) } };
    const bad = run('UMW-L10', asNorth).find((f) => f.elementIds[0] === u0.id)!;
    expect(fails([bad]).length).toBe(1);
    expect(bad.severity).toBe('warning');
    expect(bad.message_de).toContain('fensterunabhängige Lüftung');
    const asSouth = { ...r, floor: { ...r.floor, units: r.floor.units.map((u) => (u !== u0 ? u : { ...u, rooms: u.rooms.map((x) => (x.facadeIds.length ? { ...x, facadeIds: SLEEPING.has(x.type) ? [south] : [north] } : x)) })) } };
    const good = run('UMW-L10', asSouth).find((f) => f.elementIds[0] === u0.id)!;
    expect(fails([good]).length).toBe(0);
  });

  it('UMW-L11: Balkon an Fassade mit Lden > 65 dB(A) → Befund; Loggia nur Hinweis', () => {
    const r = ri({ north: LOUD, south: LOUD });
    const fsAll = run('UMW-L11', r);
    const units = r.floor.units.filter((u) => u.freisitz.length);
    expect(units.length).toBeGreaterThan(0);
    expect(fsAll.length).toBe(units.length);
    for (const f of fsAll) {
      expect(fails([f]).length).toBe(1);
      const u = units.find((x) => x.freisitz[0]?.id === f.elementIds[0])!;
      expect(f.severity).toBe(u.freisitz[0]!.kind === 'balcony' ? 'warning' : 'info');
    }
    const quiet = run('UMW-L11', ri({ north: HOF, south: HOF }));
    expect(fails(quiet)).toEqual([]);
  });
  it('UMW-L12: Wohnung mit Schlafraum nur an der lauten Seite (Lnight ≥ 50, Hof ≥ 10 dB leiser) → Befund; mit Hoffenster bestanden', () => {
    const r = ri({ north: LOUD, south: HOF });
    const north = r.plate.facades.find((f) => f.sector === 'N')!.id;
    const south = r.plate.facades.find((f) => f.sector === 'S')!.id;
    const u0 = r.floor.units[0]!;
    const only = (side: string) => ({ ...r, floor: { ...r.floor, units: r.floor.units.map((u) => (u !== u0 ? u : { ...u, rooms: u.rooms.map((x) => (x.facadeIds.length ? { ...x, facadeIds: [side] } : x)) })) } });
    const bad = run('UMW-L12', only(north)).find((f) => f.elementIds[0] === u0.id)!;
    expect(fails([bad]).length).toBe(1);
    expect(bad.severity).toBe('warning');
    expect(bad.message_de).toContain('nur an der lauten Seite (Lnight 67 dB(A))');
    const good = run('UMW-L12', only(south)).find((f) => f.elementIds[0] === u0.id)!;
    expect(fails([good]).length).toBe(0);
    // ohne ruhigere Seite (beide laut, kaum Unterschied) und ohne Lärmkarte keine Einträge
    expect(run('UMW-L12', ri({ north: LOUD, south: { la: 75, night: 62, den: 72 } }))).toEqual([]);
    expect(run('UMW-L12', makeRuleInput('SN'))).toEqual([]);
  });
});
