// Untergeschosse im Schritt „Grundrisse“ (Nutzer 20.11.2026): UG nur mit Tiefgarage, Kerne an der Lage des EG,
// Stellplätze aus der Engine, Kellerabteile je Wohnung, Gebäude ohne UG unverändert.
import { describe, expect, it, vi } from 'vitest';

// Generierung einer Zone mit Tiefgarage dauert mit der Aufstellungssuche einige Sekunden (parallel länger)
vi.setConfig({ testTimeout: 60_000 });
import { basementLevels, basementPlan, CELLAR_M2 } from './basementPlan';
import { extractFloor, ringArea, unitFloors } from './floorPlan';
import { plannedGarageLayout, plannedGarageLevels } from './parkingLayout';
import { convexOverlap } from '@plotra/engine/garage';
import { floorPlanDXF } from '../export/dxf';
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
    expect(engine).toBe(garage.properties.garage!.spotsPerLevel);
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
    // Kellerabteile je Wohnung (Hausregel 4 m²; auf einem weichenden Stellplatz in dessen Breite), Technik beim nächsten Kern
    expect(bp.units).toBeGreaterThan(0);
    const cellars = ug.rooms.filter((r) => r.kind === 'cellar');
    expect(cellars.length).toBe(bp.cellars.placed);
    expect(bp.cellars.placed).toBeGreaterThan(0);
    expect(cellars.every((c) => Math.abs(ringArea(c.ring)) >= CELLAR_M2 - 1e-6)).toBe(true);
    expect(ug.rooms.some((r) => r.kind === 'technical')).toBe(bp.technical);
    // keine zwei Kellerabteile überlappen (genaue Prüfung: Abteile auf schrägen Stellplätzen sind Parallelogramme)
    const V = (r: [number, number][]) => r.map(([x, y]) => ({ x, y }));
    for (let i = 0; i < cellars.length; i++)
      for (let j = i + 1; j < cellars.length; j++) expect(convexOverlap(V(cellars[i]!.ring), V(cellars[j]!.ring), 0.01)).toBe(false);
    // BGF des 1. UG: mindestens die Tiefgarage
    expect(ug.gfa).toBeGreaterThanOrEqual(Math.abs(ringArea(g1.outline)) - 0.5);
    // DXF: Untergeschosse mit eigenen Layern vor den Wohngeschossen; ohne UG-Plan wie bisher
    const dxf = floorPlanDXF(b, 'all', (x) => x, [], bp);
    expect(dxf).toContain('HK_STELLPLAETZE_UG1');
    expect(dxf).toContain('HK_KERNE_UG1');
    // Abteile sind über die ganze Garage durchnummeriert: das erste dieses Gebäudes
    expect(dxf).toContain(`Cellar ${cellars[0]!.no}`);
    expect(dxf).toContain(`HK_UMRISS_UG${levels}`);
    expect(dxf.indexOf('HK_UMRISS_UG1')).toBeLessThan(dxf.indexOf('HK_UMRISS_EG'));
    const plain = floorPlanDXF(b, 'all', (x) => x, [], null);
    expect(plain).not.toContain('_UG1');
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
  it('führt die UG aller Häuser in Weltlage zusammen: jede Tiefgarage einmal, Räume und Kerne aller Häuser', async () => {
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
