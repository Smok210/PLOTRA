// Einmalig (27.11.2026): Tabellen mit rechtsbündigen Spalten („---:“) in <Tabelle rechts="…"> einfassen, damit die Ausrichtung
// das Speichern im Redaktionssystem übersteht (komponenten/blog/zahlenspalten.tsx). Mehrfach ausführbar: schon eingefasste
// Tabellen bleiben unverändert.  node scripts/tabellen-ausrichtung.mjs [--pruefen]
import fs from 'node:fs';
import path from 'node:path';

const nurPruefen = process.argv.includes('--pruefen');
const ordner = ['inhalt/blog/de', 'inhalt/blog/en', 'inhalt/glossar/de', 'inhalt/glossar/en'];
const TRENNER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const zellen = (z) => z.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

let dateien = 0;
let tabellen = 0;
for (const o of ordner) {
  for (const name of fs.readdirSync(o).filter((n) => n.endsWith('.mdx'))) {
    const datei = path.join(o, name);
    const zeilen = fs.readFileSync(datei, 'utf8').split('\n');
    const aus = [];
    let geaendert = false;
    for (let i = 0; i < zeilen.length; i++) {
      const kopf = zeilen[i];
      const trenner = zeilen[i + 1];
      if (kopf?.trim().startsWith('|') && trenner !== undefined && TRENNER.test(trenner)) {
        const rechts = zellen(trenner).map((c, k) => (/-:$/.test(c) && !c.startsWith(':') ? k + 1 : 0)).filter(Boolean);
        let ende = i + 1;
        while (ende + 1 < zeilen.length && zeilen[ende + 1].trim().startsWith('|')) ende++;
        const schon = aus.slice(-3).some((z) => /<Tabelle\b/.test(z));
        if (rechts.length && !schon) {
          const einzug = kopf.match(/^\s*/)[0];
          aus.push(`${einzug}<Tabelle rechts="${rechts.join(',')}">`, '');
          aus.push(...zeilen.slice(i, ende + 1));
          aus.push('', `${einzug}</Tabelle>`);
          tabellen++;
          geaendert = true;
        } else aus.push(...zeilen.slice(i, ende + 1));
        i = ende;
        continue;
      }
      aus.push(kopf);
    }
    if (geaendert) {
      dateien++;
      if (!nurPruefen) fs.writeFileSync(datei, aus.join('\n'));
    }
  }
}
console.log(`${nurPruefen ? 'würde ändern' : 'geändert'}: ${tabellen} Tabellen in ${dateien} Dateien`);
