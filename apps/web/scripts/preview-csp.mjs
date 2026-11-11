/**
 * Gebaute App (dist/) lokal mit der Content-Security-Policy aus deploy/Caddyfile ausliefern – scharf, nicht nur
 * Report-Only –, um Verstöße vor dem Ausrollen in der Browser-Konsole zu sehen.
 *   npm run build && node scripts/preview-csp.mjs   (Port 4173, API über den Proxy aus vite.config.ts)
 */
import { readFileSync } from 'node:fs';
import { preview } from 'vite';

const caddy = readFileSync(new URL('../../../deploy/Caddyfile', import.meta.url), 'utf8');
const m = caddy.match(/Content-Security-Policy(?:-Report-Only)?\s+"([^"]+)"/);
if (!m) throw new Error('CSP in deploy/Caddyfile nicht gefunden');
const PORT = 4173;
const csp = m[1].replaceAll('wss://{$APP_DOMAIN}', `ws://localhost:${PORT}`);

const server = await preview({ root: new URL('..', import.meta.url).pathname, preview: { port: PORT, strictPort: true, headers: { 'Content-Security-Policy': csp } } });
server.printUrls();
console.log('CSP:', csp);
