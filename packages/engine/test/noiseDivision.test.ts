/**
 * Schallschutz-Grundriss in der Teilung (Regel UMW-L12, noiseDivision.ts): Lärmlage je Block, Eckteilung nach Lärm (Leipziger 1,
 * Eckmodul B0, Messung 16.11.2026), bitgleiche Teilung ohne Lärm, Werte des Umweltdienstes beim Neuberechnen, Wohnungsmix, Ersatzteilung
 * ohne Lärm und die Laubengang-Alternative bei sehr hohem Lärm.
 */
import { describe, expect, it } from 'vitest';
import { createDetailedBuilding, regenerateBuilding } from '../src/index.js';
import { bedroomsOf, cornerCoreRect, cornerQuietBound, divideCorner, loudBedrooms, quietFacade, type CornerGeom } from '../src/cornerDivision.js';
import { readFileSync } from 'node:fs';
import { carryNoise, noiseSourceBlock } from '../src/generate.js';
import { chooseNoiseAlternative, type NoiseVariantMetrics } from '../src/noiseAlternative.js';
import { blockNoisePlan, mergeSideNoise, sleepNoiseLevel, type SideNoiseMap } from '../src/noiseDivision.js';
import { adoptTeilungAlternatives, keepNoiseTypes, mixDeviation } from '../src/building.js';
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

  it('Untergrenze des Eckmoduls: 9,03 m + 4,01 m Hoffassade = 4 Fensterplätze, bei 7 Schlafräumen mindestens 3 an der Straße', () => {
    const b = cornerQuietBound(loud('min'));
    expect(b.quietFacadeM).toBeCloseTo(9.031 + 4.014, 2);
    expect(b.quietSlots).toBe(4);
    const blind = divideCorner(B0, SHARES)!;
    expect(bedroomsOf(blind.map((f) => f.type))).toBe(7);
    // keine Teilung (auch nicht nach Lärm) unterschreitet die Untergrenze
    const f = divideCorner(loud('min'), SHARES)!;
    expect(f.reduce((s, x) => s + loudBedrooms(loud('min'), x.rects, x.type), 0)).toBeGreaterThanOrEqual(Math.max(0, bedroomsOf(f.map((x) => x.type)) - b.quietSlots));
    // eine Wohnung weniger: kein Eckmodul mit drei Wohnungen in dieser Größe (Felder über der 4-Zi-Obergrenze)
    for (const stage of ['strict', 'studio', 'min'] as const) expect(divideCorner(loud(stage), [88, 88, 88])).toBeNull();
    // ohne Lärmangabe keine Untergrenze
    expect(cornerQuietBound(B0)).toEqual({ quietFacadeM: 0, quietSlots: 0 });
  });

  it('Eckmodul mit einer Wohnung weniger oder mehr (Prüfung 16.11.2026): 3 Wohnungen nicht teilbar, 5 nur mit 1-Zi an der Straße', () => {
    const lob = (f: ReturnType<typeof divideCorner>) => (f ?? []).filter((x) => !quietFacade(loud('min'), x.rects) && bedroomsOf([x.type]) > 0).length;
    // 4 Wohnungen: mindestens zwei mit Schlafraum nur an der Straße (das Eckfeld neben dem Kern und das Band vor dem Kern)
    expect(lob(divideCorner(loud('min'), SHARES))).toBe(2);
    // 3 Wohnungen: keine Teilung nach den Regeln A–D (Felder über der 4-Zi-Obergrenze) – in keiner Stufe
    for (const stage of ['strict', 'studio', 'min'] as const) expect(divideCorner(loud(stage), [76, 88, 88])).toBeNull();
    // 5 Wohnungen: eine weniger nur an der Straße, aber nur mit zwei 1-Zi-Wohnungen an der Straße (Schlafen im Wohnraum bei LPB VI,
    // 1 Zi ist nicht im Ziel-Mix) – nicht übernommen
    const five = divideCorner(loud('min'), [40, 60, 76, 60, 60])!;
    expect(lob(five)).toBe(1);
    expect(five.filter((x) => x.type === 'Studio').length).toBe(2);
    expect(divideCorner(loud('strict'), [40, 60, 76, 60, 60])).toBeNull();
  });

  it('mit denselben Wohnungstypen (Mix) bleibt die 4-Zi-Eckwohnung, eine Wohnung bekommt die Hofseite', () => {
    const blind = divideCorner(B0, SHARES)!;
    const keep = blind.map((x) => x.type).sort().join(',');
    const f = divideCorner(loud('min', keep), SHARES)!;
    expect(f.map((x) => x.type).sort().join(',')).toBe(keep);
    expect(lb(loud('min'), f)).toBeLessThan(lb(loud('min'), blind));
    expect(f.filter((x) => !quietFacade(loud('min'), x.rects)).length).toBeLessThanOrEqual(2);
  });

  it('Kern als Puffer an der Außenfassade (Flucht der Innenecke, Außenecke): keine regelkonforme Teilung, auch ohne Podestgrenze', () => {
    // Prüfung 16.11.2026: der Rest des ersten Arms (9,03 m) und die Spalte bis zum Kern erreichen den Kern nur über eine Kernseite von
    // 5,6 m – die Felder würden größer als 4 Zi oder bekämen keinen Eingang; über dem Kern bleibt ein Feld ohne Fassade (Innenecke)
    const sets = [[60, 88], [60, 76, 88], [40, 88, 76, 60], [52, 60, 60, 76], [40, 60, 60, 60, 76]];
    for (const coreAt of ['street', 'outer'] as const)
      for (const land of [true, false])
        for (const sh of sets) {
          const { stich: _s, landD: _l, ...rest } = B0;
          void _s;
          void _l;
          const g: CornerGeom = { ...rest, ...(land ? { landD: 1.75 } : {}), coreAt };
          expect(divideCorner(g, sh)).toBeNull();
        }
  });

  it('die 4-Zi-Eckwohnung erreicht in keiner Teilung und keiner Kernlage die Hofseite (l4QuietOnly)', () => {
    for (const sh of [SHARES, [60, 88, 76, 76], [60, 88, 60, 60], [40, 60, 60, 88], [40, 40, 60, 60, 88]])
      for (const coreAt of [undefined, 'street', 'outer'] as const) {
        const { stich: _s, ...rest } = B0;
        void _s;
        const g: CornerGeom = coreAt ? { ...rest, coreAt } : B0;
        const f = divideCorner({ ...g, l4QuietOnly: true, noise: { loud: 'y0', gableQuiet: [false, false], stage: 'min' } }, sh);
        expect((f ?? []).some((x) => x.type === '3-bed')).toBe(false);
      }
  });
});

