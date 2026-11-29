// Schreibt packages/marke/marke.css aus marke.json: die Markenpalette als Custom Properties,
// hell in :root, dunkel unter [data-theme="dark"]. Die Website kopiert die Datei nach
// apps/website/app/stil/marke.css (npm run marke); die App liest marke.json direkt (apps/web/scripts/gen-tokens.mjs).
//   node packages/marke/bauen.mjs          schreibt marke.css
//   node packages/marke/bauen.mjs --pruefe  bricht ab, wenn marke.css nicht zu marke.json passt
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const marke = JSON.parse(readFileSync(join(here, 'marke.json'), 'utf8'));
const brand = marke.color.brand;

const name = (key) => {
  const css = brand[key].$extensions?.plotra?.cssVar;
  if (!css) throw new Error(`marke.json: color.brand.${key} hat keinen cssVar`);
  return css;
};
const keys = Object.keys(brand).filter((k) => !k.startsWith('$'));

const hell = keys.map((k) => `  ${name(k)}: ${brand[k].$value};`);
const dunkel = Object.entries(marke.dark ?? {})
  .filter(([p]) => p.startsWith('color.brand.'))
  .map(([p, v]) => {
    const k = p.slice('color.brand.'.length);
    if (!brand[k]) throw new Error(`marke.json dark: unbekannte Farbe ${p}`);
    return `  ${name(k)}: ${v};`;
  });

const css =
  '/* AUTOGENERIERT aus packages/marke/marke.json – nicht von Hand bearbeiten (node packages/marke/bauen.mjs) */\n' +
  '/* Markenpalette PLOTRA, gemeinsam für App und Website. Regeln: packages/marke/DESIGN.md */\n' +
  `:root {\n${hell.join('\n')}\n}\n\n` +
  `[data-theme="dark"] {\n${dunkel.join('\n')}\n}\n`;

const ziel = join(here, 'marke.css');
if (process.argv.includes('--pruefe')) {
  if (!existsSync(ziel) || readFileSync(ziel, 'utf8') !== css) {
    console.error('marke.css passt nicht zu marke.json – node packages/marke/bauen.mjs ausführen');
    process.exit(1);
  }
  console.log('marke.css ist aktuell');
} else {
  writeFileSync(ziel, css);
  console.log(`marke.css: ${hell.length} Farben, ${dunkel.length} im dunklen Modus`);
}
