import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Vitest ≥ 3 kennt `environmentMatchGlobs` nicht mehr (module-contracts §2.4); gleichwertig über `projects`:
// PLOTRA: ohne UI – alles läuft in node. Siehe design/rfc/000-dependency-versions.md.
const alias = { '@': fileURLToPath(new URL('./src', import.meta.url)) };

export default defineConfig({
  resolve: { alias },
  test: {
    testTimeout: 120_000,
    coverage: { provider: 'v8', include: ['src/**'], exclude: ['src/ui/**', 'src/data/**'] },
    benchmark: { include: ['bench/**/*.bench.ts'] },
    projects: [
      {
        resolve: { alias },
        test: {
          name: 'node',
          environment: 'node',
          testTimeout: 120_000,
          include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'test/**/*.test.ts'],
          exclude: ['src/ui/**', 'node_modules/**'],
          benchmark: { include: ['bench/**/*.bench.ts'] },
        },
      },
    ],
  },
});
