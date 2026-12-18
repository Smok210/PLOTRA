/**
 * Kennwerte der Projektübersicht (Dok. 61 §5.1, Stufe 1).
 *
 * Zwischenspeicher `project_figures` je Projekt: Kennwerte ALLER Varianten (aus der gespeicherten Statistik der Variante, die der
 * Browser beim Speichern mitschickt, `evaluations.statistics_raw`), Abstandsflächen-Verstöße (Engine, ohne Nachbargebäude),
 * Grundriss-Stand und der Bodenrichtwert der Standortanalyse. Der Stempel fasst den Stand der Eingaben zusammen (Zahl und letzte
 * Änderung der Varianten, Standortanalyse, Grundriss-Bearbeitungen); weicht er beim Abruf der Liste ab, wird das Projekt einmal neu
 * gerechnet – die Liste bleibt schnell, ohne dass jede Schreibstelle den Speicher pflegen muss.
 *
 * Eignung (`suitability_summary`): Kurzform der Eignung je Variante, geschrieben, wenn die Eignung berechnet wird (GET/PUT
 * /api/suitability) – die volle Berechnung ist für die Liste zu teuer und fragt Dienste ab.
 *
 * Welche Variante zählt: die vom Nutzer als Favorit markierte (zuletzt markierte), sonst die zuletzt geänderte mit Bebauung, sonst
 * die zuletzt geänderte.
 */
import { manualLandValueOf } from './site/index.js';
import type { Ctx } from '../context.js';
import { fromJson, toJson } from '../db.js';
import { loadEngine } from '../engine.js';
import type { EvaluationRow } from './domain.js';
import { parseGeneratorTargets, scenarioTargetSummary } from './generatorTargets.js';
import { nowIso } from './ids.js';
import type { BplanRecord } from './site/bplanTypes.js';
import type { SuitabilityResponse } from './site/suitabilityTypes.js';
import { estimateResidents, openSpaceArea } from '@plotra/engine/siteFigures';

/** Fassung der Berechnung: erhöhen, wenn sich Felder oder Rechenweg ändern (alle Projekte rechnen dann einmal neu) */
export const FIGURES_REVISION = 2; // 2: Generator-Ziele (GRZ/GFZ gegen Ziel), Freifläche nach openSpaceArea

/** Belegung je Wohnungstyp: eine Quelle in @plotra/engine/siteFigures (auch Web: Blatt „Dichte und Freiraum“, Übersicht Auswerten) */
export { OCCUPANCY } from '@plotra/engine/siteFigures';

export interface ScenarioFigures {
  id: string;
  name: string;
  updatedAt: string;
  /** Bebauung vorhanden (BGF > 0) */
  hasMassing: boolean;
  /** BGF (m²) */
  gfa: number;
  /** Nutzfläche Wohnen / NUF (m², netInternalArea der Statistik) */
  nia: number;
  units: number;
  unitsByType: Record<string, number>;
  /** Grundstücks- bzw. Zonenfläche (m²); null ohne Zone */
  siteArea: number | null;
  footprint: number;
  /** Freifläche (m²): unbebaut ohne Verkehr und Stellplätze (openSpaceArea) */
  openArea: number | null;
  /** GFZ / GRZ */
  far: number | null;
  scr: number | null;
  parkingSpots: number;
  parkingPerUnit: number | null;
  buildings: number;
  avgFloors: number;
  /** Einwohner (geschätzt aus Wohnungstypen, OCCUPANCY) */
  residentsEst: number;
  unitsPerHa: number | null;
  residentsPerHa: number | null;
  /**
   * Ziele der letzten Generierung (Dok. 61 §5.1 „GRZ / GFZ gegen Ziel“): Ziel-GFZ und GRZ-Spanne flächengewichtet über die
   * generativen Zonen (scenarioTargetSummary). null = keine Ziele gespeichert (Zonen nur mit Grundwerten zählen nicht als Ziel).
   */
  target: { far: number; scrMin: number; scrMax: number } | null;
  /** Wände mit Abstandsflächen-Verstoß (eigene Baukörper und Grundstücksgrenze, ohne Nachbargebäude); null = nicht geprüft */
  setbackViolations: number | null;
  /** Grundrisse: Geschosse in Abschnitten mit Teilung (Grundriss vorhanden) von allen Geschossen, bearbeitete Abschnitte */
  floorplans: { floors: number; totalFloors: number; editedBlocks: number };
}

