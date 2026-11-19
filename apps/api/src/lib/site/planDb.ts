// Plan-Datei für das Standort-Tool (Dok. 59, Nutzerentscheidung 18.11.2026): zweite SQLite-Datei neben pois.sqlite mit den
// Grundlagen des 2D-Analyseplans – Gebäude, Wegenetz (Fuß/Rad, für das eigene Routing), Bahn, Gewässer, Grün, Bäume.
//
// Quelle wie bei pois.sqlite: Geofabrik-Auszug → osmium tags-filter (PLAN_OSMIUM_FILTERS) → osmium export (GeoJSON-Folge) →
// importPlanGeojsonSeq hier. Ein Download speist beide Dateien (osmBuild.ts).
//
// Speicherformat (klein, weil Deutschland Dutzende Millionen Gebäude hat):
//   - Koordinaten als ganze Zahlen in 1e-7 Grad (das OSM-Raster selbst – Wegknoten bleiben dadurch EXAKT gleich, das Routing
//     erkennt Kreuzungen an identischen Koordinaten), als Differenzen im ZigZag-Varint-Format (meist 1–3 Byte je Wert).
//   - Gebäude, Bäume und Nutzungspunkte (Läden, Büros, öffentliche Einrichtungen als Knoten) liegen gebündelt in Kacheln von
//     0,01° × 0,01° (≈ 1,1 × 0,7 km): eine Zeile je Kachel statt je Objekt, kein R-Baum-Eintrag je Gebäude.
//   - Wege, Bahn, Gewässer, Grünflächen als eigene Zeilen mit R-Baum (eine Zeile je Außenring) – sie werden ganz geliefert, wenn
//     sie das Abfragerechteck berühren; sehr große Flächen (Elbe, Wälder) werden auf das Rechteck zugeschnitten.
//   - ÖPNV-Linien (Route-Relationen bus/tram/train …): Tabelle route (Art, Liniennummer, Name) und route_way (OSM-Id des Wegs →
//     Linie). osmium export liefert für solche Relationen keine Geometrie; sie kommen als OPL aus `osmium cat -t relation`
//     (importPlanRoutesOpl). Ältere Dateien ohne diese Tabellen bleiben lesbar (dann keine Linien).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import Database from 'better-sqlite3';
import type { AppConfig } from '../../config.js';
import { osmDbPath } from './osmDb.js';
import type { BuildingUse, GreenKind, RailKind, RawBuilding, RawPlanFeatures, RawWay, StreetClass } from './mapTypes.js';
import type { LonLat } from './types.js';

/** Version des Dateiformats; eine ältere Datei wird beim nächsten Aufbau ersetzt */
export const PLAN_DB_VERSION = 1;
/**
 * Erweiterung ohne neue Version (ältere Dateien bleiben lesbar, damit der Plan bis zum Neuaufbau nicht verschwindet): meta.holes = '1' – Gebäude-Datensätze tragen hinter dem
 * Außenring die Zahl ihrer Löcher (Innenhöfe) und deren Punkte, Wasser- und Grünflächen hängen ihre Löcher (Inseln, Lichtungen)
 * an die Punkte an. Ohne den Eintrag (Datei vor dem 19.11.2026) gibt es keine Löcher – planIncomplete meldet sie dann zum Neuaufbau.
 */
const HOLES_META = 'holes';
/**
 * Erweiterung ohne neue Version (Eignungsprofil Stufe 3, 19.11.2026): meta.crossings = '1' – Kacheln der Art T_CROSSINGS mit
 * Querungshilfen (Ampel, Zebrastreifen/markiert, Mittelinsel) als Punkte. Ohne den Eintrag fehlen sie (Schulweg-Kriterium „fehlt“),
 * planIncomplete meldet die Datei dann zum Neuaufbau.
 */
const CROSSINGS_META = 'crossings';

/** Filter für osmium tags-filter (Plan-Datei). Die genaue Auswahl trifft der Import; der Filter hält nur die Datenmenge klein. */
export const PLAN_OSMIUM_FILTERS = [
  'wr/building',
  'w/highway',
  'w/railway=tram,rail,subway,light_rail',
  // Linien (Route-Relationen mit Liniennummer): Geometrie liefern die Mitglieds-Wege, Nummer und Art die Relation (importPlanRoutesOpl)
  'r/route=bus,trolleybus,tram,light_rail,subway,train',
  'wr/natural=water,wood,scrub,heath,grassland',
  'n/natural=tree',
  'wr/waterway=riverbank,river,canal,stream',
  'wr/landuse=reservoir,basin,forest,grass,meadow,village_green,allotments,cemetery,recreation_ground',
  'wr/leisure=park,playground,garden',
  'wr/amenity=grave_yard',
  // Nutzungspunkte: Läden/Büros/Einrichtungen als Knoten im Gebäude → Nutzung des Gebäudes (gemischt, Gewerbe, öffentlich)
  'n/shop',
  'n/office',
  'n/craft',
  'n/amenity',
  // Querungshilfen (Schulweg-Sicherheit, Eignungsprofil Stufe 3): Ampeln, Fußgängerüberwege, Mittelinseln als Knoten
  'n/highway=crossing,traffic_signals',
  'n/crossing',
  'n/crossing:island',
  'n/traffic_calming=island',
];

export function planDbPath(cfg: Pick<AppConfig, 'filesDir'>): string {
  return process.env.OSM_PLAN_DB ?? path.join(path.dirname(osmDbPath(cfg)), 'plan.sqlite');
}

/* ------------------------------------------------------------------ */
/* Klassifizierung                                                     */
/* ------------------------------------------------------------------ */

type Tags = Record<string, string>;

const STREET_CLASSES: StreetClass[] = ['motorway', 'primary', 'secondary', 'tertiary', 'residential', 'service', 'pedestrian', 'path', 'cycleway', 'steps'];
const BUILDING_USES: BuildingUse[] = ['residential', 'mixed', 'commercial', 'public', 'other'];
const RAIL_KINDS: RailKind[] = ['tram', 'rail', 'subway', 'light_rail'];
const GREEN_KINDS: GreenKind[] = ['park', 'forest', 'grass', 'allotments', 'cemetery', 'playground', 'other'];
const WATER_LINE_KINDS = ['river', 'canal', 'stream'] as const;

const HIGHWAY_CLASS: Record<string, StreetClass> = {
  motorway: 'motorway', motorway_link: 'motorway',
  trunk: 'primary', trunk_link: 'primary',
  primary: 'primary', primary_link: 'primary',
  secondary: 'secondary', secondary_link: 'secondary',
  tertiary: 'tertiary', tertiary_link: 'tertiary',
  residential: 'residential', unclassified: 'residential', living_street: 'residential', road: 'residential',
  service: 'service',
  pedestrian: 'pedestrian',
  footway: 'path', path: 'path', bridleway: 'path', track: 'path', corridor: 'path',
  cycleway: 'cycleway',
  steps: 'steps',
};

const YES = new Set(['yes', 'designated', 'permissive', 'official']);
const NO = new Set(['no', 'private', 'use_sidepath', 'discouraged']);

