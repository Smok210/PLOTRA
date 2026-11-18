/**
 * Regel LG-1 in der Lärmfassung UMW-L12 (Paket G1, Dok. 56 §1.1): Galerieseite je Umrissseite statt je Abschnitt – unter 11 m sind die
 * Ecken Stöße bzw. Laubengang-Eckabschnitte, ihre Arme gehen mit; ein Schenkel hat eine Galerieseite.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createDetailedBuilding, galleryLegConflicts, regenerateBuilding } from '../src/index.js';
import { segmentRun } from '../src/segmentation.js';
import type { SideNoiseMap } from '../src/noiseDivision.js';
import { isLaubengangId } from '../src/typologies.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from '../src/defaults.js';
import type { Block, Building, DetailedDetailing, Point2, PolylineFootprint } from '../src/types.js';
import type { NoiseAlternative } from '../src/noiseAlternative.js';

const DIST = { targetDistribution: [{ name: 'Studio', percentage: 0 }, { name: '1-bed', percentage: 40 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 20 }] } as never;
const street = (night: number, la: number) => ({ levelNightDbA: night, levelDbA: la, source_de: 'Lärmkarte (Test)' });
const blocksOf = (b: Building): Block[] => (b.detailing as DetailedDetailing).blocks;
const checkBlocks = (bls: readonly Block[]) => bls.map((bl) => ({ centerline: bl.centerline, laubengang: isLaubengangId(bl.typologyId), ...(bl.teilung ? { teilung: bl.teilung } : {}) }));
/** gewählte Fassung bzw. Alternative und die Laubengang-Fassung */
function lgVariant(res: ReturnType<typeof regenerateBuilding>): { b: Building; alt: NoiseAlternative | undefined } {
  const alt = res.alternatives?.[0] as NoiseAlternative | undefined;
  return { b: alt?.building ?? (res.plotraObjects[0] as Building), alt };
}

/** Galerie je Stück der Mittellinie: Hof (true) oder Straße (false), je Umrissseite (Index) */
function gallerySides(b: Building): { block: number; side: number; court: boolean }[] {
  const P = (b.footprint as PolylineFootprint).points;
  let area = 0;
  for (let i = 0; i + 1 < P.length; i++) area += P[i]!.x * P[i + 1]!.y - P[i + 1]!.x * P[i]!.y;
  const ts = Math.sign(area) || 1;
  const out: { block: number; side: number; court: boolean }[] = [];
  blocksOf(b).forEach((bl, i) => {
    let t = bl.teilung;
    while (t && !t.galleries?.length) t = t.alt;
    for (const g of t?.galleries ?? []) {
      const c = { x: g.rect.reduce((s, p) => s + p.x, 0) / g.rect.length, y: g.rect.reduce((s, p) => s + p.y, 0) / g.rect.length };
      let best: { dd: number; q: Point2; d: Point2 } | null = null;
      for (let k = 0; k + 1 < bl.centerline.length; k++) {
        const a = bl.centerline[k]!;
        const v = { x: bl.centerline[k + 1]!.x - a.x, y: bl.centerline[k + 1]!.y - a.y };
        const l = Math.hypot(v.x, v.y);
        const d = { x: v.x / l, y: v.y / l };
        const u = Math.max(0, Math.min(l, (c.x - a.x) * d.x + (c.y - a.y) * d.y));
        const q = { x: a.x + d.x * u, y: a.y + d.y * u };
        const dd = Math.hypot(c.x - q.x, c.y - q.y);
        if (!best || dd < best.dd) best = { dd, q, d };
      }
      if (!best) continue;
      let side = -1;
      let sd = Infinity;
      for (let k = 0; k + 1 < P.length; k++) {
        const e = { x: P[k + 1]!.x - P[k]!.x, y: P[k + 1]!.y - P[k]!.y };
        const l = Math.hypot(e.x, e.y);
        if (Math.abs((e.x * best.d.x + e.y * best.d.y) / l) < 0.9) continue;
        const u = Math.max(0, Math.min(l, ((best.q.x - P[k]!.x) * e.x + (best.q.y - P[k]!.y) * e.y) / l));
        const dd = Math.hypot(best.q.x - P[k]!.x - (e.x / l) * u, best.q.y - P[k]!.y - (e.y / l) * u);
        if (dd < sd) {
          sd = dd;
          side = k;
        }
      }
      const e = { x: P[side + 1]!.x - P[side]!.x, y: P[side + 1]!.y - P[side]!.y };
      const nc = { x: -e.y * ts, y: e.x * ts };
      out.push({ block: i, side, court: (c.x - best.q.x) * nc.x + (c.y - best.q.y) * nc.y > 0 });
    }
  });
  return out;
}

