// Kopiert die gemeinsame Markenpalette (packages/marke/marke.css) nach app/stil/marke.css.
// Das CMS auf staging checkt nur apps/website aus; deshalb liegt die Kopie im Repo.
//   npm run marke            Kopie erneuern
//   npm run marke -- --pruefe  abbrechen, wenn die Kopie nicht zur Quelle passt (ohne packages/marke: nur prüfen, dass sie da ist)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const quelle = join(here, '../../../packages/marke/marke.css');
const ziel = join(here, '../app/stil/marke.css');
const pruefen = process.argv.includes('--pruefe');

if (!existsSync(quelle)) {
  if (!existsSync(ziel)) {
    console.error('app/stil/marke.css fehlt und packages/marke ist nicht ausgecheckt');
    process.exit(1);
  }
  console.log('marke: packages/marke nicht vorhanden, Kopie app/stil/marke.css wird verwendet');
  process.exit(0);
}
const css = readFileSync(quelle, 'utf8');
if (pruefen) {
  if (!existsSync(ziel) || readFileSync(ziel, 'utf8') !== css) {
    console.error('app/stil/marke.css passt nicht zu packages/marke/marke.css – npm run marke ausführen');
    process.exit(1);
  }
  console.log('marke: Kopie ist aktuell');
} else {
  writeFileSync(ziel, css);
  console.log('marke: app/stil/marke.css erneuert');
}
