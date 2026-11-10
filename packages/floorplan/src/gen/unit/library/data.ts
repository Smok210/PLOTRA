/**
 * Data-mined patterns (RFC 012, AP-8, datensaetze-integration §1.2.2): loads the shipped candidates and the office
 * decisions, validates them (zod + guardrails P1/P3) and turns them into UnitPatterns with `mining` provenance.
 *
 *  - src/data/derived/pattern-candidates.json – mining output (AP-7), shipped by scripts/copy-data.mjs (licence gate)
 *  - src/data/patterns-accepted.json           – office decisions (research/patterns-accepted.json, §1.2.2 Stufe 3)
 *
 * Both files are OPTIONAL (eager glob, a missing file is an empty glob): without them the library is the authored
 * hand library. A shipped but invalid file is a packaging error and throws (no silent fallback), like rules/loader.
 * P2: the patterns are pure grammars; nothing here matches against or retrieves stored plans at run time.
 */
import type { PatternMiningInfo, PatternReviewEntry, PatternsAcceptedFile, UnitPattern } from '@/model';
import { hash64Hex, InvariantError } from '@/core';
import {
  candidateReviewHash,
  guardrailViolations,
  patternCandidatesFileSchema,
  patternsAcceptedFileSchema,
  type PatternCandidate,
  type PatternCandidatesFile,
} from './dataSchemas';
import patternCandidatesJson from '@/data/derived/pattern-candidates.json';
import patternsAcceptedJson from '@/data/patterns-accepted.json';

// PLOTRA: statische Importe statt `import.meta.glob` (Kern ohne Vite lauffähig, siehe rules/loader.ts)
const RAW_CANDIDATES: Record<string, unknown> = { '../../../data/derived/pattern-candidates.json': patternCandidatesJson };
const RAW_ACCEPTED: Record<string, unknown> = { '../../../data/patterns-accepted.json': patternsAcceptedJson };

export class PatternDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PatternDataError';
  }
}

function zodMessage(file: string, issues: readonly { path: PropertyKey[]; message: string }[]): string {
  return `${file}: ${issues.slice(0, 5).map((i) => `${i.path.map(String).join('.') || '(Wurzel)'}: ${i.message}`).join('; ')}`;
}

/** Validates pattern-candidates.json incl. the guardrails. Throws PatternDataError. */
export function parseCandidatesFile(json: unknown): PatternCandidatesFile {
  // guardrails first on the raw data: a P1/P3 violation is reported as such, not as an unknown field
  const raw = json !== null && typeof json === 'object' ? (json as { candidates?: unknown }).candidates : undefined;
  if (Array.isArray(raw)) {
    for (const c of raw) {
      const g = guardrailViolations(c);
      const id = c !== null && typeof c === 'object' ? String((c as { id?: unknown }).id) : '?';
      if (g.length) throw new PatternDataError(`pattern-candidates.json: Kandidat ${id} verletzt die Leitplanken – ${g.slice(0, 3).join('; ')}`);
    }
  }
  const res = patternCandidatesFileSchema.safeParse(json);
  if (!res.success) throw new PatternDataError(zodMessage('pattern-candidates.json', res.error.issues));
  const ids = new Set<string>();
  for (const c of res.data.candidates) {
    const g = guardrailViolations(c);
    if (g.length) throw new PatternDataError(`pattern-candidates.json: Kandidat ${c.id} verletzt die Leitplanken – ${g.slice(0, 3).join('; ')}`);
    if (c.id !== c.pattern.id) throw new PatternDataError(`pattern-candidates.json: Kandidat ${c.id} ≠ Muster-Id ${c.pattern.id}`);
    if (c.binding.template !== c.pattern.contract.template) throw new PatternDataError(`pattern-candidates.json: Kandidat ${c.id}: Vorlage der Bindung ≠ Vertrag`);
    if (ids.has(c.id)) throw new PatternDataError(`pattern-candidates.json: Kandidat ${c.id} doppelt`);
    ids.add(c.id);
  }
  return res.data;
}

