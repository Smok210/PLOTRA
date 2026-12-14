/**
 * PLOTRA Agent – tools. Read tools run immediately; write tools respect the chat mode
 * (read-only: refused, ask-for-approval: approval card, accept-edits: run) and save the scenario on the server
 * like an autosave (statistics, checksum, `evaluationUpdated` with `source: 'agent'`).
 */
import type { BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { cachedSiteAnalysis, siteAnalysisRunning, startSiteAnalysis } from '../site/index.js';
import { siteMapSummary } from '../site/siteMapSummary.js';
import { resolvePlot, siteMapEdits, siteMapRunning, siteMapUnavailable, startSiteMap, storedSiteMap } from '../site/siteMap.js';
import { z } from 'zod';
import type { Ctx } from '../../context.js';
import { PERMISSIONS, fromJson, toJson } from '../../db.js';
import { loadEngine } from '../../engine.js';
import { computeStatisticsCached } from '../statistics.js';
import type { UserRow } from '../auth.js';
import { computeChecksum, getEvaluation, stripMeshData, touchProject, type EvaluationRow } from '../domain.js';
import { nowIso, uuid } from '../ids.js';
import { hasPerm, type ProjectAccess } from '../permissions.js';
import { sanitizedName } from '../validate.js';
import { toLocal } from '../geo.js';
import { DIVISION_IDS, FACADE_GRID_IDS, FACADE_ORDER_IDS, PITCHED_ROOF_MAT_IDS, FACADE_STYLE_IDS, FRAME_MAT_IDS, RAILING_IDS, ROOF_MAT_IDS, SCOPE_IDS, SHADE_KINDS, SIDE_IDS, WALL_MAT_IDS, WINDOW_FORMAT_IDS, applyDesignPatch, designPatchSchema } from '../facadeDesign.js';
import { withAccessVariants } from '../accessVariants.js';
import { parseGeneratorTargets } from '../generatorTargets.js';
import { buildCustomBuilding, CustomBuildingError, highRisePointTooSmall, customBuildingInput, customBuildingJson, stackJson, stackSchema, type EngineFns } from './customBuilding.js';

export type Mode = 'read-only' | 'ask-for-approval' | 'accept-edits';

export interface ToolCtx {
  ctx: Ctx;
  user: UserRow;
  access: ProjectAccess;
  evaluationId: string | null;
  lang: string;
  /**
   * Entwurf im Speicher (Skripte, Dok. 88 §3): Werkzeuge lesen und „speichern“ nur diese Kopie des Szenarios; gespeichert
   * wird erst am Ende des Skripts, genau einmal.
   */
  draft?: { ev: EvaluationRow };
  /** Skript-Läufe in dieser Antwort (Kosten-Leitplanke) */
  scriptRuns?: number;
  /** create_variant: die neue Variante für den Rest der Antwort öffnen */
  switchTo?: (evaluationId: string, name: string) => void;
  /** Spur der Generator-Suche an die App (nicht ans Modell): die App zeigt die geprüften Anordnungen in 3D (Nutzer 28.11.2026) */
  /** Suche des Generators mit genau ihren Eingaben (Nachbargebäude, Bäume, Variation): die App erzeugt daraus die Alternativen nach */
  onGenTrace?: (e: { evaluationId: string; trace: Obj; inputs: Obj; seed: number; variation: number; contextBuildings: Obj[]; contextTrees: Obj[] }) => void;
  /** Grundrisse starten (start_floor_plans): die App rechnet sie wie mit dem Knopf im Gebäudepanel */
  onFloorPlans?: (e: { evaluationId: string; buildingIds: string[]; effort: 'fast' | 'normal' }) => void;
  /** Wohnungsmuster entworfen oder freigegeben (design_unit_pattern, set_unit_pattern_status): Karte mit Beispielgrundriss */
  onPattern?: (view: Record<string, unknown>) => void;
  /** im Plan-Blatt offener Grundriss und Auswahl darin (Dok. 113): Vorgabe für Gebäude, Abschnitt und Variante */
  plan?: PlanContext | null;
  /** Grundriss gespeichert (edit_floor_plan): die App lädt die Bearbeitung neu */
  onPlanEdit?: (e: { evaluationId: string; buildingId: string; blockIndex: number; revision: number }) => void;
}

/** Plan-Blatt der App: Gebäude, Abschnitt, gezeigte Variante und die dort gewählten Bauteile (Kurznamen) */
export interface PlanContext {
  buildingId: string;
  blockIndex: number;
  variantKey?: string;
  selection?: { kind: string; id: string; label?: string }[];
}

type Obj = Record<string, any>;

export interface ToolSpec<S extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  /** ask = Rückfrage an den Nutzer: die Schleife pausiert, die Antwort ist das Ergebnis */
  kind: 'read' | 'write' | 'ask';
  /** schreibend, aber ohne Freigabekarte (z. B. neue Variante anlegen) */
  noApproval?: boolean;
  /** dieser Aufruf ändert nichts (z. B. Skript im Probelauf): keine Freigabe, auch im Modus „Nur lesen“ erlaubt */
  readOnlyCall?: (input: z.infer<S>) => boolean;
  /** Probelauf für die Freigabekarte (Skripte): Zusammenfassung, Skizze, Bericht */
  preview?: (input: z.infer<S>, t: ToolCtx) => Promise<{ ok: boolean; summary: string; plan?: unknown; report?: unknown }>;
  description: string;
  input_schema: BetaTool['input_schema'];
  schema: S;
  /** approval card text (write tools) */
  describe?: (input: z.infer<S>, t: ToolCtx) => string;
  run: (input: z.infer<S>, t: ToolCtx) => Promise<unknown>;
}

export class ToolError extends Error {}

/* ---------------- scenario helpers ---------------- */

export function currentEvaluation(t: ToolCtx): EvaluationRow {
  if (t.draft) return t.draft.ev;
  const ev = t.evaluationId ? getEvaluation(t.ctx, t.evaluationId) : undefined;
  if (!ev || ev.project_id !== t.access.project.id) throw new ToolError('No scenario is open.');
  return ev;
}

/** Szenario nach dem Speichern (im Entwurf: die Kopie) */
const evalNow = (t: ToolCtx, id: string) => (t.draft && t.draft.ev.id === id ? t.draft.ev : getEvaluation(t.ctx, id));

export const objectsOf = (ev: EvaluationRow) => fromJson<Obj[]>(ev.plotra_objects, []);

const area = (poly: { x: number; y: number }[] = []) =>
  Math.abs(poly.reduce((s, p, i) => {
    const q = poly[(i + 1) % poly.length];
    return s + p.x * q.y - q.x * p.y;
  }, 0)) / 2;
const length = (pts: { x: number; y: number }[] = []) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);
const r1 = (n: number) => Math.round(n * 10) / 10;

function roofOf(r: Obj | undefined) {
  if (!r || r.type === 'flat') return 'flat';
  const extra = r.type === 'truncatedGable' ? `, cap ${r.capHeight} m` : '';
  const dir = r.type === 'monopitch' ? (r.flipped ? ', slope flipped' : '') : r.rotated ? ', ridge across the building' : '';
  return `${r.type} ${r.angle}°${extra}${dir}`;
}

/** reference point for positions: centre of the site boundary / generative zones (else of all buildings) */
export function siteCentre(objects: Obj[]): { x: number; y: number } | null {
  const zones = objects.filter((o) => o.type === 'zone' && o.footprint?.polygon?.length);
  const site = zones.filter((z) => z.properties?.type === 'site-boundary');
  const use = site.length ? site : zones.filter((z) => z.properties?.type === 'generative-zone');
  const pts = use.length ? use.flatMap(worldPolygon) : objects.filter((o) => o.type === 'building').map(objectCentre);
  if (!pts.length) return null;
  return pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });
}

const COMPASS = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];
/** position relative to the reference: metres east/north and compass direction (x = east, y = north) */
export function positionOf(p: { x: number; y: number }, ref: { x: number; y: number } | null): Obj | undefined {
  if (!ref) return undefined;
  const e = p.x - ref.x;
  const n = p.y - ref.y;
  const d = Math.hypot(e, n);
  const dir = d < 5 ? 'centre' : COMPASS[Math.round(((Math.atan2(n, e) * 180) / Math.PI + 360) / 45) % 8];
  return { east: Math.round(e), north: Math.round(n), direction: dir };
}

/** Compact description of an object for the model (positions relative to `ref`, the site centre). */
export function summarize(o: Obj, ref: { x: number; y: number } | null = null): Obj {
  const base = { id: o.id, type: o.type, locked: !!o.properties?.isLocked, hidden: o.properties?.isVisible === false };
  if (o.type === 'building') {
    const d = o.detailing ?? {};
    const fp = o.footprint ?? {};
    const shape = fp.type === 'polyline' ? { footprint: 'line', length: r1(length(fp.points)), width: fp.width } : { footprint: 'polygon', area: r1(area(fp.polygon)) };
    if (d.type === 'detailed') {
      const blocks = (d.blocks ?? []) as Obj[];
      return {
        ...base,
        detailing: 'detailed (with unit plans)',
        ...shape,
        position: positionOf(objectCentre(o), ref),
        ...stackOf(o),
        ...facadeOf(o),
        sections: blocks.map((b, k) => {
          const cl = (b.centerline ?? []) as { x: number; y: number }[];
          const c = cl.length ? toWorld(o, cl.reduce((a, p) => ({ x: a.x + p.x / cl.length, y: a.y + p.y / cl.length }), { x: 0, y: 0 })) : objectCentre(o);
          return { index: k, floors: b.numberOfFloors, groundFloorHeight: b.firstFloorHeight, floorHeight: b.floorHeight, roof: roofOf(b.roof), length: r1(length(cl)), position: positionOf(c, ref), ...(Array.isArray(b.floorFunctionIds) && b.floorFunctionIds.length ? { floorUses: b.floorFunctionIds } : {}), ...(String(b.typologyId ?? '').startsWith('KX-') ? { accessVariant: b.typologyId } : {}) };
        }),
      };
    }
    if (d.type === 'basic') {
      const floors = (d.floors ?? []) as Obj[];
      return { ...base, detailing: 'basic', ...shape, position: positionOf(objectCentre(o), ref), floors: floors.length, floorUses: floors.map((f) => f.functionId ?? 'apartments'), height: r1(floors.reduce((s, f) => s + (f.height ?? 0), 0)), roof: roofOf(d.roof), ...stackOf(o) };
    }
    return { ...base, detailing: 'volume', ...shape, position: positionOf(objectCentre(o), ref), height: d.height, roof: roofOf(d.roof), ...stackOf(o), ...facadeOf(o) };
  }
  if (o.type === 'zone') {
    const halves = (o.properties?.streetHalfWidths ?? []) as number[];
    const runs = streetRuns(streetsOf(o), (o.footprint?.polygon ?? []).length).filter((r) => r.length >= 4 || r.name);
    const edgesOf = (r: (typeof runs)[number]) => (r.edges.length === 1 ? `edge ${r.edges[0]!.edge}` : `edges ${r.edges[0]!.edge}–${r.edges.at(-1)!.edge}`);
    return {
      ...base,
      zoneType: o.properties?.type,
      name: o.properties?.name,
      area: r1(area(o.footprint?.polygon)),
      streetEdges: halves.filter((h) => h > 0).length,
      ...(runs.length ? { streets: runs.map((r) => `${r.faces} side (${edgesOf(r)}, ${r.length} m): ${r.name ?? 'street'}${r.edges.some((e) => e.halfWidth > 0) ? '' : ' (map only)'}`) } : {}),
      ...(() => {
        const cs = streetCorners(o);
        if (!cs.length) return {};
        return { streetCorners: cs.map((c) => { const pos = positionOf(c.at, ref); return `${c.streets[0]} / ${c.streets[1]}: corner (vertex ${c.vertex})${pos ? `, ${pos.east} m east, ${pos.north} m north of the site centre (${pos.direction})` : ''}`; }) };
      })(),
    };
  }
  return { ...base, name: o.properties?.name, kind: o.properties?.type };
}

/**
 * Name eines Gebäudes wie in der App (web factory objectLabel): eigener Name, sonst „Haus n“ nach der Reihenfolge der Gebäude im
 * Szenario (Nutzer 29.11.2026: der Assistent kannte „Haus 2“ aus der Grundrissliste nicht)
 */
export function buildingLabel(objects: Obj[], o: Obj, lang = 'de'): string {
  const name = String(o.properties?.name ?? '').trim();
  if (name) return name;
  const n = objects.filter((x) => x.type === 'building').findIndex((x) => x.id === o.id) + 1;
  return `${lang === 'de' ? 'Haus' : 'House'} ${n}`;
}

/** Fassadengestaltung eines Gebäudes für das Modell (Dok. 76 §16), ohne die von Hand geänderten Symbole; nur wenn gesetzt */
function facadeOf(o: Obj): Obj {
  const d = o.properties?.facadeDesign;
  if (!d || typeof d !== 'object') return {};
  const { groups: _g, scopes, ...rest } = d as Obj;
  const sc = scopes && typeof scopes === 'object' ? Object.fromEntries(Object.entries(scopes as Obj).flatMap(([k, v]) => (v?.wall ? [[k, v.wall]] : []))) : {};
  return { facadeDesign: { ...rest, ...(Object.keys(sc).length ? { scopes: sc } : {}) } };
}

