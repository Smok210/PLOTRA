import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import BUNDLED_CANDIDATES from '../../../data/derived/pattern-candidates.json';
import { buildDataPatterns, candidateReviewHash, DATA_PATTERNS, guardrailViolations, HAND_LIBRARY, LIBRARY, PatternDataError } from './index';
import { CANDIDATES_TOP_KEYS, patternCandidatesFileSchema } from './dataSchemas';

/**
 * Phase C Fixer 2: the SHIPPED candidates file (no mock). It may be empty – mining_version 4 merges storey repeats and
 * mirrored twins of one site with a tolerance, and the only former candidate MN-2Zi-ECK-Acb032e fell below P1 – but
 * whatever it holds must pass the guardrails, and only office-approved candidates enter the default library.
 */
const HAND_IDS = new Set(HAND_LIBRARY.map((p) => p.id));
const ACCEPTED = fileURLToPath(new URL('../../../data/patterns-accepted.json', import.meta.url));

describe('ausgelieferte pattern-candidates.json', () => {
  it('ist gültig (strikte Feldliste auch auf oberster Ebene), jeder Kandidat erfüllt P1/P3', () => {
    const raw = structuredClone(BUNDLED_CANDIDATES) as Record<string, unknown> & { candidates: unknown[] };
    expect(Object.keys(raw).filter((k) => !(CANDIDATES_TOP_KEYS as readonly string[]).includes(k))).toEqual([]);
    expect(() => buildDataPatterns(raw, undefined, HAND_IDS)).not.toThrow();
    for (const c of raw.candidates) expect(guardrailViolations(c)).toEqual([]);
    expect(DATA_PATTERNS.candidates.length).toBe(raw.candidates.length);
    // MN-2Zi-ECK-Acb032e reached n = 10 only through storey repeats counted as distinct units (Fixer 2): not shipped
    expect(raw.candidates.map((c) => (c as { id: string }).id)).not.toContain('MN-2Zi-ECK-Acb032e');
  });

  it('Standardbibliothek = Handmuster ∪ freigegeben (Freigaben nur mit passendem Inhalts-Hash)', () => {
    const acc = JSON.parse(readFileSync(ACCEPTED, 'utf8')) as { decisions: { id: string; decision: string; contentHash: string }[] };
    const byId = new Map(DATA_PATTERNS.candidates.map((c) => [c.id, c]));
    const approved = acc.decisions.filter((d) => d.decision === 'freigegeben' && byId.has(d.id) && d.contentHash === candidateReviewHash(byId.get(d.id)!));
    expect(LIBRARY.length).toBe(HAND_LIBRARY.length + approved.length);
  });

  it('Kopf-Injektion wird abgewiesen: unbekannter Schlüssel, Rechtecke oder nackte Ids in einem Kopfblock', () => {
    const base = structuredClone(BUNDLED_CANDIDATES) as Record<string, unknown>;
    const layouts = { ...base, layouts: [{ lab: ['WOHNEN'], r: [[0, 0, 18, 28]], site: 1608, plan: 7995 }] };
    expect(patternCandidatesFileSchema.safeParse(layouts).success).toBe(false);
    expect(() => buildDataPatterns(layouts, undefined, HAND_IDS)).toThrow(PatternDataError);
    expect(() => buildDataPatterns({ ...base, counts: { sample: [0, 0, 18, 28] } }, undefined, HAND_IDS)).toThrow(/Rechtecke oder Einzelplan-Ids/);
    expect(() => buildDataPatterns({ ...base, review: { plan: 7995 } }, undefined, HAND_IDS)).toThrow(/Rechtecke oder Einzelplan-Ids/);
  });
});