describe('Kern in der Außenecke (cornerDivision coreAt)', () => {
  // kurzer erster Arm (3,85 m) und kurzer zweiter Arm: der Kern in der Außenecke erschließt eine durchgesteckte 4-Zi-Wohnung über seine
  // linke Seite und die L-Wohnung aus dem Stück über dem Kern und dem zweiten Arm über seine Oberkante
  const G: CornerGeom = { xa: 0.15, xs: 4, xb: 15, cx0: 4, cx1: 9.5, y0: -5, y1: 5, fyi: 0.7, coreY0: 1, arm1: 4, startGable: false, endGable: false, door: 1.25 };
  it('teilt, wo die Innenecke nicht teilt; alle Wohnungen mit Fassade an der ruhigen Seite', () => {
    expect(divideCorner(G, [88, 76])).toBeNull();
    const f = divideCorner({ ...G, coreAt: 'outer' }, [88, 76])!;
    expect(f.map((x) => x.type)).toEqual(['3-bed', '2-bed']);
    expect(f[0]!.rects).toEqual([{ f: 0, x0: 0.15, x1: 9.5, y0: -5, y1: 5 }]);
    const gq: CornerGeom = { ...G, coreAt: 'outer', noise: { loud: 'y0', gableQuiet: [false, false], stage: 'min' } };
    expect(f.every((x) => quietFacade(gq, x.rects))).toBe(true);
    // Kern an der Außenseite: Kernrechteck an y0 mit denselben Maßen
    expect(cornerCoreRect({ ...G, coreAt: 'outer' })).toEqual({ x0: 9.5, x1: 15, y0: -5, y1: -1 });
    expect(cornerCoreRect({ ...G, coreAt: 'street' })).toEqual({ x0: 4, x1: 9.5, y0: -5, y1: -1 });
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
    // ohne Anfrage keine Alternative (jede Änderung am Baukörper bleibt schnell)
    expect(regenerateBuilding({ building: base, options: opts, environment: streetNoise(base, 66, 77) }).alternatives).toBeUndefined();
    const res = regenerateBuilding({ building: base, options: opts, environment: streetNoise(base, 66, 77), noiseAlternative: true });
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
    expect(regenerateBuilding({ building: base, options: opts, environment: streetNoise(base, 55, 70), noiseAlternative: true }).alternatives).toBeUndefined();
  });
});