/** Geschossstapel eines Gebäudes für das Modell (Dok. 68), nur wenn gesetzt */
const stackOf = (o: Obj): Obj => (Array.isArray(o.properties?.stack) && o.properties.stack.length ? { stack: o.properties.stack } : {});

/** Kennzahlen der Engine für eine Objektliste (bei Fehlern die bisherigen) */
export async function statisticsOf(objects: unknown[], fallback: unknown[] = []): Promise<unknown[]> {
  // im Rechenpool und je Objektliste gemerkt (lib/statistics.ts)
  return (await computeStatisticsCached(objects)) ?? fallback;
}

/** Save objects like an autosave (no extra credit: the chat message is already charged). Im Entwurf nur die Kopie. */
export async function saveObjects(t: ToolCtx, ev: EvaluationRow, objects: unknown[]) {
  const clean = stripMeshData(objects);
  const stats = await statisticsOf(clean, fromJson(ev.statistics, []));
  if (t.draft) {
    t.draft.ev = { ...t.draft.ev, plotra_objects: toJson(clean), statistics: toJson(stats), version: t.draft.ev.version + 1 };
    return;
  }
  const config = fromJson(ev.config, {});
  const checksum = computeChecksum(clean, config);
  t.ctx.db
    .prepare('UPDATE evaluations SET plotra_objects = ?, statistics = ?, statistics_raw = NULL, checksum = ?, version = version + 1, invalid = 0, updated_at = ? WHERE id = ?')
    .run(toJson(clean), toJson(stats), checksum, nowIso(), ev.id);
  touchProject(t.ctx, ev.project_id);
  t.ctx.rt.toProject(ev.project_id, 'evaluationUpdated', { projectId: ev.project_id, evaluationId: ev.id, checksum, updatedBy: t.user.id, source: 'agent' });
}

export async function engineFn<T = (...a: any[]) => any>(name: string): Promise<T> {
  const engine = await loadEngine();
  const fn = engine?.[name];
  if (typeof fn !== 'function') throw new ToolError('The geometry engine is not available.');
  return fn as T;
}

export const de = (t: ToolCtx) => t.lang === 'de';

const ROOF_NAMES = {
  de: { flat: 'Flachdach', gable: 'Satteldach', truncatedGable: 'gekapptes Satteldach', monopitch: 'Pultdach', hip: 'Walmdach', halfHip: 'Krüppelwalmdach', pyramid: 'Zeltdach', footHip: 'Fußwalmdach', aframe: 'Nurdach', mansard: 'Mansarddach', mansardHip: 'Mansardwalmdach', barrel: 'Tonnendach', butterfly: 'Schmetterlingsdach', splitMonopitch: 'versetztes Pultdach', sawtooth: 'Sheddach', parallel: 'Paralleldach' },
  en: { flat: 'flat roof', gable: 'gable roof', truncatedGable: 'truncated gable roof', monopitch: 'monopitch roof', hip: 'hip roof', halfHip: 'half-hip roof', pyramid: 'pyramid roof', footHip: 'foot-hip roof', aframe: 'A-frame roof', mansard: 'mansard roof', mansardHip: 'mansard hip roof', barrel: 'barrel roof', butterfly: 'butterfly roof', splitMonopitch: 'split monopitch roof', sawtooth: 'sawtooth roof', parallel: 'parallel roof' },
} as const;
function roofText(r: { type: keyof typeof ROOF_NAMES.de; angle?: number; ridgeAcross?: boolean; flipSlope?: boolean }, t: ToolCtx) {
  const l = de(t) ? 'de' : 'en';
  const angle = r.type === 'flat' ? '' : ` ${r.angle ?? (r.type === 'monopitch' || r.type === 'butterfly' ? 10 : 42)}°`;
  const extra = r.ridgeAcross ? (l === 'de' ? ', First quer' : ', ridge across') : r.flipSlope ? (l === 'de' ? ', Neigung umgekehrt' : ', slope flipped') : '';
  return `${ROOF_NAMES[l][r.type]}${angle}${extra}`;
}

/** Stapel als Text für die Freigabekarte */
function stackText(ops: Obj[], t: ToolCtx): string {
  if (!ops.length) return de(t) ? 'Geschossstapel entfernen' : 'remove floor stacking';
  const sides = (o: Obj) => (o.sides?.length ? ` (${o.sides.map((x: string) => (de(t) && x === 'E' ? 'O' : x)).join('/')})` : '');
  return ops
    .map((o) => {
      if (o.type === 'staffel') return de(t) ? `Staffelgeschoss ${o.floors}× ${o.depth} m${sides(o)}` : `set-back top floor ${o.floors}× ${o.depth} m${sides(o)}`;
      if (o.type === 'ruecksprung') return de(t) ? `Rücksprung ab ${o.fromFloor}. OG ${o.depth} m${sides(o)}` : `set-back from floor ${o.fromFloor} ${o.depth} m${sides(o)}`;
      if (o.type === 'auskragung') return de(t) ? `Auskragung ab ${o.fromFloor}. OG ${o.depth} m${sides(o)}` : `cantilever from floor ${o.fromFloor} ${o.depth} m${sides(o)}`;
      if (o.type === 'drehung') return de(t) ? `Drehung ${o.degPerFloor}° je Geschoss` : `twist ${o.degPerFloor}° per floor`;
      return de(t) ? `eigener Umriss ab Geschoss ${o.fromFloor}` : `own outline from floor ${o.fromFloor}`;
    })
    .join(', ');
}

const SHAPE_NAMES = {
  // Vielecke, Rundbauten und freie Umrisse sind Solitäre (allseitig frei stehende Einzelbaukörper, Form beliebig; Nutzer 29.11.2026)
  de: { tower: 'Turm', rectangle: 'Riegel', lShape: 'L-Gebäude', uShape: 'U-Gebäude', ring: 'Blockrand', regularPolygon: 'Solitär (Vieleck)', circle: 'Solitär (Rundbau)', polygon: 'Solitär (freier Umriss)' },
  en: { tower: 'tower', rectangle: 'slab', lShape: 'L-shaped building', uShape: 'U-shaped building', ring: 'courtyard block', regularPolygon: 'solitaire (polygonal building)', circle: 'solitaire (round building)', polygon: 'solitaire (free outline)' },
} as const;

/* ---------------- shared schemas ---------------- */

const roofSchema = z
  .object({
    type: z.enum(['flat', 'gable', 'truncatedGable', 'monopitch', 'hip', 'halfHip', 'pyramid', 'footHip', 'aframe', 'mansard', 'mansardHip', 'barrel', 'butterfly', 'splitMonopitch', 'sawtooth', 'parallel']),
    angle: z.number().min(5).max(60).optional(),
    capHeight: z.number().min(0.5).max(10).optional(),
    ridgeAcross: z.boolean().optional(),
    flipSlope: z.boolean().optional(),
  })
  .strict();

const roofJson = {
  type: 'object',
  description: 'Roof shape. Pitched roofs count for the Abstandsflächen (setback areas).',
  properties: {
    type: { type: 'string', enum: ['flat', 'gable', 'truncatedGable', 'monopitch', 'hip', 'halfHip', 'pyramid', 'footHip', 'aframe', 'mansard', 'mansardHip', 'barrel', 'butterfly', 'splitMonopitch', 'sawtooth', 'parallel'], description: 'flat, gable (Satteldach), truncatedGable (gable with flat cap), monopitch (Pultdach), hip (Walmdach), halfHip (Krüppelwalmdach), pyramid (Zeltdach), footHip (Fußwalmdach), aframe (Nurdach), mansard (Mansarddach), mansardHip (Mansardwalmdach), barrel (Tonnendach), butterfly (Schmetterlingsdach), splitMonopitch (versetztes Pultdach), sawtooth (Sheddach), parallel (Paralleldach)' },
    angle: { type: 'number', description: 'Roof pitch in degrees, 5–60. Defaults: gable/truncatedGable/halfHip/footHip 42, monopitch/butterfly 10, hip/pyramid/barrel/parallel 35, mansard 30 (upper part), aframe 60, splitMonopitch 15, sawtooth 25.' },
    capHeight: { type: 'number', description: 'truncatedGable only: cap height in m, 0.5–10 (default 3).' },
    ridgeAcross: { type: 'boolean', description: 'gable/truncatedGable: ridge runs across the building.' },
    flipSlope: { type: 'boolean', description: 'monopitch, splitMonopitch, sawtooth: the roof rises towards the other facade.' },
  },
  required: ['type'],
  additionalProperties: false,
} as const;

function toRoof(r: z.infer<typeof roofSchema>): Obj {
  if (r.type === 'flat') return { type: 'flat' };
  if (r.type === 'monopitch') return { type: 'monopitch', angle: r.angle ?? 10, flipped: !!r.flipSlope };
  if (r.type === 'truncatedGable') return { type: 'truncatedGable', angle: r.angle ?? 42, capHeight: r.capHeight ?? 3, rotated: !!r.ridgeAcross };
  if (r.type === 'gable') return { type: 'gable', angle: r.angle ?? 42, rotated: !!r.ridgeAcross };
  const def: Record<string, number> = { hip: 35, halfHip: 42, pyramid: 35, footHip: 42, aframe: 60, mansard: 30, mansardHip: 30, barrel: 35, butterfly: 10, splitMonopitch: 15, sawtooth: 25, parallel: 35 };
  return { type: r.type, angle: r.angle ?? def[r.type] ?? 35, ...(r.flipSlope ? { flipped: true } : {}) };
}

const TYPOLOGY_FLAGS = { slab: 'slabBuildings', pointHouse: 'pointHouseBuildings', lShaped: 'lShapedBuildings', uShaped: 'uShapedBuildings', oShaped: 'oShapedBuildings', solitaire: 'solitaireBuildings' } as const;

/* ---------------- tools ---------------- */

const empty = z.object({}).strict();
const emptyJson = { type: 'object', properties: {}, additionalProperties: false } as const;

const getScenario: ToolSpec<typeof empty> = {
  name: 'get_scenario',
  kind: 'read',
  description:
    'Read the open scenario: its name and all objects (buildings with floors, heights, roof and footprint; zones such as site boundary and generative zones with area; parking, trees, roads) plus the main statistics. Call this first before answering questions about the project or changing it.',
  input_schema: emptyJson,
  schema: empty,
  async run(_i, t) {
    const ev = currentEvaluation(t);
    const objects = objectsOf(ev);
    const stats = fromJson<Obj[]>(ev.statistics, []);
    const main = ['GFA', 'NIA', 'FLOOR_AREA_RATIO', 'SITE_COVERAGE_RATIO', 'NUMBER_OF_APTS', 'FOOTPRINT_AREA'];
    return {
      scenario: { id: ev.id, name: ev.name, updatedAt: ev.updated_at },
      positions: 'Positions are metres east/north of the site centre with a compass direction (N = up on the map).',
      buildingNames: 'label = the name the app shows for the building (its own name, else "House n" / "Haus n" by its order) – use it when you talk about buildings and to resolve "Haus 2".',
      objects: objects.map((o) => {
        const s = summarize(o, siteCentre(objects));
        return o.type === 'building' ? { label: buildingLabel(objects, o, t.lang), ...s } : s;
      }),
      mainStatistics: stats.filter((s) => main.includes(s.name)).map((s) => ({ name: s.name, label: s.displayName, value: s.value, unit: s.unit })),
    };
  },
};

const getStatistics: ToolSpec<typeof empty> = {
  name: 'get_statistics',
  kind: 'read',
  description: 'Read all statistics of the open scenario (areas such as GFA/BGF and NIA/NUF, FAR/GFZ, site coverage/GRZ, units, unit mix, parking, facade area, volume).',
  input_schema: emptyJson,
  schema: empty,
  async run(_i, t) {
    const ev = currentEvaluation(t);
    let stats = fromJson<Obj[]>(ev.statistics, []);
    if (!stats.length) {
      stats = ((await computeStatisticsCached(objectsOf(ev))) ?? []) as Obj[];
    }
    return stats.map((s) => ({ name: s.name, label: s.displayName, value: s.value, unit: s.unit }));
  },
};

