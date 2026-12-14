// Umweltdaten des Standorts vor der Grundrissberechnung (Dok. 49): sammelt die Anbieter Lärm, Besonnung und Gefahren,
// schreibt das Ergebnis in die Gebäudedaten, die der Generator-Host liest (detailing.blocks[i].sideNoise / sideSun,
// building.environment.hazards). Eigene Angaben am Gebäude (manuelle Korrektur der App) haben Vorrang. Fällt ein Dienst
// aus, bleibt es bei den bisherigen Annahmen (Rückfallebene); der Grund steht in `sources`. Lärm: beantwortet die Lärmkarte eine
// Fassade ohne Kartierung, ist das ein Wert („unter der Kartierungsschwelle“, noise.ts), keine Annahme; Stand in `noise`
// (noiseMapState).

import crypto from 'node:crypto';
import type { Ctx } from '../../context.js';
import type { ContextBuilding } from '../contextBuilder.js';
import { projectReferencePoint } from '../domain.js';
import { fromJson } from '../../db.js';
import { toLocal, type LonLat, type Point2 } from '../geo.js';
import type { ProjectRow } from '../permissions.js';
import { buildingFacades, buildingFootprints, buildingPrisms } from './geometry.js';
import { HAZARDS_REVISION, hazardsForSite } from './hazards.js';
import { NOISE_REVISION, noiseForFacades } from './noise.js';
import { SUN_REVISION, sunForFacades } from './sun.js';
import type { BlockEnvironment, EnvDeps, EnvQuery, EnvSource, NoiseMapStatus, SiteEnvironment } from './types.js';

export type * from './types.js';
export { buildingFacades, buildingFootprints, buildingPrisms } from './geometry.js';

/** Version des Gesamtverfahrens (Cache); die Anbieter haben eigene Revisionen */
export const ENVIRONMENT_REVISION = 1;

const DEFAULT_DEPS: EnvDeps = {
  fetch: (url, init) => fetch(url, init),
  timeoutMs: 40_000,
};

const CACHE_MAX = 200;
const cache = new Map<string, SiteEnvironment>();
/**
 * Lärmwerte je Block nach Lage der Fassaden (ohne Besonnungs-Kontext): für die Teilung beim Neuberechnen des Baukörpers
 * (cachedNoise, Regel UMW-L12) – nur Werte, die der Server schon abgefragt hat, nie eine neue Abfrage.
 */
const noiseCache = new Map<string, BlockEnvironment[]>();
/** Teilergebnisse (ein Dienst unvollständig, Lärmwerte vorhanden): nur kurz, siehe computeEnvironment */
const partialCache = new Map<string, { at: number; env: SiteEnvironment }>();
const PARTIAL_TTL_MS = 15 * 60 * 1000;
/** laufende Abfragen je Schlüssel (geteilt, solange derselbe Abrufweg) */
const inflight = new Map<string, { p: Promise<SiteEnvironment>; deps: EnvDeps }>();

function noiseKey(q: Pick<EnvQuery, 'ref' | 'facades'>): string {
  const r = (p: Point2) => [Math.round(p.x * 10), Math.round(p.y * 10)];
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ rev: [ENVIRONMENT_REVISION, NOISE_REVISION], ref: q.ref.map((v) => v.toFixed(6)), f: q.facades.map((f) => [f.blockIndex, f.side, f.seg, r(f.a), r(f.b), f.zTop, f.numberOfFloors]) }))
    .digest('hex');
}

/**
 * Umgebungsgebäude des Projekts in Projekt-Koordinaten (ausgeblendete ohne). Die gespeicherten Umgebungsgebäude kennen nur
 * Grundriss und Höhe je Teil (keine Unterkante/min_height; Geländehöhe `elevation` ist bisher immer 0, Gelände eben, siehe
 * contextBuilder.ts) – jedes Teil ist daher ein Vollkörper ab Gelände wie in der App. Die Sonnenrechnung kann Überbauungen
 * (SunPrism.base), sobald die Daten eine Unterkante liefern.
 */
export function contextPrisms(project: Pick<ProjectRow, 'context_buildings'>, ref: LonLat): EnvQuery['context'] {
  const out: EnvQuery['context'] = [];
  for (const b of fromJson<ContextBuilding[]>(project.context_buildings, [])) {
    if (!b || b.hidden) continue;
    for (const part of b.parts ?? []) {
      const height = (part.height ?? 0) + (b.heightDelta ?? 0);
      if (!(height > 0)) continue;
      for (const poly of part.footprints ?? []) {
        const ring = poly[0];
        if (!ring || ring.length < 3) continue;
        out.push({ polygon: ring.map((c) => toLocal([c[0]!, c[1]!], ref)), height });
      }
    }
  }
  return out;
}

