// Client-Kennzahlen. Detaillierte Gebäude: Summen aus meshDatas-Properties;
// basic/volume: Client-Formeln. Ohne meshDatas (Server entfernt sie beim Speichern) → Näherung aus Blöcken.
import type { BuildingObject, PlotraObject, MeshData, Point2, ZoneObject } from '../types';
import { groundParkingLayout, plannedGarageLevels } from './parkingLayout';
import { stackAdjustedMeshes, stackedSimpleTotals, stackParts } from '@plotra/engine/stack';
import { fanMatches } from '@plotra/engine/fan';
import { staffelFanBuilding } from '@plotra/engine/staffel';
import { useRows, type UseRow } from '@plotra/engine/uses';
import { t } from '../i18n/index.svelte';
import { buildingAttic } from '../scene/attic';
import { footprintPolygon, pointInPolygon, polygonArea, polygonPerimeter, polylineLength, transformPoints, centroid } from '../util/geo';

export const UNIT_TYPES = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'] as const;
const AVG_UNIT_NIA: Record<string, number> = { Studio: 35, '1-bed': 50, '2-bed': 77, '3-bed': 95, '4-bed': 115 };

export interface Totals {
  gfa: number;
  gia: number;
  nia: number;
  apartmentNia: number;
  footprint: number;
  facade: number;
  units: number;
  staircases: number;
  unitsByType: Record<string, number>;
  floors: number[];
  approximate: boolean;
  /** Freisitze aus den Grundrissen (DIN 277 BGF Sonderfall: Balkone und Loggien) und davon Loggien im Umriss (nicht BGF Regelfall) */
  gfaOpen: number;
  gfaRecess: number;
  /** Dachgeschoss (attic.ts): Grundfläche mit lichter Höhe ≥ 1,5 m – in `gfa` enthalten, nicht in der GFZ */
  roofGfa: number;
  /** Dachgeschoss: Wohnfläche nach WoFlV (gewichtet) – in `nia` enthalten */
  roofLiving: number;
}

export interface Areas {
  grossFloorArea: number;
  grossInternalArea: number;
  netInternalArea: number;
  averageUnitSize: number;
  footprintArea: number;
  parkArea: number;
  roadArea: number;
  /** oberirdische Stellplatzflächen (Parkplatz, Parkhaus, Parkdeck); Tiefgaragen stehen in undergroundParkingArea */
  parkingArea: number;
  /**
   * Tiefgaragen (Nutzer 17.12.2026): unterbauen die Fläche, verbrauchen aber keine Freifläche – eine Grünfläche über der TG bleibt
   * Freifläche (oberirdisch bemessen). Zählt zur GRZ II (§ 19 Abs. 4 BauNVO), nicht zur Flächennutzung.
   */
  undergroundParkingArea?: number;
  openArea?: number;
  siteArea?: number;
  /** BGF Regelfall (DIN 277: allseitig umschlossen) = BGF ohne Loggien; BGF Sonderfall = Balkone und Loggien (aus den Grundrissen) */
  grossFloorAreaRegular?: number;
  grossFloorAreaSpecial?: number;
  /** Wohnfläche der Wohnungen (WoFlV, mit Grundrissen: Räume voll, Freisitze anteilig; sonst Näherung der Teilung) */
  livingArea?: number;
  /** Dachgeschoss-BGF (lichte Höhe ≥ 1,5 m), in grossFloorArea enthalten */
  roofStoreyArea?: number;
  /** Dachgeschoss-Wohnfläche (WoFlV), in netInternalArea enthalten */
  roofStoreyLiving?: number;
}
export interface Ratios {
  floorAreaRatio?: number;
  siteCoverageRatio?: number;
  unitsPerStaircase?: number;
  giaGfaRatio?: number;
  niaGfaRatio?: number;
  parkingPerApartment?: number;
}
export interface Quantities {
  numberOfUnits: number;
  numberOfStaircases: number;
  numberOfParkingSpots: number;
  /** required spots (units × parking ratio, set by the generator) – target vs. provided */
  requiredParkingSpots?: number;
  numberOfBuildings: number;
  unitsByType: Record<string, number>;
  averageFloors: number;
}
export interface ScenarioStatistics {
  areas: Areas;
  ratios: Ratios;
  quantities: Quantities;
  buildings: { buildingId: string; gfa: number; nia: number; units: number; floors: number }[];
  /** Flächen und Leitgrößen je Nutzung (Dok. 121 §14.1); Summe der BGF = BGF aller Gebäude */
  uses: UseRow[];
  statisticsZones: { zoneId: string; name: string; type: string; area: number; areas: Areas; ratios: Ratios; quantities: Quantities }[];
  approximate: boolean;
}