const setbackInput = z.object({ factor: z.number().min(0.2).max(1).optional(), minDepth: z.number().min(0).max(10).optional(), projections: z.boolean().optional() }).strict();
const checkSetbacks: ToolSpec<typeof setbackInput> = {
  name: 'check_setbacks',
  kind: 'read',
  description:
    'Check the Abstandsflächen (setback areas, German model building code § 6 MBO, identical in § 6 SächsBO and Art. 6 BayBO) of all buildings in the open scenario: depth 0.4·H (min. 3 m) per wall, pitched roofs and gables included; areas may reach the middle of adjoining streets but not neighbour plots and must not overlap. Returns violations per building.',
  input_schema: {
    type: 'object',
    properties: {
      factor: { type: 'number', description: 'Share of the wall height (default 0.4).' },
      minDepth: { type: 'number', description: 'Minimum depth in m (default 3).' },
      projections: { type: 'boolean', description: 'Leave projections (bays, Vorbauten: ≤ 1.50 m deep, together ≤ 1/3 of the wall width, ≥ 2 m to the neighbour boundary; § 6 (6) no. 2 MBO) out of the setback areas. Default off – use when the user asks about Vorbauten/Erker.' },
    },
    additionalProperties: false,
  },
  schema: setbackInput,
  async run(i, t) {
    const ev = currentEvaluation(t);
    const check = await engineFn<(o: unknown[], r?: unknown, c?: unknown) => Obj>('scenarioSetbackCheck');
    const objs = objectsOf(ev);
    const r = await check(objs, { ...(i.factor ? { factor: i.factor } : {}), ...(i.minDepth !== undefined ? { minDepth: i.minDepth } : {}), ...(i.projections ? { projections: true } : {}) }, contextSolidsFor(t));
    const solids = contextSolidsFor(t);
    const byBuilding = new Map<string, { walls: number; maxDepth: number; issues: Set<string>; conflictArea: number }>();
    for (const a of r.areas as Obj[]) {
      const e = byBuilding.get(a.buildingId) ?? { walls: 0, maxDepth: 0, issues: new Set<string>(), conflictArea: 0 };
      e.walls++;
      e.maxDepth = Math.max(e.maxDepth, a.depth);
      for (const x of a.issues) e.issues.add(x);
      e.conflictArea += a.conflictArea;
      byBuilding.set(a.buildingId, e);
    }
    return {
      rules: { factor: r.rules?.factor, minDepth: r.rules?.minDepth },
      violations: r.violations,
      conflictArea: r.conflictArea,
      notes: (r as { notes?: number }).notes ?? 0,
      streetExcessArea: (r as { streetExcessArea?: number }).streetExcessArea ?? 0,
      buildings: [...byBuilding].map(([id, e]) => ({ buildingId: id, maxDepth: r1(e.maxDepth), issues: [...e.issues], conflictArea: r1(e.conflictArea) })),
      // je verletzender Wand (Live-Test 28.11.2026: „wo genau?“ war nicht zu beantworten): Lage der Wandmitte, Blickrichtung, Länge
      violatingWalls: violatingWalls(r.areas as Obj[], objs),
      neighbourBuildingsChecked: new Set(solids.map((c) => c.id.split(':')[0])).size,
      issueMeaning: { plot: 'area falls on a neighbour plot', overlap: 'overlaps another setback area', building: 'another building (also an existing neighbour building) stands inside the area' },
      notesMeaning: 'walls whose area reaches past the middle of an adjoining street – a note for the user, not a violation',
      wallsMeaning: 'violatingWalls: the worst walls first (at most 30), position of the wall centre in metres east/north of the site centre, faces = compass direction the wall looks to. neighbourBuildingsChecked: existing buildings around the site that were included; this number grows while the app is still loading neighbours (official 3D model, map gaps) – then a later check can find more violations.',
      ...(i.projections ? { projectionsLeftOut: ((r.projections ?? []) as Obj[]).length, projectionRule: r.projectionRule?.law ? `${r.projectionRule.law}${r.projectionRule.exact ? '' : ' (MBO as approximation – the site state is not known here)'}` : undefined } : {}),
    };
  },
};

