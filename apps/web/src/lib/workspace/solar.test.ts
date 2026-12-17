import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const g = globalThis as { self?: unknown; window?: unknown };
  g.self ??= globalThis;
  g.window ??= globalThis;
});
import { initSkeletonRoofs } from '../scene/skeletonRoof';
import type { BuildingObject, Roof } from '../types';
import { insetArea, roofFacesOf, solarOf, suitableFace, yieldFactor, type SolarOptions } from './solar';
import type { SolarDuty } from './solarLaw';

beforeAll(async () => {
  await initSkeletonRoofs();
});

const block = (roof: Roof | undefined, extra: Record<string, unknown> = {}) => ({
  centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }],
  typologyId: 't',
  variantId: 'v',
  numberOfFloors: 4,
  floorsBelowLevelZero: 0,
  firstFloorHeight: 3,
  floorHeight: 3,
  isFlipped: null,
  isMirrored: null,
  zOffset: 0,
  floorFunctionIds: ['apartments', 'apartments', 'apartments', 'apartments'],
  roof,
  ...extra
});

const house = (id: string, roof: Roof | undefined, opts: { rotation?: number; stack?: unknown[]; blockExtra?: Record<string, unknown>; fn?: string[] } = {}): BuildingObject =>
  ({
    id,
    type: 'building',
    properties: { isLocked: false, isVisible: true, ...(opts.stack ? { stack: opts.stack } : {}) },
    transformation: { position: { x: 0, y: 0 }, rotation: opts.rotation ?? 0 },
    footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 30, y: 0 }], width: 12, alignment: 'center' },
    detailing: { type: 'detailed', facadeAlignment: 'center', blocks: [block(roof, { ...(opts.blockExtra ?? {}), ...(opts.fn ? { floorFunctionIds: opts.fn } : {}) })] }
  }) as unknown as BuildingObject;

const duty30: SolarDuty = { suitable: { minField: 6 }, law: 'Test § 1', scopeFor: (r) => (r ? { use: 'residential', kind: 'yes', since: '2023-01-01', share: 0.3, basis: 'gross' } : null) };

describe('Ertragsfaktor', () => {
  it('Süd 30° = 1, Nord steil schwach, flach 0,87', () => {
    expect(yieldFactor(30, 180)).toBe(1);
    expect(yieldFactor(0, 0)).toBe(0.87);
    expect(yieldFactor(30, 90)).toBe(0.84);
    expect(yieldFactor(30, 270)).toBe(0.84);
    expect(yieldFactor(45, 0)).toBe(0.54);
    expect(yieldFactor(22.5, 180)).toBeCloseTo(0.98, 2);
  });
  it('Norddach ab 20° ist nicht geeignet, Ost/West schon', () => {
    expect(suitableFace({ kind: 'pitched', tilt: 35, azimuth: 0, usable: 50 })).toBe(false);
    expect(suitableFace({ kind: 'pitched', tilt: 35, azimuth: 90, usable: 50 })).toBe(true);
    expect(suitableFace({ kind: 'pitched', tilt: 10, azimuth: 0, usable: 50 })).toBe(true);
    expect(suitableFace({ kind: 'terrace', tilt: 0, azimuth: 180, usable: 50 })).toBe(false);
  });
});