/** Straßenklasse und Erlaubnis zu Fuß/Rad nach dem Vertrag (RawWay); null = kein Teil des Netzes */
export function classifyWay(t: Tags): { cls: StreetClass; foot: boolean; bike: boolean; bridge: boolean; tunnel: boolean } | null {
  const hw = t.highway;
  if (!hw) return null;
  const cls = HIGHWAY_CLASS[hw];
  if (!cls) return null; // proposed, construction, platform, raceway, bus_guideway …
  if (t.area === 'yes' && cls !== 'pedestrian' && cls !== 'path') return null;
  const isTrunk = hw === 'trunk' || hw === 'trunk_link';
  const closed = t.access === 'no' || t.access === 'private';
  let foot: boolean;
  if (cls === 'motorway') foot = false;
  else if (isTrunk) foot = YES.has(t.foot ?? ''); // Bundesstraßen als trunk sind meist Kraftfahrstraßen
  else if (t.foot && NO.has(t.foot)) foot = false;
  else if (closed) foot = YES.has(t.foot ?? '');
  else foot = true; // auch Radwege: in DE meist gemeinsamer Geh- und Radweg
  let bike: boolean;
  if (cls === 'motorway' || cls === 'steps') bike = false;
  else if (isTrunk) bike = YES.has(t.bicycle ?? '');
  else if (t.bicycle && NO.has(t.bicycle)) bike = false;
  else if (closed) bike = YES.has(t.bicycle ?? '');
  else if (hw === 'footway' || hw === 'pedestrian' || hw === 'bridleway' || hw === 'corridor') bike = YES.has(t.bicycle ?? '');
  else bike = true; // Straßen, path (in DE für Räder frei, solange nicht bicycle=no), track, cycleway
  const bridge = !!t.bridge && t.bridge !== 'no';
  const tunnel = !!t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage';
  return { cls, foot, bike, bridge, tunnel };
}

const RES_BUILDINGS = new Set(['house', 'residential', 'apartments', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'dormitory', 'farm', 'home', 'semi', 'villa', 'allotment_house', 'static_caravan']);
const COM_BUILDINGS = new Set(['commercial', 'retail', 'office', 'industrial', 'warehouse', 'supermarket', 'kiosk', 'manufacture', 'hotel', 'factory', 'shop', 'store', 'mall', 'bank', 'restaurant', 'service', 'storage_tank']);
const PUB_BUILDINGS = new Set(['school', 'university', 'college', 'kindergarten', 'hospital', 'church', 'chapel', 'cathedral', 'mosque', 'synagogue', 'temple', 'religious', 'civic', 'public', 'government', 'fire_station', 'train_station', 'transportation', 'sports_hall', 'sports_centre', 'museum', 'library', 'townhall', 'stadium', 'clinic', 'grandstand']);
const PUBLIC_AMENITY = new Set(['school', 'kindergarten', 'childcare', 'hospital', 'clinic', 'townhall', 'library', 'place_of_worship', 'university', 'college', 'community_centre', 'theatre', 'police', 'fire_station', 'courthouse', 'arts_centre', 'social_facility', 'music_school', 'prison', 'public_building', 'cinema', 'post_office']);
/** Einrichtungen, die als Knoten keine Nutzung anzeigen (Stadtmöbel, Infrastruktur) */
const IGNORE_AMENITY = new Set(['bench', 'waste_basket', 'parking', 'parking_space', 'parking_entrance', 'bicycle_parking', 'recycling', 'vending_machine', 'post_box', 'telephone', 'drinking_water', 'shelter', 'hunting_stand', 'toilets', 'fountain', 'clock', 'charging_station', 'motorcycle_parking', 'waste_disposal', 'grit_bin', 'bbq', 'feeding_place', 'atm', 'letter_box', 'water_point', 'watering_place', 'loading_dock', 'compressed_air', 'smoking_area', 'table', 'lounger', 'device_charging_station', 'give_box', 'public_bookcase', 'car_sharing', 'bicycle_rental', 'taxi', 'bus_station', 'ferry_terminal', 'fuel', 'car_wash', 'dog_toilet', 'hydrant', 'sanitary_dump_station']);

/** Nutzung eines Gebäudes aus building=* und Tags am Gebäude selbst */
export function classifyBuilding(t: Tags): BuildingUse | null {
  const b = t.building;
  if (!b || b === 'no') return null;
  const pt = usePointOf(t);
  if (PUB_BUILDINGS.has(b)) return 'public';
  if (COM_BUILDINGS.has(b)) return pt === 'public' ? 'public' : 'commercial';
  if (RES_BUILDINGS.has(b)) return pt === 'public' ? 'public' : pt ? 'mixed' : 'residential';
  if (b === 'yes') {
    if (pt === 'public') return 'public';
    if (pt === 'commercial') return t['addr:housenumber'] ? 'mixed' : 'commercial';
    // in DE sind die meisten Wohnhäuser nur building=yes mit Hausnummer
    return t['addr:housenumber'] ? 'residential' : 'other';
  }
  return 'other'; // garage, shed, roof, barn, greenhouse, ruins …
}

/** Nutzung, die ein Knoten (Laden, Büro, Einrichtung) im Gebäude anzeigt */
export function usePointOf(t: Tags): 'commercial' | 'public' | null {
  const a = t.amenity;
  if (a && PUBLIC_AMENITY.has(a)) return 'public';
  if (t.shop || t.office || t.craft) return 'commercial';
  if (a && !IGNORE_AMENITY.has(a)) return 'commercial'; // Gastronomie, Bank, Praxis, Apotheke …
  return null;
}

function levelsOf(t: Tags): number | undefined {
  const v = parseFloat(t['building:levels'] ?? '');
  if (!Number.isFinite(v) || v <= 0) return undefined;
  return Math.min(120, Math.max(1, Math.round(v)));
}

export function classifyGreen(t: Tags): GreenKind | null {
  if (t.leisure === 'park') return 'park';
  if (t.landuse === 'forest' || t.natural === 'wood') return 'forest';
  if (t.landuse === 'grass' || t.landuse === 'meadow' || t.landuse === 'village_green') return 'grass';
  if (t.landuse === 'allotments') return 'allotments';
  if (t.landuse === 'cemetery' || t.amenity === 'grave_yard') return 'cemetery';
  if (t.leisure === 'playground') return 'playground';
  if (t.landuse === 'recreation_ground' || t.natural === 'scrub' || t.natural === 'heath' || t.natural === 'grassland') return 'other';
  // Gärten nur öffentlich zugänglich (sonst Privatgärten hinterm Haus)
  if (t.leisure === 'garden' && (t.access === 'yes' || t.access === 'public' || t.garden_type === 'botanical' || t['garden:type'] === 'botanical' || !!t.name)) return 'park';
  return null;
}

export function isWaterArea(t: Tags): boolean {
  return t.natural === 'water' || t.waterway === 'riverbank' || t.landuse === 'reservoir' || t.landuse === 'basin';
}

const DEFAULT_WIDTH = { river: 25, canal: 15, stream: 3 } as const;

export function classifyWaterLine(t: Tags): { kind: (typeof WATER_LINE_KINDS)[number]; width: number } | null {
  const k = t.waterway;
  if (k !== 'river' && k !== 'canal' && k !== 'stream') return null;
  if (t.tunnel && t.tunnel !== 'no') return null; // verrohrt: im Plan nicht sichtbar
  const w = parseFloat((t.width ?? '').replace(',', '.'));
  const width = Number.isFinite(w) && w > 0 && w < 2000 ? Math.round(w * 10) / 10 : DEFAULT_WIDTH[k];
  return { kind: k, width };
}

