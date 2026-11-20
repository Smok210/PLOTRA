// Markt im Eignungsprofil (Dok. 60 §4.6, Entscheidung D: Kennzahlen ohne Note, nicht in der Gewichtung; Nutzerentscheidung 19.11.2026:
// zunächst nur kostenlose Quellen). Geprüft 19.11.2026:
// - Zensus 2022 (Zensusatlas-WMS, IT.NRW, bundesweit; Datenlizenz Deutschland – Namensnennung 2.0): Nettokaltmiete, Leerstandsquote,
//   marktaktive Leerstandsquote, Eigentümerquote, Wohnfläche je Wohnung je Gitterzelle 100 m (Grundstück), 1 km (Viertel) und 10 km
//   (Umgebung, Vergleich). Gemeinde- und Kreiswerte liefert der Dienst nicht; die Zensus-Datenbank (GENESIS) gibt Tabellen nur nach
//   (kostenloser) Anmeldung heraus – der Gastzugang darf nur suchen.
// - Bundeswert der Nettokaltmiete 7,28 €/m² (Zensus 2022, veröffentlicht am 25.06.2024; zitiert u. a. vom Statistischen Landesamt
//   Sachsen-Anhalt). Für Leerstand und Eigentümerquote war kein Bundeswert aus amtlicher Quelle sicher zu belegen – daher nur 10 km.
// - Bodenrichtwert: aus der Standortanalyse (landValue.ts, keine eigene Abfrage).
//
// Speicher `site_market` je Projekt (Punkt + Revision), Lauf im Hintergrund wie die Umweltdaten (nur Koordinaten an den Dienst).
// Antwortformat des Dienstes: siehe zensus.ts; die 10-km-Ebene nennt OBJECTID zuerst, darum wird hier der Wert über den Feldnamen
// gewählt (erstes Feld, das weder OBJECTID noch Zusatzwert „_ZW_“ ist).
import type { Ctx } from '../../context.js';
import { fromJson, toJson } from '../../db.js';
import { lonLatToWebMercator } from '../environment/wmsQuery.js';
import { nowIso } from '../ids.js';
import { ZENSUS_WMS } from '../layerCatalog.js';
import type { MarketFigure, MarketFigureId, MarketSource, MissingReason, SuitabilityMarket } from './suitabilityTypes.js';
import type { LandValues, LonLat, SiteDeps } from './types.js';
import { ZENSUS_SOURCE } from './zensus.js';

/** Version: höher → gespeicherte Werte werden neu abgefragt */
export const MARKET_REVISION = 1;
/** nach einem Ausfall frühestens so viel später neu abfragen (ms) */
export const MARKET_RETRY_MS = 10 * 60 * 1000;

/** Bundeswert der durchschnittlichen Nettokaltmiete, Zensus 2022 (€/m²) */
export const GERMANY_RENT_2022 = 7.28;

export const MARKET_ZENSUS_SOURCE: MarketSource = { ...ZENSUS_SOURCE, name: 'Zensus 2022 (Zensusatlas, Gitterzellen 100 m / 1 km / 10 km)' };

type ZensusFigure = Exclude<MarketFigureId, 'land_value'>;
/** Layer-Stamm, Titelanfang der Antwortzeile, Prozentwert? */
const LAYERS: [ZensusFigure, string, RegExp, boolean][] = [
  ['rent', 'durchschnittMiete', /^Durchschnittliche_Nettokaltmiete/i, false],
  ['vacancy', 'leerstandsquote', /^Leerstandsquote/i, true],
  ['market_vacancy', 'marktleerstandsquote', /^Marktaktive_Leerstandsquote/i, true],
  ['owner_share', 'eigentuemerquote', /^Eigent(ü|ue|u)merquote/i, true],
  ['flat_size', 'wohnflaecheWohnung', /^Wohnfl(ä|ae|a)che_je_Wohnung/i, false],
];
const ZENSUS_FIGURES = LAYERS.map((l) => l[0]);

export type MarketCell = Partial<Record<ZensusFigure, number>>;
export type CellSize = '100m' | '1km' | '10km';

export interface MarketZensus {
  cell: MarketCell;
  km: MarketCell;
  region: MarketCell;
}

export interface StoredMarket {
  revision: number;
  at: LonLat;
  computedAt: string;
  zensus?: MarketZensus;
  /** Grund des Ausfalls (Dienst nicht erreichbar) */
  failed?: string;
}

