import http from 'node:http';
import { closeContext, createApp, createContext } from './app.js';
import { closeEnginePool, loadEngine } from './engine.js';
import { attachSocket } from './socket.js';
import { refreshDatasetYears } from './lib/datasetYears.js';
import { scheduleGtfsRefresh } from './lib/site/gtfs.js';
import { scheduleOsmRefresh } from './lib/site/osmBuild.js';
import { closeReplayPool, warmReplayPool } from './lib/planReplay.js';
import { scheduleRecheck } from './lib/patternRecheck.js';

const ctx = createContext();
const app = createApp(ctx);
const server = http.createServer(app);
attachSocket(server, ctx);

if (process.env.NODE_ENV === 'production' && ctx.cfg.jwtSecret.length < 32) {
  console.error('[api] JWT_SECRET is too short (min. 32 characters) – refusing to start');
  process.exit(1);
}
if (ctx.cfg.jwtSecret === 'plotra-dev-secret-change-me') {
  if (process.env.NODE_ENV === 'production') {
    console.error('[api] JWT_SECRET must be set in production – refusing to start');
    process.exit(1);
  }
  console.warn('[api] JWT_SECRET not set – using the development default');
}

server.listen(ctx.cfg.port, async () => {
  const engine = await loadEngine();
  // Nachrechnung von Grundriss-Bearbeitungen (Dok. 57 E4, O3): Rechenprozesse gleich anlegen
  warmReplayPool();
  console.log(`[api] listening on http://localhost:${ctx.cfg.port}/api (socket.io path /api-event)`);
  console.log(`[api] database ${ctx.cfg.dbPath}`);
  console.log(`[api] @plotra/engine ${engine ? 'loaded' : 'NOT available – compute endpoints answer 503 until packages/engine is built'}`);
  // aktuelle Jahrgänge der Bodenrichtwertdienste (Dok. 56 §1): beim Start und danach täglich
  if (!ctx.cfg.offlineLayers) {
    const check = () => void refreshDatasetYears().then((y) => console.log(`[api] dataset years ${JSON.stringify(y)}`)).catch(() => undefined);
    check();
    setInterval(check, 24 * 3600 * 1000).unref();
  }
  // eigene OSM-Datei für die Erreichbarkeit (Dok. 56 §7): fehlt sie, gleich aufbauen, sonst wöchentlich nachts
  scheduleOsmRefresh(ctx.cfg);
  // Fahrplandatei für den ÖPNV-Takt (Dok. 60 Stufe 3): fehlt sie, gleich aufbauen, sonst wöchentlich nachts (GTFS_AUTO)
  scheduleGtfsRefresh(ctx.cfg);
  // Muster aus Plänen nach Generator-Updates nachprüfen (Dok. 131 §9)
  scheduleRecheck(ctx);
});

const shutdown = () => {
  server.close();
  closeContext(ctx);
  void Promise.all([closeEnginePool(), closeReplayPool()]).finally(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
