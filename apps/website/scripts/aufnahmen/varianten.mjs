import { BASIS, anmelden, browserStarten } from './zugang.mjs';
const projekt = process.argv[2];
const { browser, kontext, z } = await browserStarten();
const urls = [];
kontext.on('response', async (r) => { if (r.request().method() === 'GET' && /\/api\//.test(r.url())) { let j = null; try { j = await r.json(); } catch {} urls.push({ u: r.url().replace(BASIS, '').slice(0, 90), j }); } });
const seite = await anmelden(kontext, z);
await seite.goto(BASIS + '/project/' + projekt, { waitUntil: 'networkidle' });
await seite.waitForTimeout(4000);
for (const { u, j } of urls) {
  if (/evaluation|scenario/i.test(u)) {
    const arr = Array.isArray(j) ? j : (j?.evaluations ?? null);
    console.log(u, arr ? arr.map((e) => `${e._id} ${e.name} units=${e.statistics?.units ?? e.figures?.units ?? '?'} gfa=${Math.round(e.statistics?.gfa ?? e.statistics?.GFA ?? 0)}`).join(' | ') : (j && typeof j === 'object' ? Object.keys(j).slice(0, 12).join(',') : ''));
  }
}
await browser.close();
