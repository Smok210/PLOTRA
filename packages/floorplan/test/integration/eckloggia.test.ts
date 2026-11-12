/**
 * RFC 017 – Eckloggia: Muster mit Loggia-Blatt (Z2-5Zi-ENDE-c-LO, Z3-4Zi-ENDE-a-LO) auf der Golden-Platte G1. Die Loggia
 * liegt im Umriss am Giebel-Süd-Eck (zwei offene Seiten), Tiefe ≥ 1,40 m, Fläche ≥ 5 m²; die Fenstertür sitzt in der
 * Loggia-Wand (Außenwand 'wall:outer:loggia…'), die offenen Seiten haben Brüstungen ('wall:parapet:loggia…'); kein
 * Balkon zusätzlich; der Tagraum umschließt die Loggia als L mit einem Hauptrechteck ≥ 20 m²; WoFlV zählt die Loggia
 * mit dem Profilfaktor (25 %); EV-FREISITZ und C-H9 bestanden; alle Golden-Invarianten gelten.
 */
import { describe, expect, it } from 'vitest';
import type { Freisitz, GenInput, UnitTypeKey, Variant, WorkerInitData } from '@/model';
import { areaMm2 } from '@/geom';
import { makeProfileView, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { ALL_INVARIANTS, goldenCase } from '../golden/fixtures';
import { checkVariant } from '../golden/invariants';
import { NOT_READY_REASON, PIPELINE_READY } from './ready';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const only5Zi = (input: GenInput): GenInput => ({ ...input, mix: [{ unitType: '5Zi' as UnitTypeKey, share: 1 }] });

function checkLoggiaUnit(v: Variant, u: Variant['floor']['units'][number], dayType: 'WOHNEN' | 'WOHNKUECHE'): void {
  expect(u.freisitz.length, `${u.id} genau ein Freisitz`).toBe(1);
  const fs = u.freisitz[0] as Freisitz;
  expect(fs.kind).toBe('loggia');
  expect(fs.openSides.length, `${u.id} Eckloggia: zwei offene Seiten`).toBe(2);
  expect(fs.depth, `${u.id} Loggia-Tiefe`).toBeGreaterThanOrEqual(1400);
  expect(areaMm2(fs.rect) / 1e6, `${u.id} Loggia-Fläche`).toBeGreaterThanOrEqual(5);
  expect(areaMm2(fs.rect) / 1e6, `${u.id} Loggia-Fläche (Deckel)`).toBeLessThanOrEqual(12);
  // the loggia lies inside the outline: its rect is within the floor outline bbox
  const xs = v.floor.outline.outer.map((p) => p.x);
  const ys = v.floor.outline.outer.map((p) => p.y);
  expect(fs.rect.x0).toBeGreaterThanOrEqual(Math.min(...xs));
  expect(fs.rect.x1).toBeLessThanOrEqual(Math.max(...xs));
  expect(fs.rect.y0).toBeGreaterThanOrEqual(Math.min(...ys));
  expect(fs.rect.y1).toBeLessThanOrEqual(Math.max(...ys));
  // French door on the loggia wall, Freisitz door on the same wall
  const french = u.windows.filter((w) => w.isFrenchDoor);
  expect(french.length, `${u.id} Fenstertür`).toBe(1);
  expect(french[0]!.wallId.startsWith('wall:outer:loggia'), `${u.id} Fenstertür in der Loggia-Wand (${french[0]!.wallId})`).toBe(true);
  const door = u.doors.find((d) => d.kind === 'freisitz');
  expect(door?.wallId, `${u.id} Freisitz-Tür`).toBe(french[0]!.wallId);
  expect(door?.between.includes(fs.id)).toBe(true);
  // walls: loggia walls are outer walls of the floor, the open sides parapets (kind 'parapet')
  const loggiaWalls = v.floor.walls.filter((w) => w.id.startsWith('wall:outer:loggia') && w.sides.includes(fs.id));
  expect(loggiaWalls.length, `${u.id} Loggia-Wände`).toBeGreaterThanOrEqual(2);
  for (const w of loggiaWalls) expect(w.kind).toBe('outer');
  const parapets = v.floor.walls.filter((w) => w.kind === 'parapet' && w.sides.includes(fs.id));
  expect(parapets.length, `${u.id} Brüstungen`).toBe(2);
  // the day room wraps the loggia: L-shape with a main rectangle ≥ 20 m²
  const day = u.rooms.find((r) => r.id === fs.attachedRoomId);
  expect(day?.type).toBe(dayType);
  const main = Math.max(...(day?.axisRects ?? []).map((r) => areaMm2(r))) / 1e6;
  expect(main, `${u.id} Hauptrechteck ${dayType}`).toBeGreaterThanOrEqual(20);
  // WoFlV: rooms + 25 % of the loggia
  const roomsWoflv = u.rooms.filter((r) => r.type !== 'SCHACHT').reduce((a, r) => a + r.areaWoFlV, 0);
  expect(u.metrics.woflv).toBeCloseTo(roomsWoflv + fs.areaWoFlV, 2);
  expect(fs.areaWoFlV).toBeCloseTo(areaMm2(fs.rect) / 1e6 * 0.25, 1);
  expect(u.metrics.freisitzKind).toBe('eckloggia');
}

describe.skipIf(!PIPELINE_READY)('RFC 017 Eckloggia (G1)', () => {
  it.skip('BEKANNTE LÜCKE (harte Höchstfläche 05.11.2026; Dok. 41): G1 SN, nur 5 Zi: beide Endwohnungen Z2-5Zi-ENDE-c-LO mit Eckloggia am Giebel, Wohnen als L um die Loggia', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const r = generateSync(only5Zi(goldenCase('G1-Z2-25x13', 'SN').input), INIT);
    const v = r.variants.find((x) => x.floor.units.filter((u) => u.patternId === 'Z2-5Zi-ENDE-c-LO').length === 2);
    expect(v, 'Variante mit zwei Loggia-Endwohnungen').toBeDefined();
    if (!v) return;
    expect(v.report.hard.filter((f) => f.basis === 'statute').map((f) => f.ruleId)).toEqual([]);
    expect(checkVariant(v, ALL_INVARIANTS, makeProfileView('SN'), INIT.rules)).toEqual([]);
    for (const u of v.floor.units) checkLoggiaUnit(v, u, 'WOHNEN');
    const ev = [...v.report.hard, ...v.report.warnings, ...v.report.info].filter((f) => f.ruleId === 'EV-FREISITZ' || f.ruleId === 'C-H9');
    expect(ev.map((f) => f.message_de)).toEqual([]);
    expect(v.report.passed.some((f) => f.ruleId === 'EV-FREISITZ')).toBe(true);
    // the plan carries no balcony outside the outline
    for (const u of v.floor.units) expect(u.freisitz.every((f) => f.kind === 'loggia')).toBe(true);
  }, 120_000);

  it('G1 BY (Erkundung): Dreispänner 4 + 2 + 4 mit Z3-4Zi-ENDE-a-LO, Eckloggia in der Wohnküche', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const r = generateSync({ ...goldenCase('G1-Z2-25x13', 'BY').input, nVariants: 30, exploration: true }, INIT);
    const v = r.variants.find((x) => x.floor.units.filter((u) => u.patternId === 'Z3-4Zi-ENDE-a-LO').length === 2);
    expect(v, 'Variante mit zwei Loggia-Endwohnungen (Z3-4Zi-ENDE-a-LO)').toBeDefined();
    if (!v) return;
    expect(v.report.hard.filter((f) => f.basis === 'statute').map((f) => f.ruleId)).toEqual([]);
    expect(checkVariant(v, ALL_INVARIANTS, makeProfileView('BY'), INIT.rules)).toEqual([]);
    for (const u of v.floor.units.filter((x) => x.patternId === 'Z3-4Zi-ENDE-a-LO')) {
      checkLoggiaUnit(v, u, 'WOHNKUECHE');
      // Zielwert 4 Zi ≤ 105 m² (+ 2 m² Toleranz); the loggia is not part of the net area
      expect(u.rooms.reduce((a, x) => a + x.areaNet, 0), `${u.id} Fläche`).toBeLessThanOrEqual(107);
    }
  }, 180_000);

  it('Option „Freisitz: Loggia“ (G1 BY): Rang 1 hat beide Endwohnungen mit Eckloggia (Balkone zählen als Abweichung ZIEL-FREISITZ)', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const r = generateSync({ ...goldenCase('G1-Z2-25x13', 'BY').input, options: { freisitz: 'loggia' } }, INIT);
    const v = r.variants[0]!;
    const loggias = v.floor.units.filter((u) => u.freisitz.some((f) => f.kind === 'loggia'));
    expect(loggias.length, v.floor.units.map((u) => `${u.unitType} ${u.patternId}`).join(', ')).toBeGreaterThanOrEqual(2);
    for (const u of v.floor.units.filter((x) => !x.freisitz.some((f) => f.kind === 'loggia'))) {
      expect(v.sonderloesung?.deviations.some((d) => d.ruleId === 'ZIEL-FREISITZ' && d.unitId === u.id), `${u.id} Balkon als Abweichung`).toBe(true);
    }
  }, 240_000);

  it('Option „Freisitz: Balkon“ (G1 SN, nur 5 Zi): kein Loggia-Muster, nur Balkone', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const r = generateSync({ ...only5Zi(goldenCase('G1-Z2-25x13', 'SN').input), options: { freisitz: 'balkon' } }, INIT);
    expect(r.variants.length).toBeGreaterThan(0);
    for (const v of r.variants) for (const u of v.floor.units) {
      expect(u.patternId.endsWith('-LO'), `${v.id} ${u.patternId}`).toBe(false);
      for (const f of u.freisitz) expect(f.kind).toBe('balcony');
    }
  }, 120_000);
});