const COMPASS_FACE = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'];
/** verletzende Wände für das Modell: Gebäude, Abschnitt-Nähe über die Lage, Blickrichtung, Länge, Tiefe, Probleme */
export function violatingWalls(areas: Obj[], objects: Obj[]): Obj[] {
  const ref = siteCentre(objects);
  return areas
    .filter((a) => !a.ok)
    .sort((a, b) => (b.conflictArea ?? 0) - (a.conflictArea ?? 0))
    .slice(0, 30)
    .map((a) => {
      const [p, q] = a.polygon as { x: number; y: number }[];
      const n = a.normal as { x: number; y: number };
      const face = COMPASS_FACE[Math.round(((Math.atan2(n.y, n.x) * 180) / Math.PI + 360) / 45) % 8];
      const pos = positionOf({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, ref);
      return {
        buildingId: a.buildingId,
        faces: face,
        ...(pos ? { position: { east: pos.east, north: pos.north } } : {}),
        length: r1(Math.hypot(q.x - p.x, q.y - p.y)),
        height: r1(a.height),
        depth: r1(a.depth),
        issues: a.issues,
        conflictArea: r1(a.conflictArea ?? 0),
      };
    });
}

const listScenarios: ToolSpec<typeof empty> = {
  name: 'list_scenarios',
  kind: 'read',
  description: 'List the scenarios (variants) of this project with their key figures.',
  input_schema: emptyJson,
  schema: empty,
  async run(_i, t) {
    const rows = t.ctx.db.prepare('SELECT id, name, statistics, updated_at FROM evaluations WHERE project_id = ? ORDER BY created_at').all(t.access.project.id) as Obj[];
    return rows.map((r) => {
      const s = fromJson<Obj[]>(r.statistics, []);
      const v = (n: string) => s.find((x) => x.name === n)?.value;
      return { id: r.id, name: r.name, open: r.id === t.evaluationId, GFA: v('GFA'), FAR: v('FLOOR_AREA_RATIO'), units: v('NUMBER_OF_APTS'), updatedAt: r.updated_at };
    });
  },
};

/** Standortanalyse (Dok. 56 §4) kompakt für das Modell: nächste Ziele, Zensus, Bodenrichtwert, Planungstreffer */
const getSiteAnalysis: ToolSpec<typeof empty> = {
  name: 'get_site_analysis',
  kind: 'read',
  description:
    'Location factors of the project site (German data): straight-line distance to the nearest kindergarten, schools, supermarket, pharmacy, doctor, public transport stops, playground, park, forest and water, with counts within 500 m / 1 km (OpenStreetMap); census 2022 values of the 100 m and 1 km grid cell (population, net cold rent €/m², mean age, vacancy); official land value (Bodenrichtwert, €/m²) with its history; planning documents and protected areas touching the site and a non-binding hint on § 30/34/35 BauGB. Values are indicative, not an expert opinion. Returns status "running" while the analysis is still being computed. For walking/cycling times along the path network, isochrones, main axes and transit lines use get_site_map.',
  input_schema: emptyJson,
  schema: empty,
  async run(_i, t) {
    // Grundstück der offenen Variante – wie get_site_map und der Steckbrief
    const a = cachedSiteAnalysis(t.ctx, t.access.project.id, t.evaluationId);
    if (!a) {
      void startSiteAnalysis(t.ctx, t.access.project.id, false, t.evaluationId ?? null);
      return { status: siteAnalysisRunning(t.access.project.id) ? 'running' : 'unavailable' };
    }
    return {
      status: 'ready',
      at: a.at,
      nearest: Object.fromEntries((a.accessibility?.topics ?? []).map((tp) => [tp.category, tp.nearest ? { name: tp.nearest.name, distanceM: tp.nearest.distance, within500: tp.within500, within1000: tp.within1000 } : null])),
      greenShare300m: a.accessibility?.greenShare300,
      census2022: a.demography ? { cell100m: a.demography.cell, cell1km: a.demography.km } : null,
      landValue: a.landValues?.current ? { ...a.landValues.current, series: a.landValues.series, changePerYear: a.landValues.changePa } : a.landValues?.unavailable ? 'no land value service for this state' : null,
      planning: a.planning ? { hits: a.planning.hits.map((h) => ({ layer: h.layerName, label: h.label })), hint: a.planning.hint } : null,
      failedParts: a.failed,
      sources: a.sources.map((s) => s.attribution),
    };
  },
};

/** Standort-Tool (Dok. 59) kompakt für das Modell: Netzminuten und -meter je Kategorie, Isochronen, Achsen, Linien, Befunde */
const getSiteMap: ToolSpec<typeof empty> = {
  name: 'get_site_map',
  kind: 'read',
  description:
    'Network-based site analysis of the open scenario\'s site (the site boundary drawn in the Site step, else generative zones, else the parcel; own OpenStreetMap foot and bike network, shortest paths, no external routing service): per category the nearest target with walking and cycling minutes, network metres, straight-line metres and detour factor; number of targets within the 5/10/15-minute walk and 2/4/6-minute bike isochrones per theme; main axes (which touch the site), nodes, tram/rail/bus lines with line numbers, nearest stops with walking distance, green corridors, barriers, bridges, land-use and green shares within 500 m, plus how many sketches/edits the team made. Speeds: walk 4.8 km/h, bike 14 km/h. Returns status "running" while the map is still being computed (ask again shortly) and "unavailable" with a reason when there is no site or no map data.',
  input_schema: emptyJson,
  schema: empty,
  async run(_i, t) {
    const projectId = t.access.project.id;
    const plot = resolvePlot(t.ctx, projectId, t.evaluationId);
    if (!plot) return { status: 'unavailable', reason: 'no site boundary, generative zone or parcel' };
    const stored = storedSiteMap(t.ctx, projectId, plot);
    if (!stored?.current) {
      const reason = siteMapUnavailable(projectId, plot);
      if (reason) return { status: 'unavailable', reason: reason === 'no-plan-data' ? 'no map data for this region' : 'computation failed' };
      const job = startSiteMap(t.ctx, projectId, false, plot);
      // kurze Läufe (meist < 1 s) gleich abwarten
      await Promise.race([job, new Promise<void>((ok) => setTimeout(ok, 2500))]);
      const again = storedSiteMap(t.ctx, projectId, plot);
      if (!again?.current) return { status: siteMapRunning(projectId, plot) ? 'running' : 'unavailable' };
      return { status: 'ready', plotSource: plot.source, ...siteMapSummary(JSON.parse(again.data), siteMapEdits(t.ctx, projectId, again.origin ?? plot.origin).edits) };
    }
    // Änderungen im Rahmen des Plans (verschobene Achsen sind lokale Meter um dessen Bezugspunkt)
    return { status: 'ready', plotSource: plot.source, ...siteMapSummary(JSON.parse(stored.data), siteMapEdits(t.ctx, projectId, stored.origin ?? plot.origin).edits) };
  },
};

const renameInput = z.object({ name: z.string().min(1).max(100) }).strict();
const renameScenario: ToolSpec<typeof renameInput> = {
  name: 'rename_scenario',
  kind: 'write',
  description: 'Rename the open scenario.',
  input_schema: { type: 'object', properties: { name: { type: 'string', description: 'New name, 1–100 characters, no special characters.' } }, required: ['name'], additionalProperties: false },
  schema: renameInput,
  describe: (i, t) => (de(t) ? `Szenario in „${i.name}“ umbenennen` : `Rename the scenario to "${i.name}"`),
  async run(i, t) {
    const ev = currentEvaluation(t);
    const name = sanitizedName.safeParse(i.name);
    if (!name.success) throw new ToolError('Invalid name: 1–100 characters without special characters.');
    t.ctx.db.prepare('UPDATE evaluations SET name = ?, updated_at = ? WHERE id = ?').run(name.data, nowIso(), ev.id);
    t.ctx.rt.toProject(ev.project_id, 'evaluationUpdated', { projectId: ev.project_id, evaluationId: ev.id, name: name.data, checksum: ev.checksum, updatedBy: t.user.id, source: 'agent' });
    return { ok: true, name: name.data };
  },
};

const buildingInput = z
  .object({
    buildingId: z.string().min(1),
    floors: z.number().int().min(1).max(20).optional(),
    floorHeight: z.number().min(2).max(6).optional(),
    roof: roofSchema.optional(),
    section: z.number().int().min(0).optional(),
    stack: stackSchema.optional(),
    plasticity: z.enum(['off', 'light', 'strong']).optional(),
  })
  .strict();
const updateBuilding: ToolSpec<typeof buildingInput> = {
  name: 'update_building',
  kind: 'write',
  description:
    'Change a building: number of floors (1–20), typical floor height (2–6 m), roof shape and/or floor stacking (set-back top floor, set-back or cantilevered upper floors, twist). Detailed buildings get new unit plans. `section` limits the change to one building section (0-based, see get_scenario); default all sections.',
  input_schema: {
    type: 'object',
    properties: {
      buildingId: { type: 'string', description: 'Building id from get_scenario.' },
      floors: { type: 'integer', description: 'Number of floors, 1–20.' },
      floorHeight: { type: 'number', description: 'Typical floor height in m, 2–6.' },
      roof: roofJson,
      section: { type: 'integer', description: 'Only this building section (0-based).' },
      plasticity: { type: 'string', enum: ['off', 'light', 'strong'], description: 'Plastic facade (Dok. 68): projections/recesses at unit boundaries – light: one unit per section 0.9 m forward, alternating sides (~1 step per 20–25 m, Swiss median); strong: plus one unit 1.0 m back as balcony niche (~1 step per 10 m). Detailed buildings are divided again; basic buildings keep it for their type plans.' },
      stack: { ...stackJson, description: `${stackJson.description} Replaces the building's whole stack; [] removes it. Detailed buildings keep their unit plans on unchanged floors; changed floors become massing without units.` },
    },
    required: ['buildingId'],
    additionalProperties: false,
  },
  schema: buildingInput,
  describe: (i, t) => {
    const parts: string[] = [];
    if (i.floors) parts.push(de(t) ? `${i.floors} Geschosse` : `${i.floors} floors`);
    if (i.floorHeight) parts.push(de(t) ? `Geschosshöhe ${i.floorHeight} m` : `floor height ${i.floorHeight} m`);
    if (i.roof) parts.push(roofText(i.roof, t));
    if (i.stack) parts.push(stackText(i.stack, t));
    if (i.plasticity) parts.push(de(t) ? `Plastizität ${({ off: 'aus', light: 'leicht', strong: 'stark' } as const)[i.plasticity]}` : `plasticity ${i.plasticity}`);
    const where = i.section !== undefined ? (de(t) ? ` (Abschnitt ${i.section + 1})` : ` (section ${i.section + 1})`) : de(t) ? ' (alle Abschnitte)' : ' (all sections)';
    return (de(t) ? 'Gebäude ändern' : 'Change building') + where + ': ' + parts.join(', ');
  },
  async run(i, t) {
    if (!i.floors && !i.floorHeight && !i.roof && !i.stack && !i.plasticity) throw new ToolError('Nothing to change: give floors, floorHeight, roof, stack or plasticity.');
    const ev = currentEvaluation(t);
    const objects = objectsOf(ev);
    const idx = objects.findIndex((o) => o.id === i.buildingId && o.type === 'building');
    if (idx < 0) throw new ToolError(`Building ${i.buildingId} not found.`);
    const b = structuredClone(objects[idx]);
    if (b.properties?.isLocked) throw new ToolError('The building is locked.');
    const d = b.detailing;
    const roof = i.roof ? toRoof(i.roof) : undefined;
    if (i.stack) {
      b.properties = { ...(b.properties ?? {}) };
      if (i.stack.length) b.properties.stack = i.stack;
      else delete b.properties.stack;
    }
    if (i.plasticity) {
      b.properties = { ...(b.properties ?? {}) };
      if (i.plasticity === 'off') delete b.properties.plasticity;
      else b.properties.plasticity = i.plasticity;
    }
    const inSection = (k: number) => i.section === undefined || i.section === k;
    if (d.type === 'detailed') {
      // Nutzer 29.11.2026: ein Turm unter 24 × 24 m wird durch mehr Geschosse kein Hochhaus ohne Hochhauskern
      const fp = b.footprint as Obj;
      if ((i.floors || i.floorHeight) && fp?.type === 'polyline' && fp.points?.length === 2 && typeof fp.width === 'number') {
        const len = Math.hypot(fp.points[1].x - fp.points[0].x, fp.points[1].y - fp.points[0].y);
        const bl0 = d.blocks[0] as Obj | undefined;
        const tooSmall = highRisePointTooSmall(len, fp.width, i.floors ?? bl0?.numberOfFloors ?? 1, bl0?.firstFloorHeight ?? 3, i.floorHeight ?? bl0?.floorHeight ?? 3);
        if (tooSmall) throw new ToolError(tooSmall);
      }
      d.blocks.forEach((bl: Obj, k: number) => {
        if (!inSection(k)) return;
        if (i.floors) bl.numberOfFloors = i.floors;
        if (i.floorHeight) bl.floorHeight = i.floorHeight;
        if (roof) {
          if (roof.type === 'flat') delete bl.roof;
          else bl.roof = roof;
        }
      });
      if (i.floors || i.floorHeight || i.plasticity) {
        const regen = await engineFn('regenerateBuilding');
        const blocks = d.blocks.length ? d.blocks : [null];
        const res = (await regen({
          projectId: t.access.project.id,
          building: b,
          blockPlanGenerationParamsList: blocks.map((_: unknown, k: number) => ({ buildingId: b.id, blockIndex: k, isStartGable: k === 0, isEndGable: k === blocks.length - 1 })),
          userProjectDefaults: withAccessVariants(t.ctx, t.user, fromJson(ev.config, {})),
          options: { targetUnitDistribution: b.targets?.targetUnitDistribution, changedParameter: i.floors ? 'floors' : i.floorHeight ? 'height' : 'plasticity' },
        })) as Obj;
        const nb = (res?.plotraObjects as Obj[] | undefined)?.find((o) => o.type === 'building');
        if (!res?.success || !nb) throw new ToolError(res?.messages?.[0]?.message ?? 'Could not regenerate the building.');
        objects[idx] = { ...nb, id: b.id };
      } else objects[idx] = b;
    } else if (d.type === 'basic') {
      if (i.floors || i.floorHeight) {
        const n = i.floors ?? d.floors.length;
        const typical = i.floorHeight ?? d.floors[1]?.height ?? d.floors[0]?.height ?? 3;
        const first = d.floors[0] ?? { height: 4, functionId: 'apartments' };
        d.floors = Array.from({ length: n }, (_, k) => (k === 0 ? first : { ...(d.floors[k] ?? d.floors[d.floors.length - 1] ?? first), height: typical }));
      }
      if (roof) d.roof = roof.type === 'flat' ? undefined : roof;
      objects[idx] = b;
    } else {
      if (i.floors) d.height = r1(i.floors * (i.floorHeight ?? 3));
      if (roof) d.roof = roof.type === 'flat' ? undefined : roof;
      objects[idx] = b;
    }
    await saveObjects(t, ev, objects);
    return { ok: true, building: summarize(objects[idx], siteCentre(objects)) };
  },
};

const createCustomBuilding: ToolSpec<typeof customBuildingInput> = {
  name: 'create_custom_building',
  kind: 'write',
  description:
    'Create ONE building of a given shape – for anything the generator does not make: towers and point houses of a given size, twisted towers, round or polygonal buildings, free outlines, stepped/terraced buildings, set-back top floors, cantilevers, exact sizes and positions. The server places it in the zone (default: zone centre, aligned with the zone; `towards` moves it to a side), checks that every floor stays inside the zone and does not overlap other buildings, and returns its GFA, floors, height, the scenario FAR and the Abstandsflächen of the new building. Errors explain what to change (smaller, move, rotate) – fix and call again. Line shapes (rectangle, lShape, uShape, ring) can get unit plans later; polygon/circle shapes stay massing.',
  input_schema: customBuildingJson as unknown as BetaTool['input_schema'],
  schema: customBuildingInput,
  describe: (i, t) => {
    const l = de(t) ? 'de' : 'en';
    const s = i.shape as Obj;
    const size = s.type === 'rectangle' ? `${s.length} × ${s.depth} m` : s.type === 'regularPolygon' || s.type === 'circle' ? `Ø ${s.diameter} m` : s.type === 'polygon' ? '' : `${s.length} × ${s.width} m`;
    const kind = s.type === 'rectangle' && Math.max(s.length, s.depth) / Math.min(s.length, s.depth) < 1.6 ? 'tower' : s.type;
    const parts = [`${SHAPE_NAMES[l][kind as keyof (typeof SHAPE_NAMES)['de']]} ${size}`.trim(), de(t) ? `${i.floors} Geschosse` : `${i.floors} floors`];
    if (i.stack?.length) parts.push(stackText(i.stack, t));
    if (i.replaceExisting) parts.push(de(t) ? 'ersetzt Gebäude im Weg' : 'replaces buildings in the way');
    return (de(t) ? 'Gebäude anlegen: ' : 'Create building: ') + parts.join(', ');
  },
  async run(i, t) {
    const ev = currentEvaluation(t);
    const objects = objectsOf(ev);
    const fns: EngineFns = { stackParts: await engineFn('stackParts'), footprintOutline: await engineFn('footprintOutline') };
    let res: ReturnType<typeof buildCustomBuilding>;
    try {
      res = buildCustomBuilding(i, objects, fns, () => uuid());
    } catch (err) {
      if (err instanceof CustomBuildingError) throw new ToolError(err.message);
      throw err;
    }
    const next = [...objects.filter((o) => !res.removed.includes(o)), res.building];
    const totals = (await engineFn<(b: Obj) => Obj>('buildingTotals'))(res.building);
    let setbacks: Obj | undefined;
    try {
      const check = await engineFn<(o: unknown[], r?: unknown, c?: unknown) => Obj>('scenarioSetbackCheck');
      const r = await check(next, { enabled: true }, contextSolidsFor(t));
      const own = (r.areas as Obj[]).filter((a) => a.buildingId === res.building.id);
      setbacks = { violations: own.filter((a) => !a.ok).length, issues: [...new Set(own.flatMap((a) => a.issues as string[]))], maxDepth: r1(Math.max(0, ...own.map((a) => a.depth))) };
    } catch (err) {
      console.warn('[api] agent: setback check failed', err);
    }
    await saveObjects(t, ev, next);
    const stats = fromJson<Obj[]>(evalNow(t, ev.id)?.statistics ?? '[]', []);
    const far = stats.find((s) => s.name === 'FLOOR_AREA_RATIO')?.value;
    const height = (res.building.detailing.floors as Obj[]).reduce((s, f) => s + f.height, 0);
    return {
      ok: true,
      building: summarize(res.building, siteCentre(next)),
      gfa: Math.round(totals.gfa),
      height: r1(height),
      rotation: r1(res.building.transformation.rotation),
      scenarioFAR: far,
      removedBuildings: res.removed.map((o) => o.id),
      setbacks,
      notes: res.notes,
    };
  },
};

const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
const generateInput = z
  .object({
    zoneId: z.string().min(1),
    targetFloorAreaRatio: z.number().min(0.1).max(10),
    floorsMin: z.number().int().min(1).max(40).optional(),
    floorsMax: z.number().int().min(1).max(40).optional(),
    maxHeight: z.number().min(3).max(200).optional(),
    typologies: z.array(z.enum(['slab', 'pointHouse', 'lShaped', 'uShaped', 'oShaped', 'solitaire'])).max(6).optional(),
    roof: roofSchema.optional(),
    setbacks: z.boolean().optional(),
    protectTrees: z.boolean().optional(),
    highPoint: z
      .object({
        floors: z.number().int().min(2).max(40),
        direction: z.enum(DIRS).optional(),
        corner: z.array(z.string().trim().min(2).max(80)).length(2).optional(),
        at: z.object({ east: z.number().min(-2000).max(2000), north: z.number().min(-2000).max(2000) }).strict().optional(),
        shape: z.enum(['section', 'point']).optional(),
      })
      .strict()
      .optional(),
    parking: z
      .object({ type: z.enum(['undergroundGarage', 'surface', 'surfaceAndGarage', 'courtyardDeck', 'none']), spotsPerUnit: z.number().min(0).max(3).optional(), maxBasementLevels: z.number().int().min(1).max(6).optional() })
      .strict(),
    plasticity: z.enum(['off', 'light', 'strong']).optional(),
    groundFloorUse: z.enum(['street', 'commercial', 'apartments']).optional(),
    use: z.string().min(1).max(40).optional(),
    access: z.enum(['auto', 'gallery', 'corridor']).optional(),
    accessVariant: z.string().regex(/^KX-/).optional(),
  })
  .strict();
const generateZone: ToolSpec<typeof generateInput> = {
  name: 'generate_zone',
  kind: 'write',
  description:
    'Generate buildings (with unit plans) on a generative zone or site, replacing the unlocked buildings on it. All settings come from this call – nothing is taken over from earlier generations of the zone. Required: target FAR/GFZ (from the user; a GFA target ÷ zone area) and parking. Optional: average floors min/max (default 5–12), max height, typologies (default all), roof (default flat), Abstandsflächen (default on), a high point (Hochpunkt) with exact floors and compass direction. Returns every building and section with floors and position (compass direction from the site centre) plus generator messages (e.g. a high point exceeding the Abstandsflächen – a note, not a failure).',
  input_schema: {
    type: 'object',
    properties: {
      zoneId: { type: 'string', description: 'Zone id (generative zone or site boundary) from get_scenario.' },
      targetFloorAreaRatio: { type: 'number', description: 'Target FAR / GFZ (GFA ÷ zone area), 0.1–10.' },
      floorsMin: { type: 'integer', description: 'Minimum average floors.' },
      floorsMax: { type: 'integer', description: 'Maximum average floors.' },
      maxHeight: { type: 'number', description: 'Maximum building height in m.' },
      typologies: {
        type: 'array',
        items: { type: 'string', enum: ['slab', 'pointHouse', 'lShaped', 'uShaped', 'oShaped', 'solitaire'] },
        description:
          'Allowed building typologies; empty = all except solitaire. solitaire (Dok. 69) = one single building per zone standing free on all sides: only a polygon (5, 6, 8 corners) or round building with units around a central core, with one edge on a street or neighbour line; it avoids protected trees by position and size. Polygonal, round and free-form custom buildings count as solitaires too. Chosen, it has priority; if none fits, the other typologies are used. lShaped = L-shaped blocks along the zone edges and free-standing corner buildings of two wings that take up the directions of the streets and neighbouring buildings (an L, a kinked block of 8–20°, an obtuse corner with the core in the wedge, a T or cross where the wings intersect at 75–90°); the free-standing form is used when it meets the target better, and alternates when clicking through variants.',
      },
      roof: roofJson,
      setbacks: { type: 'boolean', description: 'Keep the Abstandsflächen (default true).' },
      protectTrees: { type: 'boolean', description: 'Keep existing trees free (crown + 1.5 m, DIN 18920; estimated trees of wooded areas excluded). Default true.' },
      plasticity: { type: 'string', enum: ['off', 'light', 'strong'], description: 'Plastic facade (Dok. 68): projections/recesses at unit boundaries – light: one unit per section 0.9 m forward, alternating sides (~1 step per 20–25 m, Swiss median); strong: plus one unit 1.0 m back as balcony niche (~1 step per 10 m). Default off.' },
      use: { type: 'string', description: 'Main use to build (Dok. 121): apartments, hotel, student, office, retail, gastro, datacenter, logistics, production, parking, civic, house, technical. Default: the main use of the scenario (set_scenario_use), else apartments.' },
      groundFloorUse: { type: 'string', enum: ['street', 'commercial', 'apartments'], description: 'Use of the ground floor of the generated buildings: street (default) – commercial units only in sections along a street edge of the zone, apartments in the courtyard; commercial – every ground floor commercial; apartments – no commercial units, the ground floor gets the typical floor height.' },
      highPoint: {
        type: 'object',
        description: 'High point (Hochpunkt): one section gets exactly these floors (even if it exceeds the Abstandsflächen – then reported), the others keep the floor range. Where: corner (two street names – the section nearest to the corner where they meet takes it; preferred whenever the user names streets), at (metres east/north of the site centre) or direction (compass; N = up on the map). corner and at win over direction. The result reports highPoint.placed and the distance to the target – check it.',
        properties: {
          floors: { type: 'integer', description: 'Floors of the high point, 2–40.' },
          direction: { type: 'string', enum: [...DIRS] },
          corner: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 2, description: 'Two street names as listed under streets/streetCorners in get_scenario, e.g. ["Leipziger Straße", "Eisenbahnstraße"].' },
          at: { type: 'object', properties: { east: { type: 'number' }, north: { type: 'number' } }, required: ['east', 'north'], additionalProperties: false, description: 'Target point in metres east/north of the site centre.' },
          shape: { type: 'string', enum: ['section', 'point'], description: "section = a raised section of the block (default); point = a free-standing point house (Punkthochhaus) with rectangular/square footprint and inner core, split off the block and deepened towards the courtyard where the Abstandsflächen allow it." },
        },
        required: ['floors'],
        additionalProperties: false,
      },
      access: { type: 'string', enum: ['auto', 'gallery', 'corridor'], description: 'Access (Erschließung) of straight sections: auto (default: Spänner, gallery only at 9.5–11 m depth), gallery = Laubengang (depth 9.5–12 m), corridor = Mittelgang (straight slabs, depth 15–18.5 m).' },
      accessVariant: { type: 'string', description: "An access variant of the office (KX-… from design_access_variant / get_floor_plan_patterns, also a draft): sections where it fits are divided with it, the others as usual. Sets the access type of the variant." },
      parking: {
        type: 'object',
        description: 'Parking planned for the units: undergroundGarage (sized to the demand, may exceed the buildings within the zone), surface, surfaceAndGarage, courtyardDeck (courtyard deck), none.',
        properties: {
          type: { type: 'string', enum: ['undergroundGarage', 'surface', 'surfaceAndGarage', 'courtyardDeck', 'none'] },
          spotsPerUnit: { type: 'number', description: 'Parking spots per unit (Stellplatzschlüssel), 0–3.' },
          maxBasementLevels: { type: 'integer', description: 'Max. garage levels, 1–6 (default 2).' },
        },
        required: ['type'],
        additionalProperties: false,
      },
    },
    required: ['zoneId', 'targetFloorAreaRatio', 'parking'],
    additionalProperties: false,
  },
  schema: generateInput,
  describe: (i, t) => {
    const P = { undergroundGarage: ['Tiefgarage', 'underground garage'], surface: ['oberirdisch', 'surface parking'], surfaceAndGarage: ['oberirdisch + Tiefgarage', 'surface + garage'], courtyardDeck: ['Parkdeck im Hof', 'courtyard deck'], none: ['ohne Stellplätze', 'no parking'] }[i.parking.type][de(t) ? 0 : 1];
    const bits = [
      `${de(t) ? 'GFZ' : 'FAR'} ${i.targetFloorAreaRatio}`,
      i.floorsMin || i.floorsMax ? `${i.floorsMin ?? '…'}–${i.floorsMax ?? '…'} ${de(t) ? 'Geschosse' : 'floors'}` : '',
      i.highPoint ? `${de(t) ? 'Hochpunkt' : 'high point'} ${i.highPoint.floors} ${de(t) ? 'Geschosse' : 'floors'}${i.highPoint.corner ? ` ${de(t) ? 'an der Ecke' : 'at the corner'} ${i.highPoint.corner.join(' / ')}` : i.highPoint.direction ? ` ${de(t) ? 'im' : 'to the'} ${i.highPoint.direction}` : ''}` : '',
      i.roof ? roofText(i.roof, t) : '',
      `${P}${i.parking.spotsPerUnit !== undefined ? ` ${i.parking.spotsPerUnit} ${de(t) ? 'Stpl./WE' : 'spots/unit'}` : ''}`,
    ]
      .filter(Boolean)
      .join(', ');
    return (de(t) ? 'Bebauung der Zone neu generieren' : 'Regenerate the buildings on the zone') + (bits ? ` (${bits})` : '') + (de(t) ? ' – ersetzt die bestehenden Gebäude darauf' : ' – replaces the existing buildings on it');
  },
  async run(i, t) {
    const ev = currentEvaluation(t);
    const objects = objectsOf(ev);
    const zone = objects.find((o) => o.id === i.zoneId && o.type === 'zone');
    if (!zone) throw new ToolError(`Zone ${i.zoneId} not found.`);
    const flags: Obj = {};
    for (const [k, f] of Object.entries(TYPOLOGY_FLAGS)) flags[f] = !!i.typologies?.includes(k as keyof typeof TYPOLOGY_FLAGS);
    // Ziel des Hochpunkts: Ecke zweier Straßen bzw. Punkt (Weltkoordinaten); die Engine setzt ihn auf den nächsten Abschnitt
    let aim: { x: number; y: number } | null = null;
    let aimText = '';
    if (i.highPoint?.corner) {
      const [a, b] = i.highPoint.corner;
      const c = [objects.find((o) => o.id === i.zoneId), ...objects.filter((o) => o.type === 'zone' && o.id !== i.zoneId)]
        .flatMap((z) => (z ? streetCorners(z) : []))
        .find((x) => (sameStreet(x.streets[0], a!) && sameStreet(x.streets[1], b!)) || (sameStreet(x.streets[0], b!) && sameStreet(x.streets[1], a!)));
      if (!c) {
        const known = [...new Set(objects.filter((o) => o.type === 'zone').flatMap((z) => streetsOf(z).map((e) => e.name).filter(Boolean)))];
        throw new ToolError(`No corner of ${a} and ${b} found on the zone. Known streets: ${known.length ? known.join(', ') : 'none (no street names on the zone – use at or direction)'}.`);
      }
      aim = c.at;
      aimText = `corner ${c.streets[0]} / ${c.streets[1]}`;
    } else if (i.highPoint?.at) {
      const ref0 = siteCentre(objects) ?? { x: 0, y: 0 };
      aim = { x: ref0.x + i.highPoint.at.east, y: ref0.y + i.highPoint.at.north };
      aimText = `${i.highPoint.at.east} m east, ${i.highPoint.at.north} m north of the site centre`;
    }
    const inputs: Obj = {
      targetFloorAreaRatio: i.targetFloorAreaRatio,
      averageNumberOfFloorsMin: i.floorsMin ?? 5,
      averageNumberOfFloorsMax: Math.max(i.floorsMax ?? 12, i.floorsMin ?? 1),
      maxHeight: i.maxHeight ?? 100,
      ...flags,
      ...(i.roof && i.roof.type !== 'flat' ? { roof: toRoof(i.roof) } : {}),
      setbackRules: { enabled: i.setbacks ?? true, factor: 0.4, minDepth: 3 },
      ...(i.plasticity && i.plasticity !== 'off' ? { plasticity: i.plasticity } : {}),
      ...(i.groundFloorUse && i.groundFloorUse !== 'street' ? { groundFloorUse: i.groundFloorUse } : {}),
      ...((): Obj => {
        const use = i.use ?? parseGeneratorTargets(ev.generator_targets)?.use;
        return use && use !== 'apartments' ? { use } : {};
      })(),
      ...(i.protectTrees === false ? { protectTrees: false } : {}),
      ...(i.highPoint ? { accentFloors: i.highPoint.floors, accentShape: i.highPoint.shape ?? 'section', ...(i.highPoint.direction && !aim ? { accentDirection: i.highPoint.direction } : {}), ...(aim ? { accentPoint: aim } : {}) } : { heightAccent: 0 }),
      ...parkingInputs(i.parking),
      // Erschließung (Laubengang / Mittelgang); eine Erschließungsvariante des Büros bringt ihre Art mit
      ...((i.accessVariant?.startsWith('KX-LG') || i.access === 'gallery') ? { laubengang: true } : {}),
      ...((i.accessVariant?.startsWith('KX-MG') || i.access === 'corridor') ? { mittelgang: true } : {}),
    };
    // Bestandsbäume des Projekts (Dok. 69 Schritt 2): ausgeblendete gelten als gefällt; die Engine schützt die nahe der Zone
    const refPt = fromJson<[number, number]>(ev.reference_point, [0, 0]);
    const treeRow = t.ctx.db.prepare('SELECT context_trees, context_buildings FROM projects WHERE id = ?').get(t.access.project.id) as { context_trees?: string; context_buildings?: string } | undefined;
    // Nachbargebäude (Dok. 69 §10): wie die App (store contextSolids) – Umriss je Teil in lokalen Metern, Wandhöhe = Traufe + ⅓ Dach
    // (LoD2), sonst die Höhe; ausgeblendete gelten als abgerissen. Damit kennt der Chat Fluchten, Höhen und Abstandsflächen der Nachbarn.
    const contextBuildings = refPt[0] ? contextSolidsOf(fromJson<Obj[]>(treeRow?.context_buildings, []), refPt) : [];
    const contextTrees =
      i.protectTrees === false || !refPt[0]
        ? []
        : fromJson<Obj[]>(treeRow?.context_trees, [])
            .filter((tr) => tr && !tr.hidden && Array.isArray(tr.position))
            .map((tr) => ({ position: toLocal(tr.position as [number, number], refPt), height: tr.height, crownDiameter: tr.crownDiameter, source: tr.source }));
    const generate = await engineFn('generateOnParcel');
    const res = (await generate({
      generativeZone: zone,
      inputs,
      contextTrees,
      contextBuildings,
      plotraObjects: objects,
      // freigegebene Erschließungsvarianten des Büros (bzw. nur die gewählte)
      globalInputs: withAccessVariants(t.ctx, t.user, fromJson(ev.config, {}), i.accessVariant),
      evaluationId: ev.id,
      projectId: ev.project_id,
      referencePoint: fromJson(ev.reference_point, [0, 0]),
      seed: ev.seed,
      trace: true,
    })) as Obj;
    const created = (res?.plotraObjects ?? []) as Obj[];
    const trace = ((res?.trace ?? []) as Obj[]).find((x) => x.zoneId === zone.id) ?? (res?.trace as Obj[] | undefined)?.[0];
    if (trace && !t.draft) t.onGenTrace?.({ evaluationId: ev.id, trace, inputs, seed: ev.seed, variation: 0, contextBuildings: contextBuildings as Obj[], contextTrees: contextTrees as Obj[] });
    if (!created.length) throw new ToolError(res?.messages?.[0]?.message ?? 'This zone is too small for automatic generation.');
    // like the web app: the result replaces the unlocked buildings/parking/trees whose centre lies on the zone
    let next: Obj[];
    if (created.some((o) => o.id === zone.id)) next = created;
    else {
      const poly = worldPolygon(zone);
      const keep = objects.filter((o) => {
        // selbst gesetzte Einzelbäume (Vegetation, properties.planted) bleiben stehen
        if (!['building', 'parking', 'tree'].includes(o.type) || o.properties?.isLocked || (o.type === 'tree' && o.properties?.planted === true)) return true;
        return !pointIn(objectCentre(o), poly);
      });
      next = [...keep, ...created];
    }
    await saveObjects(t, ev, next);
    const fresh = evalNow(t, ev.id)!;
    const stats = fromJson<Obj[]>(fresh.statistics, []);
    const v = (n: string) => stats.find((x) => x.name === n)?.value;
    const ref = siteCentre(next);
    // Nachkontrolle des Hochpunkts: Abschnitt mit den meisten Geschossen, Lage und Abstand zum Ziel
    let highPoint: Obj | undefined;
    if (i.highPoint) {
      let top: { c: { x: number; y: number }; floors: number; id: string } | null = null;
      for (const o of created.filter((x) => x.type === 'building' && x.detailing?.type === 'detailed')) {
        for (const b of (o.detailing.blocks ?? []) as Obj[]) {
          const cl = (b.centerline ?? []) as { x: number; y: number }[];
          if (!cl.length || (top && b.numberOfFloors <= top.floors)) continue;
          top = { c: toWorld(o, cl.reduce((a, p) => ({ x: a.x + p.x / cl.length, y: a.y + p.y / cl.length }), { x: 0, y: 0 })), floors: b.numberOfFloors, id: o.id };
        }
      }
      if (top) {
        const d = aim ? Math.round(Math.hypot(top.c.x - aim.x, top.c.y - aim.y)) : null;
        highPoint = {
          building: top.id,
          floors: top.floors,
          placed: positionOf(top.c, ref),
          ...(aim ? { target: aimText, targetPosition: positionOf(aim, ref), distanceToTargetM: d } : {}),
          ...(d !== null && d > 30 ? { warning: 'The high point is far from the requested target (the sections near it could not take it). Tell the user, or turn the section nearest to the target into the tower with section_to_tower.' } : {}),
        };
      }
    }
    return {
      ok: true,
      buildings: created.filter((o) => o.type === 'building').map((o) => summarize(o, ref)),
      ...(highPoint ? { highPoint } : {}),
      positions: 'Positions are metres east/north of the site centre with a compass direction (N = up on the map).',
      messages: (res.messages ?? []).map((m: Obj) => m.message),
      // Suche des Generators (die App zeigt sie in 3D und als „Engere Wahl“): Zahl der geprüften Anordnungen, beste je Bauform
      ...(trace
        ? {
            search: {
              tested: trace.tested,
              shortlist: ((trace.entries ?? []) as Obj[])
                .filter((e) => e.rank !== undefined || e.chosen)
                .sort((a, b) => Number(!!b.chosen) - Number(!!a.chosen) || (a.rank ?? 0) - (b.rank ?? 0))
                .slice(0, 4)
                // gewählt: die genauen Werte stehen in `result`; Alternativen: Werte der Suche vor Höhenstaffel und Grundrissen (die App
                // rechnet sie fertig und zeigt die genauen in der engeren Wahl) – Staging-Test 28.11.2026: der Chat nannte GFZ 3,55, die Liste 4,08
                .map((e) =>
                  e.chosen
                    ? { shapes: e.shapes, buildings: (e.buildings as Obj[]).length, chosen: true, figures: 'see result' }
                    : {
                        shapes: e.shapes,
                        buildings: (e.buildings as Obj[]).length,
                        approxGFA: e.gfa,
                        approxFAR: Math.round((e.gfa / Math.max(1, trace.zoneArea)) * 100) / 100,
                        ...(inputs.setbackRules?.enabled === false ? { setbacks: 'not checked (switched off)' } : { setbackViolations: Math.max(0, e.violations) }),
                      },
                ),
              note: 'Alternatives: search values before height staggering and floor plans – the app completes them and shows exact figures in its shortlist. Quote them with "about" or name the alternative by its form only.',
            },
          }
        : {}),
      result: {
        GFA: v('GFA'),
        FAR: v('FLOOR_AREA_RATIO'),
        units: v('NUMBER_OF_APTS'),
        siteCoverage: v('SITE_COVERAGE_RATIO'),
        parkingSpots: ['GROUND_PARKING_SPOTS', 'UNDERGROUND_PARKING_SPOTS', 'PARKING_HOUSE_PARKING_SPOTS', 'ELEVATED_COURTYARD_PARKING_SPOTS'].reduce((a, n) => a + Number(v(n) ?? 0), 0),
        requiredSpots: v('PARKING_REQUIRED'),
      },
    };
  },
};