export interface ProjectFiguresData {
  revision: number;
  scenarios: ScenarioFigures[];
  /** Bodenrichtwert am Grundstück (€/m²) aus der Standortanalyse */
  landValue: { value: number; year?: number } | null;
}

export interface SuitabilitySummary {
  profile: string;
  /** Gesamtnote 0–100; null = gesperrt bzw. nicht bewertbar */
  score: number | null;
  /** Gründe ohne Gesamtnote je Art */
  blocks: { exclusion: number; checklist: number; missing: number; provisional: number };
  customWeights: boolean;
  /** 'running': Teile werden noch berechnet (Note vorläufig) */
  status: string;
  /** offene bzw. problematische Punkte der Prüfliste */
  openChecks: number;
  problemChecks: number;
  /** ÖPNV-Abfahrten je Stunde im 10-Minuten-Gebiet (7–9 Uhr) */
  transitPerHour: number | null;
  /** Lärm Lden an der lauten Seite (dB(A)); `noiseBelow`: unter der Kartierungsschwelle */
  noiseLden: number | null;
  noiseBelow?: boolean;
  /** Grünanteil im Umfeld (Anteil 0–1, Kriterium green_share) */
  greenShare: number | null;
  computedAt: string;
  /** Fassung der Eignungsberechnung (SUITABILITY_REVISION); fehlt bei älteren Kurzformen → gilt als veraltet */
  revision?: number;
}

/** Kurzform des Bebauungsplan-Steckbriefs für die Projektübersicht (Dok. 75 §4.5) */
export interface BplanSummary {
  planName?: string;
  /** maßgebliches Baugebiet mit den Maßzahlen, die die Übersicht gegen den Entwurf stellt */
  zone: { name: string; confirmed: boolean; grz?: number; gfz?: number; storeys?: number } | null;
  /** Eingang des Ersuchens (JJJJ-MM-TT) und Dauer der Öffentlichkeitsbeteiligung in Tagen – die Frist rechnet die App */
  requestedAt?: string;
  participationDays?: number;
}

/** Kurzform aus dem gespeicherten Steckbrief (rein) */
export function summarizeBplan(record: BplanRecord | null | undefined): BplanSummary | null {
  if (!record) return null;
  const z = record.zones.find((x) => x.id === record.activeZoneId) ?? (record.zones.length === 1 ? record.zones[0] : undefined);
  if (!z && !record.planName && !record.consent?.requestedAt) return null;
  return {
    planName: record.planName,
    zone: z ? { name: z.name, confirmed: z.confirmed, grz: z.grz, gfz: z.gfz, storeys: z.storeys } : null,
    requestedAt: record.consent?.requestedAt,
    participationDays: record.consent?.participationDays,
  };
}

function bplanSummaryOf(ctx: Ctx, projectId: string): BplanSummary | null {
  const row = ctx.db.prepare('SELECT data FROM site_bplan WHERE project_id = ?').get(projectId) as { data: string } | undefined;
  return row ? summarizeBplan(fromJson<BplanRecord | null>(row.data, null)) : null;
}

export interface ProjectFigures {
  /** gewählte bzw. beste Variante (siehe Kopf) */
  scenario: ScenarioFigures | null;
  /** wie die Variante gewählt wurde */
  pick: 'favourite' | 'latest-massing' | 'latest' | null;
  scenarioCount: number;
  lastChanged: string;
  landValue: ProjectFiguresData['landValue'];
  suitability: SuitabilitySummary | null;
  /** Bebauungsplan-Steckbrief in Kurzform (Modus Prüfung): maßgebliches Baugebiet und Ersuchen der Gemeinde; null = kein Steckbrief */
  bplan: BplanSummary | null;
  /** Eignung wird gerade im Hintergrund berechnet bzw. wartet darauf (lib/suitabilityBackground.ts) */
  suitabilityPending?: boolean;
}

