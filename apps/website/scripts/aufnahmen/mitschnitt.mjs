/*
 * Mitschnitt: öffnet ein sichtbares, angemeldetes Chrome-Fenster (1440 × 900) auf staging. Du bedienst die App selbst.
 *   F8  = Clip starten     F9 = Clip beenden (wird sofort als roh/clip-<n> gespeichert)
 *   Fenster schließen = Ende
 * Aufnahme über das Screencast-Protokoll; Schnitt und Export danach mit schneiden.mjs.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { BASIS, zugang, anmelden } from './zugang.mjs';

const ROH = path.resolve(import.meta.dirname, 'roh');
const start = process.argv[2] ?? '/';
const z = zugang();
const browser = await chromium.launch({ headless: false, args: ['--window-size=1440,1000'] });
const kontext = await browser.newContext({ viewport: { width: 1440, height: 900 }, httpCredentials: { username: z.STAGING_USER, password: z.STAGING_PASS }, locale: 'de-DE' });
const seite = await anmelden(kontext, z);
await seite.goto(BASIS + start, { waitUntil: 'load', timeout: 60000 });

const cdp = await kontext.newCDPSession(seite);
let bilder = null, n = 0;
cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
  if (bilder) bilder.push({ t: metadata.timestamp, data });
  await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
});
async function an() {
  if (bilder) return;
  bilder = []; n += 1;
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1 });
  console.log(`● Clip ${n} läuft`);
}
async function aus() {
  if (!bilder) return;
  await cdp.send('Page.stopScreencast');
  const ende = Date.now() / 1000, liste = bilder; bilder = null;
  const ordner = path.join(ROH, `clip-${n}`); mkdirSync(ordner, { recursive: true });
  const zeilen = [];
  liste.forEach((b, i) => {
    const datei = path.join(ordner, `${String(i).padStart(5, '0')}.jpg`);
    writeFileSync(datei, Buffer.from(b.data, 'base64'));
    const weiter = i + 1 < liste.length ? liste[i + 1].t : Math.max(b.t + 0.04, ende);
    zeilen.push(`file '${datei}'`, `duration ${Math.max(0.001, weiter - b.t).toFixed(4)}`);
  });
  if (liste.length) zeilen.push(`file '${path.join(ordner, `${String(liste.length - 1).padStart(5, '0')}.jpg`)}'`);
  writeFileSync(path.join(ordner, 'liste.txt'), zeilen.join('\n'));
  console.log(`■ Clip ${n} gespeichert: ${liste.length} Bilder`);
}
await seite.exposeFunction('__mitschnitt', (was) => (was === 'an' ? an() : aus()));
const taste = () => document.addEventListener('keydown', (e) => { if (e.key === 'F8') window.__mitschnitt('an'); if (e.key === 'F9') window.__mitschnitt('aus'); }, true);
await seite.addInitScript(taste); await seite.evaluate(taste);
console.log('Bereit. F8 startet einen Clip, F9 beendet ihn. Fenster schließen zum Beenden.');
await new Promise((r) => seite.on('close', r));
await aus().catch(() => {});
await browser.close().catch(() => {});