const zeroTotals = (): Totals => ({
  gfa: 0,
  gia: 0,
  nia: 0,
  apartmentNia: 0,
  footprint: 0,
  facade: 0,
  units: 0,
  staircases: 0,
  unitsByType: Object.fromEntries(UNIT_TYPES.map((t) => [t, 0])),
  floors: [],
  approximate: false,
  gfaOpen: 0,
  gfaRecess: 0,
  roofGfa: 0,
  roofLiving: 0
});

function addMeshes(t: Totals, meshes: MeshData[]) {
  for (const m of meshes) {
    const p = m.properties ?? ({} as MeshData['properties']);
    switch (p.type) {
      case 'block-volume':
        t.gfa += p.grossFloorArea ?? 0;
        t.gia += p.grossInternalArea ?? 0;
        t.footprint += p.footprintArea ?? 0;
        t.facade += p.facadeArea ?? 0;
        break;
      case 'NIA':
        t.nia += p.netInternalArea ?? 0;
        break;
      case 'apartment':
        t.units += 1;
        t.apartmentNia += p.netInternalArea ?? 0;
        t.gfaOpen += p.openArea ?? 0;
        t.gfaRecess += p.recessArea ?? 0;
        if (p.unitTypeName) t.unitsByType[p.unitTypeName] = (t.unitsByType[p.unitTypeName] ?? 0) + 1;
        break;
      case 'staircase':
        t.staircases += 1;
        break;
    }
  }
}

/** Gesamthöhe eines Gebäudes (m) – für Darstellung/Render. */
export function buildingHeight(b: BuildingObject): number {
  const d = b.detailing;
  if (d.type === 'volume') return d.height;
  if (d.type === 'basic') return d.floors.reduce((s, f) => s + f.height, 0);
  return Math.max(0, ...d.blocks.map((bl) => bl.firstFloorHeight + Math.max(0, bl.numberOfFloors - 1) * bl.floorHeight + (bl.zOffset ?? 0)));
}

export function buildingFloors(b: BuildingObject): number {
  const d = b.detailing;
  if (d.type === 'basic') return d.floors.length;
  if (d.type === 'volume') return Math.max(1, Math.round(d.height / 3));
  return Math.max(0, ...d.blocks.map((bl) => bl.numberOfFloors));
}

/**
 * Kennzahlen eines Gebäudes. Ein genutztes Dachgeschoss (Dach-Option „Dachgeschoss nutzen“, attic.ts) kommt dazu: seine Fläche
 * mit lichter Höhe ≥ 1,5 m zur BGF (gfa, gia), seine Wohnfläche nach WoFlV zur NUF; getrennt in `roofGfa` / `roofLiving`.
 */
export function buildingTotals(b: BuildingObject, outerWall = 0.5, targetShares?: Record<string, number>): Totals {
  const t = buildingTotalsBase(b, outerWall, targetShares);
  const at = buildingAttic(b);
  if (at && at.total.gross > 0) {
    // innerhalb der Außenwände: mit dem Verhältnis der übrigen Geschosse
    const giaRatio = t.gfa > 0 ? Math.min(1, t.gia / t.gfa) : 0.91;
    t.roofGfa = at.total.gross;
    t.roofLiving = at.total.living;
    t.gfa += at.total.gross;
    t.gia += at.total.gross * giaRatio;
    t.nia += at.total.living;
    t.approximate ||= at.approximate;
  }
  return t;
}

