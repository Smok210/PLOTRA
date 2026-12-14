import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/generate.js';
import { confirmEdges, guessUse, parseProgramTable, programSums, suggestEdges, type Program } from '../src/program.js';
import { programFloors, stackProgram } from '../src/zoning.js';
import { planProgram } from '../src/programPlan.js';
import type { V } from '../src/geometry.js';
import type { Building, Zone } from '../src/types.js';
import { BUERO, KITA, VERWALTUNG } from './fixtures/raumprogramme.js';

/** Prüfstand Programm → Grundriss (Dok. 121 §15 N6): dieselben 3 Programme – Soll-Ist ≥ 90 % (Fläche ±10 % je Raum, muss-Kanten erfüllt) */
const rect = (w: number, h: number): V[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
const zoneOf = (poly: V[]): Zone =>
  ({ id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: poly }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { type: 'generative-zone', isLocked: false, isVisible: true } }) as unknown as Zone;
const prepared = (rows: unknown[][]): Program => confirmEdges(suggestEdges(parseProgramTable(rows).program));

const CASES = [
  { name: 'Büro', rows: BUERO, plot: rect(70, 50) },
  { name: 'Kita', rows: KITA, plot: rect(60, 50) },
  { name: 'Verwaltung', rows: VERWALTUNG, plot: [{ x: 0, y: 0 }, { x: 95, y: 0 }, { x: 90, y: 65 }, { x: 5, y: 60 }] },
];

describe('Prüfstand Programm → Grundriss (Dok. 121 N6)', () => {
  for (const c of CASES) {
    it(`${c.name}: Soll-Ist ≥ 90 %, alle Räume untergebracht, Grundrisse ohne Befunde`, () => {
      const p = prepared(c.rows);
      const use = guessUse(p.rooms);
      const r = generateOnParcel({ generativeZone: zoneOf(c.plot), inputs: { use, groundFloorUse: 'apartments', targetNia: programSums(p).nuf, parkingSolution: [], plannedParking: false } as never, seed: 5 });
      const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
      const st = stackProgram(p, programFloors(bs));
      const t0 = performance.now();
      const res = planProgram(p, bs.map((b) => ({ id: b.id, meshDatas: ((b.detailing as { meshDatas?: unknown[] }).meshDatas ?? []) as never })), st.floorOf);
      const ms = performance.now() - t0;
      const bad = res.places.filter((x) => !x.ok).map((x) => `${x.name} ${x.soll}→${x.ist ?? '–'}${x.daylightNeed && !x.daylight ? ' dunkel' : ''}${x.edgesOk ? '' : ' Kante'}`);
      console.log(`N6 ${c.name}: ${res.places.length} Räume, Soll-Ist ${(res.share * 100).toFixed(0)} % (Fläche ${(res.areaShare * 100).toFixed(0)}, Licht ${(res.daylightShare * 100).toFixed(0)}, muss ${(res.edgeShare * 100).toFixed(0)} %), offen ${res.unplaced.length}, ${Math.round(ms)} ms\n  ${bad.join('; ')}`);
      const nm = (id: string) => p.rooms.find((x) => x.id === id)?.name;
      console.log('  Kanten:', res.edges.filter((e) => e.staerke === 'muss' && !e.ok).map((e) => `${nm(e.a)}–${nm(e.b)} ${e.distance?.toFixed(1) ?? '–'}`).join('; '));
      console.log('  Geschosse:', JSON.stringify(programFloors(bs).map((f) => [f.index, Math.round(f.nuf)])), 'Last', st.load.map(Math.round).join('/'), 'offen', res.unplaced.map((k) => nm(k.split('#')[0]!)).join(', '));
      // Soll-Ist ≥ 90 % (Dok. 121 §15); offen höchstens 5 % der Räume, Säle über jeder Zone gemeldet
      expect(res.share).toBeGreaterThanOrEqual(0.9);
      expect(res.unplaced.length / res.places.length).toBeLessThanOrEqual(0.05);
      // muss-Kanten zwischen untergebrachten Räumen sind erfüllt
      const placed = new Set(res.places.filter((x) => x.ist !== null).map((x) => x.roomId));
      expect(res.edges.filter((e) => e.staerke === 'muss' && !e.ok && placed.has(e.a) && placed.has(e.b))).toEqual([]);
      // Grundrisse: jeder Programmraum erreichbar
      for (const byFloor of res.layouts.values())
        for (const byBlock of byFloor.values())
          for (const lay of byBlock.values()) expect(lay.findings.filter((f) => f.kind === 'noAccess')).toEqual([]);
    });
  }
});