/**
 * Nachbargebäude der offenen Variante als Körper für die Abstandsflächen-Prüfung – wie die App (store contextSolids): ohne sie
 * meldete der Assistent „keine Verstöße“, während die App Flächen auf Bestandsgebäuden zählt (Dok. 88 §14)
 */
export function contextSolidsFor(t: ToolCtx): { id: string; polygon: { x: number; y: number }[]; height: number }[] {
  const ev = currentEvaluation(t);
  const refPt = fromJson<[number, number]>(ev.reference_point, [0, 0]);
  if (!refPt[0]) return [];
  const row = t.ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(t.access.project.id) as { context_buildings?: string } | undefined;
  return contextSolidsOf(fromJson<Obj[]>(row?.context_buildings, []), refPt);
}

/**
 * Bestand auf dem Grundstück (Nutzer 28.11.2026, Leipziger Str. 1: „der Bestand muss zuerst gelöscht werden“): sichtbare
 * Kontextgebäude, deren Grundfläche zur Hälfte oder mehr auf einer Grundstücks- oder Baufeldzone liegt. Anteil über ein
 * 1-m-Raster; Höhe wie für die Abstandsflächen.
 */
export function existingOnSite(objects: Obj[], raw: Obj[], ref: [number, number]): { id: string; height: number; storeys: number | null; area: number; share: number; centre: { x: number; y: number } }[] {
  const zones = objects
    .filter((o) => o.type === 'zone' && o.properties?.isVisible !== false && (o.properties?.type === 'site-boundary' || o.properties?.type === 'generative-zone'))
    .map(worldPolygon)
    .filter((z) => z.length >= 3);
  if (!zones.length || !ref[0]) return [];
  const inPoly = (p: { x: number; y: number }, poly: { x: number; y: number }[]) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i];
      const b = poly[j];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  const byId = new Map<string, { polys: { x: number; y: number }[][]; height: number }>();
  for (const s of contextSolidsOf(raw, ref)) {
    const id = s.id.split(':')[0];
    const e = byId.get(id) ?? { polys: [], height: 0 };
    e.polys.push(s.polygon);
    e.height = Math.max(e.height, s.height);
    byId.set(id, e);
  }
  const zx = zones.flat().map((p) => p.x);
  const zy = zones.flat().map((p) => p.y);
  const [zx0, zx1, zy0, zy1] = [Math.min(...zx), Math.max(...zx), Math.min(...zy), Math.max(...zy)];
  const out: { id: string; height: number; storeys: number | null; area: number; share: number; centre: { x: number; y: number } }[] = [];
  for (const [id, e] of byId) {
    const pts = e.polys.flat();
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    if (x1 < zx0 || x0 > zx1 || y1 < zy0 || y0 > zy1) continue;
    let n = 0;
    let k = 0;
    let cx = 0;
    let cy = 0;
    const step = Math.max(0.5, Math.min(1, Math.sqrt(((x1 - x0) * (y1 - y0)) / 400)));
    for (let x = x0 + step / 2; x < x1; x += step)
      for (let y = y0 + step / 2; y < y1; y += step) {
        const q = { x, y };
        if (!e.polys.some((poly) => inPoly(q, poly))) continue;
        n++;
        cx += x;
        cy += y;
        if (zones.some((z) => inPoly(q, z))) k++;
      }
    if (!n || k / n < 0.5) continue;
    const b = raw.find((x) => String(x?.mapboxBuildingId ?? x?.id) === id);
    out.push({ id, height: Math.round(e.height * 10) / 10, storeys: typeof b?.storeysAboveGround === 'number' ? b.storeysAboveGround : null, area: Math.round(n * step * step), share: Math.round((k / n) * 100) / 100, centre: { x: cx / n, y: cy / n } });
  }
  return out.sort((a, b) => b.area - a.area);
}

