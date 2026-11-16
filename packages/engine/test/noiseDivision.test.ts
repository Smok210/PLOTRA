/**
 * Schallschutz-Grundriss in der Teilung (Regel UMW-L12, noiseDivision.ts): Lärmlage je Block, Eckteilung nach Lärm (Leipziger 1,
 * Eckmodul B0, Messung 16.11.2026), bitgleiche Teilung ohne Lärm, Werte des Umweltdienstes beim Neuberechnen, Wohnungsmix, Ersatzteilung
 * ohne Lärm und die Laubengang-Alternative bei sehr hohem Lärm.
 */
import { describe, expect, it } from 'vitest';
import { createDetailedBuilding, regenerateBuilding } from '../src/index.js';
import { divideCorner, loudBedrooms, quietFacade, type CornerGeom } from '../src/cornerDivision.js';
import { blockNoisePlan, mergeSideNoise, sleepNoiseLevel, type SideNoiseMap } from '../src/noiseDivision.js';
import { mixDeviation } from '../src/building.js';
import { targetShares, isLaubengangId } from '../src/typologies.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from '../src/defaults.js';
import type { Block, Building, DetailedDetailing, Point2 } from '../src/types.js';
import type { Teilung } from '../src/floorplan.js';

const street = (night: number, la: number) => ({ levelNightDbA: night, levelDbA: la, source_de: 'Lärmkarte (Test)' });

describe('Lärmlage je Block (blockNoisePlan)', () => {
  it('laut ab Lnight 50, sehr hoch ab 60, ohne Nachtwert nach La (LPB IV ab 66, VI ab 76)', () => {
    expect(sleepNoiseLevel(street(49.9, 70))).toBe('ok');
    expect(sleepNoiseLevel(street(50, 60))).toBe('loud');
    expect(sleepNoiseLevel(street(60, 60))).toBe('very');
    expect(sleepNoiseLevel({ levelDbA: 65.9 })).toBe('ok');
    expect(sleepNoiseLevel({ levelDbA: 66 })).toBe('loud');
    expect(sleepNoiseLevel({ levelDbA: 76 })).toBe('very');
    expect(sleepNoiseLevel({ lpb: 'VI' })).toBe('very');
    expect(sleepNoiseLevel({ class: 'quiet' })).toBe('ok');
    expect(sleepNoiseLevel(undefined)).toBeNull();
  });

  it('greift nur mit einer ruhigeren Seite (≥ 10 dB leiser oder nicht laut)', () => {
    expect(blockNoisePlan({ left: street(69, 77.4), right: street(49, 57.4) })).toMatchObject({ loud: 'left', veryHigh: true });
    expect(blockNoisePlan({ left: street(54, 64), right: street(52, 62) })).toBeNull(); // beide laut, kaum Unterschied
    expect(blockNoisePlan({ left: street(64, 74), right: street(53, 62) })).toMatchObject({ loud: 'left', veryHigh: true }); // 11 dB leiser
    expect(blockNoisePlan({ right: street(66, 76) })).toBeNull(); // ruhige Seite unbekannt
    expect(blockNoisePlan(undefined)).toBeNull();
    expect(blockNoisePlan({ left: street(44, 53), right: street(48, 58) })).toBeNull(); // nicht laut
  });

  it('eigene Angabe vor Umweltdienst', () => {
    const m = mergeSideNoise({ left: { class: 'quiet', source_de: 'manuell' } }, { left: street(69, 77), right: street(49, 57) });
    expect(m?.left?.class).toBe('quiet');
    expect(m?.right?.levelNightDbA).toBe(49);
  });
});

/** Eckmodul B0 aus Leipziger 1 (Rahmen der Eckteilung, Messung 16.11.2026: Außenseite y0 an der Straße, Lnight 69 dB) */
const B0: CornerGeom = { xa: 0.15, xs: 9.181342101292518, xb: 21.68134210129252, cx0: 9.181342101292518, cx1: 15.931342101292518, y0: -6, y1: 6, fyi: 0.1, coreY0: 0.4, arm1: 4.013744976954116, startGable: false, endGable: false, door: 1.25, landD: 1.75, stich: 1.625 };
const SHARES = [40, 88, 76, 60];

