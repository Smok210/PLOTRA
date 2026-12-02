// Erzeugt app/stil/farbmodus-inseln.css: Im dunklen Modus bleiben Produktbilder (Pläne, App-Szenen, Exposé, Standortkarten)
// hell wie Papier. Dafür werden alle hellen :root-Variablen (Marke + Website-Stile, in Import-Reihenfolge) auf diesen
// Flächen neu gesetzt; abgeleitete Variablen rechnen dort damit wieder hell. Neu erzeugen nach Änderungen an :root-Werten:
//   node scripts/farbmodus-inseln.mjs
import { readFileSync, writeFileSync } from 'node:fs';

// system.css: die --p-Bausteinwerte (Text, Fläche, Knöpfe) rechnen auf den Inseln wieder hell (02.12.2026)
const DATEIEN = ['marke.css', 'system.css', '../globals.css', 'hulle.css', 'start.css', 'seiten.css', 'startseite.css', 'neu.css', 'farbfeld.css'];
export const INSELN = ['.nh-szene', '.kl-bild', '.kl-buehne', '.st2-bild', '.ub-bild', '.xb', '.ff-blatt', '.ff-erz-papier', '.ff-app',
  '.ff-standort-karten .st2-bild', '.ff-nutzen-bild', '.ff-kachel-bild', '.s-bz-bild', '.s-ba-bild', '.ra-bild', '.sp-szene', '.ex-modell-szene', '.ff-hell',
  // App-Nachbauten der Unterseiten (Formulare, Blätter, Tafeln) und die Tarifkarten auf dem Farbband
  '.s-tf', '.s-fe', '.s-vv', '.s-bl-blatt', '.s-kn-entwurf', '.s-bu-karte', '.s-fp', '.s-as--plan', '.wb', '.ki-feld',
  '.st-sb-karte', '.sp-tafel', '.bogen-echt', '.ff-plan', '.gr-buehne', '.br-buehne', '.vg-buehne'];

const werte = new Map();
for (const datei of DATEIEN) {
  const css = readFileSync(new URL(`../app/stil/${datei}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  // nur :root-Blöcke auf oberster Ebene (nicht in @media), ohne den dunklen Block
  let tiefe = 0, i = 0;
  while (i < css.length) {
    const c = css[i];
    if (c === '{') {
      const kopf = css.slice(css.lastIndexOf('}', i) + 1, i).trim().split(/[;\n]/).pop().trim();
      const ende = schliessend(css, i);
      if (tiefe === 0 && /^:root(:root)?(\s*,\s*\.site)?$/.test(kopf)) {
        for (const dekl of teilen(css.slice(i + 1, ende))) {
          const m = dekl.match(/^\s*(--[\w-]+)\s*:\s*([\s\S]+?)\s*$/);
          // Bilder (Korn, Raster) sind keine Farben und bleiben außen vor
          if (m && !m[2].includes('url(')) werte.set(m[1], m[2]);
        }
        i = ende + 1; continue;
      }
      if (kopf.startsWith('@media') || kopf.startsWith('@supports')) { tiefe++; i++; continue; }
      i = ende + 1; continue;
    }
    if (c === '}') tiefe = Math.max(0, tiefe - 1);
    i++;
  }
}
/* Deklarationen an ; trennen, aber nicht in Klammern oder Anführungszeichen */
function teilen(block) {
  const teile = []; let tiefe = 0, zitat = '', start = 0;
  for (let k = 0; k < block.length; k++) {
    const c = block[k];
    if (zitat) { if (c === zitat) zitat = ''; continue; }
    if (c === '"' || c === "'") zitat = c;
    else if (c === '(') tiefe++;
    else if (c === ')') tiefe--;
    else if (c === ';' && tiefe === 0) { teile.push(block.slice(start, k)); start = k + 1; }
  }
  teile.push(block.slice(start));
  return teile.filter((t) => t.trim());
}
function schliessend(s, auf) {
  let t = 0;
  for (let k = auf; k < s.length; k++) { if (s[k] === '{') t++; else if (s[k] === '}' && --t === 0) return k; }
  return s.length;
}

const zeilen = [...werte].map(([n, w]) => `  ${n}: ${w};`).join('\n');
writeFileSync(new URL('../app/stil/farbmodus-inseln.css', import.meta.url),
  `/* erzeugt von scripts/farbmodus-inseln.mjs – nicht von Hand ändern */\n[data-theme="dark"] :is(${INSELN.join(', ')}) {\n  color-scheme: light;\n  color: #22292B;\n${zeilen}\n}\n`);
console.log(`${werte.size} Variablen, ${INSELN.length} Inseln`);
