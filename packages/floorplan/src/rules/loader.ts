/**
 * Loader for rules.json and state-profiles.json (module-contracts §4.4). Validates with zod (schemas.ts) and
 * throws `RulesSchemaError(path)` on the first structural problem – a broken data file is a programming /
 * packaging error, not an expected infeasibility.
 */
import { RulesSchemaError, hash64Hex } from '@/core';
import type { AccessPriorsFile, PriorsFile, RulesJson, StateProfilesFile, WorkerInitData } from '@/model';
import rulesData from '@/data/rules.json';
import stateProfilesData from '@/data/state-profiles.json';
import derivedPriorsJson from '@/data/derived/priors.json';
import attributionText from '@/data/derived/ATTRIBUTION.txt?raw';
import type { z } from 'zod';
import { accessPriorsFileSchema, priorsFileSchema, rulesJsonSchema, stateProfilesSchema } from './schemas';

function issuePath(path: readonly PropertyKey[]): string {
  if (!path.length) return '$';
  return path.map((p) => (typeof p === 'number' ? `[${p}]` : String(p))).join('.').replace(/\.\[/g, '[');
}

function fail(prefix: string, err: z.ZodError): never {
  const first = err.issues[0];
  if (!first) throw new RulesSchemaError(prefix, 'ungültige Struktur');
  const path = `${prefix}:${issuePath(first.path)}`;
  throw new RulesSchemaError(path, first.message);
}

/** Validates and normalises rules.json (defaults for missing optional room-spec fields). Throws RulesSchemaError. */
export function loadRules(json: unknown): RulesJson {
  const res = rulesJsonSchema.safeParse(json);
  if (!res.success) fail('rules.json', res.error);
  return res.data as unknown as RulesJson;
}

/** Validates state-profiles.json: block common plus one block per profile (MBO required, Länder as data) with {value, ref, verified, level?} entries. Throws RulesSchemaError. */
export function loadStateProfiles(json: unknown): StateProfilesFile {
  const res = stateProfilesSchema.safeParse(json);
  if (!res.success) fail('state-profiles.json', res.error);
  const data = res.data as Record<string, Record<string, Record<string, unknown>>>;
  for (const block of Object.keys(data).sort()) {
    const entries = data[block];
    if (!entries || typeof entries !== 'object') continue;
    for (const key of Object.keys(entries).sort()) {
      const entry = entries[key];
      if (entry && typeof entry === 'object' && !('value' in entry)) {
        throw new RulesSchemaError(`state-profiles.json:${block}.${key}.value`, 'Pflichtfeld fehlt');
      }
    }
  }
  return res.data as unknown as StateProfilesFile;
}

/** Bundled data (src/data, copied from research/ by scripts/copy-data.mjs), validated. */
export function loadBundledData(): WorkerInitData {
  return {
    rules: loadRules(structuredClone(rulesData)),
    stateProfiles: loadStateProfiles(structuredClone(stateProfilesData)),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Data-derived priors (AP-3, RFC 010). Shipped by scripts/copy-data.mjs to src/data/derived/ (licence gate §2.4).
// The files are OPTIONAL: without them the app keeps its built-in targets (datensaetze-integration §2.4 Nr. 3), hence
// the eager glob instead of a static import (a missing file is an empty glob, not a build error).
// ---------------------------------------------------------------------------------------------------------------------

// priors.json is needed by every profile resolution (eager); access-priors.json (≈ 290 kB) is not used at generation
// time yet and is loaded lazily so that it does not weigh on the worker bundle
// PLOTRA: statische Importe statt `import.meta.glob`, damit der Kern ohne Vite (Node, esbuild-Bundle) läuft.
// Die Dateien werden von scripts/copy-data.mjs immer mitgeliefert; `?raw` löst Vite nativ und das esbuild-Bundle
// über ein eigenes Plugin (scripts/build.mjs) auf.
const DERIVED_PRIORS: Record<string, unknown> = { '../data/derived/priors.json': derivedPriorsJson };
const DERIVED_ACCESS: Record<string, () => Promise<unknown>> = {
  '../data/derived/access-priors.json': () => import('@/data/derived/access-priors.json').then((m) => m.default),
};
const DERIVED_TEXT: Record<string, string> = { '../data/derived/ATTRIBUTION.txt': attributionText };

/** Validates priors.json (bkgh-priors/1|2) incl. the licence gate. Throws RulesSchemaError. */
export function loadPriors(json: unknown): PriorsFile {
  const res = priorsFileSchema.safeParse(json);
  if (!res.success) fail('priors.json', res.error);
  return res.data as unknown as PriorsFile;
}

/** Validates access-priors.json (bkgh-access-priors/1|2) incl. the licence gate. Throws RulesSchemaError. */
export function loadAccessPriors(json: unknown): AccessPriorsFile {
  const res = accessPriorsFileSchema.safeParse(json);
  if (!res.success) fail('access-priors.json', res.error);
  return res.data as unknown as AccessPriorsFile;
}

/** A validated artefact with its content hash (FNV-1a over stable JSON, enters the profile hash). */
export interface LoadedPriors { file: PriorsFile; hash: string }

let bundledPriors: LoadedPriors | null | undefined;
let bundledAccess: Promise<{ file: AccessPriorsFile; hash: string } | null> | undefined;

/**
 * Bundled priors.json (src/data/derived), validated once and cached; null if not shipped. A shipped but invalid
 * file is a packaging error and throws RulesSchemaError (no silent fallback).
 */
export function loadBundledPriors(): LoadedPriors | null {
  if (bundledPriors === undefined) {
    const raw = DERIVED_PRIORS['../data/derived/priors.json'];
    if (raw === undefined) bundledPriors = null;
    else {
      const file = loadPriors(structuredClone(raw));
      bundledPriors = { file, hash: hash64Hex(file) };
    }
  }
  return bundledPriors;
}

/** Bundled access-priors.json (lazy chunk), validated once and cached; null if not shipped. */
export function loadBundledAccessPriors(): Promise<{ file: AccessPriorsFile; hash: string } | null> {
  if (bundledAccess === undefined) {
    const load = DERIVED_ACCESS['../data/derived/access-priors.json'];
    bundledAccess = load
      ? load().then((raw) => {
        const file = loadAccessPriors(structuredClone(raw));
        return { file, hash: hash64Hex(file) };
      })
      : Promise.resolve(null);
  }
  return bundledAccess;
}

/** research/derived/ATTRIBUTION.txt as shipped (CC BY 4.0 §3(a); dialog „Quellen“, export metadata), or null. */
export function bundledAttributionText(): string | null {
  return DERIVED_TEXT['../data/derived/ATTRIBUTION.txt'] ?? null;
}
