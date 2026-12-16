/**
 * Nutzungskatalog und Kennzahlen je Nutzung (Dok. 121 §14, N0): Katalog, Leitgrößen, Mix nur Wohnen, Hauptnutzung im Generator.
 */
import { describe, expect, it } from 'vitest';
import { generateOnParcel, computeStatistics, useBreakdown, USES, USE_ORDER, useOf, hasDwellings, leadMetrics, nonResidentialParking, applyRoofVolume, roofOf, floorUsesOf } from '../src/index.js';
import { offsetEdges, stackParts } from '../src/stack.js';
import { polygonArea } from '../src/geometry.js';
import { mainUseFloors } from '../src/generate.js';
import type { Building } from '../src/types.js';
import { makeZone } from './helpers.js';

const Z = [{ x: -60, y: -45 }, { x: 60, y: -45 }, { x: 60, y: 45 }, { x: -60, y: 45 }];
const gen = (extra: Record<string, unknown> = {}) =>
  generateOnParcel({ generativeZone: makeZone(Z), inputs: { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 6, maxHeight: 100, ...extra }, plotraObjects: [], seed: 3 })
    .plotraObjects;

const basic = (fns: string[]): Building =>
  ({
    id: 'b1',
    type: 'building',
    footprint: { type: 'polygon', polygon: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 15 }, { x: 0, y: 15 }] },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    detailing: { type: 'basic', floors: fns.map((f, i) => ({ height: i === 0 ? 4.5 : 3, functionId: f })), niaToGfaRatio: 0.8 },
    properties: { isLocked: false, isVisible: true },
  }) as unknown as Building;

describe('Nutzungskatalog', () => {
  it('jede Nutzung der Liste hat Profil, Farbe und Höhen', () => {
    expect(USE_ORDER.length).toBe(13);
    for (const id of USE_ORDER) {
      const u = USES[id];
      expect(u.id).toBe(id);
      expect(u.colorToken).toMatch(/^use[A-Z]/);
      expect(u.floorHeight.regular).toBeGreaterThan(2.5);
      expect(u.niaToGfa).toBeGreaterThan(0.5);
    }
  });
  it('eigene Nutzungen haben kein Profil und bekommen weiter Wohnungen', () => {
    expect(useOf('other')).toBeNull();
    expect(useOf('meine-nutzung')).toBeNull();
    expect(hasDwellings('meine-nutzung')).toBe(true);
    expect(hasDwellings('apartments')).toBe(true);
    expect(hasDwellings('commercial')).toBe(false);
    expect(hasDwellings('office')).toBe(false);
  });
  it('Leitgrößen', () => {
    expect(leadMetrics('office', 1200, 1600)).toEqual({ workplaces: 100 });
    expect(leadMetrics('hotel', 1000, 1300)).toEqual({ rooms: 35, beds: 56 });
    const dc = leadMetrics('datacenter', 10000, 11000);
    expect(dc.racks).toBe(1481);
    expect(dc.itPower).toBeCloseTo(22.2, 1);
    expect(leadMetrics('office', 1200, 1600, 1, { m2PerWorkplace: 10 })).toEqual({ workplaces: 120 });
  });
});

describe('Kennzahlen je Nutzung', () => {
  it('BGF wird auf die Geschossnutzungen verteilt, Summe = BGF', () => {
    const b = basic(['retail', 'office', 'office', 'apartments', 'apartments', 'hotel']);
    const rows = useBreakdown([b]);
    const total = computeStatistics([b]).find((s) => s.name === 'GFA')!.value;
    expect(rows.reduce((s, r) => s + r.gfa, 0)).toBeCloseTo(total, 3);
    const office = rows.find((r) => r.use === 'office')!;
    expect(office.floors).toBe(2);
    expect(office.gfa).toBeCloseTo(1200, 3);
    expect(office.leads.workplaces).toBe(Math.floor((1200 * 0.8) / 12));
    expect(office.parking).toBeCloseTo((1200 * 0.8) / 35, 3);
    expect(rows.find((r) => r.use === 'hotel')!.leads.rooms).toBeGreaterThan(0);
  });
  it('Bestand ohne neue Nutzungen: dieselben Kennzahlen', () => {
    const b = basic(['commercial', 'apartments', 'apartments']);
    const rows = useBreakdown([b]);
    expect(rows.map((r) => r.use).sort()).toEqual(['apartments', 'commercial']);
  });
});

