/**
 * Generator-Ziele je Variante (Dok. 61 §5.3, Stufe 3): Ziel-GFZ, Geschossbereich (→ GRZ-Spanne), Stellplatzschlüssel und
 * Wohnungsmix je generativer Zone – bisher nur im Browser (localStorage `buildableAreasInputs`), jetzt in
 * `evaluations.generator_targets` (JSON) und im Varianten-JSON als `generatorTargets`.
 *
 * Form: `{ zones: { [zoneId]: { inputs: GenerateOnParcelInputs (Teilmenge), preset?: 'mix:family' | 'density:high' | …, updatedAt } } }`.
 * Die App schreibt die vollständigen Eingaben einer Generierung (PUT /api/evaluation/:id/generator-targets); die API prüft nur
 * die Form und begrenzt die Größe.
 *
 * `scenarioTargetSummary` rechnet daraus die Ziele der Variante wie `siteTargets` der App (flächengewichtet über die sichtbaren
 * generativen Zonen): für „GRZ / GFZ gegen Ziel“ in der Projektübersicht (projectFigures.ts).
 */
import { fromJson } from '../db.js';

export interface ZoneTargets {
  inputs: Record<string, unknown>;
  preset?: string;
  updatedAt?: string;
}
export interface GeneratorTargets {
  zones: Record<string, ZoneTargets>;
  /** Hauptnutzung der Variante (Dok. 121 §5, Nutzungskatalog packages/engine/src/uses.ts); fehlt = Wohnen wie bisher */
  use?: string;
}

/** gültige Kennung einer Nutzung (Katalog oder eigene Nutzung des Projekts) */
const USE_RE = /^[a-z][a-z0-9_-]{0,39}$/i;

/** Ziele der Variante (flächengewichtet); null ohne generative Zone mit Fläche */
export interface ScenarioTargetSummary {
  /** Ziel-GFZ */
  far: number;
  /** GRZ-Spanne aus GFZ und Geschossbereich (GFZ / max. bzw. min. Geschosse) */
  scrMin: number;
  scrMax: number;
  /** Stellplätze je Wohnung */
  parkingRatio: number;
  /** Ziel-BGF (m²) und Zonenfläche (m²) */
  gfa: number;
  area: number;
  /** Ziel-Mix (Anteile in %, flächengewichtet) – nur Zonen mit gespeicherten Zielen */
  mix: Record<string, number> | null;
  /** Anteil der Zonenfläche mit gespeicherten Zielen (0–1); der Rest rechnet mit den Grundwerten */
  storedShare: number;
}

/** Grundwerte des Generators (gleich mit DEFAULT_GENERATION_INPUTS der App) für Zonen ohne gespeicherte Ziele */
export const GENERATOR_DEFAULTS = { targetFloorAreaRatio: 3, averageNumberOfFloorsMin: 5, averageNumberOfFloorsMax: 12, targetParkingRatio: 0.3 };

const MAX_ZONES = 200;
const MAX_JSON = 200_000;

export function parseGeneratorTargets(json: string | null | undefined): GeneratorTargets | null {
  const v = fromJson<unknown>(json ?? null, null);
  return sanitizeGeneratorTargets(v);
}

export function sanitizeGeneratorTargets(v: unknown): GeneratorTargets | null {
  if (!v || typeof v !== 'object') return null;
  const zones = (v as { zones?: unknown }).zones;
  const use = (v as { use?: unknown }).use;
  const okUse = typeof use === 'string' && USE_RE.test(use) ? use : undefined;
  if (!zones || typeof zones !== 'object' || Array.isArray(zones)) return okUse ? { zones: {}, use: okUse } : null;
  const out: GeneratorTargets = { zones: {}, ...(okUse ? { use: okUse } : {}) };
  for (const [id, z] of Object.entries(zones as Record<string, unknown>).slice(0, MAX_ZONES)) {
    const inputs = (z as { inputs?: unknown } | null)?.inputs;
    if (!id || !inputs || typeof inputs !== 'object' || Array.isArray(inputs)) continue;
    const zt: ZoneTargets = { inputs: inputs as Record<string, unknown> };
    const preset = (z as { preset?: unknown }).preset;
    if (typeof preset === 'string' && preset.length <= 40) zt.preset = preset;
    const at = (z as { updatedAt?: unknown }).updatedAt;
    if (typeof at === 'string' && at.length <= 40) zt.updatedAt = at;
    out.zones[id] = zt;
  }
  return out;
}