/* ---------------- Variante ---------------- */

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

interface RawStats {
  areas?: Record<string, unknown>;
  ratios?: Record<string, unknown>;
  quantities?: Record<string, unknown> & { unitsByType?: Record<string, unknown> };
  statisticsZones?: { type?: string; area?: number; areas?: Record<string, unknown> }[];
}

/** Statistik als Objekt (Browser) bzw. aus der Liste (Engine) in eine Form bringen */
function rawOf(ev: Pick<EvaluationRow, 'statistics' | 'statistics_raw'>): RawStats {
  const raw = fromJson<RawStats | null>(ev.statistics_raw, null);
  if (raw && typeof raw === 'object' && (raw.areas || raw.quantities)) return raw;
  // Listenform [{ name, value }] (ältere Varianten bzw. Engine)
  const list = fromJson<{ name?: string; value?: unknown }[]>(ev.statistics, []);
  const by = new Map(list.map((s) => [s.name, num(s.value)]));
  const parking = ['GROUND_PARKING_SPOTS', 'PARKING_HOUSE_PARKING_SPOTS', 'UNDERGROUND_PARKING_SPOTS', 'ELEVATED_COURTYARD_PARKING_SPOTS'].reduce((s, k) => s + (by.get(k) ?? 0), 0);
  return {
    areas: { grossFloorArea: by.get('GFA') ?? 0, netInternalArea: by.get('NIA') ?? 0, footprintArea: by.get('FOOTPRINT_AREA') ?? 0 },
    ratios: {},
    quantities: { numberOfUnits: by.get('NUMBER_OF_APTS') ?? 0, numberOfParkingSpots: parking, unitsByType: {} },
  };
}

/** Grundstücksfläche: Statistik-Gesamtwert, sonst Summe der Grundstücks- bzw. generativen Zonen */
function siteAreaOf(raw: RawStats): number | null {
  const direct = numOrNull(raw.areas?.siteArea);
  if (direct && direct > 0) return direct;
  const zones = raw.statisticsZones ?? [];
  for (const type of ['site-boundary', 'generative-zone', 'statistics-zone']) {
    const sum = zones.filter((z) => z.type === type).reduce((s, z) => s + num(z.area ?? z.areas?.siteArea), 0);
    if (sum > 0) return sum;
  }
  return null;
}

interface Block {
  numberOfFloors?: number;
  teilung?: unknown;
}

