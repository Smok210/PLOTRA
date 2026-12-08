import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { certifyLibrary } from '@/graph';
import { makeProfileView, makeRulesJson } from '../../../../test/fixtures/builders';
import { buildFeasibilityTable } from './feasibilityTable';
import { generatedPattern, LIBRARY, LIBRARY_VERSION } from './index';

/**
 * Deterministic build of the shippable feasibility artifact (Konzept Schritt 1). Gated behind FEASIBILITY_BUILD=1
 * (like the office review sheet) because running the whole library through the derivability bench takes minutes:
 *
 *   FEASIBILITY_BUILD=1 npx vitest run src/gen/unit/library/feasibilityTable.build.test.ts
 *
 * It writes src/gen/unit/library/feasibility.json, which the runtime `feasible(...)` loads without the generator.
 * The committed JSON is the source of truth; rerun this after a library or engine change that moves the bench.
 */
describe.runIf(process.env.FEASIBILITY_BUILD)('Machbarkeitstabelle: Artefakt bauen', () => {
  it('schreibt src/gen/unit/library/feasibility.json (deterministisch, aus der Standardbibliothek)', () => {
    const P = makeProfileView('SN');
    // the generated patterns (Variantenfabrik, Zonenbaukasten) are not used by the automatic derivation – not in the table
    const lib = LIBRARY.filter((p) => !generatedPattern(p.id));
    const cert = certifyLibrary(lib, makeRulesJson(), P);
    const table = buildFeasibilityTable(lib, cert, P, { libraryVersion: LIBRARY_VERSION, profile: 'SN/standard' });

    expect(table.cells.length).toBeGreaterThan(0);
    expect(table.cells.some((c) => c.ok)).toBe(true);

    const out = fileURLToPath(new URL('./feasibility.json', import.meta.url));
    writeFileSync(out, `${JSON.stringify(table, null, 2)}\n`);
    // determinism of buildFeasibilityTable is proven on a small library in feasibilityTable.test.ts (fast, always on).
  }, 600_000);
});
