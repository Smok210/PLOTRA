import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';

const API_TARGET = process.env.PLOTRA_API_TARGET ?? 'http://localhost:8787';
// Optional: Redaktion der Website (PLOTRA_CMS=1 next dev) für Verwaltung · Website lokal durchreichen, wie Caddy auf dem Server
const CMS_TARGET = process.env.PLOTRA_CMS_TARGET;
const cmsProxy = CMS_TARGET ? { '^/keystatic.*': { target: CMS_TARGET, changeOrigin: true } } : {};

export default defineConfig({
  plugins: [svelte()],
  // Gemeinsamer Kern des Grundriss-Editors (Dok. 57 E4): das Web bündelt ihn aus dem Quelltext (kein Build nötig), die API nutzt dist
  resolve: {
    alias: [{ find: /^@plotra\/planedit(\/.*)?$/, replacement: fileURLToPath(new URL('../../packages/planedit/src', import.meta.url)) + '$1' }]
  },
  // .env.local liegt im Repo-Root (../../.env.local) – Token nie hart codieren.
  envDir: '../..',
  // Web Worker als ES-Modul (Baukörper-Vorschau, lib/engine/engine.worker.ts)
  worker: { format: 'es' },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      // Reihenfolge wichtig: /api-event (socket.io, WebSocket) vor /api
      '/api-event': { target: API_TARGET, ws: true, changeOrigin: true },
      '^/api/.*': { target: API_TARGET, changeOrigin: true },
      '^/api$': { target: API_TARGET, changeOrigin: true },
      ...cmsProxy
    }
  },
  preview: {
    port: 5173,
    proxy: {
      '/api-event': { target: API_TARGET, ws: true, changeOrigin: true },
      '^/api/.*': { target: API_TARGET, changeOrigin: true }
    }
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node'
  }
});