/** Prisma eines anderen Gebäudes des Szenarios (Projekt-Koordinaten, Traufhöhe), von der App mitgesendet */
export interface ScenarioPrism {
  polygon: Point2[];
  height: number;
  /** Unterkante über Gelände (Geschossstapel, Dok. 68); fehlt = 0 */
  base?: number;
}

/**
 * Abfrage aller Anbieter für ein Gebäude (Engine-Building, Projekt-Koordinaten über building.transformation). `others` =
 * Baukörper der übrigen Gebäude des Szenarios (verschatten wie die eigenen Flügel; die App rechnet ebenso mit allen).
 */
export function envQueryOf(project: Pick<ProjectRow, 'context_buildings'>, ref: LonLat, building: Record<string, unknown>, others: readonly ScenarioPrism[] = []): EnvQuery {
  const facades = buildingFacades(building);
  const footprints = buildingFootprints(building);
  // eigene Baukörper mit Gehrung und Traufhöhe je Block (Besonnung, UMW-B5), dazu die übrigen Gebäude des Szenarios
  const own = [
    ...buildingPrisms(building).map(({ polygon, height }) => ({ polygon, height })),
    ...others.filter((o) => o.polygon.length >= 3 && o.height > (o.base ?? 0)).map((o) => ({ polygon: o.polygon.map((p) => ({ x: p.x, y: p.y })), height: o.height, ...(o.base ? { base: o.base } : {}) })),
  ];
  return { ref, facades, footprints, context: contextPrisms(project, ref), own };
}

function cacheKey(q: EnvQuery): string {
  const rev = [ENVIRONMENT_REVISION, NOISE_REVISION, SUN_REVISION, HAZARDS_REVISION];
  const r = (p: Point2) => [Math.round(p.x * 10), Math.round(p.y * 10)];
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        rev,
        ref: q.ref.map((v) => v.toFixed(6)),
        // Geschosszahl, EG-Höhe und Wohngeschoss-Grenze bestimmen die Probehöhen und den Wert der Seite (ungünstigstes Wohngeschoss)
        f: q.facades.map((f) => [f.blockIndex, f.side, f.seg, r(f.a), r(f.b), f.zTop, f.numberOfFloors, Math.round(f.zFirst * 100), Math.round(f.floorHeight * 100)]),
        c: q.context.map((c) => [c.polygon.map(r), Math.round(c.height * 10)]),
        o: q.own.map((c) => (c.base ? [c.polygon.map(r), Math.round(c.height * 10), Math.round(c.base * 10)] : [c.polygon.map(r), Math.round(c.height * 10)])),
      }),
    )
    .digest('hex');
}

function mergeBlocks(lists: (BlockEnvironment[] | undefined)[]): BlockEnvironment[] {
  const by = new Map<number, BlockEnvironment>();
  for (const list of lists) {
    for (const b of list ?? []) {
      const cur = by.get(b.blockIndex) ?? { blockIndex: b.blockIndex };
      if (b.sideNoise) cur.sideNoise = { ...(cur.sideNoise ?? {}), ...b.sideNoise };
      if (b.sideSun) cur.sideSun = { ...(cur.sideSun ?? {}), ...b.sideSun };
      by.set(b.blockIndex, cur);
    }
  }
  return [...by.values()].sort((a, b) => a.blockIndex - b.blockIndex);
}

/** Umweltdaten aus einer fertigen Abfrage (ohne Datenbank; Tests rufen das mit eingespielten Antworten auf). */
export async function computeEnvironment(q: EnvQuery, deps: EnvDeps = DEFAULT_DEPS): Promise<SiteEnvironment> {
  const key = cacheKey(q);
  const hit = cache.get(key);
  if (hit) return hit;
  const part = partialCache.get(key);
  if (part && Date.now() - part.at < PARTIAL_TTL_MS) return part.env;
  // eine laufende Abfrage derselben Fassaden teilen (Laufzeit 14.12.2026): Umweltdaten-Anzeige und Grundrissberechnung fragen oft
  // gleichzeitig – bisher doppelt, jede bis in die Gesamtzeitgrenze
  const running = inflight.get(key);
  if (running && running.deps === deps) return running.p;
  const p = computeFresh(q, key, deps).finally(() => {
    if (inflight.get(key)?.p === p) inflight.delete(key);
  });
  inflight.set(key, { p, deps });
  return p;
}

