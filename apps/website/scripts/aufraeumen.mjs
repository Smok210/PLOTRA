#!/usr/bin/env node
/* Nach dem Build: Platzhalter-Seiten leerer dynamischer Routen (Ordner „_leer“, siehe komponenten/blog/Seiten.tsx) aus out/ entfernen. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out');
let n = 0;
function gehe(ordner) {
  if (!fs.existsSync(ordner)) return;
  for (const e of fs.readdirSync(ordner, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const p = path.join(ordner, e.name);
    if (e.name === '_leer') { fs.rmSync(p, { recursive: true, force: true }); n++; } else gehe(p);
  }
}
gehe(out);
console.log(`aufraeumen: ${n} leere Platzhalter-Ordner entfernt`);
