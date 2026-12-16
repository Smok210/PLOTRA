/**
 * Hochhaus über 60 m (MHHR 4.2.1, Dok. 121 §16 offener Punkt): bis 60 m genügt ein Sicherheitstreppenraum, darüber braucht jedes
 * Geschoss zwei. Punkthaus über 60 m bekommt einen zweiten Kern (kein Befund 'hh60'); unter 60 m und mit zwei Kernen → kein Befund.
 */
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { hochhaus60Gap, lodgingFindings, officeFindings } from '../src/uses.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';

type V = { x: number; y: number };
const R = (w: number, h: number): V[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
const regen = (poly: V[], use: string, floors: number) => {
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: floors }, (_, i) => ({ height: i === 0 ? 4.5 : 3.1, functionId: use })), niaToGfaRatio: 0.78 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  return ((regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: any[] }).plotraObjects).filter((o) => o.type === 'building');
};
const stairs = (b: any, f: number) => b.detailing.meshDatas.filter((m: any) => m.properties.type === 'staircase' && (m.properties.floorIndex === f || m.properties.floorIndex === -1)).length;

describe('Hochhaus über 60 m: zwei Sicherheitstreppenräume', () => {
  it('Punkthaus Hotel 22 Geschosse (oberster Fußboden 69,6 m)', () => {
    const [b] = regen(R(32, 22), 'hotel', 22);
    expect(b.detailing.type).toBe('detailed');
    // der Generator legt über 60 m einen zweiten Hochhauskern an (floorplan.ts) – kein Befund
    expect(stairs(b, 5)).toBeGreaterThanOrEqual(2);
    expect(hochhaus60Gap(b)).toBeNull();
    expect(lodgingFindings([b]).filter((f) => f.kind === 'hh60' || f.kind === 'route' || f.kind === 'stairs')).toEqual([]);
    for (const L of lodgingBlockLayouts(b.detailing.meshDatas, 5).values()) expect(L.findings).toEqual([]);
  });
  it('Punkthaus Hotel 15 Geschosse (bis 60 m): kein Befund', () => {
    const [b] = regen(R(32, 22), 'hotel', 15);
    expect(hochhaus60Gap(b)).toBeNull();
    expect(lodgingFindings([b]).some((f) => f.kind === 'hh60')).toBe(false);
  });
  it('Zeile Büro 22 Geschosse mit zwei Kernen: kein Befund', () => {
    const [b] = regen(R(70, 15), 'office', 22);
    expect(stairs(b, 5)).toBeGreaterThanOrEqual(2);
    expect(officeFindings([b]).some((f) => f.kind === 'hh60')).toBe(false);
  });
  it('Punkthaus Büro 22 Geschosse', () => {
    const [b] = regen(R(32, 24), 'office', 22);
    expect(stairs(b, 5)).toBeGreaterThanOrEqual(2);
    expect(officeFindings([b]).filter((f) => f.kind === 'hh60' || f.kind === 'route')).toEqual([]);
  });
});
