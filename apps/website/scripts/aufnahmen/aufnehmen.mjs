/*
 * Nimmt kurze, stumme Clips der App auf staging auf (Dok. 101) und legt sie als MP4 (H.264) und WebP-Standbild unter
 * public/video/<name>-<sprache>.* ab. Aufnahme über das Chrome-Screencast-Protokoll (scharfe 2x-Bilder), Schnitt mit ffmpeg.
 * Nur Ansicht: keine Generierung, kein Speichern. Aufruf: node aufnehmen.mjs <clip> [de|en]
 */
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { BASIS, anmelden, browserStarten } from './zugang.mjs';

const ZIEL = path.resolve(import.meta.dirname, '../../public/video');
const ROH = path.resolve(import.meta.dirname, 'roh');
const PROJEKT = process.env.AUFNAHME_PROJEKT ?? '/project/6b0b15488617e6412469213c/scenario/6b0b15488617e6412469213d';

const knopf = (seite, text) => seite.locator('button').filter({ hasText: new RegExp(`^\\s*${text}\\s*$`) }).first();
const schritt = (seite, i, name) => seite.locator('button').filter({ hasText: new RegExp(`^\\s*${i}\\s*${name}`) }).first().click();

/* Clips: vorbereiten (ohne Aufnahme), spielen (wird aufgenommen), Ausschnitt in CSS-Pixeln, Länge */
const CLIPS = {
  'ablauf-1': {
    vorbereiten: async (s) => { await schritt(s, 2, 'Standort'); await s.waitForTimeout(5000); },
    spielen: async (s) => {
      await s.waitForTimeout(800);
      await knopf(s, 'Rad').click(); await s.waitForTimeout(2600);
      await knopf(s, 'Zu Fuß').click(); await s.waitForTimeout(2600);
    },
    ausschnitt: { x: 0, y: 48, w: 1440, h: 852 },
  },
};

async function aufnehmen(name, sprache = 'de') {
  const clip = CLIPS[name];
  if (!clip) throw new Error(`Unbekannter Clip ${name}`);
  const { browser, kontext, z } = await browserStarten({ sprache });
  const seite = await anmelden(kontext, z);
  await seite.goto(BASIS + PROJEKT, { waitUntil: 'load', timeout: 60000 });
  await seite.waitForTimeout(6000);
  await clip.vorbereiten(seite);
  // Mauszeiger aus dem Bild
  await seite.mouse.move(1430, 890);

  const cdp = await kontext.newCDPSession(seite);
  const bilder = [];
  cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
    bilder.push({ t: metadata.timestamp, data });
    await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 2880, maxHeight: 1800, everyNthFrame: 1 });
  const start = Date.now() / 1000;
  await clip.spielen(seite);
  await seite.waitForTimeout(400);
  const ende = Date.now() / 1000;
  await cdp.send('Page.stopScreencast');
  await browser.close();
  if (bilder.length < 2) throw new Error('Keine Bilder aufgenommen');

  // Bilder mit ihrer Anzeigedauer in eine concat-Liste
  const ordner = path.join(ROH, `${name}-${sprache}`);
  rmSync(ordner, { recursive: true, force: true }); mkdirSync(ordner, { recursive: true });
  const zeilen = [];
  bilder.forEach((b, i) => {
    const datei = path.join(ordner, `${String(i).padStart(5, '0')}.jpg`);
    writeFileSync(datei, Buffer.from(b.data, 'base64'));
    const naechste = i + 1 < bilder.length ? bilder[i + 1].t : Math.max(b.t + 0.04, ende);
    zeilen.push(`file '${datei}'`, `duration ${Math.max(0.001, naechste - Math.max(b.t, start)).toFixed(4)}`);
  });
  zeilen.push(`file '${path.join(ordner, `${String(bilder.length - 1).padStart(5, '0')}.jpg`)}'`);
  writeFileSync(path.join(ordner, 'liste.txt'), zeilen.join('\n'));

  const { x, y, w, h } = clip.ausschnitt;
  mkdirSync(ZIEL, { recursive: true });
  const mp4 = path.join(ZIEL, `${name}-${sprache}.mp4`);
  const webp = path.join(ZIEL, `${name}-${sprache}.webp`);
  const filter = `crop=iw*${w}/1440:ih*${h}/900:iw*${x}/1440:ih*${y}/900,scale='min(1600,iw)':-2:flags=lanczos,fps=30,format=yuv420p`;
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(ordner, 'liste.txt'), '-vf', filter,
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '23', '-profile:v', 'high', '-movflags', '+faststart', '-an', mp4]);
  // Standbild: letztes Bild des Clips
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-sseof', '-0.1', '-i', mp4, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '82', webp]);
  console.log(`${name}-${sprache}: ${bilder.length} Bilder, ${(ende - start).toFixed(1)} s →`, path.relative(process.cwd(), mp4));
}

const [name, sprache] = process.argv.slice(2);
await aufnehmen(name, sprache ?? 'de');