export function marketInfoUrl(at: LonLat, size: CellSize): string {
  const m = lonLatToWebMercator(at);
  const h = size === '100m' ? 5 : size === '1km' ? 50 : 500;
  const layers = LAYERS.map(([, l]) => `${l}_${size}`).join(',');
  const q = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetFeatureInfo',
    LAYERS: layers,
    QUERY_LAYERS: layers,
    STYLES: '',
    CRS: 'EPSG:3857',
    BBOX: [m.x - h, m.y - h, m.x + h, m.y + h].join(','),
    WIDTH: '11',
    HEIGHT: '11',
    I: '5',
    J: '5',
    INFO_FORMAT: 'text/plain',
    FEATURE_COUNT: '1',
  });
  return `${ZENSUS_WMS}?${q.toString()}`;
}

const num = (s: string | undefined): number | undefined => {
  const t = (s ?? '').trim();
  if (!t || /^null$/i.test(t)) return undefined;
  const v = Number(t.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(v) ? v : undefined;
};

/** Antwort lesen: je Zeile Titel+Feldnamen, dann Werte; Kennzahl = erstes Feld ohne OBJECTID/„_ZW_“ */
export function parseMarketInfo(text: string): MarketCell {
  const out: MarketCell = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('@')) continue;
    const parts = line.slice(1).split(';');
    if (parts[parts.length - 1] === '') parts.pop();
    if (parts.length < 2 || parts.length % 2) continue;
    const n = parts.length / 2;
    const def = LAYERS.find(([, , title]) => title.test(parts[0]!));
    if (!def) continue;
    // erster Feldname hängt am Titel („…_100mdurchschnMieteQM“, „…_10kmOBJECTID“)
    const names = parts.slice(0, n).map((p, i) => (i === 0 ? p.replace(/^.*_(100m|1km|10km)/i, '') : p));
    const idx = names.findIndex((k) => !/^OBJECTID/i.test(k) && !/_ZW_/i.test(k));
    if (idx < 0) continue;
    const value = num(parts[n + idx]);
    if (value === undefined || value < 0) continue;
    out[def[0]] = def[3] ? Math.round(value * 10) / 1000 : value;
  }
  return out;
}

async function cellAt(deps: SiteDeps, at: LonLat, size: CellSize): Promise<MarketCell> {
  const r = await deps.fetch(marketInfoUrl(at, size), { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(deps.timeoutMs) });
  if (!r.ok) throw new Error(`zensus ${r.status}`);
  return parseMarketInfo(await r.text());
}

export async function marketZensusAt(deps: SiteDeps, at: LonLat): Promise<MarketZensus> {
  const [cell, km, region] = await Promise.all([cellAt(deps, at, '100m'), cellAt(deps, at, '1km'), cellAt(deps, at, '10km')]);
  return { cell, km, region };
}

/* ------------------------------------------------------------------ */
/* Kennzahlen zusammensetzen (rein)                                   */
/* ------------------------------------------------------------------ */

export interface MarketInputs {
  /** Zensus-Abfrage; null mit Grund, wenn sie fehlt */
  zensus: MarketZensus | null;
  zensusMissing?: MissingReason;
  /** Bodenrichtwerte aus der Standortanalyse; null mit Grund */
  landValues: LandValues | null;
  landValuesMissing?: MissingReason;
}

const UNIT: Record<MarketFigureId, MarketFigure['unit']> = { land_value: 'eur_sqm', rent: 'eur_sqm', vacancy: 'share', market_vacancy: 'share', owner_share: 'share', flat_size: 'sqm' };