function buildingTotalsBase(b: BuildingObject, outerWall = 0.5, targetShares?: Record<string, number>): Totals {
  const t = zeroTotals();
  const poly = footprintPolygon(b.footprint);
  const fpArea = polygonArea(poly);
  const perim = polygonPerimeter(poly);
  const d = b.detailing;
  if (d.type === 'detailed') {
    if (d.meshDatas?.length) {
      // Geschossstapel (Dok. 68): veränderte Geschosse ohne Wohnungen, als Baukörper aus ihren Umrissen
      addMeshes(t, stackAdjustedMeshes(b as any, d.meshDatas as any, outerWall) as unknown as MeshData[]);
    } else {
      const st = stackParts(b as any);
      // Näherung (meshDatas beim Speichern entfernt)
      t.approximate = true;
      const width = b.footprint.type === 'polyline' ? b.footprint.width : 13;
      for (const bl of d.blocks) {
        const len = polylineLength(bl.centerline);
        // Tiefe je Schenkel: Fläche je Segment mit dessen Tiefe
        const fa = bl.widths?.length
          ? bl.centerline.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - bl.centerline[i].x, p.y - bl.centerline[i].y) * (bl.widths![Math.min(i, bl.widths!.length - 1)] ?? width), 0)
          : len * width;
        // Stapel: ab dem ersten veränderten Geschoss zählen die Umrisse der Teile
        const bi = d.blocks.indexOf(bl);
        const fm = st?.firstModified.get(bi);
        const modGfa = fm === undefined ? 0 : st!.parts.filter((p) => p.blockIndex === bi && p.modified).reduce((s2, p) => s2 + polygonArea(p.polygon) * p.floorHeights.length, 0);
        const gfa = fm === undefined ? fa * bl.numberOfFloors : fa * fm + modGfa;
        t.footprint += fa;
        t.gfa += gfa;
        t.gia += gfa * 0.91;
        t.nia += gfa * 0.79;
        t.staircases += 1;
        const keptFloors = fm === undefined ? bl.numberOfFloors : fm;
        const aptFloors = bl.floorFunctionIds.slice(0, keptFloors).filter((f) => f === 'apartments').length || Math.max(0, keptFloors - 1);
        const aptNia = fa * aptFloors * 0.79;
        t.apartmentNia += aptNia;
        const shares = targetShares ?? { Studio: 0, '1-bed': 0.4, '2-bed': 0.4, '3-bed': 0.2, '4-bed': 0 };
        const avg = Object.entries(shares).reduce((s, [k, v]) => s + v * (AVG_UNIT_NIA[k] ?? 70), 0) || 70;
        const units = Math.round(aptNia / avg);
        t.units += units;
        for (const [k, v] of Object.entries(shares)) t.unitsByType[k] = (t.unitsByType[k] ?? 0) + Math.round(units * v);
      }
    }
    t.floors = d.blocks.map((bl) => bl.numberOfFloors);
    if (!t.footprint) t.footprint = fpArea;
    return t;
  }
  const floors = d.type === 'basic' ? d.floors.length : Math.max(1, Math.round(d.height / 3));
  const ratio = d.type === 'basic' ? d.niaToGfaRatio : 0.8;
  if (d.type === 'basic' && d.fan?.units.length && b.footprint.type === 'polygon' && fanMatches(d.fan as any, b.footprint.polygon)) {
    // Vieleck-Punkthaus (Dok. 68 §5.3): Wohnungen je Wohngeschoss aus der Fächerteilung; veränderte Stapel-Geschosse ohne Wohnungen
    const sp = stackParts(b as any);
    const aptFloors = d.floors.filter((f, k) => f.functionId === 'apartments' && (!sp || sp.rotation || !sp.parts.some((p) => p.modified && k >= p.floorFrom && k <= p.floorTo))).length;
    t.units += d.fan.units.length * aptFloors;
    t.apartmentNia += d.fan.units.reduce((s2, u) => s2 + u.netArea, 0) * aptFloors;
    for (const u of d.fan.units) t.unitsByType[u.unitType] = (t.unitsByType[u.unitType] ?? 0) + aptFloors;
    // Staffelgeschoss mit eigener Fächerteilung (Dok. 118, engine staffelFanBuilding): dessen Wohnungen
    const sf = sp && !sp.rotation ? staffelFanBuilding(b as never) : null;
    const sfan = sf && !sf.skipped.length && sf.building.detailing.type === 'basic' ? sf.building.detailing.fan : undefined;
    if (sfan) {
      const n = sf!.floors.filter((k) => d.floors[k]?.functionId === 'apartments').length;
      t.units += sfan.units.length * n;
      t.apartmentNia += sfan.units.reduce((s2, u) => s2 + u.netArea, 0) * n;
      for (const u of sfan.units) t.unitsByType[u.unitType] = (t.unitsByType[u.unitType] ?? 0) + n;
    }
  }
  const st = stackedSimpleTotals(b as any, outerWall);
  if (st) {
    // Geschossstapel (Dok. 68): jedes Geschoss mit seinem Umriss
    t.footprint = st.footprint;
    t.gfa = st.gfa;
    t.gia = st.gia;
    t.nia = st.gfa * ratio;
    t.floors = [floors];
    t.facade = st.facade;
    return t;
  }
  t.footprint = fpArea;
  t.gfa = fpArea * floors; // hgt
  t.gia = Math.max(0, (fpArea - outerWall * perim) * floors); // pgt
  t.nia = t.gfa * ratio; // ggt
  t.floors = [floors];
  t.facade = perim * buildingHeight(b);
  return t;
}

