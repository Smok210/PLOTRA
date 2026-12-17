/**
 * Besonnung in der Teilung (Regel BES-T1, sunDivision.ts): Sonnenlage je Block, Teilung ohne Wohnungen nur an der dunklen Seite
 * (gerade Mehrspänner: Kern an die dunkle Seite; Eckmodule: keine Felder nur an der dunklen Seite), ohne Werte aus der Himmelsrichtung
 * (orientationSunSides), gerechnete Werte gehen vor und bleiben am Block, Lärm geht vor.
 */
import { describe, expect, it } from 'vitest';
import { createDetailedBuilding, regenerateBuilding } from '../src/index.js';
import { blockSunPlan, type SunSides } from '../src/sunDivision.js';
import { mixDeviation } from '../src/building.js';
import { targetShares } from '../src/typologies.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from '../src/defaults.js';
import type { Block, Building, DetailedDetailing, Point2 } from '../src/types.js';
import type { Teilung } from '../src/floorplan.js';

const DIST = { targetDistribution: [{ name: 'Studio', percentage: 0 }, { name: '1-bed', percentage: 40 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 20 }] } as never;

function ring(w: number, h: number, width: number): Building {
  const points: Point2[] = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }, { x: 0, y: 0 }];
  const r = createDetailedBuilding({
    footprint: { type: 'polyline', points, width, alignment: 'center' },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    buildingSpecification: { targetUnitDistribution: DIST, blockPlanConfig: DEFAULT_BLOCK_PLAN_CONFIG, startIsGable: false, endIsGable: false, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, isClosed: true },
    seed: 3,
  });
  expect(r.success).toBe(true);
  return r.plotraObjects[0] as Building;
}
const blocksOf = (b: Building): Block[] => (b.detailing as DetailedDetailing).blocks;
function outerSide(bl: Block, c: Point2): 'left' | 'right' {
  const [a, b] = [bl.centerline[0]!, bl.centerline[1]!];
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return (b.x - a.x) * (c.y - m.y) - (b.y - a.y) * (c.x - m.x) > 0 ? 'right' : 'left';
}
/** Sonnenstunden je Block: `dark` = Hof oder Straße unter 1,5 h, die andere Seite 4 h */
function withSun(b: Building, dark: 'court' | 'street'): Building {
  const nb = structuredClone(b);
  const bl = blocksOf(nb);
  const pts = bl.flatMap((x) => x.centerline);
  const c = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  for (const x of bl) {
    const o = outerSide(x, c);
    const i = o === 'left' ? 'right' : 'left';
    x.sunSides = (dark === 'street' ? { [o]: 0.5, [i]: 4 } : { [o]: 4, [i]: 0.5 }) as SunSides;
  }
  return nb;
}
const chain = (t: Teilung | undefined): Teilung[] => {
  const out: Teilung[] = [];
  for (let x = t; x; x = x.alt) out.push(x);
  return out;
};
const darkOnly = (bs: Block[]) => bs.reduce((s, bl) => s + (bl.teilung?.sun?.darkOnly ?? 0), 0);

describe('Sonnenlage je Block (blockSunPlan)', () => {
  it('greift nur mit einer dunklen (< 1,5 h) und einer hellen Längsseite', () => {
    expect(blockSunPlan({ left: 0.4, right: 3 })).toMatchObject({ loud: 'left', veryHigh: false, gableQuiet: [false, false] });
    expect(blockSunPlan({ left: 5, right: 1.45, end: 2 })).toMatchObject({ loud: 'right', gableQuiet: [false, true] });
    expect(blockSunPlan({ left: 1.5, right: 3 })).toBeNull();
    expect(blockSunPlan({ left: 0.2, right: 1 })).toBeNull();
    expect(blockSunPlan({ left: 0.2 })).toBeNull();
    expect(blockSunPlan(undefined)).toBeNull();
  });
  it('Kennung hängt nicht an den Stunden selbst', () => {
    expect(blockSunPlan({ left: 0.4, right: 3 })!.sig).toBe(blockSunPlan({ left: 1.2, right: 6 })!.sig);
    expect(blockSunPlan({ left: 0.4, right: 3 })!.sig).not.toBe(blockSunPlan({ left: 3, right: 0.4 })!.sig);
  });
});

