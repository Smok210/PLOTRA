/**
 * Scenario statistics. Detailed buildings are aggregated from meshData
 * properties (block-volume → GFA/GIA/footprint/facade, NIA meshes → NIA, apartment meshes → units,
 * staircase meshes → staircases). Basic/volume buildings use the client formulas.
 */
import { DEFAULT_BLOCK_PLAN_CONFIG } from './defaults.js';
import { garageLevels, type MeshesOf } from './basement.js';
import { parkingLayout } from './parking.js';
import { planBlock } from './floorplan.js';
import { add, polygonArea, polylineLength, pointInPolygon, rotate } from './geometry.js';
import { GENERIC_ID, getFamily, getVariant } from './typologies.js';
import { stackAdjustedMeshes, stackedSimpleTotals, stackParts } from './stack.js';
import { fanMatches } from './fan.js';
import { staffelBlocks, staffelFanBuilding } from './staffel.js';
import type { Building, DetailedDetailing, PlotraObject, MeshData, Parking, Statistic, StatisticName, Zone } from './types.js';
import { useRows, type UseRow } from './uses.js';

interface Totals {
  gfa: number;
  gia: number;
  nia: number;
  footprint: number;
  facade: number;
  units: number;
  apartmentNia: number;
  staircases: number;
}

const zero = (): Totals => ({ gfa: 0, gia: 0, nia: 0, footprint: 0, facade: 0, units: 0, apartmentNia: 0, staircases: 0 });

function addMeshes(t: Totals, meshes: MeshData[]): void {
  for (const m of meshes) {
    const p = m.properties;
    switch (p.type) {
      case 'block-volume':
        t.gfa += p.grossFloorArea;
        t.gia += p.grossInternalArea;
        t.footprint += p.footprintArea;
        t.facade += p.facadeArea;
        break;
      case 'NIA':
        t.nia += p.netInternalArea;
        break;
      case 'apartment':
        t.units += 1;
        t.apartmentNia += p.netInternalArea;
        break;
      case 'staircase':
        t.staircases += 1;
        break;
      default:
        break;
    }
  }
}

function footprintArea(b: Building): { area: number; perimeter: number } {
  const fp = b.footprint;
  if (fp.type === 'polygon') {
    let per = 0;
    for (let i = 0; i < fp.polygon.length; i++) {
      const a = fp.polygon[i];
      const c = fp.polygon[(i + 1) % fp.polygon.length];
      per += Math.hypot(c.x - a.x, c.y - a.y);
    }
    return { area: polygonArea(fp.polygon), perimeter: per };
  }
  const L = polylineLength(fp.points);
  // geschlossener Ring: keine Giebel
  const ringClosed = fp.points.length > 3 && Math.hypot(fp.points[0].x - fp.points[fp.points.length - 1].x, fp.points[0].y - fp.points[fp.points.length - 1].y) < 0.05;
  if (fp.widths?.length) {
    // Tiefe je Schenkel: Fläche je Seite mit ihrer Tiefe
    let area = 0;
    for (let i = 0; i + 1 < fp.points.length; i++) area += Math.hypot(fp.points[i + 1].x - fp.points[i].x, fp.points[i + 1].y - fp.points[i].y) * (fp.widths[i] ?? fp.width);
    return { area, perimeter: 2 * L + (ringClosed ? 0 : (fp.widths[0] ?? fp.width) + (fp.widths[fp.points.length - 2] ?? fp.width)) };
  }
  return { area: L * fp.width, perimeter: 2 * L + (ringClosed ? 0 : 2 * fp.width) };
}

/** Recompute meshes for detailed buildings saved without meshDatas (they are stripped on save). */
export function detailedMeshes(b: Building): MeshData[] {
  const det = b.detailing as DetailedDetailing;
  if (det.meshDatas?.length) return det.meshDatas;
  const width = b.footprint.type === 'polyline' ? b.footprint.width : 13;
  const out: MeshData[] = [];
  det.blocks.forEach((bl, i) => {
    const fam = getFamily(bl.typologyId);
    const units = bl.typologyId === GENERIC_ID || !fam ? [] : getVariant(bl.typologyId, bl.variantId).units;
    const plan = planBlock({
      centerline: bl.centerline,
      ...(bl.mitre ? { mitre: bl.mitre } : {}),
      ...(bl.relief?.length ? { relief: bl.relief } : {}),
      width: bl.widths?.[0] ?? width,
      ...(bl.widths?.length ? { widths: bl.widths } : {}),
      typologyId: bl.typologyId,
      units,
      numberOfFloors: bl.numberOfFloors,
      firstFloorHeight: bl.firstFloorHeight,
      floorHeight: bl.floorHeight,
      floorFunctionIds: bl.floorFunctionIds,
      startGable: i === 0,
      endGable: i === det.blocks.length - 1,
      blockIndex: i,
      buildingId: b.id,
      cfg: DEFAULT_BLOCK_PLAN_CONFIG,
      zOffset: bl.zOffset,
      flipped: bl.isFlipped ?? false,
    });
    out.push(...plan.meshDatas);
  });
  return out;
}

