// ÖPNV-Takt für das Eignungsprofil (Stufe 3, Dok. 60 §4.5): Fahrplandaten im GTFS-Format → kleine SQLite-Datei mit den Abfahrten
// werktags 7–9 Uhr je Haltestelle (Station), nach Verkehrsmittel.
//
// Quelle: gtfs.de, Deutschland-Feed „free“ (Nah-, Regional- und Fernverkehr aus dem NeTEx-Datensatz der DELFI e.V.), Lizenz
// CC BY 4.0, https://download.gtfs.de/germany/free/latest.zip (~280 MB gepackt, stop_times.txt entpackt ~2,1 GB). Gelesen wird der
// ZIP-Strom direkt (zipStream.ts, ohne unzip und ohne Zwischendateien), Zeile für Zeile.
//
// Aufbau (importGtfsZip):
// - Stichtag: unter den Dienstagen, Mittwochen und Donnerstagen der nächsten 28 Tage (ab Aufbau, innerhalb der Gültigkeit des
//   Feeds) der mit den meisten verkehrenden Fahrten – Feiertage und Ferienfahrpläne fallen so heraus. Ob eine Fahrt verkehrt:
//   calendar.txt (Wochentag und Zeitraum), dann calendar_dates.txt (1 = zusätzlich, 2 = entfällt).
// - Verkehrsmittel aus route_type (auch erweiterte Typen): Straßenbahn 0/5/9xx, U-Bahn 1/4xx, Bahn (S-Bahn, Regionalverkehr) 2/1xx,
//   Bus 3/11/2xx/7xx/8xx, Sonstige (Fähre, Seilbahn …). Fernverkehr (Liniennamen ICE, IC, EC, FLX, NJ … bzw. Typ 101/102) zählt
//   nicht – er sagt über die Anbindung des Alltags wenig und würde Hauptbahnhöfe überbewerten.
// - Abfahrt = Halt mit Abfahrtszeit 07:00:00 ≤ t < 09:00:00, ohne letzten Halt einer Fahrt (dort endet sie) und ohne Halte ohne
//   Einstieg (pickup_type 1). Fahrten des Vortags nach Mitternacht (Zeiten ab 24:00) zählen nicht. Bahnsteige werden zur Station
//   (parent_station) zusammengefasst; je Station und Fahrt eine Abfahrt (Tabelle dep, beide Richtungen).
// - Gespeichert: Stationen mit Abfahrten am Stichtag (Name, Lage, Abfahrten am ganzen Tag) mit R-Baum, Abfahrten 7–9 Uhr als
//   (Station, Fahrt), Fahrt → Linie, Linie → Verkehrsmittel und Name. Deutschland: siehe Anhang A.
//
// Zeitplan (scheduleGtfsRefresh, im API-Prozess wie die OSM-Dateien): fehlt die Datei, sofort; sonst wöchentlich nachts zwischen 1 und
// 3 Uhr, wenn sie älter als 7 Tage ist und der Feed beim Anbieter neuer ist. Abschaltbar mit GTFS_AUTO=off; ohne NODE_ENV=production
// nur mit GTFS_AUTO=on. Sperrdatei gegen doppelte Läufe, Austausch atomar (rename).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import Database from 'better-sqlite3';
import type { AppConfig } from '../../config.js';
import type { LonLat } from './types.js';
import { zipEntries, zipEntryStream } from './zipStream.js';

/** Version des Dateiformats; eine ältere Datei gilt als fehlend und wird ersetzt */
export const GTFS_DB_VERSION = 1;
export const DEFAULT_GTFS_URL = 'https://download.gtfs.de/germany/free/latest.zip';
/**
 * Zusatzfeeds für Regionen, die dem Deutschland-Feed fehlen (GTFS_EXTRA_URLS, durch Komma getrennt; leer = keine). Vorgabe:
 * VVO-Ausschnitt (Dresden: DVB-Straßenbahn und -Bus, Regionalbusse im VVO), wöchentlich aus dem Nahverkehrsfeed von gtfs.de
 * geschnitten (github.com/kiliankoe/vvo, ~6 MB, Daten DELFI e.V. über gtfs.de, CC 4.0). Der Deutschland-Feed „free“ hat im
 * Dresdner Stadtgebiet nur S-Bahn und Regionalzüge (geprüft 17.12.2026).
 */
export const DEFAULT_GTFS_EXTRA_URLS = ['https://github.com/kiliankoe/vvo/releases/latest/download/vvo-gtfs.zip'];
export const GTFS_SOURCE_NAME = 'gtfs.de, Deutschland-Feed und VVO-Ausschnitt (Daten: DELFI e.V.), CC BY 4.0';

/** konfigurierte Zusatzfeeds */
export function gtfsExtraUrls(): string[] {
  const env = process.env.GTFS_EXTRA_URLS;
  if (env === undefined) return DEFAULT_GTFS_EXTRA_URLS;
  return env.split(',').map((u) => u.trim()).filter(Boolean);
}
/** Zeitfenster der Abfahrten (Ortszeit, GTFS-Schreibweise) und seine Länge in Stunden */
export const GTFS_WINDOW_FROM = '07:00:00';
export const GTFS_WINDOW_TO = '09:00:00';
export const GTFS_WINDOW_HOURS = 2;
/** Suchzeitraum für den Stichtag (Tage ab Aufbau) */
const REF_SEARCH_DAYS = 28;

