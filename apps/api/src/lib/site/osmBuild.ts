// Aufbau der eigenen OSM-Dateien für die Standortanalyse (Dok. 56 §7) und das Standort-Tool (Dok. 59): Deutschland-Auszug von
// Geofabrik (≈ 4,9 GB, täglich neu) wird EINMAL geladen und speist zwei Dateien:
//   - pois.sqlite (osmDb.ts): Ziele und Grünflächen für die Erreichbarkeit,
//   - plan.sqlite (planDb.ts): Gebäude, Wegenetz, Bahn, Gewässer, Grün, Bäume für den 2D-Analyseplan und das eigene Routing.
// Je Datei osmium tags-filter, dann osmium export als GeoJSON-Folge direkt in den Import, dann atomarer Austausch. Läuft im
// API-Container (osmium-tool ist im Image) mit niedriger Priorität.
//
// Zeitplan (scheduleOsmRefresh): in Produktion beim Start, wenn eine Datei fehlt (oder eine ältere Formatversion hat), sonst
// wöchentlich nachts (3–5 Uhr), wenn der Auszug älter als 7 Tage ist. Gemessen 18.11.2026 auf dem Staging-Server mit Sachsen
// (270 MB): pois 43 s.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import Database from 'better-sqlite3';
import type { AppConfig } from '../../config.js';
import { importGeojsonSeq, openOsmDb, osmDbPath, osmIncomplete, OSM_DB_VERSION, type ImportStats } from './osmDb.js';
import { importPlanGeojsonSeq, importPlanRoutesOpl, openPlanDb, planDbPath, planIncomplete, PLAN_DB_VERSION, PLAN_OSMIUM_FILTERS, type PlanImportStats, type RouteImportStats } from './planDb.js';

export const DEFAULT_PBF_URL = 'https://download.geofabrik.de/europe/germany-latest.osm.pbf';

/** Filter für osmium tags-filter – dieselben Themen wie die Overpass-Abfrage in poi.ts */
export const OSMIUM_FILTERS = [
  'nwr/amenity=kindergarten,childcare,school,pharmacy,doctors,clinic,hospital,theatre,cinema,library,community_centre,arts_centre,car_sharing',
  // Gastronomie (Eignungsprofil Stufe 5): ältere Dateien ohne meta.gastro baut die nächste Nacht neu (osmIncomplete)
  'nwr/amenity=restaurant,cafe,fast_food,bar,pub',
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
  planStats?: PlanImportStats;
  routeStats?: RouteImportStats;
  osmDate?: string;
  seconds?: number;
  /** welche Dateien neu gebaut wurden */
  built?: ('pois' | 'plan')[];
}

let running: Promise<BuildResult> | null = null;

/** Linien-Import gescheitert: in der Datei vermerken (meta.routes = -1), Tabellen bleiben leer */
function markRoutesFailed(file: string) {
  try {
    const db = new Database(file);
    db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run('routes', '-1');
    db.close();
  } catch {
    /* Datei unbrauchbar: der Austausch scheitert ohnehin */
  }
}

/** Stand des Auszugs beim Anbieter (Last-Modified) */
async function remoteDate(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
    return r.ok ? r.headers.get('last-modified') : null;
  } catch {
    return null;
  }
}

/** Arbeitsdateien eines Laufs (werden am Ende und beim Start des Prozesses entfernt) */
/**
 * Knotenspeicher für osmium export auf der Platte statt im RAM: die Plan-Auswahl für Deutschland (alle Gebäude und Wege)
 * hat Hunderte Millionen Knoten, der Standard-Index im Speicher lief auf dem 8-GB-Server in „Out of memory“ (19.11.2026).
 * sparse_file_array braucht 16 Byte je Knoten auf der Platte; die Datei wird nach jedem Export gelöscht.
 */
function exportIndex(dir: string): string[] {
  return ['-i', `sparse_file_array,${path.join(dir, 'nodes.idx')}`];
}

function workFiles(dir: string): string[] {
  return ['source.osm.pbf', 'source.osm.pbf.part', 'filtered.osm.pbf', 'plan-filtered.osm.pbf', 'pois.sqlite.new', 'plan.sqlite.new', 'plan.sqlite.new.stage', 'nodes.idx'].map((f) => path.join(dir, f));
}

export interface BuildOptions {
  url?: string;
  /** auch wenn der Auszug beim Anbieter nicht neuer ist */
  force?: boolean;
  /** nur eine der beiden Dateien bauen */
  only?: 'pois' | 'plan';
  log?: (m: string) => void;
}

