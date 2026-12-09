/**
 * Merkspeicher der Tiefgarage über Aufrufe hinweg (Performance 09.12.2026): beim Speichern kommen die Objekte jedes Mal neu
 * eingelesen an. Dieselbe Garage (gleiche Eingaben) rechnet nicht neu, eine geänderte Geschosszahl oder ein geänderter
 * Stellplatzbedarf schon – beide bestimmen, wie viele Plätze das 1. UG behalten muss.
 */
import { describe, expect, it } from 'vitest';
import { garageRooms } from '../src/basement.js';
import type { Parking, PlotraObject } from '../src/types.js';
import { rect, run } from './helpers.js';

const garageOf = (objs: PlotraObject[]) => objs.find((o): o is Parking => o.type === 'parking' && !!(o as Parking).properties.garage)!;

describe('Tiefgarage: Merkspeicher über Speichervorgänge', () => {
  const r = run(rect(80, 60), { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as never);
  const json = JSON.stringify(r.result.plotraObjects);
  const fresh = () => JSON.parse(json) as PlotraObject[];

  it('frisch eingelesen, gleiche Garage: dasselbe Ergebnis ohne neue Rechnung', () => {
    const a = fresh(), b = fresh();
    const ra = garageRooms(garageOf(a), a);
    const t = performance.now();
    const rb = garageRooms(garageOf(b), b);
    expect(rb).toBe(ra);
    expect(performance.now() - t).toBeLessThan(1000);
  });

  it('andere Geschosszahl oder anderer Stellplatzbedarf: neu gerechnet, gleich wie ohne Merkspeicher', () => {
    const a = fresh();
    const ra = garageRooms(garageOf(a), a);
    const b = fresh();
    const pb = garageOf(b);
    pb.properties.numberOfStoreys = (pb.properties.numberOfStoreys ?? 1) + 1;
    const rb = garageRooms(pb, b);
    expect(rb).not.toBe(ra);
    const c = fresh();
    const pc = garageOf(c);
    (pc.properties as { requiredSpots?: number }).requiredSpots = 5;
    expect(garageRooms(pc, c)).not.toBe(ra);
    // ein zweites Mal mit der geänderten Geschosszahl: wieder dasselbe Ergebnis
    const d = fresh();
    garageOf(d).properties.numberOfStoreys = pb.properties.numberOfStoreys;
    expect(garageRooms(garageOf(d), d)).toBe(rb);
  });
});