export const TRANSIT_MODES = ['bus', 'tram', 'subway', 'rail', 'other'] as const;
export type TransitMode = (typeof TRANSIT_MODES)[number];

const UA = 'PLOTRA-Eignungsprofil/1.0 (GTFS-Fahrplan, wöchentlich)';

export function gtfsDbPath(cfg: Pick<AppConfig, 'filesDir'>): string {
  return process.env.GTFS_DB ?? path.join(path.dirname(cfg.filesDir), 'gtfs', 'gtfs.sqlite');
}

/* ------------------------------------------------------------------ */
/* Einlesen                                                            */
/* ------------------------------------------------------------------ */

const LONG_DISTANCE = /^(ICE|IC|EC|ECE|EN|NJ|FLX|RJ|RJX|TGV|ES|EST|WB|D)(\s|\d|$)/i;

/** Verkehrsmittel einer Linie; null = Fernverkehr (zählt nicht) */
export function transitModeOf(routeType: number, shortName = ''): TransitMode | null {
  const t = routeType;
  if (t === 101 || t === 102 || ((t === 2 || (t >= 100 && t < 200)) && LONG_DISTANCE.test(shortName.trim()))) return null;
  if (t === 0 || t === 5 || (t >= 900 && t < 1000)) return 'tram';
  if (t === 1 || t === 12 || (t >= 400 && t < 500)) return 'subway';
  if (t === 2 || (t >= 100 && t < 200)) return 'rail';
  if (t === 3 || t === 11 || (t >= 200 && t < 300) || (t >= 700 && t < 900)) return 'bus';
  return 'other';
}

/** CSV-Zeile mit Anführungszeichen ("…", "" als Zeichen) */
export function parseCsvLine(line: string): string[] {
  if (line.indexOf('"') < 0) return line.split(',');
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/** Zeilen einer Datei als Objekte nach Kopfzeile (BOM entfernt) */
async function* rows(input: NodeJS.ReadableStream): AsyncGenerator<{ get: (k: string) => string; cols: string[] }> {
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let idx: Map<string, number> | null = null;
  for await (const raw of rl) {
    if (!raw) continue;
    if (!idx) {
      idx = new Map(parseCsvLine(raw.replace(/^﻿/, '')).map((h, i) => [h.trim(), i]));
      continue;
    }
    const cols = parseCsvLine(raw);
    const m = idx;
    yield { cols, get: (k: string) => (cols[m.get(k) ?? -1] ?? '').trim() };
  }
}

/** JJJJMMTT ↔ Date (UTC) */
const ymd = (d: Date) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
const parseYmd = (s: string) => new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(4, 6)) - 1, Number(s.slice(6, 8))));

interface Service {
  /** Wochentage Mo–So */
  days: boolean[];
  start: string;
  end: string;
}

/** Verkehrt der Dienst am Datum (JJJJMMTT)? calendar, dann Ausnahmen aus calendar_dates */
export function serviceActive(svc: Service | undefined, exceptions: Map<string, number> | undefined, date: string): boolean {
  const ex = exceptions?.get(date);
  if (ex === 1) return true;
  if (ex === 2) return false;
  if (!svc || date < svc.start || date > svc.end) return false;
  const wd = (parseYmd(date).getUTCDay() + 6) % 7; // Mo = 0
  return !!svc.days[wd];
}

/** GTFS-Zeit auf HH:MM:SS bringen (einstellige Stunde) */
const normTime = (t: string) => (t.length === 7 ? `0${t}` : t);

export interface GtfsImportStats {
  refDate: string;
  routes: number;
  tripsActive: number;
  stations: number;
  departuresWindow: number;
  stopTimes: number;
  seconds: number;
}

export interface GtfsImportOptions {
  /** Tag, ab dem der Stichtag gesucht wird (Standard: heute) */
  from?: Date;
  /** Stichtag fest vorgeben (JJJJMMTT; Tests) */
  refDate?: string;
  log?: (m: string) => void;
}

