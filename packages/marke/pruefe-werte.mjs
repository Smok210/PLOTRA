// Prüft CSS von App und Website gegen das Design-System (system.json): meldet Werte, die nicht auf einer Stufe liegen.
//   node packages/marke/pruefe-werte.mjs                 Bericht für apps/web/src, apps/website/app und apps/website/komponenten
//   node packages/marke/pruefe-werte.mjs --streng        bricht mit Fehler ab, wenn etwas gefunden wird
//   node packages/marke/pruefe-werte.mjs <ordner> …      nur diese Ordner
// Geprüft werden .css-Dateien und <style>-Blöcke in .svelte. Erlaubt sind Tokens (var(--p-…)) und Werte auf den Stufen;
// Grafik-Schriften unter 11 px, Haarlinien (1 px), Kreise (50 %, 999 px) und lange Animationen bleiben frei.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const wurzel = join(here, '../..');
const system = JSON.parse(readFileSync(join(here, 'system.json'), 'utf8'));
const stufen = (g) => Object.keys(system.roh[g]).filter((k) => !k.startsWith('$')).map(Number);
const ABSTAND = new Set([0, 1, ...stufen('abstand')]);
// Leiter nach Ebenen (DESIGN.md „Abstände nach Ebenen“); 2 nur für Zeilenpaare (Name ↔ Zusatzzeile), unterhalb von inline 4
const LEITER = new Set([0, 1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128]);
// gedruckte Berichtsblätter (eigener A4-Satzspiegel) und ungenutzte Alt-Startseite (.st-*) sind ausgenommen
const EIGENER_SATZ = /(ReportSheets|BplanReport\w*)\.svelte$|stil\/start\.css$/;
const AUSLASSEN = new Set(['tokens.css', 'marke.css', 'system.css', 'komponenten.css']);
const KNOPF = /(button|knopf|btn|kf-start|kf-anmelden|ff-modus|\bseg\b|segment|chip|pill|reiter-wahl|input|select|textarea|\bfeld\b|__feld)/i;

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const ordner = args.length ? args : ['apps/web/src', 'apps/website/app', 'apps/website/komponenten'];
const streng = process.argv.includes('--streng');

const dateien = [];
const lauf = (p) => {
  for (const n of readdirSync(p)) {
    if (n === 'node_modules' || n === '.next' || n.startsWith('keystatic')) continue;
    const q = join(p, n);
    if (statSync(q).isDirectory()) lauf(q);
    else if ((n.endsWith('.css') || n.endsWith('.svelte')) && !AUSLASSEN.has(n)) dateien.push(q);
  }
};
for (const o of ordner) lauf(join(wurzel, o));

const funde = {};
const melde = (art, datei, zeile, text) => ((funde[art] ??= []).push(`${relative(wurzel, datei)}:${zeile}  ${text.trim().slice(0, 110)}`));

