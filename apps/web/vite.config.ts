import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

const API_TARGET = process.env.PLOTRA_API_TARGET ?? 'http://localhost:8787';

export default defineConfig({
  plugins: [svelte()],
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
      '^/api$': { target: API_TARGET, changeOrigin: true }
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