/** Bestand auf dem Grundstück der offenen Variante (Kontextzeile, Werkzeug) */
export function existingOnSiteFor(t: ToolCtx) {
  const ev = currentEvaluation(t);
  const refPt = fromJson<[number, number]>(ev.reference_point, [0, 0]);
  const row = t.ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(t.access.project.id) as { context_buildings?: string } | undefined;
  return existingOnSite(objectsOf(ev), fromJson<Obj[]>(row?.context_buildings, []), refPt);
}

const removeExistingInput = z.object({ ids: z.array(z.string().min(1)).max(50).optional(), restore: z.boolean().optional() }).strict();
const removeExistingBuildings: ToolSpec<typeof removeExistingInput> = {
  name: 'remove_existing_buildings',
  kind: 'write',
  description:
    'Demolish existing buildings (Bestand) that stand on the site: they are hidden in the project (all variants), so the generator can build there and they no longer count in the setback check. Without ids: every existing building with at least half of its footprint on the site or a generative zone. restore: true shows the given ids (or all hidden ones on the site) again. Returns the buildings with height, storeys, footprint and position. The user can show them again in the app (existing buildings list).',
  input_schema: {
    type: 'object',
    properties: {
      ids: { type: 'array', items: { type: 'string' }, description: 'Existing building ids from the context line or a previous result; default: all on the site.' },
      restore: { type: 'boolean', description: 'Show the buildings again instead of removing them.' },
    },
    additionalProperties: false,
  },
  schema: removeExistingInput,
  describe: (i, t) => (de(t) ? (i.restore ? 'Bestand auf dem Grundstück wieder einblenden' : 'Bestand auf dem Grundstück abreißen') : i.restore ? 'Show the existing buildings on the site again' : 'Demolish the existing buildings on the site'),
  async run(i, t) {
    const ev = currentEvaluation(t);
    const refPt = fromJson<[number, number]>(ev.reference_point, [0, 0]);
    const row = t.ctx.db.prepare('SELECT context_buildings FROM projects WHERE id = ?').get(t.access.project.id) as { context_buildings?: string } | undefined;
    const raw = fromJson<Obj[]>(row?.context_buildings, []);
    const key = (b: Obj) => String(b?.mapboxBuildingId ?? b?.id);
    // für „wieder einblenden“ auch ausgeblendete betrachten
    const onSite = existingOnSite(objectsOf(ev), i.restore ? raw.map((b) => ({ ...b, hidden: false })) : raw, refPt);
    const wanted = new Set(i.ids?.length ? i.ids : onSite.map((b) => b.id));
    const targets = raw.filter((b) => wanted.has(key(b)) && !!b.hidden === !!i.restore);
    if (!targets.length) return { ok: true, changed: 0, note: i.restore ? 'Nothing to show again.' : 'No existing building stands on the site (or they are already removed).' };
    const ids = new Set(targets.map(key));
    const next = raw.map((b) => (ids.has(key(b)) ? { ...b, hidden: !i.restore } : b));
    t.ctx.db.prepare('UPDATE projects SET context_buildings = ?, updated_at = ? WHERE id = ?').run(toJson(next), nowIso(), t.access.project.id);
    t.ctx.rt.toProject(t.access.project.id, 'contextBuildingsUpdated', { projectId: t.access.project.id, updatedBy: t.user.id, source: 'agent' });
    const ref = siteCentre(objectsOf(ev));
    return {
      ok: true,
      changed: ids.size,
      [i.restore ? 'shown' : 'removed']: onSite
        .filter((b) => ids.has(b.id))
        .map((b) => ({ id: b.id, height: b.height, storeys: b.storeys, footprint: b.area, position: positionOf(b.centre, ref) })),
      note: i.restore ? 'Shown again; they count in the generator and the setback check.' : 'Hidden in all variants of the project. Regenerate the zone now if it was built around them.',
    };
  },
};

/** Kontextgebäude des Projekts (lon/lat, Teile mit Grundflächen und LoD2-Flächen) → Körper für die Engine (lokale Meter, Wandhöhe) */
export function contextSolidsOf(raw: Obj[], ref: [number, number]): { id: string; polygon: { x: number; y: number }[]; height: number }[] {
  const out: { id: string; polygon: { x: number; y: number }[]; height: number }[] = [];
  for (const b of raw) {
    if (!b || b.hidden) continue;
    const id = String(b.mapboxBuildingId ?? b.id ?? out.length);
    // wie die App (normalizeContextBuildings): Gebäude ohne Teile als ein Teil, Höhenänderung des Nutzers (heightDelta)
    const parts: Obj[] = Array.isArray(b.parts) && b.parts.length ? b.parts : [b];
    parts.forEach((p, pi) => {
      const base = Number(p.height ?? b.height ?? 10) || 0;
      let h = base + Number(b.heightDelta ?? 0);
      const zs = base > 0 ? Math.max(0, h) / base : 1;
      const roof = ((p.lod2?.surfaces ?? []) as Obj[]).filter((x) => x.t === 'r').flatMap((x) => {
        const r = x.ring as number[];
        const z: number[] = [];
        for (let k = 2; k < r.length; k += 3) z.push(r[k]! * zs);
        return z;
      });
      if (roof.length) {
        const eaves = Math.min(...roof);
        const ridge = Math.max(...roof);
        if (ridge > eaves + 0.3) h = eaves + (ridge - eaves) / 3;
      }
      if (h <= 0.5) return;
      // Grundflächen: Polygone (→ Ringe) oder gleich Ringe, sonst ein einzelner Ring wie in der App
      let rings: unknown[] = [];
      if (Array.isArray(p.footprints)) rings = (p.footprints as unknown[][]).map((poly) => (Array.isArray((poly as unknown[][])?.[0]?.[0]) ? poly[0] : poly));
      else {
        let ring = p.polygon ?? p.footprint ?? p.coordinates ?? p.geometry?.coordinates;
        if (ring && p.geometry?.type === 'MultiPolygon') ring = ring[0]?.[0];
        else if (Array.isArray(ring?.[0]?.[0])) ring = ring[0];
        if (ring) rings = [ring];
      }
      for (const ring of rings as number[][][]) {
        if (!Array.isArray(ring) || ring.length < 3 || !Array.isArray(ring[0])) continue;
        const closed = ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
        const pts = (closed ? ring.slice(0, -1) : ring).map((c) => toLocal(c as unknown as [number, number], ref));
        if (pts.length >= 3) out.push({ id: `${id}:${pi}`, polygon: pts, height: h });
      }
    });
  }
  return out;
}

const towerInput = z
  .object({ buildingId: z.string().min(1), sectionIndex: z.number().int().min(0), extend: z.number().min(0).max(40).optional() })
  .strict();
