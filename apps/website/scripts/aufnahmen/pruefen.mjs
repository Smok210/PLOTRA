import { BASIS, anmelden, browserStarten } from './zugang.mjs';
const { browser, kontext, z } = await browserStarten();
try { const s = await anmelden(kontext, z); console.log('angemeldet', s.url().replace(BASIS, '')); await s.screenshot({ path: process.argv[2] }); }
catch (e) { const s = kontext.pages()[0]; console.log('Fehler', String(e).slice(0, 120), s?.url()); if (s) await s.screenshot({ path: process.argv[2] }); }
await browser.close();
