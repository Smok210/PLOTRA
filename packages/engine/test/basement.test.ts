import { describe, expect, it } from 'vitest';
import { basementBase, buildingBasement, garageLevels, zoneObstacles } from '../src/basement.js';
import { convexOverlap, garageLayout } from '../src/garage.js';
import { computeStatistics, detailedMeshes } from '../src/statistics.js';
import type { Building, Parking, PlotraObject } from '../src/types.js';
import { rect, run } from './helpers.js';

// Nutzerentscheidung 20.11.2026: Stellplatzzahl der Statistik = UG-Plan. Das 1. UG verliert die Plätze unter der
// Nebenraumzone (Kellerabteile, Kellergang, Technik, Fahrradraum an den Kernen); tiefere UG behalten das volle Layout.
const garageOf = (objs: PlotraObject[]) => objs.find((o): o is Parking => o.type === 'parking' && !!(o as Parking).properties.garage)!;
const stat = (objs: PlotraObject[], n: string) => computeStatistics(objs).find((s) => s.name === n)?.value;
const strip = (objs: PlotraObject[]) =>
  objs.map((o) => (o.type === 'building' && o.detailing.type === 'detailed' ? ({ ...o, detailing: { ...o.detailing, meshDatas: undefined } } as unknown as PlotraObject) : o));

describe('Nebenraumzone im 1. UG und Tiefgarage', () => {
  // Blockrand über einer gemeinsamen Tiefgarage wie Neustadt 848/a (zwei Häuser, mehrere Kerne, eine Garage)
  const r = run(rect(80, 60), { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as never);
  const objs = r.result.plotraObjects;
  const p = garageOf(objs);

  it('Statistik = Plan: Kennzahl und Generatormeldung zählen das 1. UG ohne die Nebenraumzone', () => {
    const gl = garageLevels(p, objs)!;
    expect(gl.levels).toBeGreaterThanOrEqual(2);
    expect(gl.obstacles.length).toBeGreaterThan(0);
    expect(gl.displaced).toBeGreaterThan(0);
    expect(gl.spots).toBe(gl.first.spots.length + gl.rest.spots.length * (gl.levels - 1));
    expect(r.stat('UNDERGROUND_PARKING_SPOTS')).toBe(gl.spots);
    const [, got] = r.result.messages.find((m) => /required spots provided/.test(m.message))!.message.match(/(\d+) of (\d+)/)!.map(Number);
    expect(got).toBe(gl.spots);
    expect(r.result.messages.some((m) => m.message === `Parking: ${gl.displaced} spot(s) of the 1st basement give way to the cellar zone.`)).toBe(true);
    // ohne gespeicherte meshDatas (Server) rechnet die Statistik sie nach: dieselbe Zahl
    expect(stat(strip(objs), 'UNDERGROUND_PARKING_SPOTS')).toBe(gl.spots);
  });

  it('kein Stellplatz des 1. UG liegt auf einem Nebenraum, keine Zufahrt läuft hinein', () => {
    const gl = garageLevels(p, objs)!;
    for (const s of gl.first.spots) {
      const back = { x: s[3].x - s[0].x, y: s[3].y - s[0].y };
      const len = Math.hypot(back.x, back.y);
      const a = Math.max(p.properties.aisleWidth ?? 6.5, 5.5);
      const front = [s[0], s[1], { x: s[1].x - (back.x / len) * a, y: s[1].y - (back.y / len) * a }, { x: s[0].x - (back.x / len) * a, y: s[0].y - (back.y / len) * a }];
      for (const o of gl.obstacles) {
        expect(convexOverlap(s, o, 0.01)).toBe(false);
        expect(convexOverlap(front, o, 0.01)).toBe(false);
      }
    }
  });

  it('Mehr-Ebenen-Garage: nur das 1. UG verdrängt, tiefere UG = volles Layout', () => {
    const gl = garageLevels(p, objs)!;
    const tw = (q: { x: number; y: number }[]) => q.map((v) => ({ x: v.x + p.transformation.position.x, y: v.y + p.transformation.position.y }));
    const pr = p.properties;
    const full = garageLayout(tw(p.footprint.type === 'polygon' ? p.footprint.polygon : []), pr.garage!.cores.map(tw), pr.garage!.ramp ? tw(pr.garage!.ramp) : null, pr);
    expect(gl.rest.spots.length).toBe(full.spots.length);
    expect(gl.first.spots.length).toBeLessThan(full.spots.length);
  });

  it('die Nebenraumzone liegt im Gebäude an den Kernen und deckt Kellerabteile je Wohnung', () => {
    const bs = objs.filter((o): o is Building => o.type === 'building');
    const withUg = bs.map((b) => buildingBasement(b, objs)).filter((x) => !!x);
    expect(withUg.length).toBeGreaterThan(0);
    for (const bb of withUg) {
      expect(bb!.zone.cellars.needed).toBe(bb!.units);
      expect(bb!.zone.cellars.placed).toBeGreaterThan(0);
      expect(zoneObstacles(bb!.zone).every((x) => x.kind !== 'cellar')).toBe(true);
    }
    // detailedMeshes (Server) und gespeicherte meshDatas ergeben dieselbe Grundlage
    const b = bs[0]!;
    expect(basementBase(detailedMeshes(b))?.units).toBe(basementBase((b.detailing as { meshDatas?: never }).meshDatas)?.units);
  });

  it('ohne Gebäude darüber: 1. UG = volles Layout (Zahl unverändert)', () => {
    const alone = objs.filter((o) => o.type !== 'building');
    const gl = garageLevels(p, alone)!;
    expect(gl.displaced).toBe(0);
    expect(gl.spots).toBe(gl.rest.spots.length * gl.levels);
    expect(stat(alone, 'UNDERGROUND_PARKING_SPOTS')).toBe(gl.spots);
  });
});

describe('ohne Tiefgarage unverändert', () => {
  it('ebenerdige Stellplätze zählen wie bisher; Gebäude haben kein UG', () => {
    const r = run(rect(120, 80), { plannedParking: true, parkingSolution: ['groundParking'], targetParkingRatio: 0.5, targetFloorAreaRatio: 1.2, setbackRules: { enabled: false } } as never);
    const objs = r.result.plotraObjects;
    expect(objs.some((o) => o.type === 'parking' && (o as Parking).properties.garage)).toBe(false);
    for (const b of objs.filter((o): o is Building => o.type === 'building')) expect(buildingBasement(b, objs)).toBeNull();
    const [, got] = r.result.messages.find((m) => /required spots provided/.test(m.message))!.message.match(/(\d+) of (\d+)/)!.map(Number);
    expect(r.stat('GROUND_PARKING_SPOTS')).toBe(got);
    expect(r.result.messages.some((m) => /cellar zone/.test(m.message))).toBe(false);
  });
});