/** Ziele einer Zone setzen (null entfernt sie); prüft die Gesamtgröße */
export function upsertZoneTargets(current: GeneratorTargets | null, zoneId: string, next: ZoneTargets | null, now: string): GeneratorTargets {
  const zones = { ...(current?.zones ?? {}) };
  if (next) zones[zoneId] = { ...next, updatedAt: now };
  else delete zones[zoneId];
  const out: GeneratorTargets = { zones, ...(current?.use ? { use: current.use } : {}) };
  if (Object.keys(zones).length > MAX_ZONES) throw new Error('too many zones');
  if (JSON.stringify(out).length > MAX_JSON) throw new Error('generator targets too large');
  return out;
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Fläche eines Polygons [x,y][] bzw. {x,y}[] (Shoelace) */
function polygonArea(poly: unknown): number {
  if (!Array.isArray(poly) || poly.length < 3) return 0;
  const pt = (p: unknown): [number, number] => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [Number((p as { x?: number })?.x), Number((p as { y?: number })?.y)]);
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = pt(poly[i]);
    const [x2, y2] = pt(poly[(i + 1) % poly.length]);
    a += x1 * y2 - x2 * y1;
  }
  return Number.isFinite(a) ? Math.abs(a) / 2 : 0;
}

interface ZoneLike {
  id?: string;
  type?: string;
  footprint?: { type?: string; polygon?: unknown };
  properties?: { type?: string; isVisible?: boolean };
}

/** Ziele der Variante aus ihren Objekten und den gespeicherten Zielen (gleiche Rechnung wie siteTargets der App) */
export function scenarioTargetSummary(objects: unknown[], targets: GeneratorTargets | null): ScenarioTargetSummary | null {
  let area = 0, gfa = 0, lo = 0, hi = 0, park = 0, stored = 0, mixArea = 0;
  const mix: Record<string, number> = {};
  for (const o of objects as ZoneLike[]) {
    if (o?.type !== 'zone' || o.properties?.type !== 'generative-zone' || o.properties?.isVisible === false || !o.id) continue;
    const a = o.footprint?.type === 'polygon' ? polygonArea(o.footprint.polygon) : 0;
    if (!(a > 0)) continue;
    const saved = targets?.zones[o.id]?.inputs;
    const far = num(saved?.targetFloorAreaRatio, GENERATOR_DEFAULTS.targetFloorAreaRatio);
    const fMin = Math.max(1, num(saved?.averageNumberOfFloorsMin, GENERATOR_DEFAULTS.averageNumberOfFloorsMin));
    const fMax = Math.max(1, num(saved?.averageNumberOfFloorsMax, GENERATOR_DEFAULTS.averageNumberOfFloorsMax));
    area += a;
    gfa += far * a;
    lo += (far / fMax) * a;
    hi += (far / fMin) * a;
    park += num(saved?.targetParkingRatio, GENERATOR_DEFAULTS.targetParkingRatio) * a;
    if (saved) stored += a;
    const dist = (saved?.targetUnitDistribution as { targetDistribution?: { name?: unknown; percentage?: unknown }[] } | undefined)?.targetDistribution;
    if (Array.isArray(dist) && dist.length) {
      mixArea += a;
      for (const e of dist) if (typeof e?.name === 'string') mix[e.name] = (mix[e.name] ?? 0) + num(e.percentage, 0) * a;
    }
  }
  if (!(area > 0)) return null;
  return {
    far: gfa / area,
    scrMin: Math.min(1, lo / area),
    scrMax: Math.min(1, hi / area),
    parkingRatio: park / area,
    gfa,
    area,
    mix: mixArea > 0 ? Object.fromEntries(Object.entries(mix).map(([k, v]) => [k, Math.round((10 * v) / mixArea) / 10])) : null,
    storedShare: stored / area,
  };
}
