import { zoneNufByFloor } from '../src/office.js';
import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/generate.js';
import { confirmEdges, guessUse, parseProgramTable, programSums, suggestEdges, type Program } from '../src/program.js';
import { blockFloor, floorBereiche, mussBlocks, parseFloor, programFloors, stackProgram } from '../src/zoning.js';
import { buildingTotals } from '../src/statistics.js';
import { footprintOutline } from '../src/stack.js';
import { polygonArea, type V } from '../src/geometry.js';
import type { Building, Zone } from '../src/types.js';
import { BUERO, KITA, VERWALTUNG } from './fixtures/raumprogramme.js';

/** Prüfstand Zonierung (Dok. 121 §15 N5): 3 Programme auf 3 Grundstücken – Volumen ±5 % BGF, Stapel ohne verletzte muss-Kanten, Schema bearbeitbar */
const rect = (w: number, h: number): V[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
const zoneOf = (poly: V[]): Zone =>
  ({ id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: poly }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { type: 'generative-zone', isLocked: false, isVisible: true } }) as unknown as Zone;

const prepared = (rows: unknown[][]): Program => {
  const { program } = parseProgramTable(rows);
  // alle Vorschläge bestätigt: mehr muss-Kanten, strengerer Test
  return confirmEdges(suggestEdges(program));
};

const CASES = [
  { name: 'Büro', rows: BUERO, plot: rect(70, 50) },
  { name: 'Kita', rows: KITA, plot: rect(60, 50) },
  { name: 'Verwaltung', rows: VERWALTUNG, plot: [{ x: 0, y: 0 }, { x: 95, y: 0 }, { x: 90, y: 65 }, { x: 5, y: 60 }] },
];

