// Untergeschosse im Schritt „Grundrisse“ (Nutzer 20.11.2026): UG nur mit Tiefgarage, Kerne an der Lage des EG,
// Stellplätze aus der Engine, Kellerabteile je Wohnung, Gebäude ohne UG unverändert.
import { describe, expect, it, vi } from 'vitest';

// Generierung einer Zone mit Tiefgarage dauert mit der Aufstellungssuche einige Sekunden (parallel länger)
// 90 s: schmale Restflächen zählen seit 09.12.2026 nicht mehr als Nebenraum, der Bedarf braucht eine Tauschrunde mehr
vi.setConfig({ testTimeout: 90_000 });
import { basementLevels, basementPlan } from './basementPlan';
import { extractFloor, ringArea, unitFloors } from './floorPlan';
import { plannedGarageLayout, plannedGarageLevels } from './parkingLayout';
import polygonClipping from 'polygon-clipping';
import { floorPlanFiles } from '../export/dxfPlan';
import { attribValues, entitiesOn, scanDxf } from '../export/dxfScan';
import { asciiText } from '../export/dxfWriter';
import { formatNumber } from '../util/math';
import { computeScenarioStatistics } from './statistics';
import type { BuildingObject, ParkingObject, PlotraObject } from '../types';

const rect = (w: number, h: number) => [
  { x: -w / 2, y: -h / 2 },
  { x: w / 2, y: -h / 2 },
  { x: w / 2, y: h / 2 },
  { x: -w / 2, y: h / 2 }
];

async function generate(parkingSolution: string[], position = { x: 0, y: 0 }): Promise<PlotraObject[]> {
  const eng = await import('@plotra/engine');
  const zone = {
    id: 'zone-ug',
    type: 'zone',
    footprint: { type: 'polygon', polygon: rect(80, 60) },
    transformation: { position, rotation: 0 },
    properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Zone' }
  };
  const r = eng.generateOnParcel({ generativeZone: zone as never, inputs: { plannedParking: true, parkingSolution, targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as never, plotraObjects: [], seed: 7 });
  return r.plotraObjects as unknown as PlotraObject[];
}
const key = (r: [number, number][]) => r.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).sort().join(';');

