/**
 * Erdgeschossnutzung der erzeugten Gebäude (Nutzer 01.12.2026: „Nicht alle Gebäude sollen Gewerbe im EG haben“):
 * groundFloorUse 'street' (Vorgabe) gibt Gewerbe nur Abschnitten an einer Straßenkante, 'apartments'/'commercial' überall gleich.
 */
import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/index.js';
import { groundFloorFunctionFor } from '../src/generate.js';
import type { Building, GroundFloorUse } from '../src/types.js';
import { makeZone } from './helpers.js';

const Z = [{ x: -60, y: -45 }, { x: 60, y: -45 }, { x: 60, y: 45 }, { x: -60, y: 45 }];
const egOf = (bs: Building[]) =>
  bs.flatMap((b) => (b.detailing.type === 'detailed' ? b.detailing.blocks.map((bl) => bl.floorFunctionIds[0] ?? 'commercial') : []));

function gen(use: GroundFloorUse | undefined, seed: number) {
  const zone = makeZone(Z);
  // nur die Südkante liegt an der Straße
  Object.assign(zone.properties, { streetHalfWidths: [8, 0, 0, 0] });
  const inputs = { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 6, maxHeight: 100, ...(use ? { groundFloorUse: use } : {}) };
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
});