async function computeFresh(q: EnvQuery, key: string, deps: EnvDeps): Promise<SiteEnvironment> {
  const settled = await Promise.allSettled([noiseForFacades(q, deps), sunForFacades(q, deps), hazardsForSite(q, deps)]);
  const sources: EnvSource[] = [];
  const notes_de: string[] = [];
  const names = ['Lärm', 'Besonnung', 'Gefahren'];
  const vals = settled.map((s, i) => {
    if (s.status === 'rejected') {
      sources.push({ id: `error-${i}`, name_de: names[i]!, attribution: '', ok: false, reason_de: String((s.reason as Error)?.message ?? s.reason).slice(0, 300) });
      return undefined;
    }
    sources.push(...s.value.sources);
    notes_de.push(...(s.value.notes_de ?? []));
    return s.value.value;
  });
  const env: SiteEnvironment = {
    revision: ENVIRONMENT_REVISION,
    blocks: mergeBlocks([vals[0] as BlockEnvironment[] | undefined, vals[1] as BlockEnvironment[] | undefined]),
    ...(settled[0].status === 'fulfilled' && settled[0].value.noise ? { noise: settled[0].value.noise } : {}),
    ...(vals[2] ? { hazards: vals[2] as SiteEnvironment['hazards'] } : {}),
    sources,
    notes_de,
  };
  // Lärmwerte für die Teilung (Regel UMW-L12) auch dann, wenn nur der Lärmdienst geantwortet hat
  const noiseBlocks = (vals[0] as BlockEnvironment[] | undefined)?.filter((b) => b.sideNoise && Object.keys(b.sideNoise).length);
  if (noiseBlocks?.length) {
    if (noiseCache.size >= CACHE_MAX) noiseCache.delete(noiseCache.keys().next().value!);
    noiseCache.set(noiseKey(q), noiseBlocks.map((b) => ({ blockIndex: b.blockIndex, sideNoise: b.sideNoise! })));
  }
  // nur vollständig gelungene Abfragen zwischenspeichern (ein ausgefallener Dienst soll beim nächsten Mal neu gefragt werden)
  if (sources.every((s) => s.ok)) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, env);
  } else if (noiseBlocks?.length) {
    // Teilergebnis mit Lärmwerten (langsamer Dienst, Zeitgrenze) kurz behalten: sonst wartete jede weitere Grundrissberechnung erneut
    // die volle Zeitgrenze (30 s, Messung 14.12.2026). Danach wird neu gefragt; beantwortete Seiten kommen dann aus dem Seitenspeicher
    // des Lärmanbieters, offene werden ergänzt
    if (partialCache.size >= CACHE_MAX) partialCache.delete(partialCache.keys().next().value!);
    partialCache.set(key, { at: Date.now(), env });
  }
  return env;
}

/** Umweltdaten für ein Gebäude eines Projekts; null, wenn abgeschaltet (cfg.environmentData) oder ohne Blöcke. */
export async function getSiteEnvironment(ctx: Ctx, project: ProjectRow, building: Record<string, unknown>, deps?: EnvDeps, others: readonly ScenarioPrism[] = []): Promise<SiteEnvironment | null> {
  if (!ctx.cfg.environmentData) return null;
  const q = envQueryOf(project, projectReferencePoint(ctx, project), building, others);
  if (!q.facades.length) return null;
  return computeEnvironment(q, deps);
}

/**
 * Lärmwerte je Block, die der Server für genau diese Fassaden schon ermittelt hat (ohne Abfrage); null ohne Treffer oder abgeschaltet.
 * Für die Teilung beim Neuberechnen des Baukörpers (routes/compute.ts, Regel UMW-L12).
 */
export function cachedNoise(ctx: Ctx, project: ProjectRow, building: Record<string, unknown>): BlockEnvironment[] | null {
  if (!ctx.cfg.environmentData) return null;
  const facades = buildingFacades(building);
  if (!facades.length) return null;
  return noiseCache.get(noiseKey({ ref: projectReferencePoint(ctx, project), facades })) ?? null;
}

/** Gefahrenwerte, die der Server je Block liefert (hazards.blocks) */
const BLOCK_HAZARD_FIELDS = ['floodHQ100', 'floodHQextrem', 'floodDesignated', 'heavyRainDepthM'] as const;