describe('Dachflächen aus dem Modell', () => {
  it('Flachdach 30 × 12 m: Randabstand 0,5 m und Kernüberfahrt', () => {
    expect(insetArea([{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 12 }, { x: 0, y: 12 }], 0.5)).toBeCloseTo(319, 5);
    const [f] = roofFacesOf(house('a', undefined));
    expect(f).toMatchObject({ kind: 'flat', tilt: 0 });
    expect(f!.area).toBeCloseTo(360, 3);
    expect(f!.usable).toBeCloseTo(319, 3);
    const core = [{ x: 10, y: -2 }, { x: 13, y: -2 }, { x: 13, y: 4 }, { x: 10, y: 4 }];
    const [g] = roofFacesOf(house('b', undefined, { blockExtra: { teilung: { fields: [], cores: [{ id: 'c', rect: core }] } } }));
    // Kern 3 × 6 = 18, mit Rand 4 × 7 = 28
    expect(g!.usable).toBeCloseTo(319 - 28, 3);
  });

  it('Satteldach längs x: eine Fläche nach Süd, eine nach Nord; um 90° gedreht Ost und West', () => {
    const faces = roofFacesOf(house('c', { type: 'gable', angle: 40, rotated: false }));
    const az = faces.map((f) => f.azimuth).sort((a, b) => a - b);
    expect(faces).toHaveLength(2);
    expect(az).toEqual([0, 180]);
    expect(faces[0]!.tilt).toBe(40);
    // wahre Fläche > Grundfläche: 360 / cos 40° ≈ 470 (plus Überstand)
    expect(faces.reduce((s, f) => s + f.area, 0)).toBeGreaterThan(460);
    const rotated = roofFacesOf(house('d', { type: 'gable', angle: 40, rotated: false }, { rotation: 90 }));
    expect(rotated.map((f) => f.azimuth).sort((a, b) => a - b)).toEqual([90, 270]);
  });

  it('Staffelgeschoss: oben das Staffeldach, unten die Terrasse (bleibt frei)', () => {
    const faces = roofFacesOf(house('e', undefined, { stack: [{ type: 'staffel', floors: 1, depth: 2, sides: ['N', 'S'] }] }));
    const top = faces.find((f) => f.kind === 'flat')!;
    const terrace = faces.find((f) => f.kind === 'terrace')!;
    expect(top.area).toBeCloseTo(240, 0);
    expect(terrace.area).toBeCloseTo(120, 0);
    expect(terrace.usable).toBe(0);
  });
});

describe('Belegung und Solarpflicht', () => {
  const opts: Partial<SolarOptions> = { coverage: 'sensible' };
  it('Flachdach Ost-West: einzelne Module mit Randabstand, Leistung aus Modulzahl × Wp', () => {
    const r = solarOf([house('a', undefined)], opts);
    const a = 1.76 * 1.13;
    expect(r.count).toBeGreaterThan(100);
    expect(r.moduleArea).toBeCloseTo(r.count * a, 3);
    expect(r.kwp).toBeCloseTo((r.count * 450) / 1000, 3);
    // dicht belegt, aber innerhalb der nutzbaren Fläche (319 m²)
    expect(r.moduleArea / 319).toBeGreaterThan(0.7);
    expect(r.moduleArea).toBeLessThan(319);
    // jedes Modul hält den Randabstand: Mitte mindestens 0,5 m + halbe Breite von der Kante (Dach 30 × 12 um 0/0)
    for (const m of r.used[0]!.modules) {
      expect(Math.abs(m.x - 15)).toBeLessThanOrEqual(15 - 0.5 + 1e-6);
      expect(Math.abs(m.y)).toBeLessThanOrEqual(6 - 0.5 + 1e-6);
    }
    // Ost-West: Module schauen nach Osten und Westen
    expect(new Set(r.used[0]!.modules.map((m) => m.azimuth))).toEqual(new Set([90, 270]));
    expect(r.duty).toBeNull();
  });

  it('Süd aufgeständert: Reihenabstand, weniger Module, Blick nach Süden', () => {
    const ew = solarOf([house('a', undefined)], opts);
    const south = solarOf([house('a', undefined)], { ...opts, racking: 'south' });
    expect(south.count).toBeLessThan(ew.count);
    expect(south.count).toBeGreaterThan(0);
    expect(new Set(south.used[0]!.modules.map((m) => m.azimuth))).toEqual(new Set([180]));
    expect(south.faces[0]!.rackAzimuth).toBe(180);
  });

  it('größere Module und höhere Nennleistung ändern die Leistung', () => {
    const std = solarOf([house('a', undefined)], opts);
    const big = solarOf([house('a', undefined)], { ...opts, module: { id: 'x', label: 'x', wp: 610, long: 2.38, short: 1.13 } });
    expect(big.count).toBeLessThan(std.count);
    expect(big.kwp).toBeCloseTo((big.count * 610) / 1000, 3);
  });

  it('Randabstand: größerer Abstand, weniger Module', () => {
    const a = solarOf([house('a', undefined)], { ...opts, margin: 0.5 });
    const b = solarOf([house('a', undefined)], { ...opts, margin: 1.5 });
    expect(b.count).toBeLessThan(a.count);
  });

  it('Satteldach Nord/Süd: „Sinnvoll“ nur Süd, „Max“ beide; Pflicht 30 % der Bruttodachfläche', () => {
    const b = house('c', { type: 'gable', angle: 40, rotated: false });
    const sensible = solarOf([b], { coverage: 'sensible' }, duty30);
    expect(sensible.used.map((u) => u.face.azimuth)).toEqual([180]);
    const max = solarOf([b], { coverage: 'max' }, duty30);
    expect(max.used).toHaveLength(2);
    expect(sensible.duty!.required).toBeCloseTo(sensible.grossRoof * 0.3, 3);
    expect(sensible.duty!.ok).toBe(true);
    const pflicht = solarOf([b], { coverage: 'duty' }, duty30);
    // ganze Module: höchstens ein Modul über der verlangten Fläche
    expect(pflicht.duty!.achieved).toBeGreaterThanOrEqual(pflicht.duty!.required - 1e-6);
    expect(pflicht.duty!.achieved).toBeLessThan(pflicht.duty!.required + 1.76 * 1.13);
    expect(pflicht.moduleArea).toBeLessThan(sensible.moduleArea);
  });

  it('ausgeschaltete Fläche zählt nicht; Pflicht dann verfehlt', () => {
    const b = house('c', { type: 'gable', angle: 40, rotated: false });
    const south = roofFacesOf(b).find((f) => f.azimuth === 180)!;
    const r = solarOf([b], { coverage: 'sensible', excluded: new Set([south.id]) }, duty30);
    expect(r.kwp).toBe(0);
    expect(r.duty!.ok).toBe(false);
  });

  it('Pflicht nur für Wohngebäude: reines Gewerbe bleibt frei', () => {
    const r = solarOf([house('g', undefined, { fn: ['commercial', 'commercial', 'commercial', 'commercial'] })], opts, duty30);
    expect(r.duty).toBeNull();
  });
});