const sectionToTowerTool: ToolSpec<typeof towerInput> = {
  name: 'section_to_tower',
  kind: 'write',
  description:
    'Turn one section of a detailed building into a free-standing point house (Punkthaus) with rectangular/square footprint and an inner core (pinwheel plan, four units per floor). The section is split off; the remaining sections stay as their own building(s) with their plans and floors. By default the tower is deepened towards the courtyard to about 20 m (never into other sections); extend = metres to deepen instead (0 = keep the section depth). Floors are kept – change them afterwards with update_building. Returns the new buildings with positions.',
  input_schema: {
    type: 'object',
    properties: {
      buildingId: { type: 'string', description: 'Building id from get_scenario.' },
      sectionIndex: { type: 'integer', description: 'Section index (0-based, as in get_scenario sections[].index).' },
      extend: { type: 'number', description: 'Optional: metres to deepen the tower towards the inside, 0–40.' },
    },
    required: ['buildingId', 'sectionIndex'],
    additionalProperties: false,
  },
  schema: towerInput,
  describe: (i, t) =>
    de(t)
      ? `Abschnitt ${i.sectionIndex + 1} als Punkthaus mit innenliegendem Kern herauslösen – der Rest des Gebäudes bleibt bestehen`
      : `Turn section ${i.sectionIndex + 1} into a point house with inner core – the rest of the building stays`,
  async run(i, t) {
    const ev = currentEvaluation(t);
    const objects = objectsOf(ev);
    const idx = objects.findIndex((o) => o.id === i.buildingId && o.type === 'building');
    if (idx < 0) throw new ToolError(`Building ${i.buildingId} not found.`);
    const b = objects[idx];
    if (b.detailing?.type !== 'detailed') throw new ToolError('Only buildings with unit plans (detailed) have sections.');
    if (i.sectionIndex >= (b.detailing.blocks ?? []).length) throw new ToolError(`The building has only ${(b.detailing.blocks ?? []).length} sections.`);
    const toTower = await engineFn<(b: Obj, k: number, o: Obj) => { buildings: { building: Obj }[]; messages: string[] }>('sectionToTower');
    const r = toTower(b, i.sectionIndex, { extend: i.extend, newId: () => uuid() });
    const created = r.buildings.map((a) => a.building);
    const next = [...objects.slice(0, idx), ...created, ...objects.slice(idx + 1)];
    await saveObjects(t, ev, next);
    const ref = siteCentre(next);
    return { ok: true, tower: summarize(created[0], ref), rest: created.slice(1).map((o) => summarize(o, ref)), messages: r.messages };
  },
};

const deleteInput = z.object({ ids: z.array(z.string().min(1)).min(1).max(200) }).strict();
const deleteObjects: ToolSpec<typeof deleteInput> = {
  name: 'delete_objects',
  kind: 'write',
  description: 'Delete objects (buildings, parking, trees, roads, zones) from the open scenario by id. Locked objects are kept.',
  input_schema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, description: 'Object ids from get_scenario.' } }, required: ['ids'], additionalProperties: false },
  schema: deleteInput,
  describe: (i, t) => (de(t) ? `${i.ids.length} Objekt(e) löschen` : `Delete ${i.ids.length} object(s)`),
  async run(i, t) {
    const ev = currentEvaluation(t);
    const objects = objectsOf(ev);
    const ids = new Set(i.ids);
    const removed = objects.filter((o) => ids.has(o.id) && !o.properties?.isLocked);
    if (!removed.length) throw new ToolError('None of these objects exist or all are locked.');
    await saveObjects(t, ev, objects.filter((o) => !removed.includes(o)));
    return { ok: true, deleted: removed.map((o) => o.id), keptLocked: i.ids.filter((id) => objects.some((o) => o.id === id && o.properties?.isLocked)) };
  },
};

function parkingInputs(p: z.infer<typeof generateInput>['parking']): Obj {
  const ratio = p.spotsPerUnit ?? (p.type === 'none' ? 0 : 1);
  const base = { targetParkingRatio: p.type === 'none' ? 0 : ratio, maxUndergroundLevels: p.maxBasementLevels ?? 2 };
  switch (p.type) {
    case 'undergroundGarage':
      return { ...base, plannedParking: true, parkingSolution: ['undergroundParking'] };
    case 'surface':
      return { ...base, plannedParking: true, parkingSolution: ['groundParking'] };
    case 'surfaceAndGarage':
      return { ...base, plannedParking: true, parkingSolution: ['groundParking', 'undergroundParking'] };
    case 'courtyardDeck':
      return { ...base, plannedParking: false, parkingSolution: ['underCourtyardParking', 'undergroundParking'] };
    default:
      return { ...base, plannedParking: false, parkingSolution: [] };
  }
}

/* ---------------- geometry helpers for generate_zone ---------------- */

const rot = (p: { x: number; y: number }, a: number) => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) });
function toWorld(o: Obj, p: { x: number; y: number }) {
  const tr = o.transformation ?? {};
  // transformation.rotation ist in Grad (gegen den Uhrzeigersinn, wie rotationToRad im Browser)
  const q = rot(p, ((tr.rotation ?? 0) * Math.PI) / 180);
  return { x: q.x + (tr.position?.x ?? 0), y: q.y + (tr.position?.y ?? 0) };
}
/**
 * Streets along a zone (Dok. 88): per edge with a street in front – edge index, outward compass side, length, half street
 * width and the street name from the map data (stored by the web app; null when unknown).
 */
export function streetsOf(o: Obj): { edge: number; faces: string; length: number; halfWidth: number; name: string | null }[] {
  const poly = worldPolygon(o);
  const n = poly.length;
  if (n < 3) return [];
  const halves = (o.properties?.streetHalfWidths ?? []) as number[];
  const names = (o.properties?.streetNames ?? []) as (string | null)[];
  let sa = 0;
  for (let i = 0; i < n; i++) sa += poly[i]!.x * poly[(i + 1) % n]!.y - poly[(i + 1) % n]!.x * poly[i]!.y;
  const ccw = sa > 0;
  const out: { edge: number; faces: string; length: number; halfWidth: number; name: string | null }[] = [];
  for (let i = 0; i < n; i++) {
    const h = halves[i] ?? 0;
    const name = names[i] ?? null;
    if (!(h > 0) && !name) continue;
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    // outward normal: right of the edge for a counter-clockwise ring
    const nx = ccw ? dy : -dy;
    const ny = ccw ? -dx : dx;
    const faces = COMPASS[Math.round(((Math.atan2(ny, nx) * 180) / Math.PI + 360) / 45) % 8]!;
    out.push({ edge: i, faces, length: r1(Math.hypot(dx, dy)), halfWidth: r1(h), name });
  }
  // kurze Kanten derselben Seite erben den Namen ihres Abschnitts (Kataster-Polygone haben viele kleine Kanten)
  for (const run of streetRuns(out, n)) {
    const name = run.name;
    if (name) for (const e of run.edges) if (!e.name) e.name = name;
  }
  return out;
}

type StreetEdge = ReturnType<typeof streetsOf>[number];
/**
 * Consecutive street edges facing the same side, joined into sections (cyclic): name = the name with the most edge
 * length in the section. For the model's overview – one line per section instead of one per polygon edge.
 */
export function streetRuns(edges: StreetEdge[], n: number): { edges: StreetEdge[]; faces: string; length: number; name: string | null }[] {
  if (!edges.length) return [];
  const runs: StreetEdge[][] = [];
  for (const e of edges) {
    const last = runs.at(-1);
    const prev = last?.at(-1);
    if (last && prev && prev.edge === e.edge - 1 && prev.faces === e.faces) last.push(e);
    else runs.push([e]);
  }
  if (runs.length > 1) {
    const first = runs[0]!;
    const last = runs.at(-1)!;
    if (first[0]!.edge === 0 && last.at(-1)!.edge === n - 1 && first[0]!.faces === last.at(-1)!.faces) runs[0] = [...runs.pop()!, ...first];
  }
  return runs.map((r) => {
    const byName = new Map<string, number>();
    for (const e of r) if (e.name) byName.set(e.name, (byName.get(e.name) ?? 0) + e.length);
    let name: string | null = null;
    let best = 0;
    for (const [k, v] of byName) if (v > best) [name, best] = [k, v];
    return { edges: r, faces: r[0]!.faces, length: r1(r.reduce((a, e) => a + e.length, 0)), name };
  });
}

/** Straßennamen vergleichen: Groß-/Kleinschreibung, „Str.“/„Straße“/„Strasse“, Leerzeichen und Bindestriche egal, Anfang genügt */
export function sameStreet(a: string, b: string): boolean {
  const k = (x: string) => x.toLowerCase().normalize('NFKC').replace(/ß/g, 'ss').replace(/strasse|str\.?/g, 'str').replace(/[\s\-.,]/g, '');
  const x = k(a);
  const y = k(b);
  return !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 5 && (x.startsWith(y) || y.startsWith(x))));
}

/**
 * Ecken einer Zone, an denen zwei benannte Straßen zusammentreffen (Nutzer 28.11.2026: „Hochpunkt Ecke Leipziger Str. /
 * Eisenbahnstraße“): je Namenspaar der Schnitt der Geraden zweier Straßenkanten (nicht gleichgerichtet), der den Kanten am nächsten
 * liegt, und der Eckpunkt der Zone, der diesem Schnitt am nächsten ist (Weltkoordinaten).
 */
export function streetCorners(o: Obj): { streets: [string, string]; at: { x: number; y: number }; vertex: number }[] {
  const poly = worldPolygon(o);
  const n = poly.length;
  const edges = streetsOf(o).filter((e) => e.name);
  const names = [...new Set(edges.map((e) => e.name!))];
  const out: { streets: [string, string]; at: { x: number; y: number }; vertex: number }[] = [];
  const segDist = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
  };
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      let best: { x: number; y: number; d: number } | null = null;
      for (const ea of edges.filter((e) => e.name === names[i])) {
        for (const eb of edges.filter((e) => e.name === names[j])) {
          const a0 = poly[ea.edge]!, a1 = poly[(ea.edge + 1) % n]!, b0 = poly[eb.edge]!, b1 = poly[(eb.edge + 1) % n]!;
          const ux = a1.x - a0.x, uy = a1.y - a0.y, vx = b1.x - b0.x, vy = b1.y - b0.y;
          const det = ux * vy - uy * vx;
          if (Math.abs(det) < 0.3 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) continue; // unter ~17°: keine Ecke
          const s0 = ((b0.x - a0.x) * vy - (b0.y - a0.y) * vx) / det;
          const X = { x: a0.x + ux * s0, y: a0.y + uy * s0 };
          const d = segDist(X, a0, a1) + segDist(X, b0, b1);
          if (!best || d < best.d) best = { ...X, d };
        }
      }
      if (!best || best.d > 60) continue;
      let vertex = 0;
      poly.forEach((p, k) => { if (Math.hypot(p.x - best!.x, p.y - best!.y) < Math.hypot(poly[vertex]!.x - best!.x, poly[vertex]!.y - best!.y)) vertex = k; });
      out.push({ streets: [names[i]!, names[j]!], at: { x: poly[vertex]!.x, y: poly[vertex]!.y }, vertex });
    }
  }
  return out;
}