describe('basementPlan', () => {
  it('ein Gebäude über der Tiefgarage hat Untergeschosse mit Kernen an der Lage des EG und den Stellplätzen der Engine', async () => {
    const objs = await generate(['undergroundParking'], { x: 120, y: -40 });
    const garage = objs.find((o): o is ParkingObject => o.type === 'parking' && o.properties.type === 'underground-parking')!;
    expect(garage?.properties.garage).toBeTruthy();
    const buildings = objs.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed');
    // Kellerabteile nur für Wohnungen ohne Abstellraum (properties.cellarUnits, Nutzer 20.11.2026): hier alle Wohnungen
    for (const x of buildings) (x.properties as { cellarUnits?: number }).cellarUnits = 9999;
    const b = buildings.find((x) => basementLevels(x, objs) > 0)!;
    expect(b).toBeTruthy();
    const levels = Math.round(Number(garage.properties.numberOfStoreys));
    expect(basementLevels(b, objs)).toBe(levels);
    const bp = basementPlan(b, objs)!;
    expect(bp.levels).toHaveLength(levels);
    const ug = bp.levels[0]!;
    // Kerne: dieselben Ringe wie im EG
    const eg = extractFloor(b, unitFloors(b)[0]!)!;
    expect(ug.cores.map(key).sort()).toEqual(eg.cores.map(key).sort());
    // Stellplätze: das Layout der Engine; im 1. UG ohne die Nebenraumzone (Engine garageLevels), tiefere UG voll
    const engine = plannedGarageLayout(garage).spots.length;
    // Größenwahl der Generierung rechnet ohne Stützen (Teilläufe), das Ergebnis setzt sie: höchstens 3 % Unterschied (Stützenraster
    // Vorgabe seit 11.12.2026)
    expect(Math.abs(engine - garage.properties.garage!.spotsPerLevel)).toBeLessThanOrEqual(Math.ceil(0.03 * engine));
    const gl = plannedGarageLevels(garage, objs)!;
    const g1 = ug.garages.find((g) => g.id === garage.id)!;
    expect(g1.spots.length).toBe(gl.first.spots.length);
    expect(g1.displaced).toBe(engine - gl.first.spots.length);
    // Nebenräume liegen zuerst in Restflächen (Nutzer 20.11.2026): Plätze weichen nur, wenn die nicht reichen
    expect(g1.displaced).toBeGreaterThanOrEqual(0);
    if (levels > 1) expect(bp.levels[1]!.garages.find((g) => g.id === garage.id)!.spots.length).toBe(engine);
    // Statistik = Plan (Nutzerentscheidung 20.11.2026): Kennzahl der App und der Engine = Summe der UG-Pläne
    const planTotal = bp.levels.reduce((s, l) => s + l.garages.filter((g) => g.id === garage.id).reduce((a, g) => a + g.spots.length, 0), 0);
    expect(planTotal).toBe(gl.spots);
    expect(computeScenarioStatistics(objs as PlotraObject[]).quantities.numberOfParkingSpots).toBe(gl.spots);
    const eng = await import('@plotra/engine');
    expect((eng.computeStatistics(objs as never) as { name: string; value: number }[]).find((x) => x.name === 'UNDERGROUND_PARKING_SPOTS')!.value).toBe(gl.spots);
    // Nebenräume (Nutzer 08.12.2026): je Zonenstück EIN Nebenraum mit Tür zur Schleuse oder zum Treppenraum; Keller (je Wohnung
    // CELLAR_M2), Fahrräder und Technik/HA sind Bedarf an dessen Fläche – früher je Wohnung ein Kellerabteil als eigener Raum
    expect(bp.units).toBeGreaterThan(0);
    const anc = ug.rooms.filter((r) => r.kind === 'ancillary');
    expect(anc.length).toBeGreaterThan(0);
    expect(anc.every((r) => (r.doors ?? []).length > 0 && r.doors!.every((d) => d.to !== 'garage'))).toBe(true);
    expect(bp.cellars.placed).toBeGreaterThan(0);
    expect(bp.cellars.placed).toBeLessThanOrEqual(bp.cellars.needed);
    expect(bp.technical).toBe(true);
    // keine zwei Nebenräume überlappen (Räume sind nicht konvex: Schnittfläche)
    for (let i = 0; i < ug.rooms.length; i++)
      for (let j = i + 1; j < ug.rooms.length; j++) {
        const x = polygonClipping.intersection([ug.rooms[i]!.ring], [ug.rooms[j]!.ring]);
        expect(x.reduce((s0, poly) => s0 + poly.reduce((s1, r, k) => s1 + (k ? -1 : 1) * Math.abs(ringArea(r as [number, number][])), 0), 0)).toBeLessThan(0.05);
      }
    // BGF des 1. UG: mindestens die Tiefgarage
    expect(ug.gfa).toBeGreaterThanOrEqual(Math.abs(ringArea(g1.outline)) - 0.5);
    // DXF: je Untergeschoss eine Datei vor den Wohngeschossen, Klassen ohne Geschossendung; ohne UG-Plan keine
    const files = floorPlanFiles(b, { label: (x) => x, detail: [], basement: bp, ground: null });
    expect(files.slice(0, levels).map((f) => f.tag)).toEqual(Array.from({ length: levels }, (_, i) => `UG${levels - i}`));
    expect(files[levels]!.tag).toBe('EG');
    const ug1 = scanDxf(files.find((f) => f.tag === 'UG1')!.data);
    expect(entitiesOn(ug1, 'LWPOLYLINE', 'A-STELLPLATZ').length).toBeGreaterThan(0);
    expect(entitiesOn(ug1, 'LWPOLYLINE', 'A-KERN').length).toBeGreaterThan(0);
    expect(entitiesOn(ug1, 'LWPOLYLINE', 'A-UMRISS').length).toBeGreaterThan(0);
    // Nebenräume mit Bezeichnung und Fläche (Raumstempel)
    expect(attribValues(ug1, 'NAME')).toContain(asciiText(anc[0]!.label));
    expect(attribValues(ug1, 'FLAECHE')).toContain(asciiText(`${formatNumber(anc[0]!.area, 1)} m²`));
    const plain = floorPlanFiles(b, { label: (x) => x, detail: [], basement: null, ground: null });
    expect(plain.some((f) => f.tag.startsWith('UG'))).toBe(false);
  });

  it('ohne Tiefgarage: ein Keller-UG (Vorgabe, Dok. 96), mit „Keller aus“ kein Untergeschoss', async () => {
    const objs = await generate(['groundParking']);
    const buildings = objs.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed');
    expect(buildings.length).toBeGreaterThan(0);
    for (const b of buildings) {
      expect(basementLevels(b, objs)).toBe(1);
      const bp = basementPlan(b, objs)!;
      expect(bp.levels[0]!.garages).toEqual([]);
      expect(bp.levels[0]!.spots).toBe(0);
      expect(bp.bikes.placed).toBe(0);
      const off = { ...b, properties: { ...b.properties, cellar: false } } as BuildingObject;
      expect(basementLevels(off, objs)).toBe(0);
      expect(basementPlan(off, objs)).toBeNull();
    }
  });
});

describe('UG-Übersicht aller Häuser (basementOverview)', () => {
  // Zeitgrenze: der Generator braucht für diese Zone ohne Straße rund 110 s, der erste UG-Plan weitere 90 s (gemessen 12.12.2026,
  // auf dem Live-Stand c8332252 gleich) – die Vorgabe von 90 s reicht nicht
  it('führt die UG aller Häuser in Weltlage zusammen: jede Tiefgarage einmal, Räume und Kerne aller Häuser', { timeout: 600_000 }, async () => {
    const { basementOverview } = await import('./basementPlan');
    const objs = await generate(['undergroundParking'], { x: 30, y: 10 });
    const buildings = objs.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed' && basementLevels(o, objs) > 0);
    expect(buildings.length).toBeGreaterThan(0);
    const ov = basementOverview(buildings, objs, 1)!;
    expect(ov).toBeTruthy();
    const garages = objs.filter((o) => o.type === 'parking' && (o as ParkingObject).properties.garage);
    expect(ov.garages.length).toBe(garages.length);
    // Räume und Kerne: die Summe der einzelnen Häuser
    const each = buildings.map((b) => basementPlan(b, objs)!.levels[0]!);
    expect(ov.rooms.length).toBe(each.reduce((s, l) => s + l.rooms.length, 0));
    expect(ov.cores.length).toBe(each.reduce((s, l) => s + l.cores.length, 0));
    // Weltlage: die Stellplätze liegen im Umriss der Garage (Welt), nicht im Gebäuderahmen
    const g = garages[0] as ParkingObject;
    const pos = g.transformation.position;
    const gx = g.footprint.type === 'polygon' ? g.footprint.polygon.map((p) => p.x + pos.x) : [];
    const sx = ov.garages[0]!.spots.flatMap((s) => s.map((p) => p[0]));
    expect(Math.min(...sx)).toBeGreaterThanOrEqual(Math.min(...gx) - 0.1);
    expect(Math.max(...sx)).toBeLessThanOrEqual(Math.max(...gx) + 0.1);
  });
});