const fx = JSON.parse(readFileSync(new URL('./fixtures/laubengang-u-laerm.json', import.meta.url), 'utf8')) as {
  building: Building;
  environment: { blocks: { blockIndex: number; sideNoise: SideNoiseMap }[] };
  before: { typologyId: string; centerline: Point2[]; galleries: Point2[][] }[];
};
/** Galerieseite je Umrissseite (alle Stücke einer Seite gleich, sonst null) */
const perSide = (gs: { side: number; court: boolean }[]): Map<number, boolean | null> => {
  const m = new Map<number, boolean | null>();
  for (const g of gs) m.set(g.side, m.has(g.side) && m.get(g.side) !== g.court ? null : g.court);
  return m;
};

describe('Nachbau Neustadt 848/a: U-Umriss 10,5 m mit Laubengang an der Lärmseite (Dok. 56 §1.1)', () => {
  const asBlocks = (xs: typeof fx.before) => xs.map((x) => ({ centerline: x.centerline, laubengang: isLaubengangId(x.typologyId), teilung: { galleries: x.galleries.map((rect, i) => ({ id: `g${i}`, rect })) } as never }));

  it('vorher (9f184c4): Eckarm am Hof, gerader Abschnitt daneben an der Straße – die Prüfung meldet den Seitenwechsel', () => {
    // Block 1: Laubengang-Eckabschnitt (Arm auf Seite 1 am Hof), Block 2: gerader Abschnitt auf Seite 1, gedreht zur Straße
    expect(fx.before.map((x) => x.typologyId)).toEqual(['LG5_a', 'LG5_corner', 'LG2_a', 'LG3_a', 'LG3_a']);
    expect(galleryLegConflicts(asBlocks(fx.before))).toEqual([[1, 2]]);
  });

  it('nachher: eine Galerieseite je Schenkel, auch im Eckarm; an jedem Stoß ein Arm mit Hofgalerie; Fassung nicht mehr empfohlen', () => {
    const fp = { ...(fx.building.footprint as PolylineFootprint), width: 10.5 };
    const res = regenerateBuilding({ building: fx.building, options: { editedFootprint: fp, changedParameter: 'width', targetUnitDistribution: DIST }, environment: fx.environment, noiseAlternative: true });
    expect(res.success).toBe(true);
    const { b, alt } = lgVariant(res);
    expect(galleryLegConflicts(checkBlocks(blocksOf(b)))).toEqual([]);
    const sides = perSide(gallerySides(b));
    expect([...sides.values()].every((v) => v !== null)).toBe(true);
    // Seite 1 liegt zwischen Laubengang-Ecke und Stoß: beide verlangen einen Arm mit Hofgalerie (Regel LG-2) – Galerie an der Lärmseite
    // auf allen drei Seiten ist nicht zulässig, die Segmentierung behält Seite 1 am Hof (keine Drehung)
    expect(sides.get(0)).toBe(false);
    expect(sides.get(1)).toBe(true);
    expect(sides.get(2)).toBe(false);
    // ohne Drehung bringt die Laubengang-Fassung nichts gegenüber der (bei 10,5 m schon laubengangerschlossenen) Ausgangsfassung
    expect(alt?.selected).toBe(false);
    expect(alt?.alt.loudBedrooms).toBe(alt?.base.loudBedrooms);
    expect(res.messages.some((m) => m.message.includes('keine Belegung mit der Galerie an der Lärmseite'))).toBe(true);
  });

  it('nur Seite 1 laut: Galerie dort an der Straße, der Eckarm geht mit, Seiten 0 und 2 am Hof (Regel LG-2)', () => {
    const fp = { ...(fx.building.footprint as PolylineFootprint), width: 10.5 };
    const b0 = regenerateBuilding({ building: fx.building, options: { editedFootprint: fp, changedParameter: 'width', targetUnitDistribution: DIST } }).plotraObjects[0] as Building;
    const P = (b0.footprint as PolylineFootprint).points;
    let area = 0;
    for (let k = 0; k + 1 < P.length; k++) area += P[k]!.x * P[k + 1]!.y - P[k + 1]!.x * P[k]!.y;
    const st = area > 0 ? 'right' : 'left';
    const q = st === 'right' ? 'left' : 'right';
    const g0 = gallerySides(b0);
    const env = {
      blocks: blocksOf(b0).map((bl, i) => {
        const loud = bl.centerline.length === 2 && g0.some((x) => x.block === i && x.side === 1);
        return { blockIndex: i, sideNoise: (loud ? { [st]: street(66, 77), [q]: street(46, 56) } : { [st]: street(46, 56), [q]: street(44, 54) }) as SideNoiseMap };
      }),
    };
    expect(perSide(g0).get(1)).toBe(true);
    const res = regenerateBuilding({ building: b0, options: { targetUnitDistribution: DIST }, environment: env, noiseAlternative: true });
    const { b } = lgVariant(res);
    expect(galleryLegConflicts(checkBlocks(blocksOf(b)))).toEqual([]);
    const gs = gallerySides(b);
    const sides = perSide(gs);
    expect(sides.get(1)).toBe(false);
    expect(sides.get(0)).toBe(true);
    expect(sides.get(2)).toBe(true);
    // der Laubengang-Eckabschnitt hat seinen Arm auf Seite 1 an der Straße
    const corner = blocksOf(b).findIndex((bl) => bl.centerline.length === 3 && isLaubengangId(bl.typologyId));
    expect(corner).toBeGreaterThanOrEqual(0);
    expect(gs.filter((g) => g.block === corner && g.side === 1).map((g) => g.court)).toEqual([false]);
  });
});

