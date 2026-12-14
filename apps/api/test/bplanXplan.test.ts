/** XPlanung-Festsetzungen (Dok. 121 §3.1): Dienstwahl, Nutzungsschablone, Filter „in Kraft“, Zwischenspeicher */
import { beforeEach, describe, expect, it } from 'vitest';
import { clearXplanCache, planLabel, serviceAt, xplanFeaturesNear, zoneValues } from '../src/lib/site/bplanXplan.js';

const line = { type: 'LineString', coordinates: [[11.9661234567, 51.53], [11.967, 51.531]] };
const poly = { type: 'Polygon', coordinates: [[[11.96, 51.53], [11.97, 51.53], [11.97, 51.54], [11.96, 51.53]]] };

function fakeFetch(calls: string[]): typeof fetch {
  return (async (url: string) => {
    calls.push(url);
    const type = /typeNames=xplan:(\w+)/.exec(url)?.[1];
    const features =
      type === 'BP_Plan'
        ? [{ properties: { name: 'Plan A', rechtsstand: '4000' }, geometry: poly }, { properties: { name: 'Alt', rechtsstand: '5000' }, geometry: poly }]
        : type === 'BP_BauGrenze'
          ? [{ properties: { xpPlanName: 'Plan A', xpRechtsstand: '4000' }, geometry: line }, { properties: { xpPlanName: 'Alt', xpRechtsstand: '5000' }, geometry: line }]
          : type === 'BP_BaugebietsTeilFlaeche'
            ? [{ properties: { xpPlanName: 'Plan A', besondereArtDerBaulNutzung: '1200', GRZ: '0.4', Zmin: '3', Zmax: '5', bauweise: '2000', aufschrift: 'WA 2' }, geometry: poly }]
            : type === 'BP_BauLinie'
              ? null
              : [];
    if (features === null) return new Response('nope', { status: 500 });
    return new Response(JSON.stringify({ type: 'FeatureCollection', features }), { status: 200 });
  }) as typeof fetch;
}

describe('XPlanung', () => {
  beforeEach(() => clearXplanCache());

  it('wählt den Dienst nach Lage und lässt Hamburg aus dem Rechteck von Schleswig-Holstein', () => {
    expect(serviceAt([11.97, 51.48])?.id).toBe('st');
    expect(serviceAt([9.43, 54.78])?.id).toBe('sh');
    expect(serviceAt([10.0, 53.55])).toBeNull();
    expect(serviceAt([8.8, 53.07])?.id).toBe('hb');
    expect(serviceAt([8.65, 49.87])).toBeNull();
  });

  it('macht Plannamen lesbar', () => {
    expect(planLabel('Wohnbebauung_Sennewitzer_Weg_150020000000_Halle_VE_099')).toBe('Wohnbebauung Sennewitzer Weg (Halle VE 099)');
    expect(planLabel('Bebauungsplan 2417')).toBe('Bebauungsplan 2417');
    expect(planLabel('Am_Park')).toBe('Am Park');
  });

  it('übersetzt die Nutzungsschablone', () => {
    expect(zoneValues({ besondereArtDerBaulNutzung: '1550', GFZ: '2,4', ZZ: '4', bauweise: '1000' })).toEqual({ name: 'MU', landUse: 'MU', gfz: 2.4, storeys: 4, storeysKind: 'mandatory', buildingMode: 'open' });
    expect(zoneValues({ besondereArtDerBaulNutzung: '1200', Zmin: '3', Zmax: '5', aufschrift: 'WA 2' })).toMatchObject({ name: 'WA 2', storeys: 5, storeysMin: 3, storeysKind: 'range' });
    expect(zoneValues({ allgArtDerBaulNutzung: '4000', GRZ: '7' })).toEqual({ name: 'SO', landUse: 'SO' });
    expect(zoneValues({})).toEqual({ name: 'Baugebiet' });
  });

  it('holt die Objektarten, behält nur Pläne in Kraft und rundet die Lage', async () => {
    const calls: string[] = [];
    const r = await xplanFeaturesNear([11.966, 51.53], { fetch: fakeFetch(calls) });
    expect(calls).toHaveLength(6);
    expect(r.service?.id).toBe('st');
    expect(r.plans).toEqual(['Plan A']);
    expect(r.features.map((f) => f.kind).sort()).toEqual(['boundary', 'scope', 'zone']);
    expect((r.features.find((f) => f.kind === 'boundary')!.geometry.coordinates as number[][])[0]).toEqual([11.9661235, 51.53]);
    expect(r.features.find((f) => f.kind === 'zone')!.zone).toMatchObject({ name: 'WA 2', landUse: 'WA', grz: 0.4, buildingMode: 'closed' });
    // zweiter Aufruf aus dem Zwischenspeicher
    await xplanFeaturesNear([11.966, 51.53], { fetch: fakeFetch(calls) });
    expect(calls).toHaveLength(6);
  });

  it('ohne Dienst an der Stelle: leer, ohne Anfrage', async () => {
    const calls: string[] = [];
    expect(await xplanFeaturesNear([8.65, 49.87], { fetch: fakeFetch(calls) })).toEqual({ service: null, plans: [], features: [] });
    expect(calls).toHaveLength(0);
  });

  it('wirft, wenn keine Objektart antwortet', async () => {
    const fail = (async () => new Response('x', { status: 503 })) as unknown as typeof fetch;
    await expect(xplanFeaturesNear([11.966, 51.53], { fetch: fail })).rejects.toThrow();
  });
});