describe('Gebäude mit Sonnenstunden je Seite (Blockrand 13 m)', () => {
  const base = ring(66, 52, 13);
  const opts = { targetUnitDistribution: DIST };
  const blind = blocksOf(regenerateBuilding({ building: base, options: opts }).plotraObjects[0] as Building);

  it('gerechnete Werte, die die Regel nicht auslösen, gehen der Himmelsrichtung vor; ohne Werte wirkt die Nordlage (Nutzer 17.12.2026)', () => {
    const even = structuredClone(base);
    blocksOf(even).forEach((bl) => (bl.sunSides = { left: 3, right: 4 }));
    const a = blocksOf(regenerateBuilding({ building: even, options: opts }).plotraObjects[0] as Building);
    expect(a.every((bl) => !bl.teilung?.sun && !bl.teilung?.noise)).toBe(true);
    // ohne gerechnete Werte: die Sonnenregel aus der Himmelsrichtung greift an mindestens einem Flügel, die Werte bleiben nicht am Block
    expect(blind.some((bl) => bl.teilung?.sun?.rule === 'BES-T1')).toBe(true);
    expect(blind.every((bl) => !bl.sunSides)).toBe(true);
  });

  for (const dark of ['court', 'street'] as const) {
    it(`dunkle Seite ${dark === 'court' ? 'Hof' : 'Straße'}: weniger Wohnungen nur an der dunklen Seite, Mix hält, Werte bleiben am Block`, () => {
      const src = withSun(base, dark);
      // Bezug: dieselbe Sonnenlage an der Teilung ohne Regel gemessen (erste Rechnung mit den Werten, Kette enthält die blinde Teilung)
      const res = regenerateBuilding({ building: src, options: opts });
      expect(res.success).toBe(true);
      const blocks = blocksOf(res.plotraObjects[0] as Building);
      expect(blocks.every((bl) => bl.teilung?.sun?.rule === 'BES-T1' && !bl.teilung.noise)).toBe(true);
      expect(blocks.every((bl, i) => JSON.stringify(bl.sunSides) === JSON.stringify(blocksOf(src)[i]!.sunSides))).toBe(true);
      // gerade Drei- und Mehrspänner: Kern an der dunklen Seite, keine Wohnung nur dort
      const three = blocks.filter((bl) => bl.centerline.length === 2 && (bl.teilung?.fields.length ?? 0) >= 3);
      expect(three.length).toBeGreaterThan(0);
      for (const bl of three) {
        expect(bl.teilung!.sun!.stage).toBe('core');
        expect(bl.teilung!.sun!.darkOnly).toBe(0);
      }
      // Eckmodule: Stufe gesetzt, die Teilung ohne Besonnung als Ersatz in der Kette
      const corners = blocks.filter((bl) => bl.centerline.length >= 3);
      expect(corners.length).toBeGreaterThan(0);
      for (const bl of corners) {
        const i = blocks.indexOf(bl);
        if (bl.teilung!.sun!.stage === 'none') continue;
        if (JSON.stringify(bl.teilung!.fields) !== JSON.stringify(blind[i]!.teilung!.fields))
          expect(chain(bl.teilung).some((t) => JSON.stringify(t.fields) === JSON.stringify(blind[i]!.teilung!.fields))).toBe(true);
      }
      // insgesamt weniger Wohnungen nur an der dunklen Seite als die Teilung ohne Regel (gemessen über noiseMeasureOnly der Kette)
      const blindDark = blocks.reduce((s, bl, i) => {
        const t = chain(bl.teilung).find((x) => JSON.stringify(x.fields) === JSON.stringify(blind[i]!.teilung!.fields));
        return s + (t?.sun?.darkOnly ?? bl.teilung?.sun?.darkOnly ?? 0);
      }, 0);
      expect(darkOnly(blocks)).toBeLessThanOrEqual(blindDark);
      const shares = targetShares(DIST);
      expect(mixDeviation(blocks, shares)).toBeLessThanOrEqual(Math.max(10, mixDeviation(blind, shares)) + 1e-9);
      // erneutes Neuberechnen (z. B. Geschosse) behält die Teilung nach Besonnung
      const again = blocksOf(regenerateBuilding({ building: res.plotraObjects[0] as Building, options: { ...opts, changedParameter: 'floors' } }).plotraObjects[0] as Building);
      expect(JSON.stringify(again.map((bl) => bl.teilung?.fields))).toBe(JSON.stringify(blocks.map((bl) => bl.teilung?.fields)));
    });
  }

  it('Lärm geht vor: mit lauter Straße gilt UMW-L12, Teilung.sun fehlt', () => {
    const src = withSun(base, 'court');
    const env = { blocks: blocksOf(src).map((bl, i) => {
      const dark = (bl.sunSides!.left ?? 9) < 1.5 ? 'left' : 'right';
      const street = dark === 'left' ? 'right' : 'left';
      return { blockIndex: i, sideNoise: { [street]: { levelNightDbA: 66, levelDbA: 76 }, [dark]: { levelNightDbA: 46, levelDbA: 56 } } };
    }) };
    const blocks = blocksOf(regenerateBuilding({ building: src, options: opts, environment: env as never }).plotraObjects[0] as Building);
    expect(blocks.every((bl) => bl.teilung?.noise?.rule === 'UMW-L12' && !bl.teilung.sun)).toBe(true);
  });
});
