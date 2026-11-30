// Schreibt aus marke.json
//   marke.css – die Markenpalette als Custom Properties, hell in :root, dunkel unter [data-theme="dark"]
//   marke.ts  – dieselben Werte als Hex für Stellen ohne CSS (SVG-Attribute, Canvas, OG-Bilder)
// Die Website kopiert beide (npm run marke); die App liest marke.json direkt (apps/web/scripts/gen-tokens.mjs).
//   node packages/marke/bauen.mjs          schreibt beide Dateien
//   node packages/marke/bauen.mjs --pruefe  bricht ab, wenn sie nicht zu marke.json passen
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

const ts =
  '// AUTOGENERIERT aus packages/marke/marke.json – nicht von Hand bearbeiten (node packages/marke/bauen.mjs)\n' +
  '// Markenpalette als Hex für SVG-Attribute, Canvas und OG-Bilder. In CSS immer die Custom Property (var(--graphite-100)).\n' +
  'export const MARKE = {\n' +
  keys.map((k) => `  ${k}: '${brand[k].$value}',`).join('\n') +
  '\n} as const;\nexport type MarkenFarbe = keyof typeof MARKE;\n';

const dateien = [
  [join(here, 'marke.css'), css],
  [join(here, 'marke.ts'), ts]
];
if (process.argv.includes('--pruefe')) {
  for (const [ziel, inhalt] of dateien) {
    if (!existsSync(ziel) || readFileSync(ziel, 'utf8') !== inhalt) {
      console.error(`${ziel} passt nicht zu marke.json – node packages/marke/bauen.mjs ausführen`);
      process.exit(1);
    }
  }
  console.log('marke.css und marke.ts sind aktuell');
} else {
  for (const [ziel, inhalt] of dateien) writeFileSync(ziel, inhalt);
  console.log(`marke.css und marke.ts: ${hell.length} Farben, ${dunkel.length} im dunklen Modus`);
}