describe('Eckteilung nach Lärm (Leipziger 1, B0)', () => {
  const loud = (stage: 'strict' | 'studio' | 'min', keepTypes?: string): CornerGeom => ({ ...B0, noise: { loud: 'y0', gableQuiet: [false, false], stage, ...(keepTypes ? { keepTypes } : {}) } });
  const lb = (g: CornerGeom, f: ReturnType<typeof divideCorner>) => (f ?? []).reduce((s, x) => s + loudBedrooms(g, x.rects, x.type), 0);

  it('ohne Lärm unverändert: zwei Felder nur an der Straße, 5 Schlafräume ohne Fenster zum Hof', () => {
    const blind = divideCorner(B0, SHARES)!;
    expect(blind.map((f) => f.type).sort()).toEqual(['1-bed', '1-bed', '2-bed', '3-bed']);
    expect(lb(loud('min'), blind)).toBe(5);
  });

  it('streng (kein Feld nur an der lauten Seite) ist in diesem Eckmodul geometrisch nicht möglich – Stufe min halbiert die Schlafräume an der Straße', () => {
    expect(divideCorner(loud('strict'), SHARES)).toBeNull();
    expect(divideCorner(loud('studio'), SHARES)).toBeNull();
    const f = divideCorner(loud('min'), SHARES)!;
    expect(f).toHaveLength(4);
    expect(lb(loud('min'), f)).toBeLessThanOrEqual(2);
    // kein 4-Zi-L-Feld mit der Kerbe an einer Nachbarwohnung (plant der Generator nicht)
    expect(f.some((x) => x.type === '3-bed' && x.rects.length > 1)).toBe(false);
  });

  it('mit denselben Wohnungstypen (Mix) bleibt die 4-Zi-Eckwohnung, eine Wohnung bekommt die Hofseite', () => {
    const blind = divideCorner(B0, SHARES)!;
    const keep = blind.map((x) => x.type).sort().join(',');
    const f = divideCorner(loud('min', keep), SHARES)!;
    expect(f.map((x) => x.type).sort().join(',')).toBe(keep);
    expect(lb(loud('min'), f)).toBeLessThan(lb(loud('min'), blind));
    expect(f.filter((x) => !quietFacade(loud('min'), x.rects)).length).toBeLessThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Gebäude: Blockrand 13 m (wie Leipziger 1), Straße außen sehr laut, Hof ruhig
// ---------------------------------------------------------------------------------------------------------------------------------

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

/** Außenseite (Straße) eines Blocks im Ring: die Seite der Mittellinie, die vom Ringmittelpunkt weg zeigt */
function outerSide(bl: Block, c: Point2): 'left' | 'right' {
  const [a, b] = [bl.centerline[0]!, bl.centerline[1]!];
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const cross = (b.x - a.x) * (c.y - m.y) - (b.y - a.y) * (c.x - m.x);
  return cross > 0 ? 'right' : 'left'; // Mittelpunkt links → Straße rechts
}

function streetNoise(b: Building, night = 66, la = 76): { blocks: { blockIndex: number; sideNoise: SideNoiseMap }[] } {
  const bl = blocksOf(b);
  const pts = bl.flatMap((x) => x.centerline);
  const c = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  return {
    blocks: bl.map((x, i) => {
      const o = outerSide(x, c);
      return { blockIndex: i, sideNoise: { [o]: street(night, la), [o === 'left' ? 'right' : 'left']: street(night - 20, la - 20) } as SideNoiseMap };
    }),
  };
}

const chain = (t: Teilung | undefined): Teilung[] => {
  const out: Teilung[] = [];
  for (let x = t; x; x = x.alt) out.push(x);
  return out;
};

describe('Gebäude mit Lärmwerten (Blockrand 13 m)', () => {
  const base = ring(66, 52, 13);
  const opts = { targetUnitDistribution: DIST };

  it('ohne Lärmwerte bitgleich (auch mit Werten, die die Regel nicht auslösen)', () => {
    const a = regenerateBuilding({ building: base, options: opts });
    const quiet = { blocks: blocksOf(base).map((_, i) => ({ blockIndex: i, sideNoise: { left: street(44, 53), right: street(40, 50) } as SideNoiseMap })) };
    const b = regenerateBuilding({ building: base, options: opts, environment: quiet });
    expect(JSON.stringify(b.plotraObjects)).toBe(JSON.stringify(a.plotraObjects));
    expect(b.alternatives).toBeUndefined();
    expect(blocksOf(a.plotraObjects[0] as Building).every((bl) => !bl.teilung?.noise)).toBe(true);
  });

  it('Eckmodule meiden Schlafräume an der Straße, Mix ±10 % (bzw. wie ohne Lärm), Ersatzteilung ohne Lärm, Werte nicht gespeichert', () => {
    const env = streetNoise(base);
    const blind = regenerateBuilding({ building: base, options: opts });
    const res = regenerateBuilding({ building: base, options: opts, environment: env });
    expect(res.success).toBe(true);
    const nb = res.plotraObjects[0] as Building;
    const blocks = blocksOf(nb);
    const corners = blocks.filter((bl) => bl.centerline.length >= 3);
    expect(corners.length).toBeGreaterThan(0);
    for (const bl of corners) {
      const n = bl.teilung?.noise;
      expect(n?.rule).toBe('UMW-L12');
      expect(['strict', 'studio', 'min']).toContain(n?.stage);
      // die Teilung ohne Lärm steht in der Kette (Rückfall des Servers, kein Block ohne Plan)
      const blindT = blocksOf(blind.plotraObjects[0] as Building)[blocks.indexOf(bl)]!.teilung!;
      expect(chain(bl.teilung).some((t) => JSON.stringify(t.fields) === JSON.stringify(blindT.fields))).toBe(true);
    }
    // Werte des Umweltdienstes werden nicht am Gebäude gespeichert
    expect(blocks.every((bl) => bl.sideNoise === undefined)).toBe(true);
    const shares = targetShares(DIST);
    const devBlind = mixDeviation(blocksOf(blind.plotraObjects[0] as Building), shares);
    expect(mixDeviation(blocks, shares)).toBeLessThanOrEqual(Math.max(10, devBlind) + 1e-9);
  });

  it('eigene Angabe am Block bleibt gespeichert und geht vor (manuell ruhig → Regel greift nicht)', () => {
    const env = streetNoise(base);
    const own = structuredClone(base);
    blocksOf(own).forEach((bl, i) => {
      const o = Object.entries(env.blocks[i]!.sideNoise).find(([, v]) => (v?.levelNightDbA ?? 0) > 60)![0] as 'left' | 'right';
      bl.sideNoise = { [o]: { class: 'quiet', source_de: 'manuell' } } as SideNoiseMap;
    });
    const res = regenerateBuilding({ building: own, options: opts, environment: env });
    const blocks = blocksOf(res.plotraObjects[0] as Building);
    expect(blocks.every((bl) => bl.sideNoise && Object.values(bl.sideNoise).every((v) => v?.source_de === 'manuell'))).toBe(true);
    expect(blocks.every((bl) => !bl.teilung?.noise)).toBe(true);
  });

  it('sehr hoher Lärm: Laubengang an der Lärmseite als bewertete Alternative (13 m: Tiefe 12 m nötig → Vorschlag)', () => {
    const res = regenerateBuilding({ building: base, options: opts, environment: streetNoise(base, 66, 77) });
    const alt = res.alternatives?.[0];
    expect(alt?.kind).toBe('laubengang');
    expect(alt?.selected).toBe(false);
    expect(alt?.depthReducedM).toBeCloseTo(1, 5);
    const lg = blocksOf(alt!.building).filter((bl) => isLaubengangId(bl.typologyId));
    expect(lg.length).toBeGreaterThan(0);
    // Galerie an der lauten Seite (Teilung.noise Stufe 'core': Kern und Galerie an der lauten Seite), Freisitze damit zum Hof
    expect(alt!.alt.galleryAtLoud[0]).toBe(alt!.alt.galleryAtLoud[1]);
    expect(res.messages.some((m) => m.message.includes('UMW-L12'))).toBe(true);
    // nur laut (nicht sehr hoch): keine Alternative
    expect(regenerateBuilding({ building: base, options: opts, environment: streetNoise(base, 55, 70) }).alternatives).toBeUndefined();
  });
});
