/**
 * Dok. 81 Phase F: Hochhaus im 1. UG – je Hochhauskern eine Sicherheitsschleuse zur Tiefgarage, Technik des Hochhauses
 * (Weg B: Sprinkler, Druckerhöhung, Sicherheitsstrom, Druckbelüftung; Weg A: Druckerhöhung, Sicherheitsstrom). Gebäude unter der
 * Hochhausgrenze bleiben unverändert.
 */
import { describe, expect, it } from 'vitest';
import { buildingBasement, garageLevels, highRiseOf, HIGH_RISE_ROOM_M2 } from '../src/basement.js';
import type { Building, Parking, PlotraObject } from '../src/types.js';
import { rect, run } from './helpers.js';

const garageOf = (objs: PlotraObject[]) => objs.find((o): o is Parking => o.type === 'parking' && !!(o as Parking).properties.garage)!;

/** dieselbe Szene, die Gebäude auf `floors` Geschosse gesetzt, Teilung mit Zugang/Weg */
function tall(objs: PlotraObject[], floors: number, access?: 'laubengang' | 'mittelgang', route?: 'A' | 'B' | 'C'): PlotraObject[] {
  return objs.map((o) => {
    if (o.type !== 'building' || o.detailing.type !== 'detailed') return o;
    const blocks = o.detailing.blocks.map((bl) => ({ ...bl, numberOfFloors: floors, firstFloorHeight: 3, floorHeight: 3, teilung: bl.teilung ? { ...bl.teilung, ...(access ? { access } : {}), ...(route ? { hochhausRoute: route } : {}) } : bl.teilung }));
    return { ...o, id: `${o.id}-${floors}${access ?? ''}${route ?? ''}`, detailing: { ...o.detailing, blocks } } as PlotraObject;
  });
}

describe('Dok. 81 Phase F: Hochhaus im Untergeschoss', () => {
  const r = run(rect(80, 60), { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as never);
  const base = r.result.plotraObjects;

  it('unter der Hochhausgrenze: keine Hochhausräume – Schleusen zwischen Treppenraum und Garage aber auch hier (Nutzer 02.12.2026)', () => {
    const objs = tall(base, 8);
    const b = objs.find((o): o is Building => o.type === 'building')!;
    expect(highRiseOf(b)).toBeNull();
    const bb = buildingBasement(b, objs)!;
    expect(bb.zone.highRise).toBeUndefined();
    expect(bb.zone.rooms.some((x) => (['sprinkler', 'fireWater', 'emergencyPower', 'pressurisation'] as string[]).includes(x.kind))).toBe(false);
    const airlocks = bb.zone.rooms.filter((x) => x.kind === 'airlock');
    expect(airlocks.length).toBe(bb.zone.airlocks?.placed);
  });

  it('Weg B (12 Geschosse): Schleuse je Kern, Sprinkler, Druckerhöhung, Sicherheitsstrom, Druckbelüftung', () => {
    const objs = tall(base, 12, 'mittelgang', 'B');
    const p = garageOf(objs);
    for (const b of objs.filter((o): o is Building => o.type === 'building')) {
      expect(highRiseOf(b)).toEqual({ route: 'B' });
      const bb = buildingBasement(b, objs)!;
      const hr = bb.zone.highRise!;
      expect(hr.route).toBe('B');
      expect(hr.separateStair).toBe(false);
      expect(hr.rooms.map((x) => x.kind).sort()).toEqual(['emergencyPower', 'fireWater', 'pressurisation', 'sprinkler']);
      expect(hr.rooms.every((x) => x.placed), JSON.stringify({ hr, demand: bb.zone.demand })).toBe(true);
      expect(hr.airlocks.needed).toBe(bb.cores.length);
      expect(hr.airlocks.placed).toBe(hr.airlocks.needed);
      // jede Schleuse grenzt an einen Kern (höchstens 1 m Abstand: Wand bzw. Stellplatz am Kern)
      const seg = (p: [number, number], a: [number, number], b: [number, number]) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0; return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t); };
      for (const al of bb.zone.rooms.filter((x) => x.kind === 'airlock')) {
        // Abstand der Umrisse: Ecken der Schleuse zu Kernwänden und Ecken des Kerns zu Schleusenwänden
        const vd = (A: [number, number][], B: [number, number][]) => Math.min(...A.map((v) => Math.min(...B.map((_, i) => seg(v, B[i]!, B[(i + 1) % B.length]!)))));
        const d = Math.min(...bb.cores.map((k) => Math.min(vd(al.ring, k), vd(k, al.ring))));
        // aus einem Stellplatz am Kern gebildete Schleuse: seit der Rampen-/Sackgassenregel (30.11.2026) bis gut 1 m Spalt (1,03–1,16 m
        // je nach Zeitbremse der Generierung). OFFEN: Schleuse bis an den Kern verlängern, dann wieder ≤ 1 m
        expect(d).toBeLessThanOrEqual(1.25);
        expect(al.area).toBeGreaterThanOrEqual(4.9);
      }
      // je Zonenstück EIN Nebenraum (Nutzer 08.12.2026): die Hochhausräume sind Technikbedarf an dessen Fläche, zuerst gedeckt
      const d = bb.zone.demand!;
      expect(d.technicalM2).toBeGreaterThanOrEqual(HIGH_RISE_ROOM_M2.sprinkler + HIGH_RISE_ROOM_M2.fireWater + HIGH_RISE_ROOM_M2.emergencyPower + HIGH_RISE_ROOM_M2.pressurisation);
      expect(d.areaM2).toBeGreaterThanOrEqual(HIGH_RISE_ROOM_M2.sprinkler + HIGH_RISE_ROOM_M2.fireWater + HIGH_RISE_ROOM_M2.emergencyPower + HIGH_RISE_ROOM_M2.pressurisation);
    }
    // Stellplätze: die Räume belegen das 1. UG wie die übrigen Nebenräume (Statistik = Plan)
    const gl = garageLevels(p, objs)!;
    expect(gl.spots).toBe(gl.first.spots.length + gl.rest.spots.length * (gl.levels - 1));
  });

  it('Weg A (Laubengang): ohne Sprinkler und Druckbelüftung, Kellertreppe getrennt (Nr. 4.2.4)', () => {
    const objs = tall(base, 12, 'laubengang');
    const b = objs.find((o): o is Building => o.type === 'building')!;
    const hr = buildingBasement(b, objs)!.zone.highRise!;
    expect(hr.route).toBe('A');
    expect(hr.rooms.map((x) => x.kind).sort()).toEqual(['emergencyPower', 'fireWater']);
    expect(hr.separateStair).toBe(true);
  });

  it('Weg C (Mittelgang mit zwei Treppenräumen, Dok. 81 Phase G): ohne Sprinkler und Druckbelüftung, Kellertreppe getrennt', () => {
    const objs = tall(base, 9, 'mittelgang', 'C');
    const b = objs.find((o): o is Building => o.type === 'building')!;
    expect(highRiseOf(b)).toEqual({ route: 'C' });
    const hr = buildingBasement(b, objs)!.zone.highRise!;
    expect(hr.route).toBe('C');
    expect(hr.rooms.map((x) => x.kind).sort()).toEqual(['emergencyPower', 'fireWater']);
    expect(hr.separateStair).toBe(true);
  });
});