function worldPoly(o: { footprint?: any; transformation: { position: Point2; rotation: number } }): Point2[] {
  return transformPoints(footprintPolygon(o.footprint), o.transformation);
}

function objArea(o: PlotraObject): number {
  if (!('footprint' in o) || !o.footprint) return 0;
  return polygonArea(footprintPolygon(o.footprint));
}

function parkingSpots(o: PlotraObject, objects: readonly PlotraObject[], filter?: (pt: Point2) => boolean): number {
  if (o.type !== 'parking') return 0;
  const area = objArea(o);
  const per = Number(o.properties.areaPerParkingSpot ?? 25);
  // ground parking: the spots of the layout (inside a zone only spots whose centre lies in it)
  if (o.properties.type === 'ground-parking') {
    const l = groundParkingLayout(o);
    return filter ? l.spotCenters.filter((c) => filter(c)).length : l.spotCount;
  }
  // a garage planned by the generator counts the spots of its layout per level (recomputed, so edits of the
  // garage outline update the count); the 1st basement without the cellar zone of the buildings above (= UG plan)
  const gl = o.properties.garage ? plannedGarageLevels(o, objects) : null;
  if (gl) return gl.spots;
  return per <= 0 ? 0 : (area / per) * Number(o.properties.numberOfStoreys ?? 1); // DK – keine Rundung
}