/**
 * Dateien neu aufbauen – nur die, die fehlen, eine alte Formatversion haben oder älter als der Auszug beim Anbieter sind
 * (`force`: alle gewählten). Höchstens ein Lauf gleichzeitig (auch über einen Neustart hinweg nicht doppelt: Sperrdatei, älter
 * als 3 h gilt als verwaist).
 */
export function buildOsmDb(cfg: Pick<AppConfig, 'filesDir'>, opts: BuildOptions = {}): Promise<BuildResult> {
  if (running) return Promise.resolve({ skipped: 'running' });
  const log = opts.log ?? ((m: string) => console.log(`[osm] ${m}`));
  const url = opts.url ?? process.env.OSM_PBF_URL ?? DEFAULT_PBF_URL;
  const file = osmDbPath(cfg);
  const planFile = planDbPath(cfg);
  const dir = path.dirname(file);
  const lock = path.join(dir, 'build.lock');
  running = (async (): Promise<BuildResult> => {
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.dirname(planFile), { recursive: true });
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
    const planFiltered = path.join(dir, 'plan-filtered.osm.pbf');
    const tmp = `${file}.new`;
    const planTmp = `${planFile}.new`;
    try {
      const lastModified = await remoteDate(url);
      const isCurrent = (meta: Record<string, string> | undefined, version: number) =>
        !!meta && !!lastModified && meta.lastModified === lastModified && Number(meta.version) === version;
      // Ziel-Datei ohne Gastronomie (vor Stufe 5 gebaut) gilt als veraltet, auch bei unverändertem Auszug
      const poisMeta = openOsmDb(file)?.meta;
      const wantPois = opts.only !== 'plan' && (opts.force || !isCurrent(poisMeta, OSM_DB_VERSION) || osmIncomplete(poisMeta));
      // Plan-Datei ohne Linien-Import, Löcher oder Querungshilfen (älterer Aufbau) gilt als veraltet, auch bei unverändertem Auszug
      const planMeta = openPlanDb(planFile)?.meta;
      const wantPlan = opts.only !== 'pois' && (opts.force || !isCurrent(planMeta, PLAN_DB_VERSION) || planIncomplete(planMeta));
      if (!wantPois && !wantPlan) {
        log(`Auszug unverändert (${lastModified}) – nichts zu tun`);
        return { skipped: 'current' };
      }
      log(`lade ${url} (für ${[wantPois && 'pois', wantPlan && 'plan'].filter(Boolean).join(' + ')})`);
      const r = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow' });
      if (!r.ok || !r.body) throw new Error(`Download HTTP ${r.status}`);
      await pipeline(Readable.fromWeb(r.body as import('node:stream/web').ReadableStream), fs.createWriteStream(`${pbf}.part`));
      fs.renameSync(`${pbf}.part`, pbf);
      log(`Download fertig (${Math.round(fs.statSync(pbf).size / 1e6)} MB) – filtere`);
      // beide Filter aus derselben Quelle, dann die große Quelldatei sofort löschen (Platz)
      if (wantPois) await run('osmium', ['tags-filter', '--overwrite', '-o', filtered, pbf, ...OSMIUM_FILTERS]).done;
      if (wantPlan) await run('osmium', ['tags-filter', '--overwrite', '-o', planFiltered, pbf, ...PLAN_OSMIUM_FILTERS]).done;
      fs.rmSync(pbf, { force: true });
      const osmDate = lastModified ? new Date(lastModified).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
      const meta = { source: url, lastModified: lastModified ?? '', osmDate };
      const res: BuildResult = { osmDate, built: [] };
      if (wantPois) {
        log('exportiere und importiere Ziele (pois.sqlite)');
        const exp = run('osmium', ['export', ...exportIndex(dir), '-f', 'geojsonseq', '-a', 'type,id', '-o', '-', filtered], { stdout: 'pipe' });
        const [stats] = await Promise.all([importGeojsonSeq(exp.child.stdout!, tmp, meta), exp.done]);
        fs.renameSync(tmp, file);
        fs.rmSync(filtered, { force: true });
        fs.rmSync(path.join(dir, 'nodes.idx'), { force: true });
        res.stats = stats;
        res.built!.push('pois');
        log(`pois fertig: ${stats.pois} Ziele, ${stats.areas} Flächen, ${stats.lines} Flüsse`);
      }
      if (wantPlan) {
        log('exportiere und importiere Plan-Grundlagen (plan.sqlite)');
        const exp = run('osmium', ['export', ...exportIndex(dir), '-f', 'geojsonseq', '-a', 'type,id', '-o', '-', planFiltered], { stdout: 'pipe' });
        const [planStats] = await Promise.all([importPlanGeojsonSeq(exp.child.stdout!, planTmp, meta), exp.done]);
        // ÖPNV-Linien: Route-Relationen als OPL (osmium export liefert für sie keine Geometrie). Scheitert das, bleibt die Datei
        // ohne Linien nutzbar; meta.routes = -1 verhindert, dass die stündliche Prüfung deswegen immer wieder neu baut
        try {
          const cat = run('osmium', ['cat', '-t', 'relation', '-f', 'opl,add_metadata=false', '-o', '-', planFiltered], { stdout: 'pipe' });
          const [routeStats] = await Promise.all([importPlanRoutesOpl(cat.child.stdout!, planTmp), cat.done]);
          res.routeStats = routeStats;
          log(`Linien: ${routeStats.routes} Relationen, ${routeStats.ways} Wege`);
        } catch (e) {
          log(`Linien nicht importiert: ${(e as Error).message}`);
          markRoutesFailed(planTmp);
        }
        fs.renameSync(planTmp, planFile);
        res.planStats = planStats;
        res.built!.push('plan');
        const mb = Math.round(fs.statSync(planFile).size / 1e6);
        log(`plan fertig: ${planStats.buildings} Gebäude, ${planStats.ways} Wege, ${planStats.trees} Bäume, ${mb} MB`);
      }
      res.seconds = Math.round((Date.now() - t0) / 1000);
      log(`fertig in ${res.seconds} s (Stand ${osmDate})`);
      return res;
    } finally {
      for (const f of [...workFiles(dir), planTmp, `${planTmp}.stage`, tmp, lock]) fs.rmSync(f, { force: true });
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/**
 * Zeitplan im API-Prozess (kein Cron nötig): stündlich prüfen; fehlt eine der Dateien (oder hat die Plan-Datei eine alte Version), sofort aufbauen; ist der Auszug älter als
 * 7 Tage, nachts zwischen 3 und 5 Uhr. Abschaltbar mit OSM_AUTO=off; ohne NODE_ENV=production nur mit OSM_AUTO=on
 * (lokal soll kein 5-GB-Download starten).
 */
export function scheduleOsmRefresh(cfg: Pick<AppConfig, 'filesDir' | 'offlineLayers'>): void {
  const auto = process.env.OSM_AUTO ?? (process.env.NODE_ENV === 'production' ? 'on' : 'off');
  if (auto !== 'on' || cfg.offlineLayers) return;
  // es gibt nur einen API-Prozess: eine Sperre beim Start stammt von einem abgebrochenen Lauf (Neustart, Ausrollen)
  const dir = path.dirname(osmDbPath(cfg));
  for (const f of [path.join(dir, 'build.lock'), ...workFiles(dir), `${planDbPath(cfg)}.new`, `${planDbPath(cfg)}.new.stage`]) fs.rmSync(f, { force: true });
  // nach einem Fehlschlag 24 h warten – sonst lädt die stündliche Prüfung bei fehlender Datei immer wieder 5 GB
  let failedAt = 0;
  const check = () => {
    if (Date.now() - failedAt < 24 * 3600_000) return;
    const h = openOsmDb(osmDbPath(cfg));
    const plan = openPlanDb(planDbPath(cfg)); // null auch bei alter Formatversion
    const built = h ? Date.parse(h.meta.builtAt ?? '') : NaN;
    const hour = new Date().getHours();
    // Plan-Datei ohne ÖPNV-Linien, Löcher oder Querungshilfen bzw. Ziel-Datei ohne Gastronomie (vor dem 19.11.2026 gebaut): in
    // der nächsten Nacht neu bauen
    const incomplete = ((!!plan && planIncomplete(plan.meta)) || (!!h && osmIncomplete(h.meta))) && hour >= 3 && hour < 5;
    const due = !h || !plan || incomplete || (Date.now() - built > 7 * 24 * 3600_000 && hour >= 3 && hour < 5);
    if (due)
      void buildOsmDb(cfg).catch((e) => {
        failedAt = Date.now();
        console.warn('[osm] Aufbau fehlgeschlagen:', (e as Error).message);
      });
  };
  setTimeout(check, 60_000).unref();
  setInterval(check, 3600_000).unref();
}