describe('Kern als Puffer und Befund (Blockrand 13 m mit Dreispännern)', () => {
  const base = ring(66, 52, 13);
  const opts = { targetUnitDistribution: DIST };
  it('gerade Drei- und Mehrspänner: Kern an der lauten Seite, keine Wohnung mit Schlafraum nur an der Straße; Zweispänner unverändert', () => {
    const blind = blocksOf(regenerateBuilding({ building: base, options: opts }).plotraObjects[0] as Building);
    const blocks = blocksOf(regenerateBuilding({ building: base, options: opts, environment: streetNoise(base) }).plotraObjects[0] as Building);
    const straight = blocks.filter((bl) => bl.centerline.length === 2);
    const three = straight.filter((bl) => (bl.teilung?.fields.length ?? 0) >= 3);
    expect(three.length).toBeGreaterThan(0);
    for (const bl of three) {
      expect(bl.teilung?.noise?.stage).toBe('core');
      expect(bl.teilung?.noise?.loudOnlyBedroomUnits).toBe(0);
    }
    // Zweispänner behalten die Kernseite der Teilung ohne Lärm
    blocks.forEach((bl, i) => {
      if (bl.centerline.length === 2 && (bl.teilung?.fields.length ?? 0) === 2) expect(bl.isFlipped).toBe(blind[i]!.isFlipped);
    });
    // Eckmodule: Befund mit Wohnungen und Schlafräumen an der lauten Seite und der Lage der ruhigen Fassade
    const corner = blocks.find((bl) => bl.centerline.length >= 3 && (bl.teilung?.noise?.loudOnlyBedroomUnits ?? 0) > 0);
    expect(corner?.teilung?.noise?.befund_de).toMatch(/Wohnung\(en\) mit Schlafraum nur an der lauten Seite/);
    expect(corner?.teilung?.noise?.befund_de).toContain('VDI 2719');
    expect(corner?.teilung?.noise?.befund_de).toContain('ruhige Fassade nur vor der Innenecke');
  });
});