/**
 * Schreibt Umweltdaten in eine Kopie des Gebäudes: detailing.blocks[i].sideNoise / sideSun je Seite (eine vorhandene
 * eigene Angabe derselben Seite bleibt – manuelle Korrektur hat Vorrang) und building.environment.hazards (eigene Angaben am
 * Gebäude haben Vorrang, auch vor den Werten je Block).
 */
export function applyEnvironment(building: Record<string, unknown>, env: SiteEnvironment | null): Record<string, unknown> {
  if (!env) return building;
  const out = structuredClone(building);
  const det = out['detailing'] as { type?: string; blocks?: Record<string, unknown>[] } | undefined;
  const strip = <T extends { detail?: unknown }>(v: T): Omit<T, 'detail'> => {
    const { detail: _d, ...rest } = v;
    void _d;
    return rest;
  };
  for (const be of env.blocks) {
    const bl = det?.blocks?.[be.blockIndex];
    if (!bl) continue;
    for (const [field, vals] of [['sideNoise', be.sideNoise], ['sideSun', be.sideSun]] as const) {
      if (!vals) continue;
      const own = (bl[field] ?? {}) as Record<string, unknown>;
      const merged: Record<string, unknown> = { ...own };
      for (const [side, v] of Object.entries(vals)) if (v && merged[side] === undefined) merged[side] = strip(v);
      if (Object.keys(merged).length) bl[field] = merged;
    }
  }
  if (env.hazards && Object.keys(env.hazards).length) {
    const e = (out['environment'] ?? {}) as Record<string, unknown>;
    const own = (e['hazards'] ?? {}) as Record<string, unknown>;
    const hazards: Record<string, unknown> = { ...env.hazards, ...own };
    // Der Generator nimmt Hochwasser/Starkregen je Block aus hazards.blocks: eine eigene Angabe am Gebäude gilt dort für jeden Block
    const manual = BLOCK_HAZARD_FIELDS.filter((k) => own[k] !== undefined);
    if (env.hazards.blocks && manual.length && !Array.isArray(own['blocks'])) {
      const n = Math.max(det?.blocks?.length ?? 0, ...env.hazards.blocks.map((b) => b.blockIndex + 1));
      hazards['blocks'] = Array.from({ length: n }, (_, i) => {
        const b: Record<string, unknown> = { ...(env.hazards!.blocks!.find((x) => x.blockIndex === i) ?? { blockIndex: i }) };
        for (const k of manual) b[k] = own[k];
        return b;
      });
    }
    out['environment'] = { ...e, hazards };
  }
  return out;
}

/**
 * Liegen Lärmwerte aus den Karten vor (mindestens eine Fassadenseite mit Pegel, Lärmpegelbereich oder Klasse)? Dann bestimmt die
 * Lärmkarte den Lärm der Grundrissberechnung; die Angabe von Hand (streetNoise) ist nur der Rückfall ohne Daten (routes/floorplans.ts).
 */
export function environmentHasNoise(env: Pick<SiteEnvironment, 'blocks'> | null | undefined): boolean {
  return !!env?.blocks.some((b) => Object.values(b.sideNoise ?? {}).some((v) => !!v && (v.levelDbA !== undefined || v.lpb !== undefined || v.class !== undefined)));
}

/**
 * Herkunft des Lärms einer Grundrissberechnung (Nutzer 17.11.2026): 'map' = die Lärmkarte hat alle Außenfassaden beantwortet – es
 * gilt allein die Karte, auch „nichts kartiert“ (unter der Kartierungsschwelle); die Annahme „Straße laut“ und die Angabe von Hand
 * entfallen. 'partial' = die Karte hat nur einen Teil beantwortet: dort gilt sie, für die übrigen Straßenseiten der Rückfall.
 * 'unavailable' = Karte nicht abgefragt oder nicht abrufbar (kein Ergebnis, Zeitgrenze, abgeschaltet): Rückfall auf die Annahme
 * bzw. die Angabe von Hand. Ohne Stand des Anbieters (ältere bzw. eingespielte Umweltdaten) entscheidet, ob Lärmwerte vorliegen.
 */
export function noiseMapState(env: Pick<SiteEnvironment, 'blocks' | 'noise'> | null | undefined): NoiseMapStatus['state'] {
  if (!env) return 'unavailable';
  if (env.noise) return env.noise.state;
  return environmentHasNoise(env) ? 'map' : 'unavailable';
}

/** Nur für Tests: Zwischenspeicher leeren */
export function clearEnvironmentCache(): void {
  cache.clear();
  noiseCache.clear();
  partialCache.clear();
  inflight.clear();
}
