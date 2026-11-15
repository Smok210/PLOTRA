import { defineConfig } from 'vitest/config';
// Zeitlimit je Test 3 min: abstand.test lief unter hoher Rechnerlast (load 50–65) über 60 s, einzeln grün (Prüfbefund 15.11.2026)
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 180_000 } });