for (const datei of dateien) {
  let text = readFileSync(datei, 'utf8');
  if (datei.endsWith('.svelte')) {
    const stil = text.match(/<style[^>]*>[\s\S]*?<\/style>/);
    if (!stil) continue;
    const vor = text.slice(0, stil.index).split('\n').length - 1;
    text = '\n'.repeat(vor) + stil[0];
  }
  text = text.replace(/\/\*[\s\S]*?\*\//g, (k) => k.replace(/[^\n]/g, ' '));
  let aktSel = '';
  text.split('\n').forEach((z, i) => {
    // Selektor der laufenden Regel merken (mehrzeiliges CSS)
    if (z.includes('{')) aktSel = z.split('{')[0].trim() || aktSel;
    for (const m of z.matchAll(/(?<![\w-])(font-size|font-weight|line-height|border-radius|padding[\w-]*|margin[\w-]*|gap|row-gap|column-gap|height|min-height)\s*:\s*([^;{}]+)/g)) {
      const [, name, wert] = m;
      if (name === 'font-size') {
        const px = wert.match(/^\s*(\d*\.?\d+)px/);
        if (px && +px[1] >= 11) melde('Schriftgröße ohne Token', datei, i + 1, z);
      } else if (name === 'font-weight') {
        if (/\b(600|700|800|bold)\b/.test(wert)) melde('Gewicht über 500', datei, i + 1, z);
      } else if (name === 'line-height') {
        const v = parseFloat(wert);
        if (/^\s*\d*\.?\d+\s*(!important)?\s*$/.test(wert) && v > 1 && v <= 1.8) melde('Zeilenhöhe ohne Token', datei, i + 1, z);
      } else if (name === 'border-radius') {
        for (const r of wert.matchAll(/(\d*\.?\d+)px/g)) if (+r[1] > 2 && +r[1] < 30) { melde('Radius ohne Token', datei, i + 1, z); break; }
        // Knöpfe, Felder, Segmente, Chips: immer p-radius-bedien (8 px); 0 nur für bündige Teile, Pillen und Flächenradius (16 px) nie
        const sel = (z.split('{')[0] || '');
        if (KNOPF.test(sel) && !/(card|tab-wrapper|chip i\b|slider|range-t|range-thumb|step-btn)/i.test(sel) && /(--p-radius-flaeche|999|9999|--r-kasten|--r-panel)/.test(wert)) melde('Knopf mit Flächen- oder Pillenradius', datei, i + 1, z);
        // Pillen nur für echt Rundes (Punkte, Griffe, Schalter, Ladekreise) – 02.12.2026
        else if (/(^|[^\d])(999|9999)(px|\s*\*)/.test(wert) && !/(dot|punkt|knob|thumb|griff|toggle|schalter|switch|kreis|avatar|spinner|ring|pulse|puls)/i.test(sel || aktSel)) melde('Pillenradius (nur für echt Rundes)', datei, i + 1, z);
      } else if (name === 'height' || name === 'min-height') {
        // Bedienelemente nur in drei Höhen: 24 · 32 · 40 (Nutzer 02.12.2026); Zeilen ab 44 px sind keine Bedienhöhe
        const sel = z.includes('{') ? z.split('{')[0] : aktSel;
        const px = wert.match(/^\s*(\d+)px\s*;?\s*$/);
        if (px && datei.includes('apps/web/') && KNOPF.test(sel) && +px[1] >= 20 && +px[1] < 44 && ![24, 32, 40].includes(+px[1])) melde('Bedienhöhe neben 24 · 32 · 40', datei, i + 1, z);
      } else if (!/calc|clamp|min\(|max\(/.test(wert)) {
        for (const a of wert.matchAll(/(\d*\.?\d+)px/g)) if (+a[1] >= 1 && +a[1] <= 128 && !ABSTAND.has(+a[1])) { melde('Abstand neben dem Raster', datei, i + 1, z); break; }
        // Abstände ZWISCHEN Elementen (gap, margin) auf der Ebenen-Leiter (02.12.2026); 2 · 6 · 10 · 20 · 40 nur als Innenmaß von Bedienelementen
        const sel = z.includes('{') ? z.split('{')[0] : aktSel;
        if (/gap|margin/.test(name) && !EIGENER_SATZ.test(datei) && !KNOPF.test(sel) && !/(tooltip|kbd|badge|tag\b|tile|reiter|tab|avatar|sheet|report|blatt|druck)/i.test(sel))
          for (const a of wert.matchAll(/(?<![-\d.])(\d*\.?\d+)px/g)) if (!LEITER.has(+a[1])) { melde('Abstand zwischen Elementen neben der Leiter', datei, i + 1, z); break; }
      }
    }
  });
}

const arten = Object.keys(funde);
if (!arten.length) console.log(`Design-System: ${dateien.length} Dateien, alle Werte auf den Stufen`);
for (const art of arten) {
  console.log(`\n${art}: ${funde[art].length}`);
  for (const f of funde[art].slice(0, process.env.ALLE ? 999 : 12)) console.log('  ' + f);
  if (funde[art].length > 12) console.log(`  … und ${funde[art].length - 12} weitere`);
}
if (streng && arten.length) process.exit(1);
