// Ground parking layout of a scenario object – the engine's layout, cached per object by its
// footprint, transformation and layout parameters. World (scenario) coordinates.
import { parkingLayout, type ParkingLayout } from '@plotra/engine/parking';
import type { PlotraObject, ParkingObject } from '../types';
import { transformPoints } from '../util/geo';

const EMPTY: ParkingLayout = { markings: [], spotCenters: [], spotCount: 0, hatching: [] };
const cache = new WeakMap<object, { key: string; layout: ParkingLayout }>();

export function groundParkingLayout(o: PlotraObject): ParkingLayout {
  if (o.type !== 'parking' || o.properties.type !== 'ground-parking' || o.footprint.type !== 'polygon') return EMPTY;
  const p = (o as ParkingObject).properties;
  const key = JSON.stringify([o.footprint, o.transformation, p.spotWidth, p.spotDepth, p.aisleWidth, p.maxSpotsPerRow, p.spotAngle, p.typology]);
  const c = cache.get(o);
  if (c?.key === key) return c.layout;
  const layout = parkingLayout(transformPoints(o.footprint.polygon, o.transformation), {
    spotWidth: p.spotWidth,
    spotDepth: p.spotDepth,
    aisleWidth: p.aisleWidth,
    maxSpotsPerRow: p.maxSpotsPerRow,
    spotAngle: p.spotAngle,
    typology: p.typology ?? null
  });
  cache.set(o, { key, layout });
  return layout;
}

// Underground garage planned by the generator: the engine's garage layout of the object's polygon with
// its stored cores and ramp – the same function the generator counted with, so drawing and statistics agree.
import { bendObstacles, garageLayout, garageSizeProps, type GarageLayout } from '@plotra/engine/garage';

const EMPTY_GARAGE: GarageLayout = { spots: [], perimeterLines: [], rampZones: null };
const garageCache = new WeakMap<object, { key: string; layout: GarageLayout }>();

export function plannedGarageLayout(o: PlotraObject): GarageLayout {
  if (o.type !== 'parking' || o.footprint.type !== 'polygon') return EMPTY_GARAGE;
  const p = (o as ParkingObject).properties;
  const g = p.garage;
  if (!g || p.type === 'ground-parking') return EMPTY_GARAGE;
  const key = JSON.stringify([o.footprint, o.transformation, g.cores, g.ramp, g.rampBend ?? null, p.spotWidth, p.spotDepth, p.aisleWidth, p.maxSpotsPerRow, g.angle ?? null, g.arrangement ?? null, g.land ?? null, g.sizeLevel ?? null]);
  const c = garageCache.get(o);
  if (c?.key === key) return c.layout;
  const t = o.transformation;
  const layout = garageLayout(
    transformPoints(o.footprint.polygon, t),
    g.cores.map((k) => transformPoints(k, t)),
    g.ramp ? transformPoints(g.ramp, t) : null,
    { ...garageSizeProps(p), arrangement: g.arrangement ?? null, land: g.land ?? null, maxSpotsPerRow: p.maxSpotsPerRow ?? null, spotAngle: g.angle ?? null },
    bendObstacles({ ramp: g.ramp ? transformPoints(g.ramp, t) : null, rampBend: g.rampBend ? transformPoints(g.rampBend, t) : null })
  );
  garageCache.set(o, { key, layout });
  return layout;
}

// The garage per level (Nutzerentscheidung 20.11.2026: Statistik = UG-Plan): the 1st basement without the cellar zone
// of the buildings above it (engine basement.ts, the same function the server statistics count with), deeper levels
// with the full layout. Count, 3D, UG plan and DXF all read this.
import { garageLevels, isPendingGarage, type GarageLevels } from '@plotra/engine/basement';
import { garageTick } from '../engine/garageJobs.svelte';

const levelsCache = new WeakMap<object, { key: string; levels: GarageLevels | null }>();
const meshIds = new WeakMap<object, number>();
let meshSeq = 0;
const meshId = (m: unknown) => (m && typeof m === 'object' ? (meshIds.get(m) ?? (meshIds.set(m, ++meshSeq), meshSeq)) : 0);

export function plannedGarageLevels(o: PlotraObject, objects: readonly PlotraObject[]): GarageLevels | null {
  if (o.type !== 'parking' || o.footprint.type !== 'polygon') return null;
  const p = (o as ParkingObject).properties;
  if (!p.garage || p.type === 'ground-parking') return null;
  // depends on the garage, the buildings (position, meshes) and the other garages under them (ramps, cores)
  const deps = objects.map((x) =>
    x.type === 'building' && x.detailing.type === 'detailed'
      ? // Keller-, Treppenraum- und Podestangaben aus den Grundrissen ändern die Nebenräume und damit die Stellplätze im 1. UG
        [x.id, x.transformation, meshId(x.detailing.meshDatas), (x.properties as { cellarUnits?: unknown }).cellarUnits ?? null, (x.properties as { planCores?: unknown }).planCores ?? null, (x.properties as { landingEdges?: unknown }).landingEdges ?? null]
      : x.type === 'parking'
        ? [x.id, x.footprint, x.transformation, (x as ParkingObject).properties.garage, (x as ParkingObject).properties.type, (x as ParkingObject).properties.numberOfStoreys, (x as ParkingObject).properties.isVisible, (x as ParkingObject).properties.aisleWidth]
        : null
  );
  // Garagen rechnen im Hintergrund (garageJobs.svelte.ts): ein fertiges Ergebnis lässt Aufrufer neu rechnen; Platzhalter nicht merken
  garageTick();
  const key = JSON.stringify([o.footprint, o.transformation, p.garage, p.spotWidth, p.spotDepth, p.aisleWidth, p.maxSpotsPerRow, p.spotAngle, p.numberOfStoreys, deps]);
  const c = levelsCache.get(o);
  if (c?.key === key) return c.levels;
  const levels = garageLevels(o as never, objects as never);
  if (!isPendingGarage(levels)) levelsCache.set(o, { key, levels });
  return levels;
}

// Straßenkanten der Zonen (properties.streetHalfWidths je Kante, > 0 = Straße) in Weltkoordinaten – die Zufahrt der Tiefgarage
// liegt nur dort (Nutzer 20.11.2026: nie über ein Nachbargrundstück; bevorzugt die Nebenstraße = schmalste Straße)
import type { StreetEdge } from '@plotra/engine/garage';

export function streetEdgesOf(objects: readonly PlotraObject[]): StreetEdge[] {
  const out: StreetEdge[] = [];
  for (const o of objects) {
    if (o.type !== 'zone' || o.footprint.type !== 'polygon') continue;
    const halves = (o.properties as { streetHalfWidths?: number[] }).streetHalfWidths;
    if (!Array.isArray(halves)) continue;
    const P = transformPoints(o.footprint.polygon, o.transformation);
    P.forEach((a, i) => {
      const h = Number(halves[i]) || 0;
      if (h > 0) out.push([a, P[(i + 1) % P.length]!, h]);
    });
  }
  return out;
}