export function classifyRail(t: Tags): RailKind | null {
  const r = t.railway as RailKind | undefined;
  if (!r || !RAIL_KINDS.includes(r)) return null;
  if (t.service && ['yard', 'siding', 'spur', 'crossover'].includes(t.service)) return null; // Gleisanlagen, Abstellgleise
  if (t.disused === 'yes' || t.abandoned === 'yes' || t['railway:preserved'] === 'yes') return null;
  return r;
}

/** Querungshilfe eines Knotens (Bits): 1 Ampel, 2 markiert (Zebrastreifen bzw. markierter Überweg), 4 Mittelinsel, 8 Querung ohne Hilfe */
export const CROSSING_SIGNALS = 1;
export const CROSSING_MARKED = 2;
export const CROSSING_ISLAND = 4;
export const CROSSING_PLAIN = 8;

/**
 * Querungshilfe aus den Tags eines Knotens; 0 = kein Querungsknoten. highway=traffic_signals (Ampel an der Kreuzung) und
 * crossing=traffic_signals zählen als Ampel; crossing=zebra/marked/uncontrolled (in DE fast immer Fußgängerüberweg) bzw.
 * crossing_ref=zebra oder crossing:markings als markiert; crossing:island=yes bzw. traffic_calming=island als Mittelinsel;
 * crossing=unmarked/informal ohne weitere Angabe als Querung ohne Hilfe. crossing=no ist keine Querung.
 */
export function crossingFlags(t: Tags): number {
  const c = t.crossing;
  const isCrossing = t.highway === 'crossing' || t.highway === 'traffic_signals' || (!!c && c !== 'no') || t['crossing:island'] === 'yes' || t.traffic_calming === 'island';
  if (!isCrossing || c === 'no') return 0;
  let f = 0;
  if (t.highway === 'traffic_signals' || c === 'traffic_signals' || t['crossing:signals'] === 'yes' || t.crossing_ref === 'pelican' || t.crossing_ref === 'toucan') f |= CROSSING_SIGNALS;
  const markings = t['crossing:markings'];
  if (c === 'zebra' || c === 'marked' || c === 'uncontrolled' || t.crossing_ref === 'zebra' || (!!markings && markings !== 'no')) f |= CROSSING_MARKED;
  if (t['crossing:island'] === 'yes' || t.traffic_calming === 'island') f |= CROSSING_ISLAND;
  return f || CROSSING_PLAIN;
}

/** Arten einer ÖPNV-Linie (Index = Spalte route.k) */
export const ROUTE_KINDS = ['bus', 'tram', 'light_rail', 'subway', 'rail'] as const;
export type RouteKind = (typeof ROUTE_KINDS)[number];

/** Art einer Route-Relation (route=*); null = keine Linie des Plans */
export function classifyRoute(t: Tags): RouteKind | null {
  if (t.type !== 'route' && t.type !== undefined) return null;
  switch (t.route) {
    case 'bus':
    case 'trolleybus':
      return 'bus';
    case 'tram':
      return 'tram';
    case 'light_rail':
      return 'light_rail';
    case 'subway':
      return 'subway';
    case 'train':
      return 'rail';
    default:
      return null;
  }
}

/** Liniennummer aus ref (kurz, z. B. „61“, „S1“, „RE 50“, „N7“); lange Texte und Streckennummern entfallen */
export function routeRef(ref: string | undefined): string | undefined {
  const r = ref?.trim().replace(/\s+/g, ' ');
  if (!r || r.length > 8) return undefined;
  return /\d/.test(r) || /^[A-Z]{1,3}$/.test(r) ? r : undefined;
}

/* ------------------------------------------------------------------ */
/* Kodierung: ZigZag-Varint, 1e-7 Grad                                  */
/* ------------------------------------------------------------------ */

const E7 = 1e7;
const toE7 = (v: number) => Math.round(v * E7);

class Writer {
  buf = Buffer.allocUnsafe(256);
  len = 0;
  private grow(n: number) {
    if (this.len + n <= this.buf.length) return;
    const b = Buffer.allocUnsafe(Math.max(this.buf.length * 2, this.len + n));
    this.buf.copy(b, 0, 0, this.len);
    this.buf = b;
  }
  uint(v: number) {
    this.grow(10);
    // Zahlen bis 2^53: Division statt Bitoperationen (die sind auf 32 Bit begrenzt)
    while (v >= 0x80) {
      this.buf[this.len++] = (v % 0x80) | 0x80;
      v = Math.floor(v / 0x80);
    }
    this.buf[this.len++] = v;
  }
  int(v: number) {
    this.uint(v >= 0 ? v * 2 : -v * 2 - 1);
  }
  bytes(): Buffer {
    return Buffer.from(this.buf.subarray(0, this.len));
  }
}

class Reader {
  pos = 0;
  constructor(private buf: Uint8Array) {}
  get done() {
    return this.pos >= this.buf.length;
  }
  uint(): number {
    let v = 0;
    let mul = 1;
    for (;;) {
      const b = this.buf[this.pos++]!;
      v += (b & 0x7f) * mul;
      if (b < 0x80) return v;
      mul *= 0x80;
    }
  }
  int(): number {
    const u = this.uint();
    return u % 2 === 0 ? u / 2 : -(u + 1) / 2;
  }
}

/** Linie/Ring (ganze 1e-7-Grad) als Differenzen ab (bx, by) schreiben */
function writePts(w: Writer, pts: Int[], bx: number, by: number) {
  w.uint(pts.length);
  let px = bx;
  let py = by;
  for (const [x, y] of pts) {
    w.int(x - px);
    w.int(y - py);
    px = x;
    py = y;
  }
}
function readPts(r: Reader, bx: number, by: number): LonLat[] {
  const n = r.uint();
  const out: LonLat[] = new Array(n);
  let x = bx;
  let y = by;
  for (let i = 0; i < n; i++) {
    x += r.int();
    y += r.int();
    out[i] = [x / E7, y / E7];
  }
  return out;
}

type Int = [number, number];

/** Douglas-Peucker auf ganzen 1e-7-Grad-Koordinaten mit Toleranz in Metern */
function simplifyInt(pts: Int[], tolM: number, closed: boolean): Int[] {
  if (pts.length <= (closed ? 4 : 2)) return pts;
  const lat = pts[0]![1] / E7;
  const ky = 0.0111195; // m je 1e-7 Grad Breite
  const kx = ky * Math.cos((lat * Math.PI) / 180);
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  // geschlossener Ring: zusätzlich am entferntesten Punkt teilen, sonst fällt der Ring auf eine Linie zusammen
  if (closed) {
    let far = 0;
    let dmax = -1;
    for (let i = 1; i < pts.length - 1; i++) {
      const d = Math.hypot((pts[i]![0] - pts[0]![0]) * kx, (pts[i]![1] - pts[0]![1]) * ky);
      if (d > dmax) {
        dmax = d;
        far = i;
      }
    }
    stack.length = 0;
    keep[far] = 1;
    stack.push([0, far], [far, pts.length - 1]);
  }
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = pts[a]![0] * kx, ay = pts[a]![1] * ky;
    const dx = pts[b]![0] * kx - ax, dy = pts[b]![1] * ky - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1;
    let dmax = tolM;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i]![0] * kx - ax, py = pts[i]![1] * ky - ay;
      let d: number;
      if (len2 === 0) d = Math.hypot(px, py);
      else {
        const s = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        d = Math.hypot(px - s * dx, py - s * dy);
      }
      if (d > dmax) {
        dmax = d;
        best = i;
      }
    }
    if (best > 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Ring ohne Wiederholung des ersten Punkts (und ohne doppelte Folgepunkte nach dem Runden) */
function openRing(pts: Int[]): Int[] {
  const out: Int[] = [];
  for (const p of pts) {
    const l = out[out.length - 1];
    if (!l || l[0] !== p[0] || l[1] !== p[1]) out.push(p);
  }
  if (out.length > 1 && out[0]![0] === out[out.length - 1]![0] && out[0]![1] === out[out.length - 1]![1]) out.pop();
  return out;
}

function ringAreaM2(pts: Int[]): number {
  if (pts.length < 3) return 0;
  const ky = 0.0111195;
  const kx = ky * Math.cos((pts[0]![1] / E7) * (Math.PI / 180));
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j]![0] + pts[i]![0]) * (pts[j]![1] - pts[i]![1]);
  return Math.abs(a / 2) * kx * ky;
}