function aggregate(objects: PlotraObject[], plotArea: number | undefined, outerWall: number, filter?: (pt: Point2) => boolean, spotDelta?: (buildingId: string) => number) {
  const totals = zeroTotals();
  const buildings: ScenarioStatistics['buildings'] = [];
  let park = 0;
  let road = 0;
  let parking = 0;
  let underground = 0;
  let spots = 0;
  let required = 0;
  let nBuildings = 0;
  // Nicht-Wohnnutzungen (Dok. 121): ihr Stellplatz-Richtwert wird aus den aktuellen Geschossen neu gerechnet, der beim Generieren
  // gespeicherte Anteil (usesSpots) fällt dafür heraus – so folgt der Bedarf jedem Nutzungswechsel
  const usesBuildings: { building: BuildingObject; gfa: number; nia: number }[] = [];
  for (const o of objects) {
    if (o.properties?.isVisible === false) continue;
    // ground parking in a zone: its spots inside the zone count, regardless of the centroid
    if (filter && o.type === 'parking' && o.properties.type === 'ground-parking') {
      const n = parkingSpots(o, objects, filter);
      if (n > 0) {
        spots += n;
        required += Number(o.properties.requiredSpots ?? 0) - Number(o.properties.usesSpots ?? 0);
      }
      continue;
    }
    const c = 'footprint' in o && o.footprint ? centroid(worldPoly(o as any)) : o.transformation.position;
    if (filter && !filter(c)) continue;
    if (o.type === 'building') {
      const shares = Object.fromEntries((o.targets?.targetUnitDistribution?.targetDistribution ?? []).map((e) => [e.name, e.percentage / 100]));
      const t = buildingTotals(o, outerWall, Object.keys(shares).length ? shares : undefined);
      nBuildings++;
      // Stellplätze im bearbeiteten UG des Hauses (Grundrissblatt, basementModel.ts): Zugang/Abgang gegenüber dem Generator
      spots += spotDelta?.(o.id) ?? 0;
      totals.gfa += t.gfa;
      totals.gia += t.gia;
      totals.nia += t.nia;
      totals.apartmentNia += t.apartmentNia;
      totals.footprint += t.footprint;
      totals.facade += t.facade;
      totals.units += t.units;
      totals.staircases += t.staircases;
      totals.floors.push(...t.floors);
      totals.approximate ||= t.approximate;
      totals.gfaOpen += t.gfaOpen;
      totals.gfaRecess += t.gfaRecess;
      totals.roofGfa += t.roofGfa;
      totals.roofLiving += t.roofLiving;
      for (const [k, v] of Object.entries(t.unitsByType)) totals.unitsByType[k] = (totals.unitsByType[k] ?? 0) + v;
      buildings.push({ buildingId: o.id, gfa: t.gfa, nia: t.nia, units: t.units, floors: Math.max(0, ...t.floors) });
      usesBuildings.push({ building: o, gfa: t.gfa, nia: t.nia });
    } else if (o.type === 'park') park += objArea(o);
    else if (o.type === 'road') {
      const fp = o.footprint;
      road += fp.type === 'polyline' ? polylineLength(fp.points) * fp.width : polygonArea(fp.polygon); // dgt
    } else if (o.type === 'parking') {
      if (o.properties.type === 'underground-parking') underground += objArea(o);
      else parking += objArea(o);
      spots += parkingSpots(o, objects);
      required += Number(o.properties.requiredSpots ?? 0) - Number(o.properties.usesSpots ?? 0);
    }
  }
  const areas: Areas = {
    grossFloorArea: totals.gfa,
    grossInternalArea: totals.gia,
    netInternalArea: totals.nia,
    grossFloorAreaRegular: Math.max(0, totals.gfa - totals.gfaRecess),
    grossFloorAreaSpecial: totals.gfaOpen,
    livingArea: totals.apartmentNia,
    averageUnitSize: totals.units > 0 ? totals.apartmentNia / totals.units : 0, // lgt
    footprintArea: totals.footprint,
    parkArea: park,
    roadArea: road,
    parkingArea: parking,
    ...(underground > 0 ? { undergroundParkingArea: underground } : {}),
    ...(totals.roofGfa > 0 ? { roofStoreyArea: totals.roofGfa, roofStoreyLiving: totals.roofLiving } : {})
  };
  if (plotArea !== undefined) {
    areas.siteArea = plotArea;
    areas.openArea = Math.max(0, plotArea - totals.footprint - road - parking - park); // fgt
  }
  const ratios: Ratios = {
    unitsPerStaircase: totals.staircases > 0 ? totals.units / totals.staircases : undefined, // agt
    giaGfaRatio: totals.gfa > 0 ? totals.gia / totals.gfa : undefined, // sgt
    niaGfaRatio: totals.gfa > 0 ? totals.nia / totals.gfa : undefined // ogt
  };
  if (plotArea && plotArea > 0) {
    // GFZ (§ 20 BauNVO): nur Vollgeschosse – das Dachgeschoss bleibt draußen (Vollgeschoss nach Landesrecht nicht geprüft)
    ratios.floorAreaRatio = (totals.gfa - totals.roofGfa) / plotArea; // vpe
    ratios.siteCoverageRatio = totals.footprint / plotArea; // bpe
    if (totals.units > 0) ratios.parkingPerApartment = spots / totals.units; // ype
  }
  required += Math.ceil(
    useRows(usesBuildings as never)
      .filter((r) => r.use !== 'apartments' && r.use !== 'commercial')
      .reduce((s, r) => s + (r.parking ?? 0), 0)
  );
  const quantities: Quantities = {
    numberOfUnits: totals.units,
    numberOfStaircases: totals.staircases,
    numberOfParkingSpots: spots,
    ...(required > 0 ? { requiredParkingSpots: required } : {}),
    numberOfBuildings: nBuildings,
    unitsByType: totals.unitsByType,
    averageFloors: totals.floors.length ? totals.floors.reduce((a, b) => a + b, 0) / totals.floors.length : 0 // wpe
  };
  return { areas, ratios, quantities, buildings, approximate: totals.approximate };
}

/** Szenario-Statistik inkl. Statistik-Zonen. */
export function computeScenarioStatistics(objects: PlotraObject[], outerWall = 0.5, spotDelta?: (buildingId: string) => number): ScenarioStatistics {
  // without a site boundary the generative zones count as the plot (parcel workflow creates only those)
  const zonesOf = (t: string) => objects.filter((o): o is ZoneObject => o.type === 'zone' && o.properties.type === t && o.properties.isVisible !== false);
  const boundaries = zonesOf('site-boundary').length ? zonesOf('site-boundary') : zonesOf('generative-zone');
  const boundaryPolys = boundaries.map((z) => worldPoly(z));
  const siteArea = boundaries.length ? boundaryPolys.reduce((s, p) => s + polygonArea(p), 0) : undefined;
  // „The total FAR includes all buildings placed inside a site boundary.“
  const inside = boundaryPolys.length ? (pt: Point2) => boundaryPolys.some((p) => pointInPolygon(pt, p)) : undefined;
  const all = aggregate(objects, siteArea, outerWall, undefined, spotDelta);
  if (inside) {
    const within = aggregate(objects, siteArea, outerWall, inside, spotDelta);
    if (within.quantities.numberOfBuildings > 0) {
      all.ratios.floorAreaRatio = (within.areas.grossFloorArea - (within.areas.roofStoreyArea ?? 0)) / siteArea!;
      all.ratios.siteCoverageRatio = within.areas.footprintArea / siteArea!;
    }
  }
  const statisticsZones = objects
    // Ausblendflächen für Google 3D sind keine Planungsflächen
    .filter((o): o is ZoneObject => o.type === 'zone' && o.properties.type !== 'google-clip')
    .map((z) => {
      const poly = worldPoly(z);
      const area = polygonArea(poly);
      const a = aggregate(objects, area, outerWall, (pt) => pointInPolygon(pt, poly), spotDelta);
      return { zoneId: z.id, name: z.properties.name, type: z.properties.type, area, areas: a.areas, ratios: a.ratios, quantities: a.quantities };
    });
  const byId = new Map(objects.map((o) => [o.id, o]));
  const uses = useRows(
    all.buildings.flatMap((x) => {
      const b = byId.get(x.buildingId);
      return b?.type === 'building' ? [{ building: b as never, gfa: x.gfa, nia: x.nia, units: x.units }] : [];
    })
  );
  return { ...all, uses, statisticsZones };
}