function createGtfsDb(file: string): Database.Database {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(file, { force: true });
  const db = new Database(file);
  db.pragma('journal_mode = OFF');
  db.pragma('synchronous = OFF');
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    -- Station (Bahnsteige zusammengefasst): Name, Lage, Abfahrten am ganzen Stichtag
    CREATE TABLE stop (id INTEGER PRIMARY KEY, name TEXT, lon REAL NOT NULL, lat REAL NOT NULL, day INTEGER NOT NULL);
    CREATE VIRTUAL TABLE stop_idx USING rtree(id, minx, maxx, miny, maxy);
    -- Linie: m = Index in TRANSIT_MODES, name = Kurzname (z. B. „7“, „S1“, „61“)
    CREATE TABLE route (id INTEGER PRIMARY KEY, m INTEGER NOT NULL, name TEXT);
    CREATE TABLE trip (id INTEGER PRIMARY KEY, route INTEGER NOT NULL);
    -- Abfahrten im Zeitfenster am Stichtag: je Station und Fahrt eine
    CREATE TABLE dep (stop INTEGER NOT NULL, trip INTEGER NOT NULL, PRIMARY KEY (stop, trip)) WITHOUT ROWID;
  `);
  return db;
}

/** Name einer Station für den Abgleich zwischen Feeds (Kleinschreibung, nur Buchstaben und Ziffern) */
const stationKey = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '');

/** Zusatzfeed: Station des Hauptfeeds mit gleichem Namen bis zu diesem Abstand (m) gilt als dieselbe; ohne Namen bis MATCH_ANY_M */
const MATCH_SAME_NAME_M = 150;
const MATCH_ANY_M = 25;

/**
 * GTFS-ZIP(s) lesen und die Datei `file` neu schreiben (neue Datei; den Austausch macht buildGtfsDb). Speicherbedarf:
 * Linien, Dienste, die am Stichtag verkehrenden Fahrten und alle Haltestellen als Tabellen im Speicher (Deutschland ~1 GB Spitze).
 *
 * Mehrere Feeds (`zipFile` als Liste): der erste ist der Hauptfeed (bestimmt den Stichtag), die weiteren ergänzen Regionen, die ihm
 * fehlen (z. B. VVO/DVB in Dresden, siehe GTFS_EXTRA_URLS). Stationen eines Zusatzfeeds werden auf die Station des Hauptfeeds
 * gelegt, wenn sie gleich heißt und höchstens MATCH_SAME_NAME_M entfernt liegt (oder ohne Namensgleichheit höchstens MATCH_ANY_M),
 * damit Bahn aus dem Hauptfeed und Straßenbahn aus dem Zusatzfeed an einer Station zusammenkommen. Eine Abfahrt des Zusatzfeeds,
 * die der Hauptfeed an derselben Station mit gleichem Verkehrsmittel, gleicher Linie und gleicher Minute schon hat, zählt nicht
 * doppelt. Ein Zusatzfeed, der den Stichtag nicht abdeckt, wird übersprungen.
 */
export async function importGtfsZip(zipFile: string | readonly string[], file: string, meta: Record<string, string> = {}, opts: GtfsImportOptions = {}): Promise<GtfsImportStats> {
  const t0 = Date.now();
  const log = opts.log ?? (() => undefined);
  const zips = typeof zipFile === 'string' ? [zipFile] : [...zipFile];
  if (!zips.length) throw new Error('GTFS: kein Feed');

  // gemeinsame Tabellen aller Feeds (Index 0 = leer)
  const routes: { mode: TransitMode; name: string }[] = [{ mode: 'other', name: '' }];
  const tripRoute: number[] = [0];
  const stations: { name: string; lon: number; lat: number }[] = [{ name: '', lon: 0, lat: 0 }];
  const day: number[] = [];
  const usedTrips = new Set<number>();

  // Gebiet der Zusatzfeeds (aus deren stops.txt) – nur darin merkt sich der Hauptfeed Stationen und Abfahrten zum Abgleich
  let box: { x0: number; x1: number; y0: number; y1: number } | null = null;
  for (const z of zips.slice(1)) {
    const e = zipEntries(z).find((x) => x.name.replace(/^.*\//, '') === 'stops.txt');
    if (!e) continue;
    for await (const r of rows(zipEntryStream(z, e))) {
      const lat = Number(r.get('stop_lat'));
      const lon = Number(r.get('stop_lon'));
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || (!lat && !lon)) continue;
      box = box ? { x0: Math.min(box.x0, lon), x1: Math.max(box.x1, lon), y0: Math.min(box.y0, lat), y1: Math.max(box.y1, lat) } : { x0: lon, x1: lon, y0: lat, y1: lat };
    }
  }
  if (box) box = { x0: box.x0 - 0.01, x1: box.x1 + 0.01, y0: box.y0 - 0.01, y1: box.y1 + 0.01 };
  const inBox = (lon: number, lat: number) => !!box && lon >= box.x0 && lon <= box.x1 && lat >= box.y0 && lat <= box.y1;
  /** Stationen des Hauptfeeds im Gebiet, im Raster ~200 m */
  const grid = new Map<string, number[]>();
  const cell = (lon: number, lat: number) => `${Math.floor(lon / 0.003)}|${Math.floor(lat / 0.002)}`;
  /** Abfahrten des Hauptfeeds im Gebiet: Station|Verkehrsmittel|Linie|HH:MM */
  const seen = new Set<string>();

  const db = createGtfsDb(file);
  const stats: GtfsImportStats = { refDate: opts.refDate ?? '', routes: 0, tripsActive: 0, stations: 0, departuresWindow: 0, stopTimes: 0, seconds: 0 };
  let minDate = '99999999';
  let maxDate = '00000000';
  const skipped: string[] = [];
  try {
    const insDep = db.prepare('INSERT OR IGNORE INTO dep (stop, trip) VALUES (?, ?)');
    const flush = db.transaction((b: number[]) => {
      for (let i = 0; i < b.length; i += 2) stats.departuresWindow += insDep.run(b[i]!, b[i + 1]!).changes;
    });

    for (const [fi, zip] of zips.entries()) {
      const main = fi === 0;
      const entries = new Map(zipEntries(zip).map((e) => [e.name.replace(/^.*\//, ''), e]));
      const open = (name: string) => {
        const e = entries.get(name);
        return e ? zipEntryStream(zip, e) : null;
      };
      const need = (name: string) => {
        const s = open(name);
        if (!s) throw new Error(`GTFS: ${name} fehlt (${path.basename(zip)})`);
        return s;
      };

      // Linien
      const routeOf = new Map<string, number>();
      for await (const r of rows(need('routes.txt'))) {
        const mode = transitModeOf(Number(r.get('route_type')), r.get('route_short_name'));
        if (!mode) continue;
        routeOf.set(r.get('route_id'), routes.length);
        routes.push({ mode, name: (r.get('route_short_name') || r.get('route_long_name')).slice(0, 40) });
      }
      // Dienste
      const services = new Map<string, Service>();
      const cal = open('calendar.txt');
      if (cal) {
        const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
        for await (const r of rows(cal)) services.set(r.get('service_id'), { days: days.map((d) => r.get(d) === '1'), start: r.get('start_date'), end: r.get('end_date') });
      }
      const exceptions = new Map<string, Map<string, number>>();
      let fMin = '99999999';
      let fMax = '00000000';
      for (const s of services.values()) {
        if (s.start < fMin) fMin = s.start;
        if (s.end > fMax) fMax = s.end;
      }
      const cd = open('calendar_dates.txt');
      if (cd) {
        for await (const r of rows(cd)) {
          const id = r.get('service_id');
          const date = r.get('date');
          (exceptions.get(id) ?? exceptions.set(id, new Map()).get(id)!).set(date, Number(r.get('exception_type')));
          if (date < fMin) fMin = date;
          if (date > fMax) fMax = date;
        }
      }
      log(`${path.basename(zip)}: ${routeOf.size} Linien, ${services.size} Dienste, ${exceptions.size} mit Ausnahmen`);
      if (main) {
        minDate = fMin;
        maxDate = fMax;
      }

      // Stichtag (nur Hauptfeed): Di–Do der nächsten Wochen mit den meisten verkehrenden Fahrten
      if (!stats.refDate) {
        const perService = new Map<string, number>();
        for await (const r of rows(need('trips.txt'))) {
          if (!routeOf.has(r.get('route_id'))) continue;
          const s = r.get('service_id');
          perService.set(s, (perService.get(s) ?? 0) + 1);
        }
        const from = opts.from ?? new Date();
        let best = { date: '', trips: -1 };
        for (let i = 0; i < REF_SEARCH_DAYS; i++) {
          const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + i));
          const wd = d.getUTCDay();
          if (wd < 2 || wd > 4) continue;
          const date = ymd(d);
          if (date < fMin || date > fMax) continue;
          let n = 0;
          for (const [s, c] of perService) if (serviceActive(services.get(s), exceptions.get(s), date)) n += c;
          if (n > best.trips) best = { date, trips: n };
        }
        if (!best.date) throw new Error(`GTFS: kein Werktag im Gültigkeitszeitraum ${fMin}–${fMax}`);
        stats.refDate = best.date;
        log(`Stichtag ${stats.refDate} (${best.trips} Fahrten)`);
      }
      const refDate = stats.refDate;
      if (!main && (refDate < fMin || refDate > fMax)) {
        log(`${path.basename(zip)}: deckt den Stichtag ${refDate} nicht ab (${fMin}–${fMax}) – übersprungen`);
        skipped.push(path.basename(zip));
        continue;
      }
      const activeSvc = new Map<string, boolean>();
      const isActive = (s: string) => {
        let v = activeSvc.get(s);
        if (v === undefined) activeSvc.set(s, (v = serviceActive(services.get(s), exceptions.get(s), refDate)));
        return v;
      };
      // verkehrende Fahrten
      const tripIdx = new Map<string, number>();
      for await (const r of rows(need('trips.txt'))) {
        const route = routeOf.get(r.get('route_id'));
        if (!route || !isActive(r.get('service_id'))) continue;
        tripIdx.set(r.get('trip_id'), tripRoute.length);
        tripRoute.push(route);
      }
      stats.tripsActive += tripIdx.size;
      log(`${path.basename(zip)}: ${tripIdx.size} Fahrten am Stichtag`);

      // Haltestellen → Station
      const stopRows = new Map<string, { name: string; lon: number; lat: number; parent: string }>();
      for await (const r of rows(need('stops.txt'))) {
        const lat = Number(r.get('stop_lat'));
        const lon = Number(r.get('stop_lon'));
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        stopRows.set(r.get('stop_id'), { name: r.get('stop_name'), lon, lat, parent: r.get('parent_station') });
      }
      const stationIdx = new Map<string, number>();
      /** Station des Hauptfeeds für eine Station eines Zusatzfeeds; 0 = keine */
      const matchMain = (s: { name: string; lon: number; lat: number }): number => {
        const kx = 111_195 * Math.cos((s.lat * Math.PI) / 180);
        const key = stationKey(s.name);
        let best = 0;
        let bestD = Infinity;
        const cx = Math.floor(s.lon / 0.003);
        const cy = Math.floor(s.lat / 0.002);
        for (let dx = -1; dx <= 1; dx++)
          for (let dy = -1; dy <= 1; dy++)
            for (const i of grid.get(`${cx + dx}|${cy + dy}`) ?? []) {
              const m = stations[i]!;
              const d = Math.hypot((m.lon - s.lon) * kx, (m.lat - s.lat) * 111_195);
              const ok = d <= MATCH_ANY_M || (d <= MATCH_SAME_NAME_M && !!key && stationKey(m.name) === key);
              if (ok && d < bestD) {
                best = i;
                bestD = d;
              }
            }
        return best;
      };
      const stationOf = (stopId: string): number => {
        let s = stopRows.get(stopId);
        let key = stopId;
        if (s?.parent && stopRows.has(s.parent)) {
          key = s.parent;
          s = stopRows.get(s.parent);
        }
        let i = stationIdx.get(key);
        if (i === undefined) {
          if (!s) return 0;
          i = main ? 0 : matchMain(s);
          if (!i) {
            i = stations.length;
            stations.push({ name: s.name, lon: s.lon, lat: s.lat });
            if (main && inBox(s.lon, s.lat)) {
              const c = cell(s.lon, s.lat);
              (grid.get(c) ?? grid.set(c, []).get(c)!).push(i);
            }
          }
          stationIdx.set(key, i);
        }
        return i;
      };

      let batch: number[] = [];
      // Halt der laufenden Fahrt, der erst zählt, wenn ein weiterer Halt folgt (der letzte Halt ist keine Abfahrt)
      let held: { trip: number; station: number; time: string; inWindow: boolean; pickup: boolean } | null = null;
      let lastTripId = '';
      let lastTrip = 0;
      const depKey = (h: NonNullable<typeof held>) => {
        const r = routes[tripRoute[h.trip]!]!;
        return `${h.station}|${r.mode}|${r.name}|${h.time.slice(0, 5)}`;
      };
      const commit = (h: NonNullable<typeof held>) => {
        if (!h.pickup || !h.station) return;
        if (h.inWindow && box) {
          if (main) {
            if (grid.size && stations[h.station] && inBox(stations[h.station]!.lon, stations[h.station]!.lat)) seen.add(depKey(h));
          } else if (seen.has(depKey(h))) return;
        }
        day[h.station] = (day[h.station] ?? 0) + 1;
        if (h.inWindow) {
          batch.push(h.station, h.trip);
          usedTrips.add(h.trip);
          if (batch.length >= 20_000) {
            flush(batch);
            batch = [];
          }
        }
      };
      const st = need('stop_times.txt');
      const rl = readline.createInterface({ input: st, crlfDelay: Infinity });
      let idx: { trip: number; dep: number; arr: number; stop: number; pickup: number } | null = null;
      for await (const raw of rl) {
        if (!idx) {
          const h = parseCsvLine(raw.replace(/^﻿/, '')).map((x) => x.trim());
          idx = { trip: h.indexOf('trip_id'), dep: h.indexOf('departure_time'), arr: h.indexOf('arrival_time'), stop: h.indexOf('stop_id'), pickup: h.indexOf('pickup_type') };
          continue;
        }
        if (!raw) continue;
        stats.stopTimes++;
        if (stats.stopTimes % 5_000_000 === 0) log(`${(stats.stopTimes / 1e6).toFixed(0)} Mio. Halte gelesen`);
        // schneller Weg: trip_id steht vorn; nicht verkehrende Fahrten ohne volles Zerlegen überspringen
        const c0 = raw.indexOf(',');
        const tripId = idx.trip === 0 ? raw.slice(0, c0) : parseCsvLine(raw)[idx.trip]!;
        let trip: number;
        if (tripId === lastTripId) trip = lastTrip;
        else {
          if (held) held = null; // letzter Halt der vorigen Fahrt
          trip = tripIdx.get(tripId) ?? 0;
          lastTripId = tripId;
          lastTrip = trip;
        }
        if (!trip) continue;
        const cols = parseCsvLine(raw);
        const t = normTime(cols[idx.dep] || cols[idx.arr] || '');
        const cur = { trip, station: stationOf(cols[idx.stop] ?? ''), time: t, inWindow: !!t && t >= GTFS_WINDOW_FROM && t < GTFS_WINDOW_TO, pickup: idx.pickup < 0 || (cols[idx.pickup] ?? '') !== '1' };
        if (held) commit(held);
        held = cur;
      }
      if (batch.length) flush(batch);
    }

    // Stationen mit Abfahrten am Stichtag, Linien und Fahrten des Zeitfensters
    const insStop = db.prepare('INSERT INTO stop (id, name, lon, lat, day) VALUES (?, ?, ?, ?, ?)');
    const insIdx = db.prepare('INSERT INTO stop_idx (id, minx, maxx, miny, maxy) VALUES (?, ?, ?, ?, ?)');
    const insRoute = db.prepare('INSERT INTO route (id, m, name) VALUES (?, ?, ?)');
    const insTrip = db.prepare('INSERT INTO trip (id, route) VALUES (?, ?)');
    db.transaction(() => {
      for (let i = 1; i < stations.length; i++) {
        const n = day[i] ?? 0;
        if (!n) continue;
        const s = stations[i]!;
        insStop.run(i, s.name || null, s.lon, s.lat, n);
        insIdx.run(i, s.lon, s.lon, s.lat, s.lat);
        stats.stations++;
      }
      const usedRoutes = new Set<number>();
      for (const t of usedTrips) {
        insTrip.run(t, tripRoute[t]!);
        usedRoutes.add(tripRoute[t]!);
      }
      for (const id of usedRoutes) {
        const r = routes[id]!;
        insRoute.run(id, TRANSIT_MODES.indexOf(r.mode), r.name || null);
        stats.routes++;
      }
    })();
    stats.seconds = Math.round((Date.now() - t0) / 1000);
    const m = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
    const refDate = stats.refDate;
    const refIso = `${refDate.slice(0, 4)}-${refDate.slice(4, 6)}-${refDate.slice(6, 8)}`;
    for (const [k, v] of Object.entries({ version: String(GTFS_DB_VERSION), builtAt: new Date().toISOString(), refDate: refIso, window: `${GTFS_WINDOW_FROM}-${GTFS_WINDOW_TO}`, validFrom: minDate, validTo: maxDate, counts: JSON.stringify(stats), ...(skipped.length ? { skippedFeeds: skipped.join(',') } : {}), ...meta })) m.run(k, v);
    db.exec('ANALYZE');
  } finally {
    db.close();
  }
  return stats;
}

/* ------------------------------------------------------------------ */
/* Abfrage                                                             */
/* ------------------------------------------------------------------ */

let cached: { file: string; mtime: number; db: Database.Database; meta: Record<string, string> } | null = null;

/** Datei öffnen (nur lesen), bei neuer Datei neu; null ohne gültige Datei oder bei alter Version */
export function openGtfsDb(file: string): { db: Database.Database; meta: Record<string, string> } | null {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return null;
  }
  if (cached && cached.file === file && cached.mtime === st.mtimeMs) return cached;
  closeGtfsDb();
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true });
    const meta = Object.fromEntries((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((r) => [r.key, r.value]));
    if (Number(meta.version) !== GTFS_DB_VERSION) {
      db.close();
      return null;
    }
    cached = { file, mtime: st.mtimeMs, db, meta };
    return cached;
  } catch {
    return null;
  }
}

export function closeGtfsDb(): void {
  try {
    cached?.db.close();
  } catch {
    /* schon zu */
  }
  cached = null;
}

export interface GtfsStation {
  id: number;
  name?: string;
  lon: number;
  lat: number;
  /** Abfahrten am ganzen Stichtag */
  day: number;
}

/** Stationen im Rechteck um `center` (Halbkante radiusM); null ohne Datei */
export function gtfsStationsAround(file: string, center: LonLat, radiusM: number): GtfsStation[] | null {
  const h = openGtfsDb(file);
  if (!h) return null;
  const dLat = radiusM / 111_195;
  const dLon = radiusM / (111_195 * Math.cos((center[1] * Math.PI) / 180));
  const rowsOut = h.db
    .prepare('SELECT s.id, s.name, s.lon, s.lat, s.day FROM stop_idx i JOIN stop s ON s.id = i.id WHERE i.maxx >= ? AND i.minx <= ? AND i.maxy >= ? AND i.miny <= ?')
    .all(center[0] - dLon, center[0] + dLon, center[1] - dLat, center[1] + dLat) as { id: number; name: string | null; lon: number; lat: number; day: number }[];
  return rowsOut.map((r) => ({ id: r.id, ...(r.name ? { name: r.name } : {}), lon: r.lon, lat: r.lat, day: r.day }));
}

export interface GtfsDeparture {
  trip: number;
  mode: TransitMode;
  line?: string;
}

/** Abfahrten im Zeitfenster an den Stationen (je Fahrt einmal, auch wenn sie mehrere der Stationen anfährt) */
export function gtfsDepartures(file: string, stationIds: readonly number[]): GtfsDeparture[] {
  const h = openGtfsDb(file);
  if (!h || !stationIds.length) return [];
  const seen = new Map<number, GtfsDeparture>();
  for (let i = 0; i < stationIds.length; i += 500) {
    const chunk = stationIds.slice(i, i + 500);
    const found = h.db
      .prepare(`SELECT DISTINCT d.trip, r.m, r.name FROM dep d JOIN trip t ON t.id = d.trip JOIN route r ON r.id = t.route WHERE d.stop IN (${chunk.map(() => '?').join(',')})`)
      .all(...chunk) as { trip: number; m: number; name: string | null }[];
    for (const f of found) if (!seen.has(f.trip)) seen.set(f.trip, { trip: f.trip, mode: TRANSIT_MODES[f.m] ?? 'other', ...(f.name ? { line: f.name } : {}) });
  }
  return [...seen.values()];
}

export interface GtfsMapStop extends GtfsStation {
  /** Verkehrsmittel mit Abfahrten im Zeitfenster, häufigstes zuerst */
  modes: TransitMode[];
  /** Liniennamen je Verkehrsmittel (natürlich sortiert) */
  lines: Partial<Record<TransitMode, string[]>>;
}

/**
 * Haltestellen für den Standort-Plan: Stationen im Rechteck um `center` mit regulären Abfahrten im Zeitfenster am Stichtag –
 * Halte, die nur bei Umleitungen oder Sonderverkehr bedient werden, haben dort keine und fallen weg. null ohne Datei.
 */
export function gtfsMapStops(file: string, center: LonLat, radiusM: number): GtfsMapStop[] | null {
  const around = gtfsStationsAround(file, center, radiusM);
  if (!around) return null;
  const h = openGtfsDb(file)!;
  const byId = new Map(around.filter((s) => s.day > 0).map((s) => [s.id, { ...s, n: new Map<TransitMode, number>(), names: new Map<TransitMode, Set<string>>() }]));
  const ids = [...byId.keys()];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = h.db
      .prepare(`SELECT d.stop AS stop, r.m AS m, r.name AS name, COUNT(*) AS n FROM dep d JOIN trip t ON t.id = d.trip JOIN route r ON r.id = t.route WHERE d.stop IN (${chunk.map(() => '?').join(',')}) GROUP BY d.stop, r.m, r.name`)
      .all(...chunk) as { stop: number; m: number; name: string | null; n: number }[];
    for (const r of rows) {
      const st = byId.get(r.stop)!;
      const mode = TRANSIT_MODES[r.m] ?? 'other';
      st.n.set(mode, (st.n.get(mode) ?? 0) + r.n);
      if (r.name?.trim()) {
        const set = st.names.get(mode) ?? new Set<string>();
        set.add(r.name.trim());
        st.names.set(mode, set);
      }
    }
  }
  const out: GtfsMapStop[] = [];
  for (const { n, names, ...s } of byId.values()) {
    if (!n.size) continue;
    const modes = [...n.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m);
    const lines: GtfsMapStop['lines'] = {};
    for (const [m, set] of names) lines[m] = [...set].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
    out.push({ ...s, modes, lines });
  }
  return out;
}

/** Stand der Datei für Quelle und Rechenspeicher; null ohne Datei */
export function gtfsInfo(file: string): { refDate: string; builtAt: string; stand?: string; stamp: string } | null {
  const h = openGtfsDb(file);
  if (!h) return null;
  const lm = h.meta.lastModified ? new Date(h.meta.lastModified) : null;
  const stand = lm && !Number.isNaN(lm.getTime()) ? lm.toISOString().slice(0, 10) : undefined;
  return { refDate: h.meta.refDate ?? '', builtAt: h.meta.builtAt ?? '', ...(stand ? { stand } : {}), stamp: `${h.meta.builtAt ?? ''}|${h.meta.refDate ?? ''}` };
}

/* ------------------------------------------------------------------ */
/* Aufbau und Zeitplan                                                 */
/* ------------------------------------------------------------------ */

let running: Promise<GtfsBuildResult> | null = null;

export interface GtfsBuildResult {
  skipped?: 'current' | 'running';
  stats?: GtfsImportStats;
  bytes?: number;
  zipBytes?: number;
  seconds?: number;
}

async function remoteDate(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
    return r.ok ? r.headers.get('last-modified') : null;
  } catch {
    return null;
  }
}

function gtfsWorkFiles(dir: string): string[] {
  const extra = Array.from({ length: 8 }, (_, i) => [`extra-${i}.zip`, `extra-${i}.zip.part`]).flat();
  return ['source.zip', 'source.zip.part', 'gtfs.sqlite.new', ...extra].map((f) => path.join(dir, f));
}

async function download(url: string, to: string): Promise<void> {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
  if (!r.ok || !r.body) throw new Error(`Download HTTP ${r.status} (${url})`);
  await pipeline(Readable.fromWeb(r.body as import('node:stream/web').ReadableStream), fs.createWriteStream(`${to}.part`));
  fs.renameSync(`${to}.part`, to);
}

/**
 * Fahrplandatei neu aufbauen, wenn sie fehlt, eine alte Version hat oder der Feed beim Anbieter neuer ist (`force`: immer).
 * `zip`: vorhandene ZIP-Datei statt Download (lokal, Fehlersuche). Höchstens ein Lauf (Sperrdatei, älter als 3 h = verwaist).
 */
export function buildGtfsDb(cfg: Pick<AppConfig, 'filesDir'>, opts: { url?: string; zip?: string; extraUrls?: string[]; force?: boolean; log?: (m: string) => void } = {}): Promise<GtfsBuildResult> {
  if (running) return Promise.resolve({ skipped: 'running' });
  const log = opts.log ?? ((m: string) => console.log(`[gtfs] ${m}`));
  const url = opts.url ?? process.env.GTFS_URL ?? DEFAULT_GTFS_URL;
  const extraUrls = opts.extraUrls ?? gtfsExtraUrls();
  const file = gtfsDbPath(cfg);
  const dir = path.dirname(file);
  const lock = path.join(dir, 'build.lock');
  running = (async (): Promise<GtfsBuildResult> => {
    fs.mkdirSync(dir, { recursive: true });
    try {
      if (Date.now() - fs.statSync(lock).mtimeMs < 3 * 3600_000) return { skipped: 'running' };
    } catch {
      /* keine Sperre */
    }
    fs.writeFileSync(lock, String(process.pid));
    const t0 = Date.now();
    const zip = opts.zip ?? path.join(dir, 'source.zip');
    const tmp = `${file}.new`;
    try {
      const lastModified = opts.zip ? '' : await remoteDate(url);
      const extraModified = opts.zip ? '' : (await Promise.all(extraUrls.map((u) => remoteDate(u)))).map((d) => d ?? '').join(',');
      const cur = openGtfsDb(file)?.meta;
      if (!opts.force && !opts.zip && cur && lastModified && cur.lastModified === lastModified && (cur.extraSources ?? '') === extraUrls.join(',') && (cur.extraModified ?? '') === extraModified) {
        log(`Feed unverändert (${lastModified}) – nichts zu tun`);
        return { skipped: 'current' };
      }
      const extraZips: string[] = [];
      if (!opts.zip) {
        log(`lade ${url}`);
        await download(url, zip);
        for (const [i, u] of extraUrls.entries()) {
          const to = path.join(dir, `extra-${i}.zip`);
          try {
            log(`lade ${u}`);
            await download(u, to);
            extraZips.push(to);
          } catch (e) {
            // ein fehlender Zusatzfeed hält den Aufbau nicht auf
            log(`Zusatzfeed nicht geladen: ${(e as Error).message}`);
          }
        }
      }
      const zipBytes = [zip, ...extraZips].reduce((s, f) => s + fs.statSync(f).size, 0);
      log(`lese ${Math.round(zipBytes / 1e6)} MB`);
      const stats = await importGtfsZip(
        [zip, ...extraZips],
        tmp,
        { source: opts.zip ? path.basename(opts.zip) : url, lastModified: lastModified ?? '', extraSources: opts.zip ? '' : extraUrls.join(','), extraModified, licence: 'CC BY 4.0' },
        { log }
      );
      fs.renameSync(tmp, file);
      const bytes = fs.statSync(file).size;
      const seconds = Math.round((Date.now() - t0) / 1000);
      log(`fertig in ${seconds} s: Stichtag ${stats.refDate}, ${stats.stations} Stationen, ${stats.departuresWindow} Abfahrten 7–9 Uhr, ${Math.round(bytes / 1e6)} MB`);
      return { stats, bytes, zipBytes, seconds };
    } finally {
      for (const f of [tmp, lock, ...(opts.zip ? [] : [zip, `${zip}.part`, ...gtfsWorkFiles(dir).filter((x) => path.basename(x).startsWith('extra-'))])]) fs.rmSync(f, { force: true });
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/**
 * Zeitplan im API-Prozess: stündlich prüfen; fehlt die Datei (oder hat sie eine alte Version), sofort aufbauen; ist sie älter als
 * 7 Tage, nachts zwischen 1 und 3 Uhr (vor dem OSM-Fenster 3–5 Uhr). GTFS_AUTO=off schaltet ab; ohne NODE_ENV=production nur mit
 * GTFS_AUTO=on (lokal kein 280-MB-Download). Nach einem Fehlschlag 24 h Pause.
 */
export function scheduleGtfsRefresh(cfg: Pick<AppConfig, 'filesDir' | 'offlineLayers'>): void {
  const auto = process.env.GTFS_AUTO ?? (process.env.NODE_ENV === 'production' ? 'on' : 'off');
  if (auto !== 'on' || cfg.offlineLayers) return;
  const dir = path.dirname(gtfsDbPath(cfg));
  // nur ein API-Prozess: eine Sperre beim Start stammt von einem abgebrochenen Lauf
  for (const f of [path.join(dir, 'build.lock'), ...gtfsWorkFiles(dir)]) fs.rmSync(f, { force: true });
  let failedAt = 0;
  const check = () => {
    if (Date.now() - failedAt < 24 * 3600_000) return;
    const h = openGtfsDb(gtfsDbPath(cfg));
    const built = h ? Date.parse(h.meta.builtAt ?? '') : NaN;
    const hour = new Date().getHours();
    // andere Zusatzfeeds als beim letzten Aufbau (z. B. VVO neu hinzugekommen): gleich neu aufbauen, die alte Datei bleibt bis dahin
    const extrasChanged = !!h && (h.meta.extraSources ?? '') !== gtfsExtraUrls().join(',');
    const due = !h || extrasChanged || (!(Date.now() - built < 7 * 24 * 3600_000) && hour >= 1 && hour < 3);
    if (due)
      void buildGtfsDb(cfg).catch((e) => {
        failedAt = Date.now();
        console.warn('[gtfs] Aufbau fehlgeschlagen:', (e as Error).message);
      });
  };
  setTimeout(check, 90_000).unref();
  setInterval(check, 3600_000).unref();
}
