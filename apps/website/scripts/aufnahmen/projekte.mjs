// Liest Projekte und Varianten aus den Antworten der App (nur lesen)
import { BASIS, anmelden, browserStarten } from './zugang.mjs';
const { browser, kontext, z } = await browserStarten();
const antworten = [];
kontext.on('response', async (r) => { if (/\/api\/(project|evaluation)/.test(r.url()) && r.request().method() === 'GET') { try { antworten.push({ url: r.url().replace(BASIS, ''), json: await r.json() }); } catch {} } });
const seite = await anmelden(kontext, z);
await seite.waitForTimeout(2500);
const liste = antworten.find((a) => /\/api\/project$/.test(a.url))?.json;
const projekte = (Array.isArray(liste) ? liste : liste?.projects ?? liste?.data ?? []).filter((p) => /848\/a|849\/a/.test(p.name ?? ''));
for (const p of projekte) {
  console.log("PROJEKT", p._id, p.createdAt.slice(0,10), "Varianten", p.numberOfEvaluations, JSON.stringify(p.figures).slice(0, 300));
}
await browser.close();