export function buildMarket(inp: MarketInputs): SuitabilityMarket {
  const figures: MarketFigure[] = [];
  const sources: MarketSource[] = [];
  // Bodenrichtwert
  const lv = inp.landValues;
  const cur = lv && !lv.unavailable ? lv.current : undefined;
  const lvMissing: MissingReason | undefined = cur ? undefined : lv?.unavailable ? 'not-in-state' : lv ? 'no-answer' : (inp.landValuesMissing ?? 'service-failed');
  figures.push({
    id: 'land_value',
    unit: 'eur_sqm',
    value: cur?.value ?? null,
    compare: [],
    ...(lvMissing ? { missing: lvMissing } : {}),
    source: lv && !lv.unavailable ? { id: lv.source.id, name: lv.source.name, ...(cur?.stand ? { stand: cur.stand } : lv.source.stand ? { stand: lv.source.stand } : {}) } : null,
    ...(cur
      ? {
          note: {
            year: cur.year,
            ...(lv!.changePa !== undefined && lv!.series.length >= 2 ? { changePa: lv!.changePa, since: lv!.series[0]!.year } : {}),
            ...(cur.use ? { use: cur.use } : {}),
            ...(cur.zone ? { zone: cur.zone } : {}),
          },
        }
      : {}),
  });
  if (lv && !lv.unavailable && cur) sources.push({ id: lv.source.id, name: lv.source.name, attribution: lv.source.attribution, license: lv.source.license, ...(cur.stand ? { stand: cur.stand } : {}), ...(lv.source.url ? { url: lv.source.url } : {}) });
  // Zensus 2022
  const z = inp.zensus;
  for (const id of ZENSUS_FIGURES) {
    const value = z?.cell[id] ?? null;
    const km = z?.km[id] ?? null;
    const region = z?.region[id];
    const compare: MarketFigure['compare'] = [];
    if (region !== undefined) compare.push({ level: 'region', value: region });
    if (id === 'rent') compare.push({ level: 'germany', value: GERMANY_RENT_2022 });
    const missing: MissingReason | undefined = value !== null || km !== null ? undefined : z ? 'no-answer' : (inp.zensusMissing ?? 'service-failed');
    figures.push({ id, unit: UNIT[id], value, km, compare, ...(missing ? { missing } : {}), source: { id: MARKET_ZENSUS_SOURCE.id, name: MARKET_ZENSUS_SOURCE.name, stand: MARKET_ZENSUS_SOURCE.stand! } });
  }
  if (z) sources.push(MARKET_ZENSUS_SOURCE);
  return { figures, sources };
}

/* ------------------------------------------------------------------ */
/* Speicher und Lauf                                                  */
/* ------------------------------------------------------------------ */

const DEFAULT_DEPS: SiteDeps = { fetch: (url, init) => fetch(url, init), timeoutMs: 20_000 };
let depsOverride: SiteDeps | undefined;
/** Nur für Tests: eingespielte Antworten statt Live-Dienst (gilt auch bei offlineLayers) */
export function setMarketDepsOverride(d: SiteDeps | undefined): void {
  depsOverride = d;
}

export function marketEnabled(ctx: Ctx): boolean {
  return !!depsOverride || !ctx.cfg.offlineLayers;
}

const samePoint = (a: LonLat, b: LonLat) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

export function storedMarket(ctx: Ctx, projectId: string, at: LonLat): StoredMarket | null {
  const row = ctx.db.prepare('SELECT revision, data FROM site_market WHERE project_id = ?').get(projectId) as { revision: number; data: string } | undefined;
  if (!row || row.revision !== MARKET_REVISION) return null;
  const m = fromJson<StoredMarket | null>(row.data, null);
  return m && samePoint(m.at, at) ? m : null;
}

/** braucht es einen Lauf? (fehlt, oder Ausfall älter als MARKET_RETRY_MS) */
export function marketStale(m: StoredMarket | null): boolean {
  return !m || (!!m.failed && Date.now() - Date.parse(m.computedAt) > MARKET_RETRY_MS);
}

const jobs = new Map<string, Promise<void>>();
export function marketRunning(projectId: string): boolean {
  return jobs.has(projectId);
}

/** Abfrage anstoßen bzw. laufende zurückgeben; meldet das Ende über 'suitabilityUpdated' */
export function startMarket(ctx: Ctx, projectId: string, at: LonLat): Promise<void> {
  const running = jobs.get(projectId);
  if (running) return running;
  if (!marketEnabled(ctx)) return Promise.resolve();
  const deps = depsOverride ?? DEFAULT_DEPS;
  const job = (async () => {
    let out: StoredMarket;
    try {
      out = { revision: MARKET_REVISION, at, computedAt: nowIso(), zensus: await marketZensusAt(deps, at) };
    } catch (e) {
      out = { revision: MARKET_REVISION, at, computedAt: nowIso(), failed: String((e as Error)?.message ?? e).slice(0, 200) };
      console.warn('[api] market data failed', out.failed);
    }
    if (!ctx.db.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId)) return;
    ctx.db
      .prepare('INSERT INTO site_market (project_id, revision, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET revision = excluded.revision, data = excluded.data, updated_at = excluded.updated_at')
      .run(projectId, MARKET_REVISION, toJson(out), nowIso());
  })().finally(() => {
    jobs.delete(projectId);
    ctx.rt.toProject(projectId, 'suitabilityUpdated', { projectId });
  });
  jobs.set(projectId, job);
  return job;
}