/**
 * RFC 017 § 11 Loggiaband (ES-TD07) im Geschoss: auf einem tiefen Zweispänner-Riegel (22 × 15 m, Wohnungen 15 m tief,
 * nur 3 Zi – Flächen über dem Zielwert) trägt eine Wohnung aus der Zonen-Suche die Loggia als Band vor dem Wohnraum an
 * der Tagfassade – Loggia im Umriss mit Brüstung an den offenen Seiten, Fenstertür in der Loggia-Wand, alle
 * Golden-Invarianten gelten. (G9 bleibt außen vor: wird als Sechsspänner gesondert bearbeitet, Nutzer 05.11.2026.)
 */
describe.skipIf(!PIPELINE_READY)('RFC 017 Loggiaband (tiefer Riegel, Zonen-Suche)', () => {
  it('Riegel 22 × 15 m BY, nur 3 Zi: eine Wohnung der Zonen-Suche mit Loggiaband (Tiefe ≥ 1,4 m, 5–12 m², Fenstertür, Brüstungen)', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const base = goldenCase('G1-Z2-25x13', 'BY').input;
    const input: GenInput = {
      ...base,
      outline: { ...base.outline, outer: [{ x: 0, y: 0 }, { x: 22000, y: 0 }, { x: 22000, y: 15000 }, { x: 0, y: 15000 }] },
      mix: [{ unitType: '3Zi' as UnitTypeKey, share: 1 }],
    };
    const r = generateSync(input, INIT);
    const hit = r.variants.flatMap((v) => v.floor.units.map((u) => ({ v, u }))).find(({ u }) => u.synthesizer === 'search' && u.freisitz.some((f) => f.kind === 'loggia'));
    expect(hit, 'Wohnung der Zonen-Suche mit Loggia').toBeDefined();
    if (!hit) return;
    const { v, u } = hit;
    expect(checkVariant(v, ALL_INVARIANTS, makeProfileView('BY'), INIT.rules)).toEqual([]);
    expect(u.freisitz.length).toBe(1);
    const fs = u.freisitz[0] as Freisitz;
    expect(fs.openSides.length).toBeGreaterThanOrEqual(1);
    expect(fs.depth).toBeGreaterThanOrEqual(1400);
    expect(areaMm2(fs.rect) / 1e6).toBeGreaterThanOrEqual(5);
    expect(areaMm2(fs.rect) / 1e6).toBeLessThanOrEqual(12);
    const french = u.windows.filter((w) => w.isFrenchDoor);
    expect(french.length, 'Fenstertür').toBe(1);
    expect(french[0]!.wallId.startsWith('wall:outer:loggia')).toBe(true);
    const parapets = v.floor.walls.filter((w) => w.kind === 'parapet' && w.sides.includes(fs.id));
    expect(parapets.length).toBe(fs.openSides.length);
    const day = u.rooms.find((x) => x.id === fs.attachedRoomId);
    expect(day?.type === 'WOHNEN' || day?.type === 'WOHNKUECHE').toBe(true);
    expect(u.metrics.freisitzKind === 'loggia' || u.metrics.freisitzKind === 'eckloggia').toBe(true);
  }, 300_000);
});

if (!PIPELINE_READY) describe.skip(`RFC 017 Eckloggia: ${NOT_READY_REASON}`, () => {});