/* ------------------------------------------------------------------ */
/* Kacheln                                                             */
/* ------------------------------------------------------------------ */

/** Kachelgröße 0,01° = 1e5 Einheiten zu 1e-7 Grad */
const TILE = 100_000;
/** Kacheln werden beim Abfragen um diesen Rand (1e-7 Grad, ≈ 330 m) erweitert: Gebäude hängen an der Kachel ihres ersten Punkts */
const TILE_MARGIN = 3_000 * 10;
const TILE_COLS = 36_001;
const tileKey = (tx: number, ty: number) => (ty + 9_001) * TILE_COLS * 2 + (tx + 18_001);
const tileOf = (x: number, y: number): [number, number] => [Math.floor(x / TILE), Math.floor(y / TILE)];

/** Art einer Kachelzeile */
const T_BUILDINGS = 1;
const T_TREES = 2;
const T_USES = 3;
/** Querungsknoten (Stufe 3): je Datensatz Bits (crossingFlags), dx, dy */
const T_CROSSINGS = 4;

/** Art einer Einzelzeile (Tabelle feat) */
const F_WAY = 1;
const F_RAIL = 2;
const F_WATER = 3;
const F_WATERLINE = 4;
const F_GREEN = 5;

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

export interface PlanImportStats {
  read: number;
  buildings: number;
  ways: number;
  rail: number;
  water: number;
  waterLines: number;
  green: number;
  trees: number;
  usePoints: number;
  crossings: number;
  skipped: number;
}

type Geom = { type: string; coordinates: unknown };

function outerRings(g: Geom): [number, number][][] {
  return polygonsOf(g).map((p) => p.outer);
}
/** Flächen mit Außenring und Löchern (Innenhöfe, Inseln) */
function polygonsOf(g: Geom): { outer: [number, number][]; holes: [number, number][][] }[] {
  const polys = g.type === 'Polygon' ? [g.coordinates as [number, number][][]] : g.type === 'MultiPolygon' ? (g.coordinates as [number, number][][][]) : [];
  return polys.filter((p) => Array.isArray(p) && p[0]).map((p) => ({ outer: p[0]!, holes: p.slice(1) }));
}

/** kleinste Löcher (m²), die der Plan zeigt: Lichtschächte entfallen, Innenhöfe und Inseln bleiben */
const MIN_HOLE_M2 = { building: 4, water: 50, green: 50 };

/** Löcher vereinfachen und zu kleine weglassen */
function holesOf(holes: [number, number][][], tolM: number, minM2: number): Int[][] {
  const out: Int[][] = [];
  for (const h of holes) {
    const ring = openRing(simplifyInt(intPts(h), tolM, true));
    if (ring.length >= 3 && ringAreaM2(ring) >= minM2) out.push(ring);
  }
  return out;
}

/** Löcher hinter dem Außenring: Anzahl, dann je Loch die Punkte (Differenzen ab bx, by) */
function writeHoles(w: Writer, holes: Int[][], bx: number, by: number) {
  w.uint(holes.length);
  for (const h of holes) writePts(w, h, bx, by);
}
function readHoles(r: Reader, bx: number, by: number): LonLat[][] {
  const n = r.uint();
  const out: LonLat[][] = [];
  for (let i = 0; i < n; i++) out.push(readPts(r, bx, by));
  return out;
}
const intPts = (pts: [number, number][]): Int[] => pts.map(([x, y]) => [toE7(x), toE7(y)]);

