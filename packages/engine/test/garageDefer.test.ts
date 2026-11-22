// Tiefgarage als eigener Schritt (22.11.2026): generateOnParcel mit `deferGarage` liefert Gebäude und Garagenaufträge,
// planDeferredGarage plant die Garage danach – dasselbe Ergebnis wie in einem Durchgang.
import { describe, expect, it } from 'vitest';
import { generateOnParcel, planDeferredGarage } from '../src/index.js';
import { makeZone, rect } from './helpers.js';

const inputs = { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as any;
const garageOf = (objs: any[]) => objs.find((o) => o.type === 'parking' && o.properties.type === 'underground-parking');

describe('Tiefgarage nach den Gebäuden', () => {
  it('getrennt geplant = in einem Durchgang (Umriss, Rampe, Ebenen, Meldungen)', () => {
    const req = { generativeZone: makeZone(rect(80, 60)), inputs, plotraObjects: [], seed: 7 };
    const one = generateOnParcel(req);
    const first = generateOnParcel({ ...req, deferGarage: true });
    expect(garageOf(first.plotraObjects)).toBeUndefined();
    expect(first.garageJobs?.length).toBe(1);
    // die Gebäude kommen ohne die Garage, sonst unverändert
    expect(first.plotraObjects.filter((o) => o.type === 'building').map((o) => o.id)).toEqual(one.plotraObjects.filter((o) => o.type === 'building').map((o) => o.id));
    const second = planDeferredGarage({ garageJobs: first.garageJobs as any, plotraObjects: first.plotraObjects });
    const a = garageOf(one.plotraObjects);
    const b = garageOf(second.plotraObjects);
    expect(b.footprint).toEqual(a.footprint);
    expect(b.properties.numberOfStoreys).toBe(a.properties.numberOfStoreys);
    expect(b.properties.garage.spotsPerLevel).toBe(a.properties.garage.spotsPerLevel);
    expect(b.properties.garage.ramp).toEqual(a.properties.garage.ramp);
    expect(b.properties.requiredSpots).toBe(a.properties.requiredSpots);
    const bilanz = (ms: { message: string }[]) => ms.find((m) => /required spots provided/.test(m.message))?.message;
    expect(bilanz(second.messages)).toBe(bilanz(one.messages));
    // Aufträge sind reine Daten (Server ↔ App)
    expect(JSON.parse(JSON.stringify(first.garageJobs))).toEqual(first.garageJobs);
  });
  it('ohne Tiefgarage keine Aufträge', () => {
    const r = generateOnParcel({ generativeZone: makeZone(rect(80, 60)), inputs: { ...inputs, parkingSolution: ['groundParking'] }, plotraObjects: [], deferGarage: true });
    expect(r.garageJobs).toBeUndefined();
  });
});
