import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';
import { lodgingCategoryOf, lodgingProgramFit, type LodgingLayoutIn } from '../src/lodgingProgram.js';
import { confirmEdges, guessUse, parseProgramTable, programSums, suggestEdges } from '../src/program.js';
import { programFloors, programMassing, stackProgram } from '../src/zoning.js';
import { generateOnParcel } from '../src/generate.js';
import type { Building, Zone } from '../src/types.js';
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

  // Baukörper aus dem Programm (wie Büro M1–M5): Zimmerzahl im Plan nahe dem Soll
  const zoneOf = (poly: { x: number; y: number }[]): Zone =>
    ({ id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: poly }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { type: 'generative-zone', isLocked: false, isVisible: true } }) as unknown as Zone;
  for (const [name, rows] of [['Hotel', HOTEL], ['Wohnheim', WOHNHEIM]] as const)
    it(`${name}: Baukörper aus dem Programm – Zimmer im Plan ≈ Soll`, () => {
      const p = confirmEdges(suggestEdges(parseProgramTable(rows as never).program));
      const use = guessUse(p.rooms);
      const mm = programMassing({ ...p, nutzung: use });
      expect(mm.lodging).toBe(true);
      const r = generateOnParcel({ generativeZone: zoneOf(P([[0, 0], [90, 0], [90, 60], [0, 60]])), inputs: { use, groundFloorUse: 'apartments', targetNia: programSums(p).nuf, parkingSolution: [], plannedParking: false, ...mm.inputs } as never, seed: 5 });
      const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
      // Achse am Gebäude gespeichert (bleibt beim Neuberechnen)
      for (const b of bs) {
        expect((b.properties as { lodgingAxis?: number }).lodgingAxis).toBe(mm.inputs.lodgingAxis);
        expect((b.properties as { lodgingMix?: number }).lodgingMix).toBe(mm.inputs.lodgingMix);
      }
      expect(bs.length).toBeGreaterThan(0);
      // Stapelung: Hotelzimmer nie im EG (dort Lobby/Frühstück), Wohnheimzimmer dürfen
      const st = stackProgram({ ...p, nutzung: use }, programFloors(bs));
      const groundGuests = p.rooms.filter((x) => x.raumart === 'GASTZIMMER' && st.floorOf[x.id] === 0).length;
      if (use === 'hotel') expect(groundGuests).toBe(0);
      const first = lodgingProgramFit(p, []);
      const lays: LodgingLayoutIn[] = [];
      for (const b of bs) {
        const md = (b.detailing as { meshDatas?: never[] }).meshDatas ?? [];
        for (let floor = 0; floor < 8; floor++) for (const [block, layout] of lodgingBlockLayouts(md, floor, undefined, { pairs: (b.properties as { lodgingMix?: number }).lodgingMix ?? 0 })) lays.push({ buildingId: b.id, floor, block, layout });
      }
      const res = lodgingProgramFit(p, lays);
      const soll = res.counts.reduce((s, c) => s + c.soll, 0), ist = res.counts.reduce((s, c) => s + c.ist, 0);
      console.log(`${name} Baukörper: ${bs.length} Haus, ${mm.floors} G, Zimmer Soll ${soll} / Ist ${ist} (${res.counts.map((c) => `${c.category} ${c.soll}/${c.ist}`).join(', ')}), erfüllt ${(res.share * 100).toFixed(0)} %`);
      // Zimmergröße nach Soll: Standardzimmer im Mittel höchstens 12 % über der Sollfläche (Raster 2,90 m als Untergrenze)
      const std = res.places.filter((x) => x.raumart === 'GASTZIMMER' && lodgingCategoryOf(x.name) === 'standard' && x.ist !== null);
      const meanIst = std.reduce((t, x) => t + x.ist!, 0) / std.length, sollStd = std[0]!.soll;
      console.log(`  Achse ${mm.inputs.lodgingAxis} m: Standard Soll ${sollStd} m², Ist Ø ${meanIst.toFixed(1)} m², Fläche ±10 % ${(res.areaShare * 100).toFixed(0)} %`);
      // Untergrenze Mindestachse 2,90 m (Bett, Bewegungsfläche, Bad nebeneinander): Zimmer + Bad nie unter ≈ 21 m²
      const floorArea = 2.9 * 7.3;
      expect(meanIst).toBeLessThanOrEqual(Math.max(sollStd, floorArea) * 1.1);
      expect(meanIst).toBeGreaterThanOrEqual(sollStd * 0.9);
      // kein Zimmer schmaler als 0,85 Achsen (früher 1,93 m breite Zimmer an kurzen Strecken mit Achse 2,90 m)
      const minIst = Math.min(...res.places.filter((x) => x.raumart === 'GASTZIMMER' && lodgingCategoryOf(x.name) === 'standard' && x.ist !== null).map((x) => x.ist!));
      console.log(`  kleinstes Standardzimmer ${minIst.toFixed(1)} m²`);
      expect(minIst).toBeGreaterThanOrEqual(0.85 * (mm.inputs.lodgingAxis as number) * 6.9 * 0.95);
      // barrierefreie Zimmer nach ihrer Sollfläche (Achse ≥ Regelachse + 0,80 m)
      const bf = res.places.filter((x) => x.raumart === 'GASTZIMMER' && lodgingCategoryOf(x.name) === 'bf' && x.ist !== null);
      const bfMean = bf.reduce((t, x) => t + x.ist!, 0) / bf.length;
      console.log(`  BF Achse ${mm.inputs.lodgingBfAxis} m: Soll ${bf[0]!.soll} m², Ist Ø ${bfMean.toFixed(1)} m²`);
      expect(bfMean).toBeLessThanOrEqual(bf[0]!.soll * 1.15);
      expect(ist).toBeGreaterThanOrEqual(soll * 0.9);
      // Paarzimmer (Suiten / Zweier-Apartments) mindestens 3/4 des Solls
      const pc = res.counts.find((c) => c.category === 'pair');
      if (pc) expect(pc.ist).toBeGreaterThanOrEqual(Math.floor(pc.soll * 0.75));
      // 1,25: im zweiten Haus bzw. bei vollem EG-Programm sind EG-Module Gästezimmer (16.12.2026), die Massenbildung rechnet das EG ohne Zimmer
      expect(ist).toBeLessThanOrEqual(soll * 1.25);
      for (const c of res.counts) expect(c.ist, c.category).toBeGreaterThanOrEqual(Math.min(c.soll, 1));
    });
});