describe('Laubengang-Fassung außerhalb des Blockrands (Riegel, Prüfung 16.11.2026)', () => {
  function riegel(width: number): Building {
    const r = createDetailedBuilding({
      footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 60, y: 0 }], width, alignment: 'center' },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      buildingSpecification: { targetUnitDistribution: DIST, blockPlanConfig: DEFAULT_BLOCK_PLAN_CONFIG, startIsGable: true, endIsGable: true, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, isClosed: false },
      seed: 3,
    });
    return r.plotraObjects[0] as Building;
  }
  for (const [width, side] of [[11, 'left'], [12, 'right'], [12, 'left']] as const) {
    it(`Galerie an der Lärmseite (${width} m, laut ${side === 'left' ? 'links' : 'rechts'}), Zuordnung der Blöcke für die Umweltwerte`, () => {
      const b = riegel(width);
      const quiet = side === 'left' ? 'right' : 'left';
      const env = { blocks: blocksOf(b).map((_, i) => ({ blockIndex: i, sideNoise: { [side]: street(66, 77), [quiet]: street(46, 56) } as SideNoiseMap })) };
      const alt = regenerateBuilding({ building: b, options: { targetUnitDistribution: DIST }, environment: env, noiseAlternative: true }).alternatives?.[0];
      expect(alt?.kind).toBe('laubengang');
      expect(alt!.alt.galleryAtLoud[1]).toBeGreaterThan(0);
      expect(alt!.alt.galleryAtLoud[0]).toBe(alt!.alt.galleryAtLoud[1]);
      expect(alt!.alt.loudOnly).toBe(0);
      // je Block der Alternative der alte Block, dessen Umweltwerte gelten (der Server legt sie danach um)
      expect(alt!.sourceBlocks).toHaveLength(blocksOf(alt!.building).length);
      expect(alt!.sourceBlocks.every((s) => s !== null && s.i >= 0 && s.i < blocksOf(b).length)).toBe(true);
    });
  }
  it('noiseSourceBlock: gleiche Lage, umgekehrter Lauf, überdeckende Strecke', () => {
    const blk = (cl: Point2[]): Block => ({ centerline: cl }) as unknown as Block;
    const blocks = [blk([{ x: 0, y: 0 }, { x: 30, y: 0 }]), blk([{ x: 30, y: 0 }, { x: 60, y: 0 }])];
    const svc = [{ left: street(66, 76) }, { left: street(60, 70) }];
    expect(noiseSourceBlock(blocks, svc, [{ x: 30, y: 0 }, { x: 60, y: 0 }])).toEqual({ i: 1, reversed: false });
    expect(noiseSourceBlock(blocks, svc, [{ x: 30, y: 0 }, { x: 0, y: 0 }])).toEqual({ i: 0, reversed: true });
    expect(noiseSourceBlock(blocks, svc, [{ x: 35, y: 0.5 }, { x: 52, y: 0.5 }])).toEqual({ i: 1, reversed: false, loose: true });
  });
});

describe('Auswahl der Laubengang-Fassung (chooseNoiseAlternative)', () => {
  const m = (o: Partial<NoiseVariantMetrics>): NoiseVariantMetrics => ({ units: 80, nia: 5000, mixDeviationPp: 8, loudOnly: 8, loudBedrooms: 12, galleryAtLoud: [0, 0], atRisk: 0, ...o });
  it('gewählt, wenn der Baukörper bleibt, die Regel besser erfüllt ist und Mix und Fläche halten', () => {
    expect(chooseNoiseAlternative(m({}), m({ loudBedrooms: 6, nia: 4900 }), 0)).toMatchObject({ selected: true });
    // Gleichstand bei den Schlafräumen: weniger Wohnungen nur an der lauten Seite entscheidet
    expect(chooseNoiseAlternative(m({}), m({ loudOnly: 4 }), 0).selected).toBe(true);
  });
  it('sonst Vorschlag mit Grund', () => {
    expect(chooseNoiseAlternative(m({}), m({ loudBedrooms: 6 }), 1).why).toContain('1,0 m weniger Gebäudetiefe');
    expect(chooseNoiseAlternative(m({}), m({}), 0).why).toContain('verbessert die Lärmregel nicht');
    expect(chooseNoiseAlternative(m({}), m({ loudBedrooms: 6, mixDeviationPp: 12 }), 0).why).toContain('Wohnungsmix');
    // Übernehmen nur mit gehaltenem Wohnungsmix (Leipziger 1: 23,9 Prozentpunkte → nur Bewertung)
    expect(chooseNoiseAlternative(m({}), m({ loudBedrooms: 6, mixDeviationPp: 12 }), 0).adoptable).toBe(false);
    expect(chooseNoiseAlternative(m({}), m({ loudBedrooms: 6 }), 1).adoptable).toBe(true);
    // Mix schon ohne Laubengang über 10: nicht schlechter genügt
    expect(chooseNoiseAlternative(m({ mixDeviationPp: 14 }), m({ loudBedrooms: 6, mixDeviationPp: 13 }), 0).selected).toBe(true);
    expect(chooseNoiseAlternative(m({}), m({ loudBedrooms: 6, nia: 4800 }), 0).why).toContain('97 %');
    // kein Block ohne Plan: mehr Blöcke ohne planbaren Feldsatz als die Spänner-Fassung → nicht gewählt
    expect(chooseNoiseAlternative(m({}), m({ loudBedrooms: 6, atRisk: 1 }), 0)).toMatchObject({ selected: false });
    expect(chooseNoiseAlternative(m({}), m({ loudBedrooms: 6, atRisk: 1 }), 0).why).toContain('keinen planbaren Feldsatz');
    expect(chooseNoiseAlternative(m({ atRisk: 1 }), m({ loudBedrooms: 6, atRisk: 1 }), 0).selected).toBe(true);
  });
});