export interface StatRow {
  key: string;
  label: string;
  unit?: string;
  value: number | undefined;
  decimals: number;
  description: string;
  indent?: boolean;
  divider?: boolean;
}

/** Anzeige-Zeilen wie im Statistik-Panel. */
/**
 * Terms after DIN 277 / BauNVO; values are the same, only names and descriptions change.
 * English source texts (translated with `t()` in `statRows`); the abbreviations BGF/NUF/GFZ/GRZ are the DIN terms.
 */
const DIN: Record<string, [string, string]> = {
  GFA: ['BGF [m²]', 'Gross floor area (DIN 277): sum of all floor areas incl. external and internal walls. Equals the GFA here.'],
  GFA_REGULAR: ['BGF regular case (R) [m²]', 'Regular case (DIN 277): floor areas enclosed on all sides up to full height. The BGF without loggias.'],
  GFA_SPECIAL: ['BGF special case (S) [m²]', 'Special case (DIN 277): floor areas not enclosed on all sides – balconies and loggias from the floor plans. Balconies are not part of the BGF above; without floor plans the value is 0.'],
  LIVING_AREA: ['Living area (WoFlV) [m²]', 'Living area of the apartments. With floor plans according to WoFlV: rooms in full, balconies and loggias with their share (usually a quarter); otherwise approximated from the division.'],
  GIA: ['BGF excl. external walls [m²]', 'Area within the external walls (incl. internal walls). Not a DIN 277 term of its own; ≈ NRF + internal walls.'],
  NIA: ['NUF [m²]', 'Usable floor area (≈ DIN 277): residential and commercial areas without circulation and technical areas. Approximated from the unit layouts, not a living area according to WoFlV.'],
  AVERAGE_UNIT_SIZE: ['Avg. unit size [m²]', 'Average usable floor area per unit (commercial areas excluded).'],
  FOOTPRINT_AREA: ['Built-up area [m²]', 'Ground area of the buildings (basis of the site coverage ratio, § 19 BauNVO).'],
  PARK_AREA: ['Green area [m²]', 'Area of the parks.'],
  ROAD_AREA: ['Traffic area [m²]', 'Road length × road width.'],
  DEDICATED_PARKING_AREA: ['Parking area [m²]', 'Area of the parking objects.'],
  FLOOR_AREA_RATIO: ['GFZ', 'Floor area ratio (§ 20 BauNVO): floor area / site area. Here from the BGF of all full storeys.'],
  ROOF_STOREY: ['Roof storey BGF [m²]', 'Roof storey: floor area with a clear height of at least 1.5 m. Included in the BGF; not in the GFZ, because whether it is a full storey under state law (Vollgeschoss) is not checked.'],
  ROOF_STOREY_LIVING: ['Roof storey living area (WoFlV) [m²]', 'Living area of the roof storey according to § 4 WoFlV: clear height from 2 m in full, 1–2 m by half, below 1 m not at all; minus walls and stairs. Included in the NUF.'],
  SITE_COVERAGE_RATIO: ['GRZ', 'Site coverage ratio (§ 19 BauNVO): built-up area / site area (without ancillary structures/underground garage).'],
  AVERAGE_UNITS_STAIRCASE_RATIO: ['Units per staircase', 'Residential units per circulation core.'],
  GIA_GFA_RATIO: ['Internal area / BGF [%]', 'Share of the area within the external walls in the BGF.'],
  NIA_GFA_RATIO: ['NUF / BGF [%]', 'Space efficiency: share of the usable floor area in the BGF.'],
  PARKING_PER_APARTMENT: ['Parking ratio', 'Parking spots per residential unit (requires a site boundary).'],
  NUMBER_OF_APTS: ['Residential units', 'Number of apartments.'],
  STAIRCASES: ['Staircases', 'Number of circulation cores.'],
  PARKING_SPOTS: ['Parking spots', 'Number of parking spots.']
};

