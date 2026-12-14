/** XPlanung-Festsetzungen (Dok. 121 §3.1): Dienstwahl, Nutzungsschablone, Filter „in Kraft“, Zwischenspeicher */
import { beforeEach, describe, expect, it } from 'vitest';
import { clearXplanCache, planLabel, servicesAt, XPLAN_SERVICES, xplanFeaturesNear, zoneValues } from '../src/lib/site/bplanXplan.js';

const line = { type: 'LineString', coordinates: [[11.9661234567, 51.53], [11.967, 51.531]] };
const poly = { type: 'Polygon', coordinates: [[[11.96, 51.53], [11.97, 51.53], [11.97, 51.54], [11.96, 51.53]]] };

function fakeFetch(calls: string[]): typeof fetch {
  return (async (url: string) => {
    calls.push(url);
    const type = /typeNames=xplan:(\w+)/.exec(url)?.[1];
    const features =
      type === 'BP_Plan'
        ? [{ properties: { name: 'Plan A', rechtsstand: '4000' }, geometry: poly }, { properties: { name: 'Alt', rechtsstand: '5000' }, geometry: poly }, { properties: { name: 'Hamburg', rechtsstand: '3000', xpRechtsstand: 'Satzung' }, geometry: poly }, { properties: { name: 'Entwurf', rechtsstand: '2000' }, geometry: poly }, { properties: { name: 'Bayern', xpRechtsstand: 'In Kraft getreten' }, geometry: poly }]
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

  it('wählt die Dienste nach Lage: Land, Stadt und DiPlanung', () => {
    const ids = (at: [number, number]) => servicesAt(at).map((s) => s.id);
    expect(ids([11.97, 51.48])).toContain('st');
    expect(ids([9.43, 54.78])).toEqual(['sh']);
    // Hamburg nur über DiPlanung Hamburg, nicht über Schleswig-Holstein oder Niedersachsen
    expect(ids([10.0, 53.55])).toEqual(['hh']);
    expect(ids([8.8, 53.07])).toEqual(['hb']);
    expect(ids([7.85, 47.99])).toEqual(['fr', 'dp-bw']);
    expect(ids([11.58, 48.14])).toEqual(['dp-by']);
    expect(ids([13.06, 52.4])).toContain('dp-bb');
    expect(ids([13.4, 52.52])).toEqual(['dp-be']);
    expect(ids([4.9, 52.37])).toEqual([]);
    expect(new Set(XPLAN_SERVICES.map((s) => s.id)).size).toBe(XPLAN_SERVICES.length);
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
    const st = XPLAN_SERVICES.filter((x) => x.id === 'st');
    const r = await xplanFeaturesNear([11.966, 51.53], { fetch: fakeFetch(calls), services: st });
    expect(calls).toHaveLength(6);
    expect(r.service?.id).toBe('st');
    expect(r.plans).toEqual(['Plan A', 'Hamburg', 'Bayern']);
    expect(r.features.map((f) => f.kind).sort()).toEqual(['boundary', 'scope', 'scope', 'scope', 'zone']);
    expect((r.features.find((f) => f.kind === 'boundary')!.geometry.coordinates as number[][])[0]).toEqual([11.9661235, 51.53]);
    expect(r.features.find((f) => f.kind === 'zone')!.zone).toMatchObject({ name: 'WA 2', landUse: 'WA', grz: 0.4, buildingMode: 'closed' });
    // zweiter Aufruf aus dem Zwischenspeicher
    await xplanFeaturesNear([11.966, 51.53], { fetch: fakeFetch(calls), services: st });
    expect(calls).toHaveLength(6);
  });

  it('ohne Dienst an der Stelle: leer, ohne Anfrage', async () => {
    const calls: string[] = [];
    expect(await xplanFeaturesNear([4.9, 52.37], { fetch: fakeFetch(calls) })).toEqual({ service: null, plans: [], features: [] });
    expect(calls).toHaveLength(0);
  });

  it('wirft, wenn keine Objektart antwortet', async () => {
    const fail = (async () => new Response('x', { status: 503 })) as unknown as typeof fetch;
    await expect(xplanFeaturesNear([11.966, 51.53], { fetch: fail })).rejects.toThrow();
  });

  it('fragt nur Dienste mit Plan im Rechteck weiter und führt mehrere zusammen', async () => {
    const calls: string[] = [];
    const base = fakeFetch(calls);
    // Dienst „leer“ hat keinen Plan: nur die Vorabfrage; Steuerzeichen im Text werden geduldet
    const f = (async (url: string) => (url.startsWith('https://leer.') ? new Response('{"features":[]}') : url.includes('BP_Plan') ? new Response('{"features":[{"properties":{"name":"Plan\u0001A","rechtsstand":"4000"},"geometry":' + JSON.stringify(poly) + '}]}') : base(url))) as typeof fetch;
    const svc = (id: string) => ({ id, name: id, url: `https://${id}.example/wfs`, bounds: [11, 51, 12, 52] as const });
    const r = await xplanFeaturesNear([11.966, 51.53], { fetch: f, services: [svc('leer'), svc('voll')] });
    expect(calls.filter((u) => u.startsWith('https://leer.'))).toHaveLength(0);
    expect(calls.filter((u) => u.startsWith('https://voll.'))).toHaveLength(5);
    expect(r.service).toEqual({ id: 'voll', name: 'voll' });
    expect(r.plans).toEqual(['Plan A']);
  });
});
