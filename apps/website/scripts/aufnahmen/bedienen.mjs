// Schrittweise Bedienung mit Bildschirmfoto nach jedem Schritt (für das Anlegen der Aufnahme-Variante)
import { BASIS, anmelden, browserStarten } from './zugang.mjs';
const [, , SP, pfad, ...schritte] = process.argv;
const { browser, kontext, z } = await browserStarten();
const seite = await anmelden(kontext, z);
await seite.goto(BASIS + pfad, { waitUntil: 'load', timeout: 60000 });
await seite.waitForTimeout(7000);
const knopf = (t) => seite.locator('button, [role=menuitem], [role=option], a').filter({ hasText: new RegExp(`^\\s*${t}\\s*$`) }).first();
let n = 0;
for (const s of schritte) {
  const [art, wert, extra] = s.split('::');
  if (art === 'klick') await knopf(wert).click();
  if (art === 'enthaelt') await seite.locator('button, [role=menuitem], [role=option]').filter({ hasText: wert }).filter({ visible: true }).first().click();
  if (art === 'feld') { const f = seite.getByLabel(wert).first(); await f.fill(extra); await f.press('Enter'); }
  if (art === 'wert') { const h = await seite.evaluateHandle((v) => [...document.querySelectorAll('input')].find((i) => i.value === v && i.offsetParent), wert); const f = h.asElement(); await f.click({ clickCount: 3 }); await f.type(extra); await f.press('Enter'); }
  if (art === 'aria') await seite.locator(`[aria-label="${wert}"], [title="${wert}"]`).first().click();
  if (art === 'maus') { const [x, y] = wert.split(',').map(Number); await seite.mouse.click(x, y); }
  if (art === 'doppel') { const [x, y] = wert.split(',').map(Number); await seite.mouse.dblclick(x, y); }
  if (art === 'taste') await seite.keyboard.press(wert);
  if (art === 'warte') await seite.waitForTimeout(Number(wert));
  await seite.waitForTimeout(1500);
  { const cdp = await kontext.newCDPSession(seite); const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }); (await import('node:fs')).writeFileSync(`${SP}/b${++n}.jpg`, Buffer.from(data, 'base64')); }
}
console.log('URL', seite.url().replace(BASIS, ''));
const sichtbar = await seite.$$eval('[role=menu] *, [role=listbox] *, [role=dialog] button, .menu button, [class*=dropdown] button', (els) => els.filter((e) => e.offsetParent && e.children.length === 0).map((e) => e.textContent.trim()).filter(Boolean).slice(0, 40));
console.log(sichtbar.join(' · '));
await browser.close();
