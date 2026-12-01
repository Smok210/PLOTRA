// Öffnet die Beispielvariante und fotografiert die fünf Schritte (nur Ansicht, keine Änderung)
import { BASIS, anmelden, browserStarten } from './zugang.mjs';
const [, , SP, pfad] = process.argv;
const { browser, kontext, z } = await browserStarten();
const seite = await anmelden(kontext, z);
await seite.goto(BASIS + pfad, { waitUntil: 'load', timeout: 60000 });
await seite.waitForTimeout(7000);
const namen = ['Grundstück', 'Standort', 'Baukörper', 'Grundrisse', 'Auswerten'];
for (const [i, n] of namen.entries()) {
  await seite.locator('button').filter({ hasText: new RegExp(`^\\s*${i + 1}\\s*${n}`) }).first().click();
  await seite.waitForTimeout(5000);
  await seite.screenshot({ path: `${SP}/s${i + 1}.jpg`, quality: 70, scale: 'css' });
  const knoepfe = await seite.$$eval('aside button, [class*=panel] button, [role=tab]', (els) => els.filter((e) => e.offsetParent).map((e) => (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 30)).filter(Boolean).slice(0, 30));
  console.log(n, '→', knoepfe.join(' · '));
}
await browser.close();