/**
 * Dok. 126: Wohnflächen der Wohnungen in Staffelgeschossen, deren Grundriss (noch) nicht übernommen ist (keine `stackPlan`-Meshes) –
 * je Feld der Staffel-Teilung (staffelBlocks) und Staffelgeschoss eine Wohnung. Die Wohnfläche folgt dem Verhältnis von Wohnfläche zu
 * Feldfläche im Geschoss darunter desselben Abschnitts. `meshes`: die Meshes des Gebäudes (mit oder ohne Stapel-Anpassung).
 */
export function staffelUnitAreas(b: Building, meshes: MeshData[]): number[] {
  const d = b.detailing;
  if (d.type !== 'detailed') return [];
  const r = staffelBlocks(b);
  if (!r?.blocks.length) return [];
  const planned = new Set<number>();
  for (const m of meshes)
    if (m.properties.stackPlan) {
      planned.add(m.properties.blockIndex ?? 0);
      for (const j of m.properties.stackCovers ?? []) planned.add(j);
    }
  const rectArea = (f: { rects: { x: number; y: number }[][] }) => f.rects.reduce((a, q) => a + Math.abs(polygonArea(q)), 0);
  const out: number[] = [];
  for (const s of r.blocks) {
    if (planned.has(s.blockIndex)) continue;
    const bl = d.blocks[s.blockIndex];
    if (!bl) continue;
    const floors = s.floors.filter((k) => (bl.floorFunctionIds[k] ?? 'apartments') === 'apartments').length;
    if (!floors) continue;
    const below = Math.min(...s.floors) - 1;
    const regNia = meshes
      .filter((m) => m.properties.type === 'apartment' && !m.properties.stackPlan && (m.properties.blockIndex ?? 0) === s.blockIndex && m.properties.floorIndex === below)
      .reduce((a, m) => a + (m.properties.netInternalArea ?? 0), 0);
    const t = bl.teilung?.fields.length ? bl.teilung : bl.teilung?.alt;
    const regRect = (t?.fields ?? []).reduce((a, f) => a + rectArea(f), 0);
    const k = regNia > 0 && regRect > 0 ? regNia / regRect : 0.8;
    for (const f of s.teilung.fields) for (let n = 0; n < floors; n++) out.push(k * rectArea(f));
  }
  return out;
}