export type StatNorm = 'din' | 'intl';

export function statRows(s: Pick<ScenarioStatistics, 'areas' | 'ratios' | 'quantities'>, norm: StatNorm = 'intl') {
  const rows = statRowsIntl(s);
  // Translated here (called from `$derived` / at export time), so both norms follow the UI language.
  const tr = (r: StatRow): StatRow => {
    const d = norm === 'din' ? DIN[r.key] : undefined;
    if (d) return { ...r, label: t(d[0]), description: t(d[1]) };
    const type = r.key.startsWith('NUM_') ? r.key.slice(4) : null;
    if (type) return { ...r, label: t(type), description: t('Number of {type} apartments.', { type: t(type) }) };
    return { ...r, label: t(r.label), description: t(r.description) };
  };
  return { areas: rows.areas.map(tr), ratios: rows.ratios.map(tr), quantities: rows.quantities.map(tr) };
}

function statRowsIntl(s: Pick<ScenarioStatistics, 'areas' | 'ratios' | 'quantities'>) {
  const a = s.areas;
  const r = s.ratios;
  const q = s.quantities;
  const pct = (v?: number) => (v === undefined ? undefined : v * 100);
  const areas: StatRow[] = [
    { key: 'GFA', label: 'GFA [m²]', value: a.grossFloorArea, decimals: -1, description: 'The total area of all floors combined. Including the external and internal walls.' },
    ...(a.grossFloorAreaRegular !== undefined
      ? [
          { key: 'GFA_REGULAR', label: 'GFA regular case (R) [m²]', value: a.grossFloorAreaRegular, decimals: -1, description: 'Gross floor area that is enclosed on all sides (DIN 277 regular case): the GFA without loggias.', indent: true },
          { key: 'GFA_SPECIAL', label: 'GFA special case (S) [m²]', value: a.grossFloorAreaSpecial ?? 0, decimals: -1, description: 'Areas that are not enclosed on all sides (DIN 277 special case): balconies and loggias from the floor plans. Balconies are not part of the GFA above; without floor plans the value is 0.', indent: true }
        ]
      : []),
    { key: 'GIA', label: 'GIA [m²]', value: a.grossInternalArea, decimals: -1, description: 'Gross internal area, measured to the internal face of the building envelope.' },
    { key: 'NIA', label: 'NIA [m²]', value: a.netInternalArea, decimals: -1, description: 'Internal floor area of the living units and the ground floor. Technical shafts and any additional internal walls on the ground floor are unaccounted for.' },
    ...(a.roofStoreyArea
      ? [
          { key: 'ROOF_STOREY', label: 'Roof storey [m²]', value: a.roofStoreyArea, decimals: -1, description: 'Usable roof storey: floor area with a clear height of at least 1.5 m. Included in the GFA, not in the FAR (full storeys are not checked).', indent: true },
          { key: 'ROOF_STOREY_LIVING', label: 'Roof storey living area [m²]', value: a.roofStoreyLiving ?? 0, decimals: -1, description: 'Living area of the roof storey according to WoFlV: clear height from 2 m in full, 1–2 m by half; minus walls and stairs. Included in the NIA.', indent: true }
        ]
      : []),
    ...(a.livingArea !== undefined ? [{ key: 'LIVING_AREA', label: 'Living area [m²]', value: a.livingArea, decimals: -1, description: 'Living area of the apartments. With floor plans according to WoFlV: rooms in full, balconies and loggias with their share (usually a quarter); otherwise approximated from the division.' }] : []),
    { key: 'AVERAGE_UNIT_SIZE', label: 'Avg. unit size [m²]', value: a.averageUnitSize, decimals: 0, description: 'Average net internal area of the apartments (commercial areas excluded).', divider: true },
    { key: 'FOOTPRINT_AREA', label: 'Footprint area [m²]', value: a.footprintArea, decimals: 0, description: 'Ground area covered by buildings.' },
    { key: 'PARK_AREA', label: 'Park area [m²]', value: a.parkArea, decimals: 0, description: 'Total area of parks.' },
    { key: 'ROAD_AREA', label: 'Road area [m²]', value: a.roadArea, decimals: 0, description: 'Road length multiplied by road width.' },
    { key: 'DEDICATED_PARKING_AREA', label: 'Parking coverage [m²]', value: a.parkingArea, decimals: 0, description: 'Area covered by parking objects.' }
  ];
  const ratios: StatRow[] = [
    { key: 'FLOOR_AREA_RATIO', label: 'FAR', value: r.floorAreaRatio, decimals: 2, description: 'GFA divided by site area. The total FAR includes all buildings placed inside a site boundary.' },
    { key: 'SITE_COVERAGE_RATIO', label: 'SCR', value: r.siteCoverageRatio, decimals: 2, description: 'Footprint area divided by site area.' },
    { key: 'AVERAGE_UNITS_STAIRCASE_RATIO', label: 'Units / Circulation core', value: r.unitsPerStaircase ?? 0, decimals: 1, description: 'Number of units per circulation core.', divider: true },
    { key: 'GIA_GFA_RATIO', label: 'GIA / GFA [%]', value: pct(r.giaGfaRatio) ?? 0, decimals: 1, description: 'Share of the GFA that is internal area.' },
    { key: 'NIA_GFA_RATIO', label: 'NIA / GFA [%]', value: pct(r.niaGfaRatio) ?? 0, decimals: 1, description: 'Efficiency: share of the GFA that is net internal area.' },
    { key: 'PARKING_PER_APARTMENT', label: 'Parking ratio', value: r.parkingPerApartment, decimals: 2, description: 'Parking spots per unit (requires a site boundary).' }
  ].filter((x) => x.value !== undefined || x.key === 'AVERAGE_UNITS_STAIRCASE_RATIO') as StatRow[];
  const quantities: StatRow[] = [
    { key: 'NUMBER_OF_APTS', label: 'Units', value: q.numberOfUnits, decimals: 0, description: 'Number of apartments.' },
    ...UNIT_TYPES.map((t) => ({ key: `NUM_${t}`, label: t, value: q.unitsByType[t] ?? 0, decimals: 0, description: `Number of ${t} apartments.`, indent: true })),
    { key: 'STAIRCASES', label: 'Circulation cores', value: q.numberOfStaircases, decimals: 0, description: 'Number of staircases / circulation cores.', divider: true },
    { key: 'PARKING_SPOTS', label: 'Parking spots', value: q.numberOfParkingSpots, decimals: 0, description: 'Number of parking spots.' },
    // target vs. provided (required = units × parking ratio of the generation)
    ...(q.requiredParkingSpots
      ? [
          { key: 'PARKING_REQUIRED', label: 'Required parking spots', value: q.requiredParkingSpots, decimals: 0, description: 'Required spots from the parking ratio (spots per unit) of the generation.', indent: true },
          {
            key: 'PARKING_BALANCE',
            label: 'Parking balance',
            value: Math.round(q.numberOfParkingSpots) - q.requiredParkingSpots,
            decimals: 0,
            description: 'Provided minus required parking spots; negative = shortfall.',
            indent: true
          }
        ]
      : [])
  ];
  return { areas, ratios, quantities };
}

