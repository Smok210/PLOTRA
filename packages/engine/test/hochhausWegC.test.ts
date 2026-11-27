/**
 * Dok. 81 Phase G, Weg C: Hochhaus-Mittelgang bis 30 m in Ländern mit zwei notwendigen Treppenräumen (BlockPlanConfig.hochhausWegC) –
 * lange Abschnitte (38–56 m, MG_BLOCK_HH_C) mit zwei Kernen im Nordband: K3-F mit Aufzugsgruppe ('stair+lift') und K3-T ('stair'),
 * dazwischen einseitige Wohnungen zur Kernseite. Ohne den Schalter oder über 30 m bleibt es bei den Abschnitten mit einem Kern.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_UNIT_DISTRIBUTION, hochhausCore, regenerateBuilding, TEILUNG_REVISION } from '../src/index.js';

function blocksOf(len: number, depth: number, floors: number, wegC: boolean): any[] {
  const b: any = {
    id: 'hh', type: 'building',
    footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: len, y: 0 }], width: depth, alignment: 'center', mittelgang: [true] },
    detailing: { type: 'basic', floors: Array.from({ length: floors }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
    transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
    targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: {},
  };
  const r: any = regenerateBuilding({ building: b, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' }, ...(wegC ? { userProjectDefaults: { blockPlanConfig: { hochhausWegC: true } } } : {}) } as any);
  expect(r.success).toBe(true);
  return r.plotraObjects[0].detailing.blocks;
}
const span = (pts: { x: number }[]) => Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x));

describe('Dok. 81 Phase G: Weg C in der Teilung', () => {
  it('Kerne K3-F und K3-T: Maße wie im Generator (coreParity), gleich tief', () => {
    const f = hochhausCore('flach', 3);
    const t = hochhausCore('treppe', 3);
    expect(f.w).toBeCloseTo(9.4, 6);
    expect(t.w).toBeCloseTo(5.5, 6);
    expect(t.d).toBeCloseTo(f.d, 6);
    expect(TEILUNG_REVISION).toBeGreaterThanOrEqual(21);
  });

  for (const [len, floors, sections] of [[40, 9, 1], [48, 9, 1], [56, 9, 1], [90, 9, 2], [50, 11, 1]] as const) {
    it(`${len} m, ${floors} Geschosse: ${sections} Abschnitt(e) mit Weg C, zwei Kerne, einseitige Wohnungen dazwischen`, () => {
      const blocks = blocksOf(len, 16, floors, true);
      expect(blocks.length).toBe(sections);
      for (const bl of blocks) {
        const t = bl.teilung;
        expect(t.access).toBe('mittelgang');
        expect(t.hochhausRoute).toBe('C');
        expect(t.cores.map((c: any) => c.kind).sort()).toEqual(['stair', 'stair+lift']);
        const lift = t.cores.find((c: any) => c.kind === 'stair+lift');
        const stair = t.cores.find((c: any) => c.kind === 'stair');
        expect(span(lift.rect)).toBeCloseTo(9.4, 1);
        expect(span(stair.rect)).toBeCloseTo(5.5, 1);
        // einseitige Wohnungen im Nordband zwischen den Kernen: Felder, die zwischen den Kernen liegen und deren Tiefe teilen
        const xs = [lift, stair].map((c: any) => [Math.min(...c.rect.map((p: any) => p.x)), Math.max(...c.rect.map((p: any) => p.x))]).sort((a, b) => a[0] - b[0]);
        const yCore = [Math.min(...lift.rect.map((p: any) => p.y)), Math.max(...lift.rect.map((p: any) => p.y))];
        const north = t.fields.filter((f: any) => f.rects.length === 1 && f.rects[0].every((p: any) => p.x >= xs[0][1] - 0.01 && p.x <= xs[1][0] + 0.01 && p.y >= yCore[0] - 0.01 && p.y <= yCore[1] + 0.3));
        expect(north.length).toBeGreaterThanOrEqual(1);
      }
    });
  }

  it('Dok. 81 §17: kurze Abschnitte ab 34 m mit beiden Kernen nebeneinander', () => {
    for (const len of [34, 36]) {
      const [bl, ...rest] = blocksOf(len, 16, 9, true);
      expect(rest.length).toBe(0);
      expect(bl.teilung.hochhausRoute).toBe('C');
      const [a, b] = bl.teilung.cores.map((c: any) => [Math.min(...c.rect.map((p: any) => p.x)), Math.max(...c.rect.map((p: any) => p.x))]).sort((x: number[], y: number[]) => x[0]! - y[0]!);
      expect(b[0] - a[1]).toBeLessThan(0.01);
    }
    // 33 m: zu kurz für zwei Kerne mit Giebelwohnungen – ein Kern mit Sprinkler
    expect(blocksOf(33, 16, 9, true)[0].teilung.hochhausRoute).toBe('B');
  });

  it('Dok. 81 §17: 58–75 m ein Abschnitt mit Weg C und einer bis 27 m mit Weg A (ohne Sprinkler)', () => {
    for (const len of [58, 60, 64, 70, 75]) {
      const bls = blocksOf(len, 16, 9, true);
      expect(bls.map((bl: any) => bl.teilung.hochhausRoute)).toEqual(['C', 'A']);
      const lens = bls.map((bl: any) => span(bl.centerline));
      expect(lens[1]).toBeLessThanOrEqual(27 + 1e-6);
      expect(lens[0]! + lens[1]!).toBeCloseTo(len, 6);
    }
    // 57 m: zwei Abschnitte mit einem Kern (Weg B)
    expect(blocksOf(57, 16, 9, true).map((bl: any) => bl.teilung.hochhausRoute)).toEqual(['B', 'B']);
  });

  it('Dok. 81 §18: Laubengang ab 40 m mit zwei Treppenräumen an der Galerie (K1-G + K3-GT), Mischung mit Weg A, zwei Abschnitte', () => {
    const lgBlocks = (len: number, wegC = true): any[] => {
      const b: any = {
        id: 'lg', type: 'building',
        footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: len, y: 0 }], width: 11, alignment: 'center', laubengang: [true] },
        detailing: { type: 'basic', floors: Array.from({ length: 9 }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
        transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
        targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: {},
      };
      const r: any = regenerateBuilding({ building: b, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' }, ...(wegC ? { userProjectDefaults: { blockPlanConfig: { hochhausWegC: true } } } : {}) } as any);
      expect(r.success).toBe(true);
      return r.plotraObjects[0].detailing.blocks;
    };
    const lg = hochhausCore('gang', 3);
    const lgT = hochhausCore('gangTreppe', 3);
    for (const [len, routes] of [[40, ['C']], [44, ['C']], [70, ['C', undefined]], [84, ['C', 'C']]] as const) {
      const bls = lgBlocks(len);
      expect(bls.map((bl: any) => bl.teilung?.hochhausRoute), `${len} m`).toEqual(routes);
      for (const bl of bls.filter((x: any) => x.teilung?.hochhausRoute === 'C')) {
        expect(bl.teilung.access).toBe('laubengang');
        expect(bl.teilung.cores.map((c: any) => c.kind).sort()).toEqual(['stair', 'stair+lift']);
        const w = (c: any) => span(c.rect);
        expect(w(bl.teilung.cores.find((c: any) => c.kind === 'stair+lift'))).toBeCloseTo(lg.w, 1);
        expect(w(bl.teilung.cores.find((c: any) => c.kind === 'stair'))).toBeCloseTo(lgT.w, 1);
        // §25: Abschnitte an der Haustrennwand mit fünf Wohnungen (nur 1 und 2 Zi)
        expect(bl.teilung.fields.length).toBeGreaterThanOrEqual(bls.length > 1 ? 5 : 6);
      }
    }
    // Dok. 81 §24: 45–69 m ein Abschnitt mit drei Kernen – Treppenraum K3-GT an jedem Ende, K1-G in der Mitte, nur 1 und 2 Zi
    for (const len of [46, 60, 69]) {
      const bls = lgBlocks(len);
      expect(bls.map((bl: any) => bl.teilung?.hochhausRoute), `${len} m`).toEqual(['C']);
      const t = bls[0].teilung;
      const cs = [...t.cores].sort((a: any, b: any) => Math.min(...a.rect.map((p: any) => p.x)) - Math.min(...b.rect.map((p: any) => p.x)));
      expect(cs.map((c: any) => c.kind)).toEqual(['stair', 'stair+lift', 'stair']);
      // Stich: Kernende am Anfang bzw. Kernanfang am Ende höchstens 14 m von der Galerie-Endkante
      const x0 = Math.min(...t.fields.flatMap((f: any) => f.rects.flat().map((p: any) => p.x)));
      const x1 = Math.max(...t.fields.flatMap((f: any) => f.rects.flat().map((p: any) => p.x)));
      expect(Math.max(...cs[0].rect.map((p: any) => p.x)) - x0).toBeLessThanOrEqual(14.01);
      expect(x1 - Math.min(...cs[2].rect.map((p: any) => p.x))).toBeLessThanOrEqual(14.01);
      expect(t.fields.every((f: any) => f.unitType === 'Studio' || f.unitType === '1-bed')).toBe(true);
    }
    // ohne Schalter des Landes nie Weg C
    for (const bl of lgBlocks(44, false)) expect(bl.teilung?.hochhausRoute).not.toBe('C');
  });

  it('Dok. 81 §22: Punkthaus – Kern K3-S mit Scherentreppenhaus im Ring (ein Kern), Ersatzteilung Weg B', () => {
    const tower = (L: number, D: number, floors: number, wegC: boolean): any => {
      const b: any = {
        id: 'pt', type: 'building',
        footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: L, y: 0 }], width: D, alignment: 'center' },
        detailing: { type: 'basic', floors: Array.from({ length: floors }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
        transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
        targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: {},
      };
      const r: any = regenerateBuilding({ building: b, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' }, ...(wegC ? { userProjectDefaults: { blockPlanConfig: { hochhausWegC: true } } } : {}) } as any);
      expect(r.success).toBe(true);
      return r.plotraObjects[0].detailing.blocks[0].teilung;
    };
    const k = hochhausCore('schere', 3);
    expect(k.w).toBeLessThan(9.4);
    for (const [L, D] of [[24, 24], [26, 26], [28, 24]] as const) {
      const t = tower(L, D, 10, true);
      expect(t.access).toBe('flur');
      expect(t.hochhausRoute).toBe('C');
      expect(t.cores.length).toBe(1);
      expect(t.fields.length).toBeGreaterThanOrEqual(6);
      // Ersatzkette: (Weg C nur mit Eckwohnungen in den Bändern,) zuletzt Weg B mit K2-F2
      const chain: any[] = [];
      for (let a = t.alt; a; a = a.alt) chain.push(a);
      expect(chain.at(-1)?.hochhausRoute).toBeUndefined();
      expect(chain.at(-1)?.fields.length).toBe(8);
      for (const a of chain.slice(0, -1)) expect(a.hochhausRoute).toBe('C');
      if (L === 28) expect(chain[0].fields.length).toBe(8);
    }
    // ohne Schalter und über 30 m: Weg B
    expect(tower(24, 24, 10, false).hochhausRoute).toBeUndefined();
    expect(tower(24, 24, 12, true).hochhausRoute).toBeUndefined();
    expect(TEILUNG_REVISION).toBeGreaterThanOrEqual(24);
  });

  it('ohne Schalter des Landes und über 30 m: kein Weg C', () => {
    for (const bl of blocksOf(48, 16, 9, false)) expect(bl.teilung?.hochhausRoute).not.toBe('C');
    for (const bl of blocksOf(56, 16, 12, true)) expect(bl.teilung?.hochhausRoute).not.toBe('C');
  });
});