function riegel(width: number): Building {
  const r = createDetailedBuilding({
    footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 60, y: 0 }], width, alignment: 'center' },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    buildingSpecification: { targetUnitDistribution: DIST, blockPlanConfig: DEFAULT_BLOCK_PLAN_CONFIG, startIsGable: true, endIsGable: true, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, isClosed: false },
    seed: 3,
  });
  return r.plotraObjects[0] as Building;
}

describe('Galerie an der Lärmseite ohne Ecke (Riegel 10,5 m)', () => {
  for (const side of ['left', 'right'] as const) {
    it(`laut ${side === 'left' ? 'links' : 'rechts'}: alle Abschnitte mit der Galerie an der lauten Seite`, () => {
      const b = riegel(10.5);
      const quiet = side === 'left' ? 'right' : 'left';
      const env = { blocks: blocksOf(b).map((_, i) => ({ blockIndex: i, sideNoise: { [side]: street(66, 77), [quiet]: street(46, 56) } as SideNoiseMap })) };
      const res = regenerateBuilding({ building: b, options: { targetUnitDistribution: DIST }, environment: env, noiseAlternative: true });
      const { b: lb } = lgVariant(res);
      const gs = gallerySides(lb);
      expect(gs.length).toBeGreaterThan(0);
      // gallerySides: ohne Drehung gilt links als „Hof“
      expect(gs.every((g) => g.court === (side === 'left'))).toBe(true);
      expect(galleryLegConflicts(checkBlocks(blocksOf(lb)))).toEqual([]);
    });
  }
});