// ---------------------------------------------------------------------------
// Unit mix compliance ("Unit mix compliance … % matching")

export interface MixRow {
  type: string;
  /** target share 0…1 */
  target: number;
  /** actual share 0…1 */
  actual: number;
  count: number;
}

export interface MixCompliance {
  /** Σ min(target, actual) over the unit types, 0…1 (1 = exact mix) */
  compliance: number;
  total: number;
  rows: MixRow[];
}

/** Compare the unit counts with a target distribution (percentages per unit type name). */
export function mixCompliance(unitsByType: Record<string, number>, target: { name: string; percentage: number }[]): MixCompliance {
  const sumT = target.reduce((s, e) => s + Math.max(0, e.percentage), 0) || 1;
  const tShare = new Map(target.map((e) => [e.name, Math.max(0, e.percentage) / sumT]));
  const total = UNIT_TYPES.reduce((s, u) => s + (unitsByType[u] ?? 0), 0);
  const rows: MixRow[] = UNIT_TYPES.map((u) => ({ type: u, target: tShare.get(u) ?? 0, actual: total ? (unitsByType[u] ?? 0) / total : 0, count: unitsByType[u] ?? 0 })).filter(
    (r) => r.target > 0 || r.count > 0
  );
  const compliance = total ? rows.reduce((s, r) => s + Math.min(r.target, r.actual), 0) : 0;
  return { compliance, total, rows };
}