describe('Hauptnutzung im Generator', () => {
  it('mainUseFloors', () => {
    expect(mainUseFloors('commercial', undefined)).toEqual(['commercial']);
    expect(mainUseFloors('apartments', 'apartments')).toEqual(['apartments']);
    expect(mainUseFloors('apartments', 'office')).toEqual(['office', 'office']);
    expect(mainUseFloors('commercial', 'hotel')).toEqual(['hotel', 'hotel']); // Hotel-EG = Lobby (N1)
    expect(mainUseFloors('commercial', 'student')).toEqual(['commercial', 'student']);
    expect(mainUseFloors('commercial', 'datacenter')).toEqual(['datacenter', 'datacenter']);
    expect(mainUseFloors('commercial', 'parking')).toEqual(['parking', 'parking']);
  });
  it('Büro-Szenario: keine Wohnungen, Obergeschosse Büro', () => {
    const objs = gen({ use: 'office', groundFloorUse: 'apartments' });
    const bs = objs.filter((o): o is Building => o.type === 'building');
    expect(bs.length).toBeGreaterThan(0);
    const fns = bs.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.flatMap((bl) => bl.floorFunctionIds) : b.detailing.type === 'basic' ? b.detailing.floors.map((f) => f.functionId) : []));
    expect(fns.every((f) => f === 'office')).toBe(true);
    const units = computeStatistics(objs).find((s) => s.name === 'NUMBER_OF_APTS')!.value;
    expect(units).toBe(0);
    expect(useBreakdown(objs).find((r) => r.use === 'office')!.leads.workplaces).toBeGreaterThan(50);
  });

  it('Stellplätze: Büro bringt seinen Richtwert in den Bedarf (usesSpots), Wohnen nicht', () => {
    const office = gen({ use: 'office', groundFloorUse: 'apartments', targetParkingRatio: 0.5, plannedParking: true, parkingSolution: ['groundParking'] } as never);
    const bs = office.filter((o): o is Building => o.type === 'building');
    const est = nonResidentialParking(bs as never).spots;
    expect(est).toBeGreaterThan(0);
    const p = office.find((o) => o.type === 'parking' && (o.properties as { requiredSpots?: number }).requiredSpots !== undefined);
    expect((p?.properties as { usesSpots?: number } | undefined)?.usesSpots).toBe(est);
    expect(nonResidentialParking([] as never).spots).toBe(0);
    const homes = gen({});
    expect(nonResidentialParking(homes.filter((o) => o.type === 'building') as never).spots).toBe(0);
  });
});

describe('Volumen auf dem Dach (Dok. 121 §14.4)', () => {
  it('einfaches Gebäude: zwei Hotelgeschosse mit 2 m Rücksprung, Fläche und Nutzung stimmen', () => {
    const b = structuredClone(basic(['commercial', 'office', 'office']));
    const roof = roofOf(b, null)!;
    expect(roof.z).toBeCloseTo(10.5, 5);
    const r = applyRoofVolume(b, null, offsetEdges(roof.polygon, () => 2)!, 2, 'hotel');
    expect(r).toEqual({ ok: true, floorFrom: 3, floorTo: 4 });
    const d = b.detailing as { floors: { functionId: string; height: number }[] };
    expect(d.floors.map((f) => f.functionId)).toEqual(['commercial', 'office', 'office', 'hotel', 'hotel']);
    expect(d.floors[3]!.height).toBe(3.1);
    const st = stackParts(b)!;
    const top = st.parts.find((p) => p.floorFrom === 3)!;
    expect(polygonArea(top.polygon)).toBeCloseTo(36 * 11, 3);
    // Kennzahlen: Hotel bekommt den kleineren Anteil
    const fl = floorUsesOf(b as never);
    expect(fl.find((f) => f.floor === 3)!.weight).toBeCloseTo((36 * 11) / (40 * 15), 3);
  });

  it('ausserhalb des Dachs: abgelehnt, Gebäude unverändert', () => {
    const b = structuredClone(basic(['apartments', 'apartments']));
    const r = applyRoofVolume(b, null, [{ x: 100, y: 100 }, { x: 110, y: 100 }, { x: 110, y: 110 }], 1, 'office');
    expect(r).toEqual({ ok: false, reason: 'outside' });
    expect((b.detailing as { floors: unknown[] }).floors.length).toBe(2);
  });

  it('detailliert: Umriss gilt nur im eigenen Abschnitt, Staffel bleibt wo sie war', () => {
    const objs = gen({});
    const b = structuredClone(objs.find((o): o is Building => o.type === 'building' && o.detailing.type === 'detailed' && o.detailing.blocks.length >= 2)!);
    expect(b).toBeTruthy();
    (b.properties as unknown as Record<string, unknown>).stack = [{ type: 'staffel', floors: 1, depth: 2 }];
    const d = b.detailing as { blocks: { numberOfFloors: number; floorFunctionIds: string[] }[] };
    const n0 = d.blocks[0]!.numberOfFloors;
    const n1 = d.blocks[1]!.numberOfFloors;
    const roof = roofOf(b, 0)!;
    const r = applyRoofVolume(b, 0, offsetEdges(roof.polygon, () => 1.5)!, 2, 'office');
    expect(r.ok).toBe(true);
    expect(d.blocks[0]!.numberOfFloors).toBe(n0 + 2);
    expect(d.blocks[0]!.floorFunctionIds.slice(-2)).toEqual(['office', 'office']);
    expect(d.blocks[1]!.numberOfFloors).toBe(n1);
    const st = stackParts(b)!;
    // Abschnitt 1 hat keinen Teil mit dem Dach-Umriss von Abschnitt 0
    const roofArea = polygonArea(st.parts.find((p) => p.blockIndex === 0 && p.floorFrom === n0)!.polygon);
    expect(st.parts.filter((p) => p.blockIndex === 1).every((p) => Math.abs(polygonArea(p.polygon) - roofArea) > 1)).toBe(true);
    // Staffel um zwei erhöht: das alte oberste Geschoss bleibt zurückgesetzt
    expect((b.properties as unknown as { stack: { type: string; floors?: number }[] }).stack[0]).toMatchObject({ type: 'staffel', floors: 3 });
  });
});
