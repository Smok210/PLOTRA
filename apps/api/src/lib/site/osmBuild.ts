// Aufbau der eigenen OSM-Datei für die Standortanalyse (Dok. 56 §7): Deutschland-Auszug von Geofabrik (≈ 4,9 GB, täglich neu),
// osmium tags-filter auf Ziele und Grünflächen, osmium export als GeoJSON-Folge direkt in den Import (osmDb.ts), dann wird die
// Datei atomar ausgetauscht. Läuft im API-Container (osmium-tool ist im Image) mit niedriger Priorität.
//
// Zeitplan (scheduleOsmRefresh): in Produktion beim Start, wenn die Datei fehlt, sonst wöchentlich nachts (3–5 Uhr), wenn der
// Auszug älter als 7 Tage ist. Gemessen 18.11.2026 auf dem Staging-Server mit Sachsen (270 MB): 43 s.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import type { AppConfig } from '../../config.js';
import { importGeojsonSeq, openOsmDb, osmDbPath, OSM_DB_VERSION, type ImportStats } from './osmDb.js';

export const DEFAULT_PBF_URL = 'https://download.geofabrik.de/europe/germany-latest.osm.pbf';

/** Filter für osmium tags-filter – dieselben Themen wie die Overpass-Abfrage in poi.ts */
export const OSMIUM_FILTERS = [
  'nwr/amenity=kindergarten,childcare,school,pharmacy,doctors,clinic,hospital,theatre,cinema,library,community_centre,arts_centre,car_sharing',
  'nwr/healthcare=doctor',
  'nwr/shop=supermarket,bakery,chemist',
  'nwr/leisure=playground,sports_centre,swimming_pool,sports_hall,stadium,pitch,park,garden',
  'n/highway=bus_stop',
  'n/railway=tram_stop,station,halt',
  'nwr/landuse=forest,recreation_ground,grass,meadow,allotments,cemetery,village_green',
  'nwr/natural=wood,water,scrub,heath,grassland',
  'w/waterway=river',
];

const UA = 'PLOTRA-Standortanalyse/1.0 (OSM-Auszug, wöchentlich)';

function run(cmd: string, args: string[], opts: { stdout?: 'pipe' } = {}) {
  // niedrige Priorität: die API bleibt bedienbar
  const child = spawn('nice', ['-n', '15', cmd, ...args], { stdio: ['ignore', opts.stdout ?? 'ignore', 'pipe'] });
  let err = '';
  child.stderr?.on('data', (d) => (err = (err + String(d)).slice(-2000)));
  const done = new Promise<void>((ok, fail) => {
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? ok() : fail(new Error(`${cmd} ${args[0]} beendet mit ${code}: ${err.trim()}`))));
  });
  return { child, done };
}

export interface BuildResult {
  skipped?: 'current' | 'running';
  stats?: ImportStats;
  osmDate?: string;
  seconds?: number;
}

let running: Promise<BuildResult> | null = null;

/** Stand des Auszugs beim Anbieter (Last-Modified) */
async function remoteDate(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
    return r.ok ? r.headers.get('last-modified') : null;
  } catch {
    return null;
  }
}

/**
 * Datei neu aufbauen. `force`: auch wenn der Auszug beim Anbieter nicht neuer ist. Höchstens ein Lauf gleichzeitig (auch über
 * einen Neustart hinweg nicht doppelt: Sperrdatei, älter als 3 h gilt als verwaist).
 */
