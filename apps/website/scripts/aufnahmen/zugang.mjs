// Liest /Users/nicolai/Desktop/PLOTRA/.aufnahme.env (außerhalb des Repos) und startet einen angemeldeten Browser auf staging.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

export const BASIS = 'https://staging.plotra.ai';
export function zugang() {
  const datei = process.env.AUFNAHME_ENV ?? '/Users/nicolai/Desktop/PLOTRA/.aufnahme.env';
  const werte = Object.fromEntries(readFileSync(datei, 'utf8').split('\n').filter((z) => /^[A-Z_]+=/.test(z)).map((z) => [z.slice(0, z.indexOf('=')), z.slice(z.indexOf('=') + 1).trim()]));
  for (const k of ['STAGING_USER', 'STAGING_PASS', 'APP_EMAIL', 'APP_PASS']) if (!werte[k]) throw new Error(`${k} fehlt in ${datei}`);
  return werte;
}

export async function browserStarten({ breite = 1440, hoehe = 900, video, sprache = 'de' } = {}) {
  const z = zugang();
  const browser = await chromium.launch();
  const kontext = await browser.newContext({
    viewport: { width: breite, height: hoehe }, deviceScaleFactor: 2,
    httpCredentials: { username: z.STAGING_USER, password: z.STAGING_PASS },
    locale: sprache === 'en' ? 'en-GB' : 'de-DE',
    ...(video ? { recordVideo: { dir: video, size: { width: breite, height: hoehe } } } : {}),
  });
  return { browser, kontext, z };
}

/** Meldet in der App an (E-Mail, Weiter, Passwort) und gibt die Seite zurück */
export async function anmelden(kontext, z) {
  const seite = await kontext.newPage();
  await seite.goto(BASIS + '/login', { waitUntil: 'networkidle' });
  await seite.fill('input[type=email]', z.APP_EMAIL);
  await seite.click('button[type=submit]');
  await seite.waitForSelector('input[type=password]', { timeout: 15000 });
  await seite.fill('input[type=password]', z.APP_PASS);
  await seite.click('button[type=submit]');
  await seite.waitForURL((u) => !/login|password/.test(u.pathname), { timeout: 20000 });
  await seite.waitForLoadState('load');
  return seite;
}