export function buildingTotals(b: Building): Totals {
  const t = zero();
  const d = b.detailing;
  const wall = DEFAULT_BLOCK_PLAN_CONFIG.outerWallThickness;
  if (d.type === 'detailed') {
    const meshes = stackAdjustedMeshes(b, detailedMeshes(b), wall);
    addMeshes(t, meshes);
    // Staffelgeschosse ohne übernommenen Grundriss (Dok. 126): Wohnungen der Staffel-Teilung statt keiner
    const st = staffelUnitAreas(b, meshes);
    t.units += st.length;
    t.apartmentNia += st.reduce((a, x) => a + x, 0);
    return t;
  }
  const fan = d.type === 'basic' && b.footprint.type === 'polygon' && fanMatches(d.fan, b.footprint.polygon) ? d.fan : undefined;
  if (fan?.units.length && d.type === 'basic') {
    // Vieleck-Punkthaus (Dok. 68 §5.3): Wohnungen je Wohngeschoss aus der Fächerteilung; veränderte Stapel-Geschosse ohne Wohnungen
    const s = stackParts(b);
    const aptFloors = d.floors.filter((f, k) => f.functionId === 'apartments' && (!s || s.rotation || !s.parts.some((p) => p.modified && k >= p.floorFrom && k <= p.floorTo))).length;
    t.units += fan.units.length * aptFloors;
    t.apartmentNia += fan.units.reduce((sum, u) => sum + u.netArea, 0) * aptFloors;
    // Staffelgeschoss mit eigener Fächerteilung (Dok. 118, staffelFanBuilding): dessen Wohnungen
    const sf = s && !s.rotation ? staffelFanBuilding(b) : null;
    const sfan = sf && !sf.skipped.length && sf.building.detailing.type === 'basic' ? sf.building.detailing.fan : undefined;
    if (sfan) {
      const n = sf!.floors.filter((k) => d.floors[k]?.functionId === 'apartments').length;
      t.units += sfan.units.length * n;
      t.apartmentNia += sfan.units.reduce((sum, u) => sum + u.netArea, 0) * n;
    }
  }
  const st = stackedSimpleTotals(b, wall);
  if (st) {
    // Geschossstapel (Dok. 68): jedes Geschoss mit seinem Umriss
    t.footprint = st.footprint;
    t.gfa = st.gfa;
    t.gia = st.gia;
    t.nia = st.gfa * (d.type === 'basic' ? d.niaToGfaRatio : 0.79);
    t.facade = st.facade;
    return t;
  }
  const { area, perimeter } = footprintArea(b);
  if (d.type === 'basic') {
    const floors = d.floors.length;
    const height = d.floors.reduce((s, f) => s + f.height, 0);
    t.footprint = area;
    t.gfa = area * floors;
    t.gia = Math.max(0, (area - wall * perimeter) * floors);
    t.nia = t.gfa * d.niaToGfaRatio;
    t.facade = perimeter * height;
  } else {
    const floors = Math.max(1, Math.round(d.height / 3));
    t.footprint = area;
    t.gfa = area * floors;
    t.gia = Math.max(0, (area - wall * perimeter) * floors);
    t.nia = t.gfa * 0.79;
    t.facade = perimeter * d.height;
  }
  return t;
}

const TOOLTIPS: Record<StatisticName, string> = {
  GFA: 'The total area of all floors combined. Including the external and internal walls.',
  GIA: 'The total floor area measured to the internal face of the building envelope.',
  NIA: 'The internal floor area of the living units and the ground floor. Technical shafts and any additional internal walls on the ground floor are unaccounted for.',
  FOOTPRINT_AREA: 'The area covered by buildings on the ground.',
  FACADE_AREA: 'The total area of all exterior walls.',
  NUMBER_OF_APTS: 'The number of apartments.',
  STAIRCASES: 'The number of staircases.',
  FLOOR_AREA_RATIO: 'GFA divided by the site area. The total FAR includes all buildings placed inside a site boundary.',
  SITE_COVERAGE_RATIO: 'Building footprint divided by the site area.',
  GIA_GFA_RATIO: 'GIA divided by GFA.',
  NIA_GFA_RATIO: 'NIA divided by GFA.',
  AVERAGE_UNITS_STAIRCASE_RATIO: 'Average number of units per staircase.',
  AVERAGE_UNIT_SIZE: 'Net internal area of all apartments divided by the number of apartments.',
  PARKING_PER_APARTMENT: 'Number of parking spots per apartment.',
  DEDICATED_PARKING_AREA: 'Total area dedicated to parking.',
  GROUND_PARKING_SPOTS: 'Parking spots in ground parking.',
  PARKING_HOUSE_PARKING_SPOTS: 'Parking spots in parking houses.',
  UNDERGROUND_PARKING_SPOTS: 'Parking spots in underground parking.',
  ELEVATED_COURTYARD_PARKING_SPOTS: 'Parking spots in elevated courtyard parking.',
  PARKING_REQUIRED: 'Required parking spots from the parking ratio (spots per unit) of the generation.',
  PARKING_BALANCE: 'Provided minus required parking spots; negative = shortfall.',
};