export function worldPolygon(o: Obj) {
  return ((o.footprint?.polygon ?? []) as { x: number; y: number }[]).map((p) => toWorld(o, p));
}
export function objectCentre(o: Obj) {
  const fp = o.footprint;
  const pts: { x: number; y: number }[] = fp?.type === 'polygon' ? fp.polygon : fp?.type === 'polyline' ? fp.points : [];
  if (!pts?.length) return { x: o.transformation?.position?.x ?? 0, y: o.transformation?.position?.y ?? 0 };
  const c = pts.reduce((s, p) => ({ x: s.x + p.x / pts.length, y: s.y + p.y / pts.length }), { x: 0, y: 0 });
  return toWorld(o, c);
}
function pointIn(p: { x: number; y: number }, poly: { x: number; y: number }[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/* ---------------- facade design (Dok. 76 §16) ---------------- */

const facadeInput = designPatchSchema.extend({ buildingId: z.string().min(1).optional(), allBuildings: z.boolean().optional(), reset: z.boolean().optional() }).strict();
const wallEnum = { type: 'string', enum: [...WALL_MAT_IDS] } as const;
const trimJson = (what: string) => ({
  anyOf: [
    { type: 'null' },
    { type: 'object', properties: { mat: wallEnum, sizeCm: { type: 'number', description: `${what} in cm.` }, outCm: { type: 'number', description: 'Projection in front of the wall in cm, 1–60.' } }, additionalProperties: false },
  ],
});
const setFacadeDesign: ToolSpec<typeof facadeInput> = {
  name: 'set_facade_design',
  kind: 'write',
  description:
    'Change the facade design of a building (shown in 3D with "Facade from the floor plan", in the facade elevations of the report and in AI renders): base style, wall and roof material, railing, reveal depth, parapet height; a different wall material for the ground floor, the top floor, the street side, the courtyard side or a compass side; wall articulation (plinth, storey bands, pilaster strips, cornice); sun protection only on chosen sides; sound-control glazing on loud facades. Only the named fields change; null removes a scope, an articulation element or a rule. Changing `style` drops symbols the user edited by hand and falls back to the wall and roof of the new style unless given. Use `allBuildings` to apply the same change to every building, `reset` to return to the plain default first. Street/courtyard sides only take effect when the site has a street edge; the noise rule only where noise data exists.',
  input_schema: {
    type: 'object',
    properties: {
      buildingId: { type: 'string', description: 'Building id from get_scenario. Omit only together with allBuildings.' },
      allBuildings: { type: 'boolean', description: 'Apply to every building of the scenario.' },
      reset: { type: 'boolean', description: 'Discard the current design first.' },
      style: { type: 'string', enum: [...FACADE_STYLE_IDS], description: 'render = render with punched windows; surround = render with window surrounds; brick = brick with deep reveals; timber = timber with sliding shutters; awning = render with awnings; concrete = concrete with flush glazing; brick_tall = red brick with tall floor-to-ceiling windows and a transom at guard height; timber_floor = timber with floor-to-ceiling windows and railings; brick_low = calm dark brick with 50 cm sills; render_low = render with 50 cm sills and transoms; brick_light = sand brick with white frames; brick_dark = dark clinker with bronze frames; timber_grey = greyed timber; render_sage = sage render; stone = natural stone; metal = metal panels. The ids classic, brick_arched, base_brick and top_metal set only the base look here – add their plinth, bands, arched windows or differing storeys with trims, arched and scopes.' },
      wall: { ...wallEnum, description: 'Wall material of the whole building.' },
      roof: { type: 'string', enum: [...ROOF_MAT_IDS] },
      railing: { type: 'string', enum: [...RAILING_IDS] },
      revealCm: { type: 'number', description: 'Reveal depth in cm, 4–50.' },
      parapetCm: { type: 'number', description: 'Parapet height above the roof in cm, 0–120.' },
      scopes: {
        type: 'object',
        description: 'Wall material per scope: base = ground floor, top = top floor, street / court = side towards a street edge or not, N/E/S/W = compass side. Precedence: floor zone, then street/court, then compass side, then building. null removes the scope material.',
        properties: Object.fromEntries(SCOPE_IDS.map((k) => [k, { anyOf: [{ type: 'null' }, wallEnum] }])),
        additionalProperties: false,
      },
      trims: {
        type: 'object',
        description: 'Wall articulation; an empty object switches an element on with its defaults, null switches it off.',
        properties: { plinth: trimJson('Height'), band: trimJson('Height'), pilaster: trimJson('Width'), cornice: trimJson('Height') },
        additionalProperties: false,
      },
      shade: {
        anyOf: [
          { type: 'null' },
          { type: 'object', properties: { sides: { type: 'array', items: { type: 'string', enum: [...SIDE_IDS] } }, add: { type: 'string', enum: [...SHADE_KINDS], description: 'Add this sun protection on those sides where the symbol has none.' } }, required: ['sides'], additionalProperties: false },
        ],
        description: 'Sun protection only on these compass sides. Without a rule it sits on E, S and W by itself; give all four sides for everywhere; null = back to automatic.',
      },
      noise: { anyOf: [{ type: 'null' }, { type: 'string', enum: ['loud', 'very_loud', 'off'] }], description: 'Sound-control glazing (baffle pane) on facades from this noise class. Without a value it applies to very loud facades by itself; off = none; null = back to automatic.' },
      frame: { anyOf: [{ type: 'null' }, { type: 'string', enum: [...FRAME_MAT_IDS] }], description: 'Frame colour of all windows and doors: frame = anthracite, frame_white, frame_wood = timber, frame_bronze; null = as in the style.' },
      arched: { type: 'boolean', description: 'Windows and French windows with an arched top.' },
      format: { anyOf: [{ type: 'null' }, { type: 'string', enum: [...WINDOW_FORMAT_IDS] }], description: 'Window format of living rooms and bedrooms (kitchens, baths and gallery windows keep theirs; the head height stays): plan = as in the floor plan (90 cm sill); low = 50 cm sill with a transom at the guard height of the state and fixed glazing below; floor = floor-to-ceiling with a railing where the fall height requires it; floorTransom = floor-to-ceiling with a transom at guard height and fixed glazing below. null = as in the style.' },
      pitchedRoof: { anyOf: [{ type: 'null' }, { type: 'string', enum: [...PITCHED_ROOF_MAT_IDS] }], description: 'Covering of pitched roofs (gable, hip, mansard …): roof_tile_red, roof_tile_dark, roof_slate, roof_seam = standing-seam zinc. Without a value it follows the wall (red brick → red tiles, render → dark tiles, classic styles and stone → slate, timber/metal/concrete → standing seam); null = back to that. Flat roofs use roof.' },
      stagger: { anyOf: [{ type: 'null' }, { type: 'boolean' }], description: 'Windows shift sideways by about 0.3 m from floor to floor (where interior walls allow). null = as the order.' },
      cornerWindows: { anyOf: [{ type: 'null' }, { type: 'boolean' }], description: 'Windows of living rooms near a free building corner grow to the corner. null = as the order.' },
      patchwork: { anyOf: [{ type: 'null' }, { type: 'boolean' }], description: 'Wall fields in two further tones of the wall material. null = as the order.' },
      deepReveals: { anyOf: [{ type: 'null' }, { type: 'boolean' }], description: 'Projecting window frames (18 cm deep reveals) on the south and west sides. null = as the order.' },
      baseLarge: { anyOf: [{ type: 'null' }, { type: 'boolean' }], description: 'Ground floor generously glazed (sill 0.3 m, head below the ceiling). null = as the order.' },
      orderCourt: { anyOf: [{ type: 'null' }, { type: 'string', enum: [...FACADE_ORDER_IDS] }], description: 'Own facade order for the courtyard side (needs a street edge on the site); the order applies to the street side. null = same everywhere.' },
      ribbon: { anyOf: [{ type: 'null' }, { type: 'boolean' }], description: 'Ribbon windows: neighbouring windows of the same height on a facade line join into bands of up to 9 m with evenly spaced mullions. null = as the facade order (bands has ribbons).' },
      order: { anyOf: [{ type: 'null' }, { type: 'string', enum: [...FACADE_ORDER_IDS] }], description: 'Facade order (the composing part of a preset; the style then only gives the material): calm = one window size on 2.50 m bays, low sills, plinth, loggias on the top floor; tallLow = floor-to-ceiling and low-sill windows in a checkerboard; loggias = loggia on every other axis over all typical floors, floor-to-ceiling windows, 3.75 m bays; framework = storey bands and pilasters as a frame, tall windows with transom; modules = room-high glazing, loggias in a checkerboard, 3.75 m bays; bands = continuous bands at every floor and a cornice; classic = plinth, band, cornice, two-leaf windows, French windows on the first floor; balconies = floor-to-ceiling windows, balconies shifting one axis per floor; pilasters = brick pilasters through all floors with tall recessed windows (Hamburg); layered = continuous balcony layer in front of every typical floor; openCorners = loggias at the building corners; baseCrown = set-apart ground floor and top floor, calm floors between; bays = glazed bay windows and loggias alternating along the facade; offset = tall windows shifting sideways from floor to floor; winterGarden = glazed winter garden layer in front of every typical floor; patchwork = wall fields in two or three tones of the material; cornerWindows = windows wrapping round the free corners; shutters = floor-to-ceiling windows behind timber sliding shutters (E, S, W); fineBands = narrow projecting bands at every floor, one window size. Choosing an order drops own format, division, rules and trims. Its grid is only recommended: set grid as well if the user wants the floor plans to follow (needs a recalculation). null = no order.' },
      grid: { type: 'string', enum: [...FACADE_GRID_IDS], description: 'Facade grid for the floor plan generator: narrow = windows on the centres of 2.50 m bays, widths 1.135 / 1.76 m; wide = 3.75 m bays, widths 1.51 / 2.51 m; plan = as before (window near the room centre, width by need). A room needing more light gets a second window in the next bay. Takes effect when the floor plans are calculated again (tell the user); kept when the style changes.' },
      division: { anyOf: [{ type: 'null' }, { type: 'string', enum: [...DIVISION_IDS] }], description: 'Window division: phi = golden section (one mullion at 0.382 of the width, two outer narrow sashes on wide windows); even = equal fields; classic = two sashes and a fanlight on tall windows; none = undivided. null = as in the style.' },
      pv: { type: 'boolean', description: 'Photovoltaic panels in rows on the flat roofs (counted in kWp on the facade sheet).' },
      terrace: { type: 'boolean', description: 'Roof terrace with timber decking on the sunny part of the flat roofs.' },
      corner: { type: 'boolean', description: 'Corner emphasis: the free building corners over all storeys in a contrasting material.' },
      entrance: { type: 'boolean', description: 'Emphasised entrances: portal frame and a wide canopy at each house entrance.' },
    },
    additionalProperties: false,
  },
  schema: facadeInput,
  describe: (i, t) => {
    const parts: string[] = [];
    if (i.reset) parts.push(de(t) ? 'zurücksetzen' : 'reset');
    if (i.style) parts.push(de(t) ? `Stil ${i.style}` : `style ${i.style}`);
    if (i.wall) parts.push(de(t) ? `Wand ${i.wall}` : `wall ${i.wall}`);
    if (i.roof) parts.push(de(t) ? `Dach ${i.roof}` : `roof ${i.roof}`);
    const sc = Object.entries(i.scopes ?? {}).filter(([, v]) => v !== undefined);
    if (sc.length) parts.push(sc.map(([k, v]) => `${k}: ${v ?? (de(t) ? 'wie Gebäude' : 'as building')}`).join(', '));
    const tr = Object.entries(i.trims ?? {}).filter(([, v]) => v !== undefined);
    if (tr.length) parts.push(tr.map(([k, v]) => `${k} ${v === null ? (de(t) ? 'aus' : 'off') : (de(t) ? 'an' : 'on')}`).join(', '));
    if (i.shade !== undefined) parts.push(i.shade ? (de(t) ? `Sonnenschutz nur ${i.shade.sides.join('/')}` : `sun protection only ${i.shade.sides.join('/')}`) : de(t) ? 'Sonnenschutz selbsttätig' : 'sun protection automatic');
    if (i.frame !== undefined) parts.push(i.frame ? (de(t) ? `Rahmen ${i.frame}` : `frames ${i.frame}`) : de(t) ? 'Rahmen wie Stil' : 'frames as in the style');
    if (i.format !== undefined) parts.push(de(t) ? `Fensterformat ${i.format ?? 'wie Stil'}` : `window format ${i.format ?? 'as in the style'}`);
    if (i.ribbon !== undefined) parts.push(de(t) ? `Fensterbänder ${i.ribbon === null ? 'wie Ordnung' : i.ribbon ? 'an' : 'aus'}` : `ribbon windows ${i.ribbon === null ? 'as the order' : i.ribbon ? 'on' : 'off'}`);
    if (i.order !== undefined) parts.push(de(t) ? `Fassadenordnung ${i.order ?? 'keine'}` : `facade order ${i.order ?? 'none'}`);
    if (i.grid !== undefined) parts.push(de(t) ? `Fassadenraster ${i.grid}` : `facade grid ${i.grid}`);
    if (i.division !== undefined) parts.push(de(t) ? `Teilung ${i.division ?? 'wie Stil'}` : `division ${i.division ?? 'as in the style'}`);
    if (i.arched !== undefined) parts.push(i.arched ? (de(t) ? 'Bogenfenster' : 'arched windows') : de(t) ? 'gerade Fenster' : 'straight windows');
    const onOff: [keyof typeof i, string, string][] = [['pv', 'Photovoltaik', 'photovoltaics'], ['terrace', 'Dachterrasse', 'roof terrace'], ['corner', 'Eckbetonung', 'corner emphasis'], ['entrance', 'betonte Eingänge', 'emphasised entrances']];
    for (const [k, dl, en] of onOff) if (i[k] !== undefined) parts.push(`${de(t) ? dl : en} ${i[k] ? (de(t) ? 'an' : 'on') : de(t) ? 'aus' : 'off'}`);
    if (i.noise !== undefined) parts.push(i.noise === 'off' ? (de(t) ? 'keine Schallschutzfenster' : 'no sound-control glazing') : i.noise ? (de(t) ? `Schallschutzfenster ab ${i.noise}` : `sound-control glazing from ${i.noise}`) : de(t) ? 'Schallschutzfenster selbsttätig' : 'sound-control glazing automatic');
    const what = parts.join('; ') || (de(t) ? 'ohne Änderung' : 'no change');
    return de(t) ? `Fassade ${i.allBuildings ? 'aller Gebäude' : 'des Gebäudes'} gestalten: ${what}` : `Design the facade of ${i.allBuildings ? 'all buildings' : 'the building'}: ${what}`;
  },
  run: async (i, t) => {
    const ev = currentEvaluation(t);
    const objects = objectsOf(ev);
    if (!i.allBuildings && !i.buildingId) throw new ToolError('Give a buildingId or set allBuildings.');
    const { buildingId, allBuildings, reset, ...patch } = i;
    const hit = objects.filter((o) => o.type === 'building' && (allBuildings || o.id === buildingId));
    if (!hit.length) throw new ToolError(allBuildings ? 'The scenario has no building.' : 'Unknown building id – call get_scenario for the ids.');
    const changed: string[] = [];
    for (const o of hit) {
      if (o.properties?.isLocked) {
        if (!allBuildings) throw new ToolError('This building is locked.');
        continue;
      }
      o.properties = { ...(o.properties ?? {}), facadeDesign: applyDesignPatch(reset ? undefined : o.properties?.facadeDesign, patch) };
      changed.push(o.id);
    }
    if (!changed.length) throw new ToolError('All buildings are locked.');
    await saveObjects(t, ev, objects);
    const first = objects.find((o) => o.id === changed[0]);
    return { ok: true, buildings: changed, facadeDesign: first?.properties?.facadeDesign, hint: 'Visible in 3D with the display option "Facade from the floor plan"; windows need calculated floor plans.' };
  },
};

/* ---------------- registry ---------------- */

export const TOOLS: ToolSpec[] = [getScenario, getStatistics, checkSetbacks, listScenarios, getSiteAnalysis, getSiteMap, renameScenario, updateBuilding, generateZone, sectionToTowerTool, createCustomBuilding, setFacadeDesign, deleteObjects, removeExistingBuildings] as unknown as ToolSpec[];
export const toolByName = (name: string) => TOOLS.find((x) => x.name === name);

/** Tool definitions for the API (stable order → stable cache prefix). */
export const toolDefinitions = (): BetaTool[] =>
  TOOLS.map((x) => ({ name: x.name, description: x.description, input_schema: x.input_schema, eager_input_streaming: true }));

export const canWrite = (access: ProjectAccess) => hasPerm(access, PERMISSIONS.CREATE_EVALUATION);
