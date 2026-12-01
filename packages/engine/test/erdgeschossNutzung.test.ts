/**
 * Erdgeschossnutzung der erzeugten Gebäude (Nutzer 01.12.2026: „Nicht alle Gebäude sollen Gewerbe im EG haben“):
 * groundFloorUse 'street' (Vorgabe) gibt Gewerbe nur Abschnitten an einer Straßenkante, 'apartments'/'commercial' überall gleich.
 */
import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/index.js';
import { groundFloorFunctionFor } from '../src/generate.js';
import { groundFloorHeightFor, groundFloorHeightOnUseChange } from '../src/groundFloorHeight.js';
import type { Building, GroundFloorUse } from '../src/types.js';
import { makeZone } from './helpers.js';

const Z = [{ x: -60, y: -45 }, { x: 60, y: -45 }, { x: 60, y: 45 }, { x: -60, y: 45 }];
const egOf = (bs: Building[]) =>
  bs.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.map((bl) => bl.floorFunctionIds[0] ?? 'commercial') : []));

function gen(use: GroundFloorUse | undefined, seed: number, extra: Record<string, unknown> = {}) {
  const zone = makeZone(Z);
  // nur die Südkante liegt an der Straße
  Object.assign(zone.properties, { streetHalfWidths: [8, 0, 0, 0] });
  const inputs = { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 6, maxHeight: 100, ...(use ? { groundFloorUse: use } : {}), ...extra };
  const r = generateOnParcel({ generativeZone: zone, inputs, plotraObjects: [], seed });
  return r.plotraObjects.filter((o): o is Building => o.type === 'building');
}

describe('Erdgeschossnutzung', () => {
  it('Abschnitt an der Straße bekommt Gewerbe, im Hof Wohnen; ohne Straßenkanten Gewerbe', () => {
    const streets = [{ a: { x: -60, y: -45 }, b: { x: 60, y: -45 }, half: 8 }];
    expect(groundFloorFunctionFor('street', [{ x: -20, y: -38 }, { x: 20, y: -38 }], 12, streets)).toBe('commercial');
    expect(groundFloorFunctionFor('street', [{ x: -20, y: 10 }, { x: 20, y: 10 }], 12, streets)).toBe('apartments');
    expect(groundFloorFunctionFor(undefined, [{ x: -20, y: 10 }, { x: 20, y: 10 }], 12, streets)).toBe('apartments');
    expect(groundFloorFunctionFor('street', [{ x: -20, y: 10 }, { x: 20, y: 10 }], 12, [])).toBe('commercial');
    expect(groundFloorFunctionFor('commercial', [{ x: -20, y: 10 }, { x: 20, y: 10 }], 12, streets)).toBe('commercial');
    expect(groundFloorFunctionFor('apartments', [{ x: -20, y: -38 }, { x: 20, y: -38 }], 12, streets)).toBe('apartments');
  });

  it('Zone mit einer Straßenkante: Wohnen überall, Gewerbe überall, Vorgabe gemischt', () => {
    const all: string[] = [];
    for (let seed = 1; seed <= 4; seed++) {
      const wohnen = egOf(gen('apartments', seed));
      const gewerbe = egOf(gen('commercial', seed));
      expect(wohnen.length).toBeGreaterThan(0);
      expect(wohnen.every((f) => f === 'apartments')).toBe(true);
      expect(gewerbe.every((f) => f === 'commercial')).toBe(true);
      all.push(...egOf(gen(undefined, seed)));
    }
    expect(all).toContain('apartments');
    expect(all).toContain('commercial');
  });

  it('Wohnen im EG: EG so hoch wie die Obergeschosse, Gewerbe und Vorgabe behalten die EG-Höhe', () => {
    /** EG-Höhen aller Abschnitte (detailliert) bzw. ersten Geschosse (einfach) */
    const egH = (bs: Building[]) =>
      bs.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.map((bl) => bl.firstFloorHeight) : b.detailing.type === 'basic' ? [b.detailing.floors[0]?.height ?? NaN] : []));
    for (let seed = 1; seed <= 2; seed++) {
      const wohnen = egH(gen('apartments', seed, { firstFloorHeight: 4, floorHeight: 3 }));
      expect(wohnen.length).toBeGreaterThan(0);
      expect(wohnen.every((h) => h === 3)).toBe(true);
      const wohnen32 = egH(gen('apartments', seed, { firstFloorHeight: 4.5, floorHeight: 3.2 }));
      expect(wohnen32.every((h) => h === 3.2)).toBe(true);
      expect(egH(gen('commercial', seed, { firstFloorHeight: 4, floorHeight: 3 })).every((h) => h === 4)).toBe(true);
      expect(egH(gen(undefined, seed, { firstFloorHeight: 4, floorHeight: 3 })).every((h) => h === 4)).toBe(true);
    }
  });

  it('EG-Höhe je Nutzung und beim Umschalten: nur voreingestellte Höhen gehen mit', () => {
    expect(groundFloorHeightFor('apartments', 4, 3)).toBe(3);
    expect(groundFloorHeightFor('commercial', 4, 3)).toBe(4);
    expect(groundFloorHeightFor('street', 4, 3)).toBe(4);
    expect(groundFloorHeightFor(undefined, 4, 3)).toBe(4);
    // Gewerbe → Wohnen: voreingestellte 4 m / 4,5 m sinken auf die Regelgeschosshöhe
    expect(groundFloorHeightOnUseChange({ current: 4, floorHeight: 3, to: 'apartments', commercialHeight: 4 })).toBe(3);
    expect(groundFloorHeightOnUseChange({ current: 4.5, floorHeight: 3, to: 'apartments', commercialHeight: 4 })).toBe(3);
    // bewusst gesetzte Höhe (5 m, 3,6 m) bleibt
    expect(groundFloorHeightOnUseChange({ current: 5, floorHeight: 3, to: 'apartments', commercialHeight: 4 })).toBe(5);
    expect(groundFloorHeightOnUseChange({ current: 3.6, floorHeight: 3, to: 'apartments', commercialHeight: 4 })).toBe(3.6);
    // Regelgeschoss höher als die Gewerbevorgabe: nichts senkt sich unter die Vorgabe hinaus
    expect(groundFloorHeightOnUseChange({ current: 4, floorHeight: 4.2, to: 'apartments', commercialHeight: 4 })).toBe(4);
    // Wohnen → Gewerbe: EG gleich Regelgeschoss hebt sich auf die Gewerbehöhe, eine eigene Höhe bleibt
    expect(groundFloorHeightOnUseChange({ current: 3, floorHeight: 3, to: 'commercial', commercialHeight: 4 })).toBe(4);
    expect(groundFloorHeightOnUseChange({ current: 3.4, floorHeight: 3, to: 'commercial', commercialHeight: 4 })).toBe(3.4);
  });
});