describe('Mix der Eckmodule nach Lärm (keepNoiseTypes)', () => {
  const shares = { Studio: 0, '1-bed': 0.5, '2-bed': 0.5, '3-bed': 0, '4-bed': 0 };
  it('Mix hält mit allen Änderungen → nichts behalten', () => {
    const own = [{ '1-bed': 5, '2-bed': 5 }, { '1-bed': 5, '2-bed': 5 }];
    expect(keepNoiseTypes([0, 1], own, own, [2, 2], shares)).toBeNull();
  });
  it('Mix verlassen → so wenige Eckmodule wie nötig, die mit der kleinsten Einbuße', () => {
    const own = [{ '1-bed': 6, '2-bed': 4 }, { '1-bed': 6, '2-bed': 4 }, { '1-bed': 3, '2-bed': 7 }];
    const blind = [{ '1-bed': 4, '2-bed': 6 }, { '1-bed': 4, '2-bed': 6 }, { '1-bed': 3, '2-bed': 7 }];
    // ohne Lärm 36,7 % / 63,3 % (13,3 Pp, Grenze), mit beiden Änderungen 50/50 – hält. Mit 1-Zi-lastigen Änderungen 63,3 % 2 Zi
    // (13,3 Pp über dem Ziel, ohne Lärm 50/50):
    const own2 = [{ '1-bed': 7, '2-bed': 3 }, { '1-bed': 7, '2-bed': 3 }, { '1-bed': 5, '2-bed': 5 }];
    const blind2 = [{ '1-bed': 5, '2-bed': 5 }, { '1-bed': 5, '2-bed': 5 }, { '1-bed': 5, '2-bed': 5 }];
    expect(keepNoiseTypes([0, 1], own, blind, [1, 3], shares)).toBeNull();
    // ein Modul zurück genügt (dann 56,7 %, 6,7 Pp): das mit der kleineren Einbuße
    expect([...keepNoiseTypes([0, 1], own2, blind2, [1, 3], shares)!]).toEqual([0]);
    expect([...keepNoiseTypes([0, 1], own2, blind2, [3, 1], shares)!]).toEqual([1]);
  });
});