const DISPLAY: Record<StatisticName, string> = {
  GFA: 'GFA',
  GIA: 'GIA',
  NIA: 'NIA',
  FOOTPRINT_AREA: 'Footprint',
  FACADE_AREA: 'Facade area',
  NUMBER_OF_APTS: 'Units',
  STAIRCASES: 'Staircases',
  FLOOR_AREA_RATIO: 'FAR',
  SITE_COVERAGE_RATIO: 'SCR',
  GIA_GFA_RATIO: 'GIA/GFA',
  NIA_GFA_RATIO: 'NIA/GFA',
  AVERAGE_UNITS_STAIRCASE_RATIO: 'Units/staircase',
  AVERAGE_UNIT_SIZE: 'Avg. unit size',
  PARKING_PER_APARTMENT: 'Parking ratio',
  DEDICATED_PARKING_AREA: 'Parking area',
  GROUND_PARKING_SPOTS: 'Ground parking spots',
  PARKING_HOUSE_PARKING_SPOTS: 'Parking house spots',
  UNDERGROUND_PARKING_SPOTS: 'Underground parking spots',
  ELEVATED_COURTYARD_PARKING_SPOTS: 'Elevated courtyard parking spots',
  PARKING_REQUIRED: 'Required parking spots',
  PARKING_BALANCE: 'Parking spots provided − required',
};

function stat(name: StatisticName, value: number, unit: string, decimalPlaces: number): Statistic {
  return {
    name,
    displayName: DISPLAY[name],
    value: Math.round(value * 1000) / 1000,
    unit,
    decimalPlaces,
    tooltip: { description: TOOLTIPS[name] },
  };
}

const worldPolygon = (z: { footprint: { type: string; polygon?: { x: number; y: number }[] }; transformation: { position: { x: number; y: number }; rotation: number } }) =>
  (z.footprint.polygon ?? []).map((p) => add(z.transformation.position, rotate(p, z.transformation.rotation ?? 0)));

function parkingSpots(p: Parking, objects: PlotraObject[], meshesOf: MeshesOf): { spots: number; area: number } {
  const fp = p.footprint;
  const area = fp.type === 'polygon' ? polygonArea(fp.polygon) : polylineLength(fp.points) * fp.width;
  const per = p.properties.areaPerParkingSpot;
  const storeys = p.properties.type === 'ground-parking' ? 1 : p.properties.numberOfStoreys ?? 1;
  const pr = p.properties as Parking['properties'] & { spotWidth?: number; spotDepth?: number; aisleWidth?: number; spotAngle?: number; maxSpotsPerRow?: number | null; typology?: string | null };
  // count like the app – ground parking by its spot layout (parking.ts), a planned garage by its garage layout
  if (fp.type === 'polygon') {
    const tr = p.transformation;
    const toW = (q: { x: number; y: number }[]) => q.map((v) => add(tr.position, rotate(v, tr.rotation ?? 0)));
    if (pr.type === 'ground-parking')
      return {
        spots: parkingLayout(toW(fp.polygon), { spotWidth: pr.spotWidth, spotDepth: pr.spotDepth, aisleWidth: pr.aisleWidth, maxSpotsPerRow: pr.maxSpotsPerRow, spotAngle: pr.spotAngle, typology: (pr.typology ?? null) as any }).spotCount,
        area,
      };
    // garage: 1st basement without the cellar zone of the buildings above (basement.ts – the same as the UG plan)
    const gl = pr.garage ? garageLevels(p, objects, meshesOf) : null;
    if (gl) return { spots: gl.spots, area: area * storeys };
  }
  return { spots: per <= 0 ? 0 : (area / per) * storeys, area: area * storeys };
}

/**
 * computeStatistics(objects, siteArea?) – siteArea overrides the sum of site-boundary zones.
 * FAR/SCR/parking ratio are only reported when a site area is known.
 */
/** Gebäude und Grundstücksfläche der Kennzahlen: ohne Grundstücksgrenze zählen die generativen Zonen als Grundstück */
function statBuildings(objects: PlotraObject[], siteArea?: number): { buildings: Building[]; plot: number | undefined } {
  // Without a site boundary the generative zones count as the plot (parcel workflow creates only those)
  const zonesOf = (t: string) => objects.filter((o): o is Zone => o.type === 'zone' && o.properties?.type === t && o.properties?.isVisible !== false);
  const siteBoundaries = zonesOf('site-boundary').length ? zonesOf('site-boundary') : zonesOf('generative-zone');
  let buildings = objects.filter((o): o is Building => o.type === 'building');
  let plot = siteArea;
  if (plot === undefined && siteBoundaries.length) {
    plot = siteBoundaries.reduce((s, z) => s + polygonArea(z.footprint.polygon), 0);
    const polys = siteBoundaries.map(worldPolygon);
    const inside = buildings.filter((b) => polys.some((poly) => pointInPolygon(b.transformation.position, poly)));
    if (inside.length) buildings = inside;
  }
  return { buildings, plot };
}

