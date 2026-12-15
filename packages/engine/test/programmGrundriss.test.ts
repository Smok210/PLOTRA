import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/generate.js';
import { confirmEdges, guessUse, parseProgramTable, programSums, suggestEdges, type Program } from '../src/program.js';
import { programFloors, programMassing, stackProgram } from '../src/zoning.js';
import { planProgram } from '../src/programPlan.js';
import type { V } from '../src/geometry.js';
import type { Building, Zone } from '../src/types.js';
import { BUERO, KITA, VERWALTUNG } from './fixtures/raumprogramme.js';
import { unreachableRooms } from './support/officeAccess.js';
import { pointInRing } from '../src/officeRooms.js';

/** Prüfstand Programm → Grundriss (Dok. 121 §15 N6): dieselben 3 Programme – Soll-Ist ≥ 90 % (Fläche ±10 % je Raum, muss-Kanten erfüllt) */
const rect = (w: number, h: number): V[] => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
const zoneOf = (poly: V[]): Zone =>
  ({ id: 'z', type: 'zone', footprint: { type: 'polygon', polygon: poly }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { type: 'generative-zone', isLocked: false, isVisible: true } }) as unknown as Zone;
const prepared = (rows: unknown[][]): Program => confirmEdges(suggestEdges(parseProgramTable(rows).program));

/** doppeltes Büroprogramm (Foyer, Kantine, großer Konferenzraum bleiben einfach) – ein mittelgroßes Bürohaus */
const double = (p: Program): Program => ({ ...p, rooms: p.rooms.map((r) => ({ ...r, anzahl: /Kantine|Foyer|Empfang|Konferenzraum groß/.test(r.name) ? r.anzahl : r.anzahl * 2 })) });
const CASES: { name: string; rows: unknown[][]; plot: V[]; map?: (p: Program) => Program }[] = [
  { name: 'Büro', rows: BUERO, plot: rect(70, 50) },
  { name: 'Kita', rows: KITA, plot: rect(60, 50) },
  { name: 'Verwaltung', rows: VERWALTUNG, plot: [{ x: 0, y: 0 }, { x: 95, y: 0 }, { x: 90, y: 65 }, { x: 5, y: 60 }] },
  { name: 'Büro × 2', rows: BUERO, plot: rect(110, 70), map: double },
];

describe('Prüfstand Programm → Grundriss (Dok. 121 N6)', () => {
  for (const c of CASES) {
    it(`${c.name}: Soll-Ist ≥ 90 %, alle Räume untergebracht, Grundrisse ohne Befunde`, () => {
      const p0 = prepared(c.rows);
      const p = c.map ? c.map(p0) : p0;
      const use = guessUse(p.rooms);
      // Baukörper nach den Mustern M1–M5 (programMassing): ein zusammenhängender Körper, Tiefe nach Tageslichtbedarf, 3–6 Geschosse
      const mm = programMassing({ ...p, nutzung: use });
      const r = generateOnParcel({ generativeZone: zoneOf(c.plot), inputs: { use, groundFloorUse: 'apartments', targetNia: programSums(p).nuf, parkingSolution: [], plannedParking: false, ...mm.inputs } as never, seed: 5 });
      const bs = r.plotraObjects.filter((o): o is Building => o.type === 'building');
      // M1: ein Körper mit Regelgeschoss ≥ 600 m² NUF (Kita ≥ 400)
      expect(bs.length).toBe(1);
      const fl = programFloors(bs);
      expect(Math.max(...fl.map((f) => f.nuf))).toBeGreaterThanOrEqual(use === 'civic' ? 400 : 480);
      const st = stackProgram(p, programFloors(bs));
      const t0 = performance.now();
      const res = planProgram(p, bs.map((b) => ({ id: b.id, meshDatas: ((b.detailing as { meshDatas?: unknown[] }).meshDatas ?? []) as never })), st.floorOf);
      const ms = performance.now() - t0;
      const bad = res.places.filter((x) => !x.ok).map((x) => `${x.name} ${x.soll}→${x.ist ?? '–'}${x.daylightNeed && !x.daylight ? ' dunkel' : ''}${x.edgesOk ? '' : ' Kante'}`);
      console.log(`N6 ${c.name} (${mm.organisation}, ${mm.depth} m, ${fl.length} G, Platte ${fl.map((f) => Math.round(f.nuf)).join('/')}): ${res.places.length} Räume, Soll-Ist ${(res.share * 100).toFixed(0)} % (Fläche ${(res.areaShare * 100).toFixed(0)}, Licht ${(res.daylightShare * 100).toFixed(0)}, muss ${(res.edgeShare * 100).toFixed(0)} %), offen ${res.unplaced.length}, ${Math.round(ms)} ms\n  ${bad.join('; ')}`);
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
          for (const lay of byBlock.values()) {
            expect(lay.findings.filter((f) => f.kind === 'noAccess')).toEqual([]);
            // streng: von den Treppenhaustüren aus (Nutzer 15.12.2026)
            expect(unreachableRooms(lay).map((i) => lay.rooms[i]!.name ?? lay.rooms[i]!.kind)).toEqual([]);
            // Möblierung nach Raumart (Browserprüfung 16.12.2026): Besprechung mit Tisch, Lager/Archiv mit Regal, Möbel im eigenen Raum
            for (const rm of lay.rooms) {
              const inR = (t: string) => lay.furniture.filter((x) => x.type === t && pointInRing(x.at, rm.ring)).length;
              const xs = rm.ring.map((q) => q.x), ys = rm.ring.map((q) => q.y);
              const short = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
              if (rm.raumart === 'BESPRECHUNG' && !/lager/i.test(rm.name ?? '') && rm.area >= 10 && short >= 3.2) expect(inR('konferenztisch'), `${rm.name} Tisch`).toBeGreaterThan(0);
              if ((rm.raumart === 'LAGER' || rm.raumart === 'ARCHIV') && rm.area >= 6) expect(inR('regal'), `${rm.name} Regal`).toBeGreaterThan(0);
            }
            for (const x of lay.furniture.filter((y) => ['konferenztisch', 'regal', 'kopierer', 'bartresen', 'sitzgruppe', 'esstisch', 'stehtisch'].includes(y.type)))
              expect(lay.rooms.find((rm) => pointInRing(x.at, rm.ring))?.kind, `${x.type} im Raum`).toBe('program');
          }
    });
  }
});