function bboxInt(pts: Int[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

function createPlanDb(file: string): Database.Database {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(file, { force: true });
  const db = new Database(file);
  db.pragma('journal_mode = OFF');
  db.pragma('synchronous = OFF');
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    -- t: Art (1 Weg, 2 Bahn, 3 Wasserfläche, 4 Wasserlinie, 5 Grün); c: Klasse (Index in die Listen in planDb.ts);
    -- f: Weg: Bits 1 Fuß, 2 Rad, 4 Brücke, 8 Tunnel · Wasserlinie: Breite in dm; oid: OSM-Id (Wege); g: Punkte (Varint)
    CREATE TABLE feat (id INTEGER PRIMARY KEY, t INTEGER NOT NULL, c INTEGER NOT NULL, f INTEGER NOT NULL, oid INTEGER, name TEXT, ref TEXT, g BLOB NOT NULL);
    CREATE VIRTUAL TABLE feat_idx USING rtree(id, minx, maxx, miny, maxy);
    -- Kacheln 0,01°: t 1 Gebäude, 2 Bäume, 3 Nutzungspunkte; k = Kachelschlüssel
    CREATE TABLE tiles (t INTEGER NOT NULL, k INTEGER NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (t, k)) WITHOUT ROWID;
  `);
  return db;
}

/**
 * GeoJSON-Folge von `osmium export -f geojsonseq -a type,id` einlesen und die Plan-Datei `file` neu schreiben (neue Datei – den
 * Austausch macht osmBuild). Kachelobjekte laufen über eine Zwischendatei `<file>.stage` (sortieren nach Kachel ohne alles im
 * Speicher zu halten).
 */
export async function importPlanGeojsonSeq(input: NodeJS.ReadableStream, file: string, meta: Record<string, string> = {}): Promise<PlanImportStats> {
  const db = createPlanDb(file);
  const stageFile = `${file}.stage`;
  fs.rmSync(stageFile, { force: true });
  const stage = new Database(stageFile);
  stage.pragma('journal_mode = OFF');
  stage.pragma('synchronous = OFF');
  stage.exec('CREATE TABLE s (t INTEGER NOT NULL, k INTEGER NOT NULL, rec BLOB NOT NULL)');
  const insStage = stage.prepare('INSERT INTO s (t, k, rec) VALUES (?, ?, ?)');
  const insFeat = db.prepare('INSERT INTO feat (id, t, c, f, oid, name, ref, g) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const insIdx = db.prepare('INSERT INTO feat_idx (id, minx, maxx, miny, maxy) VALUES (?, ?, ?, ?, ?)');
  const stats: PlanImportStats = { read: 0, buildings: 0, ways: 0, rail: 0, water: 0, waterLines: 0, green: 0, trees: 0, usePoints: 0, crossings: 0, skipped: 0 };
  let id = 0;
  type Job = [0, number, number, Buffer] | [1, number, number, number, number, number | null, string | null, string | null, Buffer, [number, number, number, number]];
  let jobs: Job[] = [];
  const flush = () => {
    const stageJobs = jobs.filter((j) => j[0] === 0) as [0, number, number, Buffer][];
    const featJobs = jobs.filter((j) => j[0] === 1) as Extract<Job, [1, ...unknown[]]>[];
    stage.transaction(() => {
      for (const [, t, k, rec] of stageJobs) insStage.run(t, k, rec);
    })();
    db.transaction(() => {
      for (const [, t, c, f, myId, oid, name, ref, g, bb] of featJobs) {
        insFeat.run(myId, t, c, f, oid, name, ref, g);
        // Gleitkomma-Rechteck des R-Baums (32 Bit) wird von SQLite nach außen gerundet
        insIdx.run(myId, bb[0] / E7, bb[2] / E7, bb[1] / E7, bb[3] / E7);
      }
    })();
    jobs = [];
  };
  const addFeat = (t: number, c: number, f: number, oid: number | null, name: string | undefined, ref: string | undefined, pts: Int[], holes?: Int[][]) => {
    const w = new Writer();
    writePts(w, pts, 0, 0);
    // Löcher nur, wenn vorhanden (das Ende der Punkte = keine Löcher); bezogen auf den ersten Punkt des Außenrings
    if (holes?.length) writeHoles(w, holes, pts[0]![0], pts[0]![1]);
    jobs.push([1, t, c, f, ++id, oid, name ?? null, ref ?? null, w.bytes(), bboxInt(pts)]);
  };
  const addTile = (t: number, x: number, y: number, rec: Buffer) => {
    const [tx, ty] = tileOf(x, y);
    jobs.push([0, t, tileKey(tx, ty), rec]);
  };

  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const raw of rl) {
      const line = raw.charCodeAt(0) === 0x1e ? raw.slice(1) : raw;
      if (!line.trim()) continue;
      stats.read++;
      let f: { geometry?: Geom; properties?: Record<string, unknown> };
      try {
        f = JSON.parse(line);
      } catch {
        stats.skipped++;
        continue;
      }
      const g = f.geometry;
      if (!g) {
        stats.skipped++;
        continue;
      }
      const props = f.properties ?? {};
      const t: Tags = {};
      for (const [k, v] of Object.entries(props)) if (typeof v === 'string') t[k] = v;
      const oid = typeof props['@id'] === 'number' ? (props['@id'] as number) : Number(props['@id']) || null;
      const isArea = g.type === 'Polygon' || g.type === 'MultiPolygon';
      let used = false;

      // Punkte: Bäume, Nutzungspunkte
      if (g.type === 'Point') {
        const [lon, lat] = g.coordinates as [number, number];
        const x = toE7(lon), y = toE7(lat);
        const [tx, ty] = tileOf(x, y);
        if (t.natural === 'tree') {
          const w = new Writer();
          w.int(x - tx * TILE);
          w.int(y - ty * TILE);
          addTile(T_TREES, x, y, w.bytes());
          stats.trees++;
          used = true;
        }
        const u = t.building ? null : usePointOf(t);
        if (u) {
          const w = new Writer();
          w.uint(BUILDING_USES.indexOf(u));
          w.int(x - tx * TILE);
          w.int(y - ty * TILE);
          addTile(T_USES, x, y, w.bytes());
          stats.usePoints++;
          used = true;
        }
        const cf = crossingFlags(t);
        if (cf) {
          const w = new Writer();
          w.uint(cf);
          w.int(x - tx * TILE);
          w.int(y - ty * TILE);
          addTile(T_CROSSINGS, x, y, w.bytes());
          stats.crossings++;
          used = true;
        }
      }

      // Gebäude (Flächen), je Außenring ein Datensatz in der Kachel seines ersten Punkts
      if (isArea) {
        const use = classifyBuilding(t);
        if (use) {
          const levels = levelsOf(t) ?? 0;
          for (const poly of polygonsOf(g)) {
            const ring = openRing(simplifyInt(intPts(poly.outer), 0.5, true));
            if (ring.length < 3) continue;
            const [tx, ty] = tileOf(ring[0]![0], ring[0]![1]);
            const w = new Writer();
            w.uint(BUILDING_USES.indexOf(use));
            w.uint(levels);
            writePts(w, ring, tx * TILE, ty * TILE);
            writeHoles(w, holesOf(poly.holes, 0.5, MIN_HOLE_M2.building), tx * TILE, ty * TILE);
            addTile(T_BUILDINGS, ring[0]![0], ring[0]![1], w.bytes());
            stats.buildings++;
            used = true;
          }
        }
      }

      // Wegenetz: Linien exakt; Plätze (area=yes) als Umriss
      if (t.highway && (g.type === 'LineString' || (isArea && t.area === 'yes'))) {
        const c = classifyWay(t);
        if (c) {
          const flags = (c.foot ? 1 : 0) | (c.bike ? 2 : 0) | (c.bridge ? 4 : 0) | (c.tunnel ? 8 : 0);
          const lines = g.type === 'LineString' ? [g.coordinates as [number, number][]] : outerRings(g);
          for (const l of lines) {
            const pts = intPts(l);
            if (pts.length < 2) continue;
            addFeat(F_WAY, STREET_CLASSES.indexOf(c.cls), flags, oid, t.name, undefined, pts);
            stats.ways++;
            used = true;
          }
        }
      }

      if (g.type === 'LineString') {
        const rk = classifyRail(t);
        if (rk) {
          const pts = simplifyInt(intPts(g.coordinates as [number, number][]), 1, false);
          addFeat(F_RAIL, RAIL_KINDS.indexOf(rk), 0, oid, t.name, t.ref, pts);
          stats.rail++;
          used = true;
        }
        const wl = classifyWaterLine(t);
        if (wl) {
          const pts = simplifyInt(intPts(g.coordinates as [number, number][]), 1, false);
          addFeat(F_WATERLINE, WATER_LINE_KINDS.indexOf(wl.kind), Math.round(wl.width * 10), oid, t.name, undefined, pts);
          stats.waterLines++;
          used = true;
        }
      }

      if (isArea && !t.building) {
        if (isWaterArea(t)) {
          for (const poly of polygonsOf(g)) {
            const ring = openRing(simplifyInt(intPts(poly.outer), 1, true));
            if (ring.length < 3 || ringAreaM2(ring) < 20) continue;
            addFeat(F_WATER, 0, 0, oid, t.name, undefined, ring, holesOf(poly.holes, 1, MIN_HOLE_M2.water));
            stats.water++;
            used = true;
          }
        } else {
          const gk = classifyGreen(t);
          if (gk) {
            for (const poly of polygonsOf(g)) {
              const ring = openRing(simplifyInt(intPts(poly.outer), 1, true));
              if (ring.length < 3 || ringAreaM2(ring) < 50) continue;
              addFeat(F_GREEN, GREEN_KINDS.indexOf(gk), 0, oid, t.name, undefined, ring, holesOf(poly.holes, 1, MIN_HOLE_M2.green));
              stats.green++;
              used = true;
            }
          }
        }
      }
      if (!used) stats.skipped++;
      if (jobs.length >= 5000) flush();
    }
    if (jobs.length) flush();

    // Kacheln zusammenfassen: Datensätze je (Art, Kachel) hintereinander
    stage.exec('CREATE INDEX s_tk ON s (t, k)');
    const insTile = db.prepare('INSERT INTO tiles (t, k, n, data) VALUES (?, ?, ?, ?)');
    let cur: { t: number; k: number; parts: Buffer[] } | null = null;
    const writeTile = db.transaction((rows: { t: number; k: number; parts: Buffer[] }[]) => {
      for (const r of rows) insTile.run(r.t, r.k, r.parts.length, Buffer.concat(r.parts));
    });
    let pending: { t: number; k: number; parts: Buffer[] }[] = [];
    for (const row of stage.prepare('SELECT t, k, rec FROM s ORDER BY t, k').iterate() as Iterable<{ t: number; k: number; rec: Buffer }>) {
      if (!cur || cur.t !== row.t || cur.k !== row.k) {
        if (cur) pending.push(cur);
        if (pending.length >= 500) {
          writeTile(pending);
          pending = [];
        }
        cur = { t: row.t, k: row.k, parts: [] };
      }
      cur.parts.push(row.rec);
    }
    if (cur) pending.push(cur);
    if (pending.length) writeTile(pending);

    const m = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
    const counts = { buildings: stats.buildings, ways: stats.ways, rail: stats.rail, water: stats.water, waterLines: stats.waterLines, green: stats.green, trees: stats.trees, usePoints: stats.usePoints, crossings: stats.crossings };
    for (const [k, v] of Object.entries({ version: String(PLAN_DB_VERSION), builtAt: new Date().toISOString(), counts: JSON.stringify(counts), [HOLES_META]: '1', [CROSSINGS_META]: '1', ...meta })) m.run(k, v);
    db.exec('ANALYZE');
  } finally {
    db.close();
    stage.close();
    fs.rmSync(stageFile, { force: true });
  }
  return stats;
}

/* ------------------------------------------------------------------ */
/* ÖPNV-Linien (OPL der Route-Relationen)                              */
/* ------------------------------------------------------------------ */

/** OPL-Escapes (%XX% = Unicode-Codepunkt hexadezimal) auflösen */
const unescapeOpl = (v: string) => v.replace(/%([0-9a-fA-F]+)%/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)));

/** Eine Relation aus einer OPL-Zeile (`r<id> … T<tags> M<members>`); null = keine Relation */
export function parseOplRelation(line: string): { id: number; tags: Tags; ways: { ref: number; role: string }[] } | null {
  if (line.charCodeAt(0) !== 0x72 /* r */) return null;
  const fields = line.split(' ');
  const id = Number(fields[0]!.slice(1));
  if (!Number.isFinite(id)) return null;
  const tags: Tags = {};
  const ways: { ref: number; role: string }[] = [];
  for (const f of fields) {
    if (f.startsWith('T') && f.length > 1) {
      for (const kv of f.slice(1).split(',')) {
        const eq = kv.indexOf('=');
        if (eq > 0) tags[unescapeOpl(kv.slice(0, eq))] = unescapeOpl(kv.slice(eq + 1));
      }
    } else if (f.startsWith('M') && f.length > 1) {
      for (const m of f.slice(1).split(',')) {
        if (m.charCodeAt(0) !== 0x77 /* w */) continue;
        const at = m.indexOf('@');
        const ref = Number(at < 0 ? m.slice(1) : m.slice(1, at));
        if (Number.isFinite(ref)) ways.push({ ref, role: at < 0 ? '' : unescapeOpl(m.slice(at + 1)) });
      }
    }
  }
  return { id, tags, ways };
}

export interface RouteImportStats {
  routes: number;
  ways: number;
}

/**
 * Route-Relationen (OPL von `osmium cat -t relation -f opl,add_metadata=false`) in die (neue) Plan-Datei `file` schreiben:
 * Tabellen route und route_way, Zahl in meta.routes. Bahnsteige und Haltepunkte (Rollen platform*, stop*) zählen nicht zum
 * Linienweg. Liniennummer aus ref, sonst bleibt sie leer (der Plan zeigt dann nur die Art).
 */
export async function importPlanRoutesOpl(input: NodeJS.ReadableStream, file: string): Promise<RouteImportStats> {
  const db = new Database(file);
  db.pragma('journal_mode = OFF');
  db.pragma('synchronous = OFF');
  const stats: RouteImportStats = { routes: 0, ways: 0 };
  try {
    db.exec(`
      DROP TABLE IF EXISTS route; DROP TABLE IF EXISTS route_way;
      -- k: Art (Index in ROUTE_KINDS), ref: Liniennummer, name: Name der Relation
      CREATE TABLE route (id INTEGER PRIMARY KEY, k INTEGER NOT NULL, ref TEXT, name TEXT);
      CREATE TABLE route_way (oid INTEGER NOT NULL, route INTEGER NOT NULL);
    `);
    const insRoute = db.prepare('INSERT OR IGNORE INTO route (id, k, ref, name) VALUES (?, ?, ?, ?)');
    const insWay = db.prepare('INSERT INTO route_way (oid, route) VALUES (?, ?)');
    let batch: { id: number; k: number; ref: string | null; name: string | null; ways: number[] }[] = [];
    const flush = db.transaction((rows: typeof batch) => {
      for (const r of rows) {
        insRoute.run(r.id, r.k, r.ref, r.name);
        for (const w of r.ways) insWay.run(w, r.id);
      }
    });
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    for await (const line of rl) {
      const rel = parseOplRelation(line);
      if (!rel) continue;
      const kind = classifyRoute(rel.tags);
      if (!kind) continue;
      const ways = [...new Set(rel.ways.filter((w) => !/^(platform|stop)/.test(w.role)).map((w) => w.ref))];
      if (!ways.length) continue;
      batch.push({ id: rel.id, k: ROUTE_KINDS.indexOf(kind), ref: routeRef(rel.tags.ref) ?? null, name: rel.tags.name?.slice(0, 200) ?? null, ways });
      stats.routes++;
      stats.ways += ways.length;
      if (batch.length >= 1000) {
        flush(batch);
        batch = [];
      }
    }
    if (batch.length) flush(batch);
    db.exec('CREATE INDEX route_way_oid ON route_way (oid)');
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('routes', String(stats.routes));
  } finally {
    db.close();
  }
  return stats;
}

/** Linien noch nicht importiert (ältere Datei): die nächste Erneuerung soll sie nachholen */
export function planHasRoutes(meta: Record<string, string> | undefined): boolean {
  return !!meta && meta.routes !== undefined;
}

/** Datei kennt Löcher (Innenhöfe, Inseln, Lichtungen) – vor dem 19.11.2026 gebaute Dateien nicht */
export function planHasHoles(meta: Record<string, string> | undefined): boolean {
  return !!meta && meta[HOLES_META] === '1';
}

/** Datei kennt Querungshilfen (Eignungsprofil Stufe 3) – vor dem 19.11.2026 (Stufe 3) gebaute Dateien nicht */
export function planHasCrossings(meta: Record<string, string> | undefined): boolean {
  return !!meta && meta[CROSSINGS_META] === '1';
}

/**
 * Lesbare Datei, der aber Teile des aktuellen Aufbaus fehlen (Linien-Import, Löcher oder Querungshilfen): soll beim nächsten
 * Fenster neu gebaut werden, statt bis zum wöchentlichen Aufbau ohne Buslinien, Liniennummern, Innenhöfe und Querungen zu bleiben.
 * Ein gescheiterter Linien-Import (meta.routes = -1) zählt als versucht – sonst baute jede Nacht neu.
 */
export function planIncomplete(meta: Record<string, string> | undefined): boolean {
  return !!meta && (!planHasRoutes(meta) || !planHasHoles(meta) || !planHasCrossings(meta));
}

/* ------------------------------------------------------------------ */
/* Abfrage                                                             */
/* ------------------------------------------------------------------ */

let cached: { file: string; mtime: number; db: Database.Database; meta: Record<string, string>; routes: boolean } | null = null;

/** Datei öffnen (nur lesen), bei neuer Datei (anderer Zeitstempel) neu öffnen; null ohne gültige Datei oder bei alter Version */
export function openPlanDb(file: string): { db: Database.Database; meta: Record<string, string>; routes: boolean } | null {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return null;
  }
  if (cached && cached.file === file && cached.mtime === st.mtimeMs) return cached;
  closePlanDb();
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    const meta = Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    if (Number(meta.version) !== PLAN_DB_VERSION) {
      db.close();
      return null;
    }
    const routes = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'route_way'").get();
    cached = { file, mtime: st.mtimeMs, db, meta, routes };
    return cached;
  } catch {
    return null;
  }
}

/** Datei schließen (Tests, Austausch) */
export function closePlanDb(): void {
  try {
    cached?.db.close();
  } catch {
    /* schon zu */
  }
  cached = null;
}

/** Ring auf ein Rechteck zuschneiden (Sutherland-Hodgman; für die Flächenfüllung genügt das) */
function clipRing(ring: LonLat[], x0: number, y0: number, x1: number, y1: number): LonLat[] {
  let out = ring;
  const edges: [(p: LonLat) => boolean, (a: LonLat, b: LonLat) => LonLat][] = [
    [(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= y0, (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0]],
    [(p) => p[1] <= y1, (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1]],
  ];
  for (const [inside, cut] of edges) {
    if (!out.length) break;
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[(i + src.length - 1) % src.length]!;
      const b = src[i]!;
      const ia = inside(a), ib = inside(b);
      if (ib) {
        if (!ia) out.push(cut(a, b));
        out.push(b);
      } else if (ia) out.push(cut(a, b));
    }
  }
  return out;
}

function inRing(x: number, y: number, ring: LonLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/**
 * Plan-Grundlagen im Rechteck um `center` (Halbkante `radiusM`). Wege, Bahn, Wasserlinien werden ganz geliefert, wenn sie das
 * Rechteck berühren; Gebäude, deren Umriss es berührt; Bäume und Punkte im Rechteck; große Flächen zugeschnitten.
 * null ohne (gültige) Plan-Datei.
 */
export function planFeaturesAround(file: string, center: LonLat, radiusM: number): RawPlanFeatures | null {
  const h = openPlanDb(file);
  if (!h) return null;
  const dLat = radiusM / 111_195;
  const dLon = radiusM / (111_195 * Math.cos((center[1] * Math.PI) / 180));
  const x0 = center[0] - dLon, x1 = center[0] + dLon, y0 = center[1] - dLat, y1 = center[1] + dLat;
  const out: RawPlanFeatures = { buildings: [], ways: [], rail: [], water: [], waterLines: [], green: [], trees: [], osmDate: h.meta.osmDate ?? '' };

  const rows = h.db
    .prepare(
      `SELECT f.t, f.c, f.f, f.oid, f.name, f.ref, f.g FROM feat_idx i JOIN feat f ON f.id = i.id
       WHERE i.maxx >= ? AND i.minx <= ? AND i.maxy >= ? AND i.miny <= ?`,
    )
    .all(x0, x1, y0, y1) as { t: number; c: number; f: number; oid: number | null; name: string | null; ref: string | null; g: Buffer }[];
  // Flächen, die über das Rechteck (+10 %) hinausreichen, werden zugeschnitten
  const cx0 = x0 - dLon * 0.1, cx1 = x1 + dLon * 0.1, cy0 = y0 - dLat * 0.1, cy1 = y1 + dLat * 0.1;
  const clipped = (ring: LonLat[]): LonLat[] => {
    let ok = true;
    for (const [x, y] of ring) if (x < cx0 || x > cx1 || y < cy0 || y > cy1) { ok = false; break; }
    return ok ? ring : clipRing(ring, cx0, cy0, cx1, cy1);
  };
  const withHoles = h.meta[HOLES_META] === '1';
  // Löcher auf das (erweiterte) Rechteck zuschneiden; ganz außerhalb liegende entfallen
  const clipHoles = (holes: LonLat[][]): LonLat[][] => holes.map(clipped).filter((q) => q.length >= 3);
  const lineOids = new Set<number>();
  for (const r of rows) {
    const reader = new Reader(r.g);
    const pts = readPts(reader, 0, 0);
    const holesHere = () => (withHoles && !reader.done && pts.length ? clipHoles(readHoles(reader, Math.round(pts[0]![0] * E7), Math.round(pts[0]![1] * E7))) : []);
    if ((r.t === F_WAY || r.t === F_RAIL) && r.oid) lineOids.add(r.oid);
    if (r.t === F_WAY) {
      const way: RawWay = { id: r.oid ?? 0, pts, cls: STREET_CLASSES[r.c]!, foot: (r.f & 1) !== 0, bike: (r.f & 2) !== 0 };
      if (r.name) way.name = r.name;
      if (r.f & 4) way.bridge = true;
      if (r.f & 8) way.tunnel = true;
      out.ways.push(way);
    } else if (r.t === F_RAIL) {
      const rail: RawPlanFeatures['rail'][number] = { pts, kind: RAIL_KINDS[r.c]! };
      if (r.oid) rail.id = r.oid;
      if (r.ref) rail.ref = r.ref;
      if (r.name) rail.name = r.name;
      out.rail.push(rail);
    } else if (r.t === F_WATERLINE) {
      out.waterLines.push({ pts, kind: WATER_LINE_KINDS[r.c]!, width: r.f / 10 });
    } else if (r.t === F_WATER) {
      const ring = clipped(pts);
      if (ring.length >= 3) {
        const holes = holesHere();
        if (holes.length) (out.waterHoles ??= {})[out.water.length] = holes;
        out.water.push(ring);
      }
    } else if (r.t === F_GREEN) {
      const ring = clipped(pts);
      if (ring.length < 3) continue;
      const gr: RawPlanFeatures['green'][number] = { ring, kind: GREEN_KINDS[r.c]! };
      if (r.name) gr.name = r.name;
      const holes = holesHere();
      if (holes.length) gr.holes = holes;
      out.green.push(gr);
    }
  }

  // Kacheln: Rechteck plus Rand (Gebäude hängen an der Kachel ihres ersten Punkts)
  const [tx0, ty0] = tileOf(toE7(x0) - TILE_MARGIN, toE7(y0) - TILE_MARGIN);
  const [tx1, ty1] = tileOf(toE7(x1) + TILE_MARGIN, toE7(y1) + TILE_MARGIN);
  const tileStmt = h.db.prepare('SELECT t, k, data FROM tiles WHERE t = ? AND k = ?');
  const uses: { x: number; y: number; u: BuildingUse }[] = [];
  const buildingRows: RawBuilding[] = [];
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const k = tileKey(tx, ty);
      const bx = tx * TILE, by = ty * TILE;
      const b = tileStmt.get(T_BUILDINGS, k) as { data: Buffer } | undefined;
      if (b) {
        const r = new Reader(b.data);
        while (!r.done) {
          const use = BUILDING_USES[r.uint()]!;
          const levels = r.uint();
          const ring = readPts(r, bx, by);
          const holes = withHoles ? readHoles(r, bx, by) : [];
          let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
          for (const [x, y] of ring) {
            if (x < bx0) bx0 = x;
            if (x > bx1) bx1 = x;
            if (y < by0) by0 = y;
            if (y > by1) by1 = y;
          }
          if (bx1 < x0 || bx0 > x1 || by1 < y0 || by0 > y1) continue;
          const bld: RawBuilding = { ring, use };
          if (levels) bld.levels = levels;
          if (holes.length) bld.holes = holes;
          buildingRows.push(bld);
        }
      }
      const tr = tileStmt.get(T_TREES, k) as { data: Buffer } | undefined;
      if (tr) {
        const r = new Reader(tr.data);
        while (!r.done) {
          const x = (bx + r.int()) / E7, y = (by + r.int()) / E7;
          if (x >= x0 && x <= x1 && y >= y0 && y <= y1) out.trees.push([x, y]);
        }
      }
      const us = tileStmt.get(T_USES, k) as { data: Buffer } | undefined;
      if (us) {
        const r = new Reader(us.data);
        while (!r.done) {
          const u = BUILDING_USES[r.uint()]!;
          const x = (bx + r.int()) / E7, y = (by + r.int()) / E7;
          if (x >= x0 && x <= x1 && y >= y0 && y <= y1) uses.push({ x, y, u });
        }
      }
    }
  }

  // Nutzungspunkte im Gebäude heben die Nutzung an: Wohnen + Laden → gemischt; Sonstiges + Laden → Gewerbe; + Einrichtung → öffentlich
  if (uses.length) {
    const cell = 0.0005; // ≈ 35–55 m
    const grid = new Map<string, { x: number; y: number; u: BuildingUse }[]>();
    for (const p of uses) {
      const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`;
      (grid.get(key) ?? grid.set(key, []).get(key)!).push(p);
    }
    for (const b of buildingRows) {
      if (b.use === 'public' || b.use === 'mixed') continue;
      let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
      for (const [x, y] of b.ring) {
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
      }
      let hit: BuildingUse | null = null;
      for (let gy = Math.floor(by0 / cell); gy <= Math.floor(by1 / cell) && hit !== 'public'; gy++) {
        for (let gx = Math.floor(bx0 / cell); gx <= Math.floor(bx1 / cell) && hit !== 'public'; gx++) {
          for (const p of grid.get(`${gx},${gy}`) ?? []) {
            if (p.x < bx0 || p.x > bx1 || p.y < by0 || p.y > by1 || !inRing(p.x, p.y, b.ring)) continue;
            if (p.u === 'public') {
              hit = 'public';
              break;
            }
            hit = 'commercial';
          }
        }
      }
      if (!hit) continue;
      if (hit === 'public' && b.use !== 'residential') b.use = 'public';
      else if (b.use === 'residential') b.use = 'mixed';
      else if (b.use === 'other') b.use = 'commercial';
    }
  }
  out.buildings = buildingRows;

  // ÖPNV-Linien, deren Wege im Rechteck liegen (nur die Wege im Rechteck; Geometrie über die Ids in ways/rail)
  // Datei mit Linien-Import (Tabellen da, meta.routes ≥ 0): `routes` immer setzen, auch leer – „keine Linie im Ausschnitt“ ist
  // dann eine Aussage; fehlt `routes`, kennt die Datei keine Linien (älterer Aufbau oder gescheiterter Import)
  const routesKnown = h.routes && Number(h.meta.routes ?? -1) >= 0;
  if (routesKnown) out.routes = [];
  if (routesKnown && lineOids.size) {
    const byRoute = new Map<number, { kind: RouteKind; ref?: string; name?: string; ways: number[] }>();
    const ids = [...lineOids];
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const found = h.db
        .prepare(`SELECT w.oid, r.id, r.k, r.ref, r.name FROM route_way w JOIN route r ON r.id = w.route WHERE w.oid IN (${chunk.map(() => '?').join(',')})`)
        .all(...chunk) as { oid: number; id: number; k: number; ref: string | null; name: string | null }[];
      for (const f of found) {
        let r = byRoute.get(f.id);
        if (!r) {
          r = { kind: ROUTE_KINDS[f.k] ?? 'bus', ways: [] };
          if (f.ref) r.ref = f.ref;
          if (f.name) r.name = f.name;
          byRoute.set(f.id, r);
        }
        r.ways.push(f.oid);
      }
    }
    out.routes = [...byRoute.values()];
  }
  return out;
}

