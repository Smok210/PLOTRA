// Kopiert die gemeinsame Markenpalette und das Design-System: packages/marke/marke.css nach app/stil/marke.css,
// system.css und komponenten.css nach app/stil/,
// packages/marke/marke.ts nach komponenten/marke.gen.ts (Hex für SVG-Attribute und OG-Bilder),
// packages/marke/bewegung.ts nach komponenten/bewegung.gen.ts (Kurven und Dauern für Motion/GSAP).
// Das CMS auf staging checkt nur apps/website aus; deshalb liegt die Kopie im Repo.
//   npm run marke            Kopie erneuern
//   npm run marke -- --pruefe  abbrechen, wenn die Kopie nicht zur Quelle passt (ohne packages/marke: nur prüfen, dass sie da ist)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const paare = [
  ['../../../packages/marke/marke.css', '../app/stil/marke.css'],
  ['../../../packages/marke/marke.ts', '../komponenten/marke.gen.ts'],
  ['../../../packages/marke/system.css', '../app/stil/system.css'],
  ['../../../packages/marke/komponenten.css', '../app/stil/komponenten.css'],
  ['../../../packages/marke/bewegung.ts', '../komponenten/bewegung.gen.ts']
].map(([q, z]) => [join(here, q), join(here, z)]);
const pruefen = process.argv.includes('--pruefe');

for (const [quelle, ziel] of paare) {
  if (!existsSync(quelle)) {
    if (!existsSync(ziel)) {
      console.error(`${ziel} fehlt und packages/marke ist nicht ausgecheckt`);
      process.exit(1);
    }
    console.log(`marke: packages/marke nicht vorhanden, Kopie ${ziel} wird verwendet`);
    continue;
  }
  const inhalt = readFileSync(quelle, 'utf8');
  if (pruefen) {
    if (!existsSync(ziel) || readFileSync(ziel, 'utf8') !== inhalt) {
      console.error(`${ziel} passt nicht zu ${quelle} – npm run marke ausführen`);
      process.exit(1);
    }
  } else {
    writeFileSync(ziel, inhalt);
  }
}
console.log(pruefen ? 'marke: Kopien sind aktuell' : 'marke: Kopien erneuert');