/** Grundriss-Stand aus den Objekten der Variante: Geschosse der Abschnitte mit Teilung (= Grundriss vorhanden) */
function floorplanState(objects: unknown[], editedBlocks: number): ScenarioFigures['floorplans'] {
  let floors = 0;
  let totalFloors = 0;
  for (const o of objects) {
    const b = o as { type?: string; detailing?: { type?: string; blocks?: Block[] } };
    if (b?.type !== 'building') continue;
    if (b.detailing?.type !== 'detailed') continue;
    for (const bl of b.detailing.blocks ?? []) {
      const n = num(bl.numberOfFloors);
      totalFloors += n;
      if (bl.teilung) floors += n;
    }
  }
  return { floors, totalFloors, editedBlocks };
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/** Kennwerte einer Variante (rein, ohne Datenbank; Abstandsflächen werden übergeben) */
export function scenarioFigures(
  ev: Pick<EvaluationRow, 'id' | 'name' | 'updated_at' | 'statistics' | 'statistics_raw' | 'plotra_objects'> & Partial<Pick<EvaluationRow, 'generator_targets'>>,
  opts: { setbackViolations?: number | null; editedBlocks?: number; objects?: unknown[] } = {},
): ScenarioFigures {
  const raw = rawOf(ev);
  const a = raw.areas ?? {};
  const r = raw.ratios ?? {};
  const q = raw.quantities ?? {};
  const gfa = num(a.grossFloorArea);
  const nia = num(a.netInternalArea);
  const footprint = num(a.footprintArea);
  const units = Math.round(num(q.numberOfUnits));
  const siteArea = siteAreaOf(raw);
  const unitsByType: Record<string, number> = {};
  for (const [k, v] of Object.entries(q.unitsByType ?? {})) if (num(v) > 0) unitsByType[k] = Math.round(num(v));
  const residentsEst = estimateResidents(units, unitsByType);
  const parkingSpots = num(q.numberOfParkingSpots);
  const ha = siteArea && siteArea > 0 ? siteArea / 10_000 : null;
  const far = numOrNull(r.floorAreaRatio) ?? (siteArea ? gfa / siteArea : null);
  const scr = numOrNull(r.siteCoverageRatio) ?? (siteArea ? footprint / siteArea : null);
  // Freifläche: unbebaut ohne Verkehr und Stellplätze (eine Definition mit Berichtsblatt und Auswerten, @plotra/engine/siteFigures)
  const openArea = openSpaceArea({ siteArea, footprintArea: footprint, roadArea: num(a.roadArea), parkingArea: num(a.parkingArea) });
  const objects = opts.objects ?? fromJson<unknown[]>(ev.plotra_objects, []);
  const ts = scenarioTargetSummary(objects, parseGeneratorTargets(ev.generator_targets));
  const target = ts && ts.storedShare > 0 ? { far: round(ts.far, 3), scrMin: round(ts.scrMin, 3), scrMax: round(ts.scrMax, 3) } : null;
  return {
    id: ev.id,
    name: ev.name,
    updatedAt: ev.updated_at,
    hasMassing: gfa > 0,
    gfa: round(gfa, 1),
    nia: round(nia, 1),
    units,
    unitsByType,
    siteArea: siteArea === null ? null : round(siteArea, 1),
    footprint: round(footprint, 1),
    openArea: openArea === null ? null : round(openArea, 1),
    far: far === null ? null : round(far, 3),
    scr: scr === null ? null : round(scr, 3),
    parkingSpots: round(parkingSpots, 1),
    parkingPerUnit: units > 0 ? round(numOrNull(r.parkingPerApartment) ?? parkingSpots / units, 3) : null,
    buildings: Math.round(num(q.numberOfBuildings)),
    avgFloors: round(num(q.averageFloors), 1),
    residentsEst: Math.round(residentsEst),
    unitsPerHa: ha ? round(units / ha, 1) : null,
    residentsPerHa: ha ? round(residentsEst / ha, 1) : null,
    target,
    setbackViolations: opts.setbackViolations ?? null,
    floorplans: floorplanState(objects, opts.editedBlocks ?? 0),
  };
}

/* ---------------- Projekt (Zwischenspeicher) ---------------- */

function stampOf(ctx: Ctx, projectId: string): string {
  const row = ctx.db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM evaluations WHERE project_id = @p) AS n,
              (SELECT MAX(updated_at) FROM evaluations WHERE project_id = @p) AS ev,
              (SELECT updated_at FROM site_analysis WHERE project_id = @p) AS sa,
              (SELECT MAX(updated_at) || ':' || COUNT(*) FROM floorplan_edits WHERE project_id = @p) AS fe`,
    )
    .get({ p: projectId }) as { n: number; ev: string | null; sa: string | null; fe: string | null };
  return `${FIGURES_REVISION}|${row.n}|${row.ev ?? ''}|${row.sa ?? ''}|${row.fe ?? ''}`;
}

type SetbackCheck = (objects: unknown[]) => { violations?: number } | Promise<{ violations?: number }>;

/** Bodenrichtwert aus der gespeicherten Standortanalyse */
function landValueOf(ctx: Ctx, projectId: string): ProjectFiguresData['landValue'] {
  const manual = manualLandValueOf(ctx, projectId);
  if (manual) {
    const y = Number(/(\d{4})/.exec(manual.stand ?? '')?.[1]);
    return { value: manual.value, ...(Number.isFinite(y) ? { year: y } : {}) };
  }
  const row = ctx.db
    .prepare("SELECT json_extract(data, '$.landValues.current.value') AS v, json_extract(data, '$.landValues.current.year') AS y FROM site_analysis WHERE project_id = ?")
    .get(projectId) as { v: number | null; y: number | null } | undefined;
  return row && typeof row.v === 'number' && Number.isFinite(row.v) ? { value: row.v, ...(typeof row.y === 'number' ? { year: row.y } : {}) } : null;
}

/** Kennwerte aller Varianten eines Projekts neu rechnen (ohne zu speichern) */
export async function computeProjectFigures(ctx: Ctx, projectId: string, check?: SetbackCheck | null): Promise<ProjectFiguresData> {
  const rows = ctx.db
    .prepare('SELECT id, name, updated_at, statistics, statistics_raw, plotra_objects, generator_targets FROM evaluations WHERE project_id = ? ORDER BY created_at')
    .all(projectId) as Pick<EvaluationRow, 'id' | 'name' | 'updated_at' | 'statistics' | 'statistics_raw' | 'plotra_objects' | 'generator_targets'>[];
  const edited = new Map(
    (ctx.db.prepare('SELECT scenario_id AS id, COUNT(*) AS n FROM floorplan_edits WHERE project_id = ? GROUP BY scenario_id').all(projectId) as { id: string; n: number }[]).map((r) => [r.id, r.n]),
  );
  if (check === undefined) {
    const engine = await loadEngine();
    check = typeof engine?.scenarioSetbackCheck === 'function' ? (engine.scenarioSetbackCheck as SetbackCheck) : null;
  }
  const scenarios: ScenarioFigures[] = [];
  for (const ev of rows) {
    const objects = fromJson<unknown[]>(ev.plotra_objects, []);
    let setbackViolations: number | null = null;
    if (check && objects.some((o) => (o as { type?: string })?.type === 'building')) {
      try {
        const res = await check(objects.filter((o) => ['building', 'zone'].includes((o as { type?: string })?.type ?? '')));
        setbackViolations = typeof res?.violations === 'number' ? res.violations : null;
      } catch (e) {
        console.warn('[api] overview setback check failed', (e as Error).message);
      }
    }
    scenarios.push(scenarioFigures(ev, { setbackViolations, editedBlocks: edited.get(ev.id) ?? 0, objects }));
  }
  return { revision: FIGURES_REVISION, scenarios, landValue: landValueOf(ctx, projectId) };
}

/** Kennwerte aus dem Zwischenspeicher; neu gerechnet, wenn der Stand der Eingaben abweicht */
export async function cachedProjectFigures(ctx: Ctx, projectId: string, check?: SetbackCheck | null): Promise<ProjectFiguresData> {
  const stamp = stampOf(ctx, projectId);
  const row = ctx.db.prepare('SELECT stamp, data FROM project_figures WHERE project_id = ?').get(projectId) as { stamp: string; data: string } | undefined;
  if (row && row.stamp === stamp) {
    const data = fromJson<ProjectFiguresData | null>(row.data, null);
    if (data && data.revision === FIGURES_REVISION) return data;
  }
  const data = await computeProjectFigures(ctx, projectId, check);
  // Stand nach der Rechnung erneut lesen: hat sich während der (asynchronen) Rechnung etwas geändert, nicht als aktuell ablegen
  if (stampOf(ctx, projectId) === stamp) {
    ctx.db
      .prepare('INSERT INTO project_figures (project_id, stamp, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET stamp = excluded.stamp, data = excluded.data, updated_at = excluded.updated_at')
      .run(projectId, stamp, toJson(data), nowIso());
  }
  return data;
}

/** Variante für die Übersicht wählen: Favorit, sonst zuletzt geändert mit Bebauung, sonst zuletzt geändert */
export function pickScenario(scenarios: ScenarioFigures[], favouriteId: string | null): { scenario: ScenarioFigures | null; pick: ProjectFigures['pick'] } {
  const fav = favouriteId ? scenarios.find((s) => s.id === favouriteId) : undefined;
  if (fav) return { scenario: fav, pick: 'favourite' };
  const byDate = [...scenarios].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const massing = byDate.find((s) => s.hasMassing);
  if (massing) return { scenario: massing, pick: 'latest-massing' };
  return byDate[0] ? { scenario: byDate[0], pick: 'latest' } : { scenario: null, pick: null };
}

/** zuletzt markierte Favoriten-Variante je Projekt eines Nutzers */
export function favouritesByProject(ctx: Ctx, userId: string): Map<string, string> {
  const rows = ctx.db
    .prepare('SELECT e.project_id AS p, e.id AS e FROM favourites f JOIN evaluations e ON e.id = f.evaluation_id WHERE f.user_id = ? ORDER BY f.created_at ASC')
    .all(userId) as { p: string; e: string }[];
  const map = new Map<string, string>();
  for (const r of rows) map.set(r.p, r.e); // spätere überschreiben frühere
  return map;
}

/** Kennwerte eines Projekts für die Übersicht eines Nutzers */
export async function projectFiguresFor(
  ctx: Ctx,
  project: { id: string; updated_at: string },
  favouriteId: string | null,
  check?: SetbackCheck | null,
): Promise<ProjectFigures> {
  const data = await cachedProjectFigures(ctx, project.id, check);
  const { scenario, pick } = pickScenario(data.scenarios, favouriteId);
  const last = data.scenarios.reduce((m, s) => (s.updatedAt > m ? s.updatedAt : m), project.updated_at);
  return {
    scenario,
    pick,
    scenarioCount: data.scenarios.length,
    lastChanged: last,
    landValue: data.landValue,
    suitability: suitabilitySummaryOf(ctx, project.id, scenario?.id ?? null),
    bplan: bplanSummaryOf(ctx, project.id),
  };
}

/* ---------------- Eignung (Kurzform) ---------------- */

/** Kurzform einer berechneten Eignung (rein) */
export function summarizeSuitability(body: SuitabilityResponse): SuitabilitySummary | null {
  const prof = body.profiles?.[body.profile];
  if (!prof) return null;
  const blocks = { exclusion: 0, checklist: 0, missing: 0, provisional: 0 };
  for (const b of prof.blocks) blocks[b.reason]++;
  // Umfeld-Kennwerte: aus dem ersten Profil, das das Kriterium mit Wert führt
  const criterion = (id: string) => {
    for (const p of Object.values(body.profiles ?? {})) {
      for (const sa of p.subAreas) {
        const c = sa.criteria.find((x) => x.id === id && x.value !== null);
        if (c) return c;
      }
    }
    return null;
  };
  const transit = criterion('transit_frequency');
  const noise = criterion('noise_lden');
  const green = criterion('green_share');
  return {
    profile: body.profile,
    score: prof.score,
    blocks,
    customWeights: prof.customWeights,
    status: body.status,
    openChecks: body.checklist.filter((c) => c.status === 'open').length,
    problemChecks: body.checklist.filter((c) => c.status === 'problem').length,
    transitPerHour: transit?.value ?? null,
    noiseLden: noise?.value ?? null,
    ...(noise?.below ? { noiseBelow: true } : {}),
    greenShare: green?.value ?? null,
    computedAt: body.computedAt,
    revision: body.revision,
  };
}

/** Eignung nach der Berechnung für die Übersicht festhalten (Fehler hier dürfen die Antwort nie stören) */
export function rememberSuitability(ctx: Ctx, projectId: string, scenarioKey: string | null, body: SuitabilityResponse) {
  try {
    const s = summarizeSuitability(body);
    if (!s) return;
    ctx.db
      .prepare('INSERT INTO suitability_summary (project_id, scenario_key, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(project_id, scenario_key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
      .run(projectId, scenarioKey ?? '', toJson(s), nowIso());
  } catch (e) {
    console.warn('[api] suitability summary failed', (e as Error).message);
  }
}

/** Eignung der Variante (sonst ohne Variantenbezug berechnet) */
export function suitabilitySummaryOf(ctx: Ctx, projectId: string, scenarioId: string | null): SuitabilitySummary | null {
  const rows = ctx.db.prepare('SELECT scenario_key AS k, data FROM suitability_summary WHERE project_id = ?').all(projectId) as { k: string; data: string }[];
  const row = rows.find((r) => scenarioId && r.k === scenarioId) ?? rows.find((r) => r.k === '');
  return row ? fromJson<SuitabilitySummary | null>(row.data, null) : null;
}