/** Validates patterns-accepted.json (one decision per id, sorted output). Throws PatternDataError. */
export function parseAcceptedFile(json: unknown): PatternsAcceptedFile {
  const res = patternsAcceptedFileSchema.safeParse(json);
  if (!res.success) throw new PatternDataError(zodMessage('patterns-accepted.json', res.error.issues));
  const seen = new Set<string>();
  for (const d of res.data.decisions) {
    if (seen.has(d.id)) throw new PatternDataError(`patterns-accepted.json: Entscheidung zu ${d.id} doppelt`);
    seen.add(d.id);
  }
  const decisions = [...res.data.decisions].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) as PatternReviewEntry[];
  return { ...(res.data as unknown as PatternsAcceptedFile), decisions };
}

/** Data patterns of one (candidates, decisions) pair. */
export interface DataPatternSet {
  /** content hash of the two files ('none' if absent) – part of LIBRARY_VERSION */
  candidatesHash: string;
  acceptedHash: string;
  /** validated candidates (statistics for the review sheet / test bench) in id order */
  candidates: PatternCandidate[];
  decisions: PatternReviewEntry[];
  /** approved by the office ('freigegeben') – enter the default LIBRARY */
  accepted: UnitPattern[];
  /** neither approved nor rejected (or decided on another content hash) – only with the preview option */
  preview: UnitPattern[];
  /** attribution of the candidates file (CC BY 4.0 §3(a)) or null */
  attribution_de: string | null;
}

function toPattern(c: PatternCandidate, status: PatternMiningInfo['status']): UnitPattern {
  const p = structuredClone(c.pattern) as UnitPattern;
  p.mining = { status, cluster: c.clusterId, level: c.level, n: c.n, sites: c.sites, contractFrom: c.binding.contractFrom };
  return Object.freeze(p);
}

/**
 * Builds the data pattern set (pure; used with the bundled files and by tests with fixtures). A decision for an id
 * that is not a candidate, or a candidate id colliding with a hand pattern, is a packaging error.
 */
export function buildDataPatterns(candidatesJson: unknown, acceptedJson: unknown, handIds: ReadonlySet<string>): DataPatternSet {
  const cf = candidatesJson === undefined ? null : parseCandidatesFile(candidatesJson);
  const af = acceptedJson === undefined ? null : parseAcceptedFile(acceptedJson);
  const candidates = [...(cf?.candidates ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const decisions = af?.decisions ?? [];
  const byId = new Map(candidates.map((c) => [c.id, c]));
  for (const c of candidates) if (handIds.has(c.id)) throw new PatternDataError(`Datenmuster ${c.id} kollidiert mit einem Handmuster`);
  for (const d of decisions) if (!byId.has(d.id)) throw new PatternDataError(`patterns-accepted.json: ${d.id} ist kein Kandidat in pattern-candidates.json`);
  // RFC 012 §7 (Fixer 1): a decision applies only to the content the office reviewed; a re-mined grammar with the same
  // id (other sizes, requires or counts) is unreviewed again (preview only)
  const decisionOf = new Map(decisions.filter((d) => d.contentHash === candidateReviewHash(byId.get(d.id)!)).map((d) => [d.id, d.decision]));
  const accepted: UnitPattern[] = [];
  const preview: UnitPattern[] = [];
  for (const c of candidates) {
    const d = decisionOf.get(c.id);
    if (d === 'freigegeben') {
      // §1.2.2 Stufe 1: an approved pattern must have passed the app check of the mining run
      if (!c.appCheck.ok) throw new PatternDataError(`Freigegebenes Datenmuster ${c.id} hat die App-Prüfung (Vertragsbindung) nicht bestanden`);
      accepted.push(toPattern(c, 'freigegeben'));
    } else if (d !== 'abgelehnt' && c.appCheck.ok) preview.push(toPattern(c, 'kandidat'));
  }
  return {
    candidatesHash: cf ? hash64Hex(cf) : 'none',
    acceptedHash: af ? hash64Hex(af.decisions) : 'none',
    candidates,
    decisions,
    accepted,
    preview,
    attribution_de: cf?.attribution_de ?? null,
  };
}

/** The bundled data patterns (validated once at module load). */
export function bundledDataPatterns(handIds: ReadonlySet<string>): DataPatternSet {
  try {
    return buildDataPatterns(RAW_CANDIDATES['../../../data/derived/pattern-candidates.json'], RAW_ACCEPTED['../../../data/patterns-accepted.json'], handIds);
  } catch (e) {
    if (e instanceof PatternDataError) throw new InvariantError(`Ausgelieferte Musterdaten ungültig – ${e.message}`);
    throw e;
  }
}