describe('Landesregeln in der Rechnung', () => {
  it('BW: Fläche über 60° und Felder unter 20 m² zählen nicht als geeignet', () => {
    const bw = { minField: 20, maxTilt: 60 };
    expect(suitableFace({ kind: 'pitched', tilt: 65, azimuth: 180, usable: 50 }, bw)).toBe(false);
    expect(suitableFace({ kind: 'flat', tilt: 0, azimuth: 180, usable: 15 }, bw)).toBe(false);
    expect(suitableFace({ kind: 'pitched', tilt: 40, azimuth: 120, usable: 25 }, bw)).toBe(true);
  });
  it('RP: steile Flächen ab 10 m², Nordseite schon ab 10° ungeeignet', () => {
    const rp = { minField: 20, minFieldSteep: 10 };
    expect(suitableFace({ kind: 'pitched', tilt: 30, azimuth: 180, usable: 12 }, rp)).toBe(true);
    expect(suitableFace({ kind: 'pitched', tilt: 15, azimuth: 10, usable: 50 }, rp)).toBe(false);
  });
  it('SH ohne Quote: ein Modulfeld auf geeigneter Fläche genügt', () => {
    const sh: SolarDuty = { suitable: { minField: 6 }, law: '§ 26 EWKG', scopeFor: () => ({ use: 'residential', kind: 'yes', since: '2026-03-29', share: null, basis: 'suitable' }) };
    const r = solarOf([house('a', undefined)], { coverage: 'duty' }, sh);
    expect(r.duty).toMatchObject({ quota: false, ok: true });
    expect(r.moduleArea).toBeGreaterThanOrEqual(6);
    expect(r.moduleArea).toBeLessThan(6 + 2 * 1.76 * 1.13);
  });
});