export function buildOsmDb(cfg: Pick<AppConfig, 'filesDir'>, opts: { url?: string; force?: boolean; log?: (m: string) => void } = {}): Promise<BuildResult> {
  if (running) return Promise.resolve({ skipped: 'running' });
  const log = opts.log ?? ((m: string) => console.log(`[osm] ${m}`));
  const url = opts.url ?? process.env.OSM_PBF_URL ?? DEFAULT_PBF_URL;
  const file = osmDbPath(cfg);
  const dir = path.dirname(file);
  const lock = path.join(dir, 'build.lock');
  running = (async (): Promise<BuildResult> => {
    fs.mkdirSync(dir, { recursive: true });
    try {
      const st = fs.statSync(lock);
      if (Date.now() - st.mtimeMs < 3 * 3600_000) return { skipped: 'running' };
    } catch {
      /* keine Sperre */
    }
    fs.writeFileSync(lock, String(process.pid));
    const t0 = Date.now();
    const pbf = path.join(dir, 'source.osm.pbf');
    const filtered = path.join(dir, 'filtered.osm.pbf');
    const tmp = `${file}.new`;
    try {
      const lastModified = await remoteDate(url);
      const current = openOsmDb(file);
      if (!opts.force && current && lastModified && current.meta.lastModified === lastModified && Number(current.meta.version) === OSM_DB_VERSION) {
        log(`Auszug unverändert (${lastModified}) – nichts zu tun`);
        return { skipped: 'current' };
      }
      log(`lade ${url}`);
      const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
      if (!r.ok || !r.body) throw new Error(`Download HTTP ${r.status}`);
      await pipeline(Readable.fromWeb(r.body as import('node:stream/web').ReadableStream), fs.createWriteStream(`${pbf}.part`));
      fs.renameSync(`${pbf}.part`, pbf);
      log(`Download fertig (${Math.round(fs.statSync(pbf).size / 1e6)} MB) – filtere`);
      await run('osmium', ['tags-filter', '--overwrite', '-o', filtered, pbf, ...OSMIUM_FILTERS]).done;
      fs.rmSync(pbf, { force: true });
      log('exportiere und importiere');
      const exp = run('osmium', ['export', '-f', 'geojsonseq', '-a', 'type,id', '-o', '-', filtered], { stdout: 'pipe' });
      const osmDate = lastModified ? new Date(lastModified).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
      const [stats] = await Promise.all([importGeojsonSeq(exp.child.stdout!, tmp, { source: url, lastModified: lastModified ?? '', osmDate }), exp.done]);
      fs.renameSync(tmp, file);
      const seconds = Math.round((Date.now() - t0) / 1000);
      log(`fertig in ${seconds} s: ${stats.pois} Ziele, ${stats.areas} Flächen, ${stats.lines} Flüsse (Stand ${osmDate})`);
      return { stats, osmDate, seconds };
    } finally {
      for (const f of [pbf, `${pbf}.part`, filtered, tmp, lock]) fs.rmSync(f, { force: true });
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/**
 * Zeitplan im API-Prozess (kein Cron nötig): stündlich prüfen; fehlt die Datei, sofort aufbauen; ist der Auszug älter als
 * 7 Tage, nachts zwischen 3 und 5 Uhr. Abschaltbar mit OSM_AUTO=off; ohne NODE_ENV=production nur mit OSM_AUTO=on
 * (lokal soll kein 5-GB-Download starten).
 */
export function scheduleOsmRefresh(cfg: Pick<AppConfig, 'filesDir' | 'offlineLayers'>): void {
  const auto = process.env.OSM_AUTO ?? (process.env.NODE_ENV === 'production' ? 'on' : 'off');
  if (auto !== 'on' || cfg.offlineLayers) return;
  // es gibt nur einen API-Prozess: eine Sperre beim Start stammt von einem abgebrochenen Lauf (Neustart, Ausrollen)
  const dir = path.dirname(osmDbPath(cfg));
  for (const f of ['build.lock', 'source.osm.pbf', 'source.osm.pbf.part', 'filtered.osm.pbf', 'pois.sqlite.new']) fs.rmSync(path.join(dir, f), { force: true });
  const check = () => {
    const h = openOsmDb(osmDbPath(cfg));
    const built = h ? Date.parse(h.meta.builtAt ?? '') : NaN;
    const hour = new Date().getHours();
    const due = !h || (Date.now() - built > 7 * 24 * 3600_000 && hour >= 3 && hour < 5);
    if (due) void buildOsmDb(cfg).catch((e) => console.warn('[osm] Aufbau fehlgeschlagen:', (e as Error).message));
  };
  setTimeout(check, 60_000).unref();
  setInterval(check, 3600_000).unref();
}