describe('Lärmwerte auf neue Abschnitte (carryNoise)', () => {
  const blk = (cl: Point2[], sideNoise?: SideNoiseMap): Block => ({ centerline: cl, ...(sideNoise ? { sideNoise } : {}) }) as unknown as Block;
  const L = street(66, 76);
  const R = street(46, 56);
  it('gleiche Lage: eigene Angabe und Umweltdienst; umgekehrter Lauf tauscht die Seiten', () => {
    const own: SideNoiseMap = { left: { class: 'quiet', source_de: 'manuell' } };
    const blocks = [blk([{ x: 0, y: 0 }, { x: 30, y: 0 }], own)];
    const svc = [{ left: L, right: R }];
    expect(carryNoise(blocks, svc, [{ x: 0.5, y: 0 }, { x: 29.5, y: 0 }])).toEqual({ sideNoise: own, serviceNoise: { left: L, right: R } });
    const rev = carryNoise(blocks, svc, [{ x: 30, y: 0 }, { x: 0, y: 0 }]);
    expect(rev.sideNoise).toEqual({ right: own.left });
    expect(rev.serviceNoise).toEqual({ right: L, left: R });
  });
  it('geänderte Abschnittsgrenze: nur die Werte des Umweltdienstes über die überdeckende Strecke, nie die eigene Angabe', () => {
    const blocks = [blk([{ x: 0, y: 0 }, { x: 30, y: 0 }], { left: { class: 'quiet' } }), blk([{ x: 30, y: 0 }, { x: 30, y: 30 }])];
    const svc = [{ left: L, right: R }, { left: R, right: L }];
    // neuer Abschnitt 12 … 26 m auf dem ersten Block (Enden weit entfernt), gegenläufig
    expect(carryNoise(blocks, svc, [{ x: 26, y: 0.5 }, { x: 12, y: 0.5 }])).toEqual({ serviceNoise: { right: L, left: R } });
    // seitlich zu weit (> 2 m) oder ohne Werte: nichts
    expect(carryNoise(blocks, svc, [{ x: 12, y: 5 }, { x: 26, y: 5 }])).toEqual({});
    expect(carryNoise(blocks, [undefined, undefined], [{ x: 12, y: 0 }, { x: 26, y: 0 }])).toEqual({});
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Realer Testfall Leipziger 1 (test/fixtures/leipziger1-laerm.json, Übergabe 15.11.2026: Gebäude mit und ohne Lärmkarte)
// ---------------------------------------------------------------------------------------------------------------------------------

describe('Leipziger 1 mit Lärmkarte (Kennzahlen der Teilung, Prüfung 16.11.2026)', () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/leipziger1-laerm.json', import.meta.url), 'utf8')) as { env: Building; base: Building };
  const regen = (b: Building): Block[] => {
    const r = regenerateBuilding({ building: b, options: { targetUnitDistribution: b.targets!.targetUnitDistribution }, seed: 1 });
    expect(r.success).toBe(true);
    return blocksOf(r.plotraObjects.find((o) => (o as { type?: string }).type === 'building') as Building);
  };
  it('alle 8 Blöcke geteilt; je Geschoss 5 Wohnungen mit Schlafraum nur an der Straße, nur in den Eckmodulen, mit gemessener Begründung', () => {
    const env = regen(fx.env);
    expect(env).toHaveLength(8);
    for (const bl of env) expect(chain(bl.teilung).some((t) => t.fields.length > 0)).toBe(true);
    // B0/B5 mit einer Wohnung mehr (Mix verlassen, Nutzerentscheid 16.11.2026): 2 → 1; B1 (mehr: ebenfalls 2) und B4 (weniger: ebenfalls 1)
    // behalten die Mix-treue Teilung
    expect(env.map((bl) => bl.teilung?.noise?.loudOnlyBedroomUnits ?? 0)).toEqual([1, 2, 0, 0, 1, 1, 0, 0]);
    for (const i of [0, 1, 4, 5]) {
      const n = env[i]!.teilung!.noise!;
      // andere Kernlagen gemessen: keine regelkonforme Teilung
      expect(n.coreAlt).toEqual({ street: null, outer: null });
      expect(n.coreAt).toBeUndefined();
      expect(n.befund_de).toContain('Kern an der Außenfassade geprüft');
    }
    // B1: die 4-Zi-Eckwohnung (Wohnungsmix) erreicht die Hofseite in keiner Teilung
    for (const i of [1]) {
      expect(env[i]!.teilung!.fields.map((f) => f.unitType)).toContain('3-bed');
      expect(env[i]!.teilung!.noise!.l4Quiet).toBe(false);
    }
    // gerade Zweispänner: beide Wohnungen durchgesteckt
    for (const i of [2, 3, 6, 7]) expect(env[i]!.teilung!.noise!.loudOnly).toBe(0);
  });
  it('Mix zugunsten des Schallschutzes verlassen (B0, B5): ausgewiesen, Teilung mit gehaltenem Mix als erste Ersatzteilung', () => {
    const shares = targetShares(fx.env.targets!.targetUnitDistribution);
    const env = regen(fx.env);
    const base = regen(fx.base);
    const types = (t: Teilung | undefined) => (t?.fields ?? []).map((f) => f.unitType).sort().join(',');
    for (const i of [0, 5]) {
      const n = env[i]!.teilung!.noise!;
      expect(n.veryHigh).toBe(true);
      expect(env[i]!.teilung!.fields).toHaveLength(5);
      expect(n.mixLeft?.types).toHaveLength(5);
      expect(n.mixLeft?.typesHeld).toHaveLength(4);
      expect(n.mixLeft?.loudOnlyBedroomUnitsHeld).toBe(2);
      expect(n.mixKept).toBeUndefined();
      // Abweichung je Typ in Prozentpunkten (Ist − Ziel), gebäudeweit; mit gehaltenem Mix wie vorher
      expect(n.mixLeft?.maxPp).toBeCloseTo(mixDeviation(env, shares), 1);
      expect(n.mixLeft?.maxPp).toBeGreaterThan(10);
      expect(n.mixLeft?.maxHeldPp).toBeCloseTo(10.2, 1);
      expect(Object.keys(n.mixLeft?.deviationPp ?? {}).sort()).toEqual(['1-bed', '2-bed', '3-bed', 'Studio']);
      expect(n.befund_de).toContain('Mix zugunsten des Schallschutzes verlassen: Eckmodul mit 5 statt 4 Wohnungen je Geschoss');
      expect(n.befund_de).toContain('1 statt 2 Wohnung(en) mit Schlafraum nur an der lauten Seite');
      expect(n.befund_de).toMatch(/größte Abweichung 19,1 Pp \(mit gehaltenem Mix 10,2 Pp, Vorgabe ±10 %\)/);
      // erste Ersatzteilung: dieselbe Teilung nach Lärm mit den Typen des gehaltenen Mix (Rückfall, wenn 5 Wohnungen nicht planen)
      expect(types(env[i]!.teilung!.alt)).toBe([...n.mixLeft!.typesHeld].sort().join(','));
      expect(env[i]!.teilung!.alt!.noise?.mixLeft).toBeUndefined();
    }
    // B0: zwei 1-Zi statt der 4-Zi-Eckwohnung
    expect(types(env[0]!.teilung)).toBe('1-bed,1-bed,2-bed,Studio,Studio');
    expect(env[0]!.teilung!.noise!.mixLeft!.typesHeld).toContain('3-bed');
    // andere Blöcke ohne Wechsel
    for (const i of [1, 2, 3, 4, 6, 7]) expect(env[i]!.teilung?.noise?.mixLeft).toBeUndefined();
    // ohne Lärmkarte: keine Teilung nach Lärm, Mix wie bisher
    expect(base.every((bl) => !bl.teilung?.noise)).toBe(true);
    expect(mixDeviation(base, shares)).toBeCloseTo(10.24, 2);
  });
  it('nur „laut“ (Lnight 50–60 dB(A)): Mix bleibt gehalten', () => {
    const shares = targetShares(fx.env.targets!.targetUnitDistribution);
    const b = structuredClone(fx.env);
    for (const bl of (b.detailing as DetailedDetailing).blocks) for (const v of Object.values(bl.sideNoise ?? {})) if (v && (v.levelNightDbA ?? 0) >= 60) { v.levelNightDbA = 55; v.levelDbA = 70; v.class = 'loud'; }
    const env = regen(b);
    expect(env.filter((bl) => bl.centerline.length >= 3 && bl.teilung?.noise && !bl.teilung.noise.veryHigh).length).toBeGreaterThan(0);
    expect(env.every((bl) => !bl.teilung?.noise?.mixLeft)).toBe(true);
    expect(mixDeviation(env, shares)).toBeLessThanOrEqual(Math.max(10, mixDeviation(regen(fx.base), shares)) + 1e-9);
  });
});

describe('Ersatzteilung des Grundriss-Dienstes übernehmen (adoptTeilungAlternatives, Prüfung 17.11.2026)', () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/leipziger1-laerm.json', import.meta.url), 'utf8')) as { env: Building };
  const r = regenerateBuilding({ building: fx.env, options: { targetUnitDistribution: fx.env.targets!.targetUnitDistribution }, seed: 1 });
  const b = r.plotraObjects.find((o) => (o as { type?: string }).type === 'building') as Building;
  const shares = targetShares(fx.env.targets!.targetUnitDistribution);
  it('B5 plant erst mit der Teilung mit gehaltenem Mix: sie wird die Teilung, Befund und Mixangaben passen', () => {
    const before = JSON.stringify(b);
    const { building: nb, changed } = adoptTeilungAlternatives(b, [{ blockIndex: 5, depth: 1 }]);
    expect(changed).toEqual([5]);
    expect(JSON.stringify(b)).toBe(before); // Eingabe unverändert
    const blocks = blocksOf(nb);
    expect(blocks.map((bl) => bl.teilung?.noise?.loudOnlyBedroomUnits ?? 0)).toEqual([1, 2, 0, 0, 1, 2, 0, 0]);
    const t5 = blocks[5]!.teilung!;
    expect(t5.fields).toHaveLength(4);
    expect(t5.noise?.mixLeft).toBeUndefined();
    expect(t5.noise?.befund_de).toContain('Grundriss aus der Ersatzteilung: die Teilung mit 5 Wohnungen je Geschoss');
    expect(t5.noise?.befund_de).not.toContain('Mix zugunsten des Schallschutzes verlassen');
    // B0 verlässt den Mix weiter; die Abweichung gilt für den Mix nach der Übernahme (genau ein Satz)
    const n0 = blocks[0]!.teilung!.noise!;
    expect(n0.mixLeft?.maxPp).toBeCloseTo(mixDeviation(blocks, shares), 1);
    expect(n0.mixLeft?.maxPp).toBeLessThan(blocksOf(b)[0]!.teilung!.noise!.mixLeft!.maxPp!);
    expect(n0.befund_de!.split('Mix zugunsten des Schallschutzes verlassen').length).toBe(2);
    expect(n0.befund_de).toContain(`größte Abweichung ${String(n0.mixLeft!.maxPp).replace('.', ',')} Pp`);
  });
  it('gesperrtes Gebäude, Block mit übernommenem Grundriss und Stufe ohne Felder bleiben unverändert', () => {
    const locked = { ...b, properties: { ...b.properties, isLocked: true } } as Building;
    expect(adoptTeilungAlternatives(locked, [{ blockIndex: 5, depth: 1 }])).toEqual({ building: locked, changed: [] });
    const det = b.detailing as DetailedDetailing;
    const keyed = { ...b, detailing: { ...det, blocks: det.blocks.map((bl, i) => (i === 5 ? { ...bl, floorplanKey: 'v1' } : bl)) } } as Building;
    expect(adoptTeilungAlternatives(keyed, [{ blockIndex: 5, depth: 1 }]).changed).toEqual([]);
    // Stufe hinter dem Ende der Kette bzw. Tiefe 0
    expect(adoptTeilungAlternatives(b, [{ blockIndex: 5, depth: 9 }, { blockIndex: 0, depth: 0 }]).changed).toEqual([]);
  });
  it('Teilung ohne Lärm in der Kette trägt die gemessene Lärmregel (Befund bleibt bei Übernahme), Felder wie ohne Lärmwerte', () => {
    const t5 = blocksOf(b)[5]!.teilung!;
    const blind = t5.alt!.alt!;
    expect(blind.noise?.stage).toBe('none');
    expect(blind.noise?.loudOnlyBedroomUnits).toBe(2);
    const nb = adoptTeilungAlternatives(b, [{ blockIndex: 5, depth: 2 }]).building;
    expect(blocksOf(nb).map((bl) => bl.teilung?.noise?.loudOnlyBedroomUnits ?? 0)).toEqual([1, 2, 0, 0, 1, 2, 0, 0]);
    expect(blocksOf(nb)[5]!.teilung!.noise!.befund_de).toContain('Grundriss aus der Ersatzteilung');
  });
});
