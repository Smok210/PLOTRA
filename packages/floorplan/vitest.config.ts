import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Vitest ≥ 3 kennt `environmentMatchGlobs` nicht mehr (module-contracts §2.4); gleichwertig über `projects`:
// PLOTRA: ohne UI – alles läuft in node. Siehe design/rfc/000-dependency-versions.md.
// Normwerte der Möblierung (Dok. 58) aus @plotra/engine/clearances: Quelle statt dist (wie im Bundle, scripts/build.mjs)
const alias = { '@plotra/engine/clearances': fileURLToPath(new URL('../engine/src/clearances.ts', import.meta.url)), '@': fileURLToPath(new URL('./src', import.meta.url)) };

// Zeitlimit je Test 10 min: unter hoher Rechnerlast (Gesamtlauf neben Eck-Matrix/Benchmark, load 50–65) liefen Goldens und
// Integrationstests sonst in Zeitüberschreitungen ohne inhaltlichen Fehler (Prüfbefund 15.11.2026)
export default defineConfig({
  resolve: { alias },
  test: {
    testTimeout: 600_000,
    coverage: { provider: 'v8', include: ['src/**'], exclude: ['src/ui/**', 'src/data/**'] },
    benchmark: { include: ['bench/**/*.bench.ts'] },
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'node',
          environment: 'node',
          testTimeout: 600_000,
          include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'test/**/*.test.ts'],
          exclude: ['src/ui/**', 'node_modules/**'],
          benchmark: { include: ['bench/**/*.bench.ts'] },
        },
      },
    ],
  },
});