describe('Segmentierung mit vorgegebener Galerieseite (segmentRun galleryCourt)', () => {
  const U: Point2[] = [{ x: 0, y: 40 }, { x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }];
  it('Vorgabe wird übernommen; Stoßregel LG-2 verlangt am Stoß einen Arm mit Hofgalerie', () => {
    const free = segmentRun(U, false, 10.5, DEFAULT_BLOCK_PLAN_CONFIG, { start: true, end: true }, { laubengang: true });
    expect(free).not.toBeNull();
    const fixedMid = segmentRun(U, false, 10.5, DEFAULT_BLOCK_PLAN_CONFIG, { start: true, end: true }, { laubengang: true, galleryCourt: [null, false, null] as never });
    expect(fixedMid).not.toBeNull();
    // Mittelseite an der Straße: beide Seitenschenkel laufen mit Hofgalerie durch
    expect(fixedMid!.filter((x) => !x.corner && x.courtGallery !== undefined).length).toBeGreaterThanOrEqual(3);
    for (const s of fixedMid!.filter((x) => !x.corner)) {
      const horizontal = Math.abs(s.centerline[0]!.y - s.centerline[1]!.y) < 1e-6;
      expect(s.courtGallery).toBe(!horizontal);
    }
    // alle drei Seiten an der Straße: an keinem Stoß ein Arm mit Hofgalerie – keine Segmentierung
    expect(segmentRun(U, false, 10.5, DEFAULT_BLOCK_PLAN_CONFIG, { start: true, end: true }, { laubengang: true, galleryCourt: [false, false, false] })).toBeNull();
  });
  it('Punkte ohne Zahlenwert: keine Segmentierung statt Absturz', () => {
    expect(segmentRun([{ x: 0, y: 0 }, { x: Number.NaN, y: 0 }, { x: 60, y: 40 }], false, 10.5, DEFAULT_BLOCK_PLAN_CONFIG)).toBeNull();
    expect(segmentRun([{ x: 0, y: 0 }, { x: 60, y: 0 }], false, Number.NaN, DEFAULT_BLOCK_PLAN_CONFIG)).toBeNull();
  });
});

describe('Prüfung eine Galerieseite je Schenkel (galleryLegConflicts)', () => {
  const rect = (x0: number, x1: number, y0: number, y1: number): Point2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
  const blk = (cl: Point2[], gal: Point2[][], lg = true) => ({ centerline: cl, laubengang: lg, teilung: { galleries: gal.map((r, i) => ({ id: `g${i}`, rect: r })) } as never });
  it('gleiche Seite im Schenkel: kein Befund; Seitenwechsel: Befund; andere Schenkel und Spänner zählen nicht', () => {
    const a = blk([{ x: 0, y: 0 }, { x: 20, y: 0 }], [rect(0, 20, 3, 4.5)]);
    const b = blk([{ x: 20, y: 0 }, { x: 40, y: 0 }], [rect(20, 40, 3, 4.5)]);
    const bFlip = blk([{ x: 20, y: 0 }, { x: 40, y: 0 }], [rect(20, 40, -4.5, -3)]);
    // Eckabschnitt: Arm auf derselben Geraden, Galerie unten
    const corner = blk([{ x: 60, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }].reverse(), [rect(40, 60, -4.5, -3), rect(43, 44.5, 0, 20)]);
    const other = blk([{ x: 0, y: 30 }, { x: 40, y: 30 }], [rect(0, 40, 25.5, 27)]);
    expect(galleryLegConflicts([a, b, other])).toEqual([]);
    expect(galleryLegConflicts([a, bFlip, other])).toEqual([[0, 1]]);
    expect(galleryLegConflicts([a, b, corner])).toEqual([[0, 2], [1, 2]]);
    expect(galleryLegConflicts([{ ...a, laubengang: false }, bFlip])).toEqual([]);
  });
});