/** Querungsknoten [lon, lat, Bits (crossingFlags)] */
export type CrossingPoint = [number, number, number];

/**
 * Querungshilfen im Rechteck um `center` (Halbkante `radiusM`). null ohne (gültige) Plan-Datei oder wenn die Datei noch keine
 * Querungen kennt (Aufbau vor Stufe 3) – dann fehlt das Schulweg-Kriterium, statt „keine Querungshilfe“ zu behaupten.
 */
export function planCrossingsAround(file: string, center: LonLat, radiusM: number): CrossingPoint[] | null {
  const h = openPlanDb(file);
  if (!h || !planHasCrossings(h.meta)) return null;
  const dLat = radiusM / 111_195;
  const dLon = radiusM / (111_195 * Math.cos((center[1] * Math.PI) / 180));
  const x0 = center[0] - dLon, x1 = center[0] + dLon, y0 = center[1] - dLat, y1 = center[1] + dLat;
  const [tx0, ty0] = tileOf(toE7(x0), toE7(y0));
  const [tx1, ty1] = tileOf(toE7(x1), toE7(y1));
  const stmt = h.db.prepare('SELECT data FROM tiles WHERE t = ? AND k = ?');
  const out: CrossingPoint[] = [];
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const row = stmt.get(T_CROSSINGS, tileKey(tx, ty)) as { data: Buffer } | undefined;
      if (!row) continue;
      const r = new Reader(row.data);
      while (!r.done) {
        const f = r.uint();
        const x = (tx * TILE + r.int()) / E7, y = (ty * TILE + r.int()) / E7;
        if (x >= x0 && x <= x1 && y >= y0 && y <= y1) out.push([x, y, f]);
      }
    }
  }
  return out;
}

export interface PlanDbInfo {
  stand?: string;
  builtAt?: string;
  version: number;
  counts: Partial<Record<'buildings' | 'ways' | 'rail' | 'water' | 'waterLines' | 'green' | 'trees' | 'usePoints' | 'crossings', number>>;
  bytes: number;
}

/** Stand und Umfang der Plan-Datei (Quellenangabe, Verwaltung); null ohne gültige Datei */
export function planDbInfo(file: string): PlanDbInfo | null {
  const h = openPlanDb(file);
  if (!h) return null;
  let counts: PlanDbInfo['counts'] = {};
  try {
    counts = JSON.parse(h.meta.counts ?? '{}');
  } catch {
    /* alt */
  }
  let bytes = 0;
  try {
    bytes = fs.statSync(file).size;
  } catch {
    /* weg */
  }
  return { stand: h.meta.osmDate, builtAt: h.meta.builtAt, version: Number(h.meta.version), counts, bytes };
}
