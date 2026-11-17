/**
 * Projektdatei (RFC 026 §4): ein JSON mit Version, allen Stufen und dem Varianten-Baum. Laden prüft das Schema
 * (zod, grob, tolerant gegen Zusatzfelder) und migriert ältere Fassungen. Rein – Datei- und Speicherzugriff in ui/.
 */
import { z } from 'zod';
import { FALLBACK_STATE, LAND_IDS, PROJECT_FILE_SCHEMA, STAGE_IDS, type ProjectFile, type StageId } from '@/model';

const xy = z.object({ x: z.number(), y: z.number() });
const source = z.looseObject({ origin: z.enum(['daten', 'annahme', 'nutzer', 'abgeleitet']), label_de: z.string() });
const sourced = <T extends z.ZodType>(t: T) => z.looseObject({ value: t, source });

const siteSchema = z.looseObject({
  id: z.string(),
  name: z.string(),
  crs: z.enum(['EPSG:25832', 'EPSG:25833', 'EPSG:4326']),
  origin: xy,
  lonLat: z.object({ lon: z.number(), lat: z.number() }),
  convergenceDeg: z.number(),
  state: z.enum([FALLBACK_STATE, ...LAND_IDS]),
  parcels: z.array(z.looseObject({ id: z.string(), number: z.string(), ring: z.array(xy), areaM2: z.number(), source })),
  boundary: z.array(xy),
  buildings: z.array(z.looseObject({ id: z.string(), footprint: z.array(xy), groundZ: z.number(), heightM: z.number(), onSite: z.boolean(), source })),
  sources: z.array(z.looseObject({ id: z.string(), licence: z.string(), attribution_de: z.string() })),
});

const lawSchema = z.looseObject({
  basis: sourced(z.enum(['bplan', 'innenbereich', 'aussenbereich'])),
  landUse: sourced(z.string()),
  grz: sourced(z.number()),
  gfz: sourced(z.number().nullable()),
  storeysMax: sourced(z.number()),
  setbackFactor: sourced(z.number()),
  setbackMinM: sourced(z.number()),
});

const massingSchema = z.looseObject({
  id: z.string(),
  label_de: z.string(),
  origin: z.enum(['auto', 'edit']),
  buildings: z.array(z.looseObject({ id: z.string(), volumes: z.array(z.looseObject({ id: z.string(), footprint: z.array(xy), storeys: z.number() })) })),
  metrics: z.looseObject({ bgfM2: z.number() }),
  findings: z.array(z.unknown()),
  setbacks: z.array(z.unknown()),
  score: z.number(),
});

export const projectFileSchema = z.looseObject({
  schema: z.literal(PROJECT_FILE_SCHEMA),
  name: z.string(),
  createdAt: z.string(),
  savedAt: z.string(),
  appVersion: z.string(),
  stage: z.enum(STAGE_IDS as unknown as [StageId, ...StageId[]]),
  site: siteSchema.nullable(),
  law: lawSchema.nullable(),
  massings: z.array(massingSchema),
  selectedMassingId: z.string().nullable(),
  compareIds: z.array(z.string()),
  storeyPrograms: z.array(z.looseObject({ id: z.string(), massingId: z.string(), input: z.looseObject({ outline: z.unknown() }) })),
});

export function emptyProject(name: string, nowIso: string, appVersion: string): ProjectFile {
  return {
    schema: PROJECT_FILE_SCHEMA, name, createdAt: nowIso, savedAt: nowIso, appVersion, stage: 'site',
    site: null, law: null, contextFigures: null, massings: [], selectedMassingId: null, compareIds: [], storeyPrograms: [], direct: null,
  };
}

/** Stabile Serialisierung (2 Leerzeichen, Schlüsselreihenfolge wie im Objekt). */
export function serializeProject(p: ProjectFile, nowIso: string): string {
  return JSON.stringify({ ...p, savedAt: nowIso }, null, 2);
}

export type ParseResult = { ok: true; project: ProjectFile; warnings_de: string[] } | { ok: false; error_de: string };

export function parseProject(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, error_de: `Keine gültige JSON-Datei (${(e as Error).message}).` };
  }
  const warnings: string[] = [];
  const migrated = migrate(raw, warnings);
  const r = projectFileSchema.safeParse(migrated);
  if (!r.success) {
    const first = r.error.issues[0];
    return { ok: false, error_de: `Projektdatei ungültig: ${first ? `${first.path.join('.')} – ${first.message}` : 'unbekannt'}` };
  }
  return { ok: true, project: r.data as unknown as ProjectFile, warnings_de: warnings };
}

/** Migration älterer Fassungen (heute nur Ergänzung fehlender Felder). */
function migrate(raw: unknown, warnings: string[]): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const o = { ...(raw as Record<string, unknown>) };
  if (o.schema !== PROJECT_FILE_SCHEMA) return o;
  if (!Array.isArray(o.compareIds)) {
    o.compareIds = [];
    warnings.push('Vergleichsauswahl fehlte – leer ergänzt.');
  }
  if (!Array.isArray(o.storeyPrograms)) o.storeyPrograms = [];
  if (o.selectedMassingId === undefined) o.selectedMassingId = null;
  return o;
}