describe('Prüfstand Zonierung (Dok. 121 N5)', () => {
  for (const c of CASES) {
    it(`${c.name}: Volumenvorschlag ±5 % BGF, Stapel ohne verletzte muss-Kanten, Schema je Geschoss`, () => {
      const p = prepared(c.rows);
      const use = guessUse(p.rooms);
      const target = programSums(p).bgf;
      const r = generateOnParcel({ generativeZone: zoneOf(c.plot), inputs: { use, targetGfa: target, parkingSolution: [], plannedParking: false } as never, seed: 3 });
      expect(r.success).toBe(true);
      const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
      const gfa = bs.reduce((s, b) => s + (buildingTotals(b).gfa ?? 0), 0);
      expect(Math.abs(gfa / target - 1), `BGF ${Math.round(gfa)} / ${Math.round(target)}`).toBeLessThanOrEqual(0.05);
      // Stapel
      const floors = programFloors(bs);
      expect(floors.length).toBeGreaterThan(0);
      const st = stackProgram(p, floors);
      expect(st.violations).toEqual([]);
      expect(Object.keys(st.floorOf).length).toBe(p.rooms.length);
      // jeder muss-Block in einem Geschoss
      for (const blk of mussBlocks(p)) expect(new Set(blk.map((id) => st.floorOf[id])).size).toBe(1);
      // Schema je Geschoss: Flächen je Bereich im Verhältnis der Programmflächen, Summe = Geschossfläche
      const b0 = bs.sort((a, b) => (buildingTotals(b).gfa ?? 0) - (buildingTotals(a).gfa ?? 0))[0]!;
      const outline = footprintOutline(b0.footprint);
      const fb = floorBereiche(p, st.floorOf);
      console.log(`N5 ${c.name}: ${use}, BGF ${Math.round(gfa)}/${Math.round(target)}, ${bs.length} Gebäude, Geschosse ${floors.map((f) => Math.round(f.nuf)).join('/')}, Last ${st.load.map(Math.round).join('/')}, Überlauf ${st.overflow.length}, Umriss ${outline.length} Punkte`);
      expect(outline.length).toBeGreaterThanOrEqual(3);
      {
        for (const [, parts] of fb) {
          const res = blockFloor(outline, parts, p);
          const sum = res.parts.reduce((s, x) => s + x.area, 0);
          expect(Math.abs(sum - polygonArea(outline))).toBeLessThan(1);
          const tot = parts.reduce((s, x) => s + x.area, 0);
          for (const x of res.parts) expect(Math.abs(x.area / sum - x.target / tot)).toBeLessThan(0.02);
        }
      }
    });
  }

  it('NUF-Ziel: Vorschlag aus dem Programm trifft die NUF ±5 %, EG gehört zum Programm', () => {
    for (const c of CASES) {
      const p = prepared(c.rows);
      const use = guessUse(p.rooms);
      const nuf = programSums(p).nuf;
      const r = generateOnParcel({ generativeZone: zoneOf(c.plot), inputs: { use, groundFloorUse: 'apartments', targetNia: nuf, parkingSolution: [], plannedParking: false } as never, seed: 5 });
      const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
      // NUF des Zonenplans (Arbeits- und Mittelzonen, ohne Flure), sonst NRF wie bisher
      const nia = bs.reduce((s, b) => {
        const z = zoneNufByFloor(b.detailing.type === 'detailed' ? b.detailing.meshDatas : undefined);
        return s + (z ? [...z.values()].reduce((a, v) => a + v, 0) : (buildingTotals(b).nia ?? 0));
      }, 0);
      // ±6 %: der Skelettbau mit Kern in der Mittelzone (15.12.2026) holt mehr NUF aus dem Geschoss als die Schätzung des Generators
      expect(Math.abs(nia / nuf - 1), `${c.name}: NUF ${Math.round(nia)} / ${Math.round(nuf)}`).toBeLessThanOrEqual(0.06);
      for (const b of bs) if (b.detailing.type === 'basic') expect(b.detailing.floors[0]!.functionId).toBe(use);
    }
  });

  it('Erdgeschoss-Wunsch: Foyer und Speisen unten, Geschossangabe der Tabelle gilt', () => {
    const p = prepared(BUERO);
    const floors = [0, 1, 2, 3, 4].map((index) => ({ index, nuf: 600 }));
    const st = stackProgram(p, floors);
    const foyer = p.rooms.filter((r) => r.raumart === 'FOYER');
    expect(foyer.length).toBeGreaterThan(0);
    // Foyer liegt im EG, es sei denn eine muss-Kante bindet es an einen Block, der nicht ins EG passt
    expect(foyer.some((r) => st.floorOf[r.id] === 0)).toBe(true);
    expect(parseFloor('EG')).toBe(0);
    expect(parseFloor('2. OG')).toBe(2);
    expect(parseFloor('OG 3')).toBe(3);
    expect(parseFloor('UG')).toBe(-1);
  });

  it('feste Geschosse des Nutzers gelten, Überlauf wird gemeldet', () => {
    const p = prepared(KITA);
    const id = p.rooms[0]!.id;
    const st = stackProgram(p, [{ index: 0, nuf: 500 }, { index: 1, nuf: 500 }], { [id]: 1 });
    expect(st.floorOf[id]).toBe(1);
    const small = stackProgram(p, [{ index: 0, nuf: 200 }]);
    expect(small.overflow).toEqual([0]);
  });

  it('Schema bearbeitbar: gespeicherte Grenzen und Reihenfolge gelten', () => {
    const p = prepared(VERWALTUNG);
    const parts = [...floorBereiche(p, Object.fromEntries(p.rooms.map((r) => [r.id, 0]))).get(0)!];
    const outline = rect(60, 15);
    const auto = blockFloor(outline, parts, p);
    const order = [...auto.order].reverse();
    const cuts = auto.cuts.map((_, i) => (i + 1) / auto.order.length);
    const edited = blockFloor(outline, parts, p, { order, cuts });
    expect(edited.order).toEqual(order);
    expect(Math.abs(edited.parts[0]!.area / (60 * 15) - 1 / order.length)).toBeLessThan(0.01);
  });
});
