import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';
import { lodgingCategoryOf, lodgingProgramFit, type LodgingLayoutIn } from '../src/lodgingProgram.js';
import { confirmEdges, guessUse, parseProgramTable, suggestEdges } from '../src/program.js';
import { HOTEL, WOHNHEIM } from './fixtures/raumprogramme.js';

/** Raumprogramm Hotel/Wohnheim (Dok. 121 §15.Ω, 16.12.2026): Import erkennt Zimmerarten und Nutzung, Soll-Ist gegen die Zimmergrundrisse */
const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const D = 16.5;
const WINKEL = P([[0, 0], [60, 0], [60, 45], [60 - D, 45], [60 - D, D], [0, D]]);
const regen = (poly: { x: number; y: number }[], use: string) => {
  const b0 = { id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.1, functionId: use })), niaToGfaRatio: 0.78 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  return ((regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: any[] }).plotraObjects).filter((o) => o.type === 'building');
};

describe('Raumprogramm Hotel/Wohnheim', () => {
  it('Zimmerart nach Namen', () => {
    expect(lodgingCategoryOf('Hotelzimmer Standard')).toBe('standard');
    expect(lodgingCategoryOf('Junior Suite')).toBe('pair');
    expect(lodgingCategoryOf('Zweier-Apartment (WG)')).toBe('pair');
    expect(lodgingCategoryOf('Hotelzimmer barrierefrei')).toBe('bf');
    expect(lodgingCategoryOf('Doppelzimmer')).toBe('standard');
  });
  for (const [name, rows, use] of [['Hotel', HOTEL, 'hotel'], ['Wohnheim', WOHNHEIM, 'student']] as const)
    it(`${name}: Raumarten, Nutzung, Soll-Ist mit Zimmermix aus dem Programm`, () => {
      const p = confirmEdges(suggestEdges(parseProgramTable(rows as never).program));
      const guests = p.rooms.filter((r) => r.raumart === 'GASTZIMMER');
      expect(guests.length).toBe(3);
      expect(guessUse(p.rooms)).toBe(use);
      // Gemeinschaftsräume erkannt (Lobby/Eingang → Foyer, Frühstück → Speisen)
      expect(p.rooms.some((r) => r.raumart === 'FOYER')).toBe(true);
      const first = lodgingProgramFit(p, []);
      expect(first.pairShare).toBeGreaterThan(0.1);
      expect(first.pairShare).toBeLessThan(0.3);
      const lays: LodgingLayoutIn[] = [];
      for (const b of regen(WINKEL, use))
        for (let floor = 0; floor < 5; floor++)
          for (const [block, layout] of lodgingBlockLayouts(b.detailing.meshDatas, floor, undefined, { pairs: first.pairShare })) lays.push({ buildingId: b.id, floor, block, layout });
      const res = lodgingProgramFit(p, lays);
      const c = Object.fromEntries(res.counts.map((x) => [x.category, x]));
      console.log(`${name}: Zimmer Soll/Ist ${res.counts.map((x) => `${x.category} ${x.soll}/${x.ist}`).join(', ')}, erfüllt ${(res.share * 100).toFixed(0)} %, Fläche ${(res.areaShare * 100).toFixed(0)} %, offen ${res.unplaced.length}\n  ${res.places.filter((x) => !x.ok).slice(0, 12).map((x) => `${x.name} ${x.soll}→${x.ist ?? '–'}`).join('; ')}`);
      console.log("  Standard Ist:", [...new Set(res.places.filter((x) => lodgingCategoryOf(x.name) === "standard" && x.raumart === "GASTZIMMER").map((x) => x.ist))].join(", "));
      console.log("  Gemeinschaft:", res.places.filter((x) => x.raumart !== "GASTZIMMER").map((x) => `${x.name} [${x.raumart}] ${x.soll}→${x.ist ?? "–"}`).join("; "));
      // jede Zimmerart kommt im Plan vor, Paarzimmer aus dem Mix
      expect(c.standard!.ist).toBeGreaterThan(0);
      expect(c.pair!.ist).toBeGreaterThan(0);
      expect(c.bf!.ist).toBeGreaterThan(0);
      // Zimmer im Plan zugeordnet, so weit vorhanden; Ist = Zimmer + Bad in plausibler Größe
      for (const k of ['standard', 'pair', 'bf'] as const) expect(res.places.filter((x) => x.raumart === 'GASTZIMMER' && x.ist !== null && lodgingCategoryOf(x.name) === k).length).toBe(Math.min(c[k]!.soll, c[k]!.ist));
      for (const x of res.places.filter((y) => y.raumart === 'GASTZIMMER' && y.ist !== null)) expect(x.ist!).toBeGreaterThan(12);
      // Lobby bzw. Eingang im EG gefunden
      expect(res.places.find((x) => x.raumart === 'FOYER')?.ist).not.toBeNull();
      if (use === 'hotel') expect(res.places.find((x) => /Frühstück/.test(x.name))?.ist).not.toBeNull();
    });
});
