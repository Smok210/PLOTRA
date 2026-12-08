// Stellplatzregel am Standort: welche Satzung bzw. welches Landesrecht gilt (Gemeinde über den Amtlichen Gemeindeschlüssel der
// BKG-Verwaltungsgebiete, regionKeys.ts) und welche ÖPNV-Bedingungen von Zonen und Minderungen der Standort erfüllt (Haltestellen
// und Abfahrten aus der Fahrplandatei, gtfs.ts). Die Regeln und die Rechnung stehen in @plotra/engine (parkingRules, parkingDemand).
//
// Abfahrten je Stunde und Richtung: Fahrten werktags 7–9 Uhr an der Station (beide Richtungen in einer Station zusammengefasst),
// geteilt durch 2 Stunden und 2 Richtungen. An Endhaltestellen und Stationen mit mehreren Linien ist das eine Näherung – der
// Vorschlag ist orientierend, maßgeblich sind Satzung und Auskunft der Bauaufsicht.
import { suggestChoices, type ParkingChoices, type ParkingRule, type TransitMode, type TransitStop } from '@plotra/engine/parkingDemand';
import { parkingRulesFor } from '@plotra/engine/parkingRules';
import type { Ctx } from '../../context.js';
import { toLocal, type LonLat, type Point2 } from '../geo.js';
import { statesNear, type StateCode } from '../germanStates.js';
import { gtfsDbPath, gtfsDepartures, gtfsInfo, gtfsStationsAround, GTFS_SOURCE_NAME, GTFS_WINDOW_HOURS } from './gtfs.js';
import { regionKeysAt, type RegionKeys } from './regionKeys.js';
import { resolvePlot, type SitePlot } from './siteMap.js';
import type { SiteDeps } from './types.js';

/** Haltestellen bis zu dieser Luftlinie vom Grundstücksrand (m) – größer als jede Entfernung in den Regeln */
export const PARKING_TRANSIT_RADIUS_M = 1000;
const MAX_STOPS = 40;

export interface ParkingSite {
  /** Gemeinde am Grundstück; null, wenn der Dienst nicht antwortet oder der Standort außerhalb Deutschlands liegt */
  region: Pick<RegionKeys, 'ags' | 'name'> | null;
  land: StateCode | null;
  /** Regeln in der Reihenfolge ihrer Geltung: Satzung der Gemeinde, Landesrecht, Planungswert */
  rules: ParkingRule[];
  /** Vorschlag je Regel aus dem Standort */
  suggestions: Record<string, { choices: ParkingChoices; met: Record<string, TransitStop>; possible: string[] }>;
  transit: { stops: TransitStop[]; source: string; refDate: string } | null;
}

function distToRing(p: Point2, ring: readonly Point2[]): number {
  let inside = false;
  let d = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]!;
    const b = ring[i]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    const abx = b.x - a.x, aby = b.y - a.y;
    const l2 = abx * abx + aby * aby;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2)) : 0;
    d = Math.min(d, Math.hypot(p.x - a.x - abx * t, p.y - a.y - aby * t));
  }
  return inside ? 0 : d;
}

/** Haltestellen um das Grundstück mit Abfahrten je Stunde und Richtung nach Verkehrsmittel; null ohne Fahrplandatei */
export function parkingTransit(gtfsFile: string, plot: Pick<SitePlot, 'plot' | 'origin'>): ParkingSite['transit'] {
  const info = gtfsInfo(gtfsFile);
  if (!info) return null;
  const ring = plot.plot.map((p) => toLocal(p, plot.origin));
  const reach = Math.max(...ring.map((p) => Math.hypot(p.x, p.y))) + PARKING_TRANSIT_RADIUS_M;
  const near = (gtfsStationsAround(gtfsFile, plot.origin, reach) ?? [])
    .map((s) => ({ s, distM: distToRing(toLocal([s.lon, s.lat], plot.origin), ring) }))
    .filter((x) => x.distM <= PARKING_TRANSIT_RADIUS_M)
    .sort((a, b) => a.distM - b.distM)
    .slice(0, MAX_STOPS);
  const stops: TransitStop[] = [];
  for (const { s, distM } of near) {
    const perHour: Partial<Record<TransitMode, number>> = {};
    for (const d of gtfsDepartures(gtfsFile, [s.id])) perHour[d.mode] = (perHour[d.mode] ?? 0) + 1 / (GTFS_WINDOW_HOURS * 2);
    if (!Object.keys(perHour).length) continue;
    for (const k of Object.keys(perHour) as TransitMode[]) perHour[k] = Math.round(perHour[k]! * 10) / 10;
    stops.push({ ...(s.name ? { name: s.name } : {}), distM: Math.round(distM), perHour });
  }
  return { stops, source: GTFS_SOURCE_NAME, refDate: info.refDate };
}

const DEFAULT_DEPS: SiteDeps = { fetch: (url, init) => fetch(url, init), timeoutMs: 12_000 };
let depsOverride: SiteDeps | undefined;
/** Nur für Tests: eingespielte Antworten statt des Live-Dienstes */
export function setParkingSiteDeps(d: SiteDeps | undefined): void {
  depsOverride = d;
  regionCache.clear();
}

// Gemeinde je Abfragepunkt (auf ~10 m gerundet): ändert sich nicht, der Dienst wird je Standort einmal gefragt
const regionCache = new Map<string, RegionKeys | null>();

async function regionAt(ctx: Ctx, at: LonLat): Promise<RegionKeys | null> {
  const key = `${at[0].toFixed(4)},${at[1].toFixed(4)}`;
  if (regionCache.has(key)) return regionCache.get(key)!;
  if (ctx.cfg.offlineLayers && !depsOverride) return null;
  try {
    const r = await regionKeysAt(depsOverride ?? DEFAULT_DEPS, at);
    if (regionCache.size > 500) regionCache.clear();
    regionCache.set(key, r);
    return r;
  } catch (e) {
    console.warn('[api] parking site: VG250 failed', String((e as Error)?.message ?? e).slice(0, 160));
    return null;
  }
}

/** Bundesland aus dem Gemeindeschlüssel (erste zwei Stellen) */
const LAND_OF_AGS: Record<string, StateCode> = {
  '01': 'SH', '02': 'HH', '03': 'NI', '04': 'HB', '05': 'NW', '06': 'HE', '07': 'RP', '08': 'BW', '09': 'BY', '10': 'SL', '11': 'BE', '12': 'BB', '13': 'MV', '14': 'SN', '15': 'ST', '16': 'TH',
};

export async function parkingSiteFor(ctx: Ctx, projectId: string, scenarioId?: string | null): Promise<ParkingSite | null> {
  const plot = resolvePlot(ctx, projectId, scenarioId);
  if (!plot) return null;
  const region = await regionAt(ctx, plot.origin);
  // ohne Antwort des Dienstes: das Land aus der eingebauten Ländergrenze, wenn sie eindeutig ist
  const near = region ? null : statesNear(plot.origin);
  const land = region ? (LAND_OF_AGS[region.ags.slice(0, 2)] ?? null) : near && near.near.length <= 1 ? near.state : null;
  const rules = parkingRulesFor(region?.ags ?? null, land);
  const transit = ctx.cfg.filesDir ? parkingTransit(gtfsDbPath(ctx.cfg), plot) : null;
  const suggestions: ParkingSite['suggestions'] = {};
  if (transit) for (const r of rules) suggestions[r.id] = suggestChoices(r, transit.stops);
  return { region: region ? { ags: region.ags, name: region.name } : null, land, rules, suggestions, transit };
}