export function computeStatistics(objects: PlotraObject[], siteArea?: number): Statistic[] {
  const { buildings, plot } = statBuildings(objects, siteArea);
  const t = zero();
  for (const b of buildings) {
    const bt = buildingTotals(b);
    for (const k of Object.keys(t) as (keyof Totals)[]) t[k] += bt[k];
  }
  const parkings = objects.filter((o): o is Parking => o.type === 'parking');
  // meshes recomputed once per building for the cellar zones of the garages (stripped on save)
  const meshMemo = new Map<Building, MeshData[]>();
  const meshesOf = (b: Building) => meshMemo.get(b) ?? meshMemo.set(b, detailedMeshes(b)).get(b)!;
  const spots: Record<string, number> = { 'ground-parking': 0, 'parking-house': 0, 'underground-parking': 0, 'elevated-courtyard-parking': 0 };
  let parkingArea = 0;
  for (const p of parkings) {
    const s = parkingSpots(p, objects, meshesOf);
    spots[p.properties.type] = (spots[p.properties.type] ?? 0) + s.spots;
    parkingArea += s.area;
  }
  const totalSpots = Object.values(spots).reduce((a, b) => a + b, 0);

  const out: Statistic[] = [
    stat('GFA', t.gfa, 'M2', -1),
    stat('GIA', t.gia, 'M2', -1),
    stat('NIA', t.nia, 'M2', -1),
    stat('FOOTPRINT_AREA', t.footprint, 'M2', -1),
    stat('FACADE_AREA', t.facade, 'M2', -1),
    stat('NUMBER_OF_APTS', t.units, 'COUNT', 0),
    stat('STAIRCASES', t.staircases, 'COUNT', 0),
  ];
  if (plot !== undefined && plot > 0) {
    out.push(stat('FLOOR_AREA_RATIO', t.gfa / plot, 'RATIO', 2));
    out.push(stat('SITE_COVERAGE_RATIO', t.footprint / plot, 'RATIO', 2));
  }
  if (t.gfa > 0) {
    out.push(stat('GIA_GFA_RATIO', t.gia / t.gfa, 'RATIO', 2));
    out.push(stat('NIA_GFA_RATIO', t.nia / t.gfa, 'RATIO', 2));
  }
  if (t.staircases > 0) out.push(stat('AVERAGE_UNITS_STAIRCASE_RATIO', t.units / t.staircases, 'RATIO', 1));
  if (t.units > 0) out.push(stat('AVERAGE_UNIT_SIZE', t.apartmentNia / t.units, 'M2', 0));
  if (plot !== undefined && t.units > 0) out.push(stat('PARKING_PER_APARTMENT', totalSpots / t.units, 'RATIO', 2));
  out.push(stat('DEDICATED_PARKING_AREA', parkingArea, 'M2', -1));
  out.push(stat('GROUND_PARKING_SPOTS', spots['ground-parking'], 'COUNT', 0));
  out.push(stat('PARKING_HOUSE_PARKING_SPOTS', spots['parking-house'], 'COUNT', 0));
  out.push(stat('UNDERGROUND_PARKING_SPOTS', spots['underground-parking'], 'COUNT', 0));
  out.push(stat('ELEVATED_COURTYARD_PARKING_SPOTS', spots['elevated-courtyard-parking'], 'COUNT', 0));
  // Target vs. provided (required spots stored by the generator on its parking objects)
  const required = parkings.reduce((s, p) => s + Number((p.properties as { requiredSpots?: number }).requiredSpots ?? 0), 0);
  if (required > 0) {
    out.push(stat('PARKING_REQUIRED', required, 'COUNT', 0));
    out.push(stat('PARKING_BALANCE', totalSpots - required, 'COUNT', 0));
  }
  return out;
}

/**
 * Flächen und Leitgrößen je Nutzung (Dok. 121 §14.1) aus den Kennzahlen je Gebäude (buildingTotals) und den Geschossnutzungen.
 * `params` überschreibt Profilparameter je Nutzung (z. B. { office: { m2PerWorkplace: 10 } }).
 */
export function useBreakdown(objects: PlotraObject[], siteArea?: number, params?: Record<string, Record<string, number>>): UseRow[] {
  const { buildings } = statBuildings(objects, siteArea);
  return useRows(
    buildings.map((b) => {
      const t = buildingTotals(b);
      return { building: b, gfa: t.gfa, nia: t.nia, units: t.units };
    }),
    params,
  );
}
